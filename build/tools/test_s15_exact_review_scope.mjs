import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  assessS15StoredVerdict,
  dispatchUnitMatchesSummary,
  sealS15MissingReviewScope,
  sealedExactFrontierMayProceedProviderFree,
  s15ReviewUnitKey,
} from "./lib/s15_exact_review_scope.mjs";
import {recordS15VerifierRejection} from "./lib/s15_verifier_exclusions.mjs";
import {buildReviewAdmissibilityManifest, buildReviewExecutionManifest, buildSelectionProjectionManifest, executionContractSha256, reviewAdmissibilityContractSha256, selectionProjectionSha256} from "./lib/review_contract_identity.mjs";

const hash = (char) => char.repeat(64);
const episode = "fixture-episode";
const batchHash = hash("b");
const recoveryId = "S15R-fixture";
const frontierDigest = hash("f");
const seal = {episode, stage: "S15", batchHash, recoveryId, frontierDigest};
const unit = ({allocationId, candidateId, capability = "image-semantic", evidenceSources = []}) => ({
  candidateId,
  reviewContract: capability === "temporal-video-review" ? "s15-temporal-fallback-v1" : "s15-image-semantic-v1:fixture-intent",
  artifactHash: hash(candidateId.includes("temporal") ? "c" : candidateId.includes("missing") ? "a" : "e"),
  mediaType: capability === "temporal-video-review" ? "video" : "image",
  modality: capability === "temporal-video-review" ? "video" : "image",
  capability,
  allocationIds: [allocationId],
  evidenceSources,
  evidenceValidation: {admissible: evidenceSources.length > 0, role: evidenceSources.length ? "loser" : null, errors: []},
});

// 192 allocation rows collapse to the exact missing units. Repeated frontier rows and
// evidence-bearing units never become provider calls merely because they are allocation rows.
const units = [];
const pairs = [];
for (let i = 0; i < 192; i += 1) {
  const allocationId = `allocation-${String(i).padStart(3, "0")}`;
  const missing = i < 110;
  const temporal = i >= 102 && i < 110;
  const candidateId = missing
    ? (temporal ? `candidate-temporal-${i - 102}` : `candidate-missing-${i}`)
    : `candidate-evidence-${i % 4}`;
  const row = unit({allocationId, candidateId, capability: temporal ? "temporal-video-review" : "image-semantic", evidenceSources: missing ? [] : ["selection-candidate-verdict"]});
  units.push(row);
  pairs.push({name: allocationId, allocationId, candidateId});
  // A replayed durable pair is harmless and must not duplicate the unit/call.
  pairs.push({name: allocationId, allocationId, candidateId});
}
const summary = {schemaVersion: 1, status: "read-only-plan", episode, stage: "S15", batchHash, recoveryId, frontierDigest, units};
const scope = sealS15MissingReviewScope({...seal, summary, pairs});
assert.equal(scope.ok, true);
assert.deepEqual(scope.counts, {
  sealedPairs: 192,
  activeMissingUnits: 110,
  evidenceBearingUnits: 82,
  imageMissingUnits: 102,
  temporalMissingUnits: 8,
  excludedUnits: 0,
});
assert.equal(scope.idsByName.size, 110);
assert.equal(scope.idsByName.get("allocation-000").length, 1);
assert.equal(scope.idsByName.has("allocation-110"), false, "all-evidence allocation is skipped, not widened");
assert.equal(scope.pairs.length, 110, "192 allocations do not become 192 provider units");
assert.equal(new Set(scope.pairs.map(row => row.unitKey)).size, 110, "duplicate frontier rows collapse deterministically");
assert.equal(scope.counts.imageMissingUnits + scope.counts.temporalMissingUnits, 110, "image/temporal pools remain independent");

