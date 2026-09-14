#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {AutopilotSupervisor,S15_PROVIDER_FRONTIER_CONTINUATION_CONTRACT,TYPED_MANIFEST_RECOVERY_REASONS,actionSourceRepairEligibility,assessReviewRecoveryYield,assignmentRecoveryMaterializationPlan,buildTypedReviewGapQueues,buildTypedReviewRecoveryRequests,candidateOutcomeRebindPlan,changedFiles,classifyPackageFailure, classifyReviewGap,completeQualityGapRecovery,createNpmPackageLauncher,durableS15FrontierRecoveryEligibility,exactS15WorkflowIdentity,exactTargetedSourceReviewContinuationEligibility,inputEvidenceEnvelope,interruptedReviewReconciliationEligibility,isProtectedPath,legacyS15FailureProvenanceEligibility,materializationFollowupWorkflowToken,materializationRecoveryEligibility,materializationRecoveryGenerationId,mediaReviewDeferEvidence,mergeTargetedSourceRefreshShortlist,resolveTargetedSourceRefreshPairCandidates,nextProviderEligibleAt,normalizeFailedStageProjection,normalizeReviewGapReason,packageFailure,postFrontierMaterializationEligibility,qualityGapRecoveryEligibility,reconcileTargetedSourceReviewFrontier,reasoningSidecarPaths,removeVerifiedCurrentStageHeartbeat,removeVerifiedWorkerInfrastructure,reconstructTargetedSourceReplenishmentFailure,resolveCodexLauncher,resolveReasoningModel,resolveTerminalRepairAuthority,restoreMediaReviewTransportFrontier,s15CandidateReviewTransmissionEligibility,sealMaterializationFollowupDispatch,snapshotFiles,staleUnknownProviderDefer,statusForFailure,summarizeReviewGapTaxonomy,targetedSourceRefreshEligibility,targetedSourceReplenishmentEligibility,targetedSourceReplenishmentContinuationEligibility,targetedSourceReviewContinuationEligibility,targetedSourceRefreshFollowupEligibility,targetedSourceRefreshFollowupFailure,targetedSourceRefreshLedgerMissEligibility,currentTargetedSourceRefreshLedgerMissScope,sourceRefreshGapProjectionRepairEligibility,reconcileSourceRefreshGapProjection,sourceRefreshLedgerHydrationReconciliationEligibility,taskFor,terminalRepairEligibility,terminalReviewGapEligibility,validateArtifactProposal,validateManifest,validateReasoningSidecars,verifiedCurrentStageHeartbeat,workflowOrderClaimFailureEligibility} from "./lib/autopilot_supervisor.mjs";
import {beginStage,readStageJournal,renderStageStatus} from "./lib/stage_journal.mjs";
import {createAutopilotExecutor,createReasoningAdapter,preflightClassification,watchDelayFor,WATCH_STOP_STATUSES} from "./autopilot.mjs";
import {atomicJson,binding,sha256File,validateDeliveryInputs,validateFinalization} from "./lib/delivery_integrity.mjs";
import {computeBatchHash} from "./lib/batch_hash.mjs";
import {TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE,TARGETED_SOURCE_REPLENISHMENT_RECOVERY_FILE,claimTargetedSourceReplenishmentRecovery,createOrResumeTargetedSourceReplenishmentRecovery,readTargetedSourceReplenishmentRecovery,resolveActiveTargetedSourceReviewOperation,targetedSourceReplenishmentScopeFromRecovery,updateTargetedSourceReplenishmentRecovery,validateTargetedSourceReplenishmentRecovery} from "./lib/targeted_source_replenishment_recovery.mjs";
import {loadWorkOrderStore,syncWorkflowWorkOrders,WorkOrderState} from "./lib/work_orders.mjs";

const readAt = (root, relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
const supervisorSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "lib", "autopilot_supervisor.mjs"), "utf8");
const reviewSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "llm_review_media.mjs"), "utf8");
const sourcingSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "fetch_history_media.mjs"), "utf8");

