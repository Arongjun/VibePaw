// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Cloudflare Worker for `dl.vibepaw.app` — zero-dependency edge proxy for VibePaw Releases.
 *
 * Routes:
 * - GET/HEAD /latest/latest.json              -> Validated Tauri updater manifest (s-maxage=60, no SWR, no partial caching)
 * - GET/HEAD /latest/downloads.json           -> Website download index derived from validated latest.json (s-maxage=60, no SWR)
 * - GET/HEAD /latest/<allowlisted-alias>      -> Streaming latest installer alias resolved from validated latest.json
 * - GET/HEAD /releases/v<ver>/<asset>         -> Streaming immutable asset proxy to GitHub Releases (max-age=31536000, immutable, zero 302)
 *
 * Security & cache guarantees:
 * - Never serves stale manifests via `stale-while-revalidate`.
 * - Coalesces incoming `Cache-Control: no-cache` / `Pragma: no-cache` requests within a 15s minimum
 *   edge refresh window (`X-VibePaw-Fetched-At`) to prevent anonymous origin-amplification DoS.
 * - Refuses to cache or serve partial/tampered `latest.json` (requires HTTP 200, valid JSON,
 *   valid semver `version`, all 3 core platform keys, and strict per-platform host + tag + filename validation).
 * - Follows upstream GitHub redirects manually (max 3 hops) with a strict HTTPS hostname allowlist.
 */

export const GITHUB_REPO = "Arongjun/VibePaw";
export const CANONICAL_DL_BASE_URL = "https://dl.vibepaw.app";
export const DL_BASE_URL = CANONICAL_DL_BASE_URL;
export const DL_HOST = "dl.vibepaw.app";
export const GITHUB_LATEST_MANIFEST_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/latest.json`;
export const GITHUB_RELEASE_DOWNLOAD_PREFIX = `https://github.com/${GITHUB_REPO}/releases/download/`;

export const LATEST_CACHE_CONTROL = "public, max-age=0, s-maxage=60, must-revalidate";
export const LATEST_ALIAS_CACHE_CONTROL = "public, max-age=60, s-maxage=60";
export const RELEASE_ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";
export const MIN_EDGE_REFRESH_INTERVAL_MS = 15_000;
export const MIN_ORIGIN_REFRESH_MS = MIN_EDGE_REFRESH_INTERVAL_MS;
export const MIN_FAILURE_RETRY_MS = 10_000;
export const MAX_UPSTREAM_REDIRECTS = 3;

// Isolate-scoped single-flight map, origin refresh rate floor, and failure backoff
// to prevent cache stampedes and unbounded upstream retries under outage/abuse.
const inFlightOriginRefreshes = new Map();
const lastOriginRefreshAt = new Map();
const lastOriginFailureAt = new Map();

export function resetIsolateCoalescingState() {
  inFlightOriginRefreshes.clear();
  lastOriginRefreshAt.clear();
  lastOriginFailureAt.clear();
}

export const ALLOWED_UPSTREAM_HOSTS = Object.freeze([
  "github.com",
  "api.github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

export const REQUIRED_LATEST_PLATFORMS = Object.freeze([
  "darwin-aarch64",
  "darwin-x86_64",
  "windows-x86_64",
]);

export const LATEST_ALIAS_BUILDERS = Object.freeze({
  "/latest/VibePaw-macOS-arm64.dmg": (ver) => `VibePaw_${ver}_aarch64.dmg`,
  "/latest/VibePaw-macOS-intel.dmg": (ver) => `VibePaw_${ver}_x64.dmg`,
  "/latest/VibePaw-Windows-x64-setup.exe": (ver) => `VibePaw_${ver}_x64-setup.exe`,
});

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const RELEASE_TAG_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SAFE_ASSET_NAME_RE = /^[A-Za-z0-9._-]+$/;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Cache-Control, Pragma, If-None-Match, If-Modified-Since, Range, If-Range",
    "Access-Control-Expose-Headers":
      "Content-Length, Content-Type, Content-Range, Accept-Ranges, ETag, Last-Modified, X-VibePaw-Cache, X-VibePaw-Fetched-At",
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

function isSafeAssetFilename(name) {
  return (
    typeof name === "string" &&
    name.length > 0 &&
    name !== "." &&
    name !== ".." &&
    !name.includes("..") &&
    SAFE_ASSET_NAME_RE.test(name)
  );
}

/**
 * Validate an upstream URL against the strict HTTPS allowlist for GitHub Releases & CDN hops.
 */
export function isAllowedUpstreamUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl || /[\s\r\n\t\0\\]/.test(rawUrl)) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password || parsed.port) return false;
  return ALLOWED_UPSTREAM_HOSTS.includes(parsed.hostname);
}

