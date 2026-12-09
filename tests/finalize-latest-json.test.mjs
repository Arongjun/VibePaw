// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import {
  REQUIRED_PLATFORM_KEYS,
  decodeStrictBase64,
  extractAppBundleVersionFromTarGz,
  extractVersionFromTag,
  finalizeLatestJson,
  formatMinisignKeyId,
  parseMinisignPublicKey,
  parseMinisignSignature,
  verifyMinisignSignature,
} from "../scripts/finalize-latest-json.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts", "finalize-latest-json.mjs");

function createMinisignKeyPair(keyIdHex = "A1B2C3D4E5F60718") {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const spkiDer = publicKey.export({ type: "spki", format: "der" });
  const rawPublicKey = spkiDer.subarray(-32);
  // Minisign stores key ID in little-endian order
  const keyId = Buffer.from(keyIdHex, "hex").reverse();
  assert.equal(keyId.length, 8);

  const pubPayload = Buffer.concat([Buffer.from("Ed", "ascii"), keyId, rawPublicKey]);
  const pubText = [
    `untrusted comment: minisign public key: ${keyIdHex.toUpperCase()}`,
    pubPayload.toString("base64"),
    "",
  ].join("\n");
  const tauriPubkey = Buffer.from(pubText, "utf8").toString("base64");

  return { publicKey, privateKey, keyId, keyIdHex: keyIdHex.toUpperCase(), pubText, tauriPubkey };
}

function minisignSign(
  data,
  keyPair,
  {
    prehashed = true,
    trustedComment = "timestamp:1796691220\tfile:test.bin\tversion:1.6.5",
    untrustedComment = "signature from test tauri secret key",
    overrideKeyId = null,
    wrapBase64 = true,
  } = {},
) {
  const alg = prehashed ? "ED" : "Ed";
  const payload = prehashed
    ? crypto.createHash("blake2b512").update(data).digest()
    : data;
  const sig = crypto.sign(null, payload, keyPair.privateKey);
  const globalMsg = Buffer.concat([sig, Buffer.from(trustedComment, "utf8")]);
  const globalSig = crypto.sign(null, globalMsg, keyPair.privateKey);

  const keyId = overrideKeyId ?? keyPair.keyId;
  const sigBin = Buffer.concat([Buffer.from(alg, "ascii"), keyId, sig]);
  const text = [
    `untrusted comment: ${untrustedComment}`,
    sigBin.toString("base64"),
    `trusted comment: ${trustedComment}`,
    globalSig.toString("base64"),
    "",
  ].join("\n");

  return wrapBase64 ? Buffer.from(text, "utf8").toString("base64") : text;
}

