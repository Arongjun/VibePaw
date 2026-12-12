#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Deterministic, cryptographically-verified builder for Tauri updater `latest.json`.
 *
 * Security guarantees:
 * 1. Release Tag is the sole authoritative version source (`vX.Y.Z` -> `X.Y.Z`).
 *    Any mismatch against `release.json` tagName, `tauri.conf.json` version,
 *    existing `latest.json` version, versioned asset filenames, signed `.sig`
 *    trusted-comment `version:` metadata, or macOS `.app.tar.gz` `Info.plist`
 *    causes an immediate non-zero failure.
 * 2. Every `.sig` release asset is cryptographically verified against its
 *    corresponding downloaded binary using pure Node.js `node:crypto` Ed25519
 *    Minisign verification (supporting both prehashed BLAKE2b-512 `"ED"` and
 *    legacy `"Ed"` algorithms, key-ID matching, and trusted-comment global
 *    signature verification) with the public key read from `tauri.conf.json`.
 * 3. Only verified platform entries are emitted into `latest.json`; unverified
 *    entries from any pre-existing `latest.json` are never carried forward.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

// ASN.1 DER SubjectPublicKeyInfo prefix for raw 32-byte Ed25519 public keys (OID 1.3.101.112)
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const UNTRUSTED_COMMENT_PREFIX = "untrusted comment:";
const TRUSTED_COMMENT_PREFIX = "trusted comment: ";

export const REQUIRED_PLATFORM_KEYS = [
  "darwin-aarch64",
  "darwin-aarch64-app",
  "darwin-x86_64",
  "darwin-x86_64-app",
  "windows-x86_64",
  "windows-x86_64-nsis",
];

const VERSIONED_ASSET_PATTERNS = [
  /^VibePaw_(.+?)_x64-setup\.exe(?:\.sig)?$/,
  /^VibePaw_(.+?)_x64-setup\.nsis\.zip(?:\.sig)?$/,
  /^VibePaw_(.+?)_x64_[^/]+\.msi(?:\.sig)?$/,
  /^VibePaw_(.+?)_(?:aarch64|x64)\.dmg$/,
];

const WINDOWS_NSIS_EXE_RE = /^VibePaw_(.+?)_x64-setup\.exe$/;
const WINDOWS_NSIS_ZIP_RE = /^VibePaw_(.+?)_x64-setup\.nsis\.zip$/;
const WINDOWS_MSI_RE = /^VibePaw_(.+?)_x64_[^/]+\.msi$/;

/**
 * Strictly decode RFC 4648 standard Base64 without tolerating malformed characters
 * or non-canonical padding bits.
 */
export function decodeStrictBase64(input, label = "base64 input") {
  if (typeof input !== "string") {
    throw new Error(`Invalid ${label}: expected a string`);
  }
  const normalized = input.trim();
  if (!normalized) {
    throw new Error(`Invalid ${label}: empty`);
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized) || normalized.length % 4 !== 0) {
    throw new Error(`Invalid ${label}: malformed base64 encoding`);
  }
  const decoded = Buffer.from(normalized, "base64");
  if (decoded.toString("base64") !== normalized) {
    throw new Error(`Invalid ${label}: non-canonical base64 padding`);
  }
  return decoded;
}

export function formatMinisignKeyId(keyIdBuffer) {
  if (!Buffer.isBuffer(keyIdBuffer) || keyIdBuffer.length !== 8) {
    throw new Error("Minisign key ID must be exactly 8 bytes");
  }
  return Buffer.from(keyIdBuffer).reverse().toString("hex").toUpperCase();
}

function splitMinisignLines(text, expectedCount, label) {
  const normalized = text.replace(/\r\n/g, "\n");
  const stripped = normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized;
  const lines = stripped.split("\n");
  if (lines.length !== expectedCount) {
    throw new Error(`Invalid ${label}: expected ${expectedCount} lines, got ${lines.length}`);
  }
  return lines;
}

/**
 * Parse a Minisign public key from either Tauri's base64-encoded `pubkey` string
 * or plain 2-line Minisign public key text.
 */
export function parseMinisignPublicKey(pubkeyInput) {
  if (typeof pubkeyInput !== "string" || !pubkeyInput.trim()) {
    throw new Error("Missing or empty Minisign public key");
  }
  const trimmed = pubkeyInput.trim();
  const keyText = trimmed.startsWith(UNTRUSTED_COMMENT_PREFIX)
    ? trimmed
    : decodeStrictBase64(trimmed, "Minisign public key wrapper").toString("utf8");

  const [commentLine, keyLine] = splitMinisignLines(keyText, 2, "Minisign public key");
  if (!commentLine.startsWith(UNTRUSTED_COMMENT_PREFIX)) {
    throw new Error("Invalid Minisign public key: missing untrusted comment header");
  }

  const keyBytes = decodeStrictBase64(keyLine, "Minisign public key payload");
  if (keyBytes.length !== 42) {
    throw new Error(`Invalid Minisign public key payload length: expected 42 bytes, got ${keyBytes.length}`);
  }

  const algorithm = keyBytes.subarray(0, 2).toString("ascii");
  if (algorithm !== "Ed") {
    throw new Error(`Unsupported Minisign public key algorithm: ${JSON.stringify(algorithm)}`);
  }

  const keyId = Buffer.from(keyBytes.subarray(2, 10));
  const rawPublicKey = Buffer.from(keyBytes.subarray(10, 42));
  const keyObject = crypto.createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, rawPublicKey]),
    format: "der",
    type: "spki",
  });

  return {
    untrustedComment: commentLine.slice(UNTRUSTED_COMMENT_PREFIX.length).trim(),
    algorithm,
    keyId,
    keyIdHex: formatMinisignKeyId(keyId),
    rawPublicKey,
    keyObject,
  };
}

