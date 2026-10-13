import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  buildPoolSearchJobs,
  createPoolCoverageInventory,
  dispatchS12CandidateFlow,
  harvestPoolFirst,
  poolBatchMatchesPlan,
  publishCompletePoolBatch,
  selectS12Flow,
} from "../../build/tools/lib/media_pool_adapter.mjs";
import {candidateBatchPoolBinding, candidateBatchSemanticBinding, computeBatchHash, computeItemHash} from "../../build/tools/lib/batch_hash.mjs";
import {FLOW_IDS, hashCanonical, resolveMediaFlow} from "../../build/tools/lib/media_flow_identity.mjs";
import {beginStage, readStageJournal} from "../../build/tools/lib/stage_journal.mjs";
import {qualityGapRecoveryEligibility} from "../../build/tools/lib/autopilot_supervisor.mjs";
import {writeJson} from "../../build/tools/lib/files.mjs";
import {validateCandidatesInput} from "../stages/S12/candidates/candidates_contract.mjs";
import {providerQueryJobs} from "../../build/tools/lib/sourcing_policy.mjs";
import {loadDomainProviderQueryPlan} from "../../build/tools/lib/sourcing_query_planner.mjs";
import {createPoolSliceConsumerQueue} from "../../build/tools/lib/pool_slice_stream.mjs";
import {makeTestTempDir, removeTempDirSafe} from "../../build/tools/lib/test_temp.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const HEX = character => character.repeat(64);
const providerA = {id: "wikimedia", capabilities: ["image", "video", "map"]};
const providerB = {id: "commons-agency", capabilities: ["image", "video", "map"]};

