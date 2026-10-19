import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {buildPoolSearchJobs, harvestPoolFirst, poolBatchMatchesPlan} from "./lib/media_pool_adapter.mjs";
import {createCoalescedCheckpointWriter, readPoolSourcingPolicy} from "./lib/coalesced_checkpoint_writer.mjs";
import {candidateAllocationAliases, candidateBatchPoolBinding, computeBatchHash} from "./lib/batch_hash.mjs";
import {FLOW_IDS, hashCanonical} from "./lib/media_flow_identity.mjs";
import {assignGlobally, semanticPassGraph} from "./lib/selection_graph.mjs";
import {consumePoolSlice, createPoolSliceConsumerQueue, mergePoolSliceS14Annotations, poolSliceJournalStageName, poolSliceShortlistCandidateIds, poolSliceStreamDirectory, poolSliceReviewCallback, poolStreamReviewDirectory, readPoolStreamingPolicy} from "./lib/pool_slice_stream.mjs";
import {writeJson} from "./lib/files.mjs";
import {redactPersistedSecrets} from "./lib/secret_redaction.mjs";
import {preparePoolSliceReview, validatePoolSliceReviewOutput} from "./pool_slice_review.mjs";

import {buildPoolIndex, buildPoolShortlist, computePoolShortlistSha256} from "./lib/pool_index.mjs";
import {computeS12ReuseIdentity} from "./lib/s12_reuse_identity.mjs";
import {beginStage} from "./lib/stage_journal.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const hex = character => character.repeat(64);
const FIXTURE_EPISODE = `EP${String(100 + (process.pid % 900)).padStart(3, "0")}`;
const fixtureScratch = path.resolve(process.env.TQP_TEST_TEMP_ROOT || path.join(process.cwd(), ".tmp"));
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
    // Shared fixture deadline has load headroom (5 s failed under full-suite load twice, 2026-10-09); deadline tests set their own.
    timeBudget: {defaultMsPerPlannedJob: 100, runDeadlineMs: 60_000, maxDeferAttempts: 2, perProviderMs: {}},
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

