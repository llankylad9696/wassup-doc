import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildQueryVariant, loadProviderContract, contractHash as canonicalContractHash, sha256} from "./lib/provider_contracts.mjs";
import {runDiscoveryFrontier} from "./p04_discovery.mjs";
import {providerPageReuseKey} from "./lib/provider_frontier.mjs";
import {providerNormalizerFingerprint} from "./lib/provider_clients.mjs";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const testRoot = fs.mkdtempSync(path.join(ROOT, "build", ".tmp-w289-frontier-"));
fs.mkdirSync(path.join(testRoot,"build/config"),{recursive:true});
for(const name of ["maintenance_policy.json","provider_registry.json"])fs.copyFileSync(path.join(ROOT,"build/config",name),path.join(testRoot,"build/config",name));
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const runId = `run-v1-${"a".repeat(64)}`;
const reuseIdentity = hash("W255 S12 reuse identity fixture");
const adapterFingerprint = hash("fixture adapter v1");
const corpusFingerprint = hash("fixture corpus v1");
const contract = loadProviderContract(ROOT, "fixture-local");

function candidate(id, queryVariantId = "fixture-query") {
  const h = hash(id);
  return {candidateV2: {
    schemaVersion: "2.0.0", candidateId: id, providerId: "fixture-local", providerItemId: id,
    mediaType: "image", sourceUrl: `https://example.test/${id}`, directUrl: `https://example.test/${id}.jpg`, thumbnailUrl: null,
    rights: {status: "UNKNOWN", license: null, statement: null, evidenceUri: null},
    technical: {mimeType: "image/jpeg", codec: null, bytes: null, width: null, height: null, durationMs: null, frameRate: null, colorSpace: null, audioChannels: null},
    relevance: {queryTerms: ["fixture"], matchedTerms: [], coverage: 0, score: 0, warning: true},
    contentHash: null, requestHash: h,
    fieldStates: {mediaType: "VALUE", sourceUrl: "VALUE", directUrl: "VALUE", thumbnailUrl: "ABSENT", rights: "UNKNOWN", mimeType: "VALUE", codec: "NOT_APPLICABLE", bytes: "UNKNOWN", width: "UNKNOWN", height: "UNKNOWN", durationMs: "NOT_APPLICABLE", frameRate: "NOT_APPLICABLE", colorSpace: "NOT_APPLICABLE", audioChannels: "NOT_APPLICABLE", contentHash: "ABSENT"},
    provenance: {contractHash: contractHash, requestHash: h, rawRecordHash: h, queryVariantId, retrievedAt: "2026-10-03T00:00:00.000Z"},
    transferRecipe: {providerId:"fixture-local",providerItemId:id,recordUri:`https://example.test/${id}`,adapterHash:adapterFingerprint,contractHash,sourceKind:"image",renditionPolicy:"selected",providerMetadata:{}},
  }};
}
const contractHash = hash(JSON.stringify(contract));

function query(requirementId) {
  return buildQueryVariant({contract, query: "fixture media", requirementId});
}

const provider = {
  adapterFingerprint,
  corpusFingerprint,
  searchPage: async (_providerId, _query, options) => {
    if (options.cursor === null) return {
      rawResponseHash: hash("raw-page-one"), page: {cursor: null, nextCursor: "page-two", rawResponseHash: hash("raw-page-one")},
      candidates: [candidate("candidate-a"), candidate("candidate-a")],
    };
    assert.equal(options.cursor, "page-two");
    return {
      rawResponseHash: hash("raw-page-two"), page: {cursor: "page-two", nextCursor: null, rawResponseHash: hash("raw-page-two")},
      candidates: [candidate("candidate-a"), candidate("candidate-b")],
    };
  },
};

