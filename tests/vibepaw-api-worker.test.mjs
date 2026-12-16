// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test, { after } from "node:test";

import worker, {
  ALLOWED_PET_KINDS,
  FREE_TIER_DAILY_WRITES,
  HB_MIN_RENEW_SEC,
  HB_NEW_GLOBAL_LIMIT,
  HB_NEW_GLOBAL_WINDOW_MS,
  HB_PAUSE_SEC,
  MAX_BLUEPRINT_BYTES,
  MAX_REQUEST_BODY_BYTES,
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
  readFileSync(new URL("./agent-malicious-corpus.json", import.meta.url), "utf8"),
);
const migration = readFileSync(new URL("../workers/vibepaw-api/migrations/0001_init.sql", import.meta.url), "utf8");
const presenceMigration = readFileSync(new URL("../workers/vibepaw-api/migrations/0002_presence_no_source.sql", import.meta.url), "utf8");
const retireLegacy = readFileSync(new URL("../workers/vibepaw-api/ops/retire-legacy-presence.sql", import.meta.url), "utf8");
const databases = [];
after(() => {
  for (const db of databases) db.close();
});

/* ------------------------------ D1 over real SQLite ------------------------------ */

function createSqliteD1() {
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  db.exec(migration + presenceMigration);
  const tableNames = ["pets", "pet_votes", "pet_reports", "presence_heartbeats", "presence_admissions", "rate_counters", "write_budget"];
  const queries = [];
  let rowsWritten = 0;
  let writeAttempts = 0;

  function execute(sql, params) {
    const write = /^(?:INSERT|UPDATE|DELETE)\b/i.test(sql.trimStart());
    queries.push({ sql, params });
    if (write) writeAttempts++;
    const slots = [...sql.matchAll(/\?(\d*)/g)].map(([, index]) => Number(index));
    const numbered = slots.some(Boolean);
    assert.equal(params.length, numbered ? Math.max(...slots) : slots.length, `D1 bind count: ${sql}`);
    // Bind ?NNN explicitly for node:sqlite versions that treat these as named.
    const args = numbered ? [Object.fromEntries(params.map((value, i) => [`?${i + 1}`, value]))] : params;
    const results = db.prepare(sql).all(...args);
    const changes = write ? db.prepare("SELECT changes() AS n").get().n : 0;
    return { success: true, results, meta: { changes } };
  }

  function track(result) {
    rowsWritten += result.meta.changes;
    return result;
  }

  return {
    queries,
    get rowsWritten() { return rowsWritten; },
    get writeAttempts() { return writeAttempts; },
    get tables() {
      return Object.fromEntries(tableNames.map((table) => [table, db.prepare(`SELECT * FROM ${table}`).all()]));
    },
    exec(sql) { db.exec(sql); },
    seed(sql, ...params) { db.prepare(sql).run(...params); },
    prepare(sql) {
      return {
        bind(...params) {
          const run = () => execute(sql, params);
          return {
            execute: run,
            async first() { return track(run()).results[0] ?? null; },
            async all() { return track(run()); },
            async run() { return track(run()); },
          };
        },
      };
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.execute());
        db.exec("COMMIT");
        return results.map(track);
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function createMockKV() {
  const store = new Map();
  const gets = [];
  return {
    store,
    gets,
    async get(key, opts = {}) {
      gets.push(key);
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
    DB: createSqliteD1(),
    STATS_KV: createMockKV(),
    VOTER_SALT: "unit-test-only-secret",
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

function heartbeat(env, sid, ip = "192.0.2.15", petKind = "cat") {
  return worker.fetch(req("/api/v1/presence/hb", {
    method: "POST",
    body: { sid, petKind },
    headers: { "CF-Connecting-IP": ip },
  }), env, ctx);
}

function petAction(env, code, kind, ip) {
  return worker.fetch(req(`/api/v1/plaza/pets/${code}/${kind}`, {
    method: "POST",
    headers: { "CF-Connecting-IP": ip },
  }), env, ctx);
}

const utcDay = (nowMs) => new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, "");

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
  assert.ok(env.DB.tables.write_budget[0].used >= env.DB.rowsWritten + 4, "publish includes index and counter writes");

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

test("plaza persists and returns canonical duck, dragon, whale, and robot skeletons", async () => {
  const env = createEnv();
  for (const [species, input] of [
    ["duck", { bodyArchetype: "duck" }],
    ["dragon", { body: { bodyArchetype: "dragon" }, bodyArchetype: "whale", parts: { bodyArchetype: "robot" } }],
    ["whale", { parts: { bodyArchetype: "whale" } }],
    ["robot", { bodyArchetype: "robot", parts: { bodyArchetype: "duck" } }],
  ]) {
    const published = await publishPet(env, { blueprint: { name: "Species test", ...input } });
    assert.equal(published.status, 201, species);
    const { code } = await published.json();
    const stored = JSON.parse(env.DB.tables.pets.find((row) => row.code === code).blueprint_json);
    assert.equal(stored.body.bodyArchetype, species);
    assert.ok(!Object.hasOwn(stored, "bodyArchetype"));
    assert.ok(!Object.hasOwn(stored.parts, "bodyArchetype"));

    const fetched = await worker.fetch(req(`/api/v1/plaza/pets/${code}`), env, ctx);
    assert.equal(fetched.status, 200);
    assert.deepEqual((await fetched.json()).pet.blueprint, stored);
  }
  assert.equal(env.DB.tables.pets.length, 4, "a change of species changes the content hash");
});

test("plaza rejects invalid species at any input path, including shadowed aliases", async () => {
  const env = createEnv();
  for (const [path, blueprint] of [
    ["body.bodyArchetype", { body: { bodyArchetype: "alien" }, bodyArchetype: "duck" }],
    ["bodyArchetype", { body: { bodyArchetype: "whale" }, bodyArchetype: "alien" }],
    ["parts.bodyArchetype", { bodyArchetype: "robot", parts: { bodyArchetype: null } }],
    ["body.bodyArchetype", { body: { bodyArchetype: 5 } }],
  ]) {
    const response = await publishPet(env, { blueprint });
    assert.equal(response.status, 400, JSON.stringify(blueprint));
    const { error, reasons } = await response.json();
    assert.equal(error, "blueprint_rejected");
    assert.ok(reasons.some((reason) => reason.startsWith(path)));
  }
  assert.equal(env.DB.tables.pets.length, 0);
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

  for (const [q, code, total] of [["A宠", code1, 1], ["Bob", code2, 1], ["Claude", code2, 2], ["%", undefined, 0]]) {
    const search = await worker.fetch(req(`/api/v1/plaza/pets?q=${encodeURIComponent(q)}&limit=1`), env, ctx);
    assert.equal(search.status, 200);
    const searchBody = await search.json();
    assert.equal(searchBody.total, total, `COUNT for ${q} must not be paginated`);
    assert.deepEqual(searchBody.pets.map((pet) => pet.code), code ? [code] : []);
  }

  const page2 = await worker.fetch(req("/api/v1/plaza/pets?limit=1&page=2&sort=latest"), env, ctx);
  assert.equal((await page2.json()).pets.length, 1);

  const get = await worker.fetch(req(`/api/v1/plaza/pets/${code1}`), env, ctx);
  assert.equal(get.status, 200);
  const petBody = await get.json();
  assert.equal(petBody.pet.code, code1);
  assert.equal(petBody.pet.blueprint.name, "A宠");
  assert.equal(petBody.pet.blueprint.body.bodyArchetype, "cat");

  const bad = await worker.fetch(req("/api/v1/plaza/pets/vp-abc"), env, ctx);
  assert.equal(bad.status, 400);
  const missing = await worker.fetch(req("/api/v1/plaza/pets/VP-ZZZZZZ"), env, ctx);
  assert.equal(missing.status, 404);
  const wrongMethod = await worker.fetch(req(`/api/v1/plaza/pets/${code1}`, { method: "DELETE" }), env, ctx);
  assert.equal(wrongMethod.status, 405);
});

test("plaza publish rejects invalid JSON, malicious blueprints and publish-rate overruns", async () => {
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

  const largeBlueprint = { blueprint: { name: "x".repeat(MAX_BLUEPRINT_BYTES) } };
  assert.ok(JSON.stringify(largeBlueprint).length < MAX_REQUEST_BODY_BYTES);
  const tooLarge = await worker.fetch(req("/api/v1/plaza/pets", {
    method: "POST", body: largeBlueprint,
  }), env, ctx);
  assert.equal(tooLarge.status, 400);
  assert.match((await tooLarge.json()).reasons[0], /16 KiB/);

  // Rate limit: >5 publishes/hour from one salted fingerprint → 429
  let nowMs = Date.UTC(2026, 11, 10, 10);
  const env2 = createEnv({ now: () => nowMs });
  const ip = { "CF-Connecting-IP": "198.51.100.23" };
  let lastStatus = 0;
  for (let i = 0; i < 6; i++) {
    const r = await publishPet(env2, { blueprint: validBlueprint({ name: `限流${i}` }) }, ip);
    lastStatus = r.status;
  }
  assert.equal(lastStatus, 429);
  for (let hour = 0; hour < 2; hour++) {
    nowMs += 3600_000;
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await publishPet(env2, { blueprint: validBlueprint({ name: `Pet ${hour}-${attempt}` }) }, ip);
      assert.equal(res.status, 201);
    }
  }
  nowMs += 3600_000;
  const daily = await publishPet(env2, {}, ip);
  assert.equal(daily.status, 429);
  assert.equal((await daily.json()).retryAfterSec, 86400);
});

test("streaming 20 KiB cap cancels immediately with missing or understated Content-Length", async () => {
  const env = createEnv();
  for (const [path, length] of [
    ["/api/v1/plaza/pets", undefined],
    ["/api/v1/presence/hb", "2"],
    ["/api/v1/plaza/pets/VP-AAAAAA/report", undefined],
  ]) {
    let pulled = 0;
    let cancelled = false;
    const stream = new ReadableStream({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(pulled === 3 ? 1 : MAX_REQUEST_BODY_BYTES / 2));
        if (pulled === 8) controller.close();
      },
      cancel() { cancelled = true; },
    }, { highWaterMark: 0 });
    const headers = { "Content-Type": "application/json" };
    if (length) headers["Content-Length"] = length;
    const res = await worker.fetch(new Request(`https://api.vibepaw.app${path}`, {
      method: "POST", body: stream, headers, duplex: "half",
    }), env, ctx);
    assert.equal(res.status, 413);
    assert.equal((await res.json()).error, "payload_too_large");
    assert.equal(cancelled, true);
    assert.equal(pulled, 3, "the first oversized byte must stop further pulls");
  }
  assert.equal(env.DB.rowsWritten, 0);
});

test("missing or whitespace-only VOTER_SALT refuses every write before touching D1", async () => {
  for (const salt of [undefined, "", " \t\n "]) {
    const env = createEnv({ VOTER_SALT: salt });
    const responses = [
      await publishPet(env),
      await heartbeat(env, "a".repeat(64)),
      ...await Promise.all(["like", "adopt", "report"].map((kind) => petAction(env, "VP-AAAAAA", kind, "192.0.2.20"))),
    ];
    for (const res of responses) {
      assert.equal(res.status, 503);
      assert.deepEqual(await res.json(), { ok: false, error: "service_unavailable", message: "Service unavailable" });
    }
    assert.equal(env.DB.queries.length, 0);
    assert.equal((await worker.fetch(req("/api/v1/plaza/pets"), env, ctx)).status, 200);
  }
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

test("like and adopt commit one increment per salted source fingerprint", async () => {
  const env = createEnv();
  const pub = await publishPet(env, {});
  const code = (await pub.json()).code;
  const { rowsWritten } = env.DB;
  const used = env.DB.tables.write_budget[0].used;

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
  const dupAdopt = await petAction(env, code, "adopt", "2.2.2.2");
  assert.deepEqual(await dupAdopt.json(), { ok: true, deduplicated: true, likes: 2, adopts: 1 });
  assert.ok(env.DB.tables.write_budget[0].used - used >= env.DB.rowsWritten - rowsWritten);
});

test("report counts reset by UTC window, hide atomically, and block identical hidden republishing", async () => {
  let nowMs = Date.UTC(2026, 11, 8, 23, 59);
  const env = createEnv({ now: () => nowMs });
  const code = (await (await publishPet(env)).json()).code;
  for (let day = 0; day < 3; day++, nowMs += 86400_000) {
    const res = await petAction(env, code, "report", "192.0.2.31");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, deduplicated: false, reportCount: 1, hidden: false });
  }
  nowMs -= 86400_000;
  assert.equal(new Set(env.DB.tables.pet_reports.map((report) => report.window_day)).size, 3);
  assert.equal(new Set(env.DB.tables.pet_reports.map((report) => report.voter_hash)).size, 3);
  const duplicate = await petAction(env, code, "report", "192.0.2.31");
  assert.deepEqual(await duplicate.json(), { ok: true, deduplicated: true, reportCount: 1, hidden: false });
  const second = await petAction(env, code, "report", "192.0.2.32");
  assert.deepEqual(await second.json(), { ok: true, deduplicated: false, reportCount: 2, hidden: false });

  env.DB.exec(`CREATE TRIGGER abort_moderation BEFORE UPDATE OF report_count ON pets
    BEGIN SELECT RAISE(ABORT, 'sensitive D1 failure'); END`);
  const failed = await petAction(env, code, "report", "192.0.2.33");
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: "internal_error", message: "Internal server error" });
  assert.equal(env.DB.tables.pet_reports.length, 4, "report detail must roll back with the update");
  assert.equal(env.DB.tables.pets[0].report_count, 2);
  assert.equal(env.DB.tables.pets[0].status, "active");
  env.DB.exec("DROP TRIGGER abort_moderation");

  const third = await petAction(env, code, "report", "192.0.2.33");
  assert.deepEqual(await third.json(), { ok: true, deduplicated: false, reportCount: 3, hidden: true });
  assert.equal(env.DB.tables.pets[0].status, "hidden");
  assert.equal(env.DB.tables.pet_reports.length, 5);

  const gone = await worker.fetch(req(`/api/v1/plaza/pets/${code}`), env, ctx);
  assert.equal(gone.status, 404);
  const repost = await publishPet(env);
  assert.equal(repost.status, 409);
  assert.deepEqual(await repost.json(), { ok: false, error: "content_hidden" });
  assert.deepEqual(env.DB.tables.pets.map((pet) => pet.code), [code]);
});

