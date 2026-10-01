import assert from "node:assert/strict";
import fs from "node:fs";
import {buildTreatmentLadderIdentityRows, stableTreatmentLadderIdentity, treatmentLadderGapBudget} from "./lib/treatment_ladder_identity.mjs";
import {resolveVisualMixTargets} from "./lib/media_role_policy.mjs";
import {TREATMENT_LADDER_STATUS, TREATMENT_LADDER_VISUAL_CLASS} from "./lib/treatment_ladder_vocabulary.mjs";

const rungs = ["bounded-widening", "narrative-broll", "still-motion", "designed-registry", "generated-illustrative-last"];
const candidateDoc = {
  episode: "EP999",
  items: {
    designed: {allocationId: "allocation-designed", beatId: "beat-designed", scriptBeatId: "beat-designed", visualRole: "designed", productionClass: "designed-takeover", candidates: []},
    generated: {allocationId: "allocation-generated", beatId: "beat-generated", scriptBeatId: "beat-generated", visualRole: "narrative-broll", productionClass: "illustrative", evidenceBearing: false, actionRequirement: {mode: "contextual"}, outcome: "documented-miss", candidates: []},
    reviewed: {allocationId: "allocation-reviewed", beatId: "beat-reviewed", scriptBeatId: "beat-reviewed", visualRole: "narrative-broll", candidates: [{id: "reviewed-candidate", provider: "pexels", providerId: "reviewed-candidate", mediaType: "video", contentHash: "a".repeat(64)}]},
  },
};
const planDoc = {episode: "EP999", items: [
  {name: "designed", allocationId: "allocation-designed", beatId: "beat-designed", scriptBeatId: "beat-designed", lane: "visual-primary", outcome: "designed-selected", assetClass: "designed-html", treatmentId: "designed-scene", visualRole: "designed"},
  {name: "generated", allocationId: "allocation-generated", beatId: "beat-generated", scriptBeatId: "beat-generated", lane: "visual-primary", outcome: "documented-miss", mediaType: "image", visualRole: "narrative-broll"},
  {name: "generated_generated", allocationId: "allocation-generated", beatId: "beat-generated", scriptBeatId: "beat-generated", lane: "visual-primary", outcome: "generated-selected", mediaType: "image", visualRole: "narrative-broll", illustrativeOnly: true, treatmentId: "still-motion", manifest: "assets/generated/generated_image_manifest.json", manifestName: "beat-generated", file: "assets/generated/images/not-produced-until-s17.png"},
  {name: "reviewed", allocationId: "allocation-reviewed", beatId: "beat-reviewed", scriptBeatId: "beat-reviewed", lane: "visual-primary", outcome: "selected", mediaType: "video", visualRole: "narrative-broll"},
]};
const selectionDoc = {items: {}, assignmentState: {status: "INCOMPLETE", provisionalSelections: {reviewed: {pick: "reviewed-candidate", selectionState: "PROVISIONALLY_SELECTED"}}, candidateBatchHash: "batch"}};
const missDoc = {items: {generated: {status: "verified-miss", generationEligibility: "illustrative-generatable"}}};
const mediaPolicy = JSON.parse(fs.readFileSync(new URL("../config/media_review_policy.json", import.meta.url), "utf8"));
const channelProfile = JSON.parse(fs.readFileSync(new URL("../intelligence/channel_profile.json", import.meta.url), "utf8"));
const args = {
  candidateDoc,
  planDoc,
  selectionDoc,
  missDoc,
  scriptBeatById: new Map([[
    "beat-designed", {id: "beat-designed", visualIntent: "A clean designed treatment using the authored beat."},
  ]]),
  enabledTreatments: ["designed-scene", "still-motion"],
  rungs,
  movingFootageTarget: resolveVisualMixTargets(mediaPolicy, channelProfile).minimumMovingFootageShare,
};