// A successful exact activation may retain the pre-rebind receipt hash while its activated
// progress record names the current manifest.  The workflow wrapper must bind to that current
// identity; it must not recreate a generic S15 order that reconciliation then blocks.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "exact-s15-workflow-identity-rebind-"));
  const manifestPath = "assets/history/_review/typed_review_gap_recovery.successor.json";
  const manifest = {
    schemaVersion: 1,
    kind: "s15-exact-recovery-continuation",
    status: "prepared",
    episode: "EP002",
    stage: "S15",
    purpose: "candidate-review",
    batchHash: "bb48198d7fac97753a44bdd61dbb61d84e628385943b3272360e65d325e114bc",
    recoveryId: "S15R-EP002-bb48198d-8539db52-6ddc62bc",
    recoveryToken: "s15-recovery-f97bff97b14bc3f28b1d8ae701338c2477c9d229b453fe3b",
    frontierDigest: "6ddc62bcc3ef8b6d1ff6014f8f3c5b8e6c9da273f55a0f9fa79a2af64beb6688",
  };
  const file = path.join(root, manifestPath);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(manifest));
  const currentHash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"), staleHash = "f".repeat(64), staleToken = "s15-recovery-pre-rebind";
  const job = {episode: "EP002", state: {
    terminalRecovery: {...manifest, reason: "bounded S15 exact recovery continuation", manifestPath, manifestSha256: staleHash, recoveryToken: staleToken},
    terminalRecoveryProgress: {stage: "S15", activatedAt: "2026-08-24T03:00:00.000Z", manifestPath, manifestSha256: currentHash, ...manifest},
  }};
  const identity = exactS15WorkflowIdentity({root, job});
  assert.deepEqual(identity, {batchHash: manifest.batchHash, recoveryId: manifest.recoveryId, recoveryToken: manifest.recoveryToken, purpose: manifest.purpose, frontierDigest: manifest.frontierDigest}, "activated progress rebinds stale receipt hash to the current exact manifest identity");
  const store = syncWorkflowWorkOrders({root, episode: "EP002", jobId: "identity-rebind", stage: "S15", workflow: [{id: "draft-independent-media-review", kind: "provider-review", packageScript: "media:review:llm"}], recoveryToken: identity.recoveryToken, recoveryIdentity: identity});
  const orders = Object.values(store.orders);
  assert.equal(orders.length, 1, "identity rebind creates one workflow wrapper");
  assert.equal(orders[0].status, WorkOrderState.READY, "identity-bound workflow wrapper is immediately runnable");
  assert.equal(orders[0].inputs.recoveryId, manifest.recoveryId, "workflow wrapper carries current recovery id");
  assert.equal(orders[0].inputs.frontierDigest, manifest.frontierDigest, "workflow wrapper carries current frontier digest");
  const foreign = {...job, state: {...job.state, terminalRecoveryProgress: {...job.state.terminalRecoveryProgress, recoveryId: "foreign-recovery"}}};
  assert.equal(exactS15WorkflowIdentity({root, job: foreign}), null, "foreign activated progress fails closed");
  fs.rmSync(root, {recursive: true, force: true});
}
// A live outer job can fail only because its historical generic S15 wrapper is blocked after
// activation. Eligibility must project back to the ready exact typed DAG, while preserving the
// blocked wrapper and refusing foreign, terminal or missing exact orders. This fixture also
// changes summary metadata after activation so the pair-bound seal refresh path is exercised
// before exact validation; no provider/transmission path is opened.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "exact-s15-blocked-wrapper-"));
  const write = (relative, value) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, Buffer.isBuffer(value) || typeof value === "string" ? value : JSON.stringify(value, null, 2));
  };
  const batchHash = "bb48198d7fac97753a44bdd61dbb61d84e628385943b3272360e65d325e114bc";
  const recoveryId = "S15R-EP002-bb48198d-8539db52-6ddc62bc";
  const recoveryToken = "s15-recovery-f97bff97b14bc3f28b1d8ae701338c2477c9d229b453fe3b";
  const frontierDigest = "6ddc62bcc3ef8b6d1ff6014f8f3c5b8e6c9da273f55a0f9fa79a2af64beb6688";
  const allocationId = "blocked-bridge-image", candidateId = "candidate:blocked-bridge";
  const artifactRelative = "assets/history/_review/blocked-bridge.png";
  const artifactBytes = Buffer.from("exact blocked-wrapper fixture artifact\n");
  const artifactHash = crypto.createHash("sha256").update(artifactBytes).digest("hex");
  write(artifactRelative, artifactBytes);
  write("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash, items: {
    [allocationId]: {mediaType: "image", candidates: [{id: candidateId, reviewEvidence: {artifactSha256: artifactHash}}]},
  }});
  const gaps = {schemaVersion: 1, episode: "EP002", batchHash, gaps: []};
  write("assets/history/_review/shortlist_gaps.json", gaps);
  const gapSha256 = crypto.createHash("sha256").update(JSON.stringify(gaps, null, 2)).digest("hex");
  const pairKey = `${allocationId}\u0000${candidateId}`;
  const pairDigest = crypto.createHash("sha256").update(JSON.stringify([pairKey])).digest("hex");
  const summaryRelative = "build/runtime/maintenance/s15_exact_dispatch_summary.json";
  const summary = {schemaVersion: 1, status: "read-only-plan", episode: "EP002", stage: "S15", batchHash, recoveryId, frontierDigest,
    generatedAt: "before-activation-rebind", units: [{allocationIds: [allocationId], candidateId, artifactHash, reviewContract: "image-semantic-v1", capability: "image"}]};
  write(summaryRelative, summary);
  const manifestRelative = "assets/history/_review/typed_review_gap_recovery.successor.json";
  const manifest = {
    schemaVersion: 1, kind: "s15-exact-recovery-continuation", status: "prepared", episode: "EP002", stage: "S15", purpose: "candidate-review",
    batchHash, recoveryId, recoveryToken, frontierDigest, gapSha256,
    source: {candidates: "assets/history/_review/candidates.json", gaps: "assets/history/_review/shortlist_gaps.json"},
    queues: {ambiguousReview: [{allocationId, candidateIds: [candidateId], artifacts: [{candidateId, path: artifactRelative, sha256: artifactHash}]}], actionWindow: []},
    provisionalResults: [], exactFrontier: {kind: "s15-exact-dispatch-summary-seal-v1", summaryPath: summaryRelative, summarySha256: "0".repeat(64),
      pairDigest, pairCount: 1, allocationIds: [allocationId], capabilityCounts: {image: 1}},
    workOrders: {ids: ["WO-EXACT"], orderDigest: crypto.createHash("sha256").update(JSON.stringify(["WO-EXACT"])).digest("hex")},
  };
  write(manifestRelative, manifest);
  const manifestPath = path.join(root, manifestRelative);
  const currentManifestHash = crypto.createHash("sha256").update(fs.readFileSync(manifestPath)).digest("hex");
  const identityInputs = {batchHash, recoveryId, recoveryToken, purpose: "candidate-review", frontierDigest};
  write("production/jobs/blocked-bridge/work_orders.json", {schemaVersion: 1, episode: "EP002", jobId: "blocked-bridge", updatedAt: "2026-08-24T00:00:00.000Z", orders: {
    "WO-EXACT": {id: "WO-EXACT", schemaVersion: 1, episode: "EP002", stage: "S15", type: "RECONCILE_S15_RECOVERY", inputs: {...identityInputs}, dependencies: [], status: "ready", attempts: 0, attemptPolicy: {maxAttempts: 1}, failure: null},
    "WO-GENERIC": {id: "WO-GENERIC", schemaVersion: 1, episode: "EP002", stage: "S15", type: "RUN_STAGE_WORKFLOW", inputs: {recoveryToken: "stale-generic-token"}, dependencies: [], status: "blocked", attempts: 1, attemptPolicy: {maxAttempts: 1}, failure: {classification: "superseded-by-exact-frontier", reason: "generic RUN_STAGE_WORKFLOW lacks the current immutable exact recovery identity"}},
  }, history: []});
  const typedFailure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, recordedAt: "2026-08-24T00:00:01.000Z", gapTaxonomy: {reviewNotCompleted: 1}};
  const authority = {ok: true, commit: "a".repeat(40), pinnedAt: Date.parse("2026-08-24T00:00:02.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "blocked-wrapper-test", recoveryCapabilities: ["production-recovery"]};
  const job = {jobId: "blocked-bridge", episode: "EP002", state: {
    status: "failed-nonretryable", lastProgressStage: "S14", failure: {stage: "S15", classification: "blocked-work-order", message: "workflow order WO-GENERIC is blocked"}, failureHistory: [typedFailure],
    terminalRecovery: {reason: "bounded S15 exact recovery continuation", manifestPath: manifestRelative, manifestSha256: "f".repeat(64), batchHash, recoveryId, recoveryToken: "stale-pre-rebind-token", purpose: "candidate-review", frontierDigest},
    terminalRecoveryProgress: {stage: "S15", activatedAt: "2026-08-24T00:00:03.000Z", manifestPath: manifestRelative, manifestSha256: currentManifestHash, ...identityInputs},
    qualityGapRecovery: {typedRecovery: {status: "frontier-materialized"}},
  }};
  const eligible = terminalRepairEligibility(job, authority, {root});
  assert.equal(eligible.eligible, true, "blocked generic wrapper resumes the ready exact typed S15 DAG");
  assert.equal(eligible.reason, "bounded S15 exact recovery continuation", "blocked-wrapper projection uses the exact recovery contract");
  assert.equal(eligible.activatedExactResume.blockedOrderId, "WO-GENERIC", "blocked generic wrapper remains historical");
  assert.equal(eligible.activatedExactResume.summarySeal.changed, true, "stale summary metadata is refreshed only after the exact pair-bound seal validates");
  assert.equal(eligible.exactContinuation.manifest.recoveryToken, recoveryToken, "resume is bound to the activated current token");
  assert.equal(eligible.activatedExactResume.exactContinuation.dag.orders.find(order => order.id === "WO-EXACT").status, "ready", "current typed order is immediately runnable");
  assert.equal(eligible.exactContinuation.transmissionEligible, false, "terminal eligibility does not grant provider transmission authority");
  assert.equal(readAt(root, "production/jobs/blocked-bridge/work_orders.json").orders["WO-GENERIC"].status, "blocked", "generic wrapper remains blocked history after exact projection");
  // A reviewer can then fail after activation.  That newer failure must project back to
  // the same manifest/token/DAG, rather than taking the generic post-materialization retry.
  const reviewFailure = {
    stage: "S15",
    classification: "nonretryable",
    message: "media:review:llm exit: exit 1",
    batchHash,
    recordedAt: "2026-08-24T00:00:04.000Z",
    engineContract: {commit: authority.commit},
  };
  const reviewJob = {
    ...job,
    state: {
      ...job.state,
      failure: reviewFailure,
      failureHistory: [typedFailure],
      terminalRecovery: {
        ...job.state.terminalRecovery,
        authorityCommit: authority.commit,
        attemptedAt: "2026-08-24T00:00:02.000Z",
      },
    },
  };
  const reviewEligible = terminalRepairEligibility(reviewJob, authority, {root});
  assert.equal(reviewEligible.eligible, true, "activated exact continuation survives a failed S15 review");
  assert.equal(reviewEligible.reason, "bounded S15 exact recovery continuation", "failed review does not fall through to generic post-materialization retry");
  assert.equal(reviewEligible.exactContinuation.manifest.recoveryToken, recoveryToken, "failed review remains bound to the activated recovery token");
  assert.equal(reviewEligible.activatedExactResume.currentFailure.message, reviewFailure.message, "failed review lineage is retained as the current exact continuation failure");
  // If a canonical exact continuation is freshly compiled after the first activation, the
  // outer job may still carry the old token/hash in both receipt and progress. Reconcile only
  // that same scoped pair when the new manifest seal and a ready current-token S15 order prove
  // it is the intended successor; an arbitrary foreign progress token remains rejected below.
  const freshTokenJob = {
    ...reviewJob,
    state: {
      ...reviewJob.state,
      terminalRecovery: {...reviewJob.state.terminalRecovery, recoveryToken: "s15-recovery-pre-rebind"},
      terminalRecoveryProgress: {...reviewJob.state.terminalRecoveryProgress, recoveryToken: "s15-recovery-pre-rebind", manifestSha256: "e".repeat(64)},
    },
  };
  const freshTokenIdentity = exactS15WorkflowIdentity({root, job: freshTokenJob});
  assert.deepEqual(freshTokenIdentity, identityInputs, "fresh canonical exact successor token rebinds stale receipt/progress only with a ready sealed S15 order");
  const postReceiptTransitionJob = {
    ...reviewJob,
    state: {
      ...reviewJob.state,
      terminalRecovery: {...reviewJob.state.terminalRecovery, recoveryToken, manifestSha256: currentManifestHash},
      terminalRecoveryProgress: {...reviewJob.state.terminalRecoveryProgress, recoveryToken: "s15-recovery-pre-rebind", manifestSha256: "e".repeat(64)},
      terminalRecoveryHistory: [{reason: "bounded S15 exact recovery continuation", recoveryToken: "s15-recovery-pre-rebind", manifestSha256: "e".repeat(64), recoveryId, frontierDigest, batchHash}],
    },
  };
  assert.deepEqual(exactS15WorkflowIdentity({root, job: postReceiptTransitionJob}), identityInputs, "receipt-current/progress-stale transition is accepted only with its prior exact continuation history");
  const restartedReview = terminalRepairEligibility({
    ...reviewJob,
    state: {
      ...reviewJob.state,
      terminalRecoveryProgress: {...reviewJob.state.terminalRecoveryProgress},
      terminalRecoveryHistory: [{...reviewJob.state.terminalRecovery, failureFingerprint: "old-review-fingerprint"}],
    },
  }, authority, {root});
  assert.equal(restartedReview.eligible, true, "restart reconstructs the same activated exact continuation after review failure");
  assert.equal(restartedReview.exactContinuation.manifest.recoveryId, recoveryId, "restart preserves the exact recovery identity");
  assert.equal(restartedReview.exactContinuation.dag.orders.find(order => order.id === "WO-EXACT").status, "ready", "restart keeps the exact typed DAG runnable");
  // A protected re-pin may advance the committed engine after activation but before the
  // reviewer failure is reclaimed.  Only a real descendant commit may cross that boundary.
  const runFixtureGit = (...args) => {
    const result = spawnSync("git", ["-c", `safe.directory=${root}`, ...args], {cwd: root, encoding: "utf8", windowsHide: true});
    assert.equal(result.status, 0, `exact continuation fixture git ${args.join(" ")} succeeds`);
    return String(result.stdout || "").trim();
  };
  runFixtureGit("init", "-q");
  runFixtureGit("config", "user.email", "fixture@example.invalid");
  runFixtureGit("config", "user.name", "fixture");
  runFixtureGit("commit", "--allow-empty", "-qm", "older authority baseline");
  runFixtureGit("add", ".");
  runFixtureGit("commit", "-qm", "exact continuation baseline");
  const failureEngineCommit = runFixtureGit("rev-parse", "HEAD");
  fs.writeFileSync(path.join(root, "exact-authority-transition.txt"), "new protected authority\n");
  runFixtureGit("add", "exact-authority-transition.txt");
  runFixtureGit("commit", "-qm", "exact continuation protected re-pin");
  const newerAuthorityCommit = runFixtureGit("rev-parse", "HEAD");
  const transitionFailure = {...reviewFailure, engineContract: {commit: failureEngineCommit}, recordedAt: "2026-08-24T00:00:04.000Z"};
  const transitionJob = {
    ...reviewJob,
    state: {
      ...reviewJob.state,
      failure: transitionFailure,
      terminalRecovery: {...reviewJob.state.terminalRecovery, authorityCommit: failureEngineCommit},
    },
  };
  const transitionedAuthority = {...authority, commit: newerAuthorityCommit, pinnedAt: Date.parse("2026-08-24T00:00:05.000Z")};
  const transitioned = terminalRepairEligibility(transitionJob, transitionedAuthority, {root});
  assert.equal(transitioned.eligible, true, `activated exact continuation may cross one strictly newer committed authority: ${JSON.stringify(transitioned)}`);
  assert.equal(transitioned.reason, "bounded S15 exact recovery continuation", "newer authority transition retains the exact recovery contract");
  assert.equal(transitioned.exactContinuation.manifest.recoveryToken, recoveryToken, "newer authority transition preserves the sealed recovery token");
  const transitionFingerprint = crypto.createHash("sha256").update(JSON.stringify(transitionFailure)).digest("hex");
  const sameAuthorityAttempt = {
    ...transitionJob,
    state: {
      ...transitionJob.state,
      terminalRecoveryHistory: [{reason: "bounded S15 exact recovery continuation", authorityCommit: newerAuthorityCommit, manifestSha256: transitionJob.state.terminalRecoveryProgress.manifestSha256, failureFingerprint: transitionFingerprint}],
    },
  };
  assert.equal(terminalRepairEligibility(sameAuthorityAttempt, transitionedAuthority, {root}).eligible, false, "same authority cannot repeat the exact transition");
  const olderAuthorityCommit = runFixtureGit("rev-parse", `${failureEngineCommit}^`);
  assert.equal(terminalRepairEligibility(transitionJob, {...transitionedAuthority, commit: olderAuthorityCommit}, {root}).eligible, false, "an older authority commit cannot reclaim the exact continuation");
  assert.equal(terminalRepairEligibility(transitionJob, {...transitionedAuthority, commit: "f".repeat(40)}, {root}).eligible, false, "a foreign authority commit cannot reclaim the exact continuation");
  // A current exact workflow wrapper may fail after activation.  The next authority transition
  // must project that typed failure back to the same sealed continuation; it must not require or
  // recreate a generic wrapper.
  const exactWorkflowStore = syncWorkflowWorkOrders({root, episode:"EP002", jobId:"blocked-bridge", stage:"S15", recoveryToken, recoveryIdentity:identityInputs, workflow:[{id:"exact-workflow-reclaim", kind:"provider-review", packageScript:"media:review:llm"}]});
  const exactWorkflowOrder = Object.values(exactWorkflowStore.orders).find(order => order.inputs?.stepId === "exact-workflow-reclaim");
  exactWorkflowOrder.status = "failed";
  exactWorkflowOrder.attempts = 1;
  exactWorkflowOrder.failure = {classification:"workflow-step-failed", message:"workflow step exited before durable completion"};
  write("production/jobs/blocked-bridge/work_orders.json", exactWorkflowStore);
  const exactWorkflowFailure = {stage:"S15", classification:"workflow-order-not-ready", message:`workflow order ${exactWorkflowOrder.id} is failed`, batchHash, recordedAt:"2026-08-24T00:00:06.000Z", engineContract:{commit:authority.commit}};
  const exactWorkflowJob = {...job, state:{...job.state, failure:exactWorkflowFailure, failureHistory:[typedFailure], terminalRecovery:{...job.state.terminalRecovery, authorityCommit:authority.commit, attemptedAt:"2026-08-24T00:00:05.000Z"}}};
  const exactWorkflowEligible = terminalRepairEligibility(exactWorkflowJob, authority, {root});
  assert.equal(exactWorkflowEligible.eligible, true, "failed current exact workflow wrapper resumes the sealed continuation");
  assert.equal(exactWorkflowEligible.reason, "bounded S15 exact recovery continuation", "failed exact wrapper stays on the exact recovery contract");
  assert.equal(exactWorkflowEligible.exactContinuation.manifest.recoveryToken, recoveryToken, "failed exact wrapper preserves the current recovery token");
  // An exact media-review wrapper that exhausted its declared attempts only through typed
  // provider deferrals is eligible for the one-time reclaim bridge.  The outer eligibility
  // predicate must agree with reclaimExactWorkflowRows before any workflow claim is attempted.
  const exhaustedStore = readAt(root, "production/jobs/blocked-bridge/work_orders.json");
  const exhaustedOrder = exhaustedStore.orders[exactWorkflowOrder.id];
  exhaustedOrder.status = "failed";
  exhaustedOrder.attempts = 2;
  exhaustedOrder.attemptPolicy = {maxAttempts: 2};
  exhaustedOrder.failure = {classification: "attempt-exhausted", message: "owner exhausted after provider deferrals"};
  exhaustedStore.history.push(
    {event: "deferred", orderId: exhaustedOrder.id, reason: "provider cooldown", at: "2026-08-24T00:00:07.000Z"},
    {event: "deferred", orderId: exhaustedOrder.id, reason: "provider cooldown", at: "2026-08-24T00:00:08.000Z"},
  );
  write("production/jobs/blocked-bridge/work_orders.json", exhaustedStore);
  const exhaustedEligible = terminalRepairEligibility(exactWorkflowJob, authority, {root});
  assert.equal(exhaustedEligible.eligible, true, "exact attempt-exhausted wrapper with only typed deferrals is eligible");
  const reclaimedOnce = syncWorkflowWorkOrders({root, episode:"EP002", jobId:"blocked-bridge", stage:"S15", recoveryToken, recoveryIdentity:identityInputs, workflow:[{id:"exact-workflow-reclaim", kind:"provider-review", packageScript:"media:review:llm"}]});
  const reclaimedOrder = reclaimedOnce.orders[exactWorkflowOrder.id];
  assert.equal(reclaimedOrder.status, WorkOrderState.READY, "typed-deferral exhaustion is reclaimed to a runnable exact wrapper");
  assert.equal(reclaimedOrder.attempts, 1, "typed-deferral reclaim grants exactly one final bounded attempt");
  assert.equal(reclaimedOnce.history.filter(event => event.event === "exact-workflow-reclaimed" && event.orderId === exactWorkflowOrder.id).length, 1, "typed-deferral reclaim records one durable bridge marker");
  const reclaimedRestart = syncWorkflowWorkOrders({root, episode:"EP002", jobId:"blocked-bridge", stage:"S15", recoveryToken, recoveryIdentity:identityInputs, workflow:[{id:"exact-workflow-reclaim", kind:"provider-review", packageScript:"media:review:llm"}]});
  assert.equal(reclaimedRestart.orders[exactWorkflowOrder.id].status, WorkOrderState.READY, "restart keeps the reclaimed exact wrapper runnable");
  assert.equal(reclaimedRestart.history.filter(event => event.event === "exact-workflow-reclaimed" && event.orderId === exactWorkflowOrder.id).length, 1, "restart does not amplify the one-time reclaim bridge");
  const nonTypedStore = readAt(root, "production/jobs/blocked-bridge/work_orders.json");
  const nonTypedOrder = nonTypedStore.orders[exactWorkflowOrder.id];
  nonTypedOrder.status = "failed";
  nonTypedOrder.attempts = 2;
  nonTypedOrder.attemptPolicy = {maxAttempts: 2};
  nonTypedOrder.failure = {classification: "attempt-exhausted", message: "owner exhausted after a failed attempt"};
  nonTypedStore.history.push({event: "failed", orderId: nonTypedOrder.id, reason: "provider returned malformed output", at: "2026-08-24T00:00:09.000Z"});
  write("production/jobs/blocked-bridge/work_orders.json", nonTypedStore);
  assert.equal(terminalRepairEligibility(exactWorkflowJob, authority, {root}).eligible, false, "attempt exhaustion with non-deferral history remains fail-closed");
  const foreign = {...job, state: {...job.state, terminalRecoveryProgress: {...job.state.terminalRecoveryProgress, recoveryToken: "foreign-token"}}};
  assert.equal(terminalRepairEligibility(foreign, authority, {root}).eligible, false, "foreign activated identity remains fail-closed");
  const foreignReview = {...reviewJob, state: {...reviewJob.state, terminalRecoveryProgress: {...reviewJob.state.terminalRecoveryProgress, recoveryId: "foreign-recovery"}}};
  assert.equal(terminalRepairEligibility(foreignReview, authority, {root}).eligible, false, "foreign activated identity after review failure remains fail-closed");
  const blockedExact = {...job, state: {...job.state, terminalRecoveryProgress: {...job.state.terminalRecoveryProgress}, failureHistory: [...job.state.failureHistory]}};
  const orders = readAt(root, "production/jobs/blocked-bridge/work_orders.json");
  orders.orders["WO-EXACT"].status = "blocked";
  orders.orders["WO-EXACT"].failure = {classification: "typed-exact-order-blocked"};
  write("production/jobs/blocked-bridge/work_orders.json", orders);
  assert.equal(terminalRepairEligibility(blockedExact, authority, {root}).eligible, false, "blocked exact DAG does not reopen through the generic wrapper");
  fs.rmSync(root, {recursive: true, force: true});
}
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
  const first = createOrResumeTargetedSourceReplenishmentRecovery({root: recoveryRoot, episode: "EP002", scope, authorityCommit: "c".repeat(40), authorityPinnedAt: "2026-08-22T00:00:00.000Z", predecessorRefs: [{kind: "s15-failure", fingerprint: "d".repeat(64)}]});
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
  const recovery = createOrResumeTargetedSourceReplenishmentRecovery({root: frontierRoot, episode: "EP002", scope});
  updateTargetedSourceReplenishmentRecovery({root: frontierRoot, recoveryId: recovery.recoveryId, patch: {
    currentPhase: "completed",
    completedWork: {sourceQueries: [], candidatePersistence: [{gapId: "gap-a", candidateId: "pexels:new-a"}, {gapId: "gap-b", candidateId: "pexels:new-b"}], artifactMaterialization: ["S12", "S13", "S14"]},
    newlyAcquiredCandidateIds: ["pexels:new-a", "pexels:new-b"],
    terminalResult: {status: "completed", resultingBatchHash: currentBatch},
  }});
  const candidateDoc = {schemaVersion: 2, episode: "EP002", batchHash: currentBatch, items: {
    "gap-a": {outcome: "selected", candidates: [{id: "pexels:new-a"}, {id: "old:a"}]},
    "gap-b": {outcome: "selected", candidates: [{id: "pexels:new-b"}, {id: "old:b"}]},
    unrelated: {outcome: "selected", candidates: [{id: "pexels:unrelated"}]},
  }};
  fs.mkdirSync(path.join(frontierRoot, "assets/history/_review"), {recursive: true});
  fs.writeFileSync(path.join(frontierRoot, "assets/history/_review/candidates.json"), JSON.stringify(candidateDoc));
  fs.writeFileSync(path.join(frontierRoot, "assets/history/_review/typed_frontier_review.json"), JSON.stringify({schemaVersion: 1, mode: "frontier", episode: "EP002", batchHash: originBatch, names: ["unrelated"], reviewScope: "targeted-source-replenishment"}));
  const rebound = reconcileTargetedSourceReviewFrontier({root: frontierRoot, episode: "EP002", requestedAt: "2026-08-22T09:00:00.000Z"});
  assert.equal(rebound.active, true, "completed targeted recovery rebinds the exact frontier");
  assert.equal(rebound.batchHash, currentBatch, "frontier marker binds to the current projected candidate batch");
  assert.deepEqual(rebound.names, names, "frontier marker retains only the recovered gap names");
  assert.deepEqual(readAt(frontierRoot, "assets/history/_review/typed_frontier_review.json").candidateIdsByName, {"gap-a": ["pexels:new-a"], "gap-b": ["pexels:new-b"]}, "frontier marker carries exact new candidate IDs");
  assert.deepEqual(readAt(frontierRoot, "assets/history/_review/frontier_expansion.json").pairs.map(pair => pair.candidateId), ["pexels:new-a", "pexels:new-b"], "frontier request carries no unrelated candidate IDs");
  const blocked = reconcileTargetedSourceReviewFrontier({root: frontierRoot, episode: "EP002", candidates: {...candidateDoc, items: {...candidateDoc.items, "gap-b": {outcome: "selected", candidates: []}}}});
  assert.equal(blocked.blocked, true, "missing recovered candidate fails closed instead of widening review");
  const continuation = targetedSourceReviewContinuationEligibility({root: frontierRoot, job: {
    episode: "EP002",
    state: {
      lastProgressStage: "S14",
      terminalRecovery: {reason: "bounded S15 targeted source replenishment", authorityCommit: "old-authority"},
      terminalRecoveryProgress: {targetedSourceReplenishment: true, completedAt: "2026-08-22T08:35:56.116Z"},
      qualityGapRecovery: {typedRecovery: {status: "exhausted"}},
    },
  }, failure: {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", gapTaxonomy: {reviewNotCompleted: 0, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}}});
  assert.deepEqual(continuation.names, names, "completed source recovery exposes only the exact new-candidate review continuation");
  fs.writeFileSync(path.join(frontierRoot, "assets/history/_review/shortlist_gaps.json"), JSON.stringify({episode: "EP002", batchHash: currentBatch, gaps: [{name: "unrelated", classification: "review_not_completed", reason: "no final assignment was proven for this allocation"}]}));
  const retry = targetedSourceReviewContinuationEligibility({root: frontierRoot, job: {
    episode: "EP002",
    state: {
      lastProgressStage: "S14",
      terminalRecovery: {reason: "bounded S15 targeted source review continuation", authorityCommit: "old-review-authority", recoveryContract: "s15-targeted-source-replenishment-v1"},
      qualityGapRecovery: {typedRecovery: {status: "exhausted"}, targetedSourceReplenishment: {status: "completed"}},
    },
  }, failure: {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", gapFile: "assets/history/_review/shortlist_gaps.json", gapTaxonomy: {reviewNotCompleted: 1, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}}});
  assert.deepEqual(retry.names, names, "unrelated verifier residuals do not block the exact fresh-candidate retry");
  const retryTerminal = terminalRepairEligibility({episode: "EP002", state: {status: "failed-nonretryable", lastProgressStage: "S14", failure: {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-22T09:30:00.000Z", gapTaxonomy: {reviewNotCompleted: 1, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}}, terminalRecovery: {reason: "bounded S15 targeted source review continuation", authorityCommit: "old-review-authority", recoveryContract: "s15-targeted-source-replenishment-v1"}, qualityGapRecovery: {typedRecovery: {status: "exhausted"}, targetedSourceReplenishment: {status: "completed"}}}}, {ok: true, commit: "new-review-contract", pinnedAt: Date.parse("2026-08-22T10:00:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "test-delegation", recoveryCapabilities: ["production-recovery"]}, {root: frontierRoot});
  assert.equal(retryTerminal.reason, "bounded S15 targeted source review continuation", "terminal recovery reopens only the exact fresh-candidate continuation");
  const exactMigrationFailure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: currentBatch, recordedAt: "2026-08-22T09:30:00.000Z", gapTaxonomy: {reviewNotCompleted: 2, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const exactMigrationJob = {episode: "EP002", state: {status: "failed-nonretryable", lastProgressStage: "S14", failure: exactMigrationFailure, terminalRecovery: {reason: "bounded S15 exact recovery continuation", authorityCommit: "old-exact-authority", recoveryContract: "s15-exact-recovery-continuation-v1"}, qualityGapRecovery: {typedRecovery: {status: "exhausted"}}}};
  const exactScope = exactTargetedSourceReviewContinuationEligibility({root: frontierRoot, job: exactMigrationJob, failure: exactMigrationFailure});
  assert.deepEqual(exactScope.names, names, "an exact recovery receipt migrates only the completed targeted-source frontier");
  const exactMigration = terminalRepairEligibility(exactMigrationJob, {ok: true, commit: "new-exact-authority", pinnedAt: Date.parse("2026-08-22T10:00:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "test-delegation", recoveryCapabilities: ["production-recovery"]}, {root: frontierRoot});
  assert.equal(exactMigration.reason, "bounded S15 targeted source review continuation", "sealed exact recovery transitions to the fresh targeted-source review contract");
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
  const recovery = createOrResumeTargetedSourceReplenishmentRecovery({root: durableRoot, episode: "EP002", scope, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE});
  updateTargetedSourceReplenishmentRecovery({root: durableRoot, recoveryId: recovery.recoveryId, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, patch: {
    currentPhase: "completed",
    completedWork: {sourceQueries: ["WO-1", "WO-2"], candidatePersistence: pairs, artifactMaterialization: ["S12", "S13", "S14"]},
    newlyAcquiredCandidateIds: pairs.map(row => row.candidateId),
    terminalResult: {status: "completed", resultingBatchHash: currentBatch},
  }});
  const candidateDoc = {schemaVersion: 2, episode: "EP002", batchHash: currentBatch, items: Object.fromEntries(pairs.map(row => [row.gapId, {outcome: "selected", candidates: [{id: row.candidateId}]}]))};
  fs.mkdirSync(path.join(durableRoot, "assets/history/_review"), {recursive: true});
  fs.writeFileSync(path.join(durableRoot, "assets/history/_review/candidates.json"), JSON.stringify(candidateDoc));
  const writeMarker = (overrides = {}) => fs.writeFileSync(path.join(durableRoot, "assets/history/_review/typed_frontier_review.json"), JSON.stringify({
    schemaVersion: 1, mode: "frontier", episode: "EP002", batchHash: currentBatch, names,
    candidateIdsByName: Object.fromEntries(pairs.map(row => [row.gapId, [row.candidateId]])),
    reviewScope: "targeted-source-replenishment", hydrateLedger: false, ...overrides,
  }));
  writeMarker();
  fs.writeFileSync(path.join(durableRoot, "assets/history/_review/frontier_expansion.json"), JSON.stringify({schemaVersion: 1, episode: "EP002", batchHash: currentBatch, pairs: pairs.map(row => ({name: row.gapId, candidateId: row.candidateId, reason: "targeted-source-replenishment"}))}));
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: currentBatch, gapTaxonomy: {reviewNotCompleted: 0, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const baseState = {
    lastProgressStage: "S14",
    terminalRecovery: {reason: "bounded S15 targeted source replenishment continuation", recoveryContract: "s15-targeted-source-replenishment-continuation-v1", authorityCommit: "old-authority"},
    qualityGapRecovery: {typedRecovery: {status: "exhausted"}, targetedSourceReplenishmentContinuation: {status: "completed"}},
  };
  const withoutProjection = targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP002", state: baseState}, failure});
  assert.deepEqual(withoutProjection.pairs.map(row => row.candidateId), pairs.map(row => row.candidateId), "valid durable completion selects exact review continuation without progress projection");
  const frontierMaterializedState = {...baseState, status: "failed-nonretryable", lastProgressStage: "S15", terminalRecovery: {reason: "bounded S15 targeted source replenishment", authorityCommit: "old-authority"}, qualityGapRecovery: {typedRecovery: {status: "frontier-materialized"}}};
  const frontierMaterialized = targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP002", state: frontierMaterializedState}, failure});
  assert.deepEqual(frontierMaterialized.pairs, withoutProjection.pairs, "frontier-materialized S15 state resumes the exact review continuation without source reacquisition");
  assert.equal(targetedSourceReplenishmentContinuationEligibility({root: durableRoot, job: {episode: "EP002", state: baseState}, failure}), null, "completed durable source work does not reopen source continuation");
  assert.equal(withoutProjection.requiresTransmissionAuthorization, undefined, "review continuation does not grant transmission authority");
  const authority = {ok: true, commit: "new-authority", pinnedAt: Date.parse("2026-08-22T11:00:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  const terminal = terminalRepairEligibility({episode: "EP002", state: {...baseState, status: "failed-nonretryable", failure}}, authority, {root: durableRoot});
  assert.equal(terminal.reason, "bounded S15 targeted source review continuation", "terminal repair selects review continuation without progress projection");
  const withProjection = targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP002", state: {...baseState, terminalRecoveryProgress: {targetedSourceReplenishmentContinuation: true, completedAt: "2026-08-22T10:00:00.000Z"}}}, failure});
  assert.deepEqual(withProjection.pairs, withoutProjection.pairs, "existing progress projection remains supported");
  const markerBefore = fs.readFileSync(path.join(durableRoot, "assets/history/_review/typed_frontier_review.json"), "utf8");
  const reject = (label, mutate) => {
    mutate();
    assert.equal(targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP002", state: baseState}, failure}), null, label);
    fs.writeFileSync(path.join(durableRoot, "assets/history/_review/typed_frontier_review.json"), markerBefore);
  };
  reject("incomplete candidate persistence remains ineligible", () => updateTargetedSourceReplenishmentRecovery({root: durableRoot, recoveryId: recovery.recoveryId, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, patch: {completedWork: {sourceQueries: ["WO-1"], candidatePersistence: pairs.slice(0, 1), artifactMaterialization: ["S12", "S13", "S14"]}, newlyAcquiredCandidateIds: [pairs[0].candidateId]}}));
  updateTargetedSourceReplenishmentRecovery({root: durableRoot, recoveryId: recovery.recoveryId, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, patch: {completedWork: {sourceQueries: ["WO-1", "WO-2"], candidatePersistence: pairs, artifactMaterialization: ["S12", "S13", "S14"]}, newlyAcquiredCandidateIds: pairs.map(row => row.candidateId)}});
  const validRecovery = readTargetedSourceReplenishmentRecovery(durableRoot, TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE);
  fs.writeFileSync(path.join(durableRoot, TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE), JSON.stringify({...validRecovery, episode: "EP003"}));
  assert.equal(targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP002", state: baseState}, failure}), null, "foreign durable record remains ineligible");
  fs.writeFileSync(path.join(durableRoot, TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE), JSON.stringify(validRecovery));
  writeMarker({names: ["gap-a", "foreign-gap"]});
  assert.equal(targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP002", state: baseState}, failure}), null, "frontier name mismatch remains ineligible");
  fs.writeFileSync(path.join(durableRoot, "assets/history/_review/typed_frontier_review.json"), markerBefore);
  const evidenceBefore = JSON.stringify({recovery: readTargetedSourceReplenishmentRecovery(durableRoot, TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE), candidates: readAt(durableRoot, "assets/history/_review/candidates.json"), marker: readAt(durableRoot, "assets/history/_review/typed_frontier_review.json")});
  assert.ok(targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP002", state: baseState}, failure}), "restored exact durable frontier remains eligible");
  const frontierBytes = fs.readFileSync(path.join(durableRoot, "assets/history/_review/frontier_expansion.json"), "utf8");
  fs.rmSync(path.join(durableRoot, "assets/history/_review/frontier_expansion.json"));
  assert.deepEqual(targetedSourceReviewContinuationEligibility({root: durableRoot, job: {episode: "EP002", state: baseState}, failure})?.pairs, withoutProjection.pairs, "completed recovery receipt restores a consumed exact frontier request");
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
  const recovery = createOrResumeTargetedSourceReplenishmentRecovery({root, episode: "EP002", scope, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE});
  updateTargetedSourceReplenishmentRecovery({root, recoveryId: recovery.recoveryId, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, patch: {currentPhase: "completed", completedWork: {sourceQueries: [], candidatePersistence: pairs, artifactMaterialization: ["S12", "S13", "S14"]}, newlyAcquiredCandidateIds: pairs.map(row => row.candidateId), terminalResult: {status: "completed", resultingBatchHash: currentBatch}}});
  write("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash: currentBatch, items: Object.fromEntries(names.map(name => [name, {outcome: "selected", candidates: pairs.filter(row => row.gapId === name).map(row => ({id: row.candidateId}))}]))});
  write("assets/history/_review/typed_frontier_review.json", {schemaVersion: 1, mode: "frontier", episode: "EP002", batchHash: currentBatch, names, candidateIdsByName: Object.fromEntries(names.map(name => [name, pairs.filter(row => row.gapId === name).map(row => row.candidateId)])), reviewScope: "targeted-source-replenishment", hydrateLedger: false});
  write("assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode: "EP002", batchHash: currentBatch, pairs: pairs.map(row => ({name: row.gapId, candidateId: row.candidateId, reason: "targeted-source-replenishment"}))});
  const original = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: currentBatch, recordedAt: "2026-08-22T12:00:00.000Z", gapTaxonomy: {reviewNotCompleted: 0, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const job = {episode: "EP002", state: {status: "failed-nonretryable", lastProgressStage: "S14", failure: {...original, message: "bounded targeted source replenishment continuation is no longer current", recordedAt: "2026-08-22T12:01:00.000Z"}, failureHistory: [original], terminalRecovery: {reason: "bounded S15 targeted source replenishment", authorityCommit: "old-authority", failureRecordedAt: original.recordedAt}, qualityGapRecovery: {typedRecovery: {status: "exhausted"}, targetedSourceReplenishmentContinuation: {status: "completed"}}}};
  assert.deepEqual(reconstructTargetedSourceReplenishmentFailure({job, root}), original, "continuation wrapper reconstructs the preserved typed S15 failure for the exact current batch");
  const review = targetedSourceReviewContinuationEligibility({root, job, failure: reconstructTargetedSourceReplenishmentFailure({job, root})});
  assert.equal(review?.pairs.length, 15, "exact current continuation batch exposes all fifteen named fresh candidates");
  const authority = {ok: true, commit: "new-review-authority", pinnedAt: Date.parse("2026-08-22T12:05:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "test-delegation", recoveryCapabilities: ["production-recovery"]};
  assert.equal(terminalRepairEligibility(job, authority, {root}).reason, "bounded S15 targeted source review continuation", "wrapper recovery selects bounded review continuation");
  const frontierJob = {episode: "EP002", state: {status: "failed-nonretryable", lastProgressStage: "S15", failure: {...original, message: "bounded targeted source replenishment is no longer current", recordedAt: "2026-08-22T12:01:00.000Z"}, failureHistory: [original], terminalRecovery: {stage: "S15", reason: "bounded S15 targeted source replenishment", authorityCommit: "old-authority"}, qualityGapRecovery: {typedRecovery: {status: "frontier-materialized"}}}};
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
assert.match(supervisorSource, /const continuationRecovery = !exactContinuation && \(/, "exact S15 continuation takes precedence over a completed targeted-source recovery record");
assert.match(supervisorSource, /const exactTargetedFrontier = exactContinuation\s*\? \{active: false\}/, "exact S15 continuation bypasses implicit targeted-source marker rebinding");
assert.match(supervisorSource, /recoveryProgressIsCurrent\s*=\s*terminalRecoveryProgress\.completedAt/, "terminal recovery progress is compared with the current attempt");
assert.match(supervisorSource, /consumedMaterializationS15Advanced[\s\S]*after\?\.id === "S16"/, "consumed S15 rebind is durably marked complete only after the resolver proves S16");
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
assert.match(reviewSource, /if \(!FRONTIER_ONLY\)/, "sparse frontier verdict persistence has a separate merge path");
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
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash, items: {
    [name]: {outcome: "selected", candidates: [{id: candidateId, mediaType: "image", provider: "pexels"}]},
  }});
  writeFixture("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP002", batchHash, candidateVerdicts: {}});
  writeFixture("assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode: "EP002", batchHash, pairs: [{name, candidateId}], assignmentPairs: [{name, candidateId}], semanticPairs: []});
  writeFixture("assets/history/_review/typed_frontier_review.json", {schemaVersion: 1, episode: "EP002", batchHash, mode: "frontier", names: [name], reviewScope: "typed-frontier", hydrateLedger: false});
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, recordedAt: "2026-08-22T01:00:00.000Z", gapTaxonomy: {reviewNotCompleted: 0, rawKinds: {review_failed: 190}, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const job = {episode: "EP002", state: {status: "failed-nonretryable", lastProgressStage: "S15", failure, qualityGapRecovery: {aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", batchHash, coverageIncomplete: true, typedQueues: {actionWindow: []}, typedRecovery: {status: "exhausted"}}}};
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
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash, items: {
    [name]: {outcome: "selected", mediaType: "image", candidates: [{id: candidateId, mediaType: "image"}]},
  }});
  writeFixture("assets/history/_review/shortlist.json", {schemaVersion: 1, episode: "EP002", batchHash, items: {[name]: [candidateId]}});
  writeFixture("assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP002", batchHash: "e".repeat(64), gaps: [{name, classification: "review_failed", reason: `no current ledger verdict for ${candidateId}`}]});
  writeFixture("assets/history/_review/targeted_source_refresh.json", {schemaVersion: 1, episode: "EP002", requestBatchHash: "e".repeat(64), resultingBatchHash: batchHash, refreshState: "completed", freshNames: [], freshCandidateCount: 0, rows: [{name, provider: "pexels", priorCandidateIds: [candidateId]}]});
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "bounded targeted source refresh produced no new canonical candidates", batchHash, gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-22T02:00:00.000Z", engineContract: {commit: "prior-source-refresh"}, gapTaxonomy: {videoActionWindowMissing: 0, providerDeferred: 0}};
  const job = {episode: "EP002", state: {status: "failed-nonretryable", lastProgressStage: "S14", failure, terminalRecovery: {reason: "bounded S15 targeted source refresh"}, qualityGapRecovery: {aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", coverageIncomplete: true, batchHash, targetedSourceRefresh: {status: "completed-no-new-candidates", resultingBatchHash: batchHash, names: [name], freshCandidateCount: 0}, typedRecovery: {status: "source-refresh-exhausted"}}}};
  const frontier = targetedSourceRefreshLedgerMissEligibility({root: fixtureRoot, job, failure});
  assert.deepEqual(frontier?.pairs, [{name, candidateId, reason: "typed-semantic-ledger-miss"}], "no-new source refresh preserves only the exact unadmitted ledger-miss candidate");
  const authority = {ok: true, commit: "new-source-refresh-ledger-contract", pinnedAt: Date.parse("2026-08-22T02:05:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  assert.equal(terminalRepairEligibility(job, authority, {root: fixtureRoot}).reason, "bounded S15 targeted source-refresh ledger-miss continuation", "a newer recovery contract reopens only the no-new source-refresh ledger frontier");
  writeFixture("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP002", batchHash, candidateVerdicts: {[name]: [{id: candidateId, selection: {status: "PASS"}}]}});
  assert.equal(targetedSourceRefreshLedgerMissEligibility({root: fixtureRoot, job, failure}), null, "an admitted verdict closes the source-refresh ledger-miss continuation");
  writeFixture("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP002", batchHash, candidateVerdicts: {}});
  writeFixture("assets/history/_review/typed_review_gap_recovery.json", {schemaVersion: 1, episode: "EP002", batchHash: "e".repeat(64), queues: {semantic: [{name, candidateId}]}});
  const manifestRepairFailure = {...failure, message: "typed review-gap recovery manifest is missing or not current"};
  const manifestRepairJob = {...job, state: {...job.state, failure: manifestRepairFailure, terminalRecovery: {reason: "bounded S15 targeted source-refresh ledger-miss continuation", authorityCommit: "older-contract"}}};
  assert.deepEqual(targetedSourceRefreshLedgerMissEligibility({root: fixtureRoot, job: manifestRepairJob, failure: manifestRepairFailure})?.pairs, [{name, candidateId, reason: "typed-semantic-ledger-miss"}], "stale recovery manifest may be rebuilt for the exact current-batch ledger miss");
  assert.equal(terminalRepairEligibility(manifestRepairJob, authority, {root: fixtureRoot}).reason, "bounded S15 targeted source-refresh ledger-miss continuation", "manifest repair remains bounded to the current source-refresh ledger frontier");
  writeFixture("assets/history/_review/typed_review_gap_recovery.json", {schemaVersion: 1, episode: "EP002", batchHash, queues: {semantic: [{name, candidateId}]}});
  assert.equal(targetedSourceRefreshLedgerMissEligibility({root: fixtureRoot, job: manifestRepairJob, failure: manifestRepairFailure}), null, "a current recovery manifest cannot be rebuilt repeatedly under the same state");
  fs.rmSync(fixtureRoot, {recursive: true, force: true});
}
{
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "source-refresh-ledger-hydration-reconciliation-"));
  const batchHash = "8".repeat(64), names = ["beat-one", "beat-two", "beat-three"], candidateIds = ["pexels:one", "pexels:two", "pexels:three"];
  const writeFixture = (relative, value) => { const file = path.join(fixtureRoot, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 2)); };
  const items = Object.fromEntries(names.map((name, index) => [name, {outcome: "selected", mediaType: "image", candidates: [{id: candidateIds[index], mediaType: "image"}]}]));
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash, items});
  writeFixture("assets/history/_review/shortlist.json", {schemaVersion: 1, episode: "EP002", batchHash, items: Object.fromEntries(names.map((name, index) => [name, [candidateIds[index]]]))});
  writeFixture("assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode: "EP002", batchHash, pairs: [{name: names[0], candidateId: candidateIds[0]}], semanticPairs: [{name: names[0], candidateId: candidateIds[0]}], assignmentPairs: []});
  writeFixture("assets/history/_review/targeted_source_refresh.json", {schemaVersion: 1, episode: "EP002", requestBatchHash: "7".repeat(64), resultingBatchHash: batchHash, refreshState: "completed", freshNames: [], freshCandidateCount: 0});
  writeFixture("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP002", batchHash, candidateVerdicts: {[names[0]]: [{id: candidateIds[0]}]}});
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: "7".repeat(64), recordedAt: "2026-08-22T02:20:00.000Z", gapTaxonomy: {reviewNotCompleted: 0, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0, rawKinds: {review_failed: 190}}};
  const job = {episode: "EP002", state: {status: "failed-nonretryable", lastProgressStage: "S14", failure, terminalRecovery: {reason: "bounded S15 targeted source-refresh ledger-miss continuation"}, qualityGapRecovery: {aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", batchHash, targetedSourceRefresh: {status: "completed-no-new-candidates", resultingBatchHash: batchHash, freshCandidateCount: 0}, typedRecovery: {status: "exhausted", ledgerHydrationReconciliationAttempts: 0}, transportDeferred: null}}};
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
  writeFixture("assets/history/_review/typed_frontier_review.json", {schemaVersion: 1, mode: "frontier", episode: "EP002", batchHash, names: [...names], reviewScope: "typed-frontier", hydrateLedger: true});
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
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash, items: {
    [name]: {outcome: "selected", mediaType: "image", candidates: [{id: candidateId, mediaType: "image"}]},
    unrelated: {outcome: "selected", mediaType: "image", candidates: [{id: "other:1", mediaType: "image"}]},
  }});
  writeFixture("assets/history/_review/shortlist.json", {schemaVersion: 1, episode: "EP002", batchHash, items: {[name]: [candidateId], unrelated: ["other:1"]}});
  writeFixture("assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP002", batchHash: "2".repeat(64), gaps: [
    {name, classification: "review_failed", reason: `no current ledger verdict for ${candidateId}`},
  ]});
  writeFixture("assets/history/_review/targeted_source_refresh.json", {schemaVersion: 1, episode: "EP002", requestBatchHash: "2".repeat(64), resultingBatchHash: batchHash, refreshState: "completed", freshNames: [], freshCandidateCount: 0, rows: [{name, priorCandidateIds: [candidateId]}]});
  writeFixture("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP002", batchHash, candidateVerdicts: {}});
  writeFixture("assets/history/_review/typed_frontier_review.json", {schemaVersion: 1, mode: "frontier", episode: "EP002", batchHash, names: [name, "unrelated"], reviewScope: "ledger-miss-only", hydrateLedger: false});
  writeFixture("assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode: "EP002", batchHash, pairs: [{name, candidateId}, {name: "unrelated", candidateId: "other:1"}], semanticPairs: [{name, candidateId}, {name: "unrelated", candidateId: "other:1"}], assignmentPairs: []});
  const job = {episode: "EP002", state: {lastProgressStage: "S15", terminalRecovery: {reason: "bounded S15 targeted source-refresh ledger-miss continuation"}, qualityGapRecovery: {gapFile: "assets/history/_review/shortlist_gaps.json", targetedSourceRefresh: {status: "completed-no-new-candidates", resultingBatchHash: batchHash, names: [name], freshCandidateCount: 0}, typedRecovery: {status: "frontier-materialized"}}}};
  const narrowed = currentTargetedSourceRefreshLedgerMissScope({root: fixtureRoot, job});
  assert.deepEqual(narrowed?.pairs, [{name, candidateId, reason: "typed-semantic-ledger-miss"}], "materialized ledger-miss scope keeps only the exact current source-refresh pair");
  assert.equal(narrowed?.previousPairCount, 2, "scope correction records the stale broad frontier size");
  fs.rmSync(fixtureRoot, {recursive: true, force: true});
}
{
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "autopilot-checkpoint-phase-handoff-"));
  const batchHash = "c".repeat(64);
  fs.mkdirSync(path.join(fixtureRoot, "assets", "history", "_review"), {recursive: true});
  fs.writeFileSync(path.join(fixtureRoot, "assets", "history", "_review", "candidates.json"), JSON.stringify({episode: "EP002", batchHash, items: {}}));
  const failure = {classification: "review-resourcing-exhausted", stage: "S15", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapTaxonomy: {reviewNotCompleted: 189, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const job = {episode: "EP002", state: {status: "failed-nonretryable", failure, lastProgressStage: "S14", qualityGapRecovery: {batchHash, aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", gapFile: "assets/history/_review/shortlist_gaps.json", typedRecovery: {status: "exhausted", repairAttempts: 1, frontierOnlyAttempts: 1, ledgerHydrationAttempts: 1, checkpointRebuildAttempts: 1, checkpointMarkerAttempts: 0, checkpointMarkerReplayAttempts: 0, assignmentActionAttempts: 1, actionWindowAttempts: 1}}}};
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
assert.match(supervisorSource, /terminalRecovery\?\.reason === S15_EXACT_CONTINUATION_REASON/, "exact S15 continuation rebinds the derived cursor to the canonical S15 boundary");
assert.match(supervisorSource, /activatedExactContinuationReviewFailureEligibility/, "an activated exact continuation failure is projected before generic S15 retry eligibility");
assert.match(supervisorSource, /terminalRecoveryProgress: eligibility\.activatedExactResume \? \(job\.state\?\.terminalRecoveryProgress \|\| null\) : null/, "activated exact review failure preserves its current manifest progress across restart");
assert.match(supervisorSource, /args = args\.filter\(value => value !== "--all"\);\s*if \(!args\.includes\("--frontier"\)\) args\.push\("--frontier"\);/, "activated exact continuation strips broad review and forces the sealed frontier");
assert.match(supervisorSource, /marker\.batchHash === currentCandidates\.batchHash/, "legacy interrupted marker migration is bound to the live candidate batch");
assert.match(supervisorSource, /job\.state\?\.lastProgressStage === "S14"/, "legacy interrupted marker migration is bound to the S14 boundary");
assert.match(supervisorSource, /actionWindowPoolMaterializationAttempts/, "existing-pool action recovery has its own bounded counter");
assert.match(supervisorSource, /legacyS15FailureProvenanceEligibility/, "legacy S15 recovery has a dedicated provenance eligibility proof");
assert.match(supervisorSource, /legacyProvenance: eligibility\.legacyProvenance \|\| null/, "legacy S15 recovery writes a new receipt without mutating the historical failure");
assert.match(fs.readFileSync(path.join(process.cwd(), "build", "tools", "fetch_history_media.mjs"), "utf8"), /ACTION WINDOW RECOVERY: materializing/, "S14 consumes only the exact current-batch action recovery pairs");
assert.equal(classifyPackageFailure({status: 76}, {packageScript: "media:review:llm"}), "transmission-authorization-required", "missing media transmission authority is a distinct package failure");
assert.equal(packageFailure({status: 76}, "media:review:llm", {packageScript: "media:review:llm"})?.transmissionAuthorizationRequired, true, "authorization-required review failure remains typed through the package boundary");
assert.equal(statusForFailure("transmission-authorization-required"), "blocked-infrastructure", "missing transmission authority blocks infrastructure without becoming a provider cooldown or semantic miss");
assert.match(supervisorSource, /Transmission authorization is a scoped permission boundary/, "authorization failure is handled before typed frontier exhaustion");
assert.match(supervisorSource, /bounded S15 action-window transmission recovery/, "authorization-gated action recovery has an explicit bounded route");
assert.match(supervisorSource, /bounded S15 action-window admissibility repair/, "native action-window schema repair has an explicit bounded route");
assert.match(supervisorSource, /targetedSourceRefreshEligibility/, "current-batch source replenishment has a typed eligibility boundary");
assert.match(supervisorSource, /bounded S15 targeted source refresh/, "targeted source replenishment is distinct from generic S15 replay");
assert.match(supervisorSource, /bounded S15 targeted source replenishment/, "consumed source coverage gets a distinct one-shot replenishment contract");
assert.match(supervisorSource, /let exactTargetedFrontierActive = false/, "exact targeted frontier state survives through the post-review boundary");
assert.match(supervisorSource, /targetedSourceFrontierActive: exactTargetedFrontierActive/, "exact targeted frontier state is carried across the workflow boundary");
assert.match(supervisorSource, /const boundedTargetedFrontierConsumed = typedFrontierConsumed \|\| exactMaterializationFollowupConsumed \|\| result\?\.targetedSourceFrontierActive === true/, "exact targeted or materialization follow-up frontier failure cannot fall through to generic S12-S14 widening");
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
  writeFixture("assets/history/_review/candidates.json", {episode:"EP002", batchHash, items:{[name]: {
    mediaType:"image", expectedProviders:["pexels", "pixabay"], mustShow:["grocery package context"], visualIntent:"Show a grocery package context image", intendedUse:"A truthful grocery context image", narrativeContext:"The narrator explains the package context.",
    candidates:[{id:"old-candidate", provider:"pexels", downloadUrl:"https://example.invalid/old.jpg", recordUrl:"https://example.invalid/old"}],
  }}});
  writeFixture("assets/history/_review/shortlist_gaps.json", {episode:"EP002", batchHash, gaps:[{name, kind:"semantic_exhausted", reason:"different source media is required"}]});
  writeFixture("build/config/provider_registry.json", {providers:[{id:"pexels", enabled:true, capabilities:["image"]}, {id:"pixabay", enabled:true, capabilities:["image"]}]});
  const failure = {stage:"S15", classification:"review-resourcing-exhausted", message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapFile:"assets/history/_review/shortlist_gaps.json", gapTaxonomy:{videoActionWindowMissing:0, reviewNotCompleted:0}};
  const fixtureJob = {episode:"EP002", state:{lastProgressStage:"S14", qualityGapRecovery:{batchHash, aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED", coverageIncomplete:true, coverageRecovery:{attempts:1,maxAttempts:1,gaps:[name]}, gaps:[{name, classification:{kind:"provider-coverage-incomplete"}}], typedRecovery:{status:"exhausted", sourceRefreshAttempts:0}}}};
  const eligible = targetedSourceRefreshEligibility({root:fixtureRoot, job:fixtureJob, failure});
  assert.equal(eligible?.names?.length, 1, "targeted source refresh selects only the exact current-batch gap");
  assert.equal(eligible?.rows?.length, 2, "targeted source refresh creates bounded work for the eligible provider lanes");
  assert(eligible.rows.every(row => row.queryRole === "targeted-source-refresh" && row.queryPass === 4 && row.priorCandidateIds.includes("old-candidate")), "targeted source rows retain prior candidate identity and a distinct role");
  assert.equal(targetedSourceRefreshEligibility({root:fixtureRoot, job:{...fixtureJob,state:{...fixtureJob.state,qualityGapRecovery:{...fixtureJob.state.qualityGapRecovery,typedRecovery:{status:"exhausted",sourceRefreshAttempts:1}}}}, failure}), null, "targeted source refresh is one-shot");
  assert.equal(targetedSourceRefreshEligibility({root:fixtureRoot, job:fixtureJob, failure:{...failure,batchHash:"c".repeat(64)}}), null, "targeted source refresh refuses a foreign batch");
  const mergedShortlist=mergeTargetedSourceRefreshShortlist({shortlist:{episode:"EP002",batchHash,items:{gap:["old:accepted"]},reasoning:{preserved:true}},episode:"EP002",batchHash,freshByName:{gap:[{id:"new:fresh-1"},{id:"new:fresh-2"}]}});
  assert.deepEqual(mergedShortlist.items.gap,["old:accepted","new:fresh-1","new:fresh-2"],"targeted shortlist extension preserves accepted ids and appends only fresh ids");
  assert.equal(mergeTargetedSourceRefreshShortlist({shortlist:{episode:"EP002",batchHash:"foreign",items:{}},episode:"EP002",batchHash,freshByName:{gap:[{id:"new"}]} }),null,"targeted shortlist extension refuses a foreign batch");
  writeFixture("assets/history/_review/candidates.json", {episode:"EP002", batchHash, items:{[name]: {
    mediaType:"image", expectedProviders:["pexels", "pixabay"], candidates:[{id:"old-candidate", provider:"pexels"},{id:"fresh-candidate", provider:"pexels"}],
  }}});
  writeFixture("assets/history/_review/targeted_source_refresh.json", {schemaVersion:1,episode:"EP002",requestBatchHash:"a".repeat(64),refreshState:"completed",resultingBatchHash:batchHash,freshNames:[name],freshCandidateCount:1,rows:[{name,provider:"pexels",priorCandidateIds:["old-candidate"]}]});
  writeFixture("assets/history/_review/frontier_expansion.json", {episode:"EP002",batchHash,pairs:[{name,candidateId:"fresh-candidate"}]});
  const followup=targetedSourceRefreshFollowupEligibility({root:fixtureRoot,job:{...fixtureJob,state:{...fixtureJob.state,terminalRecoveryProgress:null,qualityGapRecovery:{...fixtureJob.state.qualityGapRecovery,targetedSourceRefresh:{status:"completed",resultingBatchHash:batchHash,freshNames:[name],freshCandidateCount:1}}}},failure:{...failure,message:"targeted source-refresh artifact follow-up failed"}});
  assert.deepEqual(followup?.pairs,[{name,candidateId:"fresh-candidate"}],"targeted refresh follow-up consumes only fresh current-batch pairs");
  const foreignName = "other-allocation";
  writeFixture("assets/history/_review/candidates.json", {episode:"EP002", batchHash, items:{
    [name]: {mediaType:"image", candidates:[{id:"old-candidate", provider:"pexels"}]},
    [foreignName]: {mediaType:"image", candidates:[{id:"shared-provider-id", provider:"pexels", queryRole:"foreign-allocation"}]},
  }});
  writeFixture("assets/history/_review/targeted_source_refresh.json", {schemaVersion:1,episode:"EP002",requestBatchHash:"a".repeat(64),refreshState:"completed",resultingBatchHash:batchHash,freshNames:[name],freshCandidateCount:1,rows:[{name,provider:"pexels",priorCandidateIds:["old-candidate"]}]});
  writeFixture("assets/history/_review/frontier_expansion.json", {episode:"EP002",batchHash,pairs:[{name,candidateId:"shared-provider-id"}]});
  const crossAllocationBleed=targetedSourceRefreshFollowupEligibility({root:fixtureRoot,job:{...fixtureJob,state:{...fixtureJob.state,terminalRecoveryProgress:null,qualityGapRecovery:{...fixtureJob.state.qualityGapRecovery,targetedSourceRefresh:{status:"completed",resultingBatchHash:batchHash,freshNames:[name],freshCandidateCount:1}}}},failure:{...failure,message:"targeted source-refresh artifact follow-up failed"}});
  assert.equal(crossAllocationBleed,null,"targeted refresh follow-up must not authorize a candidate id that exists only under another allocation");
  const sameIdByAllocation=resolveTargetedSourceRefreshPairCandidates({
    candidateItems:{
      [name]:{candidates:[{id:"shared-provider-id",queryRole:"requested-allocation"}]},
      [foreignName]:{candidates:[{id:"shared-provider-id",queryRole:"foreign-allocation"}]},
    },
    pairs:[{name,candidateId:"shared-provider-id"}],
  });
  assert.equal(sameIdByAllocation?.get(`${name}\u0000shared-provider-id`)?.queryRole,"requested-allocation","same provider id in two beat pools resolves by allocation+candidate, never global id");
  const fixtureDuplicate=resolveTargetedSourceRefreshPairCandidates({
    candidateItems:{[name]:{candidates:[
      {id:"fixture-local:shelf-wide",localPreview:null,queryRole:"unmaterialized-alias"},
      {id:"fixture-local:shelf-wide",localPreview:"assets/history/_review/strips/shelf-wide.jpg",queryRole:"materialized-alias"},
    ]}},
    pairs:[{name,candidateId:"fixture-local:shelf-wide"}],
    hasArtifact:candidate=>Boolean(candidate?.localPreview),
  });
  assert.equal(fixtureDuplicate?.get(`${name}\u0000fixture-local:shelf-wide`)?.queryRole,"materialized-alias","same-allocation fixture duplicates preserve the existing artifact-bearing preference");
  writeFixture("assets/history/_review/candidates.json", {episode:"EP002", batchHash, items:{[name]: {mediaType:"image", expectedProviders:["pexels", "pixabay"], candidates:[{id:"old-candidate", provider:"pexels"},{id:"fresh-candidate", provider:"pexels"}]}}});
  writeFixture("assets/history/_review/targeted_source_refresh.json", {schemaVersion:1,episode:"EP002",requestBatchHash:"a".repeat(64),refreshState:"completed",resultingBatchHash:batchHash,freshNames:[name],freshCandidateCount:1,rows:[{name,provider:"pexels",priorCandidateIds:["old-candidate"]}]});
  writeFixture("assets/history/_review/frontier_expansion.json", {episode:"EP002",batchHash,pairs:[{name,candidateId:"fresh-candidate"}]});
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
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash, items});
  writeFixture("assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP002", batchHash, gaps: [
    {name: "assignment-one", classification: "review_not_completed", reason: "no final assignment was proven for this allocation"},
    {name: "semantic-two", classification: "review_not_completed", reason: "different media is required for this allocation"},
    {name: "action-three", classification: "video_action_window_missing", reason: "model reported an unusable actionVisibleFrom/actionVisibleUntil window"},
  ]});
  writeFixture("build/config/provider_registry.json", {providers: [{id: "pexels", enabled: true, capabilities: ["image"]}, {id: "pixabay", enabled: true, capabilities: ["image"]}]});
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-22T03:00:00.000Z", engineContract: {commit: "prior-source-engine"}, gapTaxonomy: {videoActionWindowMissing: 1, providerDeferred: 0, reviewNotCompleted: 2}};
  const job = {episode: "EP002", state: {status: "failed-nonretryable", lastProgressStage: "S14", failure, qualityGapRecovery: {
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
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash: reboundBatch, generatedAt: "2026-08-22T03:19:00.000Z", items});
  writeFixture("assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP002", batchHash: reboundBatch, gaps: [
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
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash, items});
  writeFixture("assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP002", batchHash, gaps: names.map(name => ({name, classification: "semantic_exhausted", reason: `no candidate for ${name} cleared the semantic floors -- this beat needs different media`}))});
  writeFixture("build/config/provider_registry.json", {providers: [{id: "pexels", enabled: true, capabilities: ["image"]}, {id: "pixabay", enabled: true, capabilities: ["image"]}]});
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-22T04:00:00.000Z", engineContract: {commit: "old-review-engine"}, gapTaxonomy: {videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0, reviewNotCompleted: 0}};
  const job = {episode: "EP002", state: {status: "failed-nonretryable", lastProgressStage: "S14", failure, terminalRecovery: {reason: "bounded S15 targeted source review continuation", authorityCommit: "old-review-engine", recoveryContract: "s15-targeted-source-replenishment-v1"}, qualityGapRecovery: {aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", batchHash, coverageIncomplete: true, coverageRecovery: {attempts: 1, maxAttempts: 1, gaps: names}, targetedSourceRefresh: {status: "completed-no-new-candidates", names, freshCandidateCount: 0}, targetedSourceReplenishment: {status: "completed", names, freshCandidateCount: 3}, gaps: names.map(name => ({name, classification: {kind: "provider-coverage-incomplete"}})), typedRecovery: {status: "exhausted"}}}};
  const scope = targetedSourceReplenishmentContinuationEligibility({root: fixtureRoot, job, failure});
  assert.deepEqual(scope?.names, names, "continuation reopens only the six current source-coverage gaps");
  assert.equal(scope?.rows.length, names.length * 2, "continuation creates two bounded source lanes per exact gap");
  assert(scope.rows.every(row => row.queryRole === "targeted-source-replenishment-continuation" && row.queryPass === 4 && row.priorCandidateIds.length === 1), "continuation rows preserve candidate identity and use a distinct query role");
  assert.equal(scope?.requiresTransmissionAuthorization, false, "source continuation does not grant media transmission");
  const authority = {ok: true, commit: "new-source-continuation-engine", pinnedAt: Date.parse("2026-08-22T04:05:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"]};
  assert.equal(terminalRepairEligibility(job, authority, {root: fixtureRoot}).reason, "bounded S15 targeted source replenishment continuation", "continuation requires a distinct committed recovery contract");
  const record = createOrResumeTargetedSourceReplenishmentRecovery({root: fixtureRoot, episode: "EP002", scope, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, authorityCommit: authority.commit, authorityPinnedAt: new Date(authority.pinnedAt).toISOString()});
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
  writeFixture("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash, items});
  writeFixture("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP002", batchHash, candidateVerdicts: {}});
  writeFixture("assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP002", batchHash, gaps: names.map(name => ({name, classification: "semantic_exhausted", reason: "different source media is required"}))});
  writeFixture("build/config/provider_registry.json", {providers: [{id: "pexels", enabled: true, capabilities: ["image"]}, {id: "pixabay", enabled: true, capabilities: ["image"]}]});
  writeFixture("assets/history/_review/typed_frontier_review.json", {schemaVersion: 1, mode: "frontier", episode: "EP002", batchHash, names, candidateIdsByName, reviewScope: "targeted-source-replenishment", hydrateLedger: false});
  writeFixture("assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode: "EP002", batchHash, pairs: names.flatMap(name => candidateIdsByName[name].map(candidateId => ({name, candidateId, reason: "targeted-source-replenishment"}))) });
  const scope = {
    batchHash, fingerprint: "8".repeat(64), names, attempt: 1, maxAttempts: 1,
    recoveryContract: "s15-targeted-source-replenishment-continuation-v1",
    rows: names.flatMap(name => ["pexels", "pixabay"].map(provider => ({name, provider, query: `${name} current source`, queryPass: 4, queryRole: "targeted-source-replenishment-continuation", queryHash: crypto.createHash("sha256").update(`${name}:${provider}`).digest("hex"), priorCandidateIds: [`${name}:old`]}))),
  };
  const recovery = createOrResumeTargetedSourceReplenishmentRecovery({root: fixtureRoot, episode: "EP002", scope, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE});
  updateTargetedSourceReplenishmentRecovery({root: fixtureRoot, recoveryId: recovery.recoveryId, recoveryFile: TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, patch: {
    currentPhase: "completed",
    completedWork: {sourceQueries: [], candidatePersistence: names.flatMap(name => candidateIdsByName[name].map(candidateId => ({gapId: name, candidateId}))), artifactMaterialization: ["S12", "S13", "S14"]},
    newlyAcquiredCandidateIds: names.flatMap(name => candidateIdsByName[name]),
    terminalResult: {status: "completed", resultingBatchHash: batchHash, freshNames: names, freshCandidateCount: 15},
  }});
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-22T05:00:00.000Z", engineContract: {commit: "prior-review-engine"}, gapTaxonomy: {reviewNotCompleted: 0, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const job = {episode: "EP002", state: {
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
  write("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash: currentBatch, items: Object.fromEntries([...initialNames, ...continuationNames].map(name => [name, {outcome: "selected", candidates: allPairs.filter(row => row.gapId === name).map(row => ({id: row.candidateId}))}]))});
  const createCompleted = (recoveryFile, originBatch, fingerprint, names, pairs, resultingBatchHash) => {
    const scope = {batchHash: originBatch, fingerprint, names, attempt: 1, maxAttempts: 1, recoveryContract: recoveryFile === TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE ? "s15-targeted-source-replenishment-continuation-v1" : "s15-targeted-source-replenishment-v1", rows: names.map(name => ({name, provider: "pexels", query: `${name} exact source`, queryPass: 4, queryRole: "targeted-source-replenishment", queryHash: crypto.createHash("sha256").update(`${fingerprint}:${name}`).digest("hex")}))};
    const recovery = createOrResumeTargetedSourceReplenishmentRecovery({root, episode: "EP002", scope, recoveryFile});
    return updateTargetedSourceReplenishmentRecovery({root, recoveryId: recovery.recoveryId, recoveryFile, patch: {currentPhase: "completed", completedWork: {sourceQueries: [], candidatePersistence: pairs, artifactMaterialization: ["S12", "S13", "S14"]}, newlyAcquiredCandidateIds: pairs.map(row => row.candidateId), terminalResult: {status: "completed", resultingBatchHash, freshNames: names, freshCandidateCount: pairs.length}}});
  };
  const initial = createCompleted(TARGETED_SOURCE_REPLENISHMENT_RECOVERY_FILE, initialOriginBatch, "1".repeat(64), initialNames, initialPairs, initialOriginBatch);
  const continuation = createCompleted(TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, continuationOriginBatch, "2".repeat(64), continuationNames, continuationPairs, currentBatch);
  const marker = {schemaVersion: 1, mode: "frontier", episode: "EP002", batchHash: currentBatch, names: initialNames, candidateIdsByName: Object.fromEntries(initialNames.map(name => [name, initialPairs.filter(row => row.gapId === name).map(row => row.candidateId)])), reviewScope: "targeted-source-replenishment", hydrateLedger: false};
  const frontier = {schemaVersion: 1, episode: "EP002", batchHash: currentBatch, pairs: initialPairs.map(row => ({name: row.gapId, candidateId: row.candidateId, reason: "targeted-source-replenishment"}))};
  write("assets/history/_review/typed_frontier_review.json", marker);
  write("assets/history/_review/frontier_expansion.json", frontier);
  const operation = resolveActiveTargetedSourceReviewOperation({root, episode: "EP002", currentBatchHash: currentBatch});
  assert.equal(operation?.recoveryId, initial.recoveryId, "exact fifteen-candidate initial receipt wins over a foreign continuation receipt");
  assert.equal(operation?.recoveryFile, TARGETED_SOURCE_REPLENISHMENT_RECOVERY_FILE, "resolver selects the receipt whose persisted pairs match the active frontier");
  assert.equal(operation?.relation, "frontier-rebound", "older receipt is accepted only as an exact current-frontier rebound");
  const typedJob = {jobId: "typed-frontier-job", episode: "EP002", state: {status: "failed-nonretryable", lastProgressStage: "S15", terminalRecovery: {reason: "bounded S15 targeted source replenishment"}, qualityGapRecovery: {typedRecovery: {status: "frontier-materialized", assignmentMaterialization: {requested: 15, preservedCurrentFrontierPairs: 15, readyPairs: initialPairs.map(row => ({name: row.gapId, candidateId: row.candidateId}))}}}}};
  write("production/jobs/typed-frontier-job/job.json", typedJob);
  const typedMarker = {...marker, reviewScope: "typed-frontier"}; delete typedMarker.candidateIdsByName;
  write("assets/history/_review/typed_frontier_review.json", typedMarker);
  fs.rmSync(path.join(root, "assets/history/_review/frontier_expansion.json"), {force: true});
  const durableProjection = resolveActiveTargetedSourceReviewOperation({root, episode: "EP002", currentBatchHash: currentBatch});
  assert.equal(durableProjection?.recoveryId, initial.recoveryId, "post-materialization typed frontier resumes from durable job state after transient frontier consumption");
  write("assets/history/_review/typed_frontier_review.json", marker);
  write("assets/history/_review/frontier_expansion.json", frontier);
  const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: currentBatch, gapTaxonomy: {reviewNotCompleted: 0, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const job = {episode: "EP002", state: {lastProgressStage: "S14", terminalRecovery: {reason: "bounded S15 targeted source replenishment", authorityCommit: "old-authority"}, qualityGapRecovery: {typedRecovery: {status: "exhausted"}, targetedSourceReplenishment: {status: "completed"}, targetedSourceReplenishmentContinuation: {status: "completed"}}}};
  assert.equal(targetedSourceReviewContinuationEligibility({root, job, failure})?.recoveryId, initial.recoveryId, "review eligibility uses the same canonical active operation");
  const wrappedJob = {episode: "EP002", state: {...job.state, status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: "targeted source replenishment recovery record could not be established", recordedAt: "2026-08-22T16:00:00.000Z"}, failureHistory: [failure]}};
  assert.deepEqual(reconstructTargetedSourceReplenishmentFailure({job: wrappedJob, root}), failure, "engine wrapper reconstructs only the preserved failure for the exact active review operation");
  const staleMarker = {...marker, batchHash: "d".repeat(64)};
  write("assets/history/_review/typed_frontier_review.json", staleMarker);
  assert.equal(resolveActiveTargetedSourceReviewOperation({root, episode: "EP002", currentBatchHash: currentBatch}), null, "stale marker fails closed");
  assert.equal(targetedSourceReviewContinuationEligibility({root, job, failure}), null, "stale marker cannot trigger review continuation or broad fallback");
  write("assets/history/_review/typed_frontier_review.json", marker);
  write("assets/history/_review/frontier_expansion.json", {...frontier, pairs: continuationPairs.map(row => ({name: row.gapId, candidateId: row.candidateId}))});
  assert.equal(resolveActiveTargetedSourceReviewOperation({root, episode: "EP002", currentBatchHash: currentBatch}), null, "mismatched frontier pairs fail closed");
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
  fs.writeFileSync(candidateFile, JSON.stringify({schemaVersion: 1, episode: "EP002", batchHash, items: {}}));
  const failure = {
    stage: "S15",
    classification: "review-resourcing-exhausted",
    message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",
    batchHash,
    recordedAt: "2026-08-21T22:07:21.390Z",
    engineContract: {commit: "prior-review-frontier-engine"},
    gapTaxonomy: {reviewNotCompleted: 189, globalAssignmentConflict: 1, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0},
  };
  const job = {episode: "EP002", state: {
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
  const batchHash = "a".repeat(64), candidates = {episode:"EP002",batchHash,items:{beat_a:{outcome:"selected"},beat_b:{outcome:"selected"}}};
  const selections = {batchHash,reviewerRunId:"interrupted-review",items:{},assignmentState:{status:"UNKNOWN"},candidateVerdicts:{beat_a:[{id:"fixture:a"}]}};
  const jobState = {lastProgressStage:"S14",qualityGapRecovery:{completedStageIds:["S12","S13","S14"],completedAt:"2026-08-19T12:00:00.000Z",coverageRecovery:{attempts:1,maxAttempts:1}}};
  const journal = {history:[{runId:"interrupted-review",status:"interrupted"}]};
  const eligible = interruptedReviewReconciliationEligibility({episode:"EP002",jobState,candidates,selections,journal});
  assert.deepEqual(eligible?.names,["beat_b"],"an interrupted current-batch checkpoint activates only allocations without durable verdict rows");
  assert.equal(eligible?.reviewScope,"reconciliation-only","interrupted reconciliation is a dedicated sparse scope, not adaptive widening");
  assert.equal(interruptedReviewReconciliationEligibility({episode:"EP002",jobState,candidates,selections,journal:{history:[{runId:"interrupted-review",status:"completed"}]}}),null,"a completed reviewer cannot be reinterpreted as an interrupted reconciliation");
  assert.equal(interruptedReviewReconciliationEligibility({episode:"EP002",jobState:{...jobState,lastProgressStage:"S15"},candidates,selections,journal}),null,"a non-S14 boundary cannot authorize the interrupted reconciliation bridge");
}

const root=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-supervisor-"));
// Outcome-only candidate rebinding preserves the current pool/verdict identity and never opens
// a provider route. Any sourcing-field drift or an under-floor pool remains fail-closed.
{
  const planSha256 = "a".repeat(64), name = "fixture_shot_stock", base = {
    beatId: "fixture_shot", allocationId: "fixture-shot-primary", rung: 2, tier: "stock-api",
    lane: "visual-primary", productionClass: "contextual-proof", sourcingProfile: "contextual-default",
    timelineStartSec: 0, timelineEndSec: 3, fallbackLadder: ["owned-library", "stock-api"],
    excludedTierRationales: {}, fallbackTerminal: null, intendedUse: "A concrete grocery context visual supporting the claim.",
    narrativeContext: "At 0-3 seconds the narrator explains a concrete grocery claim for this fixture beat.",
    visualIntent: "Show a correctly attributed grocery context image with readable framing for the beat.",
    mustShow: ["grocery context visual"], mustAvoid: ["unrelated subject"], mediaType: "image",
    actionRequirement: {mode: "none", ownerLayer: "beat", reason: "image has no temporal action window"}, minWidth: null,
    youtubeQueries: [],
  };
  const candidates = Array.from({length: 4}, (_, index) => ({id: `fixture:${index}`, provider: "pixabay", providerId: String(index), mediaType: "image", recordUrl: `https://example.invalid/${index}`, previewUrl: `https://example.invalid/${index}.jpg`}));
  const record = {...base, outcome: "documented-miss", candidates, __sourcingKey: JSON.stringify({candidateRankingVersion: 7, beatId: base.beatId, allocationId: base.allocationId, rung: base.rung, tier: base.tier, lane: base.lane, productionClass: base.productionClass, mediaType: base.mediaType, timelineStartSec: base.timelineStartSec, timelineEndSec: base.timelineEndSec, mustShow: base.mustShow, mustAvoid: base.mustAvoid, narrativeContext: base.narrativeContext, visualIntent: base.visualIntent, fallbackLadder: base.fallbackLadder, outcome: "documented-miss"})};
  const plan = {schemaVersion: 3, episode: "EP002", items: [{name, ...base, outcome: "selected"}]};
  const sheet = {schemaVersion: 2, episode: "EP002", producerAgent: "fixture", producerRunId: "fixture-run", plan: "build/media_plan.json", planSha256, items: {[name]: record}};
  sheet.batchHash = computeBatchHash(sheet);
  const rebound = candidateOutcomeRebindPlan({episode: "EP002", candidates: sheet, plan, expectedPlanSha256: planSha256});
  assert.equal(rebound.eligible, true, "current-plan outcome-only mismatch is eligible for local reconciliation");
  assert.equal(rebound.changed, true, "outcome-only reconciliation produces a new immutable batch binding");
  assert.deepEqual(rebound.names, [name], "only the stale outcome record enters the bounded rebind");
  assert.equal(rebound.candidateIdentitySha256, rebound.reboundCandidateIdentitySha256, "candidate identities and evidence hashes are unchanged");
  assert.equal(rebound.candidates.items[name].outcome, "selected", "the canonical plan outcome is restored");
  const changedPlan = {...plan, items: [{...plan.items[0], mustShow: ["different sourcing requirement"]}]};
  assert.equal(candidateOutcomeRebindPlan({episode: "EP002", candidates: sheet, plan: changedPlan, expectedPlanSha256: planSha256}).eligible, false, "sourcing-field drift refuses an outcome-only rebind");
}
assert.equal(watchDelayFor({status:"progressed"},{nowMs:0}),0,"watcher chains immediately after canonical progress");
assert.equal(watchDelayFor({status:"blocked-infrastructure",nextEligibleAt:"1970-01-01T00:00:05.000Z"},{nowMs:0}),5000,"watcher honors a concrete provider eligibility time");
assert.equal(watchDelayFor({status:"blocked-infrastructure",nextProbeAt:"1970-01-01T00:10:00.000Z"},{nowMs:0}),600000,"watcher honors a concrete host-resource reprobe time");
assert.equal(watchDelayFor({status:"idle"},{nowMs:0}),15000,"idle watcher retains the bounded polling interval");
assert(!WATCH_STOP_STATUSES.includes("idle"),"watcher remains resident across an idle parked boundary");
assert(!WATCH_STOP_STATUSES.includes("blocked-infrastructure"),"watcher remains resident across a provider-blocked boundary");
{const r=fs.mkdtempSync(path.join(os.tmpdir(),"preflight-host-resource-class-"));fs.mkdirSync(path.join(r,"build"),{recursive:true});fs.writeFileSync(path.join(r,"build","preflight_result.json"),JSON.stringify({schemaVersion:2,status:"FAIL",classification:"host-resource-blocked",failedChecks:[{name:"hyperframes doctor (required checks)",detail:"Memory"}]}));assert.equal(preflightClassification(r),"host-resource-blocked","startup preserves the typed low-memory preflight classification");fs.rmSync(r,{recursive:true,force:true});}
const write=(relative,value="{}")=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value,null,2));};
write("production/SUPERVISOR_POLICY.json",{schemaVersion:1,productionMode:"codex-only",intakeRoot:"production/inbox",activeRoot:"production/jobs",completedRoot:"production/completed",retryLimit:3,noProgressLimit:2,leaseTimeoutSeconds:30,costPolicy:"build/config/llm_routing.json",reasoning:{tier:"cheap",codexModel:"fixture-cheap-model",allowHeavyEscalation:false}});
write("build/config/llm_routing.json",{ceilings:{productionCeiling:"cheap"}});write("production/EXECUTION_MAP.json",{stages:[]});
write("build/runtime/provider_rate_limit_state.json",{schemaVersion:1,observations:{
  exact:{provider:"gemini",scope:"project-model-endpoint",model:"gemma-4-31b-it",scopeIdHash:"bucket:a",eligibleAt:"2026-08-15T21:06:49.000Z"},
  shared:{provider:"gemini",scope:"project-model-endpoint",model:"gemma-4-31b-it",classification:"shared-scope-rate-limited",eligibleAt:"2026-08-15T21:08:00.000Z"},
  aggregate:{provider:"gemini",scope:"project-model-endpoint",model:"*",classification:"rate-limit-predicted",eligibleAt:"2026-08-15T21:14:00.000Z"},
},reservations:{}});
assert.equal(nextProviderEligibleAt(root,{nowMs:Date.parse("2026-08-15T21:06:46.000Z")}),"2026-08-15T21:14:00.000Z","aggregate provider cooldown outranks an earlier individual key reset");
{
  const markerPath=path.join(root,"assets/history/_review/transport_review_frontier.json");
  fs.mkdirSync(path.dirname(markerPath),{recursive:true});
  fs.writeFileSync(markerPath,JSON.stringify({schemaVersion:1,mode:"transport",episode:"EP002",batchHash:"batch-transport",deferClass:"network-transport",names:["beat_transport"],generatedAt:"2026-08-15T21:06:46.000Z"}));
  const deferEvidence=mediaReviewDeferEvidence(root,{episode:"EP002",batchHash:"batch-transport"});
  assert.equal(deferEvidence?.deferClass,"network-transport","S15 transport frontier preserves the shared network classification through the supervisor boundary");
  assert.equal(deferEvidence?.frontierSha256,crypto.createHash("sha256").update(fs.readFileSync(markerPath)).digest("hex"),"S15 defer evidence binds the exact frontier bytes that will be retried");
  assert.equal(mediaReviewDeferEvidence(root,{episode:"EP999",batchHash:"batch-transport"}),null,"foreign-episode transport evidence cannot classify another job");
  assert.equal(mediaReviewDeferEvidence(root,{episode:"EP002",batchHash:"other-batch"}),null,"stale-batch transport evidence cannot classify the current job");
  fs.rmSync(markerPath,{force:true});
}
{
  const recoveryRoot=fs.mkdtempSync(path.join(os.tmpdir(),"transport-frontier-recovery-")), now="2026-08-18T20:00:00.000Z", batchHash="a".repeat(64);
  const writeJsonAt=(relative,value)=>{const file=path.join(recoveryRoot,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value));};
  writeJsonAt("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash,items:{beat_transport:{outcome:"selected"}}});
  writeJsonAt("build/analytics/media_review_metrics.jsonl",JSON.stringify({schemaVersion:1,at:now,episode:"EP002",stageRunId:"review-run",status:"exit-75",batchHash,providerRequestAttempts:2,successfulProviderRequests:0,transportFailures:2,rateLimitedAttempts:0,failedAllocationNames:["beat_transport"]})+"\n");
  const restored=restoreMediaReviewTransportFrontier(recoveryRoot,{episode:"EP002",deferredAt:now,nowMs:Date.parse(now)+1000});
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
  put("build/episode_cursor.json",{episode:"EP002",stage:{id:"S15",status:"FAILED_RETRYABLE",nextStageId:"S16"},recovery:{lastValidCompleted:{id:"S14"},episodeEvidenceValid:true,engineGateReady:true}});
  put("build/stage_journal.json",{active:{},history:[]});
  put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash,items:{
    [assignment]:{outcome:"selected",mediaType:"image",candidates:[candidate("fixture:current"),candidate("fixture:assignment-extra")]},
    [semantic]:{outcome:"selected",mediaType:"image",candidates:[candidate("fixture:semantic"),candidate("fixture:semantic-extra")],visualIntent:"specific subject"},
    [provider]:{outcome:"selected",mediaType:"image",candidates:[candidate("fixture:provider")]},
  }});
  put("assets/history/_review/shortlist.json",{batchHash,items:{[assignment]:["fixture:current"],[semantic]:["fixture:semantic"],[provider]:["fixture:provider"]}});
  put("assets/history/_review/selections.json",{batchHash,assignmentState:{status:"INCOMPLETE",unresolved:[assignment,semantic,provider]},candidateVerdicts:{}});
  put(gapFile,{episode:"EP002",batchHash,gaps:[]});
  put("build/analytics/media_review_metrics.jsonl",JSON.stringify({schemaVersion:1,at:"2026-08-20T20:15:47.904Z",episode:"EP002",stageRunId:"mixed-review",status:"exit-1",batchHash,providerRequestAttempts:2,successfulProviderRequests:2,transportFailures:0,rateLimitedAttempts:0}));
  const job={episode:"EP002",state:{status:"repair-required",lastProgressStage:"S14",failure:{stage:"S15",classification:"blocked-recovery-evidence",message:"provider-coverage defer has no reconstructable current-batch transport frontier"},terminalRecovery:{reason:"bounded S15 provider-coverage defer",authorityCommit:"old-authority",failureFingerprint:"failure-proof"},qualityGapRecovery:{exhausted:true,coverageIncomplete:true,batchHash,gapFile,gaps:[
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
  put("build/analytics/media_review_metrics.jsonl",JSON.stringify({schemaVersion:1,at:"2026-08-20T20:15:47.904Z",episode:"EP002",stageRunId:"transport-only",status:"exit-75",batchHash,providerRequestAttempts:2,successfulProviderRequests:0,transportFailures:2,rateLimitedAttempts:0}));
  assert.equal(durableS15FrontierRecoveryEligibility({root:recoveryRoot,job,authorityCommit:"new-authority"}).eligible,false,"all-transport telemetry cannot bypass the transport frontier path");
  put("build/analytics/media_review_metrics.jsonl",JSON.stringify({schemaVersion:1,at:"2026-08-20T20:15:47.904Z",episode:"EP002",stageRunId:"mixed-review",status:"exit-1",batchHash,providerRequestAttempts:2,successfulProviderRequests:2,transportFailures:0,rateLimitedAttempts:0}));
  put("build/stage_journal.json",{active:{later:{episode:"EP002",stage:"S16",status:"running"}},history:[]});
  assert.equal(durableS15FrontierRecoveryEligibility({root:recoveryRoot,job,authorityCommit:"new-authority"}).eligible,false,"later-stage active evidence blocks frontier reconstruction");
  fs.rmSync(recoveryRoot,{recursive:true,force:true});
}
{
  const now = Date.parse("2026-08-15T21:06:46.000Z"), state = { deferredWorker: { status: "deferred-rate-limit", provider: null, nextEligibleAt: "2026-09-17T09:16:01.942Z" } };
  assert.equal(staleUnknownProviderDefer(root, state, now), false, "an active aggregate breaker preserves a long provider-less defer");
  const boundedRoot = fs.mkdtempSync(path.join(os.tmpdir(), "provider-defer-recovery-"));
  fs.mkdirSync(path.join(boundedRoot, "build/runtime"), { recursive: true });
  fs.writeFileSync(path.join(boundedRoot, "build/runtime/provider_rate_limit_state.json"), JSON.stringify({ schemaVersion: 1, observations: { qwen: { provider: "alibaba", model: "qwen3-vl-plus", eligibleAt: "2026-09-17T09:16:01.942Z" } }, reservations: {} }));
  assert.equal(staleUnknownProviderDefer(boundedRoot, state, now), true, "a provider-less date from an unrelated model is cleared when no aggregate breaker exists");
  fs.rmSync(boundedRoot, { recursive: true, force: true });
}
{
  const unrelatedRoot=fs.mkdtempSync(path.join(os.tmpdir(),"provider-fallback-"));
  const unrelatedState=path.join(unrelatedRoot,"build/runtime/provider_rate_limit_state.json");
  fs.mkdirSync(path.dirname(unrelatedState),{recursive:true});
  fs.writeFileSync(unrelatedState,JSON.stringify({schemaVersion:1,observations:{futureAlibaba:{provider:"alibaba",scope:"project-model-endpoint",model:"qwen3-vl-plus",classification:"quota-window-exhausted",eligibleAt:"2026-09-17T09:16:01.942Z"}},reservations:{}}));
  assert.equal(nextProviderEligibleAt(unrelatedRoot,{nowMs:Date.parse("2026-08-15T21:06:46.000Z")}),"2026-08-15T21:07:46.000Z","unknown-provider defer must ignore unrelated per-model cooldowns and remain bounded");
  assert.equal(nextProviderEligibleAt(unrelatedRoot,{nowMs:Date.parse("2026-08-15T21:06:46.000Z"),providerlessAttempt:3}),"2026-08-15T21:10:46.000Z","repeated providerless preflight failures back off exponentially instead of probing the full suite every minute");
  fs.rmSync(unrelatedRoot,{recursive:true,force:true});
}
{
  const recoveryRoot=fs.mkdtempSync(path.join(os.tmpdir(),"materialization-recovery-")), requestPath="assets/history/_review/frontier_expansion.json", stage={persistentSupervisor:{materializationRecovery:{stageId:"S14",requestFile:requestPath}}}, candidateId="library:fixture-source", batchHash="batch-fixture";
  const put=(relative,value)=>{const file=path.join(recoveryRoot,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value));};
  put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash,items:{beat_one:{candidates:[{id:candidateId}]}}});
  put(requestPath,{schemaVersion:1,episode:"EP002",batchHash,pairs:[{name:"beat_one",candidateId}]});
  const currentSha=crypto.createHash("sha256").update(fs.readFileSync(path.join(recoveryRoot,requestPath))).digest("hex");
  const generationOne="1".repeat(64),generationTwo="2".repeat(64);
  const initialGenerated=materializationRecoveryGenerationId({job:{episode:"EP002",jobId:"generation-proof",state:{}}});
  const widenedGenerated=materializationRecoveryGenerationId({job:{episode:"EP002",jobId:"generation-proof",state:{qualityGapRecovery:{completedAt:"2026-09-04T12:00:00.000Z",cycleCount:1,fingerprint:"a".repeat(64),completedStageIds:["S12","S13","S14"]}}}});
  assert.match(initialGenerated,/^[a-f0-9]{64}$/,"initial materialization generation is deterministic and machine-bound");
  assert.match(widenedGenerated,/^[a-f0-9]{64}$/,"completed quality-gap widening mints a deterministic next materialization generation");
  assert.notEqual(initialGenerated,widenedGenerated,"post-widening materialization cannot collide with the initial generation identity");
  assert.equal(materializationRecoveryEligibility({root:recoveryRoot,episode:"EP002",stage,beforeSha256:"old"})?.stageId,"S14","a newly written current frontier request selects only the declared S14 recovery stage");
  assert.equal(materializationRecoveryEligibility({root:recoveryRoot,episode:"EP002",stage,beforeSha256:"old",alreadyRecovered:{batchHash,attempts:1,completedAt:new Date().toISOString()}}),null,"a completed current-batch frontier bridge is one-shot and cannot create a second S15/S14 loop");
  assert.equal(materializationRecoveryEligibility({root:recoveryRoot,episode:"EP002",stage,beforeSha256:"old",generationId:generationOne,alreadyRecovered:{batchHash,attempts:1,completedAt:new Date().toISOString(),generationId:generationOne}}),null,"the same exact materialization generation remains one-shot");
  const nextGeneration=materializationRecoveryEligibility({root:recoveryRoot,episode:"EP002",stage,beforeSha256:"old",generationId:generationTwo,alreadyRecovered:{batchHash,attempts:1,completedAt:new Date().toISOString(),generationId:generationOne}});
  assert.equal(nextGeneration?.attempts,1,"a completed bounded widening generation receives its own single materialization attempt even when batch/pair identity repeats");
  assert.equal(nextGeneration?.generationId,generationTwo,"the new bounded materialization generation is explicit in the recovery receipt");
  assert.equal(materializationRecoveryEligibility({root:recoveryRoot,episode:"EP002",stage,beforeSha256:"old",generationId:generationTwo,alreadyRecovered:{...nextGeneration,completedAt:new Date().toISOString()}}),null,"the new generation cannot exceed maxAttempts=1");
  assert.equal(materializationRecoveryEligibility({root:recoveryRoot,episode:"EP002",stage,beforeSha256:currentSha}),null,"an unchanged frontier request cannot retrigger materialization after an unrelated S15 failure");
  put(requestPath,{schemaVersion:1,episode:"EP999",batchHash,pairs:[{name:"beat_one",candidateId}]});
  assert.equal(materializationRecoveryEligibility({root:recoveryRoot,episode:"EP002",stage,beforeSha256:currentSha}),null,"a foreign-episode request is inert");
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
  put("assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash, items: {
    [name]: {outcome: "selected", candidates: [{id: candidateId, mediaType: "image", localPreview: artifactRel, reviewEvidence: {batchHash, candidateId, artifactSha256: artifactSha}}]},
  }});
  put("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP002", batchHash, candidateVerdicts: {}});
  put("assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode: "EP002", batchHash, requestedAt: "2026-08-22T04:47:14.000Z", pairs: [{name, candidateId}]});
  const failure = {classification: "review-resourcing-exhausted", stage: "S15", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, recordedAt: "2026-08-22T04:47:14.900Z", engineContract: {commit: "old-engine"}, gapTaxonomy: {providerCoverageIncomplete: 0, providerDeferred: 0, reviewNotCompleted: 1}};
  const job = {episode: "EP002", state: {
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
  put("assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP002", batchHash, candidateVerdicts: {[name]: [{id: candidateId}]} });
  assert.equal(postFrontierMaterializationEligibility({root: r, job: reviewed, failure}), null, "already-reviewed frontier pairs cannot be replayed");
  fs.rmSync(r, {recursive: true, force: true});
}
// A semantic-quality gap requests one bounded S12->S13->S14 widening cycle.  Foreign, stale,
// unchanged, and already-completed batch hints are inert so a failed review cannot create a loop.
{
  const recoveryRoot=fs.mkdtempSync(path.join(os.tmpdir(),"quality-gap-recovery-")), gapPath="assets/history/_review/shortlist_gaps.json", stage={persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath}}}, batchHash="batch-quality", candidates={schemaVersion:2,episode:"EP002",batchHash,items:{beat_one:{candidates:[{id:"library:fixture-source"}]}}};
  const put=(relative,value)=>{const file=path.join(recoveryRoot,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value));};
  put("assets/history/_review/candidates.json",candidates);
  put(gapPath,{episode:"EP002",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic floor"}]});
  const currentSha=sha256File(recoveryRoot,gapPath);
  const eligible=qualityGapRecoveryEligibility({root:recoveryRoot,episode:"EP002",stage,beforeSha256:"old"});
  assert.deepEqual(eligible.stageIds,["S12","S13","S14"],"current quality gaps select the exact bounded widening route");
  assert.equal(eligible.cycleCount,1,"the first quality widening cycle records an episode-level count");
  assert.equal(eligible.gaps.length,1,"quality-gap recovery keeps only current review-quality names");
assert.equal(eligible.gapCount,1,"quality-gap recovery records the current unresolved frontier size");
assert.deepEqual(eligible.minResolvedGapsPerPass,2,"quality-gap recovery carries the minimum meaningful reduction threshold");
  put(gapPath,{episode:"EP002",batchHash:"batch-quality-next",gaps:[{name:"beat_one",source:"review-quality",reason:"semantic floor"}]});
  put("assets/history/_review/candidates.json",{...candidates,batchHash:"batch-quality-next"});
  const measured=qualityGapRecoveryEligibility({root:recoveryRoot,episode:"EP002",stage,beforeSha256:"old",alreadyRecovered:{batchHash,cycleCount:1,gapCount:1,completedStageIds:["S12","S13","S14"]}});
  assert.equal(measured.previousYield.resolved,0,"quality-gap recovery measures a zero-yield widening cycle");
  assert.equal(measured.previousYield.lowYield,true,"a zero-reduction widening cycle is low yield");
  assert.equal(measured.noYieldCycles,1,"quality-gap recovery counts no-yield cycles for bounded exhaustion reporting");
  put(gapPath,{episode:"EP002",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic floor"}]});
  put("assets/history/_review/candidates.json",candidates);
  assert.equal(qualityGapRecoveryEligibility({root:recoveryRoot,episode:"EP002",stage,beforeSha256:currentSha}),null,"unchanged quality gaps cannot retrigger a widening cycle");
  assert.equal(qualityGapRecoveryEligibility({root:recoveryRoot,episode:"EP002",stage,beforeSha256:"old",alreadyRecovered:{batchHash,completedStageIds:["S12","S13","S14"]}}),null,"a completed candidate batch receives at most one widening cycle");
  put(gapPath,{episode:"EP999",batchHash,gaps:[{name:"beat_one",source:"review-quality"}]});
  assert.equal(qualityGapRecoveryEligibility({root:recoveryRoot,episode:"EP002",stage,beforeSha256:"old"}),null,"foreign quality gaps are inert");
  put(gapPath,{episode:"EP002",batchHash:"batch-quality-next",gaps:[{name:"beat_one",source:"review-quality",reason:"still infeasible"}]});
  put("assets/history/_review/candidates.json",{...candidates,batchHash:"batch-quality-next"});
  const exhausted=qualityGapRecoveryEligibility({root:recoveryRoot,episode:"EP002",stage,beforeSha256:"old",alreadyRecovered:{batchHash:"previous-batch",cycleCount:2,completedStageIds:["S12","S13","S14"]}});
  assert.equal(exhausted.exhausted,true,"a new batch after the episode widening budget is exhausted cannot start another provider-search loop");
  assert.equal(exhausted.maxEpisodeWideningCycles,1,"fixture map defaults to a one-cycle budget when no override is declared");
  fs.rmSync(recoveryRoot,{recursive:true,force:true});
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
    {pass:1,role:"literal-subject",queries:["named subject package editorial still","named subject grocery category"]},
    {pass:2,role:"visible-action",queries:["named subject inspection photograph","consumer inspection photograph"]},
    {pass:3,role:"contextual-substitute",queries:["named subject evidence detail","category evidence editorial photograph"]},
  ];
  const incomplete={name:"coverage-gap",expectedProviders:["loc"],searchPasses:passes,providersAttempted:[],candidates:[],mediaType:"image"};
  assert.equal(classifyReviewGap({gap:{name:"coverage-gap",reason:"no candidate cleared the tolerant floor"},record:incomplete}).kind,"provider-coverage-incomplete","incomplete provider/query evidence is typed before semantic recovery");
  assert.equal(classifyReviewGap({gap:{name:"assignment-gap",reason:"oversubscribed reuse conflict"},record:{name:"assignment-gap",expectedProviders:[],providersAttempted:[],mustShow:["generic category context"]}}).kind,"assignment-or-reuse","assignment conflicts do not buy another semantic pass");
  const illustrative={name:"illustrative-gap",expectedProviders:[],providersAttempted:[],candidates:[],mediaType:"image",productionClass:"illustrative",fallbackLadder:["owned-library","generated-last"],mustShow:["generic category context"],mustAvoid:[],actionRequirement:{mode:"none"}};
  assert.deepEqual(terminalReviewGapEligibility({gap:{name:illustrative.name,reason:"semantic_exhausted",classification:"semantic_exhausted"},record:illustrative}),{eligible:true,kind:"illustrative-terminal"},"an exhausted generic image gap may use the generated-residual bridge");
  assert.equal(terminalReviewGapEligibility({gap:{name:"video-gap",reason:"semantic_exhausted",classification:"semantic_exhausted"},record:{...illustrative,name:"video-gap",mediaType:"video"}}).eligible,false,"video gaps never enter the illustrative image terminal bridge");
  assert.equal(terminalReviewGapEligibility({gap:{name:"evidence-gap",reason:"semantic_exhausted",classification:"semantic_exhausted"},record:{...illustrative,name:"evidence-gap",mustShow:["named person primary source"]}}).eligible,false,"evidence-required gaps remain fail-closed");
  assert.equal(terminalReviewGapEligibility({gap:{name:"proof-gap",reason:"semantic_exhausted",classification:"semantic_exhausted"},record:{...illustrative,name:"proof-gap",productionClass:"product-proof"}}).eligible,false,"proof-class image gaps never enter the generated-residual bridge");
  assert.equal(terminalReviewGapEligibility({gap:{name:"no-generated-rung",reason:"semantic_exhausted",classification:"semantic_exhausted"},record:{...illustrative,name:"no-generated-rung",fallbackLadder:["owned-library","stock-api"]}}).eligible,false,"without an explicit generated-last ladder the residual bridge stays closed");
}
{
  const failure={stage:"S15",classification:"review-resourcing-exhausted",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T09:17:37.272Z",gapTaxonomy:{globalAssignmentConflict:15,videoActionWindowMissing:2,providerCoverageIncomplete:0,providerDeferred:0,reviewNotCompleted:0}};
  const job={episode:"EP002",state:{status:"failed-nonretryable",lastProgressStage:"S14",failure,terminalRecovery:{reason:"bounded S15 targeted ledger-miss scope correction"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",typedRecovery:{status:"exhausted",assignmentActionAttempts:0},terminalMissRecovery:null}}};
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
  fs.writeFileSync(path.join(projectionRoot,"assets","history","_review","candidates.json"),JSON.stringify({episode:"EP002",batchHash:"interrupted-batch",items:{}}));
  const projected={...interruptedLineage,state:{...interruptedLineage.state,failure:{classification:"engine-not-ready",stage:"S15",message:"typed review-gap recovery manifest is missing or not current"},failureHistory:[{...interruptedLineage.state.failure}],terminalRecovery:{reason:"bounded S15 assignment/action residual recovery"}}};
  assert.equal(terminalRepairEligibility(projected,{...authority,commit:"projection-repair",pinnedAt:Date.parse("2026-08-19T09:19:00.000Z")},{root:projectionRoot}).reason,"bounded S15 assignment/action residual recovery","exact current-batch prior failure may recover from a stale manifest projection");
  fs.rmSync(projectionRoot,{recursive:true,force:true});
}
{
  const r=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-distinct-assignment-")),review=path.join(r,"assets","history","_review"),batchHash="distinct-assignment-batch",artifactRel="assets/history/_review/previews/binding_new.jpg",artifact=path.join(r,artifactRel);
  fs.mkdirSync(path.dirname(artifact),{recursive:true}); fs.writeFileSync(artifact,"current binding preview");
  const artifactSha256=crypto.createHash("sha256").update(fs.readFileSync(artifact)).digest("hex"),candidate={id:"binding:new",mediaType:"image",localPreview:artifactRel,relevanceScore:99,reviewEvidence:{batchHash,artifactSha256}};
  fs.writeFileSync(path.join(review,"candidates.json"),JSON.stringify({episode:"EP002",batchHash,items:{binding_beat:{mediaType:"image",candidates:[candidate]}}}));
  fs.writeFileSync(path.join(review,"shortlist.json"),JSON.stringify({episode:"EP002",batchHash,items:{binding_beat:[]}}));
  fs.writeFileSync(path.join(review,"shortlist_gaps.json"),JSON.stringify({episode:"EP002",batchHash,gaps:[{name:"binding_beat",classification:"global_assignment_conflict",reason:"no final assignment was proven for this allocation"}]}));
  fs.writeFileSync(path.join(review,"selections.json"),JSON.stringify({episode:"EP002",batchHash,candidateVerdicts:{}}));
  const failure={stage:"S15",classification:"review-resourcing-exhausted",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T11:14:57.660Z",batchHash,gapTaxonomy:{globalAssignmentConflict:8,videoActionWindowMissing:0,providerCoverageIncomplete:0,providerDeferred:0,reviewNotCompleted:0}};
  const queue={assignmentConflict:[{name:"binding_beat",reason:"no final assignment was proven",mediaType:"image"}],actionWindow:[],semantic:[]};
  const job={episode:"EP002",state:{status:"failed-nonretryable",lastProgressStage:"S14",failure,terminalRecovery:{reason:"bounded S15 action-intent correction"},qualityGapRecovery:{batchHash,aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",typedQueues:queue,typedRecovery:{status:"exhausted",assignmentActionAttempts:1,actionWindowAttempts:1},terminalMissRecovery:null}}};
  const authority={ok:true,commit:"distinct-assignment-fix",pinnedAt:Date.parse("2026-08-19T11:16:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};
  assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 distinct assignment continuation","one different current-batch unjudged binding candidate receives one sparse continuation");
  const postClaimFailure={...failure,message:"review-quality widening budget exhausted after 6/2 bounded cycle(s); 46 gap(s) remain in assets\\history\\_review\\shortlist_gaps.json",recordedAt:"2026-08-19T11:36:22.824Z",gapTaxonomy:{...failure.gapTaxonomy,providerCoverageIncomplete:17}};
  const postClaim={...job,state:{...job.state,failure:postClaimFailure,failureHistory:[failure],terminalRecoveryHistory:[{reason:"bounded S15 action-intent correction",failureRecordedAt:failure.recordedAt}],terminalRecovery:{reason:"bounded S15 distinct assignment continuation",failureRecordedAt:failure.recordedAt},qualityGapRecovery:{batchHash}}};
  assert.equal(terminalRepairEligibility(postClaim,{...authority,commit:"manifest-route-fix",pinnedAt:Date.parse("2026-08-19T11:37:00.000Z")},{root:r}).reason,"bounded S15 distinct assignment continuation","an omitted-manifest post-claim failure reopens only the same exact unjudged pair under a newer contract");
  const repeatedClaim={...postClaim,state:{...postClaim.state,terminalRecoveryHistory:[...postClaim.state.terminalRecoveryHistory,{reason:"bounded S15 distinct assignment continuation",failureRecordedAt:failure.recordedAt}]}};
  assert.equal(terminalRepairEligibility(repeatedClaim,{...authority,commit:"another-route-fix",pinnedAt:Date.parse("2026-08-19T11:38:00.000Z")},{root:r}).eligible,false,"erased controller counters cannot authorize a third distinct-assignment pass");
  const judged={...job};
  fs.writeFileSync(path.join(review,"selections.json"),JSON.stringify({episode:"EP002",batchHash,candidateVerdicts:{binding_beat:[{id:"binding:new"}]}}));
  assert.equal(terminalRepairEligibility(judged,authority,{root:r}).eligible,false,"a previously judged binding candidate cannot reopen the continuation");
  fs.writeFileSync(path.join(review,"selections.json"),JSON.stringify({episode:"EP002",batchHash,candidateVerdicts:{}}));
  assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{status:"exhausted",assignmentActionAttempts:2,actionWindowAttempts:1}}}},authority,{root:r}).eligible,false,"distinct assignment recovery has a hard cumulative ceiling of two passes");
  fs.rmSync(r,{recursive:true,force:true});
}
{
  const r=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-action-intent-")),review=path.join(r,"assets","history","_review"),batchHash="current-action-intent-batch";
  fs.mkdirSync(review,{recursive:true});
  const legacy=(cue,verb,subject)=>({mediaType:"video",narrativeContext:`At 1.0s the narrator says "${cue}". The edit supports the narration.`,actionRequirement:{mode:"required",ownerLayer:"beat",reason:`narration verb(s) ${verb} assert something physically happening on screen`,description:`The narration states an action (${verb}) concerning ${subject}; that action must be genuinely visible, not implied.`},candidates:[]});
  const items={hook_shot018_stock:legacy("actually hold up. Let's get into it","hold","bread aisle"),outro_shot007_stock:legacy("options that actually do that test. If this changed","test","certification rule")};
  fs.writeFileSync(path.join(review,"candidates.json"),JSON.stringify({episode:"EP002",batchHash,items}));
  fs.writeFileSync(path.join(review,"selections.json"),JSON.stringify({batchHash,assignmentState:{unresolvedDetails:{hook_shot018_stock:{reason:"review_not_completed"},outro_shot007_stock:{reason:"review_not_completed"}}}}));
  const failure={stage:"S15",classification:"review-resourcing-exhausted",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T10:33:08.218Z",batchHash,gapTaxonomy:{videoActionWindowMissing:2,providerCoverageIncomplete:0,providerDeferred:0}};
  const job={episode:"EP002",state:{status:"failed-nonretryable",lastProgressStage:"S14",failure,qualityGapRecovery:{batchHash,aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",typedRecovery:{status:"exhausted",assignmentActionAttempts:1,actionWindowAttempts:0},terminalMissRecovery:null}}};
  const authority={ok:true,commit:"action-intent-fix",pinnedAt:Date.parse("2026-08-19T10:34:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};
  assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 action-intent correction","the exact two legacy false-positive action rows open one action-only correction");
  items.hook_shot018_stock=legacy("hold the bag while the scanner reads it","hold","the bag");
  fs.writeFileSync(path.join(review,"candidates.json"),JSON.stringify({episode:"EP002",batchHash,items}));
  assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,false,"a literal physical action cannot enter the compatibility correction");
  items.hook_shot018_stock=legacy("actually hold up. Let's get into it","hold","bread aisle");
  fs.writeFileSync(path.join(review,"candidates.json"),JSON.stringify({episode:"EP002",batchHash,items}));
  assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{status:"exhausted",assignmentActionAttempts:1,actionWindowAttempts:1}}}},authority,{root:r}).eligible,false,"the action-intent correction is one-shot");
  fs.rmSync(r,{recursive:true,force:true});
}
{
  const record={mediaType:"video",timelineStartSec:0,timelineEndSec:4,mustShow:["bread category context"],visualIntent:"Show a visible action that contextualizes bread",intendedUse:"A bread context shot",actionRequirement:{mode:"required",description:"The narration states an action (hold) concerning bread; that action must be visible.",reason:"narration verb(s) hold assert something physically happening on screen"},candidates:[
    {id:"pixabay:1365",mediaType:"video",title:"colorful puppet show with a hand holding a puppet",duration:29,relevanceScore:20},
    {id:"pexels:8180540",mediaType:"video",title:"a person holding a bread",duration:13,relevanceScore:20},
  ]};
  const actionQueue={actionWindow:[{name:"sara_action",reason:"ACTION_WINDOW_MISSING"}],assignmentConflict:[],semantic:[]};
  const requests=buildTypedReviewRecoveryRequests({queues:actionQueue,candidateItems:{sara_action:record},shortlistItems:{sara_action:[]}});
  assert.equal(requests.actionRows[0].candidateIds[0],"pexels:8180540","existing-pool action recovery prioritizes a subject-matched temporal candidate over an unrelated lexical hit");
}
{
  const failure={stage:"S15",classification:"review-resourcing-exhausted",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld"};
  const job={episode:"EP002",state:{status:"failed-nonretryable",lastProgressStage:"S08",failure,materializationRecovery:{stage:"S14"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted"}}}};
  const cursor={episode:"EP002",stage:{id:"S15"},recovery:{lastValidCompleted:{id:"S14"}}};
  const normalized=normalizeFailedStageProjection({job,cursor});
  assert.deepEqual(normalized,{changed:true,stage:"S14",reason:"current S15 failure and cursor prove S14 is the last valid completed boundary"},"current cursor evidence repairs a stale pre-S15 progress projection");
  assert.equal(normalizeFailedStageProjection({job,cursor:{...cursor,stage:{id:"S14"}}}).changed,false,"a cursor that does not require S15 cannot repair the projection");
  assert.equal(normalizeFailedStageProjection({job,cursor:{...cursor,recovery:{lastValidCompleted:{id:"S13"}}}}).changed,false,"missing S14 completion proof stays fail-closed");
}
{
  const r=fs.mkdtempSync(path.join(os.tmpdir(),"quality-gap-coverage-repair-")),gapPath="assets/history/_review/shortlist_gaps.json",batchHash="coverage-batch",passes=[
    {pass:1,role:"literal-subject",queries:["named subject package editorial still","named subject grocery category"]},
    {pass:2,role:"visible-action",queries:["named subject inspection photograph","consumer inspection photograph"]},
    {pass:3,role:"contextual-substitute",queries:["named subject evidence detail","category evidence editorial photograph"]},
  ],record={name:"coverage-gap",expectedProviders:["loc"],searchPasses:passes,providersAttempted:[],candidates:[{id:"candidate"}],mediaType:"image"},stage={persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath,maxIncompleteCoverageRecoveryCycles:1}}};
  const put=(relative,value)=>{const file=path.join(r,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value));};
  put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash,items:{"coverage-gap":record}});
  put(gapPath,{episode:"EP002",batchHash,gaps:[{name:"coverage-gap",source:"review-quality",reason:"no candidate cleared the tolerant floor"}]});
  const repair=qualityGapRecoveryEligibility({root:r,episode:"EP002",stage,beforeSha256:"old",alreadyRecovered:{batchHash,cycleCount:2,completedStageIds:["S12","S13","S14"]}});
  assert.equal(repair.coverageIncomplete,true,"coverage proof reopens a bounded S12-S14 repair even after ordinary widening is exhausted");
  assert.equal(repair.coverageRecovery.attempts,1,"coverage repair carries a one-shot durable budget");
  assert.equal(repair.coverageRecovery.maxAttempts,1,"coverage repair has one bounded retry");
  assert.deepEqual(repair.coverageRecovery.gaps,["coverage-gap"],"coverage repair names only the incomplete beat");
  assert.equal(repair.coverageRecovery.manifest.length,1,"coverage repair emits one sparse manifest row");
  assert.deepEqual(repair.coverageRecovery.manifest[0].preserveCandidateIds,["candidate"],"coverage repair preserves the prior candidate identity");
  assert.equal(repair.coverageRecovery.manifest[0].missingAttempts.length,6,"coverage repair records each missing provider/query tuple");
  put(gapPath,{episode:"EP002",batchHash:"coverage-batch-next",gaps:[{name:"coverage-gap",source:"review-quality",reason:"no candidate cleared"}]});
  put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash:"coverage-batch-next",items:{"coverage-gap":record}});
  const nextBatchRepair=qualityGapRecoveryEligibility({root:r,episode:"EP002",stage,beforeSha256:"old",alreadyRecovered:{batchHash,cycleCount:2,completedStageIds:["S12","S13","S14"],coverageRecovery:{attempts:1}}});
  assert.equal(nextBatchRepair.coverageRecovery.attempts,1,"a new immutable candidate batch receives a fresh one-shot coverage budget");
  put(gapPath,{episode:"EP002",batchHash,gaps:[{name:"coverage-gap",source:"review-quality",reason:"no candidate cleared"}]});
  put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash,items:{"coverage-gap":record}});
  const planned=qualityGapRecoveryEligibility({root:r,episode:"EP002",stage,beforeSha256:"old",alreadyRecovered:{batchHash,cycleCount:2,completedStageIds:["S12","S13","S14"],coverageRecovery:{attempts:1}}});
  assert.equal(planned.coverageRecovery.attempts,1,"a planned but uncompleted coverage receipt remains executable rather than consuming its own budget");
  const completed=completeQualityGapRecovery(planned,["S12","S13","S14"],"2026-08-19T12:00:00.000Z");
  assert.equal(completed.coverageRecovery.completedAt,"2026-08-19T12:00:00.000Z","completed S12-S14 coverage recovery closes its one-shot sub-budget");
  const closed=qualityGapRecoveryEligibility({root:r,episode:"EP002",stage,beforeSha256:"old",alreadyRecovered:completed});
  assert.equal(closed.exhausted,true,"a completed generic coverage route cannot reopen on the next S15 poll");
  const exhausted=qualityGapRecoveryEligibility({root:r,episode:"EP002",stage,beforeSha256:"old",alreadyRecovered:{batchHash,cycleCount:2,completedStageIds:["S12","S13","S14"],coverageRecovery:{attempts:1,completedAt:"2026-08-19T12:00:00.000Z"}}});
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
{const staleRoot=fs.mkdtempSync(path.join(os.tmpdir(),"snapshot-stale-nested-")),nested=path.join(staleRoot,"former-worktree");fs.mkdirSync(path.join(nested,".git"),{recursive:true});fs.writeFileSync(path.join(nested,"hidden.txt"),"nested repo");assert.equal(snapshotFiles(staleRoot).has("former-worktree/hidden.txt"),false,"initial nested repository is excluded");fs.rmSync(path.join(nested,".git"),{recursive:true,force:true});fs.writeFileSync(path.join(nested,"visible.txt"),"ordinary directory now");assert.equal(snapshotFiles(staleRoot).has("former-worktree/visible.txt"),true,"removed nested Git boundary cannot remain a stale permanent snapshot exclusion");fs.rmSync(staleRoot,{recursive:true,force:true});}
{write("build/same-size.txt","AAAA");const first=snapshotFiles(root),file=path.join(root,"build/same-size.txt"),mtime=fs.statSync(file).mtime;fs.writeFileSync(file,"BBBB");fs.utimesSync(file,mtime,mtime);const second=snapshotFiles(root);assert.deepEqual(changedFiles(first,second),["build/same-size.txt"],"snapshot cache detects same-size writes even when mtime is restored");}
{const missingRoot=path.join(os.tmpdir(),`snapshot-missing-root-${crypto.randomUUID()}`);assert.throws(()=>snapshotFiles(missingRoot),error=>error?.code==="ENOENT","snapshot of a nonexistent root remains a hard ENOENT failure");const raceRoot=fs.mkdtempSync(path.join(os.tmpdir(),"snapshot-disappear-race-")),walkRace=path.join(raceRoot,"walk-race"),statRace=path.join(raceRoot,"stat-race.lock"),readRace=path.join(raceRoot,"read-race.lock"),postHashRace=path.join(raceRoot,"post-hash-race.lock"),hardError=path.join(raceRoot,"hard-error.lock");fs.mkdirSync(walkRace);fs.writeFileSync(path.join(walkRace,"inside.lock"),"transient");fs.writeFileSync(statRace,"transient");fs.writeFileSync(readRace,"transient");fs.writeFileSync(postHashRace,"transient");fs.writeFileSync(hardError,"must surface");const realReaddir=fs.readdirSync,realStat=fs.statSync,realRead=fs.readFileSync;let walkInjected=false,statInjected=false,readInjected=false,postHashStats=0,postHashInjected=false;try{fs.readdirSync=(dir,...args)=>{if(path.resolve(dir)===path.resolve(walkRace)&&!walkInjected){walkInjected=true;fs.rmSync(walkRace,{recursive:true,force:true});const error=new Error("synthetic disappear during nested walk");error.code="ENOENT";throw error;}return realReaddir.call(fs,dir,...args);};const snapAfterWalkRace=snapshotFiles(raceRoot);assert.equal(walkInjected,true,"snapshot race fixture reaches recursive walk-after-successful-parent-enumeration window");assert.equal([...snapAfterWalkRace.keys()].some(file=>file.startsWith("walk-race/")),false,"observed nested directory disappearing during recursive walk is omitted deterministically");fs.readdirSync=realReaddir;fs.statSync=(file,...args)=>{if(path.resolve(file)===path.resolve(statRace)&&!statInjected){statInjected=true;fs.rmSync(statRace,{force:true});const error=new Error("synthetic disappear during stat");error.code="ENOENT";throw error;}return realStat.call(fs,file,...args);};const snapAfterStatRace=snapshotFiles(raceRoot);assert.equal(statInjected,true,"snapshot race fixture reaches stat-after-enumeration window");assert.equal(snapAfterStatRace.has("stat-race.lock"),false,"file disappearing between enumeration and stat is omitted deterministically");fs.statSync=realStat;fs.appendFileSync(readRace,"-changed");fs.readFileSync=(file,...args)=>{if(path.resolve(file)===path.resolve(readRace)&&!readInjected){readInjected=true;fs.rmSync(readRace,{force:true});const error=new Error("synthetic disappear during read");error.code="ENOENT";throw error;}return realRead.call(fs,file,...args);};const snapAfterReadRace=snapshotFiles(raceRoot);assert.equal(readInjected,true,"snapshot race fixture reaches read-after-stat window");assert.equal(snapAfterReadRace.has("read-race.lock"),false,"file disappearing between stat and read is omitted deterministically");fs.readFileSync=realRead;fs.appendFileSync(postHashRace,"-changed");fs.statSync=(file,...args)=>{if(path.resolve(file)===path.resolve(postHashRace)){postHashStats++;if(postHashStats===2&&!postHashInjected){postHashInjected=true;fs.rmSync(postHashRace,{force:true});const error=new Error("synthetic disappear after hash before post-stat");error.code="ENOENT";throw error;}}return realStat.call(fs,file,...args);};const snapAfterPostHashRace=snapshotFiles(raceRoot);assert.equal(postHashInjected,true,"snapshot race fixture reaches post-hash verification stat window");assert.equal(snapAfterPostHashRace.has("post-hash-race.lock"),false,"file disappearing after hash before post-stat is omitted deterministically");fs.statSync=realStat;fs.statSync=(file,...args)=>{if(path.resolve(file)===path.resolve(hardError)){const error=new Error("synthetic I/O failure");error.code="EIO";throw error;}return realStat.call(fs,file,...args);};assert.throws(()=>snapshotFiles(raceRoot),error=>error?.code==="EIO","non-ENOENT EIO snapshot failures remain visible");}finally{fs.readdirSync=realReaddir;fs.statSync=realStat;fs.readFileSync=realRead;fs.rmSync(raceRoot,{recursive:true,force:true});}}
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
{const runId="11111111-1111-4111-8111-111111111111",at="2026-08-14T10:00:00.000Z",later="2026-08-14T10:00:15.000Z",active={runId,stage:"S06",status:"started",agent:"codex",episode:"EP002",pid:process.pid,parentRunId:null,startedAt:at,updatedAt:at,next:"author grocery research queries",command:["npm.cmd","run","fixture"],details:{approvedScript:"fixture"}},prior={schemaVersion:1,project:"fixture",episode:"EP002",updatedAt:at,lastCompleted:null,active:{[runId]:active},history:[{...active,event:"started"}]},running={...active,status:"running",updatedAt:later,note:"still authoring"},next={...prior,updatedAt:later,active:{[runId]:running},history:[...prior.history,{...running,event:"running"}]},observe=(journal,status)=>({journal,status,journalSha:crypto.createHash("sha256").update(JSON.stringify(journal)).digest("hex"),statusSha:crypto.createHash("sha256").update(status).digest("hex")}),before=observe(prior,renderStageStatus(prior,{nowMs:Date.parse(at),isRunAlive:()=>true})),after=observe(next,renderStageStatus(next,{nowMs:Date.parse(later),isRunAlive:()=>true})),beforeFiles=new Map([["build/stage_journal.json",before.journalSha],["build/STAGE_STATUS.md",before.statusSha]]),afterFiles=new Map([["build/stage_journal.json",after.journalSha],["build/STAGE_STATUS.md",after.statusSha],["research/EP002/grocery_queries.json","declared"]]),remove=({run=runId,b=before,a=after,files=afterFiles,changed=["research/EP002/grocery_queries.json","build/stage_journal.json","build/STAGE_STATUS.md"]}={})=>removeVerifiedCurrentStageHeartbeat({root,runId:run,before:b,after:a,beforeFiles,afterFiles:files,changed});assert.deepEqual(remove(),["research/EP002/grocery_queries.json"],"reasoning heartbeat provenance permits a declared artifact plus the exact current heartbeat");const journalTamper=observe({...next,lastFailure:{runId:"other",status:"failed"}},after.status);assert(remove({a:journalTamper,files:new Map([["build/stage_journal.json",journalTamper.journalSha],["build/STAGE_STATUS.md",journalTamper.statusSha]])}).includes("build/stage_journal.json"),"reasoning heartbeat provenance journal tamper fails closed as protected");const statusTamper=observe(next,`${after.status}\nTAMPERED`);assert(remove({a:statusTamper,files:new Map([["build/stage_journal.json",statusTamper.journalSha],["build/STAGE_STATUS.md",statusTamper.statusSha]])}).includes("build/STAGE_STATUS.md"),"reasoning heartbeat provenance status tamper fails closed as protected");assert(remove({changed:["research/EP002/grocery_queries.json","runtime/unrelated.txt","build/stage_journal.json","build/STAGE_STATUS.md"]}).includes("runtime/unrelated.txt"),"reasoning heartbeat provenance leaves unrelated runtime files unauthorized");assert(remove({run:""}).includes("build/stage_journal.json"),"reasoning heartbeat provenance requires STAGE_RUN_ID");}
{const calls=[];const adapter=createReasoningAdapter({root,resolveLauncher:()=>({found:true,runnable:true,executable:"fixture-codex",prefixArgs:[]}),spawn:(_file,args)=>{calls.push(args);return {status:0,stdout:"",stderr:""};}});const task={jobDir:path.join(root,"production/jobs/job-one"),runId:"live-search-test",model:{model:"fixture"},webSearch:"live"};assert.equal(adapter.run(task).ok,true,"30b injected reasoning adapter succeeds");assert.equal(calls[0][0],"--search","30c live webSearch adds global search before exec");calls.length=0;adapter.run({...task,runId:"no-search-test",webSearch:undefined});assert.equal(calls[0][0],"exec","30d non-live reasoning does not add search");calls.length=0;adapter.run({...task,runId:"oversized-input-test",model:{adapter:"opencode-go",model:"fixture"},webSearch:undefined,requiresFileAccess:true});assert.equal(calls[0][0],"exec","oversized OpenCode evidence routes to the file-capable Codex worker");}
// Phase 3.4 last-mile: real filesystem reservations, injected-clock lease ownership, and
// package failure truth are exercised without a provider, model, or production episode.
const raceRoot=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-race-"));
const racePolicy={intakeRoot:"production/inbox",activeRoot:"production/jobs",completedRoot:"production/completed",retryLimit:3,noProgressLimit:2,leaseTimeoutSeconds:10};
const raceSup=(id,now=()=>0)=>new AutopilotSupervisor({root:raceRoot,executor:{},reasoningAdapter:{},instanceId:id,now});
const racerA=raceSup("A"),racerB=raceSup("B");
assert.equal(racerA.reserve(racePolicy,{jobId:"A"}),"EP001","31 automatic reservation gives A the first candidate");
assert.equal(racerB.reserve(racePolicy,{jobId:"B"}),"EP002","32 automatic reservation retries after B collides and gives B the next candidate");
assert.throws(()=>racerB.reserve(racePolicy,{jobId:"explicit",episode:"EP001"}),/collision/,"33 explicit occupied episode fails closed");
const phaseLeaseDir=path.join(raceRoot,"production","jobs","lease-job");fs.mkdirSync(phaseLeaseDir,{recursive:true});
let clock=0,leaseAAlive=true;const leaseA=new AutopilotSupervisor({root:raceRoot,executor:{},reasoningAdapter:{},instanceId:"lease-A",hostBootId:"boot-A",now:()=>clock}),leaseB=new AutopilotSupervisor({root:raceRoot,executor:{},reasoningAdapter:{},instanceId:"lease-B",hostBootId:"boot-A",now:()=>clock,isProcessAlive:pid=>pid===process.pid?leaseAAlive:true});
assert.equal(leaseA.acquireLease(phaseLeaseDir,{},racePolicy),true,"34 A owns a fresh lease");
assert.equal(leaseB.acquireLease(phaseLeaseDir,{},racePolicy),false,"35 fresh heartbeat plus live owner refuses B");
clock=5000;leaseA.heartbeat(phaseLeaseDir);assert.equal(leaseB.acquireLease(phaseLeaseDir,{},racePolicy),false,"36 refreshed live lease refuses B");
clock=16001;assert.equal(leaseB.acquireLease(phaseLeaseDir,{},racePolicy),false,"37 same-boot live owner remains fenced while a synchronous child may be blocking heartbeats");
const rebootB=new AutopilotSupervisor({root:raceRoot,executor:{},reasoningAdapter:{},instanceId:"lease-B",hostBootId:"boot-B",now:()=>clock,isProcessAlive:()=>true});assert.equal(rebootB.acquireLease(phaseLeaseDir,{},racePolicy),true,"38 different-boot provenance permits immediate cold-start reclaim despite PID reuse");
clock=36002;assert.equal(rebootB.acquireLease(phaseLeaseDir,{},racePolicy),true,"39 the current owner may retain its existing lease identity");
leaseAAlive=false;assert.equal(rebootB.acquireLease(phaseLeaseDir,{},racePolicy),true,"40 current ownership remains valid after the prior PID is confirmed dead");
leaseA.heartbeat(phaseLeaseDir);assert.equal(JSON.parse(fs.readFileSync(path.join(phaseLeaseDir,".supervisor-lease","owner.json"))).instanceId,"lease-B","41 old owner cannot overwrite reclaimed lease");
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
{const failure={classification:"nonretryable",stage:"S15",message:"media:review:llm exit: exit 4294967295",recordedAt:"2026-08-16T11:18:55.580Z",engineContract:{commit:"before-qwen-retirement"}},job={state:{status:"failed-nonretryable",failure,lastProgressStage:"S14",counters:{S15:{retries:0,noProgress:0}}}},authority={ok:true,commit:"after-qwen-retirement",pinnedAt:Date.parse("2026-08-16T13:07:32.276Z"),pinnedBy:"user"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"an exact Windows force-termination of S15 is recoverable under a newer approved engine");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 review transport recovery","Windows force-termination uses the bounded transport recovery reason");assert.equal(terminalRepairEligibility({...job,state:{...job.state,failure:{...failure,message:"media:review:llm exit: exit 7"}}},authority).eligible,false,"unrecognized S15 exits remain terminal");}
{const failure={classification:"nonretryable",stage:"S15",message:"media:review:llm exit: exit 1",recordedAt:"2026-08-15T17:36:59.375Z",engineContract:{commit:"same-engine"}},job={state:{status:"failed-nonretryable",failure,lastProgressStage:"S14",counters:{S15:{retries:0,noProgress:0}}}},authority={ok:true,commit:"same-engine",pinnedAt:Date.parse("2026-08-15T17:35:47.567Z"),pinnedBy:"user"},fingerprint=crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex"),priorFailure={...failure,recordedAt:"2026-08-15T17:30:00.000Z"},priorFingerprint=crypto.createHash("sha256").update(JSON.stringify(priorFailure)).digest("hex");assert.equal(terminalRepairEligibility(job,authority).eligible,true,"one post-materialization S15 retry is allowed under the current approved engine");assert.equal(terminalRepairEligibility({...job,state:{...job.state,counters:{S15:{retries:1,noProgress:0}}}},authority).eligible,false,"post-materialization S15 retry remains bounded");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-15T17:40:00.000Z"}}},authority).eligible,false,"ambiguous prior S15 recovery remains fail-closed");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-15T17:40:00.000Z",failureFingerprint:priorFingerprint,authorityCommit:"older-engine"}}},authority).eligible,true,"a distinct prior S15 failure does not block recovery of the current fingerprint");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-15T17:40:00.000Z",failureFingerprint:fingerprint,authorityCommit:authority.commit}}},authority).eligible,false,"the same S15 failure and authority remain one-shot");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"review-quality widening budget exhausted after 3/2 bounded cycle(s); 56 gap(s) remain in assets\\history\\_review\\shortlist_gaps.json",recordedAt:"2026-08-17T14:57:58.119Z",engineContract:{commit:"before-library-ranking-fix"}},job={state:{status:"failed-nonretryable",failure,lastProgressStage:"S14"}},authority={ok:true,commit:"after-library-ranking-fix",pinnedAt:Date.parse("2026-08-17T15:10:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"a newer protected library-ranking contract may reopen one terminal review-quality stop");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 review-quality recovery","terminal review-quality recovery reason is explicit");assert.equal(terminalRepairEligibility(job,{...authority,commit:"before-library-ranking-fix"}).eligible,false,"the same engine cannot reopen a terminal review-quality stop");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-17T15:11:00.000Z",failureFingerprint:crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex"),authorityCommit:authority.commit}}},authority).eligible,false,"terminal review-quality recovery remains one-shot");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"review-quality widening budget exhausted after 6/2 bounded cycle(s); 31 gap(s) remain in assets\\history\\_review\\shortlist_gaps.json",recordedAt:"2026-08-18T19:40:26.722Z",engineContract:{commit:"same-approved-engine",gatePinnedAt:"2026-08-18T19:39:50.288Z"}},job={state:{status:"failed-nonretryable",lastProgressStage:"S15",failure,qualityGapRecovery:{exhausted:true,gapFile:"assets/history/_review/shortlist_gaps.json",terminalMissRecovery:null}}},authority={ok:true,commit:"same-approved-engine",pinnedAt:Date.parse("2026-08-18T19:39:50.288Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"same approved engine may hand off a bounded quality boundary without another gate");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 typed residual queue boundary","same-engine quality exhaustion enters the typed residual route");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecovery:{authorityCommit:authority.commit}}},authority).eligible,false,"typed residual handoff remains one-shot per authority");assert.equal(terminalRepairEligibility({...job,state:{...job.state,failure:{...failure,engineContract:{commit:"older-engine",gatePinnedAt:authority.pinnedAt}}}},authority).eligible,false,"a legacy or mismatched engine witness still requires newer approval");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap queues require bounded residual recovery; generic S15 replay and mixed terminal conversion withheld",recordedAt:"2026-08-18T14:56:20.175Z"},job={state:{status:"failed-nonretryable",failure,qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json"}}},authority={ok:true,commit:"after-typed-boundary-fix",pinnedAt:Date.parse("2026-08-18T14:57:42.960Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"a newer delegated contract may consume the typed S15 residual boundary");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 typed residual queue boundary","typed residual recovery reason is explicit");assert.equal(terminalRepairEligibility(job,{...authority,pinnedAt:Date.parse("2026-08-18T14:56:20.175Z")}).eligible,false,"typed residual recovery cannot predate its boundary failure");const exhaustedFailure={...failure,message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-18T15:00:00.000Z"},exhaustedJob={state:{status:"failed-nonretryable",failure:exhaustedFailure,qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:0}}}};assert.equal(terminalRepairEligibility(exhaustedJob,{...authority,pinnedAt:Date.parse("2026-08-18T15:01:00.000Z")}).reason,"bounded S15 typed frontier activation","one newer authority may activate the materialized frontier once");assert.equal(terminalRepairEligibility({...exhaustedJob,state:{...exhaustedJob.state,qualityGapRecovery:{...exhaustedJob.state.qualityGapRecovery,typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1}}}},{...authority,pinnedAt:Date.parse("2026-08-18T15:01:00.000Z")}).eligible,false,"typed frontier and its frontier-only follow-up remain one-shot");const frontierOnlyJob={state:{status:"failed-nonretryable",failure:exhaustedFailure,qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:0}}}};assert.equal(terminalRepairEligibility(frontierOnlyJob,{...authority,pinnedAt:Date.parse("2026-08-18T15:01:00.000Z")}).reason,"bounded S15 frontier-only activation","a newer authority may run one targeted frontier-only pass");assert.equal(terminalRepairEligibility({...frontierOnlyJob,state:{...frontierOnlyJob.state,qualityGapRecovery:{...frontierOnlyJob.state.qualityGapRecovery,typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1}}}},{...authority,pinnedAt:Date.parse("2026-08-18T15:01:00.000Z")}).eligible,false,"frontier-only activation remains one-shot");}
{const failure={classification:"nonretryable",stage:"S09",message:"media:plan:author exit: exit 1",recordedAt:"2026-08-18T14:39:05.995Z",engineContract:{commit:"same-engine"}},job={state:{status:"failed-nonretryable",failure,lastProgressStage:"S14",counters:{S09:{retries:0,noProgress:0}}}},authority={ok:true,commit:"same-engine",pinnedAt:Date.parse("2026-08-18T14:38:42.872Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"one transient post-materialization S09 author failure is recoverable under the current delegated engine");assert.equal(terminalRepairEligibility({...job,state:{...job.state,counters:{S09:{retries:1,noProgress:0}}}},authority).eligible,false,"post-materialization S09 retry remains bounded");assert.equal(terminalRepairEligibility({...job,state:{...job.state,lastProgressStage:"S08"}},authority).eligible,false,"an unrelated S09 failure lineage remains terminal");}
{const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-18T15:38:25.429Z"},job={state:{status:"failed-nonretryable",failure,qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:0}}}},authority={ok:true,commit:"after-ledger-hydration-fix",pinnedAt:Date.parse("2026-08-18T15:39:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"a newer authority may run one ledger-only frontier hydration pass");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S15 ledger-hydration frontier activation","ledger hydration recovery reason is explicit");assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1}}}},{...authority,pinnedAt:Date.parse("2026-08-18T15:39:00.000Z")}).eligible,false,"ledger hydration remains one-shot");}
{const r=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-ledger-miss-")),batchHash="ledger-miss-batch",candidateFile=path.join(r,"assets","history","_review","candidates.json");fs.mkdirSync(path.dirname(candidateFile),{recursive:true});fs.writeFileSync(candidateFile,JSON.stringify({schemaVersion:2,episode:"EP002",batchHash,items:{}}));const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T09:10:00.000Z",batchHash,gapTaxonomy:{rawKinds:{review_failed:18},providerCoverageIncomplete:0,providerDeferred:0}},job={episode:"EP002",state:{status:"failed-nonretryable",failure,terminalRecovery:{attemptedAt:"2026-08-19T09:08:00.000Z",authorityCommit:"ledger-hydration-authority",reason:"bounded S15 ledger-hydration frontier activation"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",batchHash,gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,ledgerMissReviewAttempts:0},terminalMissRecovery:null}}},authority={ok:true,commit:"ledger-hydration-authority",pinnedAt:Date.parse("2026-08-19T09:05:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,true,"ledger misses may run one bounded targeted review after hydration");assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 targeted ledger-miss review","targeted ledger-miss reason is explicit");const consumed={...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{...job.state.qualityGapRecovery.typedRecovery,ledgerMissReviewAttempts:1}}}};assert.equal(terminalRepairEligibility(consumed,authority,{root:r}).eligible,false,"targeted ledger-miss review remains one-shot");const correction={...consumed,state:{...consumed.state,terminalRecovery:{...consumed.state.terminalRecovery,attemptedAt:"2026-08-19T09:12:00.000Z",authorityCommit:"older-targeted-authority",reason:"bounded S15 targeted ledger-miss review"},failure:{...consumed.state.failure,recordedAt:"2026-08-19T09:13:00.000Z"},qualityGapRecovery:{...consumed.state.qualityGapRecovery,typedRecovery:{...consumed.state.qualityGapRecovery.typedRecovery,ledgerMissScopeCorrectionAttempts:0}}}};assert.equal(terminalRepairEligibility(correction,{...authority,commit:"scope-correction-authority",pinnedAt:Date.parse("2026-08-19T09:14:00.000Z")},{root:r}).reason,"bounded S15 targeted ledger-miss scope correction","scope correction is a distinct one-shot route");const corrected={...correction,state:{...correction.state,qualityGapRecovery:{...correction.state.qualityGapRecovery,typedRecovery:{...correction.state.qualityGapRecovery.typedRecovery,ledgerMissScopeCorrectionAttempts:1}}}};assert.equal(terminalRepairEligibility(corrected,{...authority,commit:"scope-correction-authority",pinnedAt:Date.parse("2026-08-19T09:14:00.000Z")},{root:r}).eligible,false,"scope correction remains one-shot");const wrongBatch={...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,batchHash:"different"}}};assert.equal(terminalRepairEligibility(wrongBatch,authority,{root:r}).eligible,false,"targeted ledger-miss review requires the failure and current batch hashes to match");fs.rmSync(r,{recursive:true,force:true});}
{const r=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-action-handoff-")),batchHash="action-handoff-batch",candidateFile=path.join(r,"assets","history","_review","candidates.json");fs.mkdirSync(path.dirname(candidateFile),{recursive:true});fs.writeFileSync(candidateFile,JSON.stringify({schemaVersion:2,episode:"EP002",batchHash,items:{}}));const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T09:20:00.000Z",batchHash,gapTaxonomy:{videoActionWindowMissing:2,providerCoverageIncomplete:0,providerDeferred:0}},job={episode:"EP002",state:{status:"failed-nonretryable",failure,terminalRecovery:{attemptedAt:"2026-08-19T09:18:00.000Z",authorityCommit:"older-scope-authority",reason:"bounded S15 targeted ledger-miss scope correction"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",batchHash,gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,ledgerMissReviewAttempts:1,ledgerMissScopeCorrectionAttempts:1,checkpointRebuildAttempts:1,checkpointMarkerAttempts:1,checkpointMarkerReplayAttempts:1,actionWindowAttempts:0},terminalMissRecovery:null}}},authority={ok:true,commit:"current-authority",pinnedAt:Date.parse("2026-08-19T09:15:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,true,"current approved authority may continue the exact action-window frontier after a prior typed scope receipt");assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 action-window frontier activation","authority handoff does not reopen semantic or acquisition work");fs.rmSync(r,{recursive:true,force:true});}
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

{const r=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-selective-compat-")),batchHash="legacy-current-batch";fs.mkdirSync(path.join(r,"assets","history","_review"),{recursive:true});fs.writeFileSync(path.join(r,"assets","history","_review","candidates.json"),JSON.stringify({schemaVersion:2,episode:"EP002",batchHash,items:{}}));const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"selective terminal residual proof found no eligible illustrative image gaps",recordedAt:"2026-08-19T08:41:22.850Z",batchHash,gapTaxonomy:{illustrativeImageTerminal:0,providerCoverageIncomplete:0,providerDeferred:0,rightsOrTechnicalFailure:0,evidenceRequired:0,factualImageSourceRequired:0,reviewNotCompleted:0,globalAssignmentConflict:3,videoActionWindowMissing:0,semantic:31}},job={episode:"EP002",state:{status:"failed-nonretryable",failure,lastProgressStage:"S14",terminalRecovery:{attemptedAt:"2026-08-19T08:41:19.956Z",authorityCommit:"old-selective-fix",reason:"bounded S15 selective terminal residual recovery"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",batchHash,gapFile:"assets/history/_review/shortlist_gaps.json",coverageIncomplete:false,typedRecovery:{status:"exhausted",repairAttempts:0,frontierOnlyAttempts:0,ledgerHydrationAttempts:0,checkpointRebuildAttempts:0,checkpointMarkerAttempts:0,checkpointMarkerReplayAttempts:0,actionWindowAttempts:0},terminalMissRecovery:null}}},authority={ok:true,commit:"new-selective-guard",pinnedAt:Date.parse("2026-08-19T08:44:11.229Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,true,"the persisted pre-guard no-eligible outcome re-enters the bounded typed frontier once");assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 typed frontier activation","compatibility bridge routes only to typed frontier activation");assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,true,"current candidate batch proof is required");assert.equal(terminalRepairEligibility(job,{...authority,pinnedAt:Date.parse("2026-08-19T08:41:22.850Z")},{root:r}).eligible,false,"compatibility bridge requires newer authority");assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{status:"exhausted",repairAttempts:1}}}},authority,{root:r}).eligible,false,"compatibility bridge cannot recur after typed work");fs.rmSync(r,{recursive:true,force:true});}

// Windows launcher regression coverage. These routes use a temp package or injected
// child, never a production package, provider, model, renderer, or episode.
{const captured=[];const launcher=createNpmPackageLauncher({root, npmExecPath:"C:/fixture/npm-cli.js",nodePath:"node-fixture",spawn:(file,args,options)=>{captured.push({file,args,options});return {status:0,signal:null};}});assert.equal(launcher.run({packageScript:"fixture:probe",argv:["space value","; never shell text"]}).status,0,"42 safe npm launcher accepts structured argv");assert.deepEqual(captured[0].args,["C:/fixture/npm-cli.js","run","fixture:probe","--","space value","; never shell text"],"43 npm launcher sends argv without shell reconstruction");assert.equal(captured[0].options.shell,undefined,"44 safe npm launcher never enables shell:true");}
// Qualification fault injection is part of the child environment, not only the executor's
// construction-time environment.  A supervisor may pass an isolated data directory and
// fixture token per run; the package boundary must observe those overrides before launching
// npm, otherwise EP905's typed fault matrix silently bypasses its intended injection point.
{const isolated=path.join(root,"ep905-fault-data"),observed=[];let launches=0;const injected={ok:false,status:"deferred-rate-limit",classification:"provider-retryable",providerDeferred:true,nextEligibleAt:"2026-09-12T00:00:00.000Z"};const executor=createAutopilotExecutor({root,env:{BASE_ENV:"preserved"},npmExecPath:"C:/fixture/npm-cli.js",spawn:()=>{launches+=1;return {status:0,signal:null};},qualificationFaultConsumer:input=>{observed.push(input);return injected;}});const result=executor.runPackage({script:"media:preflight:s08",args:[],step:{id:"probe-media-providers"},stage:{id:"S08"},episode:"EP905",env:{WASSUP_DOC_DATA_DIR:isolated,BUILD1_QUALIFICATION_FAULT_MODE:"fixture-only-v1",BUILD1_QUALIFICATION_FAULT:"provider-429",BUILD1_QUALIFICATION_FAULT_TOKEN:"fault-token-ep905-429"}});assert.equal(result,injected,"runPackage returns the typed fault result before npm launch");assert.equal(launches,0,"a consumed qualification fault must prevent the real package from launching");assert.equal(observed.length,1);assert.equal(observed[0].env.BASE_ENV,"preserved","base executor environment remains available to the fault consumer");assert.equal(observed[0].env.WASSUP_DOC_DATA_DIR,isolated,"per-run isolated data directory reaches the fault consumer");assert.equal(observed[0].env.BUILD1_QUALIFICATION_FAULT,"provider-429","per-run fault selector reaches the fault consumer");}
{const synthetic={status:null,signal:null,error:{code:"EINVAL",errno:-4071,syscall:"spawnSync npm.cmd",message:"spawnSync npm.cmd EINVAL"}},failure=packageFailure(synthetic,"prepare:episode",{kind:"package"});assert.equal(failure.classification,"engine-not-ready","45 unstarted child is engine-not-ready");assert.match(failure.error,/launch failed \[EINVAL\]/,"46 spawn error preserves real process code");}
{const startup=(results,calls=[])=>{let call=0;return createAutopilotExecutor({root,npmExecPath:"C:/fixture/npm-cli.js",inspectGate:()=>({ok:true}),spawn:(_file,args)=>{assert.equal(args[1],"run","startup uses npm run argv");calls.push(args[2]);return results[call++];}}).startup({jobDir:root,job:{episode:"EP801",jobId:"startup-fixture",inputs:{audio:"audio.mp3",script:"script.md"}},policy:{productionMode:"codex-only"}});};let result=startup([{status:null,error:{code:"EINVAL",message:"spawn EINVAL"}}]);assert.equal(result.classification,"engine-not-ready","47 S02 mode spawn failure is engine-not-ready");assert.equal(statusForFailure(result.classification),"blocked-infrastructure","48 S02 mode spawn failure blocks infrastructure");result=startup([{status:1}]);assert.equal(result.ok,false,"S02 mode nonzero reaches the real startup-mode path");assert.equal(result.classification,"engine-not-ready","49 S02 mode nonzero is engine-not-ready");assert.equal(statusForFailure(result.classification),"blocked-infrastructure","50 S02 mode nonzero blocks infrastructure");const validator=startup([{status:0},{status:0},{status:1}]);assert.equal(validator.classification,"episode-repairable","51 S04 prepare validator nonzero remains episode-repairable");assert.equal(statusForFailure(validator.classification),"repair-required","52 S04 prepare validator nonzero requires repair");const calls=[];const success=startup([{status:0},{status:0},{status:0}],calls);assert.equal(success.ok,true,"53 complete startup succeeds");assert.deepEqual(calls,["mode","preflight","prepare:episode"],"54 fresh startup executes the real package boundaries in canonical S02 -> S03 -> S04 order");assert.deepEqual(success.startupStages,["S02","S03","S04"],"55 successful startup reports only the package stages that genuinely completed");}
{const fakePs1=path.join(root,"fake codex.ps1"),fakeExe=path.join(root,"fake codex.exe"),fakeCmd=path.join(root,"fake codex.cmd"),spaceDir=path.join(root,"launcher with spaces"),spacePs1=path.join(spaceDir,"codex.ps1");fs.mkdirSync(spaceDir);for(const file of [fakePs1,fakeExe,fakeCmd,spacePs1])fs.writeFileSync(file,"# fixture");let resolved=resolveCodexLauncher({configuredPath:fakePs1,platform:"win32"});assert.equal(resolved.executable,"powershell.exe","53 configured Codex ps1 resolves through PowerShell");assert.deepEqual(resolved.prefixArgs.slice(0,5),["-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File"],"54 Codex PowerShell launch uses argv, not source text");assert.equal(resolved.prefixArgs[5],fakePs1,"55 explicit ps1 remains exact argv");resolved=resolveCodexLauncher({configuredPath:fakeExe,platform:"win32"});assert.equal(resolved.executable,fakeExe,"56 explicit exe launches directly");resolved=resolveCodexLauncher({configuredPath:fakeCmd,platform:"win32"});assert.equal(resolved.runnable,false,"57 explicit cmd fails closed");const lookup=query=>({status:0,stdout:query==="codex.exe"?"":query==="codex.ps1"?`${spacePs1}\r\n`:""});resolved=resolveCodexLauncher({configuredPath:"",platform:"win32",where:lookup});assert.equal(resolved.launcher,spacePs1,"58 fallback ps1 keeps resolved absolute path");assert.equal(resolved.executable,"powershell.exe","59 fallback ps1 uses PowerShell");resolved=resolveCodexLauncher({configuredPath:"",platform:"win32",where:query=>({status:0,stdout:query==="codex.exe"?`${fakeExe}\n`:""})});assert.equal(resolved.launcher,fakeExe,"60 fallback exe keeps resolved absolute path");assert.equal(resolved.executable,fakeExe,"61 fallback exe is native");resolved=resolveCodexLauncher({configuredPath:"",platform:"win32",where:query=>({status:0,stdout:query==="codex.cmd"?`${fakeCmd}\n`:""})});assert.equal(resolved.runnable,false,"62 cmd-only fallback fails closed");assert.notEqual(resolved.launcher,"codex","63 cmd-only fallback never returns bare codex");resolved=resolveCodexLauncher({configuredPath:"",platform:"win32",where:()=>({status:1,stdout:""})});assert.equal(resolved.found,false,"64 missing fallback is unavailable");const source=fs.readFileSync(path.join(process.cwd(),"build/tools/lib/autopilot_supervisor.mjs"),"utf8");assert(!source.includes("shell:true"),"65 resolver never enables shell:true");fs.rmSync(path.dirname(spacePs1),{recursive:true,force:true});for(const file of [fakePs1,fakeExe,fakeCmd])fs.rmSync(file);}
if(process.env.npm_execpath){const r=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-npm-launch-")),scripts=Object.fromEntries(["prepare:episode","mode","preflight","fixture:workflow","fixture:recovery"].map(name=>[name,"node probe.mjs"]));fs.writeFileSync(path.join(r,"package.json"),JSON.stringify({scripts}));fs.writeFileSync(path.join(r,"probe.mjs"),"import fs from 'node:fs'; fs.writeFileSync('argv.json', JSON.stringify(process.argv.slice(2)));\n");const launcher=createNpmPackageLauncher({root:r,stdio:"pipe"}),result=launcher.run({packageScript:"prepare:episode",argv:["space value","; literal"]});assert.equal(result.status,0,"53 actual npm_execpath launcher runs a harmless temp startup package");assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r,"argv.json"),"utf8")),["space value","; literal"],"54 actual npm package receives exact argv including spaces");for(const name of ["mode","preflight","fixture:workflow","fixture:recovery"])assert.equal(launcher.run({packageScript:name,argv:[]}).status,0,`55 ${name} uses the same safe npm authority`);fs.rmSync(r,{recursive:true,force:true});}

// Final-proof fixtures: every run is an in-memory/temp-directory supervisor execution. No route
// invokes a provider, real model, renderer, or production episode.
const proofRoot=()=>{const r=fs.mkdtempSync(path.join(os.tmpdir(),"autopilot-proof-")),put=(relative,value)=>{const file=path.join(r,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2));};put("production/SUPERVISOR_POLICY.json",{schemaVersion:1,productionMode:"codex-only",intakeRoot:"production/inbox",activeRoot:"production/jobs",completedRoot:"production/completed",retryLimit:3,noProgressLimit:2,leaseTimeoutSeconds:30,costPolicy:"build/config/llm_routing.json",reasoning:{tier:"cheap",codexModel:"fixture-cheap-model",allowHeavyEscalation:false}});put("build/config/llm_routing.json",{ceilings:{productionCeiling:"cheap"}});put("production/EXECUTION_MAP.json",{stages:[]});return r;};
const installProductionMaterializationFixture=(r,{episode="EP002",allocationId="beat_one",candidateId="library:fixture-source"}={})=>{
  const candidate={id:candidateId,provider:"fixture",providerId:"materialization",mediaType:"image",rawRights:"cc0",license:"cc0",rightsStatus:"usable"};
  const sheet={schemaVersion:2,episode,producerAgent:"fixture",producerRunId:"materialization",plan:"fixture",planSha256:"f".repeat(64),items:{[allocationId]:{beatId:allocationId,allocationId,outcome:"selected",mediaType:"image",mustShow:["fixture subject"],mustAvoid:[],actionRequirement:{mode:"none"},candidates:[candidate]}}};
  sheet.batchHash=computeBatchHash(sheet);
  writeAt(r,"assets/history/_review/candidates.json",sheet);
  const routeFingerprint="a".repeat(64),bucket="bucket:fixture";
  writeAt(r,"build/runtime/maintenance/s15_exact_dispatch_summary.json",{schemaVersion:1,kind:"s15-exact-dispatch-summary",status:"read-only-plan",episode,stage:"S15",batchHash:sheet.batchHash,
    units:[{allocationIds:[allocationId],allocationId,candidateId,sourceWorkId:"",reviewContract:"media-review-v4",artifactHash:null,capability:"image-semantic",modality:"image",evidenceSources:[],evidenceValidation:{admissible:false,temporalProvenanceAdmissible:false,errors:["materialization pending"]}}],
    routing:{"image-semantic":{selected:"direct-qualified-fixture",requestedProvider:"fixture",requestedModel:"fixture-model",qualificationFingerprint:routeFingerprint,directQualifiedAdapter:{provider:"fixture",model:"fixture-model",route:"direct-qualified-fixture",adapterContractVersion:"media-review-v4",qualificationFingerprint:routeFingerprint,providerProjectKeyBucket:bucket,actualProviderProjectKeyBucket:bucket}}}});
  const artifactRelative="assets/history/_review/materialization-production-fixture.png",artifactBytes=Buffer.from("production materialization fixture bytes\n"),artifactHash=crypto.createHash("sha256").update(artifactBytes).digest("hex");
  return {batchHash:sheet.batchHash,materialize:()=>{const artifactFile=path.join(r,artifactRelative);fs.mkdirSync(path.dirname(artifactFile),{recursive:true});fs.writeFileSync(artifactFile,artifactBytes);const current=readAt(r,"assets/history/_review/candidates.json"),row=current.items[allocationId].candidates.find(item=>item.id===candidateId);row.localPreview=artifactRelative;row.reviewEvidence={batchHash:current.batchHash,candidateId,artifactSha256:artifactHash};writeAt(r,"assets/history/_review/candidates.json",current);return artifactHash;}};
};
{const r=proofRoot(),put=(relative,value)=>{const file=path.join(r,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2));},request={schemaVersion:1,episode:"EP002",batchHash:"batch-frontier",pairs:[{name:"beat_one",candidateId:"provider:one"}]};put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash:"batch-frontier",items:{beat_one:{candidates:[{id:"provider:one"}]}}});put("assets/history/_review/frontier_expansion.json",request);const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T00:06:00.000Z",gapTaxonomy:{reviewNotCompleted:0}},job={episode:"EP002",state:{status:"failed-nonretryable",lastProgressStage:"S08",failure,terminalRecovery:{reason:"bounded S15 ledger-hydration frontier activation",attemptedAt:"2026-08-19T00:03:45.000Z",authorityCommit:"old-authority"},materializationRecovery:{stage:"S14",completedAt:"2026-08-18T17:00:47.734Z",requestSha256:"old-request-sha"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",outcomeRebind:{status:"applied",newBatchHash:"batch-frontier"},terminalMissRecovery:null,typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:0,checkpointMarkerAttempts:0,checkpointMarkerReplayAttempts:0,actionWindowAttempts:0}}}},authority={ok:true,commit:"new-frontier-bridge",pinnedAt:Date.parse("2026-08-19T00:07:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,true,"a newer delegated authority may consume a current post-frontier materialization request");assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 post-frontier materialization continuation","post-frontier continuation reason is explicit");assert.equal(terminalRepairEligibility(job,authority).eligible,false,"continuation requires the current request proof, not only typed state");put("assets/history/_review/frontier_expansion.json",{...request,batchHash:"stale-batch"});assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,false,"stale frontier requests cannot reopen S15");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot(),put=(relative,value)=>{const file=path.join(r,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2));},request={schemaVersion:1,episode:"EP002",batchHash:"batch-followup",pairs:[{name:"beat_one",candidateId:"provider:one"}]};put("assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash:"batch-followup",items:{beat_one:{candidates:[{id:"provider:one"}]}}});put("assets/history/_review/frontier_expansion.json",request);const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T00:21:39.000Z",gapTaxonomy:{reviewNotCompleted:0}},job={episode:"EP002",state:{status:"failed-nonretryable",failure,terminalRecovery:{reason:"bounded S15 post-frontier materialization continuation",attemptedAt:"2026-08-19T00:18:25.000Z",authorityCommit:"older-authority"},terminalRecoveryHistory:[],materializationRecovery:{stage:"S14",completedAt:"2026-08-19T00:18:00.000Z",requestSha256:"old-request-sha"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",outcomeRebind:{status:"applied",newBatchHash:"batch-followup"},terminalMissRecovery:null,typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:0,checkpointMarkerAttempts:0,checkpointMarkerReplayAttempts:0,actionWindowAttempts:0}}}},authority={ok:true,commit:"followup-authority",pinnedAt:Date.parse("2026-08-19T00:22:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 post-frontier materialization follow-up","one capped follow-up is allowed for a new current request");assert.equal(terminalRepairEligibility({...job,state:{...job.state,terminalRecoveryHistory:[{reason:"bounded S15 post-frontier materialization continuation"}]}},authority,{root:r}).eligible,false,"a second post-frontier follow-up is refused after the history guard");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();fs.writeFileSync(path.join(r,"proof.txt"),"proof");const tracker=beginStage("indexed-terminal",{root:r,episode:"EP777"});tracker.complete({evidence:["proof.txt"]});const journal=readStageJournal(r),indexed=journal.terminalIndex?.EP777?.["indexed-terminal"];assert.equal(indexed?.event,"completed","beginStage persists terminal completion outside rolling history");assert.equal(indexed?.evidence?.[0]?.sha256,sha256File(r,"proof.txt"),"terminal index retains producing evidence hash");fs.rmSync(r,{recursive:true,force:true});}
// A sandbox owner that cannot launch the reasoning engine releases exactly its own
// lease and exits watch ownership. A healthy replacement then takes the recorded
// handoff without deleting the lease or stealing any live, unreleased owner.
{const r=proofRoot(),put=(relative,value)=>{const file=path.join(r,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value));};put("production/inbox/sandbox-engine/n.mp3","audio");put("production/inbox/sandbox-engine/s.md","x".repeat(600));put("production/inbox/sandbox-engine/job.json",{jobId:"sandbox-engine",episode:"EP777",inputs:{audio:"n.mp3",script:"s.md"}});const workflow={id:"S06",outerSupervisor:{workflow:[{id:"author",kind:"author",artifact:"research/EP###/queries.json"}]}},sandbox=new AutopilotSupervisor({root:r,executor:{startup:()=>({ok:true}),resolve:()=>workflow},reasoningAdapter:{run:()=>({ok:false,classification:"engine-not-ready",error:"sandbox EPERM"})},instanceId:"sandbox-owner",processId:41001,isProcessAlive:()=>true});const result=sandbox.run({relinquishOnEngineNotReady:true});assert.equal(result.status,"relinquished","engine-not-ready owner relinquishes instead of remaining a watch blocker");const jobDir=path.join(r,"production/jobs","sandbox-engine"),ownerFile=path.join(jobDir,".supervisor-lease","owner.json"),released=JSON.parse(fs.readFileSync(ownerFile,"utf8"));assert.equal(released.released,true,"owner-controlled release is durable");assert.deepEqual(released.release,{instanceId:"sandbox-owner",pid:41001,leaseId:released.leaseId,reason:"engine-not-ready",releasedAt:released.release.releasedAt},"release records the actual owner, fence generation, and reason");assert.equal(JSON.parse(fs.readFileSync(path.join(jobDir,"job.json"),"utf8")).state.leaseRelease?.leaseId,released.leaseId,"owner-controlled handoff records the same fence generation in job state before relinquishing");const rival=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"healthy-owner",processId:41002,isProcessAlive:()=>true});assert.equal(rival.releaseLease(jobDir,"engine-not-ready"),null,"another live supervisor cannot release the owner's lease");assert.equal(rival.acquireLease(jobDir,{},racePolicy),true,"released live owner hands off without manual lease deletion");sandbox.heartbeat(jobDir);assert.equal(JSON.parse(fs.readFileSync(ownerFile,"utf8")).instanceId,"healthy-owner","released former owner cannot resume heartbeats after handoff");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot(),dir=path.join(r,"production/jobs","malformed-release");fs.mkdirSync(path.join(dir,".supervisor-lease"),{recursive:true});fs.writeFileSync(path.join(dir,".supervisor-lease","owner.json"),JSON.stringify({instanceId:"A",pid:42001,heartbeatAt:new Date().toISOString(),released:true,release:{instanceId:"B",pid:42001,reason:"engine-not-ready",releasedAt:new Date().toISOString()}}));const contender=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"B",processId:42002,isProcessAlive:()=>false});assert.equal(contender.acquireLease(dir,{},racePolicy),false,"PID-reuse or malformed release provenance fails closed");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot(),dir=path.join(r,"production/jobs","unknown-liveness");fs.mkdirSync(path.join(dir,".supervisor-lease"),{recursive:true});fs.writeFileSync(path.join(dir,".supervisor-lease","owner.json"),JSON.stringify({instanceId:"unknown",pid:43001,heartbeatAt:"1970-01-01T00:00:00.000Z"}));const contender=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"contender",processId:43002,now:()=>Date.parse("2026-08-14T00:00:00.000Z"),isProcessAlive:()=>true});assert.equal(contender.acquireLease(dir,{},racePolicy),true,"an expired heartbeat is reclaimable even when PID liveness is unknown");fs.rmSync(r,{recursive:true,force:true});}
const writeAt=(r,relative,value="{}")=>{const file=path.join(r,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value,null,2));};
const addAt=(r,id="proof-job",episode="EP777")=>{writeAt(r,`production/inbox/${id}/n.mp3`,`audio-${id}`);writeAt(r,`production/inbox/${id}/s.md`,"x".repeat(600));writeAt(r,`production/inbox/${id}/job.json`,{jobId:id,episode,inputs:{audio:"n.mp3",script:"s.md"}});};
const stage=id=>({id,unattended:{safe:true},stageRunnerName:id,name:id});
const jobAt=(r,id="proof-job")=>JSON.parse(fs.readFileSync(path.join(r,"production/jobs",id,"job.json"),"utf8"));
const bindProfilePackFixture=(r,channel="Portable Proof Channel")=>{const profile=`- Name: ${channel}\n- Audience: fixture\n`, intelligence={niche_id:"portable-proof",domain_strategy:"portable-proof",format_id:"fixture",profile_mix:{explainer:1},audience:{language:"en-US",region:"ZZ"}};writeAt(r,"production/CHANNEL_PROFILE.md",profile);writeAt(r,"build/intelligence/channel_profile.json",intelligence);writeAt(r,"build/intelligence/profile_pack_receipt.json",{schemaVersion:1,kind:"profile-pack-workspace-initialization",truthBoundary:"fixture workspace provenance only",realCanaryProof:false,packId:"portable-proof-pack",channelId:"portable-proof-channel",channelName:channel,packSha256:"a".repeat(64),sourceLabel:"fixture",creativeContractSha256:"b".repeat(64),initializedAt:"2026-09-03T00:00:00.000Z",outputs:[{path:"build/intelligence/channel_profile.json",sha256:sha256File(r,"build/intelligence/channel_profile.json")},{path:"production/CHANNEL_PROFILE.md",sha256:sha256File(r,"production/CHANNEL_PROFILE.md")}]});};
const bindProtectedEngineFixture=r=>{writeAt(r,"package.json",JSON.stringify({name:"portable-engine-fixture"}));writeAt(r,"build/gate_manifest.json",{commit:"c".repeat(40),files:{"package.json":sha256File(r,"package.json")}});};
// Identical batch/pair/request materialization in two bounded recovery generations must not reuse
// the first generation's immutable S15 dispatch receipt. The generation identity is additive to,
// not a replacement for, request SHA / batch / exact pair / artifact hash / route validation.
{
  const r=proofRoot(),job={episode:"EP002",jobId:"materialization-generation-seal"},candidateId="library:fixture-source";
  const fixture=installProductionMaterializationFixture(r,{episode:job.episode,allocationId:"beat_one",candidateId}),requestPath="assets/history/_review/frontier_expansion.json";
  writeAt(r,requestPath,{schemaVersion:1,episode:job.episode,batchHash:fixture.batchHash,pairs:[{name:"beat_one",candidateId}]});
  fixture.materialize();
  const requestSha256=sha256File(r,requestPath),stage={id:"S15",persistentSupervisor:{materializationRecovery:{stageId:"S14",requestFile:requestPath,maxAttempts:1}}};
  const recovery=generationId=>({stageId:"S14",requestSha256,batchHash:fixture.batchHash,pairs:[{name:"beat_one",candidateId}],attempts:1,maxAttempts:1,generationId});
  const first=sealMaterializationFollowupDispatch({root:r,job,stage,recovery:recovery("3".repeat(64))});
  const second=sealMaterializationFollowupDispatch({root:r,job,stage,recovery:recovery("4".repeat(64))});
  assert.ok(first&&second,"each exact bounded materialization generation mints a valid strict dispatch seal");
  assert.notEqual(first.recoveryId,second.recoveryId,"generation identity prevents immutable dispatch-path collision when all material inputs repeat");
  assert.notEqual(first.recoveryToken,second.recoveryToken,"generation identity separates subsequent S15 workflow rows without weakening exact material checks");
  assert.equal(first.summary.materializationRequestSha256,second.summary.materializationRequestSha256,"generation separation does not alter the exact request SHA binding");
  assert.equal(first.summary.batchHash,second.summary.batchHash,"generation separation does not alter candidate-batch binding");
  assert.deepEqual(first.summary.units.map(row=>[row.allocationId,row.candidateId,row.artifactHash]),second.summary.units.map(row=>[row.allocationId,row.candidateId,row.artifactHash]),"generation separation preserves exact pair and artifact-hash bindings");
  fs.rmSync(r,{recursive:true,force:true});
}
// Fresh prospective bootstrap requires verified ProfilePack provenance. Raw profile/intelligence
// files alone cannot mint pre-S01 context or a reservation, even when the job looks production-like.
{const r=proofRoot(),id="raw-profile-no-receipt",episode="EP780";addAt(r,id,episode);writeAt(r,"production/CHANNEL_PROFILE.md","- Name: Unverified Channel\n");writeAt(r,"build/intelligence/channel_profile.json",{niche_id:"unverified",domain_strategy:"unverified",format_id:"fixture",audience:{language:"en",region:"ZZ"}});const sup=new AutopilotSupervisor({root:r,executor:{startup:()=>({ok:true,startupStages:["S02","S03","S04"]}),resolve:()=>null},reasoningAdapter:{run:()=>({ok:true})}});sup.run({episode,jobId:id});const job=jobAt(r,id);assert.equal(job.state.productionProof?.context,null,"raw profile files without a valid ProfilePack receipt cannot mint production-proof context");assert.deepEqual(job.state.productionProof?.stagesObserved||[],[],"unverified profile files cannot mint S01-S04 proof stages");assert.equal(fs.existsSync(path.join(r,"production/reservations",episode,"reservation.json")),false,"unverified profile files cannot trigger explicit reservation bootstrap");fs.rmSync(r,{recursive:true,force:true});}
// A pre-existing schema-v3 intake may remain visible as historical context, but without a verified
// ProfilePack receipt it still cannot authorize a new reservation or S01 bootstrap.
{const r=proofRoot(),id="stale-intake-no-receipt",episode="EP784",channel="Historical Channel";addAt(r,id,episode);const profile=`- Name: ${channel}\n`;writeAt(r,"production/CHANNEL_PROFILE.md",profile);writeAt(r,"build/intelligence/channel_profile.json",{niche_id:"historical",domain_strategy:"historical",format_id:"fixture",audience:{language:"en",region:"ZZ"}});writeAt(r,`build/intake/${episode}.json`,{schemaVersion:3,episode,channel,profile:{path:"production/CHANNEL_PROFILE.md",sha256:sha256File(r,"production/CHANNEL_PROFILE.md"),channel},inputs:{audio:{sha256:"a".repeat(64)},script:{sha256:"b".repeat(64)}},supervisor:{jobId:id}});const sup=new AutopilotSupervisor({root:r,executor:{startup:()=>({ok:true,startupStages:["S02","S03","S04"]}),resolve:()=>null},reasoningAdapter:{run:()=>({ok:true})}});sup.run({episode,jobId:id});const job=jobAt(r,id);assert.equal(job.state.productionProof?.context?.channel,channel,"historical intake context remains observable rather than erased");assert.equal(job.state.productionProof?.stagesObserved.includes("S01"),false,"historical intake without ProfilePack receipt cannot bootstrap S01");assert.equal(fs.existsSync(path.join(r,"production/reservations",episode,"reservation.json")),false,"historical intake without ProfilePack receipt cannot create a prospective reservation");fs.rmSync(r,{recursive:true,force:true});}
// Even with a valid ProfilePack receipt, a stale same-job intake from a different channel/profile
// is historical/foreign context and cannot authorize a fresh reservation or S01 bootstrap.
{const r=proofRoot(),id="stale-intake-profilepack-mismatch",episode="EP787",channel="Portable Proof Channel";addAt(r,id,episode);bindProfilePackFixture(r,channel);bindProtectedEngineFixture(r);writeAt(r,`build/intake/${episode}.json`,{schemaVersion:3,episode,channel:"Foreign Historical Channel",profile:{path:"production/CHANNEL_PROFILE.md",sha256:"e".repeat(64),channel:"Foreign Historical Channel"},inputs:{audio:{sha256:"a".repeat(64)},script:{sha256:"b".repeat(64)}},supervisor:{jobId:id}});const sup=new AutopilotSupervisor({root:r,executor:{startup:()=>({ok:true,startupStages:["S02","S03","S04"]}),resolve:()=>null},reasoningAdapter:{run:()=>({ok:true})}});sup.run({episode,jobId:id});const job=jobAt(r,id);assert.equal(job.state.productionProof?.context?.channel,"Foreign Historical Channel","stale intake context remains visible as historical evidence");assert.equal(job.state.productionProof?.stagesObserved.includes("S01"),false,"ProfilePack mismatch prevents fresh S01 bootstrap");assert.equal(fs.existsSync(path.join(r,"production/reservations",episode,"reservation.json")),false,"ProfilePack mismatch prevents fresh explicit reservation");fs.rmSync(r,{recursive:true,force:true});}
// An interrupted explicit-reservation staging directory is invisible to the authoritative episode
// namespace. A fresh verified job can still atomically publish its exact reservation on restart.
{const r=proofRoot(),id="atomic-reservation-restart",episode="EP785",policy=readAt(r,"production/SUPERVISOR_POLICY.json");const hidden=path.join(r,"production","reservations",`.reservation-${episode}-interrupted`);fs.mkdirSync(hidden,{recursive:true});writeAt(r,`production/reservations/.reservation-${episode}-interrupted/reservation.json`,{episode,jobId:id,reservedAt:"2026-09-03T00:00:00.000Z"});const sup=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{}});assert.equal(sup.reserve(policy,{jobId:id,episode}),episode,"hidden interrupted staging does not strand explicit reservation publication");assert.equal(readAt(r,`production/reservations/${episode}/reservation.json`).jobId,id,"atomic explicit reservation publishes the exact job owner despite stale hidden staging");assert.equal(sup.reserve(policy,{jobId:id,episode}),episode,"exact same explicit reservation is restart-idempotent");fs.rmSync(r,{recursive:true,force:true});}// With a verified ProfilePack receipt, the supervisor owns S01 before startup. A generic startup
// {ok:true} without exact stage attestation cannot invent S02-S04.
{const r=proofRoot(),id="attestation-required",episode="EP781";addAt(r,id,episode);bindProfilePackFixture(r);bindProtectedEngineFixture(r);const sup=new AutopilotSupervisor({root:r,executor:{startup:()=>({ok:true}),resolve:()=>null},reasoningAdapter:{run:()=>({ok:true})}});const result=sup.run({episode,jobId:id}),job=jobAt(r,id);assert.equal(result.status,"repair-required","fresh startup without exact S02-S04 attestation fails closed");assert.deepEqual(job.state.productionProof.stagesObserved,["S01"],"missing startup attestation records only the real supervisor-owned S01 boundary");assert.equal(job.state.productionProof.stageSequenceBreach,false,"truthful S01-only bootstrap does not create a sequence breach");assert.equal(readAt(r,`production/reservations/${episode}/reservation.json`).jobId,id,"verified fresh context owns an exact explicit reservation before startup");fs.rmSync(r,{recursive:true,force:true});}
// Exact stage attestation allows a fresh portable job to record S01-S04 in order. This test is
// channel-neutral and therefore guards against Grocery-specific bootstrap coupling.
{const r=proofRoot(),id="portable-fresh-bootstrap",episode="EP782";addAt(r,id,episode);bindProfilePackFixture(r,"Documentary Alpha");bindProtectedEngineFixture(r);let calls=0;const sup=new AutopilotSupervisor({root:r,executor:{startup:()=>{calls++;return {ok:true,startupStages:["S02","S03","S04"]};},resolve:()=>null},reasoningAdapter:{run:()=>({ok:true})}});sup.run({episode,jobId:id});const job=jobAt(r,id);assert.equal(calls,1,"fresh portable startup executes once");assert.deepEqual(job.state.productionProof.stagesObserved.slice(0,4),["S01","S02","S03","S04"],"verified non-Grocery bootstrap records canonical S01-S04 proof prefix");assert.equal(job.state.productionProof.context.channel,"Documentary Alpha","fresh bootstrap derives channel identity from the verified ProfilePack rather than Grocery semantics");assert.equal(job.state.productionProof.stageSequenceBreach,false,"canonical fresh bootstrap prefix remains sequence-clean");assert.equal(job.state.productionProof.sourceDrift,false,"fresh bootstrap starts only on an aligned protected-engine identity");fs.rmSync(r,{recursive:true,force:true});}
// A successful S04 package attestation is not enough if the intake identity diverges from the S0
// ProfilePack context. The supervisor detects proof drift and refuses startupComplete/S05.
{const r=proofRoot(),id="fresh-context-drift",episode="EP786";addAt(r,id,episode);bindProfilePackFixture(r,"Stable Channel");bindProtectedEngineFixture(r);const sup=new AutopilotSupervisor({root:r,executor:{startup:()=>{writeAt(r,`build/intake/${episode}.json`,{schemaVersion:3,episode,channel:"Drifted Channel",profile:{path:"production/CHANNEL_PROFILE.md",sha256:"d".repeat(64),channel:"Drifted Channel"},inputs:{audio:{sha256:"a".repeat(64)},script:{sha256:"b".repeat(64)}},supervisor:{jobId:id}});return {ok:true,startupStages:["S02","S03","S04"]};},resolve:()=>null},reasoningAdapter:{run:()=>({ok:true})}});const result=sup.run({episode,jobId:id}),job=jobAt(r,id);assert.equal(result.reason,"fresh-startup-context-drift","S04 context drift fails closed before downstream recovery");assert.equal(job.state.productionProof.contextDrift,true,"S04 context mismatch is retained in prospective proof");assert.notEqual(job.state.startupComplete,true,"known-disqualified bootstrap cannot be marked startup-complete");assert.equal(job.state.failure?.stage,"S04","context drift is pinned to the S04 intake reconciliation boundary");fs.rmSync(r,{recursive:true,force:true});}
// Legacy/mid-episode jobs remain disqualified as historical state; they are never backfilled with
// an invented S01 prefix merely because a valid ProfilePack is present now.
{const r=proofRoot(),id="legacy-midstage-no-backfill",episode="EP783";addAt(r,id,episode);bindProfilePackFixture(r);bindProtectedEngineFixture(r);const file=path.join(r,"production/inbox",id,"job.json"),manifest=JSON.parse(fs.readFileSync(file,"utf8"));manifest.state={status:"claimed",startupComplete:true,lastProgressStage:"S15",counters:{S15:{retries:0,noProgress:0}}};fs.writeFileSync(file,JSON.stringify(manifest));const sup=new AutopilotSupervisor({root:r,executor:{resolve:()=>null},reasoningAdapter:{run:()=>({ok:true})}});sup.run({episode,jobId:id});const job=jobAt(r,id),observed=job.state.productionProof?.stagesObserved||[];assert.equal(observed.includes("S15"),true,"legacy mid-episode state remains visible as historical proof evidence");assert.equal(observed.includes("S01"),false,"legacy mid-episode state is never backfilled with S01");assert.equal(job.state.productionProof.stageSequenceBreach,true,"legacy mid-episode proof remains truthfully disqualified");assert.equal(fs.existsSync(path.join(r,"production/reservations",episode,"reservation.json")),false,"legacy mid-episode state does not acquire a new prospective reservation");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();addAt(r,"a-foreign","EP778");addAt(r,"z-requested","EP777");let position=0;const stages=[stage("S06"),stage("S07")],executor={startup:()=>({ok:true}),resolve:()=>stages[position],runRecoveryStep:()=>{position++;return {ok:true};}},supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}});const all=supervisor.inspectJobs();assert.deepEqual(all.jobs.map(row=>[row.location,row.job.jobId]),[["inbox","a-foreign"],["inbox","z-requested"]],"pure multi-job inspection returns every unfinished job in deterministic order");const inspected=supervisor.inspectBoundary({episode:"EP777"});assert.equal(inspected.job.jobId,"z-requested","episode-scoped inspection selects the requested job rather than filesystem-first foreign work");assert(fs.existsSync(path.join(r,"production/inbox/a-foreign"))&&fs.existsSync(path.join(r,"production/inbox/z-requested")),"pure multi-job/scoped inspection mutates neither inbox job");const ran=supervisor.run({episode:"EP777",jobId:"z-requested"});assert.equal(ran.status,"progressed","scoped run advances the inspected requested job");assert(fs.existsSync(path.join(r,"production/inbox/a-foreign")),"scoped run leaves foreign job unclaimed");assert(fs.existsSync(path.join(r,"production/jobs/z-requested")),"scoped run claims only its pinned job");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();addAt(r,"same-a","EP777");addAt(r,"same-b","EP777");const supervisor=new AutopilotSupervisor({root:r,executor:{resolve:()=>stage("S06")},reasoningAdapter:{}});assert.throws(()=>supervisor.inspectBoundary({episode:"EP777"}),/multiple unfinished jobs match/,"episode-only inspection fails closed when multiple unfinished jobs share the episode");assert.equal(supervisor.inspectBoundary({episode:"EP777",jobId:"same-b"}).job.jobId,"same-b","jobId disambiguates an exact multi-job scope without mutation");fs.rmSync(r,{recursive:true,force:true});}
{
  const r = proofRoot();
  const delegation = {
    schemaVersion: 1,
    status: "active",
    authority: "delegated-by-user",
    authorizedBy: "user",
    delegationId: "build-s15-transmission-fixture",
    capabilities: [],
    approvals: [],
    mediaReviewTransmission: {
      schemaVersion: 1,
      enabled: true,
      authority: "delegated-by-user",
      authorizedBy: "user",
      delegationId: "build-s15-transmission-fixture",
      episodeScope: ["EP002"],
      allowedPurposes: ["candidate-review"],
      allowedProviders: ["alibaba"],
    },
  };
  writeAt(r, "build/runtime/build_delegation.json", delegation);
  const authorized = s15CandidateReviewTransmissionEligibility({root: r, episode: "EP002"});
  assert.equal(authorized.eligible, true, "S15 transmission preflight recognizes exact active episode/purpose/provider scope");
  assert.deepEqual(authorized.authorizedProviders, ["alibaba"], "S15 transmission preflight reports only the authorized provider");
  writeAt(r, "build/runtime/build_delegation.json", {...delegation, mediaReviewTransmission: {...delegation.mediaReviewTransmission, enabled: false}});
  const denied = s15CandidateReviewTransmissionEligibility({root: r, episode: "EP002"});
  assert.equal(denied.eligible, false, "S15 transmission preflight denies a revoked scope before any worker can run");
assert.match(supervisorSource, /deferred-transmission-authorization/, "unauthorized S15 frontier resumes use a typed transmission defer");
assert.equal((supervisorSource.match(/const localNoEgress = !transmission\.eligible && build1QualificationFixtureReviewNoEgressEligibility/g) || []).length, 3,
  "both generic S15 continuation/frontier transmission preflights must admit the exact seeded local/no-egress reviewer before parking for network authority");
assert.match(supervisorSource, /workerCalls: 0/, "unauthorized S15 frontier resumes record zero worker calls");
assert.match(supervisorSource, /workflow-order-not-ready/, "a failed prior S15 workflow order is reconstructed only through the typed continuation boundary");
assert.match(supervisorSource, /s15-recovery-/, "S15 recovery workflow identities carry an explicit recovery token");
assert.match(supervisorSource, /rebindExactS15SummarySeal/, "activated exact S15 summaries use the canonical pair-bound seal refresh");
assert.match(supervisorSource, /exact-s15-summary-seal-refresh-failed/, "summary seal drift remains a typed fail-closed boundary");
assert.match(supervisorSource, /terminalRecoveryProgress: \{stage: "S15", activatedAt: this\.timestamp\(\), manifestPath: checked\.manifestPath,/, "activated exact S15 progress persists its current manifest path for restart identity");
assert.match(supervisorSource, /terminalRecoveryHistory: history/, "summary rebind preserves the stale receipt before updating current identity");
assert.match(reviewSource, /ensureQualificationExactDispatchSummary/, "hermetic qualification can seal an unsealed exact frontier before --frontier review without widening real continuations");
  fs.rmSync(r, {recursive: true, force: true});
}
// A legacy S15 claim-ceiling failure may be bridged only when the exact current
// tokenized workflow order, preserved typed lineage, and completed source-review
// receipt all bind the same 14-pair-style frontier. The bridge still stops at the
// transmission preflight when no media authority exists.
{
  const r = proofRoot();
  const episode = "EP002", jobId = "claim-compat", batchHash = "a".repeat(64);
  const oldAuthority = "b".repeat(40), failureFingerprint = "c".repeat(64);
  const orderId = "WO-EP002-S15-RUN_STAGE_WORKFLOW-compat";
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
  assert.match(supervisorSource, /const recoveryAnchor = eligibility\.activatedExactResume\?\.typedFailure \|\| eligibility\.workflowClaimFailureCompatibility\?\.failure \|\| previous/, "terminal receipts bind activated exact recovery lineage before workflow compatibility");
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
  addAt(r, "terminal-cursor-projection", "EP002");
  const inbox = path.join(r, "production/inbox/terminal-cursor-projection");
  const dir = path.join(r, "production/jobs/terminal-cursor-projection");
  fs.mkdirSync(path.dirname(dir), {recursive: true});
  fs.renameSync(inbox, dir);
  writeAt(r, "assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash: "terminal-batch", items: {beat_one: {candidates: [{id: "fixture:one"}]}}});
  writeAt(r, "assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP002", batchHash: "terminal-batch", gaps: [{name: "beat_one", source: "review-quality", reason: "semantic residual"}]});
  writeAt(r, "assets/history/_review/typed_review_gap_recovery.json", {schemaVersion: 1, episode: "EP002", batchHash: "terminal-batch", queues: {semantic: [{name: "beat_one"}]}});
  writeAt(r, "assets/history/_review/frontier_expansion.json", {schemaVersion: 1, episode: "EP002", batchHash: "terminal-batch", pairs: []});
  writeAt(r, "build/runtime/build_delegation.json", {schemaVersion: 1, status: "active", authority: "delegated-by-user", authorizedBy: "user", delegationId: "terminal-frontier-fixture", capabilities: [], approvals: [], mediaReviewTransmission: {schemaVersion: 1, enabled: true, authority: "delegated-by-user", authorizedBy: "user", delegationId: "terminal-frontier-fixture", episodeScope: ["EP002"], allowedPurposes: ["candidate-review"], allowedProviders: ["alibaba"]}});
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
  const terminalWorkOrders = loadWorkOrderStore({root: r, episode: "EP002", jobId: "terminal-cursor-projection"});
  assert.equal(Object.values(terminalWorkOrders.orders || {}).filter(order => order.status === WorkOrderState.READY).length, 0, "typed S15 exhaustion leaves no ready work orders");
  assert.equal(terminalWorkOrders.frontierSeals?.length, 1, "typed S15 exhaustion records one immutable frontier seal");
  fs.rmSync(r, {recursive: true, force: true});

  const projectionFailureRoot = proofRoot();
  addAt(projectionFailureRoot, "terminal-cursor-refresh-failure", "EP002");
  const projectionFailureInbox = path.join(projectionFailureRoot, "production/inbox/terminal-cursor-refresh-failure");
  const projectionFailureDir = path.join(projectionFailureRoot, "production/jobs/terminal-cursor-refresh-failure");
  fs.mkdirSync(path.dirname(projectionFailureDir), {recursive: true});
  fs.renameSync(projectionFailureInbox, projectionFailureDir);
  const projectionFailureJob = jobAt(projectionFailureRoot, "terminal-cursor-refresh-failure");
  projectionFailureJob.state = {status: "failed-nonretryable", failure: {classification: "review-resourcing-exhausted", stage: "S15", message: "primary S15 stop", recordedAt: "2026-08-21T09:00:00.000Z"}};
  fs.writeFileSync(path.join(projectionFailureDir, "job.json"), JSON.stringify(projectionFailureJob, null, 2));
  const projectionSupervisor = new AutopilotSupervisor({root: projectionFailureRoot, executor: {refreshCursor: () => ({ok: false, classification: "engine-not-ready", error: "cursor unavailable"})}, reasoningAdapter: {run: () => ({ok: true})}});
  assert.equal(projectionSupervisor.acquireLease(projectionFailureDir, projectionFailureJob, {leaseTimeoutSeconds: 30}), true, "direct terminal cursor projection fixture owns its lease before mutating job state");
  const projectionResult = projectionSupervisor.refreshCursorAfterTerminalFailure({dir: projectionFailureDir, job: projectionFailureJob, boundary: stage("S15"), reason: "typed S15 frontier exhaustion"});
  const projectionAfter = jobAt(projectionFailureRoot, "terminal-cursor-refresh-failure");
  assert.equal(projectionResult.ok, false, "cursor refresh failure is surfaced as a typed control-plane failure");
  assert.equal(projectionAfter.state.status, "failed-nonretryable", "cursor refresh failure does not reopen or roll back the terminal job");
  assert.equal(projectionAfter.state.failure.message, "primary S15 stop", "cursor refresh failure cannot replace the primary production cause");
  assert.equal(projectionAfter.state.projectionFailure.classification, "cursor-projection-failed", "projection failure is recorded separately");
  assert.equal(projectionAfter.state.projectionFailure.underlyingClassification, "engine-not-ready", "projection failure retains its underlying typed cause");
  fs.rmSync(projectionFailureRoot, {recursive: true, force: true});

  const terminalResumeRoot = proofRoot();
  addAt(terminalResumeRoot, "terminal-resume-reconcile", "EP002");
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
    episode: "EP002",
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
// S14/S15 evidence. These fixtures never touch the real EP002 runtime files.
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
  writeAt(r, "build/episode_cursor.json", {schemaVersion: 2, episode: "EP002", stage: {id: "S15", status: "FAILED_RETRYABLE", nextStageId: "S16", exactCommand: "npm run history:review -- EP002"}, recovery: {lastValidCompleted: {id: "S14", name: "review-artifacts"}, episodeEvidenceValid: true, engineGateReady: true}, contextFiles: {requiredNow: ["assets/history/_review/selections.json", "assets/history/_review/review_attestation.json"]}});
  writeAt(r, "assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash, items: {beat_one: {candidates: []}}});
  writeAt(r, "assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP002", batchHash, candidateVerdicts: {}});
  writeAt(r, "assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP002", batchHash, gaps: []});
  const authority = {ok: true, commit: "new-legacy-s15-contract", pinnedAt: Date.parse("2026-08-20T19:04:51.779Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test"};
  const job = {episode: "EP002", state};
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
  writeAt(r, "build/episode_cursor.json", {schemaVersion: 2, episode: "EP002", stage: {id: "S15", status: "FAILED_RETRYABLE", nextStageId: "S16"}, recovery: {lastValidCompleted: {id: "S13", name: "wrong-boundary"}, episodeEvidenceValid: false, engineGateReady: true}, contextFiles: {requiredNow: ["assets/history/_review/selections.json", "assets/history/_review/review_attestation.json"]}});
  assert.equal(legacyS15FailureProvenanceEligibility({root: r, job: invalidS14, authority}).eligible, false, "invalid S14 evidence prevents legacy S15 recovery");
  writeAt(r, "build/episode_cursor.json", {schemaVersion: 2, episode: "EP002", stage: {id: "S16", status: "COMPLETED", nextStageId: "S17"}, recovery: {lastValidCompleted: {id: "S15", name: "media-review"}, episodeEvidenceValid: true, engineGateReady: true}, contextFiles: {requiredNow: []}});
  assert.equal(legacyS15FailureProvenanceEligibility({root: r, job, authority}).eligible, false, "later-stage cursor evidence prevents legacy S15 recovery");
  fs.rmSync(r, {recursive: true, force: true});
}

// The supervisor, rather than a direct S15 command, consumes the legacy authorization and
// records the new proof on the recovery receipt while preserving the old failure fields.
{
  const r = proofRoot();
  const batchHash = "c".repeat(64);
  addAt(r, "legacy-s15-supervisor", "EP002");
  const inbox = path.join(r, "production/inbox", "legacy-s15-supervisor");
  const dir = path.join(r, "production/jobs", "legacy-s15-supervisor");
  fs.mkdirSync(path.dirname(dir), {recursive: true});
  fs.renameSync(inbox, dir);
  writeAt(r, "build/gate_manifest.json", {schemaVersion: 1, commit: "new-legacy-s15-contract", pinnedAt: "2026-08-20T19:04:51.779Z", pinnedBy: "agent", authority: "delegated-by-user", delegationId: "build-delegation-test", recoveryCapabilities: ["production-recovery"], reapproval: {kind: "delegated-build"}});
  writeAt(r, "build/episode_cursor.json", {schemaVersion: 2, episode: "EP002", stage: {id: "S15", status: "FAILED_RETRYABLE", nextStageId: "S16"}, recovery: {lastValidCompleted: {id: "S14"}, episodeEvidenceValid: true, engineGateReady: true}, contextFiles: {requiredNow: ["assets/history/_review/selections.json", "assets/history/_review/review_attestation.json"]}});
  writeAt(r, "assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash, items: {beat_one: {candidates: []}}});
  writeAt(r, "assets/history/_review/selections.json", {schemaVersion: 2, episode: "EP002", batchHash, candidateVerdicts: {}});
  writeAt(r, "assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP002", batchHash, gaps: []});
  const failure = {classification: "review-resourcing-exhausted", stage: "S15", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-19T15:10:06.067Z"};
  const job = jobAt(r, "legacy-s15-supervisor");
  job.episode = "EP002";
  job.state = {status: "failed-nonretryable", startupComplete: true, lastProgressStage: "S14", failure, terminalRecovery: {stage: "S15", reason: "bounded S15 action-window existing-pool materialization", authorityCommit: "older-authority", authorityPinnedAt: "2026-08-19T15:05:39.612Z", failureRecordedAt: "2026-08-19T14:46:53.536Z", failureEngineCommit: null, failureFingerprint: "d".repeat(64)}, qualityGapRecovery: {batchHash, typedRecovery: {status: "exhausted", assignmentActionAttempts: 1, actionWindowAttempts: 1, actionWindowPoolMaterializationAttempts: 1}}};
  fs.writeFileSync(path.join(dir, "job.json"), JSON.stringify(job, null, 2));
  const calls = [];
  const retryStage = {id: "S15", retryIdentity: "media-review", persistentSupervisor: {workflow: [{id: "review", kind: "provider-review", packageScript: "media:review:llm", args: []}]}};
  const supervisor = new AutopilotSupervisor({root: r, gitHead: "new-legacy-s15-contract", executor: {resolve: () => retryStage, runPackage: ({script}) => {calls.push(script); return {ok: true};}}, reasoningAdapter: {run: () => ({ok: true})}});
  const result = supervisor.run();
  const after = jobAt(r, "legacy-s15-supervisor");
  assert.equal(result.status, "no-progress", "supervisor consumes legacy authorization and resumes the current S15 boundary");
  assert.deepEqual(calls, ["media:review:llm"], "legacy recovery invokes S15 through the supervisor exactly once");
  assert.equal(after.state.terminalRecovery.reason, "bounded S15 legacy provenance recovery", "new recovery receipt records the bounded legacy reason");
  assert.equal(after.state.terminalRecovery.legacyProvenance.newAuthorityCommit, "new-legacy-s15-contract", "new recovery receipt records the authorizing commit");
  assert.equal(after.state.failure, null, "successful supervisor retry clears only the current failure");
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
  {const r=proofRoot();addAt(r,"cursor-before-fail");let executions=0;const current=stage("CURSOR-BLOCKED"),executor={startup:()=>({ok:true}),resolve:()=>current,refreshCursor:()=>({ok:false,classification:"engine-not-ready",error:"cursor unavailable"}),runRecoveryStep:()=>{executions++;return {ok:true};}};const supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>{throw new Error("no reasoning");}}});assert.equal(supervisor.run().reason,"cursor-refresh-before-boundary","cursor failure blocks before producer execution");assert.equal(executions,0,"pre-boundary cursor failure runs no producer");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot();addAt(r,"cursor-after-fail");let position=0,executions=0,refreshes=0;const stages=[stage("CURSOR-DONE"),stage("CURSOR-NEXT")],executor={startup:()=>({ok:true}),resolve:()=>stages[position],refreshCursor:()=>++refreshes===2?{ok:false,classification:"engine-not-ready",error:"post-boundary cursor unavailable"}:{ok:true},runRecoveryStep:()=>{executions++;position++;return {ok:true};}};const supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>{throw new Error("no reasoning");}}});assert.equal(supervisor.run().reason,"cursor-refresh-after-boundary","post-boundary cursor failure is recorded explicitly");assert.equal(jobAt(r,"cursor-after-fail").state.failure.completedStage,"CURSOR-DONE","completed producer is durable despite cursor failure");assert.equal(supervisor.run().status,"progressed","next run refreshes the cursor before continuing");assert.equal(executions,2,"post-boundary cursor recovery advances the next stage without repeating the completed producer");fs.rmSync(r,{recursive:true,force:true});}

  {const r=proofRoot();addAt(r,"startup-launch","EP801");const supervisor=new AutopilotSupervisor({root:r,executor:{startup:()=>({ok:false,classification:"engine-not-ready",error:"prepare:episode launch failed [EINVAL]"})},reasoningAdapter:{}});assert.equal(supervisor.run().status,"blocked-infrastructure","47 startup launch failure blocks infrastructure");assert.equal(jobAt(r,"startup-launch").state.failure.classification,"engine-not-ready","48 startup launch classification remains truthful");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot();addAt(r,"startup-episode","EP802");const supervisor=new AutopilotSupervisor({root:r,executor:{startup:()=>({ok:false,classification:"episode-repairable",error:"prepare:episode exit 1"})},reasoningAdapter:{}});assert.equal(supervisor.run().status,"repair-required","49 genuine startup package failure needs repair");assert.equal(jobAt(r,"startup-episode").state.failure.classification,"episode-repairable","50 genuine package failure retains episode classification");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot();addAt(r,"startup-memory","EP803");let now=Date.parse("2026-09-03T14:12:29.000Z"),startupCalls=0,stageCalls=0;const fingerprint="memory-static-startup";const supervisor=new AutopilotSupervisor({root:r,now:()=>now,executor:{startupFingerprint:()=>({fingerprint,evidence:{gateManifest:"fixture"}}),startup:()=>{startupCalls++;return startupCalls===1?{ok:false,classification:"host-resource-blocked",error:"S03 preflight blocked: available memory below 2 GiB",fingerprint}:{ok:true};},resolve:()=>stage(stageCalls ? "AFTER-MEMORY-NEXT" : "AFTER-MEMORY"),runRecoveryStep:()=>{stageCalls++;return {ok:true};}},reasoningAdapter:{run:()=>{throw new Error("no reasoning");}}});const first=supervisor.run();assert.equal(first.status,"blocked-infrastructure","low-memory startup parks as infrastructure without weakening S03");assert.equal(statusForFailure("host-resource-blocked"),"blocked-infrastructure","typed host resource failure is nonterminal");assert.equal(startupCalls,1,"first low-memory observation executes preflight exactly once");const parked=jobAt(r,"startup-memory").state;assert.equal(parked.startupFailure.classification,"host-resource-blocked","startup preserves the typed resource failure");assert.equal(parked.blockedExternal.kind,"startup-host-resource","resource blocker is durable");assert.equal(parked.blockedExternal.capability,"available-memory","resource blocker names the actual capacity");const due=Date.parse(parked.blockedExternal.nextProbeAt);assert.equal(due,now+15*60*1000,"low-memory blocker schedules a bounded 15-minute reprobe");const dormant=supervisor.run();assert.equal(dormant.status,"blocked-infrastructure","resource block stays dormant before its reprobe window");assert.equal(startupCalls,1,"dormant resource block does not hot-loop preflight");now=due+1;const recovered=supervisor.run();assert.equal(recovered.status,"progressed","recovered host memory re-enters startup despite unchanged static inputs");assert.equal(startupCalls,2,"expired resource block re-probes S03 instead of latching unchanged-startup-failure");assert.equal(stageCalls,1,"successful re-probe may continue only after startup passes");const after=jobAt(r,"startup-memory").state;assert.equal(after.startupFailure,null,"successful resource recovery clears startup failure");assert.equal(after.blockedExternal,null,"successful resource recovery clears the host-resource park");fs.rmSync(r,{recursive:true,force:true});}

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
  {const r=proofRoot(),controlDir=path.join(r,"production/jobs/codespace-build1-writer-lease"),ownerFile=path.join(controlDir,".supervisor-lease/owner.json"),owner={instanceId:"codespace-build1-validate",pid:79347,heartbeatAt:"2026-08-31T12:09:58.426Z"};fs.mkdirSync(path.dirname(ownerFile),{recursive:true});fs.writeFileSync(ownerFile,JSON.stringify(owner));const before=fs.readFileSync(ownerFile);const supervisor=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},isProcessAlive:()=>false});assert.equal(supervisor.run().status,"idle","hidden-only engineering writer lease is outside production job discovery");assert.deepEqual(fs.readFileSync(ownerFile),before,"production discovery never rewrites engineering lease evidence");assert.equal(fs.existsSync(path.join(controlDir,"job.json")),false,"engineering writer lease never receives a fabricated production manifest");fs.rmSync(r,{recursive:true,force:true});}
  {const r=proofRoot(),owners=[{name:"aaa-live-writer-lease",value:{instanceId:"live",pid:111,heartbeatAt:new Date().toISOString()}},{name:"aab-stale-writer-lease",value:{instanceId:"stale",pid:222,heartbeatAt:"1970-01-01T00:00:00.000Z"}},{name:"aac-malformed-writer-lease",raw:'{"instanceId":'}];for(const row of owners){const file=path.join(r,"production/jobs",row.name,".supervisor-lease/owner.json");fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,row.raw??JSON.stringify(row.value));}addAt(r,"zzz-real-job");let calls=0,pos=0;const supervisor=new AutopilotSupervisor({root:r,isProcessAlive:pid=>pid===111,reasoningAdapter:{run:()=>{throw new Error("no reasoning");}},executor:{startup:()=>({ok:true}),resolve:()=>pos?null:stage("REAL"),runRecoveryStep:()=>{calls++;pos++;return {ok:true};}}});assert.equal(supervisor.run().status,"progressed","live stale and malformed control-plane leases cannot suppress a real production job");assert.equal(calls,1,"real production job remains discoverable exactly once beside control-plane leases");assert(fs.existsSync(path.join(r,"production/jobs/zzz-real-job/job.json")),"real job is claimed normally beside control-plane leases");for(const row of owners)assert.equal(fs.existsSync(path.join(r,"production/jobs",row.name,"job.json")),false,`${row.name} is never converted into production state`);fs.rmSync(r,{recursive:true,force:true});}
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
{const r=proofRoot();addAt(r,"materialization-provider-defer","EP002");const candidateId="library:fixture-source",fixture=installProductionMaterializationFixture(r,{episode:"EP002",allocationId:"beat_one",candidateId}),batchHash=fixture.batchHash,requestPath="assets/history/_review/frontier_expansion.json",s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}] }},s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{materializationRecovery:{stageId:"S14",requestFile:requestPath,maxAttempts:1},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s14,s15]});writeAt(r,requestPath,{schemaVersion:1,episode:"EP002",batchHash,pairs:[{name:"beat_one",candidateId}]});const calls=[];let reviewCalls=0;const executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{calls.push(call.script);if(call.script==="media:review:llm"){reviewCalls+=1;if(reviewCalls===1){writeAt(r,requestPath,{schemaVersion:1,episode:"EP002",batchHash,pairs:[{name:"beat_one",candidateId}],requestId:"fresh-frontier"});return {ok:false,status:"deferred-rate-limit",nextEligibleAt:new Date(Date.now()+60000).toISOString(),provider:"alibaba",reason:"fixture rate limit"};}return {ok:true};}if(call.script==="history:strips"){fixture.materialize();return {ok:true};}return {ok:false,classification:"test-unexpected",error:call.script};}};const supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}}),result=supervisor.run();assert.equal(result.status,"progressed","frontier materializes before a provider-deferred review is parked");assert.deepEqual(calls,["media:review:llm","history:strips"],"provider-deferred review is followed by its declared S14 materialization");const state=jobAt(r,"materialization-provider-defer").state,marker=readAt(r,"assets/history/_review/typed_frontier_review.json"),job={episode:"EP002",jobId:"materialization-provider-defer",state};assert.equal(state.materializationRecovery.stage,"S14","materialization recovery is durably recorded");assert.equal(state.materializationRecovery.reviewPending,true,"materialization recovery records the exact pending review handoff");assert.deepEqual(marker.names,["beat_one"],"materialization follow-up activates only the exact materialized beat");assert.equal(marker.reviewScope,"materialization-follow-up","materialization marker cannot masquerade as a generic semantic frontier");assert.equal(state.deferredWorker,null,"successful materialization clears the review cooldown");assert.equal(state.lastProgressStage,"S14","recovery boundary is the latest durable progress");const followupToken=materializationFollowupWorkflowToken({root:r,job,stage:s15});assert.match(followupToken,/^s15-materialization-followup-[a-f0-9]{48}$/,"current one-shot materialization receipt mints a distinct exact workflow identity");const firstStore=loadWorkOrderStore({root:r,episode:"EP002",jobId:"materialization-provider-defer"}),strandedBefore=Object.values(firstStore.orders).find(order=>order.type==="RUN_STAGE_WORKFLOW"&&order.stage==="S15"&&order.inputs?.stepId==="review"&&[WorkOrderState.DEFERRED,WorkOrderState.FAILED].includes(order.status));assert.ok(strandedBefore,"the pre-materialization workflow row remains historical instead of being blindly retried");const second=supervisor.run();assert.equal(second.status,"no-progress","synthetic resolver stays on S15 after the exact follow-up, but does not fail on the historical row");assert.deepEqual(calls,["media:review:llm","history:strips","media:review:llm"],"follow-up re-enters only the bounded S15 reviewer and never repeats S14 materialization");const secondStore=loadWorkOrderStore({root:r,episode:"EP002",jobId:"materialization-provider-defer"}),completedFollowup=Object.values(secondStore.orders).find(order=>order.type==="RUN_STAGE_WORKFLOW"&&order.stage==="S15"&&order.inputs?.recoveryToken===followupToken&&order.status===WorkOrderState.COMPLETED);assert.ok(completedFollowup,"materialization follow-up is durably separated from the pre-materialization workflow identity");assert.equal(jobAt(r,"materialization-provider-defer").state.materializationRecovery.reviewPending,false,"successful follow-up consumes the one-use marker");writeAt(r,"assets/history/_review/typed_frontier_review.json",{...marker,names:["foreign-beat"]});const staleJob=jobAt(r,"materialization-provider-defer");staleJob.state.materializationRecovery={...state.materializationRecovery,reviewPending:true};assert.equal(materializationFollowupWorkflowToken({root:r,job:staleJob,stage:s15}),null,"malformed/foreign marker cannot mint a materialization workflow continuation");fs.rmSync(r,{recursive:true,force:true});}
// The real lifecycle reaches S15 only after S14's ordinary work orders are already COMPLETED.
// A fresh adaptive frontier must therefore get a distinct bounded S14 workflow identity; reusing
// the original checkpoint would report success without actually running history:strips again.
{const r=proofRoot();addAt(r,"materialization-after-completed-s14","EP002");const candidateId="library:fixture-source",fixture=installProductionMaterializationFixture(r,{episode:"EP002",allocationId:"beat_one",candidateId}),batchHash=fixture.batchHash,requestPath="assets/history/_review/frontier_expansion.json",s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}] }},s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{materializationRecovery:{stageId:"S14",requestFile:requestPath,maxAttempts:1},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s14,s15]});writeAt(r,requestPath,{schemaVersion:1,episode:"EP002",batchHash,pairs:[{name:"beat_one",candidateId}],requestId:"pre-s15"});const calls=[];let resolveCalls=0,stripCalls=0;const executor={startup:()=>({ok:true}),resolve:()=>resolveCalls++===0?s14:s15,runPackage:call=>{calls.push(call.script);if(call.script==="history:strips"){stripCalls+=1;if(stripCalls===2)fixture.materialize();return {ok:true};}if(call.script==="media:review:llm"){writeAt(r,requestPath,{schemaVersion:1,episode:"EP002",batchHash,pairs:[{name:"beat_one",candidateId}],requestId:"fresh-adaptive-frontier"});return {ok:false,classification:"nonretryable",error:"fixture review requires adaptive materialization"};}return {ok:false,classification:"test-unexpected",error:call.script};}};const supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}});assert.equal(supervisor.run().status,"progressed","ordinary S14 completes before adaptive review");const originalStore=loadWorkOrderStore({root:r,episode:"EP002",jobId:"materialization-after-completed-s14"}),originalS14=Object.values(originalStore.orders).find(order=>order.type==="RUN_STAGE_WORKFLOW"&&order.stage==="S14"&&order.inputs?.stepId==="materialize");assert.equal(originalS14?.status,WorkOrderState.COMPLETED,"ordinary S14 work order is a durable completed checkpoint");const recovered=supervisor.run();assert.equal(recovered.status,"progressed","fresh adaptive frontier reruns bounded S14 materialization instead of reusing the old checkpoint");assert.deepEqual(calls,["history:strips","media:review:llm","history:strips"],"adaptive recovery executes history:strips a second time after the completed ordinary S14 checkpoint");const candidate=readAt(r,"assets/history/_review/candidates.json").items.beat_one.candidates.find(row=>row.id===candidateId);assert.ok(candidate?.localPreview&&candidate?.reviewEvidence?.artifactSha256,"second S14 execution durably binds the exact adaptive candidate artifact before sealing");const recoveredStore=loadWorkOrderStore({root:r,episode:"EP002",jobId:"materialization-after-completed-s14"}),recoveryOrders=Object.values(recoveredStore.orders).filter(order=>order.type==="RUN_STAGE_WORKFLOW"&&order.stage!=="S14"&&order.inputs?.packageScript==="history:strips"&&order.status===WorkOrderState.COMPLETED);assert.equal(recoveryOrders.length,1,"adaptive S14 replay has one distinct durable workflow identity");assert.equal(jobAt(r,"materialization-after-completed-s14").state.materializationRecovery.reviewPending,true,"successful bounded replay reaches the exact sealed S15 follow-up boundary");fs.rmSync(r,{recursive:true,force:true});}
// A failed bounded replay must remain failed even though the ordinary S14 checkpoint is complete.
// In particular it cannot mint a marker/seal from that historical completion.
{const r=proofRoot();addAt(r,"materialization-replay-fails-after-completed-s14","EP002");const candidateId="library:fixture-source",fixture=installProductionMaterializationFixture(r,{episode:"EP002",allocationId:"beat_one",candidateId}),batchHash=fixture.batchHash,requestPath="assets/history/_review/frontier_expansion.json",s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}] }},s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{materializationRecovery:{stageId:"S14",requestFile:requestPath,maxAttempts:1},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s14,s15]});writeAt(r,requestPath,{schemaVersion:1,episode:"EP002",batchHash,pairs:[{name:"beat_one",candidateId}],requestId:"pre-s15"});const calls=[];let resolveCalls=0,stripCalls=0;const executor={startup:()=>({ok:true}),resolve:()=>resolveCalls++===0?s14:s15,runPackage:call=>{calls.push(call.script);if(call.script==="history:strips"){stripCalls+=1;return stripCalls===1?{ok:true}:{ok:false,classification:"nonretryable",error:"fixture adaptive artifact materialization failed"};}if(call.script==="media:review:llm"){writeAt(r,requestPath,{schemaVersion:1,episode:"EP002",batchHash,pairs:[{name:"beat_one",candidateId}],requestId:"fresh-adaptive-frontier-failure"});return {ok:false,classification:"nonretryable",error:"fixture review requires adaptive materialization"};}return {ok:false,classification:"test-unexpected",error:call.script};}};const supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}});assert.equal(supervisor.run().status,"progressed","ordinary S14 completes before the negative adaptive case");const recovered=supervisor.run(),state=jobAt(r,"materialization-replay-fails-after-completed-s14").state;assert.equal(recovered.reason,"materialization-recovery-failed","failed request-bound S14 replay remains an explicit materialization failure");assert.deepEqual(calls,["history:strips","media:review:llm","history:strips"],"failed adaptive replay still executes its own second history:strips rather than reusing ordinary S14");assert.notEqual(state.materializationRecovery?.reviewPending,true,"failed replay cannot mint a pending S15 continuation");assert.equal(fs.existsSync(path.join(r,"assets/history/_review/typed_frontier_review.json")),false,"failed replay cannot mint the materialization follow-up marker");fs.rmSync(r,{recursive:true,force:true});}

