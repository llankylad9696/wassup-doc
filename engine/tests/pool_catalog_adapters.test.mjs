import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {createMapsCatalogAdapter, normalizeMapCatalogRecord} from "../../build/tools/media_adapters/maps/catalog.mjs";
import {createDiagramsCatalogAdapter, normalizeDiagramCatalogRecord} from "../../build/tools/media_adapters/diagrams/catalog.mjs";
import {createThreeDCatalogAdapter, normalizeThreeDCatalogRecord} from "../../build/tools/media_adapters/three_d/catalog.mjs";
import {POOL_CATALOG_ADAPTER_SCHEMA} from "../../build/tools/lib/pool_catalog_adapter.mjs";
import {buildPoolSearchJobs, harvestPoolFirst} from "../../build/tools/lib/media_pool_adapter.mjs";
import {candidateBatchSemanticBinding, computeBatchHash, computeItemHash} from "../../build/tools/lib/batch_hash.mjs";
import {FLOW_IDS, hashCanonical} from "../../build/tools/lib/media_flow_identity.mjs";

const FIXTURE_ROOT = path.join(process.cwd(), "build", "tools", "tests", "fixtures", "pool_catalog");
const readFixture = (type, name) => JSON.parse(fs.readFileSync(path.join(FIXTURE_ROOT, type, name), "utf8"));
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const provider = id => ({id, capabilities: id === "maps-catalog" ? ["image", "map"] : ["image", "video", "map", "model3d"]});
const videoProvider = {id: "video-catalog", capabilities: ["video"]};
const job = id => ({providerId: id, mediaType: "image", maxResults: 20, query: "fixture search"});