test("stream consumers produce review proofs, stop passing tiers, and widen failed allocations", async () => {
  const runProof = async maxConcurrentSliceConsumers => {
    const root = fs.mkdtempSync(path.join(fixtureScratch, `w220-e2e-${maxConcurrentSliceConsumers}-`));
    fixtureRoots.push(root);
    // Seed the disposable fixture with Titanic Works channel identity and its package contract.
    // No runtime state, media bytes, credentials, or outputs are copied from the live project.
    const liveChannel = path.resolve(process.cwd(), "..", "..", "..", "channels", "titanic-works");
    for (const relative of ["package.json", "build/intelligence/channel_profile.json"]) {
      const source = path.join(liveChannel, relative);
      if (fs.existsSync(source)) {
        const destination = path.join(root, relative);
        fs.mkdirSync(path.dirname(destination), {recursive: true});
        fs.copyFileSync(source, destination);
      }
    }
    writeJson(path.join(root, "build", "runtime", "pool_streaming.json"), {
      schemaVersion: 1, s12ToS15StreamingEnabled: true, maxConcurrentSliceConsumers, sliceReviewWaitMs: 5000,
    });
    const plan = makePlan();
    plan.coverageEntities = plan.items.map((item, index) => ({
      entityId: `entity-${item.allocationId}`, type: "place", normalizedLabel: `harbor route ${index + 1}`,
      priority: 1, evidenceClass: "verified-source", sourceIds: ["source-fixture"], claimIds: ["claim-fixture"],
      allocationIds: [item.allocationId], beatIds: [item.beatId],
    }));
    plan.coverageEntitiesSha256 = hashCanonical(plan.coverageEntities);
    for (const [index, item] of plan.items.entries()) item.searchPasses = [
      {pass: 1, role: "literal-subject", rationale: "Search exact subject.", queries: [`exact harbor route ${index + 1}`]},
      {pass: 2, role: "broader-context", rationale: "Broaden after review failure.", queries: [`broader harbor route ${index + 1}`]},
    ];
    const source = structuredClone(plan);
    for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete source[field];
    source.flowId = FLOW_IDS.POOL_FIRST;
    plan.sourcePlanSha256 = hashCanonical(source);
    const calls = [], passingAllocationIds = new Set([plan.items[0].allocationId]);
    const route = async (stage, {reviewDirectory, seal, batch}) => {
      calls.push(stage);
      const write = (relative, value) => writeJson(path.join(reviewDirectory, relative), value);
      if (stage === "S13") {
        const shortlistItems = Object.fromEntries(Object.entries(batch.items).map(([name, record]) => [name, record.candidates.map(candidate => candidate.id)]));
        assert.ok(Object.values(shortlistItems).flat().every(id => typeof id === "string"), "S13 gives S14 candidate IDs, not pool rows");
        write("pool_index.json", {kind: "fixture-pool-index", sourceSealSha256: seal.sealSha256});
        write("pool_overflow.json", {kind: "fixture-pool-overflow", sourceSealSha256: seal.sealSha256});
        write("shortlist.json", {batchHash: batch.batchHash, items: shortlistItems});
      } else if (stage === "S14") {
        const file = path.join(reviewDirectory, "candidates.json"), annotated = JSON.parse(fs.readFileSync(file, "utf8"));
        for (const record of Object.values(annotated.items)) for (const candidate of record.candidates) {
          const artifact = path.join(reviewDirectory, "artifacts", `${sha(candidate.id)}.jpg`);
          fs.mkdirSync(path.dirname(artifact), {recursive: true});
          fs.writeFileSync(artifact, `stub-reviewed-bytes:${candidate.id}`);
          candidate.localPreview = path.relative(root, artifact).replaceAll("\\", "/");
          candidate.reviewEvidence = {batchHash: batch.batchHash, candidateId: candidate.id, artifactSha256: sha(fs.readFileSync(artifact)), sourceKey: sha(candidate.id), mediaSha256: candidate.contentSha256};
        }
        write("candidates.json", annotated);
      } else if (stage === "S15") {
        const reviewed = JSON.parse(fs.readFileSync(path.join(reviewDirectory, "candidates.json"), "utf8"));
        const verdicts = {};
        for (const [name, record] of Object.entries(reviewed.items)) verdicts[name] = record.candidates.map(candidate => ({
          id: candidate.id,
          contentHash: candidate.reviewEvidence.artifactSha256,
          passesFloor: passingAllocationIds.has(record.allocationId),
          passesTolerance: passingAllocationIds.has(record.allocationId),
        }));
        write("selections.json", {batchHash: batch.batchHash, candidateVerdicts: verdicts});
      }
      // Deterministic stub provider/reviewer latency makes one versus three consumers measurable.
      await new Promise(resolve => setTimeout(resolve, 18));
      return {ok: true};
    };
    const queue = createPoolSliceConsumerQueue({
      maxConcurrent: maxConcurrentSliceConsumers,
      consume: async ({seal, reviewDirectory}) => {
        const consumed = await consumePoolSlice({root, episode: plan.episode, seal, plan, reviewDirectory,
          producerAgent: "w220-e2e-fixture", producerRunId: "w220-fixture-run", planContentSha256: sha("w220-plan"), runStage: route});
        assert.equal(consumed.ok, true, consumed.error);
        const mini = JSON.parse(fs.readFileSync(path.join(reviewDirectory, "candidates.json"), "utf8"));
        const selections = JSON.parse(fs.readFileSync(path.join(reviewDirectory, "selections.json"), "utf8"));
        const sealedById = new Map(seal.candidates.map(candidate => [candidate.id, candidate]));
        const passingCandidates = [];
        for (const [name, record] of Object.entries(mini.items)) for (const verdict of selections.candidateVerdicts[name] || []) {
          if (verdict.passesFloor !== true && verdict.passesTolerance !== true) continue;
          const candidate = record.candidates.find(row => row.id === verdict.id), sealed = sealedById.get(verdict.id);
          const alias = sealed.allocationAliases.find(row => row.allocationId === record.allocationId);
          passingCandidates.push({allocationId: record.allocationId, beatId: alias.beatId, candidateId: sealed.id, passing: true,
            reviewedContentSha256: sealed.contentSha256,
            reviewDecisionSha256: hashCanonical({sealSha256: seal.sealSha256, batchHash: mini.batchHash, candidateId: sealed.id, artifactSha256: candidate.reviewEvidence.artifactSha256, verdict})});
        }
        return {...consumed, passingCandidates};
      },
      onResult: (_value, result) => result,
    });
    const started = Date.now();
    const result = await harvestPoolFirst({
      ...harvestArgs(plan, seal => queue.enqueue({seal, reviewDirectory: poolStreamReviewDirectory(root, plan.episode, seal.inputIdentitySha256, seal.sliceKey)})),
      // Real S13-S15 consumers run here; a 5 s run deadline failed under full-suite load (5.9 s, 2026-10-09). Deadline
      // behaviour itself is proven by the dedicated deadline tests below.
      timeBudget: {defaultMsPerPlannedJob: 100, runDeadlineMs: 60_000, maxDeferAttempts: 2, perProviderMs: {}},
      queryJobsForSlot: (_provider, _slot, pass) => [{query: pass.queries[0], queryPass: pass.pass, queryRole: pass.role, queryStage: pass.pass === 1 ? 1 : 3}],
    });
    await queue.drain();
    const elapsedMs = Date.now() - started;
    assert.equal(result.status, "succeeded", result.failure?.message);
    const earlyStopped = Object.values(result.checkpoint.earlyStoppedJobs || {});
    assert.ok(earlyStopped.length > 0, `passing allocation early-stops pending tier jobs; ${JSON.stringify({sealed: result.sealedSliceCount, checkpoint: result.checkpoint, calls})}`);
    assert.ok(earlyStopped.every(row => row.proof.proofSha256 && hashCanonical(Object.fromEntries(Object.entries(row.proof).filter(([key]) => key !== "proofSha256"))) === row.proof.proofSha256), "early-stop entries carry valid proof hashes");
    assert.ok(earlyStopped.some(row => row.proof.allocations?.some(allocation => allocation.allocationId === plan.items[0].allocationId)), "early-stop proof names the passing allocation");
    const widened = new Set(Object.values(result.checkpoint.completedJobs || {}).filter(row => row.passId === "2").flatMap(row => row.originAllocationIds || []));
    assert.ok(widened.has(plan.items[1].allocationId), "failing allocation widens into its next coarse tier");
    assert.ok(calls.includes("S13") && calls.includes("S14") && calls.includes("S15"), "all real slice consumer stages ran");
    return {elapsedMs, earlyStopped: earlyStopped.length, failingAllocationWidened: widened.has(plan.items[1].allocationId)};
  };
  const serial = await runProof(1);
  const parallel = await runProof(3);
  assert.ok(serial.elapsedMs > 0 && parallel.elapsedMs > 0);
  console.log(`W220 copied-channel stub timings: one consumer ${serial.elapsedMs}ms; three consumers ${parallel.elapsedMs}ms; stopped ${serial.earlyStopped}/${parallel.earlyStopped} pending jobs with proof; failing allocation widened=${serial.failingAllocationWidened}/${parallel.failingAllocationWidened}`);
});