test("presence hb: whitelist petKind/sid validation, heartbeat upsert, nextSec window & jitter", async () => {
  let nowMs = Date.UTC(2026, 11, 10, 23, 59);
  const env = createEnv({ now: () => nowMs });
  const sid = "ab12cd34ef56ab78cd90ef12ab34cd56";
  const ip = "192.0.2.41";
  const res = await heartbeat(env, sid, ip, "capybara");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.ok(body.nextSec >= 1800 && body.nextSec <= 3600, `nextSec ${body.nextSec} outside 30-60m window`);
  assert.equal(env.DB.tables.presence_heartbeats.length, 1);
  const row = env.DB.tables.presence_heartbeats[0];
  const fingerprint = (scope, value) =>
    createHash("sha256").update(`${env.VOTER_SALT}:${utcDay(nowMs)}:${scope}:${value}`).digest("hex");
  assert.equal(row.pet_kind, "capybara");
  assert.equal(row.session_hash, fingerprint("sid", sid));
  assert.deepEqual(Object.keys(row).sort(), ["pet_kind", "session_hash", "updated_at"]);
  const serializedParams = JSON.stringify(env.DB.queries.map(({ params }) => params));
  assert.ok(!serializedParams.includes(ip) && !serializedParams.includes(sid) && !serializedParams.includes(fingerprint("source", ip)));

  for (const bad of [
    { sid: "short", petKind: "cat" },
    { sid: sid, petKind: "my-own-pet-name" },
    { sid: sid, petKind: "<script>" },
    { sid: sid, petKind: "" },
    { sid: sid, petKind: "cat", ip },
    { sid: "", petKind: "cat" },
  ]) {
    const r = await worker.fetch(req("/api/v1/presence/hb", { method: "POST", body: bad }), env, ctx);
    assert.equal(r.status, 400, `hb ${JSON.stringify(bad)} must be 400`);
  }
  assert.equal(env.DB.tables.presence_heartbeats.length, 1, "rejected hbs must never write rows");
  assert.ok(ALLOWED_PET_KINDS.includes("custom"));

  nowMs += 60_000;
  assert.equal((await heartbeat(env, sid, ip)).status, 200);
  const next = env.DB.tables.presence_heartbeats.find((hb) => hb.updated_at === nowMs);
  assert.equal(next.session_hash, fingerprint("sid", sid));
  assert.notEqual(next.session_hash, row.session_hash);
  assert.deepEqual(Object.keys(next).sort(), ["pet_kind", "session_hash", "updated_at"]);
});