try {
  const result = await runDiscoveryFrontier({
    root: testRoot,
    runId,
    checkpointStore: openCheckpointStore({root: testRoot, runId, stageId: "P04"}),
    reuseIdentity,
    requirements: [{requirementId: "requirement-1", purpose: "fixture"}],
    queries: [query("requirement-1")],
    providers: {"fixture-local": provider},
  });
  assert.equal(result.status, "completed");
  assert.equal(result.frontier.checkpointStore.batchWrites, true, "production supplied stores use a batching P04 view");
  // Reconstruct the pre-memo page identity from its frozen fixture inputs. Both pageKey and
  // input hashes must remain byte-identical so an existing checkpoint still reuses.
  const firstQuery = query("requirement-1"), expectedContractHash = canonicalContractHash(contract);
  const credentialFingerprint = sha256({providerId: "fixture-local", keys: [], values: {}});
  const expectedHashes = {requirement: `sha256:${sha256({requirementId: "requirement-1", purpose: "fixture"})}`,
    query: `sha256:${sha256(firstQuery.canonicalKey)}`, providerAdapter: `sha256:${adapterFingerprint}`,
    credential: `sha256:${credentialFingerprint}`, providerCorpus: `sha256:${sha256(corpusFingerprint)}`,
    s12Reuse: `sha256:${reuseIdentity}`, providerContract: `sha256:${expectedContractHash}`,
    normalizer: `sha256:${providerNormalizerFingerprint()}`,
    cursor: `sha256:${sha256(null)}`, filters: `sha256:${sha256(firstQuery.filters || {})}`};
  const expectedPageKey = providerPageReuseKey({requirementId: "requirement-1", providerId: "fixture-local", query: firstQuery.canonicalKey,
    filters: firstQuery.filters || {}, cursor: null, contractHash: expectedContractHash, credentialFingerprint, inputHashes: expectedHashes});
  assert.equal(result.queryLedger[0].pageKey, expectedPageKey, "page projection identity binds the normalizer");
  assert.equal(result.queryLedger.length, 2, "each cursor page is represented independently");
  assert.equal(result.candidateLedger.length, 3, "the repeated source on a later page preserves a distinct occurrence edge");
  assert.deepEqual(result.queryLedger.map(row => row.cursor), [null, "page-two"]);
  assert.notEqual(result.queryLedger[0].queryVariantId, result.queryLedger[1].queryVariantId, "query variant identity includes the cursor sent to the provider");
  assert.deepEqual(result.queryLedger.map(row => row.nextCursor), ["page-two", null]);
  assert.deepEqual(result.queryLedger[1].candidateIds, ["candidate-a", "candidate-b"], "page ledger preserves its full candidate ID set even when a candidate was seen earlier");
  assert.deepEqual(result.queryLedger.map(row => row.rawResponseHash), [hash("raw-page-one"), hash("raw-page-two")]);
  assert.deepEqual(result.candidateLedger.map(row => row.candidateIds[0]), ["candidate-a", "candidate-a", "candidate-b"]);
  assert.ok(result.queryLedger.every(row => validateSchema(row, JSON.parse(fs.readFileSync(path.join(ROOT, "build", "schemas", "QueryLedgerV2.schema.json"), "utf8"))).length === 0));
  assert.ok(result.candidateLedger.every(row => validateSchema(row, JSON.parse(fs.readFileSync(path.join(ROOT, "build", "schemas", "CandidateLedgerV2.schema.json"), "utf8"))).length === 0));
  assert.ok([...result.queryLedger, ...result.candidateLedger].every(row => !("accepted" in row) && !("allocation" in row) && !("selectedCandidateId" in row)), "frontier evidence has no acceptance/allocation side effects");

  let repeatedCalls = 0;
  const resumed = await runDiscoveryFrontier({
    root: testRoot,
    runId,
    reuseIdentity,
    requirements: [{requirementId: "requirement-1", purpose: "fixture"}],
    queries: [query("requirement-1")],
    providers: {"fixture-local": {...provider, searchPage: async (...args) => { repeatedCalls++; return provider.searchPage(...args); }}},
  });
  assert.equal(repeatedCalls, 0, "completed W255-compatible page and candidate checkpoints are reused");
  assert.equal(resumed.queryLedger.length, 2);
  assert.equal(resumed.candidateLedger.length, 3);

  const crossRunCalls=[];
  const nextRun=await runDiscoveryFrontier({root:testRoot,runId:`run-v1-${"c".repeat(64)}`,reuseIdentity,requirements:[{requirementId:"requirement-1",purpose:"fixture"}],queries:[query("requirement-1")],providers:{"fixture-local":{...provider,searchPage:async (id,text,options)=>{crossRunCalls.push(options.cursor);return provider.searchPage(id,text,options);}}}});
  assert.deepEqual(crossRunCalls,[],"a new run reuses both fresh provider pages");
  assert.equal(nextRun.queryLedger.length,2);
  let changedAdapterCalls=0;
  await runDiscoveryFrontier({root:testRoot,runId:`run-v1-${"d".repeat(64)}`,reuseIdentity,requirements:[{requirementId:"requirement-1",purpose:"fixture"}],queries:[query("requirement-1")],providers:{"fixture-local":{...provider,adapterFingerprint:hash("changed adapter"),searchPage:async (id,text,options)=>{changedAdapterCalls++;return provider.searchPage(id,text,options);}}}});
  assert.equal(changedAdapterCalls,2,"changed adapter contract invalidates both pages");
  let expiredCalls=0;
  await runDiscoveryFrontier({root:testRoot,runId:`run-v1-${"e".repeat(64)}`,reuseIdentity,requirements:[{requirementId:"requirement-1",purpose:"fixture"}],queries:[query("requirement-1")],providers:{"fixture-local":{...provider,searchPage:async (id,text,options)=>{expiredCalls++;return provider.searchPage(id,text,options);}}},now:()=>Date.now()+86_400_001});
  assert.equal(expiredCalls,2,"expired provider pages are queried again under the configured default TTL");
  // Live P04 2026-10-11: P03 requirement rows carry only opportunityId.
  const p03Shaped=await runDiscoveryFrontier({root:testRoot,runId:`run-v1-${"f".repeat(64)}`,reuseIdentity,requirements:[{opportunityId:"requirement-1",purpose:"fixture"}],queries:[query("requirement-1")],providers:{"fixture-local":provider}});
  assert.equal(p03Shaped.status,"completed","P03-shaped requirements (opportunityId only) open the frontier");

  let independentCalls = 0;
  const rateLimit = {
    adapterFingerprint,
    corpusFingerprint,
    searchPage: async (providerId, text, options) => {
      if (options.requirementId === "rate-limited") {
        const error = new Error("429 too many requests");
        error.status = 429;
        error.retryAfterMs = 60_000;
        throw error;
      }
      independentCalls++;
      return {rawResponseHash: hash("independent-page"), page: {cursor: null, nextCursor: null, rawResponseHash: hash("independent-page")}, candidates: [candidate("candidate-independent")]};
    },
  };
  const deferAt = Date.now();
  const deferredArgs = {
    root: testRoot,
    runId: `run-v1-${"b".repeat(64)}`,
    reuseIdentity,
    requirements: [{requirementId: "rate-limited"}, {requirementId: "independent"}],
    queries: [query("rate-limited"), query("independent")],
    providers: {"fixture-local": rateLimit},
    now: () => deferAt,
  };
  const deferred = await runDiscoveryFrontier(deferredArgs);
  assert.equal(independentCalls, 0, "a provider-wide rate limit defers remaining requests on that provider");
  assert.equal(deferred.status, "deferred");
  assert.equal(deferred.queryLedger.find(row => row.requirementId === "rate-limited").status, "deferred");
  assert.equal(deferred.queryLedger.find(row => row.requirementId === "rate-limited").errors[0].code, "RATE_LIMIT");
  assert.equal(deferred.queryLedger.find(row => row.requirementId === "rate-limited").rawResponseHash, null);
  assert.equal(deferred.queryLedger.find(row => row.requirementId === "independent").status, "deferred", "sibling request keeps its own deferred lineage");

  let retryCalls = 0;
  let retriedIndependentCalls = 0;
  const retryProvider = {
    adapterFingerprint,
    corpusFingerprint,
    searchPage: async (_providerId, _text, options) => {
      if (options.requirementId === "independent") retriedIndependentCalls++;
      retryCalls++;
      return {rawResponseHash: hash("after-cooldown"), page: {cursor: null, nextCursor: null, rawResponseHash: hash("after-cooldown")}, candidates: [candidate("candidate-rate-limited-recovered")]};
    },
  };
  const afterCooldown = await runDiscoveryFrontier({...deferredArgs, providers: {"fixture-local": retryProvider}, now: () => deferAt + 61_000});
  const recoveredRateLimit = afterCooldown.queryLedger.find(row => row.requirementId === "rate-limited");
  assert.equal(retryCalls, 2, "deferred provider pages resume only after their stored eligibility time");
  assert.equal(retriedIndependentCalls, 1, "provider-circuit recovery reopens the sibling page at its own lineage");
  assert.equal(recoveredRateLimit.status, "completed");
  assert.equal(recoveredRateLimit.errors[0].code, "RATE_LIMIT", "the successful retry retains typed cooldown evidence");
  // 2026-10-12: page identity re-admits a structured protected context against the frontier's channel, never the process cwd.
  const frontierSource = fs.readFileSync(new URL("./lib/provider_frontier.mjs", import.meta.url), "utf8");
  const pageVariantBody = frontierSource.slice(frontierSource.indexOf("function pageVariantId("), frontierSource.indexOf("/** Bind one provider response"));
  assert.match(pageVariantBody, /root: frontier\.root,\s*episodeId: frontier\.episodeId,/, "pageVariantId binds buildQueryVariant to the frontier root and episode");
  console.log("P04 FRONTIER PASS: page identity, cursor progression, raw hashes, candidate deduplication, W255-bound reuse, typed rate-limit defer, and no acceptance/allocation side effects");
} finally {
  fs.rmSync(testRoot, {recursive: true, force: true});
}
