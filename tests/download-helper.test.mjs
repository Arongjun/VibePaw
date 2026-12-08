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

const SAMPLE_R2_MANIFEST = {
  version: "1.6.11",
  tag: "v1.6.11",
  pub_date: "2026-12-09T10:00:00Z",
  base_url: "https://dl.vibepaw.app",
  downloads: {
    mac_arm64: "https://dl.vibepaw.app/releases/v1.6.11/VibePaw_1.6.11_aarch64.dmg",
    mac_intel: "https://dl.vibepaw.app/releases/v1.6.11/VibePaw_1.6.11_x64.dmg",
    windows_x64: "https://dl.vibepaw.app/releases/v1.6.11/VibePaw_1.6.11_x64-setup.exe",
  },
  aliases: {
    mac_arm64: "https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg",
    mac_intel: "https://dl.vibepaw.app/latest/VibePaw-macOS-intel.dmg",
    windows_x64: "https://dl.vibepaw.app/latest/VibePaw-Windows-x64-setup.exe",
  },
  updater_manifest: "https://dl.vibepaw.app/latest/latest.json",
};

test("BUILTIN_FALLBACK_MANIFEST matches package.json version, uses dl.vibepaw.app, and relaxes fetch timeout to 6000ms", () => {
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
  for (const url of Object.values(BUILTIN_FALLBACK_MANIFEST.downloads)) {
    assert.equal(isAllowedDownloadUrl(url), true);
    assert.ok(url.startsWith("https://dl.vibepaw.app/releases/"));
  }
});

test("detectPlatform and detectPlatformSync distinguish macOS arm64, x64, and unknown architectures", async () => {
  // Chrome/Edge Client Hints -> arm64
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

  // Chrome/Edge Client Hints -> x86 (Intel)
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

  // Safari on Apple Silicon (0ms sync via WebGL "Apple GPU")
  const safariArmSync = detectPlatformSync({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
    platform: "MacIntel",
    maxTouchPoints: 0,
    webglRenderer: "Apple GPU",
  });
  assert.deepEqual(safariArmSync, { os: "macos", arch: "arm64", confidentArch: true });

  // Safari on Intel Mac (WebGL reports Intel Iris)
  const safariIntel = await detectPlatform({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
    platform: "MacIntel",
    maxTouchPoints: 0,
    webglRenderer: "Intel(R) Iris(TM) Plus Graphics OpenGL Engine",
  });
  assert.deepEqual(safariIntel, { os: "macos", arch: "x64", confidentArch: true });

  // Safari / Firefox with WebGL unavailable -> arch unknown (do not misclassify as Intel from frozen UA)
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

  // iPadOS 13+ masquerading as Macintosh with touch points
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
  // Valid URLs
  assert.equal(isAllowedDownloadUrl(DOWNLOAD_MANIFEST_URL), true);
  assert.equal(isAllowedDownloadUrl("https://dl.vibepaw.app/releases/v1.6.10/VibePaw_1.6.10_aarch64.dmg"), true);
  assert.equal(isAllowedDownloadUrl("https://dl.vibepaw.app/latest/VibePaw-Windows-x64-setup.exe"), true);
  assert.equal(isAllowedDownloadUrl(GITHUB_RELEASES_LATEST_URL), true);
  assert.equal(isAllowedDownloadUrl("https://github.com/Arongjun/VibePaw/releases/download/v1.6.10/VibePaw_1.6.10_x64.dmg"), true);

  // Blocked / malicious URLs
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

test("parseDownloadManifest validates version formatting, aliases fallback, and strips malicious URLs", () => {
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

  // Malicious primary URL falls back to safe alias; completely evil manifest returns null (and getEffectiveManifest falls back to BUILTIN_FALLBACK_MANIFEST)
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
  });
  assert.ok(mixed);
  assert.equal(mixed.downloads.mac_arm64, "https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg");
  assert.equal(mixed.downloads.windows_x64, "");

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

test("fetchDownloadManifest returns null on 404/CORS/timeout while resolveDownloadPlan stays 100% on dl.vibepaw.app", async () => {
  // 404
  const notFound = await fetchDownloadManifest({
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }),
  });
  assert.equal(notFound, null);

  // Network / CORS TypeError
  const corsFail = await fetchDownloadManifest({
    fetchImpl: async () => {
      throw new TypeError("Failed to fetch");
    },
  });
  assert.equal(corsFail, null);

  // Timeout abort (simulates domestic cold-handshake timeout or offline)
  const timedOut = await fetchDownloadManifest({
    timeoutMs: 25,
    fetchImpl: (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("Aborted")), { once: true });
      }),
  });
  assert.equal(timedOut, null);

  // Even when downloads.json timed out (null), macOS & Windows STILL resolve directly to dl.vibepaw.app!
  const macAfterTimeout = resolveDownloadPlan({ os: "macos", arch: "arm64", confidentArch: true }, timedOut, "zh");
  assert.equal(macAfterTimeout.href, BUILTIN_FALLBACK_MANIFEST.downloads.mac_arm64);
  assert.equal(macAfterTimeout.isDirect, true);
  assert.equal(macAfterTimeout.recommendedCard, "mac_arm64");
  assert.ok(macAfterTimeout.href.startsWith("https://dl.vibepaw.app/"));
  assert.notEqual(macAfterTimeout.href, GITHUB_RELEASES_LATEST_URL);

  const winAfterTimeout = resolveDownloadPlan({ os: "windows", arch: "x64", confidentArch: true }, timedOut, "zh");
  assert.equal(winAfterTimeout.href, BUILTIN_FALLBACK_MANIFEST.downloads.windows_x64);
  assert.equal(winAfterTimeout.isDirect, true);
  assert.equal(winAfterTimeout.recommendedCard, "windows_x64");
  assert.ok(winAfterTimeout.href.startsWith("https://dl.vibepaw.app/"));

  // Happy path hot-update to newer version from remote downloads.json
  const ok = await fetchDownloadManifest({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => SAMPLE_R2_MANIFEST }),
  });
  assert.ok(ok);
  assert.equal(ok.versionTag, "v1.6.11");
  const hotUpdated = resolveDownloadPlan({ os: "macos", arch: "arm64", confidentArch: true }, ok, "zh");
  assert.equal(hotUpdated.href, SAMPLE_R2_MANIFEST.downloads.mac_arm64);
  assert.match(hotUpdated.heroLabel, /v1\.6\.11/);
});

