import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  EMPTY_PLACEMENT_HASH,
  FLOW_IDS,
  MAX_ITEMS_PER_SLICE,
  OVERFLOW_CANDIDATE_ORDERING,
  SLICE_ORDERING,
  computePoolHash,
  computeSliceSha256,
  hashCanonical,
  resolveMediaFlow,
} from "../../build/tools/lib/media_flow_identity.mjs";
import {computeBatchHash} from "../../build/tools/lib/batch_hash.mjs";
import {
  MAX_POOL_CANDIDATES_PER_SLOT,
  POOL_TAG_CONTRACT_SHA256,
  buildPoolIndex,
  buildPoolOverflowArtifact,
  buildPoolReviewArtifactPlan,
  buildPoolShortlist,
  createPoolTagAttestation,
  assertPoolTagRequestLimit,
  computePoolIndexSha256,
  computePoolShortlistSha256,
  discardAcceptedPoolCheckpoint,
  validatePoolOverflow,
} from "../../build/tools/lib/pool_index.mjs";
import {runMediaShortlist} from "../stages/S13/media-shortlist/shortlist_stage.mjs";
import {runReviewArtifacts} from "../stages/S14/review-artifacts/review_artifacts_stage.mjs";
import {beginStage, readStageJournal} from "../../build/tools/lib/stage_journal.mjs";
import {computeStageInputFingerprint} from "../../build/tools/lib/stage_input_fingerprint.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const H = char => char.repeat(64);
const adapterRegistry = [{id: "fixture-local"}];
const fixedCreatedAt = "2026-09-28T08:00:00.000Z";

