// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  BUILTIN_FALLBACK_MANIFEST,
  DEFAULT_FETCH_TIMEOUT_MS,
  DOWNLOADS_SECTION_HASH,
  DOWNLOAD_MANIFEST_URL,
  GITHUB_RELEASES_LATEST_URL,
  WEBSITE_DOWNLOADS_URL,
  applyDownloadAnchor,
  buildGithubDownloads,
  detectPlatform,
  detectPlatformSync,
  extractFilenameFromUrl,
  fetchDownloadManifest,
  formatVersionTag,
  getDownloadCards,
  getEffectiveManifest,
  isAllowedDownloadUrl,
  parseDownloadManifest,
  resolveDownloadPlan,
} from "../docs/download-helper.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkgVersion = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8")).version;
const [major, minor] = pkgVersion.split(".").map(Number);
const nextVersion = `${major}.${Math.max(10, minor + 1)}.11`;

function mirror(version) {
  return {
    version,
    tag: `v${version}`,
    downloads: {
      mac_arm64: `https://dl.vibepaw.app/releases/v${version}/VibePaw_${version}_aarch64.dmg`,
      mac_intel: `https://dl.vibepaw.app/releases/v${version}/VibePaw_${version}_x64.dmg`,
      windows_x64: `https://dl.vibepaw.app/releases/v${version}/VibePaw_${version}_x64-setup.exe`,
    },
  };
}

const SAMPLE_R2_MANIFEST = {
  ...mirror("1.6.11"),
  pub_date: "2026-12-09T10:00:00Z",
  base_url: "https://dl.vibepaw.app",
  aliases: {
    mac_arm64: "https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg",
    mac_intel: "https://dl.vibepaw.app/latest/VibePaw-macOS-intel.dmg",
    windows_x64: "https://dl.vibepaw.app/latest/VibePaw-Windows-x64-setup.exe",
  },
  updater_manifest: "https://dl.vibepaw.app/latest/latest.json",
};

test("BUILTIN_FALLBACK_MANIFEST matches package.json version for both dl.vibepaw.app and GitHub Releases", () => {
  assert.equal(DEFAULT_FETCH_TIMEOUT_MS, 6000);
  assert.equal(BUILTIN_FALLBACK_MANIFEST.version, pkgVersion);
  assert.equal(BUILTIN_FALLBACK_MANIFEST.tag, `v${pkgVersion}`);
  assert.equal(BUILTIN_FALLBACK_MANIFEST.versionTag, `v${pkgVersion}`);
  assert.equal(
    BUILTIN_FALLBACK_MANIFEST.downloads.mac_arm64,
    `https://dl.vibepaw.app/releases/v${pkgVersion}/VibePaw_${pkgVersion}_aarch64.dmg`,
  );
  assert.equal(
    BUILTIN_FALLBACK_MANIFEST.downloads.mac_intel,
    `https://dl.vibepaw.app/releases/v${pkgVersion}/VibePaw_${pkgVersion}_x64.dmg`,
  );
  assert.equal(
    BUILTIN_FALLBACK_MANIFEST.downloads.windows_x64,
    `https://dl.vibepaw.app/releases/v${pkgVersion}/VibePaw_${pkgVersion}_x64-setup.exe`,
  );
  assert.deepEqual(BUILTIN_FALLBACK_MANIFEST.githubDownloads, buildGithubDownloads(pkgVersion));
  assert.equal(
    BUILTIN_FALLBACK_MANIFEST.githubDownloads.mac_arm64,
    `https://github.com/Arongjun/VibePaw/releases/download/v${pkgVersion}/VibePaw_${pkgVersion}_aarch64.dmg`,
  );
  assert.equal(
    BUILTIN_FALLBACK_MANIFEST.githubDownloads.mac_intel,
    `https://github.com/Arongjun/VibePaw/releases/download/v${pkgVersion}/VibePaw_${pkgVersion}_x64.dmg`,
  );
  assert.equal(
    BUILTIN_FALLBACK_MANIFEST.githubDownloads.windows_x64,
    `https://github.com/Arongjun/VibePaw/releases/download/v${pkgVersion}/VibePaw_${pkgVersion}_x64-setup.exe`,
  );
  for (const url of Object.values(BUILTIN_FALLBACK_MANIFEST.downloads)) {
    assert.equal(isAllowedDownloadUrl(url), true);
    assert.ok(url.startsWith("https://dl.vibepaw.app/releases/"));
  }
  for (const url of Object.values(BUILTIN_FALLBACK_MANIFEST.githubDownloads)) {
    assert.equal(isAllowedDownloadUrl(url), true);
    assert.ok(url.startsWith("https://github.com/Arongjun/VibePaw/releases/download/"));
  }
});