const first = buildTreatmentLadderIdentityRows(args);
assert.deepEqual(first.errors, []);
const designed = first.outcomes.find(row => row.allocationId === "allocation-designed");
const generated = first.outcomes.find(row => row.allocationId === "allocation-generated");
const reviewed = first.outcomes.find(row => row.allocationId === "allocation-reviewed");
assert.equal(designed.selectedRung, "designed-registry");
assert.equal(designed.identity.selectionState, "PLANNED_REGISTRY_ASSIGNMENT");
assert.equal(designed.identity.rungEvidence.kind, "planned-registry-assignment");
assert.equal(generated.selectedRung, "generated-illustrative-last");
assert.equal(generated.identity.rungEvidence.assignment.name, "generated_generated");
assert.equal("file" in generated.identity.rungEvidence.assignment, false, "S15 binds the planned S17 registry assignment without requiring its future image file");
assert.equal(generated.identity.candidateRowId, "generated");
assert.match(generated.identity.candidateRowSha256, /^[a-f0-9]{64}$/);
assert.equal(reviewed.identity.selectionState, "PROVISIONALLY_SELECTED", "the shared identity binds the current provisional selection state");
const finalReviewed = buildTreatmentLadderIdentityRows({...args, selectionDoc: {...selectionDoc, items: {reviewed: {pick: "reviewed-candidate"}}, assignmentState: {provisionalSelections: {}}}})
  .outcomes.find(row => row.allocationId === "allocation-reviewed");
assert.equal(finalReviewed.identity.selectionState, "FINAL_SELECTED", "the shared identity changes when the final selection state changes");
assert.notEqual(reviewed.identity.selectionState, finalReviewed.identity.selectionState);

const queuedCandidate = {
  id: "topic-pool-clip",
  mediaType: "video",
  contentHash: "c".repeat(64),
  reviewEvidence: {artifactSha256: "c".repeat(64)},
  topicPoolMatch: {targetVisualRole: "narrative-broll", targetAllocationId: "allocation-queued", rank: 1, poolAlias: true},
};
const queuedCandidates = structuredClone(candidateDoc);
queuedCandidates.items.queued = {
  allocationId: "allocation-queued", beatId: "beat-queued", scriptBeatId: "beat-queued", visualRole: "narrative-broll",
  candidates: [queuedCandidate],
};
const queuedPlan = {...planDoc, items: [...planDoc.items, {
  name: "queued", allocationId: "allocation-queued", beatId: "beat-queued", scriptBeatId: "beat-queued",
  lane: "visual-primary", outcome: "selected", mediaType: "image", treatmentId: "still-motion", visualRole: "narrative-broll",
}]};
const queuedArgs = {...args, candidateDoc: queuedCandidates, planDoc: queuedPlan,
  selectionDoc: {...selectionDoc, candidateVerdicts: {}},
  scriptBeatById: new Map([...args.scriptBeatById, ["beat-queued", {id: "beat-queued", narration: "The Colorado River flows beside Hoover Dam.", visualIntent: "Show contextual river movement near Hoover Dam.", anchors: {places: ["Hoover Dam"]}}]])};
const queued = buildTreatmentLadderIdentityRows(queuedArgs).outcomes.find(row => row.allocationId === "allocation-queued");
assert.equal(queued.status, TREATMENT_LADDER_STATUS.QUEUED_FOR_REVIEW, "unreviewed exact topic-pool clips queue ahead of still or designed fallback while moving footage is below target");
assert.equal(queued.visualClass, TREATMENT_LADDER_VISUAL_CLASS.QUEUED_FOR_REVIEW);
assert.deepEqual(queued.pendingReviewPairs.map(pair => pair.candidateId), ["topic-pool-clip"]);
assert.equal(queued.rungs.find(row => row.name === "narrative-broll").status, TREATMENT_LADDER_STATUS.QUEUED_FOR_REVIEW);
assert.equal(queued.rungs.find(row => row.name === "still-motion").status, "blocked-by-pending-review");
const queuedGapBudget = treatmentLadderGapBudget({
  reviewQualityGaps: Array.from({length: 7}, (_, index) => ({name: `queued-gap-${index}`})),
  outcomes: Array.from({length: 7}, (_, index) => ({name: `queued-gap-${index}`, status: TREATMENT_LADDER_STATUS.QUEUED_FOR_REVIEW})),
  maxAutoResolve: 5,
});
assert.deepEqual(queuedGapBudget, {actionableCount: 0, queuedCount: 7, directDesignedCount: 0, exceeded: false}, "valid queued reviews do not consume the bounded rung pass or fail S15");
assert.equal(treatmentLadderGapBudget({reviewQualityGaps: Array.from({length: 6}, (_, index) => ({name: `open-gap-${index}`})), outcomes: [], maxAutoResolve: 5}).exceeded, true, "the configured rung ceiling still fails closed for unqueued gaps");
const notBelowBand = buildTreatmentLadderIdentityRows({...queuedArgs, movingFootageTarget: 0}).outcomes.find(row => row.allocationId === "allocation-queued");
assert.notEqual(notBelowBand.status, "queued-for-review", "the topic-pool queue activates only below the configured moving-footage band");

