import assert from "node:assert/strict";
import {buildTreatmentLadderIdentityRows, stableTreatmentLadderIdentity} from "./lib/treatment_ladder_identity.mjs";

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

const designOnlyDoc = structuredClone(candidateDoc);
delete designOnlyDoc.items.designed;
const designOnly = buildTreatmentLadderIdentityRows({...args, candidateDoc: designOnlyDoc}).outcomes.find(row => row.allocationId === "allocation-designed");
assert.equal(designOnly.name, "designed", "a direct S06 design allocation is identified by its current planned registry row");
assert.equal(designOnly.identity.candidateRowId, null, "a designed-only allocation has no invented candidate row id");
assert.equal(designOnly.identity.candidateRowSha256, null, "a designed-only allocation has no invented candidate row hash");
assert.equal(designOnly.identity.rungEvidence.assignment.treatmentId, "designed-scene");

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