test("100 early renewals perform zero D1 writes or budget reservations before plaza publish and report", async () => {
  const env = createEnv();
  const sid = "ba".repeat(32);
  const ip = "192.0.2.43";
  env.DB.seed("INSERT INTO write_budget VALUES (?, ?, ?)", utcDay(env.now()), WRITE_BUDGET_HARD - 64, null);
  assert.equal((await heartbeat(env, sid, ip)).status, 200);
  const original = env.DB.tables.presence_heartbeats[0];
  const { writeAttempts, rowsWritten } = env.DB;
  const used = env.DB.tables.write_budget[0].used;
  const queriesBefore = env.DB.queries.length;

  // A fresh binding models an isolate with no local cooldown entry, reading the same D1.
  const cold = { ...env, DB: Object.create(env.DB) };
  for (let i = 0; i < 100; i++) {
    const res = await heartbeat(cold, sid, ip, "custom");
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.deduped, true);
    assert.ok(body.nextSec >= 1800 && body.nextSec <= 3600);
  }
  assert.equal(env.DB.writeAttempts - writeAttempts, 0);
  assert.equal(env.DB.rowsWritten - rowsWritten, 0);
  assert.equal(env.DB.tables.write_budget[0].used - used, 0);
  assert.deepEqual(env.DB.tables.presence_heartbeats, [original]);
  assert.equal(env.DB.queries.slice(queriesBefore).filter(({ sql }) =>
    sql.startsWith("SELECT updated_at FROM presence_heartbeats WHERE session_hash =")).length, 1);

  const published = await publishPet(env, {}, { "CF-Connecting-IP": ip });
  assert.equal(published.status, 201);
  const { code } = await published.json();
  const report = await petAction(env, code, "report", ip);
  assert.equal(report.status, 200);
  assert.deepEqual(await report.json(), { ok: true, deduplicated: false, reportCount: 1, hidden: false });
  assert.equal(env.DB.tables.pets[0].code, code);
  assert.equal(env.DB.tables.pet_reports[0].pet_code, code);
});