test("W250 closed loop reviews a 60-slot pool during search, widens only denied beats, and preserves batch outputs", async () => {
  const makeClosedLoopPlan = () => {
    const base = makePlan();
    const items = Array.from({length: 60}, (_, index) => {
      const id = String(index + 1).padStart(3, "0");
      return {
        ...base.items[index % base.items.length],
        name: `allocation-${id}`,
        beatId: `beat-${id}`,
        scriptBeatId: `beat-${id}`,
        allocationId: `allocation-${id}`,
        timelineStartSec: index * 5,
        timelineEndSec: (index + 1) * 5,
        intendedUse: "Show a three-dimensional rendering of a field station.",
        narrativeContext: "A team works at an outdoor field station.",
        visualIntent: "A 3D rendering of the work area.",
        mustShow: ["field station", "work area"],
        mustAvoid: ["unrelated city skylines"],
        mediaType: "model3d",
        searchPasses: [
          {pass: 1, role: "literal-subject", rationale: "Search the first-choice source first.", queries: [`exact field station ${id}`]},
          {pass: 2, role: "broader-context", rationale: "Widen only after the current beat fails review.", queries: [`broader outdoor work ${id}`]},
        ],
      };
    });
    const coverageEntities = items.map((item, index) => ({
      entityId: `entity-${String(index + 1).padStart(3, "0")}`,
      type: "place",
      normalizedLabel: `harbor survey route ${index + 1}`,
      priority: 1,
      evidenceClass: "verified-source",
      sourceIds: ["source-fixture"],
      claimIds: ["claim-fixture"],
      allocationIds: [item.allocationId],
      beatIds: [item.scriptBeatId],
    }));
    const plan = {...base, items, coverageEntities, coverageEntitiesSha256: hashCanonical(coverageEntities)};
    const source = structuredClone(plan);
    for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete source[field];
    source.flowId = FLOW_IDS.POOL_FIRST;
    plan.sourcePlanSha256 = hashCanonical(source);
    return plan;
  };
  const plan = makeClosedLoopPlan();
  const deniedAllocations = new Set(plan.items.filter((_, index) => (index + 1) % 5 === 0).map(item => item.allocationId));
  const queryJobsForSlot = (_provider, _slot, pass) => ["model", "asset"].map(kind => ({
    query: `${pass.queries[0]} ${kind}`, queryPass: pass.pass, queryRole: pass.role, queryStage: pass.pass === 1 ? 1 : 3,
  }));
  const providerArgs = {...harvestArgs(plan), providersFor: () => [{id: "polyhaven", capabilities: ["model3d"]}]};
  const plannedJobs = buildPoolSearchJobs({plan, providersFor: providerArgs.providersFor, queryJobsForSlot, maxResults: 12});
  const transientFailureIds = new Set(plannedJobs.filter(job => job.passId === "1").filter((_, index) => index % 100 === 0).map(job => job.requestId));
  const s12ReuseIdentitySha256 = computeS12ReuseIdentity(process.cwd());
  const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

  const finishCanonicalS13ToS15 = async (root, batch) => {
    const batchHash = computeBatchHash(batch);
    assert.equal(batch.batchHash, batchHash, "canonical S13 receives the exact complete S12 batch");
    const built = buildPoolIndex({
      batch,
      plan,
      libraryIndexSha256: hex("9"),
      channelId: "fixture-channel",
      strategyId: "documentary",
      createdAt: "2026-10-02T00:00:00.000Z",
    });
    assert.equal(built.index.poolHash, batch.poolHash, "S13 accepted the batch's current pool identity");
    let shortlist = buildPoolShortlist({index: built.index, plan, maxPerSlot: 3});
    const {shortlistHash: _priorShortlistHash, ...shortlistBody} = shortlist;
    shortlist = {...shortlistBody, batchHash};
    shortlist.shortlistHash = computePoolShortlistSha256(shortlist);
    assert.equal(shortlist.batchHash, batchHash, "S13 shortlist binds the complete S12 batch");

    // Canonical S14 fills any candidate that did not have a usable streamed preview.
    const annotated = structuredClone(batch);
    for (const [name, rows] of Object.entries(shortlist.items)) for (const row of rows) {
      const candidate = annotated.items[name]?.candidates.find(value => value.id === row.candidateId);
      assert.ok(candidate, `S13 candidate ${row.candidateId} exists in the accepted batch`);
      const artifactField = candidate.mediaType === "model3d" ? "localTurntableContactSheet" : candidate.mediaType === "video" ? "localStrip" : "localPreview";
      const currentFile = path.resolve(root, candidate[artifactField] || "");
      const currentEvidence = candidate.reviewEvidence;
      const reusable = currentEvidence?.batchHash === batchHash && currentEvidence.candidateId === candidate.id &&
        fs.existsSync(currentFile) && sha(fs.readFileSync(currentFile)) === currentEvidence.artifactSha256;
      if (!reusable) {
        const artifactFile = path.join(root, "build", "runtime", "episode-media", plan.episode, "canonical", `${sha(candidate.id)}.jpg`);
        fs.mkdirSync(path.dirname(artifactFile), {recursive: true});
        fs.writeFileSync(artifactFile, `canonical-review-bytes:${candidate.id}`);
        candidate[artifactField] = path.relative(root, artifactFile).replaceAll("\\", "/");
        candidate.reviewEvidence = {
          batchHash, candidateId: candidate.id, artifactSha256: sha(fs.readFileSync(artifactFile)),
          sourceKey: sha(candidate.id), mediaSha256: candidate.contentSha256,
        };
      }
      assert.equal(candidate.reviewEvidence.batchHash, batchHash);
    }
    assert.equal(computeBatchHash(annotated), batchHash, "S14 annotations do not mutate immutable S12 identity");

    const candidateVerdicts = {}, selections = {};
    for (const [name, rows] of Object.entries(shortlist.items)) {
      const candidates = annotated.items[name].candidates;
      candidateVerdicts[name] = rows.map(row => {
        const candidate = candidates.find(value => value.id === row.candidateId);
        assert.ok(candidate?.reviewEvidence?.artifactSha256, `S14 reviewed ${row.candidateId}`);
        return {id: row.candidateId, contentHash: candidate.reviewEvidence.artifactSha256, passesFloor: true, passesTolerance: true};
      });
      selections[name] = {pick: rows[0]?.candidateId || null};
      if (selections[name].pick) assert.ok(rows.some(row => row.candidateId === selections[name].pick), `S15 selection for ${name} comes from its S13 shortlist`);
    }
    const finalS15 = {schemaVersion: 1, batchHash, items: selections, candidateVerdicts};
    const reviewRoot = path.join(root, "assets", "history", "_review");
    writeJson(path.join(reviewRoot, "candidates.json"), annotated);
    writeJson(path.join(reviewRoot, "pool_index.json"), built.index);
    writeJson(path.join(reviewRoot, "shortlist.json"), shortlist);
    writeJson(path.join(reviewRoot, "selections.json"), finalS15);
    await delay(3);
    return {built, shortlist, annotated, finalS15, batchHash};
  };

  const runPipeline = async streaming => {
    const root = fs.mkdtempSync(path.join(fixtureScratch, streaming ? "w250-loop-stream-" : "w250-loop-batch-"));
    fixtureRoots.push(root);
    const searchEvents = [], attemptsByRequest = new Map(), failedRequests = new Set(), uniqueFirstChoice = new Set();
    const streamRows = new Map(), stageJournalNames = new Set(), activeStageNames = new Set(), stageEvents = [];
    const reviewedTierOne = new Set(), deniedTierOne = new Set();
    let activeProviderRequests = 0, reviewsDuringSearch = 0, failureInjected = false, consumerFailedAt = null, successfulAfterFailure = 0;
    const journalRoute = {
      S13: ["pool-s12-slice-index", "media:shortlist:stream"],
      S14: ["pool-s12-slice-strips", "history:strips:stream"],
      S15: ["pool-s12-slice-review", "media:review:llm:stream"],
    };
    const route = async (stage, {reviewDirectory, seal, batch}) => {
      const [journalStage, packageRoute] = journalRoute[stage];
      const journalName = poolSliceJournalStageName(journalStage, {route: packageRoute, args: ["--episode", plan.episode, "--pool-slice"], sliceKey: seal.sliceKey});
      assert.ok(!activeStageNames.has(journalName), `consumer stage journal identity ${journalName} is not active twice`);
      assert.ok(!stageJournalNames.has(journalName), `each consumer invocation has a unique per-slice journal identity: ${journalName}`);
      stageJournalNames.add(journalName);
      activeStageNames.add(journalName);
      stageEvents.push({stage, sliceKey: seal.sliceKey, journalName, event: "start", at: performance.now()});
      if (stage === "S15" && activeProviderRequests > 0) reviewsDuringSearch += 1;
      try {
        await delay(1);
        if (streaming && stage === "S14" && !failureInjected && seal.plannerTier === 1 && seal.passId === "1") {
          failureInjected = true;
          consumerFailedAt = performance.now();
          return {ok: false, failureCode: "FIXTURE_SLICE_S14_FAILED", error: "fixture strip consumer failure"};
        }
        const write = (relative, value) => writeJson(path.join(reviewDirectory, relative), value);
        if (stage === "S13") {
          const items = Object.fromEntries(Object.entries(batch.items).map(([name, record]) => [
            name,
            poolSliceShortlistCandidateIds(record.candidates.map(candidate => ({candidateId: candidate.id})), record.allocationId),
          ]));
          write("pool_index.json", {kind: "fixture-pool-index", sourceSealSha256: seal.sealSha256, batchHash: batch.batchHash});
          write("pool_overflow.json", {kind: "fixture-pool-overflow", sourceSealSha256: seal.sealSha256, batchHash: batch.batchHash});
          write("shortlist.json", {schemaVersion: "pool-shortlist.v1", episode: batch.episode, batchHash: batch.batchHash, items});
        } else if (stage === "S14") {
          const candidatesFile = path.join(reviewDirectory, "candidates.json"), annotated = JSON.parse(fs.readFileSync(candidatesFile, "utf8"));
          for (const record of Object.values(annotated.items)) for (const candidate of record.candidates) {
            const artifactFile = path.join(reviewDirectory, "artifacts", `${sha(candidate.id)}.jpg`);
            fs.mkdirSync(path.dirname(artifactFile), {recursive: true});
            fs.writeFileSync(artifactFile, `slice-review-bytes:${candidate.id}`);
            const artifactField = candidate.mediaType === "model3d" ? "localTurntableContactSheet" : candidate.mediaType === "video" ? "localStrip" : "localPreview";
            candidate[artifactField] = path.relative(root, artifactFile).replaceAll("\\", "/");
            candidate.reviewEvidence = {batchHash: batch.batchHash, candidateId: candidate.id, artifactSha256: sha(fs.readFileSync(artifactFile)), sourceKey: sha(candidate.id), mediaSha256: candidate.contentSha256};
          }
          write("candidates.json", annotated);
        } else if (stage === "S15") {
          const reviewed = JSON.parse(fs.readFileSync(path.join(reviewDirectory, "candidates.json"), "utf8"));
          const shortlist = JSON.parse(fs.readFileSync(path.join(reviewDirectory, "shortlist.json"), "utf8"));
          const candidateVerdicts = {}, items = {};
          for (const [name, record] of Object.entries(reviewed.items)) {
            const denied = seal.plannerTier === 1 && seal.passId === "1" && deniedAllocations.has(record.allocationId);
            if (seal.plannerTier === 1 && seal.passId === "1") {
              reviewedTierOne.add(record.allocationId);
              if (denied) deniedTierOne.add(record.allocationId);
            }
            candidateVerdicts[name] = record.candidates.map(candidate => ({
              id: candidate.id,
              contentHash: candidate.reviewEvidence.artifactSha256,
              passesFloor: !denied,
              passesTolerance: !denied,
            }));
            const ids = shortlist.items[name] || [];
            items[name] = {pick: ids[0] || null};
          }
          write("selections.json", {schemaVersion: 1, batchHash: batch.batchHash, items, candidateVerdicts});
        }
        stageEvents.push({stage, sliceKey: seal.sliceKey, journalName, event: "complete", at: performance.now()});
        return {ok: true};
      } finally {
        activeStageNames.delete(journalName);
      }
    };
    const queue = streaming ? createPoolSliceConsumerQueue({
      maxConcurrent: 8,
      consume: async ({seal, reviewDirectory}) => {
        const consumed = await consumePoolSlice({root, episode: plan.episode, seal, plan, reviewDirectory,
          producerAgent: "w250-closed-loop-fixture", producerRunId: "w250-fixture-run", planContentSha256: sha("w250-plan"), runStage: route});
        if (!consumed.ok || consumed.empty) return consumed;
        const mini = JSON.parse(fs.readFileSync(path.join(reviewDirectory, "candidates.json"), "utf8"));
        const selections = JSON.parse(fs.readFileSync(path.join(reviewDirectory, "selections.json"), "utf8"));
        const sealedById = new Map(seal.candidates.map(candidate => [candidate.id, candidate]));
        const passingCandidates = [];
        for (const [name, record] of Object.entries(mini.items)) for (const verdict of selections.candidateVerdicts[name] || []) {
          if (verdict.passesFloor !== true || verdict.passesTolerance !== true) continue;
          const candidate = record.candidates.find(row => row.id === verdict.id), sealed = sealedById.get(verdict.id);
          const alias = sealed?.allocationAliases.find(row => row.allocationId === record.allocationId);
          assert.ok(alias, `reviewed candidate ${verdict.id} preserves its allocation alias`);
          passingCandidates.push({allocationId: record.allocationId, beatId: alias.beatId, candidateId: sealed.id, passing: true,
            reviewedContentSha256: sealed.contentSha256,
            reviewDecisionSha256: hashCanonical({sealSha256: seal.sealSha256, batchHash: mini.batchHash, candidateId: sealed.id, artifactSha256: candidate.reviewEvidence.artifactSha256, verdict})});
        }
        return {...consumed, passingCandidates};
      },
      onResult: ({seal}, consumed) => {
        const row = streamRows.get(seal.sliceKey);
        row.reviewStatus = consumed?.ok ? "s13-s15-stream-consumed" : "batch-fallback-consumer-failed";
        if (consumed?.stateFile) row.consumerStatePath = path.relative(root, consumed.stateFile).replaceAll("\\", "/");
        if (!consumed?.ok) row.consumerFailureCode = String(consumed?.failureCode || "POOL_SLICE_CONSUMER_FAILED");
        if (consumerFailedAt !== null && consumed?.ok && performance.now() > consumerFailedAt) successfulAfterFailure += 1;
        return consumed;
      },
    }) : null;

    const started = performance.now();
    const search = async job => {
      attemptsByRequest.set(job.requestId, (attemptsByRequest.get(job.requestId) || 0) + 1);
      searchEvents.push({requestId: job.requestId, allocationIds: [...job.originAllocationIds], passId: String(job.passId), plannerTier: job.plannerTier});
      if (String(job.passId) === "1") uniqueFirstChoice.add(job.requestId);
      activeProviderRequests += 1;
      try {
        await delay(job.providerId === "pixabay" ? 5 : 6);
        if (transientFailureIds.has(job.requestId) && !failedRequests.has(job.requestId)) {
          failedRequests.add(job.requestId);
          throw Object.assign(new Error("fixture provider timeout"), {code: "ETIMEDOUT", status: 503});
        }
        const id = `${job.providerId}:${job.entityId}:${job.passId}:${job.queryHash.slice(0, 8)}`;
        return {candidates: [{
          id, provider: job.providerId, providerId: `${job.entityId}:${job.passId}`,
          title: `Harbor survey route ${job.entityId}`, description: "A field survey route along a harbor edge.",
          mediaType: job.mediaType, previewUrl: `https://example.test/preview/${id}.jpg`,
          downloadUrl: `https://example.test/media/${id}.glb`, recordUrl: `https://example.test/records/${id}`,
          creator: "Poly Haven fixture", rawRights: "CC0", license: "cc0", rightsStatus: "usable", attribution: "Poly Haven fixture",
          relevanceScore: job.passId === "1" ? 0.9 : 0.7,
        }]};
      } finally {
        activeProviderRequests -= 1;
      }
    };
    const onSliceSealed = streaming ? async seal => {
      const streamDirectory = poolSliceStreamDirectory(root, plan.episode, seal.inputIdentitySha256);
      fs.mkdirSync(streamDirectory, {recursive: true});
      const payload = redactPersistedSecrets(seal, {root});
      const payloadSha256 = hashCanonical(payload);
      const artifactFile = path.join(streamDirectory, `${seal.sealSha256}.json`);
      writeJson(artifactFile, {schemaVersion: 1, kind: "pool-slice-stream-artifact.v1", sourceSealSha256: seal.sealSha256, payloadSha256, payload});
      const artifactRow = {
        sliceKey: seal.sliceKey, inputIdentitySha256: seal.inputIdentitySha256, entityId: seal.entityId,
        sourceSealSha256: seal.sealSha256, payloadSha256,
        artifactPath: path.relative(root, artifactFile).replaceAll("\\", "/"), artifactSha256: sha(fs.readFileSync(artifactFile)),
        reviewStatus: "consumer-pending",
      };
      streamRows.set(seal.sliceKey, artifactRow);
      const reviewDirectory = poolStreamReviewDirectory(root, plan.episode, seal.inputIdentitySha256, seal.sliceKey);
      const consumed = await queue.enqueue({seal, reviewDirectory});
      return consumed?.ok ? {passingCandidates: consumed.passingCandidates || []} : undefined;
    } : undefined;

    const harvested = await harvestPoolFirst({
      ...providerArgs,
      providersFor: providerArgs.providersFor,
      queryJobsForSlot,
      search,
      onSliceSealed,
      concurrency: 16,
      providerConcurrency: {pixabay: 8, wikimedia: 8},
      minimumPassingCandidates: 2,
      sliceReviewWaitMs: 5000,
      timeBudget: {defaultMsPerPlannedJob: 500, runDeadlineMs: 60000, maxDeferAttempts: 1, perProviderMs: {}},
      s12ReuseIdentitySha256,
    });
    if (streaming) await queue.drain();
    assert.equal(harvested.status, "succeeded", JSON.stringify(harvested.failure || harvested.providerFailures?.slice(0, 3)));
    assert.equal(harvested.batch.poolBatchComplete, true);
    assert.equal(poolBatchMatchesPlan(harvested.batch, plan, s12ReuseIdentitySha256), true);
    const completeS12Batch = structuredClone(harvested.batch);
    completeS12Batch.batchHash = computeBatchHash(completeS12Batch);
    assert.ok(uniqueFirstChoice.size >= 60, "all first-choice slots were searched");
    assert.ok(failedRequests.size >= 1, "fixture exercises transient provider failures");
    const exhaustedRequestIds = new Set(Object.keys(harvested.checkpoint.failedJobs || {}));
    assert.ok([...failedRequests].every(requestId => exhaustedRequestIds.has(requestId)), "provider failures remain typed terminal rows in the complete batch");
    assert.ok([...failedRequests].every(requestId => attemptsByRequest.get(requestId) === 1), "the fixture's configured one-attempt failure stays bounded");
    const failureRate = failedRequests.size / new Set(searchEvents.map(row => row.requestId)).size;
    assert.ok(failureRate >= 0.005 && failureRate <= 0.025, `provider failure ratio remains near one percent (${failureRate})`);

    let merged = completeS12Batch, reusedS14 = 0;
    if (streaming) {
      const rows = [...streamRows.values()];
      const failedRows = rows.filter(row => row.reviewStatus === "batch-fallback-consumer-failed");
      const completedRows = rows.filter(row => row.reviewStatus === "s13-s15-stream-consumed");
      assert.equal(failedRows.length, 1, "one bad consumer degrades exactly its own slice");
      assert.ok(completedRows.length >= 50, "independent slice consumers still complete");
      assert.ok(successfulAfterFailure > 0, "later slices still consume after one slice falls back");
      assert.ok(reviewsDuringSearch > 0, "S15 review runs while provider search is still active");
      assert.equal(activeStageNames.size, 0);
      assert.equal(stageJournalNames.size, stageEvents.filter(event => event.event === "start").length, "no consumer journal identities collide");
      assert.ok(reviewedTierOne.size >= 55, `reviewed ${reviewedTierOne.size} first-choice allocations`);
      assert.equal(deniedTierOne.size, 12, "the reviewer denies twelve of sixty first-choice allocations");
      assert.ok(deniedTierOne.size / reviewedTierOne.size >= 0.18 && deniedTierOne.size / reviewedTierOne.size <= 0.22,
        "tier-one reviewer denial rate is about twenty percent");
      for (const row of completedRows) {
        const reviewDirectory = poolStreamReviewDirectory(root, plan.episode, row.inputIdentitySha256, row.sliceKey);
        assert.equal(validatePoolSliceReviewOutput(preparePoolSliceReview({root, episode: plan.episode, reviewDirectory})), true,
          `S15 output for ${row.sliceKey} matches its S13 shortlist`);
      }
      const failedEntity = failedRows[0].entityId;
      const failedAllocation = plan.coverageEntities.find(entity => entity.entityId === failedEntity)?.allocationIds[0];
      assert.ok(failedAllocation, "failed slice maps to exactly one fixture allocation");
      const providerFailedAllocations = new Set(plannedJobs.filter(job => failedRequests.has(job.requestId)).flatMap(job => job.originAllocationIds));
      const expectedWidened = new Set([...deniedAllocations, failedAllocation, ...providerFailedAllocations]);
      const widened = new Set(searchEvents.filter(row => row.passId === "2").flatMap(row => row.allocationIds));
      assert.deepEqual([...widened].sort(), [...expectedWidened].sort(), "only reviewer-denied or consumer-failed beats search the next coarse tier");
      assert.ok(searchEvents.every(row => row.passId === "1" || row.passId === "2"), "no allocation widens beyond one configured coarse tier");
      const mergedResult = mergePoolSliceS14Annotations({root, episode: plan.episode,
        inputIdentitySha256: harvested.checkpoint.inputIdentitySha256, batch: completeS12Batch, slices: rows});
      merged = mergedResult.batch;
      reusedS14 = mergedResult.reusedCandidates;
      assert.ok(reusedS14 > 0, "the final complete batch reuses only hash-verified S14 slice annotations");
    } else {
      const widened = new Set(searchEvents.filter(row => row.passId === "2").flatMap(row => row.allocationIds));
      assert.equal(widened.size, 60, "batch mode searches the second pass for every slot because no review ran during S12");
    }

    const canonical = await finishCanonicalS13ToS15(root, merged);
    assert.equal(canonical.finalS15.batchHash, canonical.batchHash);
    assert.equal(canonical.shortlist.items && Object.keys(canonical.shortlist.items).length, 60, "canonical S13 returns one slot row per fixture beat");
    const elapsedMs = performance.now() - started;
    return {
      elapsedMs,
      searchAttempts: searchEvents.length,
      uniqueSearches: new Set(searchEvents.map(row => row.requestId)).size,
      passTwoRequests: searchEvents.filter(row => row.passId === "2").length,
      consumerSlices: streamRows.size,
      earlyStoppedJobs: harvested.earlyStoppedJobs,
      failedConsumerSlices: [...streamRows.values()].filter(row => row.reviewStatus === "batch-fallback-consumer-failed").length,
      reviewedDuringSearch: reviewsDuringSearch,
      deniedTierOne: deniedTierOne.size,
      reusedS14,
      canonical,
    };
  };

  assert.ok(plan.coverageEntities.length >= 20 && plan.items.length >= 60);
  const streaming = await runPipeline(true);
  const batch = await runPipeline(false);
  assert.ok(streaming.earlyStoppedJobs > 0, "accepted tier-one allocations stop later provider work");
  assert.ok(streaming.passTwoRequests < batch.passTwoRequests, "review-gated streaming avoids batch-path widening work");
  assert.ok(streaming.failedConsumerSlices === 1 && streaming.reusedS14 > 0);
  console.log(`W250 closed-loop fixture: ${plan.coverageEntities.length} entities/${plan.items.length} slots; streaming ${streaming.elapsedMs.toFixed(1)}ms (${streaming.uniqueSearches} unique searches, ${streaming.passTwoRequests} pass-two requests, ${streaming.consumerSlices} slices, ${streaming.failedConsumerSlices} slice fallback); batch ${batch.elapsedMs.toFixed(1)}ms (${batch.uniqueSearches} unique searches, ${batch.passTwoRequests} pass-two requests); denied ${streaming.deniedTierOne}/60; reviewed during search ${streaming.reviewedDuringSearch}; reused S14 ${streaming.reusedS14}`);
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

test("stream stage journal identities are distinct per slice and retain the singleton guard", () => {
  const root = fs.mkdtempSync(path.join(fixtureScratch, "w220-stage-identities-"));
  fixtureRoots.push(root);
  const first = poolSliceJournalStageName("pool-s12-slice-index", {route: "media:shortlist:stream", args: ["--pool-slice"], sliceKey: hex("a")});
  const second = poolSliceJournalStageName("pool-s12-slice-index", {route: "media:shortlist:stream", args: ["--pool-slice"], sliceKey: hex("b")});
  assert.notEqual(first, second);
  assert.throws(() => poolSliceJournalStageName("pool-s12-slice-index", {route: "media:shortlist:stream", args: ["--pool-slice"], sliceKey: "bad"}), /sealed slice key/);
  const one = beginStage(first, {root});
  const two = beginStage(second, {root});
  assert.throws(() => beginStage(first, {root}), /already has a fresh active run/);
  one.complete();
  two.complete();
});

test("pool shortlist provenance objects reduce to S14 candidate IDs", () => {
  assert.deepEqual(poolSliceShortlistCandidateIds([{candidateId: "archive:item-1", poolItemId: hex("a"), mayAccept: false}], "allocation-1"), ["archive:item-1"]);
  assert.throws(() => poolSliceShortlistCandidateIds([{poolItemId: hex("b")}], "allocation-1"), /malformed candidate identity/);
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
    ...["disabled-stream-a", "disabled-stream-b", "disabled-stream-c"].map(id => ({id, capabilities: ["image"], capabilityProfile: {strengths: ["historical", "modern-generic", "maps-documents", "people-events", "scientific-space"], tier: "open-media-api"}}))];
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
  // W663 (DECISIONS sourcing order 2026-10-19): the tier-one provider for this people-events fixture is an archive (wikimedia), not stock.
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
    {id: "wikimedia", capabilities: ["image", "video", "map", "model3d", "document"]},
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
    concurrency: 16, providerConcurrency: {wikimedia: 4, openverse: 4},
    timeBudget: {defaultMsPerPlannedJob: 1000, runDeadlineMs: 2000, maxDeferAttempts: 1, perProviderMs: {}},
    search: async job => {
      requests.push({allocationId: job.sourceSlot.allocationId, providerId: job.providerId, tier: job.plannerTier, mediaType: job.mediaType, searchMediaType: job.searchMediaType});
      await new Promise(resolve => setTimeout(resolve, job.providerId === "openverse" ? 10 : 1));
      if (job.searchMediaType === "image" && job.plannerTier === 1 && job.providerId === "wikimedia" && job.passId === "1" && Number(job.entityId.slice(-3)) <= 5) {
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
  const tierOnePass = new Set(requests.filter(row => row.providerId === "wikimedia" && row.tier === 1 && row.searchMediaType === "image").map(row => row.allocationId));
  const tierOneJobs = requests.filter(row => row.providerId === "wikimedia" && row.tier === 1 && row.searchMediaType === "image").length;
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
  assert.ok(events.every(event => event.totalSlices === sliceCount * 2 * 2), "each entity has an image and video review slice per planner tier (W617 archive-first: pexels is tier 3 for named places, wikimedia earlier)");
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
  const providersFor = () => [{id: "pexels", capabilities: ["image", "video", "map"]}, {id: "w219-fixture-unranked", capabilities: ["image", "video", "map"], capabilityProfile: {strengths: ["historical", "modern-generic", "maps-documents", "people-events", "scientific-space"], tier: "open-media-api"}}];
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
  const providersFor = () => [{id: "pexels", capabilities: ["image", "video", "map"]}, {id: "w219-fixture-unranked", capabilities: ["image", "video", "map"], capabilityProfile: {strengths: ["historical", "modern-generic", "maps-documents", "people-events", "scientific-space"], tier: "open-media-api"}}];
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
  const providersFor = () => [{id: "pexels", capabilities: ["image", "video", "map"]}, {id: "w219-fixture-unranked", capabilities: ["image", "video", "map"], capabilityProfile: {strengths: ["historical", "modern-generic", "maps-documents", "people-events", "scientific-space"], tier: "open-media-api"}}];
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
  const providersFor = () => [{id: "pexels", capabilities: ["image", "video", "map"]}, {id: "w219-fixture-unranked", capabilities: ["image", "video", "map"], capabilityProfile: {strengths: ["historical", "modern-generic", "maps-documents", "people-events", "scientific-space"], tier: "open-media-api"}}];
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
    for (const alias of candidateAllocationAliases(candidate, item)) aliasEntities.get(candidate.id).add(alias.coverageEntityId);
  }
  for (const slice of result.batch.poolSlices || []) for (const ref of slice.items) {
    assert.ok(aliasEntities.get(ref.candidateId)?.has(slice.entityId), `slice ref ${ref.candidateId} has an alias for entity ${slice.entityId}`);
  }
});