function buildMinimalAppTarGz(bundleVersion, { appName = "VibePaw.app" } = {}) {
  const plistXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>CFBundleShortVersionString</key>",
    `  <string>${bundleVersion}</string>`,
    "  <key>CFBundleVersion</key>",
    `  <string>${bundleVersion}</string>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
  const entryName = `${appName}/Contents/Info.plist`;
  const content = Buffer.from(plistXml, "utf8");

  const header = Buffer.alloc(512, 0);
  header.write(entryName, 0, 100, "utf8");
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

  const paddedContent = Buffer.alloc(Math.ceil(content.length / 512) * 512, 0);
  content.copy(paddedContent);
  const eofBlocks = Buffer.alloc(1024, 0);
  const tar = Buffer.concat([header, paddedContent, eofBlocks]);
  return zlib.gzipSync(tar);
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibepaw-finalize-test-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function createReleaseFixture(
  dir,
  {
    tag = "v1.6.5",
    version = "1.6.5",
    keyPair = createMinisignKeyPair(),
    prehashed = true,
    includeExistingLatest = true,
    existingLatestOverride = null,
    winAssetFormat = "exe", // "exe" | "nsis.zip"
    includeMsi = false,
    macArmPlistVersion = version,
    macArmSigVersion = version,
    macX64PlistVersion = version,
    macX64SigVersion = version,
    winSigVersion = version,
  } = {},
) {
  const assetsDir = path.join(dir, "assets");
  fs.mkdirSync(assetsDir, { recursive: true });

  const macArmBytes = buildMinimalAppTarGz(macArmPlistVersion);
  const macX64Bytes = buildMinimalAppTarGz(macX64PlistVersion);
  const winBytes = Buffer.from(`fake-windows-nsis-installer-${version}`, "utf8");

  const macArmName = "VibePaw_aarch64.app.tar.gz";
  const macX64Name = "VibePaw_x64.app.tar.gz";
  const winName =
    winAssetFormat === "nsis.zip"
      ? `VibePaw_${version}_x64-setup.nsis.zip`
      : `VibePaw_${version}_x64-setup.exe`;

  const macArmSig = minisignSign(macArmBytes, keyPair, {
    prehashed,
    trustedComment: `timestamp:1796691220\tfile:VibePaw.app.tar.gz\tversion:${macArmSigVersion}`,
  });
  const macX64Sig = minisignSign(macX64Bytes, keyPair, {
    prehashed,
    trustedComment: `timestamp:1796691010\tfile:VibePaw.app.tar.gz\tversion:${macX64SigVersion}`,
  });
  const winSig = minisignSign(winBytes, keyPair, {
    prehashed,
    trustedComment: `timestamp:1796691288\tfile:${winName}\tversion:${winSigVersion}`,
  });

  const files = [
    [macArmName, macArmBytes],
    [`${macArmName}.sig`, `${macArmSig}\n`],
    [macX64Name, macX64Bytes],
    [`${macX64Name}.sig`, `${macX64Sig}\n`],
    [winName, winBytes],
    [`${winName}.sig`, `${winSig}\n`],
  ];

  const releaseAssets = files.map(([name]) => ({ name }));

  if (includeMsi) {
    const msiName = `VibePaw_${version}_x64_en-US.msi`;
    const msiBytes = Buffer.from(`fake-windows-msi-installer-${version}`, "utf8");
    const msiSig = minisignSign(msiBytes, keyPair, {
      prehashed,
      trustedComment: `timestamp:1796691300\tfile:${msiName}\tversion:${version}`,
    });
    files.push([msiName, msiBytes], [`${msiName}.sig`, `${msiSig}\n`]);
    releaseAssets.push({ name: msiName }, { name: `${msiName}.sig` });
  }

  for (const [name, content] of files) {
    fs.writeFileSync(path.join(assetsDir, name), content);
  }

  if (includeExistingLatest) {
    const existing = existingLatestOverride ?? {
      version,
      notes: "Existing release notes",
      pub_date: "2026-12-08T00:54:50.608Z",
      platforms: {
        "windows-x86_64": {
          signature: winSig,
          url: `https://github.com/Arongjun/VibePaw/releases/download/${tag}/${winName}`,
        },
        // Unverified rogue entry that MUST NOT survive deterministic rebuild
        "linux-x86_64": {
          signature: "rogue-unverified-sig",
          url: "https://evil.example/payload.AppImage",
        },
      },
    };
    fs.writeFileSync(path.join(assetsDir, "latest.json"), JSON.stringify(existing, null, 2));
    releaseAssets.push({ name: "latest.json" });
  }

  const releaseMeta = {
    tagName: tag,
    body: `Release body for ${tag}`,
    publishedAt: "2026-12-08T00:50:11Z",
    createdAt: "2026-12-08T00:43:17Z",
    assets: releaseAssets,
  };

  const tauriConf = {
    productName: "VibePaw",
    version,
    plugins: {
      updater: {
        active: true,
        pubkey: keyPair.tauriPubkey,
      },
    },
  };

  return {
    assetsDir,
    releaseMeta,
    tauriConf,
    keyPair,
    macArmName,
    macX64Name,
    winName,
    macArmSig,
    macX64Sig,
    winSig,
  };
}

test("parseMinisignPublicKey parses repository src-tauri/tauri.conf.json pubkey", () => {
  const conf = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "src-tauri", "tauri.conf.json"), "utf8"),
  );
  const parsed = parseMinisignPublicKey(conf.plugins.updater.pubkey);
  assert.equal(parsed.algorithm, "Ed");
  assert.equal(parsed.keyIdHex, "E015E18BC7BEA3C0");
  assert.equal(parsed.rawPublicKey.length, 32);
  assert.equal(parsed.keyObject.asymmetricKeyType, "ed25519");
});