test("detectPlatform and detectPlatformSync distinguish macOS arm64, x64, and unknown architectures", async () => {
  const macArmHints = await detectPlatform({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    platform: "MacIntel",
    maxTouchPoints: 0,
    userAgentData: {
      platform: "macOS",
      mobile: false,
      getHighEntropyValues: async () => ({ architecture: "arm", platform: "macOS" }),
    },
    webglRenderer: "",
  });
  assert.deepEqual(macArmHints, { os: "macos", arch: "arm64", confidentArch: true });

  const macIntelHints = await detectPlatform({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    platform: "MacIntel",
    maxTouchPoints: 0,
    userAgentData: {
      platform: "macOS",
      mobile: false,
      getHighEntropyValues: async () => ({ architecture: "x86", platform: "macOS" }),
    },
    webglRenderer: "",
  });
  assert.deepEqual(macIntelHints, { os: "macos", arch: "x64", confidentArch: true });

  const safariArmSync = detectPlatformSync({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
    platform: "MacIntel",
    maxTouchPoints: 0,
    webglRenderer: "Apple GPU",
  });
  assert.deepEqual(safariArmSync, { os: "macos", arch: "arm64", confidentArch: true });

  const safariIntel = await detectPlatform({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
    platform: "MacIntel",
    maxTouchPoints: 0,
    webglRenderer: "Intel(R) Iris(TM) Plus Graphics OpenGL Engine",
  });
  assert.deepEqual(safariIntel, { os: "macos", arch: "x64", confidentArch: true });

  const safariUnknown = await detectPlatform({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
    platform: "MacIntel",
    maxTouchPoints: 0,
    webglRenderer: "",
  });
  assert.deepEqual(safariUnknown, { os: "macos", arch: "unknown", confidentArch: false });
});

test("detectPlatform distinguishes Windows, Linux, iOS, iPadOS desktop-UA, and Android", async () => {
  const win = detectPlatformSync({
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    platform: "Win32",
    maxTouchPoints: 0,
  });
  assert.deepEqual(win, { os: "windows", arch: "x64", confidentArch: true });

  const linux = await detectPlatform({
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    platform: "Linux x86_64",
    maxTouchPoints: 0,
  });
  assert.deepEqual(linux, { os: "linux", arch: "unknown", confidentArch: false });

  const iphone = await detectPlatform({
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    platform: "iPhone",
    maxTouchPoints: 5,
  });
  assert.equal(iphone.os, "mobile");
  assert.equal(iphone.mobileKind, "ios");

  const ipad = await detectPlatform({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
    platform: "MacIntel",
    maxTouchPoints: 5,
    webglRenderer: "Apple GPU",
  });
  assert.equal(ipad.os, "mobile");
  assert.equal(ipad.mobileKind, "ios");

  const android = await detectPlatform({
    userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36",
    platform: "Linux armv8l",
    maxTouchPoints: 5,
  });
  assert.equal(android.os, "mobile");
  assert.equal(android.mobileKind, "android");
});

