import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {buildPoolSearchJobs, harvestPoolFirst} from "./lib/media_pool_adapter.mjs";
import {createCoalescedCheckpointWriter, readPoolSourcingPolicy} from "./lib/coalesced_checkpoint_writer.mjs";
import {candidateBatchPoolBinding, computeBatchHash} from "./lib/batch_hash.mjs";
import {FLOW_IDS, hashCanonical} from "./lib/media_flow_identity.mjs";
import {assignGlobally, semanticPassGraph} from "./lib/selection_graph.mjs";
import {consumePoolSlice, createPoolSliceConsumerQueue, mergePoolSliceS14Annotations, poolSliceReviewCallback, poolStreamReviewDirectory, readPoolStreamingPolicy} from "./lib/pool_slice_stream.mjs";
import {writeJson} from "./lib/files.mjs";
import {redactPersistedSecrets} from "./lib/secret_redaction.mjs";
import {preparePoolSliceReview, validatePoolSliceReviewOutput} from "./pool_slice_review.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const hex = character => character.repeat(64);
const FIXTURE_EPISODE = `EP${String(100 + (process.pid % 900)).padStart(3, "0")}`;
const fixtureScratch = path.join(process.cwd(), ".tmp");
fs.mkdirSync(fixtureScratch, {recursive: true});
const fixtureRoot = fs.mkdtempSync(path.join(fixtureScratch, "w193-pool-slice-"));
const fixtureRoots = [fixtureRoot];

function makePlan() {
  const items = [0, 1].map(index => ({
    name: `allocation-${index + 1}`,
    beatId: `beat-${index + 1}`,
    scriptBeatId: `beat-${index + 1}`,
    allocationId: `allocation-${index + 1}`,
    rung: 1,
    tier: "open-media-api",
    lane: "visual-primary",
    productionClass: "documentary-context",
    sourcingProfile: "contextual-default",
    evidenceIntent: "review the exact current visual source",
    timelineStartSec: index * 5,
    timelineEndSec: (index + 1) * 5,
    fallbackLadder: ["open-media-api"],
    excludedTierRationales: {},
    outcome: "selected",
    fallbackTerminal: null,
    intendedUse: "Show a survey route near the harbor.",
    narrativeContext: "A field team maps the harbor edge.",
    visualIntent: "A survey route and a harbor edge.",
    mustShow: ["survey route"],
    mustAvoid: ["unrelated skylines"],
    mediaType: "image",
    searchPasses: [{pass: 1, role: "literal-subject", rationale: "Search the named subject first.", queries: [`harbor route ${index + 1}`]}],
  }));
  const coverageEntities = [{
    entityId: "entity-harbor-route",
    type: "place",
    normalizedLabel: "harbor survey route",
    priority: 1,
    evidenceClass: "verified-source",
    sourceIds: ["source-fixture"],
    claimIds: ["claim-fixture"],
    allocationIds: items.map(item => item.allocationId),
    beatIds: items.map(item => item.scriptBeatId),
  }];
  const plan = {
    schemaVersion: 3,
    episode: FIXTURE_EPISODE,
    flowId: FLOW_IDS.POOL_FIRST,
    items,
    coverageEntities,
    flowIdentitySha256: hex("1"),
    sourceLedgerSha256: hex("2"),
    coverageEntitiesSha256: hashCanonical(coverageEntities),
    coverageProjectionVersion: 1,
  };
  const source = structuredClone(plan);
  for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete source[field];
  source.flowId = FLOW_IDS.POOL_FIRST;
  plan.sourcePlanSha256 = hashCanonical(source);
  return plan;
}

function harvestArgs(plan, onSliceSealed = null) {
  const provider = {id: "pixabay", capabilities: ["image", "video", "map"]};
  const mapProvider = {id: "wikimedia", capabilities: ["image", "video", "map"]};
  return {
    plan,
    providersFor: () => [provider, mapProvider],
    search: async job => ({
      candidates: [{
        id: `${job.providerId}:${job.sourceSlot.allocationId}:${job.searchMediaType}`,
        provider: job.providerId,
        providerId: `${job.sourceSlot.allocationId}:${job.searchMediaType}`,
        title: "Harbor survey route",
        description: "A survey route along a harbor edge.",
        mediaType: job.mediaType,
        previewUrl: `https://example.test/preview/${job.sourceSlot.allocationId}-${job.searchMediaType}.jpg`,
        downloadUrl: `https://example.test/media/${job.sourceSlot.allocationId}-${job.searchMediaType}.jpg`,
        recordUrl: `https://example.test/records/${job.sourceSlot.allocationId}-${job.searchMediaType}`,
        creator: "Fixture archive",
        rawRights: "CC BY 4.0",
        license: "cc-by",
        rightsStatus: "usable",
        attribution: "Fixture archive",
      }],
    }),
    hashCandidateContent: async candidate => sha(`fixture-bytes:${candidate.id}`),
    isApiSlot: () => true,
    maxResults: 12,
    concurrency: 2,
    timeBudget: {defaultMsPerPlannedJob: 100, runDeadlineMs: 5000, maxDeferAttempts: 2, perProviderMs: {}},
    producerAgent: "pool-slice-fixture",
    producerRunId: "fixture-producer-run",
    planPath: "build/media_plan.json",
    planContentSha256: sha("fixture-plan-content"),
    ...(onSliceSealed ? {onSliceSealed} : {}),
  };
}