test("verifyMinisignSignature verifies both prehashed (ED) and legacy (Ed) signatures and rejects tampering", () => {
  const kp = createMinisignKeyPair("0102030405060708");
  const otherKp = createMinisignKeyPair("8877665544332211");
  const payload = Buffer.from("VibePaw updater binary payload v1.6.5", "utf8");

  // 1. Prehashed BLAKE2b-512 ("ED") passes (both base64-wrapped and plain text pubkey)
  const edPrehashedSig = minisignSign(payload, kp, { prehashed: true });
  const resPre = verifyMinisignSignature({
    data: payload,
    signature: edPrehashedSig,
    publicKey: kp.tauriPubkey,
    requireBase64Wrapper: true,
  });
  assert.equal(resPre.algorithm, "ED");
  assert.equal(resPre.prehashed, true);
  assert.equal(resPre.keyIdHex, "0102030405060708");
  assert.equal(resPre.trustedCommentFields.version, "1.6.5");

  // Also verify with plain 2-line pubkey
  const resPlainPub = verifyMinisignSignature({
    data: payload,
    signature: edPrehashedSig,
    publicKey: kp.pubText,
  });
  assert.equal(resPlainPub.keyIdHex, "0102030405060708");

  // 2. Legacy non-prehashed ("Ed") passes when allowed, rejected when disallowed
  const edLegacySig = minisignSign(payload, kp, { prehashed: false });
  const resLegacy = verifyMinisignSignature({
    data: payload,
    signature: edLegacySig,
    publicKey: kp.tauriPubkey,
    allowLegacy: true,
  });
  assert.equal(resLegacy.algorithm, "Ed");
  assert.equal(resLegacy.prehashed, false);

  assert.throws(
    () =>
      verifyMinisignSignature({
        data: payload,
        signature: edLegacySig,
        publicKey: kp.tauriPubkey,
        allowLegacy: false,
      }),
    /Legacy non-prehashed/,
  );

  // 3. Tampered payload (single bit flip) fails for BOTH ED and Ed
  const tamperedPayload = Buffer.from(payload);
  tamperedPayload[0] ^= 0x01;
  assert.throws(
    () => verifyMinisignSignature({ data: tamperedPayload, signature: edPrehashedSig, publicKey: kp.tauriPubkey }),
    /signature verification failed/,
  );
  assert.throws(
    () => verifyMinisignSignature({ data: tamperedPayload, signature: edLegacySig, publicKey: kp.tauriPubkey }),
    /signature verification failed/,
  );

  // 4. Tampered main signature fails
  const decodedLines = Buffer.from(edPrehashedSig, "base64").toString("utf8").trim().split("\n");
  const sigBin = Buffer.from(decodedLines[1], "base64");
  sigBin[20] ^= 0x80;
  decodedLines[1] = sigBin.toString("base64");
  const tamperedMainSig = Buffer.from(`${decodedLines.join("\n")}\n`, "utf8").toString("base64");
  assert.throws(
    () => verifyMinisignSignature({ data: payload, signature: tamperedMainSig, publicKey: kp.tauriPubkey }),
    /signature verification failed/,
  );

  // 5. Tampered trusted comment (without re-signing global_sig) fails
  const tcLines = Buffer.from(edPrehashedSig, "base64").toString("utf8").trim().split("\n");
  tcLines[2] = tcLines[2].replace("version:1.6.5", "version:9.9.9");
  const tamperedTrustedCommentSig = Buffer.from(`${tcLines.join("\n")}\n`, "utf8").toString("base64");
  assert.throws(
    () =>
      verifyMinisignSignature({
        data: payload,
        signature: tamperedTrustedCommentSig,
        publicKey: kp.tauriPubkey,
      }),
    /global signature verification failed/,
  );

  // 6. Tampered global signature fails
  const gsLines = Buffer.from(edPrehashedSig, "base64").toString("utf8").trim().split("\n");
  const gSig = Buffer.from(gsLines[3], "base64");
  gSig[0] ^= 0x01;
  gsLines[3] = gSig.toString("base64");
  const tamperedGlobalSig = Buffer.from(`${gsLines.join("\n")}\n`, "utf8").toString("base64");
  assert.throws(
    () => verifyMinisignSignature({ data: payload, signature: tamperedGlobalSig, publicKey: kp.tauriPubkey }),
    /global signature verification failed/,
  );

  // 7. Wrong keypair (different keyId) fails with key ID mismatch
  assert.throws(
    () => verifyMinisignSignature({ data: payload, signature: edPrehashedSig, publicKey: otherKp.tauriPubkey }),
    /key ID mismatch/,
  );

  // 8. Wrong keypair forging matching keyId still fails cryptographic verification
  const forgedKeyIdSig = minisignSign(payload, otherKp, { overrideKeyId: kp.keyId });
  assert.throws(
    () => verifyMinisignSignature({ data: payload, signature: forgedKeyIdSig, publicKey: kp.tauriPubkey }),
    /signature verification failed/,
  );
});

