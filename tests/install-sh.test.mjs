// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const installScript = path.join(rootDir, "docs", "install.sh");
const headersFile = path.join(rootDir, "docs", "_headers");
const pkgVersion = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8")).version;
const [major, minor] = pkgVersion.split(".").map(Number);
const POSIX_SH_SKIP =
  process.platform === "win32" || !fs.existsSync("/bin/sh")
    ? "POSIX /bin/sh runtime tests require macOS/Linux"
    : false;

function writeExe(filePath, content) {
  fs.writeFileSync(filePath, content, { mode: 0o755 });
}

// Run the pure JSON parsers unchanged; keep all process and bundle operations local to the fixture.
function mockAutomation(bin) {
  writeExe(path.join(bin, "osascript"), `#!${process.execPath}
async function main() {
const [code, ...args] = process.argv.slice(5);
const fs = await import("node:fs");
const path = await import("node:path");
const fail = process.env.FAIL;
if (code.includes("renamex_np")) {
  const [from, to, op] = args;
  fs.appendFileSync(process.env.LOG, op + "\\n");
  if (op === "lock") {
    fs.symlinkSync(from, to);
    if (fail === "lock-int") process.kill(process.ppid, "SIGINT");
  } else {
    const installing = to === process.env.TARGET && fs.existsSync(path.join(from, "new"));
    if ((installing && fail === "swap") || (!installing && fail === "restore")) process.exit(1);
    if (op === "swap") {
      const temp = path.join(path.dirname(from), "exchange");
      fs.renameSync(to, temp);
      fs.renameSync(from, to);
      fs.renameSync(temp, from);
    } else {
      if (op !== "move" || fs.existsSync(to)) process.exit(2);
      fs.renameSync(from, to);
    }
    if (installing && fail === "swap-term") process.kill(process.ppid, "SIGTERM");
  }
} else if (code.includes("AppKit")) {
  if (args[0] !== process.env.TARGET) process.exit(2);
  const newApp = fs.existsSync(path.join(process.env.TARGET, "new"));
  if (args[1] === "quit" && fail !== "quit" && !(newApp && fail === "stuck-replacement")) {
    fs.rmSync(process.env.RUNNING, { force: true });
  }
  console.log(fs.existsSync(process.env.RUNNING) ? "running" : "stopped");
} else {
  console.log(new Function(code + ";return run")()(args));
}
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
`);
}