function makeStageRunner(root, calls) {
  return async (stage, {reviewDirectory, seal, batch}) => {
    calls.push(stage);
    const write = (relative, value) => writeJson(path.join(reviewDirectory, relative), value);
    if (stage === "S13") {
      write("pool_index.json", {kind: "fixture-pool-index", sourceSealSha256: seal.sealSha256});
      write("pool_overflow.json", {kind: "fixture-pool-overflow", sourceSealSha256: seal.sealSha256});
      write("shortlist.json", {
        schemaVersion: "pool-shortlist.v1",
        episode: batch.episode,
        batchHash: batch.batchHash,
        items: Object.fromEntries(Object.entries(batch.items).map(([name, record]) => [name, record.candidates.map(candidate => candidate.id)])),
      });
    } else if (stage === "S14") {
      const candidatesFile = path.join(reviewDirectory, "candidates.json");
      const annotated = JSON.parse(fs.readFileSync(candidatesFile, "utf8"));
      for (const record of Object.values(annotated.items)) for (const candidate of record.candidates) {
        const extension = candidate.mediaType === "video" ? "strip" : "preview";
        const artifactFile = path.join(reviewDirectory, "artifacts", `${sha(candidate.id)}.${extension}.jpg`);
        fs.mkdirSync(path.dirname(artifactFile), {recursive: true});
        fs.writeFileSync(artifactFile, `fixture-review-artifact:${candidate.id}`);
        const field = candidate.mediaType === "video" ? "localStrip" : "localPreview";
        candidate[field] = path.relative(root, artifactFile).replaceAll("\\", "/");
        candidate.reviewEvidence = {
          batchHash: batch.batchHash,
          candidateId: candidate.id,
          artifactSha256: sha(fs.readFileSync(artifactFile)),
          sourceKey: sha(candidate.id),
          mediaSha256: candidate.contentSha256,
        };
      }
      writeJson(candidatesFile, annotated);
    } else if (stage === "S15") {
      const shortlist = JSON.parse(fs.readFileSync(path.join(reviewDirectory, "shortlist.json"), "utf8"));
      write("selections.json", {schemaVersion: 1, batchHash: batch.batchHash, reviewerRole: "independent-media-critic", items: Object.fromEntries(Object.keys(shortlist.items).map(name => [name, {pick: batch.items[name].candidates[0].id}]))});
    }
    return {ok: true};
  };
}

test("sealed-slice S13-S15 is resumable and preserves S12 batch identity and final assignment", async () => {
  const plan = makePlan();
  const batchMode = await harvestPoolFirst(harvestArgs(plan));
  const calls = [];
  const delivered = [];
  const stageRunner = makeStageRunner(fixtureRoot, calls);
  const streamed = await harvestPoolFirst(harvestArgs(plan, async (seal) => {
    delivered.push(seal);
    const reviewDirectory = poolStreamReviewDirectory(fixtureRoot, plan.episode, seal.inputIdentitySha256, seal.sliceKey);
    const consumed = await consumePoolSlice({
      root: fixtureRoot,
      episode: plan.episode,
      seal,
      plan,
      reviewDirectory,
      producerAgent: "pool-slice-fixture",
      producerRunId: "fixture-producer-run",
      planContentSha256: sha("fixture-plan-content"),
      runStage: stageRunner,
    });
    assert.equal(consumed.ok, true);
    return undefined;
  }));

  assert.equal(batchMode.status, "succeeded");
  assert.equal(streamed.status, "succeeded");
  assert.equal(streamed.sealedSliceCount, delivered.length);
  assert.ok(delivered.length > 0);
  const resumedDeliveries = [];
  const resumed = await harvestPoolFirst({...harvestArgs(plan, async seal => { resumedDeliveries.push(seal.sliceKey); }), priorCheckpoint: streamed.checkpoint});
  assert.equal(resumed.status, "succeeded");
  assert.equal(resumedDeliveries.length, delivered.length, "a delivery marker cannot suppress incomplete downstream consumers after resume");
  assert.equal(new Set(resumedDeliveries).size, resumedDeliveries.length);
  assert.deepEqual([...new Set(calls)], ["S13", "S14", "S15"]);
  const completeBatch = raw => {
    const batch = redactPersistedSecrets(structuredClone(raw), {root: fixtureRoot});
    batch.batchHash = computeBatchHash(batch);
    return batch;
  };
  const streamedComplete = completeBatch(streamed.batch);
  const batchModeComplete = completeBatch(batchMode.batch);
  assert.equal(streamedComplete.batchHash, batchModeComplete.batchHash, "the callback cannot early-stop or change immutable S12 output");
  assert.deepEqual(candidateBatchPoolBinding(streamedComplete), candidateBatchPoolBinding(batchModeComplete));

  const firstSeal = delivered[0];
  const reviewDirectory = poolStreamReviewDirectory(fixtureRoot, plan.episode, firstSeal.inputIdentitySha256, firstSeal.sliceKey);
  const repeatCalls = [];
  const repeated = await consumePoolSlice({
    root: fixtureRoot,
    episode: plan.episode,
    seal: firstSeal,
    plan,
    reviewDirectory,
    producerAgent: "pool-slice-fixture",
    producerRunId: "fixture-producer-run",
    planContentSha256: sha("fixture-plan-content"),
    runStage: async (...args) => { repeatCalls.push(args[0]); return stageRunner(...args); },
  });
  assert.equal(repeated.ok, true);
  assert.deepEqual(repeatCalls, [], "unchanged completed slice consumers do no duplicate work");

  const streamDirectory = path.dirname(path.dirname(reviewDirectory));
  const payload = firstSeal;
  const payloadSha256 = hashCanonical(payload);
  const artifactFile = path.join(streamDirectory, `${firstSeal.sealSha256}.json`);
  writeJson(artifactFile, {schemaVersion: 1, kind: "pool-slice-stream-artifact.v1", sourceSealSha256: firstSeal.sealSha256, payloadSha256, payload});
  const streamRow = {
    sliceKey: firstSeal.sliceKey,
    inputIdentitySha256: firstSeal.inputIdentitySha256,
    sourceSealSha256: firstSeal.sealSha256,
    payloadSha256,
    artifactPath: path.relative(fixtureRoot, artifactFile).replaceAll("\\", "/"),
    artifactSha256: sha(fs.readFileSync(artifactFile)),
    reviewStatus: "s13-s15-stream-consumed",
  };
  const sliceReview = preparePoolSliceReview({root: fixtureRoot, episode: plan.episode, reviewDirectory});
  assert.equal(validatePoolSliceReviewOutput(sliceReview), true, "S15 slice review covers every shortlisted allocation");
  const merged = mergePoolSliceS14Annotations({root: fixtureRoot, episode: plan.episode, inputIdentitySha256: firstSeal.inputIdentitySha256, batch: streamedComplete, slices: [streamRow]});
  assert.ok(merged.reusedCandidates > 0, "only byte-verified S14 slice annotations are carried forward");
  assert.equal(merged.batch.batchHash, streamedComplete.batchHash);
  assert.equal(computeBatchHash(merged.batch), streamedComplete.batchHash);

  const assignmentFor = batch => {
    const names = Object.keys(batch.items).sort();
    const verdicts = Object.fromEntries(names.map(name => [name, batch.items[name].candidates.map((candidate, index) => ({
      id: candidate.id,
      contentHash: candidate.contentSha256,
      weighted: 100 - index,
      mediaType: candidate.mediaType,
      passesFloor: true,
      passesTolerance: true,
    }))]));
    return assignGlobally(semanticPassGraph(verdicts, names));
  };
  assert.deepEqual(assignmentFor(merged.batch), assignmentFor(batchModeComplete), "full-batch S15 assignment remains deterministic after slice S14 work");
});