test("concurrent due renewals pass preflight but commit only one heartbeat and budget charge", { timeout: 3000 }, async () => {
  let nowMs = Date.UTC(2026, 11, 10, 10);
  const env = createEnv({ now: () => nowMs });
  const sid = "cd".repeat(32);
  const ip = "192.0.2.44";
  assert.equal((await heartbeat(env, sid, ip)).status, 200);
  const used = env.DB.tables.write_budget[0].used;
  const { rowsWritten } = env.DB;

  nowMs += HB_MIN_RENEW_SEC * 1000 - 1;
  assert.equal((await (await heartbeat(env, sid, ip)).json()).deduped, true);
  nowMs++;

  const { promise: bothRead, resolve } = Promise.withResolvers();
  let pending = 0;
  const racing = { ...env, DB: Object.create(env.DB) };
  racing.DB.batch = async (statements) => {
    if (++pending === 2) resolve();
    await bothRead;
    return env.DB.batch(statements);
  };
  const responses = await Promise.all([
    heartbeat(racing, sid, ip, "custom"),
    heartbeat(racing, sid, ip, "dimo"),
  ]);
  assert.deepEqual(responses.map((res) => res.status), [200, 200]);
  const bodies = await Promise.all(responses.map((res) => res.json()));
  const winner = bodies.findIndex((body) => !body.deduped);
  assert.equal(bodies.filter((body) => body.deduped === true).length, 1);
  assert.equal(pending, 2);
  assert.equal(env.DB.rowsWritten - rowsWritten, 2);
  assert.equal(env.DB.tables.write_budget[0].used - used, 4, "single update/index reseating plus budget row");
  assert.equal(env.DB.tables.presence_heartbeats[0].updated_at, nowMs);
  assert.equal(env.DB.tables.presence_heartbeats[0].pet_kind, ["custom", "dimo"][winner]);
});