test("resolveDownloadPlan keeps 0ms dl.vibepaw.app links and never forces mobile, Linux, or unknown OS to GitHub", () => {
  const manifest = parseDownloadManifest(SAMPLE_R2_MANIFEST);

  // macOS Apple Silicon (zh / en)
  const macArmZh = resolveDownloadPlan({ os: "macos", arch: "arm64", confidentArch: true }, manifest, "zh");
  assert.equal(macArmZh.href, SAMPLE_R2_MANIFEST.downloads.mac_arm64);
  assert.equal(macArmZh.isDirect, true);
  assert.equal(macArmZh.recommendedCard, "mac_arm64");
  assert.match(macArmZh.heroLabel, /免代理直连.*macOS \(M 芯片\).*v1\.6\.11/);
  assert.ok(macArmZh.alternates.some((a) => a.id === "mac_intel" && a.href.startsWith("https://dl.vibepaw.app/")));
  assert.ok(macArmZh.alternates.some((a) => a.id === "releases" && a.label === "GitHub 备用" && a.href === GITHUB_RELEASES_LATEST_URL));

  const macArmEn = resolveDownloadPlan({ os: "macos", arch: "arm64", confidentArch: true }, manifest, "en");
  assert.match(macArmEn.heroLabel, /Direct Mirror.*macOS \(Apple Silicon\).*v1\.6\.11/);
  assert.ok(macArmEn.alternates.some((a) => a.id === "releases" && a.label === "GitHub Mirror"));

  // macOS unknown arch -> defaults to Apple Silicon & surfaces Intel Mac clearly
  const macUnknownZh = resolveDownloadPlan({ os: "macos", arch: "unknown", confidentArch: false }, manifest, "zh");
  assert.equal(macUnknownZh.href, SAMPLE_R2_MANIFEST.downloads.mac_arm64);
  assert.match(macUnknownZh.hintText, /Intel Mac/);
  assert.equal(macUnknownZh.alternates[0].id, "mac_intel");
  assert.match(macUnknownZh.alternates[0].label, /Intel Mac/);

  // macOS Intel
  const macIntelEn = resolveDownloadPlan({ os: "macos", arch: "x64", confidentArch: true }, manifest, "en");
  assert.equal(macIntelEn.href, SAMPLE_R2_MANIFEST.downloads.mac_intel);
  assert.equal(macIntelEn.recommendedCard, "mac_intel");
  assert.match(macIntelEn.heroLabel, /Direct Mirror.*macOS \(Intel\).*v1\.6\.11/);

  // Windows (zh / en)
  const winZh = resolveDownloadPlan({ os: "windows", arch: "x64", confidentArch: true }, manifest, "zh");
  assert.equal(winZh.href, SAMPLE_R2_MANIFEST.downloads.windows_x64);
  assert.equal(winZh.isDirect, true);
  assert.equal(winZh.recommendedCard, "windows_x64");
  assert.match(winZh.heroLabel, /免代理直连.*Windows 版.*v1\.6\.11/);

  const winEn = resolveDownloadPlan({ os: "windows", arch: "x64", confidentArch: true }, manifest, "en");
  assert.match(winEn.heroLabel, /Direct Mirror.*Windows.*v1\.6\.11/);

  // Mobile: points to #downloads (or https://vibepaw.app/#downloads on workshop), retains copySiteOnMobile + all 3 dl.vibepaw.app direct links + GitHub 备用
  const mobileZh = resolveDownloadPlan({ os: "mobile", mobileKind: "ios", arch: "unknown", confidentArch: false }, null, "zh");
  assert.equal(mobileZh.href, DOWNLOADS_SECTION_HASH);
  assert.equal(mobileZh.isAnchor, true);
  assert.equal(mobileZh.isDirect, false);
  assert.equal(mobileZh.copySiteOnMobile, true);
  assert.notEqual(mobileZh.href, GITHUB_RELEASES_LATEST_URL);
  assert.equal(mobileZh.alternates.filter((a) => a.isDirect && a.href.startsWith("https://dl.vibepaw.app/")).length, 3);
  assert.ok(mobileZh.alternates.some((a) => a.id === "releases" && a.label === "GitHub 备用"));

  const mobileWorkshopEn = resolveDownloadPlan(
    { os: "mobile", mobileKind: "android", arch: "unknown", confidentArch: false },
    null,
    "en",
    { downloadsHref: WEBSITE_DOWNLOADS_URL },
  );
  assert.equal(mobileWorkshopEn.href, WEBSITE_DOWNLOADS_URL);
  assert.equal(mobileWorkshopEn.isAnchor, false);

  // Linux: points to #downloads, never forces GitHub Releases
  const linuxEn = resolveDownloadPlan({ os: "linux", arch: "unknown", confidentArch: false }, null, "en");
  assert.equal(linuxEn.href, DOWNLOADS_SECTION_HASH);
  assert.equal(linuxEn.isAnchor, true);
  assert.notEqual(linuxEn.href, GITHUB_RELEASES_LATEST_URL);
  assert.equal(linuxEn.alternates.filter((a) => a.isDirect && a.href.startsWith("https://dl.vibepaw.app/")).length, 3);

  // Unknown OS: points to #downloads, never forces GitHub Releases
  const unknownZh = resolveDownloadPlan({ os: "unknown", arch: "unknown", confidentArch: false }, null, "zh");
  assert.equal(unknownZh.href, DOWNLOADS_SECTION_HASH);
  assert.equal(unknownZh.isAnchor, true);
  assert.notEqual(unknownZh.href, GITHUB_RELEASES_LATEST_URL);
  assert.equal(unknownZh.alternates.filter((a) => a.isDirect && a.href.startsWith("https://dl.vibepaw.app/")).length, 3);
});