// S15 quality-gap recovery is also a bounded replay after the ordinary S12-S14 work orders have
// already completed. Every recovery stage must execute under a new deterministic identity, and
// the subsequent S15 review must likewise get a fresh workflow token instead of inheriting the
// failed pre-recovery S15 work order.
{
  const r=proofRoot(); addAt(r,"quality-gap-after-completed-prior-stages","EP002");
  const batchHash="quality-gap-replay-batch".padEnd(64,"a").slice(0,64), gapPath="assets/history/_review/shortlist_gaps.json";
  writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash,items:{beat_one:{outcome:"selected",mediaType:"image",productionClass:"editorial",candidates:[{id:"library:fixture-source"}]}}});
  const recoveryStage=id=>({id,retryIdentity:`${id.toLowerCase()}-fixture`,persistentSupervisor:{workflow:[{id:`${id.toLowerCase()}-step`,kind:"remote-producer",packageScript:`fixture:${id.toLowerCase()}`,args:[]}]}});
  const s12=recoveryStage("S12"),s13=recoveryStage("S13"),s14=recoveryStage("S14"),s16={id:"S16",next:"S17"};
  const s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath,maxEpisodeWideningCycles:2},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};
  writeAt(r,"production/EXECUTION_MAP.json",{stages:[s12,s13,s14,s15,s16]});
  let phase=0,reviewCalls=0; const calls=[];
  const ordered=[s12,s13,s14,s15,s16];
  const executor={
    startup:()=>({ok:true}),
    resolve:()=>ordered[Math.min(phase,ordered.length-1)],
    runPackage:call=>{
      calls.push({script:call.script,stage:call.stage?.id||null});
      if(call.script==="media:review:llm"){
        reviewCalls+=1;
        if(reviewCalls===1){writeAt(r,gapPath,{schemaVersion:1,episode:"EP002",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic mismatch requires a wider candidate pool"}]});return {ok:false,classification:"nonretryable",error:"fixture semantic frontier incomplete"};}
        phase=4; return {ok:true};
      }
      if(phase<3) phase+=1;
      return {ok:true};
    },
  };
  const supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}});
  assert.equal(supervisor.run().status,"progressed","ordinary S12 completes");
  assert.equal(supervisor.run().status,"progressed","ordinary S13 completes");
  assert.equal(supervisor.run().status,"progressed","ordinary S14 completes");
  const recovery=supervisor.run();
  assert.equal(recovery.status,"progressed","S15 failure completes one bounded quality-gap recovery cycle");
  assert.equal(jobAt(r,"quality-gap-after-completed-prior-stages").state.qualityGapRecovery.completedStageIds.length,3,"quality-gap recovery records all three bounded stages");
  const afterRecoveryCalls=calls.map(row=>row.script);
  assert.deepEqual(afterRecoveryCalls,["fixture:s12","fixture:s13","fixture:s14","media:review:llm","fixture:s12","fixture:s13","fixture:s14"],"quality-gap recovery reruns S12-S14 instead of reusing their historical completed rows");
  const resumed=supervisor.run();
  assert.equal(resumed.status,"progressed","post-quality-gap S15 gets a fresh workflow identity and may advance");
  assert.equal(reviewCalls,2,"S15 reviewer actually executes again after the bounded quality-gap replay");
  const store=loadWorkOrderStore({root:r,episode:"EP002",jobId:"quality-gap-after-completed-prior-stages"});
  const s15Rows=Object.values(store.orders).filter(order=>order.type==="RUN_STAGE_WORKFLOW"&&order.stage==="S15"&&order.inputs?.stepId==="review");
  assert.equal(s15Rows.length,2,"pre-recovery and post-recovery S15 workflow rows have distinct durable identities");
  assert.ok(s15Rows.some(order=>order.status===WorkOrderState.FAILED),"failed pre-recovery S15 work order remains historical");
  assert.ok(s15Rows.some(order=>order.status===WorkOrderState.COMPLETED&&order.inputs?.recoveryToken),"post-recovery S15 completes under a fresh bounded recovery token");
  fs.rmSync(r,{recursive:true,force:true});
}

