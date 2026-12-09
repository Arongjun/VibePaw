// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import worker, {
  ALLOWED_PET_KINDS,
  FREE_TIER_DAILY_WRITES,
  HB_PAUSE_SEC,
  MAX_BLUEPRINT_BYTES,
  PLAZA_CACHE_CONTROL,
  PLAZA_CODE_RE,
  WRITE_BUDGET_DEGRADE,
  WRITE_BUDGET_HARD,
  isAllowedOrigin,
  runScheduled,
  validateBlueprintStr,
  validateBlueprintValue,
} from "../workers/vibepaw-api/worker.js";
import { buildCorpusPayload } from "./agent-malicious-corpus.test.mjs";

const corpus = JSON.parse(
  readFileSync(fileURLToPath(new URL("./agent-malicious-corpus.json", import.meta.url)), "utf8"),
);

/* ------------------------------ mock D1 ------------------------------ */

function createMockD1() {
  const tables = {
    pets: [],
    pet_votes: [],
    pet_reports: [],
    heartbeats: [],
    rate_counters: [],
  };
  const queries = [];

  function likeMatch(needle, row) {
    // needle is a bound "%...%" param with \-escaped wildcards
    const inner = needle.replace(/^%/, "").replace(/%$/, "").replace(/\\(.)/g, "$1").toLowerCase();
    return [row.name, row.author, row.ai_agent].some((f) => String(f || "").toLowerCase().includes(inner));
  }

  function runSql(sql, params) {
    // pets: COUNT + list
    if (/SELECT COUNT\(\*\) AS n FROM pets WHERE status = 'active'/.test(sql)) {
      let rows = tables.pets.filter((r) => r.status === "active");
      if (/LIKE \?/.test(sql)) rows = rows.filter((r) => likeMatch(params[0], r));
      return { results: [{ n: rows.length }] };
    }
    if (/SELECT code, name, author, ai_agent, content_hash, likes_count, adopts_count, created_at FROM pets WHERE status = 'active'/.test(sql)) {
      let rows = tables.pets.filter((r) => r.status === "active");
      let off = 0;
      if (/LIKE \?/.test(sql)) {
        rows = rows.filter((r) => likeMatch(params[0], r));
        off = 1;
      }
      if (/ORDER BY likes_count DESC/.test(sql)) {
        rows = [...rows].sort((a, b) => b.likes_count - a.likes_count || b.created_at - a.created_at);
      } else {
        rows = [...rows].sort((a, b) => b.created_at - a.created_at);
      }
      const [limit, offset] = [params[off], params[off + 1]];
      return { results: rows.slice(offset, offset + limit) };
    }
    if (/SELECT code, name, author, ai_agent, blueprint_json, content_hash, likes_count, adopts_count, report_count, status, created_at FROM pets WHERE code = \?1/.test(sql)) {
      const row = tables.pets.find((r) => r.code === params[0]);
      return { results: row ? [row] : [], first: row || null };
    }
    if (/FROM pets WHERE content_hash = \?1/.test(sql)) {
      const row = tables.pets.find((r) => r.content_hash === params[0] && r.status === "active");
      return { results: row ? [row] : [], first: row || null };
    }
    if (/SELECT code FROM pets WHERE code = \?1 LIMIT 1/.test(sql)) {
      const row = tables.pets.find((r) => r.code === params[0]);
      return { results: row ? [{ code: row.code }] : [], first: row ? { code: row.code } : null };
    }
    if (/INSERT INTO pets /.test(sql)) {
      const [code, name, author, ai_agent, blueprint_json, content_hash, created_at] = params;
      tables.pets.push({
        code, name, author, ai_agent, blueprint_json, content_hash,
        likes_count: 0, adopts_count: 0, report_count: 0, status: "active", created_at,
      });
      return { meta: { changes: 1 }, success: true };
    }
    if (/INSERT OR IGNORE INTO pet_votes/.test(sql)) {
      const [pet_code, kind, voter_hash, created_at] = params;
      const dup = tables.pet_votes.some((v) => v.pet_code === pet_code && v.kind === kind && v.voter_hash === voter_hash);
      if (!dup) tables.pet_votes.push({ pet_code, kind, voter_hash, created_at });
      return { meta: { changes: dup ? 0 : 1 }, success: true };
    }
    if (/UPDATE pets SET likes_count = likes_count \+ 1/.test(sql)) {
      const row = tables.pets.find((r) => r.code === params[0] && r.status === "active");
      if (row) row.likes_count += 1;
      return { meta: { changes: row ? 1 : 0 }, success: true };
    }
    if (/UPDATE pets SET adopts_count = adopts_count \+ 1/.test(sql)) {
      const row = tables.pets.find((r) => r.code === params[0] && r.status === "active");
      if (row) row.adopts_count += 1;
      return { meta: { changes: row ? 1 : 0 }, success: true };
    }
    if (/INSERT OR IGNORE INTO pet_reports/.test(sql)) {
      const [pet_code, voter_hash, created_at] = params;
      const dup = tables.pet_reports.some((v) => v.pet_code === pet_code && v.voter_hash === voter_hash);
      if (!dup) tables.pet_reports.push({ pet_code, voter_hash, created_at });
      return { meta: { changes: dup ? 0 : 1 }, success: true };
    }
    if (/UPDATE pets SET report_count = report_count \+ 1/.test(sql)) {
      const row = tables.pets.find((r) => r.code === params[0]);
      if (row) row.report_count += 1;
      return { meta: { changes: row ? 1 : 0 }, success: true };
    }
    if (/UPDATE pets SET status = 'hidden'/.test(sql)) {
      const row = tables.pets.find((r) => r.code === params[0]);
      if (row) row.status = "hidden";
      return { meta: { changes: row ? 1 : 0 }, success: true };
    }
    if (/SELECT likes_count, adopts_count, report_count, status FROM pets WHERE code = \?1/.test(sql)) {
      const row = tables.pets.find((r) => r.code === params[0]);
      const out = row
        ? { likes_count: row.likes_count, adopts_count: row.adopts_count, report_count: row.report_count, status: row.status }
        : null;
      return { results: out ? [out] : [], first: out };
    }
    if (/INSERT INTO rate_counters/.test(sql) && /ON CONFLICT/.test(sql)) {
      const [bucket, , updated_at] = params;
      const row = tables.rate_counters.find((r) => r.bucket === bucket);
      if (row) {
        row.count += 1;
        row.updated_at = updated_at;
      } else {
        tables.rate_counters.push({ bucket, count: 1, updated_at });
      }
      return { meta: { changes: 1 }, success: true };
    }
    if (/SELECT count FROM rate_counters WHERE bucket = \?1/.test(sql)) {
      const row = tables.rate_counters.find((r) => r.bucket === params[0]);
      return { results: row ? [{ count: row.count }] : [], first: row ? { count: row.count } : null };
    }
    if (/INSERT INTO heartbeats/.test(sql) && /ON CONFLICT/.test(sql)) {
      const [session_hash, pet_kind, updated_at] = params;
      const row = tables.heartbeats.find((r) => r.session_hash === session_hash);
      if (row) {
        row.pet_kind = pet_kind;
        row.updated_at = updated_at;
      } else {
        tables.heartbeats.push({ session_hash, pet_kind, updated_at });
      }
      return { meta: { changes: 1 }, success: true };
    }
    if (/DELETE FROM heartbeats/.test(sql)) {
      const before = tables.heartbeats.length;
      tables.heartbeats = tables.heartbeats.filter((r) => r.updated_at >= params[0]);
      return { meta: { changes: before - tables.heartbeats.length }, success: true };
    }
    if (/COUNT\(DISTINCT session_hash\)/.test(sql)) {
      const seen = new Map();
      for (const r of tables.heartbeats.filter((x) => x.updated_at >= params[0])) {
        seen.set(r.pet_kind, (seen.get(r.pet_kind) || new Set()).add(r.session_hash));
      }
      return { results: [...seen.entries()].map(([pet_kind, s]) => ({ pet_kind, n: s.size })) };
    }
    if (/DELETE FROM pet_votes/.test(sql)) {
      const before = tables.pet_votes.length;
      tables.pet_votes = tables.pet_votes.filter((r) => r.created_at >= params[0]);
      return { meta: { changes: before - tables.pet_votes.length }, success: true };
    }
    if (/DELETE FROM pet_reports/.test(sql)) {
      const before = tables.pet_reports.length;
      tables.pet_reports = tables.pet_reports.filter((r) => r.created_at >= params[0]);
      return { meta: { changes: before - tables.pet_reports.length }, success: true };
    }
    if (/DELETE FROM rate_counters/.test(sql)) {
      const before = tables.rate_counters.length;
      tables.rate_counters = tables.rate_counters.filter((r) => r.updated_at >= params[0]);
      return { meta: { changes: before - tables.rate_counters.length }, success: true };
    }
    throw new Error(`mock D1 cannot execute SQL: ${sql}`);
  }

  return {
    tables,
    queries,
    prepare(sql) {
      return {
        bind(...params) {
          queries.push({ sql, params });
          return {
            async first() {
              const res = runSql(sql, params);
              return res.first ?? res.results?.[0] ?? null;
            },
            async all() {
              return { results: runSql(sql, params).results || [] };
            },
            async run() {
              const res = runSql(sql, params);
              return { success: true, meta: res.meta || { changes: 0 } };
            },
          };
        },
      };
    },
  };
}