/**
 * Fetch an upstream URL with `redirect: "manual"` and a bounded (max 3) redirect loop
 * verifying every redirect hop against `ALLOWED_UPSTREAM_HOSTS`.
 */
export async function fetchWithAllowlistedRedirects(initialUrl, init = {}) {
  if (!isAllowedUpstreamUrl(initialUrl)) {
    throw new Error("Blocked disallowed initial upstream URL");
  }

  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_UPSTREAM_REDIRECTS; hop += 1) {
    const res = await fetch(currentUrl, {
      ...init,
      redirect: "manual",
    });

    if (!REDIRECT_STATUSES.has(res.status)) {
      return res;
    }

    const location = res.headers.get("Location");
    try {
      await res.body?.cancel?.();
    } catch {
      // Ignore stream cancel errors on redirect responses
    }
    if (!location) {
      throw new Error("Upstream redirect missing Location header");
    }
    if (hop === MAX_UPSTREAM_REDIRECTS) {
      throw new Error(`Exceeded maximum upstream redirects (${MAX_UPSTREAM_REDIRECTS})`);
    }

    let nextUrl;
    try {
      nextUrl = new URL(location, currentUrl).toString();
    } catch {
      throw new Error("Upstream redirect Location is not a valid URL");
    }
    if (!isAllowedUpstreamUrl(nextUrl)) {
      throw new Error(`Blocked upstream redirect to disallowed host: ${new URL(nextUrl).hostname}`);
    }
    currentUrl = nextUrl;
  }

  throw new Error("Unexpected redirect loop termination");
}

/**
 * Validate a single platform entry's download URL against strict host, tag, and filename rules.
 * Accepts only:
 * - `https://github.com/Arongjun/VibePaw/releases/download/v<version>/<safeAsset>`
 * - `https://dl.vibepaw.app/releases/v<version>/<safeAsset>`
 */
export function validatePlatformAssetUrl(rawUrl, expectedTag) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { valid: false, reason: "empty url" };
  }
  const trimmed = rawUrl.trim();
  if (/[\s\r\n\t\0\\]/.test(trimmed) || trimmed.includes("..") || /%2e/i.test(trimmed)) {
    return { valid: false, reason: "unsafe characters in url" };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: "malformed url" };
  }

  if (parsed.protocol !== "https:") {
    return { valid: false, reason: "non-https url" };
  }
  if (parsed.username || parsed.password || parsed.port) {
    return { valid: false, reason: "url must not contain userinfo or explicit port" };
  }
  if (parsed.search || parsed.hash) {
    return { valid: false, reason: "url must not contain query or fragment" };
  }

  let prefix;
  if (parsed.hostname === "github.com") {
    prefix = `/${GITHUB_REPO}/releases/download/${expectedTag}/`;
  } else if (parsed.hostname === DL_HOST) {
    prefix = `/releases/${expectedTag}/`;
  } else {
    return { valid: false, reason: `disallowed host "${parsed.hostname}"` };
  }

  if (!parsed.pathname.startsWith(prefix)) {
    return {
      valid: false,
      reason: `path "${parsed.pathname}" does not match expected release tag "${expectedTag}"`,
    };
  }

  const encodedAsset = parsed.pathname.slice(prefix.length);
  if (!encodedAsset || encodedAsset.includes("/")) {
    return { valid: false, reason: "invalid asset path segment" };
  }

  let assetName;
  try {
    assetName = decodeURIComponent(encodedAsset);
  } catch {
    return { valid: false, reason: "malformed percent-encoding in asset filename" };
  }

  if (!isSafeAssetFilename(assetName)) {
    return { valid: false, reason: `unsafe asset filename "${assetName}"` };
  }

  return { valid: true, assetName, tag: expectedTag };
}