test("strict base64 and tag extraction reject malformed inputs", () => {
  assert.deepEqual(decodeStrictBase64("AA=="), Buffer.from([0x00]));
  assert.throws(() => decodeStrictBase64("not base64!!!"), /malformed base64/);
  assert.throws(() => decodeStrictBase64("AB=="), /non-canonical base64/);
  assert.equal(formatMinisignKeyId(Buffer.from([0x08, 0x07, 0x06, 0x05, 0x04, 0x03, 0x02, 0x01])), "0102030405060708");

  assert.equal(extractVersionFromTag("v1.6.5"), "1.6.5");
  assert.equal(extractVersionFromTag("v1.6.5-rc.1"), "1.6.5-rc.1");
  assert.throws(() => extractVersionFromTag(""), /non-empty/);
  assert.throws(() => extractVersionFromTag("main"), /Invalid RELEASE_TAG/);
  assert.throws(() => extractVersionFromTag("vv1.6.5"), /Invalid RELEASE_TAG/);

  const parsedTar = extractAppBundleVersionFromTarGz(buildMinimalAppTarGz("1.6.5"));
  assert.equal(parsedTar.shortVersion, "1.6.5");
  assert.equal(parsedTar.entryPath, "VibePaw.app/Contents/Info.plist");
});

test("finalizeLatestJson merges all 6 verified platforms and drops unverified entries from old latest.json", () => {
  withTempDir((dir) => {
    const fx = createReleaseFixture(dir, { includeExistingLatest: true });
    const result = finalizeLatestJson({
      tag: "v1.6.5",
      repo: "Arongjun/VibePaw",
      releaseMeta: fx.releaseMeta,
      assetsDir: fx.assetsDir,
      tauriConf: fx.tauriConf,
    });

    assert.equal(result.manifest.version, "1.6.5");
    assert.equal(result.manifest.notes, "Existing release notes");
    assert.equal(result.manifest.pub_date, "2026-12-08T00:54:50.608Z");
    assert.deepEqual(Object.keys(result.manifest.platforms), REQUIRED_PLATFORM_KEYS);
    assert.equal(result.manifest.platforms["linux-x86_64"], undefined);

    assert.equal(
      result.manifest.platforms["darwin-aarch64"].url,
      "https://github.com/Arongjun/VibePaw/releases/download/v1.6.5/VibePaw_aarch64.app.tar.gz",
    );
    assert.equal(result.manifest.platforms["darwin-aarch64"].signature, fx.macArmSig);
    assert.equal(
      result.manifest.platforms["darwin-x86_64"].url,
      "https://github.com/Arongjun/VibePaw/releases/download/v1.6.5/VibePaw_x64.app.tar.gz",
    );
    assert.equal(result.manifest.platforms["darwin-x86_64"].signature, fx.macX64Sig);
    assert.equal(
      result.manifest.platforms["windows-x86_64"].url,
      "https://github.com/Arongjun/VibePaw/releases/download/v1.6.5/VibePaw_1.6.5_x64-setup.exe",
    );
    assert.equal(result.manifest.platforms["windows-x86_64-nsis"].signature, fx.winSig);
  });
});

