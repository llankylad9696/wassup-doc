import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  EMPTY_PLACEMENT_HASH,
  FLOW_IDS,
  OVERFLOW_CANDIDATE_ORDERING,
  SLICE_ORDERING,
  computePlacementHash,
  computePoolHash,
  computeSliceSha256,
  hashCanonical,
  resolveMediaFlow,
} from "../../build/tools/lib/media_flow_identity.mjs";
import {computeBatchHash} from "../../build/tools/lib/batch_hash.mjs";
import {buildPoolIndex} from "../../build/tools/lib/pool_index.mjs";
import {authorPlacementAdvisory} from "../../build/tools/author_placement_advisory.mjs";
import {MAX_PLACEMENT_ADVISORY_ROWS, MAX_PLACEMENT_AUTHOR_OUTPUT_TOKENS} from "../../build/tools/lib/placement_advisory_contract.mjs";
import {
  PLACEMENT_ADVISORY_SCHEMA_VERSION,
  PLACEMENT_AUTHOR_TASK,
  resolvePlacementAuthorRoute,
  verifyPlacementAdvisory,
} from "../../build/tools/verify_placement_advisory.mjs";
import {runMediaShortlist} from "../stages/S13/media-shortlist/shortlist_stage.mjs";
import {runReviewArtifacts} from "../stages/S14/review-artifacts/review_artifacts_stage.mjs";
import {runMediaReview} from "../stages/S15/media-review/media_review_stage.mjs";
import {beginStage, readStageJournal} from "../../build/tools/lib/stage_journal.mjs";
import {computeStageInputFingerprint} from "../../build/tools/lib/stage_input_fingerprint.mjs";
import {makeTestTempDir, removeTempDirSafe} from "../../build/tools/lib/test_temp.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const H = character => character.repeat(64);
const providerRegistry = [{id: "fixture-local"}];
const createdAt = "2026-09-28T08:00:00.000Z";