// A nonretryable reviewer that nevertheless emitted and successfully materialized an exact
// frontier leaves its original durable workflow row FAILED. The one-use materialization receipt
// must create a new workflow identity on the fresh process; simply rerunning the old row is banned.
{const r=proofRoot();addAt(r,"materialization-failed-row","EP002");const candidateId="library:fixture-source",fixture=installProductionMaterializationFixture(r,{episode:"EP002",allocationId:"beat_one",candidateId}),batchHash=fixture.batchHash,requestPath="assets/history/_review/frontier_expansion.json",s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}] }},s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{materializationRecovery:{stageId:"S14",requestFile:requestPath,maxAttempts:1},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s14,s15]});writeAt(r,requestPath,{schemaVersion:1,episode:"EP002",batchHash,pairs:[{name:"beat_one",candidateId}]});let reviewCalls=0;const executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{if(call.script==="media:review:llm"){reviewCalls+=1;if(reviewCalls===1){writeAt(r,requestPath,{schemaVersion:1,episode:"EP002",batchHash,pairs:[{name:"beat_one",candidateId}],requestId:"fresh-failed-frontier"});return {ok:false,classification:"nonretryable",error:"fixture review requires exact materialization"};}return {ok:true};}if(call.script==="history:strips"){fixture.materialize();return {ok:true};}return {ok:false,classification:"test-unexpected",error:call.script};}};const supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}});assert.equal(supervisor.run().status,"progressed","nonretryable review may still make typed S14 materialization progress");const state=jobAt(r,"materialization-failed-row").state,job={episode:"EP002",jobId:"materialization-failed-row",state},token=materializationFollowupWorkflowToken({root:r,job,stage:s15}),before=loadWorkOrderStore({root:r,episode:"EP002",jobId:"materialization-failed-row"});assert.match(token,/^s15-materialization-followup-/);assert.ok(Object.values(before.orders).some(order=>order.type==="RUN_STAGE_WORKFLOW"&&order.inputs?.stepId==="review"&&order.status===WorkOrderState.FAILED),"real nonretryable materialization leaves the old reviewer row failed");assert.equal(supervisor.run().status,"no-progress","fresh process uses the exact continuation identity instead of failing on the old workflow row");const after=loadWorkOrderStore({root:r,episode:"EP002",jobId:"materialization-failed-row"});assert.ok(Object.values(after.orders).some(order=>order.type==="RUN_STAGE_WORKFLOW"&&order.inputs?.recoveryToken===token&&order.status===WorkOrderState.COMPLETED),"fresh materialization continuation completes under its own exact workflow token");assert.equal(reviewCalls,2,"failed reviewer is invoked exactly once before and once after materialization");fs.rmSync(r,{recursive:true,force:true});}

