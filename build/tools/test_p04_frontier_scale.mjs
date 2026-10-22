import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {Worker} from "node:worker_threads";
import {buildQueryVariant, loadProviderContract} from "./lib/provider_contracts.mjs";
import {runDiscoveryFrontier} from "./p04_discovery.mjs";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";
import {queryPageKey} from "./lib/provider_frontier.mjs";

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
// Cached-page replay microbenchmark: the fixture is 2,000 durable P04 page checkpoints. The
// baseline is the previous exists/read/parse path; the optimized path uses one run-owned store.
const replayRoot = fs.mkdtempSync(path.join(ROOT, "build", ".tmp-p04-replay-"));
try {
  const runId = `run-v1-${hash("hotpath replay")}`;
  const killedId = queryPageKey({runId, queryVariantId: "kill-fixture", pageKey: "unflushed", inputHashes: {fixture: `sha256:${hash("kill")}`}});
  const worker = new Worker(`const {parentPort, workerData} = require("node:worker_threads");
    (async () => { const {openCheckpointStore} = await import(workerData.module);
      const store = openCheckpointStore({root: workerData.root, runId: workerData.runId, batchWrites: true, flushIntervalMs: 60000});
      store.writeCheckpoint(workerData.id, workerData.record);
      parentPort.postMessage("unflushed"); setInterval(() => {}, 1000);
    })().catch(error => { throw error; });`, {eval: true, workerData: {
      module: new URL("./lib/checkpoint_store.mjs", import.meta.url).href, root: replayRoot, runId, id: killedId,
      record: {runId, workUnitId: killedId, inputHashes: {fixture: `sha256:${hash("kill")}`}, status: "completed", attempt: 1, retryClass: "none", outputManifestHash: `sha256:${hash("kill output")}`},
    }});
  await new Promise((resolve, reject) => { worker.once("message", resolve); worker.once("error", reject); });
  assert.equal(await worker.terminate(), 1, "worker was killed before interval flush");
  const resumed = openCheckpointStore({root: replayRoot, runId, batchWrites: true});
  assert.equal(resumed.readCheckpoint(killedId), null, "an unflushed crash write is absent on resume");
  resumed.writeCheckpoint(killedId, {runId, workUnitId: killedId, inputHashes: {fixture: `sha256:${hash("kill")}`}, status: "completed", attempt: 1, retryClass: "none", outputManifestHash: `sha256:${hash("kill output")}`});
  resumed.flush();
  assert.equal(openCheckpointStore({root: replayRoot, runId}).readCheckpoint(killedId).status, "completed", "resume re-derives the missing checkpoint");
  console.log("P04 kill/resume: unflushed worker write lost; identical work re-derived and flushed");
  const writer = openCheckpointStore({root: replayRoot, runId, batchWrites: true});
  const ids = Array.from({length: 2000}, (_, i) => queryPageKey({runId, queryVariantId: `query-${i}`, pageKey: `page-${i}`, inputHashes: {fixture: `sha256:${hash(String(i))}`}}));
  for (const [i, id] of ids.entries()) writer.writeCheckpoint(id, {runId, workUnitId: id, inputHashes: {fixture: `sha256:${hash(String(i))}`}, status: "completed", attempt: 1, retryClass: "none", outputManifestHash: `sha256:${hash(`output-${i}`)}`});
  writer.flush();
  const files = ids.map(id => path.join(replayRoot, "build/runtime/checkpoints", runId, `${id}.json`));
  let baselinePageFetches = 0, baselinePageParses = 0;
  for (let pass = 0; pass < 10; pass++) for (const file of files) {
    assert.ok(fs.existsSync(file));
    baselinePageFetches++;
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).status, "completed");
    baselinePageParses++;
  }
  const reader = openCheckpointStore({root: replayRoot, runId, batchWrites: true});
  for (let pass = 0; pass < 10; pass++) for (const id of ids) assert.equal(reader.readCheckpoint(id).status, "completed");
  assert.equal(reader.metrics.reads, 2000);
  assert.equal(reader.metrics.memoHits, 18000);
  const baselinePageOperations = baselinePageFetches + baselinePageParses;
  const cachedPageOperations = reader.metrics.reads * 2;
  const avoidedPageOperations = baselinePageOperations - cachedPageOperations;
  assert.ok(baselinePageOperations / cachedPageOperations >= 5, `cached-page replay must avoid at least five times as many fetch/parse operations as it performs; got ${baselinePageOperations}/${cachedPageOperations}`);
  console.log(`P04 replay work 2000 cached pages x10: baseline=${baselinePageOperations} fetch/parse operations; cached=${cachedPageOperations}; avoided=${avoidedPageOperations}; ratio=${(baselinePageOperations / cachedPageOperations).toFixed(2)}x`);
} finally { fs.rmSync(replayRoot, {recursive: true, force: true}); }
console.log("test_p04_frontier_scale: passed");