function makePlan({slotCount = 2, providers = [providerA, providerB]} = {}) {
  const items = Array.from({length: slotCount}, (_, index) => ({
    name: `slot-${index + 1}`,
    beatId: `beat-${index + 1}`,
    scriptBeatId: `beat-${index + 1}`,
    allocationId: `allocation-${index + 1}`,
    rung: 1,
    tier: "open-media-api",
    lane: "visual-primary",
    productionClass: "documentary-context",
    sourcingProfile: "contextual-default",
    evidenceIntent: "use a visibly related source with rights reviewed later",
    timelineStartSec: index * 5,
    timelineEndSec: (index + 1) * 5,
    fallbackLadder: ["open-media-api"],
    excludedTierRationales: {},
    outcome: "selected",
    fallbackTerminal: null,
    intendedUse: "Show the North Bay survey route from a useful distance.",
    narrativeContext: "A field team marks the route and checks the landscape around the harbor.",
    visualIntent: "Show survey markers and the harbor edge in one readable frame.",
    mustShow: ["Visible survey markers or a clearly mapped harbor route"],
    mustAvoid: ["Avoid unrelated city skylines and generic ocean footage"],
    mediaType: "image",
    searchPasses: [
      {pass: 1, role: "literal-subject", rationale: "Search the named subject before using a substitute.", queries: [`North Bay survey map view ${index + 1}`]},
      {pass: 2, role: "visible-action", rationale: "Search for the concrete field activity named by the beat.", queries: [`Survey crew placing route marker ${index + 1}`]},
    ],
  }));
  const coverageEntities = [{
    entityId: "entity-north-bay",
    type: "place",
    normalizedLabel: "North Bay survey route",
    priority: 1,
    evidenceClass: "verified-source",
    sourceIds: ["source-current"],
    claimIds: ["claim-current"],
    allocationIds: items.map(item => item.allocationId),
    beatIds: items.map(item => item.scriptBeatId),
  }];
  const plan = {
    schemaVersion: 3,
    episode: `EP${100 + (Date.now() % 900)}`,
    flowId: FLOW_IDS.POOL_FIRST,
    items,
    coverageEntities,
    flowIdentitySha256: HEX("1"),
    sourceLedgerSha256: HEX("2"),
    coverageEntitiesSha256: hashCanonical(coverageEntities),
    coverageProjectionVersion: 1,
  };
  const sourcePlan = structuredClone(plan);
  for (const key of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete sourcePlan[key];
  sourcePlan.flowId = FLOW_IDS.POOL_FIRST;
  plan.sourcePlanSha256 = hashCanonical(sourcePlan);
  return {plan, providers};
}

function providerResolver(providers) {
  return () => [...providers];
}

function mockSearch({reverseResults = false} = {}) {
  return async job => {
    const id = `${job.providerId}:${job.requestId.slice(0, 12)}`;
    const candidate = {
      id,
      provider: job.providerId,
      providerId: job.requestId.slice(0, 12),
      title: `North Bay source ${job.passId}`,
      description: "A source record for a survey route.",
      mediaType: job.mediaType,
      previewUrl: `https://example.test/preview/${id}.jpg`,
      downloadUrl: `https://example.test/media/${id}.jpg`,
      recordUrl: `https://example.test/records/${id}`,
      creator: "Fixture source",
      rawRights: "CC BY 4.0",
      license: "cc-by",
      rightsStatus: "review-required",
      attribution: "Fixture source credit",
    };
    const candidates = [candidate];
    if (reverseResults) candidates.reverse();
    return {candidates, totalAvailable: 1, responseShape: "mock-v1", next: null};
  };
}

function harvestArgs(plan, providers, overrides = {}) {
  return {
    plan,
    providersFor: providerResolver(providers),
    search: mockSearch(),
    hashCandidateContent: async candidate => sha(`mock-bytes:${candidate.id}`),
    maxResults: 80,
    concurrency: 2,
    producerAgent: "fixture",
    producerRunId: "fixture-pool-run",
    planPath: "build/media_plan.json",
    planContentSha256: sha("current-plan-content"),
    timeBudget: {defaultMsPerPlannedJob: 250, runDeadlineMs: 2000, maxDeferAttempts: 5, perProviderMs: {}},
    ...overrides,
  };
}

function crossEntityDuplicateFixture() {
  const {plan, providers} = makePlan({slotCount: 2, providers: [providerA]});
  const template = plan.coverageEntities[0];
  plan.coverageEntities = plan.items.map((item, index) => ({
    ...template,
    entityId: `entity-${index + 1}`,
    normalizedLabel: `North Bay route ${index + 1}`,
    allocationIds: [item.allocationId],
    beatIds: [item.scriptBeatId],
  }));
  plan.coverageEntitiesSha256 = hashCanonical(plan.coverageEntities);
  const queryJobsForSlot = (_provider, slot, pass) => [{
    query: slot.allocationId === "allocation-1" ? "NORTH BAY Survey Route" : "North   Bay survey route",
    queryPass: pass.pass,
    queryRole: pass.role,
  }];
  return {plan, providers, queryJobsForSlot};
}

function largeStartupPlan() {
  const slotCount = 369;
  const entityCount = 95;
  const items = Array.from({length: slotCount}, (_, index) => ({
    name: `profile-slot-${String(index + 1).padStart(3, "0")}`,
    beatId: `profile-beat-${String(index + 1).padStart(3, "0")}`,
    scriptBeatId: `profile-beat-${String(index + 1).padStart(3, "0")}`,
    allocationId: `profile-allocation-${String(index + 1).padStart(3, "0")}`,
    tier: "open-media-api",
    visualRole: "evidence",
    evidenceBearing: true,
    mediaType: "image",
    visualIntent: `Historic survey crew records archive evidence at station ${index + 1}`,
    narrativeContext: "The documentary follows a survey crew documenting an archival site.",
    searchPasses: [
      {pass: 1, role: "literal-subject", queries: [`Historic survey station record ${index + 1}`]},
      {pass: 2, role: "visible-action", queries: [`Survey crew documenting archival station ${index + 1}`]},
    ],
  }));
  const coverageEntities = Array.from({length: entityCount}, (_, index) => {
    const start = Math.floor(index * slotCount / entityCount);
    const end = Math.floor((index + 1) * slotCount / entityCount);
    const linked = items.slice(start, end);
    return {
      entityId: `profile-entity-${String(index + 1).padStart(3, "0")}`,
      type: "place",
      normalizedLabel: `Historic survey entity ${index + 1}`,
      priority: index + 1,
      evidenceClass: "verified-source",
      sourceIds: [`source-${index + 1}`],
      claimIds: [`claim-${index + 1}`],
      allocationIds: linked.map(item => item.allocationId),
      beatIds: linked.map(item => item.beatId),
    };
  });
  const plan = {
    schemaVersion: 3,
    episode: "EP900",
    flowId: FLOW_IDS.POOL_FIRST,
    items,
    coverageEntities,
    flowIdentitySha256: HEX("3"),
    sourceLedgerSha256: HEX("4"),
    coverageEntitiesSha256: hashCanonical(coverageEntities),
    coverageProjectionVersion: 1,
  };
  const sourcePlan = structuredClone(plan);
  for (const key of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete sourcePlan[key];
  sourcePlan.flowId = FLOW_IDS.POOL_FIRST;
  plan.sourcePlanSha256 = hashCanonical(sourcePlan);
  return plan;
}

test("large S12 plan and checkpoint dispatch their first search within one minute", async () => {
  const plan = largeStartupPlan();
  const providers = ["wikimedia", "commons-agency", "internet-archive", "nara", "europeana"]
    .map(id => ({id, capabilities: ["image", "video"]}));
  const completedJobs = Object.fromEntries(Array.from({length: 5000}, (_, index) => [
    `stale-checkpoint-request-${String(index).padStart(5, "0")}`,
    {status: "complete", adapterFingerprint: HEX("5"), candidates: []},
  ]));
  const priorCheckpoint = {
    schemaVersion: 1,
    kind: "pool-harvest-checkpoint.v1",
    status: "interrupted-not-usable",
    inputIdentitySha256: HEX("6"),
    completedJobs,
    deferredJobs: {},
    failedJobs: {},
    sealedSlices: {},
    deliveredSlices: {},
    stoppedAllocations: {},
    earlyStoppedJobs: {},
    providerCircuitBreakers: {},
    updatedAt: new Date().toISOString(),
  };
  priorCheckpoint.checkpointSha256 = hashCanonical(priorCheckpoint);
  let firstDispatchMs = null;
  let plannedQueryJobs = 0;
  const started = performance.now();
  await harvestPoolFirst({
    plan,
    providersFor: () => providers,
    queryJobsForSlot: (provider, slot, pass) => {
      const jobs = providerQueryJobs(provider, slot, [pass]);
      plannedQueryJobs += jobs.length;
      return jobs;
    },
    search: () => {
      firstDispatchMs = performance.now() - started;
      return new Promise(() => {});
    },
    hashCandidateContent: async () => HEX("7"),
    priorCheckpoint,
    maxResults: 20,
    concurrency: 1,
    producerAgent: "fixture",
    producerRunId: "fixture-startup-profile",
    timeBudget: {runDeadlineMs: 500, defaultMsPerPlannedJob: 1},
  });
  assert.ok(firstDispatchMs !== null, "the synthetic plan reached its first provider search");
  assert.ok(plannedQueryJobs >= 5_000, `synthetic plan built only ${plannedQueryJobs} query jobs`);
  assert.ok(firstDispatchMs < 60_000, `first provider search took ${(firstDispatchMs / 1000).toFixed(2)} seconds`);
});

test("domain provider query plan cache reloads after its source files change", () => {
  const root = makeTestTempDir("domain-query-plan-");
  const configFile = path.join(root, "build", "config", "domain_strategies.json");
  const profileFile = path.join(root, "build", "intelligence", "channel_profile.json");
  fs.mkdirSync(path.dirname(configFile), {recursive: true});
  fs.mkdirSync(path.dirname(profileFile), {recursive: true});
  const writeConfig = scope => fs.writeFileSync(configFile, JSON.stringify({
    defaultStrategy: "test",
    strategies: {test: {sourcing: {providerQueryPlan: {historyAgencyQueryScopes: {wikimedia: scope}}}}},
  }));
  try {
    fs.writeFileSync(profileFile, JSON.stringify({domain_strategy: "test"}));
    writeConfig("first scope");
    assert.deepEqual(loadDomainProviderQueryPlan(root).historyAgencyQueryScopes, {wikimedia: "first scope"});
    writeConfig("replacement scope");
    assert.deepEqual(loadDomainProviderQueryPlan(root).historyAgencyQueryScopes, {wikimedia: "replacement scope"});
  } finally {
    removeTempDirSafe(root);
  }
});

function legacyFixture() {
  return {
    schemaVersion: 2,
    episode: "fixture-pool-identity",
    producerAgent: "fixture",
    producerRunId: "fixture-run",
    plan: "build/media_plan.json",
    planSha256: "a".repeat(64),
    items: {
      beat_alpha: {
        beatId: "beat-alpha", allocationId: "allocation-alpha", rung: "primary", tier: "api", lane: "fixture",
        productionClass: "documentary", sourcingProfile: "historical", evidenceIntent: "none", timelineStartSec: 0,
        timelineEndSec: 4, fallbackLadder: [], excludedTierRationales: [], outcome: "selected", fallbackTerminal: null,
        intendedUse: "context", narrativeContext: "fixture context", visualIntent: "establish place", mustShow: [],
        mustAvoid: [], mediaType: "image", searchPasses: ["primary"], queries: ["fixture query"],
        expectedProviders: ["provider-a"], providersAttempted: ["provider-a"], unavailableProviders: [],
        candidates: [{
          id: "provider-a:item-1", provider: "provider-a", providerId: "item-1", query: "fixture query",
          queryPass: "primary", queryRole: "subject", title: "Fixture source", mediaType: "image",
          previewUrl: "https://example.test/preview.jpg", downloadUrl: "https://example.test/file.jpg",
          recordUrl: "https://example.test/item/1", creator: "Fixture creator", date: "2020-01-01",
          width: 1920, height: 1080, duration: null, rawRights: "CC BY", license: "cc-by",
          rightsStatus: "usable", downloadLocation: null,
        }],
      },
    },
  };
}

test("legacy default preserves captured S12 identity, artifact bytes, fingerprint, and journal details", async () => {
  const before = legacyFixture();
  before.batchHash = computeBatchHash(before);
  assert.equal(before.batchHash, "d6b794611459bba30d5bba57d4dc0241f929e3f5c80a053c9883a37cca3ba29e");
  assert.equal(computeItemHash("beat_alpha", before), "ea7bba239c66788e7a8afc35bcf9a2dd59179c7278f2ca4cb559d5a4818a848f");
  assert.equal(candidateBatchPoolBinding(before), null);
  const identity = candidateBatchSemanticBinding(before);
  assert.deepEqual(identity, {
    schemaVersion: 1,
    kind: "candidate-batch-semantic-v1",
    episode: "fixture-pool-identity",
    batchHash: "d6b794611459bba30d5bba57d4dc0241f929e3f5c80a053c9883a37cca3ba29e",
    candidateIdentitySha256: "1c6c10614789050e205972feba16ac47cae5dc0fc32f2a85682fe912c4671de2",
    sourceRightsSha256: "221ab5e4c8b260c188ea401b5c630fbfcf89a0b9a0ddf720c998d2d562fed603",
    itemCount: 1,
    candidateCount: 1,
  });
  const beforeBytes = Buffer.from(JSON.stringify(before));

  let legacyCalls = 0;
  let poolCalls = 0;
  const after = await dispatchS12CandidateFlow({
    plan: {episode: "fixture-pool-identity"},
    legacy: async () => { legacyCalls += 1; return Buffer.from(JSON.stringify(before)); },
    pool: async () => { poolCalls += 1; return Buffer.from("pool"); },
  });
  assert.equal(selectS12Flow({episode: "fixture-pool-identity"}), FLOW_IDS.LEGACY);
  assert.equal(legacyCalls, 1);
  assert.equal(poolCalls, 0);
  assert.deepEqual(after, beforeBytes, "the default dispatcher preserves legacy artifact bytes");
  assert.equal(sha(after), "62a1f0327931109ad1a043b8217c76c40a3878eda1f2532d2522ec79f0e65f5e");

  const tmpRoot = path.join(process.cwd(), "engine", "tests", ".tmp");
  fs.mkdirSync(tmpRoot, {recursive: true});
  const fixtureRoot = fs.mkdtempSync(path.join(tmpRoot, "pool-harvest-legacy-"));
  const episode = "EP900";
  try {
    const jobs = path.join(fixtureRoot, "production", "jobs", "legacy-fixture-job");
    fs.mkdirSync(jobs, {recursive: true});
    fs.writeFileSync(path.join(jobs, "job.json"), JSON.stringify({jobId: "legacy-fixture-job", episode, state: {status: "running"}}));
    const review = path.join(fixtureRoot, "assets", "history", "_review");
    fs.mkdirSync(review, {recursive: true});
    const sheet = {...before, episode};
    sheet.batchHash = computeBatchHash(sheet);
    fs.writeFileSync(path.join(review, "candidates.json"), JSON.stringify(sheet));
    const tracker = beginStage("history-candidates", {root: fixtureRoot, episode, command: [], details: {fixture: "legacy"}});
    const legacyCandidateBytes = Buffer.from(JSON.stringify(sheet));
    tracker.complete({evidence: ["assets/history/_review/candidates.json"], details: {fixture: "legacy-complete"}});
    const event = readStageJournal(fixtureRoot).history.findLast(row => row.runId === tracker.runId && row.event === "completed");
    assert.deepEqual(event.details, {fixture: "legacy-complete"}, "legacy journal details gain no pool-only binding");
    assert.deepEqual(event.evidence, [{path: path.join("assets", "history", "_review", "candidates.json"), exists: true, sha256: sha(legacyCandidateBytes)}], "legacy journal keeps the candidate artifact byte binding");

    const recoveryRoot = path.join(fixtureRoot, "recovery");
    const recoveryReview = path.join(recoveryRoot, "assets", "history", "_review");
    fs.mkdirSync(recoveryReview, {recursive: true});
    const gaps = [{name: "beat_alpha", source: "review-quality", reason: "provider coverage", classification: "provider-coverage-incomplete"}];
    writeJson(path.join(recoveryReview, "candidates.json"), sheet);
    writeJson(path.join(recoveryReview, "shortlist_gaps.json"), {episode, batchHash: sheet.batchHash, gaps});
    const stage = {persistentSupervisor: {qualityGapRecovery: {
      stageIds: ["S12", "S13", "S14"], gapFile: "assets/history/_review/shortlist_gaps.json",
      maxIncompleteCoverageRecoveryCycles: 0, maxEpisodeWideningCycles: 3,
    }}};
    const recovery = qualityGapRecoveryEligibility({root: recoveryRoot, episode, stage});
    assert.equal(recovery.fingerprint, sha(JSON.stringify({episode, batchHash: recovery.batchHash, gaps: recovery.gaps})));
    assert.equal(Object.hasOwn(recovery, "poolFlowIdentity"), false);
  } finally {
    fs.rmSync(fixtureRoot, {recursive: true, force: true});
    if (fs.existsSync(tmpRoot) && fs.readdirSync(tmpRoot).length === 0) fs.rmdirSync(tmpRoot);
  }
});

test("entity-first S12 builds a complete, ordered provider/pass matrix with reusable allocation lineage", async () => {
  const {plan, providers} = makePlan();
  const jobs = buildPoolSearchJobs({plan, providersFor: providerResolver(providers)});
  assert.equal(jobs.length, 24, "two providers query both passes for both linked slots across still, clip, and map media routes");
  assert.ok(jobs.some(job => job.searchMediaType === "video"), "still-first slots also query moving footage");
  assert.ok(jobs.some(job => job.searchMediaType === "map"), "place and route slots query map-capable sources");
  const objectPlan = structuredClone(plan);
  objectPlan.items.forEach(slot => { slot.visualIntent += " shipwreck vessel"; });
  const objectSourcePlan = structuredClone(objectPlan);
  for (const key of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete objectSourcePlan[key];
  objectSourcePlan.flowId = FLOW_IDS.POOL_FIRST;
  objectPlan.sourcePlanSha256 = hashCanonical(objectSourcePlan);
  assert.ok(buildPoolSearchJobs({plan: objectPlan, providersFor: providerResolver([...providers, {id:"polyhaven",capabilities:["model3d"]}])}).some(job => job.searchMediaType === "model3d"),
    "physical object slots query licensed 3D sources");
  assert.ok(jobs.every(job => job.query.split(/\s+/).length <= 6 && !/^North Bay survey route /.test(job.query)), "pool queries are compact and never lead with the coverage label (W208: label prefixes returned 0 results live)");
  const reorderedJobs = buildPoolSearchJobs({plan, providersFor: providerResolver([...providers].reverse())});
  assert.deepEqual(jobs.map(({requestId, queryHash, originAllocationIds}) => ({requestId, queryHash, originAllocationIds})),
    reorderedJobs.map(({requestId, queryHash, originAllocationIds}) => ({requestId, queryHash, originAllocationIds})),
    "provider order cannot change request identity or allocation aliases");
  assert.deepEqual(jobs.map(job => job.plannerTier), reorderedJobs.map(job => job.plannerTier), "provider order does not change coarse review tiers");

  const first = await harvestPoolFirst(harvestArgs(plan, providers));
  const reordered = await harvestPoolFirst(harvestArgs(plan, [...providers].reverse()));
  assert.equal(first.status, "succeeded");
  assert.equal(first.batch.providerPassMatrix.length, 4);
  assert.ok(first.batch.providerPassMatrix.every(row => row.status === "complete"));
  assert.equal(first.batch.poolBatchComplete, true);
  assert.equal(first.batch.overflowGaps.length, 0);
  assert.equal(first.batch.poolHash, reordered.batch.poolHash, "provider iteration order cannot change the pool hash");
  assert.equal(computeBatchHash(first.batch), computeBatchHash(reordered.batch), "provider iteration order cannot change the batch identity");
  for (const record of Object.values(first.batch.items)) {
    assert.equal(record.candidates.length, 24);
    for (const candidate of record.candidates) {
      assert.match(candidate.contentSha256, /^[a-f0-9]{64}$/);
      assert.ok(candidate.allocationAliasRefs.length > 0);
      assert.ok(candidate.allocationAliasRefs.every(index => {
        const alias = record.allocationAliases[index];
        return alias && record.allocationId === alias.allocationId && alias.coverageEntityId === "entity-north-bay" && alias.queryLineage.length > 0;
      }));
      assert.equal(candidate.queryLineage, undefined, "request lineage is stored once in the provider matrix and not copied onto each candidate");
      assert.equal(candidate.coverageEntityIds, undefined, "coverage entities are derivable from the slot alias table");
    }
  }
  const bound = {...first.batch, batchHash: computeBatchHash(first.batch)};
  assert.equal(candidateBatchPoolBinding(bound).flowId, FLOW_IDS.POOL_FIRST);
  assert.ok(candidateBatchSemanticBinding(bound).poolFlowIdentity);

  const tempParent = path.join(process.cwd(), "engine", "tests", ".tmp");
  fs.mkdirSync(tempParent, {recursive: true});
  const publicationRoot = fs.mkdtempSync(path.join(tempParent, "pool-batch-publish-"));
  try {
    const batchFile = path.join(publicationRoot, "candidates.json");
    let publishCount = 0;
    publishCompletePoolBatch(first, batch => {
      publishCount += 1;
      batch.batchHash = computeBatchHash(batch);
      writeJson(batchFile, batch);
    });
    assert.equal(publishCount, 1, "a complete batch is handed to its atomic writer once");
    const published = JSON.parse(fs.readFileSync(batchFile, "utf8"));
    assert.equal(published.poolBatchComplete, true);
    assert.equal(published.batchHash, computeBatchHash(published));
    assert.equal(candidateBatchPoolBinding(published).flowId, FLOW_IDS.POOL_FIRST);
  } finally {
    fs.rmSync(publicationRoot, {recursive: true, force: true});
    if (fs.existsSync(tempParent) && fs.readdirSync(tempParent).length === 0) fs.rmdirSync(tempParent);
  }
});

test("cross-entity provider request fan-out publishes byte-identically to per-job searches", async () => {
  const {plan, providers, queryJobsForSlot} = crossEntityDuplicateFixture();
  const jobs = buildPoolSearchJobs({plan, providersFor: providerResolver(providers), queryJobsForSlot});
  assert.equal(jobs.length, 12);
  assert.equal(new Set(jobs.map(job => job.requestId)).size, jobs.length, "per-job request identities remain distinct");
  assert.equal(new Set(jobs.map(job => job.providerRequestKey)).size, 3, "pass, role, entity, and case differences share the same provider request");

  const fixedNow = Date.UTC(2026, 8, 28, 12, 0, 0);
  const makeSearch = calls => async job => {
    calls.push(job.requestId);
    const normalizedQuery = job.query.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
    const id = `${job.providerId}:${job.searchMediaType}:${sha(normalizedQuery).slice(0, 16)}`;
    return {candidates: [{
      id,
      provider: job.providerId,
      providerId: `fixture-${job.searchMediaType}`,
      title: "North Bay survey source",
      description: "A shared provider result for the survey route.",
      mediaType: job.mediaType,
      previewUrl: `https://example.test/preview/${id}.jpg`,
      downloadUrl: `https://example.test/media/${id}.jpg`,
      recordUrl: `https://example.test/records/${id}`,
      rawRights: "CC BY 4.0",
      license: "cc-by",
      rightsStatus: "review-required",
      attribution: "Fixture source credit",
    }], totalAvailable: 1, responseShape: "shared-request-fixture", next: null};
  };
  const dedupCalls = [];
  const deduped = await harvestPoolFirst(harvestArgs(plan, providers, {
    queryJobsForSlot,
    search: makeSearch(dedupCalls),
    hashCandidateContent: async candidate => sha(`fixture-bytes:${candidate.id}`),
    now: () => fixedNow,
  }));
  const perJobCalls = [];
  const perJobReference = await harvestPoolFirst(harvestArgs(plan, providers, {
    queryJobsForSlot,
    schedulerRequestKeyFor: job => job.requestId,
    search: makeSearch(perJobCalls),
    hashCandidateContent: async candidate => sha(`fixture-bytes:${candidate.id}`),
    now: () => fixedNow,
  }));

  assert.equal(deduped.status, "succeeded");
  assert.equal(perJobReference.status, "succeeded");
  assert.equal(dedupCalls.length, 3);
  assert.equal(perJobCalls.length, jobs.length);
  assert.deepEqual(deduped.batch, perJobReference.batch, "candidates, allocation aliases, query lineage, provider matrix, and slices are byte-identical");
  assert.equal(Object.keys(deduped.checkpoint.completedRequests).length, 3);
  assert.equal(Object.keys(deduped.checkpoint.completedJobs).length, jobs.length);
});

test("cross-entity request checkpoints resume a deferred shared request without repeating completed calls", async () => {
  const {plan, providers, queryJobsForSlot} = crossEntityDuplicateFixture();
  const jobs = buildPoolSearchJobs({plan, providersFor: providerResolver(providers), queryJobsForSlot});
  const deferredKey = jobs[0].providerRequestKey;
  let clock = Date.UTC(2026, 8, 28, 12, 0, 0);
  let failedOnce = false;
  const firstCalls = [];
  const first = await harvestPoolFirst(harvestArgs(plan, providers, {
    queryJobsForSlot,
    concurrency: 1,
    now: () => clock,
    search: async job => {
      firstCalls.push(job.providerRequestKey);
      if (job.providerRequestKey === deferredKey && !failedOnce) {
        failedOnce = true;
        throw Object.assign(new Error("fixture transport interruption"), {code: "ETIMEDOUT"});
      }
      return {candidates: [], totalAvailable: 0, responseShape: "resume-fixture", next: null};
    },
  }));
  assert.equal(first.status, "deferred");
  assert.equal(firstCalls.length, 3, "each of the three provider request keys is attempted once");
  assert.equal(Object.keys(first.checkpoint.completedRequests).length, 2);
  const completedJobIds = jobs.filter(job => job.providerRequestKey !== deferredKey).map(job => job.requestId);
  assert.ok(completedJobIds.every(requestId => Object.hasOwn(first.checkpoint.completedJobs, requestId)));
  assert.ok(jobs.filter(job => job.providerRequestKey === deferredKey).every(job => Object.hasOwn(first.checkpoint.deferredJobs, job.requestId)));

  const nextEligibleAt = Math.max(...Object.values(first.checkpoint.deferredJobs).map(row => Date.parse(row.defer.eligibleAt)));
  clock = nextEligibleAt + 1;
  const resumedCalls = [];
  const resumed = await harvestPoolFirst(harvestArgs(plan, providers, {
    queryJobsForSlot,
    concurrency: 1,
    now: () => clock,
    priorCheckpoint: first.checkpoint,
    search: async job => {
      resumedCalls.push(job.providerRequestKey);
      return {candidates: [], totalAvailable: 0, responseShape: "resume-fixture", next: null};
    },
  }));
  assert.equal(resumed.status, "succeeded");
  assert.deepEqual(resumedCalls, [deferredKey], "resume dispatches only the deferred provider request");
  assert.equal(Object.keys(resumed.checkpoint.completedRequests).length, 3);
  assert.equal(Object.keys(resumed.checkpoint.completedJobs).length, jobs.length);
});

test("a failed shared provider request writes a distinct proof for every dependent job", async () => {
  const {plan, providers, queryJobsForSlot} = crossEntityDuplicateFixture();
  const jobs = buildPoolSearchJobs({plan, providersFor: providerResolver(providers), queryJobsForSlot});
  const calls = [];
  const result = await harvestPoolFirst(harvestArgs(plan, providers, {
    queryJobsForSlot,
    concurrency: 1,
    timeBudget: {defaultMsPerPlannedJob: 250, runDeadlineMs: 2000, maxDeferAttempts: 1, perProviderMs: {}},
    search: async job => {
      calls.push(job.providerRequestKey);
      throw Object.assign(new Error("fixture provider rejection"), {code: "FIXTURE_SHARED_REQUEST_FAILED"});
    },
  }));
  assert.equal(result.status, "succeeded", "typed terminal provider failures still permit a complete matrix");
  assert.equal(calls.length, 3);
  assert.equal(Object.keys(result.checkpoint.failedJobs).length, jobs.length);
  assert.equal(result.providerFailures.length, jobs.length);
  const proofs = Object.entries(result.checkpoint.failedJobs).map(([requestId, row]) => {
    const proof = row.failure.proof;
    const {proofSha256, ...body} = proof;
    assert.equal(body.requestId, requestId);
    assert.equal(hashCanonical(body), proofSha256);
    return proof;
  });
  assert.equal(new Set(proofs.map(proof => proof.requestId)).size, jobs.length);
});

test("query-stage tier changes preserve reusable request ids", () => {
  const {plan, providers} = makePlan({slotCount: 1, providers: [providerA]});
  const buildAtStage = queryStage => buildPoolSearchJobs({
    plan,
    providersFor: providerResolver(providers),
    queryJobsForSlot: (_provider, _slot, pass) => [{
      query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage,
    }],
  });
  const firstChoice = buildAtStage(1);
  const widened = buildAtStage(3);
  assert.deepEqual(firstChoice.map(job => job.requestId), widened.map(job => job.requestId));
  assert.ok(firstChoice.some((job, index) => job.plannerTier !== widened[index].plannerTier));
  assert.ok([...firstChoice, ...widened].every(job => [1, 2, 3].includes(job.plannerTier)));
  const incompatibleProvider = buildPoolSearchJobs({
    plan,
    providersFor: providerResolver([{id: "nasa", capabilities: ["image", "video", "map"]}]),
    queryJobsForSlot: (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: 1}],
  });
  assert.ok(incompatibleProvider.every(job => job.plannerTier === 3), "non-fitting fallback providers wait in the final coarse tier");
});

test("pool-first narrative video jobs keep generic stock queries entity-free and video-first", () => {
  const {plan, providers} = makePlan({slotCount: 1, providers: [
    {id: "pexels", capabilities: ["image", "video", "map"]},
    {id: "pixabay", capabilities: ["image", "video", "map"]},
    {id: "wikimedia", capabilities: ["image", "video", "map"]},
  ]});
  Object.assign(plan.items[0], {visualRole: "narrative-broll", namedEntities: ["North Bay"],
    visualIntent: "Show a repair crew inspecting harbor machinery and checking gauges.",
    narrativeContext: "A North Bay crew checks the machinery before work begins."});
  const sourcePlan = structuredClone(plan);
  for (const key of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete sourcePlan[key];
  sourcePlan.flowId = FLOW_IDS.POOL_FIRST;
  plan.sourcePlanSha256 = hashCanonical(sourcePlan);
  const jobs = buildPoolSearchJobs({
    plan,
    providersFor: providerResolver(providers),
    queryJobsForSlot: (provider, slot, pass) => providerQueryJobs(provider, slot, [pass], {
      includeGenericStockVideo: slot.visualRole === "narrative-broll" && slot.mediaType === "video",
    }),
    maxResults: 20,
  }).filter(job => job.queryRole === "narrative-stock-context");
  assert.equal(jobs.length, 4, "both generic stock providers contribute two deduplicated video queries");
  assert(jobs.every(job => job.searchMediaType === "video" && job.mediaType === "video" && job.maxResults === 8));
  assert(jobs.every(job => !/north bay/i.test(job.query)), "generic stock terms do not receive the pool entity prefix");
});

test("pool-first entity pass aggregation preserves different roles that share a pass number", () => {
  const {plan, providers} = makePlan({slotCount: 2, providers: [providerA]});
  plan.items[1].searchPasses[1].role = "location";
  const sourcePlan = structuredClone(plan);
  for (const key of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete sourcePlan[key];
  sourcePlan.flowId = FLOW_IDS.POOL_FIRST;
  plan.sourcePlanSha256 = hashCanonical(sourcePlan);
  const jobs = buildPoolSearchJobs({plan, providersFor: providerResolver(providers)});
  const passTwo = jobs.filter(job => job.passId === "2");
  const expectedRoles = ["location", "visible-action"];
  for (const mediaType of new Set(passTwo.map(job => job.searchMediaType))) {
    assert.deepEqual([...new Set(passTwo.filter(job => job.searchMediaType === mediaType).map(job => job.queryRole))].sort(), expectedRoles);
  }
  assert.equal(new Set(passTwo.map(job => job.searchMediaType)).size, 3, "both role-specific requests remain represented for each fallback media type");
});

test("pool-first search uses global parallelism with per-provider caps", async () => {
  const {plan, providers} = makePlan({slotCount: 2});
  let active = 0, maxActive = 0;
  const perProvider = new Map();
  const maxPerProvider = new Map();
  const search = mockSearch();
  const result = await harvestPoolFirst(harvestArgs(plan, providers, {
    concurrency: 4,
    defaultProviderConcurrency: 1,
    providerConcurrency: {wikimedia: 1, "commons-agency": 1},
    search: async job => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      const providerActive = (perProvider.get(job.providerId) || 0) + 1;
      perProvider.set(job.providerId, providerActive);
      maxPerProvider.set(job.providerId, Math.max(maxPerProvider.get(job.providerId) || 0, providerActive));
      await new Promise(resolve => setTimeout(resolve, 4));
      perProvider.set(job.providerId, perProvider.get(job.providerId) - 1);
      active -= 1;
      return search(job);
    },
  }));
  assert.equal(result.status, "succeeded");
  assert.equal(maxActive, 2, "the scheduler fills the global slots while preserving both provider caps");
  assert([...maxPerProvider.values()].every(value => value <= 1));
});

test("a failed slice consumer degrades to batch fallback without failing S12", async () => {
  const {plan, providers} = makePlan({slotCount: 1, providers: [providerA]});
  let consumerCalls = 0;
  const result = await harvestPoolFirst(harvestArgs(plan, providers, {
    concurrency: 1,
    onSliceSealed: async () => {
      consumerCalls += 1;
      throw Object.assign(new Error("S14 strips route failed"), {code: "POOL_SLICE_STRIPS_FAILED"});
    },
  }));
  assert.equal(result.status, "succeeded", "slice consumer errors select the complete-batch S13-S15 path");
  assert.ok(result.batch?.poolBatchComplete);
  assert.ok(consumerCalls > 0);
  assert.ok(Object.values(result.sliceConsumerFailures).every(row => row.code === "POOL_SLICE_STRIPS_FAILED"));
  assert.ok(Object.values(result.checkpoint.deliveredSlices).some(row => row.consumerFailure?.code === "POOL_SLICE_STRIPS_FAILED"));
});

test("pool harvest normalizes record URL queries and rejects one credentialed candidate", async () => {
  const {plan, providers} = makePlan({slotCount: 1, providers: [providerA]});
  const result = await harvestPoolFirst(harvestArgs(plan, providers, {
    concurrency: 1,
    queryJobsForSlot: (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: 1}],
    search: async job => {
      const {candidates} = await mockSearch()(job);
      return {candidates: [
        {...candidates[0], id: `${job.providerId}:${job.requestId}:accepted`, recordUrl: "https://example.test/records/accepted?source=feed#item"},
        {...candidates[0], id: `${job.providerId}:${job.requestId}:rejected`, recordUrl: "https://user:secret@example.test/records/rejected"},
      ], totalAvailable: 2};
    },
  }));
  assert.equal(result.status, "succeeded");
  const candidates = Object.values(result.batch.items).flatMap(item => item.candidates);
  assert.ok(candidates.length > 0);
  assert.ok(candidates.every(candidate => candidate.recordUrl === "https://example.test/records/accepted"));
  const rejected = result.batch.providerPassMatrix.flatMap(row => row.requests).flatMap(row => row.candidateRejections || []);
  assert.ok(rejected.length > 0);
  assert.ok(rejected.every(row => row.code === "POOL_CANDIDATE_RECORD_URL_REJECTED" && /^[a-f0-9]{64}$/.test(row.candidateIdSha256)));
});

test("S12 output identity invalidates published batch and resumable checkpoint reuse", async () => {
  const {plan, providers} = makePlan({slotCount: 1, providers: [providerA]});
  const currentIdentity = HEX("a");
  const priorIdentity = HEX("b");
  const result = await harvestPoolFirst(harvestArgs(plan, providers, {s12ReuseIdentitySha256: currentIdentity}));
  assert.equal(result.status, "succeeded");
  assert.equal(result.batch.s12ReuseIdentitySha256, currentIdentity);
  assert.equal(poolBatchMatchesPlan(result.batch, plan, currentIdentity), true);
  assert.equal(poolBatchMatchesPlan(result.batch, plan, priorIdentity), false, "the unchanged plan cannot reuse an output produced by different S12 code");
  let redispatched = 0;
  const resumed = await harvestPoolFirst(harvestArgs(plan, providers, {
    s12ReuseIdentitySha256: priorIdentity,
    priorCheckpoint: result.checkpoint,
    search: async job => { redispatched += 1; return mockSearch()(job); },
  }));
  assert.notEqual(resumed.checkpoint.inputIdentitySha256, result.checkpoint.inputIdentitySha256, "the changed engine identity invalidates checkpoint reuse too");
  assert.ok(redispatched > 0, "changed S12 code cannot reuse completed request rows from the old checkpoint");
});

test("sealed pool slices overlap sourcing, resume by seal hash, and stop the reviewed beat media rung", async () => {
  const {plan, providers} = makePlan({slotCount: 2, providers: [providerA]});
  plan.items[1].beatId = plan.items[0].beatId;
  plan.items[1].scriptBeatId = plan.items[0].scriptBeatId;
  plan.coverageEntities[0].beatIds = [plan.items[0].scriptBeatId];
  plan.coverageEntitiesSha256 = hashCanonical(plan.coverageEntities);
  const sourcePlan = structuredClone(plan);
  for (const key of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete sourcePlan[key];
  sourcePlan.flowId = FLOW_IDS.POOL_FIRST;
  plan.sourcePlanSha256 = hashCanonical(sourcePlan);
  const startedAt = performance.now();
  let lastSearchFinishedAt = 0, reviewFinishedAt = 0, reviewCalls = 0, checkpoint = null;
  const search = async job => {
    await new Promise(resolve => setTimeout(resolve, job.passId === "1" && job.mediaType === "image" ? 5 : 35));
    lastSearchFinishedAt = performance.now();
    const id = `${job.providerId}:${job.requestId.slice(0, 12)}`;
    const candidates = [0, 1].map(index => ({
      id: `${id}:${index}`, provider: job.providerId, providerId: `${job.requestId.slice(0, 12)}:${index}`,
      title: `North Bay source ${job.passId}-${index}`, description: "A source record for a survey route.",
      mediaType: job.mediaType, previewUrl: `https://example.test/preview/${id}-${index}.jpg`,
      downloadUrl: `https://example.test/media/${id}-${index}.jpg`, recordUrl: `https://example.test/records/${id}-${index}`,
      creator: "Fixture source", rawRights: "CC BY 4.0", license: "cc-by", rightsStatus: "review-required", attribution: "Fixture source credit",
    }));
    return {candidates, totalAvailable: candidates.length, responseShape: "timing-simulation.v1", next: null};
  };
  const onSliceSealed = async seal => {
    reviewCalls += 1;
    await new Promise(resolve => setTimeout(resolve, 8));
    if (!reviewFinishedAt) reviewFinishedAt = performance.now();
    const passingCandidates = seal.mediaType === "image" ? seal.candidates.slice(0, 2).map(candidate => ({
      allocationId: "allocation-1", candidateId: candidate.id, passing: true,
      reviewedContentSha256: candidate.contentSha256, reviewDecisionSha256: sha(`review:${seal.sealSha256}:${candidate.id}`),
    })) : [];
    return {passingCandidates};
  };
  const result = await harvestPoolFirst(harvestArgs(plan, providers, {
    concurrency: 1,
    queryJobsForSlot: (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: pass.pass === 1 ? 1 : 3}],
    onSliceSealed, search, writeCheckpoint: value => { checkpoint = value; },
  }));
  assert.equal(result.status, "succeeded");
  assert.ok(reviewCalls > 0);
  assert.ok(reviewFinishedAt < lastSearchFinishedAt, "review of a sealed slice completes while later provider requests are still sourcing");
  assert.ok(result.earlyStoppedJobs > 0, "once two exact-content passing candidates exist, pending image queries stop");
  assert.ok(result.batch.providerPassMatrix.flatMap(row => row.requests).some(row => row.status === "early-stopped"));
  assert.ok(result.batch.providerPassMatrix.flatMap(row => row.requests).filter(row => row.status === "early-stopped").every(row => row.earlyStopProof.mediaType === "image"));
  assert.ok(Object.entries(checkpoint.stoppedAllocations).some(([key, proof]) => key === "allocation-2\u0000image" && proof.schemaVersion === "pool-review-beat-quota-stop.v1" && proof.beatId === "beat-1"), "passing candidates for allocation one stop pending same-beat allocation two sourcing too");
  assert.equal(checkpoint.sealedSlices && Object.keys(checkpoint.sealedSlices).length, result.sealedSliceCount);
  const sealSha = Object.values(checkpoint.sealedSlices)[0].sealSha256;

  let replayCalls = 0;
  const replay = await harvestPoolFirst(harvestArgs(plan, providers, {
    concurrency: 1, priorCheckpoint: checkpoint,
    queryJobsForSlot: (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: pass.pass === 1 ? 1 : 3}],
    onSliceSealed: async seal => { replayCalls += 1; assert.equal(seal.sealSha256, checkpoint.sealedSlices[seal.sliceKey].sealSha256); return {passingCandidates: []}; },
  }));
  assert.equal(replay.status, "succeeded");
  assert.equal(replayCalls, 0, "delivered slices are not reviewed again when their sealed identity is current");
  assert.ok(sealSha);
  assert.ok(performance.now() - startedAt > 0);
});

test("resumed terminal tiers are promoted until work is dispatchable instead of idling", async () => {
  const providers = [providerA, providerB, ...["w218-fixture-a", "w218-fixture-b", "w218-fixture-c", "w218-fixture-d"].map(id => ({id, capabilities: ["image"], capabilityProfile: {strengths: ["historical", "modern-generic", "maps-documents", "people-events", "scientific-space"], tier: "open-media-api"}}))];
  const {plan} = makePlan({slotCount: 1, providers});
  const queryJobsForSlot = (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: pass.pass === 1 ? 1 : 3}];
  const args = harvestArgs(plan, providers, {queryJobsForSlot, search: async job => mockSearch()(job)});
  const complete = await harvestPoolFirst(args);
  assert.equal(complete.status, "succeeded");
  const jobs = buildPoolSearchJobs({plan, providersFor: providerResolver(providers), queryJobsForSlot, maxResults: 80});
  const tiers = [...new Set(jobs.map(job => Number(job.plannerTier)))].sort((a, b) => a - b);
  assert.ok(tiers.length >= 2, `fixture has coarse first and later tiers: ${tiers.join(",")}`);
  const keepThrough = tiers.at(-2);
  const resumedCheckpoint = structuredClone(complete.checkpoint);
  resumedCheckpoint.completedJobs = Object.fromEntries(Object.entries(resumedCheckpoint.completedJobs).filter(([requestId]) => {
    const job = jobs.find(row => row.requestId === requestId);
    return job && Number(job.plannerTier) <= keepThrough;
  }));
  const retainedRequestIds = new Set(Object.keys(resumedCheckpoint.completedJobs));
  resumedCheckpoint.completedRequests = Object.fromEntries(Object.entries(resumedCheckpoint.completedRequests).filter(([requestKey]) => {
    const dependents = jobs.filter(job => job.providerRequestKey === requestKey);
    return dependents.length > 0 && dependents.every(job => retainedRequestIds.has(job.requestId));
  }));
  const {checkpointSha256: _priorHash, ...checkpointBody} = resumedCheckpoint;
  resumedCheckpoint.checkpointSha256 = hashCanonical(checkpointBody);

  let resumedSearches = 0;
  const resumed = await harvestPoolFirst(harvestArgs(plan, providers, {
    queryJobsForSlot,
    priorCheckpoint: resumedCheckpoint,
    timeBudget: {defaultMsPerPlannedJob: 250, runDeadlineMs: 1000, maxDeferAttempts: 3, perProviderMs: {}},
    search: async job => { resumedSearches += 1; return mockSearch()(job); },
  }));
  assert.equal(resumed.status, "succeeded", `an idle active tier must be promoted/requeued without reaching the run deadline: ${JSON.stringify({failure: resumed.failure, providerFailures: resumed.providerFailures?.slice(0, 3)})}`);
  assert.ok(resumedSearches > 0, "the remaining planner tier is dispatched");
});

