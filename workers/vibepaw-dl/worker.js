// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Cloudflare Worker for `dl.vibepaw.app` — zero-dependency edge proxy for VibePaw Releases.
 *
 * Routes:
 * - GET/HEAD /latest/latest.json      -> Validated Tauri updater manifest (s-maxage=60, no SWR, no partial caching)
 * - GET/HEAD /latest/downloads.json   -> Website download index derived from validated latest.json (s-maxage=60, no SWR)
 * - GET/HEAD /releases/v<ver>/<asset> -> Streaming immutable asset proxy to GitHub Releases (max-age=31536000, immutable, zero 302)
 *
 * Cache guarantees:
 * - Never serves stale manifests via `stale-while-revalidate`.
 * - Honors `Cache-Control: no-cache` and `Pragma: no-cache` request headers by bypassing `caches.default`,
 *   fetching fresh upstream, and refreshing the edge cache entry when valid.
 * - Refuses to cache partial/invalid `latest.json` (requires HTTP 200, valid JSON, non-empty `version`,
 *   and all 3 core platform keys: `darwin-aarch64`, `darwin-x86_64`, `windows-x86_64`).
 */

export const GITHUB_REPO = "Arongjun/VibePaw";
export const DL_BASE_URL = "https://dl.vibepaw.app";
export const GITHUB_LATEST_MANIFEST_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/latest.json`;
export const GITHUB_RELEASE_DOWNLOAD_PREFIX = `https://github.com/${GITHUB_REPO}/releases/download/`;

export const LATEST_CACHE_CONTROL = "public, max-age=0, s-maxage=60, must-revalidate";
export const RELEASE_ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";
export const REQUIRED_LATEST_PLATFORMS = Object.freeze([
  "darwin-aarch64",
  "darwin-x86_64",
  "windows-x86_64",
]);

const RELEASE_TAG_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SAFE_ASSET_NAME_RE = /^[A-Za-z0-9._-]+$/;

export function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Cache-Control, Pragma, If-None-Match, If-Modified-Since, Range",
    "Access-Control-Expose-Headers": "Content-Length, Content-Type, Content-Range, Accept-Ranges, ETag, X-VibePaw-Cache",
    ...extra,
  };
}

/**
 * Return true when the client explicitly asks to revalidate / bypass edge cache.
 */
export function shouldBypassCache(request) {
  const cc = (request.headers.get("Cache-Control") || "").toLowerCase();
  const pragma = (request.headers.get("Pragma") || "").toLowerCase();
  return (
    /(?:^|[,\s])no-cache(?:$|[,\s=])/.test(cc) ||
    /(?:^|[,\s])no-store(?:$|[,\s=])/.test(cc) ||
    /(?:^|[,\s])max-age\s*=\s*0(?:$|[,\s])/.test(cc) ||
    /(?:^|[,\s])no-cache(?:$|[,\s])/.test(pragma)
  );
}

/**
 * Strictly validate an upstream `latest.json` object before allowing edge caching.
 */
export function validateLatestManifest(manifest) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { valid: false, reason: "manifest is not a JSON object" };
  }
  const version = typeof manifest.version === "string" ? manifest.version.trim() : "";
  if (!version) {
    return { valid: false, reason: "missing or empty version" };
  }
  const platforms = manifest.platforms;
  if (!platforms || typeof platforms !== "object" || Array.isArray(platforms)) {
    return { valid: false, reason: "missing or invalid platforms map" };
  }
  for (const key of REQUIRED_LATEST_PLATFORMS) {
    const entry = platforms[key];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { valid: false, reason: `missing required platform "${key}"` };
    }
    if (typeof entry.url !== "string" || !entry.url.trim()) {
      return { valid: false, reason: `missing url for platform "${key}"` };
    }
    if (typeof entry.signature !== "string" || !entry.signature.trim()) {
      return { valid: false, reason: `missing signature for platform "${key}"` };
    }
  }
  return { valid: true, version };
}

/**
 * Rewrite GitHub Release download URLs inside `latest.json` to `https://dl.vibepaw.app/releases/<tag>/<asset>`.
 */
export function rewriteLatestManifestUrls(manifest, baseUrl = DL_BASE_URL) {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const platforms = {};
  for (const [key, entry] of Object.entries(manifest.platforms || {})) {
    if (!entry || typeof entry !== "object") continue;
    let url = entry.url;
    if (typeof url === "string" && url.startsWith(GITHUB_RELEASE_DOWNLOAD_PREFIX)) {
      const rest = url.slice(GITHUB_RELEASE_DOWNLOAD_PREFIX.length);
      url = `${cleanBase}/releases/${rest}`;
    }
    platforms[key] = { ...entry, url };
  }
  return {
    ...manifest,
    version: manifest.version.trim(),
    platforms,
  };
}