function poolFixture({count = 2, reverse = false, mediaTypes = []} = {}) {
  const flowIdentitySha256 = H("a");
  const sourcePlanSha256 = H("b");
  const coverageEntitiesSha256 = H("c");
  const sourceLedgerSha256 = H("d");
  const rightsRows = [];
  const candidates = [];
  for (let index = 1; index <= count; index += 1) {
    const id = `fixture-local:item-${String(index).padStart(4, "0")}`;
    const contentSha256 = sha(`fixture-bytes-${index}`);
    const rightsEvidenceSha256 = sha(`fixture-rights-${index}`);
    rightsRows.push({candidateId: id, rightsStatus: "review-required", rightsEvidenceSha256});
    candidates.push({
      id,
      provider: "fixture-local",
      providerId: `item-${String(index).padStart(4, "0")}`,
      mediaType: mediaTypes[index - 1] || "image",
      contentSha256,
      rightsEvidenceSha256,
      rightsStatus: "review-required",
      recordUrl: `https://example.test/records/item-${index}`,
      previewUrl: `https://example.test/previews/item-${index}.jpg?token=transient-preview-token`,
      downloadUrl: `https://example.test/downloads/item-${index}.jpg?signature=transient-signature`,
      duration: (mediaTypes[index - 1] || "image") === "video" ? 12 : null,
      title: `Harbour survey marker ${index}`,
      description: "A field survey marker beside the harbour wall.",
      query: "harbour survey marker",
      attribution: "Fixture archive",
      allocationAliases: [{
        allocationId: "allocation-a",
        coverageEntityId: "entity-a",
        beatId: "beat-a",
        queryLineage: [{
          providerId: "fixture-local",
          queryHash: H("e"),
          queryPass: 1,
          queryRole: "literal-subject",
          sourceAllocationIds: ["allocation-a"],
        }],
      }],
      coverageEntityIds: ["entity-a"],
    });
  }
  if (reverse) candidates.reverse();
  rightsRows.sort((a, b) => a.candidateId.localeCompare(b.candidateId));
  const rightsSnapshotSha256 = hashCanonical({flowIdentitySha256, rows: rightsRows});
  const indexed = [...candidates].sort((a, b) => a.id.localeCompare(b.id));
  const refs = indexed.map(candidate => ({
    poolItemId: hashCanonical({entityId: "entity-a", mediaType: candidate.mediaType, candidateId: candidate.id, contentSha256: candidate.contentSha256}),
    candidateId: candidate.id,
    contentSha256: candidate.contentSha256,
    rightsStatus: candidate.rightsStatus,
    rightsEvidenceSha256: candidate.rightsEvidenceSha256,
    rightsSnapshotSha256,
  })).sort((a, b) => a.poolItemId.localeCompare(b.poolItemId));
  const slices = [];
  for (let offset = 0; offset < refs.length; offset += MAX_ITEMS_PER_SLICE) {
    const items = refs.slice(offset, offset + MAX_ITEMS_PER_SLICE);
    slices.push({
      entityId: "entity-a",
      sliceId: `image-${String(Math.floor(offset / MAX_ITEMS_PER_SLICE) + 1).padStart(4, "0")}`,
      ordering: SLICE_ORDERING,
      items,
      itemCount: items.length,
      sliceSha256: computeSliceSha256(items),
    });
  }
  const overflowGaps = count > 250 ? [{
    entityId: "entity-a",
    mediaType: "image",
    inputPoolSha256: H("f"),
    includedCandidateIds: indexed.map(row => row.id).sort(),
    omittedCandidateIds: ["fixture-local:item-omitted"],
    ordering: OVERFLOW_CANDIDATE_ORDERING,
    reason: "omitted-by-cap",
    nextFrontier: {frontierId: "entity-a:image-page-next", kind: "resume-page"},
  }] : count === 0 ? [{
    entityId: "entity-a",
    mediaType: "image",
    inputPoolSha256: H("f"),
    includedCandidateIds: [],
    omittedCandidateIds: [],
    ordering: OVERFLOW_CANDIDATE_ORDERING,
    reason: "true-empty",
    nextFrontier: {frontierId: "entity-a:image-empty", kind: "none"},
  }] : [];
  const poolHash = computePoolHash({slices, overflowGaps});
  const plan = {
    schemaVersion: 3,
    episode: "EP900",
    flowId: FLOW_IDS.POOL_FIRST,
    channelId: "fixture-channel",
    strategyId: "documentary",
    domainStrategy: "documentary",
    flowIdentitySha256,
    sourcePlanSha256,
    sourceLedgerSha256,
    coverageEntitiesSha256,
    coverageEntities: [{entityId: "entity-a", allocationIds: ["allocation-a"]}],
    items: [{
      name: "beat-a-image",
      allocationId: "allocation-a",
      scriptBeatId: "beat-a",
      mediaType: "image",
      timelineStartSec: 0,
      timelineEndSec: 5,
      visualIntent: "Harbour survey marker",
      intendedUse: "Show the marker beside the harbour wall.",
      mustShow: ["survey marker"],
      mustAvoid: [],
    }],
  };
  const batch = {
    schemaVersion: 2,
    episode: "EP900",
    producerAgent: "fixture-producer",
    producerRunId: "s12-fixture-run",
    plan: "build/media_plan.json",
    planSha256: sourcePlanSha256,
    flowId: FLOW_IDS.POOL_FIRST,
    flowIdentitySha256,
    sourcePlanSha256,
    sourceLedgerSha256,
    coverageEntitiesSha256,
    poolHash,
    rightsSnapshotSha256,
    placementHash: EMPTY_PLACEMENT_HASH,
    providerPassMatrix: [{providerId: "fixture-local", passId: "1", status: "complete"}],
    poolBatchComplete: true,
    poolSlices: slices,
    overflowGaps,
    generatedAt: fixedCreatedAt,
    items: {
      "beat-a-image": {
        allocationId: "allocation-a",
        mediaType: "image",
        candidates,
      },
    },
  };
  batch.batchHash = computeBatchHash(batch);
  return {plan, batch, candidates: indexed, rightsSnapshotSha256};
}