test("isAllowedDownloadUrl enforces strict dl.vibepaw.app and GitHub repo allowlist", () => {
  assert.equal(isAllowedDownloadUrl(DOWNLOAD_MANIFEST_URL), true);
  assert.equal(isAllowedDownloadUrl("https://dl.vibepaw.app/releases/v1.6.10/VibePaw_1.6.10_aarch64.dmg"), true);
  assert.equal(isAllowedDownloadUrl("https://dl.vibepaw.app/latest/VibePaw-Windows-x64-setup.exe"), true);
  assert.equal(isAllowedDownloadUrl(GITHUB_RELEASES_LATEST_URL), true);
  assert.equal(isAllowedDownloadUrl("https://github.com/Arongjun/VibePaw/releases/download/v1.6.10/VibePaw_1.6.10_x64.dmg"), true);

  assert.equal(isAllowedDownloadUrl("http://dl.vibepaw.app/latest/downloads.json"), false);
  assert.equal(isAllowedDownloadUrl("https://dl.vibepaw.app.evil.com/VibePaw.dmg"), false);
  assert.equal(isAllowedDownloadUrl("https://evil.dl.vibepaw.app/VibePaw.dmg"), false);
  assert.equal(isAllowedDownloadUrl("https://dl.vibepaw.app@evil.com/VibePaw.dmg"), false);
  assert.equal(isAllowedDownloadUrl("https://dl.vibepaw.app:8443/latest/VibePaw.dmg"), false);
  assert.equal(isAllowedDownloadUrl("https://dl.vibepaw.app/releases/../secret.dmg"), false);
  assert.equal(isAllowedDownloadUrl("https://dl.vibepaw.app/releases/%2e%2e/secret.dmg"), false);
  assert.equal(isAllowedDownloadUrl("https://github.com/Arongjun/VibePaw-evil/releases/latest"), false);
  assert.equal(isAllowedDownloadUrl("https://evil.example.com/VibePaw.exe"), false);
  assert.equal(isAllowedDownloadUrl("javascript:alert(1)"), false);
  assert.equal(isAllowedDownloadUrl("https://dl.vibepaw.app/VibePaw.dmg\n"), false);
  assert.equal(isAllowedDownloadUrl(""), false);
});

test("parseDownloadManifest derives exact versioned GitHub links and strips malicious URLs", () => {
  assert.equal(formatVersionTag("1.6.10"), "v1.6.10");
  assert.equal(formatVersionTag("v1.6.10-beta.1"), "v1.6.10-beta.1");
  assert.equal(formatVersionTag("<script>alert(1)</script>"), "");
  assert.equal(
    extractFilenameFromUrl("https://dl.vibepaw.app/releases/v1.6.10/VibePaw_1.6.10_aarch64.dmg"),
    "VibePaw_1.6.10_aarch64.dmg",
  );

  const parsed = parseDownloadManifest(SAMPLE_R2_MANIFEST);
  assert.ok(parsed);
  assert.equal(parsed.version, "1.6.11");
  assert.equal(parsed.versionTag, "v1.6.11");
  assert.equal(parsed.downloads.mac_arm64, SAMPLE_R2_MANIFEST.downloads.mac_arm64);
  assert.equal(parsed.downloads.mac_intel, SAMPLE_R2_MANIFEST.downloads.mac_intel);
  assert.equal(parsed.downloads.windows_x64, SAMPLE_R2_MANIFEST.downloads.windows_x64);
  assert.equal(
    parsed.githubDownloads.mac_arm64,
    "https://github.com/Arongjun/VibePaw/releases/download/v1.6.11/VibePaw_1.6.11_aarch64.dmg",
  );
  assert.equal(
    parsed.githubDownloads.mac_intel,
    "https://github.com/Arongjun/VibePaw/releases/download/v1.6.11/VibePaw_1.6.11_x64.dmg",
  );
  assert.equal(
    parsed.githubDownloads.windows_x64,
    "https://github.com/Arongjun/VibePaw/releases/download/v1.6.11/VibePaw_1.6.11_x64-setup.exe",
  );

  const mixed = parseDownloadManifest({
    version: "1.6.12",
    downloads: {
      mac_arm64: "https://evil.example/malware.dmg",
      windows_x64: "javascript:alert(1)",
    },
    aliases: {
      mac_arm64: "https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg",
      windows_x64: "http://dl.vibepaw.app/latest/VibePaw-Windows-x64-setup.exe",
    },
    githubDownloads: {
      mac_arm64: "https://evil.example/fake.dmg",
    },
  });
  assert.ok(mixed);
  assert.equal(mixed.downloads.mac_arm64, "https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg");
  assert.equal(mixed.downloads.windows_x64, "");
  assert.equal(
    mixed.githubDownloads.mac_arm64,
    "https://github.com/Arongjun/VibePaw/releases/download/v1.6.12/VibePaw_1.6.12_aarch64.dmg",
  );

  const fullyMalicious = parseDownloadManifest({
    version: "9.9.9",
    downloads: {
      mac_arm64: "https://evil.com/a.dmg",
      windows_x64: "https://dl.vibepaw.app.evil.com/b.exe",
    },
  });
  assert.equal(fullyMalicious, null);
  assert.equal(getEffectiveManifest(fullyMalicious), BUILTIN_FALLBACK_MANIFEST);
});