test("pool checkpoint writes coalesce to the newest snapshot and flush the final state", () => {
  assert.deepEqual(readPoolSourcingPolicy(fixtureRoot), {checkpointCoalesceMs: 2000, maxConcurrentSliceConsumers: 1, sliceReviewWaitMs: 600_000});
  writeJson(path.join(fixtureRoot, "build", "runtime", "pool_streaming.json"), {schemaVersion: 1, s12ToS15StreamingEnabled: true, checkpointCoalesceMs: 750, maxConcurrentSliceConsumers: 2, sliceReviewWaitMs: 125});
  assert.deepEqual(readPoolSourcingPolicy(fixtureRoot), {checkpointCoalesceMs: 750, maxConcurrentSliceConsumers: 2, sliceReviewWaitMs: 125});
  const scheduled = [];
  const cleared = [];
  const writes = [];
  const writer = createCoalescedCheckpointWriter({
    intervalMs: 2000,
    write: value => writes.push(value),
    setTimer: callback => { scheduled.push(callback); return scheduled.length; },
    clearTimer: handle => cleared.push(handle),
  });
  writer.write({sequence: 1});
  writer.write({sequence: 2});
  assert.equal(writes.length, 0);
  scheduled[0]();
  assert.deepEqual(writes, [{sequence: 2}]);
  writer.write({sequence: 3});
  writer.flush();
  assert.deepEqual(writes, [{sequence: 2}, {sequence: 3}]);
  assert.deepEqual(cleared, [2]);
});

test("slice consumers enqueue without blocking S12 and execute serially", async () => {
  const events = [];
  let releaseFirst;
  const firstStageGate = new Promise(resolve => { releaseFirst = resolve; });
  let active = 0;
  let maximumActive = 0;
  const queue = createPoolSliceConsumerQueue({
    consume: async value => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      events.push(`start-${value}`);
      if (value === 1) await firstStageGate;
      events.push(`end-${value}`);
      active -= 1;
      return {ok: true};
    },
    onResult: async value => { events.push(`complete-${value}`); },
  });
  const firstResult = queue.enqueue(1);
  queue.enqueue(2);
  events.push("S12-continued");
  assert.equal(events[0], "S12-continued", "the sealed-slice callback returns before stage processes finish");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events.slice(0, 2), ["S12-continued", "start-1"]);
  releaseFirst();
  await queue.drain();
  assert.deepEqual(await firstResult, {ok: true}, "enqueue resolves with the actual consumer result after result persistence");
  assert.deepEqual(events.slice(1), ["start-1", "end-1", "complete-1", "start-2", "end-2", "complete-2"]);
  assert.equal(maximumActive, 1, "stage-journal writers remain serialized across slices");

  let boundedActive = 0, boundedMaximum = 0, releaseBounded;
  const boundedGate = new Promise(resolve => { releaseBounded = resolve; });
  const configuredConcurrency = readPoolSourcingPolicy(fixtureRoot).maxConcurrentSliceConsumers;
  const bounded = createPoolSliceConsumerQueue({
    maxConcurrent: configuredConcurrency,
    consume: async () => { boundedActive += 1; boundedMaximum = Math.max(boundedMaximum, boundedActive); await boundedGate; boundedActive -= 1; return {ok: true}; },
    onResult: async () => {},
  });
  bounded.enqueue(1); bounded.enqueue(2); bounded.enqueue(3);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(boundedMaximum, configuredConcurrency);
  releaseBounded();
  await bounded.drain();
  assert.ok(boundedMaximum <= configuredConcurrency, "configured consumer concurrency remains a hard upper bound");
});

test("failed slice consumer selects batch fallback and stops later stream stages", async () => {
  const failureRoot = fs.mkdtempSync(path.join(fixtureScratch, "w193-pool-fallback-"));
  fixtureRoots.push(failureRoot);
  const plan = makePlan();
  let seal = null;
  await harvestPoolFirst(harvestArgs(plan, async current => { if (current.candidates.length && !seal) seal = current; return undefined; }));
  assert.ok(seal);
  const reviewDirectory = poolStreamReviewDirectory(failureRoot, plan.episode, seal.inputIdentitySha256, seal.sliceKey);
  const calls = [];
  const failed = await consumePoolSlice({
    root: failureRoot,
    episode: plan.episode,
    seal,
    plan,
    reviewDirectory,
    producerAgent: "pool-slice-fixture",
    producerRunId: "fixture-producer-run",
    planContentSha256: sha("fixture-plan-content"),
    runStage: async stage => { calls.push(stage); return {ok: false, error: "fixture stage unavailable"}; },
  });
  assert.deepEqual(calls, ["S13"]);
  assert.equal(failed.ok, false);
  assert.equal(failed.fallback, "batch");
  assert.equal(failed.failedStage, "S13");
});

test("default stream switch is on and an empty slice writes a typed review summary", () => {
  const policyRoot = path.join(fixtureRoot, "policy-root");
  assert.equal(readPoolStreamingPolicy(policyRoot).enabled, true, "streaming defaults on when no runtime override is present");
  writeJson(path.join(policyRoot, "build", "runtime", "pool_streaming.json"), {schemaVersion: 1, s12ToS15StreamingEnabled: false});
  const policy = readPoolStreamingPolicy(policyRoot);
  assert.equal(policy.enabled, false, "the runtime switch can disable streaming and retain batch fallback");
  assert.equal(poolSliceReviewCallback(policy, async () => {}), null, "disabled streaming must not register a slice review gate");
  const activeCallback = async () => {};
  assert.equal(poolSliceReviewCallback({enabled: true}, activeCallback), activeCallback, "enabled streaming retains its slice review callback");
  const reviewDirectory = path.join(fixtureRoot, "empty-slice", "review");
  const sheet = {schemaVersion: 2, episode: FIXTURE_EPISODE, items: {}};
  sheet.batchHash = computeBatchHash(sheet);
  writeJson(path.join(reviewDirectory, "candidates.json"), sheet);
  writeJson(path.join(reviewDirectory, "shortlist.json"), {batchHash: sheet.batchHash, items: {}});
  const review = preparePoolSliceReview({root: fixtureRoot, episode: FIXTURE_EPISODE, reviewDirectory});
  assert.equal(validatePoolSliceReviewOutput(review), true);
  assert.equal(JSON.parse(fs.readFileSync(review.selectionsFile, "utf8")).status, "no-reviewable-candidates");
});

