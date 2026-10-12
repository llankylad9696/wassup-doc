import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildQueryVariant, contractHash, loadProviderContract} from "./lib/provider_contracts.mjs";
import {providerAdapterFingerprint} from "./lib/provider_clients.mjs";
import {resolvePProviderRequest} from "./lib/p_provider_requests.mjs";
import {runDiscoveryFrontier} from "./p04_discovery.mjs";
import {wireRequestKey} from "./lib/provider_frontier.mjs";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";
import {readSharedProviderPage, sharedProviderCacheKey, sweepSharedProviderCache, writeSharedProviderPage} from "./lib/shared_provider_cache.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const testRoot = fs.mkdtempSync(path.join(ROOT, "build", ".tmp-w529-speed-"));
const contract = loadProviderContract(ROOT, "fixture-local");
const adapterHash = providerAdapterFingerprint("fixture-local");
const runId = tag => `run-v1-${hash(tag)}`;
function candidate(id, variantId) {
  const h = hash(id);
  return {schemaVersion: "2.0.0", candidateId: `fixture-local:${id}`, providerId: "fixture-local", providerItemId: id,
    mediaType: "image", sourceUrl: `https://example.test/${id}`, directUrl: `https://example.test/${id}.jpg`, thumbnailUrl: null,
    rights: {status: "KNOWN", license: "cc0", statement: "fixture", evidenceUri: null},
    technical: {mimeType: "image/jpeg", codec: null, bytes: 1024, width: 640, height: 480, durationMs: null, frameRate: null, colorSpace: null, audioChannels: null},
    relevance: {queryTerms: ["fixture"], matchedTerms: ["fixture"], coverage: 1, score: 100, warning: false},
    contentHash: null, requestHash: h,
    fieldStates: {mediaType: "VALUE", sourceUrl: "VALUE", directUrl: "VALUE", thumbnailUrl: "ABSENT", rights: "VALUE", mimeType: "VALUE", codec: "NOT_APPLICABLE", bytes: "VALUE", width: "VALUE", height: "VALUE", durationMs: "NOT_APPLICABLE", frameRate: "NOT_APPLICABLE", colorSpace: "NOT_APPLICABLE", audioChannels: "NOT_APPLICABLE", contentHash: "ABSENT"},
    provenance: {contractHash: contractHash(contract), requestHash: h, rawRecordHash: h, queryVariantId: variantId, retrievedAt: "2026-10-12T00:00:00.000Z"},
    transferRecipe: {providerId: "fixture-local", providerItemId: id, recordUri: `https://example.test/${id}`, adapterHash, contractHash: contractHash(contract), sourceKind: "image", renditionPolicy: "selected", providerMetadata: {}}};
}
const req = id => ({requirementId: id, mediaType: "image", purpose: "fixture"});
const resolved = (id, query) => {
  const variant = buildQueryVariant({contract, requirementId: id, query, filters: {mediaType: "image"}});
  return {queryVariant: variant, resolvedRequest: resolvePProviderRequest({root: ROOT, requirement: req(id), variant, contract, profile: {globalLimits: {perRequestResults: 8}}})};
};
const response = variantId => ({rawResponseHash: hash("fixture-response"), page: {nextCursor: "unneeded-second-page", rawResponseHash: hash("fixture-response")}, candidates: [candidate("one", variantId), candidate("two", variantId)]});
try {
  fs.mkdirSync(path.join(testRoot, "build/config"), {recursive: true});
  for (const name of ["maintenance_policy.json", "provider_registry.json", "provider_contracts.json"])
    fs.copyFileSync(path.join(ROOT, "build/config", name), path.join(testRoot, "build/config", name));
  const registryFile = path.join(testRoot, "build/config/provider_registry.json");
  const registry = JSON.parse(fs.readFileSync(registryFile, "utf8"));
  const fixture = registry.providers.find(row => row.id === "fixture-local");
  fixture.maxConcurrentRequests = 2;
  fixture.concurrencyDocsUrl = "https://example.test/fixture-concurrency-contract";
  fs.writeFileSync(registryFile, JSON.stringify(registry));
  const sharedCacheDir = path.join(testRoot, "shared-cache");

  const same = [resolved("a", "same fixture"), resolved("b", "same fixture"), resolved("c", "same fixture")];
  assert.equal(new Set(same.map(row => row.resolvedRequest.requestKey)).size, 1);
  let calls = 0;
  const provider = {adapterFingerprint: adapterHash, corpusFingerprint: null, searchPage: async () => {calls++; return response(same[0].queryVariant.variantId);}};
  const baseStore = openCheckpointStore({root: testRoot, runId: runId("fanout")});
  const pageWrites = new Map();
  const store = {...baseStore, writeCheckpoint: (id, record) => {
    if (record.pageKey) pageWrites.set(record.pageKey, (pageWrites.get(record.pageKey) || 0) + 1);
    return baseStore.writeCheckpoint(id, record);
  }};
  const first = await runDiscoveryFrontier({root: testRoot, sharedCacheDir, checkpointStore: store, runId: runId("fanout"), reuseIdentity: hash("reuse"), requirements: same.map((_, i) => req("abc"[i])), queries: same, providers: {"fixture-local": provider}, pagesPerQuery: 1});
  assert.equal(calls, 1, "exact wire queries dispatch once");
  assert.equal(first.queryLedger.length, 3, "each requirement has a page occurrence");
  assert.equal(first.candidateLedger.length, 6, "each requirement has both candidate edges");
  assert.equal(first.candidateRecords.length, 2, "shared bytes retain one provider record per candidate");
  assert.equal(new Set(first.candidateLedger.map(row => row.edgeKey)).size, 6);
  assert.equal(new Set(first.queryLedger.map(row => row.queryVariantId)).size, 3);
  assert.equal(first.queryLedger.every(row => row.nextCursor === "unneeded-second-page"), true);
  assert.ok([...pageWrites.values()].every(count => count === 2), "each page has one response write and one completed batch write");
  assert.ok(fs.existsSync(sharedCacheDir), "shared cache directory was created");
  assert.equal(fs.readdirSync(sharedCacheDir).filter(name => name.endsWith(".json")).length, 1, "one exact wire request has one cache entry");
  const sharedDoc = JSON.parse(fs.readFileSync(path.join(sharedCacheDir, fs.readdirSync(sharedCacheDir).find(name => name.endsWith(".json"))), "utf8"));
  assert.ok(readSharedProviderPage({root: testRoot, cacheDir: sharedCacheDir, identity: sharedDoc.identity, ttlMs: 86_400_000, maxBytes: 1_000_000}), "saved shared cache round trips");

  const other = resolved("other", "same fixture");
  const secondChannel = path.join(testRoot, "channel-b");
  fs.mkdirSync(path.join(secondChannel, "build/config"), {recursive: true});
  for (const name of ["maintenance_policy.json", "provider_registry.json", "provider_contracts.json"])
    fs.copyFileSync(path.join(testRoot, "build/config", name), path.join(secondChannel, "build/config", name));
  let sharedCalls = 0;
  const reused = await runDiscoveryFrontier({root: secondChannel, sharedCacheDir, runId: runId("cross-episode"), reuseIdentity: hash("reuse-other"), requirements: [req("other")], queries: [other], providers: {"fixture-local": {...provider, searchPage: async () => {sharedCalls++; return response(other.queryVariant.variantId);}}}, pagesPerQuery: 1});
  assert.equal(sharedCalls, 0, "another channel/requirement/run reuses the shared cache");
  assert.equal(reused.candidateLedger.length, 2);
  assert.equal(reused.candidateRecords[0].provenance.queryVariantId, other.queryVariant.variantId, "cached records bind to the current query variant");
  const nearRequirements = ["near-a", "near-b"].map((id, i) => ({...req(id), queryContext: {subject: i ? "alternate editorial context" : "original editorial context"}}));
  const nearQueries = nearRequirements.map(requirement => {
    const variant = buildQueryVariant({contract, requirementId: requirement.requirementId, query: "near duplicate fixture", filters: {mediaType: "image"}});
    return {queryVariant: variant, resolvedRequest: resolvePProviderRequest({root: ROOT, requirement, variant, contract, profile: {globalLimits: {perRequestResults: 8}}})};
  });
  assert.notEqual(nearQueries[0].resolvedRequest.requestKey, nearQueries[1].resolvedRequest.requestKey, "advisory context differs");
  assert.equal(wireRequestKey({...nearQueries[0].queryVariant, resolvedRequest: nearQueries[0].resolvedRequest}), wireRequestKey({...nearQueries[1].queryVariant, resolvedRequest: nearQueries[1].resolvedRequest}));
  let nearCalls = 0;
  const near = await runDiscoveryFrontier({root: testRoot, sharedCacheDir, runId: runId("near"), reuseIdentity: hash("near"), requirements: nearRequirements,
    queries: nearQueries, providers: {"fixture-local": {...provider, searchPage: async () => {nearCalls++; return response(nearQueries[0].queryVariant.variantId);}}}, pagesPerQuery: 1});
  assert.equal(nearCalls, 1, "advisory context differences with identical wire bytes share transport");
  assert.equal(new Set(near.queryLedger.map(row => row.requestKey)).size, 2, "each occurrence keeps its full request identity");
  const policyFile = path.join(testRoot, "build/config/maintenance_policy.json");
  const policy = JSON.parse(fs.readFileSync(policyFile, "utf8"));
  policy.domains.providerSearchCache.sharedRepositoryCache.metadataOnly = false;
  fs.writeFileSync(policyFile, JSON.stringify(policy));
  const uncached = resolved("policy-disabled", "same fixture");
  let uncachedCalls = 0;
  await runDiscoveryFrontier({root: testRoot, sharedCacheDir, runId: runId("policy-disabled"), reuseIdentity: hash("policy-disabled"), requirements: [req("policy-disabled")], queries: [uncached],
    providers: {"fixture-local": {...provider, searchPage: async () => {uncachedCalls++; return response(uncached.queryVariant.variantId);}}}, pagesPerQuery: 1});
  assert.equal(uncachedCalls, 1, "a malformed shared-cache policy bypasses shared reuse");

  const twoPage = [resolved("page-a", "two page fixture"), resolved("page-b", "two page fixture")];
  let pageCalls = 0;
  const pages = await runDiscoveryFrontier({root: testRoot, sharedCacheDir, runId: runId("two-page"), reuseIdentity: hash("two-page"),
    requirements: [req("page-a"), req("page-b")], queries: twoPage,
    providers: {"fixture-local": {...provider, searchPage: async (_id, _query, options) => {
      pageCalls++;
      const second = options.cursor === "p2", rawResponseHash = hash(second ? "second-page" : "first-page");
      return {rawResponseHash, page: {nextCursor: second ? null : "p2", rawResponseHash}, candidates: [candidate(second ? "second" : "first", twoPage[0].queryVariant.variantId)]};
    }}}});
  assert.equal(pageCalls, 2, `each cursor makes one wire request across requirement aliases: ${JSON.stringify(pages.queryLedger.map(row => [row.cursor, row.status, row.nextCursor, row.errors]))}`);
  assert.equal(pages.queryLedger.length, 4);

  const distinct = Array.from({length: 7}, (_, i) => resolved(`parallel-${i}`, `fixture distinct ${i}`));
  let active = 0, peak = 0, parallelCalls = 0;
  const parallel = await runDiscoveryFrontier({root: testRoot, sharedCacheDir, runId: runId("concurrency"), reuseIdentity: hash("concurrency"), requirements: distinct.map((_, i) => req(`parallel-${i}`)), queries: distinct,
    providers: {"fixture-local": {...provider, searchPage: async (_id, _query, options) => {active++; peak = Math.max(peak, active); parallelCalls++; await new Promise(resolve => setTimeout(resolve, 15)); active--; return response(distinct.find(row => row.queryVariant.requirementId === options.requirementId).queryVariant.variantId);}}}, pagesPerQuery: 1});
  assert.equal(parallelCalls, 7);
  assert.equal(peak, 2, "provider dispatch never exceeds its documented limit");
  assert.equal(parallel.queryLedger.every(row => row.status === "completed"), true);

  const circuitQueries = Array.from({length: 3}, (_, i) => resolved(`circuit-${i}`, `fixture circuit ${i}`));
  let circuitCalls = 0;
  const circuit = await runDiscoveryFrontier({root: testRoot, sharedCacheDir, runId: runId("circuit"), reuseIdentity: hash("circuit"),
    requirements: circuitQueries.map((_, i) => req(`circuit-${i}`)), queries: circuitQueries, pagesPerQuery: 1,
    providers: {"fixture-local": {...provider, searchPage: async (_id, _query, options) => {
      circuitCalls++;
      if (options.requirementId === "circuit-0") {
        await new Promise(resolve => setTimeout(resolve, 3));
        const error = new Error("rate limited"); error.status = 429; error.retryAfterMs = 60_000; throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 15));
      return response(circuitQueries.find(row => row.queryVariant.requirementId === options.requirementId).queryVariant.variantId);
    }}}});
  assert.equal(circuitCalls, 2, "cooldown stops new requests after already admitted work settles");
  assert.equal(circuit.queryLedger.some(row => row.status === "deferred"), true);

  const identity = {providerId: "fixture-local", contractHash: hash("contract"), requestKey: `request-v1-${hash("wire")}`, cursor: null,
    adapterHash: hash("adapter"), credentialHash: hash("credential"), corpusHash: hash("corpus")};
  const isolated = path.join(testRoot, "isolated-cache");
  const options = {root: testRoot, cacheDir: isolated, identity, response: {candidates: [], rawResponseHash: hash("raw")}, ttlMs: 1000, maxBytes: 10000, now: 1000};
  assert.equal(writeSharedProviderPage(options), true);
  assert.ok(readSharedProviderPage({...options, ttlMs: 1000, now: 2000}));
  assert.equal(readSharedProviderPage({...options, ttlMs: 1000, now: 2001}), null, "TTL expires exactly");
  assert.equal(readSharedProviderPage({...options, identity: {...identity, contractHash: hash("changed")}, ttlMs: 1000}), null, "contract drift misses");
  assert.equal(readSharedProviderPage({...options, identity: {...identity, credentialHash: hash("changed")}, ttlMs: 1000}), null, "credential drift misses");
  const file = path.join(isolated, `${sharedProviderCacheKey(identity)}.json`);
  const damaged = JSON.parse(fs.readFileSync(file, "utf8")); damaged.response.candidates.push({candidateId: "tampered"});
  fs.writeFileSync(file, JSON.stringify(damaged));
  assert.equal(readSharedProviderPage({...options, ttlMs: 1000, now: 1500}), null, "tampered bytes fail closed");
  fs.utimesSync(file, new Date(1000), new Date(1000));
  assert.equal(sweepSharedProviderCache({root: testRoot, cacheDir: isolated, now: 2001, maxAgeMs: 5000}).deleted, 1, "maintenance uses the entry's class TTL");
  console.log("W529 P04 SPEED PASS: exact fanout, one-page stop, bounded concurrency, shared identity/TTL/fail-closed");
} finally {
  if (!path.resolve(testRoot).startsWith(`${path.resolve(ROOT, "build")}${path.sep}`)) throw new Error("test cleanup escaped workspace");
  fs.rmSync(testRoot, {recursive: true, force: true});
}
