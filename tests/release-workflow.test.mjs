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
  const syncR2Start = yaml.indexOf("  sync-r2:");
  assert.ok(finalizeStart > 0 && syncR2Start > finalizeStart, "finalize-latest-json must precede sync-r2");

  const finalizeBlock = yaml.slice(finalizeStart, syncR2Start);
  const verifyIdx = finalizeBlock.indexOf("node scripts/finalize-latest-json.mjs");
  const uploadIdx = finalizeBlock.indexOf('gh release upload "$RELEASE_TAG" latest.json');
  const publishIdx = finalizeBlock.indexOf('gh release edit "$RELEASE_TAG"');

  assert.ok(verifyIdx > 0, "finalize-latest-json must run scripts/finalize-latest-json.mjs");
  assert.ok(uploadIdx > verifyIdx, "latest.json upload must happen strictly after verification");
  assert.ok(publishIdx > uploadIdx, "atomic publish must happen strictly after latest.json upload");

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

    const files = [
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
    const assets = files.map(([name]) => ({ name }));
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
