// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import {
  REQUIRED_PLATFORM_KEYS,
  checkPromotion,
  releaseNotes,
  renderCask,
  finalizeLatestJson,
  resolveReleaseMetadata,
} from "../scripts/finalize-latest-json.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKFLOW_PATH = path.join(REPO_ROOT, ".github", "workflows", "release.yml");

function createMinisignKeyPair(keyIdHex = "B1C2D3E4F5061728") {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const rawPublicKey = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
  const keyId = Buffer.from(keyIdHex, "hex").reverse();
  const pubPayload = Buffer.concat([Buffer.from("Ed", "ascii"), keyId, rawPublicKey]);
  const pubText = [
    `untrusted comment: minisign public key: ${keyIdHex.toUpperCase()}`,
    pubPayload.toString("base64"),
    "",
  ].join("\n");
  return {
    privateKey,
    keyId,
    tauriPubkey: Buffer.from(pubText, "utf8").toString("base64"),
  };
}

function signMinisign(data, keyPair, trustedComment) {
  const payload = crypto.createHash("blake2b512").update(data).digest();
  const sig = crypto.sign(null, payload, keyPair.privateKey);
  const globalSig = crypto.sign(
    null,
    Buffer.concat([sig, Buffer.from(trustedComment, "utf8")]),
    keyPair.privateKey,
  );
  const sigBin = Buffer.concat([Buffer.from("ED", "ascii"), keyPair.keyId, sig]);
  const text = [
    "untrusted comment: signature from test tauri secret key",
    sigBin.toString("base64"),
    `trusted comment: ${trustedComment}`,
    globalSig.toString("base64"),
    "",
  ].join("\n");
  return Buffer.from(text, "utf8").toString("base64");
}