function placementFixture() {
  const flowIdentitySha256 = H("a");
  const sourcePlanSha256 = H("b");
  const coverageEntitiesSha256 = H("c");
  const sourceLedgerSha256 = H("d");
  const slots = [
    {allocationId: "allocation-image", beatId: "beat-image", mediaType: "image", timelineStartSec: 0, timelineEndSec: 5, visualIntent: "Harbour survey marker", intendedUse: "Show a survey marker beside the wall", mustShow: ["survey marker"]},
    {allocationId: "allocation-video", beatId: "beat-video", mediaType: "video", timelineStartSec: 5, timelineEndSec: 10, visualIntent: "Harbour wall inspection", intendedUse: "Show an inspection along the wall", mustShow: ["inspection"]},
  ];
  const coverageEntities = [
    {entityId: "entity-image", type: "object", label: "survey marker", priority: "primary", evidenceClass: "verified", claimIds: ["claim-image"], allocationIds: ["allocation-image"], beatIds: ["beat-image"]},
    {entityId: "entity-video", type: "action", label: "wall inspection", priority: "primary", evidenceClass: "verified", claimIds: ["claim-video"], allocationIds: ["allocation-video"], beatIds: ["beat-video"]},
  ];
  const plan = {
    schemaVersion: 3,
    episode: "EP900",
    flowId: FLOW_IDS.POOL_FIRST,
    channelId: "fixture-channel",
    strategyId: "documentary",
    flowIdentitySha256,
    sourcePlanSha256,
    sourceLedgerSha256,
    coverageEntitiesSha256,
    durationSec: 10,
    coverageEntities,
    items: slots.map(slot => ({...slot, name: slot.allocationId, allocationId: slot.allocationId, scriptBeatId: slot.beatId})),
  };
  const rightsRows = [];
  const candidates = slots.map((slot, index) => {
    const candidateId = index === 0 ? "fixture-local:image-001" : "fixture-local:video-001";
    const contentSha256 = sha(Buffer.from("fixture-media-" + index));
    const rightsEvidenceSha256 = sha(Buffer.from("fixture-rights-" + index));
    rightsRows.push({candidateId, rightsStatus: "review-required", rightsEvidenceSha256});
    return {
      id: candidateId,
      provider: "fixture-local",
      providerId: "item-" + (index + 1),
      mediaType: slot.mediaType,
      contentSha256,
      rightsEvidenceSha256,
      rightsStatus: "review-required",
      useScope: "documentary",
      territory: "worldwide",
      recordUrl: "https://example.test/records/item-" + (index + 1),
      ...(slot.mediaType === "video" ? {durationSec: 20} : {}),
      title: index === 0 ? "Survey marker beside a harbour wall" : "Inspection walk beside a harbour wall",
      description: "A documentary view of the harbour wall.",
      query: "harbour wall survey",
      attribution: "Fixture archive",
      coverageEntityIds: [coverageEntities[index].entityId],
      allocationAliases: [{
        allocationId: slot.allocationId,
        coverageEntityId: coverageEntities[index].entityId,
        beatId: slot.beatId,
        queryLineage: [{providerId: "fixture-local", queryHash: H("e"), queryPass: 1, queryRole: "literal-subject", sourceAllocationIds: [slot.allocationId]}],
      }],
    };
  });
  rightsRows.sort((a, b) => a.candidateId.localeCompare(b.candidateId));
  const rightsSnapshotSha256 = hashCanonical({flowIdentitySha256, rows: rightsRows});
  const slices = candidates.map((candidate, index) => {
    const entityId = coverageEntities[index].entityId;
    const ref = {
      poolItemId: hashCanonical({entityId, mediaType: candidate.mediaType, candidateId: candidate.id, contentSha256: candidate.contentSha256}),
      candidateId: candidate.id,
      contentSha256: candidate.contentSha256,
      rightsStatus: candidate.rightsStatus,
      rightsEvidenceSha256: candidate.rightsEvidenceSha256,
      rightsSnapshotSha256,
    };
    const items = [ref];
    return {entityId, sliceId: "slice-0001", ordering: SLICE_ORDERING, items, itemCount: items.length, sliceSha256: computeSliceSha256(items)};
  }).sort((a, b) => a.entityId.localeCompare(b.entityId));
  const overflowGaps = [];
  const poolHash = computePoolHash({slices, overflowGaps});
  const batch = {
    schemaVersion: 2,
    episode: plan.episode,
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
    generatedAt: createdAt,
    items: {
      [slots[0].allocationId]: {allocationId: slots[0].allocationId, mediaType: "image", candidates: [candidates[0]]},
      [slots[1].allocationId]: {allocationId: slots[1].allocationId, mediaType: "video", candidates: [candidates[1]]},
    },
  };
  batch.batchHash = computeBatchHash(batch);
  const built = buildPoolIndex({batch, plan, libraryIndexSha256: H("9"), providerRegistry, createdAt});
  return {plan, batch, candidates, index: built.index};
}

function draftFor(fixture) {
  return {
    schemaVersion: PLACEMENT_ADVISORY_SCHEMA_VERSION,
    flowId: FLOW_IDS.POOL_FIRST,
    episode: fixture.plan.episode,
    flowIdentitySha256: fixture.index.flowIdentitySha256,
    sourcePlanSha256: fixture.index.sourcePlanSha256,
    coverageEntitiesSha256: fixture.index.coverageEntitiesSha256,
    poolHash: fixture.index.poolHash,
    rightsSnapshotSha256: fixture.index.rightsSnapshotSha256,
    authoredBy: {routeTask: PLACEMENT_AUTHOR_TASK, provider: "claude-local", model: "claude-opus-5-5", promptSha256: H("7")},
    proposals: [
      {allocationId: "allocation-image", candidateId: fixture.candidates[0].id, coverageEntityId: "entity-image", candidateContentSha256: fixture.candidates[0].contentSha256, requestedInterval: {startSec: 0, endSec: 5}, fitStrength: "moderate", rationale: "The marker subject visually matches the slot intent.", factClaimIds: ["claim-image"]},
      {allocationId: "allocation-video", candidateId: fixture.candidates[1].id, coverageEntityId: "entity-video", candidateContentSha256: fixture.candidates[1].contentSha256, requestedInterval: {startSec: 5, endSec: 10}, sourceSpan: {inSec: 2, outSec: 9}, fitStrength: "strong", rationale: "The inspection view matches the requested action.", factClaimIds: ["claim-video"]},
    ],
    gaps: [],
  };
}