test("disabled streaming widens S12 tiers within the scheduler budget", async () => {
  const fetchSource = fs.readFileSync(new URL("./fetch_history_media.mjs", import.meta.url), "utf8");
  assert.match(fetchSource, /onSliceSealed:\s*poolSliceReviewCallback\(streamPolicy,\s*publishSealedPoolSlice\)/,
    "the S12 producer must only register slice publication when streaming is enabled");
  const policyRoot = path.join(fixtureRoot, "disabled-review-budget");
  writeJson(path.join(policyRoot, "build", "runtime", "pool_streaming.json"), {
    schemaVersion: 1, s12ToS15StreamingEnabled: false, sliceReviewWaitMs: 1000,
  });
  const policy = readPoolStreamingPolicy(policyRoot);
  let reviewerCalls = 0, higherTierStarts = 0;
  const reviewer = () => { reviewerCalls += 1; return new Promise(() => {}); };
  const providers = [{id: "pixabay", capabilities: ["image", "video", "map"]}, {id: "wikimedia", capabilities: ["image", "video", "map"]},
    ...["disabled-stream-a", "disabled-stream-b", "disabled-stream-c"].map(id => ({id, capabilities: ["image"]}))];
  const plan = makePlan(), started = performance.now();
  const promise = harvestPoolFirst({...harvestArgs(plan, poolSliceReviewCallback(policy, reviewer)),
    providersFor: () => providers,
    sliceReviewWaitMs: 1000,
    queryJobsForSlot: (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: pass.pass === 1 ? 1 : 3}],
    search: async job => {
      if (Number(job.plannerTier) > 1) higherTierStarts += 1;
      return {candidates: [], totalAvailable: 0};
    },
  });
  let budgetTimer;
  const result = await Promise.race([promise, new Promise((_, reject) => {
    budgetTimer = setTimeout(() => reject(new Error("disabled S12 streaming waited on slice review")), 500);
  })]).finally(() => clearTimeout(budgetTimer));
  assert.equal(result.status, "succeeded");
  assert.equal(reviewerCalls, 0, "disabled streaming never starts its reviewer");
  assert.ok(higherTierStarts > 0, "later planner tiers dispatch without review gating");
  assert.ok(performance.now() - started < 500, "the idle window stays inside the scheduler budget");
});

test("tiered S12 seals 95 entities with exhausted failures and never widens passing tier-one reviews", async () => {
  const allocationItems = Array.from({length: 95}, (_, index) => ({
    name: `allocation-${String(index + 1).padStart(3, "0")}`,
    beatId: `beat-${String(index + 1).padStart(3, "0")}`,
    scriptBeatId: `beat-${String(index + 1).padStart(3, "0")}`,
    allocationId: `allocation-${String(index + 1).padStart(3, "0")}`,
    rung: 1, tier: "open-media-api", lane: "visual-primary", productionClass: "documentary-context",
    sourcingProfile: "contextual-default", evidenceIntent: "Review the exact current visual source.",
    timelineStartSec: index * 5, timelineEndSec: (index + 1) * 5, fallbackLadder: ["open-media-api"],
    excludedTierRationales: {}, outcome: "selected", fallbackTerminal: null,
    intendedUse: "Show workers at an outdoor site.", narrativeContext: "A field team prepares an outdoor work site.",
    visualIntent: "Workers inspect equipment at a work site.", mustShow: ["workers at the site"], mustAvoid: ["unrelated skylines"],
    mediaType: "image",
    searchPasses: [
      {pass: 1, role: "literal-subject", rationale: "Search the exact subject first.", queries: [`exact harbor route ${index + 1}`]},
      {pass: 2, role: "broader-context", rationale: "Broaden only after exact subject review fails.", queries: [`broader harbor survey ${index + 1}`]},
    ],
  }));
  const entities = allocationItems.map((item, index) => ({
    entityId: `entity-${String(index + 1).padStart(3, "0")}`, type: "place", normalizedLabel: `harbor route ${index + 1}`,
    priority: 1, evidenceClass: "verified-source", sourceIds: ["fixture-source"], claimIds: ["fixture-claim"],
    allocationIds: [item.allocationId], beatIds: [item.beatId],
  }));
  const plan = {
    schemaVersion: 3, episode: FIXTURE_EPISODE, flowId: FLOW_IDS.POOL_FIRST,
    items: allocationItems, coverageEntities: entities, flowIdentitySha256: hex("1"), sourceLedgerSha256: hex("2"),
    coverageEntitiesSha256: hashCanonical(entities), coverageProjectionVersion: 1,
  };
  const source = structuredClone(plan);
  for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete source[field];
  source.flowId = FLOW_IDS.POOL_FIRST;
  plan.sourcePlanSha256 = hashCanonical(source);

  const providers = [
    {id: "pexels", capabilities: ["image", "video", "map", "model3d", "document"]},
    {id: "openverse", capabilities: ["image", "video", "map", "model3d", "document"]},
  ];
  const requests = [];
  let simulatedFailures = 0;
  const started = Date.now();
  const result = await harvestPoolFirst({
    ...harvestArgs(plan),
    providersFor: () => providers,
    queryJobsForSlot: (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role,
      queryStage: pass.pass === 1 ? 1 : 3}],
    concurrency: 16, providerConcurrency: {pexels: 4, openverse: 4},
    timeBudget: {defaultMsPerPlannedJob: 1000, runDeadlineMs: 2000, maxDeferAttempts: 1, perProviderMs: {}},
    search: async job => {
      requests.push({allocationId: job.sourceSlot.allocationId, providerId: job.providerId, tier: job.plannerTier, mediaType: job.mediaType, searchMediaType: job.searchMediaType});
      await new Promise(resolve => setTimeout(resolve, job.providerId === "openverse" ? 10 : 1));
      if (job.searchMediaType === "image" && job.plannerTier === 1 && job.providerId === "pexels" && job.passId === "1" && Number(job.entityId.slice(-3)) <= 5) {
        simulatedFailures += 1;
        throw Object.assign(new Error("simulated transport exhaustion"), {status: 503, code: "SIMULATED_TRANSPORT"});
      }
      return {candidates: [0, 1].map(index => ({
        id: `${job.providerId}:${job.sourceSlot.allocationId}:${job.searchMediaType}:${job.passId}:${index}`,
        provider: job.providerId, providerId: `${job.sourceSlot.allocationId}:${job.searchMediaType}:${job.passId}:${index}`,
        title: "Harbor survey route", description: "A survey route along a harbor edge.", mediaType: job.mediaType,
        recordUrl: `https://example.test/${job.providerId}/${job.sourceSlot.allocationId}/${index}`,
        rawRights: "CC BY 4.0", license: "cc-by", rightsStatus: "usable", attribution: "Fixture archive",
      }))};
    },
    onSliceSealed: async seal => ({passingCandidates: seal.candidates.map(candidate => ({
      candidateId: candidate.id, allocationId: candidate.allocationAliases[0].allocationId, passing: true,
      reviewDecisionSha256: hex("a"), reviewedContentSha256: candidate.contentSha256,
    }))}),
  });
  assert.equal(result.status, "succeeded");
  assert.equal(result.batch.poolBatchComplete, true);
  assert.equal(Object.keys(result.batch.items).length, 95);
  assert.equal(result.providerFailures.filter(row => row.code === "SIMULATED_TRANSPORT").length, 5, "terminal provider failures retain hash-bound evidence without blocking publication");
  const tierOnePass = new Set(requests.filter(row => row.providerId === "pexels" && row.tier === 1 && row.searchMediaType === "image").map(row => row.allocationId));
  const tierOneJobs = requests.filter(row => row.providerId === "pexels" && row.tier === 1 && row.searchMediaType === "image").length;
  const widened = new Set(requests.filter(row => row.tier > 1 && row.searchMediaType === "image").map(row => row.allocationId));
  assert.equal(tierOnePass.size, 95, "every allocation receives its planned first-choice request");
  assert.equal(Math.round(simulatedFailures / tierOneJobs * 100), 5, "five of the 95 first-choice allocation requests fail");
  assert.equal(widened.size, 5, "allocations passing tier-one review do not issue later-tier requests");
  assert.deepEqual([...widened].sort(), allocationItems.slice(0, 5).map(item => item.allocationId).sort());
  assert.ok(Date.now() - started < 2000, "the simulated slow provider run stays within the configured deadline");
});