test("finalizeLatestJson reconstructs cleanly without existing latest.json and supports legacy Ed, .nsis.zip, and companion .msi", () => {
  withTempDir((dir) => {
    const fx = createReleaseFixture(dir, {
      prehashed: false,
      includeExistingLatest: false,
      winAssetFormat: "nsis.zip",
      includeMsi: true,
    });
    const result = finalizeLatestJson({
      tag: "v1.6.5",
      repo: "Arongjun/VibePaw",
      releaseMeta: fx.releaseMeta,
      assetsDir: fx.assetsDir,
      tauriConf: fx.tauriConf,
    });

    assert.equal(result.manifest.version, "1.6.5");
    assert.equal(result.manifest.notes, "Release body for v1.6.5");
    assert.equal(result.manifest.pub_date, "2026-12-08T00:50:11Z");
    assert.equal(
      result.manifest.platforms["windows-x86_64"].url,
      "https://github.com/Arongjun/VibePaw/releases/download/v1.6.5/VibePaw_1.6.5_x64-setup.nsis.zip",
    );
    assert.equal(
      result.manifest.platforms["windows-x86_64-msi"].url,
      "https://github.com/Arongjun/VibePaw/releases/download/v1.6.5/VibePaw_1.6.5_x64_en-US.msi",
    );
    assert.ok(result.verifiedAssets.every((a) => a.algorithm === "Ed"));
  });
});

test("finalizeLatestJson intercepts version conflicts between Release Tag and existing latest.json / tauri.conf.json / assets / bundle metadata", () => {
  // 1. Existing latest.json has stale version "1.6.4" while tag is "v1.6.5"
  withTempDir((dir) => {
    const fx = createReleaseFixture(dir, {
      tag: "v1.6.5",
      version: "1.6.5",
      existingLatestOverride: {
        version: "1.6.4",
        notes: "Old notes",
        pub_date: "2026-12-01T00:00:00Z",
        platforms: {},
      },
    });
    assert.throws(
      () =>
        finalizeLatestJson({
          tag: "v1.6.5",
          repo: "Arongjun/VibePaw",
          releaseMeta: fx.releaseMeta,
          assetsDir: fx.assetsDir,
          tauriConf: fx.tauriConf,
        }),
      /Version conflict: existing latest\.json declares version "1\.6\.4"/,
    );
  });

  // 2. tauri.conf.json version mismatches Release Tag
  withTempDir((dir) => {
    const fx = createReleaseFixture(dir, { tag: "v1.6.5", version: "1.6.5" });
    fx.tauriConf.version = "1.6.4";
    assert.throws(
      () =>
        finalizeLatestJson({
          tag: "v1.6.5",
          repo: "Arongjun/VibePaw",
          releaseMeta: fx.releaseMeta,
          assetsDir: fx.assetsDir,
          tauriConf: fx.tauriConf,
        }),
      /tauri\.conf\.json version "1\.6\.4" does not match release tag "v1\.6\.5"/,
    );
  });

  // 3. Stale Windows asset filename from 1.6.4 present in v1.6.5 release
  withTempDir((dir) => {
    const fx = createReleaseFixture(dir, { tag: "v1.6.5", version: "1.6.5" });
    fx.releaseMeta.assets.push({ name: "VibePaw_1.6.4_x64-setup.exe" });
    assert.throws(
      () =>
        finalizeLatestJson({
          tag: "v1.6.5",
          repo: "Arongjun/VibePaw",
          releaseMeta: fx.releaseMeta,
          assetsDir: fx.assetsDir,
          tauriConf: fx.tauriConf,
        }),
      /Version mismatch in release asset "VibePaw_1\.6\.4_x64-setup\.exe"/,
    );
  });

  // 4. Validly signed macOS bundle whose trusted comment declares older version 1.6.4
  withTempDir((dir) => {
    const fx = createReleaseFixture(dir, {
      tag: "v1.6.5",
      version: "1.6.5",
      macArmSigVersion: "1.6.4",
    });
    assert.throws(
      () =>
        finalizeLatestJson({
          tag: "v1.6.5",
          repo: "Arongjun/VibePaw",
          releaseMeta: fx.releaseMeta,
          assetsDir: fx.assetsDir,
          tauriConf: fx.tauriConf,
        }),
      /Signed trusted-comment version mismatch/,
    );
  });

  // 5. Validly signed macOS bundle whose Info.plist declares older version 1.6.4
  withTempDir((dir) => {
    const fx = createReleaseFixture(dir, {
      tag: "v1.6.5",
      version: "1.6.5",
      macArmPlistVersion: "1.6.4",
    });
    assert.throws(
      () =>
        finalizeLatestJson({
          tag: "v1.6.5",
          repo: "Arongjun/VibePaw",
          releaseMeta: fx.releaseMeta,
          assetsDir: fx.assetsDir,
          tauriConf: fx.tauriConf,
        }),
      /Info\.plist version mismatch/,
    );
  });
});