function makePlan() {
  const coverageEntities = [{
    entityId: "entity-fixture",
    type: "place",
    normalizedLabel: "survey beacon",
    priority: 1,
    evidenceClass: "verified-source",
    sourceIds: ["source-fixture"],
    claimIds: ["claim-fixture"],
    allocationIds: ["allocation-fixture"],
    beatIds: ["beat-fixture"],
  }];
  const plan = {
    schemaVersion: 3,
    episode: "EP900",
    flowId: FLOW_IDS.POOL_FIRST,
    flowIdentitySha256: "1".repeat(64),
    sourceLedgerSha256: "2".repeat(64),
    coverageProjectionVersion: 1,
    coverageEntities,
    coverageEntitiesSha256: hashCanonical(coverageEntities),
    items: [{
      name: "fixture-slot",
      beatId: "beat-fixture",
      scriptBeatId: "beat-fixture",
      allocationId: "allocation-fixture",
      rung: 1,
      tier: "open-media-api",
      lane: "visual-primary",
      productionClass: "documentary-context",
      sourcingProfile: "contextual-default",
      evidenceIntent: "review the source for this exact use",
      timelineStartSec: 0,
      timelineEndSec: 5,
      fallbackLadder: ["open-media-api"],
      excludedTierRationales: {},
      outcome: "selected",
      fallbackTerminal: null,
      intendedUse: "Show the survey beacon in context.",
      narrativeContext: "A field team marks a survey route.",
      visualIntent: "A readable view of the survey beacon.",
      mustShow: ["survey beacon"],
      mustAvoid: ["unrelated city skyline"],
      mediaType: "image",
      searchPasses: [{pass: 1, role: "literal-subject", queries: ["survey beacon map"]}],
    }],
  };
  const source = structuredClone(plan);
  for (const key of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete source[key];
  source.flowId = FLOW_IDS.POOL_FIRST;
  plan.sourcePlanSha256 = hashCanonical(source);
  return plan;
}

function adapterOptions({providerId, records, response = null, now = Date.now}) {
  return {
    providerId,
    now,
    loadRecords: async () => response || ({records, totalAvailable: records.length, complete: true}),
  };
}

test("map, diagram, and 3D catalog records normalize source, type, provenance, and rights", () => {
  const map = readFixture("maps", "map.json");
  const diagram = readFixture("diagrams", "diagram.json");
  const model = readFixture("three_d", "model.json");

  const normalizedMap = normalizeMapCatalogRecord(map, {providerId: "maps-catalog"});
  assert.equal(normalizedMap.provider, "maps-catalog");
  assert.equal(normalizedMap.providerId, map.providerAssetId);
  assert.equal(normalizedMap.mediaType, "image");
  assert.equal(normalizedMap.assetType, "map");
  assert.equal(normalizedMap.recordUrl, map.recordUrl);
  assert.equal(normalizedMap.sourceUrl, map.sourceUrl);
  assert.equal(normalizedMap.rightsStatus, "review-required");
  assert.match(normalizedMap.rightsEvidenceSha256, /^[a-f0-9]{64}$/);
  assert.equal(normalizedMap.id, normalizeMapCatalogRecord(structuredClone(map), {providerId: "maps-catalog"}).id);

  const normalizedDiagram = normalizeDiagramCatalogRecord(diagram, {providerId: "diagrams-catalog"});
  assert.equal(normalizedDiagram.assetType, "diagram");
  assert.equal(normalizedDiagram.rightsStatus, "review-required");
  assert.equal(normalizedDiagram.attribution, "Fixture Diagram Archive");

  const normalizedModel = normalizeThreeDCatalogRecord(model, {providerId: "three-d-catalog"});
  assert.equal(normalizedModel.assetType, "model3d");
  assert.equal(normalizedModel.mediaType, "image", "S12 carries the visual preview bytes; the model itself remains a metadata reference");
  assert.equal(normalizedModel.providerMetadata.modelSourceUrl, model.modelUrl);
  assert.equal(normalizedModel.rightsStatus, "review-required");
  assert.equal(normalizedModel.id, normalizeThreeDCatalogRecord(model, {providerId: "three-d-catalog"}).id);
  assert.equal(POOL_CATALOG_ADAPTER_SCHEMA, "pool-catalog-adapter.v1");
});

test("catalog source types and unsafe URLs fail closed", () => {
  const map = readFixture("maps", "map.json");
  assert.throws(() => normalizeMapCatalogRecord({...map, sourceType: "diagram"}), error => error.code === "POOL_CATALOG_TYPE_MISMATCH");
  assert.throws(() => normalizeMapCatalogRecord({...map, sourceUrl: "https://assets.example.test/map.png?token=private"}), error => error.code === "POOL_CATALOG_UNSAFE_URL");
  assert.throws(() => normalizeThreeDCatalogRecord({...readFixture("three_d", "model.json"), modelUrl: "http://assets.example.test/model.glb"}), error => error.code === "POOL_CATALOG_UNSAFE_URL");
});

test("catalog responses sort deterministic candidate IDs and retain the frozen S12 search envelope", async () => {
  const records = [readFixture("diagrams", "diagram.json"), {...readFixture("diagrams", "diagram.json"), providerAssetId: "fixture-diagram-000", recordUrl: "https://catalog.example.test/diagrams/fixture-diagram-000"}];
  const first = createDiagramsCatalogAdapter(adapterOptions({providerId: "diagrams-catalog", records}));
  const second = createDiagramsCatalogAdapter(adapterOptions({providerId: "diagrams-catalog", records: [...records].reverse()}));
  const [leftOutcome, rightOutcome] = await Promise.all([first.searchOutcome(job("diagrams-catalog")), second.searchOutcome(job("diagrams-catalog"))]);
  assert.equal(leftOutcome.status, "complete");
  assert.equal(rightOutcome.status, "complete");
  const left = leftOutcome.response;
  const right = rightOutcome.response;
  assert.deepEqual(left, right);
  assert.deepEqual(left.candidates.map(row => row.id), [...left.candidates.map(row => row.id)].sort());
  assert.equal(left.responseShape, POOL_CATALOG_ADAPTER_SCHEMA);
  assert.equal(left.totalAvailable, records.length);
  assert.equal(left.next, null);
});

test("typed unavailable and defer outcomes contain no candidates or partial response", async () => {
  const map = readFixture("maps", "map.json");
  const unavailable = createMapsCatalogAdapter(adapterOptions({
    providerId: "maps-catalog", records: [], response: {status: "unavailable", code: "CATALOG_OFFLINE"},
  }));
  const unavailableOutcome = await unavailable.searchOutcome(job("maps-catalog"));
  assert.equal(unavailableOutcome.status, "unavailable");
  assert.equal(unavailableOutcome.code, "CATALOG_OFFLINE");
  assert.deepEqual(unavailableOutcome.candidates, []);
  assert.equal(unavailableOutcome.response, undefined);

  const deferred = createMapsCatalogAdapter(adapterOptions({
    providerId: "maps-catalog", records: [], response: {status: "deferred", deferClass: "quota", retryAfterMs: 120_000},
  }));
  const deferredOutcome = await deferred.searchOutcome(job("maps-catalog"));
  assert.equal(deferredOutcome.status, "deferred");
  assert.equal(deferredOutcome.kind, "provider-defer");
  assert.equal(deferredOutcome.deferClass, "quota");
  assert.ok(Date.parse(deferredOutcome.eligibleAt) > Date.now());
  assert.deepEqual(deferredOutcome.candidates, []);
  assert.equal(deferredOutcome.response, undefined);

  const malformedPage = createMapsCatalogAdapter(adapterOptions({providerId: "maps-catalog", records: [map, {...map, sourceUrl: "https://assets.example.test/map.png?signature=temporary"}]}));
  const malformedOutcome = await malformedPage.searchOutcome(job("maps-catalog"));
  assert.equal(malformedOutcome.status, "unavailable");
  assert.deepEqual(malformedOutcome.candidates, [], "one bad row invalidates the whole catalog response");
  assert.equal(malformedOutcome.response, undefined);
});

test("catalog failures stay isolated from independent ready S12 harvests", async () => {
  const plan = makePlan();
  assert.equal(buildPoolSearchJobs({plan, providersFor: ({mediaType}) => mediaType === "video" ? [videoProvider] : [provider("maps-catalog")] }).length, 3,
    "a place beat widens from still images to moving footage and map endpoints");
  const map = readFixture("maps", "map.json");
  const readyAdapter = createMapsCatalogAdapter(adapterOptions({providerId: "maps-catalog", records: [map]}));
  const readyOutcome = await readyAdapter.searchOutcome(job("maps-catalog"));
  assert.equal(readyOutcome.status, "complete");
  const ready = await harvestPoolFirst({
    plan,
    providersFor: ({mediaType}) => mediaType === "video" ? [videoProvider] : [provider("maps-catalog")],
    search: async job => job.searchMediaType === "video"
      ? ({candidates: [{id: "video-catalog:fixture", provider: "video-catalog", providerId: "fixture", title: "Independent moving footage", mediaType: "video", sourceUrl: "https://assets.example.test/clip.mp4", recordUrl: "https://catalog.example.test/clip", rawRights: "CC BY 4.0", license: "cc-by", rightsStatus: "review-required"}], totalAvailable: 1, responseShape: "fixture-video-v1", next: null})
      : readyOutcome.response,
    hashCandidateContent: async candidate => sha(candidate.id),
    concurrency: 1,
    producerAgent: "fixture",
    producerRunId: "pool-catalog-fixture",
  });
  assert.equal(ready.status, "succeeded", JSON.stringify(ready.providerFailures));
  assert.equal(ready.batch.poolBatchComplete, true);
  assert.ok(ready.batch.items["fixture-slot"].candidates.some(candidate => candidate.assetType === "map"));

  const failureOutcomes = [];
  for (const mode of ["unavailable", "deferred"]) {
    const failedAdapter = createMapsCatalogAdapter(adapterOptions({
      providerId: "maps-catalog",
      records: [],
      response: mode === "unavailable"
        ? {status: "unavailable", code: "CATALOG_OFFLINE"}
        : {status: "deferred", deferClass: "transport", retryAfterMs: 60_000},
    }));
    const outcome = await failedAdapter.searchOutcome(job("maps-catalog"));
    assert.equal(outcome.status, mode);
    assert.deepEqual(outcome.candidates, []);
    assert.equal(outcome.response, undefined, `${mode} cannot produce a partial usable batch`);
    failureOutcomes.push(outcome);
  }

  const diagrams = createDiagramsCatalogAdapter(adapterOptions({providerId: "diagrams-catalog", records: [readFixture("diagrams", "diagram.json")]}));
  const isolated = await diagrams.searchOutcome(job("diagrams-catalog"));
  assert.equal(isolated.status, "complete");
  assert.equal(isolated.response.candidates[0].assetType, "diagram", "an unavailable map catalog does not mutate the independent diagram adapter");
  const readyCore = await harvestPoolFirst({
    plan,
    providersFor: () => [provider("ready-image")],
    search: async job => ({candidates: [{id: `ready-image:${job.mediaType}`, provider: "ready-image", providerId: job.mediaType, title: "Independent ready S12 candidate", mediaType: job.mediaType, sourceUrl: "https://assets.example.test/ready.png", recordUrl: "https://catalog.example.test/ready/item", rawRights: "CC BY 4.0", license: "cc-by", rightsStatus: "review-required"}], totalAvailable: 1, responseShape: "fixture-v1", next: null}),
    hashCandidateContent: async candidate => sha(candidate.id),
    concurrency: 1,
    producerAgent: "fixture",
    producerRunId: "pool-catalog-independent-fixture",
  });
  assert.equal(readyCore.status, "succeeded", "map catalog failures are not inserted into the unrelated core S12 provider matrix");
  assert.equal(failureOutcomes.length, 2);
});

test("document providers retain document search lineage while publishing visual previews as images", () => {
  const plan = makePlan();
  plan.items[0].mediaType = "document";
  plan.items[0].fallbackLadder = ["historical-api"];
  plan.items[0].searchPasses = [{pass: 1, role: "primary-source-artifact", queries: ["survey beacon original survey document"]}];
  const sourcePlan = structuredClone(plan);
  for (const key of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete sourcePlan[key];
  sourcePlan.flowId = FLOW_IDS.POOL_FIRST;
  plan.sourcePlanSha256 = hashCanonical(sourcePlan);
  const jobs = buildPoolSearchJobs({
    plan,
    providersFor: () => [{id: "loc", capabilities: ["document", "image", "video", "map", "model3d"]}],
  });
  const documentJob = jobs.find(row => row.searchMediaType === "document");
  assert.ok(documentJob, "the provider receives the document search route");
  assert.equal(documentJob.mediaType, "image", "S13 pool candidates represent the reviewable page preview");
});

test("the default legacy dispatcher preserves the fixture identity, hashes, and artifact bytes", async () => {
  const legacy = {
    schemaVersion: 2,
    episode: "fixture-pool-identity",
    producerAgent: "fixture",
    producerRunId: "fixture-run",
    plan: "build/media_plan.json",
    planSha256: "a".repeat(64),
    items: {beat_alpha: {
      beatId: "beat-alpha", allocationId: "allocation-alpha", rung: "primary", tier: "api", lane: "fixture",
      productionClass: "documentary", sourcingProfile: "historical", evidenceIntent: "none", timelineStartSec: 0,
      timelineEndSec: 4, fallbackLadder: [], excludedTierRationales: [], outcome: "selected", fallbackTerminal: null,
      intendedUse: "context", narrativeContext: "fixture context", visualIntent: "establish place", mustShow: [],
      mustAvoid: [], mediaType: "image", searchPasses: ["primary"], queries: ["fixture query"],
      expectedProviders: ["provider-a"], providersAttempted: ["provider-a"], unavailableProviders: [],
      candidates: [{id: "provider-a:item-1", provider: "provider-a", providerId: "item-1", query: "fixture query", queryPass: "primary", queryRole: "subject", title: "Fixture source", mediaType: "image", previewUrl: "https://example.test/preview.jpg", downloadUrl: "https://example.test/file.jpg", recordUrl: "https://example.test/item/1", creator: "Fixture creator", date: "2020-01-01", width: 1920, height: 1080, duration: null, rawRights: "CC BY", license: "cc-by", rightsStatus: "usable", downloadLocation: null}],
    }},
  };
  legacy.batchHash = computeBatchHash(legacy);
  const beforeBytes = Buffer.from(JSON.stringify(legacy));
  const before = {
    batchHash: legacy.batchHash,
    itemHash: computeItemHash("beat_alpha", legacy),
    semanticBinding: candidateBatchSemanticBinding(legacy),
    artifactSha256: sha(beforeBytes),
  };
  let catalogCalled = false;
  const afterBytes = await (await import("../../build/tools/lib/media_pool_adapter.mjs")).dispatchS12CandidateFlow({
    plan: {episode: legacy.episode},
    legacy: () => beforeBytes,
    pool: () => { catalogCalled = true; return Buffer.from("unexpected"); },
  });
  const afterBatch = JSON.parse(afterBytes.toString("utf8"));
  const after = {
    batchHash: computeBatchHash(afterBatch),
    itemHash: computeItemHash("beat_alpha", afterBatch),
    semanticBinding: candidateBatchSemanticBinding(afterBatch),
    artifactSha256: sha(afterBytes),
  };
  assert.equal(catalogCalled, false);
  assert.deepEqual(after, before);
  assert.equal(before.batchHash, "d6b794611459bba30d5bba57d4dc0241f929e3f5c80a053c9883a37cca3ba29e");
  assert.equal(before.itemHash, "ea7bba239c66788e7a8afc35bcf9a2dd59179c7278f2ca4cb559d5a4818a848f");
});
