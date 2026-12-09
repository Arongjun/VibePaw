// Shared malicious-corpus parity test:
// every entry in agent-malicious-corpus.json MUST be hard-rejected by the JS strictAgent
// pipeline (normalizeAgentPetBlueprint -> errors), exactly matching Rust custom_pets.rs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { normalizeAgentPetBlueprint } from "../src/pet/pet-blueprint.js";

const corpus = JSON.parse(
  readFileSync(fileURLToPath(new URL("./agent-malicious-corpus.json", import.meta.url)), "utf8"),
);

export function buildCorpusPayload(build) {
  if (build.type === "literal") return build.json;
  if (build.type === "deep") {
    let s = "0";
    for (let i = 0; i < build.depth; i++) s = `{"a":${s}}`;
    return s;
  }
  if (build.type === "wide-array") {
    return `{"many":[${"0,".repeat(build.count - 1)}0]}`;
  }
  if (build.type === "oversized") {
    return `{"name":"${"x".repeat(build.bytes)}"}`;
  }
  throw new Error(`unknown corpus build type: ${build.type}`);
}

test("agent malicious corpus: every entry is hard-rejected by JS strictAgent", () => {
  assert.ok(corpus.entries.length >= 10, "corpus must cover all P1 malicious classes");
  for (const entry of corpus.entries) {
    const payload = buildCorpusPayload(entry.build);
    const res = normalizeAgentPetBlueprint(payload);
    assert.ok(
      res.errors.length > 0,
      `${entry.id} (${entry.reason}) must be hard-rejected, got errors=[] blueprint=${JSON.stringify(res.blueprint?.name)}`,
    );
  }
});

test("agent malicious corpus: direct-object NaN/Infinity is hard-rejected", () => {
  const res = normalizeAgentPetBlueprint({
    body: { headScale: Number.NaN, bodyScale: Number.POSITIVE_INFINITY },
  });
  assert.ok(res.errors.length > 0, "non-finite numbers must be hard-rejected in strictAgent mode");
});

test("agent malicious corpus: prototype pollution never mutates Object.prototype", () => {
  for (const entry of corpus.entries) {
    if (!entry.id.startsWith("proto-pollution")) continue;
    normalizeAgentPetBlueprint(buildCorpusPayload(entry.build));
    assert.equal({}.polluted, undefined);
    assert.equal({}.hacked, undefined);
  }
});