// Empty active work is a valid sealed result and remains empty. A caller cannot reinterpret it as
// a broad candidate reservoir because idsByName has no entry for the evidence-bearing allocation.
const evidenceOnly = sealS15MissingReviewScope({
  ...seal,
  summary: {...summary, units: [units[110]]},
  pairs: [{name: "allocation-110", allocationId: "allocation-110", candidateId: "candidate-evidence-2"}],
});
assert.equal(evidenceOnly.ok, true);
assert.equal(evidenceOnly.pairs.length, 0);
assert.equal(evidenceOnly.idsByName.size, 0);
assert.equal(sealedExactFrontierMayProceedProviderFree({frontierOnly: true, scope: evidenceOnly, reviewNames: []}), true, "sealed exact empty scope proceeds to provider-free hydration/solver");
assert.equal(sealedExactFrontierMayProceedProviderFree({frontierOnly: false, scope: evidenceOnly, reviewNames: []}), false, "non-exact empty scope cannot bypass the broad-fallback guard");
assert.equal(sealedExactFrontierMayProceedProviderFree({frontierOnly: true, scope: {...evidenceOnly, ok: false}, reviewNames: []}), false, "foreign/invalid exact scope remains fail-closed");
assert.equal(sealedExactFrontierMayProceedProviderFree({frontierOnly: true, scope, reviewNames: []}), false, "an exact scope with active missing units cannot skip dispatch");

// Foreign/stale continuation identity fails closed before any provider boundary.
for (const field of ["episode", "batchHash", "recoveryId", "frontierDigest"]) {
  const stale = sealS15MissingReviewScope({
    ...seal,
    [field]: field === "episode" ? "foreign-episode" : field === "recoveryId" ? "S15R-foreign" : hash("d"),
    summary,
    pairs: [pairs[0]],
  });
  assert.equal(stale.ok, false, `stale ${field} must fail closed`);
}

// The provider-dispatch boundary re-reads the sealed summary and rejects a unit once evidence is
// present, even if an old caller still holds the prior active route object.
const active = scope.pairs.find(row => row.capability === "image-semantic");
assert.equal(dispatchUnitMatchesSummary({summary, seal, unit: active}).ok, true);
assert.equal(dispatchUnitMatchesSummary({summary, seal, unit: {...active, capability: "temporal-video-review", modality: "video"}}).ok, false, "a relabeled temporal/image capability cannot pass the final sealed-summary boundary");
const evidenceSummary = {...summary, units: summary.units.map(row => row.allocationIds[0] === active.allocationId ? {...row, evidenceSources: ["shared-ledger"], evidenceValidation: {admissible: true, role: "winner", errors: []}} : row)};
assert.equal(dispatchUnitMatchesSummary({summary: evidenceSummary, seal, unit: active}).ok, false, "dispatch recheck subtracts newly admissible evidence");
assert.equal(s15ReviewUnitKey(active), active.unitKey);

// Temporal evidence is not skip-authoritative unless the stored row carries the complete
// authoritative Live/Flash identity. A scorecard-only row may be structurally valid, but it must
// remain an active exact unit until a temporal adjudicator binds the same candidate and artifact.
const temporalActive = scope.pairs.find(row => row.capability === "temporal-video-review");
const temporalScorecardOnlySummary = {
  ...summary,
  units: summary.units.map(row => row.candidateId === temporalActive.candidateId
    ? {...row, evidenceSources: ["shared-ledger"], evidenceValidation: {admissible: true, temporalProvenanceAdmissible: false, role: "scorecard", errors: []}}
    : row),
};
assert.equal(dispatchUnitMatchesSummary({summary: temporalScorecardOnlySummary, seal, unit: temporalActive}).ok, true, "scorecard-only temporal evidence remains provider-required");
const temporalAdmittedSummary = {
  ...temporalScorecardOnlySummary,
  units: temporalScorecardOnlySummary.units.map(row => row.candidateId === temporalActive.candidateId
    ? {...row, evidenceValidation: {admissible: true, temporalProvenanceAdmissible: true, role: "temporal", errors: []}}
    : row),
};
assert.equal(dispatchUnitMatchesSummary({summary: temporalAdmittedSummary, seal, unit: temporalActive}).ok, false, "complete temporal provenance suppresses provider work");
const canonicalExclusion = recordS15VerifierRejection(null, {identity: active, reason: "fixture-verifier-rejection", errors: ["invalid selected winner"]});
const excludedScope = sealS15MissingReviewScope({...seal, summary, pairs: [{name: active.name, allocationId: active.allocationId, candidateId: active.candidateId}], verifierExclusions: canonicalExclusion});
assert.equal(excludedScope.ok, true);
assert.equal(excludedScope.counts.activeMissingUnits, 0, "canonical exact-edge rejection removes provider work from the sealed scope");
assert.equal(excludedScope.counts.excludedUnits, 1);
assert.equal(dispatchUnitMatchesSummary({summary, seal, unit: active, verifierExclusions: canonicalExclusion}).ok, false, "provider boundary independently rejects canonically verifier-rejected edge");