test("fetchDownloadManifest returns null on 404/CORS/timeout while resolveDownloadPlan stays dual-channel", async () => {
  const notFound = await fetchDownloadManifest({
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }),
  });
  assert.equal(notFound, null);

  const corsFail = await fetchDownloadManifest({
    fetchImpl: async () => {
      throw new TypeError("Failed to fetch");
    },
  });
  assert.equal(corsFail, null);

  const timedOut = await fetchDownloadManifest({
    timeoutMs: 25,
    fetchImpl: (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("Aborted")), { once: true });
      }),
  });
  assert.equal(timedOut, null);

  const macAfterTimeout = resolveDownloadPlan({ os: "macos", arch: "arm64", confidentArch: true }, timedOut, "zh");
  assert.equal(macAfterTimeout.href, BUILTIN_FALLBACK_MANIFEST.githubDownloads.mac_arm64);
  assert.equal(macAfterTimeout.githubHref, BUILTIN_FALLBACK_MANIFEST.githubDownloads.mac_arm64);
  assert.equal(macAfterTimeout.directHref, BUILTIN_FALLBACK_MANIFEST.downloads.mac_arm64);
  assert.equal(macAfterTimeout.directLabel, "⚡ 国内优化直连");
  assert.equal(macAfterTimeout.isGithubPrimary, true);
  assert.equal(macAfterTimeout.isDirect, false);
  assert.equal(macAfterTimeout.secondaryIsDirect, true);
  assert.equal(macAfterTimeout.recommendedCard, "mac_arm64");

  const winAfterTimeout = resolveDownloadPlan({ os: "windows", arch: "x64", confidentArch: true }, timedOut, "zh");
  assert.equal(winAfterTimeout.href, BUILTIN_FALLBACK_MANIFEST.githubDownloads.windows_x64);
  assert.equal(winAfterTimeout.githubHref, BUILTIN_FALLBACK_MANIFEST.githubDownloads.windows_x64);
  assert.equal(winAfterTimeout.directHref, BUILTIN_FALLBACK_MANIFEST.downloads.windows_x64);
  assert.equal(winAfterTimeout.isGithubPrimary, true);
  assert.equal(winAfterTimeout.isDirect, false);
  assert.equal(winAfterTimeout.secondaryIsDirect, true);

  const ok = await fetchDownloadManifest({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => SAMPLE_R2_MANIFEST }),
  });
  assert.ok(ok);
  assert.equal(ok.versionTag, "v1.6.11");
  const stale = resolveDownloadPlan({ os: "macos", arch: "arm64", confidentArch: true }, ok, "zh");
  assert.equal(stale.href, BUILTIN_FALLBACK_MANIFEST.githubDownloads.mac_arm64);
  assert.equal(stale.githubHref, stale.href);
  assert.equal(stale.directHref, "");
  assert.equal(stale.versionTag, BUILTIN_FALLBACK_MANIFEST.versionTag);
});

