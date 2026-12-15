// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";

import worker, {
  CANONICAL_DL_BASE_URL,
  LATEST_ALIAS_CACHE_CONTROL,
  LATEST_CACHE_CONTROL,
  MIN_EDGE_REFRESH_INTERVAL_MS,
  MIN_FAILURE_RETRY_MS,
  MIN_ORIGIN_REFRESH_MS,
  RELEASE_ASSET_CACHE_CONTROL,
  resetIsolateCoalescingState,
  validateLatestManifest,
  validatePlatformAssetUrl,
} from "../workers/vibepaw-dl/worker.js";

function makeCompleteLatestManifest(version = "1.6.13") {
  const tag = `v${version}`;
  return {
    version,
    notes: `VibePaw ${tag} release notes`,
    pub_date: "2026-12-09T02:00:00Z",
    platforms: {
      "darwin-aarch64": {
        signature: "sig-arm64",
        url: `https://github.com/Arongjun/VibePaw/releases/download/${tag}/VibePaw_aarch64.app.tar.gz`,
      },
      "darwin-aarch64-app": {
        signature: "sig-arm64",
        url: `https://github.com/Arongjun/VibePaw/releases/download/${tag}/VibePaw_aarch64.app.tar.gz`,
      },
      "darwin-x86_64": {
        signature: "sig-x64",
        url: `https://github.com/Arongjun/VibePaw/releases/download/${tag}/VibePaw_x64.app.tar.gz`,
      },
      "darwin-x86_64-app": {
        signature: "sig-x64",
        url: `https://github.com/Arongjun/VibePaw/releases/download/${tag}/VibePaw_x64.app.tar.gz`,
      },
      "windows-x86_64": {
        signature: "sig-win",
        url: `https://github.com/Arongjun/VibePaw/releases/download/${tag}/VibePaw_${version}_x64-setup.exe`,
      },
      "windows-x86_64-nsis": {
        signature: "sig-win",
        url: `https://github.com/Arongjun/VibePaw/releases/download/${tag}/VibePaw_${version}_x64-setup.exe`,
      },
    },
  };
}

function createMockCache() {
  const store = new Map();
  let matchCalls = 0;
  let putCalls = 0;
  return {
    store,
    get matchCalls() {
      return matchCalls;
    },
    get putCalls() {
      return putCalls;
    },
    async match(req) {
      matchCalls += 1;
      const key = typeof req === "string" ? req : req.url;
      const entry = store.get(key);
      return entry ? entry.clone() : undefined;
    },
    async put(req, res) {
      putCalls += 1;
      const key = typeof req === "string" ? req : req.url;
      store.set(key, res.clone());
    },
  };
}

async function withMockWorkerGlobals({ fetchImpl, cache }, fn) {
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const pending = [];
  const ctx = {
    waitUntil(p) {
      pending.push(Promise.resolve(p));
    },
  };
  globalThis.fetch = fetchImpl;
  globalThis.caches = { default: cache };
  resetIsolateCoalescingState();
  try {
    const result = await fn(ctx, async () => {
      await Promise.all(pending.splice(0, pending.length));
    });
    await Promise.all(pending);
    return result;
  } finally {
    resetIsolateCoalescingState();
    globalThis.fetch = prevFetch;
    if (prevCaches === undefined) {
      delete globalThis.caches;
    } else {
      globalThis.caches = prevCaches;
    }
  }
}

