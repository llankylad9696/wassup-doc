import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {fileURLToPath} from "node:url";
import {Worker} from "node:worker_threads";
import {buildQueryVariant, loadProviderContract} from "./lib/provider_contracts.mjs";
import {runDiscoveryFrontier} from "./p04_discovery.mjs";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";
import {collectSettledFrontierPages, getPageCheckpoint, queryPageKey, recordEvidenceRows} from "./lib/provider_frontier.mjs";

// EP001 P04 2026-10-12: nextPageWork re-read and re-validated every finished page from the first query on each lookup (O(n^2));
// P04 stalled at ~350 pages after 2 h. Checkpoint reads must grow linearly with the number of query pages.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const contract = loadProviderContract(ROOT, "fixture-local");
const originalRead = fs.readFileSync;
const provider = {
  adapterFingerprint: hash("fixture adapter v1"), corpusFingerprint: hash("fixture corpus v1"),
  searchPage: async () => ({rawResponseHash: hash("raw"), page: {cursor: null, nextCursor: null, rawResponseHash: hash("raw")}, candidates: []}),
};
async function checkpointReads(count, tag, providerFor = () => provider) {
  const testRoot = fs.mkdtempSync(path.join(ROOT, "build", `.tmp-p04-scale-${tag}-`));
  try {
    fs.mkdirSync(path.join(testRoot, "build/config"), {recursive: true});
    for (const name of ["maintenance_policy.json", "provider_registry.json"]) fs.copyFileSync(path.join(ROOT, "build/config", name), path.join(testRoot, "build/config", name));
    const requirements = Array.from({length: count}, (_, i) => ({requirementId: `requirement-${i}`, purpose: "fixture"}));
    const queries = requirements.map(row => buildQueryVariant({contract, query: `fixture media ${row.requirementId}`, requirementId: row.requirementId}));
    const runId = `run-v1-${hash(tag)}`;
    const baseStore = openCheckpointStore({root: testRoot, runId, stageId: "P04", batchWrites: true});
    const readCalls = [];
    const countingStore = {...baseStore, readCheckpoint(workUnitId) {
      const value = baseStore.readCheckpoint(workUnitId);
      readCalls.push({workUnitId, value});
      return value;
    }};
    let checkpointFileReads = 0;
    fs.readFileSync = function (file, ...rest) { if (/checkpoint/i.test(String(file))) checkpointFileReads++; return originalRead.call(this, file, ...rest); };
    const started = process.hrtime.bigint();
    let result, wallMs;
    try {
      result = await runDiscoveryFrontier({root: testRoot, runId, reuseIdentity: hash(`scale ${tag}`), requirements, queries, providers: {"fixture-local": providerFor()}, checkpointStore: countingStore});
      wallMs = Number(process.hrtime.bigint() - started) / 1e6;
    } finally { fs.readFileSync = originalRead; }
    assert.ok(["completed", "terminal"].includes(result.status), result.status);
    assert.equal(result.queryLedger.length, count);
    const dispatchAndProductionAssemblyReads = readCalls.length;
    readCalls.length = 0;
    const settled = collectSettledFrontierPages(result.frontier);
    const assemblyReads = [...readCalls];
    const pageReads = assemblyReads.filter(row => row.value?.pageEntry);
    assert.equal(pageReads.length, count, `the one-walk post-dispatch assembly must read one primary page checkpoint per page (${tag})`);
    assert.ok(pageReads.every(row => row.workUnitId === row.value.workUnitId), `post-dispatch page reads must be primary identities (${tag})`);
    assert.equal(assemblyReads.length, count * 2, `the fixture has one admission lookup and one page read per query, without legacy fallback (${tag})`);
    assert.equal(settled.queryRows.length, count);
    return {checkpointFileReads, dispatchAndProductionAssemblyReads, assemblyReadCheckpointCalls: assemblyReads.length, assemblyPageReads: pageReads.length, wallMs};
  } finally { fs.rmSync(testRoot, {recursive: true, force: true}); }
}
const small = await checkpointReads(30, "small"), large = await checkpointReads(120, "large");
console.log(`checkpoint file reads: 30 pages=${small.checkpointFileReads}, 120 pages=${large.checkpointFileReads}, ratio=${(large.checkpointFileReads / Math.max(1, small.checkpointFileReads)).toFixed(2)}`);
assert.ok(large.checkpointFileReads / Math.max(1, small.checkpointFileReads) < 6, `checkpoint file reads must grow ~linearly (4x pages); got ${large.checkpointFileReads}/${small.checkpointFileReads}`);
// 2026-10-13 live profile: every rate-limit deferral walked all of the provider's queries and their finished page chains
// (deferFrontier cascade, 38% of P04 CPU). With periodic deferrals the reads must still grow ~linearly.
const limited = () => { let calls = 0; const thrown = new Set(); return {...provider, searchPage: async request => {
  calls++; const key = JSON.stringify(request?.query ?? request);
  if (calls % 10 === 5 && !thrown.has(key)) { thrown.add(key); throw Object.assign(new Error("fixture rate limit"), {code: "RATE_LIMIT", retryAfterMs: 1}); }
  return provider.searchPage(request); }}; };