/**
 * Build the website `/latest/downloads.json` index from a validated `latest.json`.
 */
export function buildDownloadsManifest(manifest, baseUrl = DL_BASE_URL) {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const version = manifest.version.trim();
  const tag = version.startsWith("v") ? version : `v${version}`;
  const cleanVer = tag.slice(1);
  return {
    version: cleanVer,
    tag,
    pub_date: typeof manifest.pub_date === "string" ? manifest.pub_date : "",
    base_url: cleanBase,
    downloads: {
      mac_arm64: `${cleanBase}/releases/${tag}/VibePaw_${cleanVer}_aarch64.dmg`,
      mac_intel: `${cleanBase}/releases/${tag}/VibePaw_${cleanVer}_x64.dmg`,
      windows_x64: `${cleanBase}/releases/${tag}/VibePaw_${cleanVer}_x64-setup.exe`,
    },
    aliases: {
      mac_arm64: `${cleanBase}/latest/VibePaw-macOS-arm64.dmg`,
      mac_intel: `${cleanBase}/latest/VibePaw-macOS-intel.dmg`,
      windows_x64: `${cleanBase}/latest/VibePaw-Windows-x64-setup.exe`,
    },
    updater_manifest: `${cleanBase}/latest/latest.json`,
  };
}

function makeCacheKey(url) {
  const normalized = new URL(url);
  normalized.search = "";
  return new Request(normalized.toString(), { method: "GET" });
}

function jsonResponse(body, { status = 200, cacheControl = "no-store", cacheStatus = "MISS", isHead = false } = {}) {
  const text = typeof body === "string" ? body : `${JSON.stringify(body, null, 2)}\n`;
  return new Response(isHead ? null : text, {
    status,
    headers: corsHeaders({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
      "X-VibePaw-Cache": cacheStatus,
    }),
  });
}

function getDefaultCache() {
  return typeof caches !== "undefined" && caches?.default ? caches.default : null;
}

function waitUntilSafe(ctx, promise) {
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(promise);
  }
}

async function handleLatestEndpoint(request, url, ctx, kind) {
  const isHead = request.method === "HEAD";
  const cache = getDefaultCache();
  const cacheKey = makeCacheKey(url);
  const bypass = shouldBypassCache(request);

  if (!bypass && cache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set("Cache-Control", LATEST_CACHE_CONTROL);
      headers.set("X-VibePaw-Cache", "HIT");
      for (const [k, v] of Object.entries(corsHeaders())) {
        if (!headers.has(k)) headers.set(k, v);
      }
      return new Response(isHead ? null : cached.body, {
        status: cached.status,
        headers,
      });
    }
  }

  let upstream;
  try {
    upstream = await fetch(GITHUB_LATEST_MANIFEST_URL, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": "VibePaw-DL-Worker/1.0",
        Accept: "application/json",
        "Cache-Control": "no-cache",
      },
      cf: { cacheTtl: 0, cacheEverything: false },
    });
  } catch (err) {
    return jsonResponse(
      { error: "upstream_fetch_failed", detail: String(err?.message || err) },
      { status: 502, cacheControl: "no-store", cacheStatus: "ERROR", isHead },
    );
  }

  if (upstream.status !== 200) {
    return jsonResponse(
      { error: "upstream_non_200", status: upstream.status },
      { status: 502, cacheControl: "no-store", cacheStatus: "BYPASS-STATUS", isHead },
    );
  }

  let parsed;
  try {
    parsed = await upstream.json();
  } catch {
    return jsonResponse(
      { error: "invalid_upstream_json" },
      { status: 502, cacheControl: "no-store", cacheStatus: "BYPASS-INVALID-JSON", isHead },
    );
  }

  const check = validateLatestManifest(parsed);
  if (!check.valid) {
    // Refuse to cache partial/invalid latest.json in caches.default
    return jsonResponse(
      { error: "incomplete_release_manifest", reason: check.reason },
      { status: 503, cacheControl: "no-store", cacheStatus: "BYPASS-PARTIAL", isHead },
    );
  }

  const origin = `${url.protocol}//${url.host}` || DL_BASE_URL;
  const payload =
    kind === "downloads"
      ? buildDownloadsManifest(parsed, origin)
      : rewriteLatestManifestUrls(parsed, origin);
  const bodyText = `${JSON.stringify(payload, null, 2)}\n`;
  const cacheStatus = bypass ? "BYPASS" : "MISS";

  const responseHeaders = corsHeaders({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": LATEST_CACHE_CONTROL,
    "X-VibePaw-Cache": cacheStatus,
  });

  if (cache) {
    const cacheable = new Response(bodyText, {
      status: 200,
      headers: {
        ...responseHeaders,
        "X-VibePaw-Cache": "HIT",
      },
    });
    waitUntilSafe(ctx, cache.put(cacheKey, cacheable));
  }

  return new Response(isHead ? null : bodyText, {
    status: 200,
    headers: responseHeaders,
  });
}