test("capped providers keep scheduler events bounded with thousands of dirty-slice candidates", async () => {
  const sliceCount = 600;
  const plan = makePlan();
  const template = structuredClone(plan.items[0]);
  plan.items = Array.from({length: sliceCount}, (_, index) => ({
    ...structuredClone(template),
    name: `allocation-${index + 1}`,
    beatId: `beat-${index + 1}`,
    scriptBeatId: `beat-${index + 1}`,
    allocationId: `allocation-${index + 1}`,
    timelineStartSec: index * 5,
    timelineEndSec: (index + 1) * 5,
  }));
  for (const [index, item] of plan.items.entries()) {
    item.intendedUse = `Show North Bay station ${index + 1}.`;
    item.narrativeContext = `The North Bay station ${index + 1} is visible from the ridge.`;
    item.visualIntent = `A clear view of North Bay station ${index + 1}.`;
    item.mustShow = [`North Bay station ${index + 1}`];
    item.searchPasses = [{pass: 1, role: "literal-subject", rationale: "Search the named station first.", queries: [`North Bay station ${index + 1}`]}];
  }
  plan.coverageEntities = plan.items.map((item, index) => ({
    entityId: `entity-station-${String(index + 1).padStart(4, "0")}`,
    type: "place", normalizedLabel: `North Bay station ${String(index + 1).padStart(4, "0")}`,
    priority: 1, evidenceClass: "verified-source", sourceIds: ["fixture-source"], claimIds: ["fixture-claim"],
    allocationIds: [item.allocationId], beatIds: [item.beatId],
  }));
  plan.coverageEntitiesSha256 = hashCanonical(plan.coverageEntities);
  const source = structuredClone(plan);
  for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete source[field];
  source.flowId = FLOW_IDS.POOL_FIRST;
  plan.sourcePlanSha256 = hashCanonical(source);

  const providers = [
    {id: "pexels", capabilities: ["image", "video"]},
    {id: "wikimedia", capabilities: ["image", "video"]},
  ];
  const events = [];
  let searchCalls = 0;
  const result = await harvestPoolFirst({
    ...harvestArgs(plan),
    providersFor: () => providers,
    queryJobsForSlot: (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: 1}],
    concurrency: 16,
    providerConcurrency: {pexels: 1, wikimedia: 1},
    timeBudget: {defaultMsPerPlannedJob: 1000, runDeadlineMs: 30_000, maxDeferAttempts: 1, perProviderMs: {}},
    search: async () => { searchCalls += 1; await new Promise(resolve => setTimeout(resolve, 1)); return {candidates: [], totalAvailable: 0}; },
    onSchedulerEvent: event => events.push(event),
  });
  assert.equal(result.status, "succeeded", JSON.stringify({failure: result.failure, schedulerEvents: events.length, searchCalls, providerFailures: result.providerFailures?.length,
    schedulerCpuMicros: events.reduce((sum, event) => sum + event.cpuMicros, 0), maxEventCpuMicros: Math.max(0, ...events.map(event => event.cpuMicros)),
    totalSlices: events[0]?.totalSlices, maxVisitedSlices: Math.max(0, ...events.map(event => event.visitedSlices))}));
  assert.equal(result.batch.poolBatchComplete, true);
  assert.equal(searchCalls, sliceCount * 4, "both capped providers complete the image and fallback-video request for every entity");
  assert.ok(events.length > sliceCount, "the capped run traverses the full scheduler event stream");
  assert.ok(events.length < searchCalls * 2 + sliceCount * 2, "provider-cap saturation does not enqueue idle pump spins while global slots remain");
  assert.ok(events.every(event => event.totalSlices === sliceCount * 2), "each entity has an image and video review slice");
  assert.ok(events.every(event => event.visitedSlices <= 4), "a pump visits only its dirty slices, never all slices");
  const schedulerCpuMicros = events.reduce((sum, event) => sum + event.cpuMicros, 0);
  const maxEventCpuMicros = Math.max(...events.map(event => event.cpuMicros));
  assert.ok(schedulerCpuMicros < 1_000_000, `scheduler CPU ${schedulerCpuMicros}µs stays below the one-second budget`);
  assert.ok(maxEventCpuMicros < 100_000, `largest scheduler event ${maxEventCpuMicros}µs stays below the one-hundred-millisecond budget`);
});