test("getDownloadCards and applyDownloadAnchor keep cards synced and anchor targets clean", () => {
  const defaultCards = getDownloadCards(null);
  assert.equal(defaultCards.length, 3);
  assert.deepEqual(
    defaultCards.map((c) => c.key),
    ["mac_arm64", "mac_intel", "windows_x64"],
  );
  assert.equal(defaultCards[0].filename, `VibePaw_${pkgVersion}_aarch64.dmg`);
  assert.equal(defaultCards[1].filename, `VibePaw_${pkgVersion}_x64.dmg`);
  assert.equal(defaultCards[2].filename, `VibePaw_${pkgVersion}_x64-setup.exe`);

  const updatedCards = getDownloadCards(parseDownloadManifest(SAMPLE_R2_MANIFEST));
  assert.equal(updatedCards[0].filename, "VibePaw_1.6.11_aarch64.dmg");
  assert.equal(updatedCards[2].href, SAMPLE_R2_MANIFEST.downloads.windows_x64);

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

  // In-page #downloads anchor removes target & rel
  const anchorEl = makeMockAnchor();
  anchorEl.setAttribute("target", "_blank");
  anchorEl.setAttribute("rel", "noopener");
  applyDownloadAnchor(anchorEl, { href: "#downloads", isDirect: false, isAnchor: true }, "直连下载");
  assert.equal(anchorEl.href, "#downloads");
  assert.equal(anchorEl.attrs.has("target"), false);
  assert.equal(anchorEl.attrs.has("rel"), false);

  // Direct dl.vibepaw.app binary download removes target=_blank, preserves rel=noopener
  const directEl = makeMockAnchor();
  directEl.setAttribute("target", "_blank");
  applyDownloadAnchor(
    directEl,
    { href: BUILTIN_FALLBACK_MANIFEST.downloads.mac_arm64, isDirect: true, isAnchor: false },
    "⬇ 免代理直连",
  );
  assert.equal(directEl.attrs.has("target"), false);
  assert.equal(directEl.attrs.get("rel"), "noopener");

  // External workshop -> website/#downloads sets target=_blank rel=noopener
  const extEl = makeMockAnchor();
  applyDownloadAnchor(extEl, { href: WEBSITE_DOWNLOADS_URL, isDirect: false, isAnchor: false }, "Direct Downloads");
  assert.equal(extEl.attrs.get("target"), "_blank");
  assert.equal(extEl.attrs.get("rel"), "noopener");
});