test("finalizeLatestJson rejects tampered binaries, tampered signatures, and missing platform assets", () => {
  // 1. Tampered Windows installer binary
  withTempDir((dir) => {
    const fx = createReleaseFixture(dir);
    const exePath = path.join(fx.assetsDir, fx.winName);
    const bytes = fs.readFileSync(exePath);
    bytes[0] ^= 0xff;
    fs.writeFileSync(exePath, bytes);
    assert.throws(
      () =>
        finalizeLatestJson({
          tag: "v1.6.5",
          repo: "Arongjun/VibePaw",
          releaseMeta: fx.releaseMeta,
          assetsDir: fx.assetsDir,
          tauriConf: fx.tauriConf,
        }),
      /signature verification failed/,
    );
  });

  // 2. Tampered macOS signature file
  withTempDir((dir) => {
    const fx = createReleaseFixture(dir);
    const sigPath = path.join(fx.assetsDir, `${fx.macX64Name}.sig`);
    const parsed = parseMinisignSignature(fs.readFileSync(sigPath, "utf8"), {
      requireBase64Wrapper: true,
    });
    assert.equal(parsed.algorithm, "ED");
    const lines = Buffer.from(fs.readFileSync(sigPath, "utf8").trim(), "base64")
      .toString("utf8")
      .trim()
      .split("\n");
    const sigBin = Buffer.from(lines[1], "base64");
    sigBin[sigBin.length - 1] ^= 0x01;
    lines[1] = sigBin.toString("base64");
    fs.writeFileSync(sigPath, Buffer.from(`${lines.join("\n")}\n`, "utf8").toString("base64"));

    assert.throws(
      () =>
        finalizeLatestJson({
          tag: "v1.6.5",
          repo: "Arongjun/VibePaw",
          releaseMeta: fx.releaseMeta,
          assetsDir: fx.assetsDir,
          tauriConf: fx.tauriConf,
        }),
      /signature verification failed/,
    );
  });

  // 3. Missing platform bundle
  withTempDir((dir) => {
    const fx = createReleaseFixture(dir);
    fs.unlinkSync(path.join(fx.assetsDir, fx.macX64Name));
    assert.throws(
      () =>
        finalizeLatestJson({
          tag: "v1.6.5",
          repo: "Arongjun/VibePaw",
          releaseMeta: fx.releaseMeta,
          assetsDir: fx.assetsDir,
          tauriConf: fx.tauriConf,
        }),
      /Missing artifact file/,
    );
  });
});

test("CLI writes latest.json on valid release and exits non-zero without writing output on failure", () => {
  withTempDir((dir) => {
    const fx = createReleaseFixture(dir);
    const releaseJsonPath = path.join(dir, "release.json");
    const tauriConfPath = path.join(dir, "tauri.conf.json");
    const outPath = path.join(dir, "out", "latest.json");

    fs.writeFileSync(releaseJsonPath, JSON.stringify(fx.releaseMeta, null, 2));
    fs.writeFileSync(tauriConfPath, JSON.stringify(fx.tauriConf, null, 2));

    const stdout = execFileSync(
      process.execPath,
      [
        SCRIPT_PATH,
        "--tag",
        "v1.6.5",
        "--repo",
        "Arongjun/VibePaw",
        "--release-json",
        releaseJsonPath,
        "--assets-dir",
        fx.assetsDir,
        "--tauri-conf",
        tauriConfPath,
        "--out",
        outPath,
      ],
      { encoding: "utf8" },
    );
    assert.match(stdout, /Verified and wrote/);
    assert.ok(fs.existsSync(outPath));
    const written = JSON.parse(fs.readFileSync(outPath, "utf8"));
    assert.equal(written.version, "1.6.5");
    assert.deepEqual(Object.keys(written.platforms), REQUIRED_PLATFORM_KEYS);

    // Tamper artifact and verify CLI fails non-zero and does NOT create output file
    const badOutPath = path.join(dir, "out-bad", "latest.json");
    const armPath = path.join(fx.assetsDir, fx.macArmName);
    fs.writeFileSync(armPath, Buffer.concat([fs.readFileSync(armPath), Buffer.from([0x00])]));

    assert.throws(
      () =>
        execFileSync(
          process.execPath,
          [
            SCRIPT_PATH,
            "--tag",
            "v1.6.5",
            "--repo",
            "Arongjun/VibePaw",
            "--release-json",
            releaseJsonPath,
            "--assets-dir",
            fx.assetsDir,
            "--tauri-conf",
            tauriConfPath,
            "--out",
            badOutPath,
          ],
          { encoding: "utf8", stdio: "pipe" },
        ),
      (err) => {
        assert.notEqual(err.status, 0);
        assert.match(String(err.stderr), /signature verification failed/);
        return true;
      },
    );
    assert.equal(fs.existsSync(badOutPath), false);
  });
});

