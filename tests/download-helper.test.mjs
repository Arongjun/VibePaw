// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import {
  DOWNLOAD_MANIFEST_URL,
  GITHUB_RELEASES_LATEST_URL,
  detectPlatform,
  fetchDownloadManifest,
  formatVersionTag,
  isAllowedDownloadUrl,
  parseDownloadManifest,
  resolveDownloadPlan,
} from "../docs/download-helper.js";

const SAMPLE_R2_MANIFEST = {
  version: "1.6.4",
  tag: "v1.6.4",
  pub_date: "2026-12-08T10:00:00Z",
  base_url: "https://dl.vibepaw.app",
  downloads: {
    mac_arm64: "https://dl.vibepaw.app/releases/v1.6.4/VibePaw_1.6.4_aarch64.dmg",
    mac_intel: "https://dl.vibepaw.app/releases/v1.6.4/VibePaw_1.6.4_x64.dmg",
    windows_x64: "https://dl.vibepaw.app/releases/v1.6.4/VibePaw_1.6.4_x64-setup.exe",
  },
  aliases: {
    mac_arm64: "https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg",
    mac_intel: "https://dl.vibepaw.app/latest/VibePaw-macOS-intel.dmg",
    windows_x64: "https://dl.vibepaw.app/latest/VibePaw-Windows-x64-setup.exe",
  },
  updater_manifest: "https://dl.vibepaw.app/latest/latest.json",
};

test("detectPlatform distinguishes macOS arm64, x64, and unknown architectures", async () => {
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

  // Safari on Apple Silicon (frozen Intel UA, WebGL reports "Apple GPU")
  const safariArm = await detectPlatform({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
    platform: "MacIntel",
    maxTouchPoints: 0,
    webglRenderer: "Apple GPU",
  });
  assert.deepEqual(safariArm, { os: "macos", arch: "arm64", confidentArch: true });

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
  const win = await detectPlatform({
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
  assert.equal(isAllowedDownloadUrl("https://dl.vibepaw.app/releases/v1.6.4/VibePaw_1.6.4_aarch64.dmg"), true);
  assert.equal(isAllowedDownloadUrl("https://dl.vibepaw.app/latest/VibePaw-Windows-x64-setup.exe"), true);
  assert.equal(isAllowedDownloadUrl(GITHUB_RELEASES_LATEST_URL), true);
  assert.equal(isAllowedDownloadUrl("https://github.com/Arongjun/VibePaw/releases/download/v1.6.4/VibePaw_1.6.4_x64.dmg"), true);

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
  assert.equal(formatVersionTag("1.6.4"), "v1.6.4");
  assert.equal(formatVersionTag("v1.6.4-beta.1"), "v1.6.4-beta.1");
  assert.equal(formatVersionTag("<script>alert(1)</script>"), "");

  const parsed = parseDownloadManifest(SAMPLE_R2_MANIFEST);
  assert.ok(parsed);
  assert.equal(parsed.version, "1.6.4");
  assert.equal(parsed.versionTag, "v1.6.4");
  assert.equal(parsed.downloads.mac_arm64, SAMPLE_R2_MANIFEST.downloads.mac_arm64);
  assert.equal(parsed.downloads.mac_intel, SAMPLE_R2_MANIFEST.downloads.mac_intel);
  assert.equal(parsed.downloads.windows_x64, SAMPLE_R2_MANIFEST.downloads.windows_x64);

  // Malicious primary URL should fall back to safe alias; completely evil manifest returns null
  const mixed = parseDownloadManifest({
    version: "1.6.5",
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
});

test("fetchDownloadManifest gracefully degrades to null on 404, CORS failure, and timeout", async () => {
  // 404 (R2 not uploaded yet)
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

  // Timeout abort
  const timedOut = await fetchDownloadManifest({
    timeoutMs: 25,
    fetchImpl: (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("Aborted")), { once: true });
      }),
  });
  assert.equal(timedOut, null);

  // Happy path
  const ok = await fetchDownloadManifest({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => SAMPLE_R2_MANIFEST }),
  });
  assert.ok(ok);
  assert.equal(ok.versionTag, "v1.6.4");
});