function guessAssetContentType(filename) {
  if (filename.endsWith(".sig")) return "text/plain; charset=utf-8";
  if (filename.endsWith(".json")) return "application/json; charset=utf-8";
  if (filename.endsWith(".dmg")) return "application/x-apple-diskimage";
  if (filename.endsWith(".tar.gz")) return "application/gzip";
  if (filename.endsWith(".exe")) return "application/vnd.microsoft.portable-executable";
  return "application/octet-stream";
}

async function handleReleaseAsset(request, url) {
  const isHead = request.method === "HEAD";
  const match = url.pathname.match(/^\/releases\/([^/]+)\/([^/]+)$/);
  if (!match) {
    return jsonResponse({ error: "not_found" }, { status: 404, cacheControl: "no-store", cacheStatus: "MISS", isHead });
  }

  let tag;
  let asset;
  try {
    tag = decodeURIComponent(match[1]);
    asset = decodeURIComponent(match[2]);
  } catch {
    return jsonResponse({ error: "bad_request" }, { status: 400, cacheControl: "no-store", cacheStatus: "MISS", isHead });
  }

  if (
    !RELEASE_TAG_RE.test(tag) ||
    !SAFE_ASSET_NAME_RE.test(asset) ||
    asset === "." ||
    asset === ".." ||
    asset.includes("..")
  ) {
    return jsonResponse({ error: "invalid_release_path" }, { status: 400, cacheControl: "no-store", cacheStatus: "MISS", isHead });
  }

  const upstreamUrl = `${GITHUB_RELEASE_DOWNLOAD_PREFIX}${encodeURIComponent(tag)}/${encodeURIComponent(asset)}`;
  const upstreamHeaders = new Headers({
    "User-Agent": "VibePaw-DL-Worker/1.0",
  });
  const range = request.headers.get("Range");
  if (range) {
    upstreamHeaders.set("Range", range);
  }

  let upstream;
  try {
    // Follow GitHub's 302 to objects.githubusercontent.com inside the Worker:
    // clients receive a direct streamed response with zero 302 redirect to GitHub.
    upstream = await fetch(upstreamUrl, {
      method: isHead ? "HEAD" : "GET",
      headers: upstreamHeaders,
      redirect: "follow",
    });
  } catch (err) {
    return jsonResponse(
      { error: "upstream_asset_fetch_failed", detail: String(err?.message || err) },
      { status: 502, cacheControl: "no-store", cacheStatus: "ERROR", isHead },
    );
  }

  if (!upstream.ok && upstream.status !== 206) {
    return jsonResponse(
      { error: "asset_not_found", status: upstream.status },
      { status: upstream.status === 404 ? 404 : 502, cacheControl: "no-store", cacheStatus: "MISS", isHead },
    );
  }

  const outHeaders = new Headers(
    corsHeaders({
      "Content-Type": upstream.headers.get("Content-Type") || guessAssetContentType(asset),
      "Cache-Control": RELEASE_ASSET_CACHE_CONTROL,
      "X-VibePaw-Cache": "STREAM",
    }),
  );
  for (const h of ["Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified", "Content-Disposition"]) {
    const val = upstream.headers.get(h);
    if (val) outHeaders.set(h, val);
  }

  // Stream upstream.body directly without buffering large binaries in Worker memory
  return new Response(isHead ? null : upstream.body, {
    status: upstream.status,
    headers: outHeaders,
  });
}

export async function handleRequest(request, _env, ctx) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse(
      { error: "method_not_allowed" },
      { status: 405, cacheControl: "no-store", cacheStatus: "MISS" },
    );
  }

  const url = new URL(request.url);
  if (url.pathname === "/latest/latest.json") {
    return handleLatestEndpoint(request, url, ctx, "latest");
  }
  if (url.pathname === "/latest/downloads.json") {
    return handleLatestEndpoint(request, url, ctx, "downloads");
  }
  if (url.pathname.startsWith("/releases/")) {
    return handleReleaseAsset(request, url);
  }

  return jsonResponse(
    { error: "not_found" },
    { status: 404, cacheControl: "no-store", cacheStatus: "MISS", isHead: request.method === "HEAD" },
  );
}

export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },
};
