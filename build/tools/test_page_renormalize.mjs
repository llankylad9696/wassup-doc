import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildQueryVariant, contractHash, loadProviderContract} from "./lib/provider_contracts.mjs";
import {pProviderRequestKey} from "./lib/p_provider_requests.mjs";
import {normalizeCandidateV2} from "./lib/candidate_normalizer.mjs";
import {getPageCheckpointCore, openProviderFrontier, preW561PageIdentity, runDiscoveryFrontier} from "./lib/provider_frontier.mjs";
import {providerAdapterFingerprint, preW561ProviderAdapterFingerprint} from "./lib/provider_clients.mjs";
import zlib from "node:zlib";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const testRoot = makeTestTempDir("page-renormalize-");
const sharedCacheDir = path.join(testRoot, "shared-provider-cache");
fs.mkdirSync(path.join(testRoot, "build/config"), {recursive: true});
for (const name of ["maintenance_policy.json", "provider_registry.json", "provider_contracts.json"])
  fs.copyFileSync(path.join(root, "build/config", name), path.join(testRoot, "build/config", name));
const hash = text => crypto.createHash("sha256").update(text).digest("hex");
const stable = value => Array.isArray(value) ? `[${value.map(stable).join(",")}]`
  : value && typeof value === "object" ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`
    : JSON.stringify(value);
const hashStable = value => hash(stable(value));
const contract = loadProviderContract(root, "fixture-local");
const query = buildQueryVariant({contract, query: "fixture image", requirementId: "visual-one"});
const raw = {providerItemId: "image-one", mediaType: "image", sourceUrl: "https://example.test/image-one",
  directUrl: "https://example.test/image-one.jpg", mimeType: "image/jpeg", rightsEvidence: "public domain",
  fetchedAt: "2026-10-14T00:00:00.000Z"};
const normalized = normalizeCandidateV2({providerId: "fixture-local", raw, contract,
  requestContext: {query: query.query, queryVariant: query, queryVariantId: query.variantId,
    retrievedAt: raw.fetchedAt, adapterHash: hash("adapter-one")}});
const oldProjection = structuredClone(normalized);
oldProjection.transferRecipe.providerMetadata = {};
const runId = `run-v1-${"d".repeat(64)}`;
let calls = 0;
const execute = (normalizerFingerprint, adapterFingerprint, activeRunId = runId) => {
  const resolvedRequest = {providerId: "fixture-local", adapterHash: adapterFingerprint,
    normalizerHash: normalizerFingerprint, contractHash: contractHash(contract), corpusHash: hash("fixed-corpus"),
    query: query.query, queryKind: query.queryKind, operation: "fixture-manifest", endpoint: "fixture-manifest",
    nativeQuery: {query: query.query, endpoint: "fixture-manifest", params: {}}, filters: {}, mediaType: "image", limit: 10, cursor: null};
  resolvedRequest.requestKey = pProviderRequestKey(resolvedRequest);
  return runDiscoveryFrontier({
  root: testRoot, runId: activeRunId, reuseIdentity: hash("stable-page-semantics"), normalizerFingerprint,
  sharedCacheDir,
  requirements: [{requirementId: "visual-one"}], queries: [{queryVariant: query, resolvedRequest}],
  providers: {"fixture-local": {adapterFingerprint, corpusFingerprint: hash("fixed-corpus"),
    searchPage: async () => { calls++; return {rawResponseHash: hash("provider-response"),
      page: {cursor: null, nextCursor: null, rawResponseHash: hash("provider-response")},
      candidates: [{...raw, candidateV2: oldProjection}]}; }}},
  });
};

try {
  const first = await execute(hash("normalizer-one"), hash("adapter-one"));
  assert.equal(calls, 1);
  const localPageFiles = fs.readdirSync(path.join(testRoot, "build/runtime/provider_pages"));
  assert.equal(localPageFiles.length, 1, "the fetch-keyed local page cache is written");
  assert.equal(first.candidateRecords[0].transferRecipe.providerMetadata.rightsMetadata, undefined);
  const replay = await execute(hash("normalizer-two"), hash("adapter-one"));
  assert.equal(calls, 1, "normalizer change reuses saved provider metadata without a provider call");
  assert.notEqual(replay.queryLedger[0].pageKey, first.queryLedger[0].pageKey);
  assert.deepEqual(replay.candidateRecords[0].rights, normalized.rights);
  assert.deepEqual(replay.candidateRecords[0].transferRecipe.providerMetadata.rightsMetadata,
    normalized.transferRecipe.providerMetadata.rightsMetadata, "new normalizer fields are projected from saved input");
  assert.equal(replay.projectionReuse.hits, 1);
  assert.equal(replay.projectionReuse.events[0].reason, "saved-normalizer-input");
  const savedPages = fs.readdirSync(path.join(testRoot, "build/runtime/checkpoints", runId))
    .filter(name => name.endsWith(".json"))
    .map(name => JSON.parse(fs.readFileSync(path.join(testRoot, "build/runtime/checkpoints", runId, name), "utf8")));
  const replayCheckpoint = savedPages.find(row => row.pageKey === replay.queryLedger[0].pageKey);
  assert.equal(Object.hasOwn(replayCheckpoint.pageResponse, "normalizerInputs"), false,
    "raw replay inputs are not duplicated as JSON");
  const replayInputs = JSON.parse(zlib.gunzipSync(Buffer.from(replayCheckpoint.pageResponse.normalizerInputsGzip, "base64")));
  assert.equal(replayInputs[0].raw.providerItemId, raw.providerItemId, "compressed replay input round trips exactly");
  assert.ok(Buffer.byteLength(replayCheckpoint.pageResponse.normalizerInputsGzip) < Buffer.byteLength(JSON.stringify(replayInputs)),
    "stored replay input is smaller than the equivalent JSON array");
  assert.deepEqual(replayCheckpoint.pageResponse.projectionReuse,
    {result: "hit", reason: "saved-normalizer-input"}, "projection reason is durable in the page checkpoint");
  await execute(hash("normalizer-two"), hash("adapter-two"));
  assert.equal(calls, 2, "adapter request change refetches the page");
  const crossRun = await execute(hash("normalizer-three"), hash("adapter-one"), `run-v1-${"f".repeat(64)}`);
  assert.equal(calls, 2, "a new run reprojects the fetch-keyed page cache without a provider call");
  assert.equal(crossRun.queryLedger[0].status, "completed");
  const crossRunPages = fs.readdirSync(path.join(testRoot, "build/runtime/checkpoints", crossRun.runId))
    .filter(name => name.endsWith(".json"))
    .map(name => JSON.parse(fs.readFileSync(path.join(testRoot, "build/runtime/checkpoints", crossRun.runId, name), "utf8")));
  assert.equal(crossRunPages.find(row => row.pageKey === crossRun.queryLedger[0].pageKey)
    .pageResponse.projectionReuse.reason, "page-cache-saved-normalizer-input");
  let oldPageCalls = 0;
  const oldQuery = buildQueryVariant({contract, query: "legacy metadata", requirementId: "visual-legacy"});
  const oldPage = normalizerFingerprint => runDiscoveryFrontier({root: testRoot, sharedCacheDir,
    runId: `run-v1-${"e".repeat(64)}`, reuseIdentity: hash("stable-page-semantics"), normalizerFingerprint,
    requirements: [{requirementId: "visual-legacy"}], queries: [oldQuery],
    providers: {"fixture-local": {adapterFingerprint: hash("adapter-one"), corpusFingerprint: hash("fixed-corpus"),
      searchPage: async () => { oldPageCalls++; return {rawResponseHash: hash("old-page"),
        page: {nextCursor: null, rawResponseHash: hash("old-page")}, candidates: [{candidateV2: normalized}]}; }}},
  });
  await oldPage(hash("normalizer-one"));
  const oldReplay = await oldPage(hash("normalizer-two"));
  assert.equal(oldPageCalls, 2, "a legacy page with no normalizer input is a fetch miss");
  assert.ok(oldReplay.projectionReuse.events.some(row => row.result === "miss"));
  for (const name of ["ep001-legacy-1.json", "ep001-legacy-2.json"]) {
    const fixture = JSON.parse(fs.readFileSync(path.join(root, "build/tools/fixtures/pages", name), "utf8"));
    assert.match(fixture.sourcePageSha256, /^[a-f0-9]{64}$/, "fixture records the source checkpoint digest");
    // The pre-W561 derivation binds the current adapter source AND the current candidate normalizer. W652 changed the youtube()
    // adapter and W680 changed the normalizer (IA previewFrames), so every recorded EP001 pre-W561 checkpoint must now MISS:
    // a legacy page has no saved normalizer input to reproject from. The identity round trip below runs on a copy of each fixture's
    // request rebased to the current normalizer, so the legacy-identity reuse path stays covered.
    assert.notEqual(preW561ProviderAdapterFingerprint(fixture.providerId), fixture.saved.providerAdapterHash,
      "a changed adapter or normalizer no longer matches its pre-W561 checkpoint");
    const saved = new Map();
    const store = {readCheckpoint: id => saved.get(id) || null};
    const configured = {credentialFingerprint: hash("fixture-credential"), corpusFingerprint: hash("fixture-corpus")};
    const adapter = {configured, adapterFingerprint: providerAdapterFingerprint(fixture.providerId), corpusFingerprint: configured.corpusFingerprint};
    const recorded = openProviderFrontier({root: testRoot, sharedCacheDir, runId: `run-v1-${"a".repeat(64)}`, episodeId: "EP001",
      reuseIdentity: hash("stable-page-semantics"), requirements: [fixture.requirement],
      queries: [{queryVariant: fixture.queryVariant, resolvedRequest: fixture.resolvedRequest}],
      providers: {[fixture.providerId]: configured}, checkpointStore: store});
    assert.equal(preW561PageIdentity(recorded, recorded.queries[0], null, adapter), null,
      "a recorded legacy request from an older normalizer cannot claim a legacy hit");
    const rebased = {...fixture.resolvedRequest, normalizerHash: hash(normalizeCandidateV2.toString())};
    const options = {root: testRoot, sharedCacheDir, runId: `run-v1-${"a".repeat(64)}`, episodeId: "EP001",
      reuseIdentity: hash("stable-page-semantics"), requirements: [fixture.requirement],
      queries: [{queryVariant: fixture.queryVariant, resolvedRequest: rebased}],
      providers: {[fixture.providerId]: configured}, checkpointStore: store};
    const frontier = openProviderFrontier(options);
    const query = frontier.queries[0];
    const legacy = preW561PageIdentity(frontier, query, null, adapter);
    assert.ok(legacy, "a current normalizer admits the historical identity");
    saved.set(legacy.workUnitId, {runId: options.runId, workUnitId: legacy.workUnitId,
      inputHashes: legacy.inputHashes, status: "completed", attempt: 1, retryClass: "none",
      pageKey: legacy.pageKey, queryVariantId: fixture.saved.queryVariantId, pageEntry: null,
      candidateRows: [], outputManifestHash: `sha256:${hashStable({pageEntry: null, candidateRows: [], candidateRecords: []})}`});
    const found = getPageCheckpointCore(frontier, query, null, adapter);
    assert.equal(found.checkpoint?.workUnitId, legacy.workUnitId);
    assert.equal(frontier.projectionEvents.at(-1).reason, "legacy-identity");
    const changed = openProviderFrontier({...options, normalizerFingerprint: hash("new-normalizer")});
    assert.equal(getPageCheckpointCore(changed, changed.queries[0], null, adapter).checkpoint, null,
      "a different normalizer cannot reuse the legacy page");
  }
  const cacheRunId = `run-v1-${"b".repeat(64)}`;
  const cacheRequirement = {requirementId: "visual-cache"};
  const cacheQuery = buildQueryVariant({contract, query: "legacy cached image", requirementId: cacheRequirement.requirementId});
  const cacheAdapterHash = hash("cache-adapter");
  const cacheResolved = {providerId: "fixture-local", adapterHash: cacheAdapterHash,
    normalizerHash: hash(normalizeCandidateV2.toString()), contractHash: contractHash(contract), corpusHash: hash("cache-corpus"),
    query: cacheQuery.query, queryKind: cacheQuery.queryKind, operation: "fixture-manifest", endpoint: "fixture-manifest",
    nativeQuery: {query: cacheQuery.query, endpoint: "fixture-manifest", params: {}}, filters: {}, mediaType: "image", limit: 10, cursor: null};
  cacheResolved.requestKey = pProviderRequestKey(cacheResolved);
  const cacheProvider = {adapterFingerprint: cacheAdapterHash, corpusFingerprint: hash("cache-corpus"),
    searchPage: async () => { calls++; throw new Error("legacy cache unexpectedly missed"); }};
  const cacheConfig = {root: testRoot, sharedCacheDir, runId: cacheRunId, reuseIdentity: hash("cache-reuse"),
    requirements: [cacheRequirement], queries: [{queryVariant: cacheQuery, resolvedRequest: cacheResolved}],
    providers: {"fixture-local": cacheProvider}};
  const cacheFrontier = openProviderFrontier(cacheConfig);
  const legacyCacheIdentity = preW561PageIdentity(cacheFrontier, cacheFrontier.queries[0], null,
    {configured: cacheProvider, adapterFingerprint: cacheAdapterHash, corpusFingerprint: cacheProvider.corpusFingerprint});
  const cachedResponse = {rawResponseHash: hash("cached-response"), candidates: [normalized],
    page: {nextCursor: null, rawResponseHash: hash("cached-response")}};
  const cacheDoc = {schemaVersion: 1, pageKey: legacyCacheIdentity.pageKey, inputHashes: legacyCacheIdentity.inputHashes,
    savedAt: Date.now(), response: cachedResponse, responseHash: hashStable(cachedResponse)};
  fs.writeFileSync(path.join(testRoot, "build/runtime/provider_pages", `${legacyCacheIdentity.pageKey}.json`),
    `${JSON.stringify(cacheDoc)}\n`);
  const beforeCacheCalls = calls;
  const cachedReplay = await runDiscoveryFrontier(cacheConfig);
  assert.equal(calls, beforeCacheCalls, "pre-W561 page cache is replayed without provider calls");
  assert.equal(cachedReplay.projectionReuse.events.find(row => row.reason === "legacy-identity")?.result, "hit");
  console.log("PAGE RENORMALIZE PASS: current and legacy checkpoints/cache replay without provider calls; normalizer mismatch misses; gzip input round trips");
} finally {
  removeTempDirSafe(testRoot);
}