test("finalizeLatestJson rejects .sig files with empty, missing-file, mismatched-file, or missing-version trusted comments", () => {
  // 1. Empty trusted comment ("trusted comment: ") rejected during signature parsing
  const kp = createMinisignKeyPair("1122334455667788");
  const payload = Buffer.from("sample-binary", "utf8");
  const emptyCommentSig = minisignSign(payload, kp, { trustedComment: "" });
  assert.throws(
    () => parseMinisignSignature(emptyCommentSig, { requireBase64Wrapper: true }),
    /trusted comment metadata must be non-empty/,
  );

  // 2. Valid cryptographic signature missing `file:` metadata is rejected
  withTempDir((dir) => {
    const fx = createReleaseFixture(dir, { tag: "v1.6.5", version: "1.6.5" });
    const winBytes = fs.readFileSync(path.join(fx.assetsDir, fx.winName));
    const noFileSig = minisignSign(winBytes, fx.keyPair, {
      trustedComment: "timestamp:1796691288\tversion:1.6.5",
    });
    fs.writeFileSync(path.join(fx.assetsDir, `${fx.winName}.sig`), `${noFileSig}\n`);
    assert.throws(
      () =>
        finalizeLatestJson({
          tag: "v1.6.5",
          repo: "Arongjun/VibePaw",
          releaseMeta: fx.releaseMeta,
          assetsDir: fx.assetsDir,
          tauriConf: fx.tauriConf,
        }),
      /Missing signed "file:" field/,
    );
  });

  // 3. Valid cryptographic signature with mismatched `file:` is rejected
  withTempDir((dir) => {
    const fx = createReleaseFixture(dir, { tag: "v1.6.5", version: "1.6.5" });
    const winBytes = fs.readFileSync(path.join(fx.assetsDir, fx.winName));
    const wrongFileSig = minisignSign(winBytes, fx.keyPair, {
      trustedComment: "timestamp:1796691288\tfile:OtherApp_1.6.5_x64-setup.exe\tversion:1.6.5",
    });
    fs.writeFileSync(path.join(fx.assetsDir, `${fx.winName}.sig`), `${wrongFileSig}\n`);
    assert.throws(
      () =>
        finalizeLatestJson({
          tag: "v1.6.5",
          repo: "Arongjun/VibePaw",
          releaseMeta: fx.releaseMeta,
          assetsDir: fx.assetsDir,
          tauriConf: fx.tauriConf,
        }),
      /Signed trusted-comment file mismatch/,
    );
  });

  // 4. Valid cryptographic signature missing `version:` metadata is rejected (enforcing requireSignedVersion parity)
  withTempDir((dir) => {
    const fx = createReleaseFixture(dir, { tag: "v1.6.5", version: "1.6.5" });
    const armBytes = fs.readFileSync(path.join(fx.assetsDir, fx.macArmName));
    const noVersionSig = minisignSign(armBytes, fx.keyPair, {
      trustedComment: "timestamp:1796691220\tfile:VibePaw.app.tar.gz",
    });
    fs.writeFileSync(path.join(fx.assetsDir, `${fx.macArmName}.sig`), `${noVersionSig}\n`);
    assert.throws(
      () =>
        finalizeLatestJson({
          tag: "v1.6.5",
          repo: "Arongjun/VibePaw",
          releaseMeta: fx.releaseMeta,
          assetsDir: fx.assetsDir,
          tauriConf: fx.tauriConf,
        }),
      /Missing signed "version:" field/,
    );
  });
});