function legacyFixture(withAdvisoryNoise = false) {
  const head = "a".repeat(40);
  const base = {expectedHead: head, actualHead: head, runIdentity: "fixture-real-plan", projectIdentity: "fixture-channel", episodeIdentity: "EP900"};
  const rows = [
    {name: "beat_one_shot001_owned-miss", allocationId: "beat-one-primary", timelineStartSec: 0, timelineEndSec: 0.5, visualIntent: "Harbour evidence frame", evidenceSources: [{id: "S1"}]},
    {name: "beat_one_shot001_history", allocationId: "beat-one-primary", timelineStartSec: 0, timelineEndSec: 0.5, visualIntent: "Harbour evidence frame", evidenceSources: [{id: "S1"}]},
    {name: "beat_two_shot001_owned-miss", allocationId: "beat-two-primary", timelineStartSec: 0.5, timelineEndSec: 1, visualIntent: "Colour marker comparison", evidenceSources: [{id: "S2"}]},
    {name: "beat_two_shot001_history", allocationId: "beat-two-primary", timelineStartSec: 0.5, timelineEndSec: 1, visualIntent: "Colour marker comparison", evidenceSources: [{id: "S2"}]},
  ];
  const plan = {...base, stageId: "S09", status: "succeeded", planHash: H("b"), durationMs: 1000, plan: {schemaVersion: 3, durationSec: 1, items: rows}};
  const candidates = {...base, stageId: "S12", status: "succeeded", batchHash: H("c"), candidates: rows.map((row, index) => ({candidateId: "candidate-" + (index + 1), sha256: String(index + 1).padStart(64, "0"), allocationIds: [row.allocationId]}))};
  const s13Input = {...base, plan, candidates, ...(withAdvisoryNoise ? {placementAdvisory: {flowId: FLOW_IDS.POOL_FIRST, proposals: [{candidateId: "invented", rationale: "must remain ignored in legacy"}]}} : {})};
  const s13 = runMediaShortlist(s13Input);
  const s14 = runReviewArtifacts({...base, shortlist: s13, artifacts: s13.assignments.map((row, index) => ({assignmentIdentity: row.assignmentIdentity, artifactSha256: String(index + 1).repeat(64), readable: true, kind: "fixture-strip"}))});
  const s15 = runMediaReview({
    ...base,
    stageId: "S15",
    producerId: "fixture-producer",
    reviewerId: "fixture-reviewer",
    plan,
    shortlist: s13,
    artifacts: {stageId: "S14", status: "succeeded", artifactManifestHash: s14.artifactManifestHash},
    decisions: s13.assignments.map(row => ({assignmentIdentity: row.assignmentIdentity, decision: "final", candidateSha256: row.sha256})),
    ...(withAdvisoryNoise ? {placementAdvisory: {flowId: FLOW_IDS.POOL_FIRST, poolHash: H("f"), proposals: [{candidateId: "invented"}]}, poolIndex: {flowId: FLOW_IDS.POOL_FIRST}} : {}),
  });
  return {base, candidates, s13, s14, s15};
}