test("global admission is atomic across sources, keeps renewals, and never reads client IP", async () => {
  let nowMs = Date.UTC(2026, 11, 10, 10);
  const env = createEnv({ now: () => nowMs });
  const bucket = () => Math.floor(nowMs / HB_NEW_GLOBAL_WINDOW_MS) * HB_NEW_GLOBAL_WINDOW_MS;
  env.DB.seed("INSERT INTO presence_admissions VALUES (?, ?)", bucket(), HB_NEW_GLOBAL_LIMIT - 2);
  const sids = Array.from({ length: 6 }, (_, i) => i.toString(16).padStart(32, "0"));
  function request(sid, ip, petKind="cat") {
    const r = req("/api/v1/presence/hb", { method: "POST", headers: {"CF-Connecting-IP": ip}, body: { sid, petKind } });
    const get = r.headers.get.bind(r.headers);
    r.headers.get = (name) => {
      assert.notEqual(name.toLowerCase(), "cf-connecting-ip");
      return get(name);
    };
    return worker.fetch(r, env, ctx);
  }
  const responses = await Promise.all(sids.map((sid, i) => request(sid, "192.0.2."+i)));
  assert.equal(responses.filter((res) => res.status === 200).length, 2);
  assert.equal(responses.filter((res) => res.status === 429).length, 4);
  assert.equal(env.DB.tables.presence_heartbeats.length, 2);
  assert.equal(env.DB.tables.presence_admissions[0].count, HB_NEW_GLOBAL_LIMIT);
  assert.equal(env.DB.tables.write_budget[0].used, 10, "losing admissions must not consume the hard write budget");
  assert.equal(env.STATS_KV.store.has("cb:tripped:"+utcDay(nowMs)), false);

  const before = env.DB.writeAttempts;
  const rejected = sids[responses.findIndex((res) => res.status === 429)];
  assert.equal((await request(rejected, "192.0.2.52")).status, 429);
  assert.equal(env.DB.writeAttempts - before, 0, "known over-limit requests should not reserve writes");

  const active = sids[responses.findIndex((res) => res.status === 200)];
  nowMs += HB_MIN_RENEW_SEC * 1000;
  env.DB.seed("INSERT INTO presence_admissions VALUES (?, ?)", bucket(), HB_NEW_GLOBAL_LIMIT);
  assert.equal((await request(active, "192.0.2.54", "custom")).status, 200);
  const renewed = env.DB.tables.presence_heartbeats.find((row) => row.pet_kind === "custom");
  assert.equal(renewed.updated_at, nowMs);
  const stats = await runScheduled(env);
  assert.equal(stats.onlineCount, 2);
  assert.equal(stats.byPet.custom, 1);
  assert.equal((await request(rejected, "192.0.2.52")).status, 429);
  nowMs += HB_NEW_GLOBAL_WINDOW_MS;
  assert.equal((await request(rejected, "192.0.2.52")).status, 200, "global admission reopens in the next window");
});