test("stale, mixed and partial mirrors never downgrade or cross-wire platform downloads", async () => {
  const base = BUILTIN_FALLBACK_MANIFEST;
  const stale = mirror("1.8.0");
  for (const card of getDownloadCards(stale)) {
    assert.equal(card.githubHref, base.githubDownloads[card.key]);
    assert.equal(card.versionTag, base.versionTag);
    assert.equal(card.directHref, "");
  }

  const mixed = mirror(nextVersion);
  mixed.downloads.windows_x64 = stale.downloads.windows_x64;
  delete mixed.downloads.mac_intel;
  mixed.githubDownloads = {
    mac_arm64: buildGithubDownloads("1.8.0").mac_arm64,
    windows_x64: mixed.downloads.mac_arm64,
  };
  const parsed = await fetchDownloadManifest({ fetchImpl: async () => ({ ok: true, json: async () => mixed }) });
  const [arm, intel, win] = getDownloadCards(parsed);
  assert.equal(arm.githubHref, buildGithubDownloads(nextVersion).mac_arm64);
  assert.equal(arm.directHref, mixed.downloads.mac_arm64);
  assert.equal(arm.versionTag, mixed.tag);
  assert.deepEqual(intel, getDownloadCards(null)[1]);
  assert.equal(win.directHref, "");
  assert.equal(win.githubHref, base.githubDownloads.windows_x64);
  assert.equal(win.versionTag, base.versionTag);
  const windows = resolveDownloadPlan({ os: "windows" }, parsed);
  assert.equal(windows.href, win.href);
  assert.equal(windows.secondaryHref, "");
  assert.equal(windows.secondaryLabel, "镜像待同步");
  assert.equal(windows.versionTag, win.versionTag);
  assert.equal(windows.alternates.find((a) => a.id === "mac_arm64").href, arm.href);
  const mac = resolveDownloadPlan({ os: "macos", arch: "x64" }, parsed);
  assert.equal(mac.href, intel.href);
  assert.equal(mac.versionTag, intel.versionTag);
});

test("invalid metadata, wrong installers and floating aliases cannot advertise a new release", () => {
  const future = mirror(nextVersion);
  const defaults = getDownloadCards(null);
  const invalid = [
    { ...future, tag: "v1.8.0" }, { downloads: future.downloads },
    mirror("01.10.0"), mirror("1.10.0-rc..1"), mirror("1.10.0-rc.01"),
    mirror(`${nextVersion}-beta.2`),
    { version: nextVersion, aliases: SAMPLE_R2_MANIFEST.aliases },
    { version: nextVersion, downloads: {
      mac_arm64: future.downloads.mac_intel,
      mac_intel: buildGithubDownloads(nextVersion).mac_intel,
      windows_x64: future.downloads.windows_x64.replace("_x64-setup.exe", "_x64-setup.exe.sig"),
    } },
  ];
  for (const manifest of invalid) assert.deepEqual(getDownloadCards(manifest), defaults);
  assert.deepEqual(getDownloadCards(mirror(pkgVersion)), defaults);
  assert.equal(getDownloadCards(mirror(`${pkgVersion}-rc.1`))[0].directHref, "");
});