test("detached slice consumer review gates later tiers and applies its real passing outcome", async () => {
  const {plan, providers} = makePlan({slotCount: 1, providers: [providerA]});
  let releaseReview;
  let reviewStarted;
  const started = new Promise(resolve => { reviewStarted = resolve; });
  const reviewGate = new Promise(resolve => { releaseReview = resolve; });
  let higherTierStarts = 0;
  let checkpoint = null;
  const queue = createPoolSliceConsumerQueue({
    consume: async ({seal}) => {
      reviewStarted(seal);
      await reviewGate;
      const passingCandidates = seal.candidates.slice(0, 2).flatMap(candidate => candidate.allocationAliases.slice(0, 1).map(alias => ({
        allocationId: alias.allocationId,
        beatId: alias.beatId,
        candidateId: candidate.id,
        passing: true,
        reviewedContentSha256: candidate.contentSha256,
        reviewDecisionSha256: sha(`detached-review:${seal.sealSha256}:${candidate.id}`),
      })));
      return {ok: true, passingCandidates};
    },
    onResult: (_value, result) => result,
  });
  const search = async job => {
    if (Number(job.plannerTier) > 1) higherTierStarts += 1;
    const id = `${job.providerId}:${job.requestId.slice(0, 12)}`;
    const candidates = [0, 1].map(index => ({
      id: `${id}:${index}`, provider: job.providerId, providerId: `${job.requestId.slice(0, 12)}:${index}`,
      title: `North Bay source ${index}`, description: "A source record for a survey route.", mediaType: job.mediaType,
      previewUrl: `https://example.test/preview/${id}-${index}.jpg`, downloadUrl: `https://example.test/media/${id}-${index}.jpg`,
      recordUrl: `https://example.test/records/${id}-${index}`, creator: "Fixture source", rawRights: "CC BY 4.0",
      license: "cc-by", rightsStatus: "review-required", attribution: "Fixture source credit",
    }));
    return {candidates, totalAvailable: candidates.length, responseShape: "detached-review-test.v1", next: null};
  };
  const resultPromise = harvestPoolFirst(harvestArgs(plan, providers, {
    concurrency: 1,
    search,
    queryJobsForSlot: (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: pass.pass === 1 ? 1 : 3}],
    onSliceSealed: seal => queue.enqueue({seal}),
    sliceReviewWaitMs: 1000,
    writeCheckpoint: value => { checkpoint = value; },
  }));
  const seal = await started;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(higherTierStarts, 0, "S12 holds the next planner tier while the queued reviewer has not returned");
  releaseReview();
  const result = await resultPromise;
  await queue.drain();
  assert.equal(result.status, "succeeded");
  assert.ok(Object.keys(checkpoint.stoppedAllocations || {}).length > 0, "the consumer's actual passing rows create stop-quota proof");
  assert.ok(result.earlyStoppedJobs > 0, "reviewed passing candidates stop later same-allocation sourcing");
  assert.ok(seal.sealSha256);
});