// Exact restart produces the same sealed keys and order.
const replay = sealS15MissingReviewScope({...seal, summary, pairs});
assert.deepEqual(replay.pairs.map(row => row.unitKey), scope.pairs.map(row => row.unitKey));

// Same allocation/candidate/artifact from two source queries remains two
// independently sealed review units; sourceWorkId is not a cache/review key
// hint that can be dropped during normalization or restart.
const siblingUnits = [
  {...unit({allocationId: "allocation-sibling", candidateId: "candidate-sibling"}), sourceWorkId: "source-work-a"},
  {...unit({allocationId: "allocation-sibling", candidateId: "candidate-sibling"}), sourceWorkId: "source-work-b"},
];
const siblingSummary = {...summary, units: siblingUnits};
const siblingPairs = siblingUnits.map(row => ({name: "allocation-sibling", allocationId: "allocation-sibling", candidateId: "candidate-sibling", sourceWorkId: row.sourceWorkId}));
const siblingScope = sealS15MissingReviewScope({...seal, summary: siblingSummary, pairs: siblingPairs});
assert.equal(siblingScope.ok, true);
assert.equal(siblingScope.activePairs.length, 2);
assert.equal(new Set(siblingScope.activePairs.map(row => row.unitKey)).size, 2);
assert.equal(dispatchUnitMatchesSummary({summary: siblingSummary, seal, unit: siblingScope.activePairs[0]}).ok, true);
assert.equal(dispatchUnitMatchesSummary({summary: siblingSummary, seal, unit: siblingScope.activePairs[1]}).ok, true);