const smallLimited = await checkpointReads(30, "small-limited", limited), largeLimited = await checkpointReads(120, "large-limited", limited);
console.log(`with deferrals: 30 pages=${smallLimited.checkpointFileReads}, 120 pages=${largeLimited.checkpointFileReads}, ratio=${(largeLimited.checkpointFileReads / Math.max(1, smallLimited.checkpointFileReads)).toFixed(2)}`);
assert.ok(largeLimited.checkpointFileReads / Math.max(1, smallLimited.checkpointFileReads) < 6, `deferral cascade reads must grow ~linearly; got ${largeLimited.checkpointFileReads}/${smallLimited.checkpointFileReads}`);
const benchmark = [];
for (let run = 0; run < 3; run++) benchmark.push(await checkpointReads(120, `benchmark-${run}`));
const sortedBenchmark = benchmark.map(row => row.wallMs).sort((a, b) => a - b);
console.log(`P04 120-page fixture median runDiscoveryFrontier wallMs=${sortedBenchmark[1].toFixed(2)} samples=${benchmark.map(row => row.wallMs.toFixed(2)).join(",")} postDispatchReadCheckpointCalls=${benchmark.map(row => row.assemblyReadCheckpointCalls).join(",")} pageReads=${benchmark.map(row => row.assemblyPageReads).join(",")}`);

// Capture the pre-refactor three-walk values from this fixture run, rather than freezing hand-written expected rows.
function legacyAssembly(frontier) {
  const queryRows = [];
  for (const query of frontier.queries) {
    let cursor = query.cursor ?? null;
    const visited = new Set();
    for (;;) {
      const key = cursor === null ? "null" : typeof cursor + ":" + String(cursor);
      if (visited.has(key)) break;
      visited.add(key);
      const page = getPageCheckpoint(frontier, query, cursor);
      if (!page.checkpoint?.pageEntry) break;
      queryRows.push({...page.checkpoint.pageEntry, query: query.resolvedRequest?.nativeQuery?.query ?? query.query, queryKind: query.queryKind});
      if (["terminal", "deferred"].includes(page.checkpoint.status) || page.checkpoint.pageEntry.nextCursor === null) break;
      cursor = page.checkpoint.pageEntry.nextCursor;
    }
  }
  const candidateRows = [];
  for (const query of frontier.queries) {
    let cursor = query.cursor ?? null;
    const visited = new Set();
    for (;;) {
      const key = cursor === null ? "null" : typeof cursor + ":" + String(cursor);
      if (visited.has(key)) break;
      visited.add(key);
      const page = getPageCheckpoint(frontier, query, cursor);
      candidateRows.push(...(page.checkpoint?.candidateRows || []));
      if (!page.checkpoint?.pageEntry || ["terminal", "deferred"].includes(page.checkpoint.status) || page.checkpoint.pageEntry.nextCursor === null) break;
      cursor = page.checkpoint.pageEntry.nextCursor;
    }
  }
  const candidateRecords = [], recordEvidence = [], seenCandidates = new Set();
  for (const query of frontier.queries) {
    let cursor = query.cursor ?? null;
    const visited = new Set();
    for (;;) {
      const key = cursor === null ? "null" : typeof cursor + ":" + String(cursor);
      if (visited.has(key)) break;
      visited.add(key);
      const page = getPageCheckpoint(frontier, query, cursor);
      const fresh = [];
      for (const record of page.checkpoint?.pageResponse?.candidates || []) {
        const identity = JSON.stringify([record.providerId, record.candidateId]);
        if (!seenCandidates.has(identity)) { seenCandidates.add(identity); candidateRecords.push(record); fresh.push(record); }
      }
      let inputs = page.checkpoint?.pageResponse?.normalizerInputs || null;
      if (!inputs && typeof page.checkpoint?.pageResponse?.normalizerInputsGzip === "string") {
        try { inputs = JSON.parse(zlib.gunzipSync(Buffer.from(page.checkpoint.pageResponse.normalizerInputsGzip, "base64")).toString("utf8")); }
        catch { inputs = null; }
      }
      if (fresh.length) recordEvidence.push(...recordEvidenceRows(fresh, inputs));
      if (!page.checkpoint?.pageEntry || ["terminal", "deferred"].includes(page.checkpoint.status) || page.checkpoint.pageEntry.nextCursor === null) break;
      cursor = page.checkpoint.pageEntry.nextCursor;
    }
  }
  return {queryRows, candidateRows, candidateRecords, recordEvidence};
}