test("resolveDownloadPlan generates accurate bilingual CTA plans and safe GitHub Releases fallbacks", () => {
  const manifest = parseDownloadManifest(SAMPLE_R2_MANIFEST);

  // macOS Apple Silicon (zh / en)
  const macArmZh = resolveDownloadPlan({ os: "macos", arch: "arm64", confidentArch: true }, manifest, "zh");
  assert.equal(macArmZh.href, SAMPLE_R2_MANIFEST.downloads.mac_arm64);
  assert.equal(macArmZh.isDirect, true);
  assert.match(macArmZh.heroLabel, /macOS \(Apple Silicon\).*v1\.6\.4/);
  assert.ok(macArmZh.alternates.some((a) => a.id === "mac_intel"));
  assert.ok(macArmZh.alternates.some((a) => a.id === "releases" && a.href === GITHUB_RELEASES_LATEST_URL));

  const macArmEn = resolveDownloadPlan({ os: "macos", arch: "arm64", confidentArch: true }, manifest, "en");
  assert.match(macArmEn.heroLabel, /Download macOS \(Apple Silicon\).*v1\.6\.4/);

  // macOS unknown arch -> defaults to Apple Silicon & surfaces Intel Mac clearly
  const macUnknownZh = resolveDownloadPlan({ os: "macos", arch: "unknown", confidentArch: false }, manifest, "zh");
  assert.equal(macUnknownZh.href, SAMPLE_R2_MANIFEST.downloads.mac_arm64);
  assert.match(macUnknownZh.hintText, /Intel Mac/);
  assert.equal(macUnknownZh.alternates[0].id, "mac_intel");
  assert.match(macUnknownZh.alternates[0].label, /Intel Mac/);

  // macOS Intel
  const macIntelEn = resolveDownloadPlan({ os: "macos", arch: "x64", confidentArch: true }, manifest, "en");
  assert.equal(macIntelEn.href, SAMPLE_R2_MANIFEST.downloads.mac_intel);
  assert.match(macIntelEn.heroLabel, /Download macOS \(Intel\).*v1\.6\.4/);

  // Windows (zh / en)
  const winZh = resolveDownloadPlan({ os: "windows", arch: "x64", confidentArch: true }, manifest, "zh");
  assert.equal(winZh.href, SAMPLE_R2_MANIFEST.downloads.windows_x64);
  assert.equal(winZh.isDirect, true);
  assert.match(winZh.heroLabel, /高速直连下载 Windows 版.*v1\.6\.4/);

  const winEn = resolveDownloadPlan({ os: "windows", arch: "x64", confidentArch: true }, manifest, "en");
  assert.match(winEn.heroLabel, /Download for Windows.*v1\.6\.4/);

  // Mobile & Linux never push desktop binaries
  const mobileZh = resolveDownloadPlan({ os: "mobile", mobileKind: "ios", arch: "unknown", confidentArch: false }, manifest, "zh");
  assert.equal(mobileZh.href, GITHUB_RELEASES_LATEST_URL);
  assert.equal(mobileZh.isDirect, false);
  assert.equal(mobileZh.copySiteOnMobile, true);
  assert.match(mobileZh.heroLabel, /查看桌面版发布页/);

  const linuxEn = resolveDownloadPlan({ os: "linux", arch: "unknown", confidentArch: false }, manifest, "en");
  assert.equal(linuxEn.href, GITHUB_RELEASES_LATEST_URL);
  assert.equal(linuxEn.isDirect, false);
  assert.match(linuxEn.heroLabel, /View Releases/);

  // R2 unavailable (manifest === null) -> clean fallback to GitHub Releases
  const fallbackZh = resolveDownloadPlan({ os: "macos", arch: "arm64", confidentArch: true }, null, "zh");
  assert.equal(fallbackZh.href, GITHUB_RELEASES_LATEST_URL);
  assert.equal(fallbackZh.isDirect, false);
  assert.equal(fallbackZh.heroLabel, "⬇ 免费下载桌面版");
});