function journalBinding(stage, evidenceRows, details) {
  const root = makeTestTempDir("w106-legacy-journal-");
  try {
    const jobId = "legacy-fixture-job";
    fs.mkdirSync(path.join(root, "production", "jobs", jobId), {recursive: true});
    fs.writeFileSync(path.join(root, "production", "jobs", jobId, "job.json"), JSON.stringify({jobId, episode: "EP900", state: {status: "running"}}));
    for (const row of evidenceRows) {
      const target = path.join(root, row.path);
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, row.bytes);
    }
    const tracker = beginStage(stage, {root, episode: "EP900", command: [], details: {fixture: "legacy"}});
    tracker.complete({evidence: evidenceRows.map(row => row.path), details});
    const event = readStageJournal(root).history.findLast(row => row.runId === tracker.runId && row.event === "completed");
    return {details: event.details, evidence: event.evidence};
  } finally {
    const resolved = path.resolve(root), baseTemp = path.resolve(os.tmpdir()) + path.sep;
    if (!resolved.startsWith(baseTemp)) throw new Error("refusing to remove W106 fixture outside temp root");
    removeTempDirSafe(resolved);
  }
}

function legacySnapshot(withAdvisoryNoise) {
  const result = legacyFixture(withAdvisoryNoise);
  const s13Bytes = Buffer.from(JSON.stringify(result.s13));
  const s14Bytes = Buffer.from(JSON.stringify(result.s14));
  const s15Selections = Buffer.from(JSON.stringify(result.s15.selections));
  const s15Attestation = Buffer.from(JSON.stringify(result.s15.attestation));
  return {
    s13: result.s13,
    s14: result.s14,
    s15: result.s15,
    s13ArtifactSha256: sha(s13Bytes),
    s14ArtifactSha256: sha(s14Bytes),
    s15SelectionsSha256: sha(s15Selections),
    s15AttestationSha256: sha(s15Attestation),
    fingerprints: {
      s13: computeStageInputFingerprint({root: process.cwd(), episode: "EP900", stage: "S13"}).sha256,
      s15: computeStageInputFingerprint({root: process.cwd(), episode: "EP900", stage: "S15"}).sha256,
    },
    journals: {
      s13: journalBinding("media-shortlist", [{path: path.join("assets", "history", "_review", "shortlist.json"), bytes: s13Bytes}], {fixture: "legacy", batchHash: result.candidates.batchHash, shortlistHash: result.s13.shortlistHash}),
      s14: journalBinding("history-review-artifacts", [{path: path.join("assets", "history", "_review", "strips", "fixture.json"), bytes: s14Bytes}], {fixture: "legacy", artifactManifestHash: result.s14.artifactManifestHash}),
      s15: journalBinding("independent-media-review", [
        {path: path.join("assets", "history", "_review", "selections.json"), bytes: s15Selections},
        {path: path.join("assets", "history", "_review", "review_attestation.json"), bytes: s15Attestation},
      ], {fixture: "legacy", shortlistHash: result.s13.shortlistHash, selectionHash: result.s15.selectionHash}),
    },
  };
}