test("slice review timeout widens the planner tier within its configured wait", async () => {
  const {plan, providers} = makePlan({slotCount: 1, providers: [providerA]});
  let higherTierStarts = 0;
  const started = performance.now();
  const result = await harvestPoolFirst(harvestArgs(plan, providers, {
    concurrency: 1,
    queryJobsForSlot: (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: pass.pass === 1 ? 1 : 3}],
    sliceReviewWaitMs: 25,
    onSliceSealed: () => new Promise(() => {}),
    search: async job => {
      if (Number(job.plannerTier) > 1) higherTierStarts += 1;
      return mockSearch()(job);
    },
  }));
  assert.equal(result.status, "succeeded");
  assert.ok(higherTierStarts > 0, "timed-out review widens and dispatches later tiers");
  assert.ok(performance.now() - started < 500, "the per-slice review timeout bounds the scheduler wait");
});

test("provider/pass defers stay typed and cannot publish a partial batch", async () => {
  const {plan, providers} = makePlan({slotCount: 1, providers: [providerA]});
  const result = await harvestPoolFirst(harvestArgs(plan, providers, {
    concurrency: 1,
    search: async () => { throw Object.assign(new Error("mock rate limit"), {status: 429, retryAfterMs: 5_000}); },
  }));
  assert.equal(result.status, "deferred");
  assert.equal(result.batch, null);
  assert.ok(result.providerFailures.every(row => row.kind === "provider-defer" && row.deferClass === "quota" && Number.isFinite(Date.parse(row.eligibleAt))));
  let publishCalls = 0;
  assert.throws(() => publishCompletePoolBatch(result, () => { publishCalls += 1; }), error => error.code === "S12_POOL_HARVEST_DEFERRED");
  assert.equal(publishCalls, 0);
});

