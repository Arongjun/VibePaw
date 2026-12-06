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
  shieldFailure,
  snapshot = false,
  streamShield,
  shieldTransitions = 0;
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
      if (e.type === "snapshot") {
        snapshot = true;
        streamShield = e.payload.shield;
      }
      if (e.type === "shield") {
        streamShield = e.active;
        shieldTransitions++;
      }
      if (manualHeld && e.type === "shield" && !e.active)
        shieldFailure ??= Error("Manual shield dropped during focus transition");
      if (e.type === "input" && ["keydown", "keyup"].includes(e.payload.kind) && e.payload.label) {
        if (manualHeld || streamShield) shieldFailure ??= Error("Named OBS key event while shield active");
        if (!measuring) continue;
        if (measuring.transition && e.payload.label === "tab") continue;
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

async function testApp(kind, tmp, confirmSourceFocus) {
  const coldPassword = kind === "Electron-cold-password";
  const sourceWindow = kind === "Native-cold-password-source";
  const startingField = coldPassword ? "secret" : "plain";
  const tag = "VPTest-" + randomBytes(8).toString("hex");
  const html = path.join(tmp, kind + ".html");
  await fs.writeFile(
    html,
    `<!doctype html><meta charset=utf-8><title>${tag}</title>
    <label>Ordinary input <input id=p ${coldPassword ? "" : "autofocus"}></label>
    <label>Password input <input id=s ${coldPassword ? "autofocus" : ""} type=password autocomplete=new-password></label>
    <script>
      const p=document.querySelector("#p"),s=document.querySelector("#s");
      let downs=0,ups=0,blurs=0;
      function update(){const field=document.activeElement===s?"secret":document.activeElement===p?"plain":"none";
        document.title=["${tag}",field,p.value.length,s.value.length,ups,downs,blurs].join("/");}
      window.addEventListener("blur",()=>{blurs++;update();});
      p.addEventListener("keydown",e=>{if(e.key==="7"){downs++;update();}});
      p.addEventListener("keyup",e=>{if(e.key==="7"){ups++;update();}});
      for(const box of [p,s]){box.onfocus=update;box.onblur=update;box.oninput=update;
        box.onkeydown=e=>{if(e.key==="Tab"){e.preventDefault();(box===p?s:p).focus();}}}
      ${coldPassword ? "s" : "p"}.focus();update();
    </script>`,
  );
  let cmd, args;
  if (kind === "Native" || sourceWindow) {
    cmd = "powershell.exe";
    args = [...ps, "-File", fixture, "Native", tag];
  } else if (kind === "Edge") {
    cmd = edge;
    args = [
      "--guest",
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
      app.whenReady().then(async()=>{win=new BrowserWindow({width:480,height:220,alwaysOnTop:true});await win.loadFile(${JSON.stringify(html)});win.focus();});`,
    );
    cmd = electron;
    args = [main];
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  let launchError;
  let child, launchedAt;
  const driver = spawn("powershell.exe", [...ps, "-File", fixture, "Driver", tag], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  });
  const driverClosed = new Promise(resolve => driver.once("close", resolve));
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
  let ownShield = false, holding = false;
  async function focus(field) {
    const from = field === "secret" ? "plain" : "secret";
    await action("Tab", from);
    await until(
      async () => (await action("Title")).startsWith(field + "/"),
      kind + " focus " + field,
    );
  }
  async function probe(field, blocked, phase) {
    const before = (await action("Title")).split("/");
    assert.equal(before[0], field);
    const launchedMs = Date.now() - launchedAt;
    const shieldBefore = phase ? (await state()).shield : undefined;
    const transitionsBefore = shieldTransitions;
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
      const after = (await action("Title")).split("/");
      assert.equal(after[0], field, kind + " fixture lost foreground focus after input");
      if (phase) {
        const domDown = Number(after[4]) - Number(before[4]);
        const domUp = Number(after[3]) - Number(before[3]);
        const blurs = Number(after[5]) - Number(before[5]);
        console.log(kind, phase, "input received", JSON.stringify({
          launchedMs, domDown, domUp, blurs, shieldBefore, shieldAfter: snapshot.shield,
          shieldTransitions: shieldTransitions - transitionsBefore, sse: "connected", ...counts,
        }));
        assert.deepEqual([domDown, domUp, blurs], [1, 1, 0], kind + " " + phase + " DOM input/focus");
        if (phase === "cold" && counts.labels === 0 &&
            (shieldBefore || snapshot.shield || shieldTransitions !== transitionsBefore)) {
          console.log("PROTECTED Electron cold: no named events; checking ordinary delivery after startup");
          return;
        }
        assert.equal(shieldTransitions, transitionsBefore, kind + " " + phase + " shield toggled");
        assert.equal(shieldBefore, false, kind + " " + phase + " started shielded");
      }
      if (coldPassword && field === "secret")
        console.log(kind, "first password input received", JSON.stringify({ launchedMs, ...counts }));
      assert.deepEqual(
        counts,
        blocked
          ? { labels: 0, keydown: 0, keyup: 0 }
          : { labels: 2, keydown: 1, keyup: 1 },
        kind + " " + field + " input received, SSE counts " + JSON.stringify(counts),
      );
      assert.equal(snapshot.shield, blocked, kind + " shield state");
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
  async function releaseAcrossShield(field, unprotect) {
    const before = (await action("Title")).split("/");
    const lengthIndex = field === "plain" ? 1 : 2;
    assert.equal(before[0], field);
    assert.equal((await state()).shield, true);
    measuring = { labels: 0, keydown: 0, keyup: 0 };
    try {
      holding = true;
      await action("Hold", field);
      await until(async () => {
        const current = (await action("Title")).split("/");
        assert.equal(current[0], field);
        return Number(current[lengthIndex]) === Number(before[lengthIndex]) + 1;
      }, kind + " held key input receipt");
      await unprotect();
      await until(async () => !(await state()).shield, kind + " shield release");
      await action("Release", "plain");
      holding = false;
      await until(async () => {
        const current = (await action("Title")).split("/");
        assert.equal(current[0], "plain");
        return Number(current[3]) === Number(before[3]) + 1;
      }, kind + " fixture received held key release");
      await delay(900);
      if (streamError) throw streamError;
      assert.equal(measuring.labels, 0, kind + " named OBS event for key held across shield release");
      console.log(kind, field, "held key received and released across shield", "labels", measuring.labels);
    } finally {
      measuring = undefined;
    }
  }
  try {
    // Warm the input driver before launching the fixture so its startup cannot mask cold input.
    await action("Title");
    if (coldPassword) await confirmSourceFocus();
    launchedAt = Date.now();
    child = spawn(cmd, args, { env, stdio: "ignore" });
    child.on("error", (e) => { launchError = e; });
    await until(
      async () => (await action("Activate")).startsWith(startingField + "/"),
      kind + " foreground " + startingField + " fixture",
      30000,
    );
    let coldFailure;
    if (coldPassword) {
      // Send at the first confirmed password focus, before querying the shield.
      try { await probe("secret", true); }
      catch (error) { coldFailure = error; console.error(kind, error.message); }
      await focus("plain");
      await until(async () => !(await state()).shield, kind + " positive control release");
      await probe("plain", false);
      if (coldFailure) throw coldFailure;
      return;
    }
    if (kind === "Electron") {
      try { await probe("plain", false, "cold"); }
      catch (error) { coldFailure = error; console.error("Electron cold:", error.message); }
      await delay(1500);
      await probe("plain", false, "settled");
    } else {
      // Native and Edge start with a stable positive control. Electron measures cold input separately.
      let clearSince = Date.now(), lastTransition = shieldTransitions;
      await until(async () => {
        const plain = (await action("Title")).startsWith("plain/");
        if (!plain || (await state()).shield || shieldTransitions !== lastTransition)
          clearSince = Date.now();
        lastTransition = shieldTransitions;
        return Date.now() - clearSince >= 800;
      }, kind + " stable unprotected baseline");
      await probe("plain", false);
    }
    if (sourceWindow) {
      await testApp("Electron-cold-password", tmp, async () => {
        assert((await action("Title")).startsWith("plain/"), "Cold password source lost foreground focus");
        assert.equal((await state()).shield, false, "Cold password source must be unprotected");
        console.log("Electron-cold-password source verified: foreground ordinary field, shield off");
      });
      return;
    }
    const prior = (await action("Title")).split("/");
    measuring = { labels: 0, keydown: 0, keyup: 0, transition: true };
    try {
      await action("TabProbe", "plain");
      await until(async () => {
        const [field, , length] = (await action("Title")).split("/");
        return field === "secret" && Number(length) === Number(prior[2]) + 1;
      }, kind + " first password input receipt");
      await delay(900);
      if (streamError) throw streamError;
      assert.equal(
        measuring.labels,
        0,
        kind + " leaked the first password probe",
      );
      console.log(kind, "first password input received", "labels", measuring.labels);
    } finally {
      measuring = undefined;
    }
    await probe("secret", true);
    await releaseAcrossShield("secret", () => focus("plain"));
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
    await releaseAcrossShield("plain", async () => {
      manualHeld = false;
      await manual(false);
      ownShield = false;
    });
    await probe("plain", false);
    if (coldFailure) throw coldFailure;
  } finally {
    driver.stdin.end();
    const driverCode = await driverClosed;
    manualHeld = false;
    try {
      try {
        // A killed input driver cannot run its PowerShell finally block.
        if (holding && driverCode !== 0)
          await run("powershell.exe", [...ps, "-File", fixture, "ReleaseAfterCrash", tag], { windowsHide: true });
      } finally {
        if (ownShield) await manual(false);
      }
    } finally {
      if (child?.pid && child.exitCode === null)
        await run("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
          windowsHide: true,
        }).catch(() => {});
    }
  }
}
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vibepaw-privacy-"));
try {
  await until(() => snapshot, "initial OBS snapshot");
  assert.equal((await state()).privacy, false, "Display privacy must be off for label-positive controls");
  for (const kind of ["Native", "Edge", "Electron", "Electron-cold-password"]) {
    const trials = kind === "Electron-cold-password" ? 3 : 1;
    for (let trial = 1; trial <= trials; trial++) {
      const name = trials === 1 ? kind : kind + " " + trial + "/" + trials;
      try {
        const fixtureKind = kind === "Electron-cold-password" ? "Native-cold-password-source" : kind;
        await testApp(fixtureKind, await fs.mkdtemp(path.join(tmp, "window-")));
        if (shieldFailure) throw shieldFailure;
        console.log("PASS", name);
      } catch (error) {
        process.exitCode = 1;
        console.error("NOT PASSED", name, error.message);
        if (streamError) throw streamError;
      }
      shieldFailure = undefined;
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