test("invalid slice identity refuses downstream work", async () => {
  const plan = makePlan();
  let calls = 0;
  const invalidSeal = {schemaVersion: 1, kind: "pool-harvest-sealed-slice.v1", sealSha256: hex("f"), sliceKey: hex("a"), inputIdentitySha256: hex("b"), entityId: "foreign-entity", candidates: [], slices: []};
  const reviewDirectory = poolStreamReviewDirectory(fixtureRoot, plan.episode, hex("b"), hex("a"));
  await assert.rejects(() => consumePoolSlice({root: fixtureRoot, episode: plan.episode, seal: invalidSeal, plan, reviewDirectory, runStage: async () => { calls += 1; return {ok: true}; }}), /sealed slice hash is stale|does not match/);
  assert.equal(calls, 0);
});

test("pool jobs apply content-class routing and only changed adapters lose completed-job reuse", async () => {
  const plan = makePlan();
  const providers = [
    {id: "nasa", capabilities: ["image", "video", "map"]},
    {id: "nasa-3d", capabilities: ["image", "video", "map"]},
    {id: "polyhaven", capabilities: ["image", "video", "map"]},
    {id: "pexels", capabilities: ["image", "video", "map"]},
    {id: "pixabay", capabilities: ["image", "video", "map"]},
    {id: "wikimedia", capabilities: ["image", "video", "map"]},
  ];
  const providersFor = () => providers;
  const jobs = buildPoolSearchJobs({plan, providersFor});
  assert.deepEqual([...new Set(jobs.map(job => job.providerId))].sort(), ["pexels", "pixabay", "wikimedia"], "fallback typing cannot turn unrelated media providers into relevant ones");
  const calls = {pexels: 0, pixabay: 0, wikimedia: 0};
  const search = async job => {
    calls[job.providerId]++;
    return {candidates: [{
      id: `${job.providerId}:${job.sourceSlot.allocationId}:${job.searchMediaType}`,
      provider: job.providerId,
      providerId: `${job.sourceSlot.allocationId}:${job.searchMediaType}`,
      title: "Harbor survey route",
      mediaType: job.mediaType,
      previewUrl: "https://example.test/preview.jpg",
      downloadUrl: "https://example.test/media.jpg",
      recordUrl: "https://example.test/record",
      rawRights: "CC BY 4.0",
    }]};
  };
  const fingerprint = id => `${id}-v1`;
  const first = await harvestPoolFirst({...harvestArgs(plan), providersFor, search, adapterFingerprintFor: fingerprint});
  assert.equal(first.status, "succeeded");
  calls.pexels = 0; calls.pixabay = 0; calls.wikimedia = 0;
  const resumed = await harvestPoolFirst({...harvestArgs(plan), providersFor, search, priorCheckpoint: first.checkpoint, adapterFingerprintFor: id => id === "pexels" ? "pexels-v2" : fingerprint(id)});
  assert.equal(resumed.status, "succeeded");
  assert.ok(calls.pexels > 0, "jobs tied to a changed adapter identity rerun");
  assert.equal(calls.pixabay, 0, "completed jobs tied to an unchanged adapter identity remain reusable");
  assert.equal(calls.wikimedia, 0, "completed jobs tied to an unchanged map adapter remain reusable");

  const legacyPlan = makePlan();
  for (const item of legacyPlan.items) item.narrativeContext = "A survey route in the nineteen thirties near the harbor edge.";
  const legacySource = structuredClone(legacyPlan);
  for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageEntities", "coverageEntitiesSha256", "coverageProjectionVersion"]) delete legacySource[field];
  legacySource.flowId = FLOW_IDS.POOL_FIRST;
  legacyPlan.sourcePlanSha256 = hashCanonical(legacySource);
  const legacyProviders = [
    {id: "wikimedia", capabilities: ["image", "video", "map"]},
    {id: "nara", capabilities: ["image", "video", "map"]},
    {id: "pexels", capabilities: ["image", "video", "map"]},
    {id: "pixabay", capabilities: ["image", "video", "map"]},
  ];
  const legacyCalls = {wikimedia: 0, nara: 0};
  const legacySearch = async job => {
    legacyCalls[job.providerId]++;
    return {candidates: [{
      id: `${job.providerId}:${job.sourceSlot.allocationId}:${job.searchMediaType}`,
      provider: job.providerId, providerId: `${job.sourceSlot.allocationId}:${job.searchMediaType}`,
      title: "Harbor survey route", mediaType: job.mediaType,
      previewUrl: "https://example.test/preview.jpg", downloadUrl: "https://example.test/media.jpg",
      recordUrl: "https://example.test/record", rawRights: "CC BY 4.0",
    }]};
  };
  const legacyFirst = await harvestPoolFirst({...harvestArgs(legacyPlan), plan:legacyPlan, providersFor: () => legacyProviders, search: legacySearch});
  const legacyCheckpoint = structuredClone(legacyFirst.checkpoint);
  for (const row of Object.values(legacyCheckpoint.completedJobs)) delete row.adapterFingerprint;
  legacyCheckpoint.completedRequests = {};
  delete legacyCheckpoint.checkpointSha256;
  legacyCheckpoint.checkpointSha256 = hashCanonical(legacyCheckpoint);
  legacyCalls.wikimedia = 0; legacyCalls.nara = 0;
  const legacyResume = await harvestPoolFirst({...harvestArgs(legacyPlan), plan:legacyPlan, providersFor: () => legacyProviders, search: legacySearch, priorCheckpoint: legacyCheckpoint});
  assert.equal(legacyResume.status, "succeeded");
  assert.ok(legacyCalls.wikimedia > 0, "pre-W209 Wikimedia checkpoint rows rerun after the adapter repair");
  assert.equal(legacyCalls.nara, 0, "pre-W209 checkpoint rows for unchanged adapters are retained");
});

test("pool provider zero-hit circuit records and deprioritizes after the configured streak", async () => {
  const plan = makePlan();
  const result = await harvestPoolFirst({
    ...harvestArgs(plan),
    search: async () => ({candidates: [], totalAvailable: 0}),
    providerZeroHitCircuitAfter: 2,
  });
  assert.equal(result.status, "succeeded");
  const circuit = result.checkpoint.providerCircuitBreakers.pixabay;
  assert.ok(circuit.consecutiveZeroHitJobs >= 2);
  assert.equal(circuit.deprioritized, true);
  assert.equal(circuit.reason, "consecutive-zero-hit-jobs");
});