function indexFixture(options = {}) {
  const fixture = poolFixture(options);
  const built = buildPoolIndex({
    batch: fixture.batch,
    plan: fixture.plan,
    libraryIndexSha256: H("9"),
    providerRegistry: adapterRegistry,
    createdAt: fixedCreatedAt,
  });
  return {...fixture, ...built};
}

function writeLegacyJournalFixture(root, s13, candidateBatchHash) {
  const jobId = "legacy-fixture-job";
  const jobDir = path.join(root, "production", "jobs", jobId);
  fs.mkdirSync(jobDir, {recursive: true});
  fs.writeFileSync(path.join(jobDir, "job.json"), JSON.stringify({jobId, episode: "EP900", state: {status: "running"}}));
  const artifact = path.join(root, "assets", "history", "_review", "shortlist.json");
  fs.mkdirSync(path.dirname(artifact), {recursive: true});
  const bytes = Buffer.from(JSON.stringify(s13));
  fs.writeFileSync(artifact, bytes);
  const tracker = beginStage("media-shortlist", {root, episode: "EP900", command: [], details: {fixture: "legacy"}});
  tracker.complete({evidence: [path.relative(root, artifact)], details: {batchHash: candidateBatchHash, shortlistHash: s13.shortlistHash}});
  const event = readStageJournal(root).history.findLast(row => row.runId === tracker.runId && row.event === "completed");
  return {event, bytes};
}

test("pool index pages every candidate, binds overflow, and stays stable under provider-order changes", () => {
  const first = indexFixture({count: 251});
  const reordered = indexFixture({count: 251, reverse: true});
  assert.equal(first.index.slices.length, 2);
  assert.ok(first.index.slices.every(slice => slice.items.length <= 250 && slice.itemCount === slice.items.length));
  assert.equal(first.index.slices[0].items.length, 250);
  assert.equal(first.index.slices[1].items.length, 1);
  assert.equal(first.index.overflowGaps[0].reason, "omitted-by-cap");
  assert.equal(first.index.poolHash, reordered.index.poolHash);
  assert.equal(first.index.poolIndexSha256, reordered.index.poolIndexSha256);
  assert.equal(first.index.tagContractSha256, POOL_TAG_CONTRACT_SHA256);
  assert.equal(assertPoolTagRequestLimit(Array.from({length: 250}, () => ({}))), 250);
  assert.throws(() => assertPoolTagRequestLimit(Array.from({length: 251}, () => ({}))), /250-item request cap/);
  const overflow = buildPoolOverflowArtifact(first.index);
  assert.equal(validatePoolOverflow(overflow), true);
  const serialized = JSON.stringify(first.index);
  assert(!serialized.includes("previewUrl"));
  assert(!serialized.includes("downloadUrl"));
  assert(!serialized.includes("transient-preview-token"));
  assert(!serialized.includes("transient-signature"));
  assert(!serialized.includes("base64"));
  const empty = indexFixture({count: 0});
  assert.equal(empty.index.slices.length, 0);
  assert.equal(empty.index.overflowGaps[0].reason, "true-empty");
  const emptyShortlist = buildPoolShortlist({index: empty.index, plan: empty.plan});
  assert.deepEqual(emptyShortlist.items["allocation-a"], []);
  assert.equal(emptyShortlist.gaps[0].reason, "true-empty");
});