test("migration keeps only recent session hashes, pet kind and time; explicit cutover removes legacy hashes", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(migration);
    const ins = db.prepare("INSERT INTO heartbeats VALUES (?, ?, ?, ?, ?)");
    const now = Date.now();
    ins.run("fresh", "never-copy-this-source-hash", "naiwa", now-180000, now-60000);
    ins.run("stale", "never-copy-old-source-hash", "capybara", now-6000000, now-6000000);
    db.exec(presenceMigration);
    db.exec(presenceMigration);
    assert.deepEqual(db.prepare("PRAGMA table_info(presence_heartbeats)").all().map(r=>r.name), ["session_hash","pet_kind","updated_at"]);
    const rows = db.prepare("SELECT * FROM presence_heartbeats").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].session_hash, "fresh");
    assert.equal(rows[0].pet_kind, "naiwa");
    assert.equal(rows[0].updated_at, now-60000);
    assert.equal(db.prepare("SELECT count(*) AS n FROM heartbeats").get().n, 2, "old worker remains compatible only during preparation");
    db.exec(retireLegacy);
    db.exec(retireLegacy);
    assert.throws(()=>db.prepare("SELECT * FROM heartbeats"), /no such table/);
    assert.deepEqual(db.prepare("SELECT * FROM presence_heartbeats").all(), rows);
  } finally {
    db.close();
  }
});