export function parseTrustedCommentFields(trustedComment) {
  const fields = {};
  if (typeof trustedComment !== "string" || !trustedComment) {
    return fields;
  }
  for (const part of trustedComment.split("\t")) {
    const colonIdx = part.indexOf(":");
    if (colonIdx > 0) {
      const key = part.slice(0, colonIdx).trim();
      const val = part.slice(colonIdx + 1).trim();
      if (key && !(key in fields)) {
        fields[key] = val;
      }
    }
  }
  return fields;
}

/**
 * Strictly validate signed Minisign trusted-comment metadata (`file:` and `version:`)
 * against the target release asset and version, ensuring parity with Tauri's
 * `requireSignedVersion: true` runtime guard.
 */
export function validateTrustedCommentMetadata(
  trustedCommentFields,
  { assetName, expectedVersion, sigName = `${assetName}.sig` } = {},
) {
  if (!trustedCommentFields || typeof trustedCommentFields !== "object") {
    throw new Error(`Missing signed trusted-comment metadata in "${sigName}"`);
  }

  const signedFile =
    typeof trustedCommentFields.file === "string" ? trustedCommentFields.file.trim() : "";
  if (!signedFile) {
    throw new Error(
      `Missing signed "file:" field in trusted comment of "${sigName}" (expected "${assetName}")`,
    );
  }
  if (
    signedFile.includes("/") ||
    signedFile.includes("\\") ||
    signedFile === "." ||
    signedFile === ".." ||
    path.basename(signedFile) !== signedFile
  ) {
    throw new Error(`Invalid signed "file:" metadata in "${sigName}": ${JSON.stringify(signedFile)}`);
  }

  const allowedSignedFiles = new Set([assetName]);
  if (assetName.endsWith(".app.tar.gz")) {
    // Tauri CLI signs the macOS bundle as `VibePaw.app.tar.gz` before tauri-action adds the arch suffix.
    allowedSignedFiles.add("VibePaw.app.tar.gz");
  }
  if (!allowedSignedFiles.has(signedFile)) {
    throw new Error(
      `Signed trusted-comment file mismatch in "${sigName}": found "${signedFile}", expected "${assetName}"`,
    );
  }

  const signedVersion =
    typeof trustedCommentFields.version === "string" ? trustedCommentFields.version.trim() : "";
  if (!signedVersion) {
    throw new Error(
      `Missing signed "version:" field in trusted comment of "${sigName}" (expected "${expectedVersion}")`,
    );
  }
  if (signedVersion !== expectedVersion) {
    throw new Error(
      `Signed trusted-comment version mismatch in "${sigName}": found "${signedVersion}", expected "${expectedVersion}"`,
    );
  }

  if (
    trustedCommentFields.timestamp !== undefined &&
    !/^\d+$/.test(String(trustedCommentFields.timestamp).trim())
  ) {
    throw new Error(
      `Invalid signed "timestamp:" field in trusted comment of "${sigName}": ${JSON.stringify(trustedCommentFields.timestamp)}`,
    );
  }

  return { signedFile, signedVersion };
}

/**
 * Parse a 4-line Minisign signature (either Tauri's base64-wrapped `.sig` format
 * or raw 4-line Minisign signature text).
 */
