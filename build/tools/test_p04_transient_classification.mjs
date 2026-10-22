import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildQueryVariant, loadProviderContract} from "./lib/provider_contracts.mjs";
import {misclassifiedTransientTerminal} from "./lib/provider_frontier.mjs";
import {runDiscoveryFrontier} from "./p04_discovery.mjs";

// 2026-10-13 EP001 P04: ~1,200 queries were made terminal (PROVIDER_SHAPE_ERROR) by transient failures - the provider-wide
// cooldown cascade (code TRANSPORT_FAILURE) and aborted 30 s request deadlines. Transient failures must be retried, and
// terminal records left by the old classification reopen.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const contract = loadProviderContract(ROOT, "fixture-local");
const ok = {rawResponseHash: hash("raw"), page: {cursor: null, nextCursor: null, rawResponseHash: hash("raw")}, candidates: []};
const testRoot = fs.mkdtempSync(path.join(ROOT, "build", ".tmp-p04-transient-"));
try {
  fs.mkdirSync(path.join(testRoot, "build/config"), {recursive: true});
  for (const name of ["maintenance_policy.json", "provider_registry.json"]) fs.copyFileSync(path.join(ROOT, "build/config", name), path.join(testRoot, "build/config", name));
  const requirements = Array.from({length: 6}, (_, i) => ({requirementId: `requirement-${i}`, purpose: "fixture"}));
  const queries = requirements.map(row => buildQueryVariant({contract, query: `fixture media ${row.requirementId}`, requirementId: row.requirementId}));
  const failed = new Set();
  const errors = [
    () => Object.assign(new Error("provider-wide cooldown after transport failure"), {code: "TRANSPORT_FAILURE", retryAfterMs: 50}),
    () => Object.assign(new Error("provider request deadline exhausted after 30000ms: This operation was aborted"), {retryAfterMs: 50}),
  ];
  let calls = 0;
  const provider = {adapterFingerprint: hash("fixture adapter v1"), corpusFingerprint: hash("fixture corpus v1"), searchPage: async request => {
    const key = JSON.stringify(request?.query ?? request);
    if (!failed.has(key)) { failed.add(key); throw errors[calls++ % errors.length](); }
    return ok;
  }};
  // An explicit retry window: without provider_rate_limits.json the run deadline is zero, so the 1 ms retry raced the clock
  // and failed under host load (ship p preship 2026-10-22).
  const result = await runDiscoveryFrontier({root: testRoot, runId: `run-v1-${hash("transient")}`, reuseIdentity: hash("transient"), requirements, queries, providers: {"fixture-local": provider}, runDeadlineMs: 30000});
  assert.equal(result.queryLedger.length, 6);
  for (const row of result.queryLedger) {
    // The fixture page is empty, so the honest final state is NO_COVERAGE after a successful retry - never a shape error.
    assert.ok(row.errors.some(error => error.code === "TRANSPORT_FAILURE"), "the transient failure was recorded as transient");
    assert.ok(!row.errors.some(error => error.code === "PROVIDER_SHAPE_ERROR"), "transient failures are never shape errors");
    assert.ok(row.status === "completed" || row.errors.at(-1).code === "NO_COVERAGE", `${row.status} ${JSON.stringify(row.errors.at(-1))}`);
  }
} finally { fs.rmSync(testRoot, {recursive: true, force: true}); }

const terminal = message => ({status: "terminal", pageEntry: {errors: [{code: "PROVIDER_SHAPE_ERROR", message}]}});
assert.equal(misclassifiedTransientTerminal(terminal("provider response did not satisfy its declared shape: provider-wide cooldown after transport failure")), true);
assert.equal(misclassifiedTransientTerminal(terminal("provider response did not satisfy its declared shape: provider request deadline exhausted after 30000ms: This operation was aborted")), true);
assert.equal(misclassifiedTransientTerminal(terminal("provider response did not satisfy its declared shape: missing items array")), false, "real shape errors stay terminal");
assert.equal(misclassifiedTransientTerminal({...terminal("deadline exhausted"), admissionRefused: true}), false);
assert.equal(misclassifiedTransientTerminal(terminal("provider response did not satisfy its declared shape: yt-dlp failed (status=1): ERROR: [youtube] zUYv5UJ8O2Q: This video is not available")), true, "W534: per-item unavailable youtube pages reopen");
console.log("test_p04_transient_classification: PASS");