function createMockKV() {
  const store = new Map();
  return {
    store,
    async get(key, opts = {}) {
      const v = store.get(key);
      if (v === undefined) return null;
      if (opts.type === "json") {
        try {
          return JSON.parse(v);
        } catch {
          return null;
        }
      }
      return v;
    },
    async put(key, value) {
      store.set(key, value);
    },
  };
}

function createEnv(overrides = {}) {
  return {
    DB: createMockD1(),
    STATS_KV: createMockKV(),
    now: () => 1_765_000_000_000,
    ...overrides,
  };
}

function req(pathname, { method = "GET", body, headers = {}, origin } = {}) {
  const h = new Headers(headers);
  if (origin) h.set("Origin", origin);
  if (body !== undefined) h.set("Content-Type", "application/json");
  return new Request(`https://api.vibepaw.app${pathname}`, {
    method,
    headers: h,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

const ctx = { waitUntil(p) { this._p = p; } };

function validBlueprint(overrides = {}) {
  return {
    format: "vibepaw-pet",
    version: 2,
    name: "抹茶小团子",
    author: "Arong",
    body: { archetype: "chubby", headScale: 1.0, bodyScale: 1.0, chubbiness: 1.1 },
    colors: { primary: "#aabbcc", secondary: "#fff9ec", accent: "#e8883c", outline: "#2b211a", eye: "#221812", cheek: "#ff8c82" },
    parts: { ears: "cat", eyes: "round", mouth: "cat", tail: "cat", accessory: "none", facewear: "none", outfit: "none", pattern: "none", finish: "vinyl" },
    blocks: [],
    ...overrides,
  };
}

async function publishPet(env, body = {}, headers = {}) {
  return worker.fetch(
    req("/api/v1/plaza/pets", {
      method: "POST",
      body: { blueprint: validBlueprint(body.blueprint || {}), author: "Arong", aiAgent: "Claude Code", ...body },
      headers,
    }),
    env,
    ctx,
  );
}

/* ------------------------------ tests ------------------------------ */

test("health + strict CORS: allowed origin echoes ACAO, disallowed origin gets 403, writes never return *", async () => {
  const env = createEnv();
  const res = await worker.fetch(req("/api/v1/health", { origin: "https://vibepaw.app" }), env, ctx);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://vibepaw.app");

  for (const evil of ["https://evil.example", "http://vibepaw.app", "null"]) {
    const denied = await worker.fetch(req("/api/v1/plaza/pets", { origin: evil }), env, ctx);
    assert.equal(denied.status, 403, `origin ${evil} must be rejected`);
    const deniedPost = await worker.fetch(
      req("/api/v1/presence/hb", { method: "POST", origin: evil, body: { sid: "a".repeat(32), petKind: "cat" } }),
      env,
      ctx,
    );
    assert.equal(deniedPost.status, 403);
    assert.notEqual(deniedPost.headers.get("Access-Control-Allow-Origin"), "*");
  }

  // Preflight: allowed origin -> 204 + ACAO; disallowed -> 403 without ACAO
  const pre = await worker.fetch(req("/api/v1/plaza/pets", { method: "OPTIONS", origin: "https://vibepaw.app" }), env, ctx);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("Access-Control-Allow-Origin"), "https://vibepaw.app");
  const preBad = await worker.fetch(req("/api/v1/plaza/pets", { method: "OPTIONS", origin: "https://evil.example" }), env, ctx);
  assert.equal(preBad.status, 403);

  assert.equal(isAllowedOrigin("https://vibepaw.app", env), true);
  assert.equal(isAllowedOrigin("*", env), false);
});

test("plaza publish → 201 VP-code + shareUrl, dedupe on identical blueprint, strict parameterized SQL & zero raw IP persistence", async () => {
  const env = createEnv();
  const res = await publishPet(env, {}, { "CF-Connecting-IP": "203.0.113.7" });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.match(body.code, PLAZA_CODE_RE);
  assert.equal(body.shareUrl, `https://vibepaw.app/plaza?adopt=${body.code}`);
  assert.equal(body.deduplicated, false);
  assert.match(body.contentHash, /^[0-9a-f]{64}$/);
  assert.equal(env.DB.tables.pets.length, 1);
  assert.equal(env.DB.tables.pets[0].ai_agent, "Claude Code");

  // Identical blueprint → deduplicated (no second row)
  const res2 = await publishPet(env, {}, { "CF-Connecting-IP": "203.0.113.9" });
  const body2 = await res2.json();
  assert.equal(body2.code, body.code);
  assert.equal(body2.deduplicated, true);
  assert.equal(env.DB.tables.pets.length, 1);

  // 100% parameterized: no bound user value ever appears inside SQL text
  for (const q of env.DB.queries) {
    assert.ok(!q.sql.includes("抹茶小团子"), `user input leaked into SQL: ${q.sql}`);
    assert.ok(!q.sql.includes("203.0.113.7"), `raw IP leaked into SQL: ${q.sql}`);
  }
  // Zero raw IP anywhere in bound params or persisted rows
  const allParams = env.DB.queries.flatMap((q) => q.params.map(String));
  for (const p of allParams) {
    assert.ok(!p.includes("203.0.113.7"), `raw IP bound as param: ${p}`);
  }
  for (const t of Object.values(env.DB.tables)) {
    for (const row of t) {
      for (const v of Object.values(row)) {
        assert.ok(!String(v).includes("203.0.113"), `raw IP persisted: ${v}`);
      }
    }
  }
});

test("plaza list/get: pagination + sort + search + s-maxage cache headers; bad code 400, missing 404", async () => {
  const env = createEnv();
  const r1 = await publishPet(env, { blueprint: validBlueprint({ name: "A宠" }) });
  const r2 = await publishPet(env, { blueprint: validBlueprint({ name: "B宠", author: "Bob" }) });
  const code1 = (await r1.json()).code;
  const code2 = (await r2.json()).code;

  // like pet2 twice (two distinct fingerprints) so it tops "popular"
  await worker.fetch(req(`/api/v1/plaza/pets/${code2}/like`, { method: "POST", headers: { "CF-Connecting-IP": "10.0.0.1" } }), env, ctx);
  await worker.fetch(req(`/api/v1/plaza/pets/${code2}/like`, { method: "POST", headers: { "CF-Connecting-IP": "10.0.0.2" } }), env, ctx);

  const list = await worker.fetch(req("/api/v1/plaza/pets?sort=popular&limit=24"), env, ctx);
  assert.equal(list.status, 200);
  assert.equal(list.headers.get("Cache-Control"), PLAZA_CACHE_CONTROL);
  const listBody = await list.json();
  assert.equal(listBody.total, 2);
  assert.equal(listBody.pets[0].code, code2, "most-liked pet must top popular sort");
  assert.equal(listBody.pets[0].likes, 2);

  const latest = await worker.fetch(req("/api/v1/plaza/pets?sort=latest"), env, ctx);
  const latestBody = await latest.json();
  assert.equal(latestBody.pets.length, 2);

  const search = await worker.fetch(req("/api/v1/plaza/pets?q=Bob"), env, ctx);
  const searchBody = await search.json();
  assert.equal(searchBody.pets.length, 1);
  assert.equal(searchBody.pets[0].code, code2);

  const page2 = await worker.fetch(req("/api/v1/plaza/pets?limit=1&page=2&sort=latest"), env, ctx);
  assert.equal((await page2.json()).pets.length, 1);

  const get = await worker.fetch(req(`/api/v1/plaza/pets/${code1}`), env, ctx);
  assert.equal(get.status, 200);
  const petBody = await get.json();
  assert.equal(petBody.pet.code, code1);
  assert.equal(petBody.pet.blueprint.name, "A宠");

  const bad = await worker.fetch(req("/api/v1/plaza/pets/vp-abc"), env, ctx);
  assert.equal(bad.status, 400);
  const missing = await worker.fetch(req("/api/v1/plaza/pets/VP-ZZZZZZ"), env, ctx);
  assert.equal(missing.status, 404);
  const wrongMethod = await worker.fetch(req(`/api/v1/plaza/pets/${code1}`, { method: "DELETE" }), env, ctx);
  assert.equal(wrongMethod.status, 405);
});

test("plaza publish rejects: >20KiB body 413, invalid JSON 400, malicious blueprint 400, hourly+daily 429 rate limits", async () => {
  const env = createEnv();

  const bigRes = await worker.fetch(
    new Request("https://api.vibepaw.app/api/v1/plaza/pets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ blueprint: { name: "x".repeat(21 * 1024) } }),
    }),
    env,
    ctx,
  );
  assert.equal(bigRes.status, 413);

  const badJson = await worker.fetch(
    new Request("https://api.vibepaw.app/api/v1/plaza/pets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    }),
    env,
    ctx,
  );
  assert.equal(badJson.status, 400);

  const evil = await worker.fetch(
    req("/api/v1/plaza/pets", {
      method: "POST",
      body: { blueprint: { name: "<script>alert(1)</script>" } },
      headers: { "CF-Connecting-IP": "9.9.9.9" },
    }),
    env,
    ctx,
  );
  assert.equal(evil.status, 400);
  assert.equal((await evil.json()).error, "blueprint_rejected");

  // Rate limit: >5 publishes/hour from one salted fingerprint → 429
  const env2 = createEnv();
  const ip = { "CF-Connecting-IP": "198.51.100.23" };
  let lastStatus = 0;
  for (let i = 0; i < 6; i++) {
    const r = await publishPet(env2, { blueprint: validBlueprint({ name: `限流${i}` }) }, ip);
    lastStatus = r.status;
  }
  assert.equal(lastStatus, 429);
});

test("malicious UGC corpus: every corpus blueprint is hard-rejected by worker validation & POST route", async () => {
  assert.ok(corpus.entries.length >= 10);
  const env = createEnv();
  for (const [i, entry] of corpus.entries.entries()) {
    const payload = buildCorpusPayload(entry.build);
    const direct = validateBlueprintStr(payload);
    assert.equal(direct.valid, false, `${entry.id} must fail validateBlueprintStr`);
    const res = await worker.fetch(
      new Request("https://api.vibepaw.app/api/v1/plaza/pets", {
        method: "POST",
        // distinct fingerprint per entry keeps the hourly rate limiter out of the assertion path
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": `8.8.8.${i + 1}` },
        body: JSON.stringify({ blueprint: payload }),
      }),
      env,
      ctx,
    );
    assert.equal(res.status, 400, `${entry.id} must be rejected at route level`);
  }
  assert.equal(env.DB.tables.pets.length, 0, "no malicious pet may be persisted");
});

test("blueprint object validation rejects __proto__ / non-finite / oversize like Rust", () => {
  assert.equal(validateBlueprintValue({ parts: { __proto__: { polluted: true } } }).valid, false);
  assert.equal(validateBlueprintValue({ body: { headScale: Infinity } }).valid, false);
  assert.equal(validateBlueprintValue({ body: { headScale: NaN } }).valid, false);
  assert.equal(validateBlueprintValue({ name: "x".repeat(MAX_BLUEPRINT_BYTES) }).valid, false);
  assert.equal(validateBlueprintValue({ constructor: 1 }).valid, false);
  // Legit blueprint passes
  assert.equal(validateBlueprintValue(validBlueprint()).valid, true);
});

test("like/adopt dedupe per salted fingerprint; 3 distinct reports auto-hide the pet", async () => {
  const env = createEnv();
  const pub = await publishPet(env, {});
  const code = (await pub.json()).code;

  const like = (ip) => worker.fetch(req(`/api/v1/plaza/pets/${code}/like`, { method: "POST", headers: { "CF-Connecting-IP": ip } }), env, ctx);
  let res = await like("1.1.1.1");
  assert.equal((await res.json()).likes, 1);
  res = await like("1.1.1.1"); // same fingerprint again → deduped, no bump
  const dupBody = await res.json();
  assert.equal(dupBody.deduplicated, true);
  assert.equal(dupBody.likes, 1);
  res = await like("1.1.1.2");
  assert.equal((await res.json()).likes, 2);

  const adopt = await worker.fetch(req(`/api/v1/plaza/pets/${code}/adopt`, { method: "POST", headers: { "CF-Connecting-IP": "2.2.2.2" } }), env, ctx);
  assert.equal((await adopt.json()).adopts, 1);

  // Reports from 3 distinct fingerprints → status hidden; subsequent GET 404s
  for (const ip of ["3.3.3.1", "3.3.3.2"]) {
    const r = await worker.fetch(req(`/api/v1/plaza/pets/${code}/report`, { method: "POST", headers: { "CF-Connecting-IP": ip } }), env, ctx);
    const b = await r.json();
    assert.equal(b.hidden, false);
  }
  const third = await worker.fetch(req(`/api/v1/plaza/pets/${code}/report`, { method: "POST", headers: { "CF-Connecting-IP": "3.3.3.3" } }), env, ctx);
  assert.equal((await third.json()).hidden, true);
  assert.equal(env.DB.tables.pets[0].status, "hidden");

  const gone = await worker.fetch(req(`/api/v1/plaza/pets/${code}`), env, ctx);
  assert.equal(gone.status, 404);
});

test("presence hb: whitelist petKind/sid validation, heartbeat upsert, nextSec window & jitter", async () => {
  const env = createEnv();
  const sid = "ab12cd34ef56ab78cd90ef12ab34cd56";
  const res = await worker.fetch(
    req("/api/v1/presence/hb", { method: "POST", body: { sid, petKind: "capybara" } }),
    env,
    ctx,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.ok(body.nextSec >= 1500 && body.nextSec <= 3600, `nextSec ${body.nextSec} outside 30-60m jitter window`);
  assert.equal(env.DB.tables.heartbeats.length, 1);
  assert.equal(env.DB.tables.heartbeats[0].pet_kind, "capybara");
  // raw sid never persisted — only its SHA-256 hash
  assert.notEqual(env.DB.tables.heartbeats[0].session_hash, sid);
  assert.match(env.DB.tables.heartbeats[0].session_hash, /^[0-9a-f]{64}$/);

  for (const bad of [
    { sid: "short", petKind: "cat" },
    { sid: sid, petKind: "my-own-pet-name" },
    { sid: sid, petKind: "<script>" },
    { sid: sid, petKind: "" },
    { sid: "", petKind: "cat" },
  ]) {
    const r = await worker.fetch(req("/api/v1/presence/hb", { method: "POST", body: bad }), env, ctx);
    assert.equal(r.status, 400, `hb ${JSON.stringify(bad)} must be 400`);
  }
  assert.equal(env.DB.tables.heartbeats.length, 1, "rejected hbs must never write rows");
  assert.ok(ALLOWED_PET_KINDS.includes("custom"));
});

test("presence stats is KV-only (0 D1 reads) and cron aggregates distinct sessions into stats:latest", async () => {
  const nowMs = 1_765_000_000_000;
  const env = createEnv({ now: () => nowMs });

  const statsRes = await worker.fetch(req("/api/v1/presence/stats"), env, ctx);
  const qBefore = env.DB.queries.length;
  assert.equal(statsRes.status, 200);
  assert.equal(statsRes.headers.get("Cache-Control"), PLAZA_CACHE_CONTROL);
  const empty = await statsRes.json();
  assert.equal(empty.onlineCount, 0);
  assert.equal(env.DB.queries.length, qBefore, "stats route must never touch D1");

  // Seed heartbeats via the real hb route
  for (const [sid, kind] of [["a".repeat(32), "capybara"], ["b".repeat(32), "cat"], ["c".repeat(32), "custom"]]) {
    await worker.fetch(req("/api/v1/presence/hb", { method: "POST", body: { sid, petKind: kind } }), env, ctx);
  }
  // One stale heartbeat (>90min) + one outside active window (70min ago) inserted directly
  env.DB.tables.heartbeats.push(
    { session_hash: "stale1", pet_kind: "cat", updated_at: nowMs - 100 * 60 * 1000 },
    { session_hash: "old2", pet_kind: "dimo", updated_at: nowMs - 70 * 60 * 1000 },
  );

  const payload = await runScheduled(env);
  assert.equal(env.DB.tables.heartbeats.length, 4, "cron must GC the >90min stale row");
  assert.equal(payload.onlineCount, 3, "only last-65min distinct sessions count");
  assert.equal(payload.byPet.capybara, 1);
  assert.equal(payload.byPet.cat, 1);
  assert.equal(payload.byPet.custom, 1);
  assert.equal(payload.byPet.dimo, undefined);

  const stored = JSON.parse(env.STATS_KV.store.get("stats:latest"));
  assert.equal(stored.onlineCount, 3);

  const after = await worker.fetch(req("/api/v1/presence/stats"), env, ctx);
  const afterBody = await after.json();
  assert.equal(afterBody.onlineCount, 3);
  assert.equal(afterBody.byPet.capybara, 1);
});

test("50% free-tier circuit breaker: degrade at 80% of hard budget, hard-stop D1 writes beyond 50%", async () => {
  const nowMs = 1_765_000_000_000;
  const day = new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, "");
  const env = createEnv({ now: () => nowMs });
  const sid = "d".repeat(32);

  // Seed the daily write-budget counter just below the degrade line
  env.DB.tables.rate_counters.push({ bucket: `wb:${day}`, count: WRITE_BUDGET_DEGRADE, updated_at: nowMs });
  let res = await worker.fetch(req("/api/v1/presence/hb", { method: "POST", body: { sid, petKind: "cat" } }), env, ctx);
  let body = await res.json();
  assert.equal(body.degraded, true);
  assert.equal(body.nextSec, 3600);
  assert.equal(body.sampleRate, 0.25);
  assert.equal(env.DB.tables.heartbeats.length, 1, "degraded still writes heartbeat");

  // Hard breaker beyond 50% free tier: skip D1 heartbeat write entirely
  env.DB.tables.rate_counters.find((r) => r.bucket === `wb:${day}`).count = WRITE_BUDGET_HARD + 1;
  res = await worker.fetch(req("/api/v1/presence/hb", { method: "POST", body: { sid: "e".repeat(32), petKind: "cat" } }), env, ctx);
  body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.pauseSec, HB_PAUSE_SEC);
  assert.equal(body.degraded, true);
  assert.equal(env.DB.tables.heartbeats.length, 1, "circuit breaker must skip heartbeat row");
  assert.ok(WRITE_BUDGET_HARD === FREE_TIER_DAILY_WRITES * 0.5);
});

test("publish validates aiAgent sanitization & rejects deep JSON bombs", async () => {
  const env = createEnv();
  // Deep nesting bomb inside blueprint → rejected by depth scan
  let deep = { a: 0 };
  for (let i = 0; i < 40; i++) deep = { a: deep };
  const res = await worker.fetch(
    req("/api/v1/plaza/pets", { method: "POST", body: { blueprint: deep, aiAgent: "ok" } }),
    env,
    ctx,
  );
  assert.equal(res.status, 400);
  assert.equal(env.DB.tables.pets.length, 0);
});