export function parseMinisignSignature(sigInput, { requireBase64Wrapper = false } = {}) {
  if (typeof sigInput !== "string" || !sigInput.trim()) {
    throw new Error("Missing or empty Minisign signature");
  }
  const trimmed = sigInput.trim();
  let sigText;
  if (requireBase64Wrapper) {
    sigText = decodeStrictBase64(trimmed, "Tauri .sig base64 wrapper").toString("utf8");
  } else if (trimmed.startsWith(UNTRUSTED_COMMENT_PREFIX)) {
    sigText = trimmed;
  } else {
    sigText = decodeStrictBase64(trimmed, "Minisign signature base64 wrapper").toString("utf8");
  }

  const [untrustedLine, sigLine, trustedLine, globalSigLine] = splitMinisignLines(
    sigText,
    4,
    "Minisign signature",
  );

  if (!untrustedLine.startsWith(UNTRUSTED_COMMENT_PREFIX)) {
    throw new Error("Invalid Minisign signature: line 1 must start with 'untrusted comment:'");
  }
  if (!trustedLine.startsWith(TRUSTED_COMMENT_PREFIX)) {
    throw new Error("Invalid Minisign signature: line 3 must start with 'trusted comment: '");
  }

  const sigBytes = decodeStrictBase64(sigLine, "Minisign signature payload");
  if (sigBytes.length !== 74) {
    throw new Error(`Invalid Minisign signature payload length: expected 74 bytes, got ${sigBytes.length}`);
  }

  const algorithm = sigBytes.subarray(0, 2).toString("ascii");
  if (algorithm !== "Ed" && algorithm !== "ED") {
    throw new Error(`Unsupported Minisign signature algorithm: ${JSON.stringify(algorithm)}`);
  }

  const keyId = Buffer.from(sigBytes.subarray(2, 10));
  const signature = Buffer.from(sigBytes.subarray(10, 74));
  const trustedComment = trustedLine.slice(TRUSTED_COMMENT_PREFIX.length);
  if (!trustedComment.trim()) {
    throw new Error("Invalid Minisign signature: trusted comment metadata must be non-empty");
  }

  const globalSignature = decodeStrictBase64(globalSigLine, "Minisign global signature");
  if (globalSignature.length !== 64) {
    throw new Error(
      `Invalid Minisign global signature length: expected 64 bytes, got ${globalSignature.length}`,
    );
  }

  return {
    untrustedComment: untrustedLine.slice(UNTRUSTED_COMMENT_PREFIX.length).trim(),
    algorithm,
    prehashed: algorithm === "ED",
    keyId,
    keyIdHex: formatMinisignKeyId(keyId),
    signature,
    trustedComment,
    trustedCommentFields: parseTrustedCommentFields(trustedComment),
    globalSignature,
  };
}

/**
 * Cryptographically verify a Minisign signature over `data` using Node.js native Ed25519.
 * Supports both prehashed BLAKE2b-512 ("ED") and legacy non-prehashed ("Ed") signatures,
 * and always verifies key-ID equality plus the global signature over the trusted comment.
 */
export function verifyMinisignSignature({
  data,
  signature,
  publicKey,
  allowLegacy = true,
  requireBase64Wrapper = false,
}) {
  if (!Buffer.isBuffer(data) && !(data instanceof Uint8Array)) {
    throw new Error("verifyMinisignSignature requires data as Buffer or Uint8Array");
  }
  const pub = typeof publicKey === "string" ? parseMinisignPublicKey(publicKey) : publicKey;
  if (!pub?.keyObject || !pub?.keyId) {
    throw new Error("Invalid parsed Minisign public key object");
  }

  const sig =
    typeof signature === "string"
      ? parseMinisignSignature(signature, { requireBase64Wrapper })
      : signature;

  if (!sig.keyId.equals(pub.keyId)) {
    throw new Error(
      `Minisign key ID mismatch: signature uses ${sig.keyIdHex}, expected ${pub.keyIdHex}`,
    );
  }

  if (!sig.prehashed && !allowLegacy) {
    throw new Error("Legacy non-prehashed Minisign signatures ('Ed') are disallowed");
  }

  const signedPayload = sig.prehashed
    ? crypto.createHash("blake2b512").update(data).digest()
    : data;

  const mainValid = crypto.verify(null, signedPayload, pub.keyObject, sig.signature);
  if (!mainValid) {
    throw new Error(`Minisign ${sig.algorithm} signature verification failed for payload`);
  }

  const globalMessage = Buffer.concat([
    sig.signature,
    Buffer.from(sig.trustedComment, "utf8"),
  ]);
  const globalValid = crypto.verify(null, globalMessage, pub.keyObject, sig.globalSignature);
  if (!globalValid) {
    throw new Error("Minisign trusted-comment global signature verification failed");
  }

  return {
    algorithm: sig.algorithm,
    prehashed: sig.prehashed,
    keyIdHex: sig.keyIdHex,
    trustedComment: sig.trustedComment,
    trustedCommentFields: sig.trustedCommentFields,
  };
}

export function verifyMinisignFile({ filePath, sigPath, publicKey, allowLegacy = true }) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new Error(`Missing artifact file for signature verification: ${filePath}`);
  }
  if (!fs.existsSync(sigPath) || !fs.statSync(sigPath).isFile()) {
    throw new Error(`Missing signature file: ${sigPath}`);
  }

  const sigRaw = fs.readFileSync(sigPath, "utf8").trim();
  const data = fs.readFileSync(filePath);
  const result = verifyMinisignSignature({
    data,
    signature: sigRaw,
    publicKey,
    allowLegacy,
    requireBase64Wrapper: true,
  });

  return {
    ...result,
    signature: sigRaw,
    data,
  };
}

/**
 * Strictly extract semantic version from a Git release tag (`v1.6.5` -> `1.6.5`).
 */
export function extractVersionFromTag(releaseTag) {
  const tag = String(releaseTag ?? "").trim();
  if (!tag) {
    throw new Error("RELEASE_TAG must be non-empty");
  }
  const version = tag.startsWith("v") ? tag.slice(1) : tag;
  if (!SEMVER_RE.test(version)) {
    throw new Error(
      `Invalid RELEASE_TAG "${tag}": expected semantic version tag such as v1.6.5`,
    );
  }
  return version;
}