async function assertAssemblyParity() {
  const testRoot = fs.mkdtempSync(path.join(ROOT, "build", ".tmp-p04-parity-"));
  try {
    fs.mkdirSync(path.join(testRoot, "build/config"), {recursive: true});
    for (const name of ["maintenance_policy.json", "provider_registry.json"]) fs.copyFileSync(path.join(ROOT, "build/config", name), path.join(testRoot, "build/config", name));
    const requirements = Array.from({length: 2}, (_, i) => ({requirementId: "requirement-" + i, purpose: "fixture"}));
    const queries = requirements.map(row => buildQueryVariant({contract, query: "fixture media " + row.requirementId, requirementId: row.requirementId}));
    const rawRecord = id => ({providerItemId: id, recordUrl: "https://example.test/records/" + id, directUrl: "https://example.test/media/" + id + ".jpg", mediaType: "image", mimeType: "image/jpeg", title: "Fixture title " + id, date: "1976-01-01", fetchedAt: "2026-10-26T00:00:00.000Z"});
    const parityProvider = {...provider, searchPage: async request => {
      const requirementId = String(request.query).match(/requirement-\d+/)?.[0];
      assert.ok(requirementId, "fixture query carries its requirement identity");
      const secondPage = request.cursor === "page-two";
      const ids = secondPage ? ["shared", "second-" + requirementId] : ["shared", "first-" + requirementId];
      const candidates = ids.map(suffix => rawRecord(suffix === "shared" ? suffix : requirementId + "-" + suffix));
      const rawResponseHash = hash(requirementId + ":" + (request.cursor ?? "first"));
      return {rawResponseHash, page: {cursor: request.cursor ?? null, nextCursor: secondPage ? null : "page-two", rawResponseHash}, candidates};
    }};
    const runId = "run-v1-" + hash("W773 parity fixture");
    const result = await runDiscoveryFrontier({root: testRoot, runId, reuseIdentity: hash("W773 parity reuse"), requirements, queries, providers: {"fixture-local": parityProvider}, now: () => 1760000000000});
    const expected = legacyAssembly(result.frontier);
    assert.deepEqual(result.queryLedger, expected.queryRows, "query ledger matches the three-walk W772 fixture output");
    assert.deepEqual(result.candidateLedger, expected.candidateRows, "candidate ledger matches the three-walk W772 fixture output");
    assert.deepEqual(result.candidateRecords, expected.candidateRecords, "candidate records match the three-walk W772 fixture output");
    assert.deepEqual(result.recordEvidence, expected.recordEvidence, "record evidence matches the three-walk W772 fixture output");
    assert.ok(result.candidateRecords.length > 0 && result.recordEvidence.length > 0, "parity fixture exercises candidate records and W707 date/title evidence");
    console.log("P04 one-walk parity: " + result.queryLedger.length + " query pages, " + result.candidateLedger.length + " candidate rows, " + result.candidateRecords.length + " deduplicated records, " + result.recordEvidence.length + " evidence rows");
  } finally { fs.rmSync(testRoot, {recursive: true, force: true}); }
}
await assertAssemblyParity();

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