test("placement advisory schema is strict and its verifier binds current slot, pool, rights, and content identities", () => {
  const schema = JSON.parse(fs.readFileSync(new URL("../../build/contracts/placement_advisory.schema.json", import.meta.url), "utf8"));
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.proposals.maxItems, MAX_PLACEMENT_ADVISORY_ROWS);
  assert.equal(schema.properties.gaps.maxItems, MAX_PLACEMENT_ADVISORY_ROWS);
  assert.equal(schema.$defs.proposal.additionalProperties, false);
  assert.equal(schema.$defs.gap.additionalProperties, false);
  const fixture = placementFixture();
  const draft = draftFor(fixture);
  const verified = verifyPlacementAdvisory(draft, {plan: fixture.plan, poolIndex: fixture.index});
  assert.equal(verified.placementHash, computePlacementHash(verified.advisory));
  assert.equal(verified.advisory.placementHash, undefined);
  assert.equal(verified.advisory.flowId, FLOW_IDS.POOL_FIRST);
  assert.throws(() => verifyPlacementAdvisory({...draft, proposals: [{...draft.proposals[0], candidateId: "invented-candidate"}]}, {plan: fixture.plan, poolIndex: fixture.index}), /unknown candidateId/);
  for (const field of ["poolHash", "rightsSnapshotSha256", "sourcePlanSha256", "coverageEntitiesSha256", "flowIdentitySha256"]) {
    const stale = {...draft, [field]: H("f")};
    assert.throws(() => verifyPlacementAdvisory(stale, {plan: fixture.plan, poolIndex: fixture.index}), /stale or mismatched/);
  }
  assert.throws(() => verifyPlacementAdvisory({...draft, proposals: [{...draft.proposals[0], candidateContentSha256: H("f")}]}, {plan: fixture.plan, poolIndex: fixture.index}), /content hash is stale/);
  assert.throws(() => verifyPlacementAdvisory({...draft, proposals: [{...draft.proposals[0], requestedInterval: {startSec: 0, endSec: 6}}]}, {plan: fixture.plan, poolIndex: fixture.index}), /outside its S09 slot/);
  assert.throws(() => verifyPlacementAdvisory({...draft, proposals: [{...draft.proposals[1], sourceSpan: {inSec: 4, outSec: 21}}]}, {plan: fixture.plan, poolIndex: fixture.index}), /within durationSec/);
  assert.throws(() => verifyPlacementAdvisory({...draft, proposals: [{...draft.proposals[0], factClaimIds: ["invented-claim"]}]}, {plan: fixture.plan, poolIndex: fixture.index}), /unsupported fact claim ID/);
  assert.throws(() => verifyPlacementAdvisory({...draft, proposals: [{...draft.proposals[0], rationale: "api_key=hidden-value must not persist"}]}, {plan: fixture.plan, poolIndex: fixture.index}), /short safe text/);
  assert.throws(() => verifyPlacementAdvisory({...draft, authoredBy: {...draft.authoredBy, routeTask: "unknown-placement-route"}}, {plan: fixture.plan, poolIndex: fixture.index}), error => error.code === "PLACEMENT_AUTHOR_ROUTE_UNKNOWN");
  assert.throws(() => verifyPlacementAdvisory({...draft, proposals: Array.from({length: MAX_PLACEMENT_ADVISORY_ROWS + 1}, () => draft.proposals[0])}, {plan: fixture.plan, poolIndex: fixture.index}), /row output cap/);
  const weak = verifyPlacementAdvisory({...draft, proposals: [{...draft.proposals[0], fitStrength: "weak"}], gaps: []}, {plan: fixture.plan, poolIndex: fixture.index});
  assert.deepEqual(weak.advisory.proposals, []);
  assert.equal(weak.advisory.gaps[0].allocationId, "allocation-image");
  assert.equal(weak.advisory.gaps[0].reason, "weak-fit");
  assert.deepEqual(verifyPlacementAdvisory(null, {plan: fixture.plan, poolIndex: fixture.index}).placementHash, EMPTY_PLACEMENT_HASH);
  const blockedReview = runMediaReview({
    stageId: "S15", runIdentity: "s15-pool-fixture", projectIdentity: "fixture-channel", episodeIdentity: "EP900",
    expectedHead: "a".repeat(40), actualHead: "a".repeat(40),
    producerId: "fixture-producer", reviewerId: "fixture-reviewer",
    plan: {stageId: "S09", status: "succeeded", plan: fixture.plan},
    shortlist: {stageId: "S13", status: "succeeded", flowId: FLOW_IDS.POOL_FIRST, shortlist: {flowId: FLOW_IDS.POOL_FIRST, assignments: []}, poolIndex: fixture.index},
    artifacts: {stageId: "S14", status: "succeeded", artifactManifestHash: H("8")},
    decisions: [{assignmentIdentity: "fixture-assignment", decision: "final"}],
  });
  const w103 = resolveMediaFlow({requestedFlowId: FLOW_IDS.POOL_FIRST});
  if (!w103.ok) assert.equal(blockedReview.reason, "POOL_FIRST_NOT_SELECTABLE", "W106 cannot bypass the closed W103 selector");
  else assert.notEqual(blockedReview.reason, "POOL_FIRST_NOT_SELECTABLE", "W106 does not close a currently valid W103 selector");
});

