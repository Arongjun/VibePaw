// SPDX-License-Identifier: GPL-3.0-only
// Run in an unlocked, isolated Windows test session with the current VibePaw build running.
// node run.mjs <msedge.exe> <stock-electron.exe> <vibepaw.exe>
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import { createInterface } from "node:readline";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

if (process.platform !== "win32")
  throw Error("Requires an interactive Windows desktop");
const [edge, electron, exe] = process.argv.slice(2);
if (!edge || !electron || !exe)
  throw Error("Expected Edge, stock Electron and VibePaw executable paths");
const run = promisify(execFile);
const ps = [
  "-NoProfile",
  "-NonInteractive",
  "-STA",
  "-ExecutionPolicy",
  "Bypass",
];
const fixture = fileURLToPath(new URL("./fixture.ps1", import.meta.url));
const dir = path.join(process.env.USERPROFILE, ".config", "vibepaw", "bridge");
const { port, token } = JSON.parse(
  await fs.readFile(path.join(dir, "mcp.json"), "utf8"),
);
assert(Number.isInteger(port) && port > 0 && port <= 65535);
const owner = await run(
  "powershell.exe",
  [
    ...ps,
    "-Command",
    `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $p=(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort ${port} -State Listen).OwningProcess; (Get-Process -Id $p).Path`,
  ],
  { windowsHide: true },
);
assert.equal(
  (await fs.realpath(owner.stdout.trim())).toLowerCase(),
  (await fs.realpath(exe)).toLowerCase(),
  "Wrong VibePaw listener",
);
const base = "http://127.0.0.1:" + port;
const auth = {
  Authorization: "Bearer " + token,
  "Content-Type": "application/json",
};
const state = async () => (await checkedFetch("/api/state")).json();
async function checkedFetch(route, options = {}) {
  const r = await fetch(base + route, {
    headers: auth,
    signal: AbortSignal.timeout(5000),
    ...options,
  });
  assert(r.ok, "Bridge returned HTTP " + r.status);
  return r;
}
async function manual(enabled) {
  await checkedFetch("/api/mcp", {
    method: "POST",
    body: JSON.stringify({
      tool: "set_privacy_shield",
      args: { mode: "shield", enabled },
    }),
  });
}
const abort = new AbortController();
let measuring,
  manualHeld = false,
  streamError,
  snapshot = false;
const key = (await fs.readFile(path.join(dir, "obs.key"), "utf8")).trim();
const stream = await fetch(base + "/events?key=" + encodeURIComponent(key), {
  signal: abort.signal,
});
assert(stream.ok, "OBS subscription failed");
const observer = (async () => {
  let pending = "";
  for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) {
    pending += chunk;
    let end;
    while ((end = pending.indexOf("\n\n")) >= 0) {
      const line = pending.slice(0, end);
      pending = pending.slice(end + 2);
      if (!line.startsWith("data: ")) continue;
      const e = JSON.parse(line.slice(6));
      if (e.type === "snapshot") snapshot = true;
      if (manualHeld && e.type === "shield" && !e.active)
        throw Error("Manual shield dropped during focus transition");
      if (
        measuring &&
        e.type === "input" &&
        ["keydown", "keyup"].includes(e.payload.kind) &&
        e.payload.label
      ) {
        measuring.labels++;
        if (e.payload.label === "7") measuring[e.payload.kind]++;
      }
    }
  }
  if (!abort.signal.aborted) throw Error("OBS stream ended unexpectedly");
})().catch((e) => {
  if (!abort.signal.aborted) streamError = e;
});

async function until(check, what, ms = 12000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (streamError) throw streamError;
    if (await check()) return;
    await delay(100);
  }
  throw Error("Timed out: " + what);
}