function runDryRun({ osName = "Darwin", machine = "arm64", rosetta = "0", curlResponse = null, curlExitCode = 0 }) {
  const tmpBin = fs.mkdtempSync(path.join(os.tmpdir(), "vibepaw-install-test-"));
  try {
    writeExe(
      path.join(tmpBin, "uname"),
      `#!/bin/sh
case "$1" in
  -s) printf '%s\\n' '${osName}' ;;
  -m) printf '%s\\n' '${machine}' ;;
  *) printf '%s\\n' '${osName}' ;;
esac
`,
    );
    writeExe(
      path.join(tmpBin, "sysctl"),
      `#!/bin/sh
if [ "$1" = "-n" ] && [ "$2" = "sysctl.proc_translated" ]; then
  printf '%s\\n' '${rosetta}'
  exit 0
fi
exit 1
`,
    );
    mockAutomation(tmpBin);
    if (curlResponse !== null) {
      const payloadFile = path.join(tmpBin, "manifest.json");
      fs.writeFileSync(payloadFile, curlResponse, "utf8");
      writeExe(
        path.join(tmpBin, "curl"),
        `#!/bin/sh
cat '${payloadFile}'
exit ${curlExitCode}
`,
      );
    } else {
      writeExe(
        path.join(tmpBin, "curl"),
        `#!/bin/sh
exit ${curlExitCode || 7}
`,
      );
    }

    const env = {
      ...process.env,
      PATH: `${tmpBin}:/usr/bin:/bin:/usr/sbin:/sbin`,
    };
    const stdout = execFileSync("/bin/sh", [installScript, "--dry-run"], {
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout?.toString?.() || "",
      stderr: err.stderr?.toString?.() || "",
    };
  } finally {
    fs.rmSync(tmpBin, { recursive: true, force: true });
  }
}

test("docs/install.sh stays version-synced with package.json and enforces strict safety & URL allowlist guards", () => {
  const content = fs.readFileSync(installScript, "utf8");
  const verMatch = content.match(/^FALLBACK_VERSION="([^"]+)"/m);
  assert.ok(verMatch, "FALLBACK_VERSION declaration must exist in docs/install.sh");
  assert.equal(verMatch[1], pkgVersion);
  assert.match(content, /^set -eu$/m);
  assert.match(content, /\/usr\/bin\/xattr -cr/);
  assert.match(content, /^is_allowed_url\(\)\s*\{/m);
  assert.match(content, /https:\/\/dl\.vibepaw\.app\/\?\*/);
  assert.match(content, /https:\/\/github\.com\/Arongjun\/VibePaw\/\?\*/);
});

test("docs/install.sh passes POSIX /bin/sh -n syntax check", { skip: POSIX_SH_SKIP }, () => {
  execFileSync("/bin/sh", ["-n", installScript], { stdio: "pipe" });
});

test("docs/_headers configures /install.sh as plain UTF-8 text with must-revalidate", () => {
  const headers = fs.readFileSync(headersFile, "utf8");
  assert.match(
    headers,
    /^\/install\.sh\r?\n\s+Content-Type:\s*text\/plain;\s*charset=utf-8\r?\n\s+Cache-Control:\s*public,\s*max-age=0,\s*must-revalidate/m,
  );
});

test(
  "docs/install.sh --dry-run resolves arm64, x86_64, and Rosetta Apple Silicon accurately",
  { skip: POSIX_SH_SKIP },
  () => {
  const downloads = {
    mac_arm64: `https://dl.vibepaw.app/releases/v${pkgVersion}/VibePaw_${pkgVersion}_aarch64.dmg`,
    mac_intel: `https://dl.vibepaw.app/releases/v${pkgVersion}/VibePaw_${pkgVersion}_x64.dmg`,
  };
  const manifest = JSON.stringify(
    {
      version: pkgVersion,
      tag: `v${pkgVersion}`,
      downloads,
      aliases: {
        mac_arm64: "https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg",
        mac_intel: "https://dl.vibepaw.app/latest/VibePaw-macOS-intel.dmg",
      },
    },
    null,
    2,
  );

  // Native Apple Silicon
  const arm = runDryRun({ osName: "Darwin", machine: "arm64", rosetta: "0", curlResponse: manifest });
  assert.equal(arm.status, 0);
  assert.match(arm.stdout, /Apple Silicon \(arm64\)/);
  assert.ok(arm.stdout.includes(downloads.mac_arm64));
  assert.match(arm.stdout, /\[dry-run\]/);

  // Native Intel Mac
  const intel = runDryRun({ osName: "Darwin", machine: "x86_64", rosetta: "0", curlResponse: manifest });
  assert.equal(intel.status, 0);
  assert.match(intel.stdout, /Intel \(x86_64\)/);
  assert.ok(intel.stdout.includes(downloads.mac_intel));

  // Apple Silicon Mac running inside a Rosetta x86_64 terminal -> must still pick arm64!
  const rosetta = runDryRun({ osName: "Darwin", machine: "x86_64", rosetta: "1", curlResponse: manifest });
  assert.equal(rosetta.status, 0);
  assert.match(rosetta.stdout, /Apple Silicon \(arm64 via Rosetta\)/);
  assert.ok(rosetta.stdout.includes(downloads.mac_arm64));
  assert.doesNotMatch(rosetta.stdout, /_x64\.dmg/);
});

test(
  "docs/install.sh --dry-run fails closed on offline/malicious manifests and rejects non-macOS",
  { skip: POSIX_SH_SKIP },
  () => {
  const offline = runDryRun({ curlExitCode: 28 });
  assert.notEqual(offline.status, 0);
  assert.match(offline.stderr, /Cannot fetch/);
  for (const url of [
    "https://dl.vibepaw.app.evil.com/malware.dmg",
    "https://dl.vibepaw.app:8443/releases/evil.dmg",
    "https://github.com/Arongjun/VibePaw-evil/releases/download/v1/a.dmg",
    `https://dl.vibepaw.app/releases/v${pkgVersion}/../evil.dmg`,
    `https://dl.vibepaw.app/releases/v${pkgVersion}/VibePaw_${pkgVersion}_x64.dmg`,
  ]) {
    const curlResponse = JSON.stringify({ version: pkgVersion, downloads: { mac_arm64: url },
      aliases: { mac_arm64: "https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg" } });
    assert.notEqual(runDryRun({ curlResponse }).status, 0);
  }

  // Allowlisted GitHub Releases URL -> accepted
  const githubManifest = JSON.stringify({
    version: pkgVersion,
    downloads: {
      mac_intel: `https://github.com/Arongjun/VibePaw/releases/download/v${pkgVersion}/VibePaw_${pkgVersion}_x64.dmg`,
    },
  });
  const ghRes = runDryRun({ osName: "Darwin", machine: "x86_64", rosetta: "0", curlResponse: githubManifest });
  assert.equal(ghRes.status, 0);
  assert.ok(ghRes.stdout.includes(JSON.parse(githubManifest).downloads.mac_intel));
  const stale = runDryRun({ machine: "x86_64", curlResponse: githubManifest.replaceAll(pkgVersion, "0.0.0") });
  assert.notEqual(stale.status, 0);
  assert.match(stale.stderr, /predates this installer/);

  // Non-macOS OS -> fails fast with macOS-only error
  const linux = runDryRun({ osName: "Linux", machine: "x86_64" });
  assert.notEqual(linux.status, 0);
  assert.match(linux.stderr, /macOS only/i);
});

function installFixture(t, fail = "", elevated = false, fresh = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "VibePaw install "));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const apps = path.join(dir, "Test Applications");
  const target = path.join(apps, "VibePaw.app");
  const bin = path.join(dir, "bin");
  const running = path.join(dir, "running");
  fs.mkdirSync(bin);
  fs.mkdirSync(apps);
  if (!fresh) {
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, "old"), "original");
    fs.writeFileSync(running, "");
  }
  const script = path.join(dir, "install.sh");
  const source = fs.readFileSync(installScript, "utf8")
    .replace('INSTALL_DIR="/Applications"', 'INSTALL_DIR="$APPS"')
    .replaceAll("/usr/libexec/PlistBuddy", "PlistBuddy")
    .replaceAll("/usr/bin/xattr", "xattr")
    .replaceAll("/usr/bin/osascript", "osascript")
    .replaceAll("/usr/bin/stat", "stat")
    .replaceAll("/usr/bin/file", "file")
    .replace("USE_SUDO=0", "USE_SUDO=" + Number(elevated));
  assert.ok(!source.includes('INSTALL_DIR="/Applications"'));
  fs.writeFileSync(script, source);
  const version = `${major}.${minor + 1}.0`;
  const asset = `VibePaw_${version}_aarch64.dmg`;
  const hash = createHash("sha256").update("data").digest("hex");
  const tamperedHash = createHash("sha256").update("modified data").digest("hex");
  const manifest = {
    version,
    tag: "v" + version,
    downloads: { mac_arm64: `https://dl.vibepaw.app/releases/v${version}/${asset}` },
    sha256: { mac_arm64: fail === "hash" ? "0".repeat(64) : fail === "tampered-mirror" ? tamperedHash : hash },
  };
  if (fail === "legacy") delete manifest.sha256;
  fs.writeFileSync(path.join(dir, "manifest"), JSON.stringify(manifest));
  fs.writeFileSync(path.join(dir, "release"), JSON.stringify({
    tag_name: "v" + (fail === "wrong-tag" ? pkgVersion : version),
    assets: [{
      name: fail === "wrong-asset" ? `VibePaw_${version}_x64.dmg` : asset,
      digest: fail === "missing-digest" ? null : "sha256:" + hash + (fail === "invalid-digest" ? "\n" : ""),
    }],
  }));
  mockAutomation(bin);
  writeExe(path.join(bin, "stat"), `#!${process.execPath}
import("node:fs").then(({ lstatSync }) => {
  const s = lstatSync(process.argv[4], { bigint: true });
  console.log(s.dev + ":" + s.ino);
});
`);
  const commands = {
    uname: 'if [ "$1" = "-m" ]; then echo arm64; else echo Darwin; fi',
    curl: `case "$*" in
      *downloads.json*) [ "$FAIL" != manifest ] && cat "$TMPDIR/manifest" ;;
      *" https://api.github.com/repos/Arongjun/VibePaw/releases/tags/v${version}")
        echo authority >> "$LOG"; [ "$FAIL" != api ] && cat "$TMPDIR/release" ;;
      *" https://dl.vibepaw.app/releases/v${version}/${asset}")
        echo download >> "$LOG"
        while [ "$1" != -o ]; do shift; done
        case "$FAIL" in
          tampered-mirror|tampered-file) printf 'modified data' > "$2" ;;
          *) printf data > "$2" ;;
        esac ;;
      *) exit 1 ;;
    esac`,
    hdiutil: `echo "$1" >> "$LOG"
      if [ "$1" = attach ]; then
        while [ "$1" != -mountpoint ]; do shift; done
        mkdir "$2/VibePaw.app" && touch "$2/VibePaw.app/new"
        if [ "$FAIL" = attach-hup ]; then kill -HUP "$PPID"; fi
      else
        rm -rf "$2/VibePaw.app"
      fi`,
    sudo: 'echo sudo >> "$LOG"; exec "$@"',
    ditto: `mkdir "$2"
      [ "$FAIL" != copy ] || exit 1
      cp "$1/new" "$2/new"`,
    codesign: '[ "$FAIL" != signature ]',
    xattr: 'echo xattr >> "$LOG"; [ "$FAIL" != quarantine ]',
    file: `if [ "$FAIL" = cpu ]; then echo 'Mach-O 64-bit executable x86_64'
      elif [ "$FAIL" = universal ]; then echo 'Mach-O universal binary with 2 architectures: [x86_64:Mach-O 64-bit executable x86_64] [arm64:Mach-O 64-bit executable arm64]'
      else echo 'Mach-O 64-bit executable arm64'; fi`,
    PlistBuddy: `case "$2" in
      *CFBundleIdentifier) if [ "$FAIL" = bundle ]; then echo other; else echo com.arong.vibepaw; fi ;;
      *CFBundleExecutable) echo vibepaw ;;
      *CFBundleShortVersionString)
        if [ "$3" = "$TARGET/Contents/Info.plist" ]; then
          if [ "$FAIL" = downgrade ]; then echo ${major}.${minor + 2}.0; else echo ${pkgVersion}; fi
        elif [ "$FAIL" = version ]; then echo ${pkgVersion}; else echo ${version}; fi ;;
    esac`,
    sleep: "exit 0",
    open: `echo open >> "$LOG"
      [ "$1" = -n ] && [ "$2" = "$TARGET" ] && [ "$FAIL" != launch ] && [ "$FAIL" != restore ] || exit 1
      touch "$RUNNING"
      case "$FAIL" in launch-term|stuck-replacement) kill -TERM "$PPID";; esac`,
  };
  for (const [name, command] of Object.entries(commands)) writeExe(path.join(bin, name), "#!/bin/sh\n" + command + "\n");
  const log = path.join(dir, "log");
  fs.writeFileSync(log, "");
  const result = spawnSync("/bin/sh", [script], { encoding: "utf8", timeout: 15000, env: {
    PATH: bin + ":/usr/bin:/bin:/usr/sbin:/sbin", TMPDIR: dir, FAIL: fail,
    LOG: log, RUNNING: running, TARGET: target, APPS: apps,
  } });
  assert.equal(result.error, undefined);
  assert.ok(!fs.readdirSync(dir).some((name) => name.startsWith("vibepaw-install.")), result.stderr);
  if (fail === "restore" || fail === "stuck-replacement") {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Backup retained/);
    const [stage, installed] = fs.readdirSync(apps);
    assert.match(stage, /^\.vibepaw\./);
    assert.equal(installed, "VibePaw.app");
    assert.equal(fs.readFileSync(path.join(apps, stage, "previous.app", "old"), "utf8"), "original");
    return;
  }
  const history = fs.readFileSync(log, "utf8");
  assert.equal(history.includes("sudo"), elevated);
  if (fail && !["legacy", "universal"].includes(fail)) {
    assert.notEqual(result.status, 0, fail);
    assert.deepEqual(fs.readdirSync(apps), fresh ? [] : ["VibePaw.app"], result.stderr);
    if (!fresh) assert.equal(fs.readFileSync(path.join(target, "old"), "utf8"), "original");
    if (!["swap", "swap-term", "launch", "launch-term"].includes(fail)) assert.doesNotMatch(history, /swap|move|open/);
    const signalExit = { "attach-hup": 129, "lock-int": 130, "swap-term": 143, "launch-term": 143 }[fail];
    if (signalExit) assert.equal(result.status, signalExit, result.stderr);
    if (fail === "launch-term") assert.ok(!fs.existsSync(running));
    if (fail === "downgrade") assert.match(result.stderr, /downgrade/);
    if (fail === "quit") assert.match(result.stderr, /did not exit/);
    if (fail === "launch") assert.match(history, /open/);
  } else {
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(fs.readdirSync(apps), ["VibePaw.app"]);
    assert.deepEqual(fs.readdirSync(target), ["new"]);
    assert.match(history, /^authority\ndownload\n/);
    assert.match(history, /open/);
  }
  return { result, history, running: fs.existsSync(running) };
}