// Stored hash-bound rows must pass the same structural/action/mustAvoid checks as the verifier
// before they can suppress exact provider work. A structurally valid loser remains reusable even
// though its score is below the floor; an invalid selected winner becomes active missing work.
const fixtureCandidate = {id: "fixture:stored", mediaType: "image", provider: "pexels", license: "pexels-license"};
const fixtureItem = {
  mediaType: "image",
  mustShow: ["bread category context"],
  mustAvoid: ["competing brand"],
  candidates: [fixtureCandidate],
  actionRequirement: {mode: "none"},
};
const fixtureSelection = (over = {}) => ({
  pick: "fixture:stored",
  scorecard: {semantic: 5, tone: 8, audienceFit: 8, editability: 8, quality: 8},
  reason: "A real, reviewed category image supports the beat context.",
  verifiedContent: "A clearly visible bread category image in a grocery context.",
  mustShowEvidence: [{requirement: "bread category context", evidence: "Visible bread category context."}],
  mustAvoidEvidence: [{exclusion: "competing brand", verifiedAbsent: true, evidence: "No competing brand is visible."}],
  rightsVerdict: "pexels-license",
  rightsEvidence: "Pexels license recorded on the candidate source.",
  ...over,
});
const loserVerdict = {id: "fixture:stored", contentHash: hash("e"), weighted: 55, passesFloor: false, passesTolerance: false, selection: fixtureSelection()};
const validLoser = assessS15StoredVerdict({verdict: loserVerdict, candidate: fixtureCandidate, item: fixtureItem, artifactHash: hash("e"), reviewedCount: 2});
assert.equal(validLoser.admissible, true, "a structurally valid loser remains admissible without a floor bypass");
const invalidWinner = assessS15StoredVerdict({
  verdict: {...loserVerdict, passesTolerance: true},
  candidate: fixtureCandidate,
  item: fixtureItem,
  artifactHash: hash("e"),
  selected: true,
  selectionOverride: {...fixtureSelection({reviewTier: "tolerant", honestMissNote: "No reviewed candidate cleared the strict floor for this beat."}), mustAvoidEvidence: [{exclusion: "competing brand", verifiedAbsent: false, evidence: "Not verified."}]},
  reviewedCount: 1,
});
assert.equal(invalidWinner.admissible, false, "a selected winner with invalid mustAvoid evidence is not admissible");
const admissibilitySummary = {
  ...summary,
  units: [
    {...units[0], allocationIds: ["valid-loser"], evidenceSources: ["selection-candidate-verdict"], evidenceValidation: {admissible: true, role: "loser", errors: []}},
    {...units[0], allocationIds: ["invalid-winner"], evidenceSources: ["selection-candidate-verdict"], evidenceValidation: {admissible: false, role: "winner", errors: invalidWinner.errors}},
    {...units[0], allocationIds: ["valid-winner"], evidenceSources: ["selection-candidate-verdict"], evidenceValidation: {admissible: true, role: "winner", errors: []}},
  ],
};
const admissibilityPairs = admissibilitySummary.units.map(row => ({name: row.allocationIds[0], allocationId: row.allocationIds[0], candidateId: row.candidateId}));
const admissibilityScope = sealS15MissingReviewScope({...seal, summary: admissibilitySummary, pairs: admissibilityPairs});
assert.equal(admissibilityScope.ok, true);
assert.equal(admissibilityScope.counts.activeMissingUnits, 1, "only the invalid hash-bound winner reopens exact provider work");
assert.equal(admissibilityScope.counts.evidenceBearingUnits, 2, "valid winner and loser evidence remain provider-free");
assert.equal(admissibilityScope.pairs[0].allocationId, "invalid-winner");
assert.equal(dispatchUnitMatchesSummary({summary: admissibilitySummary, seal, unit: admissibilityScope.pairs[0]}).ok, true, "invalid unit remains sealed to exact provider membership");
assert.equal(dispatchUnitMatchesSummary({summary: admissibilitySummary, seal, unit: {...admissibilityPairs[0], reviewContract: units[0].reviewContract, artifactHash: units[0].artifactHash}}).ok, false, "valid loser cannot be dispatched as new work");