test("resolveDownloadPlan prioritizes GitHub primary button with domestic optimized direct secondary button", () => {
  const manifest = parseDownloadManifest(mirror(nextVersion));

  // macOS Apple Silicon (zh / en)
  const macArmZh = resolveDownloadPlan({ os: "macos", arch: "arm64", confidentArch: true }, manifest, "zh");
  assert.equal(
    macArmZh.href,
    `https://github.com/Arongjun/VibePaw/releases/download/v${nextVersion}/VibePaw_${nextVersion}_aarch64.dmg`,
  );
  assert.equal(macArmZh.githubHref, macArmZh.href);
  assert.equal(macArmZh.directHref, mirror(nextVersion).downloads.mac_arm64);
  assert.equal(macArmZh.directLabel, "⚡ 国内优化直连");
  assert.equal(macArmZh.secondaryHref, mirror(nextVersion).downloads.mac_arm64);
  assert.equal(macArmZh.secondaryLabel, "⚡ 国内优化直连");
  assert.equal(macArmZh.secondaryIsDirect, true);
  assert.equal(macArmZh.isGithubPrimary, true);
  assert.equal(macArmZh.isDirect, false);
  assert.equal(macArmZh.heroLabel, "⬇ GitHub 下载 · macOS (M 芯片)");
  assert.equal(macArmZh.navLabel, `GitHub 下载 · v${nextVersion}`);
  assert.equal(macArmZh.workshopLabel, `⬇ GitHub 下载 macOS (M 芯片) · v${nextVersion}`);
  assert.match(macArmZh.hintText, /默认优先 GitHub 官方源.*国内优化直连/);
  assert.ok(macArmZh.alternates.some((a) => a.id === "mac_intel" && a.href.startsWith("https://github.com/Arongjun/VibePaw/releases/download/")));
  assert.ok(macArmZh.alternates.some((a) => a.id === "windows_x64" && a.href.startsWith("https://github.com/Arongjun/VibePaw/releases/download/")));
  assert.ok(macArmZh.alternates.some((a) => a.id === "all_downloads" && a.href === DOWNLOADS_SECTION_HASH && a.isAnchor));

  const macArmEn = resolveDownloadPlan({ os: "macos", arch: "arm64", confidentArch: true }, manifest, "en");
  assert.equal(macArmEn.heroLabel, "⬇ GitHub · macOS (M-Series)");
  assert.equal(macArmEn.navLabel, `Download · v${nextVersion}`);
  assert.equal(macArmEn.directLabel, "⚡ Direct CDN Mirror");
  assert.equal(macArmEn.directHref, mirror(nextVersion).downloads.mac_arm64);

  // macOS unknown arch -> defaults to Apple Silicon & surfaces Intel Mac clearly
  const macUnknownZh = resolveDownloadPlan({ os: "macos", arch: "unknown", confidentArch: false }, manifest, "zh");
  assert.equal(
    macUnknownZh.href,
    `https://github.com/Arongjun/VibePaw/releases/download/v${nextVersion}/VibePaw_${nextVersion}_aarch64.dmg`,
  );
  assert.equal(macUnknownZh.directHref, mirror(nextVersion).downloads.mac_arm64);
  assert.match(macUnknownZh.hintText, /Intel Mac/);
  assert.equal(macUnknownZh.alternates[0].id, "mac_intel");
  assert.match(macUnknownZh.alternates[0].label, /Intel Mac/);

  // macOS Intel
  const macIntelEn = resolveDownloadPlan({ os: "macos", arch: "x64", confidentArch: true }, manifest, "en");
  assert.equal(
    macIntelEn.href,
    `https://github.com/Arongjun/VibePaw/releases/download/v${nextVersion}/VibePaw_${nextVersion}_x64.dmg`,
  );
  assert.equal(macIntelEn.directHref, mirror(nextVersion).downloads.mac_intel);
  assert.equal(macIntelEn.directLabel, "⚡ Direct CDN Mirror");
  assert.equal(macIntelEn.recommendedCard, "mac_intel");
  assert.equal(macIntelEn.heroLabel, "⬇ GitHub · macOS (Intel)");

  // Windows (zh / en)
  const winZh = resolveDownloadPlan({ os: "windows", arch: "x64", confidentArch: true }, manifest, "zh");
  assert.equal(
    winZh.href,
    `https://github.com/Arongjun/VibePaw/releases/download/v${nextVersion}/VibePaw_${nextVersion}_x64-setup.exe`,
  );
  assert.equal(winZh.directHref, mirror(nextVersion).downloads.windows_x64);
  assert.equal(winZh.directLabel, "⚡ 国内优化直连");
  assert.equal(winZh.heroLabel, "⬇ GitHub 下载 · Windows 版");
  assert.equal(winZh.navLabel, `GitHub 下载 · v${nextVersion}`);

  const winEn = resolveDownloadPlan({ os: "windows", arch: "x64", confidentArch: true }, manifest, "en");
  assert.equal(winEn.heroLabel, "⬇ GitHub · Windows");
  assert.equal(winEn.navLabel, `Download · v${nextVersion}`);
  assert.equal(winEn.directLabel, "⚡ Direct CDN Mirror");

  // Hot-update to future version updates BOTH GitHub primary & domestic direct secondary
  const futureManifest = parseDownloadManifest({
    version: "99.0.0",
    downloads: {
      mac_arm64: "https://dl.vibepaw.app/releases/v99.0.0/VibePaw_99.0.0_aarch64.dmg",
      mac_intel: "https://dl.vibepaw.app/releases/v99.0.0/VibePaw_99.0.0_x64.dmg",
      windows_x64: "https://dl.vibepaw.app/releases/v99.0.0/VibePaw_99.0.0_x64-setup.exe",
    },
  });
  const futurePlan = resolveDownloadPlan({ os: "macos", arch: "arm64", confidentArch: true }, futureManifest, "zh");
  assert.equal(
    futurePlan.href,
    "https://github.com/Arongjun/VibePaw/releases/download/v99.0.0/VibePaw_99.0.0_aarch64.dmg",
  );
  assert.equal(
    futurePlan.directHref,
    "https://dl.vibepaw.app/releases/v99.0.0/VibePaw_99.0.0_aarch64.dmg",
  );
  assert.equal(futurePlan.navLabel, "GitHub 下载 · v99.0.0");

  // Mobile -> primary guides to #downloads, parallel secondary is GitHub Releases
  const mobileZh = resolveDownloadPlan({ os: "mobile", mobileKind: "ios", arch: "unknown", confidentArch: false }, null, "zh");
  assert.equal(mobileZh.href, DOWNLOADS_SECTION_HASH);
  assert.equal(mobileZh.githubHref, GITHUB_RELEASES_LATEST_URL);
  assert.equal(mobileZh.secondaryHref, GITHUB_RELEASES_LATEST_URL);
  assert.equal(mobileZh.secondaryLabel, "GitHub Releases");
  assert.equal(mobileZh.secondaryIsDirect, false);
  assert.equal(mobileZh.directHref, "");
  assert.equal(mobileZh.isAnchor, true);
  assert.equal(mobileZh.copySiteOnMobile, true);
  assert.equal(mobileZh.alternates.filter((a) => a.href.startsWith("https://github.com/Arongjun/VibePaw/releases/download/")).length, 3);
  assert.equal(mobileZh.alternates.filter((a) => a.directHref && a.directHref.startsWith("https://dl.vibepaw.app/")).length, 3);

  const mobileWorkshopEn = resolveDownloadPlan(
    { os: "mobile", mobileKind: "android", arch: "unknown", confidentArch: false },
    null,
    "en",
    { downloadsHref: WEBSITE_DOWNLOADS_URL },
  );
  assert.equal(mobileWorkshopEn.href, WEBSITE_DOWNLOADS_URL);
  assert.equal(mobileWorkshopEn.secondaryHref, GITHUB_RELEASES_LATEST_URL);
  assert.equal(mobileWorkshopEn.secondaryLabel, "GitHub Releases");
  assert.equal(mobileWorkshopEn.isAnchor, false);

  // Linux & Unknown OS -> primary guides to #downloads, parallel secondary is GitHub Releases
  const linuxEn = resolveDownloadPlan({ os: "linux", arch: "unknown", confidentArch: false }, null, "en");
  assert.equal(linuxEn.href, DOWNLOADS_SECTION_HASH);
  assert.equal(linuxEn.githubHref, GITHUB_RELEASES_LATEST_URL);
  assert.equal(linuxEn.secondaryHref, GITHUB_RELEASES_LATEST_URL);
  assert.equal(linuxEn.secondaryLabel, "GitHub Releases");
  assert.equal(linuxEn.isAnchor, true);

  const unknownZh = resolveDownloadPlan({ os: "unknown", arch: "unknown", confidentArch: false }, null, "zh");
  assert.equal(unknownZh.href, DOWNLOADS_SECTION_HASH);
  assert.equal(unknownZh.githubHref, GITHUB_RELEASES_LATEST_URL);
  assert.equal(unknownZh.secondaryHref, GITHUB_RELEASES_LATEST_URL);
  assert.equal(unknownZh.secondaryLabel, "GitHub Releases");
  assert.equal(unknownZh.isAnchor, true);
});