test("bounded deferred retries become proven zero-hit outcomes and allow complete publication", async () => {
  const {plan, providers} = makePlan({slotCount: 1, providers: [providerA]});
  let clock = Date.UTC(2026, 8, 28, 12, 0, 0);
  let checkpoint = null;
  const search = async () => { throw Object.assign(new Error("mock temporary transport failure"), {code: "ETIMEDOUT"}); };
  const onlyFirstChoice = (_, slot, pass) => pass.pass === 1
    ? [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: 1}]
    : [];
  const first = await harvestPoolFirst(harvestArgs(plan, providers, {
    queryJobsForSlot: onlyFirstChoice, timeBudget: {maxDeferAttempts: 2, runDeadlineMs: 100}, now: () => clock,
    writeCheckpoint: value => { checkpoint = value; }, search,
  }));
  assert.equal(first.status, "deferred");
  const nextEligibleAt = Math.max(...Object.values(checkpoint.deferredJobs).map(row => Date.parse(row.defer.eligibleAt)));
  clock = nextEligibleAt + 1;
  const exhausted = await harvestPoolFirst(harvestArgs(plan, providers, {
    queryJobsForSlot: onlyFirstChoice, timeBudget: {maxDeferAttempts: 2, runDeadlineMs: 100}, now: () => clock,
    priorCheckpoint: checkpoint, writeCheckpoint: value => { checkpoint = value; }, search,
  }));
  assert.equal(exhausted.status, "succeeded");
  assert.ok(exhausted.batch.poolBatchComplete);
  assert.ok(exhausted.providerFailures.length > 0);
  assert.ok(exhausted.providerFailures.every(row => row.proof?.attempts === 2 && row.proof?.deferClass === "transport"));
  assert.ok(exhausted.batch.providerPassMatrix.every(row => row.requests.every(request => request.status === "provider-exhausted" && request.returnedCount === 0)));
});

