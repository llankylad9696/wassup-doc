#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";

import {applyS15RestoredResidualProviderFree} from "./lib/s15_restored_residual_provider_free.mjs";
import {buildReviewAdmissibilityManifest, reviewAdmissibilityContractSha256} from "./lib/review_contract_identity.mjs";

const hash = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const episode = ["EP", "900"].join("");
const batchHash = hash("provider-free-current-batch");
const artifactHash = hash("provider-free-image-artifact");
const allocationId = "fixture_provider_free_gap";
const candidateId = "fixture:image";

const candidate = {
  id: candidateId,
  provider: "fixture",
  providerId: candidateId,
  mediaType: "image",
  license: "cc0",
  width: 1920,
  height: 1080,
  reviewEvidence: {batchHash, artifactSha256: artifactHash},
};
const item = {mediaType: "image", mustShow: [], mustAvoid: [], candidates: [candidate]};
const selection = {
  pick: candidateId,
  scorecard: {semantic: 9, tone: 9, audienceFit: 9, editability: 9, quality: 9},
  reason: "This exact fixture artifact is suitable for the current visual beat and is clearly inspectable.",
  verifiedContent: "The reviewed fixture image visibly contains the exact current scene.",
  mustShowEvidence: [],
  mustAvoidEvidence: [],
  rightsVerdict: "cc0",
  rightsEvidence: "Fixture CC0 provenance is bound to this exact artifact.",
  authoredBy: {provider: "fixture", model: "fixture-reviewer"},
  rejected: [],
};
const semanticManifest = buildReviewAdmissibilityManifest({requirements: item, candidate, mediaType: "image", capability: "image-semantic", reviewerCapability: "image-semantic"});
const semanticHash = reviewAdmissibilityContractSha256(semanticManifest);
const ledgerVerdict = {
  id: candidateId,
  allocationId,
  candidateId,
  sourceWorkId: "",
  contentHash: artifactHash,
  artifactHash,
  reviewContract: "media-review-v4",
  reviewAdmissibilityContractSha256: semanticHash,
  weighted: 90,
  passesFloor: true,
  passesTolerance: true,
  selection,
};
const plan = {
  schemaVersion: 1,
  kind: "s15-restored-residual-dispatch-summary-v1",
  status: "read-only-plan",
  episode,
  stage: "S15",
  batchHash,
  planIdentity: hash("provider-free-plan"),
  providerFreeActions: [{kind: "deterministic-assignment", allocationId, candidateId, artifactHash}],
  units: [],
};
const selections = {
  schemaVersion: 2,
  episode,
  batchHash,
  reviewContractSha256: "media-review-v4",
  candidateVerdicts: {},
  verifierExclusions: {entries: []},
  assignmentState: {
    status: "INCOMPLETE",
    candidateBatchHash: batchHash,
    finalSelections: 0,
    provisionalSelections: {},
    unresolved: [allocationId],
    unresolvedDetails: {[allocationId]: {reason: "global_assignment_conflict"}},
  },
};
const candidates = {schemaVersion: 2, episode, batchHash, items: {[allocationId]: item}};
let lookupCount = 0;
const lookup = input => {
  lookupCount += 1;
  assert.deepEqual(input, {allocationId, provider: "fixture", providerId: candidateId, contentSha256: artifactHash, mediaType: "image"});
  return [{verdict: ledgerVerdict}];
};

const first = applyS15RestoredResidualProviderFree({plan, candidates, selectionDoc: selections, episode, batchHash, action: plan.providerFreeActions[0], lookupVerdictsByContent: lookup});
assert.equal(lookupCount, 1);
assert.equal(first.residualBefore, 1);
assert.equal(first.residualAfter, 0);
assert.equal(first.idempotent, false);
assert.equal(first.providerCalls, 0);
assert.equal(first.networkRequests, 0);
assert.equal(first.transmissionOpened, false);
assert.equal(first.selectionDoc.assignmentState.unresolved.length, 0);
assert.equal(first.selectionDoc.assignmentState.provisionalSelections[allocationId].pick, candidateId);
assert.equal(first.selectionDoc.candidateVerdicts[allocationId].length, 1);

const second = applyS15RestoredResidualProviderFree({plan, candidates, selectionDoc: first.selectionDoc, episode, batchHash, action: plan.providerFreeActions[0], lookupVerdictsByContent: lookup});
assert.equal(second.residualBefore, 0);
assert.equal(second.residualAfter, 0);
assert.equal(second.idempotent, true, "restart/replay of the same exact action is idempotent");
assert.equal(second.admittedEdges[0].alreadyPresent, true);
assert.equal(second.selectionDoc.candidateVerdicts[allocationId].length, 1);

assert.throws(() => applyS15RestoredResidualProviderFree({plan, candidates, selectionDoc: selections, episode, batchHash, action: {...plan.providerFreeActions[0], artifactHash: hash("foreign-artifact")}, lookupVerdictsByContent: lookup}), /absent from the sealed plan/);
assert.throws(() => applyS15RestoredResidualProviderFree({plan, candidates, selectionDoc: selections, episode, batchHash, action: {kind: "deterministic-assignment", allocationId: "foreign", candidateId, artifactHash}, lookupVerdictsByContent: lookup}), /absent from the sealed plan/);
assert.throws(() => applyS15RestoredResidualProviderFree({plan: {...plan, providerFreeActions: [...plan.providerFreeActions, {...plan.providerFreeActions[0]}]}, candidates, selectionDoc: selections, episode, batchHash, action: plan.providerFreeActions[0], lookupVerdictsByContent: lookup}), /ambiguous/);

const excluded = structuredClone(selections);
excluded.verifierExclusions.entries.push({status: "active", allocationId, candidateId, artifactHash, reviewContract: "media-review-v4"});
assert.throws(() => applyS15RestoredResidualProviderFree({plan, candidates, selectionDoc: excluded, episode, batchHash, action: plan.providerFreeActions[0], lookupVerdictsByContent: lookup}), /canonically verifier-excluded/);

console.log("test_s15_restored_residual_provider_free: PASS (exact action, idempotent restart, stale/foreign/duplicate/excluded fail-closed, providerCalls=0, networkRequests=0)");