function buildAppTarGz(version) {
  const plistXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<plist version="1.0"><dict>',
    `<key>CFBundleShortVersionString</key><string>${version}</string>`,
    `<key>CFBundleVersion</key><string>${version}</string>`,
    "</dict></plist>",
  ].join("\n");
  const content = Buffer.from(plistXml, "utf8");
  const header = Buffer.alloc(512, 0);
  header.write("VibePaw.app/Contents/Info.plist", 0, 100, "utf8");
  header.write("0000644\0", 100, 8, "ascii");
  header.write("0000000\0", 108, 8, "ascii");
  header.write("0000000\0", 116, 8, "ascii");
  header.write(`${content.length.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
  header.write("00000000000\0", 136, 12, "ascii");
  header.write("        ", 148, 8, "ascii");
  header[156] = "0".charCodeAt(0);
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  let checksum = 0;
  for (let i = 0; i < 512; i += 1) checksum += header[i];
  header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  const padded = Buffer.alloc(Math.ceil(content.length / 512) * 512, 0);
  content.copy(padded);
  return zlib.gzipSync(Buffer.concat([header, padded, Buffer.alloc(1024, 0)]));
}

test("release.yml uploads to draft releases and publishes atomically strictly after latest.json upload", () => {
  const yaml = fs.readFileSync(WORKFLOW_PATH, "utf8");

  // 1. Draft release mode enabled on tauri-action
  assert.match(yaml, /^\s*releaseDraft:\s*true\b/m, "tauri-action must set releaseDraft: true");
  assert.doesNotMatch(yaml, /^\s*releaseDraft:\s*false\b/m, "releaseDraft: false must not appear");

  // 2. finalize-latest-json verifies latest.json -> uploads latest.json -> publishes (--draft=false --latest)
  const finalizeStart = yaml.indexOf("  finalize-latest-json:");
  assert.ok(finalizeStart > 0);
  assert.doesNotMatch(yaml, /\br2\b|r2_|cloudflare|wrangler/i);
  assert.match(yaml, /^concurrency:\s+group: vibepaw-release\s+cancel-in-progress: false/m);
  assert.match(yaml, /releaseBody: \$\{\{ needs\.preflight\.outputs\.notes \}\}/);
  assert.doesNotMatch(yaml, /v1\.9\.5/);
  assert.match(yaml, /test "\$GITHUB_REF_TYPE" = tag/);
  assert.match(yaml, /--changelog CHANGELOG.md/);
  assert.match(yaml, /writeBuildDigest/);
  assert.match(yaml, /--pattern '\*\.dmg'/);
  assert.match(yaml, /--pattern '\*\.sha256'/);
  assert.match(yaml, /--pattern '\*-setup.exe'/);
  assert.match(yaml, /--pattern '\*\.sig'/);
  assert.match(yaml, /--latest-tag "\$latest"/);
  assert.match(yaml, /--notes-file .*notes.md/);
  assert.match(yaml, /--cask-template scripts\/homebrew-cask.rb/);
  assert.match(yaml, /^permissions:\s+contents: read/m);
  assert.equal(yaml.match(/contents: write/g).length, 2);
  const finalizeBlock = yaml.slice(finalizeStart);
  const verifyIdx = finalizeBlock.indexOf("node scripts/finalize-latest-json.mjs");
  const uploadIdx = finalizeBlock.indexOf('gh release upload "$RELEASE_TAG" latest.json');
  const publishIdx = finalizeBlock.indexOf('gh release edit "$RELEASE_TAG"');

  assert.ok(verifyIdx > 0, "finalize-latest-json must run scripts/finalize-latest-json.mjs");
  assert.ok(uploadIdx > verifyIdx, "latest.json upload must happen strictly after verification");
  assert.ok(publishIdx > uploadIdx, "atomic publish must happen strictly after latest.json upload");

  assert.ok(finalizeBlock.lastIndexOf("checkPromotion(") > uploadIdx);
  assert.ok(finalizeBlock.lastIndexOf("checkPromotion(") < publishIdx);
  const publishSegment = finalizeBlock.slice(publishIdx);
  assert.match(publishSegment, /--draft=false\b/, "atomic publish must set --draft=false");
  assert.match(publishSegment, /--latest\b/, "atomic publish must set --latest");
});

test("release.yml preserves all pinned 40-char Action SHAs and macOS codesign gate", () => {
  const yaml = fs.readFileSync(WORKFLOW_PATH, "utf8");

  // Every `uses:` entry must pin a full 40-char lowercase hex commit SHA
  const usesMatches = [...yaml.matchAll(/^\s*-?\s*uses:\s*([^\s#]+)/gm)];
  assert.ok(usesMatches.length >= 9, `expected pinned actions in release.yml, got ${usesMatches.length}`);
  for (const [, ref] of usesMatches) {
    assert.match(
      ref,
      /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/,
      `GitHub Action must be pinned to a 40-char commit SHA: ${ref}`,
    );
  }

  // Verify macOS bundle codesign gate remains intact
  assert.ok(yaml.includes("Verify macOS bundle codesign gate"), "macOS codesign gate step missing");
  assert.ok(
    yaml.includes('codesign --verify --deep --strict --verbose=4 "$app_path"'),
    "strict deep codesign verification command missing",
  );
  assert.ok(yaml.includes("Identifier=com.arong.vibepaw"), "codesign Identifier check missing");
  assert.ok(yaml.includes("Sealed Resources version=2"), "codesign Sealed Resources check missing");
});

test("finalize-latest-json.mjs supports draft releases from both gh release view and REST releases list", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibepaw-draft-release-test-"));
  try {
    const version = "1.6.13";
    const tag = `v${version}`;
    const kp = createMinisignKeyPair();
    const assetsDir = path.join(dir, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });

    const macArmBytes = buildAppTarGz(version);
    const macX64Bytes = buildAppTarGz(version);
    const winName = `VibePaw_${version}_x64-setup.exe`;
    const winBytes = Buffer.from(`win-installer-${version}`, "utf8");

    const armName = `VibePaw_${version}_aarch64.dmg`;
    const intelName = `VibePaw_${version}_x64.dmg`;
    const files = [
      [armName, "arm-dmg"],
      [intelName, "intel-dmg"],
      ["VibePaw_aarch64.app.tar.gz", macArmBytes],
      [
        "VibePaw_aarch64.app.tar.gz.sig",
        `${signMinisign(macArmBytes, kp, `timestamp:1796691220\tfile:VibePaw.app.tar.gz\tversion:${version}`)}\n`,
      ],
      ["VibePaw_x64.app.tar.gz", macX64Bytes],
      [
        "VibePaw_x64.app.tar.gz.sig",
        `${signMinisign(macX64Bytes, kp, `timestamp:1796691221\tfile:VibePaw.app.tar.gz\tversion:${version}`)}\n`,
      ],
      [winName, winBytes],
      [
        `${winName}.sig`,
        `${signMinisign(winBytes, kp, `timestamp:1796691222\tfile:${winName}\tversion:${version}`)}\n`,
      ],
    ];
    for (const [name, content] of files) {
      fs.writeFileSync(path.join(assetsDir, name), content);
    }
    const assets = files.map(([name, content]) => ({
      name,
      size: Buffer.byteLength(content),
      digest: "sha256:" + crypto.createHash("sha256").update(content).digest("hex"),
    }));
    for (const [key, name] of Object.entries({ mac_arm64: armName, mac_intel: intelName, windows_x64: winName })) {
      fs.writeFileSync(path.join(assetsDir, key + ".sha256"), assets.find((a) => a.name === name).digest.slice(7));
    }
    const tauriConf = { version, plugins: { updater: { pubkey: kp.tauriPubkey } } };

    // 1. `gh release view --json isDraft,tagName,body,publishedAt,createdAt,assets` for a draft release
    //    (publishedAt is often Go's zero sentinel "0001-01-01T00:00:00Z" or null)
    const ghDraftMeta = {
      isDraft: true,
      tagName: tag,
      body: "Draft release notes for v1.6.13",
      publishedAt: "0001-01-01T00:00:00Z",
      createdAt: "2026-12-09T01:00:00Z",
      assets,
    };
    const res1 = finalizeLatestJson({
      tag,
      repo: "Arongjun/VibePaw",
      releaseMeta: ghDraftMeta,
      assetsDir,
      tauriConf,
    });
    assert.equal(res1.manifest.version, version);
    assert.equal(res1.manifest.pub_date, "2026-12-09T01:00:00Z");
    assert.deepEqual(Object.keys(res1.manifest.platforms), REQUIRED_PLATFORM_KEYS);

    const options = { tag, repo: "Arongjun/VibePaw", releaseMeta: ghDraftMeta, assetsDir, tauriConf,
      latestTag: "v1.6.12", changelog: "## [1.6.13] - Today\nNew notes\n## [1.6.12]\nOld notes" };
    fs.writeFileSync(path.join(assetsDir, "latest.json"), JSON.stringify({ version, notes: "stale" }));
    const promoted = finalizeLatestJson(options);
    assert.equal(promoted.manifest.notes, "## [1.6.13] - Today\nNew notes");
    assert.throws(() => finalizeLatestJson({ ...options, latestTag: "v1.6.14" }), /newer/);
    assert.throws(() => finalizeLatestJson({ ...options, releaseMeta: { ...ghDraftMeta, isDraft: false } }), /published/);
    const template = fs.readFileSync(path.join(REPO_ROOT, "scripts/homebrew-cask.rb"), "utf8")
      .replace(/version "[^"]+"/, `version "${version}"`);
    const cask = renderCask(template, promoted.manifest);
    assert.doesNotMatch(cask, /no_check|@MAC/);
    assert.doesNotMatch(cask, /depends_on\s+macos:.*catalina|"-cr"/);
    assert.match(cask, /arch arm:\s*"aarch64", intel:\s*"x64"/);
    assert.match(cask, /VibePaw_#\{version\}_#\{arch\}\.dmg/);
    assert.match(cask, /codesign[\s\S]*=identifier "com\.arong\.vibepaw"[\s\S]*"-d", "com\.apple\.quarantine"/);
    assert.match(cask, new RegExp(`arm:\\s*"${promoted.manifest.sha256.mac_arm64}"`));
    assert.match(cask, new RegExp(`intel:\\s*"${promoted.manifest.sha256.mac_intel}"`));
    for (const missing of [armName, intelName, winName, winName + ".sig", "VibePaw_aarch64.app.tar.gz"]) {
      const filtered = assets.filter((a) => a.name !== missing);
      assert.throws(() => finalizeLatestJson({ ...options, releaseMeta: { ...ghDraftMeta, assets: filtered } }),
        /missing|Missing/);
    }
    const arm = assets.find((a) => a.name === armName);
    arm.size = 0;
    assert.throws(() => finalizeLatestJson(options), /size/);
    arm.size = Buffer.byteLength("arm-dmg");
    fs.writeFileSync(path.join(assetsDir, armName), "bad-dmg");
    assert.throws(() => finalizeLatestJson(options), /SHA-256/);
    fs.writeFileSync(path.join(assetsDir, armName), "arm-dmg");
    fs.writeFileSync(path.join(assetsDir, "mac_arm64.sha256"), "0".repeat(64));
    assert.throws(() => finalizeLatestJson(options), /SHA-256/);
    fs.writeFileSync(path.join(assetsDir, "mac_arm64.sha256"), arm.digest.slice(7));
    fs.unlinkSync(path.join(assetsDir, "latest.json"));

    // 2. GitHub REST API `/repos/{owner}/{repo}/releases` list fallback containing a draft release
    const restReleasesList = [
      {
        draft: false,
        tag_name: "v1.6.12",
        body: "Previous release",
        published_at: "2026-12-08T00:00:00Z",
        created_at: "2026-12-08T00:00:00Z",
        assets: [],
      },
      {
        draft: true,
        tag_name: tag,
        body: "Draft REST release notes",
        published_at: null,
        created_at: "2026-12-09T02:30:00Z",
        assets,
      },
    ];
    const resolved = resolveReleaseMetadata(restReleasesList, tag);
    assert.equal(resolved.isDraft, true);
    assert.equal(resolved.publishedAt, null);
    assert.equal(resolved.createdAt, "2026-12-09T02:30:00Z");

    const res2 = finalizeLatestJson({
      tag,
      repo: "Arongjun/VibePaw",
      releaseMeta: restReleasesList,
      assetsDir,
      tauriConf,
    });
    assert.equal(res2.manifest.version, version);
    assert.equal(res2.manifest.notes, "Draft REST release notes");
    assert.equal(res2.manifest.pub_date, "2026-12-09T02:30:00Z");
    assert.deepEqual(Object.keys(res2.manifest.platforms), REQUIRED_PLATFORM_KEYS);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("stable release promotions reject manual branches, mismatches, replays and rollbacks", () => {
  const ref = "refs/tags/v1.10.0";
  checkPromotion(ref, "1.10.0", "v1.9.99");
  for (const [branch, version, latest, existing] of [
    ["refs/heads/main", "1.10.0", "v1.9.0"],
    [ref, "1.10.1", "v1.9.0"],
    [ref, "1.10.0", "v1.10.0"],
    [ref, "1.10.0", "v2.0.0"],
    [ref, "1.10.0", "v1.9.0", ["v1.10.0"]],
    [ref, "1.10.0", ""],
    ["refs/tags/v1.10.0-rc.1", "1.10.0-rc.1", "v1.9.0"],
    ["refs/tags/v01.10.0", "01.10.0", "v1.9.0"],
  ]) assert.throws(() => checkPromotion(branch, version, latest, existing));
  const changelog = fs.readFileSync(path.join(REPO_ROOT, "CHANGELOG.md"), "utf8");
  const version = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"))).version;
  assert.ok(releaseNotes(changelog, version).startsWith("## [" + version + "]"));
  assert.throws(() => releaseNotes(changelog, "99.0.0"));
});