test("exact pool checkpoint resume skips completed requests and retries only the eligible defer", async () => {
  const {plan, providers} = makePlan({slotCount: 1, providers: [providerA]});
  let clock = Date.UTC(2026, 8, 28, 12, 0, 0);
  let firstCalls = 0;
  let checkpoint = null;
  const first = await harvestPoolFirst(harvestArgs(plan, providers, {
    concurrency: 1,
    now: () => clock,
    writeCheckpoint: value => { checkpoint = value; },
    search: async job => {
      firstCalls += 1;
      if (job.passId === "2") throw Object.assign(new Error("mock temporary transport failure"), {code: "ETIMEDOUT"});
      return mockSearch()(job);
    },
  }));
  assert.equal(first.status, "deferred");
  assert.equal(firstCalls, 6, "each available still, clip, and map fallback is checkpointed independently");
  assert.equal(checkpoint.checkpointSha256, first.checkpoint.checkpointSha256);
  const completedId = Object.keys(checkpoint.completedJobs)[0];
  const deferredRow = Object.values(checkpoint.deferredJobs)[0];
  clock = Date.parse(deferredRow.defer.eligibleAt) + 1;

  let resumedCalls = 0;
  const resumed = await harvestPoolFirst(harvestArgs(plan, providers, {
    concurrency: 1,
    now: () => clock,
    priorCheckpoint: checkpoint,
    writeCheckpoint: value => { checkpoint = value; },
    search: async job => { resumedCalls += 1; return mockSearch()(job); },
  }));
  assert.equal(resumed.status, "succeeded");
  assert.equal(resumedCalls, 3, "only the deferred still, clip, and map requests are retried");
  assert.ok(Object.hasOwn(resumed.checkpoint.completedJobs, completedId));
  assert.equal(Object.keys(resumed.checkpoint.deferredJobs).length, 0);
  assert.ok(resumed.batch.providerPassMatrix.every(row => row.status === "complete"));
});