// Regression: once an exact materialization-follow-up seal is consumed, a still-incomplete S15
// review is a bounded typed frontier. It must terminalize/hand off inside S15 and must never reopen
// the generic S12-S14 quality-gap widening loop.
{
  const r = proofRoot();
  writeAt(r, "production/jobs/materialization-consumed-bounded/n.mp3", "audio-materialization-consumed-bounded");
  writeAt(r, "production/jobs/materialization-consumed-bounded/s.md", "x".repeat(600));
  writeAt(r, "production/jobs/materialization-consumed-bounded/job.json", {jobId: "materialization-consumed-bounded", episode: "EP901", inputs: {audio: "n.mp3", script: "s.md"}});
  const candidateId = "library:fixture-source";
  const fixture = installProductionMaterializationFixture(r, {episode: "EP901", allocationId: "beat_one", candidateId});
  const batchHash = fixture.batchHash;
  const requestPath = "assets/history/_review/frontier_expansion.json";
  const gapPath = "assets/history/_review/shortlist_gaps.json";
  const recoveryStage = id => ({id, retryIdentity: `${id.toLowerCase()}-fixture`, persistentSupervisor: {workflow: [{id: `${id.toLowerCase()}-step`, kind: "remote-producer", packageScript: `fixture:${id.toLowerCase()}`, args: []}]}});
  const s08 = recoveryStage("S08"), s12 = recoveryStage("S12"), s13 = recoveryStage("S13"), s14 = {id: "S14", retryIdentity: "history-strips", persistentSupervisor: {workflow: [{id: "materialize", kind: "remote-producer", packageScript: "history:strips", args: []}]}};
  const s15 = {id: "S15", retryIdentity: "media-review", persistentSupervisor: {materializationRecovery: {stageId: "S14", requestFile: requestPath, maxAttempts: 1}, qualityGapRecovery: {stageIds: ["S12", "S13", "S14"], gapFile: gapPath}, workflow: [{id: "review", kind: "remote-producer", packageScript: "media:review:llm", args: []}]}};
  writeAt(r, "production/EXECUTION_MAP.json", {stages: [s08, s12, s13, s14, s15]});
  const authorityCommit = "d".repeat(40);
  writeAt(r, "build/gate_manifest.json", {reapproval: true, commit: authorityCommit, pinnedAt: "2026-09-04T20:00:00.000Z", pinnedBy: "agent", authority: "delegated-by-user", delegationId: "qualification-test-delegation", recoveryCapabilities: []});
  const copyFixture = relative => {
    const target = path.join(r, relative); fs.mkdirSync(path.dirname(target), {recursive: true}); fs.copyFileSync(path.join(process.cwd(), relative), target); return sha256File(r, relative);
  };
  copyFixture("BUILD1_QUALIFICATION_CAMPAIGN.json");
  const scenarioRel = "build/fixtures/build1_qualification/news-source-trace.scenario.json", profileRel = "build/fixtures/build1_qualification/news-source-trace.channel_profile.json", manifestRel = "build/fixtures/EP901_manifest.json";
  const scenarioSha = copyFixture(scenarioRel), profileSha = copyFixture(profileRel);
  fs.mkdirSync(path.join(r, "build/intelligence"), {recursive: true}); fs.copyFileSync(path.join(r, profileRel), path.join(r, "build/intelligence/channel_profile.json"));
  const scenario = readAt(r, scenarioRel), script = `${(scenario.narration || []).map(item => String(item?.text || "").trim()).filter(Boolean).join("\n\n")}\n`;
  writeAt(r, manifestRel, {schemaVersion: 1, episode: "EP901", specId: scenario.id, specSha256: scenarioSha, mediaDir: "assets/fixtures/EP901"});
  const manifestSha = sha256File(r, manifestRel);
  writeAt(r, "production/jobs/materialization-consumed-bounded/script.md", script);
  writeAt(r, "production/jobs/materialization-consumed-bounded/narration.mp3", "qualification-audio-fixture");
  writeAt(r, "production/CHANNEL_PROFILE.md", "- Name: Qualification Fixture Channel\n");
  writeAt(r, "build/production_mode.json", {episode: "EP901", mode: "codex-only"});
  const scriptSha = sha256File(r, "production/jobs/materialization-consumed-bounded/script.md"), audioSha = sha256File(r, "production/jobs/materialization-consumed-bounded/narration.mp3"), protectedProfileSha = sha256File(r, "production/CHANNEL_PROFILE.md");
  writeAt(r, "build/qualification/build1-multi-context-s0-s30-v1/B1Q-NEWS-001/seed-receipt.json", {
    campaignId: "build1-multi-context-s0-s30-v1", campaignEpisodeId: "B1Q-NEWS-001", canonicalEpisode: "EP901", jobId: "materialization-consumed-bounded",
    scenarioSha256: scenarioSha, channelIntelligenceSha256: profileSha, scriptSha256: scriptSha, audioSha256: audioSha, fixtureManifestSha256: manifestSha, channelProfileSha256: protectedProfileSha,
    bindings: {scenario: {path: scenarioRel, sha256: scenarioSha}, profile: {sourcePath: profileRel, path: "build/intelligence/channel_profile.json", sha256: profileSha}, script: {path: "production/jobs/materialization-consumed-bounded/script.md", sha256: scriptSha}, audio: {path: "production/jobs/materialization-consumed-bounded/narration.mp3", sha256: audioSha}, manifest: {path: manifestRel, sha256: manifestSha}},
    protectedChannelProfile: {path: "production/CHANNEL_PROFILE.md", sha256: protectedProfileSha},
  });
  writeAt(r, requestPath, {schemaVersion: 1, episode: "EP901", batchHash, pairs: [{name: "beat_one", candidateId}]});
  const savedQualificationEnv = ["BUILD1_QUALIFICATION_CAMPAIGN_ID","BUILD1_QUALIFICATION_EPISODE_ID","BUILD1_QUALIFICATION_CANONICAL_EPISODE"].map(key => [key, process.env[key]]);
  process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID = "build1-multi-context-s0-s30-v1";
  process.env.BUILD1_QUALIFICATION_EPISODE_ID = "B1Q-NEWS-001";
  process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE = "EP901";
  let reviewCalls = 0; const calls = [];
  let resolveCalls = 0;
  const executor = {startup: () => ({ok: true}), resolve: () => { resolveCalls += 1; return resolveCalls >= 3 ? s08 : s15; }, runPackage: call => {
    calls.push(call.script);
    if (call.script === "media:review:llm") {
      reviewCalls += 1;
      if (reviewCalls === 1) {
        writeAt(r, requestPath, {schemaVersion: 1, episode: "EP901", batchHash, pairs: [{name: "beat_one", candidateId}], requestId: "fresh-consumed-frontier"});
        return {ok: false, classification: "nonretryable", error: "fixture review requires exact materialization"};
      }
      writeAt(r, gapPath, {schemaVersion: 1, episode: "EP901", batchHash, gaps: [{name: "beat_one", source: "review-quality", reason: "semantic mismatch remains after exact materialization"}], generatedAt: new Date().toISOString()});
      return {ok: false, classification: "nonretryable", error: "fixture exact materialization review remains incomplete"};
    }
    if (call.script === "history:strips") { fixture.materialize(); return {ok: true}; }
    if (call.script.startsWith("fixture:")) return {ok: true};
    return {ok: false, classification: "test-unexpected", error: call.script};
  }};
  try {
    const supervisor = new AutopilotSupervisor({root: r, executor, reasoningAdapter: {run: () => ({ok: true})}, gitHead: authorityCommit});
    const first = supervisor.run();
    assert.equal(first.status, "progressed", "first review materializes and seals the exact one-use S15 follow-up");
    const second = supervisor.run();
    assert.deepEqual({status: second.status, stage: second.stage, reason: second.reason}, {status: "failed-nonretryable", stage: "S15", reason: "typed-review-frontier-exhausted"}, "consumed materialization follow-up freezes an incomplete S15 as exact typed exhaustion");
    assert.deepEqual(calls, ["media:review:llm", "history:strips", "media:review:llm"], "consumed exact S15 follow-up cannot reopen generic S12-S14 widening");
    const state = jobAt(r, "materialization-consumed-bounded").state;
    assert.equal(state.materializationRecovery.reviewPending, false, "exact one-use marker is durably consumed");
    assert.ok(state.materializationRecovery.consumedAt, "exact one-use marker records consumption time");
    assert.equal(state.failure?.classification, "review-resourcing-exhausted", "typed exhaustion remains the exact fail-closed S15 classification");
    assert.equal(state.failure?.stage, "S15", "typed exhaustion remains at S15");
    assert.equal(state.qualityGapRecovery.batchHash, batchHash, "consumed typed boundary retains the exact current batch identity");
    assert.equal(state.qualityGapRecovery.gapFile, gapPath, "consumed typed boundary retains the exact current gap identity");
    const beforeOrdinaryResume = JSON.parse(JSON.stringify(state));
    const directAuthority = {ok: true, commit: authorityCommit, pinnedAt: Date.parse("2026-09-04T20:00:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "qualification-test-delegation", recoveryCapabilities: [], manifest: {commit: authorityCommit, pinnedAt: "2026-09-04T20:00:00.000Z"}};
    const directEligibility = terminalRepairEligibility({jobId: "materialization-consumed-bounded", episode: "EP901", state: beforeOrdinaryResume}, directAuthority, {root: r});
    assert.equal(directEligibility.eligible, true, "exact qualification no-egress state admits the consumed sparse boundary once");
    const ordinaryResume = supervisor.run();
    assert.equal(reviewCalls, 3, "the exact qualification consumed sparse boundary admits one fresh ordinary S15 solve under the same pinned engine");
    assert.deepEqual(calls.slice(0, 4), ["media:review:llm", "history:strips", "media:review:llm", "media:review:llm"], "fresh ordinary qualification resume reaches S15 before any later quality-gap work");
    assert.notEqual(ordinaryResume.reason, "reapproval predates terminal failure", "ordinary qualification resume is not misrouted through production reapproval");
    const resumeOrder = Object.values(loadWorkOrderStore({root:r,episode:"EP901",jobId:"materialization-consumed-bounded"}).orders).find(order => order.type === "RUN_STAGE_WORKFLOW" && String(order.inputs?.recoveryToken || "").startsWith("s15-qualification-materialization-resume-"));
    assert.ok(resumeOrder, "ordinary qualification resume receives a distinct one-shot workflow token");
    assert.equal(resumeOrder.inputs.batchHash, batchHash, "ordinary resume workflow remains batch-bound");
    assert.equal(resumeOrder.inputs.recoveryId, directEligibility.consumedMaterializationRecovery.recoveryId, "ordinary resume workflow remains bound to the consumed materialization recovery");
    assert.equal(resumeOrder.inputs.frontierDigest, directEligibility.consumedMaterializationRecovery.frontierDigest, "ordinary resume workflow remains bound to the consumed frontier digest");
    const replayJob = jobAt(r, "materialization-consumed-bounded");
    replayJob.state = {...beforeOrdinaryResume, terminalRecoveryHistory: [], terminalRecovery: {
      attemptedAt: new Date().toISOString(), stage: "S15", reason: directEligibility.reason, authorityCommit, authorityPinnedAt: "2026-09-04T20:00:00.000Z",
      failureRecordedAt: beforeOrdinaryResume.failure.recordedAt, failureEngineCommit: authorityCommit, failureFingerprint: directEligibility.failureFingerprint,
      consumedMaterializationRecovery: directEligibility.consumedMaterializationRecovery,
    }};
    writeAt(r, "production/jobs/materialization-consumed-bounded/job.json", replayJob);
    const callsBeforeFourth = reviewCalls, fourth = supervisor.run();
    assert.equal(reviewCalls, 3, "the same consumed materialization identity is one-shot and cannot buy a second ordinary S15 replay");
    assert.equal(reviewCalls, callsBeforeFourth, "one-shot rejection happens before package execution");
    assert.equal(fourth.reason, "consumed materialization ordinary resume already attempted for this recovery", "reusing the same consumed recovery fails closed before reviewer execution");
    for (const key of ["BUILD1_QUALIFICATION_CAMPAIGN_ID","BUILD1_QUALIFICATION_EPISODE_ID","BUILD1_QUALIFICATION_CANONICAL_EPISODE"]) delete process.env[key];
    const nonQualification = terminalRepairEligibility({jobId: "materialization-consumed-bounded", episode: "EP901", state: beforeOrdinaryResume}, {ok: true, commit: authorityCommit, pinnedAt: Date.parse("2026-09-04T20:00:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "qualification-test-delegation", recoveryCapabilities: []}, {root: r});
    assert.deepEqual({eligible: nonQualification.eligible, reason: nonQualification.reason}, {eligible: false, reason: "reapproval predates terminal failure"}, "the same same-HEAD boundary remains ineligible outside exact qualification no-egress mode");
  } finally {
    for (const [key, value] of savedQualificationEnv) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    fs.rmSync(r, {recursive: true, force: true});
  }
}
// The one-use cleanup is itself identity-bound. A marker swapped after the exact workflow token
// was minted must remain fail-closed: do not delete the foreign marker and do not mark the current
// durable recovery consumed merely because episode/batch/scope still match.
{
  const r = proofRoot();
  addAt(r, "materialization-cleanup-foreign", "EP002");
  const candidateId = "library:fixture-source";
  const fixture = installProductionMaterializationFixture(r, {episode: "EP002", allocationId: "beat_one", candidateId});
  const batchHash = fixture.batchHash;
  const requestPath = "assets/history/_review/frontier_expansion.json";
  const markerPath = "assets/history/_review/typed_frontier_review.json";
  const s14 = {id: "S14", retryIdentity: "history-strips", persistentSupervisor: {workflow: [{id: "materialize", kind: "remote-producer", packageScript: "history:strips", args: []}]}};
  const s15 = {id: "S15", retryIdentity: "media-review", persistentSupervisor: {materializationRecovery: {stageId: "S14", requestFile: requestPath, maxAttempts: 1}, workflow: [{id: "review", kind: "remote-producer", packageScript: "media:review:llm", args: []}]}};
  writeAt(r, "production/EXECUTION_MAP.json", {stages: [s14, s15]});
  writeAt(r, requestPath, {schemaVersion: 1, episode: "EP002", batchHash, pairs: [{name: "beat_one", candidateId}]});
  let reviewCalls = 0;
  const executor = {
    startup: () => ({ok: true}),
    resolve: () => s15,
    runPackage: call => {
      if (call.script === "media:review:llm") {
        reviewCalls += 1;
        if (reviewCalls === 1) {
          writeAt(r, requestPath, {schemaVersion: 1, episode: "EP002", batchHash, pairs: [{name: "beat_one", candidateId}], requestId: "fresh-cleanup-frontier"});
          return {ok: false, status: "deferred-rate-limit", nextEligibleAt: new Date(Date.now() + 60000).toISOString(), provider: "alibaba", reason: "fixture rate limit"};
        }
        const current = readAt(r, markerPath);
        writeAt(r, markerPath, {...current, jobId: "foreign-same-batch-job", recoveryId: `${current.recoveryId}-foreign`});
        return {ok: true};
      }
      if (call.script === "history:strips") { fixture.materialize(); return {ok: true}; }
      return {ok: false, classification: "test-unexpected", error: call.script};
    },
  };
  const supervisor = new AutopilotSupervisor({root: r, executor, reasoningAdapter: {run: () => ({ok: true})}});
  assert.equal(supervisor.run().status, "progressed", "cleanup adversary first establishes a legitimate exact materialization receipt");
  const beforeRecovery = jobAt(r, "materialization-cleanup-foreign").state.materializationRecovery;
  assert.equal(beforeRecovery.reviewPending, true);
  const second = supervisor.run();
  assert.equal(second.status, "no-progress", "foreign marker swap does not turn successful package return into implicit recovery consumption");
  const afterJob = jobAt(r, "materialization-cleanup-foreign");
  assert.equal(afterJob.state.materializationRecovery.reviewPending, true, "foreign same-episode/batch marker cannot consume the current recovery");
  assert.equal(afterJob.state.materializationRecovery.recoveryId, beforeRecovery.recoveryId, "durable recovery identity remains unchanged after foreign cleanup marker");
  assert.equal(afterJob.state.materializationRecovery.consumedAt, undefined, "foreign cleanup marker cannot mint a consumed receipt");
  assert.equal(readAt(r, markerPath).jobId, "foreign-same-batch-job", "foreign marker is preserved for fail-closed diagnosis rather than deleted");
  fs.rmSync(r, {recursive: true, force: true});
}
// A current S15 frontier request survives typed-queue reconstruction. Rebuilding the queues may
// choose a different unreviewed candidate, but it must not discard the exact pair the preceding
// S15 run named for deterministic materialization.
{const r=proofRoot();addAt(r,"typed-frontier-preserve","EP002");const batchHash="batch-typed-frontier-preserve",gapPath="assets/history/_review/shortlist_gaps.json",recoveryPath="assets/history/_review/typed_review_gap_recovery.json",preservedId="library:fixture-preserved",rebuiltId="library:fixture-rebuilt",s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}] }},s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s14,s15]});writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash,items:{beat_one:{mediaType:"image",candidates:[{id:preservedId,mediaType:"image",relevanceScore:99},{id:rebuiltId,mediaType:"image",relevanceScore:4}]}}});writeAt(r,"assets/history/_review/shortlist.json",{schemaVersion:1,episode:"EP002",batchHash,items:{beat_one:[]}});writeAt(r,"assets/history/_review/frontier_expansion.json",{schemaVersion:1,episode:"EP002",batchHash,pairs:[{name:"beat_one",candidateId:preservedId,reason:"exact pending materialization"}],assignmentPairs:[],semanticPairs:[{name:"beat_one",candidateId:preservedId,reason:"exact pending materialization"}]});writeAt(r,gapPath,{episode:"EP002",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph"}]});writeAt(r,recoveryPath,{schemaVersion:1,episode:"EP002",batchHash,queues:{assignmentConflict:[],actionWindow:[],illustrativeImageTerminal:[],providerCoverage:[],providerDeferred:[],evidenceRequired:[],rightsOrTechnical:[],semantic:[{name:"beat_one",reason:"semantic graph",normalizedReason:"SEMANTIC_EXHAUSTED"}],ambiguousReview:[]}});const jobFile=path.join(r,"production/inbox/typed-frontier-preserve/job.json"),job=JSON.parse(fs.readFileSync(jobFile,"utf8"));job.state={status:"claimed",startupComplete:true,terminalRecovery:{attemptedAt:new Date().toISOString(),stage:"S15",reason:"bounded S15 typed residual queue boundary"},qualityGapRecovery:{batchHash,typedRecovery:{status:"manifested",manifest:recoveryPath}}};fs.writeFileSync(jobFile,JSON.stringify(job));const calls=[],executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{calls.push(call.script);return {ok:true};}};const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>{throw new Error("preserved typed frontier must not invoke review reasoning");}}}).run();assert.equal(result.status,"progressed","typed recovery preserves a pending exact frontier before S14");assert.deepEqual(calls,["history:strips"],"preserved frontier remains a deterministic S14 materialization route");const frontier=readAt(r,"assets/history/_review/frontier_expansion.json");assert(frontier.pairs.some(row=>row.name==="beat_one"&&row.candidateId===preservedId),"the pending exact candidate/beat pair survives queue reconstruction");assert.equal(jobAt(r,"typed-frontier-preserve").state.qualityGapRecovery.typedRecovery.assignmentMaterialization.preservedCurrentFrontierPairs,1,"preserved frontier count is recorded in typed recovery evidence");fs.rmSync(r,{recursive:true,force:true});}
// A review-quality failure widens the candidate pool through the canonical stages exactly once;
// it does not re-run only S14 or loop on the same batch.
{const r=proofRoot();addAt(r,"quality-gap-route","EP002");const batchHash="batch-quality",gapPath="assets/history/_review/shortlist_gaps.json",candidateId="library:fixture-source",s12={id:"S12",retryIdentity:"history-candidates",persistentSupervisor:{workflow:[{id:"refresh",kind:"provider-preflight",packageScript:"media:preflight:s12-refresh",args:[]},{id:"candidates",kind:"remote-producer",packageScript:"history:candidates",args:[]}] }},s13={id:"S13",retryIdentity:"media-shortlist",persistentSupervisor:{workflow:[{id:"shortlist",kind:"deterministic-producer",packageScript:"media:shortlist",args:[]}] }},s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}] }},s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s12,s13,s14,s15]});writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash,items:{beat_one:{candidates:[{id:candidateId}]}}});writeAt(r,gapPath,{episode:"EP002",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph"}],generatedAt:"before"});const calls=[],executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{calls.push(call.script);if(call.script==="media:review:llm"){writeAt(r,gapPath,{episode:"EP002",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph"}],generatedAt:new Date().toISOString()});return {ok:false,classification:"nonretryable",error:"semantic graph"};}return {ok:true};}};const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}}).run();assert.equal(result.status,"progressed","review-quality failure triggers bounded candidate widening");assert.deepEqual(calls,["media:review:llm","media:preflight:s12-refresh","history:candidates","media:shortlist","history:strips"],"quality widening runs S12, S13, and S14 once in canonical order");const state=jobAt(r,"quality-gap-route").state;assert.deepEqual(state.qualityGapRecovery.completedStageIds,["S12","S13","S14"],"quality widening checkpoint records every completed stage");assert.equal(state.lastProgressStage,"S14","quality widening returns the frontier to materialized S14");fs.rmSync(r,{recursive:true,force:true});}
// S12 is allowed to replace the immutable candidate batch during the bounded quality-gap route.
// The exact review-quality projection that authorized that route must then be rebound to the new
// batch before S13 runs, otherwise the canonical shortlister correctly treats it as stale and never
// widens beyond the original three reviewed edges. Rebinding changes only the batch seal: gap names
// and reasons remain exact, and no provider/query authority is created by the handoff.
{
  const r=proofRoot(); addAt(r,"quality-gap-batch-rebind","EP002");
  const oldBatch="a".repeat(64),newBatch="b".repeat(64),gapPath="assets/history/_review/shortlist_gaps.json",candidateId="library:fixture-source";
  const s12={id:"S12",retryIdentity:"history-candidates",persistentSupervisor:{workflow:[{id:"refresh",kind:"provider-preflight",packageScript:"media:preflight:s12-refresh",args:[]},{id:"candidates",kind:"remote-producer",packageScript:"history:candidates",args:[]}]}};
  const s13={id:"S13",retryIdentity:"media-shortlist",persistentSupervisor:{workflow:[{id:"shortlist",kind:"deterministic-producer",packageScript:"media:shortlist",args:[]}]}};
  const s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}]}};
  const s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath,maxEpisodeWideningCycles:2},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};
  writeAt(r,"production/EXECUTION_MAP.json",{stages:[s12,s13,s14,s15]});
  const candidateSheet=batchHash=>({schemaVersion:2,episode:"EP002",batchHash,items:{beat_one:{mediaType:"image",candidates:[{id:candidateId},{id:"library:fixture-two"},{id:"library:fixture-three"},{id:"library:fixture-four"},{id:"library:fixture-five"},{id:"library:fixture-six"}]}}});
  writeAt(r,"assets/history/_review/candidates.json",candidateSheet(oldBatch));
  writeAt(r,gapPath,{episode:"EP002",batchHash:oldBatch,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph needs wider reviewed coverage"}],generatedAt:"before"});
  const calls=[];
  const executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{
    calls.push(call.script);
    if(call.script==="media:review:llm"){
      writeAt(r,gapPath,{episode:"EP002",batchHash:oldBatch,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph needs wider reviewed coverage"}],generatedAt:"after-review"});
      return {ok:false,classification:"nonretryable",error:"semantic graph"};
    }
    if(call.script==="history:candidates"){
      writeAt(r,"assets/history/_review/candidates.json",candidateSheet(newBatch));
      return {ok:true};
    }
    if(call.script==="media:shortlist"){
      const gaps=readAt(r,gapPath),candidates=readAt(r,"assets/history/_review/candidates.json");
      if(gaps.batchHash!==candidates.batchHash)return {ok:false,classification:"episode-repairable",error:"quality-gap projection stayed on the pre-S12 batch"};
      assert.deepEqual(gaps.gaps,[{name:"beat_one",source:"review-quality",reason:"semantic graph needs wider reviewed coverage"}],"S12->S13 rebind preserves the exact authorized gap rows");
      writeAt(r,"assets/history/_review/shortlist.json",{episode:"EP002",batchHash:candidates.batchHash,items:{beat_one:candidates.items.beat_one.candidates.map(row=>row.id)}});
      return {ok:true};
    }
    return {ok:true};
  }};
  const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}}).run();
  assert.equal(result.status,"progressed","bounded quality-gap recovery carries its exact projection across the S12 batch replacement");
  assert.deepEqual(calls,["media:review:llm","media:preflight:s12-refresh","history:candidates","media:shortlist","history:strips"],"projection rebind adds no extra package/provider execution");
  const gaps=readAt(r,gapPath),state=jobAt(r,"quality-gap-batch-rebind").state;
  assert.equal(gaps.batchHash,newBatch,"S13 sees the review-quality request rebound to the exact new S12 candidate batch");
  assert.equal(state.qualityGapRecovery.batchHash,newBatch,"durable recovery state advances to the new candidate batch identity");
  assert.equal(state.qualityGapRecovery.gapProjection?.oldBatchHash,oldBatch,"durable recovery records the prior batch identity");
  assert.equal(state.qualityGapRecovery.gapProjection?.newBatchHash,newBatch,"durable recovery records the rebound batch identity");
  assert.equal(state.qualityGapRecovery.gapProjection?.providerQueries,0,"batch projection cannot grant provider-query authority");
  fs.rmSync(r,{recursive:true,force:true});
}
{
  const r=proofRoot(); addAt(r,"quality-gap-batch-rebind-tamper","EP002");
  const oldBatch="c".repeat(64),newBatch="d".repeat(64),gapPath="assets/history/_review/shortlist_gaps.json";
  const s12={id:"S12",retryIdentity:"history-candidates",persistentSupervisor:{workflow:[{id:"candidates",kind:"remote-producer",packageScript:"history:candidates",args:[]}]}};
  const s13={id:"S13",retryIdentity:"media-shortlist",persistentSupervisor:{workflow:[{id:"shortlist",kind:"deterministic-producer",packageScript:"media:shortlist",args:[]}]}};
  const s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}]}};
  const s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};
  const sheet=batchHash=>({schemaVersion:2,episode:"EP002",batchHash,items:{beat_one:{mediaType:"image",candidates:[{id:"fixture:one"}]}}});
  writeAt(r,"production/EXECUTION_MAP.json",{stages:[s12,s13,s14,s15]}); writeAt(r,"assets/history/_review/candidates.json",sheet(oldBatch));
  writeAt(r,gapPath,{episode:"EP002",batchHash:oldBatch,gaps:[{name:"beat_one",source:"review-quality",reason:"sealed semantic gap"}]});
  const calls=[],executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{
    calls.push(call.script);
    if(call.script==="media:review:llm"){
      writeAt(r,gapPath,{episode:"EP002",batchHash:oldBatch,gaps:[{name:"beat_one",source:"review-quality",reason:"sealed semantic gap"}],generatedAt:"review"});
      return {ok:false,classification:"nonretryable",error:"semantic graph"};
    }
    if(call.script==="history:candidates"){
      writeAt(r,"assets/history/_review/candidates.json",sheet(newBatch));
      writeAt(r,gapPath,{episode:"EP002",batchHash:oldBatch,gaps:[{name:"beat_one",source:"review-quality",reason:"tampered broader reason"}],generatedAt:"tampered"});
      return {ok:true};
    }
    return {ok:true};
  }};
  const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}}).run();
  assert.equal(result.status,"repair-required","changed gap bytes after S12 fail closed instead of being rebound");
  assert.equal(result.reason,"quality-gap-projection-rebind-invalid","projection tamper has a typed repair boundary");
  assert.deepEqual(calls,["media:review:llm","history:candidates"],"a rejected projection cannot reach S13, S14, or any extra provider work");
  assert.equal(readAt(r,gapPath).batchHash,oldBatch,"rejected projection is never rewritten onto the new batch");
  assert.equal(jobAt(r,"quality-gap-batch-rebind-tamper").state.qualityGapRecovery.gapProjection.status,"rejected","projection refusal is durable diagnostic evidence");
  fs.rmSync(r,{recursive:true,force:true});
}
{const r=proofRoot();addAt(r,"quality-gap-provider-defer","EP002");const batchHash="batch-quality-provider",gapPath="assets/history/_review/shortlist_gaps.json",candidateId="library:fixture-source",s12={id:"S12",retryIdentity:"history-candidates",persistentSupervisor:{workflow:[{id:"refresh",kind:"provider-preflight",packageScript:"media:preflight:s12-refresh",args:[]},{id:"candidates",kind:"remote-producer",packageScript:"history:candidates",args:[]}] }},s13={id:"S13",retryIdentity:"media-shortlist",persistentSupervisor:{workflow:[{id:"shortlist",kind:"deterministic-producer",packageScript:"media:shortlist",args:[]}] }},s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}] }},s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s12,s13,s14,s15]});writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash,items:{beat_one:{candidates:[{id:candidateId}]}}});writeAt(r,gapPath,{episode:"EP002",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph"}],generatedAt:"before"});const calls=[],executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{calls.push(call.script);if(call.script==="media:review:llm"){writeAt(r,gapPath,{episode:"EP002",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"semantic graph"}],generatedAt:new Date().toISOString()});return {ok:false,classification:"nonretryable",error:"semantic graph"};}if(call.script==="media:preflight:s12-refresh")return {ok:false,classification:"provider-retryable",error:"media:preflight:s12-refresh exit: exit 1",provider:"gemini"};return {ok:true};}};const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}}).run();assert.equal(result.status,"deferred-rate-limit","provider-preflight widening failure is deferred instead of terminalized");assert.deepEqual(calls,["media:review:llm","media:preflight:s12-refresh"],"provider-preflight defer stops the widening cycle before later stages");const state=jobAt(r,"quality-gap-provider-defer").state;assert.equal(state.status,"claimed","provider-preflight defer leaves the job retryable");assert.equal(state.failure,null,"provider-preflight defer does not write a terminal failure");assert.equal(state.deferredWorker.status,"deferred-rate-limit","provider-preflight defer records cooldown state");fs.rmSync(r,{recursive:true,force:true});}
// A typed S15 boundary is consumed before the review producer is invoked: one sparse S14
// materialization pass is allowed, and the supervisor records the frontier state for the next S15.
{const outcomeFailure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-18T16:14:05.164Z"},outcomeJob={state:{status:"failed-nonretryable",failure:outcomeFailure,lastProgressStage:"S14",qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",gapFile:"assets/history/_review/shortlist_gaps.json",typedRecovery:{status:"exhausted",repairAttempts:1,frontierOnlyAttempts:1,ledgerHydrationAttempts:1,checkpointRebuildAttempts:1,checkpointMarkerAttempts:1,checkpointMarkerReplayAttempts:1,actionWindowAttempts:1}}}},outcomeAuthority={ok:true,commit:"after-outcome-rebind-fix",pinnedAt:Date.parse("2026-08-18T16:15:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(outcomeJob,outcomeAuthority).eligible,true,"stale candidate outcomes may consume one bounded local rebind after the typed frontier");assert.equal(terminalRepairEligibility(outcomeJob,outcomeAuthority).reason,"bounded S15 candidate outcome rebind","candidate outcome rebind reason is explicit");assert.equal(terminalRepairEligibility({...outcomeJob,state:{...outcomeJob.state,qualityGapRecovery:{...outcomeJob.state.qualityGapRecovery,outcomeRebind:{newBatchHash:"already-rebound"}}}},outcomeAuthority).eligible,false,"outcome rebind remains one-shot after its receipt is recorded");}
{const r=proofRoot();addAt(r,"typed-frontier-route","EP002");const batchHash="batch-typed-frontier",gapPath="assets/history/_review/shortlist_gaps.json",recoveryPath="assets/history/_review/typed_review_gap_recovery.json",candidateId="library:fixture-new",s14={id:"S14",retryIdentity:"history-strips",persistentSupervisor:{workflow:[{id:"materialize",kind:"remote-producer",packageScript:"history:strips",args:[]}] }},s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s14,s15]});writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash,items:{beat_one:{mediaType:"image",candidates:[{id:candidateId,mediaType:"image",relevanceScore:4}]}}});writeAt(r,"assets/history/_review/shortlist.json",{schemaVersion:1,episode:"EP002",batchHash,items:{beat_one:[]}});writeAt(r,gapPath,{episode:"EP002",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"reuse conflict"}]});writeAt(r,recoveryPath,{schemaVersion:1,episode:"EP002",batchHash,queues:{assignmentConflict:[{name:"beat_one",reason:"reuse conflict",normalizedReason:"GLOBAL_ASSIGNMENT_CONFLICT"}],actionWindow:[],illustrativeImageTerminal:[],providerCoverage:[],providerDeferred:[],evidenceRequired:[],rightsOrTechnical:[],semantic:[],ambiguousReview:[]}});const jobFile=path.join(r,"production/inbox/typed-frontier-route/job.json"),job=JSON.parse(fs.readFileSync(jobFile,"utf8"));job.state={status:"claimed",startupComplete:true,terminalRecovery:{attemptedAt:new Date().toISOString(),stage:"S15",reason:"bounded S15 typed residual queue boundary"},qualityGapRecovery:{batchHash,typedRecovery:{status:"manifested",manifest:recoveryPath}}};fs.writeFileSync(jobFile,JSON.stringify(job));const calls=[],executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{calls.push(call.script);return {ok:true};}};const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>{throw new Error("typed frontier must not invoke review reasoning");}}}).run();assert.equal(result.status,"progressed","typed boundary materializes a sparse frontier before S15");assert.deepEqual(calls,["history:strips"],"typed frontier does not replay the full S15 review producer");assert.equal(jobAt(r,"typed-frontier-route").state.qualityGapRecovery.typedRecovery.status,"frontier-materialized","typed frontier progress is durable");fs.rmSync(r,{recursive:true,force:true});}
// Once the widening proof is exhausted, the supervisor may take the explicit image-only terminal
// miss route exactly once. It must issue a job-scoped attestation, convert through the dedicated
// package route, and retain the normal independent verifier.
{const r=proofRoot();addAt(r,"quality-gap-terminal","EP002");const batchHash="batch-quality-terminal",gapPath="assets/history/_review/shortlist_gaps.json",candidateId="library:fixture-source",s15={id:"S15",retryIdentity:"media-review",persistentSupervisor:{qualityGapRecovery:{stageIds:["S12","S13","S14"],gapFile:gapPath,maxEpisodeWideningCycles:2},terminalMissRecovery:{packageScript:"media:review:resolve-gaps-terminal",verifyPackageScript:"history:review",kind:"exhausted-review-quality"},workflow:[{id:"review",kind:"remote-producer",packageScript:"media:review:llm",args:[]}]}};writeAt(r,"production/EXECUTION_MAP.json",{stages:[s15]});writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash,items:{beat_one:{outcome:"selected",mediaType:"image",productionClass:"illustrative",fallbackLadder:["owned-library","generated-last"],candidates:[{id:candidateId}]}}});writeAt(r,gapPath,{episode:"EP002",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"generic illustrative context"}],generatedAt:"before"});const manifestPath=path.join(r,"production/inbox/quality-gap-terminal/job.json"),manifest=JSON.parse(fs.readFileSync(manifestPath));manifest.state={status:"claimed",startupComplete:true,qualityGapRecovery:{exhausted:true,batchHash,cycleCount:2,gapCount:1,completedStageIds:["S12","S13","S14"]}};fs.writeFileSync(manifestPath,JSON.stringify(manifest));const calls=[],executor={startup:()=>({ok:true}),resolve:()=>s15,runPackage:call=>{calls.push(call);if(call.script==="media:review:llm"){writeAt(r,gapPath,{episode:"EP002",batchHash,gaps:[{name:"beat_one",source:"review-quality",reason:"generic illustrative context"}],generatedAt:new Date().toISOString()});return {ok:false,classification:"nonretryable",error:"semantic graph"};}return {ok:true};}};const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})}}).run();assert.equal(result.status,"progressed","explicitly illustrative image gaps use the bounded terminal-miss bridge");assert.deepEqual(calls.map(call=>call.script),["media:review:llm","media:review:resolve-gaps-terminal","history:review"],"terminal bridge converts once then runs independent verification");assert(calls[1].args.includes("--attestation"),"terminal conversion receives a supervisor-issued attestation path");const state=jobAt(r,"quality-gap-terminal").state;assert.equal(state.qualityGapRecovery.terminalMissRecovery.status,"completed","terminal conversion is durably one-shot");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();addAt(r,"stale-validator");writeAt(r,"scripts/EP777/script.md","script");let pos=0,packages=0;const stale={id:"S06",state:"COMPLETED_STALE",evidence:["scripts/EP###/script.md"],staleRecovery:{kind:"deterministic-validator",packageScript:"script:validate",args:["EP###"],requiresExistingEvidence:true},persistentSupervisor:{workflow:[{id:"must-not-author",kind:"author",artifact:"research/EP###/queries.json"}]}},next=stage("S07"),supervisor=new AutopilotSupervisor({root:r,executor:{startup:()=>({ok:true}),resolve:()=>pos?next:stale,runPackage:call=>{packages++;assert.equal(call.script,"script:validate");assert.deepEqual(call.args,["EP777"]);pos++;return {ok:true};}},reasoningAdapter:{run:()=>{throw new Error("stale PASS must not invoke author")}}});assert.equal(supervisor.run().status,"progressed","stale S06 evidence is recovered by deterministic validation");assert.equal(packages,1,"stale S06 validator runs exactly once");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();addAt(r,"cross");let pos=0,clock=Date.now();const stages=[stage("OLD"),stage("NEW"),stage("DONE")],executor={startup:()=>({ok:true}),resolve:()=>stages[pos],runRecoveryStep:()=>pos===0?{ok:false,classification:"provider-retryable",error:"provider failed"}:(pos++,{ok:true})},sup=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})},now:()=>clock});assert.equal(sup.run().status,"deferred-rate-limit");assert.equal(jobAt(r,"cross").state.failure.stage,"OLD","real provider failure writes current failure");clock=Date.parse(jobAt(r,"cross").state.deferredWorker.nextEligibleAt)+1;pos=1;assert.equal(sup.run().status,"progressed");assert.deepEqual(jobAt(r,"cross").state.counters.NEW,{retries:0,noProgress:0},"successful later stage does not inherit prior retry count");fs.rmSync(r,{recursive:true,force:true});}
for(const classification of ["credential-blocked","quota-blocked","budget-blocked","engine-not-ready"]){const r=proofRoot();addAt(r,`static-${classification}`);const f=makeProgressSupervisor(r,[stage("STATIC")],{failure:classification});assert.equal(f.supervisor.run().status,"blocked-infrastructure");assert.equal(f.supervisor.run().status,"blocked-infrastructure");assert.equal(jobAt(r,`static-${classification}`).state.counters.STATIC.retries,0,`${classification} does not consume provider retry`);fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();addAt(r,"nop");const f=makeProgressSupervisor(r,[stage("STILL")],{noProgress:true});assert.equal(f.supervisor.run().status,"no-progress");assert.equal(jobAt(r,"nop").state.counters.STILL.noProgress,1);assert.equal(f.supervisor.run().status,"repair-required");assert.equal(f.calls(),2,"no-progress stops rather than looping");assert.equal(jobAt(r,"nop").state.counters.STILL.retries,0,"no-progress consumes no provider retry");assert.equal(jobAt(r,"nop").state.failure.classification,"episode-repairable","no-progress limit writes a new repairable failure");assert.equal(jobAt(r,"nop").state.failure.message,"successful action did not advance canonical recovery","no-progress failure message is truthful");fs.rmSync(r,{recursive:true,force:true});}