const evidenceCandidates = {...queuedCandidates, batchHash: "batch", items: {...queuedCandidates.items,
  "evidence-queued": {allocationId: "allocation-evidence-queued", beatId: "beat-evidence-queued", scriptBeatId: "beat-evidence-queued", visualRole: "evidence",
    evidenceBearing: true, candidates: [{id: "pending-proof", mediaType: "image", contentHash: "e".repeat(64)}]},
}};
const evidencePlan = {...queuedPlan, items: [...queuedPlan.items, {name: "evidence-queued", allocationId: "allocation-evidence-queued", beatId: "beat-evidence-queued", scriptBeatId: "beat-evidence-queued", lane: "visual-primary", outcome: "selected", mediaType: "image", visualRole: "evidence"}]};
const evidenceQueued = buildTreatmentLadderIdentityRows({...queuedArgs, candidateDoc: evidenceCandidates, planDoc: evidencePlan,
  selectionDoc: {...selectionDoc, assignmentState: {candidateBatchHash: "batch", provisionalSelections: {}, ledgerReconciliation: {deferredPairs: [{name: "evidence-queued", candidateId: "pending-proof", status: "deferred"}]}}},
  scriptBeatById: new Map([...queuedArgs.scriptBeatById, ["beat-evidence-queued", {id: "beat-evidence-queued", narration: "A National Park Service record identifies the named archival photograph.", visualIntent: "Show the exact archival photograph as evidence.", anchors: {places: ["Hoover Dam"]}}]])})
  .outcomes.find(row => row.allocationId === "allocation-evidence-queued");
assert.equal(evidenceQueued.status, TREATMENT_LADDER_STATUS.QUEUED_FOR_REVIEW, "an exact deferred proof candidate remains queued instead of becoming a terminal held row");
assert.equal(evidenceQueued.rungs.find(row => row.name === "bounded-widening").status, TREATMENT_LADDER_STATUS.QUEUED_FOR_REVIEW, "evidence review resumes at the strict first rung");

const evidenceBlockedDoc = structuredClone(evidenceCandidates);
evidenceBlockedDoc.items["evidence-blocked"] = {
  allocationId: "allocation-evidence-blocked", beatId: "beat-evidence-blocked", scriptBeatId: "beat-evidence-blocked",
  visualRole: "evidence", evidenceBearing: true, outcome: "selected",
  candidates: [{id: "unproven-source", mediaType: "image", contentHash: "f".repeat(64)}],
};
const evidenceBlockedPlan = {...evidencePlan, items: [...evidencePlan.items, {
  name: "evidence-blocked", allocationId: "allocation-evidence-blocked", beatId: "beat-evidence-blocked",
  scriptBeatId: "beat-evidence-blocked", lane: "visual-primary", outcome: "selected", mediaType: "image", visualRole: "evidence",
}]};
const evidenceBlocked = buildTreatmentLadderIdentityRows({...queuedArgs, candidateDoc: evidenceBlockedDoc, planDoc: evidenceBlockedPlan,
  selectionDoc: {...selectionDoc, assignmentState: {candidateBatchHash: "batch", provisionalSelections: {}, ledgerReconciliation: {deferredPairs: []}}},
  scriptBeatById: new Map([...queuedArgs.scriptBeatById, ["beat-evidence-blocked", {id: "beat-evidence-blocked", narration: "A dated primary source confirms the named claim.", visualIntent: "Show the exact primary source supporting the claim.", anchors: {places: ["Hoover Dam"]}}]])})
  .outcomes.find(row => row.allocationId === "allocation-evidence-blocked");