test("coverage inventory is metadata-only and S12 follows the current W103 decision", async () => {
  const {plan} = makePlan({slotCount: 1, providers: [providerA]});
  const inventory = createPoolCoverageInventory(plan);
  assert.equal(inventory.flowId, FLOW_IDS.POOL_FIRST);
  assert.equal(inventory.coverageEntitiesSha256, plan.coverageEntitiesSha256);
  assert.ok(Object.values(inventory.entities).every(entity => !Object.hasOwn(entity, "candidates")));
  const selection = resolveMediaFlow({requestedFlowId: FLOW_IDS.POOL_FIRST});
  if (selection.ok) {
    assert.equal(selectS12Flow(plan), FLOW_IDS.POOL_FIRST);
    assert.equal(await dispatchS12CandidateFlow({plan, legacy: () => "legacy", pool: () => "pool"}), "pool");
  } else {
    assert.equal(selection.code, "POOL_FIRST_NOT_SELECTABLE");
    assert.throws(() => selectS12Flow(plan), error => error.code === "POOL_FIRST_NOT_SELECTABLE");
    await assert.rejects(dispatchS12CandidateFlow({plan, legacy: () => null, pool: () => null}), error => error.code === "POOL_FIRST_NOT_SELECTABLE");
  }
});

test("S12 adapter validation respects current W103 evidence before acquisition", () => {
  const {plan} = makePlan({slotCount: 1, providers: [providerA]});
  const result = validateCandidatesInput({
    runIdentity: "pool-fixture-run",
    projectIdentity: "pool-fixture-project",
    episodeIdentity: "pool-fixture-episode",
    expectedHead: "a".repeat(40),
    actualHead: "a".repeat(40),
    review: {stageId: "S11", status: "succeeded"},
    plan: {stageId: "S09", status: "succeeded", plan},
    preflight: {stageId: "S08", status: "succeeded"},
  });
  if (resolveMediaFlow({requestedFlowId: FLOW_IDS.POOL_FIRST}).ok) {
    assert.equal(result.errors.some(error => error.includes("POOL_FIRST_NOT_SELECTABLE")), false);
  } else {
    assert.equal(result.valid, false);
    assert.ok(result.errors.some(error => error.includes("POOL_FIRST_NOT_SELECTABLE")));
  }
});