test("same-volume install succeeds for ordinary and elevated paths with spaces, including legacy API digest", { skip: POSIX_SH_SKIP }, (t) => {
  installFixture(t);
  installFixture(t, "legacy", true);
  installFixture(t, "universal", false, true);
});

test("manifest, digest, identity, architecture, version and exit failures leave original intact", { skip: POSIX_SH_SKIP }, (t) => {
  for (const failure of ["manifest", "copy", "signature", "quarantine", "bundle", "cpu", "version", "downgrade", "quit"]) {
    installFixture(t, failure);
  }
});

test("an altered mirror DMG cannot attest to itself; downloaded bytes must also match GitHub", { skip: POSIX_SH_SKIP }, (t) => {
  for (const failure of ["tampered-mirror", "tampered-file", "hash"]) {
    const { result, history, running } = installFixture(t, failure);
    assert.equal(history, failure === "tampered-file" ? "authority\ndownload\n" : "authority\n");
    assert.equal(running, true);
    assert.match(result.stderr, /SHA-256 does not match the tagged GitHub release/);
    assert.match(result.stderr, /verify manually at https:\/\/github\.com\/Arongjun\/VibePaw\/releases\/tag\//);
  }
});

test("a matching mirror digest cannot replace a valid GitHub digest for the exact tagged asset", { skip: POSIX_SH_SKIP }, (t) => {
  for (const failure of ["api", "missing-digest", "invalid-digest", "wrong-asset", "wrong-tag"]) {
    const { result, history, running } = installFixture(t, failure);
    assert.equal(history, "authority\n");
    assert.equal(running, true);
    assert.match(result.stderr, /Cannot (fetch|verify) tagged GitHub/);
    assert.match(result.stderr, /verify manually at https:\/\/github\.com\/Arongjun\/VibePaw\/releases\/tag\//);
  }
});

test("failed swap and launch roll back, retaining the old bundle if rollback fails", { skip: POSIX_SH_SKIP }, (t) => {
  for (const failure of ["swap", "launch", "restore", "stuck-replacement"]) installFixture(t, failure);
  installFixture(t, "launch", true);
  installFixture(t, "launch", false, true);
});

test("HUP, INT and TERM clean up interrupted mounts, locks, swaps and launches", { skip: POSIX_SH_SKIP }, (t) => {
  installFixture(t, "attach-hup");
  installFixture(t, "lock-int");
  installFixture(t, "swap-term", true);
  installFixture(t, "launch-term");
});