/**
 * Strictly validate an upstream `latest.json` object before allowing edge caching or serving.
 * Verifies valid semver `version`, all 3 required core platforms, and strict URL/tag/host
 * conformance for EVERY platform entry present in `manifest.platforms`.
 */
export function validateLatestManifest(manifest) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { valid: false, reason: "manifest is not a JSON object" };
  }
  const rawVersion = typeof manifest.version === "string" ? manifest.version.trim() : "";
  if (!rawVersion) {
    return { valid: false, reason: "missing or empty version" };
  }
  const cleanVersion = rawVersion.startsWith("v") ? rawVersion.slice(1) : rawVersion;
  if (!SEMVER_RE.test(cleanVersion)) {
    return { valid: false, reason: `invalid semver version "${rawVersion}"` };
  }
  const expectedTag = `v${cleanVersion}`;

  const platforms = manifest.platforms;
  if (!platforms || typeof platforms !== "object" || Array.isArray(platforms)) {
    return { valid: false, reason: "missing or invalid platforms map" };
  }

  for (const key of REQUIRED_LATEST_PLATFORMS) {
    if (!Object.prototype.hasOwnProperty.call(platforms, key)) {
      return { valid: false, reason: `missing required platform "${key}"` };
    }
  }

  for (const [key, entry] of Object.entries(platforms)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { valid: false, reason: `invalid entry for platform "${key}"` };
    }
    if (typeof entry.signature !== "string" || !entry.signature.trim()) {
      return { valid: false, reason: `missing signature for platform "${key}"` };
    }
    const urlCheck = validatePlatformAssetUrl(entry.url, expectedTag);
    if (!urlCheck.valid) {
      return { valid: false, reason: `invalid url for platform "${key}": ${urlCheck.reason}` };
    }
  }

  if (manifest.sha256 !== undefined && !["mac_arm64", "mac_intel", "windows_x64"].every(
    (key) => typeof manifest.sha256?.[key] === "string" && /^[a-f0-9]{64}$/.test(manifest.sha256[key]),
  )) return { valid: false, reason: "invalid installer sha256" };
  return { valid: true, version: cleanVersion, tag: expectedTag };
}

/**
 * Rewrite validated GitHub Release download URLs inside `latest.json` to `https://dl.vibepaw.app/releases/<tag>/<asset>`.
 * Refuses to pass through any unvalidated or third-party URLs.
 */
export function rewriteLatestManifestUrls(manifest, baseUrl = DL_BASE_URL) {
  const check = validateLatestManifest(manifest);
  if (!check.valid) {
    throw new Error(`Cannot rewrite invalid manifest: ${check.reason}`);
  }
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const platforms = {};
  for (const [key, entry] of Object.entries(manifest.platforms)) {
    const urlCheck = validatePlatformAssetUrl(entry.url, check.tag);
    if (!urlCheck.valid) {
      throw new Error(`Invalid platform URL for "${key}": ${urlCheck.reason}`);
    }
    platforms[key] = {
      ...entry,
      url: `${cleanBase}/releases/${check.tag}/${encodeURIComponent(urlCheck.assetName)}`,
    };
  }
  return {
    ...manifest,
    version: check.version,
    platforms,
  };
}

/**
 * Build the website `/latest/downloads.json` index from a validated `latest.json`.
 */