// Only stable versions can be promoted to Latest. Numeric comparison avoids
// lexical ordering (1.10 vs 1.9) and Number precision loss.
export function checkPromotion(ref, version, latestTag, publishedTags = []) {
  const stable = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
  const tag = `v${version}`;
  if (ref !== `refs/tags/${tag}` || !stable.test(tag)) {
    throw new Error("Expected a stable release tag matching the configured version");
  }
  if (publishedTags.includes(tag)) throw new Error(`Already published: ${tag}`);
  if (!stable.test(latestTag)) throw new Error(`Invalid current Latest tag: ${latestTag}`);
  const current = latestTag.slice(1).split(".").map(BigInt);
  const candidate = version.split(".").map(BigInt);
  const diff = candidate.findIndex((n, i) => n !== current[i]);
  if (diff < 0 || candidate[diff] < current[diff]) {
    throw new Error(`${tag} must be newer than ${latestTag}`);
  }
}

export function releaseNotes(changelog, version) {
  const sections = changelog.replace(/\r\n/g, "\n").split(/^## /m).slice(1);
  const matches = sections.filter((section) => section.split("]")[0] === `[${version}`);
  if (matches.length !== 1 || !matches[0].split("\n").slice(1).join("").trim()) {
    throw new Error(`Expected one nonempty CHANGELOG.md section for ${version}`);
  }
  return `## ${matches[0].trim()}`;
}

function installerNames(version) {
  return {
    mac_arm64: `VibePaw_${version}_aarch64.dmg`,
    mac_intel: `VibePaw_${version}_x64.dmg`,
    windows_x64: `VibePaw_${version}_x64-setup.exe`,
  };
}

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

// Run on each build host. Compare this digest with both GitHub's asset
// metadata and the actual bytes downloaded on the finalization runner.
export function writeBuildDigest(root, version, key) {
  const name = installerNames(version)[key];
  const files = fs.readdirSync(root, { recursive: true }).filter((file) =>
    path.basename(file) === name && file.split(path.sep).includes("bundle"));
  if (files.length !== 1) throw new Error(`Expected one built installer: ${name}`);
  fs.writeFileSync(`${key}.sha256`, sha256(path.join(root, files[0])) + "\n");
}

function verifyInstallers(assets, assetsDir, version) {
  const hashes = {};
  for (const [key, name] of Object.entries(installerNames(version))) {
    const meta = assets.get(name);
    const file = path.join(assetsDir, name);
    if (!meta || !fs.existsSync(file)) throw new Error(`Missing installer: ${name}`);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || !stat.size || stat.size !== meta.size) {
      throw new Error(`Invalid installer size: ${name}`);
    }
    const digest = sha256(file);
    const build = fs.readFileSync(path.join(assetsDir, `${key}.sha256`), "utf8").trim();
    if (meta.digest !== `sha256:${digest}` || build !== digest) {
      throw new Error(`Installer SHA-256 mismatch: ${name}`);
    }
    hashes[key] = digest;
  }
  return hashes;
}

export function renderCask(template, { version, sha256 }) {
  if (!template.includes(`version "${version}"`)) throw new Error("Cask version mismatch");
  for (const key of ["mac_arm64", "mac_intel"]) {
    const token = `@${key.toUpperCase()}_SHA256@`;
    if (!template.includes(token) || !/^[0-9a-f]{64}$/.test(sha256?.[key])) {
      throw new Error(`Missing Cask digest for ${key}`);
    }
    template = template.replace(token, sha256[key]);
  }
  return template;
}