test("author uses the live lean Claude route, caps prompts, and can be mocked without a CLI", async () => {
  const fixture = placementFixture();
  const draft = draftFor(fixture);
  let calls = 0;
  const authored = await authorPlacementAdvisory({
    plan: fixture.plan,
    batch: fixture.batch,
    poolIndex: fixture.index,
    callClaudeLocalImpl: async options => {
      calls += 1;
      assert.equal(options.model, "claude-opus-5-5");
      assert.equal(options.jsonMode, true);
      assert.ok(options.maxOutputTokens <= MAX_PLACEMENT_AUTHOR_OUTPUT_TOKENS);
      assert.ok(!options.userText.includes("https://example.test/records"));
      return {text: JSON.stringify({proposals: [draft.proposals[0]], gaps: []})};
    },
  });
  assert.equal(calls, 1);
  assert.equal(authored.advisory.authoredBy.routeTask, PLACEMENT_AUTHOR_TASK);
  assert.equal(authored.placementHash, computePlacementHash(authored.advisory));
  assert.equal(resolvePlacementAuthorRoute().model, "claude-opus-5-5");
  let unknownRouteCalled = false;
  await assert.rejects(authorPlacementAdvisory({
    plan: fixture.plan,
    batch: fixture.batch,
    poolIndex: fixture.index,
    routeTask: "unknown-placement-route",
    callClaudeLocalImpl: async () => { unknownRouteCalled = true; return {text: "{}"}; },
  }), error => error.code === "PLACEMENT_AUTHOR_ROUTE_UNKNOWN");
  assert.equal(unknownRouteCalled, false);
});

test("legacy S13-S15 identities, fingerprints, journal bindings, and artifact bytes match pre-W106 baselines", () => {
  const before = legacySnapshot(false);
  const after = legacySnapshot(true);
  assert.equal(before.s13.shortlistHash, "828e88f8af87054e5a328d1fcd01957fd3e55b8a5d1e77c0c33de95d2cad4125");
  assert.equal(before.s13.outputHash, "8d53ae8fe27513076c03e00320fd492ef119ff092992171c2ef2cfd454558041");
  assert.equal(before.s14.outputHash, "de16fe8bae820a2ffb178a2180a020a27d306aa5b079e08760d28e4b54b89807");
  assert.equal(before.s15.selectionHash, "80ac4ee6d9fbf67b8a2b8fdd0d6e5a6657ea926ad80cb5af66cd8b2778ed6922");
  assert.equal(before.s15.outputHash, "ead3e62601bd420a672d2088d1971bbaac9788189f4977be5e3228c059b40bf9");
  assert.equal(before.s13ArtifactSha256, "9ba8d02058c0fa85bb99d38b74dcb9ea7d4135d74890dc8808cf9b0815d3f951");
  assert.equal(before.s14ArtifactSha256, "fb2113ca48b815d5cc539861010420d7c747d199383e798a93d1b5c192e69cd7");
  assert.equal(sha(Buffer.from(JSON.stringify(before.s15))), "0df7b624f9bbd4a0c53508e0ace8d207b54af9b988a639c9b65ddce3b8225e33");
  assert.equal(after.fingerprints.s13, before.fingerprints.s13, "legacy S13 input fingerprint is unchanged by advisory input");
  assert.equal(after.fingerprints.s15, before.fingerprints.s15, "legacy S15 input fingerprint is unchanged by advisory input");
  assert.deepEqual(after, before, "legacy default ignores pool-first advisory input and preserves identities, journal bindings, and bytes");
});
