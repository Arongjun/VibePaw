// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";

import worker, {
  LATEST_CACHE_CONTROL,
  RELEASE_ASSET_CACHE_CONTROL,
  validateLatestManifest,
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
  try {
    const result = await fn(ctx, async () => {
      await Promise.all(pending.splice(0, pending.length));
    });
    await Promise.all(pending);
    return result;
  } finally {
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

  await withMockWorkerGlobals(
    {
      cache,
      fetchImpl: async (url) => {
        fetchCount += 1;
        assert.equal(url, "https://github.com/Arongjun/VibePaw/releases/latest/download/latest.json");
        return new Response(JSON.stringify(manifest), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
    async (ctx, flush) => {
      // First fetch -> MISS -> cached
      const res1 = await worker.fetch(new Request("https://dl.vibepaw.app/latest/latest.json"), {}, ctx);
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
      const res2 = await worker.fetch(new Request("https://dl.vibepaw.app/latest/latest.json"), {}, ctx);
      assert.equal(res2.status, 200);
      assert.equal(res2.headers.get("X-VibePaw-Cache"), "HIT");
      assert.equal(fetchCount, 1);

      // /latest/downloads.json -> s-maxage=60, no SWR, matches download-helper schema
      const dlRes = await worker.fetch(new Request("https://dl.vibepaw.app/latest/downloads.json"), {}, ctx);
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
      assert.equal(dlBody.updater_manifest, "https://dl.vibepaw.app/latest/latest.json");
    },
  );
});

test("Cache-Control: no-cache and Pragma: no-cache bypass caches.default, fetch fresh upstream, and update edge cache", async () => {
  const cache = createMockCache();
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
      // Seed edge cache with v1.6.12
      const seedRes = await worker.fetch(new Request("https://dl.vibepaw.app/latest/latest.json"), {}, ctx);
      await flush();
      assert.equal((await seedRes.json()).version, "1.6.12");
      assert.equal(fetchCount, 1);

      // New release v1.6.13 ships upstream
      upstreamVersion = "1.6.13";

      // Client sends Cache-Control: no-cache -> MUST bypass caches.default and refresh cache
      const bypassRes = await worker.fetch(
        new Request("https://dl.vibepaw.app/latest/latest.json", {
          headers: { "Cache-Control": "no-cache" },
        }),
        {},
        ctx,
      );
      await flush();
      assert.equal(bypassRes.status, 200);
      assert.equal(bypassRes.headers.get("X-VibePaw-Cache"), "BYPASS");
      assert.equal((await bypassRes.json()).version, "1.6.13");
      assert.equal(fetchCount, 2);

      // Subsequent normal request now gets fresh v1.6.13 from updated edge cache
      const afterRes = await worker.fetch(new Request("https://dl.vibepaw.app/latest/latest.json"), {}, ctx);
      assert.equal(afterRes.headers.get("X-VibePaw-Cache"), "HIT");
      assert.equal((await afterRes.json()).version, "1.6.13");
      assert.equal(fetchCount, 2);

      // Pragma: no-cache also bypasses
      upstreamVersion = "1.6.14";
      const pragmaRes = await worker.fetch(
        new Request("https://dl.vibepaw.app/latest/latest.json", {
          headers: { Pragma: "no-cache" },
        }),
        {},
        ctx,
      );
      await flush();
      assert.equal(pragmaRes.headers.get("X-VibePaw-Cache"), "BYPASS");
      assert.equal((await pragmaRes.json()).version, "1.6.14");
      assert.equal(fetchCount, 3);
    },
  );
});

test("refuses to cache partial latest.json missing darwin-aarch64 or invalid manifests", async () => {
  const partialManifest = makeCompleteLatestManifest("1.6.13");
  delete partialManifest.platforms["darwin-aarch64"];
  delete partialManifest.platforms["darwin-aarch64-app"];

  assert.equal(validateLatestManifest(partialManifest).valid, false);
  assert.match(validateLatestManifest(partialManifest).reason, /darwin-aarch64/);
  assert.equal(validateLatestManifest({ version: "", platforms: {} }).valid, false);

  const cache = createMockCache();
  await withMockWorkerGlobals(
    {
      cache,
      fetchImpl: async () =>
        new Response(JSON.stringify(partialManifest), {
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
      // Crucial guarantee: caches.default MUST NOT be poisoned
      assert.equal(cache.putCalls, 0);
      assert.equal(cache.store.size, 0);
    },
  );
});

test("/releases/v*/... streams release assets with immutable 1-year caching and zero 302 redirect to GitHub", async () => {
  const cache = createMockCache();
  const payloadBytes = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad, 0xbe, 0xef]);
  let capturedInit = null;
  let capturedUrl = null;

  await withMockWorkerGlobals(
    {
      cache,
      fetchImpl: async (url, init) => {
        capturedUrl = url;
        capturedInit = init;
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
      assert.equal(capturedInit.redirect, "follow");
      assert.equal(
        capturedUrl,
        "https://github.com/Arongjun/VibePaw/releases/download/v1.6.13/VibePaw_aarch64.app.tar.gz",
      );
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
});