test("getDownloadCards provides GitHub primary and domestic direct mirror URLs and applyDownloadAnchor manages targets", () => {
  const defaultCards = getDownloadCards(null);
  assert.equal(defaultCards.length, 3);
  assert.deepEqual(
    defaultCards.map((c) => c.key),
    ["mac_arm64", "mac_intel", "windows_x64"],
  );
  assert.equal(defaultCards[0].filename, `VibePaw_${pkgVersion}_aarch64.dmg`);
  assert.equal(defaultCards[0].href, BUILTIN_FALLBACK_MANIFEST.githubDownloads.mac_arm64);
  assert.equal(defaultCards[0].githubHref, BUILTIN_FALLBACK_MANIFEST.githubDownloads.mac_arm64);
  assert.equal(defaultCards[0].directHref, BUILTIN_FALLBACK_MANIFEST.downloads.mac_arm64);
  assert.equal(defaultCards[1].githubHref, BUILTIN_FALLBACK_MANIFEST.githubDownloads.mac_intel);
  assert.equal(defaultCards[1].directHref, BUILTIN_FALLBACK_MANIFEST.downloads.mac_intel);
  assert.equal(defaultCards[2].githubHref, BUILTIN_FALLBACK_MANIFEST.githubDownloads.windows_x64);
  assert.equal(defaultCards[2].directHref, BUILTIN_FALLBACK_MANIFEST.downloads.windows_x64);

  const updatedCards = getDownloadCards(parseDownloadManifest(mirror(nextVersion)));
  assert.equal(updatedCards[0].filename, `VibePaw_${nextVersion}_aarch64.dmg`);
  assert.equal(
    updatedCards[0].href,
    `https://github.com/Arongjun/VibePaw/releases/download/v${nextVersion}/VibePaw_${nextVersion}_aarch64.dmg`,
  );
  assert.equal(updatedCards[0].directHref, mirror(nextVersion).downloads.mac_arm64);
  assert.equal(
    updatedCards[2].githubHref,
    `https://github.com/Arongjun/VibePaw/releases/download/v${nextVersion}/VibePaw_${nextVersion}_x64-setup.exe`,
  );
  assert.equal(updatedCards[2].directHref, mirror(nextVersion).downloads.windows_x64);

  const makeMockAnchor = () => {
    const attrs = new Map();
    return {
      href: "",
      textContent: "",
      attrs,
      setAttribute(k, v) { attrs.set(k, v); },
      removeAttribute(k) { attrs.delete(k); },
    };
  };

  const anchorEl = makeMockAnchor();
  anchorEl.setAttribute("target", "_blank");
  anchorEl.setAttribute("rel", "noopener");
  applyDownloadAnchor(anchorEl, { href: "#downloads", isDirect: false, isAnchor: true }, "查看全平台下载");
  assert.equal(anchorEl.href, "#downloads");
  assert.equal(anchorEl.attrs.has("target"), false);
  assert.equal(anchorEl.attrs.has("rel"), false);

  const directEl = makeMockAnchor();
  directEl.setAttribute("target", "_blank");
  applyDownloadAnchor(
    directEl,
    { href: BUILTIN_FALLBACK_MANIFEST.downloads.mac_arm64, isDirect: true, isAnchor: false },
    "⚡ 国内优化直连",
  );
  assert.equal(directEl.attrs.has("target"), false);
  assert.equal(directEl.attrs.get("rel"), "noopener");

  const ghEl = makeMockAnchor();
  applyDownloadAnchor(
    ghEl,
    { href: BUILTIN_FALLBACK_MANIFEST.githubDownloads.mac_arm64, isDirect: false, isAnchor: false },
    "⬇ GitHub 下载 · macOS (M 芯片)",
  );
  assert.equal(ghEl.attrs.get("target"), "_blank");
  assert.equal(ghEl.attrs.get("rel"), "noopener");

  const extEl = makeMockAnchor();
  applyDownloadAnchor(extEl, { href: WEBSITE_DOWNLOADS_URL, isDirect: false, isAnchor: false }, "All Downloads");
  assert.equal(extEl.attrs.get("target"), "_blank");
  assert.equal(extEl.attrs.get("rel"), "noopener");
});
