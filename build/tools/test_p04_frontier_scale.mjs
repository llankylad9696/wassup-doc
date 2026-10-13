import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildQueryVariant, loadProviderContract} from "./lib/provider_contracts.mjs";
import {runDiscoveryFrontier} from "./p04_discovery.mjs";

// EP001 P04 2026-10-12: nextPageWork re-read and re-validated every finished page from the first query on each lookup (O(n^2));
// P04 stalled at ~350 pages after 2 h. Checkpoint reads must grow linearly with the number of query pages.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const contract = loadProviderContract(ROOT, "fixture-local");
const provider = {
  adapterFingerprint: hash("fixture adapter v1"), corpusFingerprint: hash("fixture corpus v1"),
  searchPage: async () => ({rawResponseHash: hash("raw"), page: {cursor: null, nextCursor: null, rawResponseHash: hash("raw")}, candidates: []}),
};
const originalRead = fs.readFileSync;
async function checkpointReads(count, tag, providerFor = () => provider) {
  const testRoot = fs.mkdtempSync(path.join(ROOT, "build", `.tmp-p04-scale-${tag}-`));
  try {
    fs.mkdirSync(path.join(testRoot, "build/config"), {recursive: true});
    for (const name of ["maintenance_policy.json", "provider_registry.json"]) fs.copyFileSync(path.join(ROOT, "build/config", name), path.join(testRoot, "build/config", name));
    const requirements = Array.from({length: count}, (_, i) => ({requirementId: `requirement-${i}`, purpose: "fixture"}));
    const queries = requirements.map(row => buildQueryVariant({contract, query: `fixture media ${row.requirementId}`, requirementId: row.requirementId}));
    let reads = 0;
    fs.readFileSync = function (file, ...rest) { if (/checkpoint/i.test(String(file))) reads++; return originalRead.call(this, file, ...rest); };
    try {
      const result = await runDiscoveryFrontier({root: testRoot, runId: `run-v1-${hash(tag)}`, reuseIdentity: hash(`scale ${tag}`), requirements, queries, providers: {"fixture-local": providerFor()}});
      assert.ok(["completed", "terminal"].includes(result.status), result.status);
      assert.equal(result.queryLedger.length, count);
    } finally { fs.readFileSync = originalRead; }
    return reads;
  } finally { fs.rmSync(testRoot, {recursive: true, force: true}); }
}
const small = await checkpointReads(30, "small"), large = await checkpointReads(120, "large");
console.log(`checkpoint reads: 30 pages=${small}, 120 pages=${large}, ratio=${(large / Math.max(1, small)).toFixed(2)}`);
assert.ok(large / Math.max(1, small) < 6, `checkpoint reads must grow ~linearly (4x pages); got ${large}/${small}`);
// 2026-10-13 live profile: every rate-limit deferral walked all of the provider's queries and their finished page chains
// (deferFrontier cascade, 38% of P04 CPU). With periodic deferrals the reads must still grow ~linearly.
const limited = () => { let calls = 0; const thrown = new Set(); return {...provider, searchPage: async request => {
  calls++; const key = JSON.stringify(request?.query ?? request);
  if (calls % 10 === 5 && !thrown.has(key)) { thrown.add(key); throw Object.assign(new Error("fixture rate limit"), {code: "RATE_LIMIT", retryAfterMs: 1}); }
  return provider.searchPage(request); }}; };
const smallLimited = await checkpointReads(30, "small-limited", limited), largeLimited = await checkpointReads(120, "large-limited", limited);
console.log(`with deferrals: 30 pages=${smallLimited}, 120 pages=${largeLimited}, ratio=${(largeLimited / Math.max(1, smallLimited)).toFixed(2)}`);
assert.ok(largeLimited / Math.max(1, smallLimited) < 6, `deferral cascade reads must grow ~linearly; got ${largeLimited}/${smallLimited}`);
console.log("test_p04_frontier_scale: passed");