function resumableCheckpoint(checkpoint, completedJobs, deferredJobs = {}) {
  const copy = structuredClone(checkpoint);
  copy.completedJobs = completedJobs;
  copy.deferredJobs = deferredJobs;
  const currentRequestJobs = new Map();
  for (const [requestId, row] of Object.entries(checkpoint.completedJobs || {})) {
    const requestKey = row.schedulerRequestKey || row.providerRequestKey || requestId;
    if (!currentRequestJobs.has(requestKey)) currentRequestJobs.set(requestKey, []);
    currentRequestJobs.get(requestKey).push(requestId);
  }
  copy.completedRequests = Object.fromEntries(Object.entries(checkpoint.completedRequests || {}).filter(([requestKey]) =>
    (currentRequestJobs.get(requestKey) || []).every(requestId => Object.hasOwn(completedJobs, requestId))));
  copy.failedJobs = {};
  copy.sealedSlices = {};
  copy.deliveredSlices = {};
  delete copy.checkpointSha256;
  copy.checkpointSha256 = hashCanonical(copy);
  return copy;
}

test("resumed terminal tier one promotes waiting tier two", async () => {
  const plan = makePlan(), args = harvestArgs(plan), tiers = new Map();
  const providersFor = () => [{id: "pexels", capabilities: ["image", "video", "map"]}, {id: "w219-fixture-unranked", capabilities: ["image", "video", "map"]}];
  const queryJobsForSlot = (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: pass.pass === 1 ? 1 : 3}];
  const seed = await harvestPoolFirst({...args, providersFor, queryJobsForSlot, search: async job => { tiers.set(job.requestId, job.plannerTier); return {candidates: []}; }});
  const tierOne = Object.fromEntries(Object.entries(seed.checkpoint.completedJobs).filter(([id]) => tiers.get(id) === 1));
  assert.ok(Object.keys(tierOne).length > 0);
  assert.ok([...tiers.values()].includes(2));
  const resumedTiers = [];
  const resumed = await harvestPoolFirst({...args, providersFor, queryJobsForSlot, priorCheckpoint: resumableCheckpoint(seed.checkpoint, tierOne), search: async job => { resumedTiers.push(job.plannerTier); return {candidates: []}; }});
  assert.equal(resumed.status, "succeeded");
  assert.ok(resumedTiers.includes(2), "terminal tier-one checkpoint cannot strand tier-two jobs");
});

test("future deferred work gets an eligibility wake-up", async () => {
  const plan = makePlan(), args = harvestArgs(plan), tiers = new Map();
  const providersFor = () => [{id: "pexels", capabilities: ["image", "video", "map"]}, {id: "w219-fixture-unranked", capabilities: ["image", "video", "map"]}];
  const queryJobsForSlot = (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: pass.pass === 1 ? 1 : 3}];
  const seed = await harvestPoolFirst({...args, providersFor, queryJobsForSlot, search: async job => { tiers.set(job.requestId, job); return {candidates: []}; }});
  const target = [...tiers].find(([, job]) => job.plannerTier === 1)?.[0];
  assert.ok(target);
  const job = tiers.get(target);
  const held = [...tiers].find(([id, job]) => id !== target && job.plannerTier === 1)?.[0];
  assert.ok(held);
  const completed = Object.fromEntries(Object.entries(seed.checkpoint.completedJobs).filter(([id]) => id !== target && id !== held));
  const deferredJobs = {[target]: {status: "deferred", adapterFingerprint: job.adapterFingerprint, defer: {kind: "provider-defer", providerId: job.providerId, requestId: target, deferClass: "transport", eligibleAt: new Date(Date.now() + 50).toISOString(), attempt: 1}}};
  const resumedCheckpoint = resumableCheckpoint(seed.checkpoint, completed, deferredJobs);
  const retried = [];
  const started = Date.now();
  const resumed = await harvestPoolFirst({...args, providersFor, queryJobsForSlot, priorCheckpoint: resumedCheckpoint, search: async current => { retried.push(current.requestId); if (current.requestId === held) await new Promise(resolve => setTimeout(resolve, 180)); return {candidates: []}; }});
  assert.equal(resumed.status, "succeeded");
  assert.ok(retried.includes(target), "scheduler wakes the deferred request without external delivery");
  assert.ok(Date.now() - started < 2000);
});

test("never-settling slice consumer cannot block harvest past run deadline", async () => {
  const plan = makePlan(), args = harvestArgs(plan), started = Date.now();
  const providersFor = () => [{id: "pexels", capabilities: ["image", "video", "map"]}, {id: "w219-fixture-unranked", capabilities: ["image", "video", "map"]}];
  const queryJobsForSlot = (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: pass.pass === 1 ? 1 : 3}];
  const result = await harvestPoolFirst({...args, providersFor, queryJobsForSlot,
    timeBudget: {defaultMsPerPlannedJob: 100, runDeadlineMs: 250, maxDeferAttempts: 2, perProviderMs: {}},
    search: async () => ({candidates: []}), onSliceSealed: () => new Promise(() => {})});
  assert.equal(result.status, "failed");
  assert.equal(result.failure?.code, "S12_RUN_DEADLINE_EXCEEDED");
  assert.ok(Date.now() - started < 2000, "hard run deadline settles the harvest promise");
});

test("deadline returns deferred with the latest eligibility time", async () => {
  const plan = makePlan(), args = harvestArgs(plan), tiers = new Map();
  const providersFor = () => [{id: "pexels", capabilities: ["image", "video", "map"]}, {id: "w219-fixture-unranked", capabilities: ["image", "video", "map"]}];
  const queryJobsForSlot = (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: pass.pass === 1 ? 1 : 3}];
  const seed = await harvestPoolFirst({...args, providersFor, queryJobsForSlot, search: async job => { tiers.set(job.requestId, job); return {candidates: []}; }});
  const target = [...tiers].find(([, job]) => job.plannerTier === 1)?.[0], job = tiers.get(target);
  const completed = Object.fromEntries(Object.entries(seed.checkpoint.completedJobs).filter(([id]) => id !== target));
  const latestEligibleAt = new Date(Date.now() + 5000).toISOString();
  const deferredJobs = {[target]: {status: "deferred", adapterFingerprint: job.adapterFingerprint, defer: {kind: "provider-defer", providerId: job.providerId, requestId: target, deferClass: "transport", eligibleAt: latestEligibleAt, attempt: 1}}};
  const result = await harvestPoolFirst({...args, providersFor, queryJobsForSlot, priorCheckpoint: resumableCheckpoint(seed.checkpoint, completed, deferredJobs),
    timeBudget: {defaultMsPerPlannedJob: 100, runDeadlineMs: 100, maxDeferAttempts: 2, perProviderMs: {}}, search: async () => ({candidates: []})});
  assert.equal(result.status, "deferred");
  assert.equal(result.latestEligibleAt, latestEligibleAt);
});