function parseTarSize(field) {
  // Support GNU base-256 binary size encoding (leading 0x80) as well as POSIX octal
  if ((field[0] & 0x80) !== 0) {
    let size = 0n;
    for (let i = 1; i < field.length; i += 1) {
      size = (size << 8n) | BigInt(field[i]);
    }
    return Number(size);
  }
  const text = field.toString("ascii").replace(/\0.*$/, "").trim();
  if (!text) return 0;
  const parsed = Number.parseInt(text, 8);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid tar entry size field: ${JSON.stringify(text)}`);
  }
  return parsed;
}

function readTarString(buf, start, end) {
  const slice = buf.subarray(start, end);
  const nul = slice.indexOf(0);
  return (nul === -1 ? slice : slice.subarray(0, nul)).toString("utf8");
}

function parsePaxRecords(data) {
  const records = {};
  let offset = 0;
  while (offset < data.length) {
    const spaceIdx = data.indexOf(0x20, offset);
    if (spaceIdx === -1) break;
    const len = Number.parseInt(data.subarray(offset, spaceIdx).toString("ascii"), 10);
    if (!Number.isFinite(len) || len <= 0 || offset + len > data.length) break;
    const record = data.subarray(spaceIdx + 1, offset + len).toString("utf8");
    const trimmed = record.endsWith("\n") ? record.slice(0, -1) : record;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx > 0) {
      records[trimmed.slice(0, eqIdx)] = trimmed.slice(eqIdx + 1);
    }
    offset += len;
  }
  return records;
}

function extractPlistStringValue(xml, keyName) {
  const escaped = keyName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`<key>${escaped}</key>\\s*<string>([^<]+)</string>`);
  const match = xml.match(re);
  return match ? match[1].trim() : null;
}

/**
 * Inspect a macOS `.app.tar.gz` updater archive and extract `CFBundleShortVersionString`
 * (and `CFBundleVersion`) from `<App>.app/Contents/Info.plist`.
 */
export function extractAppBundleVersionFromTarGz(tarGzBuffer) {
  if (!Buffer.isBuffer(tarGzBuffer) || tarGzBuffer.length < 2) {
    throw new Error("Invalid .app.tar.gz archive: buffer too short");
  }
  if (tarGzBuffer[0] !== 0x1f || tarGzBuffer[1] !== 0x8b) {
    throw new Error("Invalid .app.tar.gz archive: missing gzip magic header");
  }

  let tarBuf;
  try {
    tarBuf = zlib.gunzipSync(tarGzBuffer);
  } catch (err) {
    throw new Error(`Failed to gunzip .app.tar.gz archive: ${err.message}`);
  }

  let offset = 0;
  let pendingLongName = null;
  let pendingPax = null;
  let globalPax = {};

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) {
      break;
    }

    const nameField = readTarString(header, 0, 100);
    const prefixField = readTarString(header, 345, 500);
    const typeFlag = String.fromCharCode(header[156]);
    const headerSize = parseTarSize(header.subarray(124, 136));
    const dataStart = offset + 512;

    const effectivePax = { ...globalPax, ...(pendingPax || {}) };
    const size = effectivePax.size !== undefined ? Number(effectivePax.size) : headerSize;
    if (!Number.isFinite(size) || size < 0 || dataStart + size > tarBuf.length) {
      throw new Error(`Truncated tar entry at offset ${offset}`);
    }

    const entryData = tarBuf.subarray(dataStart, dataStart + size);
    const paddedSize = Math.ceil(size / 512) * 512;
    offset = dataStart + paddedSize;

    if (typeFlag === "L") {
      pendingLongName = entryData.toString("utf8").replace(/\0+$/, "");
      continue;
    }
    if (typeFlag === "x") {
      pendingPax = parsePaxRecords(entryData);
      continue;
    }
    if (typeFlag === "g") {
      globalPax = { ...globalPax, ...parsePaxRecords(entryData) };
      continue;
    }

    let entryPath = pendingLongName ?? (prefixField ? `${prefixField}/${nameField}` : nameField);
    if (effectivePax.path) {
      entryPath = effectivePax.path;
    }
    pendingLongName = null;
    pendingPax = null;

    const normalizedPath = entryPath.replace(/^\.\//, "");
    const isRegularFile = typeFlag === "0" || typeFlag === "\0";
    if (isRegularFile && /^[^/]+\.app\/Contents\/Info\.plist$/.test(normalizedPath)) {
      const xml = entryData.toString("utf8");
      const shortVersion = extractPlistStringValue(xml, "CFBundleShortVersionString");
      const bundleVersion = extractPlistStringValue(xml, "CFBundleVersion");
      if (!shortVersion) {
        throw new Error(`Missing CFBundleShortVersionString in ${normalizedPath}`);
      }
      return { entryPath: normalizedPath, shortVersion, bundleVersion };
    }
  }

  throw new Error("Could not locate top-level <App>.app/Contents/Info.plist inside .app.tar.gz");
}

function buildAssetDownloadUrl(repo, tag, assetName) {
  return `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(assetName)}`;
}

function extractVersionFromAssetFilename(assetName) {
  for (const re of VERSIONED_ASSET_PATTERNS) {
    const match = assetName.match(re);
    if (match) {
      return match[1];
    }
  }
  return null;
}

function isValidPubDate(raw) {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return false;
  // Reject Go/gh zero-time sentinel ("0001-01-01T00:00:00Z") emitted for unpublished draft releases
  return new Date(parsed).getUTCFullYear() >= 2000;
}

/**
 * Normalize release metadata from either `gh release view --json` (camelCase, supports drafts)
 * or GitHub REST `GET /repos/{owner}/{repo}/releases` list/object (snake_case, supports drafts).
 */
export function resolveReleaseMetadata(rawMeta, expectedTag) {
  const cleanTag = String(expectedTag ?? "").trim();
  let candidate = rawMeta;

  if (Array.isArray(rawMeta)) {
    candidate = rawMeta.find((entry) => {
      if (!entry || typeof entry !== "object") return false;
      const entryTag = String(entry.tagName ?? entry.tag_name ?? "").trim();
      return entryTag === cleanTag;
    });
    if (!candidate) {
      throw new Error(
        `Could not locate release metadata (draft or published) for tag "${cleanTag}" in releases list`,
      );
    }
  }

  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new Error("Invalid release metadata: expected JSON object or releases array");
  }

  const tagName =
    typeof candidate.tagName === "string"
      ? candidate.tagName.trim()
      : typeof candidate.tag_name === "string"
        ? candidate.tag_name.trim()
        : "";
  const publishedAt =
    typeof candidate.publishedAt === "string"
      ? candidate.publishedAt.trim()
      : typeof candidate.published_at === "string"
        ? candidate.published_at.trim()
        : "";
  const createdAt =
    typeof candidate.createdAt === "string"
      ? candidate.createdAt.trim()
      : typeof candidate.created_at === "string"
        ? candidate.created_at.trim()
        : "";
  const isDraft = Boolean(candidate.isDraft ?? candidate.draft ?? false);

  return {
    tagName,
    body: typeof candidate.body === "string" ? candidate.body : "",
    publishedAt: isValidPubDate(publishedAt) ? publishedAt : null,
    createdAt: isValidPubDate(createdAt) ? createdAt : null,
    isDraft,
    assets: Array.isArray(candidate.assets) ? candidate.assets : [],
  };
}

/**
 * Deterministically build and validate `latest.json` from release metadata,
 * downloaded updater bundles + `.sig` files, and the repository's `tauri.conf.json`.
 */
export function finalizeLatestJson({
  tag,
  repo,
  releaseMeta,
  assetsDir,
  tauriConf,
  pubkey,
  now = new Date(),
  allowLegacySig = true,
  latestTag,
  changelog,
}) {
  const cleanTag = String(tag ?? "").trim();
  const cleanRepo = String(repo ?? "").trim();
  const tagVersion = extractVersionFromTag(cleanTag);

  if (!REPO_RE.test(cleanRepo)) {
    throw new Error(`Invalid RELEASE_REPO "${cleanRepo}": expected "owner/repo"`);
  }

  const normalizedMeta = resolveReleaseMetadata(releaseMeta, cleanTag);
  if (normalizedMeta.tagName !== cleanTag) {
    throw new Error(
      `Release metadata tagName "${normalizedMeta.tagName}" does not match RELEASE_TAG "${cleanTag}"`,
    );
  }

  if (tauriConf !== undefined && tauriConf !== null) {
    if (typeof tauriConf !== "object") {
      throw new Error("Invalid tauri.conf.json: expected JSON object");
    }
    const confVersion = typeof tauriConf.version === "string" ? tauriConf.version.trim() : "";
    if (!confVersion) {
      throw new Error("tauri.conf.json is missing a valid version field");
    }
    if (confVersion !== tagVersion) {
      throw new Error(
        `Version mismatch: tauri.conf.json version "${confVersion}" does not match release tag "${cleanTag}" (expected "${tagVersion}")`,
      );
    }
  }

  // Existing published manifests may still be reconstructed offline. Only
  // drafts verified against the current Latest are eligible for promotion.
  if (latestTag !== undefined) {
    if (!normalizedMeta.isDraft) throw new Error("Refusing to modify a published release");
    checkPromotion(`refs/tags/${cleanTag}`, tagVersion, latestTag);
    if (!changelog) throw new Error("Missing CHANGELOG.md for publication");
  }

  const rawPubkey = pubkey ?? tauriConf?.plugins?.updater?.pubkey;
  const parsedPubkey = parseMinisignPublicKey(rawPubkey);

  const releaseAssets = new Map();
  for (const asset of normalizedMeta.assets) {
    if (asset && typeof asset === "object" && typeof asset.name === "string" && asset.name.trim()) {
      const name = asset.name;
      if (
        name.includes("/") ||
        name.includes("\\") ||
        name === "." ||
        name === ".." ||
        path.basename(name) !== name
      ) {
        throw new Error(`Invalid release asset name: ${JSON.stringify(name)}`);
      }
      if (releaseAssets.has(name)) throw new Error(`Duplicate release asset: ${name}`);
      releaseAssets.set(name, asset);
    }
  }
  if (releaseAssets.size === 0) {
    throw new Error(`No release assets found for ${cleanRepo}@${cleanTag}`);
  }

  // Enforce version consistency across every version-bearing release asset filename.
  for (const assetName of releaseAssets.keys()) {
    const fileVersion = extractVersionFromAssetFilename(assetName);
    if (fileVersion !== null && fileVersion !== tagVersion) {
      throw new Error(
        `Version mismatch in release asset "${assetName}": filename version "${fileVersion}" does not match release tag "${cleanTag}" (expected "${tagVersion}")`,
      );
    }
  }

  // Inspect optional existing latest.json for conflict detection (never trust its version over tag).
  let existingManifest = null;
  const existingLatestPath = path.join(assetsDir, "latest.json");
  if (fs.existsSync(existingLatestPath)) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(existingLatestPath, "utf8"));
    } catch (err) {
      throw new Error(`Existing latest.json is invalid JSON: ${err.message}`);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Existing latest.json must be a JSON object");
    }
    const existingVersion = typeof parsed.version === "string" ? parsed.version.trim() : "";
    if (!existingVersion) {
      throw new Error(
        `Existing latest.json is missing a valid version field (expected "${tagVersion}")`,
      );
    }
    if (existingVersion !== tagVersion) {
      throw new Error(
        `Version conflict: existing latest.json declares version "${existingVersion}", which conflicts with release tag "${cleanTag}" (expected "${tagVersion}")`,
      );
    }
    existingManifest = parsed;
  }

  const notes = changelog ? releaseNotes(changelog, tagVersion) :
    typeof existingManifest?.notes === "string" && existingManifest.notes.trim()
      ? existingManifest.notes
      : normalizedMeta.body;

  const nowIso = now instanceof Date ? now.toISOString() : String(now);
  const pubDate = isValidPubDate(existingManifest?.pub_date)
    ? existingManifest.pub_date.trim()
    : normalizedMeta.publishedAt || normalizedMeta.createdAt || nowIso;

  const verifiedCache = new Map();

  function verifyReleaseBundle(assetName) {
    if (verifiedCache.has(assetName)) {
      return verifiedCache.get(assetName);
    }

    const sigName = `${assetName}.sig`;
    if (!releaseAssets.has(assetName)) {
      throw new Error(
        `Required release asset missing from ${cleanRepo}@${cleanTag}: ${assetName} (available: ${[...releaseAssets.keys()].sort().join(", ")})`,
      );
    }
    if (!releaseAssets.has(sigName)) {
      throw new Error(
        `Required signature asset missing from ${cleanRepo}@${cleanTag}: ${sigName}`,
      );
    }

    const filePath = path.join(assetsDir, assetName);
    const sigPath = path.join(assetsDir, sigName);
    const verified = verifyMinisignFile({
      filePath,
      sigPath,
      publicKey: parsedPubkey,
      allowLegacy: allowLegacySig,
    });

    const verifiedVersionSources = [];

    const filenameVersion = extractVersionFromAssetFilename(assetName);
    if (filenameVersion !== null) {
      if (filenameVersion !== tagVersion) {
        throw new Error(
          `Asset filename version mismatch for "${assetName}": found "${filenameVersion}", expected "${tagVersion}"`,
        );
      }
      verifiedVersionSources.push("filename");
    }

    validateTrustedCommentMetadata(verified.trustedCommentFields, {
      assetName,
      expectedVersion: tagVersion,
      sigName,
    });
    verifiedVersionSources.push("sig-trusted-comment");

    if (assetName.endsWith(".app.tar.gz")) {
      const plistInfo = extractAppBundleVersionFromTarGz(verified.data);
      if (plistInfo.shortVersion !== tagVersion) {
        throw new Error(
          `macOS bundle Info.plist version mismatch in "${assetName}" (${plistInfo.entryPath}): found "${plistInfo.shortVersion}", expected "${tagVersion}"`,
        );
      }
      verifiedVersionSources.push("info-plist");
    }

    if (verifiedVersionSources.length === 0) {
      throw new Error(
        `Cannot verify version binding for "${assetName}": neither filename, signed trusted comment, nor bundle metadata declared version "${tagVersion}"`,
      );
    }

    const record = {
      assetName,
      sigName,
      signature: verified.signature,
      url: buildAssetDownloadUrl(cleanRepo, cleanTag, assetName),
      algorithm: verified.algorithm,
      keyIdHex: verified.keyIdHex,
      trustedComment: verified.trustedComment,
      verifiedVersionSources,
    };
    verifiedCache.set(assetName, record);
    return record;
  }

  // 1. Verify required macOS updater bundles
  const macArm = verifyReleaseBundle("VibePaw_aarch64.app.tar.gz");
  const macX64 = verifyReleaseBundle("VibePaw_x64.app.tar.gz");

  // 2. Locate and verify Windows updater bundle(s) bound strictly to tagVersion
  const assetNamesSorted = [...releaseAssets.keys()].sort();
  const winExeMatches = assetNamesSorted.filter((n) => WINDOWS_NSIS_EXE_RE.test(n));
  const winNsisZipMatches = assetNamesSorted.filter((n) => WINDOWS_NSIS_ZIP_RE.test(n));
  const winMsiMatches = assetNamesSorted.filter((n) => WINDOWS_MSI_RE.test(n));

  const expectedWinExe = `VibePaw_${tagVersion}_x64-setup.exe`;
  const expectedWinNsisZip = `VibePaw_${tagVersion}_x64-setup.nsis.zip`;

  let winNsis = null;
  if (winExeMatches.includes(expectedWinExe)) {
    winNsis = verifyReleaseBundle(expectedWinExe);
  } else if (winNsisZipMatches.includes(expectedWinNsisZip)) {
    winNsis = verifyReleaseBundle(expectedWinNsisZip);
  }

  const signedWinMsiMatches = winMsiMatches.filter((n) => releaseAssets.has(`${n}.sig`));
  let winMsi = null;
  if (signedWinMsiMatches.length === 1) {
    winMsi = verifyReleaseBundle(signedWinMsiMatches[0]);
  } else if (signedWinMsiMatches.length > 1) {
    throw new Error(
      `Ambiguous signed Windows MSI assets in ${cleanRepo}@${cleanTag}: ${signedWinMsiMatches.join(", ")}`,
    );
  }

  if (!winNsis) {
    throw new Error(
      `Missing required Windows NSIS updater asset for version ${tagVersion}: expected "${expectedWinExe}" (or "${expectedWinNsisZip}")`,
    );
  }

  // 3. Also cryptographically verify every remaining `.sig` asset in the release so no
  //    corrupted or tampered signed bundle can coexist in the release.
  for (const name of assetNamesSorted) {
    if (!name.endsWith(".sig")) continue;
    const baseAsset = name.slice(0, -".sig".length);
    if (!baseAsset) {
      throw new Error(`Invalid signature asset name: "${name}"`);
    }
    verifyReleaseBundle(baseAsset);
  }

  // 4. Construct deterministic platforms map containing ONLY verified entries
  const makeEntry = (rec) => ({ signature: rec.signature, url: rec.url });
  const platforms = {
    "darwin-aarch64": makeEntry(macArm),
    "darwin-aarch64-app": makeEntry(macArm),
    "darwin-x86_64": makeEntry(macX64),
    "darwin-x86_64-app": makeEntry(macX64),
    "windows-x86_64": makeEntry(winNsis),
    "windows-x86_64-nsis": makeEntry(winNsis),
  };
  if (winMsi) {
    platforms["windows-x86_64-msi"] = makeEntry(winMsi);
  }

  const manifest = {
    ...(normalizedMeta.isDraft && { sha256: verifyInstallers(releaseAssets, assetsDir, tagVersion) }),
    version: tagVersion,
    notes,
    pub_date: pubDate,
    platforms,
  };

  // 5. Final structural post-validation before returning
  const expectedPrefix = `https://github.com/${cleanRepo}/releases/download/${cleanTag}/`;
  if (manifest.version !== tagVersion) {
    throw new Error(`Post-validation failed: manifest version mismatch`);
  }
  for (const key of REQUIRED_PLATFORM_KEYS) {
    const entry = manifest.platforms[key];
    if (!entry || typeof entry !== "object") {
      throw new Error(`Post-validation failed: missing required platform key "${key}"`);
    }
    if (typeof entry.signature !== "string" || !entry.signature.trim()) {
      throw new Error(`Post-validation failed: empty signature for "${key}"`);
    }
    if (typeof entry.url !== "string" || !entry.url.startsWith(expectedPrefix)) {
      throw new Error(`Post-validation failed: unexpected url for "${key}": ${entry.url}`);
    }
    const decodedAsset = decodeURIComponent(entry.url.slice(expectedPrefix.length));
    if (!releaseAssets.has(decodedAsset)) {
      throw new Error(
        `Post-validation failed: asset "${decodedAsset}" for "${key}" is not in release`,
      );
    }
  }

  return {
    manifest,
    verifiedAssets: [...verifiedCache.values()],
    pubkeyKeyIdHex: parsedPubkey.keyIdHex,
  };
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected positional argument: ${token}`);
    }
    const key = token.slice(2);
    const val = argv[i + 1];
    if (val === undefined || val.startsWith("--")) {
      throw new Error(`Missing value for --${key}`);
    }
    args[key] = val;
    i += 1;
  }
  return args;
}

export function runCli(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  const tag = args.tag ?? process.env.RELEASE_TAG;
  const repo = args.repo ?? process.env.RELEASE_REPO;
  const releaseJsonPath = args["release-json"];
  const assetsDir = args["assets-dir"];
  const tauriConfPath =
    args["tauri-conf"] ??
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "tauri.conf.json");
  const outPath = args.out;

  if (!tag || !repo || !releaseJsonPath || !assetsDir || !outPath) {
    throw new Error(
      "Usage: finalize-latest-json.mjs --tag <vX.Y.Z> --repo <owner/repo> --release-json <path> --assets-dir <dir> --tauri-conf <path> --out <path>",
    );
  }

  const releaseMeta = JSON.parse(fs.readFileSync(releaseJsonPath, "utf8"));
  const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, "utf8"));

  const result = finalizeLatestJson({
    tag,
    repo,
    releaseMeta,
    assetsDir,
    tauriConf,
    latestTag: args["latest-tag"],
    changelog: args.changelog && fs.readFileSync(args.changelog, "utf8"),
  });

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  if (args["cask-template"]) {
    const cask = renderCask(fs.readFileSync(args["cask-template"], "utf8"), result.manifest);
    fs.writeFileSync(path.join(path.dirname(outPath), "vibepaw.rb"), cask);
    fs.writeFileSync(path.join(path.dirname(outPath), "notes.md"), result.manifest.notes);
  }
  fs.writeFileSync(outPath, `${JSON.stringify(result.manifest, null, 2)}\n`, "utf8");

  const summary = result.verifiedAssets
    .map(
      (a) =>
        `${a.assetName} [${a.algorithm}, key=${a.keyIdHex}, version-via=${a.verifiedVersionSources.join("+")}]`,
    )
    .join("; ");
  console.log(
    `[finalize-latest-json] Verified and wrote ${outPath} for ${repo}@${tag} ` +
      `(version=${result.manifest.version}, pubkey=${result.pubkeyKeyIdHex}, ` +
      `platforms=${Object.keys(result.manifest.platforms).join(",")})`,
  );
  console.log(`[finalize-latest-json] Verified bundles: ${summary}`);
  return result;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  try {
    runCli();
  } catch (err) {
    console.error(`[finalize-latest-json] FAILED: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }
}