test("/latest/latest.json and /latest/downloads.json enforce s-maxage=60 without stale-while-revalidate and rewrite asset URLs", async () => {
  const cache = createMockCache();
  let fetchCount = 0;
  const manifest = makeCompleteLatestManifest("1.6.13");
  const env = { now: () => 1_700_000_000_000 };

  await withMockWorkerGlobals(
    {
      cache,
      fetchImpl: async (url, init) => {
        fetchCount += 1;
        assert.equal(init.redirect, "manual");
        assert.equal(url, "https://github.com/Arongjun/VibePaw/releases/latest/download/latest.json");
        return new Response(JSON.stringify(manifest), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
    async (ctx, flush) => {
      // First fetch -> MISS -> cached
      const res1 = await worker.fetch(new Request("https://dl.vibepaw.app/latest/latest.json"), env, ctx);
      await flush();
      assert.equal(res1.status, 200);
      assert.equal(res1.headers.get("Cache-Control"), LATEST_CACHE_CONTROL);
      assert.match(res1.headers.get("Cache-Control"), /s-maxage=60/);
      assert.doesNotMatch(res1.headers.get("Cache-Control"), /stale-while-revalidate/i);
      assert.equal(res1.headers.get("Access-Control-Allow-Origin"), "*");
      assert.equal(cache.putCalls, 1);
      assert.equal(fetchCount, 1);

      const body1 = await res1.json();
      assert.equal(body1.version, "1.6.13");
      assert.equal(
        body1.platforms["darwin-aarch64"].url,
        "https://dl.vibepaw.app/releases/v1.6.13/VibePaw_aarch64.app.tar.gz",
      );

      // Second normal fetch -> HIT from caches.default (no upstream fetch)
      const res2 = await worker.fetch(new Request("https://dl.vibepaw.app/latest/latest.json"), env, ctx);
      assert.equal(res2.status, 200);
      assert.equal(res2.headers.get("X-VibePaw-Cache"), "HIT");
      assert.equal(fetchCount, 1);

      // /latest/downloads.json -> s-maxage=60, no SWR, matches download-helper schema
      const dlRes = await worker.fetch(new Request("https://dl.vibepaw.app/latest/downloads.json"), env, ctx);
      await flush();
      assert.equal(dlRes.status, 200);
      assert.equal(dlRes.headers.get("Cache-Control"), LATEST_CACHE_CONTROL);
      assert.doesNotMatch(dlRes.headers.get("Cache-Control"), /stale-while-revalidate/i);
      const dlBody = await dlRes.json();
      assert.equal(dlBody.version, "1.6.13");
      assert.equal(dlBody.tag, "v1.6.13");
      assert.equal(
        dlBody.downloads.mac_arm64,
        "https://dl.vibepaw.app/releases/v1.6.13/VibePaw_1.6.13_aarch64.dmg",
      );
      assert.equal(dlBody.aliases.mac_arm64, "https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg");
      assert.equal(dlBody.updater_manifest, "https://dl.vibepaw.app/latest/latest.json");
    },
  );
});

test("no-cache requests coalesce onto fresh <15s edge cache to prevent origin-amplification DoS, then refresh after 15s", async () => {
  const cache = createMockCache();
  let nowMs = 1_700_000_000_000;
  const env = { now: () => nowMs };
  let upstreamVersion = "1.6.12";
  let fetchCount = 0;

  await withMockWorkerGlobals(
    {
      cache,
      fetchImpl: async () => {
        fetchCount += 1;
        return new Response(JSON.stringify(makeCompleteLatestManifest(upstreamVersion)), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
    async (ctx, flush) => {
      // Seed edge cache with v1.6.12 at t=0
      const seedRes = await worker.fetch(new Request("https://dl.vibepaw.app/latest/latest.json"), env, ctx);
      await flush();
      assert.equal((await seedRes.json()).version, "1.6.12");
      assert.equal(fetchCount, 1);

      // New release v1.6.13 ships upstream, but an anonymous no-cache flood arrives 5s later (<15s)
      upstreamVersion = "1.6.13";
      nowMs += 5_000;
      const coalescedRes = await worker.fetch(
        new Request("https://dl.vibepaw.app/latest/latest.json", {
          headers: { "Cache-Control": "no-cache" },
        }),
        env,
        ctx,
      );
      await flush();
      assert.equal(coalescedRes.status, 200);
      assert.equal(coalescedRes.headers.get("X-VibePaw-Cache"), "HIT-COALESCED");
      assert.equal((await coalescedRes.json()).version, "1.6.12");
      assert.equal(fetchCount, 1, "must not hammer GitHub origin within 15s coalesce window");

      // Pragma: no-cache at 14.999s still coalesces
      nowMs += MIN_EDGE_REFRESH_INTERVAL_MS - 5_001;
      const coalescedPragma = await worker.fetch(
        new Request("https://dl.vibepaw.app/latest/latest.json", {
          headers: { Pragma: "no-cache" },
        }),
        env,
        ctx,
      );
      assert.equal(coalescedPragma.headers.get("X-VibePaw-Cache"), "HIT-COALESCED");
      assert.equal(fetchCount, 1);

      // At >=15s, no-cache bypasses, fetches fresh v1.6.13, and updates edge cache
      nowMs += 1;
      const bypassRes = await worker.fetch(
        new Request("https://dl.vibepaw.app/latest/latest.json", {
          headers: { "Cache-Control": "no-cache" },
        }),
        env,
        ctx,
      );
      await flush();
      assert.equal(bypassRes.status, 200);
      assert.equal(bypassRes.headers.get("X-VibePaw-Cache"), "BYPASS");
      assert.equal((await bypassRes.json()).version, "1.6.13");
      assert.equal(fetchCount, 2);

      // Subsequent normal request gets fresh v1.6.13 from updated edge cache
      const afterRes = await worker.fetch(new Request("https://dl.vibepaw.app/latest/latest.json"), env, ctx);
      assert.equal(afterRes.headers.get("X-VibePaw-Cache"), "HIT");
      assert.equal((await afterRes.json()).version, "1.6.13");
      assert.equal(fetchCount, 2);

      // After another 15s, Pragma: no-cache also refreshes upstream
      upstreamVersion = "1.6.14";
      nowMs += MIN_EDGE_REFRESH_INTERVAL_MS;
      const pragmaRes = await worker.fetch(
        new Request("https://dl.vibepaw.app/latest/latest.json", {
          headers: { Pragma: "no-cache" },
        }),
        env,
        ctx,
      );
      await flush();
      assert.equal(pragmaRes.headers.get("X-VibePaw-Cache"), "BYPASS");
      assert.equal((await pragmaRes.json()).version, "1.6.14");
      assert.equal(fetchCount, 3);
    },
  );
});

test("refuses to cache or serve partial latest.json, third-party platform URLs, or version/tag mismatches", async () => {
  // 1. Missing darwin-aarch64
  const partialManifest = makeCompleteLatestManifest("1.6.13");
  delete partialManifest.platforms["darwin-aarch64"];
  delete partialManifest.platforms["darwin-aarch64-app"];
  assert.equal(validateLatestManifest(partialManifest).valid, false);
  assert.match(validateLatestManifest(partialManifest).reason, /darwin-aarch64/);

  // 2. Third-party / unexpected host in any platform entry
  const evilHostManifest = makeCompleteLatestManifest("1.6.13");
  evilHostManifest.platforms["windows-x86_64"].url =
    "https://evil.example/Arongjun/VibePaw/releases/download/v1.6.13/VibePaw_1.6.13_x64-setup.exe";
  assert.equal(validateLatestManifest(evilHostManifest).valid, false);
  assert.match(validateLatestManifest(evilHostManifest).reason, /disallowed host/);

  // 3. Version / tag mismatch (downgrade/cross-version splice)
  const mismatchManifest = makeCompleteLatestManifest("1.6.13");
  mismatchManifest.platforms["darwin-x86_64"].url =
    "https://github.com/Arongjun/VibePaw/releases/download/v1.6.11/VibePaw_x64.app.tar.gz";
  assert.equal(validateLatestManifest(mismatchManifest).valid, false);
  assert.match(validateLatestManifest(mismatchManifest).reason, /does not match expected release tag/);

  // 4. Direct unit check on validatePlatformAssetUrl
  assert.equal(
    validatePlatformAssetUrl("https://dl.vibepaw.app/releases/v1.6.13/VibePaw_aarch64.app.tar.gz", "v1.6.13").valid,
    true,
  );
  assert.equal(
    validatePlatformAssetUrl("https://user:pass@github.com/Arongjun/VibePaw/releases/download/v1.6.13/a.tar.gz", "v1.6.13").valid,
    false,
  );

  // Runtime check: none of the bad manifests are cached or served as 200
  for (const bad of [partialManifest, evilHostManifest, mismatchManifest]) {
    const cache = createMockCache();
    await withMockWorkerGlobals(
      {
        cache,
        fetchImpl: async () =>
          new Response(JSON.stringify(bad), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      },
      async (ctx, flush) => {
        const res = await worker.fetch(new Request("https://dl.vibepaw.app/latest/latest.json"), {}, ctx);
        await flush();
        assert.equal(res.status, 503);
        assert.equal(res.headers.get("Cache-Control"), "no-store");
        assert.equal(res.headers.get("X-VibePaw-Cache"), "BYPASS-PARTIAL");
        assert.equal(cache.putCalls, 0);
        assert.equal(cache.store.size, 0);
      },
    );
  }
});

test("/latest/<alias> streams allowlisted latest installers with 200 and returns 404 for arbitrary /latest/* paths", async () => {
  const cache = createMockCache();
  const dmgBytes = new Uint8Array([0x78, 0x01, 0xaa, 0xbb, 0xcc, 0xdd]);
  const requestedUrls = [];
  const env = { now: () => 1_700_000_000_000 };

  await withMockWorkerGlobals(
    {
      cache,
      fetchImpl: async (url, init) => {
        requestedUrls.push(url);
        assert.equal(init.redirect, "manual");
        if (url === "https://github.com/Arongjun/VibePaw/releases/latest/download/latest.json") {
          return new Response(JSON.stringify(makeCompleteLatestManifest("1.6.13")), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url === "https://github.com/Arongjun/VibePaw/releases/download/v1.6.13/VibePaw_1.6.13_aarch64.dmg") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: "https://objects.githubusercontent.com/github-production-release-asset/VibePaw_1.6.13_aarch64.dmg",
            },
          });
        }
        if (url === "https://objects.githubusercontent.com/github-production-release-asset/VibePaw_1.6.13_aarch64.dmg") {
          return new Response(dmgBytes, {
            status: 200,
            headers: { "Content-Length": String(dmgBytes.byteLength) },
          });
        }
        if (url === "https://github.com/Arongjun/VibePaw/releases/download/v1.6.13/VibePaw_1.6.13_x64-setup.exe") {
          return new Response(dmgBytes, { status: 200 });
        }
        return new Response("not found", { status: 404 });
      },
    },
    async (ctx, flush) => {
      // 1. Allowlisted macOS arm64 alias resolves v1.6.13, follows allowlisted GitHub->objects 302, and streams 200
      const macRes = await worker.fetch(
        new Request("https://dl.vibepaw.app/latest/VibePaw-macOS-arm64.dmg"),
        env,
        ctx,
      );
      await flush();
      assert.equal(macRes.status, 200);
      assert.equal(macRes.headers.get("Location"), null, "client must not receive 302 redirect");
      assert.equal(macRes.headers.get("Cache-Control"), LATEST_ALIAS_CACHE_CONTROL);
      assert.equal(macRes.headers.get("Content-Disposition"), 'attachment; filename="VibePaw_1.6.13_aarch64.dmg"');
      assert.deepEqual(new Uint8Array(await macRes.arrayBuffer()), dmgBytes);

      // 2. Second alias reuses cached /latest/latest.json without refetching manifest
      const winRes = await worker.fetch(
        new Request("https://dl.vibepaw.app/latest/VibePaw-Windows-x64-setup.exe"),
        env,
        ctx,
      );
      assert.equal(winRes.status, 200);
      assert.equal(winRes.headers.get("Content-Disposition"), 'attachment; filename="VibePaw_1.6.13_x64-setup.exe"');
      assert.equal(
        requestedUrls.filter((u) => u.endsWith("/latest.json")).length,
        1,
        "subsequent /latest/ alias should reuse cached validated latest.json",
      );

      // 3. Unknown / arbitrary /latest/* paths MUST return 404
      for (const badPath of ["/latest/evil.dmg", "/latest/foo", "/latest/../secrets"]) {
        const res404 = await worker.fetch(new Request(`https://dl.vibepaw.app${badPath}`), env, ctx);
        assert.equal(res404.status, 404, `expected 404 for ${badPath}`);
      }
    },
  );
});

test("/releases/v*/... streams assets across allowlisted redirects and blocks redirects to disallowed hosts", async () => {
  const cache = createMockCache();
  const payloadBytes = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad, 0xbe, 0xef]);

  // 1. Valid GitHub -> release-assets.githubusercontent.com 302 streams 200 with immutable cache
  await withMockWorkerGlobals(
    {
      cache,
      fetchImpl: async (url, init) => {
        assert.equal(init.redirect, "manual");
        if (url === "https://github.com/Arongjun/VibePaw/releases/download/v1.6.13/VibePaw_aarch64.app.tar.gz") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: "https://release-assets.githubusercontent.com/assets/VibePaw_aarch64.app.tar.gz",
            },
          });
        }
        assert.equal(
          url,
          "https://release-assets.githubusercontent.com/assets/VibePaw_aarch64.app.tar.gz",
        );
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(payloadBytes);
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            "Content-Type": "application/octet-stream",
            "Content-Length": String(payloadBytes.byteLength),
            ETag: '"abc123"',
          },
        });
      },
    },
    async (ctx) => {
      const res = await worker.fetch(
        new Request("https://dl.vibepaw.app/releases/v1.6.13/VibePaw_aarch64.app.tar.gz"),
        {},
        ctx,
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("Location"), null, "must never 302 redirect clients to GitHub");
      assert.equal(res.headers.get("Cache-Control"), RELEASE_ASSET_CACHE_CONTROL);
      assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
      const received = new Uint8Array(await res.arrayBuffer());
      assert.deepEqual(received, payloadBytes);

      // Path traversal / invalid tag is rejected with 400
      const badRes = await worker.fetch(
        new Request("https://dl.vibepaw.app/releases/v1.6.13/..%2Fsecret"),
        {},
        ctx,
      );
      assert.equal(badRes.status, 400);
    },
  );

  // 2. Malicious redirect hop to non-allowlisted host MUST be blocked (502, never followed!)
  let followedEvil = false;
  await withMockWorkerGlobals(
    {
      cache,
      fetchImpl: async (url) => {
        if (url.includes("evil.example")) {
          followedEvil = true;
          return new Response("pwned", { status: 200 });
        }
        return new Response(null, {
          status: 302,
          headers: { Location: "https://evil.example/malicious.tar.gz" },
        });
      },
    },
    async (ctx) => {
      const blocked = await worker.fetch(
        new Request("https://dl.vibepaw.app/releases/v1.6.13/VibePaw_aarch64.app.tar.gz"),
        {},
        ctx,
      );
      assert.equal(blocked.status, 502);
      assert.equal(blocked.headers.get("Cache-Control"), "no-store");
      assert.equal(followedEvil, false, "must never fetch a disallowed redirect target");
      const errBody = await blocked.json();
      assert.match(errBody.detail, /disallowed host/i);
    },
  );
});