export function buildDownloadsManifest(manifest, baseUrl = DL_BASE_URL) {
  const check = validateLatestManifest(manifest);
  if (!check.valid) {
    throw new Error(`Cannot build downloads manifest from invalid latest.json: ${check.reason}`);
  }
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const cleanVer = check.version;
  const tag = check.tag;
  return {
    version: cleanVer,
    tag,
    pub_date: typeof manifest.pub_date === "string" ? manifest.pub_date : "",
    base_url: cleanBase,
    ...(manifest.sha256 && { sha256: manifest.sha256 }),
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
  const parsed = url instanceof URL ? url : new URL(url);
  const normalized = new URL(parsed.pathname, CANONICAL_DL_BASE_URL);
  normalized.search = "";
  return new Request(normalized.toString(), { method: "GET" });
}

function jsonResponse(
  body,
  { status = 200, cacheControl = "no-store", cacheStatus = "MISS", isHead = false, extraHeaders = {} } = {},
) {
  const text = typeof body === "string" ? body : `${JSON.stringify(body, null, 2)}\n`;
  return new Response(isHead ? null : text, {
    status,
    headers: corsHeaders({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
      "X-VibePaw-Cache": cacheStatus,
      ...extraHeaders,
    }),
  });
}

function getDefaultCache() {
  return typeof caches !== "undefined" && caches?.default ? caches.default : null;
}

function getNowMs(env) {
  return typeof env?.now === "function" ? env.now() : Date.now();
}

function readCachedFetchedAtMs(cachedRes) {
  const raw = cachedRes.headers.get("X-VibePaw-Fetched-At");
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const dateHeader = cachedRes.headers.get("Date");
  if (dateHeader) {
    const parsed = Date.parse(dateHeader);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function waitUntilSafe(ctx, promise) {
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(promise);
  }
}

function respondFromCachedManifest(cached, { isHead, cacheStatus }) {
  const headers = new Headers(cached.headers);
  headers.set("Cache-Control", LATEST_CACHE_CONTROL);
  headers.set("X-VibePaw-Cache", cacheStatus);
  for (const [k, v] of Object.entries(corsHeaders())) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(isHead ? null : cached.body, {
    status: cached.status,
    headers,
  });
}

async function fetchValidatedUpstreamLatest() {
  let upstream;
  try {
    upstream = await fetchWithAllowlistedRedirects(GITHUB_LATEST_MANIFEST_URL, {
      method: "GET",
      headers: {
        "User-Agent": "VibePaw-DL-Worker/1.0",
        Accept: "application/json",
        "Cache-Control": "no-cache",
      },
      cf: { cacheTtl: 0, cacheEverything: false },
    });
  } catch (err) {
    return {
      ok: false,
      status: 502,
      cacheStatus: "ERROR",
      body: { error: "upstream_fetch_failed", detail: String(err?.message || err) },
    };
  }

  if (upstream.status !== 200) {
    return {
      ok: false,
      status: 502,
      cacheStatus: "BYPASS-STATUS",
      body: { error: "upstream_non_200", status: upstream.status },
    };
  }

  let parsed;
  try {
    parsed = await upstream.json();
  } catch {
    return {
      ok: false,
      status: 502,
      cacheStatus: "BYPASS-INVALID-JSON",
      body: { error: "invalid_upstream_json" },
    };
  }

  const check = validateLatestManifest(parsed);
  if (!check.valid) {
    return {
      ok: false,
      status: 503,
      cacheStatus: "BYPASS-PARTIAL",
      body: { error: "incomplete_release_manifest", reason: check.reason },
    };
  }

  return { ok: true, manifest: parsed, version: check.version, tag: check.tag };
}

function isWithinOriginRefreshFloor(nowMs, timestampMs) {
  return (
    timestampMs !== null &&
    timestampMs !== undefined &&
    Number.isFinite(timestampMs) &&
    nowMs - timestampMs >= 0 &&
    nowMs - timestampMs < MIN_ORIGIN_REFRESH_MS
  );
}

function isWithinFailureBackoff(nowMs, failureAtMs) {
  return (
    failureAtMs !== null &&
    failureAtMs !== undefined &&
    Number.isFinite(failureAtMs) &&
    nowMs - failureAtMs >= 0 &&
    nowMs - failureAtMs < MIN_FAILURE_RETRY_MS
  );
}

function failureRetryAfterSeconds(nowMs, failureAtMs) {
  if (!Number.isFinite(failureAtMs)) {
    return Math.ceil(MIN_FAILURE_RETRY_MS / 1000);
  }
  const remainingMs = Math.max(1_000, MIN_FAILURE_RETRY_MS - Math.max(0, nowMs - failureAtMs));
  return Math.ceil(remainingMs / 1000);
}

/**
 * Single-flight coalesce concurrent origin refreshes per isolate key.
 * Always cleans up `inFlightOriginRefreshes` in `finally` so transient failures
 * never wedge future refreshes.
 */
function runSingleFlight(key, loader) {
  let promise = inFlightOriginRefreshes.get(key);
  if (!promise) {
    promise = Promise.resolve()
      .then(loader)
      .finally(() => {
        if (inFlightOriginRefreshes.get(key) === promise) {
          inFlightOriginRefreshes.delete(key);
        }
      });
    inFlightOriginRefreshes.set(key, promise);
  }
  return promise;
}

async function handleLatestEndpoint(request, url, env, ctx, kind) {
  const isHead = request.method === "HEAD";
  const cache = getDefaultCache();
  const cacheKey = makeCacheKey(url);
  const routeKey = kind === "downloads" ? "downloads-json" : "latest-json";
  const bypass = shouldBypassCache(request);
  const nowMs = getNowMs(env);

  let cached = null;
  if (cache) {
    cached = (await cache.match(cacheKey)) || null;
    if (cached) {
      if (!bypass) {
        return respondFromCachedManifest(cached, { isHead, cacheStatus: "HIT" });
      }
      // Coalesce repeated/concurrent anonymous `no-cache` requests onto fresh (<15s) edge cache
      // using both cached response timestamp and isolate-level `lastOriginRefreshAt` rate floor.
      const fetchedAtMs = readCachedFetchedAtMs(cached);
      const lastIsolateRefreshMs = lastOriginRefreshAt.get(routeKey) ?? null;
      if (
        isWithinOriginRefreshFloor(nowMs, fetchedAtMs) ||
        isWithinOriginRefreshFloor(nowMs, lastIsolateRefreshMs)
      ) {
        return respondFromCachedManifest(cached, { isHead, cacheStatus: "HIT-COALESCED" });
      }
    }
  }

  const lastFailureMs = lastOriginFailureAt.get(routeKey) ?? null;
  if (isWithinFailureBackoff(nowMs, lastFailureMs)) {
    if (cached) {
      return respondFromCachedManifest(cached, { isHead, cacheStatus: "HIT-STALE-BACKOFF" });
    }
    const retryAfter = failureRetryAfterSeconds(nowMs, lastFailureMs);
    return jsonResponse(
      { error: "upstream_failure_backoff", retry_after: retryAfter },
      {
        status: 503,
        cacheControl: "no-store",
        cacheStatus: "BACKOFF",
        isHead,
        extraHeaders: { "Retry-After": String(retryAfter) },
      },
    );
  }

  const sharedResponse = await runSingleFlight(routeKey, async () => {
    const fetched = await fetchValidatedUpstreamLatest();
    if (!fetched.ok) {
      const failNowMs = getNowMs(env);
      lastOriginFailureAt.set(routeKey, failNowMs);
      lastOriginFailureAt.set("latest-tag", failNowMs);
      // Refuse to cache partial/invalid/tampered latest.json in caches.default
      return jsonResponse(fetched.body, {
        status: fetched.status,
        cacheControl: "no-store",
        cacheStatus: fetched.cacheStatus,
        isHead: false,
        extraHeaders: { "Retry-After": String(Math.ceil(MIN_FAILURE_RETRY_MS / 1000)) },
      });
    }

    const refreshNowMs = getNowMs(env);
    lastOriginFailureAt.delete(routeKey);
    lastOriginFailureAt.delete("latest-tag");
    lastOriginRefreshAt.set(routeKey, refreshNowMs);
    lastOriginRefreshAt.set("latest-tag", refreshNowMs);

    // Always pin canonical download host so preview (*.workers.dev) requests can never
    // poison cached manifests or emit non-canonical asset URLs.
    const payload =
      kind === "downloads"
        ? buildDownloadsManifest(fetched.manifest, CANONICAL_DL_BASE_URL)
        : rewriteLatestManifestUrls(fetched.manifest, CANONICAL_DL_BASE_URL);
    const bodyText = `${JSON.stringify(payload, null, 2)}\n`;
    const cacheStatus = bypass ? "BYPASS" : "MISS";

    const responseHeaders = corsHeaders({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": LATEST_CACHE_CONTROL,
      Date: new Date(refreshNowMs).toUTCString(),
      "X-VibePaw-Fetched-At": String(refreshNowMs),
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

    return new Response(bodyText, {
      status: 200,
      headers: responseHeaders,
    });
  });

  // Clone per consumer so concurrent callers awaiting the shared single-flight Promise
  // never collide on the same Response body stream.
  const consumerResponse = sharedResponse.clone();
  if (isHead) {
    try {
      await consumerResponse.body?.cancel?.();
    } catch {
      // Ignore stream cancel errors
    }
    return new Response(null, {
      status: consumerResponse.status,
      headers: consumerResponse.headers,
    });
  }
  return consumerResponse;
}

function guessAssetContentType(filename) {
  if (filename.endsWith(".sig")) return "text/plain; charset=utf-8";
  if (filename.endsWith(".json")) return "application/json; charset=utf-8";
  if (filename.endsWith(".dmg")) return "application/x-apple-diskimage";
  if (filename.endsWith(".tar.gz")) return "application/gzip";
  if (filename.endsWith(".exe")) return "application/vnd.microsoft.portable-executable";
  return "application/octet-stream";
}

function matchesIfRange(validator, headers) {
  // Weak entity tags never authorize a byte-range splice. HTTP dates must
  // match Last-Modified exactly, not merely compare as earlier or later.
  if (/^"[^"]*"$/.test(validator)) return validator === headers.get("ETag");
  const date = new Date(validator);
  return Number.isFinite(date.getTime()) && date.toUTCString() === validator &&
    validator === headers.get("Last-Modified");
}

async function streamReleaseAsset(request, { tag, asset, cacheControl, alias = false }) {
  const isHead = request.method === "HEAD";
  if (!RELEASE_TAG_RE.test(tag) || !isSafeAssetFilename(asset)) {
    return jsonResponse(
      { error: "invalid_release_path" },
      { status: 400, cacheControl: "no-store", cacheStatus: "MISS", isHead },
    );
  }

  const upstreamUrl = `${GITHUB_RELEASE_DOWNLOAD_PREFIX}${encodeURIComponent(tag)}/${encodeURIComponent(asset)}`;
  const upstreamHeaders = new Headers({
    "User-Agent": "VibePaw-DL-Worker/1.0",
  });
  const range = request.headers.get("Range");
  const ifRange = request.headers.get("If-Range");
  if (range && (!alias || ifRange)) {
    upstreamHeaders.set("Range", range);
    if (ifRange !== null) upstreamHeaders.set("If-Range", ifRange);
  }

  let upstream;
  try {
    // Follow GitHub's 302 hops manually with strict hostname allowlist:
    // clients receive a direct streamed response with zero 302 redirect to GitHub.
    const fetchAsset = (headers) => fetchWithAllowlistedRedirects(upstreamUrl, {
      method: isHead ? "HEAD" : "GET", headers,
    });
    upstream = await fetchAsset(upstreamHeaders);
    if (upstream.status === 206 && (!upstreamHeaders.has("Range") ||
        (ifRange !== null && !matchesIfRange(ifRange, upstream.headers)))) {
      await upstream.body?.cancel().catch(() => {});
      // A CDN can ignore If-Range. Re-fetch the same resolved tag in full.
      upstream = await fetchAsset(new Headers({ "User-Agent": "VibePaw-DL-Worker/1.0" }));
      if (upstream.status === 206) {
        await upstream.body?.cancel().catch(() => {});
        throw new Error("Unexpected partial response to full download");
      }
    }
  } catch (err) {
    return jsonResponse(
      { error: "upstream_asset_fetch_failed", detail: String(err?.message || err) },
      { status: 502, cacheControl: "no-store", cacheStatus: "ERROR", isHead },
    );
  }

  if (upstream.status === 416) {
    const headers = new Headers(corsHeaders({ "Cache-Control": "no-store" }));
    const contentRange = upstream.headers.get("Content-Range");
    if (/^bytes \*\/\d+$/i.test(contentRange)) headers.set("Content-Range", contentRange);
    await upstream.body?.cancel().catch(() => {});
    return new Response(null, { status: 416, headers });
  }

  if (!upstream.ok) {
    return jsonResponse(
      { error: "asset_not_found", status: upstream.status },
      { status: upstream.status === 404 ? 404 : 502, cacheControl: "no-store", cacheStatus: "MISS", isHead },
    );
  }

  const outHeaders = new Headers(
    corsHeaders({
      "Content-Type": upstream.headers.get("Content-Type") || guessAssetContentType(asset),
      "Cache-Control": cacheControl,
      "X-VibePaw-Cache": "STREAM",
    }),
  );
  for (const h of ["Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified", "Content-Disposition"]) {
    const val = upstream.headers.get(h);
    if (val) outHeaders.set(h, val);
  }
  if (!outHeaders.has("Content-Disposition")) {
    outHeaders.set("Content-Disposition", `attachment; filename="${asset}"`);
  }

  // Stream upstream.body directly without buffering large binaries in Worker memory
  return new Response(isHead ? null : upstream.body, {
    status: upstream.status,
    headers: outHeaders,
  });
}

async function handleLatestAlias(request, _url, env, ctx, assetBuilder) {
  const isHead = request.method === "HEAD";
  const cache = getDefaultCache();
  const latestManifestUrl = new URL("/latest/latest.json", CANONICAL_DL_BASE_URL);
  const latestCacheKey = makeCacheKey(latestManifestUrl);
  const nowMs = getNowMs(env);

  let version = null;
  let tag = null;

  if (cache) {
    const cached = await cache.match(latestCacheKey);
    if (cached) {
      try {
        const parsed = await cached.json();
        const check = validateLatestManifest(parsed);
        if (check.valid) {
          version = check.version;
          tag = check.tag;
        }
      } catch {
        // Ignore corrupted cache entry and fall back to fresh upstream fetch
      }
    }
  }

  if (!version || !tag) {
    const lastFailureMs = lastOriginFailureAt.get("latest-tag") ?? null;
    if (isWithinFailureBackoff(nowMs, lastFailureMs)) {
      const retryAfter = failureRetryAfterSeconds(nowMs, lastFailureMs);
      return jsonResponse(
        { error: "upstream_failure_backoff", retry_after: retryAfter },
        {
          status: 503,
          cacheControl: "no-store",
          cacheStatus: "BACKOFF",
          isHead,
          extraHeaders: { "Retry-After": String(retryAfter) },
        },
      );
    }

    const fetched = await runSingleFlight("latest-tag", async () => {
      const res = await fetchValidatedUpstreamLatest();
      if (res.ok) {
        const refreshNowMs = getNowMs(env);
        lastOriginFailureAt.delete("latest-tag");
        lastOriginFailureAt.delete("latest-json");
        lastOriginRefreshAt.set("latest-tag", refreshNowMs);
        lastOriginRefreshAt.set("latest-json", refreshNowMs);
        if (cache) {
          const bodyText = `${JSON.stringify(rewriteLatestManifestUrls(res.manifest, CANONICAL_DL_BASE_URL), null, 2)}\n`;
          const cacheable = new Response(bodyText, {
            status: 200,
            headers: corsHeaders({
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": LATEST_CACHE_CONTROL,
              Date: new Date(refreshNowMs).toUTCString(),
              "X-VibePaw-Fetched-At": String(refreshNowMs),
              "X-VibePaw-Cache": "HIT",
            }),
          });
          waitUntilSafe(ctx, cache.put(latestCacheKey, cacheable));
        }
      } else {
        const failNowMs = getNowMs(env);
        lastOriginFailureAt.set("latest-tag", failNowMs);
        lastOriginFailureAt.set("latest-json", failNowMs);
      }
      return res;
    });
    if (!fetched.ok) {
      return jsonResponse(fetched.body, {
        status: fetched.status,
        cacheControl: "no-store",
        cacheStatus: fetched.cacheStatus,
        isHead,
        extraHeaders: { "Retry-After": String(Math.ceil(MIN_FAILURE_RETRY_MS / 1000)) },
      });
    }
    version = fetched.version;
    tag = fetched.tag;
  }

  const asset = assetBuilder(version);
  return streamReleaseAsset(request, {
    tag,
    asset,
    cacheControl: LATEST_ALIAS_CACHE_CONTROL,
    alias: true,
  });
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

  return streamReleaseAsset(request, {
    tag,
    asset,
    cacheControl: RELEASE_ASSET_CACHE_CONTROL,
  });
}

export async function handleRequest(request, env, ctx) {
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
    return handleLatestEndpoint(request, url, env, ctx, "latest");
  }
  if (url.pathname === "/latest/downloads.json") {
    return handleLatestEndpoint(request, url, env, ctx, "downloads");
  }
  if (Object.prototype.hasOwnProperty.call(LATEST_ALIAS_BUILDERS, url.pathname)) {
    return handleLatestAlias(request, url, env, ctx, LATEST_ALIAS_BUILDERS[url.pathname]);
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