test("S12 checkpoint remains until S13 accepts the current complete batch, index, and shortlist", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pool-checkpoint-acceptance-"));
  try {
    const fixture = indexFixture();
    const checkpoint = path.join(root, "assets", "history", "_review", "pool_candidate_checkpoint.json");
    fs.mkdirSync(path.dirname(checkpoint), {recursive: true});
    fs.writeFileSync(checkpoint, JSON.stringify({status: "interrupted-not-usable"}));
    assert.throws(() => discardAcceptedPoolCheckpoint({root, batch: fixture.batch, index: fixture.index, shortlist: {batchHash: H("0")}}), /before accepting/);
    assert.equal(fs.existsSync(checkpoint), true, "a stale S13 acceptance cannot delete the resumable checkpoint");
    discardAcceptedPoolCheckpoint({root, batch: fixture.batch, index: fixture.index, shortlist: {batchHash: fixture.batch.batchHash}});
    assert.equal(fs.existsSync(checkpoint), false, "a current S13 acceptance retires the checkpoint");
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test("pool index merges allocation-scoped candidate aliases across compact batch rows", () => {
  const fixture = poolFixture({count: 1});
  const planItemB = {...fixture.plan.items[0], name: "beat-b-image", allocationId: "allocation-b", scriptBeatId: "beat-b"};
  fixture.plan.items.push(planItemB);
  fixture.plan.coverageEntities[0].allocationIds.push("allocation-b");
  fixture.plan.coverageEntities[0].beatIds = ["beat-a", "beat-b"];
  const coverageEntitiesSha256 = hashCanonical(fixture.plan.coverageEntities);
  fixture.plan.coverageEntitiesSha256 = coverageEntitiesSha256;
  fixture.batch.coverageEntitiesSha256 = coverageEntitiesSha256;
  const original = fixture.batch.items["beat-a-image"].candidates[0];
  const alias = (allocationId, beatId) => ({
    allocationId,
    coverageEntityId: "entity-a",
    beatId,
    queryLineage: [{providerId: "fixture-local", queryHash: H("e"), queryPass: 1, queryRole: "literal-subject", sourceAllocationIds: [allocationId]}],
  });
  original.allocationAliases = [alias("allocation-a", "beat-a")];
  fixture.batch.items["beat-b-image"] = {
    allocationId: "allocation-b",
    mediaType: "image",
    candidates: [{...structuredClone(original), allocationAliases: [alias("allocation-b", "beat-b")]}],
  };
  fixture.batch.batchHash = computeBatchHash(fixture.batch);

  const built = buildPoolIndex({batch: fixture.batch, plan: fixture.plan, libraryIndexSha256: H("9"), providerRegistry: adapterRegistry, createdAt: fixedCreatedAt});
  assert.deepEqual(built.index.slices[0].items[0].allocationAliases.map(row => row.allocationId).sort(), ["allocation-a", "allocation-b"]);
});

test("pool index rejects stale rights, changed-content tags, unsafe record URLs, and partial pools", () => {
  const base = poolFixture({count: 1});
  const staleRights = structuredClone(base.batch);
  staleRights.poolSlices[0].items[0].rightsSnapshotSha256 = H("8");
  staleRights.poolSlices[0].sliceSha256 = computeSliceSha256(staleRights.poolSlices[0].items);
  staleRights.poolHash = computePoolHash({slices: staleRights.poolSlices, overflowGaps: staleRights.overflowGaps});
  staleRights.batchHash = computeBatchHash(staleRights);
  assert.throws(() => buildPoolIndex({batch: staleRights, plan: base.plan, libraryIndexSha256: H("9"), providerRegistry: adapterRegistry}), /stale content or rights references/);

  const tagged = createPoolTagAttestation({
    candidate: base.candidates[0],
    observed: "A survey marker sits beside a harbour wall.",
    authoredBy: {provider: "gemini", model: "gemini-fixture", promptSha256: H("7")},
    producerRunId: base.batch.producerRunId,
    reviewerRunId: "s13-review-run",
  });
  assert.equal(tagged.mayAccept, false);
  const changedContent = structuredClone(base.batch);
  const row = changedContent.items["beat-a-image"].candidates[0];
  row.contentSha256 = H("6");
  changedContent.poolSlices[0].items[0].contentSha256 = H("6");
  changedContent.poolSlices[0].items[0].poolItemId = hashCanonical({entityId: "entity-a", mediaType: "image", candidateId: row.id, contentSha256: H("6")});
  changedContent.poolSlices[0].sliceSha256 = computeSliceSha256(changedContent.poolSlices[0].items);
  changedContent.poolHash = computePoolHash({slices: changedContent.poolSlices, overflowGaps: changedContent.overflowGaps});
  changedContent.batchHash = computeBatchHash(changedContent);
  assert.throws(() => buildPoolIndex({
    batch: changedContent,
    plan: base.plan,
    libraryIndexSha256: H("9"),
    providerRegistry: adapterRegistry,
    triage: {batchHash: changedContent.batchHash, flowId: FLOW_IDS.POOL_FIRST, flowIdentitySha256: base.plan.flowIdentitySha256, poolTags: {[row.id]: tagged}},
  }), /descriptive tags are stale/);

  const unsafe = poolFixture({count: 1});
  unsafe.batch.items["beat-a-image"].candidates[0].recordUrl = "https://example.test/record?token=do-not-persist";
  unsafe.batch.batchHash = computeBatchHash(unsafe.batch);
  assert.throws(() => buildPoolIndex({batch: unsafe.batch, plan: unsafe.plan, libraryIndexSha256: H("9"), providerRegistry: adapterRegistry}), /must not contain userinfo, a query, or a fragment/);

  const partial = poolFixture({count: 1});
  partial.batch.poolBatchComplete = false;
  assert.throws(() => computeBatchHash(partial.batch), /partial pool-first candidate batches are not usable identities/);
  assert.throws(() => buildPoolIndex({batch: partial.batch, plan: partial.plan, libraryIndexSha256: H("9"), providerRegistry: adapterRegistry}), /partial pool-first candidate batches are not usable identities/);
});

test("visual tag attestations are content-bound and can only guide a bounded shortlist", () => {
  const fixture = poolFixture({count: 14});
  const tagged = createPoolTagAttestation({
    candidate: fixture.candidates[0],
    observed: "A survey marker sits beside a harbour wall.",
    authoredBy: {provider: "gemini", model: "gemini-fixture", promptSha256: H("7")},
    producerRunId: fixture.batch.producerRunId,
    reviewerRunId: "s13-review-run",
  });
  const triage = {batchHash: fixture.batch.batchHash, flowId: FLOW_IDS.POOL_FIRST, flowIdentitySha256: fixture.plan.flowIdentitySha256, poolTags: {[tagged.candidateId]: tagged}};
  const built = buildPoolIndex({batch: fixture.batch, plan: fixture.plan, libraryIndexSha256: H("9"), providerRegistry: adapterRegistry, triage});
  const item = built.index.slices.flatMap(slice => slice.items).find(row => row.candidateId === tagged.candidateId);
  assert.equal(item.descriptiveTags.status, "attested");
  assert.equal(item.descriptiveTags.mayAccept, false);
  const shortlist = buildPoolShortlist({index: built.index, plan: fixture.plan, maxPerSlot: 3});
  assert.equal(shortlist.items["allocation-a"].length, 3);
  assert.equal(shortlist.maxCandidatesPerSlot, 3);
  assert.ok(shortlist.items["allocation-a"].every(row => row.mayAccept === false));
  assert.ok(shortlist.items["allocation-a"].every(row => row.rightsSnapshotSha256 === built.index.rightsSnapshotSha256));
  assert.throws(() => buildPoolShortlist({index: built.index, plan: fixture.plan, maxPerSlot: 251}), /maxPerSlot/);
});

test("pool shortlist carries image fallback clips and prefers footage before stills", () => {
  const fixture = indexFixture({count: 3, mediaTypes: ["image", "video", "model3d"]});
  fixture.plan.items[0].visualIntent += " shipwreck vessel";
  const shortlist = buildPoolShortlist({index: fixture.index, plan: fixture.plan, maxPerSlot: 3});
  assert.equal(shortlist.items["allocation-a"][0].mediaType, "video");
  assert.equal(shortlist.items["allocation-a"][0].fillRung, "real-footage");
  assert.deepEqual(shortlist.items["allocation-a"].map(row => row.mediaType), ["video", "image", "model3d"]);
  assert.deepEqual(shortlist.items["allocation-a"].map(row => row.fillRung), ["real-footage", "reviewed-still", "catalog-treatment"]);
});

test("pool shortlist refuses YouTube watch-page candidates until W186 excerpt evidence is registered", () => {
  const fixture = indexFixture({count: 1, mediaTypes: ["video"]});
  const candidate = fixture.index.slices[0].items[0];
  candidate.providerId = "youtube";
  candidate.sourceRecordIdentity.providerId = "youtube";
  candidate.refetchRecipe.adapterId = "youtube";
  fixture.index.poolIndexSha256 = computePoolIndexSha256(fixture.index);
  const shortlist = buildPoolShortlist({index: fixture.index, plan: fixture.plan, maxPerSlot: 3});
  assert.deepEqual(shortlist.items["allocation-a"], [], "an unregistered YouTube watch-page result is not a selectable pool candidate");
  assert.equal(shortlist.gaps[0].reason, "youtube-requires-w186-excerpt-registration");
  assert.deepEqual(shortlist.gaps[0].youtubeCandidateIds, [candidate.candidateId]);
});

test("pool-first S13 binds the current S10 inventory hash when no external index hash exists", () => {
  const fixture = poolFixture({count: 2});
  const actualHead = "a".repeat(40), inventoryHash = H("8");
  const output = runMediaShortlist({
    stageId: "S13", runIdentity: "s13-library-index-fallback", projectIdentity: "fixture-channel", episodeIdentity: "EP900",
    expectedHead: actualHead, actualHead,
    plan: {stageId: "S09", status: "succeeded", plan: fixture.plan},
    candidates: {stageId: "S12", status: "succeeded", batch: fixture.batch, batchHash: fixture.batch.batchHash},
    libraryInventory: {stageId: "S10", status: "succeeded", inventory: {items: []}, inventoryHash},
    channelId: "fixture-channel", strategyId: "documentary", providerRegistry: adapterRegistry,
  });
  const selector = resolveMediaFlow({requestedFlowId: FLOW_IDS.POOL_FIRST});
  if (!selector.ok) assert.equal(output.reason, "POOL_FIRST_NOT_SELECTABLE");
  else {
    assert.equal(output.status, "succeeded");
    assert.equal(output.poolIndex.libraryIndexSha256, inventoryHash);
  }
});

test("S14 reuses only exact current artifacts and requests changed or missing materialization", () => {
  const stageHead = "a".repeat(40);
  const blockedS13 = runMediaShortlist({
    stageId: "S13", runIdentity: "s13-fixture", projectIdentity: "fixture-channel", episodeIdentity: "EP900",
    expectedHead: stageHead, actualHead: stageHead,
    plan: {stageId: "S09", status: "succeeded", plan: {flowId: FLOW_IDS.POOL_FIRST, episode: "EP900"}},
    candidates: {stageId: "S12", status: "succeeded", batch: {flowId: FLOW_IDS.POOL_FIRST}},
  });
  const selector = resolveMediaFlow({requestedFlowId: FLOW_IDS.POOL_FIRST});
  if (!selector.ok) assert.equal(blockedS13.reason, "POOL_FIRST_NOT_SELECTABLE");
  else assert.notEqual(blockedS13.reason, "POOL_FIRST_NOT_SELECTABLE");
  assert.equal(Object.hasOwn(blockedS13, "outputTargets"), false);

  const built = indexFixture({count: 2});
  const shortlist = buildPoolShortlist({index: built.index, plan: built.plan, maxPerSlot: 2});
  const shortlistResult = {stageId: "S13", status: "succeeded", flowId: FLOW_IDS.POOL_FIRST, shortlist, poolIndex: built.index};
  const aliasShortlist = structuredClone(shortlist);
  aliasShortlist.items["allocation-alias"] = [structuredClone(shortlist.items["allocation-a"][0])];
  aliasShortlist.shortlistHash = computePoolShortlistSha256(aliasShortlist);
  const aliasPlan = buildPoolReviewArtifactPlan({shortlistResult: {...shortlistResult, shortlist: aliasShortlist}});
  assert.equal(aliasPlan.materializationRequests.length, 2, "an identical shared pool item is materialized once across allocation aliases");
  assert.equal(computePoolIndexSha256(built.index), built.index.poolIndexSha256);
  assert.equal(computePoolShortlistSha256(shortlist), shortlist.shortlistHash);
  const first = shortlist.items["allocation-a"][0];
  const priorArtifact = {
    poolItemId: first.poolItemId,
    candidateId: first.candidateId,
    contentSha256: first.contentSha256,
    rightsSnapshotSha256: built.index.rightsSnapshotSha256,
    placementHash: built.index.placementHash,
    artifactSha256: H("5"),
    readable: true,
    kind: "preview",
  };
  const planned = buildPoolReviewArtifactPlan({
    shortlistResult,
    priorManifest: {
      flowIdentitySha256: built.index.flowIdentitySha256,
      poolHash: built.index.poolHash,
      rightsSnapshotSha256: built.index.rightsSnapshotSha256,
      placementHash: built.index.placementHash,
      artifacts: [priorArtifact],
    },
  });
  assert.deepEqual(planned.reusablePoolItemIds, [first.poolItemId]);
  assert.equal(planned.materializationRequests.length, 1);
  assert.notEqual(planned.materializationRequests[0].poolItemId, first.poolItemId);
  const tamperedShortlist = structuredClone(shortlistResult);
  tamperedShortlist.shortlist.items["allocation-a"][0].contentSha256 = H("4");
  assert.throws(() => buildPoolReviewArtifactPlan({shortlistResult: tamperedShortlist}), /shortlist hash is stale/);
  const blockedS14 = runReviewArtifacts({
    stageId: "S14", runIdentity: "s14-fixture", projectIdentity: "fixture-channel", episodeIdentity: "EP900",
    expectedHead: "a".repeat(40), actualHead: "a".repeat(40), shortlist: shortlistResult, artifacts: [], priorManifest: {flowIdentitySha256: built.index.flowIdentitySha256, poolHash: built.index.poolHash, rightsSnapshotSha256: built.index.rightsSnapshotSha256, placementHash: built.index.placementHash, artifacts: [priorArtifact]},
  });
  if (!selector.ok) assert.equal(blockedS14.reason, "POOL_FIRST_NOT_SELECTABLE");
  else assert.notEqual(blockedS14.reason, "POOL_FIRST_NOT_SELECTABLE");
});

test("legacy default preserves captured S13/S14 hashes and journal bytes", () => {
  const head = "a".repeat(40);
  const base = {expectedHead: head, actualHead: head, runIdentity: "fixture-real-plan", projectIdentity: "fixture-channel", episodeIdentity: "EP900"};
  const rows = [
    {name: "beat_one_shot001_owned-miss", allocationId: "beat-one-primary", timelineStartSec: 0, timelineEndSec: 0.5, visualIntent: "Harbour evidence frame", evidenceSources: [{id: "S1"}]},
    {name: "beat_one_shot001_history", allocationId: "beat-one-primary", timelineStartSec: 0, timelineEndSec: 0.5, visualIntent: "Harbour evidence frame", evidenceSources: [{id: "S1"}]},
    {name: "beat_two_shot001_owned-miss", allocationId: "beat-two-primary", timelineStartSec: 0.5, timelineEndSec: 1, visualIntent: "Colour marker comparison", evidenceSources: [{id: "S2"}]},
    {name: "beat_two_shot001_history", allocationId: "beat-two-primary", timelineStartSec: 0.5, timelineEndSec: 1, visualIntent: "Colour marker comparison", evidenceSources: [{id: "S2"}]},
  ];
  const plan = {...base, stageId: "S09", status: "succeeded", planHash: H("b"), durationMs: 1000, plan: {schemaVersion: 3, durationSec: 1, items: rows}};
  const candidates = {...base, stageId: "S12", status: "succeeded", batchHash: H("c"), candidates: rows.map((row, index) => ({candidateId: `candidate-${index + 1}`, sha256: String(index + 1).padStart(64, "0"), allocationIds: [row.allocationId]}))};
  const fingerprintBefore = computeStageInputFingerprint({root: process.cwd(), episode: "EP900", stage: "S13"}).sha256;
  const before = runMediaShortlist({...base, plan, candidates});
  assert.equal(resolveMediaFlow().flowId, FLOW_IDS.LEGACY);
  assert.equal(before.shortlistHash, "828e88f8af87054e5a328d1fcd01957fd3e55b8a5d1e77c0c33de95d2cad4125");
  assert.equal(before.outputHash, "8d53ae8fe27513076c03e00320fd492ef119ff092992171c2ef2cfd454558041");
  assert.deepEqual(before.assignments.map(row => row.assignmentIdentity), [
    "619d89d3a0b3dacab1eeacaa616b9cfd00bbfb0ed434f506fb565daa5ee70aba",
    "4fbce5a5d8f1c577a9be4bce087ec6cd2606aa6cb267d38620656dde17705749",
  ]);
  const artifacts = before.assignments.map((row, index) => ({assignmentIdentity: row.assignmentIdentity, artifactSha256: String(index + 1).repeat(64), readable: true, kind: "fixture-strip"}));
  const s14Before = runReviewArtifacts({...base, shortlist: before, artifacts});
  assert.equal(s14Before.artifactManifestHash, "0f7fbfa20ffad628c8384a0de50f8d23f87ab44636e3864601639b8e83f81e77");
  assert.equal(s14Before.outputHash, "de16fe8bae820a2ffb178a2180a020a27d306aa5b079e08760d28e4b54b89807");
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w105-legacy-journal-"));
  try {
    const first = writeLegacyJournalFixture(tmpRoot, before, candidates.batchHash);
    assert.deepEqual(first.event.details, {fixture: "legacy", batchHash: candidates.batchHash, shortlistHash: before.shortlistHash});
    assert.deepEqual(first.event.evidence, [{path: path.join("assets", "history", "_review", "shortlist.json"), exists: true, sha256: sha(first.bytes)}]);
    const after = runMediaShortlist({...base, plan, candidates});
    const s14After = runReviewArtifacts({...base, shortlist: after, artifacts});
    assert.deepEqual(after, before);
    assert.deepEqual(s14After, s14Before);
    assert.equal(sha(Buffer.from(JSON.stringify(after))), "9ba8d02058c0fa85bb99d38b74dcb9ea7d4135d74890dc8808cf9b0815d3f951");
    assert.equal(sha(Buffer.from(JSON.stringify(s14After))), "fb2113ca48b815d5cc539861010420d7c747d199383e798a93d1b5c192e69cd7");
    const fingerprintAfter = computeStageInputFingerprint({root: process.cwd(), episode: "EP900", stage: "S13"}).sha256;
    assert.equal(fingerprintAfter, fingerprintBefore, "legacy S13 input fingerprint remains stable across the no-op flow branch");
  } finally {
    const resolved = path.resolve(tmpRoot), baseTemp = path.resolve(os.tmpdir()) + path.sep;
    if (!resolved.startsWith(baseTemp)) throw new Error(`refusing to remove W105 fixture outside temp root: ${resolved}`);
    fs.rmSync(resolved, {recursive: true, force: true});
  }
});