// Rich materialization summaries already carry the frozen review consumer's complete semantic,
// execution, and selection-projection identities. The exact scope layer must preserve those fields
// verbatim into activePairs; dropping them makes the frozen consumer recompute against an incomplete
// exactUnit and deterministically report review-contract-mismatch.
{
  const allocationId = "materialized-rich";
  const candidateId = "candidate-materialized-rich";
  const artifactHash = hash("9");
  const reviewAdmissibilityManifest = buildReviewAdmissibilityManifest({
    requirements: {mediaType: "image", visualIntent: "fixture materialization subject", mustShow: ["fixture subject"], mustAvoid: [], actionRequirement: {mode: "none"}},
    candidate: {id: candidateId, mediaType: "image"},
    mediaType: "image",
    capability: "image-semantic",
    reviewerCapability: "image-semantic",
  });
  const reviewExecutionManifest = buildReviewExecutionManifest({
    execution: {episode, stage: "S15", allocationId, candidateId, artifactHash},
    route: {provider: "fixture-local", model: "fixture-review"},
    recovery: {recoveryId, frontierDigest},
  });
  const selectionProjectionManifest = buildSelectionProjectionManifest({
    selection: {allocationId, candidateId, artifactHash},
    assignment: {batchHash},
    planner: {reviewContract: "media-review-v4"},
  });
  const richUnit = {
    allocationIds: [allocationId], allocationId, candidateId, sourceWorkId: "fixture-rich", reviewContract: "media-review-v4",
    artifactHash, capability: "image-semantic", modality: "image", evidenceSources: [],
    evidenceValidation: {admissible: false, temporalProvenanceAdmissible: false, errors: ["fresh review required"]},
    reviewAdmissibilityManifest,
    reviewAdmissibilityContractSha256: reviewAdmissibilityContractSha256(reviewAdmissibilityManifest),
    reviewExecutionManifest,
    reviewExecutionContractSha256: executionContractSha256(reviewExecutionManifest),
    selectionProjectionManifest,
    selectionProjectionSha256: selectionProjectionSha256(selectionProjectionManifest),
  };
  const richSummary = {...summary, kind: "s15-materialization-followup-dispatch-summary-v1", units: [richUnit]};
  const richPair = {name: allocationId, allocationId, candidateId, sourceWorkId: "fixture-rich"};
  const richScope = sealS15MissingReviewScope({...seal, summary: richSummary, pairs: [richPair]});
  assert.equal(richScope.ok, true);
  assert.deepEqual(richScope.activePairs[0].reviewAdmissibilityManifest, reviewAdmissibilityManifest, "semantic manifest survives rich materialization scope normalization");
  assert.equal(richScope.activePairs[0].reviewAdmissibilityContractSha256, richUnit.reviewAdmissibilityContractSha256);
  assert.deepEqual(richScope.activePairs[0].reviewExecutionManifest, reviewExecutionManifest, "execution manifest survives rich materialization scope normalization");
  assert.equal(richScope.activePairs[0].reviewExecutionContractSha256, richUnit.reviewExecutionContractSha256);
  assert.deepEqual(richScope.activePairs[0].selectionProjectionManifest, selectionProjectionManifest, "selection projection survives rich materialization scope normalization");
  assert.equal(richScope.activePairs[0].selectionProjectionSha256, richUnit.selectionProjectionSha256);

  const missingIdentity = sealS15MissingReviewScope({...seal, summary: {...richSummary, units: [{...richUnit, reviewExecutionManifest: undefined}]}, pairs: [richPair]});
  assert.equal(missingIdentity.ok, false, "rich materialization unit missing one required identity manifest fails closed");
  const malformedIdentity = sealS15MissingReviewScope({...seal, summary: {...richSummary, units: [{...richUnit, selectionProjectionSha256: hash("0")}]}, pairs: [richPair]});
  assert.equal(malformedIdentity.ok, false, "rich materialization unit with a mismatched identity hash fails closed");
}
// Exact continuations are sealed recovery work, not a semantic-frontier seed.  Keep a source-level
// regression at the consumer boundary so a future refactor cannot accidentally send FRONTIER_ONLY
// back through resolveByExpansion() and rediscover the full candidate reservoir.
const reviewerSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "llm_review_media.mjs"), "utf8");
const parentSnapshotSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "lib", "s15_parent_assignment_snapshot.mjs"), "utf8");
const clientSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "lib", "llm_client.mjs"), "utf8");
const liveSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "lib", "gemini_live_client.mjs"), "utf8");
const summarySource = fs.readFileSync(path.join(process.cwd(), ".engineering-repair", "compute_s15_dispatch_summary.mjs"), "utf8");
assert.match(reviewerSource, /FRONTIER_ONLY\s*\|\|\s*TARGETED_SOURCE_REPLENISHMENT_ONLY/, "exact recovery must take the bounded no-expansion branch");
assert.match(reviewerSource, /FRONTIER_ONLY\s*\?\s*"exact S15 continuation: adaptive widening is disabled"/, "exact recovery must record adaptive widening as disabled");
assert.match(reviewerSource, /sealedExactFrontierMayProceedProviderFree/, "empty exact scope has an explicit provider-free continuation guard");
assert.match(reviewerSource, /!reviewNames\.length\s*&&\s*!exactEmptyFrontier/, "non-exact empty frontier still refuses broad fallback");
assert.match(reviewerSource, /NO_CANDIDATE_REVIEW_TRANSMISSION_AUTHORITY\s*&&\s*!QUALIFICATION_FIXTURE_REVIEW_CONTEXT\s*&&\s*!exactEmptyFrontier/, "closed transmission authority is bypassed only for exact seeded qualification-local review or a sealed drained exact scope");
assert.match(reviewerSource, /const quotaPreflightFailure = reviewNames\.length\s*&&\s*!LEDGER_RECONCILE_ONLY\s*&&\s*!QUALIFICATION_FIXTURE_REVIEW_CONTEXT\s*\?\s*quotaLockPreflight\(\)\s*:\s*null/, "only active provider work probes the quota lock; drained exact, ledger-only, and exact qualification-local reconciliation remain provider-free");
assert.match(reviewerSource, /partialSelectionNeedsStoredHydration\(scored, chosen\.assetId\)/, "final stored-only winners use provider-free evidence hydration");
assert.match(reviewerSource, /const selectionForAdmission = selection[\s\S]*rejected: Array\.isArray\(selection\.rejected\)/, "parent restoration normalizes an omitted empty comparative list before strict winner admission");
assert.match(parentSnapshotSource, /const selectionForAdmission = priorSelection[\s\S]*rejected: Array\.isArray\(priorSelection\.rejected\)/, "canonical parent reconstruction rechecks exact deltas with the same empty comparative-list normalization");
assert.match(parentSnapshotSource, /selection: \{\.\.\.selectionForAdmission, selectionState: "PROVISIONALLY_SELECTED"\}/, "canonical parent reconstruction persists the normalized delta selection");
assert.match(reviewerSource, /assignment selected \$\{chosen\.name\} without admissible stored verdict evidence/, "missing stored winner evidence fails closed");
assert.match(reviewerSource, /delete selection\.selectionState/, "final stored-only winners cannot retain provisional state");
assert.match(reviewerSource, /const comparative = LEDGER_RECOVERY_ONLY\s*\|\|\s*exactReviewScope\s*\|\|\s*QUALIFICATION_FIXTURE_REVIEW_CONTEXT\s*\?\s*null\s*:/, "exact recovery and exact seeded qualification-local review must not enter the comparative provider contract");
assert.match(reviewerSource, /const exactActionRequired\s*=\s*exactReviewScope[\s\S]*temporal-video-review/, "sealed capability must own temporal eligibility");
assert.match(reviewerSource, /const temporalCacheRequired\s*=\s*isVideo\s*&&\s*\(exactReviewScope\s*\?\s*exactActionRequired\s*===\s*true\s*:\s*actionRequiredFor\(record\)\)/, "temporal cache remains required for exact and non-exact action-required video");
assert.match(reviewerSource, /temporalAuthoritativeProvenanceValid\(cachedTemporalAuthoredBy,\s*\{[\s\S]*artifactHash:\s*sealedArtifactHash/, "temporal cache provenance is checked against the sealed exact-edge artifact, not transport payload bytes");
assert.match(reviewerSource, /temporalReviewRequired\(\{isVideo, actionRequired: exactReviewScope \? exactActionRequired/, "image-semantic video units must not enter the temporal lane");
assert.match(reviewerSource, /buildReview\(record, candidate, \{actionRequiredOverride: exactReviewScope/, "image-semantic video units must use strip semantics at the artifact boundary");
assert.match(reviewerSource, /isS15VerifierEdgeExcluded\(selectionDoc\.verifierExclusions/, "checkpoint/cache reuse must reject canonical verifier exclusions before ledger/provider work");
assert.match(reviewerSource, /verifierExclusions: selectionDoc\.verifierExclusions/, "all authoritative media adapters receive the canonical exclusion projection");
assert.match(clientSource, /dispatchUnitMatchesSummary\(\{summary, seal: resolvedRoute\.dispatchSeal, unit, verifierExclusions: resolvedRoute\.verifierExclusions/, "Gemini/OmniRoute provider boundary rechecks canonical exclusions");
assert.match(liveSource, /dispatchUnitMatchesSummary\(\{summary, seal: routeProvenance\.dispatchSeal, unit, verifierExclusions: routeProvenance\.verifierExclusions/, "Gemini Live provider boundary rechecks canonical exclusions");
assert.match(summarySource, /const key = \[allocationId, id, reviewContract, artifactHash\]\.join\("\\|"\)/, "dispatch summary deduplication keeps allocation identity in the sealed review unit key");

console.log("test_s15_exact_review_scope: PASS");
