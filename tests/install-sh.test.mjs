// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const installScript = path.join(rootDir, "docs", "install.sh");
const headersFile = path.join(rootDir, "docs", "_headers");
const pkgVersion = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8")).version;
const POSIX_SH_SKIP =
  process.platform === "win32" || !fs.existsSync("/bin/sh")
    ? "POSIX /bin/sh runtime tests require macOS/Linux"
    : false;

function writeExe(filePath, content) {
  fs.writeFileSync(filePath, content, { mode: 0o755 });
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
  const manifest = JSON.stringify(
    {
      version: "1.6.11",
      tag: "v1.6.11",
      downloads: {
        mac_arm64: "https://dl.vibepaw.app/releases/v1.6.11/VibePaw_1.6.11_aarch64.dmg",
        mac_intel: "https://dl.vibepaw.app/releases/v1.6.11/VibePaw_1.6.11_x64.dmg",
      },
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
  assert.match(arm.stdout, /https:\/\/dl\.vibepaw\.app\/releases\/v1\.6\.11\/VibePaw_1\.6\.11_aarch64\.dmg/);
  assert.match(arm.stdout, /\[dry-run\]/);

  // Native Intel Mac
  const intel = runDryRun({ osName: "Darwin", machine: "x86_64", rosetta: "0", curlResponse: manifest });
  assert.equal(intel.status, 0);
  assert.match(intel.stdout, /Intel \(x86_64\)/);
  assert.match(intel.stdout, /https:\/\/dl\.vibepaw\.app\/releases\/v1\.6\.11\/VibePaw_1\.6\.11_x64\.dmg/);

  // Apple Silicon Mac running inside a Rosetta x86_64 terminal -> must still pick arm64!
  const rosetta = runDryRun({ osName: "Darwin", machine: "x86_64", rosetta: "1", curlResponse: manifest });
  assert.equal(rosetta.status, 0);
  assert.match(rosetta.stdout, /Apple Silicon \(arm64 via Rosetta\)/);
  assert.match(rosetta.stdout, /https:\/\/dl\.vibepaw\.app\/releases\/v1\.6\.11\/VibePaw_1\.6\.11_aarch64\.dmg/);
  assert.doesNotMatch(rosetta.stdout, /_x64\.dmg/);
});

test(
  "docs/install.sh --dry-run falls back cleanly on offline/malicious manifests and rejects non-macOS",
  { skip: POSIX_SH_SKIP },
  () => {
  // Network failure -> smooth fallback to built-in dl.vibepaw.app version
  const offline = runDryRun({ osName: "Darwin", machine: "arm64", curlResponse: null, curlExitCode: 28 });
  assert.equal(offline.status, 0);
  assert.match(
    offline.stdout,
    new RegExp(`https://dl\\.vibepaw\\.app/releases/v${pkgVersion.replace(/\./g, "\\.")}/VibePaw_${pkgVersion.replace(/\./g, "\\.")}_aarch64\\.dmg`),
  );
  assert.match(offline.stdout, /builtin-fallback/);

  // Malicious primary URL -> rejected, falls back to safe alias on dl.vibepaw.app
  const maliciousPrimary = JSON.stringify({
    version: "1.6.12",
    downloads: {
      mac_arm64: "https://dl.vibepaw.app.evil.com/malware.dmg",
    },
    aliases: {
      mac_arm64: "https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg",
    },
  });
  const aliasRes = runDryRun({ osName: "Darwin", machine: "arm64", curlResponse: maliciousPrimary });
  assert.equal(aliasRes.status, 0);
  assert.match(aliasRes.stdout, /https:\/\/dl\.vibepaw\.app\/latest\/VibePaw-macOS-arm64\.dmg/);
  assert.doesNotMatch(aliasRes.stdout, /evil\.com/);

  // Completely malicious manifest (path traversal, explicit port & untrusted domain) -> rejected, falls back to built-in
  const fullyMalicious = JSON.stringify({
    version: "9.9.9",
    downloads: {
      mac_arm64: "https://dl.vibepaw.app:8443/releases/evil.dmg",
    },
    aliases: {
      mac_arm64: "https://github.com/Arongjun/VibePaw-evil/releases/download/v1/a.dmg",
    },
  });
  const safeRes = runDryRun({ osName: "Darwin", machine: "arm64", curlResponse: fullyMalicious });
  assert.equal(safeRes.status, 0);
  assert.match(safeRes.stdout, /builtin-fallback/);
  assert.doesNotMatch(safeRes.stdout, /evil/);

  // Allowlisted GitHub Releases URL -> accepted
  const githubManifest = JSON.stringify({
    version: "1.6.11",
    downloads: {
      mac_intel: "https://github.com/Arongjun/VibePaw/releases/download/v1.6.11/VibePaw_1.6.11_x64.dmg",
    },
  });
  const ghRes = runDryRun({ osName: "Darwin", machine: "x86_64", rosetta: "0", curlResponse: githubManifest });
  assert.equal(ghRes.status, 0);
  assert.match(ghRes.stdout, /https:\/\/github\.com\/Arongjun\/VibePaw\/releases\/download\/v1\.6\.11\/VibePaw_1\.6\.11_x64\.dmg/);

  // Non-macOS OS -> fails fast with macOS-only error
  const linux = runDryRun({ osName: "Linux", machine: "x86_64" });
  assert.notEqual(linux.status, 0);
  assert.match(linux.stderr, /macOS only/i);
});