// 5: scope is observed from disk, including previously-excluded job-control state.
{const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))),workflow={outerSupervisor:{workflow:[{id:"author",kind:"author",artifact:"build/allowed.json"}]}};let runNumber=0;const run=fn=>{const jobId=`scope-${++runNumber}`,dir=path.join(r,"production/jobs",jobId),job={jobId,episode:"EP777"};fs.mkdirSync(dir,{recursive:true});const supervisor=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{run:task=>{fn(task);return {ok:true,changedFiles:[]};}}});assert.equal(supervisor.acquireLease(dir,job,policy),true,"direct workflow scope fixture owns its supervisor lease");return supervisor.executeWorkflow(workflow,job,dir,policy);};assert.equal(run(task=>writeAt(r,task.allowedArtifacts[0],"ok")).ok,true,"allowed artifact write passes");assert.equal(run(task=>{writeAt(r,task.allowedArtifacts[0],"ok2");writeAt(r,"build/unrelated.json","bad");}).classification,"episode-repairable","unrelated episode write fails closed");assert.equal(run(()=>writeAt(r,"build/tools/hostile.mjs","bad")).classification,"engineering-repair-required","protected source write requires engineering repair");assert.equal(run(()=>writeAt(r,"production/jobs/other/job.json","bad")).classification,"engineering-repair-required","job-control mutation is observed despite fake changedFiles claim");assert(snapshotFiles(r).has("production/jobs/other/job.json"),"control plane is included in snapshots");fs.rmSync(r,{recursive:true,force:true});}
{const step={id:"bounded-author",kind:"author",artifact:"build/out.json",instruction:"Preserve exact input bindings.",webSearch:"off"},task=taskFor(step,{id:"S21"},{episode:"EP777",jobId:"instruction"},"job-dir",{tier:"cheap"});assert.equal(task.artifactContract.instruction,step.instruction,"reasoning task receives the map-declared bounded author instruction");assert.equal(task.webSearch,"off","taskFor preserves the non-live S06-style route declaration");}
// Validator repair work orders receive a unique internal id, but the reasoning task must keep
// the original producer workflow identity so exact hermetic fixtures can handle the bounded retry.
{
  const repairStep={id:"author-generated-residual-prompts-validation-repair",kind:"author-if-terminal-miss",artifact:"build/generated_residual_plan.json",repairFailure:{validator:"image:review",error:"weighted relevance below floor"}};
  const task=taskFor(repairStep,{id:"S17"},{episode:["EP","902"].join(""),jobId:"repair-identity"},"job-dir",{tier:"cheap"});
  assert.equal(task.workflowStep,"author-generated-residual-prompts","validator repair keeps the original workflow-step identity for fixture routing");
  assert.equal(task.purpose,"author-generated-residual-prompts","validator repair purpose remains bound to the original producer");
  const literal=taskFor({...repairStep,repairFailure:null},{id:"S17"},{episode:["EP","902"].join(""),jobId:"ordinary-identity"},"job-dir",{tier:"cheap"});
  assert.equal(literal.workflowStep,repairStep.id,"without repair feedback, a map step id remains literal");
}
{const r=proofRoot();writeAt(r,"inputs/a.md","same authoritative text");writeAt(r,"inputs/b.md","same authoritative text");writeAt(r,"inputs/large.md","x".repeat(100));const envelope=inputEvidenceEnvelope(r,["inputs/a.md","inputs/b.md"],"EP777",{maxBytes:1000});assert.equal(envelope.evidence[0].content,"same authoritative text","OpenCode input envelope carries exact declared content");assert.equal(envelope.evidence[1].contentRef,"inputs/a.md","identical hash-bound inputs are deduplicated");assert.equal(envelope.requiresFileAccess,false);const oversized=inputEvidenceEnvelope(r,["inputs/large.md"],"EP777",{maxBytes:10});assert.equal(oversized.requiresFileAccess,true,"oversized evidence routes to a file-capable worker instead of truncating");assert.equal(Object.hasOwn(oversized.evidence[0],"content"),false,"oversized evidence is never silently truncated");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot(),missing="inputs/prior-review.json",evidence=inputEvidenceEnvelope(r,[missing],"EP777").evidence,task={runId:"absence-run",episode:"EP777",stage:"S21",workflowStep:"author-storyboard-revision",allowedArtifacts:["build/out.json"],inputEvidence:evidence},proposal={runId:task.runId,episode:task.episode,stage:task.stage,workflowStep:task.workflowStep,artifacts:[{path:"build/out.json",content:"proposal\n"}],inputEvidence:evidence};assert.deepEqual(evidence,[{path:missing,sha256:null,exists:false}],"missing authoritative input is represented explicitly as hash-bound absence");assert.equal(validateArtifactProposal({root:r,task,result:{proposal}}).ok,true,"a proposal remains valid when an input proven absent at task creation is still absent");writeAt(r,missing,{late:true});assert.equal(validateArtifactProposal({root:r,task,result:{proposal}}).ok,false,"a previously absent authoritative input fails closed if it appears before proposal commit");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();writeAt(r,"build/config/worker_orchestration.json",{stateFile:"build/runtime/worker_pool_state.json",rateLimitStateFile:"build/runtime/provider_rate_limit_state.json",cacheRoot:"build/runtime/worker_cache"});const relative="build/runtime/worker_pool_state.json",file=path.join(r,relative),before=new Map(),after=new Map();writeAt(r,relative,{schemaVersion:1,models:{"opencode-go/test":{calls:1,failures:1}},taskFailures:{fingerprint:{error:"bounded refusal"}}});after.set(relative,sha256File(r,relative));const result={launcher:"opencode-go-direct",infrastructureWrites:[{path:relative,beforeSha256:null,afterSha256:after.get(relative)}]},verified=removeVerifiedWorkerInfrastructure({root:r,result,before,after,changed:[relative]});assert.equal(verified.ok,true,"trusted OpenCode bridge telemetry is schema/hash verified");assert.deepEqual(verified.changed,[],"verified bridge telemetry is removed from model mutation scope");const malformed={...result,infrastructureWrites:[{...result.infrastructureWrites[0],afterSha256:"0".repeat(64)}]};assert.equal(removeVerifiedWorkerInfrastructure({root:r,result:malformed,before,after,changed:[relative]}).ok,false,"telemetry hash tampering fails closed");assert.deepEqual(removeVerifiedWorkerInfrastructure({root:r,result,before,after,changed:[relative,"build/runtime/unrelated.json"]}).changed,["build/runtime/unrelated.json"],"unrelated runtime mutation remains visible");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot();writeAt(r,"build/config/worker_orchestration.json",{stateFile:"build/runtime/worker_pool_state.json",rateLimitStateFile:"build/runtime/provider_rate_limit_state.json",cacheRoot:"build/runtime/worker_cache"});const relative="build/runtime/provider_rate_limit_state.json",before=new Map(),after=new Map(),reservation={reservationId:"peer-reservation",scopeKey:"account-subscription|peer",kind:"requests",amount:1,expiresAt:Date.now()+60000};writeAt(r,relative,{schemaVersion:1,observations:{},reservations:{[reservation.reservationId]:reservation}});after.set(relative,sha256File(r,relative));const result={launcher:"opencode-go-direct",infrastructureWrites:[{path:relative,beforeSha256:null,afterSha256:after.get(relative)}]};assert.equal(removeVerifiedWorkerInfrastructure({root:r,result,before,after,changed:[relative]}).ok,true,"valid concurrent peer reservations do not create a false engineering failure");assert.equal(isProtectedPath("build/runtime/unmanifested.json"),true,"unmanifested runtime-authority mutations are engineering protected");fs.rmSync(r,{recursive:true,force:true});}

