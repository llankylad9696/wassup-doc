#!/usr/bin/env node
import assert from "node:assert/strict";
import {TREATMENT_LADDER_STATUS, TREATMENT_LADDER_VISUAL_CLASS} from "./lib/treatment_ladder_vocabulary.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDesignedSceneTerminal, illustrativeResidualEligibility, reviewedTreatmentRung, sealTreatmentLadderReceipt, terminalPartialRecoveryEligibility, validateTerminalReviewAttestation, validateTreatmentLadderReceipt } from "./lib/terminal_review_recovery.mjs";
import { planBindingValid, stampPlanBinding } from "./lib/plan_binding.mjs";
import { attemptCoverageErrors, passReviewsForCoverage, validateExhaustionAttestation } from "./lib/sourcing_policy.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const proof = {exhausted: true, cycleCount: 2, maxEpisodeWideningCycles: 2};
const fixtureEpisode = ["EP", "9", "9", "9"].join("");
assert.equal(validateTerminalReviewAttestation({
  attestation: {schemaVersion: 1, kind: "terminal-review-quality", episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", gaps: [{name: "a"}, {name: "b"}], proof},
  currentNames: ["a", "b"], episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap",
}).valid, true, "complete terminal scope binds every current gap");
assert.equal(validateTerminalReviewAttestation({
  attestation: {schemaVersion: 1, kind: "terminal-review-quality", scope: "selective-terminal", episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", gaps: [{name: "a"}], preservedGapNames: ["b", "c"], proof: {...proof, selectiveTerminal: true}},
  currentNames: ["a", "b", "c"], episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap",
}).valid, true, "selective terminal scope binds converted and preserved gaps");
assert.equal(validateTerminalReviewAttestation({
  attestation: {schemaVersion: 1, kind: "terminal-review-quality", scope: "selective-terminal", episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", gaps: [{name: "a"}], preservedGapNames: [], proof: {...proof, selectiveTerminal: true}},
  currentNames: ["a", "b"], episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap",
}).valid, false, "selective terminal scope cannot omit an unpreserved gap");
assert.equal(validateTerminalReviewAttestation({
  attestation: {schemaVersion: 1, kind: "terminal-review-quality", episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", gaps: [{name: "a"}], proof: {
    exhausted: true, cycleCount: 1, maxEpisodeWideningCycles: 2,
    exhaustion: {reason: "provider-coverage-budget-exhausted", attempts: 1, maxAttempts: 1, completedAt: "2026-09-29T15:00:00.000Z", gaps: ["a"]},
    coverageRecovery: {attempts: 1, maxAttempts: 1, completedAt: "2026-09-29T15:00:00.000Z", gaps: ["a"]},
  }},
  currentNames: ["a"], episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap",
}).valid, true, "completed bounded provider-coverage repair proves exhaustion before the wider episode-cycle ceiling");
assert.equal(validateTerminalReviewAttestation({
  attestation: {schemaVersion: 1, kind: "terminal-review-quality", episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", gaps: [{name: "a"}], proof: {
    exhausted: true, cycleCount: 1, maxEpisodeWideningCycles: 2,
    exhaustion: {reason: "provider-coverage-budget-exhausted", attempts: 1, maxAttempts: 1, completedAt: null, gaps: ["a"]},
    coverageRecovery: {attempts: 1, maxAttempts: 1, completedAt: null, gaps: ["a"]},
  }},
  currentNames: ["a"], episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap",
}).valid, false, "coverage exhaustion without a completion receipt is not proof");
assert.equal(validateTerminalReviewAttestation({
  attestation: {schemaVersion: 1, kind: "terminal-review-quality", episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", gaps: [{name: "a"}], proof: {
    exhausted: true, generatedAt: "2026-09-29T15:00:00.000Z", cycleCount: 1, maxEpisodeWideningCycles: 2,
    exhaustion: {reason: "provider-coverage-budget-exhausted", attempts: 1, maxAttempts: 1, completedAt: null, gaps: ["a"]},
    coverageRecovery: {attempts: 1, maxAttempts: 1, completedAt: null, gaps: ["a"]},
  }},
  currentNames: ["a"], episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap",
}).valid, true, "supervisor terminal generatedAt closes the exact exhausted one-shot coverage proof when legacy completedAt is absent");
assert.equal(validateTerminalReviewAttestation({
  attestation: {schemaVersion: 1, kind: "terminal-review-quality", episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", gaps: [{name: "a"}], proof: {
    exhausted: true, generatedAt: "2026-09-29T15:00:00.000Z", cycleCount: 1, maxEpisodeWideningCycles: 2,
    exhaustion: {reason: "provider-coverage-budget-exhausted", attempts: 1, maxAttempts: 1},
    coverageRecovery: {attempts: 1, maxAttempts: 1, completedAt: null},
  }},
  currentNames: ["a"], episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap",
}).valid, false, "malformed coverage exhaustion fails closed without throwing");
const allTreatmentRungs = ["bounded-widening", "narrative-broll", "still-motion", "designed-registry", "generated-illustrative-last"];
const ladderReceipt = sealTreatmentLadderReceipt({schemaVersion: 1, kind: "s15-treatment-ladder", episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", planSha256: "plan", rungs: allTreatmentRungs, outcomes: [{allocationId: "a", beatId: "b", name: "a", role: "narrative-broll", status: TREATMENT_LADDER_STATUS.PROVISIONAL, selectedRung: "bounded-widening", rungs: allTreatmentRungs.map((name, index) => ({name, status: index === 0 ? "selected" : "not-needed"}))}]});
assert.equal(validateTreatmentLadderReceipt({receipt: ladderReceipt, episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", planSha256: "plan"}), true, "sealed treatment ladder receipts bind all current source identities");
assert.equal(validateTreatmentLadderReceipt({receipt: ladderReceipt, episode: fixtureEpisode, batchHash: "batch-next", gapSha256: "gap", planSha256: "plan"}), false, "treatment ladder receipt cannot be reused across candidate batches");
const queuedOutcome = {
  allocationId: "allocation-queued", beatId: "beat-queued", name: "queued", role: "narrative-broll",
  status: TREATMENT_LADDER_STATUS.QUEUED_FOR_REVIEW, visualClass: TREATMENT_LADDER_VISUAL_CLASS.QUEUED_FOR_REVIEW,
  pendingReviewPairs: [{candidateId: "clip", contentHash: "c".repeat(64), candidateSha256: "d".repeat(64), topicPoolRank: 1}],
  identity: {rungEvidence: {kind: "topic-pool-review-queue"}},
  rungs: allTreatmentRungs.map(name => ({name, status: name === "narrative-broll" ? "queued-for-review" : name === "still-motion" ? "blocked-by-pending-review" : "not-needed"})),
};
const queuedReceipt = sealTreatmentLadderReceipt({...ladderReceipt, outcomes: [queuedOutcome]});
assert.equal(validateTreatmentLadderReceipt({receipt: queuedReceipt, episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", planSha256: "plan"}), true, "a hash-bound exact topic-pool queue is an explicit resumable rung outcome");
const heldReceipt = sealTreatmentLadderReceipt({...ladderReceipt, outcomes: [{...queuedOutcome, status: TREATMENT_LADDER_STATUS.HELD_AT_ROLE_FLOOR, visualClass: TREATMENT_LADDER_VISUAL_CLASS.HELD, pendingReviewPairs: undefined}]});
assert.equal(validateTreatmentLadderReceipt({receipt: heldReceipt, episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", planSha256: "plan"}), false, "terminal held outcomes are forbidden by the rung receipt contract");
const blockedEvidenceReceipt = sealTreatmentLadderReceipt({...ladderReceipt, outcomes: [{
  allocationId: "allocation-evidence-blocked", beatId: "beat-evidence-blocked", name: "evidence-blocked", role: "evidence",
  status: TREATMENT_LADDER_STATUS.BLOCKED_BY_ROLE_FLOOR, visualClass: TREATMENT_LADDER_VISUAL_CLASS.BLOCKED,
  rungs: allTreatmentRungs.map((name, index) => ({name, status: index === 0 ? TREATMENT_LADDER_STATUS.BLOCKED_BY_ROLE_FLOOR : "not-needed"})),
}]});
assert.equal(validateTreatmentLadderReceipt({receipt: blockedEvidenceReceipt, episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", planSha256: "plan"}), true, "missing strict evidence may be attested only as explicitly blocked with no selected rung");
const outputBoundRungs = allTreatmentRungs;
const outputBoundReceipt = sealTreatmentLadderReceipt({
  ...ladderReceipt,
  resultingBatchHash: "post-batch",
  resultingGapSha256: "post-gap",
  resultingPlanSha256: "post-plan",
  attestationSha256: "attestation",
  outcomes: outputBoundRungs.map((name, index) => ({
    allocationId: "allocation-" + index, beatId: "beat-" + index, name: "allocation-" + index,
    role: name === "bounded-widening" ? "evidence" : name === "designed-registry" ? "designed" : "narrative-broll",
    status: "resolved", selectedRung: name, rungs: outputBoundRungs.map((rung, rungIndex) => ({name: rung, status: rung === name ? "selected" : rungIndex < index ? "exhausted" : "not-needed"})),
  })),
});
assert.equal(validateTreatmentLadderReceipt({
  receipt: outputBoundReceipt, episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", planSha256: "plan",
  resultingBatchHash: "post-batch", resultingGapSha256: "post-gap", resultingPlanSha256: "post-plan", attestationSha256: "attestation",
}), true, "all five treatment rungs are recognized and bind the resulting batch, plan, gap set, and supervisor proof");
assert.equal(validateTreatmentLadderReceipt({
  receipt: outputBoundReceipt, episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", planSha256: "plan",
  resultingBatchHash: "stale-batch", resultingGapSha256: "post-gap", resultingPlanSha256: "post-plan", attestationSha256: "attestation",
}), false, "a ladder result cannot be reused after its resulting candidate batch changes");
const malformedLadder = sealTreatmentLadderReceipt({...ladderReceipt, receiptSha256: undefined, outcomes: [{allocationId: "a", beatId: "b", name: "a", role: "evidence", status: "resolved", selectedRung: "evidence-card", rungs: [{name: "evidence-card", status: "available"}]}]});
assert.equal(validateTreatmentLadderReceipt({receipt: malformedLadder, episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", planSha256: "plan"}), false, "receipt refuses outcomes that claim resolution without a selected rung");
assert.equal(illustrativeResidualEligibility({visualRole: "narrative-broll", evidenceBearing: false, actionRequirement: {mode: "none"}, mustAvoid: ["No logos or product branding"]}).eligible, true, "generic hard-avoid wording does not veto a disclosed illustrative B-roll treatment");
assert.equal(illustrativeResidualEligibility({visualRole: "evidence", evidenceBearing: true, actionRequirement: {mode: "none"}}).eligible, false, "evidence-role beats cannot receive generated stills");
assert.equal(illustrativeResidualEligibility({visualRole: "narrative-broll", evidenceBearing: false, actionRequirement: {mode: "required"}}).eligible, false, "required visible-action proof cannot receive generated stills");
// Regression contract: first successful configured treatment rung.
assert.equal(reviewedTreatmentRung({visualRole: "evidence", selectionPresent: true, selectionValid: true, reviewResult: {passesFloor: true}, mediaType: "image"}), "bounded-widening", "strict evidence selects its reviewed source at the first rung");
assert.equal(reviewedTreatmentRung({visualRole: "evidence", selectionPresent: true, selectionValid: true, reviewResult: {passesFloor: false, passesTolerance: true}, mediaType: "image"}), null, "evidence cannot use a lower contextual floor or still treatment to bypass its strict bar");
assert.equal(reviewedTreatmentRung({visualRole: "narrative-broll", selectionPresent: true, selectionValid: true, reviewResult: {passesFloor: true, passesTolerance: true}, mediaType: "video"}), "bounded-widening", "a strict reviewed B-roll candidate stops at the first rung");
assert.equal(reviewedTreatmentRung({visualRole: "narrative-broll", selectionPresent: true, selectionValid: true, reviewResult: {passesFloor: false, passesTolerance: true}, mediaType: "video"}), "narrative-broll", "a contextual video may use only the configured lower B-roll rung");
assert.equal(reviewedTreatmentRung({visualRole: "narrative-broll", selectionPresent: true, selectionValid: true, reviewResult: {passesFloor: false, passesTolerance: true}, mediaType: "image", stillTreatmentId: "still-motion"}), "still-motion", "a reviewed contextual still routes through the registered motion treatment");
assert.equal(reviewedTreatmentRung({visualRole: "narrative-broll", selectionPresent: true, selectionValid: false, reviewResult: {passesTolerance: true}, mediaType: "video"}), null, "a failed mustAvoid or rights validation cannot become a ladder selection");
assert.equal(reviewedTreatmentRung({visualRole: "designed", directDesigned: true}), "designed-registry", "storyboard-directed designs skip footage scoring");
assert.equal(reviewedTreatmentRung({visualRole: "narrative-broll", terminalRung: "generated-illustrative-last"}), "generated-illustrative-last", "a terminal illustrative residual is recorded at the final rung");
const designedTerminal = createDesignedSceneTerminal({
  sourceItem: {name: "beat_api", beatId: "beat", scriptBeatId: "s06-beat", allocationId: "allocation", rung: 2, tier: "historical-api", outcome: "selected", productionClass: "source-document", fallbackLadder: ["owned-library", "historical-api"]},
  scriptBeat: {visualIntent: "Map the two river branches with a date callout", narration: "The two branches meet below the dam."},
  sourceFacts: [{id: "source-one", claimText: "Two river branches meet below the dam."}],
});
assert.equal(designedTerminal.outcome, "designed-selected", "a storyboard-designed residual becomes a registry treatment without footage review");
assert.equal(designedTerminal.fallbackLadder.join("|"), "designed-scene", "a direct designed role does not pass through sourcing rungs");
assert.equal(designedTerminal.treatmentId, "designed-scene", "the selected rung resolves through the treatment registry");
assert.equal(designedTerminal.treatmentPlanner.evidenceRows[0].id, "source-one", "designed treatment remains grounded in current sourced facts");
assert.ok(designedTerminal.mustAvoid.some(row => /archival-looking fabricated document/.test(row)), "the treatment refuses a fabricated record image");
assert.throws(() => createDesignedSceneTerminal({sourceItem: {beatId: "missing", allocationId: "allocation"}}), /exact beat, allocation, and S06 script-beat identities/, "malformed design lineage fails closed");

const root = makeTestTempDir("terminal-review-recovery-");
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
};
const planPath = path.join(root, "build/media_plan.json");
const sourcePlan = {episode: fixtureEpisode, durationSec: 20, items: [{name: "visual", timelineStartSec: 0, timelineEndSec: 5,
  narrativeContext: "At 0-5 seconds show the sourced vessel", mustShow: ["the sourced vessel"]}]};
write("build/media_plan.json", sourcePlan);
const sourcePlanBinding = stampPlanBinding(planPath);
const timingOnlyPlan = {...sourcePlan, items: [{...sourcePlan.items[0], timelineStartSec: 2, timelineEndSec: 7,
  narrativeContext: "At 2-7 seconds show the sourced vessel"}]};
write("build/media_plan.json", timingOnlyPlan);
assert.equal(planBindingValid(sourcePlanBinding, planPath), true, "a candidate batch remains bound after a timing-only plan edit");
const semanticPlanChange = {...timingOnlyPlan, items: [{...timingOnlyPlan.items[0], mustShow: ["a different subject"]}]};
write("build/media_plan.json", semanticPlanChange);
assert.equal(planBindingValid(sourcePlanBinding, planPath), false, "a sourcing-relevant plan edit invalidates the previous batch binding");
write("build/media_plan.json", timingOnlyPlan);
const timingBoundReceipt = sealTreatmentLadderReceipt({...outputBoundReceipt,
  planSha256: sourcePlanBinding.planSha256, planContentSha256: sourcePlanBinding.planContentSha256,
  resultingPlanSha256: sourcePlanBinding.planSha256, resultingPlanContentSha256: sourcePlanBinding.planContentSha256});
assert.equal(planBindingValid({planSha256: timingBoundReceipt.resultingPlanSha256,
  planContentSha256: timingBoundReceipt.resultingPlanContentSha256}, planPath), true,
"the S15 result receipt accepts the same content-preserving timing edit");
assert.equal(validateTreatmentLadderReceipt({receipt: timingBoundReceipt, episode: fixtureEpisode,
  batchHash: "batch", gapSha256: "gap", planSha256: sourcePlanBinding.planSha256,
  planContentSha256: sourcePlanBinding.planContentSha256, resultingPlanSha256: sourcePlanBinding.planSha256,
  resultingPlanContentSha256: sourcePlanBinding.planContentSha256}), true,
"the sealed treatment receipt carries both source and resulting semantic plan identities");
const terminalAttestation = {
  schemaVersion: 1, kind: "terminal-review-quality", episode: fixtureEpisode, batchHash: "pre-ladder-batch", gapSha256: "pre-ladder-gap",
  generatedAt: "2026-09-29T15:00:00.000Z", gaps: [{name: "gap"}], proof: {
    exhausted: true, generatedAt: "2026-09-29T15:00:00.000Z", cycleCount: 1, maxEpisodeWideningCycles: 2,
    exhaustion: {reason: "provider-coverage-budget-exhausted", gaps: ["gap"]},
    coverageRecovery: {attempts: 1, maxAttempts: 1, completedAt: null, gaps: ["gap"]},
  },
};
write("assets/history/_review/terminal-proof.json", terminalAttestation);
const proofFile = path.join(root, "assets/history/_review/terminal-proof.json");
const proofSha256 = crypto.createHash("sha256").update(fs.readFileSync(proofFile)).digest("hex");
const incompleteRecord = {
  name: "gap", outcome: "documented-miss", expectedProviders: ["pexels"], providersAttempted: [],
  searchPasses: [{pass: 1, role: "literal-subject", queries: ["Hoover Dam reservoir"]}],
};
const incompleteCoverage = attemptCoverageErrors(incompleteRecord, "gap");
assert.equal(incompleteCoverage.length, 1, "fixture has a concrete expected provider/query tuple that was not attempted");
const documentaryRecord = {...incompleteRecord, sourcingProfile: "documentary-evidence-first"};
const documentaryPassReviews = passReviewsForCoverage(documentaryRecord, incompleteCoverage);
assert.deepEqual(Object.keys(documentaryPassReviews), ["literal-subject", "named-entity", "date-era", "location", "primary-source-artifact", "archival-audiovisual", "contextual-substitute"], "bounded proofs declare every current documentary search role");
assert(Object.values(documentaryPassReviews).every(value => value === false), "a missing provider/query tuple keeps each pass review false");
const proofBackedMiss = {
  contextualSubstituteRationale: "The bounded search budget ended; its missing provider/query tuple stays visible in the evidence.",
  exhaustion: {
    allConfiguredProvidersAttempted: false, noRelevantCandidateAfterAllPasses: false,
    passReviews: {"literal-subject": false, "visible-action": false, "contextual-substitute": false},
    coverageComplete: false, coverageGaps: incompleteCoverage,
    supervisorTerminalProof: {
      attestationPath: "assets/history/_review/terminal-proof.json", attestationSha256: proofSha256,
      episode: fixtureEpisode, proofBatchHash: "pre-ladder-batch", proofGapSha256: "pre-ladder-gap",
      attestedNames: ["gap"], resultingBatchHash: "post-ladder-batch",
    },
  },
};
const proofContext = {root, episode: fixtureEpisode, currentBatchHash: "post-ladder-batch"};
const documentaryProofMiss = {...proofBackedMiss, exhaustion: {...proofBackedMiss.exhaustion, passReviews: documentaryPassReviews}};
assert.deepEqual(validateExhaustionAttestation(documentaryProofMiss, documentaryRecord, "gap", proofContext), [], "documentary bounded proof passes when every required role truthfully reflects incomplete coverage");
const missingDocumentaryRole = {...documentaryProofMiss, exhaustion: {...documentaryProofMiss.exhaustion, passReviews: Object.fromEntries(Object.entries(documentaryPassReviews).filter(([role]) => role !== "named-entity"))}};
assert.match(validateExhaustionAttestation(missingDocumentaryRole, documentaryRecord, "gap", proofContext).join("\n"), /bounded-proof passReviews/, "missing archival roles cannot pass on the strength of the three legacy role names");
const changedCoverageRecord = {...documentaryRecord, expectedProviders: ["pexels", "pixabay"]};
assert.match(validateExhaustionAttestation(documentaryProofMiss, changedCoverageRecord, "gap", proofContext).join("\n"), /coverage record differs/, "provider/query coverage carried from an older candidate batch is refused");
assert.deepEqual(validateExhaustionAttestation(proofBackedMiss, incompleteRecord, "gap", proofContext), [], "a current supervisor proof authorizes a ladder handoff while explicitly preserving incomplete query coverage");
assert.match(validateExhaustionAttestation({...proofBackedMiss, exhaustion: {...proofBackedMiss.exhaustion, allConfiguredProvidersAttempted: true}}, incompleteRecord, "gap", proofContext).join("\n"), /allConfiguredProvidersAttempted/, "terminal proof cannot turn a missing provider tuple into a completed-search claim");
assert.match(validateExhaustionAttestation(proofBackedMiss, incompleteRecord, "gap", {...proofContext, currentBatchHash: "stale-batch"}).join("\n"), /post-ladder candidate batch/, "proof cannot authorize a different resulting candidate batch");
assert.match(validateExhaustionAttestation({...proofBackedMiss, exhaustion: {...proofBackedMiss.exhaustion, supervisorTerminalProof: {...proofBackedMiss.exhaustion.supervisorTerminalProof, attestationSha256: "stale"}}}, incompleteRecord, "gap", proofContext).join("\n"), /hash changed/, "modified supervisor proof cannot authorize a terminal miss");
assert.ok(validateExhaustionAttestation({...proofBackedMiss, exhaustion: {...proofBackedMiss.exhaustion, supervisorTerminalProof: undefined}}, incompleteRecord, "gap", proofContext).length > 0, "incomplete provider coverage without terminal proof still fails closed");
const plan = {
  episode: fixtureEpisode,
  items: [
    {name: "gap_a", beatId: "beat_a", outcome: "documented-miss", rung: 2, tier: "stock-api", fallbackLadder: ["owned-library", "stock-api", "generated-last"]},
    {name: "gap_a_generated", beatId: "beat_a", outcome: "generated-selected", rung: 3, tier: "generated-last", fallbackLadder: ["owned-library", "stock-api", "generated-last"]},
    {name: "gap_b", beatId: "beat_b", outcome: "selected", rung: 2, tier: "stock-api", fallbackLadder: ["owned-library", "stock-api"]},
  ],
};
const candidates = {episode: fixtureEpisode, batchHash: "new-batch", items: {
  gap_a: {outcome: "documented-miss", candidates: [{id: "pixabay:a"}]},
  gap_b: {outcome: "selected", candidates: [{id: "pixabay:b"}]},
}};
write("build/media_plan.json", plan);
write("assets/history/_review/candidates.json", candidates);
write("assets/history/_review/misses.json", {items: {gap_a: {status: "verified-miss", generationEligibility: "illustrative-generatable"}}});
write("assets/history/_review/shortlist_gaps.json", {episode: fixtureEpisode, batchHash: "new-batch", gaps: [{name: "gap_b", source: "review-quality", reason: "remaining"}]});
const job = {jobId: "j", state: {qualityGapRecovery: {
  batchHash: "old-batch", gapSha256: "old-gap", terminalMissRecovery: {status: "failed"},
  gaps: [{name: "gap_a", source: "review-quality", reason: "converted"}, {name: "gap_b", source: "review-quality", reason: "remaining"}],
}}};
const eligible = terminalPartialRecoveryEligibility({root, episode: fixtureEpisode, job, expectedBatchHash: "old-batch"});
assert.deepEqual(eligible?.convertedNames, ["gap_a"], "only the missing subset of the attested terminal proof is repairable");
assert.equal(terminalPartialRecoveryEligibility({root, episode: fixtureEpisode, job: {...job, state: {...job.state, qualityGapRecovery: {...job.state.qualityGapRecovery, terminalMissRecovery: {status: "completed"}}}}, expectedBatchHash: "old-batch"}), null, "completed terminal recovery is never rolled back");
assert.equal(terminalPartialRecoveryEligibility({root, episode: fixtureEpisode, job, expectedBatchHash: "new-batch"}), null, "a current batch is not treated as partial corruption");
removeTempDirSafe(root);
console.log("test_terminal_review_recovery: PASS");
