import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {buildPoolSearchJobs, harvestPoolFirst} from "./lib/media_pool_adapter.mjs";
import {candidateBatchPoolBinding, computeBatchHash} from "./lib/batch_hash.mjs";
import {FLOW_IDS, hashCanonical} from "./lib/media_flow_identity.mjs";
import {assignGlobally, semanticPassGraph} from "./lib/selection_graph.mjs";
import {consumePoolSlice, createPoolSliceConsumerQueue, mergePoolSliceS14Annotations, poolStreamReviewDirectory, readPoolStreamingPolicy} from "./lib/pool_slice_stream.mjs";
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
  const provider = {id: "fixture-provider", capabilities: ["image", "video", "map", "model3d"]};
  return {
    plan,
    providersFor: () => [provider],
    search: async job => ({
      candidates: [{
        id: `${provider.id}:${job.sourceSlot.allocationId}:${job.searchMediaType}`,
        provider: provider.id,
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
    onResult: async value => events.push(`complete-${value}`),
  });
  queue.enqueue(1);
  queue.enqueue(2);
  events.push("S12-continued");
  assert.equal(events[0], "S12-continued", "the sealed-slice callback returns before stage processes finish");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events.slice(0, 2), ["S12-continued", "start-1"]);
  releaseFirst();
  await queue.drain();
  assert.deepEqual(events.slice(1), ["start-1", "end-1", "complete-1", "start-2", "end-2", "complete-2"]);
  assert.equal(maximumActive, 1, "stage-journal writers remain serialized across slices");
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
  assert.equal(readPoolStreamingPolicy(policyRoot).enabled, false, "the runtime switch can disable streaming and retain batch fallback");
  const reviewDirectory = path.join(fixtureRoot, "empty-slice", "review");
  const sheet = {schemaVersion: 2, episode: FIXTURE_EPISODE, items: {}};
  sheet.batchHash = computeBatchHash(sheet);
  writeJson(path.join(reviewDirectory, "candidates.json"), sheet);
  writeJson(path.join(reviewDirectory, "shortlist.json"), {batchHash: sheet.batchHash, items: {}});
  const review = preparePoolSliceReview({root: fixtureRoot, episode: FIXTURE_EPISODE, reviewDirectory});
  assert.equal(validatePoolSliceReviewOutput(review), true);
  assert.equal(JSON.parse(fs.readFileSync(review.selectionsFile, "utf8")).status, "no-reviewable-candidates");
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
    {id: "fixture-a", capabilities: ["image", "video", "map"]},
    {id: "fixture-b", capabilities: ["image", "video", "map"]},
  ];
  const providersFor = () => providers;
  const jobs = buildPoolSearchJobs({plan, providersFor});
  assert.deepEqual([...new Set(jobs.map(job => job.providerId))].sort(), ["fixture-a", "fixture-b"], "fallback typing cannot turn unrelated media providers into relevant ones");
  const calls = {"fixture-a": 0, "fixture-b": 0};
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
  calls["fixture-a"] = 0; calls["fixture-b"] = 0;
  const resumed = await harvestPoolFirst({...harvestArgs(plan), providersFor, search, priorCheckpoint: first.checkpoint, adapterFingerprintFor: id => id === "fixture-a" ? "fixture-a-v2" : fingerprint(id)});
  assert.equal(resumed.status, "succeeded");
  assert.ok(calls["fixture-a"] > 0, "jobs tied to a changed adapter identity rerun");
  assert.equal(calls["fixture-b"], 0, "completed jobs tied to an unchanged adapter identity remain reusable");

  const legacyProviders = [
    {id: "wikimedia", capabilities: ["image", "video", "map"]},
    {id: "fixture-b", capabilities: ["image", "video", "map"]},
  ];
  const legacyCalls = {wikimedia: 0, "fixture-b": 0};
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
  const legacyFirst = await harvestPoolFirst({...harvestArgs(plan), providersFor: () => legacyProviders, search: legacySearch});
  const legacyCheckpoint = structuredClone(legacyFirst.checkpoint);
  for (const row of Object.values(legacyCheckpoint.completedJobs)) delete row.adapterFingerprint;
  delete legacyCheckpoint.checkpointSha256;
  legacyCheckpoint.checkpointSha256 = hashCanonical(legacyCheckpoint);
  legacyCalls.wikimedia = 0; legacyCalls["fixture-b"] = 0;
  const legacyResume = await harvestPoolFirst({...harvestArgs(plan), providersFor: () => legacyProviders, search: legacySearch, priorCheckpoint: legacyCheckpoint});
  assert.equal(legacyResume.status, "succeeded");
  assert.ok(legacyCalls.wikimedia > 0, "pre-W209 Wikimedia checkpoint rows rerun after the adapter repair");
  assert.equal(legacyCalls["fixture-b"], 0, "pre-W209 checkpoint rows for unchanged adapters are retained");
});

test("pool provider zero-hit circuit records and deprioritizes after the configured streak", async () => {
  const plan = makePlan();
  const result = await harvestPoolFirst({
    ...harvestArgs(plan),
    search: async () => ({candidates: [], totalAvailable: 0}),
    providerZeroHitCircuitAfter: 2,
  });
  assert.equal(result.status, "succeeded");
  const circuit = result.checkpoint.providerCircuitBreakers["fixture-provider"];
  assert.ok(circuit.consecutiveZeroHitJobs >= 2);
  assert.equal(circuit.deprioritized, true);
  assert.equal(circuit.reason, "consecutive-zero-hit-jobs");
});

test.after(() => {
  for (const root of fixtureRoots) fs.rmSync(root, {recursive: true, force: true});
  if (fs.existsSync(fixtureScratch) && fs.readdirSync(fixtureScratch).length === 0) fs.rmdirSync(fixtureScratch);
});