// A failed deterministic validator receives one feedback-driven artifact repair. The retry
// happens only after an actual in-scope write; the validator itself remains out of model scope.
{const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))),dir=path.join(r,"production/jobs","validator-repair");fs.mkdirSync(dir,{recursive:true});const job={jobId:"validator-repair",episode:"EP777"};let validations=0;const tasks=[];const executor={runPackage:()=>++validations===1?{ok:false,classification:"episode-repairable",error:"item01: sourceIds missing"}:{ok:true}};const adapter={run:task=>{tasks.push(task);writeAt(r,task.allowedArtifacts[0],task.repairContext?"repaired with source binding":"initial invalid draft");return {ok:true};}};const workflow={id:"S17",persistentSupervisor:{workflow:[{id:"author-script-evidence",kind:"author",artifact:"scripts/EP###/beats.json"},{id:"validate-script-evidence",kind:"deterministic-validator",packageScript:"fixture:validate",args:[]}]}};const supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:adapter});assert.equal(supervisor.acquireLease(dir,job,policy),true,"validator-repair fixture owns its supervisor lease");const result=supervisor.executeWorkflow(workflow,job,dir,policy);assert.equal(result.ok,true,"validator repair succeeds only after a changed in-scope artifact");assert.equal(validations,2,"validator runs once, then exactly once after repair");assert.equal(tasks.length,2,"repair reuses the bounded reasoning adapter");assert.equal(tasks[1].stage,"S17","repair retains the parent stage identity");assert.equal(tasks[1].workflowStep,"author-script-evidence","repair retains the original producer workflow identity");assert.equal(tasks[1].repairContext.validator,"fixture:validate","repair receives canonical validator identity");assert.match(tasks[1].repairContext.error,/sourceIds missing/,"repair receives exact validator failure");assert.deepEqual(tasks[1].allowedArtifacts,["scripts/EP777/beats.json"],"repair scope remains producer-declared");assert.equal(result.reasoningRuns.at(-1).kind,"episode-artifact-repair","repair is recorded distinctly");fs.rmSync(r,{recursive:true,force:true});}

