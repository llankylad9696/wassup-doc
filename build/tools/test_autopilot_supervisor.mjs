#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {AutopilotSupervisor,S15_PROVIDER_FRONTIER_CONTINUATION_CONTRACT,TYPED_MANIFEST_RECOVERY_REASONS,actionSourceRepairEligibility,assessReviewRecoveryYield,assignmentRecoveryMaterializationPlan,buildTypedReviewGapQueues,buildTypedReviewRecoveryRequests,candidateOutcomeRebindPlan,changedFiles,classifyPackageFailure, classifyReviewGap,completeQualityGapRecovery,createNpmPackageLauncher,durableS15FrontierRecoveryEligibility,inputEvidenceEnvelope,interruptedReviewReconciliationEligibility,isProtectedPath,legacyS15FailureProvenanceEligibility,materializationRecoveryEligibility,mediaReviewDeferEvidence,mergeTargetedSourceRefreshShortlist,nextProviderEligibleAt,normalizeFailedStageProjection,normalizeReviewGapReason,packageFailure,postFrontierMaterializationEligibility,qualityGapRecoveryEligibility,reconcileTargetedSourceReviewFrontier,reasoningSidecarPaths,removeVerifiedCurrentStageHeartbeat,removeVerifiedWorkerInfrastructure,reconstructTargetedSourceReplenishmentFailure,resolveCodexLauncher,resolveReasoningModel,resolveTerminalRepairAuthority,restoreMediaReviewTransportFrontier,s15CandidateReviewTransmissionEligibility,snapshotFiles,staleUnknownProviderDefer,statusForFailure,summarizeReviewGapTaxonomy,targetedSourceRefreshEligibility,targetedSourceReplenishmentEligibility,targetedSourceReplenishmentContinuationEligibility,targetedSourceReviewContinuationEligibility,targetedSourceRefreshFollowupEligibility,targetedSourceRefreshFollowupFailure,targetedSourceRefreshLedgerMissEligibility,currentTargetedSourceRefreshLedgerMissScope,sourceRefreshGapProjectionRepairEligibility,reconcileSourceRefreshGapProjection,sourceRefreshLedgerHydrationReconciliationEligibility,taskFor,terminalRepairEligibility,terminalReviewGapEligibility,validateManifest,validateReasoningSidecars,verifiedCurrentStageHeartbeat,workflowOrderClaimFailureEligibility,workflowRetryCauseForStage} from "./lib/autopilot_supervisor.mjs";
import {gateFailureDiagnostic} from "./lib/autopilot_supervisor.mjs";
import {reconcileCandidateOutcomeBinding} from "./lib/autopilot_supervisor.mjs";
import {inputChangeRetriesUsed} from "./lib/autopilot_supervisor.mjs";
import {beginStage,readStageJournal,renderStageStatus} from "./lib/stage_journal.mjs";
import {createAutopilotExecutor,createReasoningAdapter,watchDelayFor,WATCH_STOP_STATUSES} from "./autopilot.mjs";
import {atomicJson,binding,sha256File,validateDeliveryInputs,validateFinalization} from "./lib/delivery_integrity.mjs";
import {candidateBatchSemanticBinding} from "./lib/batch_hash.mjs";
import {loadDeliveryProfile} from "./lib/delivery_profiles.mjs";
import {chapterFingerprint} from "./lib/render_fingerprint.mjs";
import {FINAL_WATCHTHROUGH_PASS,FINAL_WATCHTHROUGH_REVIEW,finalWatchthroughSheetPath} from "./lib/final_watchthrough.mjs";
import {writePackagingFixture} from "./lib/test_packaging_fixture.mjs";
import {computeBatchHash} from "./lib/batch_hash.mjs";
import {TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE,TARGETED_SOURCE_REPLENISHMENT_RECOVERY_FILE,claimTargetedSourceReplenishmentRecovery,createOrResumeTargetedSourceReplenishmentRecovery,readTargetedSourceReplenishmentRecovery,resolveActiveTargetedSourceReviewOperation,targetedSourceReplenishmentScopeFromRecovery,updateTargetedSourceReplenishmentRecovery,validateTargetedSourceReplenishmentRecovery} from "./lib/targeted_source_replenishment_recovery.mjs";
import {claimWorkOrder,completeWorkOrder,failWorkOrder,loadWorkOrderStore,syncWorkflowWorkOrders,workOrderPath,WorkOrderState} from "./lib/work_orders.mjs";
import {changedFingerprintPaths,computeStageInputFingerprint} from "./lib/stage_input_fingerprint.mjs";
import {sealTreatmentLadderReceipt} from "./lib/terminal_review_recovery.mjs";
import {resolveRecovery, RecoveryState} from "./lib/recovery_resolver.mjs";
import {creativeCallsUsed, reserveCreativeCall} from "./lib/llm_client.mjs";
import {acknowledgeAutopilotDrain} from "./lib/autopilot_drain.mjs";
import {buildResumeAudit} from "./resume_audit.mjs";
import {activeStageProjection} from "./lib/resume_cursor_projection.mjs";
import {assertSideLaneEvidenceDisjoint, clearSupervisorSideLaneLease, finishSideLaneLease, inspectSupervisorSideLane, readSupervisorSideLaneConfig, sideLaneCanRunBeside, sideLaneMainPeers} from "./lib/supervisor_side_lane.mjs";
import {finishSupervisorSideLaneLease, heartbeatSupervisorSideLaneLeaseFromEnv, readSupervisorSideLaneLease, reserveSupervisorSideLaneLease, updateSupervisorSideLaneLease} from "./lib/supervisor_side_lane_lease.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";

const readAt = (root, relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
const supervisorSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "lib", "autopilot_supervisor.mjs"), "utf8");
const reviewSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "llm_review_media.mjs"), "utf8");
const sourcingSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "fetch_history_media.mjs"), "utf8");

{
  const recoveryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "targeted-source-replenishment-recovery-"));
  const names = ["gap-a", "gap-b", "gap-c", "gap-d", "gap-e"];
  const batchHash = "a".repeat(64), fingerprint = "b".repeat(64);
  const scope = {
    batchHash,
    fingerprint,
    names,
    attempt: 1,
    maxAttempts: 1,
    recoveryContract: "s15-targeted-source-replenishment-v1",
    rows: names.flatMap(name => ["pexels", "pixabay"].map(provider => ({name, provider, query: `${name} alternate source`, queryPass: 4, queryRole: "targeted-source-replenishment", queryHash: crypto.createHash("sha256").update(`${name}:${provider}`).digest("hex"), priorCandidateIds: [`old:${name}`]}))),
  };
  const first = createOrResumeTargetedSourceReplenishmentRecovery({root: recoveryRoot, episode: "EP742", scope, authorityCommit: "c".repeat(40), authorityPinnedAt: "2026-08-22T00:00:00.000Z", predecessorRefs: [{kind: "s15-failure", fingerprint: "d".repeat(64)}]});
  assert.equal(validateTargetedSourceReplenishmentRecovery(first), true, "durable targeted replenishment record validates before claim");
  const recoveryId = first.recoveryId;
  const beforeClaim = readTargetedSourceReplenishmentRecovery(recoveryRoot);
  assert.equal(beforeClaim.recoveryId, recoveryId, "same recovery id survives the pre-claim restart boundary");
  claimTargetedSourceReplenishmentRecovery({root: recoveryRoot, recoveryId, claimedAt: "2026-08-22T00:01:00.000Z"});
  updateTargetedSourceReplenishmentRecovery({root: recoveryRoot, recoveryId, patch: {currentPhase: "source-acquisition", sourceWorkOrderIds: names.map((name, index) => `WO-${index + 1}`)}});
  const afterQuery = readTargetedSourceReplenishmentRecovery(recoveryRoot);
  assert.equal(afterQuery.recoveryId, recoveryId, "same recovery id survives the first source-query boundary");
  updateTargetedSourceReplenishmentRecovery({root: recoveryRoot, recoveryId, patch: {currentPhase: "artifact-materialization", newlyAcquiredCandidateIds: ["pexels:new-a", "pixabay:new-b"], completedWork: {sourceQueries: ["WO-1"], candidatePersistence: ["pexels:new-a"], artifactMaterialization: []}}});
  const afterCandidate = readTargetedSourceReplenishmentRecovery(recoveryRoot);
  assert.deepEqual(afterCandidate.newlyAcquiredCandidateIds, ["pexels:new-a", "pixabay:new-b"], "candidate persistence is checkpointed without changing identity");
  updateTargetedSourceReplenishmentRecovery({root: recoveryRoot, recoveryId, patch: {currentPhase: "artifact-materialization", completedWork: {...afterCandidate.completedWork, artifactMaterialization: ["S12", "S13"]}}});
  const afterS14 = readTargetedSourceReplenishmentRecovery(recoveryRoot);
  assert.equal(afterS14.recoveryId, recoveryId, "same recovery id survives the S14 materialization boundary");
  updateTargetedSourceReplenishmentRecovery({root: recoveryRoot, recoveryId, patch: {authorityCommit: "e".repeat(40), authorityPinnedAt: "2026-08-22T00:02:00.000Z", currentPhase: "claimed"}});
  const afterRepin = readTargetedSourceReplenishmentRecovery(recoveryRoot);
  assert.equal(afterRepin.recoveryId, recoveryId, "gate repin/restart changes authority metadata only, never recovery identity");
  assert.deepEqual(targetedSourceReplenishmentScopeFromRecovery(afterRepin).names, names, "restart reconstructs the exact five-gap scope");
  assert.throws(() => updateTargetedSourceReplenishmentRecovery({root: recoveryRoot, recoveryId, patch: {episode: "EP003"}}), /immutable/);
}
{
  const frontierRoot = fs.mkdtempSync(path.join(os.tmpdir(), "targeted-source-frontier-rebind-"));
  const names = ["gap-a", "gap-b"], originBatch = "a".repeat(64), fingerprint = "b".repeat(64), currentBatch = "c".repeat(64);
  const scope = {
    batchHash: originBatch,
    fingerprint,
    names,
    attempt: 1,
    maxAttempts: 1,
    recoveryContract: "s15-targeted-source-replenishment-v1",
    rows: names.map(name => ({name, provider: "pexels", query: `${name} new`, queryPass: 4, queryRole: "targeted-source-replenishment", queryHash: crypto.createHash("sha256").update(name).digest("hex")})),
  };
  const recovery = createOrResumeTargetedSourceReplenishmentRecovery({root: frontierRoot, episode: "EP742", scope});
  updateTargetedSourceReplenishmentRecovery({root: frontierRoot, recoveryId: recovery.recoveryId, patch: {
    currentPhase: "completed",
    completedWork: {sourceQueries: [], candidatePersistence: [{gapId: "gap-a", candidateId: "pexels:new-a"}, {gapId: "gap-b", candidateId: "pexels:new-b"}], artifactMaterialization: ["S12", "S13", "S14"]},
    newlyAcquiredCandidateIds: ["pexels:new-a", "pexels:new-b"],
    terminalResult: {status: "completed", resultingBatchHash: currentBatch},
  }});
  const candidateDoc = {schemaVersion: 2, episode: "EP742", batchHash: currentBatch, items: {
    "gap-a": {outcome: "selected", candidates: [{id: "pexels:new-a"}, {id: "old:a"}]},
    "gap-b": {outcome: "selected", candidates: [{id: "pexels:new-b"}, {id: "old:b"}]},
    unrelated: {outcome: "selected", candidates: [{id: "pexels:unrelated"}]},
  }};
  fs.mkdirSync(path.join(frontierRoot, "assets/history/_review"), {recursive: true});
  fs.writeFileSync(path.join(frontierRoot, "assets/history/_review/candidates.json"), JSON.stringify(candidateDoc));
  fs.writeFileSync(path.join(frontierRoot, "assets/history/_review/typed_frontier_review.json"), JSON.stringify({schemaVersion: 1, mode: "frontier", episode: "EP742", batchHash: originBatch, names: ["unrelated"], reviewScope: "targeted-source-replenishment"}));
  const rebound = reconcileTargetedSourceReviewFrontier({root: frontierRoot, episode: "EP742", requestedAt: "2026-08-22T09:00:00.000Z"});
  assert.equal(rebound.active, true, "completed targeted recovery rebinds the exact frontier");
  assert.equal(rebound.batchHash, currentBatch, "frontier marker binds to the current projected candidate batch");
  assert.deepEqual(rebound.names, names, "frontier marker retains only the recovered gap names");
  assert.deepEqual(readAt(frontierRoot, "assets/history/_review/typed_frontier_review.json").candidateIdsByName, {"gap-a": ["pexels:new-a"], "gap-b": ["pexels:new-b"]}, "frontier marker carries exact new candidate IDs");
  assert.deepEqual(readAt(frontierRoot, "assets/history/_review/frontier_expansion.json").pairs.map(pair => pair.candidateId), ["pexels:new-a", "pexels:new-b"], "frontier request carries no unrelated candidate IDs");
  const blocked = reconcileTargetedSourceReviewFrontier({root: frontierRoot, episode: "EP742", candidates: {...candidateDoc, items: {...candidateDoc.items, "gap-b": {outcome: "selected", candidates: []}}}});
  assert.equal(blocked.blocked, true, "missing recovered candidate fails closed instead of widening review");
  const continuation = targetedSourceReviewContinuationEligibility({root: frontierRoot, job: {
    episode: "EP742",
    state: {
      lastProgressStage: "S14",
      terminalRecovery: {reason: "bounded S15 targeted source replenishment", authorityCommit: "old-authority"},
      terminalRecoveryProgress: {targetedSourceReplenishment: true, completedAt: "2026-08-22T08:35:56.116Z"},
      qualityGapRecovery: {typedRecovery: {status: "exhausted"}},
    },
  }, failure: {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", gapTaxonomy: {reviewNotCompleted: 0, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}}});
  assert.deepEqual(continuation.names, names, "completed source recovery exposes only the exact new-candidate review continuation");
  fs.writeFileSync(path.join(frontierRoot, "assets/history/_review/shortlist_gaps.json"), JSON.stringify({episode: "EP742", batchHash: currentBatch, gaps: [{name: "unrelated", classification: "review_not_completed", reason: "no final assignment was proven for this allocation"}]}));
  const retry = targetedSourceReviewContinuationEligibility({root: frontierRoot, job: {
    episode: "EP742",
    state: {
      lastProgressStage: "S14",
      terminalRecovery: {reason: "bounded S15 targeted source review continuation", authorityCommit: "old-review-authority", recoveryContract: "s15-targeted-source-replenishment-v1"},
      qualityGapRecovery: {typedRecovery: {status: "exhausted"}, targetedSourceReplenishment: {status: "completed"}},
    },
  }, failure: {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", gapFile: "assets/history/_review/shortlist_gaps.json", gapTaxonomy: {reviewNotCompleted: 1, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}}});
  assert.deepEqual(retry.names, names, "unrelated verifier residuals do not block the exact fresh-candidate retry");
  const retryTerminal = terminalRepairEligibility({episode: "EP742", state: {status: "failed-nonretryable", lastProgressStage: "S14", failure: {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-22T09:30:00.000Z", gapTaxonomy: {reviewNotCompleted: 1, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}}, terminalRecovery: {reason: "bounded S15 targeted source review continuation", authorityCommit: "old-review-authority", recoveryContract: "s15-targeted-source-replenishment-v1"}, qualityGapRecovery: {typedRecovery: {status: "exhausted"}, targetedSourceReplenishment: {status: "completed"}}}}, {ok: true, commit: "new-review-contract", pinnedAt: Date.parse("2026-08-22T10:00:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "test-delegation", recoveryCapabilities: ["production-recovery"]}, {root: frontierRoot});
  assert.equal(retryTerminal.reason, "bounded S15 targeted source review continuation", "terminal recovery reopens only the exact fresh-candidate continuation");
  fs.rmSync(frontierRoot, {recursive: true, force: true});
}
{
  const durableRoot = fs.mkdtempSync(path.join(os.tmpdir(), "targeted-source-review-durable-completion-"));
  const names = ["gap-a", "gap-b"], originBatch = "a".repeat(64), currentBatch = "c".repeat(64), fingerprint = "b".repeat(64);
  const pairs = names.flatMap((name, index) => [{gapId: name, candidateId: `pexels:new-${index + 1}`}]);
  const scope = {
    batchHash: originBatch,
    fingerprint,
    names,
    attempt: 1,
    maxAttempts: 1,
    recoveryContract: "s15-targeted-source-replenishment-continuation-v1",
    rows: names.map(name => ({name, provider: "pexels", query: `${name} second source`, queryPass: 4, queryRole: "targeted-source-replenishment-continuation", queryHash: crypto.createHash("sha256").update(name).digest("hex")})),
  };
  const recovery = createOrResumeTargetedSourceReplenishmentRecovery({root: durableRoot, episode: "EP742", scope, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE});
  updateTargetedSourceReplenishmentRecovery({root: durableRoot, recoveryId: recovery.recoveryId, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, patch: {
    currentPhase: "completed",
    completedWork: {sourceQueries: ["WO-1", "WO-2"], candidatePersistence: pairs, artifactMaterialization: ["S12", "S13", "S14"]},
    newlyAcquiredCandidateIds: pairs.map(row => row.candidateId),
    terminalResult: {status: "completed", resultingBatchHash: currentBatch},
  }});
  const candidateDoc = {schemaVersion: 2, episode: "EP742", batchHash: currentBatch, items: Object.fromEntries(pairs.map(row => [row.gapId, {outcome: "selected", candidates: [{id: row.candidateId}]}]))};
  fs.mkdirSync(path.join(durableRoot, "assets/history/_review"), {recursive: true});
  fs.writeFileSync(path.join(durableRoot, "assets/history/_review/candidates.json"), JSON.stringify(candidateDoc));
  const writeMarker = (overrides = {}) => fs.writeFileSync(path.join(durableRoot, "assets/history/_review/typed_frontier_review.json"), JSON.stringify({
    schemaVersion: 1, mode: "frontier", episode: "EP742", batchHash: currentBatch, names,
    candidateIdsByName: Object.fromEntries(pairs.map(row => [row.gapId, [row.candidateId]])),
    reviewScope: "targeted-source-replenishment", hydrateLedger: false, ...overrides,
  }));
  writeMarker();
  fs.writeFileSync(path.join(durableRoot, "assets/history/_review/frontier_expansion.json"), JSON.stringify({schemaVersion: 1, episode: "EP742", batchHash: currentBatch, pairs: pairs.map(row => ({name: row.gapId, candidateId: row.candidateId, reason: "targeted-source-replenishment"}))}));
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: currentBatch, gapTaxonomy: {reviewNotCompleted: 0, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const baseState = {
    lastProgressStage: "S14",
    terminalRecovery: {reason: "bounded S15 targeted source replenishment continuation", recoveryContract: "s15-targeted-source-replenishment-continuation-v1", authorityCommit: "old-authority"},
    qualityGapRecovery: {typedRecovery: {status: "exhausted"}, targetedSourceReplenishmentContinuation: {status: "completed"}},
  };
  const withoutProjection = targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP742", state: baseState}, failure});
  assert.deepEqual(withoutProjection.pairs.map(row => row.candidateId), pairs.map(row => row.candidateId), "valid durable completion selects exact review continuation without progress projection");
  const frontierMaterializedState = {...baseState, status: "failed-nonretryable", lastProgressStage: "S15", terminalRecovery: {reason: "bounded S15 targeted source replenishment", authorityCommit: "old-authority"}, qualityGapRecovery: {typedRecovery: {status: "frontier-materialized"}}};
  const frontierMaterialized = targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP742", state: frontierMaterializedState}, failure});
  assert.deepEqual(frontierMaterialized.pairs, withoutProjection.pairs, "frontier-materialized S15 state resumes the exact review continuation without source reacquisition");
  assert.equal(targetedSourceReplenishmentContinuationEligibility({root: durableRoot, job: {episode: "EP742", state: baseState}, failure}), null, "completed durable source work does not reopen source continuation");
  assert.equal(withoutProjection.requiresTransmissionAuthorization, undefined, "review continuation does not grant transmission authority");
  const authority = {ok: true, commit: "new-authority", pinnedAt: Date.parse("2026-08-22T11:00:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  const terminal = terminalRepairEligibility({episode: "EP742", state: {...baseState, status: "failed-nonretryable", failure}}, authority, {root: durableRoot});
  assert.equal(terminal.reason, "bounded S15 targeted source review continuation", "terminal repair selects review continuation without progress projection");
  const withProjection = targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP742", state: {...baseState, terminalRecoveryProgress: {targetedSourceReplenishmentContinuation: true, completedAt: "2026-08-22T10:00:00.000Z"}}}, failure});
  assert.deepEqual(withProjection.pairs, withoutProjection.pairs, "existing progress projection remains supported");
  const markerBefore = fs.readFileSync(path.join(durableRoot, "assets/history/_review/typed_frontier_review.json"), "utf8");
  const reject = (label, mutate) => {
    mutate();
    assert.equal(targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP742", state: baseState}, failure}), null, label);
    fs.writeFileSync(path.join(durableRoot, "assets/history/_review/typed_frontier_review.json"), markerBefore);
  };
  reject("incomplete candidate persistence remains ineligible", () => updateTargetedSourceReplenishmentRecovery({root: durableRoot, recoveryId: recovery.recoveryId, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, patch: {completedWork: {sourceQueries: ["WO-1"], candidatePersistence: pairs.slice(0, 1), artifactMaterialization: ["S12", "S13", "S14"]}, newlyAcquiredCandidateIds: [pairs[0].candidateId]}}));
  updateTargetedSourceReplenishmentRecovery({root: durableRoot, recoveryId: recovery.recoveryId, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, patch: {completedWork: {sourceQueries: ["WO-1", "WO-2"], candidatePersistence: pairs, artifactMaterialization: ["S12", "S13", "S14"]}, newlyAcquiredCandidateIds: pairs.map(row => row.candidateId)}});
  const validRecovery = readTargetedSourceReplenishmentRecovery(durableRoot, TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE);
  fs.writeFileSync(path.join(durableRoot, TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE), JSON.stringify({...validRecovery, episode: "EP003"}));
  assert.equal(targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP742", state: baseState}, failure}), null, "foreign durable record remains ineligible");
  fs.writeFileSync(path.join(durableRoot, TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE), JSON.stringify(validRecovery));
  writeMarker({names: ["gap-a", "foreign-gap"]});
  assert.equal(targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP742", state: baseState}, failure}), null, "frontier name mismatch remains ineligible");
  fs.writeFileSync(path.join(durableRoot, "assets/history/_review/typed_frontier_review.json"), markerBefore);
  const evidenceBefore = JSON.stringify({recovery: readTargetedSourceReplenishmentRecovery(durableRoot, TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE), candidates: readAt(durableRoot, "assets/history/_review/candidates.json"), marker: readAt(durableRoot, "assets/history/_review/typed_frontier_review.json")});
  assert.ok(targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP742", state: baseState}, failure}), "restored exact durable frontier remains eligible");
  const frontierBytes = fs.readFileSync(path.join(durableRoot, "assets/history/_review/frontier_expansion.json"), "utf8");
  fs.rmSync(path.join(durableRoot, "assets/history/_review/frontier_expansion.json"));
  assert.deepEqual(targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP742", state: baseState}, failure})?.pairs, withoutProjection.pairs, "completed recovery receipt restores a consumed exact frontier request");
  fs.writeFileSync(path.join(durableRoot, "assets/history/_review/frontier_expansion.json"), frontierBytes);
  assert.equal(JSON.stringify({recovery: readTargetedSourceReplenishmentRecovery(durableRoot, TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE), candidates: readAt(durableRoot, "assets/history/_review/candidates.json"), marker: readAt(durableRoot, "assets/history/_review/typed_frontier_review.json")}), evidenceBefore, "eligibility is read-only and does not mutate runtime evidence");
  fs.rmSync(durableRoot, {recursive: true, force: true});
}
// A continuation acquisition can leave a "no longer current" wrapper while the job receipt
// still names the original replenishment. Reconstruct only the preserved typed S15 failure for
// the exact completed continuation batch, then prefer review-only continuation over acquisition.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "targeted-source-continuation-wrapper-"));
  const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 2)); };
  const names = ["frontier-a", "frontier-b", "frontier-c"], originBatch = "a".repeat(64), currentBatch = "b".repeat(64), fingerprint = "c".repeat(64);
  const pairs = names.flatMap(name => Array.from({length: 5}, (_, index) => ({gapId: name, candidateId: `${name}:fresh-${index + 1}`})));
  const scope = {batchHash: originBatch, fingerprint, names, attempt: 1, maxAttempts: 1, recoveryContract: "s15-targeted-source-replenishment-continuation-v1", rows: names.map(name => ({name, provider: "pexels", query: `${name} exact continuation source`, queryPass: 4, queryRole: "targeted-source-replenishment-continuation", queryHash: crypto.createHash("sha256").update(name).digest("hex")}))};
  const recovery = createOrResumeTargetedSourceReplenishmentRecovery({root, episode: "EP742", scope, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE});
  updateTargetedSourceReplenishmentRecovery({root, recoveryId: recovery.recoveryId, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, patch: {currentPhase: "completed", completedWork: {sourceQueries: [], candidatePersistence: pairs, artifactMaterialization: ["S12", "S13", "S14"]}, newlyAcquiredCandidateIds: pairs.map(row => row.candidateId), terminalResult: {status: "completed", resultingBatchHash: currentBatch}}});
  write("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash: currentBatch, items: Object.fromEntries(names.map(name => [name, {outcome: "selected", candidates: pairs.filter(row => row.gapId === name).map(row => ({id: row.candidateId}))}]))});
  write("assets/history/_review/typed_frontier_review.json", {schemaVersion: 1, mode: "frontier", episode: "EP742", batchHash: currentBatch, names, candidateIdsByName: Object.fromEntries(names.map(name => [name, pairs.filter(row => row.gapId === name).map(row => row.candidateId)])), reviewScope: "targeted-source-replenishment", hydrateLedger: false});
  write("assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode: "EP742", batchHash: currentBatch, pairs: pairs.map(row => ({name: row.gapId, candidateId: row.candidateId, reason: "targeted-source-replenishment"}))});
  const original = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: currentBatch, recordedAt: "2026-08-22T12:00:00.000Z", gapTaxonomy: {reviewNotCompleted: 0, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const job = {episode: "EP742", state: {status: "failed-nonretryable", lastProgressStage: "S14", failure: {...original, message: "bounded targeted source replenishment continuation is no longer current", recordedAt: "2026-08-22T12:01:00.000Z"}, failureHistory: [original], terminalRecovery: {reason: "bounded S15 targeted source replenishment", authorityCommit: "old-authority", failureRecordedAt: original.recordedAt}, qualityGapRecovery: {typedRecovery: {status: "exhausted"}, targetedSourceReplenishmentContinuation: {status: "completed"}}}};
  assert.deepEqual(reconstructTargetedSourceReplenishmentFailure({job, root}), original, "continuation wrapper reconstructs the preserved typed S15 failure for the exact current batch");
  const review = targetedSourceReviewContinuationEligibility({root, job, failure: reconstructTargetedSourceReplenishmentFailure({job, root})});
  assert.equal(review?.pairs.length, 15, "exact current continuation batch exposes all fifteen named fresh candidates");
  const authority = {ok: true, commit: "new-review-authority", pinnedAt: Date.parse("2026-08-22T12:05:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "test-delegation", recoveryCapabilities: ["production-recovery"]};
  assert.equal(terminalRepairEligibility(job, authority, {root}).reason, "bounded S15 targeted source review continuation", "wrapper recovery selects bounded review continuation");
  const frontierJob = {episode: "EP742", state: {status: "failed-nonretryable", lastProgressStage: "S15", failure: {...original, message: "bounded targeted source replenishment is no longer current", recordedAt: "2026-08-22T12:01:00.000Z"}, failureHistory: [original], terminalRecovery: {stage: "S15", reason: "bounded S15 targeted source replenishment", authorityCommit: "old-authority"}, qualityGapRecovery: {typedRecovery: {status: "frontier-materialized"}}}};
  assert.deepEqual(reconstructTargetedSourceReplenishmentFailure({job: frontierJob, root}), original, "frontier-materialized wrapper reconstructs the preserved typed S15 failure without reopening source acquisition");
  assert.equal(terminalRepairEligibility(frontierJob, authority, {root}).reason, "bounded S15 targeted source review continuation", "frontier-materialized terminal recovery selects review-only continuation");
  assert.equal(reconstructTargetedSourceReplenishmentFailure({job: {...job, state: {...job.state, failure: {...job.state.failure, batchHash: "d".repeat(64)}}}, root}), null, "foreign wrapper batch is rejected");
  assert.equal(reconstructTargetedSourceReplenishmentFailure({job: {...job, state: {...job.state, terminalRecovery: {...job.state.terminalRecovery, reason: "bounded S15 targeted source review continuation"}}}, root}), null, "foreign wrapper recovery reason is rejected");
  assert.match(supervisorSource, /\) && !exactReviewContinuation && before\.id === "S15"/, "exact review continuation suppresses the source-replenishment branch");
  assert.match(supervisorSource, /const priorTypedReviewFailure = terminalRecovery\?\.reason === "bounded S15 targeted source review continuation"/, "restart-shaped S15 continuation restores the preserved typed review failure");
  assert.match(supervisorSource, /const repairFailure = priorTypedReviewFailure \|\| currentRepairFailure/, "preserved typed S15 failure wins over a stale workflow-order wrapper");
  assert.match(supervisorSource, /exact-s15-review-continuation-cursor-rebind/, "stale S12 cursor has a named exact S15 continuation rebind");
  assert.match(supervisorSource, /previousNextEligibleAt: previousDefer\?\.nextEligibleAt/, "cursor rebind preserves the typed defer receipt before clearing it");
  assert.match(supervisorSource, /exactReviewContinuationRebound = true/, "exact S15 continuation executes from the validated map boundary");
  assert.match(supervisorSource, /readTargetedSourceReplenishmentRecovery\(this\.root, TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE\)/, "S15 review binds to the continuation recovery receipt");
  fs.rmSync(root, {recursive: true, force: true});
}
assert.match(supervisorSource, /terminalRecoveryProgress:\s*null/, "new terminal recovery clears progress from an older failure fingerprint");
assert.match(supervisorSource, /continuation compiler minted a fresh token[\s\S]*terminalRecoveryProgress:\s*null,\s*failure:/, "fresh S15 successor DAGs clear the consumed token activation marker before the next review turn");
assert.match(supervisorSource, /const continuationRecovery = \(\["bounded S15 targeted source replenishment"/, "the named bounded acquisition continuation binds its durable recovery receipt");
assert.match(supervisorSource, /const exactTargetedFrontier = reconcileTargetedSourceReviewFrontier\(/, "recovered acquisition review is reconciled against the current candidate projection");
assert.match(supervisorSource, /recoveryProgressIsCurrent\s*=\s*terminalRecoveryProgress\.completedAt/, "terminal recovery progress is compared with the current attempt");
assert.match(supervisorSource, /marker\.reviewScope === "typed-frontier"/, "only an ordinary typed frontier may widen into broad ledger hydration; ledger-miss and assignment/action scopes stay exact");
assert.match(supervisorSource, /names: sparseNames, hydrateLedger: false, narrowedAt:/, "narrowing a hydrated marker back to the exact frontier re-enables provider review for ledger misses");
assert.match(supervisorSource, /marker\.reviewScope === "typed-frontier" && !marker\.hydrateLedger && !sparseNames\.length/, "an exact current frontier prevents broad ledger-hydration expansion");
assert.match(supervisorSource, /bounded S15 exact frontier scope recovery/, "exact current frontier recovery has an explicit bounded reason");
assert.match(supervisorSource, /sourceRefreshLedgerContinuation/, "stale source-gap projections are rebound to the refreshed candidate batch only for the exact ledger-miss continuation");
assert.match(supervisorSource, /sourceRefreshLedgerHydrationReconciliationEligibility/, "partial source-refresh selection projections have a provider-free hydration boundary");
assert.match(supervisorSource, /ledgerHydrationReconciliationAttempts/, "source-refresh ledger hydration is one-shot and durably counted");
assert.match(supervisorSource, /sourceRefreshGapProjectionRepairEligibility/, "zero-new-candidate source refreshes have an exact stale-gap projection repair boundary");
assert.match(supervisorSource, /source-refresh gap projection repair/, "stale source-refresh gap projections use a distinct bounded recovery contract");
assert.match(supervisorSource, /!marker\.hydrateLedger && sparseNames\.length/, "ledger hydration markers are not narrowed to the exact provider frontier");
assert.match(reviewSource, /const ledgerHydrationNames = TARGETED_SOURCE_REPLENISHMENT_ONLY \? names : reviewNames/, "targeted replenishment hydrates the full current selected plan provider-free before reviewing only fresh ids");
assert.match(reviewSource, /!TARGETED_SOURCE_REPLENISHMENT_ONLY && marker\?\.hydrateLedger !== true/, "ordinary sparse frontiers still require explicit ledger hydration while targeted replenishment has its own exact marker");
assert.match(reviewSource, /const prior = new Map\(\(selectionDoc\.candidateVerdicts\[name\] \|\| \[\]\)\.map/, "review verdict persistence merges hash-validated prior rows instead of replacing them");
assert.match(reviewSource, /preserveWidenedReviewCheckpoint/, "a widened candidate batch retains exact prior review evidence and accepted picks");
assert.match(reviewSource, /candidatesMissingStoredVerdict\(\{verdictRows: selectionDoc\.candidateVerdicts\?\.\[name\], candidates: reviewable\}\)/, "comparative provider calls exclude exact reviewed pairs from their payload");
assert.match(reviewSource, /partialReviewHandoffAllowed\(\{unresolvedDetails, failures, transportPending\}\)/, "completed semantic and reuse gaps return through the supervisor recovery boundary");
assert.match(reviewSource, /wholeGraphAssignment\.status !== "SEMANTIC_PASS_GRAPH_FEASIBLE"/, "exact frontier completion cannot ignore unresolved graph rows outside the fresh review scope");
assert.match(supervisorSource, /reconcileTargetedSourceReviewFrontier/, "targeted source review is rebound to the current candidate projection");
assert.match(supervisorSource, /targetedSourceReviewContinuationEligibility/, "completed targeted sourcing has a direct review-only continuation boundary");
assert.match(reviewSource, /TARGETED_SOURCE_REPLENISHMENT_ONLY/, "targeted source review has an explicit exact-scope mode");
assert.match(reviewSource, /candidateIdsByName/, "targeted source review is bound to newly acquired candidate IDs");
assert.match(reviewSource, /refusing broad review fallback/, "stale targeted source markers fail closed instead of widening review");
assert.match(reviewSource, /if \(!ALL && !FRONTIER_ONLY\)/, "frontier mode uses the batch reducer instead of the single-name diagnostic branch");
{
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exact-frontier-scope-recovery-"));
  const batchHash = "d".repeat(64), name = "frontier-beat", candidateId = "pexels:frontier";
  const writeFixture = (relative, value) => {
    const file = path.join(fixtureRoot, relative);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, JSON.stringify(value, null, 2));
  };
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash, items: {
    [name]: {outcome: "selected", candidates: [{id: candidateId, mediaType: "image", provider: "pexels"}]},
  }});
  writeFixture("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP742", batchHash, candidateVerdicts: {}});
  writeFixture("assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode: "EP742", batchHash, pairs: [{name, candidateId}], assignmentPairs: [{name, candidateId}], semanticPairs: []});
  writeFixture("assets/history/_review/typed_frontier_review.json", {schemaVersion: 1, episode: "EP742", batchHash, mode: "frontier", names: [name], reviewScope: "typed-frontier", hydrateLedger: false});
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, recordedAt: "2026-08-22T01:00:00.000Z", gapTaxonomy: {reviewNotCompleted: 0, rawKinds: {review_failed: 190}, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const job = {episode: "EP742", state: {status: "failed-nonretryable", lastProgressStage: "S15", failure, qualityGapRecovery: {aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", batchHash, coverageIncomplete: true, typedQueues: {actionWindow: []}, typedRecovery: {status: "exhausted"}}}};
  const authority = {ok: true, commit: "new-exact-frontier-contract", pinnedAt: Date.parse("2026-08-22T01:05:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  const eligible = terminalRepairEligibility(job, authority, {root: fixtureRoot});
  assert.equal(eligible.reason, "bounded S15 exact frontier scope recovery", "exact current frontier recovers under an explicit newer production-recovery contract");
  assert.deepEqual(eligible.exactFrontierScope.names, [name], "exact frontier recovery preserves only the durable marker name");
  assert.equal(terminalRepairEligibility(job, authority, {root: fixtureRoot, qualityGapRecovery: {batchHash: "e".repeat(64)}}).eligible, true, "unrelated context does not override the job-bound current batch");
  const foreignJob = {...job, state: {...job.state, failure: {...failure, batchHash: "e".repeat(64)}, qualityGapRecovery: {...job.state.qualityGapRecovery, batchHash: "e".repeat(64)}}};
  assert.equal(terminalRepairEligibility(foreignJob, authority, {root: fixtureRoot}).eligible, false, "foreign batch cannot activate the exact frontier");
  fs.rmSync(fixtureRoot, {recursive: true, force: true});
}
{
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "source-refresh-ledger-miss-"));
  const batchHash = "f".repeat(64), name = "ledger-miss-beat", candidateId = "pexels:unjudged";
  const writeFixture = (relative, value) => {
    const file = path.join(fixtureRoot, relative);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, JSON.stringify(value, null, 2));
  };
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash, items: {
    [name]: {outcome: "selected", mediaType: "image", candidates: [{id: candidateId, mediaType: "image"}]},
  }});
  writeFixture("assets/history/_review/shortlist.json", {schemaVersion: 1, episode: "EP742", batchHash, items: {[name]: [candidateId]}});
  writeFixture("assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP742", batchHash: "e".repeat(64), gaps: [{name, classification: "review_failed", reason: `no current ledger verdict for ${candidateId}`}]});
  writeFixture("assets/history/_review/targeted_source_refresh.json", {schemaVersion: 1, episode: "EP742", requestBatchHash: "e".repeat(64), resultingBatchHash: batchHash, refreshState: "completed", freshNames: [], freshCandidateCount: 0, rows: [{name, provider: "pexels", priorCandidateIds: [candidateId]}]});
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "bounded targeted source refresh produced no new canonical candidates", batchHash, gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-22T02:00:00.000Z", engineContract: {commit: "prior-source-refresh"}, gapTaxonomy: {videoActionWindowMissing: 0, providerDeferred: 0}};
  const job = {episode: "EP742", state: {status: "failed-nonretryable", lastProgressStage: "S14", failure, terminalRecovery: {reason: "bounded S15 targeted source refresh"}, qualityGapRecovery: {aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", coverageIncomplete: true, batchHash, targetedSourceRefresh: {status: "completed-no-new-candidates", resultingBatchHash: batchHash, names: [name], freshCandidateCount: 0}, typedRecovery: {status: "source-refresh-exhausted"}}}};
  const frontier = targetedSourceRefreshLedgerMissEligibility({root: fixtureRoot, job, failure});
  assert.deepEqual(frontier?.pairs, [{name, candidateId, reason: "typed-semantic-ledger-miss"}], "no-new source refresh preserves only the exact unadmitted ledger-miss candidate");
  const authority = {ok: true, commit: "new-source-refresh-ledger-contract", pinnedAt: Date.parse("2026-08-22T02:05:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  assert.equal(terminalRepairEligibility(job, authority, {root: fixtureRoot}).reason, "bounded S15 targeted source-refresh ledger-miss continuation", "a newer recovery contract reopens only the no-new source-refresh ledger frontier");
  writeFixture("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP742", batchHash, candidateVerdicts: {[name]: [{id: candidateId, selection: {status: "PASS"}}]}});
  assert.equal(targetedSourceRefreshLedgerMissEligibility({root: fixtureRoot, job, failure}), null, "an admitted verdict closes the source-refresh ledger-miss continuation");
  writeFixture("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP742", batchHash, candidateVerdicts: {}});
  writeFixture("assets/history/_review/typed_review_gap_recovery.json", {schemaVersion: 1, episode: "EP742", batchHash: "e".repeat(64), queues: {semantic: [{name, candidateId}]}});
  const manifestRepairFailure = {...failure, message: "typed review-gap recovery manifest is missing or not current"};
  const manifestRepairJob = {...job, state: {...job.state, failure: manifestRepairFailure, terminalRecovery: {reason: "bounded S15 targeted source-refresh ledger-miss continuation", authorityCommit: "older-contract"}}};
  assert.deepEqual(targetedSourceRefreshLedgerMissEligibility({root: fixtureRoot, job: manifestRepairJob, failure: manifestRepairFailure})?.pairs, [{name, candidateId, reason: "typed-semantic-ledger-miss"}], "stale recovery manifest may be rebuilt for the exact current-batch ledger miss");
  assert.equal(terminalRepairEligibility(manifestRepairJob, authority, {root: fixtureRoot}).reason, "bounded S15 targeted source-refresh ledger-miss continuation", "manifest repair remains bounded to the current source-refresh ledger frontier");
  writeFixture("assets/history/_review/typed_review_gap_recovery.json", {schemaVersion: 1, episode: "EP742", batchHash, queues: {semantic: [{name, candidateId}]}});
  assert.equal(targetedSourceRefreshLedgerMissEligibility({root: fixtureRoot, job: manifestRepairJob, failure: manifestRepairFailure}), null, "a current recovery manifest cannot be rebuilt repeatedly under the same state");
  fs.rmSync(fixtureRoot, {recursive: true, force: true});
}
{
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "source-refresh-ledger-hydration-reconciliation-"));
  const batchHash = "8".repeat(64), names = ["beat-one", "beat-two", "beat-three"], candidateIds = ["pexels:one", "pexels:two", "pexels:three"];
  const writeFixture = (relative, value) => { const file = path.join(fixtureRoot, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 2)); };
  const items = Object.fromEntries(names.map((name, index) => [name, {outcome: "selected", mediaType: "image", candidates: [{id: candidateIds[index], mediaType: "image"}]}]));
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash, items});
  writeFixture("assets/history/_review/shortlist.json", {schemaVersion: 1, episode: "EP742", batchHash, items: Object.fromEntries(names.map((name, index) => [name, [candidateIds[index]]]))});
  writeFixture("assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode: "EP742", batchHash, pairs: [{name: names[0], candidateId: candidateIds[0]}], semanticPairs: [{name: names[0], candidateId: candidateIds[0]}], assignmentPairs: []});
  writeFixture("assets/history/_review/targeted_source_refresh.json", {schemaVersion: 1, episode: "EP742", requestBatchHash: "7".repeat(64), resultingBatchHash: batchHash, refreshState: "completed", freshNames: [], freshCandidateCount: 0});
  writeFixture("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP742", batchHash, candidateVerdicts: {[names[0]]: [{id: candidateIds[0]}]}});
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: "7".repeat(64), recordedAt: "2026-08-22T02:20:00.000Z", gapTaxonomy: {reviewNotCompleted: 0, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0, rawKinds: {review_failed: 190}}};
  const job = {episode: "EP742", state: {status: "failed-nonretryable", lastProgressStage: "S14", failure, terminalRecovery: {reason: "bounded S15 targeted source-refresh ledger-miss continuation"}, qualityGapRecovery: {aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", batchHash, targetedSourceRefresh: {status: "completed-no-new-candidates", resultingBatchHash: batchHash, freshCandidateCount: 0}, typedRecovery: {status: "exhausted", ledgerHydrationReconciliationAttempts: 0}, transportDeferred: null}}};
  const reconciliation = sourceRefreshLedgerHydrationReconciliationEligibility({root: fixtureRoot, job, failure});
  assert.deepEqual(reconciliation?.names, [...names].sort(), "hydration reconciles every current selected name, not just the newly reviewed pair");
  assert.deepEqual(reconciliation?.missingNames, [...names.slice(1)].sort(), "hydration scope excludes already projected verdict names");
  const authority = {ok: true, commit: "new-ledger-hydration-contract", pinnedAt: Date.parse("2026-08-22T02:25:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  assert.equal(terminalRepairEligibility(job, authority, {root: fixtureRoot}).reason, "bounded S15 source-refresh ledger hydration reconciliation", "partial source-refresh projection gets only the explicit provider-free hydration recovery");
  const legacySelectionShape = JSON.parse(fs.readFileSync(path.join(fixtureRoot, "assets/history/_review/selections.json"), "utf8"));
  delete legacySelectionShape.episode;
  fs.writeFileSync(path.join(fixtureRoot, "assets/history/_review/selections.json"), `${JSON.stringify(legacySelectionShape)}\n`);
  assert.deepEqual(sourceRefreshLedgerHydrationReconciliationEligibility({root: fixtureRoot, job, failure})?.missingNames, [...names.slice(1)].sort(), "legacy selection projections may omit episode when batch binding is exact");
  fs.writeFileSync(path.join(fixtureRoot, "assets/history/_review/selections.json"), `${JSON.stringify({...legacySelectionShape, episode: "EP999"})}\n`);
  assert.equal(sourceRefreshLedgerHydrationReconciliationEligibility({root: fixtureRoot, job, failure}), null, "explicit cross-episode selection projections remain ineligible");
  fs.writeFileSync(path.join(fixtureRoot, "assets/history/_review/selections.json"), `${JSON.stringify(legacySelectionShape)}\n`);
  writeFixture("assets/history/_review/typed_frontier_review.json", {schemaVersion: 1, mode: "frontier", episode: "EP742", batchHash, names: [...names], reviewScope: "typed-frontier", hydrateLedger: true});
  assert.deepEqual(sourceRefreshLedgerHydrationReconciliationEligibility({root: fixtureRoot, job, failure})?.missingNames, [...names.slice(1)].sort(), "a pre-fix hydration marker may retry when its durable one-shot receipt is absent");
  const postHydrationTerminal = {...job, state: {...job.state, terminalRecovery: {reason: "bounded S15 source-refresh ledger hydration reconciliation"}}};
  assert.deepEqual(sourceRefreshLedgerHydrationReconciliationEligibility({root: fixtureRoot, job: postHydrationTerminal, failure})?.missingNames, [...names.slice(1)].sort(), "the exact post-hydration terminal lineage remains eligible for one repaired retry");
  const markedConsumed = {...job, state: {...job.state, qualityGapRecovery: {...job.state.qualityGapRecovery, typedRecovery: {status: "exhausted", ledgerHydrationReconciliationAttempts: 1}}}};
  assert.equal(sourceRefreshLedgerHydrationReconciliationEligibility({root: fixtureRoot, job: markedConsumed, failure}), null, "a hydration marker with a durable receipt remains consumed");
  const consumed = {...job, state: {...job.state, qualityGapRecovery: {...job.state.qualityGapRecovery, typedRecovery: {status: "exhausted", ledgerHydrationReconciliationAttempts: 1}}}};
  assert.equal(sourceRefreshLedgerHydrationReconciliationEligibility({root: fixtureRoot, job: consumed, failure}), null, "hydration cannot repeat after its one-shot receipt");
  fs.rmSync(fixtureRoot, {recursive: true, force: true});
}
// A materialized ledger-miss marker must be narrowed from a stale broad frontier before
// review dispatch. The correction consumes only current source-refresh/gap evidence and
// never treats the marker itself as permission to reopen unrelated semantic work.
{
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "source-refresh-ledger-marker-narrowing-"));
  const batchHash = "1".repeat(64), name = "ledger-miss-beat", candidateId = "pixabay:11563";
  const writeFixture = (relative, value) => { const file = path.join(fixtureRoot, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 2)); };
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash, items: {
    [name]: {outcome: "selected", mediaType: "image", candidates: [{id: candidateId, mediaType: "image"}]},
    unrelated: {outcome: "selected", mediaType: "image", candidates: [{id: "other:1", mediaType: "image"}]},
  }});
  writeFixture("assets/history/_review/shortlist.json", {schemaVersion: 1, episode: "EP742", batchHash, items: {[name]: [candidateId], unrelated: ["other:1"]}});
  writeFixture("assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP742", batchHash: "2".repeat(64), gaps: [
    {name, classification: "review_failed", reason: `no current ledger verdict for ${candidateId}`},
  ]});
  writeFixture("assets/history/_review/targeted_source_refresh.json", {schemaVersion: 1, episode: "EP742", requestBatchHash: "2".repeat(64), resultingBatchHash: batchHash, refreshState: "completed", freshNames: [], freshCandidateCount: 0, rows: [{name, priorCandidateIds: [candidateId]}]});
  writeFixture("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP742", batchHash, candidateVerdicts: {}});
  writeFixture("assets/history/_review/typed_frontier_review.json", {schemaVersion: 1, mode: "frontier", episode: "EP742", batchHash, names: [name, "unrelated"], reviewScope: "ledger-miss-only", hydrateLedger: false});
  writeFixture("assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode: "EP742", batchHash, pairs: [{name, candidateId}, {name: "unrelated", candidateId: "other:1"}], semanticPairs: [{name, candidateId}, {name: "unrelated", candidateId: "other:1"}], assignmentPairs: []});
  const job = {episode: "EP742", state: {lastProgressStage: "S15", terminalRecovery: {reason: "bounded S15 targeted source-refresh ledger-miss continuation"}, qualityGapRecovery: {gapFile: "assets/history/_review/shortlist_gaps.json", targetedSourceRefresh: {status: "completed-no-new-candidates", resultingBatchHash: batchHash, names: [name], freshCandidateCount: 0}, typedRecovery: {status: "frontier-materialized"}}}};
  const narrowed = currentTargetedSourceRefreshLedgerMissScope({root: fixtureRoot, job});
  assert.deepEqual(narrowed?.pairs, [{name, candidateId, reason: "typed-semantic-ledger-miss"}], "materialized ledger-miss scope keeps only the exact current source-refresh pair");
  assert.equal(narrowed?.previousPairCount, 2, "scope correction records the stale broad frontier size");
  fs.rmSync(fixtureRoot, {recursive: true, force: true});
}
{
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "autopilot-checkpoint-phase-handoff-"));
  const batchHash = "c".repeat(64);
  fs.mkdirSync(path.join(fixtureRoot, "assets", "history", "_review"), {recursive: true});
  fs.writeFileSync(path.join(fixtureRoot, "assets", "history", "_review", "candidates.json"), JSON.stringify({episode: "EP742", batchHash, items: {}}));
  const failure = {classification: "review-resourcing-exhausted", stage: "S15", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapTaxonomy: {reviewNotCompleted: 189, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const job = {episode: "EP742", state: {status: "failed-nonretryable", failure, lastProgressStage: "S14", qualityGapRecovery: {batchHash, aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", gapFile: "assets/history/_review/shortlist_gaps.json", typedRecovery: {status: "exhausted", repairAttempts: 1, frontierOnlyAttempts: 1, ledgerHydrationAttempts: 1, checkpointRebuildAttempts: 1, checkpointMarkerAttempts: 0, checkpointMarkerReplayAttempts: 0, assignmentActionAttempts: 1, actionWindowAttempts: 1}}}};
  const authority = {ok: true, commit: "checkpoint-marker-authority", pinnedAt: Date.parse("2026-08-22T00:10:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  assert.equal(terminalRepairEligibility(job, authority, {root: fixtureRoot}).reason, "bounded S15 checkpoint-marker correction", "checkpoint rebuild hands off to marker correction after independent assignment/action work");
  fs.rmSync(fixtureRoot, {recursive: true, force: true});
}
assert.match(supervisorSource, /assignmentMaterialization\?\.readyPairs/, "an overwritten assignment/action request is restored from its protected job checkpoint");
assert.match(supervisorSource, /prior\.requestSha256 === materializationRequestBeforeSha/, "legacy materialization follow-up scope is restored only from the exact completed request");
assert.match(supervisorSource, /reviewScope: "materialization-follow-up"/, "materialization review follow-ups use a distinct one-use sparse scope");
assert.equal(TYPED_MANIFEST_RECOVERY_REASONS.has("bounded S15 distinct assignment continuation"),true,"every accepted distinct-assignment claim is wired through manifest construction and consumption");
assert.match(reviewSource, /RECONCILIATION_ONLY/, "the interrupted current-batch scope has a dedicated reviewer mode");
assert.match(reviewSource, /reviewScope === "reconciliation-only"/, "reconciliation-only review scope is explicit and distinct from adaptive typed frontiers");
assert.match(supervisorSource, /marker\.batchHash === currentCandidates\.batchHash/, "legacy interrupted marker migration is bound to the live candidate batch");
assert.match(supervisorSource, /job\.state\?\.lastProgressStage === "S14"/, "legacy interrupted marker migration is bound to the S14 boundary");
assert.match(supervisorSource, /actionWindowPoolMaterializationAttempts/, "existing-pool action recovery has its own bounded counter");
assert.match(supervisorSource, /legacyS15FailureProvenanceEligibility/, "legacy S15 recovery has a dedicated provenance eligibility proof");
assert.match(supervisorSource, /legacyProvenance: eligibility\.legacyProvenance \|\| null/, "legacy S15 recovery writes a new receipt without mutating the historical failure");
assert.match(fs.readFileSync(path.join(process.cwd(), "build", "tools", "fetch_history_media.mjs"), "utf8"), /ACTION WINDOW RECOVERY: materializing/, "S14 consumes only the exact current-batch action recovery pairs");
assert.equal(classifyPackageFailure({status: 76}, {packageScript: "media:review:llm"}), "transmission-authorization-required", "missing media transmission authority is a distinct package failure");
assert.equal(packageFailure({status: 76}, "media:review:llm", {packageScript: "media:review:llm"})?.transmissionAuthorizationRequired, true, "authorization-required review failure remains typed through the package boundary");
assert.equal(statusForFailure("transmission-authorization-required"), "blocked-infrastructure", "missing transmission authority blocks infrastructure without becoming a provider cooldown or semantic miss");
{
  const suspected = gateFailureDiagnostic({stage:{id:"S08"},result:{gateId:"provider-scope-parser",gateExpectation:{value:"flag",source:{kind:"literal"}},observed:"option rejected secret=fixture-secret"},root:process.cwd()});
  assert.equal(suspected.gateId,"provider-scope-parser");
  assert.equal(suspected.classification,"false-blocker-suspect");
  assert.equal(suspected.autoPass,false,"failure diagnostics never turn a blocked gate into a pass");
  assert.match(suspected.observed,/\[REDACTED\]/,"observed gate errors redact persisted secrets");
  const resolverBacked=gateFailureDiagnostic({stage:{id:"S18"},result:{gateExpectation:{value:{max:0.5},source:{kind:"resolver",path:"domain-strategy-resolver"}}},root:process.cwd()});
  assert.equal(resolverBacked.classification,"gate-expectation-reported");
}
assert.match(supervisorSource, /Transmission authorization is a scoped permission boundary/, "authorization failure is handled before typed frontier exhaustion");
assert.match(supervisorSource, /bounded S15 action-window transmission recovery/, "authorization-gated action recovery has an explicit bounded route");
assert.match(supervisorSource, /bounded S15 action-window admissibility repair/, "native action-window schema repair has an explicit bounded route");
assert.match(supervisorSource, /targetedSourceRefreshEligibility/, "current-batch source replenishment has a typed eligibility boundary");
assert.match(supervisorSource, /bounded S15 targeted source refresh/, "targeted source replenishment is distinct from generic S15 replay");
assert.match(supervisorSource, /bounded S15 targeted source replenishment/, "consumed source coverage gets a distinct one-shot replenishment contract");
assert.match(supervisorSource, /let exactTargetedFrontierActive = false/, "exact targeted frontier state survives through the post-review boundary");
assert.match(supervisorSource, /targetedSourceFrontierActive: exactTargetedFrontierActive/, "exact targeted frontier state is carried across the workflow boundary");
assert.match(supervisorSource, /const boundedTargetedFrontierConsumed = typedFrontierConsumed \|\| result\?\.targetedSourceFrontierActive === true/, "exact targeted frontier failure cannot fall through to generic S12-S14 widening");
assert.match(supervisorSource, /ACQUIRE_SOURCE_CANDIDATES/, "targeted source replenishment is represented as a durable source-acquisition work order");
assert.match(sourcingSource, /targeted-source-refresh/, "targeted source rows carry a distinct non-replay query role");
assert.match(sourcingSource, /targeted-source-replenishment/, "source replenishment rows use a distinct query role and manifest");
assert.match(sourcingSource, /targetedSourceReplenishmentContinuationDoc/, "source producer recognizes the continuation manifest");
assert.match(sourcingSource, /targeted-source-replenishment-continuation/, "source producer accepts the continuation query role");
assert.match(sourcingSource, /explicitTargetedSourceNames\.has\(item\.name\)/, "explicit continuation scope takes precedence over stale overlapping repair projections");
assert.match(sourcingSource, /const gapNames = \(targetedSourceRefreshByName\.size \|\| targetedSourceReplenishmentContinuationByName\.size \|\| targetedSourceReplenishmentByName\.size\)/, "targeted source scopes take precedence over the broader historical gap hint");
assert.match(supervisorSource, /interruptedContinuationAcquisition/, "a published continuation batch can be reconciled from its durable receipt after a supervisor handoff");
assert.match(supervisorSource, /existingManifest\.requestBatchHash !== scope\.batchHash/, "post-acquisition reconciliation remains bound to the exact continuation request batch");
assert.match(supervisorSource, /priorIds\.has\(candidate\.id\) && providers\.has\(candidate\.provider\)/, "post-acquisition reconciliation derives fresh candidates only from receipt prior ids and approved providers");
assert.match(supervisorSource, /progressedRequestBatch/, "continuation eligibility can resume after the exact producer has published a newer batch");
assert.match(supervisorSource, /Date\.parse\(candidates\?\.generatedAt \|\| 0\) >= Date\.parse\(recovery\.claimedAt \|\| 0\)/, "new-batch continuation eligibility remains timestamp-bound to the claimed recovery");
{
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "targeted-source-refresh-"));
  const writeFixture = (relative, value) => { const file = path.join(fixtureRoot, relative); fs.mkdirSync(path.dirname(file), {recursive:true}); fs.writeFileSync(file, JSON.stringify(value, null, 2)); };
  const batchHash = "b".repeat(64), name = "source-gap";
  writeFixture("assets/history/_review/candidates.json", {episode:"EP742", batchHash, items:{[name]: {
    mediaType:"image", expectedProviders:["pexels", "pixabay"], mustShow:["archive package context"], visualIntent:"Show a archive package context image", intendedUse:"A truthful archive context image", narrativeContext:"The narrator explains the package context.",
    candidates:[{id:"old-candidate", provider:"pexels", downloadUrl:"https://example.invalid/old.jpg", recordUrl:"https://example.invalid/old"}],
  }}});
  writeFixture("assets/history/_review/shortlist_gaps.json", {episode:"EP742", batchHash, gaps:[{name, kind:"semantic_exhausted", reason:"different source media is required"}]});
  writeFixture("build/config/provider_registry.json", {providers:[{id:"pexels", enabled:true, capabilities:["image"]}, {id:"pixabay", enabled:true, capabilities:["image"]}]});
  const failure = {stage:"S15", classification:"review-resourcing-exhausted", message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapFile:"assets/history/_review/shortlist_gaps.json", gapTaxonomy:{videoActionWindowMissing:0, reviewNotCompleted:0}};
  const fixtureJob = {episode:"EP742", state:{lastProgressStage:"S14", qualityGapRecovery:{batchHash, aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED", coverageIncomplete:true, coverageRecovery:{attempts:1,maxAttempts:1,gaps:[name]}, gaps:[{name, classification:{kind:"provider-coverage-incomplete"}}], typedRecovery:{status:"exhausted", sourceRefreshAttempts:0}}}};
  const eligible = targetedSourceRefreshEligibility({root:fixtureRoot, job:fixtureJob, failure});
  assert.equal(eligible?.names?.length, 1, "targeted source refresh selects only the exact current-batch gap");
  assert.equal(eligible?.rows?.length, 2, "targeted source refresh creates bounded work for the eligible provider lanes");
  assert(eligible.rows.every(row => row.queryRole === "targeted-source-refresh" && row.queryPass === 4 && row.priorCandidateIds.includes("old-candidate")), "targeted source rows retain prior candidate identity and a distinct role");
  assert.equal(targetedSourceRefreshEligibility({root:fixtureRoot, job:{...fixtureJob,state:{...fixtureJob.state,qualityGapRecovery:{...fixtureJob.state.qualityGapRecovery,typedRecovery:{status:"exhausted",sourceRefreshAttempts:1}}}}, failure}), null, "targeted source refresh is one-shot");
  assert.equal(targetedSourceRefreshEligibility({root:fixtureRoot, job:fixtureJob, failure:{...failure,batchHash:"c".repeat(64)}}), null, "targeted source refresh refuses a foreign batch");
  const mergedShortlist=mergeTargetedSourceRefreshShortlist({shortlist:{episode:"EP742",batchHash,items:{gap:["old:accepted"]},reasoning:{preserved:true}},episode:"EP742",batchHash,freshByName:{gap:[{id:"new:fresh-1"},{id:"new:fresh-2"}]}});
  assert.deepEqual(mergedShortlist.items.gap,["old:accepted","new:fresh-1","new:fresh-2"],"targeted shortlist extension preserves accepted ids and appends only fresh ids");
  assert.equal(mergeTargetedSourceRefreshShortlist({shortlist:{episode:"EP742",batchHash:"foreign",items:{}},episode:"EP742",batchHash,freshByName:{gap:[{id:"new"}]} }),null,"targeted shortlist extension refuses a foreign batch");
  writeFixture("assets/history/_review/candidates.json", {episode:"EP742", batchHash, items:{[name]: {
    mediaType:"image", expectedProviders:["pexels", "pixabay"], candidates:[{id:"old-candidate", provider:"pexels"},{id:"fresh-candidate", provider:"pexels"}],
  }}});
  writeFixture("assets/history/_review/targeted_source_refresh.json", {schemaVersion:1,episode:"EP742",requestBatchHash:"a".repeat(64),refreshState:"completed",resultingBatchHash:batchHash,freshNames:[name],freshCandidateCount:1,rows:[{name,provider:"pexels",priorCandidateIds:["old-candidate"]}]});
  writeFixture("assets/history/_review/frontier_expansion.json", {episode:"EP742",batchHash,pairs:[{name,candidateId:"fresh-candidate"}]});
  const followup=targetedSourceRefreshFollowupEligibility({root:fixtureRoot,job:{...fixtureJob,state:{...fixtureJob.state,terminalRecoveryProgress:null,qualityGapRecovery:{...fixtureJob.state.qualityGapRecovery,targetedSourceRefresh:{status:"completed",resultingBatchHash:batchHash,freshNames:[name],freshCandidateCount:1}}}},failure:{...failure,message:"targeted source-refresh artifact follow-up failed"}});
  assert.deepEqual(followup?.pairs,[{name,candidateId:"fresh-candidate"}],"targeted refresh follow-up consumes only fresh current-batch pairs");
  const reconstructedFailure=targetedSourceRefreshFollowupFailure({job:{...fixtureJob,state:{...fixtureJob.state,failure:null,failureHistory:[{...failure,message:"targeted source-refresh artifact follow-up is no longer current",batchHash}],qualityGapRecovery:{...fixtureJob.state.qualityGapRecovery,targetedSourceRefresh:{status:"completed",resultingBatchHash:batchHash,freshNames:[name],freshCandidateCount:1}}}}});
  assert.equal(reconstructedFailure?.batchHash,batchHash,"restart reconstructs only the immutable current-batch S15 follow-up failure");
  const foreignFailure=targetedSourceRefreshFollowupFailure({job:{...fixtureJob,state:{...fixtureJob.state,failure:null,failureHistory:[{...failure,message:"targeted source-refresh artifact follow-up is no longer current",batchHash:"c".repeat(64)}],qualityGapRecovery:{...fixtureJob.state.qualityGapRecovery,targetedSourceRefresh:{status:"completed",resultingBatchHash:batchHash,freshNames:[name],freshCandidateCount:1}}}}});
  assert.equal(targetedSourceRefreshFollowupEligibility({root:fixtureRoot,job:{...fixtureJob,state:{...fixtureJob.state,terminalRecoveryProgress:null,qualityGapRecovery:{...fixtureJob.state.qualityGapRecovery,targetedSourceRefresh:{status:"completed",resultingBatchHash:batchHash,freshNames:[name],freshCandidateCount:1}}}},failure:foreignFailure}),null,"foreign-batch history is preserved but cannot authorize targeted follow-up reconstruction");
assert.match(supervisorSource,/targetedSourceRefreshFollowupFailure\(\{job\}\)/,"supervisor uses the bounded restart reconstruction helper");
  assert.match(supervisorSource,/candidateArtifactPath\(candidate\)/,"targeted materialization binds each work order to its candidate artifact file");
  assert.match(supervisorSource,/failWorkOrder\(\{root: this\.root/,"strips-rejected candidates cannot be falsely completed as materialized");
  const artifactFailureJob={...fixtureJob,state:{...fixtureJob.state,terminalRecovery:{reason:"bounded S15 targeted source-refresh artifact follow-up"},terminalRecoveryProgress:{failedStage:"targeted-source-refresh-artifacts"},qualityGapRecovery:{...fixtureJob.state.qualityGapRecovery,targetedSourceRefresh:{status:"completed",resultingBatchHash:batchHash,freshNames:[name],freshCandidateCount:1}}}};
  const artifactFollowup=targetedSourceRefreshFollowupEligibility({root:fixtureRoot,job:artifactFailureJob,failure:{stage:"S14",classification:"nonretryable",message:"history:strips exit: exit 1",batchHash,gapTaxonomy:{videoActionWindowMissing:0,reviewNotCompleted:0}}});
  assert.deepEqual(artifactFollowup?.pairs,[{name,candidateId:"fresh-candidate"}],"targeted refresh follow-up can resume its exact failed artifact materialization boundary");
  assert.deepEqual(targetedSourceRefreshFollowupEligibility({root:fixtureRoot,job:artifactFailureJob,failure:{stage:"S14",classification:"nonretryable",message:"history:strips exit: exit 1",batchHash,gapTaxonomy:{videoActionWindowMissing:0,reviewNotCompleted:0}}}),artifactFollowup,"artifact follow-up eligibility is deterministic for the same durable failure receipt");
  const artifactTerminalJob={...artifactFailureJob,state:{...artifactFailureJob.state,status:"failed-nonretryable",failure:{stage:"S14",classification:"nonretryable",message:"history:strips exit: exit 1",batchHash,recordedAt:"2026-08-20T00:00:00.000Z",gapTaxonomy:{videoActionWindowMissing:0,reviewNotCompleted:0}}}};
  const targetedAuthority={ok:true,commit:"new-targeted-refresh-contract",pinnedAt:Date.parse("2026-08-21T00:00:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};
  const restartFollowupJob={...fixtureJob,state:{...fixtureJob.state,status:"failed-nonretryable",failure:null,failureHistory:[{...failure,message:"targeted source-refresh artifact follow-up is no longer current",batchHash,recordedAt:"2026-08-20T00:00:00.000Z"}],terminalRecovery:{reason:"bounded S15 targeted source-refresh artifact follow-up"},terminalRecoveryProgress:null,qualityGapRecovery:{...fixtureJob.state.qualityGapRecovery,targetedSourceRefresh:{status:"completed",resultingBatchHash:batchHash,freshNames:[name],freshCandidateCount:1}}}};
  assert.equal(terminalRepairEligibility(restartFollowupJob,targetedAuthority,{root:fixtureRoot}).reason,"bounded S15 targeted source-refresh artifact follow-up","restart-shaped terminal eligibility reconstructs the exact current-batch follow-up failure");
  assert.equal(terminalRepairEligibility(artifactTerminalJob,targetedAuthority,{root:fixtureRoot}).reason,"bounded S15 targeted source-refresh artifact follow-up","targeted artifact failure is selected before generic S14 terminal handling");
  const legacyArtifactTerminalJob={...artifactFailureJob,state:{...artifactFailureJob.state,status:"failed-nonretryable",failure:{stage:"S14",classification:"nonretryable",message:"history:strips exit: exit 1",recordedAt:"2026-08-20T00:00:00.000Z",gapTaxonomy:{videoActionWindowMissing:0,reviewNotCompleted:0}}}};
  assert.equal(terminalRepairEligibility(legacyArtifactTerminalJob,targetedAuthority,{root:fixtureRoot}).reason,"bounded S15 targeted source-refresh artifact follow-up","artifact follow-up derives its batch from the immutable refresh receipt when the child failure predates batch propagation");
  fs.rmSync(fixtureRoot, {recursive:true, force:true});
}
{
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "s15-archive-evidence-widening-"));
  const writeFixture = (relative, value) => { const file = path.join(fixtureRoot, relative); fs.mkdirSync(path.dirname(file), {recursive:true}); fs.writeFileSync(file, JSON.stringify(value, null, 2)); };
  const batchHash = "f".repeat(64), episode = "EP742", beatId = "b_archive_evidence";
  const names = ["archive-shot-1", "archive-shot-2", "archive-shot-3", "archive-shot-4"];
  const items = Object.fromEntries(names.map(name => [name, {episode, beatId:name, allocationId:name, mediaType:"image", candidates:[{id:`old:${name}`,provider:"nara"}]}]));
  items["context-shot"] = {episode, beatId:"context-shot", allocationId:"context-shot", mediaType:"image", candidates:[]};
  writeFixture("assets/history/_review/candidates.json", {schemaVersion:2,episode,batchHash,items});
  writeFixture("assets/history/_review/shortlist_gaps.json", {schemaVersion:1,episode,batchHash,gaps:[...names,"context-shot"].map(name=>({name,classification:"semantic_exhausted",reason:"current reviewed pool did not clear the role floor"}))});
  writeFixture("build/config/provider_registry.json", readAt(process.cwd(), "build/config/provider_registry.json"));
  writeFixture("build/media_plan.json", {episode,items:[...names.map(name=>({name,beatId:name,scriptBeatId:beatId,outcome:"selected",mediaType:"image"})),{name:"context-shot",beatId:"context-shot",scriptBeatId:"b_context",outcome:"selected",mediaType:"image"}]});
  writeFixture("scripts/EP742/beats.json", {episode,beats:[
    {id:beatId,narration:"An August nineteen thirty one photograph shows men looking for work at the Hoover Dam site.",visualIntent:"NPS job-seeker photograph and sourced hiring record with names and dates.",anchors:{orgs:["National Park Service"],people:["job seekers"],places:["Hoover Dam"],dates:["1931"],objects:[],actions:["seeking work"]}},
    {id:"b_context",narration:"For the thousands who got hired, the job meant hard labour.",visualIntent:"Show construction labour as mood and process.",anchors:{orgs:[],people:[],places:[],dates:[],objects:[],actions:["construction labour"]}},
  ]});
  const failure = {stage:"S15",classification:"nonretryable",message:"media:review:resolve-gaps-terminal exit: exit 1",recordedAt:"2026-08-20T00:00:00.000Z"};
  const job = {episode,state:{status:"failed-nonretryable",lastProgressStage:"S14",failure,qualityGapRecovery:{batchHash,coverageIncomplete:true,coverageRecovery:{attempts:1,maxAttempts:1,gaps:[...names,"context-shot"]},terminalMissRecovery:{status:"failed"}}}};
  const widening = targetedSourceRefreshEligibility({root:fixtureRoot,job});
  assert.deepEqual(widening?.names,names,"a parked terminal S15 retry widens only exact public-archive evidence allocations");
  assert.equal(widening?.wideningKind,"public-domain-archive-evidence");
  assert.equal(widening?.rows.length,names.length*4,"each widened allocation gets the bounded first archive provider rung");
  assert(widening.rows.every(row=>row.queryPass===6&&row.query.includes("Hoover Dam")&&row.priorCandidateIds.length===1));
  assert.deepEqual([...new Set(widening.rows.map(row=>row.provider))],["nara","loc","wikimedia","internet-archive"]);
  const authority={ok:true,commit:"archive-widening-contract",pinnedAt:Date.parse("2026-08-21T00:00:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test",recoveryCapabilities:["production-recovery"]};
  const repair=terminalRepairEligibility(job,authority,{root:fixtureRoot});
  assert.equal(repair.reason,"bounded S15 targeted source refresh","terminal recovery selects the scoped archive widening before cards");
  assert.equal(repair.targetedSourceRefresh.rows.length,16);
  assert.equal(targetedSourceRefreshEligibility({root:fixtureRoot,job:{...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,targetedSourceRefresh:{status:"completed"}}}}}),null,"the archive-only terminal widening is one-shot");
  fs.rmSync(fixtureRoot,{recursive:true,force:true});
}
// A consumed source-refresh allowance may reopen only the current non-action source gaps under
// the distinct replenishment contract. The action-window row, accepted candidate identities and
// transmission authority remain outside that scope.
{
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "targeted-source-replenishment-"));
  const writeFixture = (relative, value) => { const file = path.join(fixtureRoot, relative); fs.mkdirSync(path.dirname(file), {recursive:true}); fs.writeFileSync(file, JSON.stringify(value, null, 2)); };
  const batchHash = "a".repeat(64);
  const names = ["assignment-one", "semantic-two", "action-three"];
  const items = Object.fromEntries(names.map(name => [name, {
    mediaType: "image", expectedProviders: ["pexels", "pixabay"], mustShow: ["truthful package context"],
    visualIntent: "Show the exact package context without invented branding", intendedUse: "A truthful package context image",
    narrativeContext: "The narrator explains the current product evidence and its source context.",
    candidates: [{id: `${name}:old`, provider: "pexels", downloadUrl: `https://example.invalid/${name}/old.jpg`}],
  }]));
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash, items});
  writeFixture("assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP742", batchHash, gaps: [
    {name: "assignment-one", classification: "review_not_completed", reason: "no final assignment was proven for this allocation"},
    {name: "semantic-two", classification: "review_not_completed", reason: "different media is required for this allocation"},
    {name: "action-three", classification: "video_action_window_missing", reason: "model reported an unusable actionVisibleFrom/actionVisibleUntil window"},
  ]});
  writeFixture("build/config/provider_registry.json", {providers: [{id: "pexels", enabled: true, capabilities: ["image"]}, {id: "pixabay", enabled: true, capabilities: ["image"]}]});
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-22T03:00:00.000Z", engineContract: {commit: "prior-source-engine"}, gapTaxonomy: {videoActionWindowMissing: 1, providerDeferred: 0, reviewNotCompleted: 2}};
  const job = {episode: "EP742", state: {status: "failed-nonretryable", lastProgressStage: "S14", failure, qualityGapRecovery: {
    aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", batchHash, coverageIncomplete: true,
    coverageRecovery: {attempts: 1, maxAttempts: 1, gaps: names},
    targetedSourceRefresh: {status: "completed-no-new-candidates", names, resultingBatchHash: batchHash, freshCandidateCount: 0},
    gaps: names.map(name => ({name, classification: {kind: "provider-coverage-incomplete"}})),
    typedRecovery: {status: "exhausted", sourceReplenishmentAttempts: 0},
  }}};
  const before = fs.readFileSync(path.join(fixtureRoot, "assets/history/_review/candidates.json"), "utf8");
  const scope = targetedSourceReplenishmentEligibility({root: fixtureRoot, job, failure});
  assert.deepEqual(scope?.names, ["assignment-one", "semantic-two"], "replenishment excludes the action-window row");
  assert.equal(scope?.rows.length, 4, "replenishment creates two bounded source lanes per exact non-action gap");
  assert(scope.rows.every(row => row.queryRole === "targeted-source-replenishment" && row.queryPass === 4 && row.priorCandidateIds.length === 1), "replenishment rows carry a distinct role and preserve old candidate ids");
  assert.equal(scope?.requiresTransmissionAuthorization, false, "source replenishment does not grant media transmission");
  assert.equal(fs.readFileSync(path.join(fixtureRoot, "assets/history/_review/candidates.json"), "utf8"), before, "eligibility does not mutate historical candidates");
  const authority = {ok: true, commit: "new-source-replenishment-engine", pinnedAt: Date.parse("2026-08-22T03:05:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  assert.equal(terminalRepairEligibility(job, authority, {root: fixtureRoot}).reason, "bounded S15 targeted source replenishment", "new source replenishment has a distinct production-recovery reason");
  assert.equal(terminalRepairEligibility(job, {...authority, recoveryCapabilities: []}, {root: fixtureRoot}).eligible, false, "build-only authority cannot reopen replenishment");
  assert.equal(terminalRepairEligibility(job, {...authority, commit: "prior-source-engine"}, {root: fixtureRoot}).reason, "targeted source replenishment requires a distinct recovery contract", "the same source engine cannot self-reopen the boundary");
  const artifactFailureJob = {...job, state: {...job.state,
    failure: {stage: "S14", classification: "nonretryable", message: "history:strips exit: exit 1", recordedAt: "2026-08-22T03:10:00.000Z"},
    lastProgressStage: "S14",
    terminalRecovery: {reason: "bounded S15 targeted source replenishment", authorityCommit: "prior-source-engine"},
    terminalRecoveryProgress: {completedStageIds: ["S12", "S13", "S14"], failedStage: "targeted-source-replenishment-artifacts"},
  }};
  const artifactAuthority = {...authority, pinnedAt: Date.parse("2026-08-22T03:15:00.000Z")};
  assert.equal(terminalRepairEligibility(artifactFailureJob, artifactAuthority, {root: fixtureRoot}).reason, "bounded S15 targeted source replenishment artifact retry", "the exact replenishment artifact failure resumes under newer authority");
  assert.equal(terminalRepairEligibility(artifactFailureJob, {...artifactAuthority, pinnedAt: Date.parse("2026-08-22T03:09:00.000Z")}, {root: fixtureRoot}).eligible, false, "replenishment artifact retry rejects older authority");
  assert.equal(terminalRepairEligibility(artifactFailureJob, {...artifactAuthority, commit: "prior-source-engine"}, {root: fixtureRoot}).eligible, false, "replenishment artifact retry cannot repeat under its original authority");
  const consumed = {...job, state: {...job.state, qualityGapRecovery: {...job.state.qualityGapRecovery, typedRecovery: {...job.state.qualityGapRecovery.typedRecovery, sourceReplenishmentAttempts: 1}}}};
  assert.equal(targetedSourceReplenishmentEligibility({root: fixtureRoot, job: consumed, failure}), null, "replenishment is one-shot");
  const completed = {...job, state: {...job.state, qualityGapRecovery: {...job.state.qualityGapRecovery,
    targetedSourceReplenishment: {status: "completed", requestBatchHash: batchHash, resultingBatchHash: batchHash, names: ["assignment-one", "semantic-two"], freshCandidateCount: 2},
  }}};
  assert.equal(targetedSourceReplenishmentEligibility({root: fixtureRoot, job: completed, failure}), null, "completed replenishment lineage cannot reopen the consumed base route");
  const reboundBatch = "c".repeat(64);
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash: reboundBatch, generatedAt: "2026-08-22T03:19:00.000Z", items});
  writeFixture("assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP742", batchHash: reboundBatch, gaps: [
    {name: "assignment-one", classification: "review_not_completed", reason: "no final assignment was proven for this allocation"},
    {name: "semantic-two", classification: "review_not_completed", reason: "different media is required for this allocation"},
  ]});
  const reboundFailure = {...failure, batchHash: reboundBatch, recordedAt: "2026-08-22T03:20:00.000Z", engineContract: {commit: "artifact-retry-engine"}, gapTaxonomy: {videoActionWindowMissing: 0, providerDeferred: 0, reviewNotCompleted: 0}};
  const reboundJob = {...job, state: {...job.state,
    failure: reboundFailure,
    terminalRecovery: {reason: "bounded S15 targeted source replenishment artifact retry", authorityCommit: "artifact-retry-engine", attemptedAt: "2026-08-22T03:15:00.000Z"},
    terminalRecoveryProgress: {completedStageIds: ["S12", "S13", "S14"], completedAt: "2026-08-22T03:15:00.000Z"},
    qualityGapRecovery: {...job.state.qualityGapRecovery, batchHash, targetedSourceRefresh: {status: "completed-no-new-candidates", names: ["assignment-one", "semantic-two"], resultingBatchHash: batchHash}, typedRecovery: {status: "exhausted", sourceReplenishmentAttempts: 0}},
  }};
  const reboundScope = targetedSourceReplenishmentEligibility({root: fixtureRoot, job: reboundJob, failure: reboundFailure});
  assert.deepEqual(reboundScope?.names, ["assignment-one", "semantic-two"], "artifact retry may rebind the exact current batch for replenishment");
  assert.equal(targetedSourceReplenishmentEligibility({root: fixtureRoot, job: {...reboundJob, state: {...reboundJob.state, terminalRecovery: {...reboundJob.state.terminalRecovery, authorityCommit: "other-engine"}}}, failure: reboundFailure}), null, "arbitrary stale quality lineage cannot authorize replenishment");
  const restartReboundJob = {...reboundJob, state: {...reboundJob.state, terminalRecoveryProgress: null}};
  assert.deepEqual(targetedSourceReplenishmentEligibility({root: fixtureRoot, job: restartReboundJob, failure: reboundFailure})?.names, ["assignment-one", "semantic-two"], "cleared progress after the exact retry remains restartable from the durable receipt");
  const claimedReboundJob = {...reboundJob, state: {...reboundJob.state,
    terminalRecovery: {reason: "bounded S15 targeted source replenishment", authorityCommit: "new-source-replenishment-engine", attemptedAt: "2026-08-22T03:20:30.000Z"},
    terminalRecoveryHistory: [{...reboundJob.state.terminalRecovery}],
  }};
  assert.deepEqual(targetedSourceReplenishmentEligibility({root: fixtureRoot, job: claimedReboundJob, failure: reboundFailure})?.names, ["assignment-one", "semantic-two"], "claimed replenishment reads the prior artifact-retry receipt from immutable recovery history");
  const failedClaimJob = {...claimedReboundJob, state: {...claimedReboundJob.state,
    failure: {...reboundFailure, message: "bounded targeted source replenishment is no longer current", recordedAt: "2026-08-22T03:25:00.000Z"},
    failureHistory: [{...reboundFailure, recordedAt: "2026-08-22T03:20:00.000Z"}],
    terminalRecovery: {reason: "bounded S15 targeted source replenishment", authorityCommit: "old-replenishment-engine", attemptedAt: "2026-08-22T03:20:30.000Z", failureRecordedAt: "2026-08-22T03:20:00.000Z"},
  }};
  assert.equal(reconstructTargetedSourceReplenishmentFailure({job: failedClaimJob})?.batchHash, reboundBatch, "failed recovery wrapper reconstructs only the preserved original S15 boundary");
  assert.deepEqual(targetedSourceReplenishmentEligibility({root: fixtureRoot, job: failedClaimJob, failure: reconstructTargetedSourceReplenishmentFailure({job: failedClaimJob})})?.names, ["assignment-one", "semantic-two"], "failed recovery wrapper reopens only the exact bounded source scope");
  const foreignFailedClaimJob = {...failedClaimJob, state: {...failedClaimJob.state, failure: {...failedClaimJob.state.failure, batchHash: "d".repeat(64)}}};
  assert.equal(reconstructTargetedSourceReplenishmentFailure({job: foreignFailedClaimJob}), null, "failed recovery wrapper rejects foreign batches");
  assert.equal(TYPED_MANIFEST_RECOVERY_REASONS.has("bounded S15 targeted source replenishment"), true, "replenishment is wired through the typed recovery manifest boundary");
  fs.rmSync(fixtureRoot, {recursive: true, force: true});
}
// A completed fresh review may leave the same bounded source-coverage set unresolved. The
// continuation contract must reopen only that current set, remain provider-free, and use a
// separate durable record so the first recovery's identity/evidence stay immutable.
{
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "targeted-source-replenishment-continuation-"));
  const writeFixture = (relative, value) => { const file = path.join(fixtureRoot, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 2)); };
  const batchHash = "f".repeat(64), names = ["gap-a", "gap-b", "gap-c", "gap-d", "gap-e", "gap-f"];
  const items = Object.fromEntries(names.map(name => [name, {mediaType: "image", expectedProviders: ["pexels", "pixabay"], mustShow: ["truthful context"], visualIntent: "Show the exact truthful context", intendedUse: "documentary source", narrativeContext: "current evidence", candidates: [{id: `${name}:old`, provider: "pexels"}]}]));
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash, items});
  writeFixture("assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP742", batchHash, gaps: names.map(name => ({name, classification: "semantic_exhausted", reason: `no candidate for ${name} cleared the semantic floors -- this beat needs different media`}))});
  writeFixture("build/config/provider_registry.json", {providers: [{id: "pexels", enabled: true, capabilities: ["image"]}, {id: "pixabay", enabled: true, capabilities: ["image"]}]});
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-22T04:00:00.000Z", engineContract: {commit: "old-review-engine"}, gapTaxonomy: {videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0, reviewNotCompleted: 0}};
  const job = {episode: "EP742", state: {status: "failed-nonretryable", lastProgressStage: "S14", failure, terminalRecovery: {reason: "bounded S15 targeted source review continuation", authorityCommit: "old-review-engine", recoveryContract: "s15-targeted-source-replenishment-v1"}, qualityGapRecovery: {aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", batchHash, coverageIncomplete: true, coverageRecovery: {attempts: 1, maxAttempts: 1, gaps: names}, targetedSourceRefresh: {status: "completed-no-new-candidates", names, freshCandidateCount: 0}, targetedSourceReplenishment: {status: "completed", names, freshCandidateCount: 3}, gaps: names.map(name => ({name, classification: {kind: "provider-coverage-incomplete"}})), typedRecovery: {status: "exhausted"}}}};
  const scope = targetedSourceReplenishmentContinuationEligibility({root: fixtureRoot, job, failure});
  assert.deepEqual(scope?.names, names, "continuation reopens only the six current source-coverage gaps");
  assert.equal(scope?.rows.length, names.length * 2, "continuation creates two bounded source lanes per exact gap");
  assert(scope.rows.every(row => row.queryRole === "targeted-source-replenishment-continuation" && row.queryPass === 4 && row.priorCandidateIds.length === 1), "continuation rows preserve candidate identity and use a distinct query role");
  assert.equal(scope?.requiresTransmissionAuthorization, false, "source continuation does not grant media transmission");
  const authority = {ok: true, commit: "new-source-continuation-engine", pinnedAt: Date.parse("2026-08-22T04:05:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  assert.equal(terminalRepairEligibility(job, authority, {root: fixtureRoot}).reason, "bounded S15 targeted source replenishment continuation", "continuation requires a distinct committed recovery contract");
  const record = createOrResumeTargetedSourceReplenishmentRecovery({root: fixtureRoot, episode: "EP742", scope, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, authorityCommit: authority.commit, authorityPinnedAt: new Date(authority.pinnedAt).toISOString()});
  const recoveryId = record.recoveryId;
  claimTargetedSourceReplenishmentRecovery({root: fixtureRoot, recoveryId, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, claimedAt: "2026-08-22T04:06:00.000Z"});
  assert.equal(readTargetedSourceReplenishmentRecovery(fixtureRoot, TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE).recoveryId, recoveryId, "continuation record resumes with the same identity after claim");
  fs.rmSync(fixtureRoot, {recursive: true, force: true});
}
// A completed source continuation and a current exact fresh-candidate frontier can coexist in
// the same terminal failure. Review continuation must take precedence over the source producer;
// the downstream reviewer still owns stale/foreign/missing-marker fail-closed behavior.
{
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "targeted-source-review-precedence-"));
  const writeFixture = (relative, value) => { const file = path.join(fixtureRoot, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 2)); };
  const batchHash = "9".repeat(64), names = ["fresh-a", "fresh-b", "fresh-c"];
  const candidateIdsByName = Object.fromEntries(names.map(name => [name, Array.from({length: 5}, (_, index) => `${name}:fresh-${index + 1}`)]));
  const items = Object.fromEntries(names.map(name => [name, {
    outcome: "selected", mediaType: "image", expectedProviders: ["pexels", "pixabay"], mustShow: ["current truthful context"],
    visualIntent: "Show the current truthful context", intendedUse: "A current reviewed source", narrativeContext: "The current evidence needs exact fresh candidates.",
    candidates: [{id: `${name}:old`, provider: "pexels"}, ...candidateIdsByName[name].map(id => ({id, provider: "pexels"}))],
  }]));
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash, items});
  writeFixture("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP742", batchHash, candidateVerdicts: {}});
  writeFixture("assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP742", batchHash, gaps: names.map(name => ({name, classification: "semantic_exhausted", reason: "different source media is required"}))});
  writeFixture("build/config/provider_registry.json", {providers: [{id: "pexels", enabled: true, capabilities: ["image"]}, {id: "pixabay", enabled: true, capabilities: ["image"]}]});
  writeFixture("assets/history/_review/typed_frontier_review.json", {schemaVersion: 1, mode: "frontier", episode: "EP742", batchHash, names, candidateIdsByName, reviewScope: "targeted-source-replenishment", hydrateLedger: false});
  writeFixture("assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode: "EP742", batchHash, pairs: names.flatMap(name => candidateIdsByName[name].map(candidateId => ({name, candidateId, reason: "targeted-source-replenishment"}))) });
  const scope = {
    batchHash, fingerprint: "8".repeat(64), names, attempt: 1, maxAttempts: 1,
    recoveryContract: "s15-targeted-source-replenishment-continuation-v1",
    rows: names.flatMap(name => ["pexels", "pixabay"].map(provider => ({name, provider, query: `${name} current source`, queryPass: 4, queryRole: "targeted-source-replenishment-continuation", queryHash: crypto.createHash("sha256").update(`${name}:${provider}`).digest("hex"), priorCandidateIds: [`${name}:old`]}))),
  };
  const recovery = createOrResumeTargetedSourceReplenishmentRecovery({root: fixtureRoot, episode: "EP742", scope, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE});
  updateTargetedSourceReplenishmentRecovery({root: fixtureRoot, recoveryId: recovery.recoveryId, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, patch: {
    currentPhase: "completed",
    completedWork: {sourceQueries: [], candidatePersistence: names.flatMap(name => candidateIdsByName[name].map(candidateId => ({gapId: name, candidateId}))), artifactMaterialization: ["S12", "S13", "S14"]},
    newlyAcquiredCandidateIds: names.flatMap(name => candidateIdsByName[name]),
    terminalResult: {status: "completed", resultingBatchHash: batchHash, freshNames: names, freshCandidateCount: 15},
  }});
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-22T05:00:00.000Z", engineContract: {commit: "prior-review-engine"}, gapTaxonomy: {reviewNotCompleted: 0, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const job = {episode: "EP742", state: {
    status: "failed-nonretryable", lastProgressStage: "S14", failure,
    terminalRecovery: {reason: "bounded S15 targeted source review continuation", authorityCommit: "prior-review-engine", recoveryContract: "s15-targeted-source-replenishment-continuation-v1"},
    qualityGapRecovery: {aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", batchHash, coverageIncomplete: true, coverageRecovery: {attempts: 1, maxAttempts: 1, gaps: names},
      targetedSourceReplenishment: {status: "completed", names, freshCandidateCount: 15}, targetedSourceReplenishmentContinuation: {status: "completed", names, freshCandidateCount: 15},
      gaps: names.map(name => ({name, classification: {kind: "provider-coverage-incomplete"}})), typedRecovery: {status: "exhausted"}},
  }};
  const authority = {ok: true, commit: "new-review-contract", pinnedAt: Date.parse("2026-08-22T04:55:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  const review = targetedSourceReviewContinuationEligibility({root: fixtureRoot, job, failure});
  assert.equal(review?.pairs.length, 15, "current marker and completed continuation expose the exact fifteen fresh candidates");
  const eligibility = terminalRepairEligibility(job, authority, {root: fixtureRoot});
  assert.equal(eligibility.reason, "bounded S15 targeted source review continuation", "current exact fresh-candidate review takes precedence over source replenishment continuation");
  assert.equal(eligibility.targetedSourceReviewContinuation.pairs.length, 15, "terminal review continuation carries only the exact fresh-candidate pairs");
  assert.equal(eligibility.targetedSourceReplenishmentContinuation, undefined, "review precedence does not grant a source-replenishment continuation");
  assert.equal(eligibility.recoveryCapabilities, undefined, "terminal review selection does not mint production-recovery authority");
  assert.equal(terminalRepairEligibility(job, {...authority, reason: "cursor projection precedence repair"}, {root: fixtureRoot}).reason, "bounded S15 targeted source review continuation", "structured production-recovery capability reaches the exact continuation despite cursor/projection wording");
  assert.equal(terminalRepairEligibility(job, {...authority, recoveryCapabilities: []}, {root: fixtureRoot}).eligible, false, "cursor/control-plane authority without production recovery remains closed");
  assert.equal(terminalRepairEligibility(job, {...authority, reason: "ordinary maintenance"}, {root: fixtureRoot}).reason, "bounded S15 targeted source review continuation", "changing audit prose does not change structured recovery semantics");
  assert.equal(terminalRepairEligibility(job, {...authority, authorityClass: "control-plane-repair"}, {root: fixtureRoot}).eligible, false, "explicit control-plane authority remains closed even if a recovery capability is present");
  assert.match(supervisorSource, /args = args\.filter\(value => value !== "--all"\)/, "exact targeted review strips the generic --all fallback");
  assert.match(supervisorSource, /if \(!args\.includes\("--frontier"\)\) args\.push\("--frontier"\)/, "exact targeted review dispatches only the frontier route");
  assert.match(reviewSource, /targeted source replenishment marker is stale or foreign; refusing broad review fallback/, "stale or foreign targeted-source markers remain fail-closed");
  assert.match(reviewSource, /targeted source replenishment marker is malformed; refusing broad review fallback/, "malformed or missing targeted-source marker evidence remains fail-closed");
  assert.match(reviewSource, /current frontier marker has no valid current-batch beats; refusing a broad fallback review/, "a missing or empty exact frontier cannot fall through to generic review");
  fs.rmSync(fixtureRoot, {recursive: true, force: true});
}
// The active review operation is selected from the exact current marker/frontier pair set,
// never from which of two completed receipts happens to be named by terminal state. A current
// batch rebound is valid only when frontier_expansion proves the same persisted pair identity.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "targeted-source-review-operation-resolver-"));
  const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 2)); };
  const currentBatch = "c".repeat(64), initialOriginBatch = "a".repeat(64), continuationOriginBatch = "b".repeat(64);
  const initialNames = ["initial-a", "initial-b", "initial-c"], continuationNames = ["foreign-a", "foreign-b", "foreign-c"];
  const pairsFor = names => names.flatMap(name => Array.from({length: 5}, (_, index) => ({gapId: name, candidateId: `${name}:fresh-${index + 1}`})));
  const initialPairs = pairsFor(initialNames), continuationPairs = pairsFor(continuationNames);
  const allPairs = [...initialPairs, ...continuationPairs];
  write("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash: currentBatch, items: Object.fromEntries([...initialNames, ...continuationNames].map(name => [name, {outcome: "selected", candidates: allPairs.filter(row => row.gapId === name).map(row => ({id: row.candidateId}))}]))});
  const createCompleted = (recoveryFile, originBatch, fingerprint, names, pairs, resultingBatchHash) => {
    const scope = {batchHash: originBatch, fingerprint, names, attempt: 1, maxAttempts: 1, recoveryContract: recoveryFile === TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE ? "s15-targeted-source-replenishment-continuation-v1" : "s15-targeted-source-replenishment-v1", rows: names.map(name => ({name, provider: "pexels", query: `${name} exact source`, queryPass: 4, queryRole: "targeted-source-replenishment", queryHash: crypto.createHash("sha256").update(`${fingerprint}:${name}`).digest("hex")}))};
    const recovery = createOrResumeTargetedSourceReplenishmentRecovery({root, episode: "EP742", scope, recoveryFile});
    return updateTargetedSourceReplenishmentRecovery({root, recoveryId: recovery.recoveryId, recoveryFile, patch: {currentPhase: "completed", completedWork: {sourceQueries: [], candidatePersistence: pairs, artifactMaterialization: ["S12", "S13", "S14"]}, newlyAcquiredCandidateIds: pairs.map(row => row.candidateId), terminalResult: {status: "completed", resultingBatchHash, freshNames: names, freshCandidateCount: pairs.length}}});
  };
  const initial = createCompleted(TARGETED_SOURCE_REPLENISHMENT_RECOVERY_FILE, initialOriginBatch, "1".repeat(64), initialNames, initialPairs, initialOriginBatch);
  const continuation = createCompleted(TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, continuationOriginBatch, "2".repeat(64), continuationNames, continuationPairs, currentBatch);
  const marker = {schemaVersion: 1, mode: "frontier", episode: "EP742", batchHash: currentBatch, names: initialNames, candidateIdsByName: Object.fromEntries(initialNames.map(name => [name, initialPairs.filter(row => row.gapId === name).map(row => row.candidateId)])), reviewScope: "targeted-source-replenishment", hydrateLedger: false};
  const frontier = {schemaVersion: 1, episode: "EP742", batchHash: currentBatch, pairs: initialPairs.map(row => ({name: row.gapId, candidateId: row.candidateId, reason: "targeted-source-replenishment"}))};
  write("assets/history/_review/typed_frontier_review.json", marker);
  write("assets/history/_review/frontier_expansion.json", frontier);
  const operation = resolveActiveTargetedSourceReviewOperation({root, episode: "EP742", currentBatchHash: currentBatch});
  assert.equal(operation?.recoveryId, initial.recoveryId, "exact fifteen-candidate initial receipt wins over a foreign continuation receipt");
  assert.equal(operation?.recoveryFile, TARGETED_SOURCE_REPLENISHMENT_RECOVERY_FILE, "resolver selects the receipt whose persisted pairs match the active frontier");
  assert.equal(operation?.relation, "frontier-rebound", "older receipt is accepted only as an exact current-frontier rebound");
  const typedJob = {jobId: "typed-frontier-job", episode: "EP742", state: {status: "failed-nonretryable", lastProgressStage: "S15", terminalRecovery: {reason: "bounded S15 targeted source replenishment"}, qualityGapRecovery: {typedRecovery: {status: "frontier-materialized", assignmentMaterialization: {requested: 15, preservedCurrentFrontierPairs: 15, readyPairs: initialPairs.map(row => ({name: row.gapId, candidateId: row.candidateId}))}}}}};
  write("production/jobs/typed-frontier-job/job.json", typedJob);
  const typedMarker = {...marker, reviewScope: "typed-frontier"}; delete typedMarker.candidateIdsByName;
  write("assets/history/_review/typed_frontier_review.json", typedMarker);
  fs.rmSync(path.join(root, "assets/history/_review/frontier_expansion.json"), {force: true});
  const durableProjection = resolveActiveTargetedSourceReviewOperation({root, episode: "EP742", currentBatchHash: currentBatch});
  assert.equal(durableProjection?.recoveryId, initial.recoveryId, "post-materialization typed frontier resumes from durable job state after transient frontier consumption");
  write("assets/history/_review/typed_frontier_review.json", marker);
  write("assets/history/_review/frontier_expansion.json", frontier);
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: currentBatch, gapTaxonomy: {reviewNotCompleted: 0, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const job = {episode: "EP742", state: {lastProgressStage: "S14", terminalRecovery: {reason: "bounded S15 targeted source replenishment", authorityCommit: "old-authority"}, qualityGapRecovery: {typedRecovery: {status: "exhausted"}, targetedSourceReplenishment: {status: "completed"}, targetedSourceReplenishmentContinuation: {status: "completed"}}}};
  assert.equal(targetedSourceReviewContinuationEligibility({root, job, failure})?.recoveryId, initial.recoveryId, "review eligibility uses the same canonical active operation");
  const wrappedJob = {episode: "EP742", state: {...job.state, status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: "targeted source replenishment recovery record could not be established", recordedAt: "2026-08-22T16:00:00.000Z"}, failureHistory: [failure]}};
  assert.deepEqual(reconstructTargetedSourceReplenishmentFailure({job: wrappedJob, root}), failure, "engine wrapper reconstructs only the preserved failure for the exact active review operation");
  const staleMarker = {...marker, batchHash: "d".repeat(64)};
  write("assets/history/_review/typed_frontier_review.json", staleMarker);
  assert.equal(resolveActiveTargetedSourceReviewOperation({root, episode: "EP742", currentBatchHash: currentBatch}), null, "stale marker fails closed");
  assert.equal(targetedSourceReviewContinuationEligibility({root, job, failure}), null, "stale marker cannot trigger review continuation or broad fallback");
  write("assets/history/_review/typed_frontier_review.json", marker);
  write("assets/history/_review/frontier_expansion.json", {...frontier, pairs: continuationPairs.map(row => ({name: row.gapId, candidateId: row.candidateId}))});
  assert.equal(resolveActiveTargetedSourceReviewOperation({root, episode: "EP742", currentBatchHash: currentBatch}), null, "mismatched frontier pairs fail closed");
  assert.equal(targetedSourceReviewContinuationEligibility({root, job, failure}), null, "foreign frontier cannot fall back to generic review");
  fs.rmSync(root, {recursive: true, force: true});
}
// A consumed assignment/action pass must not strand an independent, current-batch
// review-not-completed checkpoint frontier. The checkpoint route remains bounded and must
// refuse active action rows, over-consumed counters, or a foreign candidate batch.
{
  const checkpointRoot = fs.mkdtempSync(path.join(os.tmpdir(), "checkpoint-frontier-recovery-"));
  const batchHash = "e".repeat(64);
  const candidateFile = path.join(checkpointRoot, "assets", "history", "_review", "candidates.json");
  fs.mkdirSync(path.dirname(candidateFile), {recursive: true});
  fs.writeFileSync(candidateFile, JSON.stringify({schemaVersion: 1, episode: "EP742", batchHash, items: {}}));
  const failure = {
    stage: "S15",
    classification: "review-resourcing-exhausted",
    message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",
    batchHash,
    recordedAt: "2026-08-21T22:07:21.390Z",
    engineContract: {commit: "prior-review-frontier-engine"},
    gapTaxonomy: {reviewNotCompleted: 189, globalAssignmentConflict: 1, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0},
  };
  const job = {episode: "EP742", state: {
    status: "failed-nonretryable",
    lastProgressStage: "S14",
    failure,
    qualityGapRecovery: {
      aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED",
      gapFile: "assets/history/_review/shortlist_gaps.json",
      batchHash,
      typedQueues: {actionWindow: [], assignmentConflict: [{name: "assignment-residual"}], ambiguousReview: [{name: "review-residual"}]},
      typedRecovery: {status: "exhausted", repairAttempts: 1, frontierOnlyAttempts: 1, ledgerHydrationAttempts: 1, checkpointRebuildAttempts: 0, checkpointMarkerAttempts: 0, checkpointMarkerReplayAttempts: 0, assignmentActionAttempts: 1, actionWindowAttempts: 1},
    },
  }};
  const authority = {ok: true, commit: "current-review-frontier-engine", pinnedAt: Date.parse("2026-08-21T23:00:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  assert.equal(terminalRepairEligibility(job, authority, {root: checkpointRoot}).reason, "bounded S15 checkpoint-rebuild recovery", "independent review checkpoint can continue after a separate assignment/action pass");
  assert.equal(terminalRepairEligibility(job, authority, {root: checkpointRoot}).eligible, true, "current-batch review checkpoint recovery is eligible exactly once");
  assert.equal(terminalRepairEligibility({...job, state: {...job.state, qualityGapRecovery: {...job.state.qualityGapRecovery, typedQueues: {actionWindow: [{name: "active-action"}]}}}}, authority, {root: checkpointRoot}).eligible, false, "active action rows keep checkpoint recovery closed");
  assert.equal(terminalRepairEligibility({...job, state: {...job.state, qualityGapRecovery: {...job.state.qualityGapRecovery, typedRecovery: {...job.state.qualityGapRecovery.typedRecovery, assignmentActionAttempts: 2}}}}, authority, {root: checkpointRoot}).eligible, false, "over-consumed assignment/action lineage keeps checkpoint recovery closed");
  assert.equal(terminalRepairEligibility({...job, state: {...job.state, qualityGapRecovery: {...job.state.qualityGapRecovery, batchHash: "f".repeat(64)}}}, authority, {root: checkpointRoot}).eligible, false, "foreign current batch keeps checkpoint recovery closed");
  fs.rmSync(checkpointRoot, {recursive: true, force: true});
}
{
  const batchHash = "a".repeat(64), candidates = {episode:"EP742",batchHash,items:{beat_a:{outcome:"selected"},beat_b:{outcome:"selected"}}};
  const selections = {batchHash,reviewerRunId:"interrupted-review",items:{},assignmentState:{status:"UNKNOWN"},candidateVerdicts:{beat_a:[{id:"fixture:a"}]}};
  const jobState = {lastProgressStage:"S14",qualityGapRecovery:{completedStageIds:["S12","S13","S14"],completedAt:"2026-08-19T12:00:00.000Z",coverageRecovery:{attempts:1,maxAttempts:1}}};
  const journal = {history:[{runId:"interrupted-review",status:"interrupted"}]};
  const eligible = interruptedReviewReconciliationEligibility({episode:"EP742",jobState,candidates,selections,journal});
  assert.deepEqual(eligible?.names,["beat_b"],"an interrupted current-batch checkpoint activates only allocations without durable verdict rows");
  assert.equal(eligible?.reviewScope,"reconciliation-only","interrupted reconciliation is a dedicated sparse scope, not adaptive widening");
  assert.equal(interruptedReviewReconciliationEligibility({episode:"EP742",jobState,candidates,selections,journal:{history:[{runId:"interrupted-review",status:"completed"}]}}),null,"a completed reviewer cannot be reinterpreted as an interrupted reconciliation");
  assert.equal(interruptedReviewReconciliationEligibility({episode:"EP742",jobState:{...jobState,lastProgressStage:"S15"},candidates,selections,journal}),null,"a non-S14 boundary cannot authorize the interrupted reconciliation bridge");
}

const root=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-supervisor-"));
fs.mkdirSync(path.join(root,".git")); // Sweeper integration requires an explicit repository ownership boundary.
// Outcome-only candidate rebinding preserves the current pool/verdict identity and never opens
// a provider route. Any sourcing-field drift or an under-floor pool remains fail-closed.
{
  const planSha256 = "a".repeat(64), name = "fixture_shot_stock", base = {
    beatId: "fixture_shot", allocationId: "fixture-shot-primary", rung: 2, tier: "stock-api",
    lane: "visual-primary", productionClass: "contextual-proof", sourcingProfile: "contextual-default",
    timelineStartSec: 0, timelineEndSec: 3, fallbackLadder: ["owned-library", "stock-api"],
    excludedTierRationales: {}, fallbackTerminal: null, intendedUse: "A concrete archive context visual supporting the claim.",
    narrativeContext: "At 0-3 seconds the narrator explains a concrete archive claim for this fixture beat.",
    visualIntent: "Show a correctly attributed archive context image with readable framing for the beat.",
    mustShow: ["archive context visual"], mustAvoid: ["unrelated subject"], mediaType: "image",
    actionRequirement: {mode: "none", ownerLayer: "beat", reason: "image has no temporal action window"}, minWidth: null,
    youtubeQueries: [],
  };
  const candidates = Array.from({length: 4}, (_, index) => ({id: `fixture:${index}`, provider: "pixabay", providerId: String(index), mediaType: "image", recordUrl: `https://example.invalid/${index}`, previewUrl: `https://example.invalid/${index}.jpg`}));
  const record = {...base, outcome: "documented-miss", candidates, __sourcingKey: JSON.stringify({candidateRankingVersion: 7, beatId: base.beatId, allocationId: base.allocationId, rung: base.rung, tier: base.tier, lane: base.lane, productionClass: base.productionClass, mediaType: base.mediaType, timelineStartSec: base.timelineStartSec, timelineEndSec: base.timelineEndSec, mustShow: base.mustShow, mustAvoid: base.mustAvoid, narrativeContext: base.narrativeContext, visualIntent: base.visualIntent, fallbackLadder: base.fallbackLadder, outcome: "documented-miss"})};
  const plan = {schemaVersion: 3, episode: "EP742", items: [{name, ...base, outcome: "selected"}]};
  const sheet = {schemaVersion: 2, episode: "EP742", producerAgent: "fixture", producerRunId: "fixture-run", plan: "build/media_plan.json", planSha256, items: {[name]: record}};
  sheet.batchHash = computeBatchHash(sheet);
  const rebound = candidateOutcomeRebindPlan({episode: "EP742", candidates: sheet, plan, expectedPlanSha256: planSha256});
  assert.equal(rebound.eligible, true, "current-plan outcome-only mismatch is eligible for local reconciliation");
  assert.equal(rebound.changed, true, "outcome-only reconciliation produces a new immutable batch binding");
  assert.deepEqual(rebound.names, [name], "only the stale outcome record enters the bounded rebind");
  assert.equal(rebound.candidateIdentitySha256, rebound.reboundCandidateIdentitySha256, "candidate identities and evidence hashes are unchanged");
  assert.equal(rebound.candidates.items[name].outcome, "selected", "the canonical plan outcome is restored");
  const changedPlan = {...plan, items: [{...plan.items[0], mustShow: ["different sourcing requirement"]}]};
  assert.equal(candidateOutcomeRebindPlan({episode: "EP742", candidates: sheet, plan: changedPlan, expectedPlanSha256: planSha256}).eligible, false, "sourcing-field drift refuses an outcome-only rebind");
  const rebindRoot = fs.mkdtempSync(path.join(os.tmpdir(), "s12-identity-preserved-through-s15-")), planFile = path.join(rebindRoot, "build/media_plan.json"), candidateFile = path.join(rebindRoot, "assets/history/_review/candidates.json"), shortlistFile = path.join(rebindRoot, "assets/history/_review/shortlist.json"), identityFile = path.join(rebindRoot, "assets/history/_review/candidate_identity.json");
  fs.mkdirSync(path.dirname(planFile), {recursive: true}); fs.mkdirSync(path.dirname(candidateFile), {recursive: true});
  fs.writeFileSync(planFile, JSON.stringify(plan, null, 2));
  const livePlanSha = crypto.createHash("sha256").update(fs.readFileSync(planFile)).digest("hex"), liveSheet = structuredClone(sheet);
  liveSheet.plan = "build/media_plan.json"; liveSheet.planSha256 = livePlanSha; liveSheet.batchHash = computeBatchHash(liveSheet);
  const frozenIdentity = candidateBatchSemanticBinding(liveSheet), frozenIdentityBytes = `${JSON.stringify(frozenIdentity, null, 2)}\n`;
  fs.writeFileSync(identityFile, frozenIdentityBytes);
  fs.writeFileSync(candidateFile, JSON.stringify(liveSheet, null, 2));
  fs.writeFileSync(shortlistFile, JSON.stringify({schemaVersion: 1, episode: "EP742", producedBy: "author_media_shortlist.mjs", batchHash: liveSheet.batchHash, candidateIdentityBinding: frozenIdentity, items: {[name]: candidates.map(candidate => candidate.id)}}, null, 2));
  const applied = reconcileCandidateOutcomeBinding({root: rebindRoot, episode: "EP742", now: () => "2026-08-20T00:00:00.000Z"});
  assert.equal(applied.ok, true, "S15 outcome reconciliation applies the bounded zero-provider rebind");
  assert.equal(applied.providerQueries, 0, "S15 outcome reconciliation makes no provider calls");
  assert.equal(fs.readFileSync(identityFile, "utf8"), frozenIdentityBytes, "S15 outcome reconciliation leaves S12 semantic evidence bytes unchanged");
  const outcomeReceipt = JSON.parse(fs.readFileSync(path.join(rebindRoot, "assets/history/_review/candidate_outcome_rebind.json"), "utf8"));
  assert.equal(outcomeReceipt.sourceRightsSha256, frozenIdentity.sourceRightsSha256, "the zero-call receipt proves unchanged S12 source and rights identity");
  fs.rmSync(rebindRoot, {recursive: true, force: true});
}
assert.equal(watchDelayFor({status:"progressed"},{nowMs:0}),0,"watcher chains immediately after canonical progress");
assert.equal(watchDelayFor({status:"blocked-infrastructure",nextEligibleAt:"1970-01-01T00:00:05.000Z"},{nowMs:0}),5000,"watcher honors a concrete provider eligibility time");
assert.equal(watchDelayFor({status:"idle"},{nowMs:0}),15000,"idle watcher retains the bounded polling interval");
assert(!WATCH_STOP_STATUSES.includes("idle"),"watcher remains resident across an idle parked boundary");
assert(!WATCH_STOP_STATUSES.includes("blocked-infrastructure"),"watcher remains resident across a provider-blocked boundary");
assert(!WATCH_STOP_STATUSES.includes("repair-required")&&!WATCH_STOP_STATUSES.includes("blocked-engine-defect-repair-pending")&&!WATCH_STOP_STATUSES.includes("failed-nonretryable"),"a repairable or terminal job never kills the unattended watcher");assert.equal(watchDelayFor({status:"blocked-engine-defect-repair-pending"},{nowMs:0}),300000,"parked engine-defect jobs dispatch a repair on the slow watcher check");assert.equal(watchDelayFor({status:"failed-nonretryable"},{nowMs:0}),300000,"terminal-looking jobs are re-checked every five minutes");assert.equal(watchDelayFor({status:"watch-error"},{nowMs:0}),300000,"an unexpected pass exception is retried slowly");
const write=(relative,value="{}")=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value,null,2));};
const creativeAuthor={schemaVersion:1,adapter:"llm-client",implementationAdapter:"llm-client",maxCallsPerEpisode:{"creative-storyboard-intent-draft":1},failClosed:true,cacheByInputHash:true};
write("production/SUPERVISOR_POLICY.json",{schemaVersion:1,productionMode:"codex-only",intakeRoot:"production/inbox",activeRoot:"production/jobs",completedRoot:"production/completed",retryLimit:3,noProgressLimit:2,leaseTimeoutSeconds:30,costPolicy:"build/config/llm_routing.json",reasoning:{tier:"cheap",codexModel:"fixture-cheap-model",allowHeavyEscalation:false},creativeAuthor});
write("build/config/llm_routing.json",{ceilings:{productionCeiling:"cheap"},creativeAuthorRouteAllowlist:["claude-local/claude-opus-5-5"],tasks:{"creative-storyboard-intent-draft":{provider:"claude-local",model:"claude-opus-5-5",maxTokens:4000}}});
fs.mkdirSync(path.join(root,"build","schemas"),{recursive:true});fs.copyFileSync(path.join(process.cwd(),"build","schemas","creative_author_policy.schema.json"),path.join(root,"build","schemas","creative_author_policy.schema.json"));
write("production/EXECUTION_MAP.json",{stages:[]});
write("build/runtime/provider_rate_limit_state.json",{schemaVersion:1,observations:{
  exact:{provider:"gemini",scope:"project-model-endpoint",model:"gemma-4-31b-it",scopeIdHash:"bucket:a",eligibleAt:"2026-08-15T21:06:49.000Z"},
  shared:{provider:"gemini",scope:"project-model-endpoint",model:"gemma-4-31b-it",classification:"shared-scope-rate-limited",eligibleAt:"2026-08-15T21:08:00.000Z"},
  aggregate:{provider:"gemini",scope:"project-model-endpoint",model:"*",classification:"rate-limit-predicted",eligibleAt:"2026-08-15T21:14:00.000Z"},
},reservations:{}});
assert.equal(nextProviderEligibleAt(root,{nowMs:Date.parse("2026-08-15T21:06:46.000Z")}),"2026-08-15T21:14:00.000Z","aggregate provider cooldown outranks an earlier individual key reset");
{
  const markerPath=path.join(root,"assets/history/_review/transport_review_frontier.json");
  fs.mkdirSync(path.dirname(markerPath),{recursive:true});
  fs.writeFileSync(markerPath,JSON.stringify({schemaVersion:1,mode:"transport",episode:"EP742",batchHash:"batch-transport",deferClass:"network-transport",names:["beat_transport"],generatedAt:"2026-08-15T21:06:46.000Z"}));
  const deferEvidence=mediaReviewDeferEvidence(root,{episode:"EP742",batchHash:"batch-transport"});
  assert.equal(deferEvidence?.deferClass,"network-transport","S15 transport frontier preserves the shared network classification through the supervisor boundary");
  assert.equal(deferEvidence?.frontierSha256,crypto.createHash("sha256").update(fs.readFileSync(markerPath)).digest("hex"),"S15 defer evidence binds the exact frontier bytes that will be retried");
  assert.equal(mediaReviewDeferEvidence(root,{episode:"EP999",batchHash:"batch-transport"}),null,"foreign-episode transport evidence cannot classify another job");
  assert.equal(mediaReviewDeferEvidence(root,{episode:"EP742",batchHash:"other-batch"}),null,"stale-batch transport evidence cannot classify the current job");
  fs.rmSync(markerPath,{force:true});
}
{
  const recoveryRoot=fs.mkdtempSync(path.join(os.tmpdir(),"transport-frontier-recovery-")), now="2026-08-18T20:00:00.000Z", batchHash="a".repeat(64);
  const writeJsonAt=(relative,value)=>{const file=path.join(recoveryRoot,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value));};
  writeJsonAt("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash,items:{beat_transport:{outcome:"selected"}}});
  writeJsonAt("build/analytics/media_review_metrics.jsonl",JSON.stringify({schemaVersion:1,at:now,episode:"EP742",stageRunId:"review-run",status:"exit-75",batchHash,providerRequestAttempts:2,successfulProviderRequests:0,transportFailures:2,rateLimitedAttempts:0,failedAllocationNames:["beat_transport"]})+"\n");
  const restored=restoreMediaReviewTransportFrontier(recoveryRoot,{episode:"EP742",deferredAt:now,nowMs:Date.parse(now)+1000});
  assert.equal(restored?.deferClass,"network-transport","same-batch zero-success transport telemetry restores its sparse frontier");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(recoveryRoot,"assets/history/_review/transport_review_frontier.json"),"utf8")).names,["beat_transport"],"restored frontier contains only named failed allocations");
  fs.rmSync(recoveryRoot,{recursive:true,force:true});
}
// A mixed S15 result must reconstruct only the current typed residual pairs when the prior
// provider-coverage projection has no transport marker. Provider-coverage rows stay excluded,
// and an all-transport exit-75 record remains on the dedicated fail-closed path.
{
  const recoveryRoot=fs.mkdtempSync(path.join(os.tmpdir(),"durable-s15-frontier-recovery-")), batchHash="b".repeat(64), gapFile="assets/history/_review/shortlist_gaps.json";
  const put=(relative,value)=>{const file=path.join(recoveryRoot,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value));};
  const assignment="beat_assignment", semantic="beat_semantic", provider="beat_provider";
  const candidate=(id)=>({id,mediaType:"image",relevanceScore:50});
  put("build/episode_cursor.json",{episode:"EP742",stage:{id:"S15",status:"FAILED_RETRYABLE",nextStageId:"S16"},recovery:{lastValidCompleted:{id:"S14"},episodeEvidenceValid:true,engineGateReady:true}});
  put("build/stage_journal.json",{active:{},history:[]});
  put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash,items:{
    [assignment]:{outcome:"selected",mediaType:"image",candidates:[candidate("fixture:current"),candidate("fixture:assignment-extra")]},
    [semantic]:{outcome:"selected",mediaType:"image",candidates:[candidate("fixture:semantic"),candidate("fixture:semantic-extra")],visualIntent:"specific subject"},
    [provider]:{outcome:"selected",mediaType:"image",candidates:[candidate("fixture:provider")]},
  }});
  put("assets/history/_review/shortlist.json",{batchHash,items:{[assignment]:["fixture:current"],[semantic]:["fixture:semantic"],[provider]:["fixture:provider"]}});
  put("assets/history/_review/selections.json",{batchHash,assignmentState:{status:"INCOMPLETE",unresolved:[assignment,semantic,provider]},candidateVerdicts:{}});
  put(gapFile,{episode:"EP742",batchHash,gaps:[]});
  put("build/analytics/media_review_metrics.jsonl",JSON.stringify({schemaVersion:1,at:"2026-08-20T20:15:47.904Z",episode:"EP742",stageRunId:"mixed-review",status:"exit-1",batchHash,providerRequestAttempts:2,successfulProviderRequests:2,transportFailures:0,rateLimitedAttempts:0}));
  const job={episode:"EP742",state:{status:"repair-required",lastProgressStage:"S14",failure:{stage:"S15",classification:"blocked-recovery-evidence",message:"provider-coverage defer has no reconstructable current-batch transport frontier"},terminalRecovery:{reason:"bounded S15 provider-coverage defer",authorityCommit:"old-authority",failureFingerprint:"failure-proof"},qualityGapRecovery:{exhausted:true,coverageIncomplete:true,batchHash,gapFile,gaps:[
    {name:assignment,source:"review-quality",reason:"no final assignment",classification:{kind:"assignment-or-reuse"}},
    {name:semantic,source:"review-quality",reason:"semantic floor remains",classification:{kind:"semantic-gap"}},
    {name:provider,source:"review-quality",reason:"provider/query failed",classification:{kind:"provider-coverage-incomplete"}},
  ]}}};
  const eligible=durableS15FrontierRecoveryEligibility({root:recoveryRoot,job,authorityCommit:"new-authority",nowMs:Date.parse("2026-08-20T20:16:00.000Z")});
  assert.equal(eligible.eligible,true,"mixed reviewer telemetry reconstructs a durable current-batch S15 frontier");
  assert.deepEqual(eligible.names,[assignment,semantic],"only unresolved assignment/semantic pairs enter the reconstructed frontier");
  assert.deepEqual(eligible.excludedProviderCoverageNames,[provider],"source-coverage residuals remain outside S15 review reconstruction");
  assert.equal(eligible.requests.assignmentPairs.length,1,"assignment reconstruction remains one bounded pair");
  assert.equal(eligible.requests.semanticPairs.length,1,"semantic reconstruction remains one bounded pair");
  assert.equal(durableS15FrontierRecoveryEligibility({root:recoveryRoot,job,authorityCommit:"old-authority"}).eligible,false,"the same recovery authority cannot replay the frontier");
  put("build/analytics/media_review_metrics.jsonl",JSON.stringify({schemaVersion:1,at:"2026-08-20T20:15:47.904Z",episode:"EP742",stageRunId:"transport-only",status:"exit-75",batchHash,providerRequestAttempts:2,successfulProviderRequests:0,transportFailures:2,rateLimitedAttempts:0}));
  assert.equal(durableS15FrontierRecoveryEligibility({root:recoveryRoot,job,authorityCommit:"new-authority"}).eligible,false,"all-transport telemetry cannot bypass the transport frontier path");
  put("build/analytics/media_review_metrics.jsonl",JSON.stringify({schemaVersion:1,at:"2026-08-20T20:15:47.904Z",episode:"EP742",stageRunId:"mixed-review",status:"exit-1",batchHash,providerRequestAttempts:2,successfulProviderRequests:2,transportFailures:0,rateLimitedAttempts:0}));
  put("build/stage_journal.json",{active:{later:{episode:"EP742",stage:"S16",status:"running"}},history:[]});
  assert.equal(durableS15FrontierRecoveryEligibility({root:recoveryRoot,job,authorityCommit:"new-authority"}).eligible,false,"later-stage active evidence blocks frontier reconstruction");
  fs.rmSync(recoveryRoot,{recursive:true,force:true});
}
{
  const now = Date.parse("2026-08-15T21:06:46.000Z"), state = { deferredWorker: { status: "deferred-rate-limit", provider: null, nextEligibleAt: "2026-09-17T09:16:01.942Z" } };
  assert.equal(staleUnknownProviderDefer(root, state, now), false, "an active aggregate breaker preserves a long provider-less defer");
  const boundedRoot = fs.mkdtempSync(path.join(os.tmpdir(), "provider-defer-recovery-"));
  fs.mkdirSync(path.join(boundedRoot, "build/runtime"), { recursive: true });
  fs.writeFileSync(path.join(boundedRoot, "build/runtime/provider_rate_limit_state.json"), JSON.stringify({ schemaVersion: 1, observations: { "fixture-other": { provider: "fixture-other", model: "fixture-model", eligibleAt: "2026-09-17T09:16:01.942Z" } }, reservations: {} }));
  assert.equal(staleUnknownProviderDefer(boundedRoot, state, now), true, "a provider-less date from an unrelated model is cleared when no aggregate breaker exists");
  fs.rmSync(boundedRoot, { recursive: true, force: true });
}
{
  const unrelatedRoot=fs.mkdtempSync(path.join(os.tmpdir(),"provider-fallback-"));
  const unrelatedState=path.join(unrelatedRoot,"build/runtime/provider_rate_limit_state.json");
  fs.mkdirSync(path.dirname(unrelatedState),{recursive:true});
  fs.writeFileSync(unrelatedState,JSON.stringify({schemaVersion:1,observations:{futureOther:{provider:"fixture-other",scope:"project-model-endpoint",model:"fixture-model",classification:"quota-window-exhausted",eligibleAt:"2026-09-17T09:16:01.942Z"}},reservations:{}}));
  assert.equal(nextProviderEligibleAt(unrelatedRoot,{nowMs:Date.parse("2026-08-15T21:06:46.000Z")}),"2026-08-15T21:07:46.000Z","unknown-provider defer must ignore unrelated per-model cooldowns and remain bounded");
  assert.equal(nextProviderEligibleAt(unrelatedRoot,{nowMs:Date.parse("2026-08-15T21:06:46.000Z"),providerlessAttempt:3}),"2026-08-15T21:10:46.000Z","repeated providerless preflight failures back off exponentially instead of probing the full suite every minute");
  fs.rmSync(unrelatedRoot,{recursive:true,force:true});
}
{
  const recoveryRoot=fs.mkdtempSync(path.join(os.tmpdir(),"materialization-recovery-")), requestPath="assets/history/_review/frontier_expansion.json", stage={persistentSupervisor:{materializationRecovery:{stageId:"S14",requestFile:requestPath}}}, candidateId="library:fixture-source", batchHash="batch-fixture";
  const put=(relative,value)=>{const file=path.join(recoveryRoot,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value));};
  put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash,items:{beat_one:{candidates:[{id:candidateId}]}}});
  put(requestPath,{schemaVersion:1,episode:"EP742",batchHash,pairs:[{name:"beat_one",candidateId}]});
  const currentSha=crypto.createHash("sha256").update(fs.readFileSync(path.join(recoveryRoot,requestPath))).digest("hex");
  assert.equal(materializationRecoveryEligibility({root:recoveryRoot,episode:"EP742",stage,beforeSha256:"old"})?.stageId,"S14","a newly written current frontier request selects only the declared S14 recovery stage");
  assert.equal(materializationRecoveryEligibility({root:recoveryRoot,episode:"EP742",stage,beforeSha256:"old",alreadyRecovered:{batchHash,attempts:1,completedAt:new Date().toISOString()}}),null,"a completed current-batch frontier bridge is one-shot and cannot create a second S15/S14 loop");
  assert.equal(materializationRecoveryEligibility({root:recoveryRoot,episode:"EP742",stage,beforeSha256:currentSha}),null,"an unchanged frontier request cannot retrigger materialization after an unrelated S15 failure");
  put(requestPath,{schemaVersion:1,episode:"EP999",batchHash,pairs:[{name:"beat_one",candidateId}]});
  assert.equal(materializationRecoveryEligibility({root:recoveryRoot,episode:"EP742",stage,beforeSha256:currentSha}),null,"a foreign-episode request is inert");
  fs.rmSync(recoveryRoot,{recursive:true,force:true});
}
// A current S15 attempt may publish and materialize a new exact frontier after an older S14
// receipt was consumed. Reconcile only that changed request and reject reviewed or missing
// candidates; the historical failure and accepted verdict graph remain untouched.
{
  const r = fs.mkdtempSync(path.join(os.tmpdir(), "post-frontier-materialization-"));
  const batchHash = "e".repeat(64), name = "frontier-beat", candidateId = "pixabay:frontier";
  const artifactRel = "assets/history/_review/previews/frontier-beat_pixabay_frontier.jpg";
  const put = (relative, value) => { const file = path.join(r, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2)); };
  put(artifactRel, "fixture-artifact");
  const artifactSha = sha256File(r, artifactRel);
  put("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash, items: {
    [name]: {outcome: "selected", candidates: [{id: candidateId, mediaType: "image", localPreview: artifactRel, reviewEvidence: {batchHash, candidateId, artifactSha256: artifactSha}}]},
  }});
  put("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP742", batchHash, candidateVerdicts: {}});
  put("assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode: "EP742", batchHash, requestedAt: "2026-08-22T04:47:14.000Z", pairs: [{name, candidateId}]});
  const failure = {classification: "review-resourcing-exhausted", stage: "S15", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, recordedAt: "2026-08-22T04:47:14.900Z", engineContract: {commit: "old-engine"}, gapTaxonomy: {providerCoverageIncomplete: 0, providerDeferred: 0, reviewNotCompleted: 1}};
  const job = {episode: "EP742", state: {
    status: "failed-nonretryable", lastProgressStage: "S14", failure,
    terminalRecovery: {reason: "bounded S15 source-refresh gap projection repair", authorityCommit: "old-engine", attemptedAt: "2026-08-22T04:23:04.000Z"},
    materializationRecovery: {stage: "S14", batchHash, requestSha256: "old-request", completedAt: "2026-08-22T04:00:00.000Z", reviewPending: true},
    qualityGapRecovery: {aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", terminalMissRecovery: {status: "pending"}, typedRecovery: {status: "exhausted"}},
  }};
  const authority = {ok: true, commit: "new-engine", pinnedAt: Date.parse("2026-08-22T05:00:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  const scope = postFrontierMaterializationEligibility({root: r, job, failure});
  assert.equal(scope?.pairs.length, 1, "current post-frontier scope accepts only the exact materialized pair");
  assert.equal(scope?.recoveryContract, S15_PROVIDER_FRONTIER_CONTINUATION_CONTRACT, "post-frontier scope is bound to the explicit provider-frontier recovery contract");
  assert.equal(scope?.requiresTransmissionAuthorization, true, "post-frontier recovery never grants transmission authority");
  const eligibility = terminalRepairEligibility(job, authority, {root: r});
  assert.equal(eligibility.reason, "bounded S15 post-frontier materialization continuation", "post-frontier materialization receives a distinct bounded recovery reason");
  assert.equal(eligibility.recoveryContract, S15_PROVIDER_FRONTIER_CONTINUATION_CONTRACT, "terminal eligibility carries the explicit recovery contract");
  const reviewed = {...job, state: {...job.state, failure: {...failure}, terminalRecovery: {...job.state.terminalRecovery}, qualityGapRecovery: {...job.state.qualityGapRecovery}}};
  put("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP742", batchHash, candidateVerdicts: {[name]: [{id: candidateId}]} });
  assert.equal(postFrontierMaterializationEligibility({root: r, job: reviewed, failure}), null, "already-reviewed frontier pairs cannot be replayed");
  fs.rmSync(r, {recursive: true, force: true});
}
// Any current unresolved role, including a row held before semantic review, requests one bounded
// S12->S13->S14 widening cycle. Foreign, stale, unchanged, and completed hints remain inert.
{
  const recoveryRoot=fs.mkdtempSync(path.join(os.tmpdir(),"quality-gap-recovery-")), gapPath="assets/history/_review/shortlist_gaps.json", stage={persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath}}}, batchHash="batch-quality", candidates={schemaVersion:2,episode:"EP742",batchHash,items:{beat_one:{candidates:[{id:"library:fixture-source",reviewEvidence:{batchHash,candidateId:"library:fixture-source",artifactSha256:"a".repeat(64)}}]}}};
  const put=(relative,value)=>{const file=path.join(recoveryRoot,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value));};
  put("assets/history/_review/candidates.json",candidates);
  put(gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic floor"}]});
  const currentSha=sha256File(recoveryRoot,gapPath);
  const eligible=qualityGapRecoveryEligibility({root:recoveryRoot,episode:"EP742",stage,beforeSha256:"old"});
  assert.deepEqual(eligible.stageIds,["S12","S13","S14"],"current quality gaps select the exact bounded widening route");
  assert.equal(eligible.cycleCount,1,"the first quality widening cycle records an episode-level count");
  assert.equal(eligible.gaps.length,1,"quality-gap recovery keeps only current review-quality names");
  assert.equal(eligible.gapCount,1,"quality-gap recovery records the current unresolved frontier size");
  assert.deepEqual(eligible.minResolvedGapsPerPass,2,"quality-gap recovery carries the minimum meaningful reduction threshold");
  put(gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic floor"}]});
  put("assets/history/_review/candidates.json",{...candidates,items:{beat_one:{candidates:[{id:"library:unreviewed",reviewSkipped:{reason:"not-reviewed"}}]}}});
  const held=qualityGapRecoveryEligibility({root:recoveryRoot,episode:"EP742",stage,beforeSha256:"old"});
  assert.equal(held.gaps.length,1,"a held row with no review verdict continues through the bounded widening route");
  assert.equal(held.gaps[0].name,"beat_one");
  put("assets/history/_review/candidates.json",candidates);
  put(gapPath,{episode:"EP742",batchHash:"batch-quality-next",gaps:[{name:"beat_one",source:"review-quality",reason:"semantic floor"}]});
  put("assets/history/_review/candidates.json",{...candidates,batchHash:"batch-quality-next",items:{beat_one:{candidates:[{id:"library:fixture-source",reviewEvidence:{batchHash:"batch-quality-next",candidateId:"library:fixture-source",artifactSha256:"a".repeat(64)}}]}}});
  const measured=qualityGapRecoveryEligibility({root:recoveryRoot,episode:"EP742",stage,beforeSha256:"old",alreadyRecovered:{batchHash,cycleCount:1,gapCount:1,completedStageIds:["S12","S13","S14"]}});
  assert.equal(measured.previousYield.resolved,0,"quality-gap recovery measures a zero-yield widening cycle");
  assert.equal(measured.previousYield.lowYield,true,"a zero-reduction widening cycle is low yield");
  assert.equal(measured.noYieldCycles,1,"quality-gap recovery counts no-yield cycles for bounded exhaustion reporting");
  put(gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic floor"}]});
  put("assets/history/_review/candidates.json",candidates);
  assert.equal(qualityGapRecoveryEligibility({root:recoveryRoot,episode:"EP742",stage,beforeSha256:currentSha}),null,"unchanged quality gaps cannot retrigger a widening cycle");
  assert.equal(qualityGapRecoveryEligibility({root:recoveryRoot,episode:"EP742",stage,beforeSha256:"old",alreadyRecovered:{batchHash,completedStageIds:["S12","S13","S14"]}}),null,"a completed candidate batch receives at most one widening cycle");
  put(gapPath,{episode:"EP999",batchHash,gaps:[{name:"beat_one",source:"review-quality"}]});
  assert.equal(qualityGapRecoveryEligibility({root:recoveryRoot,episode:"EP742",stage,beforeSha256:"old"}),null,"foreign quality gaps are inert");
  put(gapPath,{episode:"EP742",batchHash:"batch-quality-next",gaps:[{name:"beat_one",source:"review-quality",reason:"still infeasible"}]});
  put("assets/history/_review/candidates.json",{...candidates,batchHash:"batch-quality-next",items:{beat_one:{candidates:[{id:"library:fixture-source",reviewEvidence:{batchHash:"batch-quality-next",candidateId:"library:fixture-source",artifactSha256:"a".repeat(64)}}]}}});
  const exhausted=qualityGapRecoveryEligibility({root:recoveryRoot,episode:"EP742",stage,beforeSha256:"old",alreadyRecovered:{batchHash:"previous-batch",cycleCount:2,completedStageIds:["S12","S13","S14"]}});
  assert.equal(exhausted.exhausted,true,"a new batch after the episode widening budget is exhausted cannot start another provider-search loop");
  assert.equal(exhausted.maxEpisodeWideningCycles,1,"fixture map defaults to a one-cycle budget when no override is declared");
  fs.rmSync(recoveryRoot,{recursive:true,force:true});
}
// An exact current S15 review frontier bound must go to terminal resolution immediately; stale,
// foreign, and transport-only evidence cannot authorize the semantic terminal ladder.
{
  const r=fs.mkdtempSync(path.join(os.tmpdir(),"quality-gap-frontier-exhausted-")),gapPath="assets/history/_review/shortlist_gaps.json",batchHash="batch-frontier-exhausted",stage={persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath}}};
  const put=(relative,value)=>{const file=path.join(r,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value));};
  put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash,items:{beat_one:{candidates:[{id:"candidate-one"}]}}});
  const frontier={schemaVersion:1,batchHash,status:"REVIEW_FRONTIER_BOUNDS_EXHAUSTED",runId:"current-review-run",rounds:3,judgments:24};
  put(gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph infeasible"}],reviewFrontier:frontier});
  const exhausted=qualityGapRecoveryEligibility({root:r,episode:"EP742",stage,beforeSha256:"before"});
  assert.equal(exhausted.exhausted,true,"the current exact-batch bounds-exhausted frontier enters terminal ladder recovery in the same pass");
  assert.equal(exhausted.exhaustion.reason,"review-frontier-bounds-exhausted");
  assert.equal(exhausted.exhaustion.runId,"current-review-run");
  put(gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph infeasible"}],reviewFrontier:{...frontier,batchHash:"foreign-batch"}});
  assert.notEqual(qualityGapRecoveryEligibility({root:r,episode:"EP742",stage,beforeSha256:"before"})?.exhausted,true,"a frontier marker for another batch cannot short-circuit widening");
  put(gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph infeasible"}],reviewFrontier:{...frontier,runId:""}});
  assert.notEqual(qualityGapRecoveryEligibility({root:r,episode:"EP742",stage,beforeSha256:"before"})?.exhausted,true,"an unbound frontier run cannot authorize terminal recovery");
  put(gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",classification:"provider-deferred",reason:"rate limited"}],reviewFrontier:frontier});
  assert.equal(qualityGapRecoveryEligibility({root:r,episode:"EP742",stage,beforeSha256:"before"}),null,"provider-deferred-only gaps stay resumable and are not terminalized");
  fs.rmSync(r,{recursive:true,force:true});
}
// A terminalized S15 workflow order must be superseded from the durable review marker.
// These causes are distinct from generic stage retries and preserve the exact bounded
// transport/quality frontier across a supervisor restart.
{
  const qualityCause = workflowRetryCauseForStage({episode:"EP742",state:{status:"claimed",qualityGapRecovery:{batchHash:"b".repeat(64),cycleCount:1,completedStageIds:["S12","S13","S14"],completedAt:"2026-09-29T08:00:00.000Z"}}},{id:"S15"});
  assert.equal(qualityCause.kind,"s15-quality-gap-recovery","completed S12-S14 quality recovery mints a fresh S15 workflow generation");
  assert.match(qualityCause.id,/^[a-f0-9]{64}$/,"quality recovery cause is hash-bound");
  const transportCause = workflowRetryCauseForStage({episode:"EP742",state:{status:"claimed",deferredWorker:{status:"deferred-rate-limit",transportBatchHash:"c".repeat(64),frontierSha256:"d".repeat(64),transportRetryNames:["beat_one"],recordedAt:"2026-09-29T08:01:00.000Z"}}},{id:"S15"});
  assert.equal(transportCause.kind,"s15-transport-frontier","transport defer mints a fresh S15 workflow generation");
  assert.equal(transportCause.details.batchHash,"c".repeat(64),"transport continuation remains bound to its batch");
}
// Cumulative yield controller: a one-gap shrink backed only by cached rows or failed transports
// is not productive; a successful fresh provider judgment is productive even before the graph fully
// converges. This keeps repeated 28->27->24->22-style passes bounded without rejecting real progress.
assert.equal(assessReviewRecoveryYield({beforeGapCount:28,afterGapCount:27,reviewYield:{newJudgements:48,ledgerHits:48,providerCalls:0,successfulProviderRequests:0}}).lowYield,true,"cached one-gap shrink is low yield");
assert.equal(assessReviewRecoveryYield({beforeGapCount:28,afterGapCount:27,reviewYield:{newJudgements:8,ledgerHits:0,providerCalls:2,successfulProviderRequests:2}}).productive,true,"fresh successful semantic coverage is productive");
assert.equal(assessReviewRecoveryYield({beforeGapCount:28,afterGapCount:26,reviewYield:{newJudgements:48,ledgerHits:40,providerCalls:0,successfulProviderRequests:0}}).productive,true,"meaningful gap reduction is productive without a provider call");
{
  const taxonomy = summarizeReviewGapTaxonomy([
    {name:"img", classification:{kind:"illustrative-terminal"}, reason:"generic context"},
    {name:"v", classification:{kind:"semantic-gap"}, reason:"actionVisibleFrom/actionVisibleUntil unusable"},
    {name:"a", classification:"global_assignment_conflict", reason:"reuse conflict"},
    {name:"p", classification:{kind:"provider-coverage-incomplete"}, reason:"missing provider attempt"},
  ], {img:{mediaType:"image"}, v:{mediaType:"video"}, a:{mediaType:"image"}, p:{mediaType:"image"}});
  assert.deepEqual(taxonomy, {
    total:4, illustrativeImageTerminal:1, factualImageSourceRequired:0,
    videoActionWindowMissing:1, globalAssignmentConflict:1,
    providerCoverageIncomplete:1, providerDeferred:0, rightsOrTechnicalFailure:0,
    evidenceRequired:0, reviewNotCompleted:0, semantic:0,
    rawKinds:{"illustrative-terminal":1,"semantic-gap":1,"global_assignment_conflict":1,"provider-coverage-incomplete":1},
  }, "review tail is reduced to typed recovery queues");
  assert.equal(normalizeReviewGapReason({rawReason:"review_not_completed", reason:"model response was malformed", record:{mediaType:"video"}}), "REVIEW_NOT_COMPLETED", "ambiguous review_not_completed is not silently treated as an action-window gap");
  assert.equal(normalizeReviewGapReason({rawReason:"review_not_completed", reason:"model reported an unusable actionVisibleFrom/actionVisibleUntil window", record:{mediaType:"video"}}), "ACTION_WINDOW_MISSING", "review_not_completed plus durable action-window evidence becomes an action-window queue");
  const queues = buildTypedReviewGapQueues([
    {name:"assignment", classification:"global_assignment_conflict", reason:"reuse conflict"},
    {name:"action", classification:"review_not_completed", reason:"unusable actionVisibleFrom/actionVisibleUntil window"},
    {name:"ambiguous", classification:"review_not_completed", reason:"malformed response"},
  ], {assignment:{mediaType:"image",candidates:[]}, action:{mediaType:"video",candidates:[]}, ambiguous:{mediaType:"video",candidates:[]}});
  assert.deepEqual(Object.fromEntries(Object.entries(queues).map(([key, rows]) => [key, rows.map(row => row.name)])), {
    assignmentConflict:["assignment"], actionWindow:["action"], illustrativeImageTerminal:[], providerCoverage:[], providerDeferred:[], evidenceRequired:[], rightsOrTechnical:[], semantic:[], ambiguousReview:["ambiguous"],
  }, "typed residual recovery queues remain sparse and preserve ambiguous review rows");
  const requests=buildTypedReviewRecoveryRequests({queues, candidateItems:{assignment:{mediaType:"image",candidates:[{id:"shortlisted",mediaType:"image",relevanceScore:1},{id:"fresh",mediaType:"image",relevanceScore:2,reviewEvidence:{artifactSha256:"a"}},{id:"other",mediaType:"image",relevanceScore:99}]}}, shortlistItems:{assignment:["shortlisted"],action:["action-candidate"]}});
  assert.deepEqual(requests.assignmentPairs,[{name:"assignment",candidateId:"fresh",reason:"typed-global-assignment-conflict",relevance:2}],"assignment recovery requests one best unshortlisted candidate with existing evidence first");
  assert.deepEqual(requests.actionRows,[{name:"action",candidateIds:["action-candidate"],reason:"unusable actionVisibleFrom/actionVisibleUntil window"}],"action recovery preserves already materialized shortlist candidates");
  const sharedHash="b".repeat(64), bindingQueues={assignmentConflict:["beat-a","beat-b","beat-c"].map(name=>({name,reason:"partial assignment symptom"}))};
  const bindingItems=Object.fromEntries(["beat-a","beat-b","beat-c"].map((name,index)=>[name,{mediaType:"image",candidates:[{id:`shared-${index}`,mediaType:"image",relevanceScore:10},{id:`fresh-${index}`,mediaType:"image",relevanceScore:9}]}]));
  const bindingVerdicts=Object.fromEntries(["beat-a","beat-b","beat-c"].map((name,index)=>[name,[{id:`shared-${index}`,contentHash:sharedHash,weighted:90,passesFloor:true}]]));
  const bindingRequests=buildTypedReviewRecoveryRequests({queues:bindingQueues,candidateItems:bindingItems,shortlistItems:{"beat-a":["shared-0"],"beat-b":["shared-1"],"beat-c":["shared-2"]},candidateVerdicts:bindingVerdicts,includeSemantic:false});
  assert.deepEqual(bindingRequests.assignmentPairs,[{name:"beat-b",candidateId:"fresh-1",reason:"typed-global-assignment-conflict",relevance:9}],"assignment recovery expands only the exact solver binding beat, not every provisional unresolved symptom");
  const semanticExpansion=buildTypedReviewRecoveryRequests({
    queues:{semantic:[
      {name:"ledger-miss",reason:"no current ledger verdict for provider:exact"},
      {name:"semantic-gap",reason:"no candidate cleared the semantic floors"},
    ]},
    candidateItems:{
      "ledger-miss":{mediaType:"image",candidates:[
        {id:"provider:exact",mediaType:"image",relevanceScore:1,reviewEvidence:{artifactSha256:"exact"}},
        {id:"provider:other",mediaType:"image",relevanceScore:99,reviewEvidence:{artifactSha256:"other"}},
      ]},
      "semantic-gap":{mediaType:"image",candidates:[
        {id:"already-judged",mediaType:"image",relevanceScore:100},
        {id:"unreviewed-materialized",mediaType:"image",relevanceScore:2,reviewEvidence:{artifactSha256:"fresh"}},
      ]},
    },
    shortlistItems:{"ledger-miss":["provider:exact"],"semantic-gap":["already-judged"]},
    candidateVerdicts:{"ledger-miss":[],"semantic-gap":[{id:"already-judged"}]},
  });
  assert.deepEqual(semanticExpansion.semanticPairs,[
    {name:"ledger-miss",candidateId:"provider:exact",reason:"typed-semantic-ledger-miss",relevance:1},
    {name:"semantic-gap",candidateId:"unreviewed-materialized",reason:"typed-semantic-gap",relevance:2},
  ],"semantic recovery activates one exact ledger miss or one unreviewed current-batch candidate per gap");
  const ledgerMissOnly=buildTypedReviewRecoveryRequests({
    ledgerMissOnly:true,
    queues:{assignmentConflict:[{name:"assignment",reason:"reuse conflict"}],actionWindow:[{name:"action",reason:"unusable actionVisibleFrom/actionVisibleUntil window"}],semantic:[
      {name:"ledger-miss",reason:"no current ledger verdict for provider:exact"},
      {name:"semantic-gap",reason:"no candidate cleared the semantic floors"},
    ]},
    candidateItems:{
      "ledger-miss":{mediaType:"image",candidates:[{id:"provider:exact",mediaType:"image",relevanceScore:1,reviewEvidence:{artifactSha256:"exact"}}]},
      "semantic-gap":{mediaType:"image",candidates:[{id:"unreviewed",mediaType:"image",relevanceScore:2,reviewEvidence:{artifactSha256:"fresh"}}]},
    },
    shortlistItems:{"ledger-miss":["provider:exact"],"semantic-gap":[]},
    candidateVerdicts:{"ledger-miss":[],"semantic-gap":[]},
  });
  assert.deepEqual(ledgerMissOnly.assignmentPairs,[],"ledger-miss recovery never reopens assignment conflicts");
  assert.deepEqual(ledgerMissOnly.actionRows,[],"ledger-miss recovery never reopens action-window work");
  assert.deepEqual(ledgerMissOnly.semanticPairs,[{name:"ledger-miss",candidateId:"provider:exact",reason:"typed-semantic-ledger-miss",relevance:1}],"ledger-miss recovery activates only exact missing-ledger candidates");
  const noSemantic=buildTypedReviewRecoveryRequests({includeSemantic:false,queues:{semantic:[{name:"semantic-gap",reason:"no candidate cleared"}]},candidateItems:{"semantic-gap":{mediaType:"image",candidates:[{id:"fresh",mediaType:"image",relevanceScore:9}]}},shortlistItems:{"semantic-gap":[]},candidateVerdicts:{"semantic-gap":[]}});
  assert.deepEqual(noSemantic.semanticPairs,[],"assignment/action-only recovery cannot spend another semantic judgement");
  const actionExpansion=buildTypedReviewRecoveryRequests({queues:{actionWindow:[{name:"action",reason:"unusable actionVisibleFrom/actionVisibleUntil window"}]},candidateItems:{action:{mediaType:"video",timelineStartSec:0,timelineEndSec:5,candidates:[{id:"short",mediaType:"video",duration:5,relevanceScore:1},{id:"too-short",mediaType:"video",duration:2,relevanceScore:99},{id:"fresh-action",mediaType:"video",duration:7,relevanceScore:2}]}},shortlistItems:{action:["short"]}});
  assert.deepEqual(actionExpansion.actionRows[0].candidateIds,["fresh-action","short"],"action recovery adds only one deterministic unshortlisted candidate inside the bounded review budget");
  const materialRoot=fs.mkdtempSync(path.join(os.tmpdir(),"assignment-materialization-")),artifact=path.join(materialRoot,"preview.jpg");
  fs.writeFileSync(artifact,"current preview");
  const artifactSha=crypto.createHash("sha256").update(fs.readFileSync(artifact)).digest("hex");
  const materialCandidate={id:"fresh",mediaType:"image",localPreview:"preview.jpg",reviewEvidence:{batchHash:"batch",artifactSha256:artifactSha}};
  const ready=assignmentRecoveryMaterializationPlan({root:materialRoot,batchHash:"batch",pairs:[{name:"assignment",candidateId:"fresh"}],candidateItems:{assignment:{candidates:[materialCandidate]}}});
  assert.equal(ready.needsMaterialization,false,"assignment recovery stays solver-only when the replacement preview is current and hash-valid");
  fs.writeFileSync(artifact,"changed preview");
  const stale=assignmentRecoveryMaterializationPlan({root:materialRoot,batchHash:"batch",pairs:[{name:"assignment",candidateId:"fresh"}],candidateItems:{assignment:{candidates:[materialCandidate]}}});
  assert.equal(stale.needsMaterialization,true,"assignment recovery requests S14 only when the replacement artifact is missing or hash-stale");
  fs.rmSync(materialRoot,{recursive:true,force:true});
}
{
  const passes=[
    {pass:1,role:"literal-subject",queries:["named subject package editorial still","named subject archive category"]},
    {pass:2,role:"visible-action",queries:["named subject inspection photograph","consumer inspection photograph"]},
    {pass:3,role:"contextual-substitute",queries:["named subject evidence detail","category evidence editorial photograph"]},
  ];
  const incomplete={name:"coverage-gap",expectedProviders:["loc"],searchPasses:passes,providersAttempted:[],candidates:[],mediaType:"image"};
  assert.equal(classifyReviewGap({gap:{name:"coverage-gap",reason:"no candidate cleared the tolerant floor"},record:incomplete}).kind,"provider-coverage-incomplete","incomplete provider/query evidence is typed before semantic recovery");
  assert.equal(classifyReviewGap({gap:{name:"assignment-gap",reason:"oversubscribed reuse conflict"},record:{name:"assignment-gap",expectedProviders:[],providersAttempted:[],mustShow:["generic category context"]}}).kind,"assignment-or-reuse","assignment conflicts do not buy another semantic pass");
  const illustrative={name:"illustrative-gap",expectedProviders:[],providersAttempted:[],candidates:[],mediaType:"image",productionClass:"illustrative",fallbackLadder:["owned-library","generated-last"],mustShow:["generic category context"],mustAvoid:[],actionRequirement:{mode:"none"}};
  assert.deepEqual(terminalReviewGapEligibility({gap:{name:illustrative.name,reason:"semantic_exhausted",classification:"semantic_exhausted"},record:illustrative}),{eligible:true,kind:"illustrative-terminal"},"an exhausted generic image gap may use the generated-residual bridge");
  assert.equal(terminalReviewGapEligibility({gap:{name:"video-gap",reason:"semantic_exhausted",classification:"semantic_exhausted"},record:{...illustrative,name:"video-gap",mediaType:"video",productionClass:"contextual-media",fallbackLadder:["owned-library","stock-api"]}}).eligible,true,"non-action narrative video may end on the final illustrative still rung");
  assert.equal(terminalReviewGapEligibility({gap:{name:"action-gap",reason:"generic context",classification:"semantic_exhausted"},record:{...illustrative,name:"action-gap",actionRequirement:{mode:"required"}}}).eligible,false,"an asserted action cannot be replaced by a generated still");
  assert.equal(terminalReviewGapEligibility({gap:{name:"evidence-gap",reason:"semantic_exhausted",classification:"semantic_exhausted"},record:{...illustrative,name:"evidence-gap",mustShow:["named person primary source"]}}).eligible,false,"evidence-required gaps remain fail-closed");
  assert.equal(terminalReviewGapEligibility({gap:{name:"proof-gap",reason:"semantic_exhausted",classification:"semantic_exhausted"},record:{...illustrative,name:"proof-gap",productionClass:"product-proof",visualProofRequired:true,anchors:{objects:["Titan Brand bottle"]}}}).eligible,false,"a specifically identified product-proof image gap never enters the generated-residual bridge");
  assert.equal(terminalReviewGapEligibility({gap:{name:"contextual-role",reason:"semantic_exhausted",classification:"semantic_exhausted"},record:{...illustrative,name:"contextual-role",productionClass:"contextual-media",fallbackLadder:["owned-library","stock-api"]}}).eligible,true,"the configured role ladder supplies the last generated rung after exhaustion without requiring a duplicate per-beat ladder token");
}
{
  const failure={stage:"S15",classification:"review-resourcing-exhausted",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T09:17:37.272Z",gapTaxonomy:{globalAssignmentConflict:15,videoActionWindowMissing:2,providerCoverageIncomplete:0,providerDeferred:0,reviewNotCompleted:0}};
  const job={episode:"EP742",state:{status:"failed-nonretryable",lastProgressStage:"S14",failure,terminalRecovery:{reason:"bounded S15 targeted ledger-miss scope correction"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",typedRecovery:{status:"exhausted",assignmentActionAttempts:0},terminalMissRecovery:null}}};
  const authority={ok:true,commit:"assignment-action-fix",pinnedAt:Date.parse("2026-08-19T09:18:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};
  assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 assignment/action residual recovery","a newer delegated contract opens exactly one assignment/action-only recovery frontier");
  assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{status:"exhausted",assignmentActionAttempts:1}}}},authority).eligible,false,"assignment/action residual recovery is one-shot");
  const interruptedLineage={...job,state:{...job.state,terminalRecovery:{reason:"bounded S15 sparse provider-coverage repair"},qualityGapRecovery:{...job.state.qualityGapRecovery,batchHash:"interrupted-batch",reconciliation:{status:"scope-violation-interrupted",batchHash:"interrupted-batch"}},failure:{...failure,batchHash:"interrupted-batch"}}};
  assert.equal(terminalRepairEligibility(interruptedLineage,authority).reason,"bounded S15 assignment/action residual recovery","interrupted reconciliation may consume the same one-shot assignment/action route without reopening semantic review");
  assert.equal(terminalRepairEligibility({...interruptedLineage,state:{...interruptedLineage.state,qualityGapRecovery:{...interruptedLineage.state.qualityGapRecovery,reconciliation:{status:"scope-violation-interrupted",batchHash:"different-batch"}}}},authority).eligible,false,"interrupted assignment/action recovery remains bound to its exact current batch");
  const actionLineage={...interruptedLineage,state:{...interruptedLineage.state,terminalRecovery:{reason:"bounded S15 assignment/action residual recovery"},failure:{...interruptedLineage.state.failure,gapTaxonomy:{...interruptedLineage.state.failure.gapTaxonomy,globalAssignmentConflict:0,videoActionWindowMissing:2}},qualityGapRecovery:{...interruptedLineage.state.qualityGapRecovery,typedRecovery:{status:"exhausted",assignmentActionAttempts:1,actionWindowAttempts:0}}}};
  assert.equal(terminalRepairEligibility(actionLineage,authority).reason,"bounded S15 interrupted action-window recovery","after the assignment pass only the exact action-window frontier may continue");
  assert.equal(TYPED_MANIFEST_RECOVERY_REASONS.has("bounded S15 interrupted action-window recovery"),true,"the interrupted action-window route is wired through manifest consumption");
  const projectionRoot=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-stale-manifest-projection-")); fs.mkdirSync(path.join(projectionRoot,"assets","history","_review"),{recursive:true});
  fs.writeFileSync(path.join(projectionRoot,"assets","history","_review","candidates.json"),JSON.stringify({episode:"EP742",batchHash:"interrupted-batch",items:{}}));
  const projected={...interruptedLineage,state:{...interruptedLineage.state,failure:{classification:"engine-not-ready",stage:"S15",message:"typed review-gap recovery manifest is missing or not current"},failureHistory:[{...interruptedLineage.state.failure}],terminalRecovery:{reason:"bounded S15 assignment/action residual recovery"}}};
  assert.equal(terminalRepairEligibility(projected,{...authority,commit:"projection-repair",pinnedAt:Date.parse("2026-08-19T09:19:00.000Z")},{root:projectionRoot}).reason,"bounded S15 assignment/action residual recovery","exact current-batch prior failure may recover from a stale manifest projection");
  fs.rmSync(projectionRoot,{recursive:true,force:true});
}
{
  const r=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-distinct-assignment-")),review=path.join(r,"assets","history","_review"),batchHash="distinct-assignment-batch",artifactRel="assets/history/_review/previews/binding_new.jpg",artifact=path.join(r,artifactRel);
  fs.mkdirSync(path.dirname(artifact),{recursive:true}); fs.writeFileSync(artifact,"current binding preview");
  const artifactSha256=crypto.createHash("sha256").update(fs.readFileSync(artifact)).digest("hex"),candidate={id:"binding:new",mediaType:"image",localPreview:artifactRel,relevanceScore:99,reviewEvidence:{batchHash,artifactSha256}};
  fs.writeFileSync(path.join(review,"candidates.json"),JSON.stringify({episode:"EP742",batchHash,items:{binding_beat:{mediaType:"image",candidates:[candidate]}}}));
  fs.writeFileSync(path.join(review,"shortlist.json"),JSON.stringify({episode:"EP742",batchHash,items:{binding_beat:[]}}));
  fs.writeFileSync(path.join(review,"shortlist_gaps.json"),JSON.stringify({episode:"EP742",batchHash,gaps:[{name:"binding_beat",classification:"global_assignment_conflict",reason:"no final assignment was proven for this allocation"}]}));
  fs.writeFileSync(path.join(review,"selections.json"),JSON.stringify({episode:"EP742",batchHash,candidateVerdicts:{}}));
  const failure={stage:"S15",classification:"review-resourcing-exhausted",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T11:14:57.660Z",batchHash,gapTaxonomy:{globalAssignmentConflict:8,videoActionWindowMissing:0,providerCoverageIncomplete:0,providerDeferred:0,reviewNotCompleted:0}};
  const queue={assignmentConflict:[{name:"binding_beat",reason:"no final assignment was proven",mediaType:"image"}],actionWindow:[],semantic:[]};
  const job={episode:"EP742",state:{status:"failed-nonretryable",lastProgressStage:"S14",failure,terminalRecovery:{reason:"bounded S15 action-intent correction"},qualityGapRecovery:{batchHash,aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",typedQueues:queue,typedRecovery:{status:"exhausted",assignmentActionAttempts:1,actionWindowAttempts:1},terminalMissRecovery:null}}};
  const authority={ok:true,commit:"distinct-assignment-fix",pinnedAt:Date.parse("2026-08-19T11:16:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};
  assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 distinct assignment continuation","one different current-batch unjudged binding candidate receives one sparse continuation");
  const postClaimFailure={...failure,message:"review-quality widening budget exhausted after 6/2 bounded cycle(s); 46 gap(s) remain in assets\\history\\_review\\shortlist_gaps.json",recordedAt:"2026-08-19T11:36:22.824Z",gapTaxonomy:{...failure.gapTaxonomy,providerCoverageIncomplete:17}};
  const postClaim={...job,state:{...job.state,failure:postClaimFailure,failureHistory:[failure],terminalRecoveryHistory:[{reason:"bounded S15 action-intent correction",failureRecordedAt:failure.recordedAt}],terminalRecovery:{reason:"bounded S15 distinct assignment continuation",failureRecordedAt:failure.recordedAt},qualityGapRecovery:{batchHash}}};
  assert.equal(terminalRepairEligibility(postClaim,{...authority,commit:"manifest-route-fix",pinnedAt:Date.parse("2026-08-19T11:37:00.000Z")},{root:r}).reason,"bounded S15 distinct assignment continuation","an omitted-manifest post-claim failure reopens only the same exact unjudged pair under a newer contract");
  const repeatedClaim={...postClaim,state:{...postClaim.state,terminalRecoveryHistory:[...postClaim.state.terminalRecoveryHistory,{reason:"bounded S15 distinct assignment continuation",failureRecordedAt:failure.recordedAt}]}};
  assert.equal(terminalRepairEligibility(repeatedClaim,{...authority,commit:"another-route-fix",pinnedAt:Date.parse("2026-08-19T11:38:00.000Z")},{root:r}).eligible,false,"erased controller counters cannot authorize a third distinct-assignment pass");
  const judged={...job};
  fs.writeFileSync(path.join(review,"selections.json"),JSON.stringify({episode:"EP742",batchHash,candidateVerdicts:{binding_beat:[{id:"binding:new"}]}}));
  assert.equal(terminalRepairEligibility(judged,authority,{root:r}).eligible,false,"a previously judged binding candidate cannot reopen the continuation");
  fs.writeFileSync(path.join(review,"selections.json"),JSON.stringify({episode:"EP742",batchHash,candidateVerdicts:{}}));
  assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{status:"exhausted",assignmentActionAttempts:2,actionWindowAttempts:1}}}},authority,{root:r}).eligible,false,"distinct assignment recovery has a hard cumulative ceiling of two passes");
  fs.rmSync(r,{recursive:true,force:true});
}
{
  const r=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-action-intent-")),review=path.join(r,"assets","history","_review"),batchHash="current-action-intent-batch";
  fs.mkdirSync(review,{recursive:true});
  const legacy=(cue,verb,subject)=>({mediaType:"video",narrativeContext:`At 1.0s the narrator says "${cue}". The edit supports the narration.`,actionRequirement:{mode:"required",ownerLayer:"beat",reason:`narration verb(s) ${verb} assert something physically happening on screen`,description:`The narration states an action (${verb}) concerning ${subject}; that action must be genuinely visible, not implied.`},candidates:[]});
  const items={hook_shot018_stock:legacy("actually hold up. Let's get into it","hold","mission aisle"),outro_shot007_stock:legacy("options that actually do that test. If this changed","test","certification rule")};
  fs.writeFileSync(path.join(review,"candidates.json"),JSON.stringify({episode:"EP742",batchHash,items}));
  fs.writeFileSync(path.join(review,"selections.json"),JSON.stringify({batchHash,assignmentState:{unresolvedDetails:{hook_shot018_stock:{reason:"review_not_completed"},outro_shot007_stock:{reason:"review_not_completed"}}}}));
  const failure={stage:"S15",classification:"review-resourcing-exhausted",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T10:33:08.218Z",batchHash,gapTaxonomy:{videoActionWindowMissing:2,providerCoverageIncomplete:0,providerDeferred:0}};
  const job={episode:"EP742",state:{status:"failed-nonretryable",lastProgressStage:"S14",failure,qualityGapRecovery:{batchHash,aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",typedRecovery:{status:"exhausted",assignmentActionAttempts:1,actionWindowAttempts:0},terminalMissRecovery:null}}};
  const authority={ok:true,commit:"action-intent-fix",pinnedAt:Date.parse("2026-08-19T10:34:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};
  assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 action-intent correction","the exact two legacy false-positive action rows open one action-only correction");
  items.hook_shot018_stock=legacy("hold the bag while the scanner reads it","hold","the bag");
  fs.writeFileSync(path.join(review,"candidates.json"),JSON.stringify({episode:"EP742",batchHash,items}));
  assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,false,"a literal physical action cannot enter the compatibility correction");
  items.hook_shot018_stock=legacy("actually hold up. Let's get into it","hold","mission aisle");
  fs.writeFileSync(path.join(review,"candidates.json"),JSON.stringify({episode:"EP742",batchHash,items}));
  assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{status:"exhausted",assignmentActionAttempts:1,actionWindowAttempts:1}}}},authority,{root:r}).eligible,false,"the action-intent correction is one-shot");
  fs.rmSync(r,{recursive:true,force:true});
}
{
  const record={mediaType:"video",timelineStartSec:0,timelineEndSec:4,mustShow:["mission category context"],visualIntent:"Show a visible action that contextualizes mission",intendedUse:"A mission context shot",actionRequirement:{mode:"required",description:"The narration states an action (hold) concerning mission; that action must be visible.",reason:"narration verb(s) hold assert something physically happening on screen"},candidates:[
    {id:"pixabay:1365",mediaType:"video",title:"colorful puppet show with a hand holding a puppet",duration:29,relevanceScore:20},
    {id:"pexels:8180540",mediaType:"video",title:"a person holding a mission",duration:13,relevanceScore:20},
  ]};
  const actionQueue={actionWindow:[{name:"sara_action",reason:"ACTION_WINDOW_MISSING"}],assignmentConflict:[],semantic:[]};
  const requests=buildTypedReviewRecoveryRequests({queues:actionQueue,candidateItems:{sara_action:record},shortlistItems:{sara_action:[]}});
  assert.equal(requests.actionRows[0].candidateIds[0],"pexels:8180540","existing-pool action recovery prioritizes a subject-matched temporal candidate over an unrelated lexical hit");
}
{
  const failure={stage:"S15",classification:"review-resourcing-exhausted",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld"};
  const job={episode:"EP742",state:{status:"failed-nonretryable",lastProgressStage:"S08",failure,materializationRecovery:{stage:"S14"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted"}}}};
  const cursor={episode:"EP742",stage:{id:"S15"},recovery:{lastValidCompleted:{id:"S14"}}};
  const normalized=normalizeFailedStageProjection({job,cursor});
  assert.deepEqual(normalized,{changed:true,stage:"S14",reason:"current S15 failure and cursor prove S14 is the last valid completed boundary"},"current cursor evidence repairs a stale pre-S15 progress projection");
  assert.equal(normalizeFailedStageProjection({job,cursor:{...cursor,stage:{id:"S14"}}}).changed,false,"a cursor that does not require S15 cannot repair the projection");
  assert.equal(normalizeFailedStageProjection({job,cursor:{...cursor,recovery:{lastValidCompleted:{id:"S13"}}}}).changed,false,"missing S14 completion proof stays fail-closed");
}
{
  const r=fs.mkdtempSync(path.join(os.tmpdir(),"quality-gap-coverage-repair-")),gapPath="assets/history/_review/shortlist_gaps.json",batchHash="coverage-batch",passes=[
    {pass:1,role:"literal-subject",queries:["named subject package editorial still","named subject archive category"]},
    {pass:2,role:"visible-action",queries:["named subject inspection photograph","consumer inspection photograph"]},
    {pass:3,role:"contextual-substitute",queries:["named subject evidence detail","category evidence editorial photograph"]},
  ],record={name:"coverage-gap",expectedProviders:["loc"],searchPasses:passes,providersAttempted:[],candidates:[{id:"candidate"}],mediaType:"image"},stage={persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath,maxIncompleteCoverageRecoveryCycles:1}}};
  const put=(relative,value)=>{const file=path.join(r,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value));};
  put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash,items:{"coverage-gap":record}});
  put(gapPath,{episode:"EP742",batchHash,gaps:[{name:"coverage-gap",source:"review-quality",reason:"no candidate cleared the tolerant floor"}]});
  const repair=qualityGapRecoveryEligibility({root:r,episode:"EP742",stage,beforeSha256:"old",alreadyRecovered:{batchHash,cycleCount:2,completedStageIds:["S12","S13","S14"]}});
  assert.equal(repair.coverageIncomplete,true,"coverage proof reopens a bounded S12-S14 repair even after ordinary widening is exhausted");
  assert.equal(repair.coverageRecovery.attempts,1,"coverage repair carries a one-shot durable budget");
  assert.equal(repair.coverageRecovery.maxAttempts,1,"coverage repair has one bounded retry");
  assert.deepEqual(repair.coverageRecovery.gaps,["coverage-gap"],"coverage repair names only the incomplete beat");
  assert.equal(repair.coverageRecovery.manifest.length,1,"coverage repair emits one sparse manifest row");
  assert.deepEqual(repair.coverageRecovery.manifest[0].preserveCandidateIds,["candidate"],"coverage repair preserves the prior candidate identity");
  assert.equal(repair.coverageRecovery.manifest[0].missingAttempts.length,6,"coverage repair records each missing provider/query tuple");
  put(gapPath,{episode:"EP742",batchHash:"coverage-batch-next",gaps:[{name:"coverage-gap",source:"review-quality",reason:"no candidate cleared"}]});
  put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash:"coverage-batch-next",items:{"coverage-gap":record}});
  const nextBatchRepair=qualityGapRecoveryEligibility({root:r,episode:"EP742",stage,beforeSha256:"old",alreadyRecovered:{batchHash,cycleCount:2,completedStageIds:["S12","S13","S14"],coverageRecovery:{attempts:1}}});
  assert.equal(nextBatchRepair.coverageRecovery.attempts,1,"a new immutable candidate batch receives a fresh one-shot coverage budget");
  put(gapPath,{episode:"EP742",batchHash,gaps:[{name:"coverage-gap",source:"review-quality",reason:"no candidate cleared"}]});
  put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash,items:{"coverage-gap":record}});
  const planned=qualityGapRecoveryEligibility({root:r,episode:"EP742",stage,beforeSha256:"old",alreadyRecovered:{batchHash,cycleCount:2,completedStageIds:["S12","S13","S14"],coverageRecovery:{attempts:1}}});
  assert.equal(planned.coverageRecovery.attempts,1,"a planned but uncompleted coverage receipt remains executable rather than consuming its own budget");
  const completed=completeQualityGapRecovery(planned,["S12","S13","S14"],"2026-08-19T12:00:00.000Z");
  assert.equal(completed.coverageRecovery.completedAt,"2026-08-19T12:00:00.000Z","completed S12-S14 coverage recovery closes its one-shot sub-budget");
  const closed=qualityGapRecoveryEligibility({root:r,episode:"EP742",stage,beforeSha256:"old",alreadyRecovered:completed});
  assert.equal(closed.exhausted,true,"a completed generic coverage route cannot reopen on the next S15 poll");
  const exhausted=qualityGapRecoveryEligibility({root:r,episode:"EP742",stage,beforeSha256:"old",alreadyRecovered:{batchHash,cycleCount:2,completedStageIds:["S12","S13","S14"],coverageRecovery:{attempts:1,completedAt:"2026-08-19T12:00:00.000Z"}}});
  assert.equal(exhausted.exhausted,true,"a second identical incomplete-coverage proof cannot reopen another acquisition loop");
  assert.equal(exhausted.coverageIncomplete,true,"coverage exhaustion remains explicitly typed");
  fs.rmSync(r,{recursive:true,force:true});
}
const add=(id,episode)=>{write(`production/inbox/${id}/n.mp3`,`audio-${id}`);write(`production/inbox/${id}/s.md`,"x".repeat(600));write(`production/inbox/${id}/job.json`,{jobId:id,inputs:{audio:"n.mp3",script:"s.md"},...(episode?{episode}:{})});};
const producer={id:"S19",outerSupervisor:{workflow:[{id:"author",kind:"author",artifact:"build/allowed.json"},{id:"review",kind:"independent-review",artifact:"build/review.json"},{id:"apply",kind:"deterministic-verifier",packageScript:"fixture:apply",args:["EP###"]}]}};
let current=producer,packages=[],runs=[];
const executor={startup:()=>({ok:true}),resolve:()=>current,runPackage:call=>{packages.push(call);current=null;return {ok:true};},runRecoveryStep:()=>({ok:true})};
const adapter={run:task=>{runs.push(task);write(task.allowedArtifacts[0],JSON.stringify({episode:task.episode,kind:task.kind}));const [taskFile,resultFile]=reasoningSidecarPaths(task,root).map(p=>path.join(root,p));fs.mkdirSync(path.dirname(taskFile),{recursive:true});const result={ok:true,runId:task.runId,taskFile:path.relative(root,taskFile).replaceAll("\\","/"),resultFile:path.relative(root,resultFile).replaceAll("\\","/")};fs.writeFileSync(taskFile,JSON.stringify(task));fs.writeFileSync(resultFile,JSON.stringify(result));return result;}};
const sup=()=>new AutopilotSupervisor({root,executor,reasoningAdapter:adapter}); const primary=sup();

assert.equal(sup().run().status,"idle","1 empty inbox idles");
add("job-one");const primaryResult=primary.run();assert.equal(primaryResult.status,"progressed","2 valid job is claimed once");assert.equal(runs.length,2,"3 producer and independent reviewer were separately dispatched");assert.equal(packages.length,1,"4 package workflow step executed locally");assert.equal(packages[0].args[0],"EP001","5 workflow arguments resolve in declared order");
assert.equal(runs[0].model.tier,"cheap","6 normal reasoning uses cheap tier");assert.throws(()=>resolveReasoningModel(root,{costPolicy:"build/config/llm_routing.json",reasoning:{tier:"heavy",codexModel:"terra"}}),/above-ceiling/,"7 heavy default is refused");
assert.equal(isProtectedPath("build/tools/autopilot_supervisor.mjs"),true,"8 protected control plane recognized");assert.equal(isProtectedPath("build/allowed.json"),false,"9 episode artifact is not control-plane source");
const before=snapshotFiles(root);write("build/allowed.json","changed");const after=snapshotFiles(root);assert.deepEqual(changedFiles(before,after),["build/allowed.json"],"10 supervisor-side snapshot observes changed files");
{const pruneRoot=fs.mkdtempSync(path.join(os.tmpdir(),"snapshot-prune-")),nested=path.join(pruneRoot,"external-repair"),deps=path.join(pruneRoot,"feature","node_modules");fs.mkdirSync(path.join(nested,".git"),{recursive:true});fs.mkdirSync(deps,{recursive:true});fs.writeFileSync(path.join(nested,"large.bin"),"separate repository");fs.writeFileSync(path.join(deps,"large.bin"),"dependency cache");const snap=snapshotFiles(pruneRoot);assert.equal(snap.has("external-repair/large.bin"),false,"snapshot prunes a pre-existing nested Git ownership boundary");assert.equal(snap.has("feature/node_modules/large.bin"),false,"snapshot prunes node_modules at every directory depth");fs.rmSync(pruneRoot,{recursive:true,force:true});}
{write("build/same-size.txt","AAAA");const first=snapshotFiles(root),file=path.join(root,"build/same-size.txt"),mtime=fs.statSync(file).mtime;fs.writeFileSync(file,"BBBB");fs.utimesSync(file,mtime,mtime);const second=snapshotFiles(root);assert.deepEqual(changedFiles(first,second),["build/same-size.txt"],"snapshot cache detects same-size writes even when mtime is restored");}
add("job-two");assert.equal(primary.run().status,"repair-required","11 completion refuses without S30 binding");
write("production/inbox/bad/job.json",{jobId:"bad",inputs:{audio:"missing",script:"missing"}});assert.throws(()=>validateManifest(root,path.join(root,"production/inbox","bad")),/missing/,"12 invalid manifest fails closed");
assert(!fs.existsSync(path.join(root,"production/inbox","job-one")),"13 inbox claim is atomic rename");
const leaseDir=path.join(root,"production/jobs/job-one/.supervisor-lease");assert(fs.existsSync(leaseDir),"14 a live job has an exclusive lease");
const contender=sup();assert.equal(contender.run().status,"leased","15 live lease cannot be stolen");
assert.notEqual(runs[0].runId,runs[1].runId,"16 producer and reviewer identities cannot be fabricated equal");
assert(runs[0].restrictions.some(x=>/Independently/.test(x))===false,"17 producer does not carry reviewer approval instruction");
assert.equal(runs[0].allowedArtifacts[0],"build/allowed.json","18 exact writable artifact scope passed to reasoning");
assert.equal(runs[1].kind,"independent-reviewer","18b reviewer has the independent reviewer role");assert(runs[1].restrictions.some(x=>/Independently/.test(x)),"18c reviewer has independent-review instruction");assert.equal(runs[1].allowedArtifacts[0],"build/review.json","18d reviewer has only declared artifact scope");
assert.equal(Object.hasOwn(runs[0],"changedFiles"),false,"19 model claims are not trusted for changed files");
assert.equal(fs.existsSync(path.join(root,"production/reservations/EP001")),true,"20 allocation reserves before work");
assert.throws(()=>{const again=sup();again.reserve(JSON.parse(fs.readFileSync(path.join(root,"production/SUPERVISOR_POLICY.json"))),{jobId:"collision",episode:"EP001"});},/collision/,"21 occupied explicit episode is rejected");
assert(/EP001/.test(fs.readFileSync(new URL(import.meta.url),"utf8")),"22 fixtures use a plain readable test-only episode ID");
assert.equal(current,null,"23 successful workflow advances recovery fixture");
assert.equal(packages[0].script,"fixture:apply","24 canonical package script is executed, not delegated as prose");
assert.equal(runs[0].workflowStep,"author","25 one bounded reasoning step, not a giant workflow task");
assert.deepEqual([runs[0].kind,runs[1].kind,packages[0].script],["producer","independent-reviewer","fixture:apply"],"25b workflow order is producer, independent reviewer, declared package step");
assert.equal(fs.existsSync(path.join(root,"production/completed")),false,"26 no destructive cleanup is performed");
assert.equal(resolveReasoningModel(root,{costPolicy:"build/config/llm_routing.json",reasoning:{tier:"cheap",codexModel:"fixture-cheap-model"}}).escalated,false,"27 escalation disabled by default");
assert.equal(validateManifest(root,path.join(root,"production/jobs","job-one")).jobId,"job-one","28 restart retains durable manifest");
const sideTask={jobDir:path.join(root,"production/jobs/job-one"),runId:"reasoning-sidecar-test"};const sidePaths=reasoningSidecarPaths(sideTask,root),sideFiles=sidePaths.map(p=>path.join(root,p)),sideResult={ok:true,runId:sideTask.runId,taskFile:sidePaths[0],resultFile:sidePaths[1]};assert.equal(sidePaths.length,2,"28b reasoning sidecar provenance has exactly task/result paths");assert.equal(validateReasoningSidecars({root,task:sideTask,result:{ok:true},changedFiles:[]}).ok,true,"28c fake adapters without sidecars remain valid");assert.equal(validateReasoningSidecars({root,task:sideTask,result:{taskFile:"wrong.task.json",resultFile:"wrong.result.json"},changedFiles:[]}).ok,false,"28d wrong declared reasoning sidecar provenance fails closed");assert.equal(validateReasoningSidecars({root,task:sideTask,result:{taskFile:sidePaths[0]},changedFiles:[]}).ok,false,"28e one-sided reasoning sidecar provenance fails closed");fs.mkdirSync(path.dirname(sideFiles[0]),{recursive:true});fs.writeFileSync(sideFiles[0],JSON.stringify(sideTask));fs.writeFileSync(sideFiles[1],JSON.stringify(sideResult));assert.deepEqual(validateReasoningSidecars({root,task:sideTask,result:sideResult,changedFiles:sidePaths}),{ok:true,paths:sidePaths},"28f verified current-run reasoning sidecar provenance alone is exempt");fs.writeFileSync(sideFiles[0],JSON.stringify({...sideTask,tampered:true}));assert.equal(validateReasoningSidecars({root,task:sideTask,result:sideResult,changedFiles:sidePaths}).ok,false,"28g tampered task reasoning sidecar provenance fails closed");fs.writeFileSync(sideFiles[0],JSON.stringify(sideTask));fs.writeFileSync(sideFiles[1],JSON.stringify({...sideResult,tampered:true}));assert.equal(validateReasoningSidecars({root,task:sideTask,result:sideResult,changedFiles:sidePaths}).ok,false,"28h tampered result reasoning sidecar provenance fails closed");
{const failure={classification:"engineering-repair-required",stage:"S06",recordedAt:"2026-08-10T00:00:00.000Z",engineContract:{commit:"old-engine"}},job={state:{status:"failed-nonretryable",failure}},authority={ok:true,commit:"new-engine",pinnedAt:Date.parse("2026-08-11T00:00:00.000Z"),pinnedBy:"user"},fingerprint=crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex");assert.equal(terminalRepairEligibility(job,{...authority,commit:"old-engine"}).eligible,false,"same commit cannot reopen terminal engineering failure");assert.equal(terminalRepairEligibility(job,{...authority,pinnedAt:Date.parse("2026-08-09T00:00:00.000Z")}).eligible,false,"predating approval cannot reopen terminal engineering failure");assert.equal(terminalRepairEligibility(job,{...authority,pinnedBy:undefined}).eligible,false,"missing user provenance cannot reopen terminal engineering failure");assert.equal(terminalRepairEligibility(job,{...authority,pinnedBy:"agent"}).eligible,false,"non-user provenance cannot reopen terminal engineering failure");assert.equal(terminalRepairEligibility(job,authority).eligible,true,"newer committed engineering contract reopens S06");assert.equal(terminalRepairEligibility({state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-01T00:00:00.000Z",failureFingerprint:"unrelated",authorityCommit:"older-engine"}}},authority).eligible,true,"unrelated older recovery does not block a new failure");assert.equal(terminalRepairEligibility({state:{...job.state,terminalRecoveryHistory:[{attemptedAt:"2026-08-11T01:00:00.000Z",failureFingerprint:fingerprint,authorityCommit:authority.commit}]}},authority).eligible,false,"same failure authority pair cannot repeat");const defect008={classification:"nonretryable",stage:"S05",message:"transcribe exit: exit 1",recordedAt:"2026-08-10T00:00:00.000Z"},historical={state:{status:"failed-nonretryable",startupComplete:true,failure:defect008,unownedBoundary:{stage:"S05",classification:"unowned-stage",reason:"no persistent-supervisor ownership and not recovery-safe",recordedAt:"2026-08-09T00:00:00.000Z"}}},defectAuthority={...authority,pinnedBy:undefined,reason:"Defect 008 repair"};assert.equal(terminalRepairEligibility(historical,defectAuthority).eligible,true,"legacy historical Defect-008 does not require new provenance");assert.equal(terminalRepairEligibility({state:{...historical.state,terminalRecovery:{attemptedAt:"2026-08-01T00:00:00.000Z"}}},defectAuthority).eligible,false,"historical Defect-008 legacy recovery remains one-shot");}
assert.equal(fs.existsSync(path.join(root,"production/jobs/job-one/job.json")),true,"29 runtime job history is preserved");
assert.equal(process.exitCode,undefined,"30 tests use fake adapters only; no model/provider call occurred");
{const manifest={reapproval:true,commit:"protected-commit",pinnedAt:"2026-08-15T17:00:00.000Z",pinnedBy:"user",autoApprovals:[{at:"2026-08-15T17:05:00.000Z",commit:"auto-commit",files:[{file:"build/tools/producer.mjs"}]}]},cleanAuto={ok:true,driftedHardcoded:[],driftedAuto:[]},autoAuthority=resolveTerminalRepairAuthority({manifest,head:"auto-commit",gate:cleanAuto});assert.equal(autoAuthority.ok,true,"30e AUTO self-repin keeps terminal authority valid");assert.equal(autoAuthority.commit,"auto-commit","30e1 AUTO self-repin is a newer retry identity");assert.equal(autoAuthority.protectedCommit,"protected-commit","30e2 protected baseline remains bound");assert.equal(resolveTerminalRepairAuthority({manifest,head:"unrecorded-commit",gate:cleanAuto}).ok,false,"30f unrecorded HEAD cannot authorize terminal recovery");assert.equal(resolveTerminalRepairAuthority({manifest,head:"auto-commit",gate:{ok:false,driftedHardcoded:["build/tools/lib/autopilot_supervisor.mjs"],driftedAuto:[]}}).ok,false,"30g HARDCODED drift remains fail-closed");assert.equal(resolveTerminalRepairAuthority({manifest,head:"auto-commit",gate:{ok:false,driftedHardcoded:[],driftedAuto:["build/tools/producer.mjs"]}}).ok,false,"30h unrepinned AUTO drift remains fail-closed");}
// A protected re-pin may hash-capture an already-edited AUTO file just before its commit lands.
// Accept only a clean HEAD whose complete protected-to-HEAD diff is AUTO-tier and newer than the
// pin; a protected or uncommitted change remains fail-closed.
{const compatRoot=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-auto-capture-")),runGit=(...args)=>{const result=spawnSync("git",["-c",`safe.directory=${compatRoot}`,...args],{cwd:compatRoot,encoding:"utf8"});assert.equal(result.status,0,`fixture git ${args.join(" ")} succeeds`);return result.stdout.trim();};fs.mkdirSync(path.join(compatRoot,"build/tools"),{recursive:true});fs.writeFileSync(path.join(compatRoot,"build/tools/fetch_history_media.mjs"),"export const fixture=1;\n");runGit("init","-q");runGit("config","user.email","fixture@example.invalid");runGit("config","user.name","fixture");runGit("add",".");runGit("commit","-qm","baseline");const base=runGit("rev-parse","HEAD");fs.writeFileSync(path.join(compatRoot,"build/tools/fetch_history_media.mjs"),"export const fixture=2;\n");runGit("add",".");runGit("commit","-qm","auto producer");const head=runGit("rev-parse","HEAD"),manifest={reapproval:true,commit:base,pinnedAt:"2000-01-01T00:00:00.000Z",pinnedBy:"user"},capture=resolveTerminalRepairAuthority({root:compatRoot,manifest,head,gate:{ok:true,driftedHardcoded:[],driftedAuto:[]}});assert.equal(capture.ok,true,"30h hash-captured committed AUTO change has bounded recovery authority");assert.equal(capture.autoApprovalCompatibility,"protected-pin-captured-auto-hash-before-commit","30i compatibility provenance is explicit");fs.rmSync(compatRoot,{recursive:true,force:true});}
{const compatRoot=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-nonprotected-capture-")),runGit=(...args)=>{const result=spawnSync("git",["-c",`safe.directory=${compatRoot}`,...args],{cwd:compatRoot,encoding:"utf8"});assert.equal(result.status,0,`fixture git ${args.join(" ")} succeeds`);return result.stdout.trim();};fs.mkdirSync(path.join(compatRoot,"build/tools"),{recursive:true});fs.writeFileSync(path.join(compatRoot,"build/tools/fetch_history_media.mjs"),"export const fixture=1;\n");fs.writeFileSync(path.join(compatRoot,"PIPELINE_STATE.md"),"before\n");runGit("init","-q");runGit("config","user.email","fixture@example.invalid");runGit("config","user.name","fixture");runGit("add",".");runGit("commit","-qm","baseline");const base=runGit("rev-parse","HEAD");fs.writeFileSync(path.join(compatRoot,"PIPELINE_STATE.md"),"after\n");runGit("add",".");runGit("commit","-qm","state docs");const docsHead=runGit("rev-parse","HEAD"),manifest={reapproval:true,commit:base,pinnedAt:"2000-01-01T00:00:00.000Z",pinnedBy:"user"},capture=resolveTerminalRepairAuthority({root:compatRoot,manifest,head:docsHead,gate:{ok:true,driftedHardcoded:[],driftedAuto:[]}});assert.equal(capture.ok,true,"30j committed non-protected state docs do not invalidate protected authority");assert.equal(capture.commit,base,"30k non-protected commit does not become a new engine identity");assert.equal(capture.autoApprovalCompatibility,"protected-pin-survives-nonprotected-commit","30l non-protected compatibility provenance is explicit");fs.writeFileSync(path.join(compatRoot,"build/tools/fetch_history_media.mjs"),"export const fixture=2;\n");runGit("add",".");runGit("commit","-qm","unrecorded auto");const protectedHead=runGit("rev-parse","HEAD");assert.equal(resolveTerminalRepairAuthority({root:compatRoot,manifest,head:protectedHead,gate:{ok:true,driftedHardcoded:[],driftedAuto:[]}}).ok,false,"30m a protected AUTO change still needs its recorded self-repin");fs.rmSync(compatRoot,{recursive:true,force:true});}
{const failure={classification:"nonretryable",stage:"S15",message:"media:review:llm exit: exit 1",recordedAt:"2026-08-15T18:35:21.656Z",engineContract:{commit:"protected-commit"}},job={state:{status:"failed-nonretryable",failure,lastProgressStage:"S14",counters:{S15:{retries:0,noProgress:0}}}},authority={ok:true,commit:"auto-fix",protectedCommit:"protected-commit",pinnedAt:Date.parse("2026-08-15T18:34:49.247Z"),pinnedBy:"user",autoRepinnedCommit:"auto-fix",autoApprovalAt:"2026-08-15T18:38:16.624Z"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"30i newer logged AUTO producer repair may recover a terminal S15 writer failure");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 AUTO producer recovery","30j AUTO recovery reason is explicit");assert.equal(terminalRepairEligibility(job,{...authority,autoApprovalAt:"2026-08-15T18:35:00.000Z"}).eligible,false,"30k AUTO approval at or before failure cannot reopen S15");}
// reasoning heartbeat provenance: only an exact current stage-run heartbeat is removed from reasoning scope.
{const runId="11111111-1111-4111-8111-111111111111",at="2026-08-14T10:00:00.000Z",later="2026-08-14T10:00:15.000Z",active={runId,stage:"S06",status:"started",agent:"codex",episode:"EP742",pid:process.pid,parentRunId:null,startedAt:at,updatedAt:at,next:"author archive research queries",command:["npm.cmd","run","fixture"],details:{approvedScript:"fixture"}},prior={schemaVersion:1,project:"fixture",episode:"EP742",updatedAt:at,lastCompleted:null,active:{[runId]:active},history:[{...active,event:"started"}]},running={...active,status:"running",updatedAt:later,note:"still authoring"},next={...prior,updatedAt:later,active:{[runId]:running},history:prior.history},observe=(journal,status)=>({journal,status,journalSha:crypto.createHash("sha256").update(JSON.stringify(journal)).digest("hex"),statusSha:crypto.createHash("sha256").update(status).digest("hex")}),before=observe(prior,renderStageStatus(prior,{nowMs:Date.parse(at),isRunAlive:()=>true})),after=observe(next,renderStageStatus(next,{nowMs:Date.parse(later),isRunAlive:()=>true})),beforeFiles=new Map([["build/stage_journal.json",before.journalSha],["build/STAGE_STATUS.md",before.statusSha]]),afterFiles=new Map([["build/stage_journal.json",after.journalSha],["build/STAGE_STATUS.md",after.statusSha],["research/EP742/archive_queries.json","declared"]]),remove=({run=runId,b=before,a=after,files=afterFiles,changed=["research/EP742/archive_queries.json","build/stage_journal.json","build/STAGE_STATUS.md"]}={})=>removeVerifiedCurrentStageHeartbeat({root,runId:run,before:b,after:a,beforeFiles,afterFiles:files,changed});assert.deepEqual(remove(),["research/EP742/archive_queries.json"],"reasoning heartbeat provenance permits a declared artifact plus active-row update");const journalTamper=observe({...next,lastFailure:{runId:"other",status:"failed"}},after.status);assert(remove({a:journalTamper,files:new Map([["build/stage_journal.json",journalTamper.journalSha],["build/STAGE_STATUS.md",journalTamper.statusSha]])}).includes("build/stage_journal.json"),"reasoning heartbeat provenance journal tamper fails closed as protected");const statusTamper=observe(next,`${after.status}\nTAMPERED`);assert(remove({a:statusTamper,files:new Map([["build/stage_journal.json",statusTamper.journalSha],["build/STAGE_STATUS.md",statusTamper.statusSha]])}).includes("build/STAGE_STATUS.md"),"reasoning heartbeat provenance status tamper fails closed as protected");assert(remove({changed:["research/EP742/archive_queries.json","runtime/unrelated.txt","build/stage_journal.json","build/STAGE_STATUS.md"]}).includes("runtime/unrelated.txt"),"reasoning heartbeat provenance leaves unrelated runtime files unauthorized");assert(remove({run:""}).includes("build/stage_journal.json"),"reasoning heartbeat provenance requires STAGE_RUN_ID");}
{const calls=[];const adapter=createReasoningAdapter({root,env:{PATH:process.env.PATH||"",PRODUCTION_AGENT:"codex-supervisor"},resolveLauncher:()=>({found:true,runnable:true,executable:"fixture-codex",prefixArgs:[]}),spawn:(_file,args)=>{calls.push(args);return {status:0,stdout:"",stderr:""};}});const task={jobDir:path.join(root,"production/jobs/job-one"),runId:"live-search-test",model:{model:"fixture"},webSearch:"live"};assert.equal(adapter.run(task).ok,true,"30b injected reasoning adapter succeeds");assert.equal(calls[0][0],"--search","30c live webSearch adds global search before exec");calls.length=0;adapter.run({...task,runId:"no-search-test",webSearch:undefined});assert.equal(calls[0][0],"exec","30d non-live reasoning does not add search");calls.length=0;assert.equal(adapter.run({...task,runId:"oversized-input-test",model:{adapter:"opencode-go",model:"fixture"},webSearch:undefined,requiresFileAccess:true}).classification,"routing-policy-violation","OpenCode catalog models cannot run episode work (W312: production is Opus 5.5 + Luna only)");assert.equal(calls.length,0,"a refused OpenCode route spawns nothing");calls.length=0;const luna=adapter.run({...task,runId:"luna-primary-route-test",model:{adapter:"codex-subscription",model:"gpt-6-luna"},webSearch:undefined});assert.equal(luna.ok,true,"Codex Luna reasoning dispatch succeeds");assert(calls[0].includes("model_provider=\"openai\"")&&calls[0].includes("gpt-6-luna")&&calls[0].includes("service_tier=\"priority\"")&&!calls[0].some(arg=>/agent-space/.test(arg)),"Codex subscription is the direct primary route for Luna");assert.equal(adapter.run({...task,runId:"agent-space-luna-refusal",model:{adapter:"agent-space",model:"gpt-6-luna"},webSearch:undefined}).classification,"routing-policy-violation","Agent.Space Luna dispatch is restricted to the quota-gated fallback");assert.equal(adapter.run({...task,runId:"local-astra-refusal",model:{model:"gpt-6-astra"},webSearch:undefined}).classification,"routing-policy-violation","local Astra dispatch is rejected");}
{// Codex Luna is direct primary; Agent.Space is only a quota-gated fallback.
  const r=fs.mkdtempSync(path.join(os.tmpdir(),"adapter-agent-space-"));fs.mkdirSync(path.join(r,".tmp"),{recursive:true});fs.mkdirSync(path.join(r,"production/jobs/j"),{recursive:true});
  const calls=[];const adapter=createReasoningAdapter({root:r,env:{PATH:process.env.PATH||"",PRODUCTION_AGENT:"codex-supervisor"},resolveLauncher:()=>({found:true,runnable:true,executable:"fixture-codex",prefixArgs:[]}),spawn:(_file,args,options)=>{calls.push({args,options});return {status:0,stdout:"",stderr:""};}});
  const task={jobDir:path.join(r,"production/jobs/j"),runId:"luna-route",model:{adapter:"codex-subscription",model:"gpt-6-luna"},bigField:"x".repeat(100000)};
  fs.writeFileSync(path.join(r,".env"),"AGENT_SPACE_API_KEY=fixture-agent-space-key\n");fs.writeFileSync(path.join(r,".tmp/codex_quota_exhausted_until"),new Date(Date.now()+86400000).toISOString());
  adapter.run(task);const viaAgentSpace=calls.at(-1);
  assert.equal(viaAgentSpace.args.at(-1),"-","the task is fed on stdin, never as one oversized argv element");assert(viaAgentSpace.options.input.startsWith("SUPERVISOR TASK")&&JSON.parse(viaAgentSpace.options.input.slice(viaAgentSpace.options.input.indexOf("{"))).runId==="luna-route","the stdin prompt names the supervisor authority and carries the exact task JSON");
  assert(viaAgentSpace.args.includes('model_provider="agent-space"')&&viaAgentSpace.args.includes("gpt-6-luna"),"an exhausted Codex quota routes Luna to Agent.Space");
  assert.equal(viaAgentSpace.options.env.AGENT_SPACE_API_KEY,"fixture-agent-space-key");assert(viaAgentSpace.args.includes("workspace-write"),"the Agent.Space route passes the explicit workspace-write sandbox");
  fs.rmSync(path.join(r,".env"));
  assert.equal(adapter.run({...task,runId:"luna-no-key"}).classification,"credential-blocked","an exhausted Codex route fails closed when Agent.Space is unavailable");
  assert.equal(calls.length,1,"the exhausted Codex route is not dispatched again without its authorized fallback");
  fs.rmSync(r,{recursive:true,force:true});
}
// Phase 3.4 last-mile: real filesystem reservations, injected-clock lease ownership, and
// package failure truth are exercised without a provider, model, or production episode.
const raceRoot=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-race-"));
const racePolicy={intakeRoot:"production/inbox",activeRoot:"production/jobs",completedRoot:"production/completed",retryLimit:3,noProgressLimit:2,leaseTimeoutSeconds:10};
const raceSup=(id,now=()=>0)=>new AutopilotSupervisor({root:raceRoot,executor:{},reasoningAdapter:{},instanceId:id,now});
const racerA=raceSup("A"),racerB=raceSup("B");
assert.equal(racerA.reserve(racePolicy,{jobId:"A"}),"EP001","31 automatic reservation gives A the first candidate");
assert.equal(racerB.reserve(racePolicy,{jobId:"B"}),`EP${String(2).padStart(3,"0")}`,"32 automatic reservation retries after B collides and gives B the next candidate");
assert.throws(()=>racerB.reserve(racePolicy,{jobId:"explicit",episode:"EP001"}),/collision/,"33 explicit occupied episode fails closed");
const phaseLeaseDir=path.join(raceRoot,"production","jobs","lease-job");fs.mkdirSync(phaseLeaseDir,{recursive:true});
let clock=0,leaseAAlive=true;const leaseA=raceSup("lease-A",()=>clock),leaseB=new AutopilotSupervisor({root:raceRoot,executor:{},reasoningAdapter:{},instanceId:"lease-B",now:()=>clock,isProcessAlive:pid=>pid===process.pid?leaseAAlive:true});
assert.equal(leaseA.acquireLease(phaseLeaseDir,{},racePolicy),true,"34 A owns a fresh lease");
assert.equal(leaseB.acquireLease(phaseLeaseDir,{},racePolicy),false,"35 fresh heartbeat plus live owner refuses B");
clock=5000;leaseA.heartbeat(phaseLeaseDir);assert.equal(leaseB.acquireLease(phaseLeaseDir,{},racePolicy),false,"36 refreshed live lease refuses B");
clock=16001;assert.equal(leaseB.acquireLease(phaseLeaseDir,{},racePolicy),false,"37 stale heartbeat plus live owner still refuses B");
clock=36002;assert.equal(leaseB.acquireLease(phaseLeaseDir,{},racePolicy),false,"38 long synchronous operation cannot create a false stale lease steal");
leaseAAlive=false;assert.equal(leaseB.acquireLease(phaseLeaseDir,{},racePolicy),true,"39 stale lease is reclaimed only after A is dead");
leaseA.heartbeat(phaseLeaseDir);assert.equal(JSON.parse(fs.readFileSync(path.join(phaseLeaseDir,".supervisor-lease","owner.json"))).instanceId,"lease-B","40 old owner cannot overwrite reclaimed lease");
assert.equal(classifyPackageFailure({status:1},{kind:"deterministic-validator"}),"episode-repairable","39 validator failure is episode-repairable");
assert.equal(classifyPackageFailure({status:1},{kind:"provider-preflight"}),"provider-retryable","39b provider preflight failure blocks infrastructure rather than becoming terminal");
assert.equal(classifyPackageFailure({status:75},{kind:"independent-review",packageScript:"media:review:llm"}),"provider-retryable","rate-limited media review defers instead of becoming terminal");
assert.equal(classifyPackageFailure({status:1,classification:"provider-retryable"},{kind:"package"}),"nonretryable","40 raw process claims are not canonical provider evidence");
assert.equal(classifyPackageFailure({status:1},{kind:"package"}),"nonretryable","41 generic package provider retry is unsupported and fails closed");
{const failure={classification:"nonretryable",stage:"S12",message:"history:candidates exit: exit 1",recordedAt:"2026-08-14T21:00:16.701Z",engineContract:{commit:"before-s12-fix"}},job={state:{status:"failed-nonretryable",failure}},authority={ok:true,commit:"after-s12-fix",pinnedAt:Date.parse("2026-08-15T00:00:00.000Z"),pinnedBy:"user"},fingerprint=crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex");assert.equal(terminalRepairEligibility(job,authority).eligible,true,"bounded S12 stale-preflight failure resumes only under a newer user-approved engine contract");assert.equal(terminalRepairEligibility(job,{...authority,commit:"before-s12-fix"}).eligible,false,"same engine commit cannot reopen S12 stale-preflight failure");assert.equal(terminalRepairEligibility({state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-15T00:10:00.000Z",failureFingerprint:fingerprint,authorityCommit:authority.commit}}},authority).eligible,false,"S12 stale-preflight terminal recovery is one-shot per authority");assert.equal(terminalRepairEligibility({state:{...job.state,failure:{...failure,message:"other S12 failure"}}},authority).eligible,false,"unrelated S12 terminal failures remain ineligible");}
{const failure={classification:"nonretryable",stage:"S12",message:"history:candidates exit: exit 1",recordedAt:"2026-08-16T18:58:50.351Z",engineContract:{commit:"before-delegated-fix"}},job={state:{status:"failed-nonretryable",failure}},authority={ok:true,commit:"delegated-fix",pinnedAt:Date.parse("2026-08-16T19:04:51.610Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"delegated protected approval is a valid bounded S12 recovery authority");}
{const failure={classification:"nonretryable",stage:"S12",message:"history:candidates exit: exit 1",recordedAt:"2026-08-16T18:58:50.351Z"},job={state:{status:"failed-nonretryable",failure}},authority={ok:true,commit:"after-legacy-s12-fix",pinnedAt:Date.parse("2026-08-16T19:04:51.610Z"),pinnedBy:"user"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"legacy S12 failure without engine provenance resumes under newer user approval");assert.equal(terminalRepairEligibility({...job,state:{...job.state,failure:{...failure,message:"other S12 failure"}}},authority).eligible,false,"missing provenance does not generalize beyond the exact S12 failure");}
{const failure={classification:"nonretryable",stage:"S14",message:"history:strips exit: exit 1",recordedAt:"2026-08-15T14:28:43.272Z",engineContract:{commit:"before-s14-fix"}},job={state:{status:"failed-nonretryable",failure,terminalRecovery:{stage:"S14",reason:"bounded S14 interrupted materialization recovery",authorityCommit:"before-s14-fix"}}},authority={ok:true,commit:"after-s14-fix",pinnedAt:Date.parse("2026-08-15T15:00:00.000Z"),pinnedBy:"user"},fingerprint=crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex");assert.equal(terminalRepairEligibility(job,authority).eligible,true,"bounded S14 final-batch preflight failure resumes under the repaired user-approved workflow");assert.equal(terminalRepairEligibility(job,{...authority,commit:"before-s14-fix"}).eligible,false,"same engine commit cannot reopen S14 final-batch preflight failure");assert.equal(terminalRepairEligibility({state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-15T15:10:00.000Z",failureFingerprint:fingerprint,authorityCommit:authority.commit}}},authority).eligible,false,"S14 final-batch preflight recovery is one-shot per authority");assert.equal(terminalRepairEligibility({state:{...job.state,failure:{...failure,message:"other S14 failure"}}},authority).eligible,false,"unrelated S14 terminal failures remain ineligible");}
{const failure={classification:"nonretryable",stage:"S15",message:"media:review:llm exit: exit 1",recordedAt:"2026-08-15T15:36:26.873Z",engineContract:{commit:"before-spend-fix"}},job={state:{status:"failed-nonretryable",failure}},authority={ok:true,commit:"after-spend-fix",pinnedAt:Date.parse("2026-08-15T16:00:00.000Z"),pinnedBy:"user"},fingerprint=crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex");assert.equal(terminalRepairEligibility(job,authority).eligible,true,"bounded S15 spend-ledger failure resumes under a newer user-approved engine");assert.equal(terminalRepairEligibility(job,{...authority,commit:"before-spend-fix"}).eligible,false,"same engine cannot reopen the S15 failure");assert.equal(terminalRepairEligibility(job,{...authority,pinnedAt:Date.parse("2026-08-15T15:00:00.000Z")}).eligible,false,"approval predating the S15 failure cannot reopen it");assert.equal(terminalRepairEligibility({state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-15T16:01:00.000Z",failureFingerprint:fingerprint,authorityCommit:authority.commit}}},authority).eligible,false,"S15 recovery remains one-shot per authority");assert.equal(terminalRepairEligibility({state:{...job.state,failure:{...failure,message:"other S15 failure"}}},authority).eligible,false,"unrelated S15 failures remain terminal");}
{const failure={classification:"nonretryable",stage:"S15",message:"media:review:llm exit: exit 3",recordedAt:"2026-08-15T19:33:21.133Z",engineContract:{commit:"c909a32"}},job={state:{status:"failed-nonretryable",failure,lastProgressStage:"S14",counters:{S15:{retries:3,noProgress:0}}}},authority={ok:true,commit:"after-s15-transport-fix",pinnedAt:Date.parse("2026-08-15T20:00:00.000Z"),pinnedBy:"user"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"empty S15 transport failure gets one newer-engine recovery");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 review transport recovery","transport recovery reason remains explicit");assert.equal(terminalRepairEligibility(job,{...authority,commit:"c909a32"}).eligible,false,"same engine cannot reopen an empty S15 transport failure");}
{const failure={classification:"nonretryable",stage:"S15",message:"media:review:llm exit: exit 4294967295",recordedAt:"2026-08-16T11:18:55.580Z",engineContract:{commit:"before-retirement"}},job={state:{status:"failed-nonretryable",failure,lastProgressStage:"S14",counters:{S15:{retries:0,noProgress:0}}}},authority={ok:true,commit:"after-retirement",pinnedAt:Date.parse("2026-08-16T13:07:32.276Z"),pinnedBy:"user"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"an exact Windows force-termination of S15 is recoverable under a newer approved engine");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 review transport recovery","Windows force-termination uses the bounded transport recovery reason");assert.equal(terminalRepairEligibility({...job,state:{...job.state,failure:{...failure,message:"media:review:llm exit: exit 7"}}},authority).eligible,false,"unrecognized S15 exits remain terminal");}
{const failure={classification:"nonretryable",stage:"S15",message:"media:review:llm exit: exit 1",recordedAt:"2026-08-15T17:36:59.375Z",engineContract:{commit:"same-engine"}},job={state:{status:"failed-nonretryable",failure,lastProgressStage:"S14",counters:{S15:{retries:0,noProgress:0}}}},authority={ok:true,commit:"same-engine",pinnedAt:Date.parse("2026-08-15T17:35:47.567Z"),pinnedBy:"user"},fingerprint=crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex"),priorFailure={...failure,recordedAt:"2026-08-15T17:30:00.000Z"},priorFingerprint=crypto.createHash("sha256").update(JSON.stringify(priorFailure)).digest("hex");assert.equal(terminalRepairEligibility(job,authority).eligible,true,"one post-materialization S15 retry is allowed under the current approved engine");assert.equal(terminalRepairEligibility({...job,state:{...job.state,counters:{S15:{retries:1,noProgress:0}}}},authority).eligible,false,"post-materialization S15 retry remains bounded");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-15T17:40:00.000Z"}}},authority).eligible,false,"ambiguous prior S15 recovery remains fail-closed");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-15T17:40:00.000Z",failureFingerprint:priorFingerprint,authorityCommit:"older-engine"}}},authority).eligible,true,"a distinct prior S15 failure does not block recovery of the current fingerprint");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-15T17:40:00.000Z",failureFingerprint:fingerprint,authorityCommit:authority.commit}}},authority).eligible,false,"the same S15 failure and authority remain one-shot");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"review-quality widening budget exhausted after 3/2 bounded cycle(s); 56 gap(s) remain in assets\\history\\_review\\shortlist_gaps.json",recordedAt:"2026-08-17T14:57:58.119Z",engineContract:{commit:"before-library-ranking-fix"}},job={state:{status:"failed-nonretryable",failure,lastProgressStage:"S14"}},authority={ok:true,commit:"after-library-ranking-fix",pinnedAt:Date.parse("2026-08-17T15:10:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"a newer protected library-ranking contract may reopen one terminal review-quality stop");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 review-quality recovery","terminal review-quality recovery reason is explicit");assert.equal(terminalRepairEligibility(job,{...authority,commit:"before-library-ranking-fix"}).eligible,false,"the same engine cannot reopen a terminal review-quality stop");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-17T15:11:00.000Z",failureFingerprint:crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex"),authorityCommit:authority.commit}}},authority).eligible,false,"terminal review-quality recovery remains one-shot");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"review-quality widening budget exhausted after 6/2 bounded cycle(s); 31 gap(s) remain in assets\\history\\_review\\shortlist_gaps.json",recordedAt:"2026-08-18T19:40:26.722Z",engineContract:{commit:"same-approved-engine",gatePinnedAt:"2026-08-18T19:39:50.288Z"}},job={state:{status:"failed-nonretryable",lastProgressStage:"S15",failure,qualityGapRecovery:{exhausted:true,gapFile:"assets/history/_review/shortlist_gaps.json",terminalMissRecovery:null}}},authority={ok:true,commit:"same-approved-engine",pinnedAt:Date.parse("2026-08-18T19:39:50.288Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"same approved engine may hand off a bounded quality boundary without another gate");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 typed residual queue boundary","same-engine quality exhaustion enters the typed residual route");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecovery:{authorityCommit:authority.commit}}},authority).eligible,false,"typed residual handoff remains one-shot per authority");assert.equal(terminalRepairEligibility({...job,state:{...job.state,failure:{...failure,engineContract:{commit:"older-engine",gatePinnedAt:authority.pinnedAt}}}},authority).eligible,false,"a legacy or mismatched engine witness still requires newer approval");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap queues require bounded residual recovery; generic S15 replay and mixed terminal conversion withheld",recordedAt:"2026-08-18T14:56:20.175Z"},job={state:{status:"failed-nonretryable",failure,qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json"}}},authority={ok:true,commit:"after-typed-boundary-fix",pinnedAt:Date.parse("2026-08-18T14:57:42.960Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"a newer delegated contract may consume the typed S15 residual boundary");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 typed residual queue boundary","typed residual recovery reason is explicit");assert.equal(terminalRepairEligibility(job,{...authority,pinnedAt:Date.parse("2026-08-18T14:56:20.175Z")}).eligible,false,"typed residual recovery cannot predate its boundary failure");const exhaustedFailure={...failure,message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-18T15:00:00.000Z"},exhaustedJob={state:{status:"failed-nonretryable",failure:exhaustedFailure,qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:0}}}};assert.equal(terminalRepairEligibility(exhaustedJob,{...authority,pinnedAt:Date.parse("2026-08-18T15:01:00.000Z")}).reason,"bounded S15 typed frontier activation","one newer authority may activate the materialized frontier once");assert.equal(terminalRepairEligibility({...exhaustedJob,state:{...exhaustedJob.state,qualityGapRecovery:{...exhaustedJob.state.qualityGapRecovery,typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1}}}},{...authority,pinnedAt:Date.parse("2026-08-18T15:01:00.000Z")}).eligible,false,"typed frontier and its frontier-only follow-up remain one-shot");const frontierOnlyJob={state:{status:"failed-nonretryable",failure:exhaustedFailure,qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:0}}}};assert.equal(terminalRepairEligibility(frontierOnlyJob,{...authority,pinnedAt:Date.parse("2026-08-18T15:01:00.000Z")}).reason,"bounded S15 frontier-only activation","a newer authority may run one targeted frontier-only pass");assert.equal(terminalRepairEligibility({...frontierOnlyJob,state:{...frontierOnlyJob.state,qualityGapRecovery:{...frontierOnlyJob.state.qualityGapRecovery,typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1}}}},{...authority,pinnedAt:Date.parse("2026-08-18T15:01:00.000Z")}).eligible,false,"frontier-only activation remains one-shot");}
{const failure={classification:"nonretryable",stage:"S09",message:"media:plan:author exit: exit 1",recordedAt:"2026-08-18T14:39:05.995Z",engineContract:{commit:"same-engine"}},job={state:{status:"failed-nonretryable",failure,lastProgressStage:"S14",counters:{S09:{retries:0,noProgress:0}}}},authority={ok:true,commit:"same-engine",pinnedAt:Date.parse("2026-08-18T14:38:42.872Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"one transient post-materialization S09 author failure is recoverable under the current delegated engine");assert.equal(terminalRepairEligibility({...job,state:{...job.state,counters:{S09:{retries:1,noProgress:0}}}},authority).eligible,false,"post-materialization S09 retry remains bounded");assert.equal(terminalRepairEligibility({...job,state:{...job.state,lastProgressStage:"S08"}},authority).eligible,false,"an unrelated S09 failure lineage remains terminal");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-18T15:38:25.429Z"},job={state:{status:"failed-nonretryable",failure,qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:0}}}},authority={ok:true,commit:"after-ledger-hydration-fix",pinnedAt:Date.parse("2026-08-18T15:39:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"a newer authority may run one ledger-only frontier hydration pass");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 ledger-hydration frontier activation","ledger hydration recovery reason is explicit");assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1}}}},{...authority,pinnedAt:Date.parse("2026-08-18T15:39:00.000Z")}).eligible,false,"ledger hydration remains one-shot");}
{const r=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-ledger-miss-")),batchHash="ledger-miss-batch",candidateFile=path.join(r,"assets","history","_review","candidates.json");fs.mkdirSync(path.dirname(candidateFile),{recursive:true});fs.writeFileSync(candidateFile,JSON.stringify({schemaVersion:2,episode:"EP742",batchHash,items:{}}));const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T09:10:00.000Z",batchHash,gapTaxonomy:{rawKinds:{review_failed:18},providerCoverageIncomplete:0,providerDeferred:0}},job={episode:"EP742",state:{status:"failed-nonretryable",failure,terminalRecovery:{attemptedAt:"2026-08-19T09:08:00.000Z",authorityCommit:"ledger-hydration-authority",reason:"bounded S15 ledger-hydration frontier activation"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",batchHash,gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,ledgerMissReviewAttempts:0},terminalMissRecovery:null}}},authority={ok:true,commit:"ledger-hydration-authority",pinnedAt:Date.parse("2026-08-19T09:05:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,true,"ledger misses may run one bounded targeted review after hydration");assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 targeted ledger-miss review","targeted ledger-miss reason is explicit");const consumed={...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{...job.state.qualityGapRecovery.typedRecovery,ledgerMissReviewAttempts:1}}}};assert.equal(terminalRepairEligibility(consumed,authority,{root:r}).eligible,false,"targeted ledger-miss review remains one-shot");const correction={...consumed,state:{...consumed.state,terminalRecovery:{...consumed.state.terminalRecovery,attemptedAt:"2026-08-19T09:12:00.000Z",authorityCommit:"older-targeted-authority",reason:"bounded S15 targeted ledger-miss review"},failure:{...consumed.state.failure,recordedAt:"2026-08-19T09:13:00.000Z"},qualityGapRecovery:{...consumed.state.qualityGapRecovery,typedRecovery:{...consumed.state.qualityGapRecovery.typedRecovery,ledgerMissScopeCorrectionAttempts:0}}}};assert.equal(terminalRepairEligibility(correction,{...authority,commit:"scope-correction-authority",pinnedAt:Date.parse("2026-08-19T09:14:00.000Z")},{root:r}).reason,"bounded S15 targeted ledger-miss scope correction","scope correction is a distinct one-shot route");const corrected={...correction,state:{...correction.state,qualityGapRecovery:{...correction.state.qualityGapRecovery,typedRecovery:{...correction.state.qualityGapRecovery.typedRecovery,ledgerMissScopeCorrectionAttempts:1}}}};assert.equal(terminalRepairEligibility(corrected,{...authority,commit:"scope-correction-authority",pinnedAt:Date.parse("2026-08-19T09:14:00.000Z")},{root:r}).eligible,false,"scope correction remains one-shot");const wrongBatch={...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,batchHash:"different"}}};assert.equal(terminalRepairEligibility(wrongBatch,authority,{root:r}).eligible,false,"targeted ledger-miss review requires the failure and current batch hashes to match");fs.rmSync(r,{recursive:true,force:true});}
{const r=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-action-handoff-")),batchHash="action-handoff-batch",candidateFile=path.join(r,"assets","history","_review","candidates.json");fs.mkdirSync(path.dirname(candidateFile),{recursive:true});fs.writeFileSync(candidateFile,JSON.stringify({schemaVersion:2,episode:"EP742",batchHash,items:{}}));const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T09:20:00.000Z",batchHash,gapTaxonomy:{videoActionWindowMissing:2,providerCoverageIncomplete:0,providerDeferred:0}},job={episode:"EP742",state:{status:"failed-nonretryable",failure,terminalRecovery:{attemptedAt:"2026-08-19T09:18:00.000Z",authorityCommit:"older-scope-authority",reason:"bounded S15 targeted ledger-miss scope correction"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",batchHash,gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,ledgerMissReviewAttempts:1,ledgerMissScopeCorrectionAttempts:1,checkpointRebuildAttempts:1,checkpointMarkerAttempts:1,checkpointMarkerReplayAttempts:1,actionWindowAttempts:0},terminalMissRecovery:null}}},authority={ok:true,commit:"current-authority",pinnedAt:Date.parse("2026-08-19T09:15:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,true,"current approved authority may continue the exact action-window frontier after a prior typed scope receipt");assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 action-window frontier activation","authority handoff does not reopen semantic or acquisition work");fs.rmSync(r,{recursive:true,force:true});}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-18T15:46:30.474Z",gapTaxonomy:{reviewNotCompleted:150}},job={state:{status:"failed-nonretryable",failure,qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:0}}}},authority={ok:true,commit:"after-checkpoint-rebuild-fix",pinnedAt:Date.parse("2026-08-18T15:47:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"checkpoint loss with a large typed gap may run one bounded rebuild");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 checkpoint-rebuild recovery","checkpoint rebuild reason is explicit");assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:1,checkpointMarkerAttempts:1,checkpointMarkerReplayAttempts:1}}}},{...authority,pinnedAt:Date.parse("2026-08-18T15:47:00.000Z")}).eligible,false,"checkpoint rebuild remains one-shot");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-18T15:51:15.547Z",gapTaxonomy:{reviewNotCompleted:150}},job={state:{status:"failed-nonretryable",failure,qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:1,checkpointMarkerAttempts:0}}}},authority={ok:true,commit:"after-checkpoint-marker-fix",pinnedAt:Date.parse("2026-08-18T15:52:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"marker-consumption loss may run one bounded correction");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 checkpoint-marker correction","marker correction reason is explicit");assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:1,checkpointMarkerAttempts:1,checkpointMarkerReplayAttempts:1}}}},{...authority,pinnedAt:Date.parse("2026-08-18T15:52:00.000Z")}).eligible,false,"marker correction remains one-shot");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-18T15:55:22.408Z",gapTaxonomy:{reviewNotCompleted:150}},job={state:{status:"failed-nonretryable",failure,qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:1,checkpointMarkerAttempts:1,checkpointMarkerReplayAttempts:0}}}},authority={ok:true,commit:"after-checkpoint-marker-replay-fix",pinnedAt:Date.parse("2026-08-18T15:56:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"marker replay may run one bounded correction after the marker projection fix");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 checkpoint-marker replay","marker replay reason is explicit");assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:1,checkpointMarkerAttempts:1,checkpointMarkerReplayAttempts:1}}}},{...authority,pinnedAt:Date.parse("2026-08-18T15:56:00.000Z")}).eligible,false,"marker replay remains one-shot");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-18T16:05:00.000Z",gapTaxonomy:{videoActionWindowMissing:9,globalAssignmentConflict:1}},job={state:{status:"failed-nonretryable",failure,qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:1,checkpointMarkerAttempts:1,checkpointMarkerReplayAttempts:1,actionWindowAttempts:0}}}},authority={ok:true,commit:"after-action-frontier-fix",pinnedAt:Date.parse("2026-08-18T16:06:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"one bounded action-window frontier activation is allowed when typed action gaps remain");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 action-window frontier activation","action-window recovery reason is explicit");assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{...job.state.qualityGapRecovery.typedRecovery,actionWindowAttempts:1}}}},{...authority,pinnedAt:Date.parse("2026-08-18T16:06:00.000Z")}).eligible,false,"action-window frontier activation remains one-shot");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-18T20:12:40.082Z",engineContract:{commit:"old-engine"},gapTaxonomy:{illustrativeImageTerminal:1,rawKinds:{semantic_exhausted:1}}},failureFingerprint=crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex"),job={state:{status:"failed-nonretryable",failure,lastProgressStage:"S14",qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:1,checkpointMarkerAttempts:1,checkpointMarkerReplayAttempts:1,actionWindowAttempts:1},terminalMissRecovery:null}}},authority={ok:true,commit:"after-selective-terminal-fix",pinnedAt:Date.parse("2026-08-18T20:20:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"a newer protected contract may consume the image-only selective terminal subset");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 selective terminal residual recovery","selective terminal recovery reason is explicit");assert.equal(terminalRepairEligibility(job,{...authority,pinnedAt:Date.parse("2026-08-18T20:12:40.082Z")}).eligible,false,"selective terminal recovery cannot predate the exhausted boundary");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-18T20:20:01.000Z",authorityCommit:authority.commit,failureFingerprint}}},authority).eligible,false,"selective terminal recovery is one-shot per authority");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-18T20:12:40.082Z",gapTaxonomy:{illustrativeImageTerminal:0,rawKinds:{semantic_exhausted:1}}},job={state:{status:"failed-nonretryable",failure,lastProgressStage:"S14",qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:1,checkpointMarkerAttempts:1,checkpointMarkerReplayAttempts:1,actionWindowAttempts:1},terminalMissRecovery:null}}},authority={ok:true,commit:"after-selective-terminal-fix",pinnedAt:Date.parse("2026-08-18T20:20:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.notEqual(terminalRepairEligibility(job,authority).reason,"bounded S15 selective terminal residual recovery","semantic residuals without eligible illustrative image gaps do not enter selective terminal recovery");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T00:25:34.898Z"},job={state:{status:"failed-nonretryable",failure,lastProgressStage:"S14",terminalRecovery:{reason:"bounded S15 post-frontier materialization follow-up"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted"}}}},authority={ok:true,commit:"after-sparse-coverage-fix",pinnedAt:Date.parse("2026-08-19T07:30:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"a newer protected contract may run one sparse provider-coverage repair");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 sparse provider-coverage repair","coverage repair reason is explicit");assert.equal(terminalRepairEligibility(job,{...authority,pinnedAt:Date.parse("2026-08-19T00:25:34.898Z")}).eligible,false,"coverage repair cannot predate the exhausted boundary");const postAssignment={...job,state:{...job.state,terminalRecovery:{reason:"bounded S15 distinct assignment continuation"},qualityGapRecovery:{...job.state.qualityGapRecovery,coverageRecovery:{attempts:1}}}};assert.equal(terminalRepairEligibility(postAssignment,authority).reason,"bounded S15 sparse provider-coverage repair","an unconsumed sparse coverage plan survives the exact assignment reconciliation");const consumed={...postAssignment,state:{...postAssignment.state,qualityGapRecovery:{...postAssignment.state.qualityGapRecovery,coverageRecovery:{attempts:1,completedAt:"2026-08-19T12:00:00.000Z"},typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:1,checkpointMarkerAttempts:1,checkpointMarkerReplayAttempts:1,actionWindowAttempts:1}}}};assert.notEqual(terminalRepairEligibility(consumed,authority).reason,"bounded S15 sparse provider-coverage repair","coverage repair is one-shot only after its completion receipt is persisted");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-18T20:30:00.000Z",gapTaxonomy:{illustrativeImageTerminal:1,rawKinds:{semantic_exhausted:1}}},job={state:{status:"failed-nonretryable",failure,lastProgressStage:"S14",terminalRecovery:{attemptedAt:"2026-08-18T20:25:00.000Z",authorityCommit:"same-authority",reason:"bounded S15 typed frontier activation"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted"},terminalMissRecovery:null}}},authority={ok:true,commit:"same-authority",pinnedAt:Date.parse("2026-08-18T20:00:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 selective terminal residual recovery","frontier follow-up consumes the same delegated authority without a second gate");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"review-quality widening budget exhausted after 6/2 bounded cycle(s); 38 gap(s) remain in assets\\history\\_review\\shortlist_gaps.json",recordedAt:"2026-08-19T08:12:28.000Z",engineContract:{commit:"before-provider-defer-fix"}},job={state:{status:"failed-nonretryable",lastProgressStage:"S14",failure,qualityGapRecovery:{exhausted:true,coverageIncomplete:true,coverageRecovery:{attempts:1,maxAttempts:1},terminalMissRecovery:null}}},authority={ok:true,commit:"after-provider-defer-fix",pinnedAt:Date.parse("2026-08-19T08:13:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"mixed S15 transport/residual exhaustion reopens only as provider defer");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 provider-coverage defer","mixed S15 provider defer reason is explicit");assert.equal(terminalRepairEligibility(job,{...authority,pinnedAt:Date.parse("2026-08-19T08:12:28.000Z")}).eligible,false,"provider defer cannot use approval at the terminal failure boundary");const fingerprint=crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-19T08:13:01.000Z",failureFingerprint:fingerprint,authorityCommit:authority.commit},terminalRecoveryProgress:{deferredAt:"2026-08-19T08:12:29.000Z"}}},authority).eligible,false,"already deferred mixed state cannot reopen the provider bridge");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T08:39:04.030Z",engineContract:{commit:"b25e42f"}},job={state:{status:"failed-nonretryable",lastProgressStage:"S14",failure,terminalRecovery:{attemptedAt:"2026-08-19T08:38:43.610Z",authorityCommit:"b25e42f",reason:"bounded S15 typed residual queue boundary",failureFingerprint:"prior-failure"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:0,frontierOnlyAttempts:0,ledgerHydrationAttempts:0,checkpointRebuildAttempts:0,checkpointMarkerAttempts:0,checkpointMarkerReplayAttempts:0,actionWindowAttempts:0},terminalMissRecovery:null}}},authority={ok:true,commit:"b25e42f",pinnedAt:Date.parse("2026-08-19T08:38:18.346Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"same approved engine may continue the next bounded typed frontier");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 typed frontier activation","typed continuation selects the next bounded route without another gate");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T08:39:04.030Z"},job={state:{status:"failed-nonretryable",lastProgressStage:"S14",failure,qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",typedRecovery:{status:"exhausted",repairAttempts:0,frontierOnlyAttempts:0,ledgerHydrationAttempts:0,checkpointRebuildAttempts:0,checkpointMarkerAttempts:0,checkpointMarkerReplayAttempts:0,assignmentActionAttempts:1,actionWindowAttempts:1}}}},authority={ok:true,commit:"current-residual-authority",pinnedAt:Date.parse("2026-08-19T08:40:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,false,"consumed assignment and action routes block generic S15 frontier fallback even when legacy repair counters are zero");}

{const r=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-selective-compat-")),batchHash="legacy-current-batch";fs.mkdirSync(path.join(r,"assets","history","_review"),{recursive:true});fs.writeFileSync(path.join(r,"assets","history","_review","candidates.json"),JSON.stringify({schemaVersion:2,episode:"EP742",batchHash,items:{}}));const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"selective terminal residual proof found no eligible illustrative image gaps",recordedAt:"2026-08-19T08:41:22.850Z",batchHash,gapTaxonomy:{illustrativeImageTerminal:0,providerCoverageIncomplete:0,providerDeferred:0,rightsOrTechnicalFailure:0,evidenceRequired:0,factualImageSourceRequired:0,reviewNotCompleted:0,globalAssignmentConflict:3,videoActionWindowMissing:0,semantic:31}},job={episode:"EP742",state:{status:"failed-nonretryable",failure,lastProgressStage:"S14",terminalRecovery:{attemptedAt:"2026-08-19T08:41:19.956Z",authorityCommit:"old-selective-fix",reason:"bounded S15 selective terminal residual recovery"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",batchHash,gapFile:"assets/history/_review/shortlist_gaps.json",coverageIncomplete:false,typedRecovery:{status:"exhausted",repairAttempts:0,frontierOnlyAttempts:0,ledgerHydrationAttempts:0,checkpointRebuildAttempts:0,checkpointMarkerAttempts:0,checkpointMarkerReplayAttempts:0,actionWindowAttempts:0},terminalMissRecovery:null}}},authority={ok:true,commit:"new-selective-guard",pinnedAt:Date.parse("2026-08-19T08:44:11.229Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,true,"the persisted pre-guard no-eligible outcome re-enters the bounded typed frontier once");assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 typed frontier activation","compatibility bridge routes only to typed frontier activation");assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,true,"current candidate batch proof is required");assert.equal(terminalRepairEligibility(job,{...authority,pinnedAt:Date.parse("2026-08-19T08:41:22.850Z")},{root:r}).eligible,false,"compatibility bridge requires newer authority");assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{status:"exhausted",repairAttempts:1}}}},authority,{root:r}).eligible,false,"compatibility bridge cannot recur after typed work");fs.rmSync(r,{recursive:true,force:true});}

// Windows launcher regression coverage. These routes use a temp package or injected
// child, never a production package, provider, model, renderer, or episode.
{const captured=[];const launcher=createNpmPackageLauncher({root, npmExecPath:"C:/fixture/npm-cli.js",nodePath:"node-fixture",spawn:(file,args,options)=>{captured.push({file,args,options});return {status:0,signal:null};}});assert.equal(launcher.run({packageScript:"fixture:probe",argv:["space value","; never shell text"]}).status,0,"42 safe npm launcher accepts structured argv");assert.deepEqual(captured[0].args,["C:/fixture/npm-cli.js","run","fixture:probe","--","space value","; never shell text"],"43 npm launcher sends argv without shell reconstruction");assert.equal(captured[0].options.shell,undefined,"44 safe npm launcher never enables shell:true");}
{const synthetic={status:null,signal:null,error:{code:"EINVAL",errno:-4071,syscall:"spawnSync npm.cmd",message:"spawnSync npm.cmd EINVAL"}},failure=packageFailure(synthetic,"prepare:episode",{kind:"package"});assert.equal(failure.classification,"engine-not-ready","45 unstarted child is engine-not-ready");assert.match(failure.error,/launch failed \[EINVAL\]/,"46 spawn error preserves real process code");}
// Every integrity tier blocks ordinary autopilot until explicit adoption; resolving readiness is read-only.
{const fixtureEpisode=assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]),map={stages:[]},gate=(hard,auto)=>{
  const identity={ok:false,driftedHardcoded:hard,driftedAuto:auto,manifest:{commit:"fixture-adopted-head"},reason:"drift"},identityBefore=JSON.stringify(identity);
  const executor=createAutopilotExecutor({root,npmExecPath:"C:/fixture/npm-cli.js",inspectGate:()=>identity});
  return {executor,identity,identityBefore};
},autoCase=gate([], ["build/tools/fetch_history_media.mjs"]),hardcodedCase=gate(["build/tools/verify_final_media.mjs"],[]);
  assert.equal(autoCase.executor.resolve({episode:fixtureEpisode,map})?.id,"ENGINE_GATE","AUTO-only drift blocks the stage loop");
  assert.equal(hardcodedCase.executor.resolve({episode:fixtureEpisode,map})?.id,"ENGINE_GATE","HARDCODED drift blocks the stage loop");
  assert.equal(JSON.stringify(autoCase.identity),autoCase.identityBefore,"ordinary autopilot does not change AUTO gate identity");
  assert.equal(JSON.stringify(hardcodedCase.identity),hardcodedCase.identityBefore,"ordinary autopilot does not change HARDCODED gate identity");}
{const startup=results=>{let call=0;return createAutopilotExecutor({root,npmExecPath:"C:/fixture/npm-cli.js",inspectGate:()=>({ok:true}),arbitrateEpisode:()=>({episode:"EP801",authority:"active-job",jobId:"fixture-job"}),spawn:(_file,args)=>{assert.equal(args[1],"run","startup uses npm run argv");return results[call++];}}).startup({jobDir:root,job:{jobId:"fixture-job",episode:"EP801",inputs:{audio:"audio.mp3",script:"script.md"}},policy:{productionMode:"codex-only"}});};let result=startup([{status:null,error:{code:"EINVAL",message:"spawn EINVAL"}}]);assert.equal(result.classification,"engine-not-ready","47 prepare spawn failure is engine-not-ready");assert.equal(statusForFailure(result.classification),"blocked-infrastructure","48 prepare spawn failure blocks infrastructure");result=startup([{status:0},{status:0},{status:1}]);assert.equal(result.ok,false,"mode nonzero reaches real startup mode path after doctor and prepare");assert.equal(result.classification,"engine-not-ready","49 mode nonzero is engine-not-ready");assert.equal(statusForFailure(result.classification),"blocked-infrastructure","50 mode nonzero blocks infrastructure");const validator=startup([{status:0},{status:1}]);assert.equal(validator.classification,"episode-repairable","51 prepare validator nonzero remains episode-repairable");assert.equal(statusForFailure(validator.classification),"repair-required","52 prepare validator nonzero requires repair");}
{const fakePs1=path.join(root,"fake codex.ps1"),fakeExe=path.join(root,"fake codex.exe"),fakeCmd=path.join(root,"fake codex.cmd"),spaceDir=path.join(root,"launcher with spaces"),spacePs1=path.join(spaceDir,"codex.ps1");fs.mkdirSync(spaceDir);for(const file of [fakePs1,fakeExe,fakeCmd,spacePs1])fs.writeFileSync(file,"# fixture");let resolved=resolveCodexLauncher({configuredPath:fakePs1,platform:"win32"});assert.equal(resolved.executable,"powershell.exe","53 configured Codex ps1 resolves through PowerShell");assert.deepEqual(resolved.prefixArgs.slice(0,5),["-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File"],"54 Codex PowerShell launch uses argv, not source text");assert.equal(resolved.prefixArgs[5],fakePs1,"55 explicit ps1 remains exact argv");resolved=resolveCodexLauncher({configuredPath:fakeExe,platform:"win32"});assert.equal(resolved.executable,fakeExe,"56 explicit exe launches directly");resolved=resolveCodexLauncher({configuredPath:fakeCmd,platform:"win32"});assert.equal(resolved.runnable,false,"57 explicit cmd fails closed");const lookup=query=>({status:0,stdout:query==="codex.exe"?"":query==="codex.ps1"?`${spacePs1}\r\n`:""});resolved=resolveCodexLauncher({configuredPath:"",platform:"win32",where:lookup});assert.equal(resolved.launcher,spacePs1,"58 fallback ps1 keeps resolved absolute path");assert.equal(resolved.executable,"powershell.exe","59 fallback ps1 uses PowerShell");resolved=resolveCodexLauncher({configuredPath:"",platform:"win32",where:query=>({status:0,stdout:query==="codex.exe"?`${fakeExe}\n`:""})});assert.equal(resolved.launcher,fakeExe,"60 fallback exe keeps resolved absolute path");assert.equal(resolved.executable,fakeExe,"61 fallback exe is native");resolved=resolveCodexLauncher({configuredPath:"",platform:"win32",where:query=>({status:0,stdout:query==="codex.cmd"?`${fakeCmd}\n`:""})});assert.equal(resolved.runnable,false,"62 cmd-only fallback fails closed");assert.notEqual(resolved.launcher,"codex","63 cmd-only fallback never returns bare codex");resolved=resolveCodexLauncher({configuredPath:"",platform:"win32",where:()=>({status:1,stdout:""})});assert.equal(resolved.found,false,"64 missing fallback is unavailable");const source=fs.readFileSync(path.join(process.cwd(),"build/tools/lib/autopilot_supervisor.mjs"),"utf8");assert(!source.includes("shell:true"),"65 resolver never enables shell:true");fs.rmSync(path.dirname(spacePs1),{recursive:true,force:true});for(const file of [fakePs1,fakeExe,fakeCmd])fs.rmSync(file);}
if(process.env.npm_execpath){const r=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-npm-launch-")),scripts=Object.fromEntries(["prepare:episode","mode","preflight","fixture:workflow","fixture:recovery"].map(name=>[name,"node probe.mjs"]));fs.writeFileSync(path.join(r,"package.json"),JSON.stringify({scripts}));fs.writeFileSync(path.join(r,"probe.mjs"),"import fs from 'node:fs'; fs.writeFileSync('argv.json', JSON.stringify(process.argv.slice(2)));\n");const launcher=createNpmPackageLauncher({root:r,stdio:"pipe"}),result=launcher.run({packageScript:"prepare:episode",argv:["space value","; literal"]});assert.equal(result.status,0,"53 actual npm_execpath launcher runs a harmless temp startup package");assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r,"argv.json"),"utf8")),["space value","; literal"],"54 actual npm package receives exact argv including spaces");for(const name of ["mode","preflight","fixture:workflow","fixture:recovery"])assert.equal(launcher.run({packageScript:name,argv:[]}).status,0,`55 ${name} uses the same safe npm authority`);fs.rmSync(r,{recursive:true,force:true});}

// Final-proof fixtures: every run is an in-memory/temp-directory supervisor execution. No route
// invokes a provider, real model, renderer, or production episode.
const proofRoot=()=>{const r=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-proof-"));fs.mkdirSync(path.join(r,".git"));const put=(relative,value)=>{const file=path.join(r,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2));},creativeAuthor={schemaVersion:1,adapter:"llm-client",implementationAdapter:"llm-client",maxCallsPerEpisode:{"creative-storyboard-intent-draft":1},failClosed:true,cacheByInputHash:true};put("production/SUPERVISOR_POLICY.json",{schemaVersion:1,productionMode:"codex-only",intakeRoot:"production/inbox",activeRoot:"production/jobs",completedRoot:"production/completed",retryLimit:3,noProgressLimit:2,leaseTimeoutSeconds:30,costPolicy:"build/config/llm_routing.json",reasoning:{tier:"cheap",codexModel:"fixture-cheap-model",allowHeavyEscalation:false},creativeAuthor});put("build/config/llm_routing.json",{ceilings:{productionCeiling:"cheap"},creativeAuthorRouteAllowlist:["claude-local/claude-opus-5-5"],tasks:{"creative-storyboard-intent-draft":{provider:"claude-local",model:"claude-opus-5-5",maxTokens:4000}}});fs.mkdirSync(path.join(r,"build","schemas"),{recursive:true});fs.copyFileSync(path.join(process.cwd(),"build","schemas","creative_author_policy.schema.json"),path.join(r,"build","schemas","creative_author_policy.schema.json"));fs.copyFileSync(path.join(process.cwd(),"build","config","failure_policy.json"),path.join(r,"build","config","failure_policy.json"));fs.copyFileSync(path.join(process.cwd(),"build","config","delivery_profiles.json"),path.join(r,"build","config","delivery_profiles.json"));fs.copyFileSync(path.join(process.cwd(),"build","schemas","failure_policy.schema.json"),path.join(r,"build","schemas","failure_policy.schema.json"));put("production/EXECUTION_MAP.json",{stages:[]});return r;};
{
  const r=proofRoot(),relative="build/analytics/llm_spend.jsonl",before=new Map(),after=new Map();
  const ledger=path.join(r,relative);fs.mkdirSync(path.dirname(ledger),{recursive:true});fs.writeFileSync(ledger,`${JSON.stringify({at:new Date().toISOString(),task:"creative-storyboard-intent-draft",episode:"EP777",provider:"claude-local",model:"claude-opus-5-5",creativeCallReservation:true,outcome:"reserved"})}\n`);
  after.set(relative,sha256File(r,relative));
  const result={launcher:"llm-client-creative-author",infrastructureWrites:[{path:relative,beforeSha256:null,afterSha256:after.get(relative)}]};
  const verified=removeVerifiedWorkerInfrastructure({root:r,result,before,after,changed:[relative,"build/tools/hostile.mjs"]});
  assert.equal(verified.ok,true,"creative-author spend-ledger writes are hash-verified infrastructure evidence");
  assert.deepEqual(verified.changed,["build/tools/hostile.mjs"],"the allow-listed ledger write is removed while unrelated protected mutations remain visible");
  assert.equal(removeVerifiedWorkerInfrastructure({root:r,result:{...result,infrastructureWrites:[{...result.infrastructureWrites[0],path:"build/tools/hostile.mjs"}]},before,after,changed:[relative]}).ok,false,"creative-author route cannot declare another infrastructure path");
  fs.rmSync(r,{recursive:true,force:true});
}
{
  const r=fs.mkdtempSync(path.join(os.tmpdir(),"creative-agent-space-no-quota-marker-")),jobDir=path.join(r,"production/jobs/creative-route-job");
  const routing={creativeAuthorRouteAllowlist:["claude-local/claude-opus-5-5"],tasks:{"creative-media-plan-intent-draft":{provider:"claude-local",model:"claude-opus-5-5",maxTokens:16000}}};
  const routingFile=path.join(r,"build/config/llm_routing.json");fs.mkdirSync(path.dirname(routingFile),{recursive:true});fs.writeFileSync(routingFile,JSON.stringify(routing));
  const marker=path.join(r,".tmp/codex_quota_exhausted_until");assert.equal(fs.existsSync(marker),false,"fixture starts without a Codex quota marker");
  let launched=null;
  const adapter=createReasoningAdapter({root:r,env:{},resolveLauncher:()=>{throw new Error("creative route must not resolve Codex CLI")},spawn:(_file,args)=>{launched=args;const output=args[args.indexOf("--output")+1];fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify({ok:true}));return {status:0,stdout:"",stderr:""};}});
  const result=adapter.run({episode:"EP777",jobId:"creative-route-job",jobDir,runId:"creative-route-run",stage:"S09",workflowStep:{id:"author-media-plan-intent"},creativeAuthorTask:"creative-media-plan-intent-draft",model:{adapter:"llm-client",provider:"claude-local",model:"claude-opus-5-5",maxOutputTokens:16000},allowedArtifacts:["build/media_plan_creative_intent.json"]});
  assert.equal(result.ok,true,"explicit S09 Agent.Space route dispatches with no Codex quota marker");
  assert.equal(launched[0],path.join(r,"build/tools/creative_author_bridge.mjs"),"creative route launches the llm-client bridge directly");
  assert.equal(fs.existsSync(marker),false,"Agent.Space creative routing does not create or depend on a Codex quota marker");
  fs.rmSync(r,{recursive:true,force:true});
}
{const r=proofRoot(),put=(relative,value)=>{const file=path.join(r,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2));},request={schemaVersion:1,episode:"EP742",batchHash:"batch-frontier",pairs:[{name:"beat_one",candidateId:"provider:one"}]};put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash:"batch-frontier",items:{beat_one:{candidates:[{id:"provider:one"}]}}});put("assets/history/_review/frontier_expansion.json",request);const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T00:06:00.000Z",gapTaxonomy:{reviewNotCompleted:0}},job={episode:"EP742",state:{status:"failed-nonretryable",lastProgressStage:"S08",failure,terminalRecovery:{reason:"bounded S15 ledger-hydration frontier activation",attemptedAt:"2026-08-19T00:03:45.000Z",authorityCommit:"old-authority"},materializationRecovery:{stage:"S14",completedAt:"2026-08-18T17:00:47.734Z",requestSha256:"old-request-sha"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",outcomeRebind:{status:"applied",newBatchHash:"batch-frontier"},terminalMissRecovery:null,typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:0,checkpointMarkerAttempts:0,checkpointMarkerReplayAttempts:0,actionWindowAttempts:0}}}},authority={ok:true,commit:"new-frontier-bridge",pinnedAt:Date.parse("2026-08-19T00:07:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,true,"a newer delegated authority may consume a current post-frontier materialization request");assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 post-frontier materialization continuation","post-frontier continuation reason is explicit");assert.equal(terminalRepairEligibility(job,authority).eligible,false,"continuation requires the current request proof, not only typed state");put("assets/history/_review/frontier_expansion.json",{...request,batchHash:"stale-batch"});assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,false,"stale frontier requests cannot reopen S15");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot(),put=(relative,value)=>{const file=path.join(r,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2));},request={schemaVersion:1,episode:"EP742",batchHash:"batch-followup",pairs:[{name:"beat_one",candidateId:"provider:one"}]};put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash:"batch-followup",items:{beat_one:{candidates:[{id:"provider:one"}]}}});put("assets/history/_review/frontier_expansion.json",request);const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T00:21:39.000Z",gapTaxonomy:{reviewNotCompleted:0}},job={episode:"EP742",state:{status:"failed-nonretryable",failure,terminalRecovery:{reason:"bounded S15 post-frontier materialization continuation",attemptedAt:"2026-08-19T00:18:25.000Z",authorityCommit:"older-authority"},terminalRecoveryHistory:[],materializationRecovery:{stage:"S14",completedAt:"2026-08-19T00:18:00.000Z",requestSha256:"old-request-sha"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",outcomeRebind:{status:"applied",newBatchHash:"batch-followup"},terminalMissRecovery:null,typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:0,checkpointMarkerAttempts:0,checkpointMarkerReplayAttempts:0,actionWindowAttempts:0}}}},authority={ok:true,commit:"followup-authority",pinnedAt:Date.parse("2026-08-19T00:22:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 post-frontier materialization follow-up","one capped follow-up is allowed for a new current request");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecoveryHistory:[{reason:"bounded S15 post-frontier materialization continuation"}]}},authority,{root:r}).eligible,false,"a second post-frontier follow-up is refused after the history guard");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();fs.writeFileSync(path.join(r,"proof.txt"),"proof");fs.mkdirSync(path.join(r,"production/jobs/job-777"),{recursive:true});fs.writeFileSync(path.join(r,"production/jobs/job-777/job.json"),JSON.stringify({jobId:"job-777",episode:"EP777",state:{status:"running"}}));fs.mkdirSync(path.join(r,"build"),{recursive:true});fs.writeFileSync(path.join(r,"build/episode_cursor.json"),JSON.stringify({schemaVersion:2,episode:"EP777"}));const tracker=beginStage("indexed-terminal",{root:r,episode:"EP777"});tracker.complete({evidence:["proof.txt"]});const journal=readStageJournal(r),indexed=journal.terminalIndex?.EP777?.["indexed-terminal"];assert.equal(indexed?.event,"completed","beginStage persists terminal completion outside rolling history");assert.equal(indexed?.evidence?.[0]?.sha256,sha256File(r,"proof.txt"),"terminal index retains producing evidence hash");fs.rmSync(r,{recursive:true,force:true});}
// A sandbox owner that cannot launch the reasoning engine releases exactly its own
// lease and exits watch ownership. A healthy replacement then takes the recorded
// handoff without deleting the lease or stealing any live, unreleased owner.
{const r=proofRoot(),put=(relative,value)=>{const file=path.join(r,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value));};put("production/inbox/sandbox-engine/n.mp3","audio");put("production/inbox/sandbox-engine/s.md","x".repeat(600));put("production/inbox/sandbox-engine/job.json",{jobId:"sandbox-engine",episode:"EP777",inputs:{audio:"n.mp3",script:"s.md"}});const workflow={id:"S06",outerSupervisor:{workflow:[{id:"author",kind:"author",artifact:"research/EP###/queries.json"}]}},sandbox=new AutopilotSupervisor({root:r,executor:{startup:()=>({ok:true}),resolve:()=>workflow},reasoningAdapter:{run:()=>({ok:false,classification:"engine-not-ready",error:"sandbox EPERM"})},instanceId:"sandbox-owner",processId:41001,isProcessAlive:()=>true});const result=sandbox.run({relinquishOnEngineNotReady:true});assert.equal(result.status,"relinquished","engine-not-ready owner relinquishes instead of remaining a watch blocker");const jobDir=path.join(r,"production/jobs","sandbox-engine"),ownerFile=path.join(jobDir,".supervisor-lease","owner.json"),released=JSON.parse(fs.readFileSync(ownerFile,"utf8"));assert.equal(released.released,true,"owner-controlled release is durable");assert.deepEqual(released.release,{instanceId:"sandbox-owner",pid:41001,reason:"engine-not-ready",releasedAt:released.release.releasedAt},"release records the actual owner and reason");const rival=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"healthy-owner",processId:41002,isProcessAlive:()=>true});assert.equal(rival.releaseLease(jobDir,"engine-not-ready"),null,"another live supervisor cannot release the owner's lease");assert.equal(rival.acquireLease(jobDir,{},racePolicy),true,"released live owner hands off without manual lease deletion");sandbox.heartbeat(jobDir);assert.equal(JSON.parse(fs.readFileSync(ownerFile,"utf8")).instanceId,"healthy-owner","released former owner cannot resume heartbeats after handoff");fs.rmSync(r,{recursive:true,force:true});}
{// One supervisor instance may release, reclaim and release the same job again; the second handoff must not
 // collide with the first archive (it deadlocked Video 1: every pass returned "leased", 2026-09-26).
 const r=proofRoot(),dir=path.join(r,"production/jobs","double-release");fs.mkdirSync(dir,{recursive:true});
 const owner=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"twice",processId:43001,isProcessAlive:()=>true});
 let t=Date.parse("2026-09-26T17:40:00Z");owner.now=()=>t;
 assert.equal(owner.acquireLease(dir,{},racePolicy),true);owner.releaseLease(dir,"terminal-repair-ineligible");
 assert.equal(owner.acquireLease(dir,{},racePolicy),true,"the releasing instance can reclaim its own released lease");t+=300000;owner.releaseLease(dir,"terminal-repair-ineligible");
 const next=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"next",processId:43002,isProcessAlive:()=>true});
 assert.equal(next.acquireLease(dir,{},racePolicy),true,"a second release by the same instance hands off instead of deadlocking");
 fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot(),dir=path.join(r,"production/jobs","malformed-release");fs.mkdirSync(path.join(dir,".supervisor-lease"),{recursive:true});fs.writeFileSync(path.join(dir,".supervisor-lease","owner.json"),JSON.stringify({instanceId:"A",pid:42001,heartbeatAt:new Date().toISOString(),released:true,release:{instanceId:"B",pid:42001,reason:"engine-not-ready",releasedAt:new Date().toISOString()}}));const contender=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"B",processId:42002,isProcessAlive:()=>false});assert.equal(contender.acquireLease(dir,{},racePolicy),false,"PID-reuse or malformed release provenance fails closed");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot(),dir=path.join(r,"production/jobs","unknown-liveness");fs.mkdirSync(path.join(dir,".supervisor-lease"),{recursive:true});fs.writeFileSync(path.join(dir,".supervisor-lease","owner.json"),JSON.stringify({instanceId:"unknown",pid:43001,heartbeatAt:"1970-01-01T00:00:00.000Z"}));const contender=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"contender",processId:43002,now:()=>Date.parse("2026-08-14T00:00:00.000Z"),isProcessAlive:()=>true});assert.equal(contender.acquireLease(dir,{},racePolicy),false,"unknown liveness is treated as live and fails closed");fs.rmSync(r,{recursive:true,force:true});}
const writeAt=(r,relative,value="{}")=>{const file=path.join(r,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value,null,2));};
function writeCurrentDeliveryFixture(r,episode){
  const put=(relative,value)=>writeAt(r,relative,value), profileEntry=loadDeliveryProfile(r), profile={...profileEntry.profile,id:profileEntry.id,sha256:profileEntry.sha256};
  const finalRelative=`videos/${episode}/${episode}_FINAL.mp4`, chapterRelative=`videos/${episode}/chapters/a/render.mp4`,
    uploadRelative=`videos/${episode}/${episode}_UPLOAD_1440P.mp4`, finalSha=(put(finalRelative,"final"),sha256File(r,finalRelative));
  put("assets/TH_Converted.mp3","source audio");put(`videos/${episode}/chapters/a/input-audio.mp3`,`audio slice ${episode}`);put(`videos/${episode}/chapters/a/index.html`,"<main>fixture visual</main>");
  put(chapterRelative,"chapter render");
  const inputFingerprint=chapterFingerprint(r,path.dirname(path.join(r,chapterRelative))), chapterSha=sha256File(r,chapterRelative);
  put(`videos/${episode}/chapters/a/render_provenance.json`,{schemaVersion:1,episode,chapter:"a",outputSha256:chapterSha,inputFingerprint,fps:30,deliveryProfile:{id:profile.id,sha256:profile.sha256}});
  const concatRelative=`build/concat_manifest_${episode}.json`;
  put(concatRelative,{schemaVersion:1,episode,runId:"r",entries:[{id:"a",file:chapterRelative,sha256:chapterSha,expectedSeconds:60}],orderedChapterIds:["a"],totalExpectedSeconds:60});
  const video={codec_type:"video",codec_name:"h264",profile:"High",width:1920,height:1080,pix_fmt:"yuv420p",color_range:"tv",color_space:"bt709",color_primaries:"bt709",color_transfer:"bt709",avg_frame_rate:"30/1",r_frame_rate:"30/1",start_time:"0",duration:"60",nb_read_frames:"1800",bit_rate:"16000000"},
    audio={codec_type:"audio",codec_name:"aac",profile:"LC",sample_rate:"48000",channels:2,bit_rate:"320000",start_time:"0",duration:"60"},
    profileProbe={format:{duration:"60",start_time:"0"},video,audio}, uploadProbe={format:{duration:"60",start_time:"0"},video:{...video,width:2560,height:1440,bit_rate:"24000000"},audio};
  const sheetRelative=finalWatchthroughSheetPath(episode), frameRelative=`videos/${episode}/_final_watchthrough/turn-001.png`, frameSha=(put(frameRelative,"synthetic sampled pixels"),sha256File(r,frameRelative)),
    sourceHashes={[finalRelative]:finalSha}, sheet={schemaVersion:1,episode,producerRunId:"sample-producer",finalRelative,finalSha256:finalSha,sourceHashes,
      samples:[{beat:"turn",narration:"A counterweight transfers the load into the bridge frame.",intent:{visual_intent:"Show the bridge mechanism"},window:[0,60],frames:[{path:frameRelative,sha256:frameSha}]}]};
  put(sheetRelative,sheet);const sheetSha=sha256File(r,sheetRelative),reviewInputSha="d".repeat(64);
  put(FINAL_WATCHTHROUGH_REVIEW,{schemaVersion:1,episode,reviewerRunId:"independent-review",producerRunId:sheet.producerRunId,finalSha256:finalSha,reviewSheetSha256:sheetSha,sourceHashes,inputHashes:{turn:reviewInputSha},
    verdicts:[{beat:"turn",frames:sheet.samples[0].frames,verdict:"PASS",narrationVisualMatch:true,textOverflow:false,observedNarration:"A counterweight and bridge frame are visible.",
      note:"shows: a counterweight beside the bridge | narration: the visible hardware supports the spoken mechanism | verdict because: the sampled final frame matches the described transfer",reviewInputSha256:reviewInputSha,authoredBy:{model:"synthetic-independent-reviewer"}}]});
  const reviewSha=sha256File(r,FINAL_WATCHTHROUGH_REVIEW);
  put(FINAL_WATCHTHROUGH_PASS,{schemaVersion:1,episode,status:"PASS",finalSha256:finalSha,producerRunId:sheet.producerRunId,reviewerRunId:"independent-review",
    reviewSheet:{path:sheetRelative,sha256:sheetSha},review:{path:FINAL_WATCHTHROUGH_REVIEW,sha256:reviewSha},sampleCount:sheet.samples.length,sourceHashes});
  const passSha=sha256File(r,FINAL_WATCHTHROUGH_PASS), music="assets/audio/music/music_manifest.json",sfx="assets/audio/sfx/generated_sfx_manifest.json",mix=`build/audio_mix_${episode}.json`;
  put(music,{episode,cues:[]});put(sfx,{episode,cues:[]});put(mix,{episode,outputSha256:finalSha,musicManifest:music,musicManifestSha256:sha256File(r,music),sfxManifest:sfx,sfxManifestSha256:sha256File(r,sfx),files:[]});
  put(uploadRelative,"synthetic 1440p upload master");
  put("build/final_media_pass.json",{schemaVersion:2,episode,runId:"r",final:finalRelative,finalSha256:finalSha,durationSeconds:60,concatManifest:concatRelative,concatManifestSha256:sha256File(r,concatRelative),
    audio:{mixAttestation:mix,mixAttestationSha256:sha256File(r,mix),musicManifest:music,musicManifestSha256:sha256File(r,music),sfxManifest:sfx,sfxManifestSha256:sha256File(r,sfx)},
    deliveryProfile:{id:profile.id,path:profileEntry.path,sha256:profile.sha256},
    finalFileQa:{schemaVersion:1,status:"PASS",finalSha256:finalSha,profileSha256:profile.sha256,metrics:{ok:true,cadence:{constantFrameRate:true,packetFrameCount:1800,expectedFrameCount:1800},audioMetrics:{clipping:false,truePeakDbtp:-2},
      blackRunsSeconds:[],freezeRunsSeconds:[],probe:profileProbe,textOverflow:{status:"PASS",sampleCount:1,finalSha256:finalSha,reviewSha256:reviewSha}},
      assetClosure:{manifest:concatRelative,manifestSha256:sha256File(r,concatRelative),chapterCount:1,chapters:[{id:"a",path:chapterRelative,sha256:chapterSha,inputFingerprint,fps:30,width:1920,height:1080}]},
      finalWatchthrough:{path:FINAL_WATCHTHROUGH_PASS,sha256:passSha,sampleCount:1}},
    uploadMaster:{path:uploadRelative,sha256:sha256File(r,uploadRelative),bytes:fs.statSync(path.join(r,uploadRelative)).size,sourceSha256:finalSha,profileSha256:profile.sha256,videoBitRateKbps:24000,probe:uploadProbe}});
  const summary="# Run Summary\n## SLICE — PASS\n## AUDIT — PASS\n## RENDER — PASS\n## VISUALQA — PASS\n## CONCAT — PASS\n## YTMETA — PASS\n";
  put("build/RUN_SUMMARY.md",summary);put("build/run_summary_identity.json",{episode,stage:"S25",stageRunnerName:"outer-supervisor-guarded-assembly",assemblyRunId:"r",classification:"fresh-final-pass",runSummary:binding(r,"build/RUN_SUMMARY.md")});
  const semanticSheet=`build/semantic_qa/${episode}/review_sheet.json`;
  put(semanticSheet,{episode,producerRunId:"semantic-producer",sourceHashes:{},frames:[]});put("build/semantic_qa_pass.json",{episode,reviewSheetSha256:sha256File(r,semanticSheet),reviewerRunId:"semantic-reviewer",verdicts:[]});
  put("build/visual_qa_pass.json",{episode,status:"PASS",semanticEvidence:{passSha256:sha256File(r,"build/semantic_qa_pass.json")},renderHashes:[{file:chapterRelative,sha256:chapterSha}]});
  const packagingFixture=writePackagingFixture({root:r,episode,finalSha256:finalSha,durationSec:60});
  put("build/youtube_meta_pass.json",packagingFixture.metadata);
  put("build/run_summary_route.json",{episode,assemblyRunId:"r",runSummary:binding(r,"build/RUN_SUMMARY.md"),runSummaryIdentity:binding(r,"build/run_summary_identity.json"),classification:"fresh-final-pass",next:"S28"});
  const delivery=validateDeliveryInputs(r,episode), verification={schemaVersion:3,episode,status:"delivery-verified",assemblyRunId:"r",route:binding(r,"build/run_summary_route.json"),
    runSummary:binding(r,"build/RUN_SUMMARY.md"),runSummaryIdentity:binding(r,"build/run_summary_identity.json"),finalMediaPass:binding(r,"build/final_media_pass.json"),
    semanticQa:{...binding(r,"build/semantic_qa_pass.json"),reviewSheet:binding(r,delivery.semantic.sheetFile)},visualQa:binding(r,"build/visual_qa_pass.json"),metadata:binding(r,"build/youtube_meta_pass.json"),
    uploadMaster:binding(r,delivery.uploadMaster.path),finalWatchthrough:{pass:binding(r,FINAL_WATCHTHROUGH_PASS),reviewSheet:binding(r,delivery.watchthrough.sheetRelative),review:binding(r,FINAL_WATCHTHROUGH_REVIEW)},packaging:delivery.packaging,
    final:{path:delivery.final,sha256:delivery.media.finalSha256},executionMap:binding(r,"production/EXECUTION_MAP.json")};
  atomicJson(r,"build/delivery_verification.json",verification);
  const finalized=validateFinalization(r,episode);
  atomicJson(r,"build/delivery_complete.json",{schemaVersion:3,episode,status:"production-delivery-complete",assemblyRunId:"r",deliveryVerification:binding(r,"build/delivery_verification.json"),
    route:finalized.route,runSummary:finalized.runSummary,runSummaryIdentity:finalized.runSummaryIdentity,finalMediaPass:finalized.finalMediaPass,semanticQa:finalized.semanticQa,
    visualQa:finalized.visualQa,metadata:finalized.metadata,uploadMaster:finalized.uploadMaster,finalWatchthrough:finalized.finalWatchthrough,packaging:finalized.packaging,final:finalized.final,executionMap:finalized.executionMap});
  put("build/project_close.json",{});
}
const addAt=(r,id="proof-job",episode="EP777")=>{writeAt(r,`production/inbox/${id}/n.mp3`,`audio-${id}`);writeAt(r,`production/inbox/${id}/s.md`,"x".repeat(600));writeAt(r,`production/inbox/${id}/job.json`,{jobId:id,episode,inputs:{audio:"n.mp3",script:"s.md"}});};
const stage=id=>({id,unattended:{safe:true},stageRunnerName:id,name:id});
const jobAt=(r,id="proof-job")=>JSON.parse(fs.readFileSync(path.join(r,"production/jobs",id,"job.json"),"utf8"));
const supervisorSideMap=()=>({stages:[
  {id:"S09",name:"media plan",stageRunnerName:"S09",requires:[],evidence:["build/S09.json"]},
  {id:"S10",name:"owned library",stageRunnerName:"S10",requires:["S09"],evidence:["build/S10.json"],unattended:{safe:true}},
  {id:"S11",name:"library review",stageRunnerName:"S11",requires:["S10"],evidence:["build/S11.json"],unattended:{safe:true}},
  {id:"S12",name:"candidates",stageRunnerName:"S12",requires:["S09"],evidence:["build/S12.json"],persistentSupervisor:{workflow:[{id:"source",kind:"remote-producer",packageScript:"history:candidates",args:[]}] }},
  {id:"S13",name:"shortlist",stageRunnerName:"S13",requires:["S12"],evidence:["build/S13.json"],unattended:{safe:true}},
],phases:[{id:"P5",name:"sourcing",steps:["S09","S10","S11","S12","S13"]}]});
const prepareSupervisorSideFixture=(r,id="side-lane-job")=>{
  const episode="EP742",inbox=path.join(r,"production/inbox",id),jobDir=path.join(r,"production/jobs",id);
  addAt(r,id,episode);fs.mkdirSync(path.dirname(jobDir),{recursive:true});fs.renameSync(inbox,jobDir);
  const job=JSON.parse(fs.readFileSync(path.join(jobDir,"job.json"),"utf8"));job.state={status:"claimed",startupComplete:true};fs.writeFileSync(path.join(jobDir,"job.json"),JSON.stringify(job));
  fs.copyFileSync(path.join(process.cwd(),"build/config/duration_budgets.json"),path.join(r,"build/config/duration_budgets.json"));
  writeAt(r,"build/config/supervisor_side_lane.json",{schemaVersion:1,enabled:true,stages:["S12"]});
  const map=supervisorSideMap();writeAt(r,"production/EXECUTION_MAP.json",map);writeAt(r,"build/S09.json",{valid:true});
  beginStage("S09",{root:r,episode}).complete({evidence:["build/S09.json"]});
  return {episode,jobDir,map};
};
{
  const map=supervisorSideMap();
  assert.deepEqual(sideLaneMainPeers(map,"S12"),["S10","S11"],"S12 side slot can overlap the independent main S10/S11 chain");
  assert.equal(assertSideLaneEvidenceDisjoint(map,["S12"]),true,"separate stage evidence paths pass startup overlap assertion");
  const overlap=structuredClone(map);overlap.stages.find(row=>row.id==="S10").evidence=["build/S12.json"];
  assert.throws(()=>assertSideLaneEvidenceDisjoint(overlap,["S12"]),/evidence overlap/,"a side/main evidence-path overlap fails startup closed");
  const r=proofRoot();
  try{
    const {episode,jobDir}=prepareSupervisorSideFixture(r),rowRecovery={stages:[{id:"S09",state:RecoveryState.COMPLETED_VALID},{id:"S12",state:RecoveryState.NOT_STARTED}]};
    const eligibility=sideLaneCanRunBeside({root:r,episode,map,recovery:rowRecovery,mainStageId:"S10",sideStageId:"S12"});
    assert.equal(eligibility.eligible,true,"valid plan dependency permits S12 alongside S10");
    assert.equal(sideLaneCanRunBeside({root:r,episode,map,recovery:{stages:[{id:"S09",state:RecoveryState.NOT_STARTED},{id:"S12",state:RecoveryState.NOT_STARTED}]},mainStageId:"S10",sideStageId:"S12"}).eligible,false,"S12 cannot start before its declared dependencies are valid");
    assert.deepEqual(readSupervisorSideLaneConfig(r),{schemaVersion:1,enabled:true,stages:["S12"]},"fixture alone enables the side slot");
    const alive=new Set(),events=[],sidePid=98271,mainSteps=[];
    const resolveBoundary=({episode,map})=>{const recovery=resolveRecovery({root:r,episode,map,journal:readStageJournal(r),gateState:{ok:true}}),row=recovery.firstRequired;return row?{...map.stages.find(item=>item.id===row.id),...row}:null;};
    const supervisor=new AutopilotSupervisor({root:r,isProcessAlive:pid=>Number(pid)===process.pid||alive.has(Number(pid)),spawnSideStage:(_exe,args,options)=>{assert.equal(options.shell,false,"side worker uses a shell-free child");assert(args.includes("S12")&&args.includes("S10"),"side worker binds its stage and main boundary");events.push("side:start");alive.add(sidePid);return {pid:sidePid,on(){},unref(){}};},executor:{resolve:resolveBoundary,refreshCursor:()=>({ok:true}),runRecoveryStep:({episode,stage:current})=>{events.push(`main:${current.id}`);mainSteps.push(current.id);writeAt(r,current.evidence[0],{stage:current.id});beginStage(current.stageRunnerName,{root:r,episode}).complete({evidence:current.evidence});return {ok:true};}},reasoningAdapter:{}});
    const first=supervisor.run();
    assert.equal(first.status,"waiting-side-stage","main P5 waits when its ordered boundary reaches active side S12");
    assert.deepEqual(mainSteps,["S10","S11"],"main sequence runs S10 and S11 while S12 occupies the side slot");
    assert.deepEqual(events,["side:start","main:S10","main:S11"],"side child starts before and remains concurrent with both main boundaries");
    const currentLease=readSupervisorSideLaneLease(jobDir,"S12");assert.equal(currentLease.lease.ownerPid,sidePid,"side slot records its own child lease owner");
    writeAt(r,"build/S12.json",{candidates:"current"});beginStage("S12",{root:r,episode}).complete({evidence:["build/S12.json"]});
    finishSideLaneLease({file:currentLease.file,runId:currentLease.lease.runId,stage:"S12",ownerPid:sidePid,status:"completed"});alive.delete(sidePid);
    const adopted=supervisor.run({stopBefore:"S13"});
    assert.equal(adopted.status,"stopped","main adopts the completed side result and reaches S13 without rerunning S12");
    assert.equal(adopted.stage,"S13");assert.equal(events.filter(event=>event==="side:start").length,1,"completed side evidence is not dispatched twice");
    clearSupervisorSideLaneLease({file:currentLease.file,lease:{runId:currentLease.lease.runId,stage:"S12"}});
  } finally {fs.rmSync(r,{recursive:true,force:true});}
}
{
  const r=proofRoot();
  try{
    const {jobDir}=prepareSupervisorSideFixture(r,"side-heartbeat-job"),lease=reserveSupervisorSideLaneLease({jobDir,job:jobAt(r,"side-heartbeat-job"),stage:"S12",supervisorPid:process.pid});
    updateSupervisorSideLaneLease({file:lease.file,runId:lease.lease.runId,stage:"S12",patch:{ownerPid:process.pid,status:"running"}});
    const env={AUTOPILOT_SIDE_LANE_LEASE:path.relative(r,lease.file).replaceAll("\\","/"),AUTOPILOT_SIDE_LANE_RUN_ID:lease.lease.runId,AUTOPILOT_SIDE_LANE_STAGE:"S12",AUTOPILOT_SIDE_LANE_OWNER_PID:String(process.pid)};
    assert.equal(heartbeatSupervisorSideLaneLeaseFromEnv(r,env,{stageRunnerPid:77704,journalStage:"history-candidates",stageRunId:"stage-run"}),true,"stage runner publishes its PID into the side lease immediately");
    let current=readSupervisorSideLaneLease(jobDir,"S12");
    assert.equal(current.lease.activeStageRunnerPid,77704);assert.equal(current.lease.activeJournalStage,"history-candidates");assert.equal(current.lease.activeStageRunId,"stage-run");
    heartbeatSupervisorSideLaneLeaseFromEnv(r,env,{clearStageRunner:true});current=readSupervisorSideLaneLease(jobDir,"S12");
    assert.equal(current.lease.activeStageRunnerPid,null,"stage runner exit clears its live PID from the side lease");
  } finally {fs.rmSync(r,{recursive:true,force:true});}
}
{
  const r=proofRoot();
  try{
    const {episode,jobDir,map}=prepareSupervisorSideFixture(r,"side-crash-job"),lease=reserveSupervisorSideLaneLease({jobDir,job:jobAt(r,"side-crash-job"),stage:"S12",supervisorPid:77701});
    updateSupervisorSideLaneLease({file:lease.file,runId:lease.lease.runId,stage:"S12",patch:{ownerPid:77702,status:"running"}});
    writeAt(r,"build/stage_journal.json",{schemaVersion:1,episode,active:{main:{runId:"main",stage:"S10",status:"running",episode,pid:process.pid},side:{runId:"side",stage:"S12",status:"running",episode,pid:77703}},history:[]});
    const before=readAt(r,"build/stage_journal.json").active.main;
    const recovered=inspectSupervisorSideLane({jobDir,episode,stage:"S12",map,journal:readStageJournal(r),isProcessAlive:pid=>Number(pid)===process.pid});
    assert.equal(recovered.status,"stale","dead side owner is released to existing stage-runner recovery");
    assert.equal(fs.existsSync(lease.file),false,"stale side lease is removed for bounded recovery");
    assert.deepEqual(readAt(r,"build/stage_journal.json").active.main,before,"side crash recovery leaves the active main stage untouched");
  } finally {fs.rmSync(r,{recursive:true,force:true});}
}
{
  const r=proofRoot();
  try{
    const {episode,map}=prepareSupervisorSideFixture(r,"side-drain-job"),alive=new Set(),sidePid=98272,stopped=[];
    const resolveBoundary=({episode,map})=>{const recovery=resolveRecovery({root:r,episode,map,journal:readStageJournal(r),gateState:{ok:true}}),row=recovery.firstRequired;return row?{...map.stages.find(item=>item.id===row.id),...row}:null;};
    const supervisor=new AutopilotSupervisor({root:r,isProcessAlive:pid=>Number(pid)===process.pid||alive.has(Number(pid)),spawnSideStage:()=>{alive.add(sidePid);return {pid:sidePid,on(){},unref(){}};},stopSideStageTree:pid=>{stopped.push(pid);alive.delete(Number(pid));return true;},executor:{resolve:resolveBoundary,refreshCursor:()=>({ok:true}),runRecoveryStep:({episode,stage:current})=>{if(current.id==="S11")writeAt(r,"build/runtime/autopilot_drain_request.json",{schemaVersion:1,requestId:"side-drain",supervisorPid:process.pid});writeAt(r,current.evidence[0],{stage:current.id});beginStage(current.stageRunnerName,{root:r,episode}).complete({evidence:current.evidence});return {ok:true};}},reasoningAdapter:{}});
    const drained=supervisor.run();
    assert.equal(drained.status,"drain-requested","drain stops scheduling at the next main package boundary");
    assert.deepEqual(stopped,[sidePid],"drain stops the concurrent side child after the main child reaches its package boundary");
    assert.equal(readStageJournal(r).history.some(row=>row.stage==="S11"&&row.event==="completed"),true,"the main child records its boundary before drain acknowledgement");
    assert.equal(acknowledgeAutopilotDrain(r,process.pid)?.status,"drained","drain acknowledgement waits until both child owners are gone");
  } finally {fs.rmSync(r,{recursive:true,force:true});}
}
{
  const r=proofRoot();
  try{
    const {episode,jobDir,map}=prepareSupervisorSideFixture(r,"dual-active-job");
    fs.copyFileSync(path.join(process.cwd(),"build/config/staleness_reconciliation.json"),path.join(r,"build/config/staleness_reconciliation.json"));
    const main=beginStage("S10",{root:r,episode});
    const side=reserveSupervisorSideLaneLease({jobDir,job:jobAt(r,"dual-active-job"),stage:"S12",supervisorPid:process.pid});
    updateSupervisorSideLaneLease({file:side.file,runId:side.lease.runId,stage:"S12",patch:{ownerPid:process.pid,status:"running"}});
    const audit=buildResumeAudit({root:r,episode});
    assert.equal(audit.stages.find(row=>row.stage==="S10").state,"RUNNING","resume audit keeps the ordered main owner visible");
    assert.equal(audit.stages.find(row=>row.stage==="S12").state,"RUNNING","resume audit keeps the independent side owner visible");
    assert.deepEqual(audit.activeStages.map(row=>row.id),["S10","S12"],"resume audit summarizes both active stages");
    assert.equal(audit.stages.find(row=>row.stage==="S12").decision,"WAIT_OWNER","resume audit waits on the active side lease");
    const projection=activeStageProjection(map,resolveRecovery({root:r,episode,map,journal:readStageJournal(r),gateState:{ok:true}}),{root:r,episode});
    assert.deepEqual(projection.map(row=>row.id),["S10","S12"],"episode cursor projection reports both active stages");
    assert.equal(projection.find(row=>row.id==="S12").slot,"side","cursor labels the concurrent side slot");
    main.interrupt("fixture cleanup");
  } finally {fs.rmSync(r,{recursive:true,force:true});}
}
{
  const r = proofRoot();
  const mediaAuthorityStatement = "The user authorizes this fixture's S15 transmission scope.";
  const mediaAuthorityHash = crypto.createHash("sha256").update(mediaAuthorityStatement).digest("hex");
  const delegation = {
    schemaVersion: 1,
    status: "active",
    authority: "delegated-by-user",
    authorizedBy: "user",
    userStatement: mediaAuthorityStatement,
    userStatementSha256: mediaAuthorityHash,
    delegationId: "build-s15-transmission-fixture",
    capabilities: [],
    approvals: [],
    mediaReviewTransmission: {
      schemaVersion: 1,
      enabled: true,
      authority: "delegated-by-user",
      authorizedBy: "user",
      userStatement: mediaAuthorityStatement,
      userStatementSha256: mediaAuthorityHash,
      delegationId: "build-s15-transmission-fixture",
      episodeScope: ["EP742"],
      allowedPurposes: ["candidate-review"],
      allowedProviders: ["gemini"],
    },
  };
  writeAt(r, "build/runtime/build_delegation.json", delegation);
  const authorized = s15CandidateReviewTransmissionEligibility({root: r, episode: "EP742"});
  assert.equal(authorized.eligible, true, "S15 transmission preflight recognizes exact active episode/purpose/provider scope");
  assert.deepEqual(authorized.authorizedProviders, ["gemini"], "S15 transmission preflight reports only the supported authorized provider");
  writeAt(r, "build/runtime/build_delegation.json", {...delegation, mediaReviewTransmission: {...delegation.mediaReviewTransmission, enabled: false}});
  const denied = s15CandidateReviewTransmissionEligibility({root: r, episode: "EP742"});
  assert.equal(denied.eligible, false, "S15 transmission preflight denies a revoked scope before any worker can run");
assert.match(supervisorSource, /deferred-transmission-authorization/, "unauthorized S15 frontier resumes use a typed transmission defer");
assert.match(supervisorSource, /workerCalls: 0/, "unauthorized S15 frontier resumes record zero worker calls");
assert.match(supervisorSource, /workflow-order-not-ready/, "a failed prior S15 workflow order is reconstructed only through the typed continuation boundary");
assert.match(supervisorSource, /s15-recovery-/, "S15 recovery workflow identities carry an explicit recovery token");
  fs.rmSync(r, {recursive: true, force: true});
}
// A legacy S15 claim-ceiling failure may be bridged only when the exact current
// tokenized workflow order, preserved typed lineage, and completed source-review
// receipt all bind the same 14-pair-style frontier. The bridge still stops at the
// transmission preflight when no media authority exists.
{
  const r = proofRoot();
  const episode = "EP742", jobId = "claim-compat", batchHash = "a".repeat(64);
  const oldAuthority = "b".repeat(40), failureFingerprint = "c".repeat(64);
  const orderId = "WO-EP742-S15-RUN_STAGE_WORKFLOW-compat";
  const recoveryToken = `s15-recovery-${oldAuthority.slice(0, 16)}-${failureFingerprint.slice(0, 32)}`;
  const names = ["gap-a", "gap-b"], pairs = names.map((name, index) => ({name, candidateId: `fresh:${index + 1}`}));
  const put = (relative, value) => writeAt(r, relative, value);
  put("assets/history/_review/candidates.json", {
    schemaVersion: 2, episode, batchHash,
    items: Object.fromEntries(pairs.map(pair => [pair.name, {outcome: "selected", candidates: [{id: pair.candidateId, provider: "fixture", mediaType: "image"}]}])),
  });
  put("assets/history/_review/typed_frontier_review.json", {
    schemaVersion: 1, mode: "frontier", episode, batchHash, names,
    candidateIdsByName: Object.fromEntries(pairs.map(pair => [pair.name, [pair.candidateId]])),
    reviewScope: "targeted-source-replenishment", hydrateLedger: false,
  });
  put("assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode, batchHash, pairs, assignmentPairs: [], semanticPairs: pairs});
  const sourceQueries = pairs.map((pair, index) => ({
    gapId: pair.name, provider: "fixture", query: `fixture query ${index + 1}`, queryPass: 1,
    queryRole: "targeted-source-refresh", queryHash: `query-${index + 1}`, priorCandidateIds: [],
  }));
  put("assets/history/_review/targeted_source_replenishment_recovery.json", {
    schemaVersion: 1, recoveryId: `s15-tsr-${"d".repeat(64)}`, episode,
    originatingS15BatchHash: "e".repeat(64), originatingS15Fingerprint: "d".repeat(64),
    gapIds: names, sourceQueries, attempt: 1, maxAttempts: 1, createdAt: "2026-08-23T00:00:00.000Z",
    currentPhase: "completed", recoveryContract: "s15-targeted-source-replenishment-v1",
    immutablePredecessorReceiptRefs: [], newlyAcquiredCandidateIds: pairs.map(pair => pair.candidateId),
    completedWork: {candidatePersistence: pairs.map(pair => ({gapId: pair.name, candidateId: pair.candidateId}))},
    terminalResult: {status: "completed", resultingBatchHash: batchHash, freshNames: names},
  });
  put(`production/jobs/${jobId}/work_orders.json`, {
    schemaVersion: 1, episode, jobId, orders: {
      [orderId]: {id: orderId, episode, stage: "S15", type: "RUN_STAGE_WORKFLOW", status: "ready", attempts: 2,
        attemptPolicy: {maxAttempts: 2}, inputs: {packageScript: "media:review:llm", stepId: "draft-independent-media-review", recoveryToken}},
    }, history: [],
  });
  const typedFailure = {
    classification: "review-resourcing-exhausted", stage: "S15",
    message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",
    batchHash, recordedAt: "2026-08-22T21:00:00.000Z", gapTaxonomy: {reviewNotCompleted: 0, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0},
  };
  const claimFailure = {classification: "workflow-order-claim-failed", stage: "S15", lastProgressStage: "S14",
    message: `work order ${orderId} attempt ceiling reached`, recordedAt: "2026-08-22T22:15:15.602Z", engineContract: {commit: "old-engine"}};
  const job = {jobId, episode, state: {
    status: "failed-nonretryable", lastProgressStage: "S14", failure: claimFailure, failureHistory: [typedFailure],
    terminalRecovery: {reason: "bounded S15 targeted source review continuation", recoveryContract: "s15-targeted-source-replenishment-v1", authorityCommit: oldAuthority, failureFingerprint, attemptedAt: "2026-08-22T21:49:00.000Z"},
    qualityGapRecovery: {aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", batchHash, typedRecovery: {status: "exhausted"}, targetedSourceReplenishment: {status: "completed"}},
  }};
  const compatibility = workflowOrderClaimFailureEligibility({root: r, job});
  assert.equal(compatibility?.order?.id, orderId, "claim-ceiling compatibility finds only the exact current S15 workflow order");
  assert.deepEqual(compatibility?.frontierPairs, pairs, "claim-ceiling compatibility preserves the exact current frontier pairs");
  const authority = {ok: true, commit: "f".repeat(40), pinnedAt: Date.parse("2026-08-23T01:00:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  assert.equal(terminalRepairEligibility(job, {...authority, commit: oldAuthority}, {root: r}).eligible, false, "the same recovery authority cannot reopen the claim-ceiling failure");
  const terminal = terminalRepairEligibility(job, authority, {root: r});
  assert.equal(terminal.reason, "bounded S15 targeted source review continuation", "a newer recovery authority reopens only the exact review continuation");
  assert.equal(terminal.workflowClaimFailureCompatibility.order.id, orderId, "terminal eligibility retains compatibility provenance");
  assert.match(supervisorSource, /const recoveryAnchor = eligibility\.workflowClaimFailureCompatibility\?\.failure \|\| previous/, "terminal receipts bind workflow claim recovery lineage before the prior failure");
  assert.deepEqual(terminal.targetedSourceReviewContinuation.pairs.map(({name, candidateId}) => ({name, candidateId})), pairs, "terminal eligibility binds the same completed source-review frontier");
  const wrongTokenJob = {...job, state: {...job.state, failure: claimFailure, failureHistory: [typedFailure]}};
  put(`production/jobs/${jobId}/work_orders.json`, {schemaVersion: 1, episode, jobId, orders: {[orderId]: {id: orderId, episode, stage: "S15", type: "RUN_STAGE_WORKFLOW", status: "ready", attempts: 2, attemptPolicy: {maxAttempts: 2}, inputs: {packageScript: "media:review:llm", stepId: "draft-independent-media-review", recoveryToken: "wrong-token"}}}, history: []});
  assert.equal(workflowOrderClaimFailureEligibility({root: r, job: wrongTokenJob}), null, "wrong recovery token remains ineligible");
  put(`production/jobs/${jobId}/work_orders.json`, {schemaVersion: 1, episode, jobId, orders: {[orderId]: {id: orderId, episode, stage: "S15", type: "RUN_STAGE_WORKFLOW", status: "ready", attempts: 2, attemptPolicy: {maxAttempts: 2}, inputs: {packageScript: "media:review:llm", stepId: "draft-independent-media-review", recoveryToken}}}, history: []});
  assert.equal(workflowOrderClaimFailureEligibility({root: r, job: {...job, state: {...job.state, qualityGapRecovery: {...job.state.qualityGapRecovery, batchHash: "9".repeat(64)}}}}), null, "wrong current batch remains ineligible");
  assert.equal(workflowOrderClaimFailureEligibility({root: r, job: {...job, state: {...job.state, failureHistory: []}}}), null, "missing preserved typed lineage remains ineligible");
  assert.equal(s15CandidateReviewTransmissionEligibility({root: r, episode})?.eligible, false, "missing media transmission authority keeps the exact continuation unclaimed");
  assert.match(supervisorSource, /deferred-transmission-authorization/, "missing media authority records a typed defer");
  assert.match(supervisorSource, /workerCalls: 0/, "missing media authority records zero worker calls");
  fs.rmSync(r, {recursive: true, force: true});
}
  const makeProgressSupervisor=(r,stages,{failure=null,providerDeferred=false,noProgress=false,now=()=>Date.now()}={})=>{let pos=0,calls=0;const executor={startup:()=>({ok:true}),resolve:()=>stages[pos]||null,runRecoveryStep:()=>{calls++;if(failure)return {ok:false,classification:failure,providerDeferred:providerDeferred||stages[pos]?.id==="RETRY",error:failure};if(!noProgress)pos++;return {ok:true};}};return {supervisor:new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})},now}),calls:()=>calls};};

// A terminal supervisor result must refresh the derived cursor after the job failure is durable.
// This keeps the cursor from advertising a stale retryable state while preserving the exact
// terminal failure and does not run a second provider or generic replay.
{
  const r = proofRoot();
  addAt(r, "terminal-cursor-projection", "EP742");
  const inbox = path.join(r, "production/inbox/terminal-cursor-projection");
  const dir = path.join(r, "production/jobs/terminal-cursor-projection");
  fs.mkdirSync(path.dirname(dir), {recursive: true});
  fs.renameSync(inbox, dir);
  writeAt(r, "assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash: "terminal-batch", items: {beat_one: {candidates: [{id: "fixture:one"}]}}});
  writeAt(r, "assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP742", batchHash: "terminal-batch", gaps: [{name: "beat_one", source: "review-quality", reason: "semantic residual"}]});
  writeAt(r, "assets/history/_review/typed_review_gap_recovery.json", {schemaVersion: 1, episode: "EP742", batchHash: "terminal-batch", queues: {semantic: [{name: "beat_one"}]}});
  writeAt(r, "assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode: "EP742", batchHash: "terminal-batch", pairs: []});
  const mediaAuthorityStatement = "The user authorizes this terminal-frontier transmission fixture.";
  const mediaAuthorityHash = crypto.createHash("sha256").update(mediaAuthorityStatement).digest("hex");
  writeAt(r, "build/runtime/build_delegation.json", {
    schemaVersion: 1, status: "active", authority: "delegated-by-user", authorizedBy: "user",
    userStatement: mediaAuthorityStatement, userStatementSha256: mediaAuthorityHash,
    delegationId: "terminal-frontier-fixture", capabilities: [], approvals: [],
    mediaReviewTransmission: {
      schemaVersion: 1, enabled: true, authority: "delegated-by-user", authorizedBy: "user",
      userStatement: mediaAuthorityStatement, userStatementSha256: mediaAuthorityHash,
      delegationId: "terminal-frontier-fixture", episodeScope: ["EP742"],
      allowedPurposes: ["candidate-review"], allowedProviders: ["gemini"],
    },
  });
  const job = jobAt(r, "terminal-cursor-projection");
  job.state = {
    status: "claimed",
    startupComplete: true,
    lastProgressStage: "S14",
    failure: null,
    terminalRecovery: {reason: "bounded S15 legacy provenance recovery"},
    qualityGapRecovery: {batchHash: "terminal-batch", aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", gapFile: "assets/history/_review/shortlist_gaps.json", typedRecovery: {status: "frontier-materialized"}},
  };
  fs.writeFileSync(path.join(dir, "job.json"), JSON.stringify(job, null, 2));
  let refreshCount = 0;
  const cursorStatuses = [];
  const retryStage = {
    ...stage("S15"),
    persistentSupervisor: {
      workflow: [{id: "review", kind: "provider-review", packageScript: "media:review:llm", args: []}],
      qualityGapRecovery: {gapFile: "assets/history/_review/shortlist_gaps.json", stageIds: []},
    },
  };
  const executor = {
    resolve: () => retryStage,
    refreshCursor: () => { refreshCount++; cursorStatuses.push(jobAt(r, "terminal-cursor-projection").state.status); return {ok: true}; },
    runPackage: () => ({ok: false, classification: "nonretryable", error: "invalid provider output"}),
  };
  const result = new AutopilotSupervisor({root: r, gitHead: "fixture", executor, reasoningAdapter: {run: () => ({ok: true})}}).run();
  const after = jobAt(r, "terminal-cursor-projection");
  assert.equal(result.reason, "typed-review-frontier-exhausted", "typed S15 exhaustion remains the truthful supervisor boundary");
  assert.equal(refreshCount, 2, "terminal failure refreshes the cursor after the pre-boundary refresh");
  assert.deepEqual(cursorStatuses, ["claimed", "failed-nonretryable"], "post-failure cursor refresh observes the durable terminal job state");
  assert.equal(after.state.status, "failed-nonretryable", "terminal job status remains durable");
  assert.equal(after.state.failure.message, "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", "terminal failure evidence remains unchanged");
  const terminalWorkOrders = loadWorkOrderStore({root: r, episode: "EP742", jobId: "terminal-cursor-projection"});
  assert.equal(Object.values(terminalWorkOrders.orders || {}).filter(order => order.status === WorkOrderState.READY).length, 0, "typed S15 exhaustion leaves no ready work orders");
  assert.equal(terminalWorkOrders.frontierSeals?.length, 1, "typed S15 exhaustion records one immutable frontier seal");
  fs.rmSync(r, {recursive: true, force: true});

  const projectionFailureRoot = proofRoot();
  addAt(projectionFailureRoot, "terminal-cursor-refresh-failure", "EP742");
  const projectionFailureInbox = path.join(projectionFailureRoot, "production/inbox/terminal-cursor-refresh-failure");
  const projectionFailureDir = path.join(projectionFailureRoot, "production/jobs/terminal-cursor-refresh-failure");
  fs.mkdirSync(path.dirname(projectionFailureDir), {recursive: true});
  fs.renameSync(projectionFailureInbox, projectionFailureDir);
  const projectionFailureJob = jobAt(projectionFailureRoot, "terminal-cursor-refresh-failure");
  projectionFailureJob.state = {status: "failed-nonretryable", failure: {classification: "review-resourcing-exhausted", stage: "S15", message: "primary S15 stop", recordedAt: "2026-08-21T09:00:00.000Z"}};
  fs.writeFileSync(path.join(projectionFailureDir, "job.json"), JSON.stringify(projectionFailureJob, null, 2));
  const projectionSupervisor = new AutopilotSupervisor({root: projectionFailureRoot, executor: {refreshCursor: () => ({ok: false, classification: "engine-not-ready", error: "cursor unavailable"})}, reasoningAdapter: {run: () => ({ok: true})}});
  const projectionResult = projectionSupervisor.refreshCursorAfterTerminalFailure({dir: projectionFailureDir, job: projectionFailureJob, boundary: stage("S15"), reason: "typed S15 frontier exhaustion"});
  const projectionAfter = jobAt(projectionFailureRoot, "terminal-cursor-refresh-failure");
  assert.equal(projectionResult.ok, false, "cursor refresh failure is surfaced as a typed control-plane failure");
  assert.equal(projectionAfter.state.status, "failed-nonretryable", "cursor refresh failure does not reopen or roll back the terminal job");
  assert.equal(projectionAfter.state.failure.message, "primary S15 stop", "cursor refresh failure cannot replace the primary production cause");
  assert.equal(projectionAfter.state.projectionFailure.classification, "cursor-projection-failed", "projection failure is recorded separately");
  assert.equal(projectionAfter.state.projectionFailure.underlyingClassification, "engine-not-ready", "projection failure retains its underlying typed cause");
  fs.rmSync(projectionFailureRoot, {recursive: true, force: true});

  const terminalResumeRoot = proofRoot();
  addAt(terminalResumeRoot, "terminal-resume-reconcile", "EP742");
  const terminalResumeInbox = path.join(terminalResumeRoot, "production/inbox/terminal-resume-reconcile");
  const terminalResumeDir = path.join(terminalResumeRoot, "production/jobs/terminal-resume-reconcile");
  fs.mkdirSync(path.dirname(terminalResumeDir), {recursive: true});
  fs.renameSync(terminalResumeInbox, terminalResumeDir);
  const terminalResumeJob = jobAt(terminalResumeRoot, "terminal-resume-reconcile");
  terminalResumeJob.state = {
    status: "failed-nonretryable",
    lastProgressStage: "S14",
    failure: {
      classification: "review-resourcing-exhausted",
      stage: "S15",
      message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",
      recordedAt: "2026-08-21T09:20:30.953Z",
    },
    qualityGapRecovery: {
      aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED",
      typedRecovery: {status: "exhausted"},
    },
    terminalRecovery: {reason: "bounded S15 legacy provenance recovery"},
  };
  // Older intake reconciliation left a top-level invalid-manifest envelope behind; the
  // current state.failure is authoritative once a valid terminal production result exists.
  terminalResumeJob.failure = {classification: "invalid-manifest", message: "stale intake envelope"};
  fs.writeFileSync(path.join(terminalResumeDir, "job.json"), JSON.stringify(terminalResumeJob, null, 2));
  writeAt(terminalResumeRoot, "build/episode_cursor.json", {
    schemaVersion: 2,
    episode: "EP742",
    stage: {id: "S15", status: "FAILED_RETRYABLE", nextStageId: "S16"},
    recovery: {lastValidCompleted: {id: "S14"}, episodeEvidenceValid: true, engineGateReady: true},
  });
  let terminalResumeRefreshes = 0;
  let terminalResumeProviders = 0;
  const terminalResumeExecutor = {
    refreshCursor: () => {
      terminalResumeRefreshes++;
      const cursor = JSON.parse(fs.readFileSync(path.join(terminalResumeRoot, "build/episode_cursor.json"), "utf8"));
      cursor.stage.status = "FAILED_NONRETRYABLE";
      cursor.stage.nextStageId = null;
      fs.writeFileSync(path.join(terminalResumeRoot, "build/episode_cursor.json"), JSON.stringify(cursor, null, 2));
      return {ok: true};
    },
    runPackage: () => { terminalResumeProviders++; return {ok: false, error: "provider must not run"}; },
    resolve: () => ({...stage("S15"), persistentSupervisor: {workflow: [{id: "review", kind: "provider-review", packageScript: "media:review:llm", args: []}]}}),
  };
  const terminalResumeSupervisor = new AutopilotSupervisor({root: terminalResumeRoot, gitHead: "fixture", executor: terminalResumeExecutor, reasoningAdapter: {run: () => ({ok: true})}});
  const firstTerminalResume = terminalResumeSupervisor.run();
  const firstCursor = JSON.parse(fs.readFileSync(path.join(terminalResumeRoot, "build/episode_cursor.json"), "utf8"));
  const firstJob = jobAt(terminalResumeRoot, "terminal-resume-reconcile");
  const secondTerminalResume = terminalResumeSupervisor.run();
  const secondCursor = JSON.parse(fs.readFileSync(path.join(terminalResumeRoot, "build/episode_cursor.json"), "utf8"));
  const secondJob = jobAt(terminalResumeRoot, "terminal-resume-reconcile");
  assert.equal(firstCursor.stage.status, "FAILED_NONRETRYABLE", "canonical terminal resume reconciles the stale cursor projection");
  assert.equal(secondCursor.stage.status, "FAILED_NONRETRYABLE", "restart preserves the terminal cursor projection");
  assert.equal(firstTerminalResume.status, "failed-nonretryable", "terminal resume stops without recovery authority");
  assert.equal(secondTerminalResume.status, "failed-nonretryable", "restart stops at the same truthful terminal boundary");
  assert.equal(terminalResumeRefreshes, 2, "each canonical resume performs one deterministic cursor reconciliation");
  assert.equal(terminalResumeProviders, 0, "cursor reconciliation cannot create provider work");
  assert.equal(firstJob.state.failure.message, terminalResumeJob.state.failure.message, "reconciliation preserves the primary terminal failure");
  assert.equal(secondJob.state.failure.message, terminalResumeJob.state.failure.message, "restart does not rewrite the primary terminal failure");
  fs.rmSync(terminalResumeRoot, {recursive: true, force: true});
}

// Legacy S15 provenance is recoverable only from the exact preserved lineage and current
// S14/S15 evidence. These fixtures never touch the real EP742 runtime files.
{
  const r = proofRoot();
  const batchHash = "a".repeat(64);
  const failure = {classification: "review-resourcing-exhausted", stage: "S15", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-19T15:10:06.067Z"};
  const state = {
    status: "failed-nonretryable",
    lastProgressStage: "S14",
    failure,
    terminalRecovery: {stage: "S15", reason: "bounded S15 action-window existing-pool materialization", authorityCommit: "older-authority", authorityPinnedAt: "2026-08-19T15:05:39.612Z", failureRecordedAt: "2026-08-19T14:46:53.536Z", failureEngineCommit: null, failureFingerprint: "b".repeat(64)},
    qualityGapRecovery: {batchHash, typedRecovery: {status: "exhausted", assignmentActionAttempts: 1, actionWindowAttempts: 1, actionWindowPoolMaterializationAttempts: 1}},
  };
  writeAt(r, "build/episode_cursor.json", {schemaVersion: 2, episode: "EP742", stage: {id: "S15", status: "FAILED_RETRYABLE", nextStageId: "S16", exactCommand: "npm run history:review -- EP742"}, recovery: {lastValidCompleted: {id: "S14", name: "review-artifacts"}, episodeEvidenceValid: true, engineGateReady: true}, contextFiles: {requiredNow: ["assets/history/_review/selections.json", "assets/history/_review/review_attestation.json"]}});
  writeAt(r, "assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash, items: {beat_one: {candidates: []}}});
  writeAt(r, "assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP742", batchHash, candidateVerdicts: {}});
  writeAt(r, "assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP742", batchHash, gaps: []});
  const authority = {ok: true, commit: "new-legacy-s15-contract", pinnedAt: Date.parse("2026-08-20T19:04:51.779Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test"};
  const job = {episode: "EP742", state};
  const originalFailure = JSON.parse(JSON.stringify(failure));
  const eligible = legacyS15FailureProvenanceEligibility({root: r, job, failure, authority});
  assert.equal(eligible.eligible, true, "qualifying legacy S15 failure is eligible under a newer authorized contract");
  assert.equal(eligible.reason, "bounded S15 legacy provenance recovery", "legacy S15 recovery has a distinct bounded reason");
  assert.equal(eligible.legacyProvenance.priorAuthorityCommit, "older-authority", "recovery proof identifies the older authority");
  assert.equal(eligible.legacyProvenance.newAuthorityCommit, authority.commit, "recovery proof identifies the new contract");
  assert.equal(eligible.legacyProvenance.s14EvidenceValid, true, "recovery proof records valid S14 evidence");
  assert.deepEqual(failure, originalFailure, "eligibility does not mutate the preserved historical failure");
  assert.equal(TYPED_MANIFEST_RECOVERY_REASONS.has(eligible.reason), false, "legacy recovery does not enter the generic typed-replay route");
  const gateOnlyAuthority = {...authority, recoveryCapabilities: []};
  assert.equal(legacyS15FailureProvenanceEligibility({root: r, job, failure, authority: gateOnlyAuthority}).eligible, false, "delegated gate-repin authority alone cannot reopen legacy S15");
  const explicitRecoveryAuthority = {...authority, recoveryCapabilities: ["production-recovery"]};
  assert.equal(legacyS15FailureProvenanceEligibility({root: r, job, failure, authority: explicitRecoveryAuthority}).eligible, true, "an explicit production-recovery capability can reopen the exact legacy S15 boundary");

  const contemporary = JSON.parse(JSON.stringify(job));
  delete contemporary.state.terminalRecovery;
  assert.equal(legacyS15FailureProvenanceEligibility({root: r, job: contemporary, authority}).eligible, false, "contemporary missing provenance without legacy lineage remains ineligible");
  assert.equal(terminalRepairEligibility(contemporary, authority, {root: r}).eligible, false, "generic terminal replay remains prohibited when the legacy proof is absent");
  const cursorProjectionAuthority = {...authority, authorityClass: "control-plane-repair", recoveryCapabilities: [], reason: "Refresh the canonical cursor after durable terminal supervisor failures while preserving primary S15 failure provenance as a secondary projection condition."};
  assert.equal(terminalRepairEligibility(job, cursorProjectionAuthority, {root: r}).eligible, false, "cursor projection repair cannot reopen an unchanged S15 terminal failure");
  assert.equal(terminalRepairEligibility(job, cursorProjectionAuthority, {root: r}).reason, "cursor projection repair does not authorize terminal recovery", "cursor-only authority reports a typed non-recovery boundary");
  const cursorReconciliationAuthority = {...authority, authorityClass: "control-plane-repair", recoveryCapabilities: [], reason: "State.failure-first terminal cursor reconciliation remains control-plane-only and grants no S15 recovery capability."};
  assert.equal(terminalRepairEligibility(job, cursorReconciliationAuthority, {root: r}).eligible, false, "explicit control-plane cursor reconciliation cannot reopen an unchanged S15 terminal failure");
  const nonS15 = JSON.parse(JSON.stringify(job));
  nonS15.state.failure.stage = "S14";
  assert.equal(legacyS15FailureProvenanceEligibility({root: r, job: nonS15, authority}).eligible, false, "non-S15 legacy failures do not enter the S15 compatibility route");
  const invalidS14 = JSON.parse(JSON.stringify(job));
  writeAt(r, "build/episode_cursor.json", {schemaVersion: 2, episode: "EP742", stage: {id: "S15", status: "FAILED_RETRYABLE", nextStageId: "S16"}, recovery: {lastValidCompleted: {id: "S13", name: "wrong-boundary"}, episodeEvidenceValid: false, engineGateReady: true}, contextFiles: {requiredNow: ["assets/history/_review/selections.json", "assets/history/_review/review_attestation.json"]}});
  assert.equal(legacyS15FailureProvenanceEligibility({root: r, job: invalidS14, authority}).eligible, false, "invalid S14 evidence prevents legacy S15 recovery");
  writeAt(r, "build/episode_cursor.json", {schemaVersion: 2, episode: "EP742", stage: {id: "S16", status: "COMPLETED", nextStageId: "S17"}, recovery: {lastValidCompleted: {id: "S15", name: "media-review"}, episodeEvidenceValid: true, engineGateReady: true}, contextFiles: {requiredNow: []}});
  assert.equal(legacyS15FailureProvenanceEligibility({root: r, job, authority}).eligible, false, "later-stage cursor evidence prevents legacy S15 recovery");
  fs.rmSync(r, {recursive: true, force: true});
}

// The supervisor, rather than a direct S15 command, consumes the legacy authorization and
// records the new proof on the recovery receipt while preserving the old failure fields.
{
  const r = proofRoot();
  const batchHash = "c".repeat(64);
  addAt(r, "legacy-s15-supervisor", "EP742");
  const inbox = path.join(r, "production/inbox", "legacy-s15-supervisor");
  const dir = path.join(r, "production/jobs", "legacy-s15-supervisor");
  fs.mkdirSync(path.dirname(dir), {recursive: true});
  fs.renameSync(inbox, dir);
  writeAt(r, "build/gate_manifest.json", {schemaVersion: 1, commit: "new-legacy-s15-contract", pinnedAt: "2026-08-20T19:04:51.779Z", pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"], reapproval: {kind: "delegated-build"}});
  writeAt(r, "build/episode_cursor.json", {schemaVersion: 2, episode: "EP742", stage: {id: "S15", status: "FAILED_RETRYABLE", nextStageId: "S16"}, recovery: {lastValidCompleted: {id: "S14"}, episodeEvidenceValid: true, engineGateReady: true}, contextFiles: {requiredNow: ["assets/history/_review/selections.json", "assets/history/_review/review_attestation.json"]}});
  writeAt(r, "assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash, items: {beat_one: {candidates: []}}});
  writeAt(r, "assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP742", batchHash, candidateVerdicts: {}});
  writeAt(r, "assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP742", batchHash, gaps: []});
  const failure = {classification: "review-resourcing-exhausted", stage: "S15", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-19T15:10:06.067Z"};
  const job = jobAt(r, "legacy-s15-supervisor");
  job.episode = "EP742";
  job.state = {status: "failed-nonretryable", startupComplete: true, lastProgressStage: "S14", failure, terminalRecovery: {stage: "S15", reason: "bounded S15 action-window existing-pool materialization", authorityCommit: "older-authority", authorityPinnedAt: "2026-08-19T15:05:39.612Z", failureRecordedAt: "2026-08-19T14:46:53.536Z", failureEngineCommit: null, failureFingerprint: "d".repeat(64)}, qualityGapRecovery: {batchHash, typedRecovery: {status: "exhausted", assignmentActionAttempts: 1, actionWindowAttempts: 1, actionWindowPoolMaterializationAttempts: 1}}};
  fs.writeFileSync(path.join(dir, "job.json"), JSON.stringify(job, null, 2));
  const calls = [];
  const retryStage = {id: "S15", retryIdentity: "media-review", persistentSupervisor: {workflow: [{id: "review", kind: "provider-review", packageScript: "media:review:llm", args: []}]}};
  const supervisor = new AutopilotSupervisor({root: r, gitHead: "new-legacy-s15-contract", executor: {resolve: () => retryStage, runPackage: ({script}) => {calls.push(script); return {ok: true};}}, reasoningAdapter: {run: () => ({ok: true})}});
  const result = supervisor.run();
  const after = jobAt(r, "legacy-s15-supervisor");
  assert.equal(result.status, "failed-nonretryable", "a successful S15 command without canonical evidence progress is not reported as stage success");
  assert.deepEqual(calls, ["media:review:llm"], "legacy recovery invokes S15 through the supervisor exactly once");
  assert.equal(after.state.terminalRecovery.reason, "bounded S15 legacy provenance recovery", "new recovery receipt records the bounded legacy reason");
  assert.equal(after.state.terminalRecovery.legacyProvenance.newAuthorityCommit, "new-legacy-s15-contract", "new recovery receipt records the authorizing commit");
  assert.equal(after.state.failure.classification, "episode-repairable", "no-progress is typed as a stage evidence failure");
  assert.match(after.state.failure.message, /declared stage action returned success.*canonical recovery remains/, "no-progress reports the exact workflow/evidence reason");
  assert.equal(after.state.failureHistory.at(-1).batchHash, batchHash, "historical S15 failure remains in recovery history");
  assert.equal(after.state.failureHistory.at(-1).message, failure.message, "historical failure message is preserved semantically");
  fs.rmSync(r, {recursive: true, force: true});
}

// A host capability blocker is dormant, not a hot retry loop: the same fingerprint is reported
// once with a bounded next-probe time, and no package/worker is launched until that window opens.
{const r=proofRoot(),now=Date.parse("2026-08-18T08:00:00.000Z");addAt(r,"host-blocked","EP802");const inbox=path.join(r,"production/inbox","host-blocked"),dir=path.join(r,"production/jobs","host-blocked");fs.mkdirSync(path.dirname(dir),{recursive:true});fs.renameSync(inbox,dir);const job=jobAt(r,"host-blocked");job.state={status:"blocked-infrastructure",startupComplete:true,failure:{classification:"quota-blocked",stage:"S15",message:"shared state unavailable"},blockedExternal:{kind:"host-capability",fingerprint:"host-capability:fixture",remediation:"fix host capability",nextProbeAt:new Date(now+900000).toISOString()}};fs.writeFileSync(path.join(dir,"job.json"),JSON.stringify(job));let launches=0;const supervisor=new AutopilotSupervisor({root:r,now:()=>now,executor:{startup:()=>{launches++;return {ok:true};},resolve:()=>stage("S15"),runRecoveryStep:()=>{launches++;return {ok:true};}},reasoningAdapter:{run:()=>{launches++;return {ok:true};}}});const dormant=supervisor.run();assert.equal(dormant.status,"blocked-infrastructure","unchanged host blocker remains dormant");assert.equal(launches,0,"dormant host blocker launches no package or worker");fs.rmSync(r,{recursive:true,force:true});}

// The production executor refreshes the derived cross-agent cursor before and after a successful
// boundary. A pre-boundary failure must prevent the producer from running; a post-boundary failure
// records the completed stage so the producer is never repeated on recovery.
  {const r=proofRoot();addAt(r,"cursor-sync");let position=0,executions=0;const stages=[stage("CURSOR-A"),stage("CURSOR-B")],calls=[];const executor={startup:()=>({ok:true}),resolve:()=>stages[position],refreshCursor:({episode,boundary})=>{calls.push([episode,boundary?.id]);return {ok:true};},runRecoveryStep:()=>{executions++;position++;return {ok:true};}};const supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>{throw new Error("no reasoning");}}});assert.equal(supervisor.run().status,"progressed","cursor-synchronized boundary advances");assert.deepEqual(calls.map(x=>x[1]),["CURSOR-A","CURSOR-B"],"cursor refresh runs before and after the boundary");assert.equal(executions,1,"cursor synchronization never duplicates the producer");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot();addAt(r,"phase-step-dispatch","EP742");const calls=[];let position=0;const phaseA={...stage("S07"),id:"S07",name:"briefing",persistentSupervisor:{workflow:[{id:"briefing",kind:"deterministic-validator",packageScript:"briefing",args:[]}] }},phaseB={...stage("S08"),id:"S08",name:"preflight",persistentSupervisor:{workflow:[{id:"preflight",kind:"provider-preflight",packageScript:"media:preflight:s08",args:[]}] }},phaseC={...stage("S09"),id:"S09",name:"media-plan"},executor={startup:()=>({ok:true}),resolve:()=>position===0?phaseA:position===1?phaseB:phaseC,refreshCursor:({boundary})=>{calls.push(`cursor:${boundary?.id || "end"}`);return {ok:true};},runPackage:({script})=>{calls.push(script);position++;return {ok:true};}},supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>{throw new Error("deterministic phase steps do not need a worker");}}});
    const map={phases:[{id:"P4",name:"media plan",steps:["S07","S08"]},{id:"P5",name:"sourcing",steps:["S09"]}],stages:[phaseA,phaseB,phaseC]};writeAt(r,"production/EXECUTION_MAP.json",map);
    const first=supervisor.run();assert.equal(first.status,"progressed",`one phase dispatch drains consecutive ordered steps: ${JSON.stringify({first,calls,position})}`);assert.deepEqual(first.phaseSteps,[{stage:"S07",nextStage:"S08"},{stage:"S08",nextStage:"S09"}],`the report records the steps completed inside the phase: ${JSON.stringify({first,calls,position})}`);assert.deepEqual(calls,["cursor:S07","briefing","media:preflight:s08","cursor:S09"],"cursor refreshes bracket P4 without an intermediate S08 boundary");assert.equal(position,2,"dispatch stops before the first P5 step");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot();addAt(r,"phase-stop-mid-step","EP742");let position=0,executions=0;const phaseA={...stage("S07"),id:"S07",name:"briefing",persistentSupervisor:{workflow:[{id:"briefing",kind:"deterministic-validator",packageScript:"briefing",args:[]}] }},phaseB={...stage("S08"),id:"S08",name:"preflight",persistentSupervisor:{workflow:[{id:"preflight",kind:"provider-preflight",packageScript:"media:preflight:s08",args:[]}] }},map={phases:[{id:"P4",name:"media plan",steps:["S07","S08"]},{id:"P5",name:"sourcing",steps:["S09"]}],stages:[phaseA,phaseB]},executor={startup:()=>({ok:true}),resolve:()=>position===0?phaseA:phaseB,refreshCursor:()=>({ok:true}),runPackage:({script})=>{executions++;if(script==="briefing")position++;return script==="briefing"?{ok:true}:{ok:false,classification:"provider-retryable",error:"typed provider defer",providerDeferred:true};}};writeAt(r,"production/EXECUTION_MAP.json",map);const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}}).run();assert.equal(result.status,"deferred-rate-limit","typed P4 dependency defer stops the phase dispatch");assert(!result.phaseCompleted,"a deferred step cannot mark its phase complete");assert.equal(executions,2,"phase execution stops at its first failed or deferred step");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot();addAt(r,"phase-startup-boundary","EP742");let position=0,starts=0;const setup={...stage("S01"),id:"S01",name:"resume"},transcript={...stage("S05"),id:"S05",name:"transcription",persistentSupervisor:{workflow:[{id:"transcribe",kind:"remote-producer",packageScript:"transcribe",args:[]}] }},calls=[],executor={startup:()=>{starts++;return {ok:true};},resolve:()=>position===0?transcript:null,refreshCursor:({boundary})=>{calls.push(`cursor:${boundary?.id || "end"}`);return {ok:true};},runPackage:({script})=>{calls.push(script);position++;return {ok:true};},runRecoveryStep:()=>({ok:true,progressed:true})},supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}});writeAt(r,"production/EXECUTION_MAP.json",{phases:[{id:"P1",name:"setup",steps:["S01","S02","S03","S04"]},{id:"P2",name:"transcript",steps:["S05"]}],stages:[setup,transcript]});const result=supervisor.run();assert.equal(result.status,"progressed","startup hands off after the completed setup phase");assert.equal(result.stage,"S04","startup marks the terminal P1 step");assert.equal(result.phaseCompleted,"P1","startup returns the P1 phase boundary");assert.equal(result.nextStage,"S05","cursor identifies S05 as the next phase step");assert.equal(starts,1,"startup maintenance runs once for P1");assert.deepEqual(calls,["cursor:S05"],"transcription does not run in the P1 supervisor boundary");assert.equal(position,0,"the P2 producer remains pending for the next phase dispatch");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot();addAt(r,"cursor-before-fail");let executions=0;const current=stage("CURSOR-BLOCKED"),executor={startup:()=>({ok:true}),resolve:()=>current,refreshCursor:()=>({ok:false,classification:"engine-not-ready",error:"cursor unavailable"}),runRecoveryStep:()=>{executions++;return {ok:true};}};const supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>{throw new Error("no reasoning");}}});assert.equal(supervisor.run().reason,"cursor-refresh-before-boundary","cursor failure blocks before producer execution");assert.equal(executions,0,"pre-boundary cursor failure runs no producer");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot();addAt(r,"cursor-after-fail");let position=0,executions=0,refreshes=0;const stages=[stage("CURSOR-DONE"),stage("CURSOR-NEXT")],executor={startup:()=>({ok:true}),resolve:()=>stages[position],refreshCursor:()=>++refreshes===2?{ok:false,classification:"engine-not-ready",error:"post-boundary cursor unavailable"}:{ok:true},runRecoveryStep:()=>{executions++;position++;return {ok:true};}};const supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>{throw new Error("no reasoning");}}});assert.equal(supervisor.run().reason,"cursor-refresh-after-boundary","post-boundary cursor failure is recorded explicitly");assert.equal(jobAt(r,"cursor-after-fail").state.failure.completedStage,"CURSOR-DONE","completed producer is durable despite cursor failure");assert.equal(supervisor.run().status,"idle","unchanged environment leaves the blocked job unclaimed");assert.equal(jobAt(r,"cursor-after-fail").state.status,"blocked-infrastructure","typed startup block remains durable while the environment is unchanged");writeAt(r,"build/gate_manifest.json","fixture gate update");assert.equal(supervisor.run().status,"progressed","changed environment permits cursor refresh before continuing");assert.equal(executions,2,"post-boundary cursor recovery advances the next stage without repeating the completed producer");fs.rmSync(r,{recursive:true,force:true});}

  {const r=proofRoot();addAt(r,"startup-launch","EP801");const supervisor=new AutopilotSupervisor({root:r,executor:{startup:()=>({ok:false,classification:"engine-not-ready",error:"prepare:episode launch failed [EINVAL]"})},reasoningAdapter:{}});assert.equal(supervisor.run().status,"blocked-infrastructure","47 startup launch failure blocks infrastructure");assert.equal(jobAt(r,"startup-launch").state.failure.classification,"engine-not-ready","48 startup launch classification remains truthful");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot();addAt(r,"startup-episode","EP802");const supervisor=new AutopilotSupervisor({root:r,executor:{startup:()=>({ok:false,classification:"episode-repairable",error:"prepare:episode exit 1"})},reasoningAdapter:{}});assert.equal(supervisor.run().status,"repair-required","49 genuine startup package failure needs repair");assert.equal(jobAt(r,"startup-episode").state.failure.classification,"episode-repairable","50 genuine package failure retains episode classification");fs.rmSync(r,{recursive:true,force:true});}

  // Startup infrastructure failures stay blocked until their hash-bound cause changes.
  {
    const r = proofRoot();
    addAt(r, "startup-maintenance", "EP803");
    let fingerprint = "startup-fingerprint-before", startupCalls = 0;
    const supervisor = new AutopilotSupervisor({
      root: r,
      executor: {
        startupFingerprint: () => ({fingerprint}),
        startup: () => {
          startupCalls++;
          return startupCalls === 1
            ? {ok: false, classification: "maintenance-required", error: "stale skill check", fingerprint}
            : {ok: true};
        },
        resolve: () => stage("S01"),
        refreshCursor: () => ({ok: true}),
      },
      reasoningAdapter: {},
    });
    assert.equal(statusForFailure("maintenance-required"), "blocked-infrastructure", "maintenance-required is a startup infrastructure blocker");
    for (const classification of ["engine-not-ready", "credential-blocked", "disk_budget_insufficient"])
      assert.equal(statusForFailure(classification), "blocked-infrastructure", `${classification} remains startup infrastructure`);
    assert.equal(statusForFailure("episode-repairable"), "repair-required", "repairable startup validation remains distinct from infrastructure");
    assert.equal(supervisor.run().status, "blocked-infrastructure", "maintenance-required startup failure stays infrastructure-blocked");
    assert.equal(jobAt(r, "startup-maintenance").state.startupFailure.fingerprint, fingerprint, "startup failure retains its fingerprint");
    const unchanged = supervisor.run();
    assert.equal(unchanged.status, "idle", "unchanged environment leaves the blocked startup job unclaimed");
    assert.equal(jobAt(r, "startup-maintenance").state.status, "blocked-infrastructure", "startup failure remains durably blocked while its environment is unchanged");
    assert.match(jobAt(r, "startup-maintenance").state.failureDisposition.unblockCondition, /fingerprint changes/, "startup unblock condition remains explicit");
    assert.equal(startupCalls, 1, "unchanged startup evidence does not retry the executor");
    fingerprint = "startup-fingerprint-after-change";
    writeAt(r, "build/runtime/maintenance/daily_report.json", "fixture readiness restored");
    const retried = supervisor.run({stopBefore: "S01"});
    assert.equal(retried.status, "stopped", "changed startup evidence reaches the next stage boundary");
    assert.equal(startupCalls, 2, "changed startup evidence reruns startup");
    assert.equal(jobAt(r, "startup-maintenance").state.startupComplete, true, "successful retry completes startup");
    fs.rmSync(r, {recursive: true, force: true});
  }

  // Legacy startup-shaped terminal jobs migrate before stage-terminal reconciliation, then use
  // the same fingerprint guard. A real stage-scoped terminal failure is left untouched.
  {
    const r = proofRoot();
    addAt(r, "legacy-startup-maintenance", "EP804");
    const inbox = path.join(r, "production/inbox/legacy-startup-maintenance");
    const dir = path.join(r, "production/jobs/legacy-startup-maintenance");
    fs.mkdirSync(path.dirname(dir), {recursive: true});
    fs.renameSync(inbox, dir);
    const legacy = jobAt(r, "legacy-startup-maintenance");
    legacy.state = {
      status: "failed-nonretryable",
      startupComplete: false,
      failure: {classification: "maintenance-required", message: "stale skill check"},
      startupFailure: {fingerprint: "legacy-startup-fingerprint", classification: "maintenance-required"},
    };
    fs.writeFileSync(path.join(dir, "job.json"), JSON.stringify(legacy, null, 2));
    let fingerprint = "legacy-startup-fingerprint", startupCalls = 0;
    const supervisor = new AutopilotSupervisor({
      root: r,
      executor: {
        startupFingerprint: () => ({fingerprint}),
        startup: () => { startupCalls++; return {ok: true}; },
        resolve: () => stage("S01"),
        refreshCursor: () => ({ok: true}),
      },
      reasoningAdapter: {},
    });
    const unchanged = supervisor.run();
    assert.equal(unchanged.status, "blocked-infrastructure", "legacy startup failure migrates to infrastructure-blocked");
    assert.equal(unchanged.reason, "environment fingerprint recorded; waiting for a change", "legacy migration follows the typed infrastructure environment guard");
    const migrated = jobAt(r, "legacy-startup-maintenance");
    assert.equal(migrated.state.startupFailureRecovery.from, "failed-nonretryable", "legacy migration records its prior status");
    assert.equal(migrated.state.startupFailureRecovery.to, "blocked-infrastructure", "legacy migration records its new status");
    assert.ok(migrated.state.startupFailureRecovery.at, "legacy migration records when it occurred");
    assert.equal(startupCalls, 0, "unchanged legacy startup evidence is not retried");
    fingerprint = "legacy-startup-fingerprint-after-change";
    writeAt(r, "build/runtime/maintenance/daily_report.json", "fixture readiness restored");
    assert.equal(supervisor.run({stopBefore: "S01"}).status, "stopped", "changed legacy startup evidence resumes past startup");
    assert.equal(startupCalls, 1, "changed legacy startup evidence reruns startup once");

    const stageRoot = proofRoot();
    addAt(stageRoot, "stage-terminal-unchanged", "EP805");
    const stageInbox = path.join(stageRoot, "production/inbox/stage-terminal-unchanged");
    const stageDir = path.join(stageRoot, "production/jobs/stage-terminal-unchanged");
    fs.mkdirSync(path.dirname(stageDir), {recursive: true});
    fs.renameSync(stageInbox, stageDir);
    const stageJob = jobAt(stageRoot, "stage-terminal-unchanged");
    stageJob.state = {
      status: "failed-nonretryable",
      startupComplete: false,
      lastProgressStage: "S03",
      failure: {classification: "maintenance-required", stage: "S03", message: "stage-scoped terminal failure"},
      startupFailure: {fingerprint: "stage-fingerprint", classification: "maintenance-required"},
    };
    fs.writeFileSync(path.join(stageDir, "job.json"), JSON.stringify(stageJob, null, 2));
    const beforeFailure = {...stageJob.state.failure};
    let stageStartupCalls = 0;
    const stageSupervisor = new AutopilotSupervisor({
      root: stageRoot,
      executor: {startupFingerprint: () => ({fingerprint: "changed"}), startup: () => { stageStartupCalls++; return {ok: true}; }},
      reasoningAdapter: {},
    });
    assert.equal(stageSupervisor.run().status, "blocked-infrastructure", "stage-scoped maintenance failure follows its infrastructure classification without startup migration");
    const stageAfter = jobAt(stageRoot, "stage-terminal-unchanged");
    const {inputFingerprint: stageFailureFingerprint, ...stageFailureEvidence} = stageAfter.state.failure;
    assert.deepEqual(stageFailureEvidence, beforeFailure, "stage-scoped terminal failure evidence remains unchanged apart from its required input binding");
    assert.equal(stageFailureFingerprint.stage, "S03", "stage-scoped failure gains a stage-bound input fingerprint");
    assert.match(stageFailureFingerprint.sha256, /^[a-f0-9]{64}$/, "stage-scoped input fingerprint is hash-bound");
    assert.equal(stageAfter.state.startupFailureRecovery, undefined, "stage-scoped failure does not migrate as startup-shaped");
    assert.equal(stageStartupCalls, 0, "stage-scoped terminal failure never re-enters startup");
    fs.rmSync(stageRoot, {recursive: true, force: true});
    fs.rmSync(r, {recursive: true, force: true});
  }

  // Phase 3.5 intake: every case runs against a temp root with fake adapters.
  // A Windows UTF-8 BOM is valid control JSON, while claimed unreadable jobs
  // must become durable terminal evidence rather than disappearing into idle.
  {const r=proofRoot(),dir=path.join(r,"production/jobs","bom-claimed"),inbox=path.join(r,"production/inbox","aaa-inbox"),manifest={jobId:"bom-claimed",inputs:{audio:"n.mp3",script:"s.md"}};fs.mkdirSync(dir,{recursive:true});fs.mkdirSync(inbox,{recursive:true});fs.writeFileSync(path.join(dir,"n.mp3"),"audio");fs.writeFileSync(path.join(dir,"s.md"),"script");fs.writeFileSync(path.join(dir,"job.json"),Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(JSON.stringify(manifest))]));writeAt(r,"production/inbox/aaa-inbox/job.json",{jobId:"aaa-inbox",inputs:{audio:"n.mp3",script:"s.md"}});assert.equal(validateManifest(r,dir).jobId,"bom-claimed","BOM-prefixed UTF-8 manifest validates");let startup=0,calls=0,pos=0;const supervisor=new AutopilotSupervisor({root:r,reasoningAdapter:{run:()=>{throw new Error("no reasoning");}},executor:{startup:()=>{startup++;return {ok:true};},resolve:()=>pos===0?stage("BOM"):null,runRecoveryStep:()=>{calls++;pos++;return {ok:true};}}});assert.equal(supervisor.run().status,"progressed","already-claimed BOM job resumes into normal progress");assert.equal(startup,1,"BOM job reaches startup");assert.equal(calls,1,"BOM job reaches deterministic progress");assert(fs.existsSync(path.join(inbox,"job.json")),"existing claimed job prevents duplicate inbox claim");assert(fs.existsSync(path.join(r,"production/reservations","EP001")),"no episode is reserved until BOM manifest validation succeeds");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot(),dir=path.join(r,"production/inbox","plain"),spaced=path.join(r,"production/inbox","spaced");fs.mkdirSync(dir,{recursive:true});fs.mkdirSync(spaced,{recursive:true});for(const d of [dir,spaced]){fs.writeFileSync(path.join(d,"n.mp3"),"audio");fs.writeFileSync(path.join(d,"s.md"),"script");}fs.writeFileSync(path.join(dir,"job.json"),JSON.stringify({jobId:"plain",inputs:{audio:"n.mp3",script:"s.md"}}));fs.writeFileSync(path.join(spaced,"job.json")," \n\t"+JSON.stringify({jobId:"spaced",inputs:{audio:"n.mp3",script:"s.md"}}));assert.equal(validateManifest(r,dir).jobId,"plain","BOM-free UTF-8 manifest remains valid");assert.equal(validateManifest(r,spaced).jobId,"spaced","JSON.parse-compatible leading whitespace remains valid");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot(),dir=path.join(r,"production/jobs","broken-claimed"),original=Buffer.from('{"jobId":');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,"job.json"),original);let startup=0,calls=0;const supervisor=new AutopilotSupervisor({root:r,reasoningAdapter:{run:()=>{throw new Error("no reasoning");}},executor:{startup:()=>{startup++;return {ok:true};},resolve:()=>{calls++;return null;}}});assert.equal(supervisor.run().status,"failed-nonretryable","malformed claimed job is reconciled, not silently idle");const failed=jobAt(r,"broken-claimed");assert.equal(failed.state.status,"failed-nonretryable","malformed claimed job has durable terminal status");assert.equal(failed.failure.classification,"invalid-manifest","malformed claimed job has invalid-manifest classification");assert.deepEqual(fs.readFileSync(path.join(dir,failed.failure.originalManifest.path)),original,"original malformed manifest bytes are preserved exactly");assert.equal(failed.failure.originalManifest.sha256,crypto.createHash("sha256").update(original).digest("hex"),"original byte hash is durable evidence");assert.equal(fs.existsSync(path.join(r,"production/reservations")),false,"no episode is reserved before malformed manifest validation");assert.equal(startup,0,"malformed manifest never starts production");assert.equal(calls,0,"malformed manifest never reaches recovery execution");assert.equal(supervisor.run().status,"idle","terminal malformed job is not retried on the next watch poll");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot(),dir=path.join(r,"production/jobs","semantic-invalid"),original={jobId:"semantic-invalid",inputs:{audio:"missing.mp3",script:"missing.md"}};fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,"job.json"),JSON.stringify(original));let startup=0;const supervisor=new AutopilotSupervisor({root:r,reasoningAdapter:{run:()=>{throw new Error("no reasoning");}},executor:{startup:()=>{startup++;return {ok:true};},resolve:()=>{throw new Error("no recovery");}}});assert.equal(supervisor.run().status,"failed-nonretryable","semantically invalid manifest becomes durable failure");const failed=jobAt(r,"semantic-invalid");assert.deepEqual(failed.inputs,original.inputs,"semantically invalid manifest preserves valid original fields");assert.equal(failed.failure.classification,"invalid-manifest","missing required inputs have durable invalid-manifest classification");assert.equal(startup,0,"semantic invalidity consumes no startup or provider retry");assert.equal(fs.existsSync(path.join(r,"production/reservations")),false,"semantic invalidity reserves no episode");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot(),hidden=path.join(r,"production/inbox",".incoming-atomic"),visible=path.join(r,"production/inbox","published-atomic");fs.mkdirSync(hidden,{recursive:true});fs.writeFileSync(path.join(hidden,"n.mp3"),"audio");fs.writeFileSync(path.join(hidden,"s.md"),"script");fs.writeFileSync(path.join(hidden,"job.json"),JSON.stringify({jobId:"published-atomic",inputs:{audio:"n.mp3",script:"s.md"}}));let startup=0,calls=0,pos=0;const supervisor=new AutopilotSupervisor({root:r,reasoningAdapter:{run:()=>{throw new Error("no reasoning");}},executor:{startup:()=>{startup++;return {ok:true};},resolve:()=>pos?null:stage("PUBLISH"),runRecoveryStep:()=>{calls++;pos++;return {ok:true};}}});assert.equal(supervisor.run().status,"idle","hidden staging directory is ignored before publication");assert.equal(startup,0,"hidden staging causes no startup");fs.renameSync(hidden,visible);assert.equal(supervisor.run().status,"progressed","atomic rename publishes a complete job exactly once");assert.equal(startup,1,"published atomic job starts once");assert.equal(calls,1,"published atomic job advances once");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot(),dir=path.join(r,"production/inbox","copying");fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,"n.mp3"),"partial audio");let startup=0,calls=0,pos=0;const supervisor=new AutopilotSupervisor({root:r,reasoningAdapter:{run:()=>{throw new Error("no reasoning");}},executor:{startup:()=>{startup++;return {ok:true};},resolve:()=>pos?null:stage("PUBLISH"),runRecoveryStep:()=>{calls++;pos++;return {ok:true};}}});assert.equal(supervisor.run().status,"waiting-intake","visible directory without job.json waits for publication");assert.equal(fs.existsSync(path.join(r,"production/jobs","copying")),false,"incomplete visible directory is not moved");assert.equal(fs.existsSync(path.join(r,"production/reservations")),false,"incomplete visible directory reserves no episode");assert.equal(startup,0,"incomplete visible directory causes no startup");fs.writeFileSync(path.join(dir,"s.md"),"script");fs.writeFileSync(path.join(dir,"job.json"),JSON.stringify({jobId:"copying",inputs:{audio:"n.mp3",script:"s.md"}}));assert.equal(supervisor.run().status,"progressed","published manifest becomes claimable on next reconciliation");assert.equal(startup,1,"published manifest starts once");assert.equal(calls,1,"published manifest advances once");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot(),dir=path.join(r,"production/inbox","bom-published");fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,"n.mp3"),"audio");fs.writeFileSync(path.join(dir,"s.md"),"script");fs.writeFileSync(path.join(dir,"job.json"),Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(JSON.stringify({jobId:"bom-published",inputs:{audio:"n.mp3",script:"s.md"}}))]));let startup=0,pos=0;const supervisor=new AutopilotSupervisor({root:r,reasoningAdapter:{run:()=>{throw new Error("no reasoning");}},executor:{startup:()=>{startup++;return {ok:true};},resolve:()=>pos?null:stage("BOM-PUBLISHED"),runRecoveryStep:()=>{pos++;return {ok:true};}}});assert.equal(supervisor.run().status,"progressed","BOM-prefixed published job is accepted");assert.equal(startup,1,"published BOM reaches startup");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot(),dir=path.join(r,"production/inbox","malformed-published");fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,"job.json"),'{"jobId":');let startup=0,calls=0;const supervisor=new AutopilotSupervisor({root:r,reasoningAdapter:{run:()=>{throw new Error("no reasoning");}},executor:{startup:()=>{startup++;return {ok:true};},resolve:()=>{calls++;return null;}}});assert.equal(supervisor.run().status,"failed-nonretryable","malformed published job is durably failed");assert.equal(jobAt(r,"malformed-published").failure.classification,"invalid-manifest","published malformed job records invalid-manifest");assert.equal(startup,0,"published malformed job has no startup");assert.equal(calls,0,"published malformed job has no recovery or provider activity");assert.equal(supervisor.run().status,"idle","second terminal malformed poll does not rewrite evidence");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot(),dir=path.join(r,"production/jobs","missing-manifest");fs.mkdirSync(dir,{recursive:true});let startup=0,calls=0;const supervisor=new AutopilotSupervisor({root:r,reasoningAdapter:{run:()=>{throw new Error("no reasoning");}},executor:{startup:()=>{startup++;return {ok:true};},resolve:()=>{calls++;return null;}}});assert.equal(supervisor.run().status,"failed-nonretryable","claimed missing manifest is durably failed without a watcher crash");const failed=jobAt(r,"missing-manifest");assert.deepEqual(failed.failure.originalManifest,{path:null,sha256:null,missing:true},"missing claimed manifest has truthful absent-byte evidence");assert.equal(fs.existsSync(path.join(r,"production/reservations")),false,"missing claimed manifest reserves no episode");assert.equal(startup,0,"missing claimed manifest has no startup");assert.equal(calls,0,"missing claimed manifest has no recovery or provider activity");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot(),dir=path.join(r,"production/jobs","leased-malformed");fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,"job.json"),'{"jobId":');const policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"),"utf8")),owner=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"owner"}),contender=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"contender"});assert.equal(owner.acquireLease(dir,null,policy),true,"first supervisor acquires invalid-job lease before reconciliation");assert.equal(contender.run().status,"leased","second supervisor cannot reconcile an invalid job without the lease");assert.equal(owner.run().status,"failed-nonretryable","lease owner alone records invalid-manifest failure");assert.equal(contender.run().status,"idle","terminal invalid job is not rewritten by later polls");fs.rmSync(r,{recursive:true,force:true});}

  // Queue liveness: published jobs take precedence over incomplete visible siblings.
  {const r=proofRoot();fs.mkdirSync(path.join(r,"production/inbox","aaa-incomplete"),{recursive:true});addAt(r,"zzz-ready");const f=makeProgressSupervisor(r,[stage("READY")]);assert.equal(f.supervisor.run().status,"progressed","incomplete-first sort still claims the ready job");assert(fs.existsSync(path.join(r,"production/jobs","zzz-ready","job.json")),"ready sibling is claimed");assert(fs.existsSync(path.join(r,"production/inbox","aaa-incomplete")),"incomplete sibling remains in inbox");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot();addAt(r,"aaa-ready");fs.mkdirSync(path.join(r,"production/inbox","zzz-incomplete"),{recursive:true});const f=makeProgressSupervisor(r,[stage("READY")]);assert.equal(f.supervisor.run().status,"progressed","ready-first sort claims the ready job");assert(fs.existsSync(path.join(r,"production/jobs","aaa-ready","job.json")),"ready job is claimed");assert(fs.existsSync(path.join(r,"production/inbox","zzz-incomplete")),"incomplete sibling remains in inbox");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot();fs.mkdirSync(path.join(r,"production/inbox","only-incomplete"),{recursive:true});const supervisor=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{}}),result=supervisor.run();assert.equal(result.status,"waiting-intake","only incomplete visible job waits for intake");assert.equal(path.basename(result.jobDir),"only-incomplete","only incomplete result identifies deterministic directory");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot();addAt(r,"zzz-ready");addAt(r,"aaa-ready");const f=makeProgressSupervisor(r,[stage("READY")]);assert.equal(f.supervisor.run().status,"progressed","multiple published jobs make progress");assert(fs.existsSync(path.join(r,"production/jobs","aaa-ready","job.json")),"multiple ready jobs retain lexical claim ordering");assert(fs.existsSync(path.join(r,"production/inbox","zzz-ready","job.json")),"later ready job remains queued");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot(),hidden=path.join(r,"production/inbox",".ready-staging"),incomplete=path.join(r,"production/inbox","visible-incomplete");fs.mkdirSync(hidden,{recursive:true});fs.mkdirSync(incomplete,{recursive:true});fs.writeFileSync(path.join(hidden,"job.json"),'{}');const result=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{}}).run();assert.equal(result.status,"waiting-intake","hidden published staging job is ignored beside visible incomplete intake");assert.equal(path.basename(result.jobDir),"visible-incomplete","visible incomplete intake remains the wait target");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot(),malformed=path.join(r,"production/inbox","aaa-malformed"),incomplete=path.join(r,"production/inbox","zzz-incomplete");fs.mkdirSync(malformed,{recursive:true});fs.mkdirSync(incomplete,{recursive:true});fs.writeFileSync(path.join(malformed,"job.json"),'{"jobId":');const result=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{}}).run(),failed=jobAt(r,"aaa-malformed");assert.equal(result.status,"failed-nonretryable","malformed published job is claimed despite incomplete sibling");assert.equal(failed.failure.classification,"invalid-manifest","malformed claimed job is durably reconciled");assert(fs.existsSync(path.join(r,"production/jobs","aaa-malformed",".supervisor-lease","owner.json")),"malformed published job acquires its lease before reconciliation");assert(fs.existsSync(incomplete),"incomplete sibling does not suppress malformed reconciliation");fs.rmSync(r,{recursive:true,force:true});}

  // 1: twelve actual run() calls each resolve, execute, and advance a distinct stage.
{const r=proofRoot();addAt(r);const stages=Array.from({length:13},(_,i)=>stage(`T${String(i+1).padStart(2,"0")}`));const f=makeProgressSupervisor(r,stages);for(let i=0;i<12;i++)assert.equal(f.supervisor.run().status,"progressed",`12-stage run ${i+1} advances`);assert.equal(f.calls(),12,"twelve distinct stages actually executed");const counters=jobAt(r).state.counters;for(const s of stages.slice(0,12))assert.deepEqual(counters[s.id],{retries:0,noProgress:0},`successful ${s.id} resets its counters`);fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();addAt(r,"stale-success");const manifestPath=path.join(r,"production/inbox","stale-success","job.json"),manifest=JSON.parse(fs.readFileSync(manifestPath,"utf8"));manifest.state={status:"claimed",startupComplete:true,failure:{classification:"nonretryable",stage:"OLD",message:"historical stage failure"},failureHistory:[{stage:"OLD",message:"historical stage failure"}],terminalRecovery:{attemptedAt:"2026-08-01T00:00:00.000Z",status:"historical"},counters:{ADVANCE:{retries:0,noProgress:1}}};fs.writeFileSync(manifestPath,JSON.stringify(manifest));const f=makeProgressSupervisor(r,[stage("ADVANCE")]);assert.equal(f.supervisor.run().status,"progressed","successful stage advances past stale failure");const state=jobAt(r,"stale-success").state;assert.equal(state.failure,null,"successful stage clears only the current failure");assert.deepEqual(state.counters.ADVANCE,{retries:0,noProgress:0},"successful stage resets normal counters");assert.deepEqual(state.failureHistory,[{stage:"OLD",message:"historical stage failure"}],"failure history is preserved");assert.deepEqual(state.terminalRecovery,{attemptedAt:"2026-08-01T00:00:00.000Z",status:"historical"},"terminal recovery is preserved");fs.rmSync(r,{recursive:true,force:true});}

// 2-4: retry accounting is persisted per stage; static blockers never consume it.
{const r=proofRoot();addAt(r);let clock=Date.now();const f=makeProgressSupervisor(r,[stage("RETRY")],{failure:"provider-retryable",now:()=>clock});const first=f.supervisor.run();assert.equal(first.status,"deferred-rate-limit");assert.match(first.nextEligibleAt,/T/);assert.equal(jobAt(r).state.deferredWorker.status,"deferred-rate-limit");assert.equal(jobAt(r).state.counters.RETRY.retries,0,"known provider deferrals do not consume the engineering retry budget");assert.equal(f.supervisor.run().status,"provider-deferred","watch polls before eligibility without rerunning the provider");clock=Date.parse(first.nextEligibleAt)+1;assert.equal(f.supervisor.run().status,"deferred-rate-limit","eligible retry records a fresh bounded defer");assert.equal(jobAt(r).state.counters.RETRY.retries,0,"eligible provider deferral remains outside the engineering retry budget");assert.equal(f.calls(),2,"only eligible provider retries execute");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();addAt(r,"retry-identity-reset");const manifestPath=path.join(r,"production/inbox/retry-identity-reset/job.json"),manifest=JSON.parse(fs.readFileSync(manifestPath));manifest.state={status:"claimed",startupComplete:true,counters:{S08:{retries:3,noProgress:0,retryIdentity:"legacy-ambiguous-route"}}};fs.writeFileSync(manifestPath,JSON.stringify(manifest));let calls=0,pos=0;const identified={...stage("S08"),retryIdentity:"media-provider-preflight-s08"},executor={startup:()=>({ok:true}),resolve:()=>pos?stage("S09"):identified,runRecoveryStep:()=>{calls++;pos++;return {ok:true};}},supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}});assert.equal(supervisor.run().status,"progressed","changed protected retry identity receives a fresh bounded budget");assert.equal(calls,1,"legacy retry count cannot suppress the new S08 route");assert.deepEqual(jobAt(r,"retry-identity-reset").state.counters.S08,{retries:0,noProgress:0,retryIdentity:"media-provider-preflight-s08"},"new retry identity is persisted with reset counters");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();addAt(r,"retry-identity-retained");const manifestPath=path.join(r,"production/inbox/retry-identity-retained/job.json"),manifest=JSON.parse(fs.readFileSync(manifestPath));manifest.state={status:"claimed",startupComplete:true,counters:{S08:{retries:3,noProgress:0,retryIdentity:"media-provider-preflight-s08"}}};fs.writeFileSync(manifestPath,JSON.stringify(manifest));let calls=0;const identified={...stage("S08"),retryIdentity:"media-provider-preflight-s08"},supervisor=new AutopilotSupervisor({root:r,executor:{startup:()=>({ok:true}),resolve:()=>identified,runRecoveryStep:()=>{calls++;return {ok:true};}},reasoningAdapter:{run:()=>({ok:true})}});assert.equal(supervisor.run().reason,"retry-limit","same protected retry identity retains its bounded limit");assert.equal(calls,0,"same-identity exhausted stage is not executed");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();addAt(r,"s12-refresh-counter");let packages=0;const s12={id:"S12",retryIdentity:"history-candidates-with-s12-preflight-refresh",persistentSupervisor:{workflow:[{id:"refresh",kind:"provider-preflight",packageScript:"media:preflight:s12-refresh",args:[]}]}},supervisor=new AutopilotSupervisor({root:r,executor:{startup:()=>({ok:true}),resolve:()=>s12,runPackage:()=>{packages++;return {ok:false,classification:"provider-retryable",error:"refresh failed"};}},reasoningAdapter:{run:()=>({ok:true})}});assert.equal(supervisor.run().status,"deferred-rate-limit","distinct S12 refresh failure is persisted as deferred infrastructure");assert.equal(packages,1,"S12 refresh executes once");assert.deepEqual(jobAt(r,"s12-refresh-counter").state.counters.S12,{retries:1,noProgress:0,retryIdentity:"history-candidates-with-s12-preflight-refresh"},"S12 refresh failure charges only the S12 workflow identity");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();addAt(r,"providerless-preflight-backoff");let clock=Date.now(),calls=0;const s08={id:"S08",retryIdentity:"media-provider-preflight-s08",persistentSupervisor:{workflow:[{id:"probe",kind:"provider-preflight",packageScript:"media:preflight:s08",args:[]}]}};const supervisor=new AutopilotSupervisor({root:r,now:()=>clock,executor:{startup:()=>({ok:true}),resolve:()=>s08,runPackage:()=>{calls++;return {ok:false,classification:"provider-retryable",error:"host-wide provider preflight failed"};}},reasoningAdapter:{run:()=>({ok:true})}});const first=supervisor.run();assert.equal(first.status,"deferred-rate-limit");assert.equal(jobAt(r,"providerless-preflight-backoff").state.deferredWorker.providerlessAttempts,1,"first providerless preflight records its backoff attempt");clock=Date.parse(first.nextEligibleAt)+1;const second=supervisor.run();assert.equal(second.status,"deferred-rate-limit");assert.equal(jobAt(r,"providerless-preflight-backoff").state.deferredWorker.providerlessAttempts,2,"second providerless preflight increments the persisted backoff attempt");assert.equal(Date.parse(second.nextEligibleAt)-clock,120000,"second providerless preflight doubles the cooldown to two minutes");assert.equal(calls,2,"backoff does not suppress an eligible retry, only delays it");fs.rmSync(r,{recursive:true,force:true});}
// A provider-deferred S15 review can still emit a current frontier request. The
// declared S14 materialization recovery must run before the supervisor parks on
// cooldown, otherwise every retry repeats review against the same missing media.
{const r=proofRoot();addAt(r,"materialization-provider-defer","EP742");const batchHash="batch-fixture",candidateId="library:fixture-source",requestPath="assets/history/_review/frontier_expansion.json",s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}] }},s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{materializationRecovery:{stageId:"S14",requestFile:requestPath},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s14,s15]});writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash,items:{beat_one:{candidates:[{id:candidateId}]}}});writeAt(r,requestPath,{schemaVersion:1,episode:"EP742",batchHash,pairs:[{name:"beat_one",candidateId}]});const calls=[],executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{calls.push(call.script);if(call.script==="media:review:llm"){writeAt(r,requestPath,{schemaVersion:1,episode:"EP742",batchHash,pairs:[{name:"beat_one",candidateId}],requestId:"fresh-frontier"});return {ok:false,status:"deferred-rate-limit",nextEligibleAt:new Date(Date.now()+60000).toISOString(),provider:"gemini",reason:"fixture rate limit"};}if(call.script==="history:strips")return {ok:true};return {ok:false,classification:"test-unexpected",error:call.script};}};const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}}).run();assert.equal(result.status,"deferred-rate-limit","provider defer precedes materialization recovery");assert.deepEqual(calls,["media:review:llm"],"no S14 or second S15 launch during the provider cooldown");const state=jobAt(r,"materialization-provider-defer").state;assert.equal(state.failure,null);assert.equal(state.deferredWorker.nextEligibleAt,result.nextEligibleAt);assert.equal(state.materializationRecovery,undefined);assert.equal(fs.existsSync(path.join(r,"assets/history/_review/typed_frontier_review.json")),false,"defer cannot create an unsealed semantic frontier");fs.rmSync(r,{recursive:true,force:true});}
// A current S15 frontier request survives typed-queue reconstruction. Rebuilding the queues may
// choose a different unreviewed candidate, but it must not discard the exact pair the preceding
// S15 run named for deterministic materialization.
{const r=proofRoot();addAt(r,"typed-frontier-preserve","EP742");const batchHash="batch-typed-frontier-preserve",gapPath="assets/history/_review/shortlist_gaps.json",recoveryPath="assets/history/_review/typed_review_gap_recovery.json",preservedId="library:fixture-preserved",rebuiltId="library:fixture-rebuilt",s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}] }},s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s14,s15]});writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash,items:{beat_one:{mediaType:"image",candidates:[{id:preservedId,mediaType:"image",relevanceScore:99},{id:rebuiltId,mediaType:"image",relevanceScore:4}]}}});writeAt(r,"assets/history/_review/shortlist.json",{schemaVersion:1,episode:"EP742",batchHash,items:{beat_one:[]}});writeAt(r,"assets/history/_review/frontier_expansion.json",{schemaVersion:1,episode:"EP742",batchHash,pairs:[{name:"beat_one",candidateId:preservedId,reason:"exact pending materialization"}],assignmentPairs:[],semanticPairs:[{name:"beat_one",candidateId:preservedId,reason:"exact pending materialization"}]});writeAt(r,gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph"}]});writeAt(r,recoveryPath,{schemaVersion:1,episode:"EP742",batchHash,queues:{assignmentConflict:[],actionWindow:[],illustrativeImageTerminal:[],providerCoverage:[],providerDeferred:[],evidenceRequired:[],rightsOrTechnical:[],semantic:[{name:"beat_one",reason:"semantic graph",normalizedReason:"SEMANTIC_EXHAUSTED"}],ambiguousReview:[]}});const jobFile=path.join(r,"production/inbox/typed-frontier-preserve/job.json"),job=JSON.parse(fs.readFileSync(jobFile,"utf8"));job.state={status:"claimed",startupComplete:true,terminalRecovery:{attemptedAt:new Date().toISOString(),stage:"S15",reason:"bounded S15 typed residual queue boundary"},qualityGapRecovery:{batchHash,typedRecovery:{status:"manifested",manifest:recoveryPath}}};fs.writeFileSync(jobFile,JSON.stringify(job));const calls=[],executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{calls.push(call.script);return {ok:true};}};const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>{throw new Error("preserved typed frontier must not invoke review reasoning");}}}).run();assert.equal(result.status,"progressed","typed recovery preserves a pending exact frontier before S14");assert.deepEqual(calls,["history:strips"],"preserved frontier remains a deterministic S14 materialization route");const frontier=readAt(r,"assets/history/_review/frontier_expansion.json");assert(frontier.pairs.some(row=>row.name==="beat_one"&&row.candidateId===preservedId),"the pending exact candidate/beat pair survives queue reconstruction");assert.equal(jobAt(r,"typed-frontier-preserve").state.qualityGapRecovery.typedRecovery.assignmentMaterialization.preservedCurrentFrontierPairs,1,"preserved frontier count is recorded in typed recovery evidence");fs.rmSync(r,{recursive:true,force:true});}
// A review-quality failure widens the candidate pool through the canonical stages exactly once;
// it does not re-run only S14 or loop on the same batch.
{const r=proofRoot();addAt(r,"quality-gap-route","EP742");const batchHash="batch-quality",gapPath="assets/history/_review/shortlist_gaps.json",candidateId="library:fixture-source",s12={id:"S12",retryIdentity:"history-candidates",persistentSupervisor:{workflow:[{id:"refresh",kind:"provider-preflight",packageScript:"media:preflight:s12-refresh",args:[]},{id:"candidates",kind:"remote-producer",packageScript:"history:candidates",args:[]}] }},s13={id:"S13",retryIdentity:"media-shortlist",persistentSupervisor:{workflow:[{id:"shortlist",kind:"deterministic-producer",packageScript:"media:shortlist",args:[]}] }},s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}] }},s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s12,s13,s14,s15]});writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash,items:{beat_one:{candidates:[{id:candidateId}]}}});writeAt(r,gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph"}],generatedAt:"before"});const calls=[],executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{calls.push(call.script);if(call.script==="media:review:llm"){writeAt(r,gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph"}],generatedAt:new Date().toISOString()});return {ok:false,classification:"nonretryable",error:"semantic graph"};}return {ok:true};}};const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}}).run();assert.equal(result.status,"progressed","review-quality failure triggers bounded candidate widening");assert.deepEqual(calls,["media:review:llm","media:preflight:s12-refresh","history:candidates","media:shortlist","history:strips"],"quality widening runs S12, S13, and S14 once in canonical order");const state=jobAt(r,"quality-gap-route").state;assert.deepEqual(state.qualityGapRecovery.completedStageIds,["S12","S13","S14"],"quality widening checkpoint records every completed stage");assert.equal(state.lastProgressStage,"S14","quality widening returns the frontier to materialized S14");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();addAt(r,"quality-gap-provider-defer","EP742");const batchHash="batch-quality-provider",gapPath="assets/history/_review/shortlist_gaps.json",candidateId="library:fixture-source",s12={id:"S12",retryIdentity:"history-candidates",persistentSupervisor:{workflow:[{id:"refresh",kind:"provider-preflight",packageScript:"media:preflight:s12-refresh",args:[]},{id:"candidates",kind:"remote-producer",packageScript:"history:candidates",args:[]}] }},s13={id:"S13",retryIdentity:"media-shortlist",persistentSupervisor:{workflow:[{id:"shortlist",kind:"deterministic-producer",packageScript:"media:shortlist",args:[]}] }},s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}] }},s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s12,s13,s14,s15]});writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash,items:{beat_one:{candidates:[{id:candidateId}]}}});writeAt(r,gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph"}],generatedAt:"before"});const calls=[],executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{calls.push(call.script);if(call.script==="media:review:llm"){writeAt(r,gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph"}],generatedAt:new Date().toISOString()});return {ok:false,classification:"nonretryable",error:"semantic graph"};}if(call.script==="media:preflight:s12-refresh")return {ok:false,classification:"provider-retryable",error:"media:preflight:s12-refresh exit: exit 1",provider:"gemini"};return {ok:true};}};const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}}).run();assert.equal(result.status,"deferred-rate-limit","provider-preflight widening failure is deferred instead of terminalized");assert.deepEqual(calls,["media:review:llm","media:preflight:s12-refresh"],"provider-preflight defer stops the widening cycle before later stages");const state=jobAt(r,"quality-gap-provider-defer").state;assert.equal(state.status,"claimed","provider-preflight defer leaves the job retryable");assert.equal(state.failure,null,"provider-preflight defer does not write a terminal failure");assert.equal(state.deferredWorker.status,"deferred-rate-limit","provider-preflight defer records cooldown state");fs.rmSync(r,{recursive:true,force:true});}
// A typed S15 boundary is consumed before the review producer is invoked: one sparse S14
// materialization pass is allowed, and the supervisor records the frontier state for the next S15.
{const outcomeFailure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-18T16:14:05.164Z"},outcomeJob={state:{status:"failed-nonretryable",failure:outcomeFailure,lastProgressStage:"S14",qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:1,checkpointMarkerAttempts:1,checkpointMarkerReplayAttempts:1,actionWindowAttempts:1}}}},outcomeAuthority={ok:true,commit:"after-outcome-rebind-fix",pinnedAt:Date.parse("2026-08-18T16:15:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(outcomeJob,outcomeAuthority).eligible,true,"stale candidate outcomes may consume one bounded local rebind after the typed frontier");assert.equal(terminalRepairEligibility(outcomeJob,outcomeAuthority).reason,"bounded S15 candidate outcome rebind","candidate outcome rebind reason is explicit");assert.equal(terminalRepairEligibility({...outcomeJob,state:{...outcomeJob.state,qualityGapRecovery:{...outcomeJob.state.qualityGapRecovery,outcomeRebind:{newBatchHash:"already-rebound"}}}},outcomeAuthority).eligible,false,"outcome rebind remains one-shot after its receipt is recorded");}
{const r=proofRoot();addAt(r,"typed-frontier-route","EP742");const batchHash="batch-typed-frontier",gapPath="assets/history/_review/shortlist_gaps.json",recoveryPath="assets/history/_review/typed_review_gap_recovery.json",candidateId="library:fixture-new",s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}] }},s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s14,s15]});writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash,items:{beat_one:{mediaType:"image",candidates:[{id:candidateId,mediaType:"image",relevanceScore:4}]}}});writeAt(r,"assets/history/_review/shortlist.json",{schemaVersion:1,episode:"EP742",batchHash,items:{beat_one:[]}});writeAt(r,gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"reuse conflict"}]});writeAt(r,recoveryPath,{schemaVersion:1,episode:"EP742",batchHash,queues:{assignmentConflict:[{name:"beat_one",reason:"reuse conflict",normalizedReason:"GLOBAL_ASSIGNMENT_CONFLICT"}],actionWindow:[],illustrativeImageTerminal:[],providerCoverage:[],providerDeferred:[],evidenceRequired:[],rightsOrTechnical:[],semantic:[],ambiguousReview:[]}});const jobFile=path.join(r,"production/inbox/typed-frontier-route/job.json"),job=JSON.parse(fs.readFileSync(jobFile,"utf8"));job.state={status:"claimed",startupComplete:true,terminalRecovery:{attemptedAt:new Date().toISOString(),stage:"S15",reason:"bounded S15 typed residual queue boundary"},qualityGapRecovery:{batchHash,typedRecovery:{status:"manifested",manifest:recoveryPath}}};fs.writeFileSync(jobFile,JSON.stringify(job));const calls=[],executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{calls.push(call.script);return {ok:true};}};const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>{throw new Error("typed frontier must not invoke review reasoning");}}}).run();assert.equal(result.status,"progressed","typed boundary materializes a sparse frontier before S15");assert.deepEqual(calls,["history:strips"],"typed frontier does not replay the full S15 review producer");assert.equal(jobAt(r,"typed-frontier-route").state.qualityGapRecovery.typedRecovery.status,"frontier-materialized","typed frontier progress is durable");fs.rmSync(r,{recursive:true,force:true});}
// Once the widening proof is exhausted, the supervisor may take the explicit image-only terminal
// miss route exactly once. It must issue a job-scoped attestation, convert through the dedicated
// package route, and retain the normal independent verifier.
{const r=proofRoot();addAt(r,"quality-gap-terminal","EP742");const batchHash="batch-quality-terminal",gapPath="assets/history/_review/shortlist_gaps.json",candidateId="library:fixture-source",s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath,maxEpisodeWideningCycles:2},terminalMissRecovery:{packageScript:"media:review:resolve-gaps-terminal",verifyPackageScript:"history:review",kind:"exhausted-review-quality"},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s15]});writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash,items:{beat_one:{outcome:"selected",mediaType:"image",productionClass:"illustrative",fallbackLadder:["owned-library","generated-last"],candidates:[{id:candidateId}]}}});writeAt(r,gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"generic illustrative context"}],reviewFrontier:{schemaVersion:1,batchHash,status:"REVIEW_FRONTIER_BOUNDS_EXHAUSTED",runId:"review-run",rounds:3,judgments:24},generatedAt:"before"});const manifestPath=path.join(r,"production/inbox/quality-gap-terminal/job.json"),manifest=JSON.parse(fs.readFileSync(manifestPath));manifest.state={status:"claimed",startupComplete:true,qualityGapRecovery:{cycleCount:0,completedStageIds:[]}};fs.writeFileSync(manifestPath,JSON.stringify(manifest));const calls=[],executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{calls.push(call);if(call.script==="media:review:llm"){writeAt(r,gapPath,{episode:"EP742",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"generic illustrative context"}],reviewFrontier:{schemaVersion:1,batchHash,status:"REVIEW_FRONTIER_BOUNDS_EXHAUSTED",runId:"review-run",rounds:3,judgments:24},generatedAt:new Date().toISOString()});return {ok:false,classification:"nonretryable",error:"semantic graph"};}if(call.script==="media:review:resolve-gaps-terminal"){const gapSha256=crypto.createHash("sha256").update(fs.readFileSync(path.join(r,gapPath))).digest("hex"),attestationPath=call.args[call.args.indexOf("--attestation")+1],attestationSha256=crypto.createHash("sha256").update(fs.readFileSync(attestationPath)).digest("hex"),rungs=["bounded-widening","narrative-broll","still-motion","designed-registry","generated-illustrative-last"];writeAt(r,"assets/history/_review/treatment_ladder_receipt.json",sealTreatmentLadderReceipt({schemaVersion:1,kind:"s15-treatment-ladder",episode:"EP742",batchHash,gapSha256,planSha256:null,resultingBatchHash:batchHash,resultingGapSha256:gapSha256,resultingPlanSha256:null,attestationSha256,rungs,outcomes:[{allocationId:"allocation-one",beatId:"beat-one",name:"beat_one",role:"narrative-broll",status:"resolved",selectedRung:"generated-illustrative-last",rungs:rungs.map((name,index)=>({name,status:index===4?"selected":"exhausted"}))}]}));}return {ok:true};}};const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}}).run();assert.equal(result.status,"progressed","explicitly illustrative image gaps use the bounded terminal-miss bridge");assert.deepEqual(calls.map(call=>call.script),["media:review:llm","media:review:resolve-gaps-terminal","history:review"],"terminal bridge converts once then runs independent verification");assert(calls[1].args.includes("--attestation"),"terminal conversion receives a supervisor-issued attestation path");const state=jobAt(r,"quality-gap-terminal").state;assert.equal(state.qualityGapRecovery.terminalMissRecovery.status,"completed","terminal conversion is durably one-shot");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();addAt(r,"stale-authoring");writeAt(r,"build/config/staleness_reconciliation.json",JSON.parse(fs.readFileSync(path.join(process.cwd(),"build/config/staleness_reconciliation.json"),"utf8")));writeAt(r,"scripts/EP777/script.md","script");let pos=0;const packages=[],stale={id:"S06",state:"COMPLETED_STALE",reason:"S06 script artifact stale",evidence:["scripts/EP###/script.md"],staleRecovery:{kind:"deterministic-validator",packageScript:"script:validate",args:["EP###"],requiresExistingEvidence:true,requiresCurrentInputs:true},persistentSupervisor:{workflow:[{id:"author-script",kind:"deterministic-producer",packageScript:"script:author-fixture",args:[]},{id:"validate-script",kind:"deterministic-validator",packageScript:"script:validate",args:["EP###"]}]}},next=stage("S07"),supervisor=new AutopilotSupervisor({root:r,executor:{startup:()=>({ok:true}),resolve:()=>pos?next:stale,runPackage:call=>{packages.push(call.script);assert.deepEqual(call.args,call.script==="script:validate"?["EP777"]:[]);pos++;return {ok:true};}},reasoningAdapter:{run:()=>{throw new Error("fixture workflow should remain deterministic")}}});assert.equal(supervisor.run().status,"progressed","missing S06 authoring identity runs its declared workflow through stale reconciliation");assert.deepEqual(packages,["script:author-fixture","script:validate"],"stale S06 runs authoring and validation steps instead of validator-only recovery");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();addAt(r,"cross");let pos=0,clock=Date.now();const stages=[stage("OLD"),stage("NEW"),stage("DONE")],executor={startup:()=>({ok:true}),resolve:()=>stages[pos],runRecoveryStep:()=>pos===0?{ok:false,classification:"provider-retryable",error:"provider failed"}:(pos++,{ok:true})},sup=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})},now:()=>clock});assert.equal(sup.run().status,"deferred-rate-limit");assert.equal(jobAt(r,"cross").state.failure.stage,"OLD","real provider failure writes current failure");clock=Date.parse(jobAt(r,"cross").state.deferredWorker.nextEligibleAt)+1;pos=1;assert.equal(sup.run().status,"progressed");assert.deepEqual(jobAt(r,"cross").state.counters.NEW,{retries:0,noProgress:0},"successful later stage does not inherit prior retry count");fs.rmSync(r,{recursive:true,force:true});}
for(const classification of ["credential-blocked","budget-blocked","engine-not-ready"]){const r=proofRoot();addAt(r,`static-${classification}`);const f=makeProgressSupervisor(r,[stage("STATIC")],{failure:classification});assert.equal(f.supervisor.run().status,"blocked-infrastructure");assert.equal(f.supervisor.run().status,"idle",`${classification} is not re-claimed while its environment fingerprint is unchanged`);assert.equal(jobAt(r,`static-${classification}`).state.status,"blocked-infrastructure",`${classification} remains durably blocked`);assert.equal(jobAt(r,`static-${classification}`).state.counters.STATIC.retries,0,`${classification} does not consume provider retry`);fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();addAt(r,"nop");const f=makeProgressSupervisor(r,[stage("STILL")],{noProgress:true});assert.equal(f.supervisor.run().status,"failed-nonretryable","a declared action that returns success without canonical evidence is rejected immediately");assert.equal(jobAt(r,"nop").state.counters.STILL.noProgress,0,"false success does not consume the generic no-progress budget");f.supervisor.run();assert.equal(f.calls(),1,"the precise no-progress failure prevents an unchanged action loop");assert.equal(jobAt(r,"nop").state.counters.STILL.retries,0,"false success consumes no provider retry");assert.equal(jobAt(r,"nop").state.failure.classification,"episode-repairable","false success is typed as an episode evidence failure");assert.match(jobAt(r,"nop").state.failure.message,/declared stage action returned success.*canonical recovery remains/,"false success records the declared action and unchanged canonical boundary");fs.rmSync(r,{recursive:true,force:true});}

// 5: scope is observed from disk, including previously-excluded job-control state.
{const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))),workflow={outerSupervisor:{workflow:[{id:"author",kind:"author",artifact:"build/allowed.json"}]}};let runNumber=0;const run=fn=>{const jobId=`scope-${++runNumber}`,dir=path.join(r,"production/jobs",jobId),job={jobId,episode:"EP777"};fs.mkdirSync(dir,{recursive:true});return new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{run:task=>{fn(task);return {ok:true,changedFiles:[]};}}}).executeWorkflow(workflow,job,dir,policy);};assert.equal(run(task=>writeAt(r,task.allowedArtifacts[0],"ok")).ok,true,"allowed artifact write passes");assert.equal(run(task=>{writeAt(r,task.allowedArtifacts[0],"ok3");writeAt(r,"build/doctor/report.json","{}");writeAt(r,"build/STAGE_STATUS.md","status");}).ok,true,"a concurrent doctor/status write is not charged to the worker");assert.equal(run(task=>{writeAt(r,task.allowedArtifacts[0],"ok2");writeAt(r,"build/unrelated.json","bad");}).classification,"episode-repairable","unrelated episode write fails closed");assert.equal(run(()=>writeAt(r,"build/tools/hostile.mjs","bad")).classification,"engineering-repair-required","protected source write requires engineering repair");assert.equal(run(()=>writeAt(r,"production/jobs/other/job.json","bad")).classification,"engineering-repair-required","job-control mutation is observed despite fake changedFiles claim");assert(snapshotFiles(r).has("production/jobs/other/job.json"),"control plane is included in snapshots");fs.rmSync(r,{recursive:true,force:true});}
{const step={id:"bounded-author",kind:"author",artifact:"build/out.json",instruction:"Preserve exact input bindings."},task=taskFor(step,{id:"S21"},{episode:"EP777",jobId:"instruction"},"job-dir",{tier:"cheap"});assert.equal(task.artifactContract.instruction,step.instruction,"reasoning task receives the map-declared bounded author instruction");}
{const r=proofRoot();writeAt(r,"inputs/a.md","same authoritative text");writeAt(r,"inputs/b.md","same authoritative text");writeAt(r,"inputs/large.md","x".repeat(100));const envelope=inputEvidenceEnvelope(r,["inputs/a.md","inputs/b.md"],"EP777",{maxBytes:1000});assert.equal(envelope.evidence[0].content,"same authoritative text","OpenCode input envelope carries exact declared content");assert.equal(envelope.evidence[1].contentRef,"inputs/a.md","identical hash-bound inputs are deduplicated");assert.equal(envelope.requiresFileAccess,false);const oversized=inputEvidenceEnvelope(r,["inputs/large.md"],"EP777",{maxBytes:10});assert.equal(oversized.requiresFileAccess,true,"oversized evidence routes to a file-capable worker instead of truncating");assert.equal(Object.hasOwn(oversized.evidence[0],"content"),false,"oversized evidence is never silently truncated");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();writeAt(r,"build/config/worker_orchestration.json",{stateFile:"build/runtime/worker_pool_state.json",rateLimitStateFile:"build/runtime/provider_rate_limit_state.json",cacheRoot:"build/runtime/worker_cache"});const relative="build/runtime/worker_pool_state.json",file=path.join(r,relative),before=new Map(),after=new Map();writeAt(r,relative,{schemaVersion:1,models:{"opencode-go/test":{calls:1,failures:1}},taskFailures:{fingerprint:{error:"bounded refusal"}}});after.set(relative,sha256File(r,relative));const result={launcher:"opencode-go-direct",infrastructureWrites:[{path:relative,beforeSha256:null,afterSha256:after.get(relative)}]},verified=removeVerifiedWorkerInfrastructure({root:r,result,before,after,changed:[relative]});assert.equal(verified.ok,true,"trusted OpenCode bridge telemetry is schema/hash verified");assert.deepEqual(verified.changed,[],"verified bridge telemetry is removed from model mutation scope");const malformed={...result,infrastructureWrites:[{...result.infrastructureWrites[0],afterSha256:"0".repeat(64)}]};assert.equal(removeVerifiedWorkerInfrastructure({root:r,result:malformed,before,after,changed:[relative]}).ok,false,"telemetry hash tampering fails closed");assert.deepEqual(removeVerifiedWorkerInfrastructure({root:r,result,before,after,changed:[relative,"build/runtime/unrelated.json"]}).changed,["build/runtime/unrelated.json"],"unrelated runtime mutation remains visible");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();writeAt(r,"build/config/worker_orchestration.json",{stateFile:"build/runtime/worker_pool_state.json",rateLimitStateFile:"build/runtime/provider_rate_limit_state.json",cacheRoot:"build/runtime/worker_cache"});const relative="build/runtime/provider_rate_limit_state.json",before=new Map(),after=new Map(),reservation={reservationId:"peer-reservation",scopeKey:"account-subscription|peer",kind:"requests",amount:1,expiresAt:Date.now()+60000};writeAt(r,relative,{schemaVersion:1,observations:{},reservations:{[reservation.reservationId]:reservation}});after.set(relative,sha256File(r,relative));const result={launcher:"opencode-go-direct",infrastructureWrites:[{path:relative,beforeSha256:null,afterSha256:after.get(relative)}]};assert.equal(removeVerifiedWorkerInfrastructure({root:r,result,before,after,changed:[relative]}).ok,true,"valid concurrent peer reservations do not create a false engineering failure");assert.equal(isProtectedPath("build/runtime/unmanifested.json"),true,"unmanifested runtime-authority mutations are engineering protected");fs.rmSync(r,{recursive:true,force:true});}

// A failed deterministic validator receives one feedback-driven artifact repair. The retry
// happens only after an actual in-scope write; the validator itself remains out of model scope.
{const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))),dir=path.join(r,"production/jobs","validator-repair");fs.mkdirSync(dir,{recursive:true});const job={jobId:"validator-repair",episode:"EP777"};let validations=0;const tasks=[];const executor={runPackage:()=>++validations===1?{ok:false,classification:"episode-repairable",error:"item01: sourceIds missing"}:{ok:true}};const adapter={run:task=>{tasks.push(task);writeAt(r,task.allowedArtifacts[0],task.repairContext?"repaired with source binding":"initial invalid draft");return {ok:true};}};const workflow={persistentSupervisor:{workflow:[{id:"author-script-evidence",kind:"author",artifact:"scripts/EP###/beats.json"},{id:"validate-script-evidence",kind:"deterministic-validator",packageScript:"fixture:validate",args:[]}]}};const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:adapter}).executeWorkflow(workflow,job,dir,policy);assert.equal(result.ok,true,"validator repair succeeds only after a changed in-scope artifact");assert.equal(validations,2,"validator runs once, then exactly once after repair");assert.equal(tasks.length,2,"repair reuses the bounded reasoning adapter");assert.equal(tasks[1].repairContext.validator,"fixture:validate","repair receives canonical validator identity");assert.match(tasks[1].repairContext.error,/sourceIds missing/,"repair receives exact validator failure");assert.deepEqual(tasks[1].allowedArtifacts,["scripts/EP777/beats.json"],"repair scope remains producer-declared");assert.equal(result.reasoningRuns.at(-1).kind,"episode-artifact-repair","repair is recorded distinctly");fs.rmSync(r,{recursive:true,force:true});}

{// A startup-owned stage (S01-S04) left incomplete after startup finished re-runs startup once, then fails closed.
  const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json")));let startups=0;
  writeAt(r,"production/inbox/startup-reopen/n.mp3","audio");writeAt(r,"production/inbox/startup-reopen/s.md","x".repeat(600));writeAt(r,"production/inbox/startup-reopen/job.json",{jobId:"startup-reopen",inputs:{audio:"n.mp3",script:"s.md"}});
  const executor={startup:()=>{startups+=1;return {ok:true};},resolve:()=>({id:"S03",name:"preflight",state:"NOT_STARTED",reason:"stage input fingerprint changed in adopted job revision 1"}),runPackage:()=>({ok:true}),runRecoveryStep:()=>({ok:true})};
  const supervisorOwner=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}}),owner=()=>supervisorOwner;
  const first=owner().run();assert.equal(first.reason,"startup-stage-reopened","an incomplete startup-owned stage re-opens startup instead of an unowned stop");assert.equal(startups,1);
  const second=owner().run();assert.equal(startups,2,"startup re-runs exactly once for the reopened boundary");assert.equal(second.status,"repair-required","the same boundary after the re-run fails closed");
  void policy;fs.rmSync(r,{recursive:true,force:true});
}
{// A validator-driven author repair re-runs the deterministic producers between author and validator (S06 script:bind)
 // before re-validating; otherwise the validator saw stale derived evidence (Video 1, 2026-09-27).
  const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))),dir=path.join(r,"production/jobs","repair-rebind");fs.mkdirSync(dir,{recursive:true});
  const job={jobId:"repair-rebind",episode:"EP777"},calls=[];let validations=0;
  const executor={runPackage:({script})=>{calls.push(script);if(script==="fixture:validate")return ++validations===1?{ok:false,classification:"episode-repairable",error:"unbound claim"}:{ok:true};return {ok:true};}};
  const adapter={run:task=>{writeAt(r,task.allowedArtifacts[0],task.repairContext?"repaired":"draft");return {ok:true};}};
  const workflow={persistentSupervisor:{workflow:[{id:"author",kind:"author",artifact:"scripts/EP###/beats.json"},{id:"bind",kind:"deterministic-producer",packageScript:"fixture:bind",args:[]},{id:"validate",kind:"deterministic-validator",packageScript:"fixture:validate",args:[]}]}};
  const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:adapter}).executeWorkflow(workflow,job,dir,policy);
  assert.equal(result.ok,true,"repair + rebind + revalidate succeeds");
  assert.deepEqual(calls,["fixture:bind","fixture:validate","fixture:bind","fixture:validate"],"bind re-runs after the author repair, before re-validation");
  fs.rmSync(r,{recursive:true,force:true});
}
{// A resolver-invalid validator blocker releases the immediately preceding creative reservation as an engine defect.
  const r=proofRoot(),dir=path.join(r,"production/jobs","false-blocker-release"),job={jobId:"false-blocker-release",episode:"EP777"},revision="a".repeat(64);fs.mkdirSync(dir,{recursive:true});
  const workflow={persistentSupervisor:{workflow:[
    {id:"author-media-plan-intent",kind:"producer",artifact:"build/media_plan_creative_intent.json"},
    {id:"bind-media-plan-intent",kind:"deterministic-validator",packageScript:"fixture:bind-intent",args:["EP###"]},
  ]}};
  let authorRunId=null;
  const adapter={run:task=>{authorRunId=task.runId;writeAt(r,task.allowedArtifacts[0],"draft");return {ok:true};}};
  const executor={runPackage:()=>{assert.ok(authorRunId);const reservation=reserveCreativeCall(r,{episode:job.episode,taskName:"creative-media-plan-intent-draft",maxCalls:3,routeRevisionId:revision,runId:authorRunId});assert.equal(reservation.ok,true);return {ok:false,classification:"false-blocker-suspect",error:"fixture used an independent literal target",gateExpectation:{value:50,source:{kind:"literal",path:"fixture"}}};}};
  const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:adapter}).executeWorkflow(workflow,job,dir,readAt(r,"production/SUPERVISOR_POLICY.json"));
  assert.equal(result.ok,false,"an unresolved validator expectation remains fail-closed");
  const ledger=fs.readFileSync(path.join(r,"build/analytics/llm_spend.jsonl"),"utf8").trim().split(/\r?\n/).map(JSON.parse);
  assert.equal(creativeCallsUsed(r,{episode:job.episode,taskName:"creative-media-plan-intent-draft",routeRevisionId:revision}),0,`discarded author output no longer occupies this run's creative ceiling: ${JSON.stringify({result,ledger})}`);
  const release=ledger.find(row=>row.creativeCallRelease===true);
  assert.equal(release.classification,"engine-defect");assert.equal(release.reason,"validator-false-blocker-suspect");
  fs.rmSync(r,{recursive:true,force:true});
}
// A resumed S09 bind failure restores its completed creative author and reruns the derived media-plan producer.
{
  const r = proofRoot(), policy = readAt(r, "production/SUPERVISOR_POLICY.json"), dir = path.join(r, "production/jobs", "s09-validator-retry"), episode = "EP777", jobId = "s09-validator-retry";
  for (const name of ["media_flow.json", "media_flow_selection.json"]) {
    const destination = path.join(r, "build/config", name);
    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.copyFileSync(path.join(process.cwd(), "build/config", name), destination);
  }
  policy.creativeAuthor.maxCallsPerEpisode["creative-media-plan-intent-draft"] = 3;
  writeAt(r, "production/SUPERVISOR_POLICY.json", policy);
  const routing = readAt(r, "build/config/llm_routing.json");
  routing.tasks["creative-media-plan-intent-draft"] = {provider: "claude-local", model: "claude-opus-5-5", maxTokens: 16000};
  writeAt(r, "build/config/llm_routing.json", routing);
  const workflow = {id: "S09", persistentSupervisor: {workflow: [
    {id: "author-media-plan-intent", kind: "author", owner: "creative-author", creativeAuthorTask: "creative-media-plan-intent-draft", artifact: "build/media_plan_creative_intent.json"},
    {id: "author-media-plan", kind: "deterministic-producer", artifact: "build/media_plan.json", packageScript: "fixture:media-plan-author", args: ["EP###"]},
    {id: "bind-media-plan-intent", kind: "deterministic-validator", packageScript: "fixture:bind-intent", args: ["EP###"]},
  ]}};
  fs.mkdirSync(dir, {recursive: true});
  writeAt(r, "build/media_plan_creative_intent.json", "prior thin S09 intent");
  writeAt(r, "build/media_plan.json", "prior derived plan");
  let store = syncWorkflowWorkOrders({root: r, episode, jobId, stage: "S09", workflow: workflow.persistentSupervisor.workflow, at: Date.now()});
  const byStep = Object.fromEntries(Object.values(store.orders).map(order => [order.inputs.stepId, order.id]));
  for (const stepId of ["author-media-plan-intent", "author-media-plan"]) {
    const id = byStep[stepId];
    claimWorkOrder({root: r, episode, jobId, id, owner: "fixture-prior-run"});
    completeWorkOrder({root: r, episode, jobId, id, owner: "fixture-prior-run", result: {ok: true}});
  }
  const calls = [], tasks = [];
  const executor = {runPackage: ({script, args}) => {
    calls.push([script, args]);
    if (script === "fixture:bind-intent" && calls.filter(([name]) => name === script).length === 1) return {ok: false, classification: "episode-repairable", error: "media-plan-intent-unbindable: evidence-intent-too-thin beat-43; rationale-too-thin beat-49"};
    if (script === "fixture:media-plan-author") writeAt(r, "build/media_plan.json", "reproduced from repaired S09 intent");
    return {ok: true};
  }};
  const adapter = {run: task => {tasks.push(task); writeAt(r, task.allowedArtifacts[0], "targeted S09 intent repair"); return {ok: true};}};
  const result = new AutopilotSupervisor({root: r, executor, reasoningAdapter: adapter}).executeWorkflow(workflow, {jobId, episode}, dir, policy);
  assert.equal(result.ok, true, "S09 validator retry repairs the previously completed author artifact");
  assert.equal(tasks.length, 1, "one bounded author repair reopens S09 after its durable completion");
  assert.equal(tasks[0].workflowStep, "author-media-plan-intent-validation-repair");
  assert.match(tasks[0].repairContext.error, /media-plan-intent-unbindable/);
  assert.deepEqual(calls.map(([script]) => script), ["fixture:bind-intent", "fixture:media-plan-author", "fixture:bind-intent"], "the media-plan producer reruns between targeted author repair and bind retry");
  assert.equal(calls[1][1][0], episode, "reopened producer keeps its exact episode argument");
  fs.rmSync(r, {recursive: true, force: true});
}
{// A current author with nothing to repair must not strand a stale deterministic producer: a new engine release
  // fixed the planner but the reused plan predates it (Video 1 S09, 2026-09-27). Re-run the producer, re-validate.
  const r = proofRoot(), policy = readAt(r, "production/SUPERVISOR_POLICY.json");
  for (const name of ["media_flow.json", "media_flow_selection.json"]) {
    const destination = path.join(r, "build/config", name);
    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.copyFileSync(path.join(process.cwd(), "build/config", name), destination);
  }
  policy.creativeAuthor.maxCallsPerEpisode["creative-media-plan-intent-draft"] = 3;
  writeAt(r, "production/SUPERVISOR_POLICY.json", policy);
  const routing = readAt(r, "build/config/llm_routing.json");
  routing.tasks["creative-media-plan-intent-draft"] = {provider: "claude-local", model: "claude-opus-5-5", maxTokens: 16000};
  writeAt(r, "build/config/llm_routing.json", routing);
  const episode = `EP${String(778).padStart(3, "0")}`, jobId = "stale-producer", dir = path.join(r, "production/jobs", jobId);
  const workflow = {id: "S09", persistentSupervisor: {workflow: [
    {id: "author-media-plan-intent", kind: "author", owner: "creative-author", creativeAuthorTask: "creative-media-plan-intent-draft", artifact: "build/media_plan_creative_intent.json"},
    {id: "author-media-plan", kind: "deterministic-producer", artifact: "build/media_plan.json", packageScript: "fixture:media-plan-author", args: ["EP###"]},
    {id: "validate-media-plan", kind: "deterministic-validator", packageScript: "fixture:validate-plan", args: []},
  ]}};
  fs.mkdirSync(dir, {recursive: true});
  writeAt(r, "build/media_plan_creative_intent.json", "current S09 intent");
  writeAt(r, "build/media_plan.json", "plan from the previous engine release");
  const store = syncWorkflowWorkOrders({root: r, episode, jobId, stage: "S09", workflow: workflow.persistentSupervisor.workflow, at: Date.now()});
  const byStep = Object.fromEntries(Object.values(store.orders).map(order => [order.inputs.stepId, order.id]));
  for (const stepId of ["author-media-plan-intent", "author-media-plan"]) {
    claimWorkOrder({root: r, episode, jobId, id: byStep[stepId], owner: "fixture-prior-run"});
    completeWorkOrder({root: r, episode, jobId, id: byStep[stepId], owner: "fixture-prior-run", result: {ok: true}});
  }
  const calls = [];
  const executor = {runPackage: ({script}) => {
    calls.push(script);
    if (script === "fixture:media-plan-author") writeAt(r, "build/media_plan.json", "plan from the current engine release");
    if (script === "fixture:validate-plan" && !fs.readFileSync(path.join(r, "build/media_plan.json"), "utf8").includes("current engine")) return {ok: false, classification: "episode-repairable", error: "MEDIA PLAN REFUSED: stale plan"};
    return {ok: true};
  }};
  const adapter = {run: task => { writeAt(r, task.allowedArtifacts[0], "current S09 intent"); return {ok: true}; }};
  const result = new AutopilotSupervisor({root: r, executor, reasoningAdapter: adapter}).executeWorkflow(workflow, {jobId, episode}, dir, policy);
  assert.equal(result.ok, true, `a stale reused producer is re-run and the validator passes on the fresh output: ${JSON.stringify({error: result.error, classification: result.classification, calls})}`);
  assert.deepEqual(calls, ["fixture:validate-plan", "fixture:media-plan-author", "fixture:validate-plan"], "producer re-runs between the failed and the passing validation");
  fs.rmSync(r, {recursive: true, force: true});
}
{// A producer that exits 0 without writing its declared artifact fails the step (repairable) instead of completing it.
  const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))),dir=path.join(r,"production/jobs","empty-producer");fs.mkdirSync(dir,{recursive:true});
  const job={jobId:"empty-producer",episode:"EP777"},adapter={run:()=>({ok:true,stdout:"I held the task."})};
  const workflow={persistentSupervisor:{workflow:[{id:"author-evidence-queries",kind:"author",artifact:"research/EP###/evidence_queries.json"}]}};
  const result=new AutopilotSupervisor({root:r,executor:{runPackage:()=>({ok:true})},reasoningAdapter:adapter}).executeWorkflow(workflow,job,dir,policy);
  assert.equal(result.ok,false,"an empty producer does not complete its step");assert.equal(result.classification,"episode-repairable");assert.match(result.error,/without writing its declared artifact.*I held the task/);
  // A stale artifact left from an earlier run must not satisfy a multi-artifact producer that changed nothing
  // (Video 1 S06: Luna refused, an old narration.txt remained, the step "completed", script:bind failed).
  const multi={persistentSupervisor:{workflow:[{id:"author-script-evidence",kind:"author",artifacts:["scripts/EP###/narration.txt","scripts/EP###/beats.json"]}]}};
  writeAt(r,"scripts/EP777/narration.txt","stale narration from an earlier run");
  const refused=new AutopilotSupervisor({root:r,executor:{runPackage:()=>({ok:true})},reasoningAdapter:{run:()=>({ok:true,stdout:"S06 is blocked; I wrote none of the allowed artifacts."})}}).executeWorkflow(multi,job,dir,policy);
  assert.equal(refused.ok,false,"a producer that changed nothing while a declared artifact is missing does not complete");assert.match(refused.error,/wrote none of the allowed artifacts/);
  fs.rmSync(r,{recursive:true,force:true});
}
{// A producer's declared JSON artifact written with a UTF-8 BOM (PowerShell) is normalized before downstream parsers read it.
  const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))),dir=path.join(r,"production/jobs","bom-producer");fs.mkdirSync(dir,{recursive:true});
  const job={jobId:"bom-producer",episode:"EP777"},adapter={run:task=>{writeAt(r,task.allowedArtifacts[0],"﻿"+JSON.stringify({episode:"EP777",items:[]}));return {ok:true};}};
  const workflow={persistentSupervisor:{workflow:[{id:"author-evidence-queries",kind:"author",artifact:"research/EP###/evidence_queries.json"}]}};
  const result=new AutopilotSupervisor({root:r,executor:{runPackage:()=>({ok:true})},reasoningAdapter:adapter}).executeWorkflow(workflow,job,dir,policy);
  assert.equal(result.ok,true,result.error);assert.equal(fs.readFileSync(path.join(r,"research/EP777/evidence_queries.json"),"utf8").charCodeAt(0),"{".charCodeAt(0),"the BOM is stripped from the producer's JSON artifact");
  fs.rmSync(r,{recursive:true,force:true});
}
// 6: B observes EP001 as unused, A wins immediately before B mkdir, then B sees EEXIST and retries.
{const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json")));let observed=false,winner;const a=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"A"});const b=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"B",beforeReserveMkdir:({candidate})=>{if(candidate==="EP001"&&!observed){observed=true;winner=a.reserve(policy,{jobId:"A"});}}});assert.equal(b.reserve(policy,{jobId:"B"}),`EP${String(2).padStart(3,"0")}`,"EEXIST race retries next automatic candidate");assert.equal(winner,"EP001","A won between B availability check and mkdir");assert.throws(()=>b.reserve(policy,{jobId:"explicit",episode:"EP001"}),/collision/,"explicit race collision fails closed");fs.rmSync(r,{recursive:true,force:true});}

// 8: generic package exits have no real structured provider writer, so no journal field can
// manufacture retry authority. Validator failures retain their episode-repair route.
assert.equal(packageFailure({status:75},"media:review:llm",{packageScript:"media:review:llm"}).providerDeferred,true,"canonical media-review exit 75 remains explicitly provider-deferred");
assert.equal(packageFailure({status:74},"media:review:llm",{packageScript:"media:review:llm"}).classification,"quota-blocked","quota-ledger exit 74 is distinct from provider defer");
assert.equal(packageFailure({status:74},"media:review:llm",{packageScript:"media:review:llm"}).quotaBlocked,true,"quota-ledger exit 74 is marked infrastructure-blocked");
assert.equal(packageFailure({status:74},"media:review:llm",{packageScript:"media:review:llm"}).providerDeferred,false,"quota-ledger exit 74 cannot become provider-deferred");
assert.equal(statusForFailure("quota-blocked"),"blocked-infrastructure","quota-ledger blocker remains visible as infrastructure");
assert.equal(statusForFailure("blocked-recovery-evidence"),"blocked-infrastructure","missing S15 transport evidence blocks infrastructure instead of replaying the broad reviewer");
assert.equal(packageFailure({status:1},"media:review:llm",{packageScript:"media:review:llm"}).providerDeferred,false,"ordinary media-review failure is not mislabeled rate-limited");
assert.equal(classifyPackageFailure({status:4294967295},{kind:"package",packageScript:"history:strips"}),"interrupted","Windows force-termination remains resumable");
assert.equal(statusForFailure("interrupted"),"claimed","interrupted package does not terminalize the job");
{const failure={classification:"nonretryable",stage:"S14",message:"history:strips exit: exit 1",recordedAt:"2026-08-17T04:34:45.263Z",engineContract:{commit:"prior-s14-recovery"}},job={state:{status:"failed-nonretryable",lastProgressStage:"S13",failure,terminalRecovery:{stage:"S14",reason:"bounded S14 interrupted materialization recovery",authorityCommit:"prior-s14-recovery"}}},authority={ok:true,commit:"new-s14-recovery",pinnedAt:Date.parse("2026-08-17T04:35:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"only the exact interrupted S14 wrapper race reopens");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecovery:{...job.state.terminalRecovery,authorityCommit:"other"}}},authority).eligible,false,"unrelated S14 exit 1 remains terminal");}
{const r=proofRoot();writeAt(r,"build/stage_journal.json",{history:[{event:"failed",stage:"provider-stage",episode:"EP777",updatedAt:new Date().toISOString(),details:{approvedScript:"fixture:provider"}}]});assert.equal(classifyPackageFailure({status:1},{kind:"package"}),"nonretryable","raw exit 1 is not provider retryable");assert.equal(classifyPackageFailure({status:1},{kind:"package"}),"nonretryable","fresh journal failure has no invented provider classification");assert.equal(classifyPackageFailure({status:1},{kind:"deterministic-validator"}),"episode-repairable","validator remains episode-repairable");fs.rmSync(r,{recursive:true,force:true});}

// 7: a real validateClose-compatible synthetic S30 chain moves once to completed; restart is idle.
{const r=proofRoot(),ep="EP777";writeCurrentDeliveryFixture(r,ep);addAt(r,"legacy-folder",ep);fs.mkdirSync(path.join(r,"production/jobs"),{recursive:true});fs.renameSync(path.join(r,"production/inbox/legacy-folder"),path.join(r,"production/jobs","legacy-active-folder"));writeAt(r,"production/jobs/legacy-active-folder/job.json",{jobId:"legacy-job-id",episode:ep,inputs:{audio:"n.mp3",script:"s.md"}});const activeDir=path.join(r,"production/jobs","legacy-active-folder"),job=JSON.parse(fs.readFileSync(path.join(activeDir,"job.json"),"utf8"));let executions=0;const executor={startup:()=>({ok:true}),resolve:()=>null,runRecoveryStep:()=>{executions++;return {ok:true};}},supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>{throw new Error("must not reason");}}});assert.equal(supervisor.complete(activeDir,job,JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"),"utf8"))).ok,true,"S30 accepts the valid delivery chain");assert.equal(fs.existsSync(path.join(r,"production/completed","legacy-job-id","job.json")),true,"completed legacy folder is normalized to jobId for completed lookup");assert.equal(fs.existsSync(path.join(r,"production/jobs","legacy-active-folder")),false,"completed active job folder was moved");fs.rmSync(r,{recursive:true,force:true});}
// Parent stage heartbeats update only the active row. The immutable event history must not grow.
{
  const runId="22222222-2222-4222-8222-222222222222", baseMs=Date.parse("2026-08-14T10:00:00.000Z");
  const observation=journal=>{const raw=`${JSON.stringify(journal,null,2)}\n`,active=journal.active?.[runId],status=renderStageStatus(journal,{nowMs:Date.parse(journal.updatedAt),isRunAlive:pid=>pid===active?.pid});return {journal,status,journalSha:crypto.createHash("sha256").update(raw).digest("hex"),statusSha:crypto.createHash("sha256").update(status).digest("hex")};};
  const fixture=({status="started",historyCount=1,note}={})=>{const at=new Date(baseMs).toISOString(),active={runId,stage:"autonomous-recovery",status,agent:"codex",episode:"EP742",pid:process.pid,parentRunId:null,startedAt:at,updatedAt:at,next:"stop before P7",command:["node","fixture"],details:{approvedScript:"wassupdoc"}};if(note!==undefined)active.note=note;const filler=Array.from({length:Math.max(0,historyCount-1)},(_,i)=>({runId:`filler-${i}`,stage:"fixture",status:"completed",updatedAt:new Date(baseMs-500000+i).toISOString(),event:"completed"}));return {schemaVersion:1,project:"fixture",episode:"EP742",updatedAt:at,lastCompleted:null,active:{[runId]:active},history:[...filler,{...active,event:status}]};};
  const advance=(prior,count,notes=[])=>{const next=structuredClone(prior);for(let i=0;i<count;i++){const current=next.active[runId],updatedAt=new Date(baseMs+(i+1)*15000).toISOString(),event={...current,status:"running",updatedAt};if(notes[i])event.note=notes[i];next.active[runId]=event;next.updatedAt=updatedAt;}return next;};
  for(const count of [1,2,3,6,33]){const prior=fixture(),next=advance(prior,count);assert.equal(verifiedCurrentStageHeartbeat({runId,before:observation(prior),after:observation(next)}),true,`${count} canonical parent heartbeat(s) pass`);}
  {const prior=fixture({historyCount:499}),next=advance(prior,600);assert.equal(next.history.length,499,"600 heartbeats leave stage event history unchanged");assert.equal(verifiedCurrentStageHeartbeat({runId,before:observation(prior),after:observation(next)}),true,"heartbeat storm updates only the active row");}
  {const prior=fixture({status:"running",note:"carried"}),next=advance(prior,2,[undefined,"updated"]);assert.equal(next.active[runId].note,"updated","heartbeat carries and may update the active note");assert.equal(verifiedCurrentStageHeartbeat({runId,before:observation(prior),after:observation(next)}),true,"running prior and note carry/update pass");}
  const prior=fixture(),valid=advance(prior,3),passes=(p=prior,n=valid,id=runId)=>verifiedCurrentStageHeartbeat({runId:id,before:observation(p),after:observation(n)});
  assert.equal(passes(prior,valid,""),false,"missing STAGE_RUN_ID has no exemption");
  assert.equal(passes(prior,valid,"invalid"),false,"invalid STAGE_RUN_ID has no exemption");
  assert.equal(passes(prior,valid,"33333333-3333-4333-8333-333333333333"),false,"wrong environment runId has no exemption");
  {const bad=structuredClone(prior);bad.active[runId].runId="44444444-4444-4444-8444-444444444444";assert.equal(passes(bad,valid),false,"embedded runId differing from map key fails");}
  {const bad=structuredClone(valid);bad.active[runId].runId="44444444-4444-4444-8444-444444444444";assert.equal(passes(prior,bad),false,"final embedded runId differing from map key fails");}
  {const bad=structuredClone(prior);bad.active[runId].pid="not-a-pid";assert.equal(passes(bad,valid),false,"malformed prior parent state fails closed");}
  {const bad=structuredClone(prior);bad.active[runId].event="started";assert.equal(passes(bad,valid),false,"noncanonical active-run fields fail closed");}
  {const bad=structuredClone(valid);bad.history.push({...bad.active[runId],event:"running"});assert.equal(passes(prior,bad),false,"heartbeat history insertion fails");}
  for(const status of ["parked","completed","failed"]){const bad=fixture({status});assert.equal(passes(bad,advance(bad,1)),false,`${status} prior state cannot receive exemption`);}
  {const bad=structuredClone(valid);bad.history[0].event="running";assert.equal(passes(prior,bad),false,"event history tampering fails");}
  {const bad=structuredClone(valid);bad.active[runId].updatedAt=new Date(baseMs-1).toISOString();bad.updatedAt=bad.active[runId].updatedAt;assert.equal(passes(prior,bad),false,"heartbeat timestamp regression fails");}
  {const bad=structuredClone(valid);bad.updatedAt=new Date(baseMs-1).toISOString();assert.equal(passes(prior,bad),false,"journal updatedAt inconsistency fails");}
  {const bad={...valid,lastFailure:{runId:"other",status:"failed"}};assert.equal(passes(prior,bad),false,"unrelated journal field tamper fails");}
  {const after=observation(valid);after.status+="\nTAMPER";assert.equal(verifiedCurrentStageHeartbeat({runId,before:observation(prior),after}),false,"arbitrary status tamper fails");}
  assert.equal(observation(valid).status,renderStageStatus(valid,{nowMs:Date.parse(valid.updatedAt),isRunAlive:()=>true}),"exact canonical status rendering is required");
}
// Exercise the real executeWorkflow path with a canonical synthetic parent tracker. The
// adapter writes exact current-run sidecars and the declared artifact while the parent
// performs the same six heartbeat operations observed in production.
{
  const runScenario=({heartbeats=0,raceBefore=false,raceAfter=false,transientWindow=false,mutation=null,deferred=false}={})=>{
    const r=proofRoot(),jobDir=path.join(r,"production/jobs/heartbeat-workflow");fs.mkdirSync(jobDir,{recursive:true});writeAt(r,"production/jobs/heartbeat-workflow/job.json",{jobId:"heartbeat-workflow",episode:"EP742",state:{status:"running"}});writeAt(r,"build/episode_cursor.json",{schemaVersion:2,episode:"EP742"});
    const tracker=beginStage("autonomous-recovery",{root:r,episode:"EP742",next:"stop before P7",command:["node","fixture"]}),previous=process.env.STAGE_RUN_ID;process.env.STAGE_RUN_ID=tracker.runId;
    let beforeSeen=false,afterSeen=false;
    const observeChanges=phase=>{
      if(phase==="before"&&raceBefore&&!beforeSeen){beforeSeen=true;tracker.heartbeat("race before generic snapshot");}
      if(phase==="after"&&raceAfter&&!afterSeen){afterSeen=true;tracker.heartbeat("race after control observation");}
      if(phase==="before"&&transientWindow){const active=readStageJournal(r).active[tracker.runId],files=["build/stage_journal.json.lock",`build/stage_journal.json.${active.pid}.tmp`,`build/STAGE_STATUS.md.${active.pid}.tmp`];for(const file of files)writeAt(r,file,"canonical transient fixture");const snap=snapshotFiles(r);for(const file of files)fs.rmSync(path.join(r,file),{force:true});return snap;}
      return snapshotFiles(r);
    };
    const adapter={run:task=>{if(!deferred)writeAt(r,task.allowedArtifacts[0],{episode:"EP742",queries:["fixture"]});for(let i=0;i<heartbeats;i++)tracker.heartbeat("child process still running");mutation?.({r,task,tracker});const paths=reasoningSidecarPaths(task,r),result={ok:!deferred,status:deferred?"deferred-rate-limit":undefined,runId:task.runId,taskFile:paths[0],resultFile:paths[1]};writeAt(r,paths[0],task);writeAt(r,paths[1],result);return result;}};
    const stage={id:"S06",outerSupervisor:{workflow:[{id:"author-research-queries",kind:"author",artifact:"research/EP742/archive_queries.json"}]}},job={jobId:"heartbeat-workflow",episode:"EP742"},result=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:adapter,observeChanges}).executeWorkflow(stage,job,jobDir,JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))));
    if(previous===undefined)delete process.env.STAGE_RUN_ID;else process.env.STAGE_RUN_ID=previous;
    fs.rmSync(r,{recursive:true,force:true});return result;
  };
  const six=runScenario({heartbeats:6});assert.equal(six.ok,true,"real workflow accepts six canonical parent heartbeats");assert.deepEqual(six.reasoningRuns[0].changedFiles,["research/EP742/archive_queries.json"],"workflow evidence retains only declared artifact after sidecar and heartbeat provenance");
  assert.equal(runScenario({raceBefore:true}).ok,true,"heartbeat between control-before and generic-before snapshot passes");
  assert.equal(runScenario({raceAfter:true}).ok,true,"heartbeat between control-after and generic-after snapshot passes");
  assert.equal(runScenario({transientWindow:true}).ok,true,"exact current-parent lock/temp atomic-write window is isolated");
  assert.equal(runScenario({mutation:({r})=>writeAt(r,"runtime/unrelated.tmp","bad")}).classification,"episode-repairable","unrelated tmp mutation remains observable");
  assert.equal(runScenario({mutation:({r})=>writeAt(r,"runtime/unrelated.lock","bad")}).classification,"episode-repairable","unrelated lock mutation remains observable");
  assert.equal(runScenario({heartbeats:1,mutation:({r})=>{const file=path.join(r,"build/stage_journal.json"),journal=JSON.parse(fs.readFileSync(file));journal.lastFailure={runId:"hostile",status:"failed"};fs.writeFileSync(file,`${JSON.stringify(journal,null,2)}\n`);}}).classification,"engineering-repair-required","valid heartbeat plus control-plane tamper remains an engineering violation");
  const statusTamper = runScenario({mutation:({r})=>fs.appendFileSync(path.join(r,"build/STAGE_STATUS.md"),"\nHOSTILE STATUS")});assert.equal(statusTamper.classification,"engineering-repair-required",`arbitrary status tamper remains an engineering violation: ${JSON.stringify(statusTamper)}`);
  assert.equal(runScenario({raceBefore:true,mutation:({r})=>writeAt(r,"build/unrelated.json","bad")}).classification,"episode-repairable","actual model mutation remains visible during snapshot race");
  assert.equal(runScenario({deferred:true}).status,"deferred-rate-limit","clean provider defer remains honored");
  assert.equal(runScenario({deferred:true,mutation:({r})=>writeAt(r,"runtime/deferred-tamper.json","bad")}).classification,"episode-repairable","provider defer cannot conceal an unrelated mutation");
}
{const failure={classification:"nonretryable",stage:"S12",message:"history:candidates exit: exit 1",recordedAt:"2026-08-16T19:22:52.481Z",engineContract:{commit:"protected-baseline"}},job={state:{status:"failed-nonretryable",failure}},authority={ok:true,commit:"auto-producer-fix",pinnedAt:Date.parse("2026-08-16T19:19:20.826Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test",autoRepinnedCommit:"auto-producer-fix",autoApprovalAt:"2026-08-16T19:25:17.029Z"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"newer logged AUTO producer repair may recover a terminal S12 candidate failure");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S12 AUTO producer recovery","S12 AUTO recovery reason remains explicit");assert.equal(terminalRepairEligibility(job,{...authority,autoApprovalAt:"2026-08-16T19:22:52.481Z"}).eligible,false,"S12 AUTO approval at or before failure cannot reopen it");}
{const failure={classification:"provider-retryable",stage:"S12",message:"media:preflight:s12-refresh exit: exit 1",recordedAt:"2026-08-16T23:35:21.194Z"},job={state:{status:"failed-nonretryable",failure}},authority={ok:true,commit:"after-preflight-classification-fix",pinnedAt:Date.parse("2026-08-16T23:36:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"legacy provider-preflight terminalization reopens only under a newer delegated engine");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S12 provider-preflight recovery","provider-preflight recovery reason remains explicit");assert.equal(terminalRepairEligibility({...job,state:{...job.state,failure:{...failure,engineContract:{commit:authority.commit}}}},authority).eligible,false,"same engine cannot reopen provider-preflight terminalization");assert.equal(terminalRepairEligibility({...job,state:{...job.state,failure:{...failure,message:"other S12 failure"}}},authority).eligible,false,"unrelated S12 provider failures remain terminal");}
{const r=proofRoot(),batchHash="action-no-provider-batch",names=["action_one","action_two"],metrics={schemaVersion:1,at:"2026-08-19T13:28:00.000Z",episode:"EP742",stageRunId:"no-provider-action-run",status:"exit-1",batchHash,reviewTaskCalls:8,providerDispatches:8,providerRequestRows:0,providerRequestAttempts:0,successfulProviderRequests:0,rateLimitedAttempts:0,transportFailures:0,zeroTokenAttempts:0,failedAllocationNames:names};writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash,items:{}});writeAt(r,"build/analytics/media_review_metrics.jsonl",`${JSON.stringify(metrics)}\n`);const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T13:27:26.960Z",batchHash,gapTaxonomy:{videoActionWindowMissing:2,globalAssignmentConflict:9,providerCoverageIncomplete:0,providerDeferred:0,reviewNotCompleted:0}},baseState={status:"failed-nonretryable",lastProgressStage:"S15",failure,terminalRecovery:{attemptedAt:"2026-08-19T13:27:08.247Z",authorityCommit:"old-action-authority",reason:"bounded S15 interrupted action-window recovery"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",batchHash,gapFile:"assets/history/_review/shortlist_gaps.json",reconciliation:{status:"scope-violation-interrupted",batchHash},typedQueues:{actionWindow:names.map(name=>({name})),assignmentConflict:[],semantic:[]},typedRecovery:{status:"exhausted",assignmentActionAttempts:1,actionWindowAttempts:1,actionWindowNoProviderAttempts:0},terminalMissRecovery:null}},authority={ok:true,commit:"new-action-no-provider-fix",pinnedAt:Date.parse("2026-08-19T13:30:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(TYPED_MANIFEST_RECOVERY_REASONS.has("bounded S15 action-window no-provider retry"),true,"no-provider action retry is wired through the typed manifest route");assert.equal(terminalRepairEligibility({episode:"EP742",state:baseState},authority,{root:r}).reason,"bounded S15 action-window no-provider retry","zero-provider action attempt reopens only the exact action scope");writeAt(r,"build/analytics/media_review_metrics.jsonl",`${JSON.stringify({...metrics,providerDispatches:2,providerRequestRows:1,providerRequestAttempts:1,successfulProviderRequests:1})}\n`);assert.equal(terminalRepairEligibility({episode:"EP742",state:{...baseState,failure:{...failure,recordedAt:"2026-08-19T13:27:26.960Z"}}},authority,{root:r}).eligible,false,"a real provider attempt cannot use the no-provider retry");writeAt(r,"build/analytics/media_review_metrics.jsonl",`${JSON.stringify(metrics)}\n`);assert.equal(terminalRepairEligibility({episode:"EP742",state:{...baseState,qualityGapRecovery:{...baseState.qualityGapRecovery,typedRecovery:{...baseState.qualityGapRecovery.typedRecovery,actionWindowNoProviderAttempts:1}}}},authority,{root:r}).eligible,false,"the no-provider action retry is one-shot");writeAt(r,"build/analytics/media_review_metrics.jsonl",`${JSON.stringify({...metrics,failedAllocationNames:[...names,"unrelated"]})}\n`);assert.equal(terminalRepairEligibility({episode:"EP742",state:baseState},authority,{root:r}).eligible,false,"an expanded failed scope cannot use the exact action retry");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot(),batchHash="action-cache-bypass-batch",names=["action_one","action_two"],metrics={schemaVersion:1,at:"2026-08-19T14:13:13.617Z",episode:"EP742",stageRunId:"cache-bypass-run",status:"exit-1",batchHash,reviewTaskCalls:8,providerDispatches:8,providerRequestRows:0,providerRequestAttempts:0,successfulProviderRequests:0,rateLimitedAttempts:0,transportFailures:0,zeroTokenAttempts:0,failedAllocationNames:names};const items=Object.fromEntries(names.map(name=>[name,{mediaType:"video",actionRequirement:{mode:"required"},timelineStartSec:0,timelineEndSec:5,candidates:[]} ]));writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP742",batchHash,items});writeAt(r,"assets/history/_review/selections.json",{schemaVersion:2,batchHash,candidateVerdicts:{}});writeAt(r,"build/analytics/media_review_metrics.jsonl",`${JSON.stringify(metrics)}\n`);const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T14:13:14.003Z",batchHash,gapTaxonomy:{videoActionWindowMissing:2,globalAssignmentConflict:9,providerCoverageIncomplete:0,providerDeferred:0,reviewNotCompleted:0,rawKinds:{review_not_completed:2}}},job={episode:"EP742",state:{status:"failed-nonretryable",lastProgressStage:"S15",failure,terminalRecovery:{attemptedAt:"2026-08-19T14:12:47.000Z",authorityCommit:"old-action-authority",reason:"bounded S15 action-window no-provider retry"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",batchHash,reconciliation:{status:"scope-violation-interrupted",batchHash},typedQueues:{actionWindow:names.map(name=>({name})),assignmentConflict:[],semantic:[]},typedRecovery:{status:"exhausted",assignmentActionAttempts:1,actionWindowAttempts:1,actionWindowNoProviderAttempts:1,staleActionCheckpointAttempts:0},terminalMissRecovery:null}}},authority={ok:true,commit:"new-action-cache-bypass-fix",pinnedAt:Date.parse("2026-08-19T14:31:52.908Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(TYPED_MANIFEST_RECOVERY_REASONS.has("bounded S15 action-window cache-bypass retry"),true,"cache-bypass action retry is wired through the typed manifest route");assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 action-window cache-bypass retry","stale response-cache evidence reopens only the exact typed action scope");assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{...job.state.qualityGapRecovery.typedRecovery,staleActionCheckpointAttempts:1}}}},authority,{root:r}).eligible,false,"cache-bypass action retry is one-shot");writeAt(r,"build/analytics/media_review_metrics.jsonl",`${JSON.stringify({...metrics,providerRequestRows:1,providerRequestAttempts:1,successfulProviderRequests:1})}\n`);assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,false,"cache-bypass retry cannot follow a real provider request");fs.rmSync(r,{recursive:true,force:true});}
// A genuine current-batch required video action with complete provider coverage opens only the
// one-shot action-source route; semantic/assignment gaps remain present and provider coverage is
// never relabeled as incomplete. The same route is refused for a second attempt.
{
  const r = proofRoot(), batchHash = "a".repeat(64), name = "action_source_row";
  writeAt(r, "assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash, items: {[name]: {mediaType: "video", actionRequirement: {mode: "required", description: "hold"}, candidates: [], expectedProviders: ["pexels"]}}});
  writeAt(r, "assets/history/_review/selections.json", {schemaVersion: 2, batchHash, candidateVerdicts: {}});
  writeAt(r, "assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP742", batchHash, gaps: [{name, kind: "video_action_window_missing", reason: "ACTION_WINDOW_MISSING"}]});
  const failure = {classification: "review-resourcing-exhausted", stage: "S15", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapFile: "assets/history/_review/shortlist_gaps.json", gapTaxonomy: {videoActionWindowMissing: 1, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const job = {episode: "EP742", state: {lastProgressStage: "S14", failure, qualityGapRecovery: {typedRecovery: {status: "exhausted", actionSourceRepairAttempts: 0}, terminalMissRecovery: null}}};
  assert.deepEqual(actionSourceRepairEligibility({root: r, job, failure}), {batchHash, names: [name], gapFile: "assets/history/_review/shortlist_gaps.json"}, "exact required action residual opens source repair");
  assert.equal(actionSourceRepairEligibility({root: r, job: {...job, state: {...job.state, qualityGapRecovery: {...job.state.qualityGapRecovery, typedRecovery: {status: "exhausted", actionSourceRepairAttempts: 1}}}}, failure}), null, "action-source repair is one-shot");
  fs.rmSync(r, {recursive: true, force: true});
}
// A current-engine S15 frontier-only stop may follow a no-dispatch authorization boundary.
// It can continue only through explicit production-recovery authority and the exact prior
// frontier receipt; build-only, mismatched-engine, unrelated-reason and unbound cases remain closed.
{
  const failure = {
    classification: "review-resourcing-exhausted",
    stage: "S15",
    message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",
    batchHash: "b".repeat(64),
    recordedAt: "2026-08-21T14:40:51.062Z",
    engineContract: {commit: "current-frontier-engine"},
    gapTaxonomy: {providerCoverageIncomplete: 0, providerDeferred: 0, reviewNotCompleted: 0},
  };
  const job = {
    episode: "EP742",
    state: {
      status: "failed-nonretryable",
      lastProgressStage: "S14",
      failure,
      terminalRecovery: {
        reason: "bounded S15 frontier-only activation",
        attemptedAt: "2026-08-21T14:06:23.855Z",
        authorityCommit: "older-frontier-authority",
      },
      qualityGapRecovery: {
        aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED",
        gapFile: "assets/history/_review/shortlist_gaps.json",
        typedRecovery: {
          status: "exhausted",
          repairAttempts: 1,
          frontierOnlyAttempts: 1,
          ledgerHydrationAttempts: 0,
          assignmentActionAttempts: 0,
          actionWindowAttempts: 0,
        },
      },
    },
  };
  const authority = {
    ok: true,
    commit: "current-frontier-engine",
    pinnedAt: Date.parse("2026-08-21T14:40:38.304Z"),
    pinnedBy: "agent",
    authority: "delegated-by-user",
    delegationId: "build-delegation-test",
    recoveryCapabilities: ["production-recovery"],
  };
  const before = JSON.stringify(job.state.failure);
  assert.equal(terminalRepairEligibility(job, authority).reason, "bounded S15 ledger-hydration frontier activation", "same-engine frontier-only stop resumes into the exact next typed route under explicit recovery authority");
  assert.equal(terminalRepairEligibility(job, authority).eligible, true, "same-engine typed continuation is eligible");
  assert.equal(JSON.stringify(job.state.failure), before, "frontier eligibility does not mutate the current failure");
  assert.equal(terminalRepairEligibility(job, {...authority, recoveryCapabilities: []}).eligible, false, "build-only authority cannot reopen the frontier");
  assert.equal(terminalRepairEligibility(job, {...authority, commit: "different-engine"}).eligible, false, "different engine authority cannot reopen the frontier");
  assert.equal(terminalRepairEligibility({...job, state: {...job.state, terminalRecovery: {...job.state.terminalRecovery, reason: "bounded S15 typed residual queue boundary"}}}, authority).eligible, false, "unrelated typed recovery reason remains closed");
  assert.equal(terminalRepairEligibility({...job, state: {...job.state, failure: {...failure, engineContract: undefined}}}, authority).eligible, false, "missing current engine provenance remains closed");
}
// Assignment/action residual recovery may continue once under the exact same current engine
// contract after the immediately preceding ledger-miss scope correction. The exception is
// lineage- and batch-bound; it must not turn a generic same-commit resume into recovery authority.
{
  const batchHash = "c".repeat(64), failure = {
    classification: "review-resourcing-exhausted",
    stage: "S15",
    message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",
    batchHash,
    recordedAt: "2026-08-21T15:54:53.663Z",
    engineContract: {commit: "current-assignment-engine"},
    gapTaxonomy: {globalAssignmentConflict: 13, videoActionWindowMissing: 4, providerCoverageIncomplete: 0, providerDeferred: 0, reviewNotCompleted: 0},
  };
  const job = {episode: "EP742", state: {
    status: "failed-nonretryable",
    lastProgressStage: "S14",
    failure,
    terminalRecovery: {
      attemptedAt: "2026-08-21T15:54:00.000Z",
      authorityCommit: "current-assignment-engine",
      reason: "bounded S15 targeted ledger-miss scope correction",
    },
    qualityGapRecovery: {
      batchHash,
      aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED",
      typedRecovery: {status: "exhausted", repairAttempts: 1, frontierOnlyAttempts: 1, ledgerHydrationAttempts: 1, ledgerMissReviewAttempts: 1, ledgerMissScopeCorrectionAttempts: 1, assignmentActionAttempts: 0, actionWindowAttempts: 0},
    },
  }};
  const authority = {ok: true, commit: "current-assignment-engine", pinnedAt: Date.parse("2026-08-21T15:53:27.925Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  assert.equal(terminalRepairEligibility(job, authority).reason, "bounded S15 assignment/action residual recovery", "exact same-engine ledger-miss lineage opens one assignment/action pass");
  assert.equal(terminalRepairEligibility(job, authority).eligible, true, "same-engine assignment/action continuation is eligible");
  assert.equal(terminalRepairEligibility(job, {...authority, recoveryCapabilities: []}).eligible, false, "build-only authority cannot use same-engine continuation");
  assert.equal(terminalRepairEligibility(job, {...authority, commit: "other-engine"}).eligible, false, "different authority commit cannot use same-engine continuation");
  assert.equal(terminalRepairEligibility({...job, state: {...job.state, failure: {...failure, engineContract: undefined}}}, authority).eligible, false, "missing provenance remains closed");
  assert.equal(terminalRepairEligibility({...job, state: {...job.state, terminalRecovery: {...job.state.terminalRecovery, authorityCommit: "other-engine"}}}, authority).eligible, false, "cross-authority receipt remains closed");
  assert.equal(terminalRepairEligibility({...job, state: {...job.state, terminalRecovery: {...job.state.terminalRecovery, reason: "bounded S15 typed residual queue boundary"}}}, authority).eligible, false, "wrong prior recovery reason remains closed");
  assert.equal(terminalRepairEligibility({...job, state: {...job.state, terminalRecovery: {...job.state.terminalRecovery, attemptedAt: "2026-08-21T15:55:00.000Z"}}}, authority).eligible, false, "non-chronological receipt remains closed");
  assert.equal(terminalRepairEligibility({...job, state: {...job.state, qualityGapRecovery: {...job.state.qualityGapRecovery, batchHash: "d".repeat(64)}}}, authority).eligible, false, "wrong current batch remains closed");
  assert.equal(terminalRepairEligibility({...job, state: {...job.state, qualityGapRecovery: {...job.state.qualityGapRecovery, typedRecovery: {...job.state.qualityGapRecovery.typedRecovery, assignmentActionAttempts: 1}}}}, authority).eligible, false, "assignment/action continuation remains one-shot");
  assert.equal(terminalRepairEligibility({...job, state: {...job.state, failure: {...failure, batchHash: undefined}, qualityGapRecovery: {...job.state.qualityGapRecovery, batchHash: undefined}}}, authority).eligible, false, "missing batch provenance remains closed");
  assert.equal(terminalRepairEligibility({...job, state: {...job.state, terminalRecovery: {...job.state.terminalRecovery, attemptedAt: undefined}}}, authority).eligible, false, "missing receipt timestamp remains closed");
  assert.equal(terminalRepairEligibility({...job, state: {...job.state, terminalRecoveryHistory: [{attemptedAt: "2026-08-21T15:54:30.000Z", reason: "intervening recovery"}]}}, authority).eligible, false, "intervening recovery history remains closed");

  const actionContinuation = {
    ...job,
    state: {
      ...job.state,
      failure: {...failure, recordedAt: "2026-08-21T15:57:00.000Z"},
      terminalRecovery: {
        attemptedAt: "2026-08-21T15:56:00.000Z",
        authorityCommit: "current-assignment-engine",
        reason: "bounded S15 assignment/action residual recovery",
      },
      qualityGapRecovery: {
        ...job.state.qualityGapRecovery,
        reconciliation: {status: "scope-violation-interrupted", batchHash},
        typedRecovery: {...job.state.qualityGapRecovery.typedRecovery, assignmentActionAttempts: 1, actionWindowAttempts: 0},
      },
    },
  };
  assert.equal(terminalRepairEligibility(actionContinuation, authority).reason, "bounded S15 interrupted action-window recovery", "same-engine assignment/action lineage opens the exact next action-window frontier");
  assert.equal(terminalRepairEligibility(actionContinuation, {...authority, recoveryCapabilities: []}).eligible, false, "build-only authority cannot use same-engine action continuation");
  assert.equal(terminalRepairEligibility(actionContinuation, {...authority, commit: "other-engine"}).eligible, false, "cross-engine action continuation remains closed");
  assert.equal(terminalRepairEligibility({...actionContinuation, state: {...actionContinuation.state, failure: {...actionContinuation.state.failure, engineContract: undefined}}}, authority).eligible, false, "missing action continuation provenance remains closed");
  assert.equal(terminalRepairEligibility({...actionContinuation, state: {...actionContinuation.state, terminalRecoveryHistory: [{attemptedAt: "2026-08-21T15:56:30.000Z", reason: "intervening recovery"}]}}, authority).eligible, false, "intervening action continuation recovery remains closed");

  const transmissionRecovery = {
    ...actionContinuation,
    state: {
      ...actionContinuation.state,
      failure: {...actionContinuation.state.failure, recordedAt: "2026-08-21T16:00:00.000Z", engineContract: {commit: "prior-action-engine"}},
      terminalRecovery: {...actionContinuation.state.terminalRecovery, attemptedAt: "2026-08-21T15:59:00.000Z", authorityCommit: "prior-action-engine", reason: "bounded S15 interrupted action-window recovery"},
      qualityGapRecovery: {...actionContinuation.state.qualityGapRecovery, typedRecovery: {...actionContinuation.state.qualityGapRecovery.typedRecovery, actionWindowAttempts: 1}},
    },
  };
  const transmissionAuthority = {...authority, commit: "new-transmission-engine", pinnedAt: Date.parse("2026-08-21T16:01:00.000Z")};
  assert.equal(terminalRepairEligibility(transmissionRecovery, transmissionAuthority).reason, "bounded S15 action-window transmission recovery", "a newer contract may reopen only the exact action frontier after an authorization-gated terminal projection");
  assert.equal(terminalRepairEligibility(transmissionRecovery, {...transmissionAuthority, commit: "prior-action-engine"}).eligible, false, "same engine cannot reopen the authorization-gated action frontier");
  assert.equal(terminalRepairEligibility({...transmissionRecovery, state: {...transmissionRecovery.state, failure: {...transmissionRecovery.state.failure, engineContract: undefined}}}, transmissionAuthority).eligible, false, "missing authorization-recovery provenance remains closed");
  assert.equal(terminalRepairEligibility({...transmissionRecovery, state: {...transmissionRecovery.state, terminalRecoveryHistory: [{reason: "bounded S15 action-window transmission recovery"}]}}, transmissionAuthority).eligible, false, "authorization-gated action recovery remains one-shot");

  const admissibilityRoot = proofRoot();
  const admissibilityNames = ["action_one", "action_two"];
  writeAt(admissibilityRoot, "build/analytics/media_review_metrics.jsonl", `${JSON.stringify({
    schemaVersion: 1,
    at: "2026-08-21T17:31:12.179Z",
    episode: "EP742",
    status: "exit-1",
    batchHash,
    providerDispatches: 16,
    providerRequestRows: 16,
    providerRequestAttempts: 16,
    successfulProviderRequests: 16,
    transportFailures: 0,
    rateLimitedAttempts: 0,
    failedAllocationNames: admissibilityNames,
  })}\n`);
  const admissibilityFailure = {
    classification: "review-resourcing-exhausted",
    stage: "S15",
    message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",
    recordedAt: "2026-08-21T17:31:12.525Z",
    batchHash,
    engineContract: {commit: "prior-action-engine"},
    gapTaxonomy: {
      videoActionWindowMissing: 2,
      globalAssignmentConflict: 13,
      providerCoverageIncomplete: 0,
      providerDeferred: 0,
      reviewNotCompleted: 0,
      rawKinds: {review_not_completed: 2},
    },
  };
  const admissibilityJob = {
    episode: "EP742",
    state: {
      status: "failed-nonretryable",
      lastProgressStage: "S14",
      failure: admissibilityFailure,
      terminalRecovery: {
        attemptedAt: "2026-08-21T16:44:15.206Z",
        authorityCommit: "prior-action-engine",
        reason: "bounded S15 action-window transmission recovery",
      },
      qualityGapRecovery: {
        aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED",
        batchHash,
        typedQueues: {actionWindow: admissibilityNames.map(name => ({name})), assignmentConflict: [], semantic: []},
        typedRecovery: {status: "exhausted", assignmentActionAttempts: 1, actionWindowAttempts: 1, actionWindowNoProviderAttempts: 0, staleActionCheckpointAttempts: 0},
        terminalMissRecovery: null,
      },
    },
  };
  const admissibilityAuthority = {...transmissionAuthority, commit: "native-action-schema-fix", pinnedAt: Date.parse("2026-08-21T17:40:18.050Z")};
  assert.equal(TYPED_MANIFEST_RECOVERY_REASONS.has("bounded S15 action-window admissibility repair"), true, "schema-bound action repair is wired through the typed manifest route");
  assert.equal(terminalRepairEligibility(admissibilityJob, admissibilityAuthority, {root: admissibilityRoot}).reason, "bounded S15 action-window admissibility repair", "a newer schema-bound engine may reopen only the exact action rows that reached transport but remained inadmissible");
  assert.equal(terminalRepairEligibility({...admissibilityJob, state: {...admissibilityJob.state, failure: {...admissibilityFailure, engineContract: {commit: admissibilityAuthority.commit}}}}, admissibilityAuthority, {root: admissibilityRoot}).eligible, false, "the same engine cannot reopen its own action admissibility failure");
  writeAt(admissibilityRoot, "build/analytics/media_review_metrics.jsonl", `${JSON.stringify({
    schemaVersion: 1,
    at: "2026-08-21T17:31:12.179Z",
    episode: "EP742",
    status: "exit-1",
    batchHash,
    providerDispatches: 16,
    providerRequestRows: 0,
    providerRequestAttempts: 0,
    successfulProviderRequests: 0,
    transportFailures: 0,
    rateLimitedAttempts: 0,
    failedAllocationNames: admissibilityNames,
  })}\n`);
  assert.equal(terminalRepairEligibility(admissibilityJob, admissibilityAuthority, {root: admissibilityRoot}).eligible, false, "transport-only evidence cannot authorize an admissibility repair");
  fs.rmSync(admissibilityRoot, {recursive: true, force: true});
}
// A zero-new-candidate targeted refresh may leave shortlist_gaps.json on the request hash
// while candidates/shortlist/selections have advanced to the resulting hash. Reconcile only
// that projection, preserve every gap row, and require a newer production-recovery contract.
{
  const projectionRoot = proofRoot();
  const oldBatch = "a".repeat(64), newBatch = "b".repeat(64), name = "projection-beat", candidateId = "pixabay:projection";
  writeAt(projectionRoot, "assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP742", batchHash: newBatch, items: {
    [name]: {outcome: "selected", mediaType: "image", candidates: [{id: candidateId, provider: "pixabay", mediaType: "image"}]},
  }});
  const gapRows = [{name, source: "review-quality", reason: `no current ledger verdict for ${candidateId}`, classification: "review_failed"}];
  writeAt(projectionRoot, "assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP742", batchHash: oldBatch, gaps: gapRows});
  writeAt(projectionRoot, "assets/history/_review/targeted_source_refresh.json", {schemaVersion: 1, episode: "EP742", requestBatchHash: oldBatch, resultingBatchHash: newBatch, refreshState: "completed", freshCandidateCount: 0, freshNames: []});
  const failure = {classification: "review-resourcing-exhausted", stage: "S15", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: oldBatch, gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-22T04:00:00.000Z", engineContract: {commit: "old-source-refresh-engine"}, gapTaxonomy: {videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0, reviewNotCompleted: 0, semantic: 1}};
  const job = {episode: "EP742", state: {
    status: "failed-nonretryable", lastProgressStage: "S14", failure,
    terminalRecovery: {reason: "bounded S15 source-refresh ledger hydration reconciliation", authorityCommit: "old-source-refresh-engine", attemptedAt: "2026-08-22T03:55:00.000Z"},
    qualityGapRecovery: {aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", batchHash: newBatch, coverageIncomplete: true, targetedSourceRefresh: {status: "completed-no-new-candidates", requestBatchHash: oldBatch, resultingBatchHash: newBatch, freshCandidateCount: 0}, typedRecovery: {status: "exhausted", ledgerHydrationReconciliationAttempts: 1}},
  }};
  const eligible = sourceRefreshGapProjectionRepairEligibility({root: projectionRoot, job, failure});
  assert.equal(eligible?.oldBatchHash, oldBatch, "stale projection repair is bound to the recorded request batch");
  assert.equal(eligible?.newBatchHash, newBatch, "stale projection repair is bound to the resulting candidate batch");
  assert.deepEqual(eligible?.names, [name], "stale projection repair keeps only current gap names");
  const authority = {ok: true, commit: "new-source-refresh-engine", pinnedAt: Date.parse("2026-08-22T04:02:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  assert.equal(sourceRefreshLedgerHydrationReconciliationEligibility({root: projectionRoot, job, failure}), null, "stale gap projection cannot be consumed by the older hydration recovery path");
  assert.equal(terminalRepairEligibility(job, authority, {root: projectionRoot}).reason, "bounded S15 source-refresh gap projection repair", "projection repair requires a distinct newer recovery contract");
  const beforeFailure = JSON.stringify(job.state.failure);
  const repaired = reconcileSourceRefreshGapProjection({root: projectionRoot, job, failure, now: () => "2026-08-22T04:01:00.000Z"});
  assert.equal(repaired.ok, true, "exact stale source-refresh projection is repaired");
  assert.equal(readAt(projectionRoot, "assets/history/_review/shortlist_gaps.json").batchHash, newBatch, "gap projection is rebound to the current candidate batch");
  assert.deepEqual(readAt(projectionRoot, "assets/history/_review/shortlist_gaps.json").gaps, gapRows, "gap rows are preserved byte-for-byte semantically");
  assert.equal(JSON.stringify(job.state.failure), beforeFailure, "historical terminal failure is not mutated by projection repair");
  assert.equal(sourceRefreshGapProjectionRepairEligibility({root: projectionRoot, job, failure}), null, "the applied projection no longer presents as a stale repair candidate");
  fs.rmSync(projectionRoot, {recursive: true, force: true});
}
// Workflow work orders are the restart checkpoint, not a decorative mirror. A deferred second
// step must resume without rerunning the completed first step.
{
  const r=proofRoot(),jobDir=path.join(r,"production/jobs/workflow-lifecycle");fs.mkdirSync(jobDir,{recursive:true});
  const policy=readAt(r,"production/SUPERVISOR_POLICY.json"),job={jobId:"workflow-lifecycle",episode:"EP777"},stage={id:"S19",outerSupervisor:{workflow:[{id:"step-one",kind:"audio-worker",packageScript:"fixture:one"},{id:"step-two",kind:"audio-worker",packageScript:"fixture:two"}]}},calls=[];let secondCalls=0,clock=Date.now();
  const executor={runPackage:call=>{calls.push(call.script);if(call.script==="fixture:two"&&secondCalls++===0)return {ok:false,status:"deferred-rate-limit",classification:"provider-retryable",nextEligibleAt:new Date(clock+60000).toISOString(),error:"fixture defer"};return {ok:true};}};
  const supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})},instanceId:"workflow-fixture",processId:process.pid,now:()=>clock});
  const first=supervisor.executeWorkflow(stage,job,jobDir,policy);assert.equal(first.ok,false,"a deferred workflow step stops the first run");
  const firstStore=loadWorkOrderStore({root:r,episode:"EP777",jobId:"workflow-lifecycle"}),firstOrders=Object.values(firstStore.orders);assert.equal(firstOrders.find(order=>order.inputs.stepId==="step-one").status,WorkOrderState.COMPLETED,"completed first step is durable before the defer");assert.equal(firstOrders.find(order=>order.inputs.stepId==="step-two").status,WorkOrderState.DEFERRED,"second step defer is durable");clock=Date.parse(first.nextEligibleAt)+1;
  const second=supervisor.executeWorkflow(stage,job,jobDir,policy);assert.equal(second.ok,true,"resume completes the deferred workflow step");assert.deepEqual(calls,["fixture:one","fixture:two","fixture:two"],"resume skips the completed first step and reruns only the deferred unit");
  const finalStore=loadWorkOrderStore({root:r,episode:"EP777",jobId:"workflow-lifecycle"});assert(Object.values(finalStore.orders).every(order=>order.status===WorkOrderState.COMPLETED),"workflow resume leaves every declared unit complete");fs.rmSync(r,{recursive:true,force:true});
}
// A failed S09 reopened by a new engine tree publishes one new generation and retires
// every older live/terminal generation, including a stale READY job-revision author.
{
  const r=proofRoot(),episode="EP001",jobId="s09-reopen-generation-fixture",jobDir=path.join(r,"production/jobs",jobId),
    engineRoot=process.cwd(),map=JSON.parse(fs.readFileSync(path.join(engineRoot,"production/EXECUTION_MAP.json"),"utf8")),
    mapStage=map.stages.find(row=>row.id==="S09"),workflow=mapStage.persistentSupervisor.workflow;
  fs.mkdirSync(jobDir,{recursive:true});
  writeAt(r,"production/EXECUTION_MAP.json",map);
  writeAt(r,"build/channel_project.json",{schemaVersion:1,engineRoot});
  const generationCauses=[
    {id:"a".repeat(64),kind:"job-revision",reason:"job revision 1",details:{revision:1}},
    {id:"b".repeat(64),kind:"input-change",reason:"first changed input",details:{retryCount:1}},
    {id:"c".repeat(64),kind:"input-change",reason:"second changed input",details:{retryCount:2}},
    {id:"d".repeat(64),kind:"input-change",reason:"third changed input",details:{retryCount:3}},
  ];
  let fixtureStore;
  for(const [index,cause] of generationCauses.entries()){
    fixtureStore=syncWorkflowWorkOrders({root:r,episode,jobId,stage:"S09",workflow,retryCause:cause,engineTreeHash:"old-engine-tree"});
    if(index<generationCauses.length-1){
      const author=Object.values(fixtureStore.orders).find(order=>order.stage==="S09"&&order.inputs.stepId==="author-media-plan-intent"&&order.inputs.workflowRetry?.id===cause.id);
      claimWorkOrder({root:r,episode,jobId,id:author.id,owner:`fixture-author-${index}`});
      failWorkOrder({root:r,episode,jobId,id:author.id,owner:`fixture-author-${index}`,classification:"workflow-step-failed",message:"fixture author failure"});
    }
  }
  fixtureStore=loadWorkOrderStore({root:r,episode,jobId});
  const staleGenerationRows=Object.values(fixtureStore.orders).filter(order=>order.stage==="S09"&&order.inputs.workflowRetry?.id===generationCauses[0].id);
  assert.equal(staleGenerationRows.length,workflow.length,"fixture retains the full job-revision S09 DAG");
  for(const order of staleGenerationRows){
    const isAuthor=order.inputs.stepId==="author-media-plan-intent";
    order.status=isAuthor?WorkOrderState.READY:WorkOrderState.PENDING;
    order.attempts=0;order.failure=null;order.claimedBy=null;order.claimedPid=null;order.claimedAt=null;order.nextEligibleAt=null;
  }
  fs.writeFileSync(workOrderPath(r,jobId),JSON.stringify(fixtureStore,null,2));

  const job={jobId,episode,revision:1,state:{
    status:"failed-nonretryable",
    failure:{classification:"workflow-order-not-ready",stage:"S09",message:"workflow order from old generation failed",recordedAt:"2026-09-27T06:08:30.000Z",inputFingerprint:{schemaVersion:1,stage:"S09",episode,sha256:"e".repeat(64),files:{"@engine/commit":"f".repeat(40)}}},
    counters:{S09:{retries:1}},inputChangeRetryCounts:{S09:1},inputChangeRetryEngine:{S09:"a".repeat(64)},
    inputChangeRetryHistory:Array.from({length:7},(_,index)=>({stage:"S09",from:null,to:String(index).repeat(64),at:`2026-09-27T05:0${index}:00.000Z`})),
    revisionInvalidatedStages:["S09"],revisionAdoptedAt:"2026-09-26T07:54:55.901Z",
  }};
  writeAt(r,"build/config/standing_user_authorizations.json",readAt(process.cwd(),"build/config/standing_user_authorizations.json"));
  writeAt(r,`production/jobs/${jobId}/job.json`,job);
  const fixedEngineTree="9".repeat(64),policy=readAt(r,"production/SUPERVISOR_POLICY.json");let hashedEngineRoot=null;
  const supervisor=new AutopilotSupervisor({root:r,executor:{runPackage:()=>({ok:true})},reasoningAdapter:{run:()=>({ok:false,error:"unused fixture author route"})},now:()=>Date.parse("2026-09-27T08:00:00.000Z"),instanceId:"s09-reopen-fixture",processId:process.pid,getEngineTreeHash:root=>{hashedEngineRoot=root;return fixedEngineTree;},gitHead:"fixture-channel-head"});
  supervisor.adoptedEngineReleaseIdentity=()=>{hashedEngineRoot=r;return{engineTreeHash:fixedEngineTree,sourceCommit:"9".repeat(40)};};
  const reopened=supervisor.reopenInputChangedFailure({dir:jobDir,job,policy});
  assert(reopened,"a validated adopted engine tree restores one input-change retry even with seven prior fingerprints");
  assert.equal(path.resolve(hashedEngineRoot),path.resolve(r),"the release identity is resolved from the channel project, not the engine checkout");
  const reopenedJob=readAt(r,`production/jobs/${jobId}/job.json`);
  assert.equal(reopenedJob.state.status,"claimed","the changed S09 fingerprint reopens the failed job");
  assert.equal(reopenedJob.state.inputChangeRetryEngine.S09,fixedEngineTree,"the retry budget is bound to the newly adopted tree");

  const executionStage={...mapStage,persistentSupervisor:{...mapStage.persistentSupervisor,workflow:workflow.map(step=>step.id==="author-media-plan-intent"?{...step,kind:"deterministic-producer",packageScript:"fixture:author"}:step)}};
  const execution=supervisor.executeWorkflow(executionStage,reopenedJob,jobDir,policy);
  assert.equal(execution.ok,true,"the fixture workflow runs only local package stubs after fresh publication");
  const currentStore=loadWorkOrderStore({root:r,episode,jobId}),newRows=Object.values(currentStore.orders).filter(order=>order.stage==="S09"&&order.inputs.workflowRetry?.kind==="input-change"&&order.inputs.workflowRetry.id!==generationCauses[1].id&&order.inputs.workflowRetry.id!==generationCauses[2].id&&order.inputs.workflowRetry.id!==generationCauses[3].id),
    oldRows=Object.values(currentStore.orders).filter(order=>order.stage==="S09"&&generationCauses.some(cause=>order.inputs.workflowRetry?.id===cause.id)),
    staleAuthor=currentStore.orders[staleGenerationRows.find(order=>order.inputs.stepId==="author-media-plan-intent").id],
    retryLedger=Object.values(currentStore.workflowRetryCauses).find(row=>row.causeId===newRows[0]?.inputs.workflowRetry?.id);
  assert.equal(newRows.length,workflow.length,"S09 publishes a complete generation for the reopened fingerprint");
  assert(newRows.every(order=>!oldRows.some(old=>old.id===order.id)),"the new generation never reuses an older or terminal order id");
  assert.equal(staleAuthor.status,WorkOrderState.BLOCKED,"the stale READY job-revision author is superseded before dispatch");
  assert.equal(staleAuthor.failure?.classification,"workflow-order-not-ready","supersession records the newer retry cause");
  assert.equal(retryLedger.predecessorOrderIds.length,workflow.length*generationCauses.length,"the new generation links every order from all four prior S09 generations");
  assert(oldRows.every(order=>[WorkOrderState.FAILED,WorkOrderState.BLOCKED].includes(order.status)),"every older generation stays terminal and is never resumed");
  fs.rmSync(r,{recursive:true,force:true});
}
{
  const r=proofRoot(),episode="EP001",jobId="s15-engine-reopen",jobDir=path.join(r,"production","jobs",jobId);
  fs.mkdirSync(jobDir,{recursive:true});
  const engineRoot=path.join(r,"engine"),executionMap=JSON.parse(fs.readFileSync(path.join(process.cwd(),"production/EXECUTION_MAP.json"),"utf8"));
  fs.mkdirSync(engineRoot,{recursive:true});
  writeAt(r,"build/channel_project.json",{schemaVersion:1,engineRoot});
  writeAt(r,"production/EXECUTION_MAP.json",executionMap);
  writeAt(r,"engine/production/EXECUTION_MAP.json",executionMap);
  writeAt(r,"engine/build/config/engine_tree_policy.json",JSON.parse(fs.readFileSync(path.join(process.cwd(),"build/config/engine_tree_policy.json"),"utf8")));
  writeAt(r,"engine/build/tools/release_fixture.mjs","release c\n");
  const gitEngine=(...args)=>{const result=spawnSync("git",args,{cwd:engineRoot,encoding:"utf8",windowsHide:true,shell:false});assert.equal(result.status,0,`fixture engine git ${args[0]} succeeds: ${result.stderr||result.stdout}`);};
  gitEngine("init","-q");gitEngine("config","user.name","Codex Fixture");gitEngine("config","user.email","codex-test@example.invalid");gitEngine("config","commit.gpgsign","false");gitEngine("add",".");gitEngine("commit","-q","-m","release c");
  const sourceCommit=()=>{const result=spawnSync("git",["rev-parse","HEAD"],{cwd:engineRoot,encoding:"utf8",windowsHide:true,shell:false});assert.equal(result.status,0,"fixture engine source commit resolves");return result.stdout.trim();};
  writeAt(r,"build/config/standing_user_authorizations.json",readAt(process.cwd(),"build/config/standing_user_authorizations.json"));
  const priorEvidence="preserved S12-S14 checkpoint\n",evidenceFile=path.join(r,"assets/history/_review/candidates.json");
  fs.mkdirSync(path.dirname(evidenceFile),{recursive:true});fs.writeFileSync(evidenceFile,priorEvidence);
  const fingerprint=computeStageInputFingerprint({root:r,episode,stage:"S15",gitHead:"new-channel-head"});
  assert.match(fingerprint.files["@engine/tree"],/^[a-f0-9]{64}$/,"S15 input identity hashes tracked engine file contents, including non-gate files");
  const oldFingerprint={...fingerprint,sha256:"a".repeat(64),files:{...fingerprint.files,"@engine/tree":"e".repeat(64)}};
  const job={jobId,episode,revision:1,state:{status:"failed-nonretryable",lastProgressStage:"S15",failure:{stage:"S15",classification:"workflow-step-failed",message:"history:review exit: exit 1",recordedAt:"2026-09-29T15:38:20.859Z",inputFingerprint:oldFingerprint},counters:{S15:{retries:7}},inputChangeRetryCounts:{S15:1},inputChangeRetryEngine:{S15:"b".repeat(64)},inputChangeRetryHistory:[{stage:"S15",from:null,to:"prior-fingerprint",at:"2026-09-28T00:00:00.000Z",engineTreeHash:"b".repeat(64)}],qualityGapRecovery:{batchHash:"same-current-batch",coverageRecovery:{status:"completed",attempts:1,maxAttempts:1}}}};
  const recordedFailure=structuredClone(job.state.failure);
  writeAt(r,`production/jobs/${jobId}/job.json`,job);
  const supervisor=new AutopilotSupervisor({root:r,executor:{runPackage:()=>({ok:true})},reasoningAdapter:{run:()=>({ok:false,error:"unused fixture route"})},now:()=>Date.parse("2026-09-29T16:00:00.000Z"),instanceId:"s15-engine-reopen-fixture",processId:process.pid,getEngineTreeHash:()=>"c".repeat(64),gitHead:"new-channel-head"});
  supervisor.adoptedEngineReleaseIdentity=()=>({engineTreeHash:"c".repeat(64),sourceCommit:sourceCommit()});
  const reopened=supervisor.reopenInputChangedFailure({dir:jobDir,job,policy:readAt(r,"production/SUPERVISOR_POLICY.json")});
  assert(reopened,"a changed adopted engine tree reopens terminal S15 proof/ladder failure without message-specific eligibility");
  assert.equal(reopened.previousEngineIdentity.kind,"stage-engine-fingerprint","the durable S15 engine-file fingerprint identifies the prior tree");
  const reopenedJob=readAt(r,`production/jobs/${jobId}/job.json`);
  assert.equal(reopenedJob.state.status,"claimed","the S15 job re-enters its current stage");
  assert.equal(reopenedJob.state.counters.S15.retries,1,"each adopted engine tree grants one bounded S15 repair retry");
  assert.equal(reopenedJob.state.inputChangeRetryHistory.at(-1).engineTreeHash,"c".repeat(64),"the one-shot S15 retry records the exact adopted engine tree");
  assert.deepEqual(reopenedJob.state.qualityGapRecovery,job.state.qualityGapRecovery,"the exhausted current-batch recovery checkpoint is preserved");
  assert.equal(fs.readFileSync(evidenceFile,"utf8"),priorEvidence,"S12-S14 candidate evidence remains unchanged; no re-sourcing is required");

  const missesFile=path.join(r,"assets/history/_review/misses.json");
  fs.writeFileSync(missesFile,"prior verifier inputs\n");
  const currentVerifierFingerprint=computeStageInputFingerprint({root:r,episode,stage:"S15",gitHead:"new-channel-head"});
  const missesRelative="assets/history/_review/misses.json";
  assert(currentVerifierFingerprint.declaredInputPaths.includes(missesRelative),"S15 fingerprints the miss ledger consumed by history:review");
  const oldVerifierFingerprint={...currentVerifierFingerprint,sha256:"e".repeat(64),files:{...currentVerifierFingerprint.files,[missesRelative]:"old-miss-ledger-hash"}};
  const verifierJobId="s15-verifier-input-reopen",verifierDir=path.join(r,"production","jobs",verifierJobId);
  fs.mkdirSync(verifierDir,{recursive:true});
  const verifierJob={jobId:verifierJobId,episode,revision:1,state:{status:"failed-nonretryable",failure:{stage:"S15",classification:"workflow-step-failed",message:"history:review exit: exit 1",recordedAt:"2026-09-29T15:38:20.859Z",inputFingerprint:oldVerifierFingerprint},counters:{S15:{retries:9}},inputChangeRetryCounts:{S15:3},qualityGapRecovery:{batchHash:"same-current-batch",terminalMissRecovery:{status:"failed-verification"}}}};
  writeAt(r,"production/jobs/"+verifierJobId+"/job.json",verifierJob);
  const verifierReopenSupervisor=new AutopilotSupervisor({root:r,executor:{runPackage:()=>({ok:true})},reasoningAdapter:{run:()=>({ok:false,error:"unused fixture route"})},now:()=>Date.parse("2026-09-29T16:00:00.000Z"),instanceId:"s15-verifier-input-reopen-fixture",processId:process.pid,getEngineTreeHash:()=>"c".repeat(64),gitHead:"new-channel-head"});
  const verifierReopened=verifierReopenSupervisor.reopenInputChangedFailure({dir:verifierDir,job:verifierJob,policy:readAt(r,"production/SUPERVISOR_POLICY.json")});
  assert(verifierReopened,"history:review reopens when one of its declared evidence inputs changes under the same engine tree");
  assert.deepEqual(verifierReopened.changedPaths,[missesRelative],"the S15 verifier retry is justified by its exact changed input, without requiring an engine-tree change");
  const verifierReopenedJob=readAt(r,"production/jobs/"+verifierJobId+"/job.json");
  assert.equal(verifierReopenedJob.state.inputChangeRetryEngine.S15,"c".repeat(64),"the verifier retry records its engine-tree repeat guard");
  const sameVerifierTreeJob={...verifierReopenedJob,state:{...verifierReopenedJob.state,status:"failed-nonretryable",failure:{...verifierJob.state.failure}}};
  assert.equal(verifierReopenSupervisor.reopenInputChangedFailure({dir:verifierDir,job:sameVerifierTreeJob,policy:readAt(r,"production/SUPERVISOR_POLICY.json")}),null,"a second history:review reopen under the same engine tree is refused");

  const sameEngineJob={...reopenedJob,state:{...reopenedJob.state,status:"failed-nonretryable",failure:{...recordedFailure,inputFingerprint:oldFingerprint},inputChangeRetryEngine:{S15:"c".repeat(64)}}};
  assert.equal(supervisor.reopenInputChangedFailure({dir:jobDir,job:sameEngineJob,policy:readAt(r,"production/SUPERVISOR_POLICY.json")}),null,"the same adopted engine fingerprint never reopens twice even when the legacy failure still names the old tree");
  writeAt(r,"engine/build/tools/release_fixture.mjs","release d\n");gitEngine("add","build/tools/release_fixture.mjs");gitEngine("commit","-q","-m","release d");
  const nextEngineFingerprint=computeStageInputFingerprint({root:r,episode,stage:"S15",gitHead:"new-channel-head"});
  assert.notEqual(nextEngineFingerprint.sha256,fingerprint.sha256,"the synthetic next engine release changes S15's full-tree fingerprint");
  assert(changedFingerprintPaths(fingerprint,nextEngineFingerprint).some(relative=>String(relative).startsWith("@engine/")),"the synthetic next release is identified as an engine-tree input change");
  const nextReleaseSupervisor=new AutopilotSupervisor({root:r,executor:{runPackage:()=>({ok:true})},reasoningAdapter:{run:()=>({ok:false,error:"unused fixture route"})},now:()=>Date.parse("2026-09-30T16:00:00.000Z"),instanceId:"s15-next-engine-reopen-fixture",processId:process.pid,getEngineTreeHash:()=>"d".repeat(64),gitHead:"new-channel-head"});
  nextReleaseSupervisor.adoptedEngineReleaseIdentity=()=>({engineTreeHash:"d".repeat(64),sourceCommit:sourceCommit()});
  const nextEngineJob={...sameEngineJob,state:{...sameEngineJob.state,failure:{...recordedFailure,inputFingerprint:fingerprint}}};
  const nextRelease=nextReleaseSupervisor.reopenInputChangedFailure({dir:jobDir,job:nextEngineJob,policy:readAt(r,"production/SUPERVISOR_POLICY.json")});
  assert(nextRelease,"the next distinct adopted engine tree reopens the still-terminal S15 failure once");
  const nextReleaseJob=readAt(r,`production/jobs/${jobId}/job.json`);
  assert.equal(nextReleaseJob.state.counters.S15.retries,1,"the next release receives a fresh one-retry budget");
  assert.equal(nextReleaseJob.state.inputChangeRetryHistory.at(-1).engineTreeHash,"d".repeat(64),"the next retry records its distinct engine-tree fingerprint");
  assert.equal(inputChangeRetriesUsed({engineTreeHash:"d".repeat(64),lastRetryEngine:"c".repeat(64),stageRetries:7,priorInputRetries:4}),0,"a distinct adopted engine fingerprint restores one bounded retry despite historical counters");
  fs.rmSync(r,{recursive:true,force:true});
}
{
  const r = proofRoot(), episode = "EP001", jobId = "pool-first-release-revision", jobDir = path.join(r, "production/jobs", jobId), releaseHash = "f".repeat(64);
  const executionMap = readAt(process.cwd(), "production/EXECUTION_MAP.json");
  fs.mkdirSync(jobDir, {recursive: true});
  writeAt(r, "production/EXECUTION_MAP.json", executionMap);
  writeAt(r, "build/intelligence/channel_profile.json", {channel_id: "titanic-works"});
  writeAt(r, "build/config/media_flow_selection.json", readAt(process.cwd(), "build/config/media_flow_selection.json"));
  writeAt(r, "build/media_plan.json", {schemaVersion: 3, episode, items: [{allocationId: "one"}]});
  const job = {jobId, episode, revision: 0, state: {status: "failed-nonretryable", lastProgressStage: "S14", failure: {stage: "S15", classification: "review-resourcing-exhausted"}, counters: {S15: {retries: 4}}}};
  writeAt(r, `production/jobs/${jobId}/job.json`, job);
  const supervisor = new AutopilotSupervisor({root: r, executor: {}, reasoningAdapter: {}, now: () => Date.parse("2026-10-01T00:00:00.000Z"), instanceId: "pool-first-release-revision-fixture"});
  supervisor.adoptedEngineReleaseIdentity = () => ({engineTreeHash: releaseHash, sourceCommit: "9".repeat(40)});
  const resolveFlow = () => ({ok: true, flowId: "pool-first-v1"});
  const adopted = supervisor.adoptPoolFirstFlowReleaseRevision({dir: jobDir, job, resolveFlow});
  assert.equal(adopted.adopted, true, "adopting a validated pool-first release publishes one supported route revision");
  const persisted = readAt(r, `production/jobs/${jobId}/job.json`), record = persisted.state.poolFirstFlowReleaseRevision;
  assert.equal(persisted.state.status, "claimed", "the failed episode is claimable after route adoption");
  assert.equal(persisted.state.lastProgressStage, "S08", "the route revision resumes at S09");
  assert.equal(record.fromFlowId, "legacy-per-slot-v1", "a complete pre-W104 schema-three plan with no flow fields is recognized as historical legacy input");
  assert.deepEqual(record.preservedStages, executionMap.stages.slice(0, executionMap.stages.findIndex(stage => stage.id === "S09")).map(stage => stage.id), "S01-S08 are preserved");
  assert.deepEqual(record.invalidatedStages, executionMap.stages.slice(executionMap.stages.findIndex(stage => stage.id === "S09")).map(stage => stage.id), "S09-S30 are invalidated together");
  assert.equal(persisted.state.failure, null, "the prior terminal S15 failure is retired by the route revision");
  const generationCause = workflowRetryCauseForStage(persisted, executionMap.stages.find(stage => stage.id === "S09"));
  assert.equal(generationCause.kind, "pool-first-flow-release", "S09 receives a fresh workflow generation after route revision");

  const beforeRepeat = fs.readFileSync(path.join(jobDir, "job.json"), "utf8");
  const repeated = supervisor.adoptPoolFirstFlowReleaseRevision({dir: jobDir, job: persisted, resolveFlow});
  assert.equal(repeated.repeatGuardHit, true, "the same release and selector hash hit the idempotent repeat guard");
  assert.equal(fs.readFileSync(path.join(jobDir, "job.json"), "utf8"), beforeRepeat, "a repeat adoption does not rewrite durable job state");

  const projectionMap = {...executionMap, stages: executionMap.stages.filter(stage => ["S09", "S10"].includes(stage.id))};
  const recovery = resolveRecovery({root: r, episode, map: projectionMap, journal: readStageJournal(r), gateState: {ok: true}});
  assert.equal(recovery.stages.find(stage => stage.id === "S09").state, RecoveryState.NOT_STARTED, "the old S09 completion is retired in read-only recovery projection");
  assert.equal(recovery.stages.find(stage => stage.id === "S09").event.event, "flow-revision", "the route invalidation is represented as a typed recovery event");
  assert.equal(recovery.firstRequired.id, "S09", "the first required stage after route adoption is S09");
  fs.rmSync(r, {recursive: true, force: true});
}
// Adopting a different engine tree clears no-progress counters and automatically
// reopens the matching repair-required boundary; the director never edits job state.
{
  const r=proofRoot(),jobId="adopted-tree-no-progress",episode="EP777",dir=path.join(r,"production/jobs",jobId),oldTree="a".repeat(64),newTree="b".repeat(64);
  fs.mkdirSync(dir,{recursive:true});
  const job={jobId,episode,state:{status:"repair-required",lastProgressStage:"S08",failure:{classification:"episode-repairable",stage:"S09",message:"successful action did not advance canonical recovery"},poolFirstFlowReleaseRevision:{releaseEngineTreeHash:oldTree},counters:{S08:{retries:2,noProgress:4},S09:{retries:1,noProgress:2}}}};
  writeAt(r,`production/jobs/${jobId}/job.json`,job);
  const supervisor=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{}});
  supervisor.adoptedReleaseEngineTreeHash=()=>newTree;
  supervisor.resetNoProgressForAdoptedEngine({dir,job});
  const adopted=readAt(r,`production/jobs/${jobId}/job.json`);
  assert.equal(adopted.state.status,"claimed","new adopted tree reopens the exact no-progress repair-required job");
  assert.equal(adopted.state.failure,null,"the stale no-progress failure is retired on adoption");
  assert.equal(adopted.state.counters.S08.noProgress,0,"S08 no-progress is reset");
  assert.equal(adopted.state.counters.S09.noProgress,0,"S09 no-progress is reset");
  assert.equal(adopted.state.counters.S09.retries,0,"a newly adopted engine tree is a new retry generation (2026-10-01: S10 stayed retry-limit blocked after its fix shipped)");
  assert.equal(adopted.state.noProgressEngineTreeHash,newTree,"reset evidence is bound to the adopted engine tree");
  fs.rmSync(r,{recursive:true,force:true});
}
// The normal supervisor boundary performs the reset after release adoption before
// it dispatches S08; no operator edit or direct stage invocation is required.
{
  const r=proofRoot(),jobId="adopted-tree-boundary",episode="EP777",oldTree="c".repeat(64),newTree="d".repeat(64),map=readAt(process.cwd(),"production/EXECUTION_MAP.json");
  writeAt(r,"production/EXECUTION_MAP.json",map);
  addAt(r,jobId,episode);
  const inboxJob=readAt(r,`production/inbox/${jobId}/job.json`);
  inboxJob.state={status:"repair-required",startupComplete:true,lastProgressStage:"S07",failure:{classification:"episode-repairable",stage:"S08",message:"successful action did not advance canonical recovery"},poolFirstFlowReleaseRevision:{releaseEngineTreeHash:oldTree},counters:{S08:{retries:1,noProgress:4},S09:{retries:0,noProgress:2}}};
  writeAt(r,`production/inbox/${jobId}/job.json`,inboxJob);
  const calls=[],s08={...map.stages.find(row=>row.id==="S08"),state:"NOT_STARTED"};
  const supervisor=new AutopilotSupervisor({root:r,executor:{resolve:()=>s08,runPackage:({script})=>{calls.push(script);return{ok:true};}},reasoningAdapter:{run:()=>({ok:true})},candidateEngineRoot:r,candidateEngineTreeHash:newTree,getSourceRevision:()=>"w195-release-fixture"});
  supervisor.adoptPoolFirstFlowReleaseRevision=()=>({ok:true,adopted:false});
  supervisor.run();
  const adopted=jobAt(r,jobId),store=loadWorkOrderStore({root:r,episode,jobId}),freshOrders=Object.values(store.orders).filter(order=>order.stage==="S08"&&order.inputs?.workflowRetry?.kind==="adopted-engine-release");
  assert.deepEqual(calls,["media:preflight:s08"],"normal adoption boundary dispatches the declared S08 package");
  assert.equal(adopted.state.noProgressEngineTreeHash,newTree,"normal boundary binds reset to the adopted tree");
  assert.equal(adopted.state.counters.S08.noProgress,0,"normal boundary resets S08 no-progress before dispatch");
  assert.equal(adopted.state.counters.S09.noProgress,0,"normal boundary resets downstream no-progress before dispatch");
  assert.equal(freshOrders.length,1,"normal boundary publishes a fresh release-bound S08 work order");
  assert.match(adopted.state.failure.message,/declared stage action returned success.*canonical recovery remains/,"normal boundary rejects a successful package without valid S08 evidence");
  fs.rmSync(r,{recursive:true,force:true});
}
fs.rmSync(raceRoot,{recursive:true,force:true});
fs.rmSync(root,{recursive:true,force:true});console.log("test_autopilot_supervisor: PASS (synthetic leases, reservations, workflow, scope, routing)");