test("single-flight coalesces 5 concurrent cold-cache requests into 1 upstream fetch and suppresses concurrent no-cache bursts within 15s", async () => {
  const cache = createMockCache();
  let nowMs = 1_700_000_000_000;
  const env = { now: () => nowMs };
  let upstreamVersion = "1.6.13";
  let fetchCount = 0;

  await withMockWorkerGlobals(
    {
      cache,
      fetchImpl: async () => {
        fetchCount += 1;
        // Small async delay to force all 5 concurrent cold-cache requests to overlap in flight
        await new Promise((resolve) => setTimeout(resolve, 25));
        return new Response(JSON.stringify(makeCompleteLatestManifest(upstreamVersion)), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
    async (ctx, flush) => {
      // 1. 5 concurrent cold-cache requests -> all 5 resolve 200 with valid JSON, upstream fetched EXACTLY ONCE
      const coldResponses = await Promise.all(
        Array.from({ length: 5 }, () =>
          worker.fetch(new Request("https://dl.vibepaw.app/latest/latest.json"), env, ctx),
        ),
      );
      await flush();

      assert.equal(fetchCount, 1, "5 concurrent cold-cache requests must coalesce into exactly 1 upstream fetch");
      const coldBodies = await Promise.all(
        coldResponses.map(async (res) => {
          assert.equal(res.status, 200);
          return res.json();
        }),
      );
      for (const body of coldBodies) {
        assert.equal(body.version, "1.6.13");
        assert.equal(
          body.platforms["darwin-aarch64"].url,
          "https://dl.vibepaw.app/releases/v1.6.13/VibePaw_aarch64.app.tar.gz",
        );
      }

      // 2. 5 concurrent `no-cache` requests right after warm cache (within 15s floor) -> 0 extra upstream hits
      upstreamVersion = "1.6.14";
      nowMs += 3_000;
      const burstResponses = await Promise.all(
        Array.from({ length: 5 }, () =>
          worker.fetch(
            new Request("https://dl.vibepaw.app/latest/latest.json", {
              headers: { "Cache-Control": "no-cache" },
            }),
            env,
            ctx,
          ),
        ),
      );
      await flush();

      assert.equal(fetchCount, 1, "concurrent no-cache burst within 15s cooldown must trigger 0 extra upstream hits");
      for (const res of burstResponses) {
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("X-VibePaw-Cache"), "HIT-COALESCED");
        assert.equal((await res.json()).version, "1.6.13");
      }

      // 3. Past 15s floor, 5 concurrent `no-cache` requests coalesce into exactly 1 fresh upstream fetch
      nowMs += MIN_ORIGIN_REFRESH_MS;
      const refreshResponses = await Promise.all(
        Array.from({ length: 5 }, () =>
          worker.fetch(
            new Request("https://dl.vibepaw.app/latest/latest.json", {
              headers: { "Cache-Control": "no-cache" },
            }),
            env,
            ctx,
          ),
        ),
      );
      await flush();

      assert.equal(fetchCount, 2, "5 concurrent post-cooldown no-cache requests must coalesce into 1 upstream fetch");
      for (const res of refreshResponses) {
        assert.equal(res.status, 200);
        assert.equal((await res.json()).version, "1.6.14");
      }
    },
  );

  // 4. Transient upstream error cleans up inFlightOriginRefreshes in `finally`, enforces failure backoff, and recovers cleanly
  const errCache = createMockCache();
  let attempt = 0;
  await withMockWorkerGlobals(
    {
      cache: errCache,
      fetchImpl: async () => {
        attempt += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        if (attempt === 1) {
          throw new Error("transient upstream disconnect");
        }
        return new Response(JSON.stringify(makeCompleteLatestManifest("1.6.15")), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
    async (ctx, flush) => {
      const failed = await Promise.all(
        Array.from({ length: 3 }, () =>
          worker.fetch(new Request("https://dl.vibepaw.app/latest/latest.json"), env, ctx),
        ),
      );
      assert.equal(attempt, 1);
      for (const res of failed) {
        assert.equal(res.status, 502);
        assert.equal(res.headers.get("Retry-After"), String(Math.ceil(MIN_FAILURE_RETRY_MS / 1000)));
      }

      // Immediate retry within failure backoff window MUST NOT hammer upstream
      const backedOff = await worker.fetch(new Request("https://dl.vibepaw.app/latest/latest.json"), env, ctx);
      assert.equal(attempt, 1, "retry within failure cooldown must not re-hit upstream");
      assert.equal(backedOff.status, 503);
      assert.equal(backedOff.headers.get("X-VibePaw-Cache"), "BACKOFF");
      assert.equal(backedOff.headers.get("Retry-After"), "10");

      // Once failure backoff elapses, upstream refresh succeeds cleanly
      nowMs += MIN_FAILURE_RETRY_MS;
      const recovered = await worker.fetch(new Request("https://dl.vibepaw.app/latest/latest.json"), env, ctx);
      await flush();
      assert.equal(attempt, 2);
      assert.equal(recovered.status, 200);
      assert.equal((await recovered.json()).version, "1.6.15");
    },
  );
});

test("preview workers.dev host never leaks into cached latest.json or downloads.json and failure backoff serves stale cache when warm", async () => {
  const cache = createMockCache();
  let fetchCount = 0;
  let nowMs = 1_700_000_500_000;
  let shouldFail = false;
  const env = { now: () => nowMs };

  await withMockWorkerGlobals(
    {
      cache,
      fetchImpl: async () => {
        fetchCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        if (shouldFail) {
          throw new Error("upstream outage");
        }
        return new Response(JSON.stringify(makeCompleteLatestManifest("1.6.16")), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
    async (ctx, flush) => {
      // 1. Concurrent requests across preview *.workers.dev and canonical dl.vibepaw.app MUST both emit canonical URLs
      const [previewRes, canonicalRes] = await Promise.all([
        worker.fetch(new Request("https://vibepaw-dl.example.workers.dev/latest/latest.json"), env, ctx),
        worker.fetch(new Request("https://dl.vibepaw.app/latest/latest.json"), env, ctx),
      ]);
      await flush();

      assert.equal(fetchCount, 1, "concurrent preview + canonical requests must coalesce into 1 upstream fetch");
      for (const res of [previewRes, canonicalRes]) {
        assert.equal(res.status, 200);
        const body = await res.json();
        for (const entry of Object.values(body.platforms)) {
          assert.ok(
            entry.url.startsWith(`${CANONICAL_DL_BASE_URL}/releases/v1.6.16/`),
            `expected canonical base URL, got ${entry.url}`,
          );
          assert.ok(!entry.url.includes("workers.dev"), `preview host leaked into ${entry.url}`);
        }
      }

      // downloads.json on preview host also emits strictly canonical URLs
      const dlPreviewRes = await worker.fetch(
        new Request("https://vibepaw-dl.example.workers.dev/latest/downloads.json"),
        env,
        ctx,
      );
      await flush();
      const dlBody = await dlPreviewRes.json();
      assert.equal(dlBody.base_url, CANONICAL_DL_BASE_URL);
      assert.equal(dlBody.updater_manifest, `${CANONICAL_DL_BASE_URL}/latest/latest.json`);
      for (const u of [...Object.values(dlBody.downloads), ...Object.values(dlBody.aliases)]) {
        assert.ok(u.startsWith(`${CANONICAL_DL_BASE_URL}/`), `expected canonical URL, got ${u}`);
        assert.ok(!u.includes("workers.dev"));
      }

      // 2. When warm cache exists and a post-cooldown bypass refresh fails, subsequent retries during backoff serve stale cache with 0 upstream hits
      nowMs += MIN_ORIGIN_REFRESH_MS + 1_000;
      shouldFail = true;
      const failedBypass = await worker.fetch(
        new Request("https://dl.vibepaw.app/latest/latest.json", {
          headers: { "Cache-Control": "no-cache" },
        }),
        env,
        ctx,
      );
      assert.equal(failedBypass.status, 502);
      const countAfterFailure = fetchCount;

      nowMs += 2_000;
      const staleBackoff = await worker.fetch(
        new Request("https://dl.vibepaw.app/latest/latest.json", {
          headers: { "Cache-Control": "no-cache" },
        }),
        env,
        ctx,
      );
      assert.equal(fetchCount, countAfterFailure, "retry within failure backoff must not hit upstream");
      assert.equal(staleBackoff.status, 200);
      assert.equal(staleBackoff.headers.get("X-VibePaw-Cache"), "HIT-STALE-BACKOFF");
      assert.equal((await staleBackoff.json()).version, "1.6.16");
    },
  );
});

test("If-Range survives redirects; only matching strong validators allow partial bytes", async () => {
  const url = "https://dl.vibepaw.app/releases/v1.9.0/VibePaw_1.9.0_x64.dmg";
  const date = "Wed, 09 Dec 2026 02:00:00 GMT";
  for (const [validator, expected] of [[null, 206], ['"new"', 206], [date, 206],
    ['"old"', 200], ['W/"new"', 200], ["Tue, 08 Dec 2026 02:00:00 GMT", 200]]) {
    const calls = [];
    await withMockWorkerGlobals({
      cache: createMockCache(),
      fetchImpl: async (target, { headers }) => {
        calls.push([headers.get("Range"), headers.get("If-Range")]);
        if (target.startsWith("https://github.com/")) {
          return Response.redirect("https://objects.githubusercontent.com/file", 302);
        }
        const part = headers.has("Range");
        return new Response(part ? "w" : "new", {
          status: part ? 206 : 200,
          headers: { ETag: '"new"', "Last-Modified": date },
        });
      },
    }, async (ctx) => {
      const headers = { Range: "bytes=2-" };
      if (validator) headers["If-Range"] = validator;
      const response = await worker.fetch(new Request(url, { headers }), {}, ctx);
      assert.equal(response.status, expected);
      assert.equal(await response.text(), expected === 200 ? "new" : "w");
      assert.deepEqual(calls.slice(0, 2), Array(2).fill(["bytes=2-", validator]));
      if (expected === 200) assert.deepEqual(calls.slice(2), Array(2).fill([null, null]));
    });
  }
});

test("latest alias never joins bytes from different releases and preserves pinned digests", async () => {
  const manifest = makeCompleteLatestManifest("1.9.5");
  manifest.sha256 = { mac_arm64: "a".repeat(64), mac_intel: "b".repeat(64), windows_x64: "c".repeat(64) };
  await withMockWorkerGlobals({
    cache: createMockCache(),
    fetchImpl: async (url, { headers }) => {
      if (url.endsWith("latest.json")) return Response.json(manifest);
      assert.match(url, /v1\.9\.5/);
      return headers.has("Range")
        ? new Response("partial", { status: 206, headers: { ETag: '"v1.9.5"' } })
        : new Response("complete");
    },
  }, async (ctx) => {
    const root = "https://dl.vibepaw.app/latest/";
    const index = await worker.fetch(new Request(root + "downloads.json"), {}, ctx);
    assert.deepEqual((await index.json()).sha256, manifest.sha256);
    for (const headers of [{ Range: "bytes=2-" }, { Range: "bytes=2-", "If-Range": '"v1.9.0"' }]) {
      const res = await worker.fetch(new Request(root + "VibePaw-macOS-arm64.dmg", { headers }), {}, ctx);
      assert.equal(res.status, 200);
      assert.equal(await res.text(), "complete");
    }
  });
});

test("unsatisfiable ranges preserve 416 and Content-Range on GET and HEAD", async () => {
  await withMockWorkerGlobals({
    cache: createMockCache(),
    fetchImpl: async (_url, { method }) => {
      const body = method === "HEAD" ? null : new ReadableStream({
        start(controller) { controller.error(new Error("upstream body interrupted")); },
      });
      return new Response(body, { status: 416, headers: { "Content-Range": "bytes */42" } });
    },
  }, async (ctx) => {
    for (const method of ["GET", "HEAD"]) {
      const req = new Request("https://dl.vibepaw.app/releases/v1.9.0/VibePaw_1.9.0_x64.dmg",
        { method, headers: { Range: "bytes=55-" } });
      const res = await worker.fetch(req, {}, ctx);
      assert.equal(res.status, 416);
      assert.equal(res.headers.get("Content-Range"), "bytes */42");
      assert.equal(res.headers.get("Cache-Control"), "no-store");
      assert.equal(res.body, null);
    }
  });
});