// 6: B observes EP001 as unused, A wins immediately before B mkdir, then B sees EEXIST and retries.
{const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json")));let observed=false,winner;const a=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"A"});const b=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"B",beforeReserveMkdir:({candidate})=>{if(candidate==="EP001"&&!observed){observed=true;winner=a.reserve(policy,{jobId:"A"});}}});assert.equal(b.reserve(policy,{jobId:"B"}),"EP002","EEXIST race retries next automatic candidate");assert.equal(winner,"EP001","A won between B availability check and mkdir");assert.throws(()=>b.reserve(policy,{jobId:"explicit",episode:"EP001"}),/collision/,"explicit race collision fails closed");fs.rmSync(r,{recursive:true,force:true});}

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
{const r=proofRoot(),ep="EP777",summary="# Run Summary\n## SLICE â€” PASS\n## AUDIT â€” PASS\n## RENDER â€” PASS\n## VISUALQA â€” PASS\n## CONCAT â€” PASS\n## YTMETA â€” PASS\n",put=(p,v)=>writeAt(r,p,v);put("videos/EP777/EP777_FINAL.mp4","final");put("videos/EP777/chapters/a.mp4","chapter");put("videos/EP777/YOUTUBE.md","# EP777 packaging\n");put("videos/EP777/EP777.srt","1\n00:00:00,000 --> 00:00:01,000\nhello\n");put("build/transcripts/EP777.json",{engine:"assemblyai-v2",segments:[{start:0,end:1,text:"hello"}]});put("build/RUN_SUMMARY.md",summary);put("build/run_summary_identity.json",{episode:ep,stage:"S25",stageRunnerName:"outer-supervisor-guarded-assembly",assemblyRunId:"r",classification:"fresh-final-pass",runSummary:binding(r,"build/RUN_SUMMARY.md")});put("build/semantic_qa/EP777/review_sheet.json",{episode:ep,producerRunId:"p",sourceHashes:{},frames:[]});put("build/semantic_qa_pass.json",{episode:ep,reviewSheetSha256:sha256File(r,"build/semantic_qa/EP777/review_sheet.json"),reviewerRunId:"q",verdicts:[]});put("build/visual_qa_pass.json",{schemaVersion:2,episode:ep,status:"PASS",semanticEvidence:{passSha256:sha256File(r,"build/semantic_qa_pass.json"),reviewSheetSha256:sha256File(r,"build/semantic_qa/EP777/review_sheet.json")},renderHashes:[{file:"videos/EP777/chapters/a.mp4",sha256:sha256File(r,"videos/EP777/chapters/a.mp4")} ]});const finalSha=sha256File(r,"videos/EP777/EP777_FINAL.mp4");put("build/concat_manifest_EP777.json",{episode:ep,runId:"r",totalExpectedSeconds:1,createdAtMs:1});const concatSha=sha256File(r,"build/concat_manifest_EP777.json");put("assets/audio/music/music_manifest.json",{episode:ep,cues:[]});put("assets/audio/sfx/generated_sfx_manifest.json",{episode:ep,cues:[]});const musicSha=sha256File(r,"assets/audio/music/music_manifest.json"),sfxSha=sha256File(r,"assets/audio/sfx/generated_sfx_manifest.json");put("build/audio_mix_EP777.json",{episode:ep,runId:"r",outputSha256:finalSha,musicManifest:"assets/audio/music/music_manifest.json",musicManifestSha256:musicSha,sfxManifest:"assets/audio/sfx/generated_sfx_manifest.json",sfxManifestSha256:sfxSha,files:[]});const qaDir="build/media_qa/EP777",contactSheet=`${qaDir}/contact_sheet.jpg`,packetFile=`${qaDir}/qa_packet.json`,dashboardFile=`${qaDir}/index.html`;put(contactSheet,"fixture contact sheet");const packet={schemaVersion:1,episode:ep,status:"PASS",runId:"r",final:{path:"videos/EP777/EP777_FINAL.mp4",sha256:finalSha},visualSamples:{strategy:"nine-evenly-spaced-frames",contactSheet,contactSheetSha256:sha256File(r,contactSheet)},audio:{clippingRisk:false,integratedLufs:-16,truePeakDbfs:-3},provenance:{concatManifest:"build/concat_manifest_EP777.json",concatManifestSha256:concatSha,audioMix:"build/audio_mix_EP777.json",audioMixSha256:sha256File(r,"build/audio_mix_EP777.json")}};put(packetFile,packet);put(dashboardFile,"<html>media QA fixture</html>");put("build/final_media_pass.json",{episode:ep,final:"videos/EP777/EP777_FINAL.mp4",finalSha256:finalSha,runId:"r",concatManifest:"build/concat_manifest_EP777.json",concatManifestSha256:concatSha,audio:{mixAttestation:"build/audio_mix_EP777.json",mixAttestationSha256:sha256File(r,"build/audio_mix_EP777.json"),musicManifest:"assets/audio/music/music_manifest.json",musicManifestSha256:musicSha,sfxManifest:"assets/audio/sfx/generated_sfx_manifest.json",sfxManifestSha256:sfxSha},mediaQa:{packet:packetFile,packetSha256:sha256File(r,packetFile),dashboard:dashboardFile,dashboardSha256:sha256File(r,dashboardFile),contactSheet,contactSheetSha256:sha256File(r,contactSheet)}});put("build/youtube_meta_pass.json",{schemaVersion:1,episode:ep,finalSha256:finalSha,transcript:"build/transcripts/EP777.json",transcriptSha256:sha256File(r,"build/transcripts/EP777.json"),youtubeSha256:sha256File(r,"videos/EP777/YOUTUBE.md"),srtSha256:sha256File(r,"videos/EP777/EP777.srt")});put("production/EXECUTION_MAP.json","{\"stages\":[]}");put("build/run_summary_route.json",{episode:ep,assemblyRunId:"r",runSummary:binding(r,"build/RUN_SUMMARY.md"),runSummaryIdentity:binding(r,"build/run_summary_identity.json"),classification:"fresh-final-pass",next:"S28"});const d=validateDeliveryInputs(r,ep),verify={episode:ep,status:"delivery-verified",assemblyRunId:"r",route:binding(r,"build/run_summary_route.json"),runSummary:binding(r,"build/RUN_SUMMARY.md"),runSummaryIdentity:binding(r,"build/run_summary_identity.json"),finalMediaPass:binding(r,"build/final_media_pass.json"),semanticQa:{...binding(r,"build/semantic_qa_pass.json"),reviewSheet:binding(r,d.semantic.sheetFile)},visualQa:binding(r,"build/visual_qa_pass.json"),metadata:binding(r,"build/youtube_meta_pass.json"),final:{path:d.final,sha256:d.media.finalSha256},executionMap:binding(r,"production/EXECUTION_MAP.json")};atomicJson(r,"build/delivery_verification.json",verify);const v=validateFinalization(r,ep);atomicJson(r,"build/delivery_complete.json",{episode:ep,status:"production-delivery-complete",assemblyRunId:"r",deliveryVerification:binding(r,"build/delivery_verification.json"),route:v.route,runSummary:v.runSummary,runSummaryIdentity:v.runSummaryIdentity,finalMediaPass:v.finalMediaPass,semanticQa:v.semanticQa,visualQa:v.visualQa,metadata:v.metadata,final:v.final,executionMap:v.executionMap});put("build/project_close.json",{});addAt(r,"complete",ep);let executions=0;const executor={startup:()=>({ok:true}),resolve:()=>null,runRecoveryStep:()=>{executions++;return {ok:true};}},first=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>{throw new Error("must not reason");}}});assert.equal(first.run().status,"repair-required","malformed project_close.json must block supervisor completion");const closeDoc={schemaVersion:2,episode:ep,status:"complete",closedAt:"2026-09-06T12:00:00.000Z",assemblyRunId:v.assemblyRunId,deliveryComplete:binding(r,"build/delivery_complete.json"),final:v.final,metadata:v.metadata,retainedWorkingEvidenceScope:"episode inputs, fetched/generated media, review evidence, logs, and final output retained",eligibleForLaterCleanup:true,cleanupAuthority:"separate user-only final_acceptance two-message flow"};put("build/project_close.json",closeDoc);assert.equal(first.run().status,"completed","valid semantic S30 close completes after strict S28 evidence");const closeHash=sha256File(r,"build/project_close.json"),second=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>{throw new Error("must not reason");}}});assert.equal(second.run().status,"idle","completed job is not reclaimed on restart");assert.equal(executions,0,"completed restart executes neither package nor reasoning");assert.equal(sha256File(r,"build/project_close.json"),closeHash,"project close is untouched");fs.rmSync(r,{recursive:true,force:true});}
// Parent stage heartbeat provenance is replayed from canonical journal semantics, including
// repeated heartbeats and exact history truncation, instead of assuming one appended event.
{
  const runId="22222222-2222-4222-8222-222222222222", baseMs=Date.parse("2026-08-14T10:00:00.000Z");
  const observation=journal=>{const raw=`${JSON.stringify(journal,null,2)}\n`,active=journal.active?.[runId],status=renderStageStatus(journal,{nowMs:Date.parse(journal.updatedAt),isRunAlive:pid=>pid===active?.pid});return {journal,status,journalSha:crypto.createHash("sha256").update(raw).digest("hex"),statusSha:crypto.createHash("sha256").update(status).digest("hex")};};
  const fixture=({status="started",historyCount=1,note}={})=>{const at=new Date(baseMs).toISOString(),active={runId,stage:"autonomous-recovery",status,agent:"codex",episode:"EP002",pid:process.pid,parentRunId:null,startedAt:at,updatedAt:at,next:"stop before S19",command:["node","fixture"],details:{approvedScript:"wassupdoc"}};if(note!==undefined)active.note=note;const filler=Array.from({length:Math.max(0,historyCount-1)},(_,i)=>({runId:`filler-${i}`,stage:"fixture",status:"completed",updatedAt:new Date(baseMs-500000+i).toISOString(),event:"completed"}));return {schemaVersion:1,project:"fixture",episode:"EP002",updatedAt:at,lastCompleted:null,active:{[runId]:active},history:[...filler,{...active,event:status}]};};
  const advance=(prior,count,notes=[])=>{const next=structuredClone(prior);for(let i=0;i<count;i++){const current=next.active[runId],updatedAt=new Date(baseMs+(i+1)*15000).toISOString(),event={...current,status:"running",updatedAt};if(notes[i])event.note=notes[i];next.active[runId]=event;next.history=[...next.history,{...event,event:"running"}].slice(-499);next.updatedAt=updatedAt;}return next;};
  for(const count of [1,2,3,6,33]){const prior=fixture(),next=advance(prior,count);assert.equal(verifiedCurrentStageHeartbeat({runId,before:observation(prior),after:observation(next)}),true,`${count} canonical parent heartbeat(s) pass`);}
  {const prior=fixture({historyCount:499}),next=advance(prior,6);assert.equal(next.history.length,499,"history fixture crosses canonical cap");assert.equal(verifiedCurrentStageHeartbeat({runId,before:observation(prior),after:observation(next)}),true,"499-cap heartbeat replay passes exact slice behavior");}
  {const prior=fixture({status:"running",note:"carried"}),next=advance(prior,2,[undefined,"updated"]);assert.equal(next.history.at(-2).note,"carried","empty heartbeat carries prior note");assert.equal(verifiedCurrentStageHeartbeat({runId,before:observation(prior),after:observation(next)}),true,"running prior and note carry/update pass");}
  const prior=fixture(),valid=advance(prior,3),passes=(p=prior,n=valid,id=runId)=>verifiedCurrentStageHeartbeat({runId:id,before:observation(p),after:observation(n)});
  assert.equal(passes(prior,valid,""),false,"missing STAGE_RUN_ID has no exemption");
  assert.equal(passes(prior,valid,"invalid"),false,"invalid STAGE_RUN_ID has no exemption");
  assert.equal(passes(prior,valid,"33333333-3333-4333-8333-333333333333"),false,"wrong environment runId has no exemption");
  {const bad=structuredClone(prior);bad.active[runId].runId="44444444-4444-4444-8444-444444444444";assert.equal(passes(bad,valid),false,"embedded runId differing from map key fails");}
  {const bad=structuredClone(valid);bad.active[runId].runId="44444444-4444-4444-8444-444444444444";assert.equal(passes(prior,bad),false,"final embedded runId differing from map key fails");}
  {const bad=structuredClone(prior);bad.active[runId].pid="not-a-pid";assert.equal(passes(bad,valid),false,"malformed prior parent state fails closed");}
  {const bad=structuredClone(prior);bad.active[runId].event="started";assert.equal(passes(bad,valid),false,"noncanonical active-run fields fail closed");}
  {const bad=structuredClone(valid);bad.history.at(-1).runId="foreign";assert.equal(passes(prior,bad),false,"foreign run heartbeat insertion fails");}
  for(const status of ["parked","completed","failed"]){const bad=fixture({status});assert.equal(passes(bad,advance(bad,1)),false,`${status} prior state cannot receive exemption`);}
  {const bad=structuredClone(valid),tail=bad.history.splice(-3).reverse();bad.history.push(...tail);assert.equal(passes(prior,bad),false,"reordered heartbeat events fail");}
  {const bad=structuredClone(valid);bad.history.at(-2).updatedAt=new Date(baseMs-1).toISOString();assert.equal(passes(prior,bad),false,"heartbeat timestamp regression fails");}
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
    const r=proofRoot(),jobDir=path.join(r,"production/jobs/heartbeat-workflow");fs.mkdirSync(jobDir,{recursive:true});
    const tracker=beginStage("autonomous-recovery",{root:r,episode:"EP002",next:"stop before S19",command:["node","fixture"]}),previous=process.env.STAGE_RUN_ID;process.env.STAGE_RUN_ID=tracker.runId;
    let beforeSeen=false,afterSeen=false;
    const observeChanges=phase=>{
      if(phase==="before"&&raceBefore&&!beforeSeen){beforeSeen=true;tracker.heartbeat("race before generic snapshot");}
      if(phase==="after"&&raceAfter&&!afterSeen){afterSeen=true;tracker.heartbeat("race after control observation");}
      if(phase==="before"&&transientWindow){const active=readStageJournal(r).active[tracker.runId],files=["build/stage_journal.json.lock",`build/stage_journal.json.${active.pid}.tmp`,`build/STAGE_STATUS.md.${active.pid}.tmp`];for(const file of files)writeAt(r,file,"canonical transient fixture");const snap=snapshotFiles(r);for(const file of files)fs.rmSync(path.join(r,file),{force:true});return snap;}
      return snapshotFiles(r);
    };
    const adapter={run:task=>{if(!deferred)writeAt(r,task.allowedArtifacts[0],{episode:"EP002",queries:["fixture"]});for(let i=0;i<heartbeats;i++)tracker.heartbeat("child process still running");mutation?.({r,task,tracker});const paths=reasoningSidecarPaths(task,r),result={ok:!deferred,status:deferred?"deferred-rate-limit":undefined,runId:task.runId,taskFile:paths[0],resultFile:paths[1]};writeAt(r,paths[0],task);writeAt(r,paths[1],result);return result;}};
    const stage={id:"S06",outerSupervisor:{workflow:[{id:"author-grocery-research-queries",kind:"author",artifact:"research/EP002/grocery_queries.json"}]}},job={jobId:"heartbeat-workflow",episode:"EP002"},workflowPolicy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))),supervisor=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:adapter,observeChanges});assert.equal(supervisor.acquireLease(jobDir,job,workflowPolicy),true,"heartbeat workflow fixture owns its supervisor lease");const result=supervisor.executeWorkflow(stage,job,jobDir,workflowPolicy);
    if(previous===undefined)delete process.env.STAGE_RUN_ID;else process.env.STAGE_RUN_ID=previous;
    fs.rmSync(r,{recursive:true,force:true});return result;
  };
  const six=runScenario({heartbeats:6});assert.equal(six.ok,true,"real workflow accepts six canonical parent heartbeats");assert.deepEqual(six.reasoningRuns[0].changedFiles,["research/EP002/grocery_queries.json"],"workflow evidence retains only declared artifact after sidecar and heartbeat provenance");
  assert.equal(runScenario({raceBefore:true}).ok,true,"heartbeat between control-before and generic-before snapshot passes");
  assert.equal(runScenario({raceAfter:true}).ok,true,"heartbeat between control-after and generic-after snapshot passes");
  assert.equal(runScenario({transientWindow:true}).ok,true,"exact current-parent lock/temp atomic-write window is isolated");
  assert.equal(runScenario({mutation:({r})=>writeAt(r,"runtime/unrelated.tmp","bad")}).classification,"episode-repairable","unrelated tmp mutation remains observable");
  assert.equal(runScenario({mutation:({r})=>writeAt(r,"runtime/unrelated.lock","bad")}).classification,"episode-repairable","unrelated lock mutation remains observable");
  assert.equal(runScenario({heartbeats:1,mutation:({r})=>{const file=path.join(r,"build/stage_journal.json"),journal=JSON.parse(fs.readFileSync(file));journal.lastFailure={runId:"hostile",status:"failed"};fs.writeFileSync(file,`${JSON.stringify(journal,null,2)}\n`);}}).classification,"engineering-repair-required","valid heartbeat plus control-plane tamper remains an engineering violation");
  assert.equal(runScenario({mutation:({r})=>fs.appendFileSync(path.join(r,"build/STAGE_STATUS.md"),"\nHOSTILE STATUS")}).classification,"engineering-repair-required","arbitrary status tamper remains an engineering violation");
  assert.equal(runScenario({raceBefore:true,mutation:({r})=>writeAt(r,"build/unrelated.json","bad")}).classification,"episode-repairable","actual model mutation remains visible during snapshot race");
  assert.equal(runScenario({deferred:true}).status,"deferred-rate-limit","clean provider defer remains honored");
  assert.equal(runScenario({deferred:true,mutation:({r})=>writeAt(r,"runtime/deferred-tamper.json","bad")}).classification,"episode-repairable","provider defer cannot conceal an unrelated mutation");
}
{const failure={classification:"nonretryable",stage:"S12",message:"history:candidates exit: exit 1",recordedAt:"2026-08-16T19:22:52.481Z",engineContract:{commit:"protected-baseline"}},job={state:{status:"failed-nonretryable",failure}},authority={ok:true,commit:"auto-producer-fix",pinnedAt:Date.parse("2026-08-16T19:19:20.826Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test",autoRepinnedCommit:"auto-producer-fix",autoApprovalAt:"2026-08-16T19:25:17.029Z"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"newer logged AUTO producer repair may recover a terminal S12 candidate failure");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S12 AUTO producer recovery","S12 AUTO recovery reason remains explicit");assert.equal(terminalRepairEligibility(job,{...authority,autoApprovalAt:"2026-08-16T19:22:52.481Z"}).eligible,false,"S12 AUTO approval at or before failure cannot reopen it");}
{const failure={classification:"provider-retryable",stage:"S12",message:"media:preflight:s12-refresh exit: exit 1",recordedAt:"2026-08-16T23:35:21.194Z"},job={state:{status:"failed-nonretryable",failure}},authority={ok:true,commit:"after-preflight-classification-fix",pinnedAt:Date.parse("2026-08-16T23:36:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(terminalRepairEligibility(job,authority).eligible,true,"legacy provider-preflight terminalization reopens only under a newer delegated engine");assert.equal(terminalRepairEligibility(job,authority).reason,"bounded S12 provider-preflight recovery","provider-preflight recovery reason remains explicit");assert.equal(terminalRepairEligibility({...job,state:{...job.state,failure:{...failure,engineContract:{commit:authority.commit}}}},authority).eligible,false,"same engine cannot reopen provider-preflight terminalization");assert.equal(terminalRepairEligibility({...job,state:{...job.state,failure:{...failure,message:"other S12 failure"}}},authority).eligible,false,"unrelated S12 provider failures remain terminal");}
{const r=proofRoot(),batchHash="action-no-provider-batch",names=["action_one","action_two"],metrics={schemaVersion:1,at:"2026-08-19T13:28:00.000Z",episode:"EP002",stageRunId:"no-provider-action-run",status:"exit-1",batchHash,reviewTaskCalls:8,providerDispatches:8,providerRequestRows:0,providerRequestAttempts:0,successfulProviderRequests:0,rateLimitedAttempts:0,transportFailures:0,zeroTokenAttempts:0,failedAllocationNames:names};writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash,items:{}});writeAt(r,"build/analytics/media_review_metrics.jsonl",`${JSON.stringify(metrics)}\n`);const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T13:27:26.960Z",batchHash,gapTaxonomy:{videoActionWindowMissing:2,globalAssignmentConflict:9,providerCoverageIncomplete:0,providerDeferred:0,reviewNotCompleted:0}},baseState={status:"failed-nonretryable",lastProgressStage:"S15",failure,terminalRecovery:{attemptedAt:"2026-08-19T13:27:08.247Z",authorityCommit:"old-action-authority",reason:"bounded S15 interrupted action-window recovery"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",batchHash,gapFile:"assets/history/_review/shortlist_gaps.json",reconciliation:{status:"scope-violation-interrupted",batchHash},typedQueues:{actionWindow:names.map(name=>({name})),assignmentConflict:[],semantic:[]},typedRecovery:{status:"exhausted",assignmentActionAttempts:1,actionWindowAttempts:1,actionWindowNoProviderAttempts:0},terminalMissRecovery:null}},authority={ok:true,commit:"new-action-no-provider-fix",pinnedAt:Date.parse("2026-08-19T13:30:00.000Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(TYPED_MANIFEST_RECOVERY_REASONS.has("bounded S15 action-window no-provider retry"),true,"no-provider action retry is wired through the typed manifest route");assert.equal(terminalRepairEligibility({episode:"EP002",state:baseState},authority,{root:r}).reason,"bounded S15 action-window no-provider retry","zero-provider action attempt reopens only the exact action scope");writeAt(r,"build/analytics/media_review_metrics.jsonl",`${JSON.stringify({...metrics,providerDispatches:2,providerRequestRows:1,providerRequestAttempts:1,successfulProviderRequests:1})}\n`);assert.equal(terminalRepairEligibility({episode:"EP002",state:{...baseState,failure:{...failure,recordedAt:"2026-08-19T13:27:26.960Z"}}},authority,{root:r}).eligible,false,"a real provider attempt cannot use the no-provider retry");writeAt(r,"build/analytics/media_review_metrics.jsonl",`${JSON.stringify(metrics)}\n`);assert.equal(terminalRepairEligibility({episode:"EP002",state:{...baseState,qualityGapRecovery:{...baseState.qualityGapRecovery,typedRecovery:{...baseState.qualityGapRecovery.typedRecovery,actionWindowNoProviderAttempts:1}}}},authority,{root:r}).eligible,false,"the no-provider action retry is one-shot");writeAt(r,"build/analytics/media_review_metrics.jsonl",`${JSON.stringify({...metrics,failedAllocationNames:[...names,"unrelated"]})}\n`);assert.equal(terminalRepairEligibility({episode:"EP002",state:baseState},authority,{root:r}).eligible,false,"an expanded failed scope cannot use the exact action retry");fs.rmSync(r,{recursive:true,force:true});}
{const r=proofRoot(),batchHash="action-cache-bypass-batch",names=["action_one","action_two"],metrics={schemaVersion:1,at:"2026-08-19T14:13:13.617Z",episode:"EP002",stageRunId:"cache-bypass-run",status:"exit-1",batchHash,reviewTaskCalls:8,providerDispatches:8,providerRequestRows:0,providerRequestAttempts:0,successfulProviderRequests:0,rateLimitedAttempts:0,transportFailures:0,zeroTokenAttempts:0,failedAllocationNames:names};const items=Object.fromEntries(names.map(name=>[name,{mediaType:"video",actionRequirement:{mode:"required"},timelineStartSec:0,timelineEndSec:5,candidates:[]} ]));writeAt(r,"assets/history/_review/candidates.json",{schemaVersion:2,episode:"EP002",batchHash,items});writeAt(r,"assets/history/_review/selections.json",{schemaVersion:2,batchHash,candidateVerdicts:{}});writeAt(r,"build/analytics/media_review_metrics.jsonl",`${JSON.stringify(metrics)}\n`);const failure={classification:"review-resourcing-exhausted",stage:"S15",message:"typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",recordedAt:"2026-08-19T14:13:14.003Z",batchHash,gapTaxonomy:{videoActionWindowMissing:2,globalAssignmentConflict:9,providerCoverageIncomplete:0,providerDeferred:0,reviewNotCompleted:0,rawKinds:{review_not_completed:2}}},job={episode:"EP002",state:{status:"failed-nonretryable",lastProgressStage:"S15",failure,terminalRecovery:{attemptedAt:"2026-08-19T14:12:47.000Z",authorityCommit:"old-action-authority",reason:"bounded S15 action-window no-provider retry"},qualityGapRecovery:{aggregateBoundary:"REVIEW_RESOURCE_EXHAUSTED",batchHash,reconciliation:{status:"scope-violation-interrupted",batchHash},typedQueues:{actionWindow:names.map(name=>({name})),assignmentConflict:[],semantic:[]},typedRecovery:{status:"exhausted",assignmentActionAttempts:1,actionWindowAttempts:1,actionWindowNoProviderAttempts:1,staleActionCheckpointAttempts:0},terminalMissRecovery:null}}},authority={ok:true,commit:"new-action-cache-bypass-fix",pinnedAt:Date.parse("2026-08-19T14:31:52.908Z"),pinnedBy:"agent",authority:"delegated-by-user",delegationId:"build-delegation-test"};assert.equal(TYPED_MANIFEST_RECOVERY_REASONS.has("bounded S15 action-window cache-bypass retry"),true,"cache-bypass action retry is wired through the typed manifest route");assert.equal(terminalRepairEligibility(job,authority,{root:r}).reason,"bounded S15 action-window cache-bypass retry","stale response-cache evidence reopens only the exact typed action scope");assert.equal(terminalRepairEligibility({...job,state:{...job.state,qualityGapRecovery:{...job.state.qualityGapRecovery,typedRecovery:{...job.state.qualityGapRecovery.typedRecovery,staleActionCheckpointAttempts:1}}}},authority,{root:r}).eligible,false,"cache-bypass action retry is one-shot");writeAt(r,"build/analytics/media_review_metrics.jsonl",`${JSON.stringify({...metrics,providerRequestRows:1,providerRequestAttempts:1,successfulProviderRequests:1})}\n`);assert.equal(terminalRepairEligibility(job,authority,{root:r}).eligible,false,"cache-bypass retry cannot follow a real provider request");fs.rmSync(r,{recursive:true,force:true});}
// A genuine current-batch required video action with complete provider coverage opens only the
// one-shot action-source route; semantic/assignment gaps remain present and provider coverage is
// never relabeled as incomplete. The same route is refused for a second attempt.
{
  const r = proofRoot(), batchHash = "a".repeat(64), name = "action_source_row";
  writeAt(r, "assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash, items: {[name]: {mediaType: "video", actionRequirement: {mode: "required", description: "hold"}, candidates: [], expectedProviders: ["pexels"]}}});
  writeAt(r, "assets/history/_review/selections.json", {schemaVersion: 2, batchHash, candidateVerdicts: {}});
  writeAt(r, "assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP002", batchHash, gaps: [{name, kind: "video_action_window_missing", reason: "ACTION_WINDOW_MISSING"}]});
  const failure = {classification: "review-resourcing-exhausted", stage: "S15", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash, gapFile: "assets/history/_review/shortlist_gaps.json", gapTaxonomy: {videoActionWindowMissing: 1, providerCoverageIncomplete: 0, providerDeferred: 0}};
  const job = {episode: "EP002", state: {lastProgressStage: "S14", failure, qualityGapRecovery: {typedRecovery: {status: "exhausted", actionSourceRepairAttempts: 0}, terminalMissRecovery: null}}};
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
    episode: "EP002",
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
  const job = {episode: "EP002", state: {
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
    episode: "EP002",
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
    episode: "EP002",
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
    episode: "EP002",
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
  writeAt(projectionRoot, "assets/history/_review/candidates.json", {schemaVersion: 2, episode: "EP002", batchHash: newBatch, items: {
    [name]: {outcome: "selected", mediaType: "image", candidates: [{id: candidateId, provider: "pixabay", mediaType: "image"}]},
  }});
  const gapRows = [{name, source: "review-quality", reason: `no current ledger verdict for ${candidateId}`, classification: "review_failed"}];
  writeAt(projectionRoot, "assets/history/_review/shortlist_gaps.json", {schemaVersion: 1, episode: "EP002", batchHash: oldBatch, gaps: gapRows});
  writeAt(projectionRoot, "assets/history/_review/targeted_source_refresh.json", {schemaVersion: 1, episode: "EP002", requestBatchHash: oldBatch, resultingBatchHash: newBatch, refreshState: "completed", freshCandidateCount: 0, freshNames: []});
  const failure = {classification: "review-resourcing-exhausted", stage: "S15", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: oldBatch, gapFile: "assets/history/_review/shortlist_gaps.json", recordedAt: "2026-08-22T04:00:00.000Z", engineContract: {commit: "old-source-refresh-engine"}, gapTaxonomy: {videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0, reviewNotCompleted: 0, semantic: 1}};
  const job = {episode: "EP002", state: {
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
  assert.equal(supervisor.acquireLease(jobDir,job,policy),true,"workflow lifecycle fixture owns its supervisor lease");
  const first=supervisor.executeWorkflow(stage,job,jobDir,policy);assert.equal(first.ok,false,"a deferred workflow step stops the first run");
  const firstStore=loadWorkOrderStore({root:r,episode:"EP777",jobId:"workflow-lifecycle"}),firstOrders=Object.values(firstStore.orders);assert.equal(firstOrders.find(order=>order.inputs.stepId==="step-one").status,WorkOrderState.COMPLETED,"completed first step is durable before the defer");assert.equal(firstOrders.find(order=>order.inputs.stepId==="step-two").status,WorkOrderState.DEFERRED,"second step defer is durable");clock=Date.parse(first.nextEligibleAt)+1;
  const second=supervisor.executeWorkflow(stage,job,jobDir,policy);assert.equal(second.ok,true,"resume completes the deferred workflow step");assert.deepEqual(calls,["fixture:one","fixture:two","fixture:two"],"resume skips the completed first step and reruns only the deferred unit");
  const finalStore=loadWorkOrderStore({root:r,episode:"EP777",jobId:"workflow-lifecycle"});assert(Object.values(finalStore.orders).every(order=>order.status===WorkOrderState.COMPLETED),"workflow resume leaves every declared unit complete");fs.rmSync(r,{recursive:true,force:true});
 }
// A package cannot be marked completed merely because it exits zero. The same declared output
// contract used by the resume cursor must be checked immediately before the durable transition;
// otherwise S17 can advance to bind-generated-residuals-to-plan with no generated manifest.
{
  const r=proofRoot(),jobId="workflow-output-postcondition",jobDir=path.join(r,"production/jobs",jobId),policy=readAt(r,"production/SUPERVISOR_POLICY.json"),job={jobId,episode:"EP902"},stage={id:"S17",persistentSupervisor:{workflow:[{id:"execute-terminal-residuals",kind:"remote-producer-if-needed",packageScript:"fixture:generate",args:[]}]}};fs.mkdirSync(jobDir,{recursive:true});let calls=0;
  const supervisor=new AutopilotSupervisor({root:r,executor:{runPackage:()=>{calls++;return {ok:true};}},reasoningAdapter:{run:()=>({ok:true})}});
  assert.equal(supervisor.acquireLease(jobDir,job,policy),true,"missing-output fixture owns its supervisor lease");
  const result=supervisor.executeWorkflow(stage,job,jobDir,policy);
  assert.equal(result.ok,false,"zero-exit package without its declared manifest fails closed");assert.equal(result.classification,"workflow-output-missing");assert.equal(calls,1,"package is invoked once before its output postcondition is checked");assert.match(result.error,/generated_image_manifest\.json/);
  const store=loadWorkOrderStore({root:r,episode:job.episode,jobId}),order=Object.values(store.orders)[0];assert.equal(order.status,WorkOrderState.FAILED,"missing output leaves the work order failed rather than completed");assert.match(order.failure.message,/generated_image_manifest\.json/);fs.rmSync(r,{recursive:true,force:true});
}
// A stale completed S17 execute order must not be reused when its required manifest has
// disappeared. Direct executeWorkflow callers therefore fail closed even when outer preflight was
// bypassed; normal autopilot preflight still invalidates the order for the next bounded resume.
{
  const r=proofRoot(),jobId="workflow-output-reuse",jobDir=path.join(r,"production/jobs",jobId),policy=readAt(r,"production/SUPERVISOR_POLICY.json"),job={jobId,episode:"EP902"},stage={id:"S17",persistentSupervisor:{workflow:[{id:"execute-terminal-residuals",kind:"remote-producer-if-needed",packageScript:"fixture:generate",args:[]}]}};fs.mkdirSync(jobDir,{recursive:true});
  const supervisor=new AutopilotSupervisor({root:r,executor:{runPackage:()=>{throw new Error("stale completed output must not execute");}},reasoningAdapter:{run:()=>({ok:true})}});assert.equal(supervisor.acquireLease(jobDir,job,policy),true,"stale-output fixture owns its supervisor lease");
  const seeded=syncWorkflowWorkOrders({root:r,episode:job.episode,jobId,stage:"S17",workflow:stage.persistentSupervisor.workflow});const order=Object.values(seeded.orders)[0],storeFile=path.join(jobDir,"work_orders.json"),store=loadWorkOrderStore({root:r,episode:job.episode,jobId});store.orders[order.id].status=WorkOrderState.COMPLETED;store.orders[order.id].attempts=1;store.orders[order.id].result={value:{ok:true},evidence:[]};store.history.push({at:new Date().toISOString(),event:"completed",orderId:order.id,status:WorkOrderState.COMPLETED});fs.writeFileSync(storeFile,`${JSON.stringify(store,null,2)}\n`);
  const result=supervisor.executeWorkflow(stage,job,jobDir,policy);assert.equal(result.ok,false,"completed order with a missing manifest is not reusable");assert.equal(result.classification,"workflow-output-missing");fs.rmSync(r,{recursive:true,force:true});
}
fs.rmSync(raceRoot,{recursive:true,force:true});
fs.rmSync(root,{recursive:true,force:true});console.log("test_autopilot_supervisor: PASS (synthetic leases, reservations, workflow, scope, routing)");