async function testApp(kind, tmp) {
  const tag = "VPTest-" + randomBytes(8).toString("hex");
  const html = path.join(tmp, kind + ".html");
  await fs.writeFile(
    html,
    `<!doctype html><meta charset=utf-8><title>${tag}</title>
    <label>Ordinary input <input id=p autofocus></label>
    <label>Password input <input id=s type=password autocomplete=new-password></label>
    <script>
      const p=document.querySelector("#p"),s=document.querySelector("#s");
      function update(){document.title="${tag}/"+(document.activeElement===s?"secret":"plain")+"/"+p.value.length+"/"+s.value.length;}
      for(const box of [p,s]){box.onfocus=update;box.oninput=update;
        box.onkeydown=e=>{if(e.key==="Tab"){e.preventDefault();(box===p?s:p).focus();}}}
      p.focus();update();
    </script>`,
  );
  let cmd, args;
  if (kind === "Native") {
    cmd = "powershell.exe";
    args = [...ps, "-File", fixture, "Native", tag];
  } else if (kind === "Edge") {
    cmd = edge;
    args = [
      "--no-first-run",
      "--no-default-browser-check",
      "--user-data-dir=" + path.join(tmp, "edge"),
      "--app=" + pathToFileURL(html).href,
    ];
  } else {
    const main = path.join(tmp, "main.cjs");
    await fs.writeFile(
      main,
      `const {app,BrowserWindow}=require("electron"); let win;
      app.setPath("userData", ${JSON.stringify(path.join(tmp, "electron"))});
      app.whenReady().then(()=>{win=new BrowserWindow({width:480,height:220});win.loadFile(${JSON.stringify(html)});});`,
    );
    cmd = electron;
    args = [main];
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(cmd, args, {
    env,
    stdio: "ignore",
  });
  let launchError;
  child.on("error", (e) => {
    launchError = e;
  });
  const driver = spawn("powershell.exe", [...ps, "-File", fixture, "Driver", tag], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  });
  driver.on("error", (e) => { launchError = e; });
  driver.stdin.on("error", (e) => { launchError = e; });
  const replies = createInterface({ input: driver.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  const action = async (name, field = "plain") => {
    if (launchError) throw launchError;
    driver.stdin.write(name + " " + field + "\n");
    const timeout = setTimeout(() => driver.kill(), 30000);
    try {
      const { value, done } = await replies.next();
      if (done) throw Error(kind + " input driver stopped during " + name);
      if (!value.startsWith("OK ")) throw Error(kind + " " + name + ": " + value);
      return value.slice(3);
    } finally {
      clearTimeout(timeout);
    }
  };
  let ownShield = false;
  async function focus(field) {
    const from = field === "secret" ? "plain" : "secret";
    await action("Tab", from);
    await until(
      async () => (await action("Title")).startsWith(field + "/"),
      kind + " focus " + field,
    );
  }
  async function probe(field, blocked) {
    const before = (await action("Title")).split("/");
    assert.equal(before[0], field);
    const counts = { labels: 0, keydown: 0, keyup: 0 };
    measuring = counts;
    try {
      await action("Probe", field);
      const index = field === "plain" ? 1 : 2;
      await until(async () => {
        const after = (await action("Title")).split("/");
        assert.equal(after[0], field, "Fixture lost focus");
        return Number(after[index]) === Number(before[index]) + 1;
      }, kind + " input receipt");
      await delay(900);
      if (streamError) throw streamError;
      const snapshot = await state();
      assert.equal(
        snapshot.privacy,
        false,
        "Independent privacy redaction would invalidate this test",
      );
      assert.equal(snapshot.shield, blocked, kind + " shield state");
      assert.deepEqual(
        counts,
        blocked
          ? { labels: 0, keydown: 0, keyup: 0 }
          : { labels: 2, keydown: 1, keyup: 1 },
        kind + " " + field + " SSE counts " + JSON.stringify(counts),
      );
    } finally {
      measuring = undefined;
    }
    console.log(
      kind,
      field,
      blocked ? "protected" : "ordinary",
      "input received",
      JSON.stringify(counts),
    );
  }
  try {
    await until(
      async () => (await action("Activate")).startsWith("plain/"),
      kind + " foreground plain fixture",
      30000,
    );
    assert.equal(
      (await state()).privacy,
      false,
      "Display privacy must be off for a label-positive control",
    );
    await until(
      async () => !(await state()).shield,
      kind + " unprotected baseline",
    );
    await probe("plain", false);
    const prior = (await action("Title")).split("/");
    measuring = { labels: 0, keydown: 0, keyup: 0 };
    try {
      await action("TabProbe", "plain");
      await until(async () => {
        const [field, , length] = (await action("Title")).split("/");
        return field === "secret" && Number(length) === Number(prior[2]) + 1;
      }, kind + " first password input receipt");
      await delay(900);
      if (streamError) throw streamError;
      // Tab originated in the ordinary field. Only 7 is the transition probe.
      assert.equal(
        measuring.keydown + measuring.keyup,
        0,
        kind + " leaked the first password probe",
      );
    } finally {
      measuring = undefined;
    }
    await probe("secret", true);
    await focus("plain");
    await until(
      async () => !(await state()).shield,
      kind + " automatic release",
    );
    await probe("plain", false);
    ownShield = true;
    await manual(true);
    await until(
      async () => (await state()).shield,
      kind + " manual activation",
    );
    manualHeld = true;
    await focus("secret");
    await probe("secret", true);
    await focus("plain");
    await probe("plain", true);
    manualHeld = false;
    await manual(false);
    ownShield = false;
    await until(async () => !(await state()).shield, kind + " manual release");
    await probe("plain", false);
  } finally {
    driver.stdin.end();
    driver.kill();
    manualHeld = false;
    try {
      if (ownShield) await manual(false);
    } finally {
      if (child.pid && child.exitCode === null)
        await run("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
          windowsHide: true,
        }).catch(() => {});
    }
  }
}
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vibepaw-privacy-"));
try {
  await until(() => snapshot, "initial OBS snapshot");
  for (const kind of ["Native", "Edge", "Electron"]) {
    try {
      await testApp(kind, tmp);
      console.log("PASS", kind);
    } catch (error) {
      process.exitCode = 1;
      console.error("NOT PASSED", kind, error.message);
      if (streamError) break;
    }
  }
} finally {
  abort.abort();
  await observer;
  await fs.rm(tmp, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });
}