assert.equal(evidenceBlocked.status, TREATMENT_LADDER_STATUS.BLOCKED_BY_ROLE_FLOOR, "missing strict source evidence remains an explicit blocked rung");
assert.equal(evidenceBlocked.selectedRung, undefined, "a strict evidence beat cannot be marked resolved without source evidence");
assert.equal(evidenceBlocked.visualClass, TREATMENT_LADDER_VISUAL_CLASS.BLOCKED);

const terminalQueue = buildTreatmentLadderIdentityRows({...queuedArgs, candidateDoc: {...queuedCandidates, items: {...queuedCandidates.items, queued: {...queuedCandidates.items.queued, candidates: []}}}})
  .outcomes.find(row => row.allocationId === "allocation-queued");
assert.equal(terminalQueue.status, TREATMENT_LADDER_STATUS.QUEUED_FOR_TERMINAL_REVIEW, "eligible narrative residuals advance to the last rung only after supervisor terminal proof");
assert.equal(terminalQueue.visualClass, TREATMENT_LADDER_VISUAL_CLASS.QUEUED_FOR_TERMINAL_REVIEW);
assert.equal(terminalQueue.rungs.find(row => row.name === "generated-illustrative-last").status, "awaiting-terminal-proof");

const designOnlyDoc = structuredClone(candidateDoc);
delete designOnlyDoc.items.designed;
const designOnly = buildTreatmentLadderIdentityRows({...args, candidateDoc: designOnlyDoc}).outcomes.find(row => row.allocationId === "allocation-designed");
assert.equal(designOnly.name, "designed", "a direct S06 design allocation is identified by its current planned registry row");
assert.equal(designOnly.identity.candidateRowId, null, "a designed-only allocation has no invented candidate row id");
assert.equal(designOnly.identity.candidateRowSha256, null, "a designed-only allocation has no invented candidate row hash");
assert.equal(designOnly.identity.rungEvidence.assignment.treatmentId, "designed-scene");
const directNarrativeDesign = buildTreatmentLadderIdentityRows({...args,
  candidateDoc: designOnlyDoc,
  scriptBeatById: new Map([["beat-designed", {id: "beat-designed", narration: "Workers found steady jobs building the dam.", visualIntent: "A source-grounded contextual treatment of the construction workforce."}]])})
  .outcomes.find(row => row.allocationId === "allocation-designed");
assert.equal(directNarrativeDesign.role, "designed", "a current registered direct-design assignment retains its authored design role for contextual narration");
assert.equal(directNarrativeDesign.selectedRung, "designed-registry");

const same = buildTreatmentLadderIdentityRows(args);
assert.equal(stableTreatmentLadderIdentity(first.outcomes), stableTreatmentLadderIdentity(same.outcomes), "writer and verifier projection is deterministic");

const changedCandidate = structuredClone(candidateDoc);
changedCandidate.items.generated.visualIntent = "Changed allocation evidence";
const changed = buildTreatmentLadderIdentityRows({...args, candidateDoc: changedCandidate});
assert.notEqual(generated.identity.candidateRowSha256, changed.outcomes.find(row => row.allocationId === "allocation-generated").identity.candidateRowSha256, "the current candidate row hash binds its complete source row");

const unregistered = buildTreatmentLadderIdentityRows({...args, enabledTreatments: ["designed-scene"]});
assert.equal(unregistered.outcomes.find(row => row.allocationId === "allocation-generated").selectedRung, undefined, "a generated terminal without a currently enabled registry assignment stays held");

const duplicateCandidates = structuredClone(candidateDoc);
duplicateCandidates.items.generated_duplicate = {...duplicateCandidates.items.generated};
const duplicate = buildTreatmentLadderIdentityRows({...args, candidateDoc: duplicateCandidates});
assert.ok(duplicate.errors.some(error => error.includes("allocation-generated: expected one current candidate row")), "ambiguous allocation identity fails closed");

console.log("test_treatment_ladder_identity: PASS (shared allocation identity, row hashes, selection state, planned registry evidence, and fail-closed ambiguity)");