test("hard run deadline settles a provider search that never returns", async () => {
  const plan = makePlan(), started = Date.now();
  const result = await harvestPoolFirst({...harvestArgs(plan),
    timeBudget: {defaultMsPerPlannedJob: 100, runDeadlineMs: 250, maxDeferAttempts: 2, perProviderMs: {}},
    search: () => new Promise(() => {})});
  assert.equal(result.status, "failed");
  assert.equal(result.failure?.code, "S12_RUN_DEADLINE_EXCEEDED");
  assert.ok(Date.now() - started < 2000);
});

test.after(() => {
  for (const root of fixtureRoots) fs.rmSync(root, {recursive: true, force: true});
  if (fs.existsSync(fixtureScratch) && fs.readdirSync(fixtureScratch).length === 0) fs.rmdirSync(fixtureScratch);
});

test("published pool batch caps candidates per slot at the configured limit (overflow regression)", () => {
  const config = JSON.parse(fs.readFileSync("build/config/provider_capabilities.json", "utf8"));
  assert.ok(Number.isInteger(config.poolSearchTiering.maxCandidatesPerSlot) && config.poolSearchTiering.maxCandidatesPerSlot >= 1,
    "the per-slot candidate cap is configured");
  const source = fs.readFileSync("build/tools/lib/media_pool_adapter.mjs", "utf8");
  assert.match(source, /maxCandidatesPerSlot = poolSlotCandidateCap\(\)/, "batch assembly applies the configured cap");
});

test("per-slot cap keeps pool slices and slot items on one candidate set (S13 'absent from the complete batch' regression)", async () => {
  const plan = makePlan();
  const base = harvestArgs(plan);
  const result = await harvestPoolFirst({
    ...base,
    maxResults: 120,
    search: async job => ({candidates: Array.from({length: 100}, (_, index) => ({
      id: `${job.providerId}:${job.sourceSlot.allocationId}:${job.searchMediaType}:${index}`,
      provider: job.providerId, providerId: `${job.sourceSlot.allocationId}:${job.searchMediaType}:${index}`,
      title: "Harbor survey route", description: "A survey route along a harbor edge.", mediaType: job.mediaType,
      previewUrl: `https://example.test/p/${job.sourceSlot.allocationId}-${index}.jpg`, downloadUrl: `https://example.test/m/${job.sourceSlot.allocationId}-${index}.jpg`,
      recordUrl: `https://example.test/r/${job.sourceSlot.allocationId}-${index}`, creator: "Fixture archive", rawRights: "CC BY 4.0",
      license: "cc-by", rightsStatus: "usable", attribution: "Fixture archive", relevanceScore: index / 100,
    }))}),
  });
  assert.equal(result.status, "succeeded");
  const cap = JSON.parse(fs.readFileSync("build/config/provider_capabilities.json", "utf8")).poolSearchTiering.maxCandidatesPerSlot;
  const batchIds = new Set(Object.values(result.batch.items).flatMap(item => item.candidates.map(candidate => candidate.id)));
  for (const item of Object.values(result.batch.items)) assert.ok(item.candidates.length <= cap, "each slot respects the configured cap");
  for (const slice of result.batch.poolSlices || []) for (const ref of slice.items) assert.ok(batchIds.has(ref.candidateId), `slice ref ${ref.candidateId} exists in the batch`);
});

test("per-slot cap keeps a shared candidate in an entity's slices only when that entity's slot kept it (S13 'no allocation alias for coverage entity' regression)", async () => {
  const plan = makePlan();
  // Two coverage entities, one slot each, so a candidate shared by both can be kept by one slot only.
  const [entity] = plan.coverageEntities;
  plan.coverageEntities = plan.items.map((item, index) => ({...entity, entityId: `${entity.entityId}-${index + 1}`, allocationIds: [item.allocationId], beatIds: [item.scriptBeatId]}));
  plan.coverageEntitiesSha256 = hashCanonical(plan.coverageEntities);
  const base = harvestArgs(plan);
  const result = await harvestPoolFirst({
    ...base,
    maxResults: 120,
    // The same 100 records come back for every slot, ranked differently per slot, so slot caps keep
    // different subsets of one shared candidate set.
    // Both slots see the same 60 shared records; slot 2 also sees 60 better unique records, so its cap
    // drops shared records that slot 1 keeps.
    search: async job => {
      const second = job.sourceSlot.allocationId === "allocation-2";
      const row = (id, index, score) => ({
        id, provider: job.providerId, providerId: id.split(":").slice(1).join(":"),
        title: "Harbor survey route", description: "A survey route along a harbor edge.", mediaType: job.mediaType,
        previewUrl: `https://example.test/p/${id}.jpg`, downloadUrl: `https://example.test/m/${id}.jpg`,
        recordUrl: `https://example.test/r/${encodeURIComponent(id)}`, creator: "Fixture archive", rawRights: "CC BY 4.0",
        license: "cc-by", rightsStatus: "usable", attribution: "Fixture archive", relevanceScore: score,
      });
      const shared = Array.from({length: 60}, (_, index) => row(`${job.providerId}:${job.searchMediaType}-shared-${index}`, index, 0.1 + index / 200));
      const unique = second ? Array.from({length: 60}, (_, index) => row(`${job.providerId}:${job.searchMediaType}-unique-${index}`, 1000 + index, 0.9 + index / 1000)) : [];
      return {candidates: [...shared, ...unique]};
    },
  });
  assert.equal(result.status, "succeeded");
  const aliasEntities = new Map();
  for (const item of Object.values(result.batch.items)) for (const candidate of item.candidates) {
    if (!aliasEntities.has(candidate.id)) aliasEntities.set(candidate.id, new Set());
    for (const alias of candidate.allocationAliases) aliasEntities.get(candidate.id).add(alias.coverageEntityId);
  }
  for (const slice of result.batch.poolSlices || []) for (const ref of slice.items) {
    assert.ok(aliasEntities.get(ref.candidateId)?.has(slice.entityId), `slice ref ${ref.candidateId} has an alias for entity ${slice.entityId}`);
  }
});