test("cron accounts for every stale table cleanup and publishes KV-only active session estimates", async () => {
  const nowMs = 1_765_000_000_000;
  const env = createEnv({ now: () => nowMs });

  const qBefore = env.DB.queries.length;
  const statsRes = await worker.fetch(req("/api/v1/presence/stats"), env, ctx);
  assert.equal(statsRes.status, 200);
  assert.equal(statsRes.headers.get("Cache-Control"), PLAZA_CACHE_CONTROL);
  const empty = await statsRes.json();
  assert.equal(empty.onlineCount, 0);
  assert.equal(env.DB.queries.length, qBefore, "stats route must never touch D1");

  // Seed heartbeats via the real hb route
  for (const [sid, kind] of [["a".repeat(32), "capybara"], ["b".repeat(32), "cat"], ["c".repeat(32), "custom"]]) {
    await worker.fetch(req("/api/v1/presence/hb", { method: "POST", body: { sid, petKind: kind } }), env, ctx);
  }
  // A retained but inactive heartbeat, plus one row to prune from each cleanup table.
  for (const [sid, kind, age] of [["stale1", "cat", 100], ["old2", "dimo", 70]]) {
    const at = nowMs - age * 60_000;
    env.DB.seed("INSERT INTO presence_heartbeats VALUES (?, ?, ?)", sid, kind, at);
  }
  const stale = nowMs - 49 * 3600_000;
  env.DB.seed("INSERT INTO pet_votes VALUES (?, ?, ?, ?)", "VP-AAAAAA", "like", "voter", stale);
  env.DB.seed("INSERT INTO pet_reports VALUES (?, ?, ?, ?)", "VP-AAAAAA", utcDay(stale), "voter", stale);
  env.DB.seed("INSERT INTO rate_counters VALUES (?, ?, ?)", "expired", 1, stale);
  env.DB.seed("INSERT INTO write_budget VALUES (?, ?, ?)", "20200101", 1, null);
  const readBudget = () => env.DB.tables.write_budget.find((row) => row.utc_day === utcDay(nowMs)).used;
  const usedBefore = readBudget();
  const writtenBefore = env.DB.rowsWritten;

  const payload = await runScheduled(env);
  assert.equal(env.DB.tables.presence_heartbeats.length, 4, "cron must GC the >90min stale row");
  for (const table of ["pet_votes", "pet_reports", "rate_counters"]) assert.equal(env.DB.tables[table].length, 0);
  assert.equal(env.DB.tables.write_budget.length, 1);
  const written = env.DB.rowsWritten - writtenBefore;
  assert.equal(written, 10, "five deletes and five accounting writes");
  assert.ok(readBudget() - usedBefore >= written + 4, "deletes also charge affected secondary indexes");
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

test("50% circuit breaker pauses every write route with zero further D1 writes, including cron cleanup", async () => {
  const nowMs = 1_765_000_000_000;
  const day = utcDay(nowMs);
  const env = createEnv({ now: () => nowMs });
  const code = (await (await publishPet(env)).json()).code;

  env.DB.seed("UPDATE write_budget SET used = ? WHERE utc_day = ?", WRITE_BUDGET_DEGRADE, day);
  const degrade = await heartbeat(env, "d".repeat(32));
  const body = await degrade.json();
  assert.equal(body.degraded, true);
  assert.equal(body.nextSec, 3600);
  assert.equal(body.sampleRate, 0.25);
  assert.equal(env.DB.tables.presence_heartbeats.length, 1, "degraded still writes heartbeat");

  const paused = { ok: true, pauseSec: HB_PAUSE_SEC, degraded: true };
  const heartbeatCharge = env.DB.tables.write_budget[0].used - WRITE_BUDGET_DEGRADE;
  assert.ok(heartbeatCharge >= 2, "heartbeat and budget row both count");
  env.DB.seed("UPDATE write_budget SET used = ? WHERE utc_day = ?", WRITE_BUDGET_HARD - heartbeatCharge, day);
  const trip = await heartbeat(env, "e".repeat(32));
  assert.deepEqual(await trip.json(), paused);
  assert.equal(env.DB.tables.write_budget[0].used, FREE_TIER_DAILY_WRITES * 0.5);
  assert.equal(env.STATS_KV.store.get(`cb:tripped:${day}`), "1");
  const stale = nowMs - 48 * 3600_000;
  env.DB.seed("INSERT INTO presence_heartbeats VALUES (?, ?, ?)", "stale", "cat", stale);

  const { rowsWritten, writeAttempts } = env.DB;
  const readBefore = env.DB.queries.length;
  const kvBefore = env.STATS_KV.gets.length;
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(await (await heartbeat(env, i.toString(16).repeat(32))).json(), paused);
    const denied = i % 4 === 0
      ? await publishPet(env)
      : await petAction(env, code, ["like", "adopt", "report"][i % 4 - 1], "192.0.2.61");
    assert.equal(denied.status, 503);
  }
  assert.equal(env.STATS_KV.gets.length - kvBefore, 0, "warm isolates use the short-lived cache");
  assert.equal(env.DB.queries.length - readBefore, 0, "paused POSTs do not call D1 at all");

  const cold = { ...env, STATS_KV: { ...env.STATS_KV } };
  assert.deepEqual(await (await heartbeat(cold, "f".repeat(32))).json(), paused);
  assert.equal(env.STATS_KV.gets.at(-1), `cb:tripped:${day}`);
  assert.equal(env.DB.queries.length - readBefore, 0, "a cold isolate uses the KV marker");
  assert.equal((await runScheduled(env)).degraded, true);
  assert.equal(env.DB.tables.presence_heartbeats.length, 3, "no heartbeat inserts or stale-row deletes while paused");
  assert.equal(env.DB.writeAttempts - writeAttempts, 0);
  assert.equal(env.DB.rowsWritten - rowsWritten, 0);
});

test("an insufficient remaining budget latches atomically across isolates with stale KV", async () => {
  const env = createEnv();
  const day = utcDay(env.now());
  env.DB.seed("INSERT INTO write_budget VALUES (?, ?, ?)", day, WRITE_BUDGET_HARD - 1, null);
  const stale = () => ({ ...env, STATS_KV: { ...env.STATS_KV, async get() { return null; } } });
  const results = await Promise.all([
    heartbeat(stale(), "a".repeat(32)),
    heartbeat(stale(), "b".repeat(32)),
    publishPet(stale()),
  ]);
  assert.deepEqual(await results[0].json(), { ok: true, pauseSec: HB_PAUSE_SEC, degraded: true });
  assert.deepEqual(await results[1].json(), { ok: true, pauseSec: HB_PAUSE_SEC, degraded: true });
  assert.equal(results[2].status, 503);
  assert.equal(env.DB.rowsWritten, 1, "only the final budget latch may write");
  assert.equal(env.DB.tables.write_budget[0].used, WRITE_BUDGET_HARD);
  assert.equal(env.DB.tables.presence_heartbeats.length, 0);
  assert.equal(env.DB.tables.rate_counters.length, 0);
  const before = env.DB.writeAttempts;
  assert.equal((await publishPet(stale())).status, 503);
  assert.equal(env.DB.writeAttempts - before, 0, "D1 read-only fallback also avoids write attempts");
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
