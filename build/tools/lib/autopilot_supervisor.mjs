import {sealTransportReviewFrontier} from "./review_frontier_scope.mjs";
import crypto from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {jobDirectoryForEpisode, jobStructureFile, jobWorkOrderFile, completedJobDirectoryForEpisode} from "./job_store.mjs";
import {computeEngineTreeHash, globPathMatches} from "./engine_tree.mjs";
import {resolveResearchPlaceholder} from "./channel_research.mjs";
import {hashPath, indexedTerminalEvent, readStageJournal, recordAutoReconciled, recordJobInputRevision, renderStageStatus, stageTrustworthy} from "./stage_journal.mjs";
import fs from "node:fs";
import path from "node:path";
import {readJson as readStreamJson, safeName, renameWithRetry, sha256File} from "./files.mjs";
import { commandFor, resolveRecovery, RecoveryState } from "./recovery_resolver.mjs";
import { validateClose } from "./delivery_integrity.mjs";
import { consumeThenEvict, ensureDiskBudget, loadDiskBudgetConfig, recipeAwareHashStatus, recordDiskBudgetLedger } from "./disk_budget.mjs";
import { spawn, spawnSync } from "node:child_process";
import { inspectGateIntegrity, GATE_FILES, GATE_FILES_AUTO } from "./gate_integrity.mjs";
import {changedFingerprintPaths, committedInputChangesAfterFailure, computeStageInputFingerprint, lastCommittedChangeAt} from "./stage_input_fingerprint.mjs";
import {validateJobRevisionInputs, validateStructureDeclarationFile, validateTranscriptAudioBinding, revisionSpeechConfig} from "./job_revision.mjs";
import {validateSotManifest} from "./sot_phase_b.mjs";
import {dependencyFingerprint, environmentFingerprint, loadFailurePolicy, resolveFailureClassification, transientRetryDelay, UnknownFailureClassificationError} from "./failure_policy.mjs";
import {adoptedEngineRelease, markRepairRetry, readRepairQueue, writeAutomaticRepairOrder, repairRetryEligibleStatus} from "./automatic_repair.mjs";
import { classifyExpansionRequest, EXPANSION_REQUEST_STATE } from "./review_frontier.mjs";
import { probeHostCapabilities } from "./host_capabilities.mjs";
import {inspectMediaPreflightFreshness} from "./media_preflight_freshness.mjs";
import { terminalPartialRecoveryEligibility, validateTreatmentLadderReceipt } from "./terminal_review_recovery.mjs";
import { attemptCoverageErrors, expectedAttempts, minimumComparisons } from "./sourcing_policy.mjs";
import { EVIDENCE_CARD_TIER, evidenceCardEligibility } from "./evidence_card.mjs";
import { candidateBatchPoolBinding, candidateBatchSemanticBinding, computeBatchHash } from "./batch_hash.mjs";
import { assignGlobally, semanticPassGraph } from "./selection_graph.mjs";
import { effectiveActionRequirement } from "./action_intent.mjs";
import { claimWorkOrder, completeWorkOrder, deferWorkOrder, ensureWorkOrders, failWorkOrder, requeuePreEgressSourceWorkOrder, makeWorkOrder, readyWorkOrders, reconcileWorkOrders, sealS15Frontier, syncS15WorkOrders, syncWorkflowWorkOrders, loadWorkOrderStore, liveWorkflowRetryCause, workflowRetryCauseSpent, WorkOrderState } from "./work_orders.mjs";
import { mediaReviewTransmissionAuthority, standingProviderRefreshAuthority, STANDING_USER_AUTHORIZATIONS_FILE, PRODUCTION_RECOVERY_CAPABILITY } from "./build_delegation.mjs";
import {scriptAuthoringIdentityStatus} from "../validate_script_package.mjs";
import { TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, claimTargetedSourceReplenishmentRecovery, createOrResumeTargetedSourceReplenishmentRecovery, readTargetedSourceReplenishmentRecovery, resolveActiveTargetedSourceReviewOperation, targetedSourceReplenishmentScopeFromRecovery, updateTargetedSourceReplenishmentRecovery } from "./targeted_source_replenishment_recovery.mjs";
import { loadEnv, resolveEngineRoot } from "./env.mjs";
import {resolveEpisodeAuthority} from "./episode_arbitration.mjs";
import {FLOW_IDS, resolveEpisodeMediaFlow} from "./media_flow_identity.mjs";
import { creativeCallsUsed, releaseCreativeCallForRun, episodeSpendTotal, geminiBucketSetDigest, geminiConfiguredKeyBucketPairs, isCreativeAuthorRouteAllowed } from "./llm_client.mjs";
import {creativeAuthorRouteRevision, creativeAuthorReuseIdentity} from "./creative_reuse_identity.mjs";
import {runStaleStateSweep} from "./stale_state.mjs";
import {purgeEpisodeMedia} from "./episode_media_retention.mjs";
import {JOB_STATE_SCHEMA_VERSION, migrateJobStateRecord} from "./job_state.mjs";
import {autopilotDrainRequested,stagePauseRequested} from "./autopilot_drain.mjs";
import {applyPendingAdoption} from "./pending_adoption.mjs";
import {
  buildReviewAdmissibilityManifest,
  buildReviewExecutionManifest,
  buildSelectionProjectionManifest,
  executionContractSha256,
  reviewAdmissibilityContractSha256,
  selectionProjectionSha256,
} from "./review_contract_identity.mjs";
import {isPreDispatchReviewGap} from "./llm_limits.mjs";
import {beatVisualRole} from "./review.mjs";
import {buildArchivalWideningRows, entityNames, loadScriptBeatIndex, reviewRequirementsForBeat} from "./media_role_policy.mjs";
import {redactPersistedSecrets, redactSecretText} from "./secret_redaction.mjs";
import {appendArtifactJournalEntry, readArtifactJournal} from "./artifact_journal.mjs";
import {computeWorkUnitKey} from "./work_unit_key.mjs";
import {assertSideLaneEvidenceDisjoint, clearSupervisorSideLaneLease, inspectSupervisorSideLane, readSupervisorSideLaneConfig, sideLaneCanRunBeside, sideLaneMainPeers, startSupervisorSideLane, stopSupervisorSideLaneChild, stopSupervisorSideLaneChildren} from "./supervisor_side_lane.mjs";
import {isPipelineMap,resolvePipelineBoundary,pipelineStageCommand,listPipelineStageResults,runPStageBoundary,completePJob,inspectPBoundary,invalidatePDependents} from "./p_pipeline_supervisor.mjs";
import {applyPEngineRebind, pStageTraceLaunch, recordPStageCodeIdentity} from "./p_engine_rebind.mjs";
import {attemptCoverageReopen} from "./p_coverage_reopen.mjs";
import {inspectPAudioRevisionState} from "./p_input_revision.mjs";
import {loadExecutionMap} from "../execution_map.mjs";
import {validatePStageResult} from "./p_stage_runtime.mjs";
import {openStageRetryStore,computePStageInputIdentity,stageRouteHealthHash} from "./stage_retry_store.mjs";
import {collectPReadiness} from "./p_readiness.mjs";
import {isAuthoredJob, verifyAuthoredJob} from "./authored_intake.mjs";
import {appendStageTimingEvents} from "./stage_timing.mjs";

export {resolveActiveTargetedSourceReviewOperation};

export const MAX_DISTINCT_INPUT_RETRIES = 6;

export function nextPStageStaleCompletion(prior, {stageId, inputIdentityHash, reason} = {}) {
  if (!/^P(?:0[0-9]|1[0-3])$/.test(String(stageId || "")) ||
      !/^sha256:[0-9a-f]{64}$/.test(String(inputIdentityHash || "")) ||
      typeof reason !== "string" || !reason.trim()) throw new TypeError("stale P completion identity and reason are required");
  const count = prior?.stageId === stageId && prior?.inputIdentityHash === inputIdentityHash && prior?.reason === reason
    ? Math.min((Number(prior.count) || 0) + 1, 2) : 1;
  return {stageId, inputIdentityHash, reason, count, pause:count >= 2};
}

// Production package wrappers return a typed outer envelope. Never treat the envelope itself as
// a review/solver result: `{ok:true}` is not evidence. A package may optionally put one typed
// payload under `result.value`; all other shapes fail before any work-order mutation.
export function normalizeS15ExactPackageResult(raw) {
  const outer = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
  if (!outer?.ok || !outer.result || typeof outer.result !== "object" || Array.isArray(outer.result)) return {ok: false, error: "exact package returned no own structured result"};
  const result = outer.result;
  const value = Object.prototype.hasOwnProperty.call(result, "value") ? result.value : result;
  if (!value || typeof value !== "object" || Array.isArray(value)) return {ok: false, error: "exact package result value is malformed"};
  return {ok: true, value};
}

// S15 frontier work may only consume provider review capacity when the exact episode,
// candidate-review purpose, and provider are currently authorized. Reading this boundary before
// invoking the package is what makes an unauthorized resume a typed defer with zero worker calls;
// the package-level guard remains the second independent check immediately before egress.
export function s15CandidateReviewTransmissionEligibility({root = process.cwd(), episode} = {}) {
  const providers = new Set(["gemini"]);
  try {
    const routing = readJson(path.join(root, "build", "config", "llm_routing.json"));
    for (const spec of Object.values(routing?.tasks || {})) {
      if (spec?.requiresVision || spec?.requiresAudio) {
        const provider = String(spec?.provider || "").trim().toLowerCase();
        if (provider) providers.add(provider);
      }
    }
  } catch { /* the package gate will fail closed if routing is unavailable */ }
  const authorizedProviders = [...providers].filter(provider => Boolean(mediaReviewTransmissionAuthority(root, {episode, purpose: "candidate-review", provider})));
  return {
    eligible: authorizedProviders.length > 0,
    providers: [...providers].sort(),
    authorizedProviders: authorizedProviders.sort(),
    reasonCode: authorizedProviders.length ? null : "TRANSMISSION_AUTHORIZATION_REQUIRED",
  };
}

export const S15_PROVIDER_FRONTIER_CONTINUATION_CONTRACT = "s15-qualified-provider-frontier-v1";
export const S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT = "s15-targeted-source-replenishment-v1";
export const S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT = "s15-targeted-source-replenishment-continuation-v1";
export const S15_TYPED_FRONTIER_FAILURE_MESSAGE = "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld";

export const TYPED_MANIFEST_RECOVERY_REASONS = new Set([
  "bounded S15 mixed-gap reclassification",
  "bounded S15 typed residual queue boundary",
  "bounded S15 typed frontier activation",
  "bounded S15 frontier-only activation",
  "bounded S15 ledger-hydration frontier activation",
  "bounded S15 targeted ledger-miss review",
  "bounded S15 targeted ledger-miss scope correction",
  "bounded S15 targeted source-refresh ledger-miss continuation",
  "bounded S15 source-refresh ledger hydration reconciliation",
  "bounded S15 source-refresh gap projection repair",
  "bounded S15 checkpoint-rebuild recovery",
  "bounded S15 checkpoint-marker correction",
  "bounded S15 checkpoint-marker replay",
  "bounded S15 exact frontier scope recovery",
  "bounded S15 action-window frontier activation",
  "bounded S15 action-intent correction",
  "bounded S15 interrupted action-window recovery",
  "bounded S15 action-window no-provider retry",
  "bounded S15 action-window cache-bypass retry",
  "bounded S15 action-window existing-pool materialization",
  "bounded S15 action-window transmission recovery",
  "bounded S15 action-window admissibility repair",
  "bounded S15 assignment/action residual recovery",
  "bounded S15 distinct assignment continuation",
  "bounded S15 post-frontier materialization continuation",
  "bounded S15 post-frontier materialization follow-up",
  "bounded S15 targeted source replenishment",
  "bounded S15 targeted source replenishment continuation",
]);

export const isGenericTypedManifestRecoveryReason = reason => TYPED_MANIFEST_RECOVERY_REASONS.has(reason);

const iso = () => new Date().toISOString();
// Control-plane JSON may originate in Windows PowerShell, which commonly writes a
// UTF-8 BOM. Accept exactly one leading BOM; leave all other JSON semantics to
// JSON.parse so malformed input still fails closed.
export const readJson = (file) => {
  return readStreamJson(file);
};
const json = file => {
  const value = readJson(file);
  return path.basename(file).toLowerCase() === "job.json" ? migrateJobStateRecord(value) : value;
};
const sha = (file) =>
  sha256File(file);
const fileDigest = sha;

function standingEngineReleaseRetryAuthority(root) {
  try {
    const config = readJson(path.join(root, "build", "config", "standing_user_authorizations.json"));
    if (config?.schemaVersion !== 1 || !Array.isArray(config.boundedProviderRefresh)) return null;
    for (const grant of config.boundedProviderRefresh) {
      if (grant?.enabled !== true || grant.authorizedBy !== "user" || !grant.id ||
          grant.scope !== "all channels, episodes and projects" ||
          !Number.isFinite(Date.parse(grant.authorizedAt)) || grant.additionalBudgetUsd !== 0 ||
          grant.readOnlyFreeMediaAccess !== true || grant.existingConfiguredReviewRoutesOnly !== true ||
          grant.existingBudgetsOnly !== true || grant.secretsAllowed !== false || grant.fingerprintRepeatGuardRequired !== true ||
          typeof grant.userStatement !== "string" || !grant.userStatement.trim() ||
          grant.userStatement !== grant.userStatement.trim() ||
          !grant.userStatement.includes("Everything that needs to be approved for full channels and episodes going forward is appproved")) continue;
      const statementHash = crypto.createHash("sha256").update(grant.userStatement).digest("hex");
      if (grant.userStatementSha256 !== statementHash) continue;
      return {grantId: grant.id, userStatementSha256: statementHash, authorizedAt: grant.authorizedAt};
    }
  } catch { /* an unavailable or malformed authorization fails closed */ }
  return null;
}

function engineIdentityValue(value) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && typeof value.sha256 === "string") return value.sha256;
  return null;
}

function failedWorkflowEngineTree({root, job, stageId, failure} = {}) {
  try {
    const store = loadWorkOrderStore({root, episode: job?.episode, jobId: job?.jobId});
    const failedAt = Date.parse(failure?.recordedAt || "");
    const candidates = Object.values(store.orders || {}).filter(order =>
      order?.stage === stageId && order?.type === "RUN_STAGE_WORKFLOW" && order?.status === WorkOrderState.FAILED &&
      /^[a-f0-9]{64}$/i.test(String(order.failure?.engineTreeHash || "")) &&
      (!Number.isFinite(failedAt) || !Number.isFinite(Date.parse(order.updatedAt || "")) || Date.parse(order.updatedAt) <= failedAt + 60_000)
    ).sort((left, right) => Date.parse(right.updatedAt || 0) - Date.parse(left.updatedAt || 0));
    if (candidates.length) return String(candidates[0].failure.engineTreeHash).toLowerCase();
  } catch { /* older jobs may not have a workflow-order ledger */ }
  return null;
}

const STALENESS_CONFIG_RELATIVE = "build/config/staleness_reconciliation.json";
const DETERMINISTIC_STALENESS_KINDS = new Set([
  "deterministic-producer",
  "deterministic-validator",
  "deterministic-review-verifier",
  // Zero-cost provider health probe (S08 preflight refresh after TTL/binding expiry): no paid or authored work,
  // bounded, and required before any consumer may run. Paid remote producers stay class b.
  "provider-health-probe",
]);

// The config is intentionally optional for isolated legacy fixtures. Production roots carry the
// file; a missing fixture copy leaves the pre-existing recovery path untouched rather than
// silently converting every synthetic stale row into a human stop.
export function loadStalenessReconciliation(root=process.cwd()) {
  const file = path.join(root, STALENESS_CONFIG_RELATIVE);
  if (!fs.existsSync(file)) return null;
  try {
    const config = readJson(file);
    if (!config || config.schemaVersion !== 1 || !config.default || typeof config.stages !== "object")
      return {schemaVersion: 1, invalid: true, default: {class: "c", action: `Repair malformed ${STALENESS_CONFIG_RELATIVE} before resuming.`}, stages: {}};
    return config;
  } catch {
    return {schemaVersion: 1, invalid: true, default: {class: "c", action: `Repair malformed ${STALENESS_CONFIG_RELATIVE} before resuming.`}, stages: {}};
  }
}

const staleText = value => String(value || "").trim().toLowerCase();

/** Classify one resolver stale row from the single production config table. */
export function classifyStaleStage(stage, config) {
  if (!stage || stage.state !== "COMPLETED_STALE" || !config) return null;
  const stageConfig = config.stages?.[stage.id] || {};
  const rawCause = String(stage.staleCause || stage.staleRecovery?.cause || "").trim();
  const explicit = rawCause === "media-provider-preflight-stale" ? "provider-preflight-refresh" : rawCause;
  const reason = staleText(stage.reason);
  if (!config.invalid && (["upstream-pending", "upstream-prerequisite-invalid"].includes(explicit) ||
      /^(?:causecode=[^;]+; )?required canonical stage s\d+ is not valid$/.test(reason))) {
    return {id: "upstream-pending", causeCode: "upstream-pending", class: "upstream-pending", rebuildSafe: false,
      action: "Reconcile the earliest invalid prerequisite, then resolve this stage again.", steps: [], reason: stage.reason};
  }
  const causes = Array.isArray(stageConfig.causes) ? stageConfig.causes : [];
  const selected = explicit
    ? causes.find(candidate => candidate && typeof candidate === "object" &&
        (candidate.causeCode === explicit || candidate.id === explicit || candidate.cause === explicit)) || config.default
    : ["S12", "S13", "S14", "S15"].includes(stage.id)
      ? config.default
      : causes.find(candidate => {
          if (!candidate || typeof candidate !== "object") return false;
          const matches = Array.isArray(candidate.match) ? candidate.match : [];
          return matches.some(token => reason.includes(staleText(token)));
        }) || (stage.id === "S06" ? causes.find(candidate => candidate?.workflow === "declared-stage-workflow") : null) || config.default;
  return {
    id: String(selected.id || (selected === config.default ? "unclassified-stale" : "stale")),
    causeCode: String(selected.causeCode || selected.id || (selected === config.default ? "unclassified-stale" : "stale")),
    class: String(selected.class || "c").toLowerCase(),
    rebuildSafe: selected.rebuildSafe === true,
    workflow: selected.workflow || null,
    action: String(selected.action || config.default.action || "Inspect the current stale evidence and provide the required action."),
    steps: Array.isArray(selected.steps) ? selected.steps.map(step => ({...step})) : [],
    reason: stage.reason || "completed stage evidence is stale",
  };
}

const hashBoundEvidence = (root, stage, episode) => {
  const output = {};
  for (const declared of Array.isArray(stage?.evidence) ? stage.evidence : []) {
    const relative = String(declared).replaceAll("EP###", episode).replaceAll("\\", "/");
    const file = path.resolve(root, relative);
    const base = path.resolve(root);
    if (file !== base && !file.startsWith(`${base}${path.sep}`)) {
      output[relative] = null;
      continue;
    }
    try { output[relative] = fs.existsSync(file) ? hashPath(file) : null; }
    catch { output[relative] = null; }
  }
  return output;
};

// Bind retries to evidence, never to elapsed polling time or a fresh journal run id.
export function staleReconciliationFingerprint({root, episode, stage, cause} = {}) {
  const declared = [...(stage?.evidence || []), ...(stage?.event?.evidence || []).map(row => row.path)].filter(Boolean);
  return canonicalJsonSha256({episode, stage: stage?.id, cause,
    evidence: hashBoundEvidence(root, {...stage, evidence: [...new Set(declared)].sort()}, episode),
    validator: stage?.validator?.fingerprint || null,
    // Time-driven causes (S08 provider TTL): each expiry window is a new cause instance, so time passing never
    // turns a routine refresh into a repeat stop (2026-10-01: Video 1 parked at S08 after its second TTL expiry).
    expiryWindow: stage?.validator?.expiryWindow || null,
    binding: stage?.event?.evidence || [],
    // Each adopted engine release permits one more bounded attempt for the same evidence (as stage retries do):
    // parked Video 1 S14 was blocked by the repeat guard after an engine defect (the media sweep) re-deleted the
    // same artifacts, and the release that fixed the sweep could not unblock it (2026-09-29).
    engineTreeHash: (() => { try { return adoptedEngineRelease(root)?.engineTreeHash || null; } catch { return null; } })(),
  });
}

const hasRemainingBudget = value => {
  if (value === true) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (value.authorized === false || value.approved === false || value.enabled === false) return false;
  if (value.authorized === true || value.approved === true || value.status === "authorized" || value.status === "approved") {
    const remaining = [value.remaining, value.remainingCalls, value.remainingUsd, value.remainingBudget, value.callsRemaining]
      .map(Number).find(number => Number.isFinite(number));
    return remaining === undefined || remaining > 0;
  }
  return false;
};

export function staleProviderAuthorization(job, stage, {root = process.cwd(), cause} = {}) {
  const state = job?.state || {};
  const id = String(stage?.id || "");
  const sources = [
    stage?.staleReconciliationAuthorization,
    job?.staleReconciliation?.authorizations?.[id],
    state.staleReconciliation?.authorizations?.[id],
    state.providerAuthorizations?.[id],
    state.providerBudget?.[id],
    state.providerCostQuota?.[id],
  ];
  if (sources.some(hasRemainingBudget)) return true;
  const staleCause = cause || classifyStaleStage(stage, loadStalenessReconciliation(root))?.id;
  if (!standingProviderRefreshAuthority(root, {stage: id, cause: staleCause})) return false;
  if (id !== "S15") return true;
  try {
    const routing = json(path.join(root, "build/config/llm_routing.json"));
    const ceiling = Number(routing.ceilings?.perEpisodeUsd);
    const routes = [routing.tasks?.["media-review"], routing.tasks?.["media-review-strong"]];
    if (!job?.episode || !Number.isFinite(ceiling) || ceiling <= 0 || routes.some(route => !route?.model ||
        !mediaReviewTransmissionAuthority(root, {episode: job.episode, purpose: "candidate-review", provider: route.provider}))) return false;
    const spend = episodeSpendTotal(root, job.episode, {readOnly: true});
    return Number.isFinite(spend.total) && spend.total < ceiling && spend.unpricedCalls === 0;
  } catch { return false; }
}
const canonicalJsonValue = input => {
  if (Array.isArray(input)) return input.map(canonicalJsonValue);
  if (input && typeof input === "object") return Object.fromEntries(Object.keys(input).sort().map(key => [key, canonicalJsonValue(input[key])]));
  return input;
};
const canonicalJsonSha256 = value => crypto.createHash("sha256").update(`${JSON.stringify(canonicalJsonValue(value), null, 2)}\n`).digest("hex").toLowerCase();

// The source-successor producer is the canonical owner of the sealed review-unit identities.
// Semantic admissibility is derived from the current allocation requirement and materialized
// candidate; execution and selection projection are separate hashes so route/recovery/checkpoint
// changes cannot silently alter semantic identity.  This helper is intentionally pure: it reads
// no files, performs no network work, and never broadens the exact frontier.
function s15SuccessorReviewIdentity({episode, batchHash, recoveryId, frontierDigest, row = {}, requirement = {}, candidate = {}} = {}) {
  const mediaType = String(row.mediaType || candidate.mediaType || requirement.mediaType || "image").trim().toLowerCase();
  const capability = String(row.requestedCapability || (mediaType === "video" ? "temporal-video-review" : "image-semantic")).trim();
  const reviewContract = String(row.reviewContract || "media-review-v4").trim();
  const artifactHash = String(row.artifactHash || candidate?.reviewEvidence?.artifactSha256 || candidate?.artifactHash || "").trim().toLowerCase();
  const reviewAdmissibilityManifest = buildReviewAdmissibilityManifest({
    requirements: requirement,
    candidate,
    mediaType,
    capability,
    reviewerCapability: capability,
  });
  const reviewAdmissibilityContractSha256Value = reviewAdmissibilityContractSha256(reviewAdmissibilityManifest);
  const route = {
    requestedCapability: capability,
    requestedProvider: row.inferenceProvider || row.provider || null,
    requestedModel: row.inferenceModel || null,
    provider: row.inferenceProvider || row.provider || null,
    model: row.inferenceModel || null,
    route: row.inferenceRoute || null,
    actualResolvedProvider: row.inferenceActualResolvedProvider || row.inferenceProvider || row.provider || null,
    actualResolvedModel: row.inferenceActualResolvedModel || row.inferenceModel || null,
    qualificationFingerprint: row.inferenceQualificationFingerprint || null,
    actualQualificationFingerprint: row.inferenceActualQualificationFingerprint || row.inferenceQualificationFingerprint || null,
    providerProjectKeyBucket: row.inferenceProviderProjectKeyBucket || null,
    actualProviderProjectKeyBucket: row.inferenceActualProviderProjectKeyBucket || row.inferenceProviderProjectKeyBucket || null,
    allowedProviderProjectKeyBuckets: Array.isArray(row.inferenceAllowedProviderProjectKeyBuckets)
      ? row.inferenceAllowedProviderProjectKeyBuckets.map(value => String(value || "").trim()).filter(Boolean).sort()
      : null,
    allowedProviderProjectKeyBucketsDigest: row.inferenceAllowedProviderProjectKeyBucketsDigest || null,
    rotationOwner: row.inferenceRotationOwner || null,
    adapterContractVersion: row.inferenceAdapterContractVersion || null,
  };
  const reviewExecutionManifest = buildReviewExecutionManifest({
    execution: {
      episode: String(episode || ""),
      stage: "S15",
      allocationId: String(row.allocationId || ""),
      candidateId: String(row.candidateId || candidate?.id || ""),
      artifactHash,
    },
    route,
    recovery: {recoveryId: String(recoveryId || ""), frontierDigest: String(frontierDigest || "")},
  });
  const selectionProjectionManifest = buildSelectionProjectionManifest({
    selection: {
      allocationId: String(row.allocationId || ""),
      candidateId: String(row.candidateId || candidate?.id || ""),
      artifactHash,
    },
    assignment: {batchHash: String(batchHash || "").toLowerCase()},
    planner: {reviewContract},
  });
  return {
    reviewAdmissibilityManifest,
    reviewAdmissibilityContractSha256: reviewAdmissibilityContractSha256Value,
    reviewExecutionManifest,
    reviewExecutionContractSha256: executionContractSha256(reviewExecutionManifest),
    selectionProjectionManifest,
    selectionProjectionSha256: selectionProjectionSha256(selectionProjectionManifest),
    capability,
    modality: mediaType === "video" ? "video" : mediaType === "audio" ? "audio" : "image",
  };
}

const s15Text = value => String(value ?? "").trim();
const s15Lower = value => s15Text(value).toLowerCase();
const s15BucketSet = values => [...new Set((Array.isArray(values) ? values : [values])
  .map(value => s15Text(value)).filter(Boolean))].sort();

/**
 * Resolve the currently configured Gemini project/key buckets for a selected exact route.
 * The returned set is a sealed rotation policy: the adapter may choose any member, but the
 * provider-bound summary still names one currently configured bucket as its initial identity.
 * Missing credentials or an explicitly foreign/empty restriction return null so callers fail
 * closed instead of publishing a guessed bucket.
 */
export function s15GeminiRouteBucketPolicy(root = process.cwd(), {route = {}, adapter = null} = {}) {
  const selected = s15Text(route?.selected);
  const adapterKey = selected.includes("direct") ? "directQualifiedAdapter" : "omniRoute";
  const selectedAdapter = adapter || route?.[adapterKey] || {};
  const provider = s15Lower(selectedAdapter.actualResolvedProvider || selectedAdapter.actualProvider || selectedAdapter.provider);
  if (provider !== "gemini") return null;
  let configured;
  try {
    configured = s15BucketSet(geminiConfiguredKeyBucketPairs(loadEnv(root)).map(pair => pair.bucketId));
  } catch {
    return null;
  }
  if (!configured.length) return null;
  const configuredSet = new Set(configured);
  let declared = null;
  outer: for (const holder of [selectedAdapter, route]) {
    for (const key of ["allowedProviderProjectKeyBuckets", "providerProjectKeyBuckets"]) {
      if (holder && Object.prototype.hasOwnProperty.call(holder, key)) {
        declared = s15BucketSet(holder[key]);
        break outer;
      }
    }
  }
  const allowed = s15BucketSet((declared === null ? configured : declared).filter(bucket => configuredSet.has(bucket)));
  if (!allowed.length) return null;
  const prior = s15Text(selectedAdapter.actualProviderProjectKeyBucket || selectedAdapter.providerProjectKeyBucket
    || route.actualProviderProjectKeyBucket || route.providerProjectKeyBucket);
  const bucket = allowed.includes(prior) ? prior : allowed[0];
  return {
    providerProjectKeyBucket: bucket,
    actualProviderProjectKeyBucket: bucket,
    allowedProviderProjectKeyBuckets: allowed,
    allowedProviderProjectKeyBucketsDigest: geminiBucketSetDigest(allowed),
    rotationOwner: "direct-gemini-adapter",
  };
}

/** Enrich a qualified direct Gemini route without changing the requested model/capability. */
export function s15EnrichQualifiedRoute(root = process.cwd(), route = {}) {
  if (!route || typeof route !== "object") return route;
  const selected = s15Text(route.selected);
  const adapterKey = selected.includes("direct") ? "directQualifiedAdapter" : "omniRoute";
  const adapter = route[adapterKey];
  const policy = s15GeminiRouteBucketPolicy(root, {route, adapter});
  if (!policy || !adapter || typeof adapter !== "object") return route;
  return {
    ...route,
    [adapterKey]: {...adapter, ...policy},
    providerProjectKeyBucket: policy.providerProjectKeyBucket,
    actualProviderProjectKeyBucket: policy.actualProviderProjectKeyBucket,
    allowedProviderProjectKeyBuckets: policy.allowedProviderProjectKeyBuckets,
    allowedProviderProjectKeyBucketsDigest: policy.allowedProviderProjectKeyBucketsDigest,
    rotationOwner: policy.rotationOwner,
  };
}

function s15RouteRowFields(route = {}) {
  return {
    inferenceProviderProjectKeyBucket: route.providerProjectKeyBucket || null,
    inferenceActualProviderProjectKeyBucket: route.actualProviderProjectKeyBucket || route.providerProjectKeyBucket || null,
    inferenceAllowedProviderProjectKeyBuckets: Array.isArray(route.allowedProviderProjectKeyBuckets)
      ? route.allowedProviderProjectKeyBuckets.slice().sort()
      : null,
    inferenceAllowedProviderProjectKeyBucketsDigest: route.allowedProviderProjectKeyBucketsDigest || null,
    inferenceRotationOwner: route.rotationOwner || null,
  };
}

// Recovery remains tied to the current episode and current hash-bound evidence. It never widens
// an explicit materialization frontier or reconstructs one from stale stage output.
export function materializationRecoveryEligibility({root, episode, stage, beforeSha256 = null, alreadyRecovered = null} = {}) {
  const meta = stage?.persistentSupervisor?.materializationRecovery;
  if (!meta?.stageId || !meta.requestFile) return null;
  const requestFile = path.join(root, String(meta.requestFile).replaceAll("EP###", episode));
  if (!fs.existsSync(requestFile) || !fs.statSync(requestFile).isFile()) return null;
  let requestSha256;
  try { requestSha256 = sha(requestFile); } catch { return null; }
  if (!requestSha256 || (beforeSha256 && requestSha256 === beforeSha256)) return null;
  const candidatesFile = path.join(root, "assets/history/_review/candidates.json");
  try {
    const request = readJson(requestFile), candidates = readJson(candidatesFile);
    const classified = classifyExpansionRequest({request, batchHash: candidates.batchHash, episode});
    if (classified.state !== EXPANSION_REQUEST_STATE.CURRENT || !request.pairs.length) return null;
    // Conflict-directed frontier materialization is a bounded bridge, not a second
    // adaptive-review loop. Once one current-batch request has completed, a newly
    // emitted request from the subsequent S15 solve is diagnostic evidence of low
    // yield and must fall through to the typed exhaustion/terminal policy.
    const maxAttempts = Math.max(1, Number(meta.maxAttempts || 1));
    const sameBatch = alreadyRecovered?.batchHash === candidates.batchHash;
    const priorAttempts = Math.max(0, Number(alreadyRecovered?.attempts || (sameBatch && alreadyRecovered?.completedAt ? 1 : 0)));
    if (sameBatch && priorAttempts >= maxAttempts) return null;
    if (!candidates.items || typeof candidates.items !== "object") return null;
    for (const pair of request.pairs) {
      const allocation = candidates.items[pair?.name];
      if (!allocation || !Array.isArray(allocation.candidates) || !allocation.candidates.some(candidate => candidate?.id === pair?.candidateId)) return null;
    }
    return {requestFile, requestSha256, batchHash: candidates.batchHash, pairs: request.pairs, stageId: meta.stageId, attempts: priorAttempts + 1, maxAttempts};
  } catch { return null; }
}

/**
 * Reconstruct the smallest safe review scope after an interrupted current-batch reviewer.
 * This is deliberately narrower than a normal frontier: it requires a completed S12-S14
 * coverage repair, a current-batch UNKNOWN assignment checkpoint, and an actually interrupted
 * reviewer run. Only selected allocations with no durable verdict rows are eligible; no adaptive
 * widening or provider search authority is inferred here.
 */
export function interruptedReviewReconciliationEligibility({episode, jobState = {}, candidates = null, selections = null, journal = null, maxNames = 8} = {}) {
  const quality = jobState?.qualityGapRecovery || {};
  const completed = new Set(Array.isArray(quality.completedStageIds) ? quality.completedStageIds : []);
  const coverageCompleted = Boolean(quality.coverageRecovery?.completedAt) || (
    Boolean(quality.completedAt) && Number(quality.coverageRecovery?.attempts || 0) >= Math.max(1, Number(quality.coverageRecovery?.maxAttempts || 1))
  );
  if (!episode || jobState?.lastProgressStage !== "S14" || !coverageCompleted || !["S12", "S13", "S14"].every(id => completed.has(id))) return null;
  if (!candidates || candidates.episode !== episode || !/^[a-f0-9]{64}$/i.test(String(candidates.batchHash || ""))) return null;
  if (!selections || selections.batchHash !== candidates.batchHash || selections.assignmentState?.status !== "UNKNOWN" || Object.keys(selections.items || {}).length) return null;
  const runId = String(selections.reviewerRunId || "");
  if (!runId || !(journal?.history || []).some(event => event?.runId === runId && event?.status === "interrupted")) return null;
  const selectedNames = Object.entries(candidates.items || {}).filter(([, record]) => record?.outcome === "selected").map(([name]) => name);
  const verdicts = selections.candidateVerdicts && typeof selections.candidateVerdicts === "object" ? selections.candidateVerdicts : {};
  const names = selectedNames.filter(name => !Array.isArray(verdicts[name]) || verdicts[name].length === 0).sort();
  if (!names.length || names.length > Math.max(1, Number(maxNames) || 8)) return null;
  return {
    batchHash: candidates.batchHash,
    names,
    sourceRunId: runId,
    reviewScope: "reconciliation-only",
    continuation: "interrupted-current-batch-reconciliation",
  };
}

function latestMediaReviewYield(root, episode) {
  try {
    const file = path.join(root, "build", "analytics", "media_review_metrics.jsonl");
    const rows = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const row = JSON.parse(rows[index]);
      if (String(row?.episode || "").toUpperCase() !== String(episode || "").toUpperCase()) continue;
      return {
        stageRunId: row.stageRunId || null,
        durationMs: Number.isFinite(Number(row.durationMs)) ? Number(row.durationMs) : null,
        newJudgements: Number.isFinite(Number(row.logicalReviewTasks)) ? Number(row.logicalReviewTasks) : 0,
        providerCalls: Number.isFinite(Number(row.providerRequestAttempts)) ? Number(row.providerRequestAttempts) : 0,
        successfulProviderRequests: Number.isFinite(Number(row.successfulProviderRequests)) ? Number(row.successfulProviderRequests) : 0,
        providerRequestRows: Number.isFinite(Number(row.providerRequestRows)) ? Number(row.providerRequestRows) : 0,
        providerDispatches: Number.isFinite(Number(row.providerDispatches)) ? Number(row.providerDispatches) : 0,
        transportFailures: Number.isFinite(Number(row.transportFailures)) ? Number(row.transportFailures) : 0,
        rateLimitedAttempts: Number.isFinite(Number(row.rateLimitedAttempts)) ? Number(row.rateLimitedAttempts) : 0,
        zeroTokenAttempts: Number.isFinite(Number(row.zeroTokenAttempts)) ? Number(row.zeroTokenAttempts) : 0,
        status: row.status || null,
        batchHash: row.batchHash || null,
        failedAllocationNames: Array.isArray(row.failedAllocationNames) ? row.failedAllocationNames.slice() : [],
        newAssets: 0,
        newSearches: 0,
        ledgerHits: Number.isFinite(Number(row.ledgerHits)) ? Number(row.ledgerHits) : 0,
        comparativeBatches: Number.isFinite(Number(row.comparativeBatches)) ? Number(row.comparativeBatches) : 0,
        recordedAt: row.at || null,
      };
    }
  } catch { /* metrics are diagnostic; the recovery decision remains gap/hash bound */ }
  return null;
}

/**
 * Decide whether a completed S15 widening pass bought enough new information to justify another
 * canonical S12->S14 cycle.  A shrinking gap count alone is not sufficient: repeated one-gap
 * improvements backed by cached verdicts or failed transports can still consume hours.  Successful
 * provider evidence, newly materialized/search-backed assets, or a meaningful gap reduction are the
 * only productive signals.  The result is pure so the protected supervisor tests can exercise the
 * controller without launching a provider.
 */
export function assessReviewRecoveryYield({beforeGapCount = null, afterGapCount = null, reviewYield = null, minResolvedGaps = 2} = {}) {
  const before = Number.isInteger(Number(beforeGapCount)) ? Number(beforeGapCount) : null;
  const after = Number.isInteger(Number(afterGapCount)) ? Number(afterGapCount) : null;
  const resolved = before === null || after === null ? 0 : Math.max(0, before - after);
  const newJudgements = Math.max(0, Number(reviewYield?.newJudgements || 0));
  const ledgerHits = Math.max(0, Number(reviewYield?.ledgerHits || 0));
  const freshJudgements = Math.max(0, newJudgements - ledgerHits);
  const successfulProviderRequests = Math.max(0, Number(reviewYield?.successfulProviderRequests || 0));
  const newAssets = Math.max(0, Number(reviewYield?.newAssets || 0));
  const newSearches = Math.max(0, Number(reviewYield?.newSearches || 0));
  const meaningfulGapReduction = resolved >= Math.max(1, Number(minResolvedGaps || 2));
  const newSemanticCoverage = successfulProviderRequests > 0 && freshJudgements > 0;
  const productive = meaningfulGapReduction || newSemanticCoverage || newAssets > 0 || newSearches > 0;
  return {
    beforeGapCount: before,
    afterGapCount: after,
    resolved,
    freshJudgements,
    meaningfulGapReduction,
    newSemanticCoverage,
    productive,
    lowYield: !productive,
    reason: productive
      ? (meaningfulGapReduction ? "meaningful-gap-reduction" : newSemanticCoverage ? "new-successful-semantic-coverage" : "new-media-or-search-evidence")
      : (reviewYield?.providerCalls > 0 && successfulProviderRequests === 0 ? "provider-transport-without-new-evidence" : "cached-or-zero-yield-review"),
  };
}

/** Reduce an exhausted review tail to typed work queues before selecting a
 * recovery route. Gap count alone is not actionable production state. */
export function normalizeReviewGapReason({rawReason = null, reason = "", record = {}} = {}) {
  const raw = String(rawReason || "").trim().toLowerCase().replaceAll("_", "-");
  const text = String(reason || "").toLowerCase();
  if (["illustrative-terminal", "illustrative-terminal-miss"].includes(raw)) return "ILLUSTRATIVE_TERMINAL_MISS";
  if (["evidence-required", "factual-image-source-required"].includes(raw)) return "EVIDENCE_REQUIRED";
  if (["assignment-or-reuse", "global-assignment-conflict", "assignment-conflict", "reuse-conflict"].includes(raw)) return "GLOBAL_ASSIGNMENT_CONFLICT";
  if (["provider-coverage-incomplete", "coverage-incomplete", "coverage-repair-required"].includes(raw)) return "PROVIDER_COVERAGE_INCOMPLETE";
  if (["provider-deferred", "provider-rate-limited", "rate-limit", "rate-limited"].includes(raw)) return "PROVIDER_DEFERRED";
  if (["rights-or-technical-failure", "rights-failure", "technical-failure"].includes(raw)) return "RIGHTS_OR_TECHNICAL_FAILURE";
  // review_not_completed is intentionally ambiguous. It becomes an action-window queue
  // only when the record is a video and the durable reason contains the model's window proof;
  // otherwise it remains visible as an unresolved review boundary.
  if (raw === "review-not-completed" && record.mediaType === "video" && /actionvisible|action window|visible action|usable window/.test(text)) return "ACTION_WINDOW_MISSING";
  if (["action-window-missing", "video-action-window-missing"].includes(raw) || (record.mediaType === "video" && /actionvisible|action window|visible action|usable window/.test(text))) return "ACTION_WINDOW_MISSING";
  if (raw === "review-not-completed") return "REVIEW_NOT_COMPLETED";
  if (["semantic-exhausted", "semantic-gap", "review-failed", "semantic-floor-failure"].includes(raw)) return "SEMANTIC_FLOOR_FAILURE";
  if (/named person|named event|primary source|archival|citation|quotation|quote/.test(text)) return "EVIDENCE_REQUIRED";
  if (/assignment|oversubscribed|starved|reuse|spacing|conflict/.test(text)) return "GLOBAL_ASSIGNMENT_CONFLICT";
  if (/rights|license|technical|artifact|decode|duration/.test(text)) return "RIGHTS_OR_TECHNICAL_FAILURE";
  if (/generic|category|context|illustrative|conceptual|without impersonating|not required/.test(text)) return "ILLUSTRATIVE_TERMINAL_MISS";
  return "SEMANTIC_FLOOR_FAILURE";
}

export function summarizeReviewGapTaxonomy(gaps = [], candidateItems = {}) {
  const taxonomy = {
    total: 0,
    illustrativeImageTerminal: 0,
    factualImageSourceRequired: 0,
    videoActionWindowMissing: 0,
    globalAssignmentConflict: 0,
    providerCoverageIncomplete: 0,
    providerDeferred: 0,
    rightsOrTechnicalFailure: 0,
    evidenceRequired: 0,
    reviewNotCompleted: 0,
    semantic: 0,
    rawKinds: {},
  };
  for (const gap of Array.isArray(gaps) ? gaps : []) {
    const rawKind = String(gap?.classification?.kind || gap?.classification || "semantic-gap");
    const record = candidateItems?.[gap?.name] || {};
    const kind = normalizeReviewGapReason({rawReason: rawKind, reason: gap?.reason, record});
    taxonomy.total += 1;
    taxonomy.rawKinds[rawKind] = (taxonomy.rawKinds[rawKind] || 0) + 1;
    if (kind === "ILLUSTRATIVE_TERMINAL_MISS" && record.mediaType === "image") taxonomy.illustrativeImageTerminal += 1;
    else if (kind === "EVIDENCE_REQUIRED") taxonomy.evidenceRequired += 1;
    else if (kind === "GLOBAL_ASSIGNMENT_CONFLICT") taxonomy.globalAssignmentConflict += 1;
    else if (kind === "PROVIDER_COVERAGE_INCOMPLETE") taxonomy.providerCoverageIncomplete += 1;
    else if (kind === "PROVIDER_DEFERRED") taxonomy.providerDeferred += 1;
    else if (kind === "ACTION_WINDOW_MISSING") taxonomy.videoActionWindowMissing += 1;
    else if (kind === "RIGHTS_OR_TECHNICAL_FAILURE") taxonomy.rightsOrTechnicalFailure += 1;
    else if (kind === "REVIEW_NOT_COMPLETED") taxonomy.reviewNotCompleted += 1;
    else taxonomy.semantic += 1;
  }
  return taxonomy;
}

/** Build the sparse, current-batch recovery queues consumed after an exhausted S15 review.
 * This is planning evidence only: it never authorizes a provider call or generated fallback. */
export function buildTypedReviewGapQueues(gaps = [], candidateItems = {}) {
  const queues = {
    assignmentConflict: [],
    actionWindow: [],
    illustrativeImageTerminal: [],
    providerCoverage: [],
    providerDeferred: [],
    evidenceRequired: [],
    rightsOrTechnical: [],
    semantic: [],
    ambiguousReview: [],
  };
  for (const gap of Array.isArray(gaps) ? gaps : []) {
    const name = String(gap?.name || "");
    if (!name) continue;
    const record = candidateItems?.[name] || {};
    const rawReason = String(gap?.classification?.kind || gap?.classification || "semantic-gap");
    const normalizedReason = normalizeReviewGapReason({rawReason, reason: gap?.reason, record});
    const row = {
      name,
      rawReason,
      normalizedReason,
      reason: String(gap?.reason || "").slice(0, 500),
      mediaType: record.mediaType || null,
      candidatePoolCount: Array.isArray(record.candidates) ? record.candidates.length : 0,
      shortlistCandidateIds: Array.isArray(record.candidates)
        ? record.candidates.filter(candidate => candidate?.reviewEvidence?.artifactSha256).slice(0, 8).map(candidate => candidate.id).filter(Boolean)
        : [],
    };
    if (normalizedReason === "GLOBAL_ASSIGNMENT_CONFLICT") queues.assignmentConflict.push(row);
    else if (normalizedReason === "ACTION_WINDOW_MISSING") queues.actionWindow.push(row);
    else if (normalizedReason === "ILLUSTRATIVE_TERMINAL_MISS" && record.mediaType === "image") queues.illustrativeImageTerminal.push(row);
    else if (normalizedReason === "PROVIDER_COVERAGE_INCOMPLETE") queues.providerCoverage.push(row);
    else if (normalizedReason === "PROVIDER_DEFERRED") queues.providerDeferred.push(row);
    else if (normalizedReason === "EVIDENCE_REQUIRED") queues.evidenceRequired.push(row);
    else if (normalizedReason === "RIGHTS_OR_TECHNICAL_FAILURE") queues.rightsOrTechnical.push(row);
    else if (normalizedReason === "REVIEW_NOT_COMPLETED") queues.ambiguousReview.push(row);
    else queues.semantic.push(row);
  }
  for (const rows of Object.values(queues)) rows.sort((a, b) => a.name.localeCompare(b.name));
  return queues;
}

/**
 * Rebind a stale exact-S15 successor receipt to the current durable typed frontier.
 *
 * A successor manifest is allowed to become stale only at the gap-file hash boundary:
 * episode, batch, recovery id, frontier digest, token, and manifest hash remain immutable
 * identity evidence.  In that one case the supervisor may compile a fresh continuation from
 * the current shortlist gap/artifact projection.  No semantic-only row, foreign identity,
 * broad candidate batch, or empty queue can enter this route.
 *
 * This helper is read-only.  Compilation/work-order creation is performed by the supervisor
 * after terminalRepairEligibility returns the explicit successor-DAG reason.
 */
export function buildTypedReviewRecoveryRequests({queues = {}, candidateItems = {}, shortlistItems = {}, candidateVerdicts = {}, verifierExclusions = null, defaultReviewContract = "", reviewContractByName = {}, ledgerMissOnly = false, includeSemantic = true} = {}) {
  const assignmentPairs = [], seen = new Set();
  const assignmentRows = ledgerMissOnly ? [] : (Array.isArray(queues.assignmentConflict) ? queues.assignmentConflict : []);
  // The partial checkpoint reports assignment symptoms, not the exact binding frontier.
  // Re-solve the already-reviewed positive graph and authorize only its binding beats.
  let authorizedAssignmentNames = null;
  if (Object.keys(candidateVerdicts || {}).length) {
    try {
      const graph = semanticPassGraph(candidateVerdicts, Object.keys(candidateItems || {}), {verifierExclusions, defaultReviewContract, reviewContractByName});
      const solved = assignGlobally(graph.filter(beat => beat.eligible.length));
      if (solved.status === "SEMANTIC_PASS_GRAPH_INFEASIBLE" && solved.bindingBeats?.length)
        authorizedAssignmentNames = new Set(solved.bindingBeats.map(row => row.beat));
      else if (solved.status === "SEMANTIC_PASS_GRAPH_FEASIBLE")
        authorizedAssignmentNames = new Set();
    } catch { /* malformed verdict evidence remains fail-closed in the S15 reviewer */ }
  }
  for (const row of assignmentRows.filter(row => !authorizedAssignmentNames || authorizedAssignmentNames.has(row.name))) {
    const record = candidateItems?.[row.name] || {};
    const shortlisted = new Set(Array.isArray(shortlistItems?.[row.name]) ? shortlistItems[row.name] : []);
    const candidate = (Array.isArray(record.candidates) ? record.candidates : [])
      .filter(item => item?.id && !shortlisted.has(item.id) && item.mediaType === record.mediaType)
      .sort((a, b) => Number(Boolean(b.reviewEvidence?.artifactSha256)) - Number(Boolean(a.reviewEvidence?.artifactSha256)) || Number(b.relevanceScore || 0) - Number(a.relevanceScore || 0) || String(a.id).localeCompare(String(b.id)))[0];
    if (!candidate) continue;
    const key = `${row.name}\u0000${candidate.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    assignmentPairs.push({name: row.name, candidateId: candidate.id, reason: "typed-global-assignment-conflict", relevance: Number(candidate.relevanceScore || 0)});
  }
  // Action-window failures are different from semantic misses: the existing shortlist may have
  // been fully inspected and still contain no usable interval.  Keep the recovery sparse, but
  // expose one deterministic candidate just outside that shortlist when available.  Prefer a
  // candidate whose duration can cover the allocation, then an already-materialized artifact,
  // action-language match, relevance, duration, and id.  This gives a single targeted chance to find real action without
  // reopening the whole 80-item pool or silently downgrading a typed action requirement.
  const actionRows = (ledgerMissOnly ? [] : (Array.isArray(queues.actionWindow) ? queues.actionWindow : [])).map(row => {
    const record = candidateItems?.[row.name] || {};
    const current = Array.isArray(shortlistItems?.[row.name]) ? shortlistItems[row.name].slice(0, 5) : [];
    const requiredSeconds = Number(record.timelineEndSec) - Number(record.timelineStartSec);
    const actionText = `${record.actionRequirement?.description || ""} ${record.actionRequirement?.reason || ""} ${record.visualIntent || ""} ${record.narrativeContext || ""}`.toLowerCase();
    const actionWords = [...new Set(actionText.match(/\b(?:add|assemble|bake|break|carry|check|chop|clean|compare|cook|cut|fill|grab|handle|hold|inspect|lift|load|measure|mix|open|package|pack|peel|pick|place|pour|pull|push|remove|replace|scan|seal|select|shake|slice|sort|spread|stack|stir|take|test|throw|tip|touch|turn|unwrap|weigh|wipe|wrap)\b/g) || [])];
    const subjectTokens = new Set(`${record.mustShow || []} ${record.visualIntent || ""} ${record.intendedUse || ""}`.toLowerCase().match(/[a-z]{5,}/g) || []);
    const actionMatch = (candidate) => {
      const text = `${candidate?.title || ""} ${candidate?.description || ""} ${candidate?.tags || ""}`.toLowerCase();
      const subjectMatch = [...subjectTokens].some(token => text.includes(token));
      return subjectMatch && actionWords.some(word => {
        if (word === "hold") return /\b(?:hold|holding|held|squeeze|squeezing|grasp|gripping)\b/.test(text);
        if (word === "stack") return /\b(?:stack|stacked|stacking|pile|piling|place(?:s|d)?\s+.*\b(?:stack|pile)|beside\s+the\s+stack)\b/.test(text);
        return new RegExp(`\\b${word}(?:s|ed|ing)?\\b`).test(text);
      }) ? 1 : 0;
    };
    const extra = (Array.isArray(record.candidates) ? record.candidates : [])
      .filter(item => item?.id && item.mediaType === record.mediaType && !current.includes(item.id))
      .sort((a, b) => {
        const aCovers = Number.isFinite(requiredSeconds) && requiredSeconds > 0 && Number(a.duration) + 0.25 >= requiredSeconds;
        const bCovers = Number.isFinite(requiredSeconds) && requiredSeconds > 0 && Number(b.duration) + 0.25 >= requiredSeconds;
        return Number(bCovers) - Number(aCovers)
          || actionMatch(b) - actionMatch(a)
          || Number(Boolean(b.reviewEvidence?.artifactSha256)) - Number(Boolean(a.reviewEvidence?.artifactSha256))
          || Number(b.relevanceScore || 0) - Number(a.relevanceScore || 0)
          || Number(b.duration || 0) - Number(a.duration || 0)
          || String(a.id).localeCompare(String(b.id));
      })[0]?.id;
    return {
      name: row.name,
      // Put the new candidate inside the initial bounded review budget; otherwise appending it
      // after an already-full shortlist would defer it past the one-shot repair and buy no new
      // action evidence at all.
      candidateIds: [...new Set([...(extra ? [extra] : []), ...current])],
      reason: row.reason,
    };
  });
  // A semantic gap is not permission to replay the whole review stage.  It is still useful to
  // spend one bounded review slot when the current batch already contains an unjudged candidate
  // (or the gap names an exact candidate whose ledger row is missing).  Keep this separate from
  // assignment recovery so the routing remains auditable and the one-candidate-per-gap bound is
  // obvious.  No provider search is created here; S14 only materializes the selected current-batch
  // identities and S15 reviews those identities once.
  const semanticPairs = [];
  const semanticQueue = !includeSemantic ? [] : ledgerMissOnly
    ? (Array.isArray(queues.semantic) ? queues.semantic : []).filter(row => /no current ledger verdict for\s+\S+/i.test(String(row?.reason || "")))
    : (Array.isArray(queues.semantic) ? queues.semantic : []);
  for (const row of semanticQueue) {
    const record = candidateItems?.[row.name] || {};
    const verdictIds = new Set((Array.isArray(candidateVerdicts?.[row.name]) ? candidateVerdicts[row.name] : []).map(verdict => verdict?.id).filter(Boolean));
    const currentShortlist = new Set(Array.isArray(shortlistItems?.[row.name]) ? shortlistItems[row.name] : []);
    const candidates = (Array.isArray(record.candidates) ? record.candidates : [])
      .filter(candidate => candidate?.id && candidate.mediaType === record.mediaType && !verdictIds.has(candidate.id));
    if (!candidates.length) continue;
    const exactMissing = String(row.reason || "").match(/no current ledger verdict for\s+([^\s]+)/i)?.[1] || null;
    const exactCandidate = exactMissing ? candidates.find(candidate => candidate.id === exactMissing) : null;
    const candidate = exactCandidate || candidates
      .filter(item => !currentShortlist.has(item.id))
      .sort((a, b) => Number(Boolean(b.reviewEvidence?.artifactSha256)) - Number(Boolean(a.reviewEvidence?.artifactSha256))
        || Number(b.relevanceScore || 0) - Number(a.relevanceScore || 0)
        || String(a.id).localeCompare(String(b.id)))[0];
    if (!candidate) continue;
    semanticPairs.push({
      name: row.name,
      candidateId: candidate.id,
      reason: exactCandidate ? "typed-semantic-ledger-miss" : "typed-semantic-gap",
      relevance: Number(candidate.relevanceScore || 0),
    });
  }
  return {assignmentPairs, actionRows, semanticPairs};
}

// Assignment conflicts are not synonymous with missing S14 materialization.  A replacement
// candidate may already have a current-batch preview/strip and review evidence, in which case the
// only missing operation is the deterministic global solve.  Keep this decision pure and artifact-
// bound so a future supervisor can route solver-only recovery without launching ffmpeg or a network
// stage.  Any missing, stale, skipped, or hash-mismatched artifact remains an explicit S14 job.
export function assignmentRecoveryMaterializationPlan({root, batchHash, pairs = [], candidateItems = {}} = {}) {
  const missingPairs = [], readyPairs = [];
  for (const pair of Array.isArray(pairs) ? pairs : []) {
    const record = candidateItems?.[pair?.name];
    const candidate = Array.isArray(record?.candidates)
      ? record.candidates.find(item => item?.id === pair?.candidateId)
      : null;
    const artifactRel = candidate?.mediaType === "video"
      ? candidate?.localStrip
      : candidate?.mediaType === "audio"
        ? candidate?.localWaveform
        : candidate?.localPreview;
    let valid = Boolean(candidate?.reviewEvidence?.batchHash === batchHash && candidate?.reviewEvidence?.artifactSha256 && artifactRel);
    let artifactSha256 = null;
    if (valid) {
      try {
        const artifactFile = path.resolve(root, artifactRel);
        valid = fs.existsSync(artifactFile) && fs.statSync(artifactFile).isFile();
        if (!valid) {
          const retained = recipeAwareHashStatus({root, file: artifactRel, expectedSha256: candidate.reviewEvidence.artifactSha256, evidence: candidate.reviewEvidence});
          valid = retained.status === "evicted-with-recipe";
        }
        if (valid && fs.existsSync(artifactFile)) {
          artifactSha256 = sha(artifactFile);
          valid = artifactSha256 === candidate.reviewEvidence.artifactSha256;
        }
      } catch {
        valid = false;
      }
    }
    const entry = {name: pair?.name, candidateId: pair?.candidateId, artifact: artifactRel || null, artifactSha256};
    (valid ? readyPairs : missingPairs).push(entry);
  }
  return {
    requested: (Array.isArray(pairs) ? pairs : []).length,
    solverOnly: missingPairs.length === 0 && readyPairs.length > 0,
    needsMaterialization: missingPairs.length > 0,
    readyPairs,
    missingPairs,
  };
}

/**
 * Classify a durable review gap before buying another semantic judgement.  A review-quality
 * record can be unsourceable for very different reasons: a provider-attempt proof may be
 * incomplete, a globally valid candidate may be blocked only by reuse/assignment, or the beat
 * may be a designed/evidence visual rather than a generic semantic miss.  Keeping this pure and
 * record-bound lets the supervisor route only the first class back through S12, while preserving
 * the existing terminal/type-specific fail-closed routes for the others.
 */
export function classifyReviewGap({gap = {}, record = {}} = {}) {
  const reason = String(gap?.reason || "");
  const text = `${reason} ${(Array.isArray(record.mustShow) ? record.mustShow : []).join(" ")} ${(Array.isArray(record.mustAvoid) ? record.mustAvoid : []).join(" ")}`.toLowerCase();
  // The producer may have already classified an unresolved allocation while the
  // global assignment was incomplete.  Honor that typed evidence before doing
  // heuristic text/coverage inference; otherwise an assignment conflict can be
  // mistaken for a semantic miss and trigger the wrong recovery route.
  const explicit = String(gap?.classification || "").toLowerCase().replaceAll("_", "-");
  if (["provider-deferred", "provider-rate-limited", "rate-limit", "rate-limited"].includes(explicit) || isPreDispatchReviewGap(gap)) return {kind: "provider-deferred"};
  if (["provider-coverage-incomplete", "coverage-incomplete", "coverage-repair-required"].includes(explicit)) return {kind: "provider-coverage-incomplete", coverageErrors: [], missingAttempts: [], indeterminateAttempts: [], preserveCandidateIds: (record.candidates || []).map(candidate => candidate?.id).filter(Boolean)};
  if (["global-assignment-conflict", "assignment-conflict", "reuse-conflict", "assignment-or-reuse"].includes(explicit)) return {kind: "assignment-or-reuse"};
  const explicitSemantic = ["semantic-exhausted", "semantic-gap", "review-not-completed", "review-failed"].includes(explicit);
  let coverageErrors = [], missingAttempts = [], indeterminateAttempts = [];
  try {
    // Terminal miss conversion changes the record to documented-miss before the independent
    // verifier re-derives coverage.  Run the same check now so an unavailable provider is never
    // mistaken for a permanently exhausted semantic pool.
    coverageErrors = attemptCoverageErrors({...record, outcome: "documented-miss"}, record.name || gap?.name || "media item");
    const expected = expectedAttempts({...record, outcome: "documented-miss"});
    const attempts = Array.isArray(record.providersAttempted) ? record.providersAttempted : [];
    for (const expectedAttempt of expected) {
      const matches = attempts.filter(attempt => attempt?.provider === expectedAttempt.provider && attempt?.query === expectedAttempt.query && attempt?.queryRole === expectedAttempt.role);
      const successful = matches.some(attempt => attempt?.status === "ok");
      if (successful) continue;
      const failed = matches.filter(attempt => attempt?.status !== "ok");
      const row = {
        provider: expectedAttempt.provider,
        query: expectedAttempt.query,
        queryRole: expectedAttempt.role,
        queryHash: crypto.createHash("sha256").update(JSON.stringify({provider: expectedAttempt.provider, query: expectedAttempt.query, queryRole: expectedAttempt.role})).digest("hex"),
        attempts: matches.length,
        previousResult: failed.at(-1)?.error || (matches.length ? "indeterminate" : "not-attempted"),
      };
      (failed.length ? indeterminateAttempts : missingAttempts).push(row);
    }
  } catch { coverageErrors = []; }
  if (coverageErrors.length) return {kind: "provider-coverage-incomplete", coverageErrors, missingAttempts, indeterminateAttempts, preserveCandidateIds: (record.candidates || []).map(candidate => candidate?.id).filter(Boolean)};
  if (explicitSemantic) return {kind: "semantic-gap"};
  if (/assignment|oversubscribed|starved|reuse|spacing|conflict/.test(text)) return {kind: "assignment-or-reuse"};
  if (/map|diagram|stat\s*card|data\s*card|timeline|quote\s*card/.test(text)) return {kind: "designed-visual"};
  if (/named person|named event|primary source|archival|citation|exact fact|quotation|quote/.test(text)) return {kind: "evidence-required"};
  if (/generic|category|context|illustrative|conceptual|without impersonating|not required/.test(text)) return {kind: "illustrative-terminal"};
  return {kind: "semantic-gap"};
}

/**
 * Decide whether an exhausted image gap may enter the generated-residual bridge.  The durable
 * gap's explicit label describes the failed review outcome (often `semantic_exhausted`), but it
 * does not by itself prove that generation is appropriate. Re-evaluate the bound beat contract
 * without that label so generic/contextual allowances can authorize an illustrative residual;
 * provider-coverage, assignment, evidence, rights, video and other typed gaps remain in their
 * own recovery queues.
 */
export function terminalReviewGapEligibility({gap = {}, record = {}} = {}) {
  const neutralGap = {...gap};
  delete neutralGap.classification;
  const classification = classifyReviewGap({gap: neutralGap, record});
  const role = beatVisualRole(record);
  if (role === "designed") return {eligible: true, kind: "designed-registry", assignmentResolution: "designed-registry"};
  const evidenceCard = evidenceCardEligibility(record);
  if (evidenceCard.eligible && (record?.fallbackLadder || []).includes(EVIDENCE_CARD_TIER)) {
    return {eligible: true, kind: "evidence-card", assignmentResolution: "evidence-card", evidenceSources: evidenceCard.sources};
  }
  const generatedResidualAuthorized = role === "narrative-broll" &&
    record?.evidenceBearing !== true &&
    record?.actionRequirement?.mode !== "required" &&
    !/named person|named event|primary source|archival|citation|exact fact|quotation|quote|map|diagram|stat\s*card|data\s*card|timeline|evidence card|package|brand|product|ingredient|label|logo/.test(
      `${(Array.isArray(record?.mustShow) ? record.mustShow : []).join(" ")} ${(Array.isArray(record?.mustAvoid) ? record.mustAvoid : []).join(" ")}`.toLowerCase(),
    );
  return {
    eligible: ["image", "video"].includes(String(record?.mediaType || "")) && classification.kind === "illustrative-terminal" && generatedResidualAuthorized,
    kind: classification.kind,
  };
}

function terminalGapResolutionRow({gap = {}, record = {}} = {}) {
  const resolution = terminalReviewGapEligibility({gap, record});
  if (!resolution.eligible) return null;
  return {
    ...gap,
    ...(resolution.assignmentResolution ? {assignmentResolution: resolution.assignmentResolution} : {}),
    ...(resolution.kind ? {resolutionKind: resolution.kind} : {}),
  };
}

/**
 * A legacy supervisor can leave lastProgressStage behind an already-proven downstream
 * boundary.  Normalize only the exact S15 typed-quality terminal shape when the current
 * cursor independently proves S15 is required and S14 is the last valid completion.  This
 * is a persisted recovery projection repair, not a permission to skip a stage or infer
 * completion from downstream artifacts.
 */
export function normalizeFailedStageProjection({job = {}, cursor = null} = {}) {
  const state = job?.state || {};
  const failure = state.failure || job?.failure || {};
  const quality = state.qualityGapRecovery || {};
  const cursorCurrent = cursor?.stage?.id === "S15";
  const cursorLastValid = cursor?.recovery?.lastValidCompleted?.id === "S14";
  const exactFailure = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld";
  const exactQualityBoundary = quality.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    typeof quality.gapFile === "string" &&
    quality.typedRecovery?.status === "exhausted" &&
    state.materializationRecovery?.stage === "S14";
  const episodeMatches = !cursor?.episode || String(cursor.episode).toUpperCase() === String(job?.episode || "").toUpperCase();
  if (state.lastProgressStage === "S14" || !exactFailure || !exactQualityBoundary || !cursorCurrent || !cursorLastValid || !episodeMatches)
    return {changed: false, stage: state.lastProgressStage || null, reason: "projection already consistent or evidence insufficient"};
  return {
    changed: true,
    stage: "S14",
    reason: "current S15 failure and cursor prove S14 is the last valid completed boundary",
  };
}

/** A failed independent review may record review-quality gaps after the adaptive materialization
 * frontier is exhausted.  Those gaps are a request to buy a *new candidate pool*, not another
 * copy of the same strips.  Keep the recovery map-declared, current-batch/episode bound, and
 * strictly one widening cycle per candidate batch so a bad model verdict cannot turn into an
 * unbounded provider-search loop. */
export function qualityGapRecoveryEligibility({root, episode, stage, beforeSha256 = null, alreadyRecovered = null} = {}) {
  const meta = stage?.persistentSupervisor?.qualityGapRecovery;
  if (!Array.isArray(meta?.stageIds) || !meta.stageIds.length || !meta.gapFile) return null;
  const gapFile = path.join(root, String(meta.gapFile).replaceAll("EP###", episode));
  if (!fs.existsSync(gapFile) || !fs.statSync(gapFile).isFile()) return null;
  let gapSha256;
  try { gapSha256 = sha(gapFile); } catch { return null; }
  if (!gapSha256 || (beforeSha256 && gapSha256 === beforeSha256)) return null;
  try {
    const gapsDoc = readJson(gapFile);
    const candidates = readJson(path.join(root, "assets/history/_review/candidates.json"));
    const poolFlowIdentity = candidateBatchPoolBinding(candidates);
    if (poolFlowIdentity && candidates.batchHash !== computeBatchHash(candidates)) return null;
    const poolRecoveryBinding = poolFlowIdentity ? {poolFlowIdentity} : {};
    const gapEpisode = String(gapsDoc.episode || "").toUpperCase();
    if (!gapEpisode || gapEpisode !== String(episode || "").toUpperCase()) return null;
    if (!gapsDoc.batchHash || gapsDoc.batchHash !== candidates.batchHash) return null;
    if (!candidates.items || typeof candidates.items !== "object") return null;
    const priorLadder = alreadyRecovered?.treatmentLadderReceipt;
    if (priorLadder?.episode === String(episode || "").toUpperCase() &&
        priorLadder.resultingBatchHash === candidates.batchHash &&
        /^[a-f0-9]{64}$/i.test(String(priorLadder.receiptSha256 || ""))) return null;
    const gapRows = (Array.isArray(gapsDoc.gaps) ? gapsDoc.gaps : [])
      .filter(gap => gap && gap.source === "review-quality" && typeof gap.name === "string" && candidates.items[gap.name])
      .map(gap => {
        const record = {...candidates.items[gap.name], name: gap.name};
        const classification = classifyReviewGap({gap, record});
        // A held row with no passing review is an acquisition gap, not a terminal dead end.
        // Keep provider-deferred rows typed, but send every other unresolved role through the
        // bounded S12-S14 widening and terminal ladder so no human step is required.
        const candidateRows = Array.isArray(record.candidates) ? record.candidates : [];
        const hasReviewMetadata = candidateRows.some(candidate => candidate && (candidate.reviewEvidence !== undefined || candidate.reviewSkipped !== undefined));
        const reviewedCandidateCount = candidateRows.filter(candidate =>
          candidate?.reviewEvidence?.batchHash === candidates.batchHash &&
          candidate?.reviewEvidence?.candidateId === candidate?.id &&
          typeof candidate?.reviewEvidence?.artifactSha256 === "string" && candidate.reviewEvidence.artifactSha256.length > 0,
        ).length;
        return {name: gap.name, source: "review-quality", reason: String(gap.reason || ""), classification, reviewedCandidateCount, hasReviewMetadata};
      })
      .filter(gap => gap.classification?.kind !== "provider-deferred")
      .sort((a, b) => a.name.localeCompare(b.name));
    const gaps = gapRows.map(({name, source, reason, classification}) => ({name, source, reason, classification}));
    const maxIncompleteCoverageRecoveryCycles = Math.max(0, Number(meta.maxIncompleteCoverageRecoveryCycles || 0));
    // Coverage repair is bound to the exact immutable candidate batch.  A prior S12-S14 widening
    // produces a new batch and must receive its own one-shot repair opportunity; carrying the old
    // batch's attempt count forward would silently convert an incomplete current acquisition into
    // a false terminal miss.
    const sameRecoveredBatch = alreadyRecovered?.batchHash === gapsDoc.batchHash;
    const priorCoverageRecoveryAttempts = sameRecoveredBatch && alreadyRecovered?.coverageRecovery?.completedAt
      ? Math.max(0, Number(alreadyRecovered?.coverageRecovery?.attempts || 0))
      : 0;
    const coverageGaps = gaps.filter(gap => gap.classification?.kind === "provider-coverage-incomplete");
    const reviewFrontier = gapsDoc.reviewFrontier;
    const reviewFrontierBoundsExhausted = reviewFrontier?.schemaVersion === 1 &&
      reviewFrontier.batchHash === gapsDoc.batchHash &&
      reviewFrontier.status === "REVIEW_FRONTIER_BOUNDS_EXHAUSTED" &&
      typeof reviewFrontier.runId === "string" && reviewFrontier.runId.trim().length > 0;
    const coverageRecoveryAvailable = coverageGaps.length > 0 && priorCoverageRecoveryAttempts < maxIncompleteCoverageRecoveryCycles;
    const coverageRecoveryExhausted = coverageGaps.length > 0 && maxIncompleteCoverageRecoveryCycles > 0 && priorCoverageRecoveryAttempts >= maxIncompleteCoverageRecoveryCycles;
    if (!gaps.length || (alreadyRecovered?.batchHash === gapsDoc.batchHash && alreadyRecovered?.exhausted !== true && Array.isArray(alreadyRecovered.completedStageIds) && alreadyRecovered.completedStageIds.length >= meta.stageIds.length && !coverageRecoveryAvailable && !coverageRecoveryExhausted)) return null;
    // A batch hash changes whenever a bounded widening search touches any item, so a
    // per-batch guard alone can still create an unbounded S12->S14 loop when every
    // widened pool remains globally infeasible. Keep a small episode-level budget in
    // the durable job state. Legacy state that already has a recovered batch counts as
    // one cycle; a new cycle is allowed only while the declared budget remains.
    const maxEpisodeWideningCycles = Math.max(1, Number(meta.maxEpisodeWideningCycles || 1));
    const priorCycleCount = Math.max(0, Number(alreadyRecovered?.cycleCount || (alreadyRecovered?.batchHash ? 1 : 0)));
    const priorGapCount = Number.isInteger(Number(alreadyRecovered?.gapCount)) ? Number(alreadyRecovered.gapCount) : null;
    const reviewYield = latestMediaReviewYield(root, episode);
    const minResolvedGapsPerPass = Math.max(1, Number(meta.minResolvedGapsPerPass || 2));
    const observedYield = priorGapCount === null ? null : {
      ...assessReviewRecoveryYield({beforeGapCount: priorGapCount, afterGapCount: gaps.length, reviewYield, minResolvedGaps: minResolvedGapsPerPass}),
      measuredAt: new Date().toISOString(),
    };
    const noYieldCycles = observedYield?.lowYield
      ? Math.max(0, Number(alreadyRecovered?.noYieldCycles || 0)) + 1
      : 0;
    const maxLowYieldRecoveryPasses = Math.max(1, Number(meta.maxLowYieldRecoveryPasses || 2));
    const lowYieldExhausted = noYieldCycles >= maxLowYieldRecoveryPasses;
    // A completed widening batch may still need one fresh acquisition window when the terminal
    // verifier proves that a selected gap was never covered by every provider/query tuple. That
    // is a transport/evidence problem, not permission to buy another semantic pass. Re-open only
    // the declared S12-S14 route and only once (or the map's small explicit bound).
    if (coverageRecoveryAvailable) {
      return {
        gapFile, gapSha256, batchHash: gapsDoc.batchHash, gaps, coverageGaps, coverageIncomplete: true,
        ...poolRecoveryBinding,
        stageIds: [...meta.stageIds], cycleCount: priorCycleCount, maxEpisodeWideningCycles,
        minResolvedGapsPerPass, maxLowYieldRecoveryPasses, maxIncompleteCoverageRecoveryCycles,
        gapCount: gaps.length, previousYield: observedYield, reviewYield, noYieldCycles, lowYieldStop: null,
        coverageRecovery: {
          attempts: priorCoverageRecoveryAttempts + 1,
          maxAttempts: maxIncompleteCoverageRecoveryCycles,
          gaps: coverageGaps.map(gap => gap.name),
          manifest: coverageGaps.map(gap => ({
            name: gap.name,
            coverageState: "incomplete",
            missingAttempts: [...(gap.classification?.missingAttempts || []), ...(gap.classification?.indeterminateAttempts || [])],
            preserveCandidateIds: gap.classification?.preserveCandidateIds || [],
            invalidate: [],
          })),
        },
      };
    }
    if (coverageRecoveryExhausted && alreadyRecovered?.batchHash === gapsDoc.batchHash && alreadyRecovered?.coverageRecovery?.attempts) {
      return {
        exhausted: true, coverageIncomplete: true, gapFile, gapSha256, batchHash: gapsDoc.batchHash,
        ...poolRecoveryBinding,
        gaps, coverageGaps, stageIds: [...meta.stageIds], cycleCount: priorCycleCount,
        maxEpisodeWideningCycles, minResolvedGapsPerPass, maxLowYieldRecoveryPasses,
        maxIncompleteCoverageRecoveryCycles, gapCount: gaps.length, previousYield: observedYield,
        reviewYield, noYieldCycles, lowYieldStop: lowYieldExhausted ? "consecutive-low-yield" : null,
        coverageRecovery: {
          attempts: priorCoverageRecoveryAttempts,
          maxAttempts: maxIncompleteCoverageRecoveryCycles,
          completedAt: alreadyRecovered?.coverageRecovery?.completedAt || null,
          gaps: coverageGaps.map(gap => gap.name),
          manifest: coverageGaps.map(gap => ({
            name: gap.name,
            coverageState: "incomplete",
            missingAttempts: [...(gap.classification?.missingAttempts || []), ...(gap.classification?.indeterminateAttempts || [])],
            preserveCandidateIds: gap.classification?.preserveCandidateIds || [],
            invalidate: [],
          })),
        },
        exhaustion: {
          reason: "provider-coverage-budget-exhausted",
          attempts: priorCoverageRecoveryAttempts,
          maxAttempts: maxIncompleteCoverageRecoveryCycles,
          completedAt: alreadyRecovered?.coverageRecovery?.completedAt || null,
          gaps: coverageGaps.map(gap => gap.name),
        },
      };
    }
    if (reviewFrontierBoundsExhausted) {
      return {
        exhausted: true,
        gapFile,
        gapSha256,
        batchHash: gapsDoc.batchHash,
        ...poolRecoveryBinding,
        gaps,
        stageIds: [...meta.stageIds],
        cycleCount: priorCycleCount,
        maxEpisodeWideningCycles,
        minResolvedGapsPerPass,
        maxLowYieldRecoveryPasses,
        maxIncompleteCoverageRecoveryCycles,
        gapCount: gaps.length,
        previousYield: observedYield,
        reviewYield,
        noYieldCycles,
        lowYieldStop: null,
        exhaustion: {
          reason: "review-frontier-bounds-exhausted",
          frontierStatus: reviewFrontier.status,
          runId: reviewFrontier.runId,
          bound: reviewFrontier.bound || null,
          rounds: Number(reviewFrontier.rounds) || 0,
          judgments: Number(reviewFrontier.judgments) || 0,
        },
      };
    }
    // A terminal quality stop may be reopened under a newer protected engine contract.  If the
    // same exhausted batch is reviewed again and emits a fresh gap file, preserve the exhaustion
    // proof instead of treating it as an additional widening cycle; the bounded terminal-miss
    // bridge below is the only next route.
    if (alreadyRecovered?.exhausted === true && alreadyRecovered?.batchHash === gapsDoc.batchHash) {
      return {
        exhausted: true,
        gapFile,
        gapSha256,
        batchHash: gapsDoc.batchHash,
        ...poolRecoveryBinding,
        gaps,
        stageIds: [...meta.stageIds],
        cycleCount: Math.max(priorCycleCount, Number(alreadyRecovered.cycleCount || 0)),
        maxEpisodeWideningCycles,
        minResolvedGapsPerPass,
        maxLowYieldRecoveryPasses,
        gapCount: gaps.length,
        previousYield: observedYield,
        reviewYield,
        noYieldCycles,
        lowYieldStop: lowYieldExhausted ? "consecutive-low-yield" : null,
        exhaustion: alreadyRecovered.exhaustion || (lowYieldExhausted
          ? {reason: "consecutive-low-yield", noYieldCycles, maxNoYieldCycles: maxLowYieldRecoveryPasses}
          : {reason: "episode-widening-budget-exhausted", cycleCount: Math.max(priorCycleCount, Number(alreadyRecovered.cycleCount || 0)), maxEpisodeWideningCycles}),
      };
    }
    if (lowYieldExhausted) {
      return {
        exhausted: true,
        gapFile,
        gapSha256,
        batchHash: gapsDoc.batchHash,
        ...poolRecoveryBinding,
        gaps,
        stageIds: [...meta.stageIds],
        cycleCount: priorCycleCount,
        maxEpisodeWideningCycles,
        minResolvedGapsPerPass,
        maxLowYieldRecoveryPasses,
        gapCount: gaps.length,
        previousYield: observedYield,
        reviewYield,
        noYieldCycles,
        lowYieldStop: "consecutive-low-yield",
        exhaustion: {reason: "consecutive-low-yield", noYieldCycles, maxNoYieldCycles: maxLowYieldRecoveryPasses},
      };
    }
    if (priorCycleCount >= maxEpisodeWideningCycles && alreadyRecovered?.batchHash !== gapsDoc.batchHash) {
      return {
        exhausted: true,
        gapFile,
        gapSha256,
        batchHash: gapsDoc.batchHash,
        ...poolRecoveryBinding,
        gaps,
        stageIds: [...meta.stageIds],
        cycleCount: priorCycleCount,
        maxEpisodeWideningCycles,
        minResolvedGapsPerPass,
        maxLowYieldRecoveryPasses,
        gapCount: gaps.length,
        previousYield: observedYield,
        reviewYield,
        noYieldCycles,
        lowYieldStop: null,
        exhaustion: {reason: "episode-widening-budget-exhausted", cycleCount: priorCycleCount, maxEpisodeWideningCycles},
      };
    }
    const recoveryFingerprintInput = {episode: String(episode || "").toUpperCase(), batchHash: gapsDoc.batchHash, ...poolRecoveryBinding, gaps};
    const fingerprint = crypto.createHash("sha256").update(JSON.stringify(recoveryFingerprintInput)).digest("hex");
    return {gapFile, gapSha256, fingerprint, batchHash: gapsDoc.batchHash, ...poolRecoveryBinding, gaps, stageIds: [...meta.stageIds], cycleCount: priorCycleCount + 1, maxEpisodeWideningCycles, minResolvedGapsPerPass, maxLowYieldRecoveryPasses, gapCount: gaps.length, previousYield: observedYield, reviewYield, noYieldCycles, lowYieldStop: null};
  } catch { return null; }
}

// A completed quality-recovery route must close every one-shot sub-budget it consumed.
// Coverage repair is otherwise mistaken for an available plan on the next S15 poll because
// eligibility keys its budget to coverageRecovery.completedAt rather than to the parent receipt.
export function completeQualityGapRecovery(qualityRecovery, completedStageIds = [], completedAt = new Date().toISOString()) {
  const completed = {
    ...(qualityRecovery || {}),
    completedStageIds: [...completedStageIds],
    completedAt,
  };
  if (qualityRecovery?.coverageRecovery?.attempts > 0 && !qualityRecovery.coverageRecovery.completedAt) {
    completed.coverageRecovery = {
      ...qualityRecovery.coverageRecovery,
      completedAt,
    };
  }
  return completed;
}
// Embedded inputs are resent on EVERY tool turn of an agentic worker, so a large envelope compounds: Video 1's
// S06 author embedded 461 KB and died at ~429K tokens with "model request could not be completed" (2026-09-26).
// Larger inputs are passed by path (requiresFileAccess) and the worker reads only what it needs.
const INPUT_ENVELOPE_MAX_BYTES=96*1024;
export const CONCURRENT_DIAGNOSTIC_OUTPUTS=Object.freeze(["build/doctor/**","build/STAGE_STATUS.md","build/runtime/maintenance/**","build/runtime/provider_watch/**","build/runtime/stage_journal/lock-holds.jsonl"]);
const textInput=/\.(?:json|md|txt|srt|vtt|csv|ya?ml|mjs|js|ts|tsx|jsx|css|html)$/i;
export function resolveWorkflowInputs(root,inputs,episode) {
  const profileFile=path.join(root,"build/intelligence/channel_profile.json");
  let profile={};
  try { profile=json(profileFile); } catch {}
  const fields={
    "{channelProfile.research.claimsFile}":profile?.research?.claimsFile,
    "{channelProfile.research.sourcesFile}":profile?.research?.sourcesFile,
    "{channelProfile.research.structureFile}":profile?.research?.structureFile,
    "{channelProfile.channel_standards_file}":profile?.channel_standards_file || profile?.channelStandardsFile,
  };
  const structureInput = () => {
    const configured=String(profile?.research?.structureFile||"").trim().replaceAll("\\","/");
    if(configured)return configured;
    const reservationFile=path.join(root,"production","reservations",String(episode||""),"reservation.json");
    if(!fs.existsSync(reservationFile))return "";
    const reservation=json(reservationFile),jobId=String(reservation.jobId||"");
    if(!jobId||/[\\/:]/.test(jobId)||jobId==="."||jobId==="..")throw new Error("unsafe reserved job id while resolving director structure");
    const jobDir=jobDirectoryForEpisode(root,episode,jobId),job=json(path.join(jobDir,"job.json"));
    const pendingRevision=job.state?.pendingRevision, pendingStructure=pendingRevision?.inputs?.structure;
    const relative=String(pendingStructure || job.inputs?.structure || job.inputs?.structureFile || "").trim().replaceAll("\\","/");
    if(!relative)return "";
    if(path.isAbsolute(relative)||relative.includes(":")||relative.split("/").some(part=>!part||part==="."||part===".."))throw new Error("job structure input must be a safe relative path");
    const file=jobStructureFile(root,episode,jobId,{revision:typeof pendingStructure==="string"?pendingRevision.revision:null,relativePath:relative}),base=path.resolve(root);
    if(!file.startsWith(`${base}${path.sep}`))throw new Error("job structure input escapes the project");
    return norm(path.relative(root,file));
  };
  return (inputs||[]).flatMap(value=>{
    const raw=String(value);
    if(raw==="{channelProfile.research.structureFile}") {
      const candidate=structureInput();
      if(!candidate)return [];
      if(path.isAbsolute(candidate)||candidate.includes(":")||candidate.split("/").some(part=>!part||part==="."||part===".."))throw new Error(`unsafe S06 structure input path ${candidate}`);
      const target=path.resolve(root,candidate),base=path.resolve(root);
      if(target!==base&&!target.startsWith(`${base}${path.sep}`))throw new Error(`S06 structure input escapes channel project: ${candidate}`);
      return [candidate];
    }
    if(Object.hasOwn(fields,raw)) {
      const candidate=String(resolveResearchPlaceholder(root,raw,episode,profile)||"").trim();
      if(!candidate)return [];
      if(path.isAbsolute(candidate)||candidate.includes(":")||candidate.split("/").some(part=>!part||part==="."||part==="..")) throw new Error(`unsafe S06 research input path ${candidate}`);
      const target=path.resolve(root,candidate),base=path.resolve(root);
      if(target!==base&&!target.startsWith(`${base}${path.sep}`)) throw new Error(`S06 research input escapes channel project: ${candidate}`);
      return [candidate];
    }
    return [raw.replaceAll("EP###",String(episode||""))];
  });
}
export function inputEvidenceEnvelope(root,inputs,episode,{maxBytes=INPUT_ENVELOPE_MAX_BYTES}={}) {
  const seen=new Map(), evidence=[]; let used=0,requiresFileAccess=false;
  for(const relative of inputs || []) {
    const file=path.join(root,String(relative).replaceAll("EP###",episode)), rel=norm(path.relative(root,file)), exists=fs.existsSync(file), stat=exists?fs.statSync(file):null,
      bytes=stat?.isFile()&&stat.size<=maxBytes-used?fs.readFileSync(file):null,
      digest=bytes?crypto.createHash("sha256").update(bytes).digest("hex"):exists?sha(file):null,
      row={path:rel,sha256:digest,exists};
    if(bytes&&textInput.test(file)) {
      if(seen.has(digest)) row.contentRef=seen.get(digest);
      else if(used+bytes.length<=maxBytes&&Buffer.from(bytes.toString("utf8"),"utf8").equals(bytes)) { row.content=bytes.toString("utf8"); used+=bytes.length; seen.set(digest,rel); }
      else requiresFileAccess=true;
    } else if(exists) requiresFileAccess=true;
    evidence.push(row);
  }
  return {evidence,requiresFileAccess,embeddedBytes:used};
}

function workerInfrastructurePolicy(root) {
  try {
    const policy=json(path.join(root,"build/config/worker_orchestration.json"));
    return {state:norm(policy.stateFile),rate:norm(policy.rateLimitStateFile),cache:norm(policy.cacheRoot).replace(/\/$/,"")};
  } catch { return null; }
}

// Provider-retryable package exits do not carry a structured child result
// (the child has already terminated), so derive a bounded retry point from the
// durable provider observations before the supervisor records the block.  A
// conservative short fallback is preferable to a 15-second hammer loop when a
// provider failed without publishing a reset time.
export function nextProviderEligibleAt(root, {explicitAt = null, provider = null, nowMs = Date.now(), providerlessAttempt = 1, providerlessBaseMs = 60_000, providerlessMaxMs = 15 * 60_000} = {}) {
  const explicit = Date.parse(String(explicitAt || ""));
  if (Number.isFinite(explicit) && explicit > nowMs) return new Date(explicit).toISOString();
  try {
    const policy = workerInfrastructurePolicy(root),
      file = path.join(root, policy?.rate || "build/runtime/provider_rate_limit_state.json"),
      state = safeRuntimeDocument(file, "rate") ? json(file) : null,
      wanted = String(provider || "").toLowerCase(),
      rows = Object.values(state?.observations || {})
        .filter(row => {
          const at = Date.parse(String(row?.eligibleAt || "")),
            rowProvider = String(row?.provider || "").toLowerCase();
          return Number.isFinite(at) && at > nowMs && (!wanted || rowProvider === wanted);
        }),
      // An unscoped wildcard/shared-scope observation is an aggregate provider/model breaker.
      // It must outrank the earliest individual key reset: choosing the minimum bucket time would
      // wake the supervisor while the aggregate breaker is still active and recreate a synchronized
      // 429 wave.  Exact per-key observations remain the fallback when no aggregate exists.
      aggregate = rows.filter(row => !row?.scopeIdHash &&
        (row?.model === "*" || row?.classification === "shared-scope-rate-limited"));
    if (aggregate.length) return new Date(Math.max(...aggregate.map(row => Date.parse(row.eligibleAt)))).toISOString();
    // A child that exits provider-retryable without naming its provider cannot safely inherit
    // an arbitrary future per-model reset from the shared ledger. That observation may belong to
    // a disabled provider lane and would otherwise park the whole
    // episode for weeks. With no aggregate breaker, use the bounded safety delay and let the next
    // canonical preflight rediscover the currently relevant healthy route.
    if (!wanted) {
      const attempt = Math.max(1, Number(providerlessAttempt) || 1);
      const base = Math.max(1_000, Number(providerlessBaseMs) || 60_000);
      const ceiling = Math.max(base, Number(providerlessMaxMs) || 15 * 60_000);
      return new Date(nowMs + Math.min(ceiling, base * (2 ** Math.min(4, attempt - 1)))).toISOString();
    }
    const candidates = rows.map(row => Date.parse(row.eligibleAt));
    if (candidates.length) return new Date(Math.min(...candidates)).toISOString();
  } catch { /* fall through to the bounded safety delay */ }
  return new Date(nowMs + 60_000).toISOString();
}

// S15 writes a current-batch transport frontier before exit 75.  Stage-runner package failures
// otherwise lose the distinction between a rate-limit and a shared network outage, so recover the
// typed evidence at the supervisor boundary without trusting stdout or inventing provider state.
export function mediaReviewDeferEvidence(root, {episode = null, batchHash = null} = {}) {
  try {
    const file = path.join(root, "assets", "history", "_review", "transport_review_frontier.json");
    const marker = json(file);
    if (marker?.schemaVersion !== 1 || marker.mode !== "transport" || marker.episode !== episode || (batchHash && marker.batchHash !== batchHash) || !Array.isArray(marker.names) || !marker.names.length) return null;
    if (marker.seal) {
      const candidatesFile = path.join(root, "assets/history/_review/candidates.json");
      sealTransportReviewFrontier(marker, {episode, sheet: json(candidatesFile), candidateBatchSha256: sha(candidatesFile)});
    }
    const frontierSha256 = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    return {nextEligibleAt: marker.nextEligibleAt || null, deferClass: marker.deferClass || "provider-transport", retryNames: marker.names.slice(), batchHash: marker.batchHash, frontierSha256, generatedAt: marker.generatedAt || null};
  } catch { return null; }
}

// A forcibly interrupted S15 child can die after writing its exit-75 telemetry but before the
// parent reads the transport marker. Recreate only that exact sparse frontier; never infer one from
// a semantic gap file or from a generic provider cooldown. The telemetry must be same-episode,
// current-batch-bound, immediately adjacent to the persisted defer, and prove that every request
// produced no usable provider result. This is a recovery bridge, not a new review authority.
export function restoreMediaReviewTransportFrontier(root, {episode = null, deferredAt = null, nowMs = Date.now()} = {}) {
  const markerFile = path.join(root, "assets", "history", "_review", "transport_review_frontier.json");
  try {
    if (fs.existsSync(markerFile)) return mediaReviewDeferEvidence(root, {episode});
    const candidatesFile = path.join(root, "assets", "history", "_review", "candidates.json");
    const metricsFile = path.join(root, "build", "analytics", "media_review_metrics.jsonl");
    const candidates = json(candidatesFile);
    const currentBatchHash = String(candidates?.batchHash || "");
    if (!/^[a-f0-9]{64}$/i.test(currentBatchHash) || !episode || !fs.existsSync(metricsFile)) return null;
    const deferredMs = Date.parse(String(deferredAt || ""));
    if (!Number.isFinite(deferredMs)) return null;
    const lines = fs.readFileSync(metricsFile, "utf8").split(/\r?\n/).filter(Boolean);
    let metric = null;
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      try {
        const row = JSON.parse(lines[index]);
        if (row?.episode !== episode || row?.status !== "exit-75") continue;
        const at = Date.parse(String(row.at || ""));
        if (!Number.isFinite(at) || Math.abs(at - deferredMs) > 15 * 60 * 1000 || at > nowMs + 60 * 1000) continue;
        metric = row;
        break;
      } catch { /* ignore malformed diagnostic rows */ }
    }
    const available = new Set(Object.entries(candidates.items || {}).filter(([, row]) => row?.outcome === "selected").map(([name]) => name));
    if (!metric || (metric.batchHash && metric.batchHash !== currentBatchHash) || (metric.selectedBeats && Number(metric.selectedBeats) !== available.size) || Number(metric.providerRequestAttempts || 0) <= 0 || Number(metric.successfulProviderRequests || 0) !== 0 || Number(metric.transportFailures || 0) <= 0) return null;
    const names = [...new Set((Array.isArray(metric.failedAllocationNames) ? metric.failedAllocationNames : (metric.allocationSummary?.slowest || []).filter((row) => row?.status === "failed").map((row) => row.name)).filter((name) => available.has(name)))].sort();
    if (!names.length) return null;
    const deferClass = Number(metric.rateLimitedAttempts || 0) > 0
      ? (Number(metric.transportFailures || 0) > 0 ? "mixed-provider" : "rate-limit")
      : "network-transport";
    const marker = {schemaVersion: 1, mode: "transport", episode, batchHash: currentBatchHash, names, rows: names.map((name) => ({name, classification: deferClass === "rate-limit" ? "rate-limit" : "network-transport"})), deferClass, retryOnly: true, sourceRunId: metric.stageRunId || null, generatedAt: metric.at};
    fs.mkdirSync(path.dirname(markerFile), {recursive: true});
    const temp = `${markerFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(marker, null, 2)}\n`);
    renameWithRetry(temp, markerFile, {removeSourceOnFailure: true});
    return mediaReviewDeferEvidence(root, {episode, batchHash: currentBatchHash});
  } catch { return null; }
}

// A legacy provider-defer record with no provider identity can carry a model-specific quota date
// from an unrelated lane. It must not park the episode for weeks. Clear it only when there is no
// active unscoped aggregate breaker; genuine aggregate provider holds remain fail-closed.
export function staleUnknownProviderDefer(root, state, nowMs = Date.now()) {
  const deferred = state?.deferredWorker;
  const eligibleAt = Date.parse(String(deferred?.nextEligibleAt || ""));
  if (deferred?.status !== "deferred-rate-limit" || deferred?.provider || !Number.isFinite(eligibleAt) || eligibleAt <= nowMs + 24 * 60 * 60 * 1000) return false;
  try {
    const policy = workerInfrastructurePolicy(root), file = path.join(root, policy?.rate || "build/runtime/provider_rate_limit_state.json"), stateDoc = safeRuntimeDocument(file, "rate") ? json(file) : null;
    const aggregateActive = Object.values(stateDoc?.observations || {}).some(row => !row?.scopeIdHash && Date.parse(String(row?.eligibleAt || "")) > nowMs && (row?.model === "*" || row?.classification === "shared-scope-rate-limited"));
    return !aggregateActive;
  } catch { return true; }
}
function safeRuntimeDocument(file,kind) {
  try {
    const value=json(file), serialized=JSON.stringify(value);
    if(!value||serialized.length>2_000_000) return false;
    if(kind==="cache") return value.ok===true&&typeof value.model==="string"&&value.inputHashes&&typeof value.inputHashes==="object"&&typeof value.promptVersion==="string";
    if(value.schemaVersion!==1) return false;
    if(kind==="state"&&(!value.models||typeof value.models!=="object"||!value.taskFailures||typeof value.taskFailures!=="object")) return false;
    if(kind==="rate"&&(!value.observations||typeof value.observations!=="object"||!value.reservations||typeof value.reservations!=="object")) return false;
    return true;
  } catch { return false; }
}
export function removeVerifiedWorkerInfrastructure({root=process.cwd(),result,before,after,changed=[]}={}) {
  if(result?.launcher==="llm-client-creative-author") {
    const allowedPath="build/analytics/llm_spend.jsonl",writes=result.infrastructureWrites;
    if(!Array.isArray(writes)) return {ok:false,error:"creative-author bridge spend-ledger provenance is missing",changed:[...changed]};
    const declared=new Map();
    for(const row of writes) {
      const rel=norm(row?.path);
      if(rel!==allowedPath||declared.has(rel)||row.beforeSha256!==null&&!/^[a-f0-9]{64}$/i.test(String(row.beforeSha256))||row.afterSha256!==after.get(rel)||!row.afterSha256)
        return {ok:false,error:`Creative-author bridge infrastructure-write provenance is invalid: ${rel||"missing path"}`,changed:[...changed]};
      let lines=[];
      try { const text=fs.readFileSync(path.join(root,rel),"utf8");if(!text.endsWith("\n"))throw new Error("partial journal tail");lines=text.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)); }
      catch { return {ok:false,error:"Creative-author bridge spend journal is malformed",changed:[...changed]}; }
      if(lines.some(entry=>entry?.creativeCallRelease===true?typeof entry?.reservationId!=="string":(typeof entry?.task!=="string"||typeof entry?.provider!=="string"||typeof entry?.model!=="string"))) return {ok:false,error:"Creative-author bridge spend journal has an invalid row",changed:[...changed]};
      declared.set(rel,true);
    }
    const actual=[...changed].filter(rel=>rel===allowedPath).sort();
    if(JSON.stringify(actual)!==JSON.stringify([...declared.keys()].sort())) return {ok:false,error:"Creative-author bridge spend manifest does not match the observed runtime change",changed:[...changed]};
    return {ok:true,changed:[...changed].filter(rel=>!declared.has(rel))};
  }
  if(result?.launcher!=="opencode-go-direct") return {ok:true,changed:[...changed]};
  const policy=workerInfrastructurePolicy(root), writes=result.infrastructureWrites;
  if(!policy||!Array.isArray(writes)) return {ok:false,error:"OpenCode bridge infrastructure-write provenance is missing",changed:[...changed]};
  const declared=new Map();
  for(const row of writes) {
    const rel=norm(row?.path), kind=rel===policy.state?"state":rel===policy.rate?"rate":rel.startsWith(`${policy.cache}/`)?"cache":null;
    if(!kind||declared.has(rel)||row.beforeSha256!==(before.get(rel)||null)||row.afterSha256!==(after.get(rel)||null)||!row.afterSha256||!safeRuntimeDocument(path.join(root,rel),kind))
      return {ok:false,error:`OpenCode bridge infrastructure-write provenance is invalid: ${rel||"missing path"}`,changed:[...changed]};
    declared.set(rel,kind);
  }
  const actual=[...changed].filter(rel=>rel===policy.state||rel===policy.rate||rel.startsWith(`${policy.cache}/`)).sort();
  if(JSON.stringify(actual)!==JSON.stringify([...declared.keys()].sort())) return {ok:false,error:"OpenCode bridge infrastructure-write manifest does not match observed runtime changes",changed:[...changed]};
  return {ok:true,changed:[...changed].filter(rel=>!declared.has(rel))};
}
const norm = (value) => String(value || "").replaceAll("\\", "/");
// Stages the startup routine (doctor, intake, mode, preflight) owns; see run() startup-stage re-open.
const STARTUP_OWNED_STAGE_NAMES = new Set(["resume", "production-mode", "preflight", "intake"]);
const atomicJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameWithRetry(temp, file, {removeSourceOnFailure: true});
};

const sha256Text = value => crypto.createHash("sha256").update(value).digest("hex");
const supervisorStateManifestPath = (root, hash) => path.join(root, "build", "runtime", "stage_journal", "manifests", `${hash}.json`);

function persistSupervisorStateArtifact({root, job, statePatch}) {
  const priorState = job.state || {};
  const inputDigest = sha256Text(JSON.stringify({jobId: job.jobId, episode: job.episode, priorState, statePatch}));
  const inputHashes = {supervisorState: `sha256:${inputDigest}`};
  const runDigest = sha256Text(`${job.jobId}\n${job.episode}`);
  const runId = `run-v1-${runDigest}`;
  const workUnitId = computeWorkUnitKey({runId, stageId: "supervisor-state", unitType: "job-state", unitId: String(job.jobId), producerVersion: "autopilot-supervisor-v1", inputHashes});
  const existing = readArtifactJournal({root}).find(entry => entry.workUnitId === workUnitId && entry.status === "completed");
  if (existing) {
    const manifestFile = supervisorStateManifestPath(root, existing.outputManifestHash.slice("sha256:".length));
    const bytes = fs.readFileSync(manifestFile, "utf8");
    if (`sha256:${sha256Text(bytes)}` !== existing.outputManifestHash) throw new Error(`supervisor state manifest hash mismatch: ${existing.outputManifestHash}`);
    const manifest = JSON.parse(bytes);
    if (manifest.schemaVersion !== "SupervisorStatePatchV1" || manifest.jobId !== job.jobId || manifest.workUnitId !== workUnitId || JSON.stringify(manifest.inputHashes) !== JSON.stringify(inputHashes))
      throw new Error(`supervisor state manifest identity mismatch: ${existing.outputManifestHash}`);
    return {patch: manifest.patch, reference: {journalEntryId: existing.journalEntryId, workUnitId, outputManifestHash: existing.outputManifestHash}};
  }
  const at = new Date().toISOString();
  const projectedPatch = redactPersistedSecrets({...statePatch, schemaVersion: JOB_STATE_SCHEMA_VERSION, updatedAt: at, heartbeatAt: at}, {root});
  const manifest = {schemaVersion: "SupervisorStatePatchV1", jobId: job.jobId, episode: job.episode, workUnitId, inputHashes, patch: projectedPatch};
  const bytes = `${JSON.stringify(manifest)}\n`;
  const outputManifestHash = `sha256:${sha256Text(bytes)}`;
  const manifestFile = supervisorStateManifestPath(root, outputManifestHash.slice("sha256:".length));
  fs.mkdirSync(path.dirname(manifestFile), {recursive: true});
  if (fs.existsSync(manifestFile)) {
    if (fs.readFileSync(manifestFile, "utf8") !== bytes) throw new Error("supervisor state manifest hash conflict; refusing to overwrite immutable artifact");
  } else {
    const temp = `${manifestFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const fd = fs.openSync(temp, "wx");
    try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try { renameWithRetry(temp, manifestFile, {removeSourceOnFailure: true}); }
    catch (error) {
      if (!fs.existsSync(manifestFile) || fs.readFileSync(manifestFile, "utf8") !== bytes) throw error;
      fs.rmSync(temp, {force: true});
    }
  }
  const entry = {
    schemaVersion: "ArtifactJournalEntryV1",
    journalEntryId: crypto.randomUUID(),
    workUnitId,
    inputHashes,
    outputManifestHash,
    status: "completed",
    attempt: 1,
    recoveryAction: null,
    startedAt: at,
    completedAt: at,
  };
  const appended = appendArtifactJournalEntry({root, entry});
  return {patch: projectedPatch, reference: {
    journalEntryId: appended.entry.journalEntryId,
    workUnitId: appended.entry.workUnitId,
    outputManifestHash: appended.entry.outputManifestHash,
  }};
}

/** Rebuild the compact supervisor job-state projection from immutable state-patch manifests. */
export function rebuildSupervisorStateProjection({root = process.cwd(), jobId, initialState = {}} = {}) {
  if (typeof jobId !== "string" || !jobId.trim()) throw new TypeError("jobId is required to rebuild supervisor state");
  const state = {...initialState};
  const entries = readArtifactJournal({root});
  const cursorId = initialState?.artifactJournalRef?.journalEntryId;
  let startIndex = 0;
  if (cursorId) {
    const cursorIndex = entries.findIndex(entry => entry.journalEntryId === cursorId);
    if (cursorIndex < 0) throw new Error(`supervisor state projection references a missing artifact journal entry: ${cursorId}`);
    startIndex = cursorIndex + 1;
  }
  for (const entry of entries.slice(startIndex)) {
    const file = supervisorStateManifestPath(root, entry.outputManifestHash.slice("sha256:".length));
    const bytes = fs.readFileSync(file, "utf8");
    if (`sha256:${sha256Text(bytes)}` !== entry.outputManifestHash) throw new Error(`supervisor state manifest hash mismatch: ${entry.outputManifestHash}`);
    const manifest = JSON.parse(bytes);
    if (manifest.schemaVersion !== "SupervisorStatePatchV1" || manifest.jobId !== jobId || manifest.workUnitId !== entry.workUnitId || JSON.stringify(manifest.inputHashes) !== JSON.stringify(entry.inputHashes)) continue;
    if (!manifest.patch || typeof manifest.patch !== "object" || Array.isArray(manifest.patch)) throw new Error(`supervisor state manifest patch is malformed: ${entry.outputManifestHash}`);
    Object.assign(state, manifest.patch, {artifactJournalRef: {journalEntryId: entry.journalEntryId, workUnitId: entry.workUnitId, outputManifestHash: entry.outputManifestHash}});
  }
  return state;
}

// Rebind the exact targeted-source review frontier to the current projected candidate batch.
// S12-S14 may republish an equivalent batch after the source recovery has completed; the durable
// recovery record remains the authority for which new candidates may be reviewed, while this
// marker must name the batch that the reviewer will actually load. A missing recorded candidate
// is a control-plane defect, not permission to fall back to --all.
export function reconcileTargetedSourceReviewFrontier({root = process.cwd(), episode, candidates = null, recovery = null, requestedAt = iso()} = {}) {
  const candidateFile = path.join(root, "assets/history/_review/candidates.json");
  const markerFile = path.join(root, "assets/history/_review/typed_frontier_review.json");
  const requestFile = path.join(root, "assets/history/_review/frontier_expansion.json");
  let currentCandidates = candidates;
  try { currentCandidates ||= readJson(candidateFile); } catch { return {active: false, blocked: true, reason: "current candidate batch is unavailable"}; }
  const currentRecovery = recovery || readTargetedSourceReplenishmentRecovery(root);
  if (!currentRecovery || currentRecovery.currentPhase !== "completed" || currentRecovery.terminalResult?.status !== "completed" ||
      currentRecovery.episode !== episode || currentCandidates?.episode !== episode || !/^[a-f0-9]{64}$/i.test(String(currentCandidates?.batchHash || "")))
    return {active: false};
  const persisted = Array.isArray(currentRecovery.completedWork?.candidatePersistence)
    ? currentRecovery.completedWork.candidatePersistence
    : [];
  const candidateIdsByName = {};
  for (const row of persisted) {
    const name = String(row?.gapId || ""), candidateId = String(row?.candidateId || "");
    if (!name || !candidateId) continue;
    const record = currentCandidates.items?.[name];
    if (!record?.candidates?.some(candidate => candidate?.id === candidateId))
      return {active: false, blocked: true, reason: `recorded targeted candidate is absent from current batch: ${name}/${candidateId}`};
    const ids = candidateIdsByName[name] || [];
    if (!ids.includes(candidateId)) ids.push(candidateId);
    candidateIdsByName[name] = ids;
  }
  const names = Object.keys(candidateIdsByName).filter(name => candidateIdsByName[name].length).sort();
  if (!names.length) return {active: false, blocked: true, reason: "completed targeted recovery has no current candidate IDs"};
  const pairs = names.flatMap(name => candidateIdsByName[name].map(candidateId => ({name, candidateId, reason: "targeted-source-replenishment"})));
  const marker = {
    schemaVersion: 1,
    mode: "frontier",
    episode,
    batchHash: currentCandidates.batchHash,
    names,
    candidateIdsByName,
    requestedAt,
    reviewScope: "targeted-source-replenishment",
    hydrateLedger: false,
    source: "bounded-targeted-source-replenishment",
  };
  const frontier = {
    schemaVersion: 1,
    episode,
    batchHash: currentCandidates.batchHash,
    requestedBy: "supervisor bounded targeted source replenishment",
    requestedAt,
    pairs,
    assignmentPairs: [],
    semanticPairs: pairs,
  };
  const currentMarker = (() => { try { return readJson(markerFile); } catch { return null; } })();
  const currentFrontier = (() => { try { return readJson(requestFile); } catch { return null; } })();
  const changed = !isDeepStrictEqual(currentMarker, marker) || !isDeepStrictEqual(currentFrontier, frontier);
  if (changed) {
    atomicJson(markerFile, marker);
    atomicJson(requestFile, frontier);
  }
  return {active: true, changed, batchHash: currentCandidates.batchHash, names, candidateIdsByName, pairs, marker};
}

// A provider-coverage repair can finish with a mixed S15 result: the source-search
// frontier remains incomplete, but the reviewer itself reached its providers and flushed
// current-batch verdicts before the global solve stopped.  The old recovery projection
// treated that state as an S15 transport defer and then had no transport marker to restore.
// Reconstruct only the exact typed residual pairs from durable current-batch state.  This
// helper never changes candidates/selections, never invents verdicts, and refuses a run whose
// telemetry proves that every provider request failed in transport.
export function durableS15FrontierRecoveryEligibility({root, job, authorityCommit = null, nowMs = Date.now()} = {}) {
  const reject = reason => ({eligible: false, reason});
  const state = job?.state || {};
  const quality = state.qualityGapRecovery || {};
  const failure = state.failure || {};
  if (!root || !job?.episode || state.lastProgressStage !== "S14" ||
      failure.stage !== "S15" || failure.classification !== "blocked-recovery-evidence" ||
      failure.message !== "provider-coverage defer has no reconstructable current-batch transport frontier")
    return reject("durable S15 frontier recovery requires the exact blocked transport-projection state");
  if (state.terminalRecovery?.reason !== "bounded S15 provider-coverage defer" ||
      !state.terminalRecovery?.authorityCommit ||
      !authorityCommit || authorityCommit === state.terminalRecovery.authorityCommit)
    return reject("durable S15 frontier recovery requires a newer committed recovery authority");
  if (quality.exhausted !== true || quality.coverageIncomplete !== true ||
      !/^[a-f0-9]{64}$/i.test(String(quality.batchHash || "")) || !Array.isArray(quality.gaps))
    return reject("durable S15 frontier recovery requires an exhausted current typed gap boundary");
  try {
    const cursor = readJson(path.join(root, "build", "episode_cursor.json"));
    const candidatesFile = path.join(root, "assets", "history", "_review", "candidates.json");
    const selectionsFile = path.join(root, "assets", "history", "_review", "selections.json");
    const shortlistFile = path.join(root, "assets", "history", "_review", "shortlist.json");
    const candidates = readJson(candidatesFile);
    const selections = readJson(selectionsFile);
    const shortlist = fs.existsSync(shortlistFile) ? readJson(shortlistFile) : {};
    const currentBatchHash = String(quality.batchHash);
    const cursorIsExact = cursor?.episode === job.episode && cursor.stage?.id === "S15" &&
      cursor.stage?.status === "FAILED_RETRYABLE" && cursor.stage?.nextStageId === "S16" &&
      cursor.recovery?.lastValidCompleted?.id === "S14" && cursor.recovery?.episodeEvidenceValid === true &&
      cursor.recovery?.engineGateReady === true;
    if (!cursorIsExact || candidates?.episode !== job.episode || candidates?.batchHash !== currentBatchHash ||
        selections?.episode && selections.episode !== job.episode || selections?.batchHash !== currentBatchHash ||
        selections?.assignmentState?.status !== "INCOMPLETE" || !Array.isArray(selections?.assignmentState?.unresolved))
      return reject("durable S15 frontier recovery requires current hash-bound S14/S15 evidence");

    const journalFile = path.join(root, "build", "stage_journal.json");
    if (fs.existsSync(journalFile)) {
      const journal = readJson(journalFile);
      const active = Object.values(journal?.active || {}).filter(row => row?.episode === job.episode);
      if (active.length) return reject("durable S15 frontier recovery conflicts with active stage evidence");
    }

    // Only a mixed/semantic reviewer outcome may use this bridge.  An all-transport
    // exit-75 run remains on the dedicated transport marker path and fails closed here.
    const reviewYield = latestMediaReviewYield(root, job.episode);
    if (!reviewYield || reviewYield.batchHash !== currentBatchHash || reviewYield.providerCalls <= 0 ||
        reviewYield.successfulProviderRequests <= 0 || reviewYield.transportFailures >= reviewYield.providerCalls)
      return reject("durable S15 frontier recovery requires mixed reviewer telemetry with usable transport");

    const selected = new Set(Object.entries(candidates.items || {})
      .filter(([, record]) => record?.outcome === "selected")
      .map(([name]) => name));
    const unresolved = new Set(selections.assignmentState.unresolved.filter(name => typeof name === "string"));
    const currentGaps = quality.gaps
      .filter(gap => gap?.source === "review-quality" && typeof gap.name === "string" && selected.has(gap.name) && unresolved.has(gap.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!currentGaps.length) return reject("durable S15 frontier recovery has no current unresolved typed gaps");
    const candidateItems = candidates.items || {};
    const queues = buildTypedReviewGapQueues(currentGaps, candidateItems);
    const candidateVerdicts = selections.candidateVerdicts && typeof selections.candidateVerdicts === "object" ? selections.candidateVerdicts : {};
    const requests = buildTypedReviewRecoveryRequests({
      queues,
      candidateItems,
      shortlistItems: shortlist.items || {},
      candidateVerdicts,
      verifierExclusions: selections.verifierExclusions || null,
      defaultReviewContract: selections.reviewContractSha256 || "",
      includeSemantic: true,
    });
    const frontierPairs = [...requests.assignmentPairs, ...requests.semanticPairs];
    const names = [...new Set([
      ...frontierPairs.map(row => row.name),
      ...requests.actionRows.map(row => row.name),
    ])].filter(name => unresolved.has(name)).sort();
    if (!names.length) return reject("durable S15 frontier recovery produced no admissible typed review pairs");
    return {
      eligible: true,
      reason: "bounded S15 typed frontier activation",
      batchHash: currentBatchHash,
      names,
      requests,
      queues,
      unresolvedNames: [...unresolved].sort(),
      excludedProviderCoverageNames: queues.providerCoverage.map(row => row.name).sort(),
      gapSha256: (() => {
        try {
          const gapFile = path.isAbsolute(String(quality.gapFile))
            ? String(quality.gapFile)
            : path.join(root, String(quality.gapFile));
          return sha(gapFile);
        } catch {
          return null;
        }
      })(),
      candidatesSha256: sha(candidatesFile),
      selectionsSha256: sha(selectionsFile),
      sourceRunId: reviewYield.stageRunId || null,
      previousFailureFingerprint: state.terminalRecovery.failureFingerprint || null,
      reconstructedAt: new Date(nowMs).toISOString(),
    };
  } catch {
    return reject("durable S15 frontier recovery evidence is unavailable or malformed");
  }
}

// A prior terminal-gap conversion can leave an API candidate pool marked
// `documented-miss` even after the canonical plan is restored to `selected`.
// Re-running S12 for that metadata-only disagreement wastes provider quota and
// destroys the durable review frontier.  This pure planner is deliberately
// narrower than the AUTO producer's reuse rule: it requires the exact current
// plan binding, an intact comparative pool, and identical sourcing fields other
// than outcome.  Candidate identities and evidence are never rewritten here.
const outcomeRebindFields = Object.freeze([
  "beatId", "allocationId", "rung", "tier", "lane", "productionClass",
  "sourcingProfile", "timelineStartSec", "timelineEndSec", "fallbackLadder",
  "excludedTierRationales", "fallbackTerminal", "intendedUse", "narrativeContext",
  "visualIntent", "mustShow", "mustAvoid", "mediaType", "actionRequirement",
  "minWidth", "youtubeQueries",
]);
const outcomeRebindProjection = (value = {}) => Object.fromEntries(outcomeRebindFields.map((key) => {
  const current = value[key];
  if (key === "fallbackTerminal" || key === "actionRequirement") return [key, current ?? null];
  if (key === "minWidth") return [key, current == null ? null : current];
  if (key === "excludedTierRationales" || key === "fallbackLadder" || key === "mustShow" || key === "mustAvoid" || key === "youtubeQueries")
    return [key, current == null ? [] : current];
  return [key, current ?? null];
}));
const candidateIdentityDigest = (items = {}) => crypto.createHash("sha256").update(JSON.stringify(
  Object.entries(items).sort(([a], [b]) => a.localeCompare(b)).map(([name, record]) => [name,
    (Array.isArray(record?.candidates) ? record.candidates : []).map((candidate) => ({
      id: candidate?.id || null,
      provider: candidate?.provider || null,
      providerId: candidate?.providerId || null,
      mediaType: candidate?.mediaType || null,
      recordUrl: candidate?.recordUrl || null,
      previewUrl: candidate?.previewUrl || null,
      downloadUrl: candidate?.downloadUrl || null,
      sourceSha256: candidate?.reviewEvidence?.sourceSha256 || null,
      mediaSha256: candidate?.reviewEvidence?.mediaSha256 || null,
      artifactSha256: candidate?.reviewEvidence?.artifactSha256 || null,
    })),
  ]),
)).digest("hex");

export function candidateOutcomeRebindPlan({episode, candidates, plan, expectedPlanSha256, maxRecords = 32} = {}) {
  if (!candidates || typeof candidates !== "object" || !candidates.items || typeof candidates.items !== "object")
    return {eligible: false, reason: "candidate sheet is malformed"};
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.items))
    return {eligible: false, reason: "media plan is malformed"};
  if (String(candidates.episode || "").toUpperCase() !== String(episode || plan.episode || "").toUpperCase())
    return {eligible: false, reason: "candidate sheet episode is not current"};
  if (String(plan.episode || "").toUpperCase() !== String(episode || "").toUpperCase())
    return {eligible: false, reason: "media plan episode is not current"};
  if (!/^[a-f0-9]{64}$/i.test(String(expectedPlanSha256 || "")) || candidates.planSha256 !== expectedPlanSha256)
    return {eligible: false, reason: "candidate sheet is not bound to the current media plan"};
  let recomputedCurrent;
  try { recomputedCurrent = computeBatchHash(candidates); } catch { return {eligible: false, reason: "candidate batch cannot be hashed"}; }
  if (candidates.batchHash !== recomputedCurrent)
    return {eligible: false, reason: "candidate batch hash is stale or tampered"};
  const planByName = new Map(plan.items.map((item) => [item?.name, item]));
  const mismatches = [], invalid = [];
  for (const [name, record] of Object.entries(candidates.items)) {
    const authored = planByName.get(name);
    if (!authored) { invalid.push(`${name}: missing from current plan`); continue; }
    const currentOutcome = String(record?.outcome || "selected");
    const authoredOutcome = String(authored?.outcome || "selected");
    if (currentOutcome === authoredOutcome) continue;
    if (currentOutcome !== "documented-miss" || authoredOutcome !== "selected") {
      invalid.push(`${name}: unsupported outcome transition ${currentOutcome}->${authoredOutcome}`);
      continue;
    }
    if (!isDeepStrictEqual(outcomeRebindProjection(record), outcomeRebindProjection(authored))) {
      invalid.push(`${name}: sourcing fields changed beyond outcome`);
      continue;
    }
    if (!Array.isArray(record.candidates) || record.candidates.length < minimumComparisons(authored)) {
      invalid.push(`${name}: candidate pool is below the comparative floor`);
      continue;
    }
    let key;
    try { key = JSON.parse(String(record.__sourcingKey || "")); } catch { key = null; }
    if (!key || typeof key !== "object") { invalid.push(`${name}: sourcing identity is missing`); continue; }
    mismatches.push(name);
  }
  if (invalid.length) return {eligible: false, reason: invalid[0], invalid};
  if (!mismatches.length) return {eligible: true, changed: false, reason: "no outcome mismatches", oldBatchHash: candidates.batchHash, newBatchHash: candidates.batchHash, names: []};
  if (mismatches.length > Math.max(1, Number(maxRecords || 32)))
    return {eligible: false, reason: `outcome mismatch count ${mismatches.length} exceeds bounded repair budget ${maxRecords}`};
  const next = JSON.parse(JSON.stringify(candidates));
  for (const name of mismatches) {
    const record = next.items[name], authored = planByName.get(name);
    record.outcome = authored.outcome;
    try {
      const key = JSON.parse(String(record.__sourcingKey || ""));
      key.outcome = authored.outcome;
      record.__sourcingKey = JSON.stringify(key);
    } catch { /* planner already rejected malformed keys above */ }
  }
  const oldBatchHash = candidates.batchHash;
  const newBatchHash = computeBatchHash(next);
  next.batchHash = newBatchHash;
  return {
    eligible: true,
    changed: true,
    oldBatchHash,
    newBatchHash,
    names: mismatches.sort(),
    candidateIdentitySha256: candidateIdentityDigest(candidates.items),
    reboundCandidateIdentitySha256: candidateIdentityDigest(next.items),
    candidates: next,
  };
}

// Apply the planner's one-shot, evidence-preserving projection.  This is
// supervisor-owned runtime reconciliation (not a hand edit): every downstream
// document is required to be current-bound to the old batch or already-bound to
// the new one, and the receipt makes the zero-provider-call operation auditable.
export function reconcileCandidateOutcomeBinding({root, episode, jobDir = null, maxRecords = 32, now = iso} = {}) {
  const review = path.join(root, "assets", "history", "_review");
  const candidatesFile = path.join(review, "candidates.json");
  const planFile = path.join(root, "build", "media_plan.json");
  const receiptFile = path.join(review, "candidate_outcome_rebind.json");
  if (!fs.existsSync(candidatesFile) || !fs.existsSync(planFile)) return {ok: false, error: "candidate or media plan evidence is missing"};
  let candidates, plan;
  try { candidates = readJson(candidatesFile); plan = readJson(planFile); } catch (error) { return {ok: false, error: `candidate/plan evidence is unreadable: ${error.message}`}; }
  const expectedPlanSha256 = sha(planFile);
  let priorReceipt = null;
  try { if (fs.existsSync(receiptFile)) priorReceipt = readJson(receiptFile); } catch { return {ok: false, error: "candidate outcome-rebind receipt is malformed"}; }
  if (priorReceipt?.status === "applied" && priorReceipt.newBatchHash === candidates.batchHash)
    return {ok: true, changed: false, alreadyApplied: true, newBatchHash: candidates.batchHash, names: priorReceipt.names || []};
  const planResult = candidateOutcomeRebindPlan({episode, candidates, plan, expectedPlanSha256, maxRecords});
  if (!planResult.eligible) return {ok: false, error: planResult.reason, invalid: planResult.invalid || []};
  if (!planResult.changed) return {ok: true, changed: false, newBatchHash: candidates.batchHash, names: []};
  const oldBatchHash = planResult.oldBatchHash, newBatchHash = planResult.newBatchHash;
  const downstreamFiles = [
    "shortlist.json", "shortlist_gaps.json", "selections.json", "frontier_expansion.json",
    "action_window_recovery.json", "typed_frontier_review.json", "typed_review_gap_recovery.json",
    "review_attestation.json",
  ].map((name) => path.join(review, name));
  if (jobDir) downstreamFiles.push(path.join(jobDir, "terminal-review-quality-attestation.json"));
  const downstream = [];
  for (const file of downstreamFiles) {
    if (!fs.existsSync(file)) continue;
    let doc;
    try { doc = readJson(file); } catch (error) { return {ok: false, error: `downstream evidence is unreadable: ${path.relative(root, file)}: ${error.message}`}; }
    if (doc.episode && String(doc.episode).toUpperCase() !== String(episode).toUpperCase()) return {ok: false, error: `downstream evidence is bound to another episode: ${path.relative(root, file)}`};
    const hashes = [doc.batchHash, doc.candidateBatchHash].filter(Boolean);
    if (hashes.some((hash) => hash !== oldBatchHash && hash !== newBatchHash)) return {ok: false, error: `downstream evidence has an unrelated candidate batch: ${path.relative(root, file)}`};
    downstream.push({file, doc});
  }
  const identitySha256 = planResult.candidateIdentitySha256;
  if (identitySha256 !== planResult.reboundCandidateIdentitySha256) return {ok: false, error: "candidate identity digest changed during outcome-only projection"};
  const sourceRightsSha256 = candidateBatchSemanticBinding(planResult.candidates).sourceRightsSha256;
  const receiptBase = {
    schemaVersion: 1, status: "applying", kind: "candidate-outcome-rebind", episode,
    oldBatchHash, newBatchHash, planSha256: expectedPlanSha256, names: planResult.names,
    providerQueries: 0, poolsReused: planResult.names.length, candidateIdentitySha256: identitySha256,
    reboundCandidateIdentitySha256: planResult.reboundCandidateIdentitySha256, sourceRightsSha256, startedAt: now(),
  };
  atomicJson(receiptFile, receiptBase);
  for (const {file, doc} of downstream) {
    const nextDoc = {...doc};
    if (nextDoc.batchHash === oldBatchHash) nextDoc.batchHash = newBatchHash;
    if (nextDoc.candidateBatchHash === oldBatchHash) nextDoc.candidateBatchHash = newBatchHash;
    if (path.basename(file) === "shortlist.json" && nextDoc.candidateIdentityBinding)
      nextDoc.candidateIdentityBinding = candidateBatchSemanticBinding(planResult.candidates);
    atomicJson(file, nextDoc);
  }
  // reviewEvidence is bound to the immutable batch, but its artifact/content
  // hashes and candidate IDs remain unchanged. Update only that binding.
  for (const record of Object.values(planResult.candidates.items || {})) {
    for (const candidate of Array.isArray(record?.candidates) ? record.candidates : []) {
      if (candidate.reviewEvidence?.batchHash === oldBatchHash) candidate.reviewEvidence = {...candidate.reviewEvidence, batchHash: newBatchHash};
      else if (candidate.reviewEvidence?.batchHash && candidate.reviewEvidence.batchHash !== newBatchHash)
        return {ok: false, error: `candidate review evidence has an unrelated batch binding: ${candidate.id}`};
    }
  }
  atomicJson(candidatesFile, planResult.candidates);
  // candidate_identity.json is S12's immutable evidence. The outcome receipt records that the
  // S15 batch-hash change preserved those source/rights fields; do not rewrite the S12 sidecar.
  const applied = {...receiptBase, status: "applied", appliedAt: now()};
  atomicJson(receiptFile, applied);
  return {ok: true, changed: true, oldBatchHash, newBatchHash, names: planResult.names, providerQueries: 0, poolsReused: planResult.names.length, receiptFile};
}
export const JOB_STATES = Object.freeze([
  "incoming",
  "claimed",
  "preparing",
  "running",
  "blocked-infrastructure",
  "repair-required",
  "completed",
  "failed-nonretryable",
]);

export function readPolicy(root, engineConfigRoot = root) {
  const configRoot = path.resolve(engineConfigRoot);
  const file = path.join(configRoot, "production", "SUPERVISOR_POLICY.json");
  if (!fs.existsSync(file))
    throw new Error("SUPERVISOR_POLICY.json is missing");
  const policy = json(file);
  if (
    policy.schemaVersion !== 1 ||
    !["claude-only", "codex-only", "claude+codex"].includes(
      policy.productionMode,
    )
  )
    throw new Error("SUPERVISOR_POLICY.json has no configured productionMode");
  validateCreativeAuthorPolicy(policy, configRoot);
  return policy;
}

export function validateCreativeAuthorPolicy(policy = {}, root = process.cwd()) {
  const route = policy.creativeAuthor;
  const schema = json(path.join(root, "build", "schemas", "creative_author_policy.schema.json"));
  const properties = schema?.properties || {};
  const allowed = new Set(Object.keys(properties));
  const required = schema?.required || [];
  if (schema?.additionalProperties !== false || schema?.title !== "Supervisor creative-author routing policy" || required.some(key => !allowed.has(key))) throw new Error("creative-author policy schema is missing or malformed");
  const unknown = Object.keys(route || {}).filter(key => !allowed.has(key));
  if (!route || route.schemaVersion !== 1 || route.adapter !== "llm-client" || route.implementationAdapter !== "llm-client" || route.failClosed !== true || route.cacheByInputHash !== true || !route.maxCallsPerEpisode || typeof route.maxCallsPerEpisode !== "object" || Array.isArray(route.maxCallsPerEpisode) || !Object.keys(route.maxCallsPerEpisode).length) {
    throw new Error("SUPERVISOR_POLICY.json creativeAuthor must use task-configured allowlisted llm-client routes, caching, and fail-closed behavior");
  }
  if (unknown.length || required.some(key => route[key] === undefined)) throw new Error(`creativeAuthor violates build/schemas/creative_author_policy.schema.json${unknown.length ? ` (unknown keys: ${unknown.join(", ")})` : " (required property missing)"}`);
  const llmRouting = json(path.join(root, policy.costPolicy || "build/config/llm_routing.json"));
  for (const [task, ceiling] of Object.entries(route.maxCallsPerEpisode)) {
    if (!/^[a-z0-9-]+$/.test(task) || !Number.isInteger(ceiling) || ceiling < 1 || ceiling > 100) throw new Error(`SUPERVISOR_POLICY.json creativeAuthor has an invalid call ceiling for ${task}`);
    const taskRoute = llmRouting.tasks?.[task];
    if (!taskRoute || !isCreativeAuthorRouteAllowed(llmRouting, taskRoute)) throw new Error(`creativeAuthor task ${task} must resolve to a configured allowlisted creative route`);
    if (!Number.isInteger(Number(taskRoute.maxTokens)) || Number(taskRoute.maxTokens) < 1) throw new Error(`creativeAuthor task ${task} has no valid output-token ceiling`);
  }
  return true;
}
export function validateManifest(root, jobDir) {
  const file = path.join(jobDir, "job.json");
  if (!fs.existsSync(file)) throw new Error("job.json is required");
  const job = json(file);
  if (!/^[a-z0-9][a-z0-9_-]{2,80}$/i.test(job.jobId || ""))
    throw new Error("jobId must be a stable filesystem-safe identifier");
  if (!job.inputs || typeof job.inputs !== "object")
    throw new Error("inputs is required");
  for (const key of ["audio", "script"]) {
    const rel = job.inputs[key];
    if (
      typeof rel !== "string" ||
      !rel ||
      path.isAbsolute(rel) ||
      rel.includes("..")
    )
      throw new Error(`inputs.${key} must be a relative file inside the job`);
    const input = path.join(jobDir, rel);
    if (!fs.existsSync(input) || !fs.statSync(input).isFile())
      throw new Error(`inputs.${key} is missing: ${rel}`);
  }
  if (job.inputs.sot !== undefined) {
    const rel = job.inputs.sot;
    if (typeof rel !== "string" || !rel || path.isAbsolute(rel) || path.win32.isAbsolute(rel) || rel.includes("..") || rel.includes("\0"))
      throw new Error("inputs.sot must be a relative file inside the job");
    const input = path.join(jobDir, rel);
    if (!fs.existsSync(input) || !fs.statSync(input).isFile()) throw new Error(`inputs.sot is missing: ${rel}`);
  }
  if(job.inputs.transcript!==undefined){const relative=job.inputs.transcript;if(typeof relative!=="string"||!relative||path.isAbsolute(relative)||path.win32.isAbsolute(relative)||relative.includes("..")||relative.includes("\0"))throw new Error("inputs.transcript must be a relative file inside the job");const transcript=path.resolve(jobDir,relative);if(!transcript.startsWith(`${path.resolve(jobDir)}${path.sep}`)||!fs.existsSync(transcript)||!fs.statSync(transcript).isFile())throw new Error(`inputs.transcript is missing: ${relative}`);}
  for(const key of ["structure","transcript"]) if(job.inputs[key]!==undefined){const rel=job.inputs[key];if(typeof rel!=="string"||!rel||path.isAbsolute(rel)||path.win32.isAbsolute(rel)||rel.includes("..")||rel.includes("\0"))throw new Error(`inputs.${key} must be a relative file inside the job`);const input=path.resolve(jobDir,rel);if(!input.startsWith(`${path.resolve(jobDir)}${path.sep}`)||!fs.existsSync(input)||!fs.statSync(input).isFile())throw new Error(`inputs.${key} is missing: ${rel}`);}
  if (job.episode && !/^EP\d{3,}$/i.test(job.episode))
    throw new Error("episode must match EP### when supplied");
  if (job.pipelineId !== undefined && job.pipelineId !== "p00-p13-v1") throw new Error("job pipelineId is unsupported");
  for (const field of ["retainedBoundaryPath", "migrationReceiptPath"]) {
    if (job[field] !== undefined && (typeof job[field] !== "string" || !job[field] || path.isAbsolute(job[field]) || path.win32.isAbsolute(job[field]) || job[field].split(/[\\/]/).some(part => !part || part === "." || part === "..")))
      throw new Error(`job ${field} must be a safe project-relative path`);
  }
  const migrationEvents = job.state?.pipelineMigrationEvents;
  if (migrationEvents !== undefined) {
    if (!Array.isArray(migrationEvents)) throw new Error("pipelineMigrationEvents must be an array");
    const ids = new Set();
    for (const event of migrationEvents) {
      if (event?.pipelineId !== "p00-p13-v1" || event.episodeId !== String(job.episode || "").toUpperCase() || !/^pipeline-migration-[a-f0-9]{64}$/.test(event.eventId || "") || ids.has(event.eventId))
        throw new Error("job pipeline migration event is malformed or duplicated");
      ids.add(event.eventId);
    }
  }
  return job;
}
export function isProtectedPath(relative) {
  const p = norm(relative);
  return (
    p === "package.json" ||
    p === "package-lock.json" ||
    p === "build/stage_journal.json" ||
    p === "build/STAGE_STATUS.md" ||
    p.startsWith("build/tools/") ||
    p.startsWith("build/config/") ||
    p.startsWith("build/runtime/") ||
    p.startsWith("production/") ||
    ["AGENTS.md", "CLAUDE.md", "PRODUCTION_MASTER.md"].includes(p)
  );
}
const snapshotHashCache=new Map(), snapshotNestedRepositories=new Map();
const statSignature=stat=>[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].map(String).join(":");
function stableSnapshotDigest(file,cacheKey) {
  for(let attempt=0;attempt<3;attempt++) {
    const before=fs.statSync(file,{bigint:true}),signature=statSignature(before),cached=snapshotHashCache.get(cacheKey);
    if(cached?.signature===signature)return cached.digest;
    const digest=sha(file),afterSignature=statSignature(fs.statSync(file,{bigint:true}));
    if(signature===afterSignature){snapshotHashCache.set(cacheKey,{signature,digest});return digest;}
  }
  throw new Error(`workspace file changed continuously during reasoning snapshot: ${file}`);
}
// Snapshot every mutable control-plane directory too. Heartbeats happen before the "before"
// snapshot, so synchronous supervisor writes cannot be mistaken for a reasoning mutation.
export function snapshotFiles(root) {
  const out = new Map(),
    skipNames = new Set([".git", "node_modules"]),
    skipRoots = new Set([".npm-cache"]),
    rootKey=path.resolve(root),
    knownNested=snapshotNestedRepositories.get(rootKey) || new Set(),
    firstSnapshot=!snapshotNestedRepositories.has(rootKey),
    seenCacheKeys=new Set();
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name),
        rel = norm(path.relative(root, full));
      if (skipNames.has(ent.name) || skipRoots.has(rel)) continue;
      if (ent.isDirectory()) {
        // A pre-existing nested Git worktree is a separate ownership boundary, not part of this
        // project's reasoning mutation scope. Remember only repositories observed in the first
        // baseline: a worker-created directory containing `.git` is still traversed and detected.
        if (knownNested.has(rel)) continue;
        if (firstSnapshot && fs.existsSync(path.join(full,".git"))) { knownNested.add(rel); continue; }
        walk(full);
      }
      else if (ent.isFile()) {
        const cacheKey=`${rootKey}\0${rel}`,digest=stableSnapshotDigest(full,cacheKey);
        seenCacheKeys.add(cacheKey);out.set(rel,digest);
      }
    }
  };
  walk(root);
  snapshotNestedRepositories.set(rootKey,knownNested);
  for(const cacheKey of snapshotHashCache.keys())if(cacheKey.startsWith(`${rootKey}\0`)&&!seenCacheKeys.has(cacheKey))snapshotHashCache.delete(cacheKey);
  return out;
}
export function changedFiles(before, after) {
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((p) => before.get(p) !== after.get(p))
    .sort();
}
const STAGE_JOURNAL = "build/stage_journal.json", STAGE_STATUS = "build/STAGE_STATUS.md";
const validStageRunId = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
const hasOwn = (value,key) => Object.prototype.hasOwnProperty.call(value || {},key);
const PARENT_STAGE_RUN_KEYS = new Set(["runId","stage","status","agent","episode","pid","parentRunId","startedAt","updatedAt","next","command","details","note"]);
function validParentStageRun(run,runId) {
  return run?.runId === runId && validStageRunId(runId) && ["started","running"].includes(run.status) &&
    Object.keys(run).every(key=>PARENT_STAGE_RUN_KEYS.has(key)) &&
    typeof run.stage === "string" && run.stage.length > 1 && typeof run.agent === "string" && run.agent.length > 0 &&
    (run.episode == null || /^EP\d{3}$/i.test(run.episode)) && Number.isInteger(run.pid) && run.pid > 0 &&
    (run.parentRunId == null || validStageRunId(run.parentRunId)) && Number.isFinite(Date.parse(run.startedAt || "")) &&
    timestampAdvances(run.startedAt,run.updatedAt) && typeof run.next === "string" && Array.isArray(run.command) &&
    run.command.every(value=>typeof value === "string") && run.details && typeof run.details === "object" && !Array.isArray(run.details) &&
    (!hasOwn(run,"note") || typeof run.note === "string");
}
function journalTransientPaths(root) {
  const build=path.join(root,"build");
  try { return fs.readdirSync(build).filter(name => name === "stage_journal.json.lock" || /^stage_journal\.json\.\d+\.tmp$/.test(name) || /^STAGE_STATUS\.md\.\d+\.tmp$/.test(name)); }
  catch { return []; }
}
function stageStatusMatches(journal,status,runId) {
  const active=journal?.active?.[runId];
  if (journal?.schemaVersion !== 1 || !journal.active || typeof journal.active !== "object" || Array.isArray(journal.active) || !Array.isArray(journal.history) || !Number.isFinite(Date.parse(journal.updatedAt || "")) || !validParentStageRun(active,runId)) return false;
  const rendered=renderStageStatus(journal,{nowMs:Date.parse(journal.updatedAt),isRunAlive:pid => pid === active.pid});
  return status === rendered;
}
export function controlPlaneObservation(root,runId) {
  if (!validStageRunId(runId)) return null;
  const journalFile=path.join(root,STAGE_JOURNAL), statusFile=path.join(root,STAGE_STATUS);
  for(let attempt=0;attempt<40;attempt++) {
    if (journalTransientPaths(root).length) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25); continue; }
    if (!fs.existsSync(journalFile) || !fs.existsSync(statusFile)) return null;
    try {
      const journalRaw=fs.readFileSync(journalFile,"utf8"), status=fs.readFileSync(statusFile,"utf8");
      if (journalTransientPaths(root).length) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25); continue; }
      if (journalRaw !== fs.readFileSync(journalFile,"utf8") || status !== fs.readFileSync(statusFile,"utf8")) continue;
      const journal=JSON.parse(journalRaw);
      if (!stageStatusMatches(journal,status,runId)) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25); continue; }
      return {journal,status,journalSha:crypto.createHash("sha256").update(journalRaw).digest("hex"),statusSha:crypto.createHash("sha256").update(status).digest("hex")};
    } catch { return null; }
  }
  return null;
}
function timestampAdvances(before,after) {
  const oldTime=Date.parse(before || ""), newTime=Date.parse(after || "");
  return Number.isFinite(oldTime) && Number.isFinite(newTime) && newTime >= oldTime;
}
export function verifiedCurrentStageHeartbeat({root=process.cwd(),runId,before,after}={}) {
  if (!validStageRunId(runId) || !before?.journal || !after?.journal || typeof before.status !== "string" || typeof after.status !== "string") return false;
  const prior=before.journal, next=after.journal, priorRun=prior.active?.[runId], nextRun=next.active?.[runId];
  if (!validParentStageRun(priorRun,runId) || !validParentStageRun(nextRun,runId) || !timestampAdvances(prior.updatedAt,next.updatedAt)) return false;
  if (!stageStatusMatches(prior,before.status,runId) || !stageStatusMatches(next,after.status,runId)) return false;
  if (!Array.isArray(prior.history) || !isDeepStrictEqual(prior.history,next.history) || Date.parse(nextRun.updatedAt) <= Date.parse(priorRun.updatedAt) || nextRun.status !== "running") return false;
  if (hasOwn(nextRun,"note") && typeof nextRun.note !== "string") return false;
  if (!hasOwn(nextRun,"note") && hasOwn(priorRun,"note")) return false;
  if (hasOwn(nextRun,"note") && !hasOwn(priorRun,"note") && !nextRun.note) return false;
  const current={...priorRun,status:"running",updatedAt:nextRun.updatedAt};
  if (hasOwn(nextRun,"note")) current.note=nextRun.note;
  if (!isDeepStrictEqual(nextRun,current)) return false;
  const expected={...prior,updatedAt:next.updatedAt,active:{...prior.active,[runId]:current},history:prior.history};
  if (!isDeepStrictEqual(next,expected)) return false;
  return true;
}
export function snapshotReasoningFiles(root,runId,observation,existing=snapshotFiles(root)) {
  const out=new Map(existing);
  const run=observation?.journal?.active?.[runId];
  if (!validStageRunId(runId) || !run || run.runId !== runId) return out;
  for(const file of [STAGE_JOURNAL,STAGE_STATUS,"build/stage_journal.json.lock",`build/stage_journal.json.${run.pid}.tmp`,`build/STAGE_STATUS.md.${run.pid}.tmp`]) out.delete(file);
  // Journal lock-hold telemetry (W161) is written by the same heartbeat path as the journal itself.
  for(const file of [...out.keys()]) if(String(file).startsWith("build/runtime/stage_journal/")) out.delete(file);
  return out;
}
export function removeVerifiedCurrentStageHeartbeat({root=process.cwd(),runId,before,after,changed=[]}={}) {
  const effective=new Set(changed.map(norm));
  if (before?.journalSha !== after?.journalSha) effective.add(STAGE_JOURNAL);
  if (before?.statusSha !== after?.statusSha) effective.add(STAGE_STATUS);
  const controlChanged=[STAGE_JOURNAL,STAGE_STATUS].filter(file=>effective.has(file));
  if (controlChanged.length === 2 && verifiedCurrentStageHeartbeat({root,runId,before,after})) {
    effective.delete(STAGE_JOURNAL); effective.delete(STAGE_STATUS);
  }
  return [...effective].sort();
}
export function reasoningSidecarPaths(task, root = process.cwd()) {
  const runDir = path.join(task.jobDir, "reasoning-runs");
  return ["task", "result"].map(kind => norm(path.relative(root, path.join(runDir, `${task.runId}.${kind}.json`))));
}
export function validateReasoningSidecars({root = process.cwd(), task, result, changedFiles: changed = []} = {}) {
  const paths = reasoningSidecarPaths(task, root), changedSet = new Set(changed.map(norm));
  const hasTaskFile = Object.prototype.hasOwnProperty.call(result || {}, "taskFile") && result.taskFile != null;
  const hasResultFile = Object.prototype.hasOwnProperty.call(result || {}, "resultFile") && result.resultFile != null;
  // Fake/injected adapters are allowed to omit both sidecars.  Once either is
  // declared, provenance is all-or-nothing and the declarations are literal.
  if (!hasTaskFile && !hasResultFile) return {ok: true, paths: []};
  if (!hasTaskFile || !hasResultFile || result.taskFile !== paths[0] || result.resultFile !== paths[1])
    return {ok: false, paths: []};
  const files = paths.map(p => path.join(root, p));
  try {
    const taskSidecar = json(files[0]), resultSidecar = json(files[1]);
    if (JSON.stringify(taskSidecar) !== JSON.stringify(task) || JSON.stringify(resultSidecar) !== JSON.stringify(result))
      return {ok: false, paths: []};
  } catch { return {ok: false, paths: []}; }
  return {ok: true, paths: paths.filter(p => changedSet.has(p))};
}
export function taskFor(step, stage, job, jobDir, model, root = process.cwd()) {
  const artifacts = [...new Set([
    ...(step.artifacts || []),
    ...(step.artifact ? [step.artifact] : []),
  ].map((x) => String(x).replaceAll("EP###", job.episode)))];
  const reviewer = /independent-review/.test(step.kind || "");
  const independentReview = reviewer || /triage|research|candidate|qa|semantic/i.test(`${step.id} ${step.kind || ""}`);
  return {
    runId: `reasoning-${crypto.randomUUID()}`,
    kind: reviewer ? "independent-reviewer" : "producer",
    episode: job.episode,
    jobId: job.jobId,
    stage: stage.id,
    workflowStep: step.id,
    purpose: step.id,
    allowedArtifacts: artifacts,
    webSearch: step.webSearch,
    artifactContract: {
      schemaRequired: true,
      paths: artifacts,
      instruction: typeof step.instruction === "string" ? step.instruction : null,
      authoritativeInputs: resolveWorkflowInputs(root, step.inputs || [], job.episode),
      constraints: Array.isArray(step.constraints) ? step.constraints : [],
      role: reviewer ? "independent reviewer" : "producer",
      noFabrication:
        "Do not invent sources, URLs, authors, dates, citations, media observations, or provenance. Refuse when authoritative evidence is absent.",
    },
    // A deterministic validator may reject an otherwise in-scope authored package.
    // Preserve the exact feedback for a bounded repair writer; it never gains
    // authority to alter the validator, source, or control-plane files.
    repairContext: step.repairFailure
      ? {
          validator: step.repairFailure.validator || null,
          error: step.repairFailure.error || "deterministic validation failed",
          instruction:
            "Repair only the declared episode artifacts to satisfy the deterministic validator. Preserve claims unless authoritative evidence supports them. Do not change validators, source, runtime control files, or any undeclared artifact.",
        }
      : null,
    jobDir,
    model,
    creativeAuthorTask: step.creativeAuthorTask || null,
    optionalInputs: (step.optionalInputs || []).map(x => String(x).replaceAll("EP###", job.episode)),
    creativeCallBudget: model?.creativeTask ? { taskName: model.taskName, maxCalls: model.maxCalls } : null,
    workerOrchestration: {
      deterministicFirst: true,
      reviewWorkspace: reviewer ? "isolated-packet" : "declared-artifacts-only",
      safeToParallelize: independentReview && !/lock|apply|merge|concat|final|advance|recovery/i.test(`${step.id} ${step.kind || ""}`),
      canonicalReducer: independentReview ? "supervisor" : null,
      canonicalWriter: "codex-subscription-luna",
      specialistBoundary: "isolated-worktree-only",
      escalation: reviewer ? ["cheap-independent-families", "stronger-cheap", "gpt-6-luna"] : ["authority-approved-gpt-6-luna"],
    },
    restrictions: [
      "Never commit.",
      "Never reapprove gates.",
      "Never set PRODUCTION_AGENT=user.",
      "Never edit control-plane source or policy.",
      "Never run reset or destructive maintenance.",
      "Do not run npm/package/stage routes.",
      reviewer
        ? "Inspect the actual hash-bound media files supplied in inputEvidence; metadata-only approval is forbidden. Independently evaluate evidence; never simply approve a producer."
        : "",
    ].filter(Boolean),
  };
}
export function resolveReasoningModel(root, policy) {
  const routing = json(
    path.join(root, policy.costPolicy || "build/config/llm_routing.json"),
  );
  const ceiling =
      routing.ceilings?.productionCeiling ||
      routing.ceilings?.production ||
      "cheap",
    reasoning = policy.reasoning || {};
  if (
    policy.allowHeavyEscalation === true ||
    reasoning.allowHeavyEscalation === true
  )
    throw new Error("heavy escalation is unsupported in Phase 3.4");
  if (reasoning.tier !== "cheap" || /terra|heavy|xhigh/i.test(String(reasoning.codexModel || "")))
    throw new Error(
      "normal autopilot reasoning may not select an above-ceiling model",
    );
  if (policy.reasoningAdapter === "opencode-go") throw new Error("legacy OpenCode reasoning adapter is disabled; use the Codex subscription adapter");
  if (typeof reasoning.codexModel !== "string" || !reasoning.codexModel.trim()) throw new Error("explicit cheap-tier Codex CLI model identifier is required");
  return {
    adapter: policy.reasoningAdapter || "codex-subscription",
    model: reasoning.codexModel,
    tier: "cheap",
    ceiling,
    escalated: false,
  };
}

export function resolveCreativeAuthorModel(root, policy, step) {
  validateCreativeAuthorPolicy(policy, root);
  const taskName = String(step?.creativeAuthorTask || "").trim();
  if (!taskName) throw new Error("creative author route requires an explicit creativeAuthorTask");
  const ceiling = policy.creativeAuthor.maxCallsPerEpisode[taskName];
  if (!Number.isInteger(ceiling) || ceiling < 1) throw new Error(`creative author task ${taskName} has no configured call ceiling`);
  const routing = json(path.join(root, policy.costPolicy || "build/config/llm_routing.json"));
  const taskRoute = routing.tasks?.[taskName];
  if (!taskRoute || !isCreativeAuthorRouteAllowed(routing, taskRoute)) {
    throw new Error(`creative author route ${taskName} is missing or outside the configured creative-route allowlist`);
  }
  if (!Number.isInteger(Number(taskRoute.maxTokens)) || Number(taskRoute.maxTokens) < 1) throw new Error(`creative author task ${taskName} has no valid output-token ceiling`);
  return {
    adapter: policy.creativeAuthor.adapter,
    provider: taskRoute.provider,
    model: taskRoute.model,
    tier: "creative",
    creativeTask: true,
    taskName,
    maxCalls: ceiling,
    budgetTasks: [taskName],
    maxOutputTokens: Number(taskRoute.maxTokens),
    escalated: false,
  };
}

export function validateArtifactProposal({root,task,result}) {
  const proposal=result?.proposal;
  if (!proposal || proposal.runId!==task.runId || proposal.episode!==task.episode || proposal.stage!==task.stage || proposal.workflowStep!==task.workflowStep) return {ok:false,classification:"engine-defect",defectReason:"proposal-lock-mismatch",error:"structured artifact proposal identity mismatch"};
  if (!Array.isArray(proposal.artifacts) || !proposal.artifacts.length) return {ok:false,error:"structured artifact proposal has no artifacts"};
  const allowed=new Set(task.allowedArtifacts.map(norm)), seen=new Set();
  for (const artifact of proposal.artifacts) {
    const p=norm(artifact?.path);
    if (!p || path.isAbsolute(p) || p.split("/").includes("..") || p!==p.replace(/^\.\//,"")) return {ok:false,error:"structured artifact proposal contains an unsafe path"};
    if (!allowed.has(p) || seen.has(p) || typeof artifact.content!=="string") return {ok:false,error:"structured artifact proposal contains undeclared or malformed artifact"};
    seen.add(p);
    const evidence=task.inputEvidence||[];
    if (proposal.inputEvidence && !isDeepStrictEqual(proposal.inputEvidence,evidence)) return {ok:false,error:"structured artifact proposal input evidence mismatch"};
  }
  if (seen.size!==allowed.size) return {ok:false,error:"structured artifact proposal does not cover the declared artifact set"};
  for (const evidence of task.inputEvidence||[]) {
    const file=path.join(root,norm(evidence.path));
    if (!evidence.path || path.isAbsolute(norm(evidence.path)) || norm(evidence.path).split("/").includes("..") || !fs.existsSync(file) || sha(file)!==evidence.sha256) return {ok:false,classification:"engine-defect",defectReason:"stale-reuse-input-after-dispatch",error:"structured artifact proposal authoritative input is stale or missing"};
  }
  for (const artifact of proposal.artifacts) atomicText(path.join(root,artifact.path),artifact.content);
  return {ok:true};
}
function atomicText(file,value) { fs.mkdirSync(path.dirname(file),{recursive:true}); const tmp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(tmp,value); renameWithRetry(tmp,file,{removeSourceOnFailure:true}); }
// Generic package exit codes have no canonical provider-retry evidence path. Stage-runner
// failures record an exit/error but no provider-specific authority, so they fail closed.
const PROCESS_CRASH_SIGNALS = new Set(["SIGABRT", "SIGBUS", "SIGFPE", "SIGILL", "SIGSEGV"]);
const PROCESS_CRASH_CODES = new Set([132, 134, 135, 136, 139, 3221225477, 3221225501, 3221225725, 3221226505, -1073741819, -1073741795, -1073741571, -1073740791]);
const RESOLVED_EXPECTATION_SOURCE_KINDS = new Set(["resolver", "config", "execution-map", "package-json", "adaptive-contract"]);

export function gateFailureDiagnostic({stage, result, root=process.cwd()}={}) {
  const reported = result?.gateExpectation && typeof result.gateExpectation === "object" ? result.gateExpectation : null;
  const source = reported?.source && typeof reported.source === "object"
    ? redactPersistedSecrets(reported.source, {root})
    : {kind:"unreported", path:null};
  const expectedValue = reported && Object.hasOwn(reported, "value") ? redactPersistedSecrets(reported.value, {root}) : null;
  const encodedExpected = JSON.stringify(expectedValue);
  return {
    gateId: String(result?.gateId || result?.workflowStep || stage?.id || "unknown-gate").slice(0, 160),
    expected: {value: encodedExpected?.length > 1000 ? "[TRUNCATED]" : expectedValue, source},
    observed: redactSecretText(result?.observed ?? result?.error ?? result?.message ?? "gate failed without an observed value", {root}).slice(0, 2000),
    classification: RESOLVED_EXPECTATION_SOURCE_KINDS.has(source.kind)
      ? "gate-expectation-reported" : "false-blocker-suspect",
    autoPass: false,
  };
}

export function classifyPackageFailure(result, step) {
  if (result?.status === 0 || result?.ok === true) return null;
  if (result?.status === null && result?.error) return "engine-not-ready";
  // A deliberately stopped or externally interrupted idempotent package must remain
  // resumable. Windows commonly surfaces Ctrl+C/Stop-Process as unsigned 0xFFFFFFFF
  // (4294967295) with no signal field; terminalizing that transport fact strands
  // otherwise valid checkpoints.
  const interrupted = result?.signal === "SIGINT" || result?.signal === "SIGTERM" ||
    Number(result?.status) === 4294967295 || Number(result?.status) === -1073741510;
  if (interrupted) return "interrupted";
  if (PROCESS_CRASH_SIGNALS.has(String(result?.signal || "")) || PROCESS_CRASH_CODES.has(Number(result?.status))) return "tool-crash";
  if (result?.status === 74 && step?.packageScript === "media:review:llm") return "quota-blocked";
  if (result?.status === 76 && step?.packageScript === "media:review:llm") return "transmission-authorization-required";
  if (result?.status === 77 && step?.packageScript === "history:candidates") return "provider-preflight-stale";
  if (result?.status === 13 && step?.packageScript === "history:candidates") return "s12-harvest-unsettled";
  if (result?.status === 78) return "disk_budget_insufficient";
  if (result?.status === 75 && (step?.packageScript === "media:review:llm" || step?.packageScript === "history:candidates" || step?.packageScript === "preflight" || step?.kind === "provider-preflight")) return "provider-retryable";
  if (step?.kind === "startup-mode") return "engine-not-ready";
  if (step?.kind === "provider-preflight") return "provider-retryable";
  let typedClassification = result?.failureClassification || String(result?.stdout || result?.stderr || "").match(/(?:^|\r?\n)FAILURE_CLASSIFICATION=([a-z0-9_-]+)(?:\r?\n|$)/i)?.[1];
  if (!typedClassification && step?.kind === "deterministic-review-verifier" && typeof result?.classification === "string") {
    try {
      const typed = resolveFailureClassification(result.classification);
      if (["policy-rights", "creative-quality"].includes(typed.class)) typedClassification = result.classification;
    } catch { /* an unlisted process claim is not canonical verifier evidence */ }
  }
  if (typeof typedClassification === "string" && /^[a-z0-9_-]+$/i.test(typedClassification)) return typedClassification;
  if (step?.kind === "deterministic-validator") return "episode-repairable";
  if (/(validator|verifier|deterministic-review-verifier)/i.test(String(step?.kind || ""))) return "nonretryable";
  return "nonretryable";
}

// Package scripts are always launched through the npm CLI JavaScript entry point.  On
// Windows, npm.cmd is a CMD shim and is not a native child-process executable.
export function createNpmPackageLauncher({
  root,
  spawn = spawnSync,
  npmExecPath = process.env.npm_execpath,
  nodePath = process.execPath,
  env = process.env,
  stdio = "inherit",
} = {}) {
  const unavailable = (script) => ({
    status: null,
    signal: null,
    error: {
      code: "NPM_EXECPATH_UNAVAILABLE",
      message:
        "npm_execpath is required for the shell-free npm package launcher",
    },
    packageScript: script,
  });
  return {
  run({ packageScript, argv = [], env: extraEnv = {} }) {
      if (typeof npmExecPath !== "string" || !npmExecPath)
        return unavailable(packageScript);
      const result = spawn(
        nodePath,
        [npmExecPath, "run", packageScript, "--", ...argv.map(String)],
        { cwd: root, stdio, env: { ...env, ...extraEnv }, shell: false, windowsHide: true },
      );
      return { ...result, packageScript };
    },
  };
}
function providerDeferEvidence(root, packageScript, expectedInvocationId) {
  if (!root || !["preflight", "providers", "media:preflight", "media:preflight:s08", "media:preflight:s12-refresh", "media:preflight:s14-refresh"].includes(packageScript)) return null;
  if (!/^[a-f0-9-]{36}$/i.test(String(expectedInvocationId || ""))) return null;
  const file = path.join(root, "build", packageScript === "preflight" ? "preflight_result.json" : "media_preflight_result.json");
  try {
    const value = json(file), eligibleAt = Date.parse(value?.nextEligibleAt || "");
    if (value?.status !== "DEFERRED" || value?.classification !== "provider-retryable" || value?.invocationId !== expectedInvocationId || !Number.isFinite(eligibleAt)) return null;
    const deferClasses = Array.isArray(value.deferClasses) ? value.deferClasses : [value.deferClass];
    if (!deferClasses.length || deferClasses.some(item => !["rate-limit", "quota", "transport"].includes(item)) || (value.deferClass === "mixed-provider" && deferClasses.length < 2) || (value.deferClass && value.deferClass !== "mixed-provider" && (deferClasses.length !== 1 || deferClasses[0] !== value.deferClass))) return null;
    return {provider: value.provider || null, deferClass: value.deferClass || deferClasses[0], deferClasses: [...new Set(deferClasses)], nextEligibleAt: new Date(eligibleAt).toISOString(), reason: String(value.reason || "provider preflight deferred").slice(0, 500)};
  } catch { return null; }
}

function candidatePreflightFailureEvidence(root, packageScript, invocationId) {
  if (!root || packageScript !== "history:candidates" || !/^[a-f0-9-]{36}$/i.test(String(invocationId || ""))) return null;
  try {
    const file = path.join(root, "build", "runtime", "media_preflight_failures", `${invocationId}.json`), value = json(file);
    if (value?.schemaVersion !== 1 || value.invocationId !== invocationId || !["provider-preflight-stale", "provider-retryable"].includes(value.classification) ||
        !/^[a-f0-9]{64}$/i.test(String(value.fingerprint || "")) || !Array.isArray(value.bindings) || value.bindings.some(binding => typeof binding !== "string" || !/^[A-Za-z0-9_-]+$/.test(binding))) return null;
    return {classification: value.classification, fingerprint: value.fingerprint, bindings: [...new Set(value.bindings)]};
  } catch { return null; }
}

export function packageFailure(result, packageScript, step, {root = null, invocationId = null} = {}) {
  const preflightFailure = candidatePreflightFailureEvidence(root, packageScript, invocationId),
    classification = preflightFailure?.classification || classifyPackageFailure(result, step);
  if (!classification) return null;
  const error = result?.error;
  const code = error?.code ? ` [${error.code}]` : "";
  const detail = error?.message || `exit ${result?.status}`,
    preflightDetail = preflightFailure ? `; preflight bindings failed: ${preflightFailure.bindings.join(", ")}; fingerprint: ${preflightFailure.fingerprint}` : "";
  const providerDefer = classification === "provider-retryable" && result?.status === 75 ? providerDeferEvidence(root, packageScript, invocationId) : null;
  return {
    classification,
    error: `${packageScript}${result?.status === null && error ? " launch failed" : " exit"}${code}: ${detail}${preflightDetail}`,
    ...(preflightFailure ? {preflightFingerprint: preflightFailure.fingerprint, preflightBindings: preflightFailure.bindings} : {}),
    // Exit 75 is the canonical provider-deferred result for media review. Preserve the
    // distinction through the package boundary so the supervisor can wait without consuming
    // the finite engineering retry budget.
    providerDeferred: classification === "provider-retryable" && result?.status === 75 && (packageScript === "media:review:llm" || Boolean(providerDefer)),
    ...(providerDefer || {}),
    quotaBlocked: classification === "quota-blocked" && result?.status === 74,
    transmissionAuthorizationRequired: classification === "transmission-authorization-required" && result?.status === 76,
    exitCode: result?.status ?? null,
    launcher: error
      ? {
          code: error.code || null,
          errno: error.errno ?? null,
          syscall: error.syscall || null,
          message: error.message || null,
          packageScript,
        }
      : null,
  };
}

export function startupFailureDisposition(start, startupEvidence, nowMs = Date.now()) {
  const eligibleAt = Date.parse(start?.nextEligibleAt || "");
  const deferred = start?.classification === "provider-retryable" && start?.providerDeferred === true && Number.isFinite(eligibleAt) && eligibleAt > nowMs;
  if (deferred) {
    const deferClasses = Array.isArray(start.deferClasses) ? [...new Set(start.deferClasses)] : [];
    if (deferClasses.some(value => !["rate-limit", "quota", "transport"].includes(value)) || (start.deferClass === "mixed-provider" && deferClasses.length < 2)) throw new Error("startup provider defer class is malformed");
    const deferClass = start.deferClass === "mixed-provider" ? "mixed-provider" : (start.deferClass || deferClasses[0] || "rate-limit");
    if (!new Set(["rate-limit", "quota", "transport", ...(deferClasses.length > 1 ? ["mixed-provider"] : [])]).has(deferClass)) throw new Error("startup provider defer class is malformed");
    return {
      status: "deferred-rate-limit",
      patch: {
        status: "claimed",
        failure: null,
        startupFailure: null,
        deferredWorker: {
          status: "deferred-rate-limit",
          nextEligibleAt: new Date(eligibleAt).toISOString(),
          provider: start.provider || null,
          deferClass,
          ...(deferClasses.length ? {deferClasses} : {}),
          reason: start.reason || start.error || "provider startup preflight deferred",
          recordedAt: new Date(nowMs).toISOString(),
        },
      },
    };
  }
  const classification = start?.classification || "engine-not-ready";
  return {
    status: statusForFailure(classification),
    patch: {
      status: statusForFailure(classification),
      failure: {classification, message: start?.error || "startup failed", launcher: start?.launcher || null},
      startupFailure: {fingerprint: start?.fingerprint || startupEvidence?.fingerprint || null, evidence: start?.evidence || startupEvidence?.evidence || null, classification, recordedAt: new Date(nowMs).toISOString()},
      deferredWorker: null,
    },
  };
}
const INFRASTRUCTURE_FAILURE_CLASSIFICATIONS = new Set([
  "engine-not-ready",
  "credential-blocked",
  "quota-blocked",
  "transmission-authorization-required",
  "budget-blocked",
  "disk_budget_insufficient",
  "blocked-recovery-evidence",
  "maintenance-required",
]);

export function statusForFailure(classification) {
  if (classification === "interrupted") return "claimed";
  if (INFRASTRUCTURE_FAILURE_CLASSIFICATIONS.has(classification)) return "blocked-infrastructure";
  if (classification === "episode-repairable") return "repair-required";
  return "failed-nonretryable";
}

function isLegacyStartupInfrastructureFailure(job) {
  const state = job?.state || {};
  const failure = state.failure || job?.failure || {};
  return state.status === "failed-nonretryable" &&
    state.startupComplete !== true &&
    !!state.startupFailure &&
    !failure.stage &&
    INFRASTRUCTURE_FAILURE_CLASSIFICATIONS.has(failure.classification);
}

// Resolve the terminal-recovery authority without confusing an AUTO-tier self-repin with a new
// protected engine approval. A normal user approval and an explicitly delegated build approval
// are both real protected identities; AUTO still cannot become a protected approval.
function committedAutoCaptureProof(root, manifest, head, gate) {
  // A protected re-pin can race an AUTO commit: the user/delegated pin records the
  // already-edited AUTO hash, then the producer commit lands immediately afterwards.
  // In that narrow case there is no later self-repin entry, although the current clean
  // HEAD is still exactly the hash-pinned AUTO content. Prove only that shape; never infer
  // authority from an arbitrary newer HEAD or from uncommitted files.
  if (!root || !manifest?.commit || !head || manifest.commit === head || gate?.ok !== true) return null;
  const changedResult = spawnSync("git", ["diff", "--name-only", `${manifest.commit}..${head}`], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (changedResult.status !== 0) return null;
  const changed = String(changedResult.stdout || "").split(/\r?\n/).map(x => x.trim().replaceAll("\\", "/")).filter(Boolean);
  const autoFiles = new Set(GATE_FILES_AUTO);
  if (!changed.length || changed.some(file => !autoFiles.has(file))) return null;
  const statusResult = spawnSync("git", ["status", "--porcelain=v1", "--untracked-files=no", "--", ...changed], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (statusResult.status !== 0 || String(statusResult.stdout || "").trim()) return null;
  const commitResult = spawnSync("git", ["show", "-s", "--format=%cI", head], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  const committedAt = String(commitResult.stdout || "").trim();
  if (commitResult.status !== 0 || !Number.isFinite(Date.parse(committedAt)) || Date.parse(committedAt) <= Date.parse(manifest.pinnedAt || 0)) return null;
  return {at: committedAt, files: changed.map(file => ({file, committed: true, hashCapturedBy: manifest.commit}))};
}

// A documentation/state commit after a protected pin must not invalidate the same
// protected engine identity.  This proof is deliberately narrower than AUTO capture:
// every committed path between the pin and HEAD must be outside the complete gate-file
// set, and the current gate inspection must still be clean.  It carries the original
// protected commit as the engine identity; it never becomes a new approval or baseline.
function committedNonProtectedCaptureProof(root, manifest, head, gate) {
  if (!root || !manifest?.commit || !head || manifest.commit === head || gate?.ok !== true) return null;
  const changedResult = spawnSync("git", ["diff", "--name-only", `${manifest.commit}..${head}`], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (changedResult.status !== 0) return null;
  const changed = String(changedResult.stdout || "").split(/\r?\n/).map(x => x.trim().replaceAll("\\", "/")).filter(Boolean);
  const protectedFiles = new Set(GATE_FILES);
  if (!changed.length || changed.some(file => protectedFiles.has(file))) return null;
  const commitResult = spawnSync("git", ["show", "-s", "--format=%cI", head], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  const committedAt = String(commitResult.stdout || "").trim();
  if (commitResult.status !== 0 || !Number.isFinite(Date.parse(committedAt)) || Date.parse(committedAt) <= Date.parse(manifest.pinnedAt || 0)) return null;
  return {at: committedAt, files: changed.map(file => ({file, committed: true, hashCapturedBy: manifest.commit}))};
}

export function resolveTerminalRepairAuthority({root = null, manifest, head, gate} = {}) {
  if (!manifest?.reapproval || !manifest.commit)
    return {ok: false, reason: "gate baseline is not a user reapproval", manifest, head};
  const pinnedAt = Date.parse(manifest.pinnedAt || 0);
  if (!Number.isFinite(pinnedAt)) return {ok: false, reason: "gate baseline has no valid pinnedAt", manifest, head};
  if (manifest.commit === head)
    return {ok: true, commit: manifest.commit, pinnedAt, pinnedBy: manifest.pinnedBy, authority: manifest.authority || (manifest.pinnedBy === "user" ? "user" : null), delegationId: manifest.delegationId || null, recoveryCapabilities: Array.isArray(manifest.recoveryCapabilities) ? manifest.recoveryCapabilities : [], reason: manifest.reason || "", manifest, head};
  if (!gate || gate.driftedHardcoded?.length || gate.driftedAuto?.length || gate.ok !== true)
    return {ok: false, reason: "gate baseline is not a current committed reapproval", manifest, head};
  let autoApproval = (Array.isArray(manifest.autoApprovals) ? manifest.autoApprovals : [])
    .slice().reverse().find(entry => entry?.commit === head && Array.isArray(entry.files) && entry.files.length > 0);
  const captureProof = !autoApproval ? committedAutoCaptureProof(root, manifest, head, gate) : null;
  const nonProtectedProof = !autoApproval && !captureProof ? committedNonProtectedCaptureProof(root, manifest, head, gate) : null;
  if (!autoApproval && !captureProof && !nonProtectedProof)
    return {ok: false, reason: "current AUTO commit has no recorded self-repin", manifest, head};
  if (!autoApproval && !captureProof && nonProtectedProof) {
    return {
      ok: true,
      commit: manifest.commit,
      protectedCommit: manifest.commit,
      pinnedAt,
      pinnedBy: manifest.pinnedBy,
      authority: manifest.authority || (manifest.pinnedBy === "user" ? "user" : null),
      delegationId: manifest.delegationId || null,
      recoveryCapabilities: Array.isArray(manifest.recoveryCapabilities) ? manifest.recoveryCapabilities : [],
      reason: manifest.reason || "",
      manifest,
      head,
      nonProtectedCommit: head,
      nonProtectedCommitAt: nonProtectedProof.at,
      nonProtectedCommitFiles: nonProtectedProof.files,
      autoApprovalCompatibility: "protected-pin-survives-nonprotected-commit",
    };
  }
  if (!autoApproval) autoApproval = captureProof;
  return {
    ok: true,
    // AUTO self-repin is a new, committed engine identity for terminal-repair
    // fingerprints.  The protected user-approved baseline remains separately
    // exposed so callers can prove that no HARDCODED drift was accepted.
    commit: head,
    protectedCommit: manifest.commit,
    pinnedAt,
    pinnedBy: manifest.pinnedBy,
    authority: manifest.authority || (manifest.pinnedBy === "user" ? "user" : null),
    delegationId: manifest.delegationId || null,
    recoveryCapabilities: Array.isArray(manifest.recoveryCapabilities) ? manifest.recoveryCapabilities : [],
    reason: manifest.reason || "",
    manifest,
    head,
    autoRepinnedCommit: head,
    autoApprovalAt: autoApproval.at || null,
    autoApprovalCompatibility: captureProof ? "protected-pin-captured-auto-hash-before-commit" : null,
  };
}

function hasProtectedGateAuthority(authority) {
  return authority?.pinnedBy === "user" ||
    (authority?.pinnedBy === "agent" && authority?.authority === "delegated-by-user" && authority?.delegationId);
}

function hasProductionRecoveryAuthority(authority) {
  if (authority?.pinnedBy === "user") return true;
  if (!hasProtectedGateAuthority(authority)) return false;
  // The canonical manifest resolver always normalizes this field.  Keep direct in-memory
  // compatibility objects working for older unit fixtures, while every persisted delegated
  // authority is fail-closed unless its commit-bound capability snapshot explicitly grants
  // production recovery.
  if (!Array.isArray(authority.recoveryCapabilities)) return !authority.manifest;
  return authority.recoveryCapabilities.includes(PRODUCTION_RECOVERY_CAPABILITY);
}

// Terminal recovery branches historically called this predicate. Keep the name as a local
// compatibility alias, but make the required capability explicit at the implementation boundary.
function hasProtectedApprovalAuthority(authority) {
  return hasProductionRecoveryAuthority(authority);
}

// A control-plane cursor projection repair is intentionally not S15 recovery authority.
// Capability semantics are structured and commit-bound; the audit reason is deliberately
// ignored here so harmless wording changes cannot grant or veto terminal recovery.
function isCursorProjectionOnlyAuthority(authority) {
  if (authority?.authorityClass === "control-plane-repair" || authority?.productionRecovery === false)
    return true;
  return false;
}

export function readTerminalRepairAuthority(root, {gitHead} = {}) {
  const file = path.join(root, "build", "gate_manifest.json");
  if (!fs.existsSync(file)) return {ok: false, reason: "missing gate manifest"};
  let manifest;
  try { manifest = json(file); } catch { return {ok: false, reason: "malformed gate manifest"}; }
  const head = gitHead || (() => {
    const result = spawnSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8"});
    return result.status === 0 ? result.stdout.trim() : null;
  })();
  if (manifest.commit === head) return resolveTerminalRepairAuthority({root, manifest, head});
  let gate;
  try { gate = inspectGateIntegrity(root); } catch { gate = null; }
  return resolveTerminalRepairAuthority({root, manifest, head, gate});
}

function currentFrontierMaterializationContinuation({root, job, state} = {}) {
  if (!root || !job?.episode || !state?.materializationRecovery?.completedAt) return false;
  const requestFile = path.join(root, "assets", "history", "_review", "frontier_expansion.json");
  const candidatesFile = path.join(root, "assets", "history", "_review", "candidates.json");
  try {
    if (!fs.existsSync(requestFile) || !fs.existsSync(candidatesFile)) return false;
    const request = readJson(requestFile), candidates = readJson(candidatesFile);
    const classified = classifyExpansionRequest({request, batchHash: candidates?.batchHash, episode: job.episode});
    const requestSha256 = sha(requestFile);
    return classified.state === EXPANSION_REQUEST_STATE.CURRENT &&
      Array.isArray(request.pairs) && request.pairs.length > 0 &&
      typeof state.materializationRecovery.requestSha256 === "string" &&
      requestSha256 !== state.materializationRecovery.requestSha256 &&
      state.qualityGapRecovery?.outcomeRebind?.newBatchHash === candidates?.batchHash;
  } catch { return false; }
}

// A failed S15 attempt can publish a conflict-directed frontier and the deterministic S14
// producer can finish it just before the terminal record is persisted.  If that producer was
// invoked outside the supervisor (for example after an interrupted handoff), the durable job
// may still carry the previous materialization receipt and leave the exact current work orders
// stranded as ready.  Reconcile only that newer, current-batch frontier: every pair must be
// selected, artifact/hash-bound, not already reviewed, and represented by a changed request
// hash.  This is a deterministic work-order continuation, never generic S15 replay or provider
// transmission authority.
export function postFrontierMaterializationEligibility({root, job, failure = job?.state?.failure, recovery = null} = {}) {
  const state = job?.state || {};
  const exactMessage = "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld";
  if (!root || !job?.episode || !failure || failure.stage !== "S15" ||
      failure.classification !== "review-resourcing-exhausted" || failure.message !== exactMessage ||
      state.lastProgressStage !== "S14" ||
      state.qualityGapRecovery?.aggregateBoundary !== "REVIEW_RESOURCE_EXHAUSTED" ||
      state.qualityGapRecovery?.typedRecovery?.status !== "exhausted" ||
      state.qualityGapRecovery?.terminalMissRecovery?.status === "completed" ||
      state.deferredWorker || state.qualityGapRecovery?.transportDeferred ||
      Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) !== 0 ||
      Number(failure.gapTaxonomy?.providerDeferred || 0) !== 0) return null;
  const priorMaterialization = state.materializationRecovery || null;
  const claimed = recovery && typeof recovery === "object" ? recovery : null;
  if (!claimed && state.status !== "failed-nonretryable") return null;
  const priorReason = state.terminalRecovery?.reason;
  if (!claimed && !isGenericTypedManifestRecoveryReason(priorReason)) return null;
  const recoveryHistory = [
    ...(Array.isArray(state.terminalRecoveryHistory) ? state.terminalRecoveryHistory : []),
    state.terminalRecovery,
  ].filter(Boolean);
  try {
    const candidatesFile = path.join(root, "assets", "history", "_review", "candidates.json");
    const selectionsFile = path.join(root, "assets", "history", "_review", "selections.json");
    const requestFile = path.join(root, "assets", "history", "_review", "frontier_expansion.json");
    const candidates = readJson(candidatesFile);
    const selections = readJson(selectionsFile);
    const request = readJson(requestFile);
    const requestSha256 = sha(requestFile);
    const requestAt = Date.parse(request.requestedAt || 0);
    const failureAt = Date.parse(failure.recordedAt || 0);
    const priorAttemptAt = Date.parse(state.terminalRecovery?.attemptedAt || 0);
    const priorRequestSha = priorMaterialization?.requestSha256 || null;
    if (candidates?.episode !== job.episode || selections?.episode && selections.episode !== job.episode ||
        request?.episode !== job.episode || candidates?.batchHash !== failure.batchHash ||
        selections?.batchHash !== failure.batchHash || request?.batchHash !== failure.batchHash ||
        !/^[a-f0-9]{64}$/i.test(String(failure.batchHash || "")) ||
        !Array.isArray(request.pairs) || request.pairs.length < 1 || request.pairs.length > 32 ||
        !Number.isFinite(requestAt) || !Number.isFinite(failureAt)) return null;
    if (!claimed && recoveryHistory.some(entry => {
      if (![
        "bounded S15 post-frontier materialization continuation",
        "bounded S15 post-frontier materialization follow-up",
      ].includes(entry?.reason)) return false;
      const scope = entry?.postFrontierMaterialization;
      return scope?.batchHash === candidates.batchHash && scope?.requestSha256 === requestSha256;
    })) return null;
    if (claimed) {
      if (claimed.batchHash !== candidates.batchHash || claimed.requestSha256 !== requestSha256 ||
          !Array.isArray(claimed.pairs) || claimed.pairs.length !== request.pairs.length) return null;
    } else {
      const priorCompletedAt = Date.parse(priorMaterialization?.completedAt || 0);
      // A prior receipt can remain reviewPending after its exact frontier was consumed.
      // Accept only a newer, hash-distinct current request whose artifacts are now complete;
      // the old receipt itself never authorizes replay of its original pairs.
      const changedRequestAfterPendingReceipt = priorMaterialization?.reviewPending === true &&
        Number.isFinite(priorCompletedAt) && requestAt > priorCompletedAt && priorRequestSha && priorRequestSha !== requestSha256;
      if (!priorMaterialization?.completedAt || priorMaterialization.batchHash !== candidates.batchHash ||
          (priorMaterialization.reviewPending === true && !changedRequestAfterPendingReceipt) || priorRequestSha === requestSha256 ||
          !Number.isFinite(priorAttemptAt) || requestAt <= priorAttemptAt || requestAt > failureAt) return null;
    }
    const seen = new Set();
    const pairs = request.pairs.map(row => ({name: String(row?.name || ""), candidateId: String(row?.candidateId || "")}));
    for (const row of pairs) {
      const key = `${row.name}\u0000${row.candidateId}`;
      if (!row.name || !row.candidateId || seen.has(key)) return null;
      seen.add(key);
    }
    const candidateVerdicts = selections?.candidateVerdicts || {};
    if (pairs.some(row => (candidateVerdicts[row.name] || []).some(verdict => verdict?.id === row.candidateId))) return null;
    const plan = assignmentRecoveryMaterializationPlan({root, batchHash: candidates.batchHash, pairs, candidateItems: candidates.items || {}});
    if (plan.needsMaterialization || plan.readyPairs.length !== pairs.length) return null;
    const names = [...new Set(pairs.map(row => row.name))].sort();
    return {
      batchHash: candidates.batchHash,
      requestSha256,
      pairs,
      names,
      readyPairs: plan.readyPairs,
      recoveryContract: S15_PROVIDER_FRONTIER_CONTINUATION_CONTRACT,
      requiresTransmissionAuthorization: true,
    };
  } catch { return null; }
}

// One-shot source acquisition is allowed only for a current, typed physical-action residual
// whose already-materialized pool was proven insufficient. It is deliberately not a coverage
// repair and never authorizes semantic widening or a generic S12 replay.
export function actionSourceRepairEligibility({root, job, failure = job?.state?.failure} = {}) {
  const state = job?.state || {};
  if (!root || !job?.episode || state.lastProgressStage !== "S14" || failure?.stage !== "S15" ||
      failure?.classification !== "review-resourcing-exhausted" ||
      failure?.message !== "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" ||
      Number(failure?.gapTaxonomy?.videoActionWindowMissing || 0) < 1 ||
      Number(failure?.gapTaxonomy?.videoActionWindowMissing || 0) > 2 ||
      Number(failure?.gapTaxonomy?.providerCoverageIncomplete || 0) !== 0 ||
      Number(failure?.gapTaxonomy?.providerDeferred || 0) !== 0 ||
      state.deferredWorker || state.qualityGapRecovery?.transportDeferred ||
      state.qualityGapRecovery?.typedRecovery?.status !== "exhausted" ||
      Number(state.qualityGapRecovery?.typedRecovery?.actionSourceRepairAttempts || 0) >= 1 ||
      state.qualityGapRecovery?.terminalMissRecovery?.status === "completed") return null;
  try {
    const candidates = readJson(path.join(root, "assets/history/_review/candidates.json"));
    const selections = readJson(path.join(root, "assets/history/_review/selections.json"));
    const gapFile = path.join(root, String(failure.gapFile || "assets/history/_review/shortlist_gaps.json").replaceAll("\\", "/"));
    const gaps = readJson(gapFile);
    if (candidates?.episode !== job.episode || !/^[a-f0-9]{64}$/i.test(String(failure.batchHash || "")) ||
        candidates.batchHash !== failure.batchHash || selections?.batchHash !== failure.batchHash ||
        gaps?.episode !== job.episode || gaps?.batchHash !== failure.batchHash || !Array.isArray(gaps.gaps)) return null;
    const names = gaps.gaps.filter(row => row?.kind === "video_action_window_missing" || row?.reason === "ACTION_WINDOW_MISSING")
      .map(row => row.name).filter(Boolean).sort();
    if (names.length !== Number(failure.gapTaxonomy.videoActionWindowMissing)) return null;
    const rows = names.map(name => candidates.items?.[name]).filter(Boolean);
    if (rows.length !== names.length || !rows.every(row => row.mediaType === "video" && effectiveActionRequirement(row)?.mode === "required")) return null;
    return {batchHash: candidates.batchHash, names, gapFile: path.relative(root, gapFile).replaceAll("\\", "/")};
  } catch { return null; }
}

// A prior reviewer revision widened a hydrated marker before the exact-frontier guard was
// committed. Its broad review_failed projection must not be mistaken for a new semantic frontier:
// the durable frontier request and non-hydrated marker remain the authoritative, current pair set.
// Reopen only that exact current-batch scope under a newer commit-bound recovery authority.
function exactFrontierScopeRecovery({root, job, failure} = {}) {
  const state = job?.state || {};
  const quality = state.qualityGapRecovery || {};
  const taxonomy = failure?.gapTaxonomy || {};
  if (!root || !job?.episode || state.lastProgressStage !== "S15" || state.deferredWorker || quality.transportDeferred ||
      failure?.stage !== "S15" || failure?.classification !== "review-resourcing-exhausted" ||
      failure?.message !== "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" ||
      !/^[a-f0-9]{64}$/i.test(String(failure.batchHash || "")) || quality.aggregateBoundary !== "REVIEW_RESOURCE_EXHAUSTED" ||
      quality.batchHash !== failure.batchHash || quality.coverageIncomplete !== true || quality.typedRecovery?.status !== "exhausted" ||
      Number(taxonomy.reviewNotCompleted || 0) !== 0 || Number(taxonomy.rawKinds?.review_failed || 0) < 100 ||
      Number(taxonomy.videoActionWindowMissing || 0) !== 0 || Number(taxonomy.providerCoverageIncomplete || 0) !== 0 ||
      Number(taxonomy.providerDeferred || 0) !== 0 || (quality.typedQueues?.actionWindow || []).length > 0) return null;
  try {
    const candidates = readJson(path.join(root, "assets/history/_review/candidates.json"));
    const frontier = readJson(path.join(root, "assets/history/_review/frontier_expansion.json"));
    const marker = readJson(path.join(root, "assets/history/_review/typed_frontier_review.json"));
    const selections = readJson(path.join(root, "assets/history/_review/selections.json"));
    if (candidates?.episode !== job.episode || candidates.batchHash !== failure.batchHash ||
        selections?.batchHash !== failure.batchHash || frontier?.episode !== job.episode ||
        frontier.batchHash !== failure.batchHash || marker?.episode !== job.episode || marker.batchHash !== failure.batchHash ||
        marker.mode !== "frontier" || marker.reviewScope !== "typed-frontier" || marker.hydrateLedger !== false ||
        !Array.isArray(marker.names) || !Array.isArray(frontier.pairs) || !frontier.pairs.length) return null;
    const validPairs = frontier.pairs.filter(row => {
      const name = String(row?.name || ""), candidateId = String(row?.candidateId || "");
      return name && candidateId && candidates.items?.[name]?.outcome === "selected" &&
        Array.isArray(candidates.items[name].candidates) && candidates.items[name].candidates.some(candidate => candidate?.id === candidateId);
    });
    if (validPairs.length !== frontier.pairs.length) return null;
    const names = [...new Set(validPairs.map(row => String(row.name)))].sort();
    const markerNames = [...new Set(marker.names.map(name => String(name || "")).filter(Boolean))].sort();
    if (!names.length || JSON.stringify(names) !== JSON.stringify(markerNames)) return null;
    if (validPairs.some(row => (selections.candidateVerdicts?.[row.name] || []).some(verdict => verdict?.id === row.candidateId))) return null;
    return {names, pairs: validPairs};
  } catch { return null; }
}

function targetedSourceReplenishmentPredecessor({root, job} = {}) {
  const receipt = job?.state?.terminalRecovery;
  const fingerprint = String(receipt?.failureFingerprint || "");
  if (receipt?.reason !== "bounded S15 targeted source replenishment" || !/^[a-f0-9]{64}$/i.test(fingerprint)) return null;
  return [...(job?.state?.failureHistory || [])].reverse().find(entry =>
    entry?.stage === "S15" &&
    entry?.classification === "review-resourcing-exhausted" &&
    /^[a-f0-9]{64}$/i.test(String(entry.batchHash || "")) &&
    sha256Object(entry) === fingerprint
  ) || null;
}

function sha256Object(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// Retries already used for an input-change reopen: a new engine tree (adopted release) restores the budget.
export function creativeCeilingLifted(root, failure, {resolveRouteRevision = creativeAuthorRouteRevision} = {}) {
  // W99 renamed "Opus calls" to "creative calls" (any allowlisted route); accept both or the block never lifts.
  const match = String(failure?.message || failure?.reason || "").match(/(\S+) used \d+\/(\d+) authorized (?:Opus|creative) calls for (EP\d{3})/);
  if (!match) return false;
  const episode = match[3], taskName = match[1], ceiling = Number(match[2]);
  // If no reservation exists for this episode/task, every route revision has headroom. Avoid
  // hashing the full engine tree on this common path; concurrent CPU load made the redundant
  // git-backed fingerprint the fragile part of a simple ledger check.
  if (creativeCallsUsed(root, {episode, taskName}) === 0) return true;
  const routing = json(path.join(root, "build/config/llm_routing.json"));
  const route = routing.tasks?.[taskName];
  if (!route) return false;
  const routeRevisionId = resolveRouteRevision({root, episode, taskName, provider: route.provider, model: route.model, maxOutputTokens: route.maxTokens}).routeRevisionId;
  return creativeCallsUsed(root, {episode, taskName, routeRevisionId}) < ceiling;
}

function safeCreativeCeilingLifted(root, failure) {
  try { return creativeCeilingLifted(root, failure); }
  catch (error) {
    const reason = String(error?.message || error || "unknown creative ceiling check error");
    console.error(`[autopilot] creative-ceiling-check-error: ${reason}`);
    return false;
  }
}
export function inputChangeRetriesUsed({engineTreeHash = null, lastRetryEngine = null, stageRetries = 0, priorInputRetries = 0, engineChangeConfirmed = false} = {}) {
  const recordedEngineChanged = Boolean(lastRetryEngine && engineTreeHash && lastRetryEngine !== engineTreeHash);
  return recordedEngineChanged || engineChangeConfirmed === true ? 0 : Math.max(Number(stageRetries) || 0, Number(priorInputRetries) || 0);
}

export function workflowRetryCauseForStage(job, stage, {isSpent = null} = {}) {
  const state = job?.state || {},
    stageId = String(stage?.id || stage?.stageRunnerName || "");
  if (!stageId) return null;
  const failure = state.failure || job?.failure || {},
    disposition = state.failureDisposition || {},
    counters = state.counters?.[stageId] || {},
    candidates = [];
  const add = (kind, reason, basis, at) => candidates.push({
    kind,
    reason,
    details: basis,
    at: Date.parse(at || "") || 0,
    id: sha256Object({stage: stageId, kind, basis}),
  });
  const matchesStage = value => String(value || "") === stageId || (stageId === "S01" && String(value || "") === "startup");

  const inputRetry = state.inputChangeRetryPending?.stage === stageId ? state.inputChangeRetry : null;
  if (inputRetry?.to) add("input-change", `stage inputs changed before retry ${Number(state.inputChangeRetryCounts?.[stageId] || 1)}`, {
    from: inputRetry.from || null,
    to: inputRetry.to,
    retryCount: Number(state.inputChangeRetryCounts?.[stageId] || 1),
  }, inputRetry.at);

  // A restored creative-call budget reopens the stage with a fresh workflow generation (the old one's order is terminal).
  const budgetRetry = state.creativeBudgetRetry;
  if (budgetRetry && matchesStage(budgetRetry.stage)) add("creative-budget-restored", "released creative-call reservations restored the stage's authorized Opus calls", {stage: budgetRetry.stage, at: budgetRetry.at}, budgetRetry.at);

  const infrastructureRetry = state.infrastructureChangeRetry;
  if (infrastructureRetry && matchesStage(infrastructureRetry.stage)) add("infrastructure-change", "configured startup or runtime environment changed", {
    retryStage: infrastructureRetry.stage,
    from: infrastructureRetry.from || null,
    to: infrastructureRetry.to || infrastructureRetry.environmentFingerprint || null,
  }, infrastructureRetry.at);

  const adoptedRetry = state.adoptedRepairRetry;
  if (adoptedRetry && matchesStage(adoptedRetry.stage)) add("adopted-engine-repair", "validated engine repair release was adopted", {
    repairId: adoptedRetry.repairId || null,
    previousEngineTreeHash: adoptedRetry.previousEngineTreeHash || null,
    adoptedEngineTreeHash: adoptedRetry.adoptedEngineTreeHash || null,
  }, adoptedRetry.at);
  const adoptedTreeReset = state.noProgressEngineTreeReset;
  if (Array.isArray(adoptedTreeReset?.resetStages) && adoptedTreeReset.resetStages.includes(stageId) &&
      /^[a-f0-9]{64}$/i.test(String(adoptedTreeReset.adoptedEngineTreeHash || ""))) add("adopted-engine-release", "a new adopted engine tree reopened this stage workflow", {
    previousEngineTreeHash: adoptedTreeReset.previousEngineTreeHash || null,
    adoptedEngineTreeHash: adoptedTreeReset.adoptedEngineTreeHash,
    generationPolicy: 1,
  }, adoptedTreeReset.at);

  const providerPreflightRetry = state.providerPreflightRetry;
  if (stageId === "S08" && stage?.state === RecoveryState.COMPLETED_STALE && stage?.validator?.ok === false) add("provider-preflight-refresh", "stale canonical S08 provider preflight must be refreshed", {
    fingerprint: stage.validator.fingerprint || null,
    failures: Array.isArray(stage.validator.failures) ? stage.validator.failures : [],
  }, stage.event?.updatedAt || state.updatedAt);
  if (providerPreflightRetry?.status === "refresh-pending" && matchesStage(providerPreflightRetry.refreshStage)) add("provider-preflight-refresh", "canonical S08 preflight refresh required before resuming the failed consumer", {
    fingerprint: providerPreflightRetry.fingerprint,
    refreshStage: providerPreflightRetry.refreshStage,
    attempt: providerPreflightRetry.attempt,
  }, providerPreflightRetry.requestedAt);
  if (providerPreflightRetry?.status === "ready" && matchesStage(providerPreflightRetry.stage)) add("provider-preflight-refresh", "canonical S08 preflight refreshed before retrying the failed consumer", {
    fingerprint: providerPreflightRetry.fingerprint,
    refreshStage: providerPreflightRetry.refreshStage,
    attempt: providerPreflightRetry.attempt,
  }, providerPreflightRetry.refreshedAt);

  const terminalRecovery = state.terminalRecovery,
    terminalProgress = state.terminalRecoveryProgress || {},
    recoveryMatches = terminalRecovery && (
      matchesStage(terminalRecovery.stage) ||
      (Array.isArray(terminalRecovery.stageIds) && terminalRecovery.stageIds.some(matchesStage)) ||
      matchesStage(terminalProgress.failedStage) ||
      (!terminalProgress.completedAt && matchesStage(state.lastProgressStage))
    );
  if (recoveryMatches) add("terminal-recovery", terminalRecovery.reason || "authorized terminal recovery", {
    reason: terminalRecovery.reason || null,
    failureFingerprint: terminalRecovery.failureFingerprint || null,
    authorityCommit: terminalRecovery.authorityCommit || null,
    recoveryId: terminalRecovery.recoveryId || null,
    recoveryToken: terminalRecovery.recoveryToken || null,
    retryStage: stageId,
  }, terminalRecovery.attemptedAt);

  // S15 review outcomes are durable producer boundaries. The review package may have
  // written a current transport frontier or quality-gap evidence before its outer workflow
  // order was terminalized. On the next poll those markers must mint a new workflow
  // generation; otherwise the failed order is reused as workflow-order-not-ready.
  if (stageId === "S15" && state.deferredWorker?.status === "deferred-rate-limit" &&
      (state.deferredWorker.transportBatchHash || state.deferredWorker.frontierSha256 || state.deferredWorker.recordedAt)) {
    add("s15-transport-frontier", "resume the sealed S15 transport/rate-limit frontier", {
      batchHash: state.deferredWorker.transportBatchHash || null,
      frontierSha256: state.deferredWorker.frontierSha256 || null,
      retryNames: Array.isArray(state.deferredWorker.transportRetryNames) ? state.deferredWorker.transportRetryNames : [],
      deferClass: state.deferredWorker.deferClass || null,
    }, state.deferredWorker.recordedAt || state.updatedAt);
  }
  if (stageId === "S15" && state.qualityGapRecovery?.completedAt &&
      Array.isArray(state.qualityGapRecovery?.completedStageIds) &&
      ["S12", "S13", "S14"].every(id => state.qualityGapRecovery.completedStageIds.includes(id))) {
    add("s15-quality-gap-recovery", "resume S15 after the bounded S12-S14 quality-gap widening cycle", {
      batchHash: state.qualityGapRecovery.batchHash || null,
      cycleCount: Number(state.qualityGapRecovery.cycleCount) || 0,
      completedStageIds: state.qualityGapRecovery.completedStageIds,
    }, state.qualityGapRecovery.completedAt);
  }

  const failureMatches = matchesStage(failure.stage);
  if (disposition.class === "transient" && failure.classification !== "provider-preflight-stale" && (failureMatches || disposition.halfOpenProbe === true)) add("transient-backoff", `transient retry attempt ${Number(disposition.attempt) || 1}${disposition.halfOpenProbe ? " half-open probe" : ""}`, {
    failureIdentity: disposition.failureIdentity || null,
    attempt: Number(disposition.attempt) || 1,
    halfOpenProbe: disposition.halfOpenProbe === true,
    circuitFingerprint: disposition.circuitFingerprint || null,
    stageRetryCount: Number(counters.retries) || 0,
  }, failure.recordedAt || state.updatedAt);

  if ((Number(counters.retries) || 0) > 0 && failureMatches) add("bounded-stage-retry", `bounded stage retry ${Number(counters.retries)}`, {
    retryCount: Number(counters.retries),
    retryIdentity: counters.retryIdentity || null,
    failureClassification: failure.classification || disposition.classification || null,
    failureFingerprint: failure.inputFingerprint?.sha256 || null,
  }, failure.recordedAt || state.updatedAt);

  // A job input revision that invalidated this stage starts a fresh workflow generation; otherwise the
  // pre-revision COMPLETED orders (same immutable order ids) are reused and the stage never re-runs
  // (Video 1 S05 after revision 1: "successful action did not advance canonical recovery").
  if (Array.isArray(state.revisionInvalidatedStages) && state.revisionInvalidatedStages.includes(stageId) && Number(job?.revision || 0) > 0)
    add("job-revision", `job input revision ${Number(job.revision)} invalidated this stage`, {
      revision: Number(job.revision),
      to: state.revision?.to || null,
      // generation policy 2: completed steps are re-run, not copied forward (bumping it mints a fresh generation).
      generationPolicy: 2,
    }, state.revisionAdoptedAt);

  const flowRevision = state.poolFirstFlowReleaseRevision;
  if (Array.isArray(flowRevision?.invalidatedStages) && flowRevision.invalidatedStages.includes(stageId))
    add("pool-first-flow-release", `validated engine release changed the episode media route to ${flowRevision.flowId}`, {
      releaseEngineTreeHash: flowRevision.releaseEngineTreeHash,
      routeRevisionId: flowRevision.routeRevisionId,
      generationPolicy: 2,
    }, flowRevision.adoptedAt);

  // A history-sourcing invalidation receipt retired this stage's completion: like a job revision, it must start
  // a fresh workflow generation, or the pre-invalidation COMPLETED orders are reused and the stage never re-runs
  // (Video 1 S13 after the S12 re-source, 2026-09-28: "successful action did not advance canonical recovery").
  if (stage?.event?.event === "invalidated" && stage.event.receiptSha256)
    add("history-sourcing-invalidation", `history sourcing receipt ${String(stage.event.receiptSha256).slice(0, 12)} retired this stage`, {
      receiptSha256: stage.event.receiptSha256,
      generationPolicy: 2,
    }, stage.event.updatedAt);

  if (!candidates.length && failureMatches && state.status === "claimed" && failure.recordedAt) add("stage-resume", "stage resumed after its recorded failure", {
    failureClassification: failure.classification || null,
    failureFingerprint: failure.inputFingerprint?.sha256 || null,
    recordedAt: failure.recordedAt,
    stageRetryCount: Number(counters.retries) || 0,
  }, failure.recordedAt);

  candidates.sort((a, b) => b.at - a.at);
  const live = typeof isSpent === "function" ? candidates.filter(cause => !isSpent(cause)) : candidates;
  return live[0] ? {id: live[0].id, kind: live[0].kind, reason: live[0].reason, details: live[0].details} : null;
}

function providerPreflightFailureForAutomaticRecovery(job, root) {
  const failure = job?.state?.failure || job?.failure || {};
  if (failure.stage !== "S12") return null;
  if (failure.classification === "provider-preflight-stale") {
    const bindings = Array.isArray(failure.preflightBindings) ? [...new Set(failure.preflightBindings.filter(value => typeof value === "string"))] : [],
      storedFingerprint = String(failure.preflightFingerprint || "");
    if (/^[a-f0-9]{64}$/i.test(storedFingerprint)) return {failure, fingerprint: storedFingerprint.toLowerCase(), source: "typed"};
    const freshness = (() => {
      try { return inspectMediaPreflightFreshness({root, episode: job.episode}); }
      catch { return {fingerprint: null, failures: ["freshness-unavailable"]}; }
    })();
    return {
      failure,
      fingerprint: sha256Object({episode: job.episode, stage: failure.stage, classification: failure.classification, message: failure.message || null, bindings, freshness: freshness.fingerprint}),
      source: "typed-fingerprint-recovered",
    };
  }
  if (failure.classification === "nonretryable" && failure.message === "history:candidates exit: exit 1")
    return {failure, fingerprint: sha256Object(failure), source: "legacy"};
  return null;
}

// A typed frontier compiler creates a fresh continuation identity.  Keep the prior
// terminal receipt as immutable history, but make the fresh receipt the active recovery
// boundary before the next supervisor lease claim.  Leaving the old token active makes
// the resolver (correctly) fail closed on an identity mismatch and strands the ready DAG.
export function targetedSourceReplenishmentRecoveryMigrationScope({root, job} = {}) {
  const existing = readTargetedSourceReplenishmentRecovery(root);
  if (existing) {
    const scope = targetedSourceReplenishmentScopeFromRecovery(existing);
    try {
      const candidates = readJson(path.join(root, "assets/history/_review/candidates.json"));
      return scope && existing.episode === job?.episode && candidates?.episode === job?.episode && candidates.batchHash === scope.batchHash ? scope : null;
    } catch { return null; }
  }
  const predecessor = targetedSourceReplenishmentPredecessor({root, job});
  return predecessor ? targetedSourceReplenishmentEligibility({root, job, failure: predecessor}) : null;
}

// Once targeted source replenishment has completed, a reviewer-boundary failure must resume
// the exact new-candidate frontier directly. It must not re-enter S12-S14, mint another recovery
// receipt, or interpret the completed acquisition as generic S15 replay authority.
// A progressed P stage means the job is running again. Stage retry holds live in the retry store (keyed by stage input
// identity), not in job.state, so clearing a superseded failure cannot unlock a futile retry. Keeping repair-required plus the
// old failure made watchers and operator status report FAILED while EP001 P00/P01 ran after a repair (2026-10-22).
export function pStageProgressStatePatch(state = {}) {
  const recovered = state?.status === "repair-required" || String(state?.status || "").startsWith("failed");
  if (!state?.pStageStaleCompletion && !recovered) return null;
  return {...(state.pStageStaleCompletion ? {pStageStaleCompletion: null} : {}), ...(recovered ? {status: "claimed", failure: null} : {})};
}

export function targetedSourceReviewContinuationEligibility({root, job, failure = job?.state?.failure} = {}) {
  const state = job?.state || {};
  const progress = state.terminalRecoveryProgress || {};
  const quality = state.qualityGapRecovery || {};
  const typedFrontierMaterialized =
    ["claimed", "failed-nonretryable", "repair-required"].includes(state.status) &&
    state.lastProgressStage === "S15" &&
    quality.typedRecovery?.status === "frontier-materialized";
  const completedSourceReplenishment = state.terminalRecovery?.reason === "bounded S15 targeted source replenishment" &&
    ((progress.targetedSourceReplenishment && progress.completedAt) || quality.targetedSourceReplenishment?.status === "completed");
  const completedSourceReplenishmentContinuation = ["bounded S15 targeted source replenishment", "bounded S15 targeted source replenishment continuation"].includes(state.terminalRecovery?.reason) &&
    ((progress.targetedSourceReplenishmentContinuation && progress.completedAt) ||
      quality.targetedSourceReplenishmentContinuation?.status === "completed");
  const completedReviewContinuation = state.terminalRecovery?.reason === "bounded S15 targeted source review continuation" &&
    [S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT, S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT].includes(state.terminalRecovery?.recoveryContract) &&
    (quality.targetedSourceReplenishment?.status === "completed" || quality.targetedSourceReplenishmentContinuation?.status === "completed");
  if (!root || !job?.episode || (state.lastProgressStage !== "S14" && !typedFrontierMaterialized) || state.deferredWorker || quality.transportDeferred ||
      (!completedSourceReplenishment && !completedSourceReplenishmentContinuation && !completedReviewContinuation && !typedFrontierMaterialized) ||
      failure?.stage !== "S15" || failure?.classification !== "review-resourcing-exhausted" ||
      failure?.message !== "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" ||
      Number(failure?.gapTaxonomy?.videoActionWindowMissing || 0) !== 0 ||
      Number(failure?.gapTaxonomy?.providerCoverageIncomplete || 0) !== 0 ||
      Number(failure?.gapTaxonomy?.providerDeferred || 0) !== 0 ||
      !["exhausted", "frontier-materialized"].includes(quality.typedRecovery?.status)) return null;
  const operation = resolveActiveTargetedSourceReviewOperation({root, episode: job.episode, currentBatchHash: failure?.batchHash || null});
  if (!operation) return null;
  try {
    // A verifier can retain unrelated pre-replenishment allocation gaps while the exact fresh
    // frontier is still the only review work authorized by this recovery. Permit those rows,
    // but fail closed if any review-not-completed row names a fresh replenishment beat.
    const freshNames = new Set(operation.pairs.map(pair => pair.name));
    if (Number(failure?.gapTaxonomy?.reviewNotCompleted || 0) > 0) {
      const gapFile = path.join(root, String(failure.gapFile || "assets/history/_review/shortlist_gaps.json").replaceAll("\\", "/"));
      const gaps = readJson(gapFile);
      if (gaps?.episode !== job.episode || gaps?.batchHash !== operation.batchHash || !Array.isArray(gaps.gaps)) return null;
      const incomplete = gaps.gaps.filter(gap => gap?.classification === "review_not_completed");
      if (incomplete.length !== Number(failure.gapTaxonomy.reviewNotCompleted) || incomplete.some(gap => freshNames.has(gap.name))) return null;
    }
    return {recoveryId: operation.recoveryId, batchHash: operation.batchHash, names: operation.names, pairs: operation.pairs, relation: operation.relation, recoveryFile: operation.recoveryFile};
  } catch { return null; }
}

// An exact S15 continuation can finish its targeted source acquisition and publish the fresh
// candidate frontier immediately before the reviewer boundary records exhaustion. In that case
// the terminal receipt still names the consumed exact-recovery contract, while the durable source
// recovery record and marker already prove the next bounded review operation. Migrate only that
// exact current-batch frontier; never reopen the consumed work-order token or fall through to --all.
export function workflowOrderClaimFailureEligibility({root, job, failure = job?.state?.failure} = {}) {
  const state = job?.state || {};
  const message = String(failure?.message || "");
  const match = message.match(/^work order (WO-[A-Za-z0-9._:-]+) attempt ceiling reached$/);
  if (!root || !job?.jobId || !job?.episode || state.status !== "failed-nonretryable" ||
      state.lastProgressStage !== "S14" || failure?.stage !== "S15" ||
      failure?.classification !== "workflow-order-claim-failed" || !match ||
      state.terminalRecovery?.reason !== "bounded S15 targeted source review continuation" ||
      ![S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT, S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT].includes(state.terminalRecovery?.recoveryContract)) return null;
  const receipt = state.terminalRecovery;
  const fingerprint = String(receipt.failureFingerprint || "");
  const authorityCommit = String(receipt.authorityCommit || "");
  const expectedToken = authorityCommit && /^[a-f0-9]{16,64}$/i.test(authorityCommit) && /^[a-f0-9]{64}$/i.test(fingerprint)
    ? `s15-recovery-${authorityCommit.slice(0, 16)}-${fingerprint.slice(0, 32)}`
    : null;
  if (!expectedToken) return null;
  try {
    const workOrderFile = jobWorkOrderFile(root, job.jobId);
    const store = readJson(workOrderFile);
    const order = store?.orders?.[match[1]];
    const maxAttempts = Math.max(1, Number(order?.attemptPolicy?.maxAttempts || 1));
    if (!order || order.episode !== job.episode || order.stage !== "S15" || order.type !== "RUN_STAGE_WORKFLOW" ||
        order.inputs?.packageScript !== "media:review:llm" || order.inputs?.stepId !== "draft-independent-media-review" ||
        order.inputs?.recoveryToken !== expectedToken || !["ready", "pending", "deferred", "failed"].includes(order.status) ||
        Number(order.attempts || 0) < maxAttempts) return null;
    const batchHash = String(state.qualityGapRecovery?.batchHash || "");
    const typedFailure = [...(Array.isArray(state.failureHistory) ? state.failureHistory : [])].reverse().find(entry =>
      entry?.stage === "S15" && entry?.classification === "review-resourcing-exhausted" &&
      entry?.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
      entry?.batchHash === batchHash && /^[a-f0-9]{64}$/i.test(String(entry.batchHash || "")));
    if (!typedFailure || state.qualityGapRecovery?.aggregateBoundary !== "REVIEW_RESOURCE_EXHAUSTED" ||
        state.qualityGapRecovery?.typedRecovery?.status !== "exhausted") return null;
    const candidates = readJson(path.join(root, "assets", "history", "_review", "candidates.json"));
    const frontier = readJson(path.join(root, "assets", "history", "_review", "frontier_expansion.json"));
    if (candidates?.episode !== job.episode || candidates.batchHash !== batchHash ||
        frontier?.episode !== job.episode || frontier.batchHash !== batchHash ||
        !Array.isArray(frontier.pairs) || frontier.pairs.length < 1 || frontier.pairs.length > 32) return null;
    return {failure: typedFailure, order, batchHash, recoveryToken: expectedToken, frontierPairs: frontier.pairs};
  } catch { return null; }
}

// One-shot current-batch source replenishment is distinct from incomplete provider coverage:
// the prior run has already proved a small set of named constraints cannot be satisfied by its
// current pool, while durable recovery metadata identifies the exact six source gaps that still
// need a different acquisition route. Bind every row to the live candidate/gap hashes, preserve
// the old candidate identities, and let the existing S12-S14 producer perform the actual bounded
// parallel search. This helper grants no provider-transmission authority.
function targetedSourceWideningRows({root, episode, name, record, registry, queryRole, providerOffset = 0, suffix = "alternate source"} = {}) {
  const beatById = loadScriptBeatIndex(root, episode);
  let plan = {items: []};
  try { plan = readJson(path.join(root, "build/media_plan.json")); } catch { /* exact source records can be widened without a media-plan projection */ }
  const planned = (plan.items || []).find(item => item.name === name) || {};
  const beat = beatById.get(String(record.scriptBeatId || planned.scriptBeatId || "")) || {};
  const requirements = reviewRequirementsForBeat({...planned, ...record}, beat);
  const entities = entityNames(beat, record);
  const publicArchiveSubject = isPublicArchiveSubject(entities, beat);
  if (requirements.visualRole === "evidence" && publicArchiveSubject) {
    return buildArchivalWideningRows({name, record: requirements, beat, registry, queryRole, providerOffset, providerLimit: 4});
  }
  const registryById = new Map((registry.providers || []).map(provider => [provider.id, provider]));
  const preferred = record.mediaType === "video" ? ["pexels", "pixabay", "youtube"] : ["pexels", "pixabay", "unsplash"];
  const expected = new Set(Array.isArray(record.expectedProviders) ? record.expectedProviders : []);
  const providers = preferred.filter(id => {
    const provider = registryById.get(id);
    return expected.has(id) && provider?.enabled !== false && (provider.capabilities || []).includes(record.mediaType);
  }).slice(0, 2);
  const subject = entities.slice(0, 2).join(" ") || (beat.anchors?.actions || []).slice(0, 2).join(" ") || String(record.mustShow?.[0] || "documentary context").split(/[.;,]/)[0];
  const query = `${subject} ${record.mediaType === "video" ? "documentary b-roll footage" : "editorial documentary still"} ${suffix}`.replace(/\s+/g, " ").trim().slice(0, 180);
  return providers.map(provider => {
    const queryHash = crypto.createHash("sha256").update(JSON.stringify({provider, query, queryRole})).digest("hex");
    return {name, provider, query, queryPass: 4, queryRole, queryHash,
      priorCandidateIds: (record.candidates || []).map(candidate => candidate?.id).filter(Boolean)};
  });
}

function isPublicArchiveSubject(entities = [], beat = {}) {
  return /hoover dam|lake mead|bureau of reclamation|colorado river|black canyon|nps|national park service|depression/i
    .test(`${entities.join(" ")} ${beat.narration || ""} ${beat.visualIntent || ""}`);
}

export function targetedSourceRefreshEligibility({root, job, failure = job?.state?.failure} = {}) {
  const state = job?.state || {};
  const quality = state.qualityGapRecovery || {};
  const typed = quality.typedRecovery || {};
  const typedFrontier = failure?.classification === "review-resourcing-exhausted" &&
    failure?.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld";
  const terminalArchiveFrontier = failure?.classification === "nonretryable" &&
    failure?.message === "media:review:resolve-gaps-terminal exit: exit 1" &&
    quality.terminalMissRecovery?.status === "failed";
  if (!root || !job?.episode || state.lastProgressStage !== "S14" || failure?.stage !== "S15" ||
      (!typedFrontier && !terminalArchiveFrontier) ||
      (typedFrontier && !/^[a-f0-9]{64}$/i.test(String(failure.batchHash || ""))) ||
      (typedFrontier && quality.aggregateBoundary !== "REVIEW_RESOURCE_EXHAUSTED") ||
      quality.coverageIncomplete !== true || quality.coverageRecovery?.attempts < quality.coverageRecovery?.maxAttempts ||
      (typedFrontier && typed.status !== "exhausted") ||
      Number(typed.sourceRefreshAttempts || 0) >= 1 ||
      (terminalArchiveFrontier && quality.targetedSourceRefresh?.status) ||
      state.deferredWorker || quality.transportDeferred || quality.terminalMissRecovery?.status === "completed" ||
      (typedFrontier && Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) !== 0) ||
      (typedFrontier && Number(failure.gapTaxonomy?.reviewNotCompleted || 0) !== 0)) return null;
  try {
    const candidatesFile = path.join(root, "assets/history/_review/candidates.json");
    const gapFile = path.join(root, String(failure.gapFile || "assets/history/_review/shortlist_gaps.json").replaceAll("\\", "/"));
    const candidates = readJson(candidatesFile), gapsDoc = readJson(gapFile);
    const batchHash = typedFrontier ? failure.batchHash : quality.batchHash;
    if (!/^[a-f0-9]{64}$/i.test(String(batchHash || "")) ||
        candidates?.episode !== job.episode || candidates.batchHash !== batchHash ||
        gapsDoc?.episode !== job.episode || !Array.isArray(quality.coverageRecovery?.gaps) ||
        gapsDoc.batchHash !== batchHash ||
        quality.batchHash !== candidates.batchHash) return null;
    const stateGaps = new Map((Array.isArray(quality.gaps) ? quality.gaps : []).map(gap => [gap?.name, gap]));
    const currentGaps = new Map((Array.isArray(gapsDoc.gaps) ? gapsDoc.gaps : []).map(gap => [gap?.name, gap]));
    if (terminalArchiveFrontier) {
      const registry = readJson(path.join(root, "build/config/provider_registry.json"));
      const beatById = loadScriptBeatIndex(root, job.episode);
      const plan = readJson(path.join(root, "build/media_plan.json"));
      const planByName = new Map((Array.isArray(plan?.items) ? plan.items : []).map(item => [item.name, item]));
      const archiveRows = [];
      const sourceNames = [...new Set(quality.coverageRecovery.gaps)].filter(name => {
        const record = candidates.items?.[name], gap = currentGaps.get(name), planned = planByName.get(name) || {};
        if (typeof name !== "string" || !name || !record || !gap) return false;
        const beat = beatById.get(String(record.scriptBeatId || planned.scriptBeatId || "")) || {};
        const requirements = reviewRequirementsForBeat({...planned, ...record}, beat);
        const entities = entityNames(beat, record);
        if (requirements.visualRole !== "evidence" || !isPublicArchiveSubject(entities, beat)) return false;
        const rows = buildArchivalWideningRows({name, record: requirements, beat, registry, queryRole: "targeted-source-refresh", providerOffset: 0, providerLimit: 4});
        if (!rows.length) return false;
        archiveRows.push(...rows);
        return true;
      }).sort();
      if (!sourceNames.length || sourceNames.length > 6 || !archiveRows.length) return null;
      const fingerprint = crypto.createHash("sha256").update(JSON.stringify({episode: job.episode, batchHash: candidates.batchHash, names: sourceNames, rows: archiveRows.map(row => ({name: row.name, provider: row.provider, queryHash: row.queryHash}))})).digest("hex");
      return {batchHash: candidates.batchHash, gapFile: path.relative(root, gapFile).replaceAll("\\", "/"), names: sourceNames, rows: archiveRows, attempt: 1, maxAttempts: 1, fingerprint, wideningKind: "public-domain-archive-evidence"};
    }
    const sourceNames = [...new Set(quality.coverageRecovery.gaps)].filter(name => {
      const stateGap = stateGaps.get(name), currentGap = currentGaps.get(name);
      const kind = stateGap?.classification?.kind || stateGap?.class?.kind || currentGap?.classification;
      return typeof name === "string" && name && candidates.items?.[name] &&
        ["provider-coverage-incomplete", "semantic_exhausted", "global_assignment_conflict"].includes(kind);
    }).sort();
    if (!sourceNames.length || sourceNames.length > 6) return null;
    const registry = readJson(path.join(root, "build/config/provider_registry.json"));
    const rows = [];
    for (const name of sourceNames) {
      rows.push(...targetedSourceWideningRows({root, episode: job.episode, name, record: candidates.items[name], registry,
        queryRole: "targeted-source-refresh", providerOffset: 0, suffix: "alternate source"}));
    }
    if (!rows.length) return null;
    const fingerprint = crypto.createHash("sha256").update(JSON.stringify({episode: job.episode, batchHash: candidates.batchHash, names: sourceNames, rows: rows.map(row => ({name: row.name, provider: row.provider, queryHash: row.queryHash}))})).digest("hex");
    return {batchHash: candidates.batchHash, gapFile: path.relative(root, gapFile).replaceAll("\\", "/"), names: sourceNames, rows, attempt: 1, maxAttempts: 1, fingerprint};
  } catch { return null; }
}

// A consumed targeted source-refresh allowance may leave a smaller current-batch set whose
// candidate pool is still provably insufficient. Reopen only those named non-action gaps once
// through a distinct contract and manifest. This never includes action-window rows, never
// reuses the prior refresh manifest, and never grants media-review transmission authority.
export function targetedSourceReplenishmentEligibility({root, job, failure = job?.state?.failure} = {}) {
  const state = job?.state || {};
  const quality = state.qualityGapRecovery || {};
  const typed = quality.typedRecovery || {};
  const durableRecovery = readTargetedSourceReplenishmentRecovery(root);
  if (durableRecovery && state.terminalRecovery?.reason === "bounded S15 targeted source replenishment" &&
      state.lastProgressStage === "S14" && !["completed", "failed", "terminal"].includes(durableRecovery.currentPhase)) {
    try {
      const candidates = readJson(path.join(root, "assets/history/_review/candidates.json"));
      const scope = targetedSourceReplenishmentScopeFromRecovery(durableRecovery);
      if (scope && durableRecovery.episode === job.episode && candidates?.episode === job.episode && candidates.batchHash === scope.batchHash &&
          (!failure?.batchHash || failure.batchHash === scope.batchHash) &&
          durableRecovery.authorityCommit && durableRecovery.recoveryContract === S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT) return scope;
    } catch { /* retain the fail-closed legacy path below */ }
  }
  const priorRefresh = quality.targetedSourceRefresh || {};
  const priorReplenishment = quality.targetedSourceReplenishment || {};
  const artifactRetryReceipt = [...(state.terminalRecoveryHistory || []), ...(state.terminalRecovery ? [state.terminalRecovery] : [])]
    .reverse()
    .find(receipt => receipt?.reason === "bounded S15 targeted source replenishment artifact retry" &&
      receipt?.authorityCommit && failure?.engineContract?.commit === receipt.authorityCommit &&
      priorRefresh.resultingBatchHash === quality.batchHash);
  // The bounded replenishment can be followed by an exact S14 artifact retry. That retry
  // legitimately republishes the current candidate batch, but older runtimes left
  // quality.batchHash bound to the pre-retry source-refresh receipt. Accept only this exact
  // lineage transition; arbitrary hash disagreement remains ineligible.
  const artifactRetryRebound = Boolean(artifactRetryReceipt) &&
    Number.isFinite(Date.parse(artifactRetryReceipt.attemptedAt || 0)) &&
    Number.isFinite(Date.parse(failure?.recordedAt || 0)) &&
    Date.parse(failure.recordedAt) >= Date.parse(artifactRetryReceipt.attemptedAt);
  if (!root || !job?.episode || state.lastProgressStage !== "S14" || failure?.stage !== "S15" ||
      failure?.classification !== "review-resourcing-exhausted" ||
      failure?.message !== "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" ||
      !/^[a-f0-9]{64}$/i.test(String(failure.batchHash || "")) ||
       quality.aggregateBoundary !== "REVIEW_RESOURCE_EXHAUSTED" || quality.coverageIncomplete !== true ||
       quality.coverageRecovery?.attempts < quality.coverageRecovery?.maxAttempts ||
       typed.status !== "exhausted" || priorRefresh.status !== "completed-no-new-candidates" ||
       priorReplenishment.status === "completed" ||
       Number(typed.sourceReplenishmentAttempts || 0) >= 1 || state.deferredWorker || quality.transportDeferred ||
      quality.terminalMissRecovery?.status === "completed" ||
      Number(failure.gapTaxonomy?.providerDeferred || 0) !== 0) return null;
  try {
    const candidatesFile = path.join(root, "assets/history/_review/candidates.json");
    const gapFile = path.join(root, String(failure.gapFile || "assets/history/_review/shortlist_gaps.json").replaceAll("\\", "/"));
    const candidates = readJson(candidatesFile), gapsDoc = readJson(gapFile);
    const reboundBatchRepublished = artifactRetryRebound &&
      Number.isFinite(Date.parse(candidates?.generatedAt || 0)) &&
      Date.parse(candidates.generatedAt) >= Date.parse(artifactRetryReceipt.attemptedAt) &&
      Date.parse(failure.recordedAt) >= Date.parse(candidates.generatedAt);
    if (candidates?.episode !== job.episode || candidates.batchHash !== failure.batchHash ||
        gapsDoc?.episode !== job.episode || gapsDoc.batchHash !== failure.batchHash ||
        (!(artifactRetryRebound && reboundBatchRepublished) && quality.batchHash !== candidates.batchHash) || !Array.isArray(quality.coverageRecovery?.gaps)) return null;
    const stateGaps = new Map((Array.isArray(quality.gaps) ? quality.gaps : []).map(gap => [gap?.name, gap]));
    const currentGaps = new Map((Array.isArray(gapsDoc.gaps) ? gapsDoc.gaps : []).map(gap => [gap?.name, gap]));
    const sourceNames = [...new Set(quality.coverageRecovery.gaps)].filter(name => {
      const stateGap = stateGaps.get(name), currentGap = currentGaps.get(name);
      const sourceKind = stateGap?.classification?.kind || stateGap?.class?.kind || currentGap?.kind || currentGap?.classification;
      const reason = String(currentGap?.reason || stateGap?.reason || "");
      const actionWindow = currentGap?.classification === "video_action_window_missing" ||
        /actionVisibleFrom|actionVisibleUntil|visible action|action window/i.test(reason);
      const eligibleKind = ["provider-coverage-incomplete", "semantic_exhausted", "global_assignment_conflict"].includes(sourceKind) ||
        (currentGap?.classification === "review_not_completed" && /no final assignment|different media/i.test(reason));
      return typeof name === "string" && name && candidates.items?.[name] && currentGap && !actionWindow && eligibleKind &&
        (priorRefresh.names || []).includes(name);
    }).sort();
    if (!sourceNames.length || sourceNames.length > 6) return null;
    const registry = readJson(path.join(root, "build/config/provider_registry.json"));
    const rows = [];
    for (const name of sourceNames) {
      rows.push(...targetedSourceWideningRows({root, episode: job.episode, name, record: candidates.items[name], registry,
        queryRole: "targeted-source-replenishment", providerOffset: 4, suffix: "replenishment source"}));
    }
    if (!rows.length) return null;
    const fingerprint = crypto.createHash("sha256").update(JSON.stringify({episode: job.episode, batchHash: candidates.batchHash, names: sourceNames, rows: rows.map(row => ({name: row.name, provider: row.provider, queryHash: row.queryHash}))})).digest("hex");
    return {
      batchHash: candidates.batchHash,
      gapFile: path.relative(root, gapFile).replaceAll("\\", "/"),
      names: sourceNames,
      rows,
      attempt: 1,
      maxAttempts: 1,
      fingerprint,
      recoveryContract: S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT,
      requiresTransmissionAuthorization: false,
    };
  } catch { return null; }
}

// A completed exact fresh-candidate review may leave the same bounded source-coverage
// constraints unsatisfied. Reopen only those current names through a distinct durable
// continuation record; this is not generic S15 widening and grants no media egress.
export function targetedSourceReplenishmentContinuationEligibility({root, job, failure = job?.state?.failure} = {}) {
  const state = job?.state || {}, quality = state.qualityGapRecovery || {}, typed = quality.typedRecovery || {};
  const prior = quality.targetedSourceReplenishment || {}, priorRefresh = quality.targetedSourceRefresh || {};
  const recovery = readTargetedSourceReplenishmentRecovery(root, TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE);
  const continuationRecovery = state.terminalRecovery?.reason === "bounded S15 targeted source replenishment continuation";
  if (recovery && continuationRecovery &&
      ["S13", "S14"].includes(state.lastProgressStage) && !["completed", "failed", "terminal"].includes(recovery.currentPhase)) {
    try {
      const candidates = readJson(path.join(root, "assets/history/_review/candidates.json"));
      const scope = targetedSourceReplenishmentScopeFromRecovery(recovery);
      const currentBatch = candidates?.batchHash;
      const sameRequestBatch = currentBatch === scope?.batchHash && (!failure?.batchHash || failure.batchHash === scope.batchHash);
      const progressedRequestBatch = scope && currentBatch && currentBatch !== scope.batchHash &&
        ["source-acquisition", "artifact-materialization"].includes(recovery.currentPhase) &&
        Date.parse(candidates?.generatedAt || 0) >= Date.parse(recovery.claimedAt || 0) &&
        (!failure?.batchHash || failure.batchHash === currentBatch);
      if (scope && recovery.episode === job.episode && candidates?.episode === job.episode &&
          (sameRequestBatch || progressedRequestBatch) &&
          recovery.recoveryContract === S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT) return scope;
    } catch { /* remain fail-closed */ }
  }
  if (!root || !job?.episode || state.lastProgressStage !== "S14" || state.deferredWorker || quality.transportDeferred ||
      state.terminalRecovery?.reason !== "bounded S15 targeted source review continuation" ||
      failure?.stage !== "S15" || failure?.classification !== "review-resourcing-exhausted" ||
      failure?.message !== "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" ||
      !/^[a-f0-9]{64}$/i.test(String(failure.batchHash || "")) || quality.aggregateBoundary !== "REVIEW_RESOURCE_EXHAUSTED" ||
      quality.coverageIncomplete !== true || quality.coverageRecovery?.attempts < quality.coverageRecovery?.maxAttempts ||
      typed.status !== "exhausted" || prior.status !== "completed" || Number(prior.freshCandidateCount || 0) <= 0 ||
      Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) !== 0 ||
      Number(failure.gapTaxonomy?.providerDeferred || 0) !== 0 ||
      Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) !== 0) return null;
  try {
    const candidatesFile = path.join(root, "assets/history/_review/candidates.json");
    const gapFile = path.join(root, String(failure.gapFile || "assets/history/_review/shortlist_gaps.json").replaceAll("\\", "/"));
    const candidates = readJson(candidatesFile), gapsDoc = readJson(gapFile);
    if (candidates?.episode !== job.episode || candidates.batchHash !== failure.batchHash || gapsDoc?.episode !== job.episode ||
        gapsDoc.batchHash !== failure.batchHash || !Array.isArray(quality.coverageRecovery?.gaps)) return null;
    const stateGaps = new Map((Array.isArray(quality.gaps) ? quality.gaps : []).map(gap => [gap?.name, gap]));
    const currentGaps = new Map((Array.isArray(gapsDoc.gaps) ? gapsDoc.gaps : []).map(gap => [gap?.name, gap]));
    const allowedNames = new Set([...(priorRefresh.names || []), ...(prior.names || [])]);
    const sourceNames = [...new Set(quality.coverageRecovery.gaps)].filter(name => {
      const stateGap = stateGaps.get(name), currentGap = currentGaps.get(name);
      const sourceKind = stateGap?.classification?.kind || stateGap?.class?.kind || currentGap?.kind || currentGap?.classification;
      const reason = String(currentGap?.reason || stateGap?.reason || "");
      const actionWindow = currentGap?.classification === "video_action_window_missing" || /actionVisibleFrom|actionVisibleUntil|visible action|action window/i.test(reason);
      const eligibleKind = ["provider-coverage-incomplete", "semantic_exhausted", "global_assignment_conflict"].includes(sourceKind) ||
        (currentGap?.classification === "review_not_completed" && /no final assignment|different media/i.test(reason));
      return typeof name === "string" && name && allowedNames.has(name) && candidates.items?.[name] && currentGap && !actionWindow && eligibleKind;
    }).sort();
    if (!sourceNames.length || sourceNames.length > 6) return null;
    const registry = readJson(path.join(root, "build/config/provider_registry.json"));
    const rows = [];
    for (const name of sourceNames) {
      rows.push(...targetedSourceWideningRows({root, episode: job.episode, name, record: candidates.items[name], registry,
        queryRole: "targeted-source-replenishment-continuation", providerOffset: 8, suffix: "second replenishment source"}));
    }
    if (!rows.length) return null;
    const fingerprint = crypto.createHash("sha256").update(JSON.stringify({episode: job.episode, batchHash: candidates.batchHash, names: sourceNames, rows: rows.map(row => ({name: row.name, provider: row.provider, queryHash: row.queryHash}))})).digest("hex");
    return {batchHash: candidates.batchHash, gapFile: path.relative(root, gapFile).replaceAll("\\", "/"), names: sourceNames, rows,
      attempt: 1, maxAttempts: 1, fingerprint, recoveryContract: S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT, requiresTransmissionAuthorization: false};
  } catch { return null; }
}

// A failed recovery attempt can leave a typed "no longer current" wrapper after the
// recovery claim has already replaced the active receipt. Reconstruct only the immutable
// original S15 boundary for that exact message, batch and recovery reason; arbitrary failures
// remain ineligible and no runtime evidence is rewritten.
export function reconstructTargetedSourceReplenishmentFailure({job, root = null} = {}) {
  const state = job?.state || {};
  const current = state.failure || job?.failure;
  // A supervisor can persist an engine-not-ready wrapper after it has already selected a
  // completed targeted review operation. Resolve that operation from the current marker and
  // frontier, then recover only its preserved typed S15 predecessor. This is deliberately
  // operation-shaped rather than message-shaped: an unrelated engine error has no exact
  // current operation and remains ineligible.
  const activeReviewOperation = root &&
    ((current?.stage === "S15" && current?.classification === "engine-not-ready" &&
      state.lastProgressStage === "S14" &&
      ["bounded S15 targeted source replenishment", "bounded S15 targeted source replenishment continuation", "bounded S15 targeted source review continuation"].includes(state.terminalRecovery?.reason) &&
      state.qualityGapRecovery?.typedRecovery?.status === "exhausted") ||
      (state.lastProgressStage === "S15" &&
       state.terminalRecovery?.stage === "S15" &&
       ["bounded S15 targeted source replenishment", "bounded S15 targeted source replenishment continuation", "bounded S15 targeted source review continuation"].includes(state.terminalRecovery?.reason) &&
       state.qualityGapRecovery?.typedRecovery?.status === "frontier-materialized"))
    ? resolveActiveTargetedSourceReviewOperation({root, episode: job?.episode})
    : null;
  if (activeReviewOperation) {
    const preserved = [...(state.failureHistory || [])].reverse().find(entry =>
      entry?.stage === "S15" &&
      entry?.classification === "review-resourcing-exhausted" &&
      entry?.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
      entry?.batchHash === activeReviewOperation.batchHash
    );
    if (preserved) return preserved;
  }
  if (current?.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld") return current;
  const baseWrapper = current?.message === "bounded targeted source replenishment is no longer current";
  const continuationWrapper = current?.message === "bounded targeted source replenishment continuation is no longer current";
  if ((!baseWrapper && !continuationWrapper) ||
      (baseWrapper && state.terminalRecovery?.reason !== "bounded S15 targeted source replenishment") ||
      (continuationWrapper && !["bounded S15 targeted source replenishment", "bounded S15 targeted source replenishment continuation"].includes(state.terminalRecovery?.reason)) ||
      (continuationWrapper && state.qualityGapRecovery?.targetedSourceReplenishmentContinuation?.status !== "completed") ||
      !/^[a-f0-9]{64}$/i.test(String(current?.batchHash || ""))) return null;
  if (continuationWrapper && root) {
    if (!resolveActiveTargetedSourceReviewOperation({root, episode: job?.episode, currentBatchHash: current.batchHash})) return null;
  }
  return [...(state.failureHistory || [])].reverse().find(entry =>
    entry?.stage === "S15" &&
    entry?.classification === "review-resourcing-exhausted" &&
    entry?.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    entry?.batchHash === current.batchHash &&
    (!state.terminalRecovery.failureRecordedAt || entry.recordedAt === state.terminalRecovery.failureRecordedAt)
  ) || null;
}

// A source-refresh batch can legitimately contain no new canonical ids while still exposing a
// tiny, exact ledger-miss frontier in the refreshed shortlist. Preserve that frontier for the
// existing ledger-miss reviewer route; never turn it into generic replay or semantic widening.
export function targetedSourceRefreshLedgerMissEligibility({root, job, failure = job?.state?.failure} = {}) {
  const state = job?.state || {}, quality = state.qualityGapRecovery || {}, targeted = quality.targetedSourceRefresh || {}, typed = quality.typedRecovery || {};
  const isNoNewFailure = failure?.message === "bounded targeted source refresh produced no new canonical candidates";
  const isManifestRepairFailure = failure?.message === "typed review-gap recovery manifest is missing or not current";
  const expectedBatchHash = isNoNewFailure ? failure?.batchHash : targeted.resultingBatchHash;
  if (!root || !job?.episode || state.lastProgressStage !== "S14" || failure?.stage !== "S15" ||
      failure?.classification !== "review-resourcing-exhausted" ||
      !isNoNewFailure && !isManifestRepairFailure ||
      !/^[a-f0-9]{64}$/i.test(String(expectedBatchHash || "")) ||
      quality.aggregateBoundary !== "REVIEW_RESOURCE_EXHAUSTED" || quality.coverageIncomplete !== true ||
      targeted.status !== "completed-no-new-candidates" || targeted.resultingBatchHash !== expectedBatchHash ||
      Number(targeted.freshCandidateCount || 0) !== 0 || !["source-refresh-exhausted", "manifested"].includes(typed.status) ||
      isNoNewFailure && state.terminalRecovery?.reason === "bounded S15 targeted source-refresh ledger-miss continuation" ||
      isManifestRepairFailure && state.terminalRecovery?.reason !== "bounded S15 targeted source-refresh ledger-miss continuation" ||
      Number(targeted.ledgerMissContinuationAttempts || 0) >= 1 || state.deferredWorker || quality.transportDeferred ||
      Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) !== 0 ||
      Number(failure.gapTaxonomy?.providerDeferred || 0) !== 0) return null;
  try {
    const candidates = readJson(path.join(root, "assets/history/_review/candidates.json"));
    const shortlist = readJson(path.join(root, "assets/history/_review/shortlist.json"));
    const gaps = readJson(path.join(root, String(failure.gapFile || "assets/history/_review/shortlist_gaps.json").replaceAll("\\", "/")));
    const sourceManifest = readJson(path.join(root, "assets/history/_review/targeted_source_refresh.json"));
    const recoveryManifestPath = path.join(root, "assets/history/_review/typed_review_gap_recovery.json");
    const recoveryManifest = isManifestRepairFailure && fs.existsSync(recoveryManifestPath)
      ? readJson(recoveryManifestPath)
      : null;
    const selectionsPath = path.join(root, "assets/history/_review/selections.json");
    const selections = fs.existsSync(selectionsPath) ? readJson(selectionsPath) : null;
    if (candidates?.episode !== job.episode || candidates.batchHash !== expectedBatchHash ||
        shortlist?.episode !== job.episode || shortlist.batchHash !== expectedBatchHash ||
        gaps?.episode !== job.episode || !/^[a-f0-9]{64}$/i.test(String(gaps.batchHash || "")) ||
        sourceManifest?.episode !== job.episode || sourceManifest.requestBatchHash !== gaps.batchHash ||
        sourceManifest.resultingBatchHash !== expectedBatchHash || sourceManifest.refreshState !== "completed" ||
        isManifestRepairFailure && recoveryManifest?.batchHash === expectedBatchHash ||
        !Array.isArray(gaps.gaps)) return null;
    const allowedNames = new Set(Array.isArray(targeted.names) ? targeted.names : []);
    const pairs = [];
    for (const gap of gaps.gaps) {
      const name = String(gap?.name || "");
      const candidateId = String(String(gap?.reason || "").match(/^no current ledger verdict for\s+([^\s]+)$/i)?.[1] || "");
      if (!name || !allowedNames.has(name) || gap?.classification !== "review_failed" || !candidateId) continue;
      const record = candidates.items?.[name];
      const shortlisted = Array.isArray(shortlist.items?.[name]) && shortlist.items[name].includes(candidateId);
      const candidateExists = Array.isArray(record?.candidates) && record.candidates.some(candidate => candidate?.id === candidateId);
      const alreadyAdmitted = (selections?.candidateVerdicts?.[name] || []).some(verdict => verdict?.id === candidateId);
      if (!record || record.outcome !== "selected" || !shortlisted || !candidateExists || alreadyAdmitted) continue;
      pairs.push({name, candidateId, reason: "typed-semantic-ledger-miss"});
    }
    const unique = [...new Map(pairs.map(pair => [`${pair.name}\u0000${pair.candidateId}`, pair])).values()];
    if (!unique.length) return null;
    return {batchHash: expectedBatchHash, names: [...new Set(unique.map(pair => pair.name))].sort(), pairs: unique};
  } catch { return null; }
}

// A source-refresh ledger-miss frontier can survive a supervisor restart after its
// terminal receipt has already been consumed. Reconcile only the exact current-batch
// ledger-miss pair from durable source-refresh/gap evidence before the reviewer sees the
// marker. This is a scope correction for an already-authorized work frontier: it grants no
// recovery authority, creates no provider work, and never widens a marker.
export function currentTargetedSourceRefreshLedgerMissScope({root, job} = {}) {
  const state = job?.state || {}, quality = state.qualityGapRecovery || {}, targeted = quality.targetedSourceRefresh || {}, typed = quality.typedRecovery || {};
  const recoveryReason = "bounded S15 targeted source-refresh ledger-miss continuation";
  if (!root || !job?.episode || state.lastProgressStage !== "S15" ||
      state.terminalRecovery?.reason !== recoveryReason || typed.status !== "frontier-materialized" ||
      targeted.status !== "completed-no-new-candidates" || Number(targeted.freshCandidateCount || 0) !== 0 ||
      state.deferredWorker || quality.transportDeferred) return null;
  try {
    const candidates = readJson(path.join(root, "assets/history/_review/candidates.json"));
    const shortlist = readJson(path.join(root, "assets/history/_review/shortlist.json"));
    const marker = readJson(path.join(root, "assets/history/_review/typed_frontier_review.json"));
    const frontier = readJson(path.join(root, "assets/history/_review/frontier_expansion.json"));
    const gapReference = String(quality.gapFile || "assets/history/_review/shortlist_gaps.json").replaceAll("\\", "/");
    const gaps = readJson(path.isAbsolute(gapReference) ? gapReference : path.join(root, gapReference));
    const sourceManifest = readJson(path.join(root, "assets/history/_review/targeted_source_refresh.json"));
    const selectionsPath = path.join(root, "assets/history/_review/selections.json");
    const selections = fs.existsSync(selectionsPath) ? readJson(selectionsPath) : null;
    const batchHash = candidates?.batchHash;
    if (candidates?.episode !== job.episode || !/^[a-f0-9]{64}$/i.test(String(batchHash || "")) ||
        shortlist?.episode !== job.episode || shortlist.batchHash !== batchHash ||
        marker?.schemaVersion !== 1 || marker.mode !== "frontier" || marker.episode !== job.episode ||
        marker.batchHash !== batchHash || marker.reviewScope !== "ledger-miss-only" ||
        frontier?.schemaVersion !== 1 || frontier.episode !== job.episode || frontier.batchHash !== batchHash ||
        !Array.isArray(frontier.pairs) || frontier.pairs.length === 0 ||
        gaps?.episode !== job.episode || !/^[a-f0-9]{64}$/i.test(String(gaps.batchHash || "")) ||
        sourceManifest?.episode !== job.episode || sourceManifest.requestBatchHash !== gaps.batchHash ||
        sourceManifest.resultingBatchHash !== batchHash || sourceManifest.refreshState !== "completed") return null;
    const allowedNames = new Set(Array.isArray(targeted.names) ? targeted.names : []);
    const pairs = [];
    for (const gap of gaps.gaps || []) {
      const name = String(gap?.name || "");
      const candidateId = String(String(gap?.reason || "").match(/^no current ledger verdict for\s+([^\s]+)$/i)?.[1] || "");
      if (!name || !allowedNames.has(name) || gap?.classification !== "review_failed" || !candidateId) continue;
      const record = candidates.items?.[name];
      const shortlisted = Array.isArray(shortlist.items?.[name]) && shortlist.items[name].includes(candidateId);
      const candidateExists = Array.isArray(record?.candidates) && record.candidates.some(candidate => candidate?.id === candidateId);
      const alreadyAdmitted = (selections?.candidateVerdicts?.[name] || []).some(verdict => verdict?.id === candidateId);
      if (!record || record.outcome !== "selected" || !shortlisted || !candidateExists || alreadyAdmitted) continue;
      pairs.push({name, candidateId, reason: "typed-semantic-ledger-miss"});
    }
    const unique = [...new Map(pairs.map(pair => [`${pair.name}\u0000${pair.candidateId}`, pair])).values()];
    if (!unique.length) return null;
    return {batchHash, names: [...new Set(unique.map(pair => pair.name))].sort(), pairs: unique, previousPairCount: frontier.pairs.length};
  } catch { return null; }
}

// A source-refresh ledger-miss continuation can finish with the exact new pair admitted while
// the current-batch selection projection still lacks the previously reviewed rows. Reconcile only
// that projection from the shared ledger before buying another judgement. This is a one-shot,
// current-batch continuation: it creates no provider work, grants no transmission authority,
// and refuses to run when the marker or source-refresh lineage is not exact.
export function sourceRefreshLedgerHydrationReconciliationEligibility({root, job, failure = job?.state?.failure} = {}) {
  const state = job?.state || {}, quality = state.qualityGapRecovery || {}, targeted = quality.targetedSourceRefresh || {}, typed = quality.typedRecovery || {};
  // A zero-new-candidate refresh can satisfy the older hydration shape while its gap
  // projection is still stamped with the request batch.  That is a projection repair,
  // not hydration: keep the older branch inert so it cannot consume the recovery with
  // a stale gap hash and leave the current frontier unreviewable.
  if (sourceRefreshGapProjectionRepairEligibility({root, job, failure})) return null;
  const recoveryReasons = new Set([
    "bounded S15 targeted source-refresh ledger-miss continuation",
    "bounded S15 source-refresh ledger hydration reconciliation",
  ]);
  const message = "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld";
  if (!root || !job?.episode || state.lastProgressStage !== "S14" || !recoveryReasons.has(state.terminalRecovery?.reason) ||
      failure?.stage !== "S15" || failure?.classification !== "review-resourcing-exhausted" || failure?.message !== message ||
      quality.aggregateBoundary !== "REVIEW_RESOURCE_EXHAUSTED" || targeted.status !== "completed-no-new-candidates" ||
      Number(targeted.freshCandidateCount || 0) !== 0 || typed.status !== "exhausted" ||
      Number(typed.ledgerHydrationReconciliationAttempts || 0) >= 1 ||
      Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) !== 0 ||
      Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) !== 0 ||
      Number(failure.gapTaxonomy?.providerDeferred || 0) !== 0 ||
      Number(failure.gapTaxonomy?.reviewNotCompleted || 0) !== 0 || state.deferredWorker || quality.transportDeferred) return null;
  try {
    const candidates = readJson(path.join(root, "assets/history/_review/candidates.json"));
    const shortlist = readJson(path.join(root, "assets/history/_review/shortlist.json"));
    const frontier = readJson(path.join(root, "assets/history/_review/frontier_expansion.json"));
    const sourceManifest = readJson(path.join(root, "assets/history/_review/targeted_source_refresh.json"));
    const selectionsPath = path.join(root, "assets/history/_review/selections.json");
    const selections = fs.existsSync(selectionsPath) ? readJson(selectionsPath) : null;
    const batchHash = candidates?.batchHash;
    if (candidates?.episode !== job.episode || !/^[a-f0-9]{64}$/i.test(String(batchHash || "")) ||
        quality.batchHash !== batchHash || shortlist?.episode !== job.episode || shortlist.batchHash !== batchHash ||
        frontier?.schemaVersion !== 1 || frontier.episode !== job.episode || frontier.batchHash !== batchHash ||
        !Array.isArray(frontier.pairs) || frontier.pairs.length === 0 ||
        sourceManifest?.episode !== job.episode || sourceManifest.resultingBatchHash !== batchHash ||
        sourceManifest.refreshState !== "completed") return null;
    // Legacy selection projections can omit episode while remaining bound to the exact
    // current batch. Preserve that shape for provider-free hydration, but reject any
    // explicit cross-episode value so compatibility cannot widen recovery scope.
    if (!selections || (selections.episode && selections.episode !== job.episode) || selections.batchHash !== batchHash) return null;
    const selectedNames = Object.entries(candidates.items || {})
      .filter(([, record]) => record?.outcome === "selected")
      .map(([name]) => name).sort();
    const verdictNames = new Set(Object.keys(selections.candidateVerdicts || {}));
    const missingNames = selectedNames.filter(name => !verdictNames.has(name));
    if (!missingNames.length || verdictNames.size >= selectedNames.length) return null;
    const markerPath = path.join(root, "assets/history/_review/typed_frontier_review.json");
    if (fs.existsSync(markerPath)) {
      const marker = readJson(markerPath);
      // A pre-fix hydration marker may survive without the durable one-shot counter because
      // the old path spent provider calls before persisting its reconciliation receipt. Permit
      // one repaired retry while that counter is still zero; once recorded, the marker remains
      // consumed and cannot reopen the frontier.
      if (marker?.batchHash === batchHash && marker?.hydrateLedger === true && Number(typed.ledgerHydrationReconciliationAttempts || 0) >= 1) return null;
    }
    return {batchHash, names: selectedNames, missingNames, priorVerdictNameCount: verdictNames.size, selectedNameCount: selectedNames.length, frontierPairCount: frontier.pairs.length};
  } catch { return null; }
}

// A zero-new-candidate targeted refresh may advance candidates.json while leaving the
// review-gap projection stamped with the request batch. Reconcile only that exact
// source-refresh projection before rebuilding the typed manifest. This changes no gap rows,
// candidate identities, verdicts, or provider evidence; it only restores the current batch
// binding and records an auditable receipt. It grants no provider-transmission authority.
export function sourceRefreshGapProjectionRepairEligibility({root, job, failure = job?.state?.failure} = {}) {
  const state = job?.state || {}, quality = state.qualityGapRecovery || {}, targeted = quality.targetedSourceRefresh || {}, typed = quality.typedRecovery || {};
  const message = "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld";
  if (!root || !job?.episode || state.lastProgressStage !== "S14" ||
      failure?.stage !== "S15" || failure?.classification !== "review-resourcing-exhausted" || failure?.message !== message ||
      quality.aggregateBoundary !== "REVIEW_RESOURCE_EXHAUSTED" || typed.status !== "exhausted" ||
      targeted.status !== "completed-no-new-candidates" || Number(targeted.freshCandidateCount || 0) !== 0 ||
      quality.sourceRefreshGapProjection?.status === "applied" || state.deferredWorker || quality.transportDeferred ||
      Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) !== 0 ||
      Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) !== 0 ||
      Number(failure.gapTaxonomy?.providerDeferred || 0) !== 0 || Number(failure.gapTaxonomy?.reviewNotCompleted || 0) !== 0) return null;
  try {
    const candidates = readJson(path.join(root, "assets/history/_review/candidates.json"));
    const gapFile = path.join(root, String(failure.gapFile || "assets/history/_review/shortlist_gaps.json").replaceAll("\\", "/"));
    const gaps = readJson(gapFile);
    const sourceManifestFile = path.join(root, "assets/history/_review/targeted_source_refresh.json");
    const sourceManifest = readJson(sourceManifestFile);
    const oldBatchHash = String(gaps?.batchHash || "");
    const newBatchHash = String(candidates?.batchHash || "");
    if (candidates?.episode !== job.episode || gaps?.episode !== job.episode ||
        !/^[a-f0-9]{64}$/i.test(oldBatchHash) || !/^[a-f0-9]{64}$/i.test(newBatchHash) || oldBatchHash === newBatchHash ||
        failure.batchHash !== oldBatchHash || quality.batchHash !== newBatchHash ||
        targeted.requestBatchHash !== oldBatchHash || targeted.resultingBatchHash !== newBatchHash ||
        sourceManifest?.episode !== job.episode || sourceManifest.requestBatchHash !== oldBatchHash ||
        sourceManifest.resultingBatchHash !== newBatchHash || sourceManifest.refreshState !== "completed" ||
        Number(sourceManifest.freshCandidateCount || 0) !== 0 || !Array.isArray(gaps.gaps) || !gaps.gaps.length) return null;
    const itemNames = new Set(Object.keys(candidates.items || {}));
    for (const gap of gaps.gaps) {
      if (!gap || gap.source !== "review-quality" || typeof gap.name !== "string" || !itemNames.has(gap.name)) return null;
      const match = /^no current ledger verdict for\s+([^\s]+)$/i.exec(String(gap.reason || ""));
      if (match && (!Array.isArray(candidates.items[gap.name]?.candidates) || !candidates.items[gap.name].candidates.some(candidate => candidate?.id === match[1]))) return null;
    }
    return {
      gapFile,
      sourceManifestFile,
      oldBatchHash,
      newBatchHash,
      gapSha256: sha(gapFile),
      sourceManifestSha256: sha(sourceManifestFile),
      gapCount: gaps.gaps.length,
      names: [...new Set(gaps.gaps.map(gap => gap.name))].sort(),
    };
  } catch { return null; }
}

// Apply the exact source-refresh projection repair. The old gap document is preserved in the
// receipt by hash and the rows are copied byte-for-byte apart from the current batch binding.
export function reconcileSourceRefreshGapProjection({root, job, failure = job?.state?.failure, now = iso} = {}) {
  const eligibility = sourceRefreshGapProjectionRepairEligibility({root, job, failure});
  if (!eligibility) return {ok: false, error: "source-refresh gap projection is not an exact current-batch repair"};
  const receiptFile = path.join(root, "assets/history/_review/source_refresh_gap_projection.json");
  try {
    if (fs.existsSync(receiptFile)) {
      const prior = readJson(receiptFile);
      if (prior?.status === "applied" && prior.newBatchHash === eligibility.newBatchHash && prior.oldBatchHash === eligibility.oldBatchHash)
        return {...eligibility, ok: true, changed: false, alreadyApplied: true, receiptFile};
    }
    const gaps = readJson(eligibility.gapFile);
    const base = {
      schemaVersion: 1,
      kind: "source-refresh-gap-projection",
      status: "applying",
      episode: job.episode,
      oldBatchHash: eligibility.oldBatchHash,
      newBatchHash: eligibility.newBatchHash,
      gapFile: path.relative(root, eligibility.gapFile).replaceAll("\\", "/"),
      oldGapSha256: eligibility.gapSha256,
      sourceManifest: path.relative(root, eligibility.sourceManifestFile).replaceAll("\\", "/"),
      sourceManifestSha256: eligibility.sourceManifestSha256,
      gapCount: eligibility.gapCount,
      names: eligibility.names,
      providerQueries: 0,
      freshCandidateCount: 0,
      startedAt: now(),
    };
    atomicJson(receiptFile, base);
    atomicJson(eligibility.gapFile, {...gaps, batchHash: eligibility.newBatchHash});
    atomicJson(receiptFile, {...base, status: "applied", appliedAt: now()});
    return {...eligibility, ok: true, changed: true, receiptFile};
  } catch (error) {
    return {...eligibility, ok: false, error: `source-refresh gap projection repair failed: ${error.message}`, receiptFile};
  }
}

// The targeted source-refresh producer publishes fresh candidates after the ordinary S14
// shortlist/strip pass has already run. Merge only those new canonical ids into the current
// shortlist so the existing strip producer can materialize them; accepted shortlist ids and
// their evidence remain represented in the resulting working set.
export function mergeTargetedSourceRefreshShortlist({shortlist, episode, batchHash, freshByName} = {}) {
  if (!shortlist || shortlist.episode !== episode || shortlist.batchHash !== batchHash ||
      !shortlist.items || typeof shortlist.items !== "object" || Array.isArray(shortlist.items) ||
      !freshByName || typeof freshByName !== "object") return null;
  const next = JSON.parse(JSON.stringify(shortlist));
  for (const [name, candidates] of Object.entries(freshByName)) {
    if (!Array.isArray(candidates)) return null;
    const existing = Array.isArray(next.items[name]) ? next.items[name] : [];
    const freshIds = candidates.map(candidate => candidate?.id).filter(Boolean);
    next.items[name] = [...new Set([...existing, ...freshIds])];
  }
  return next;
}

// A deterministic follow-up can clear state.failure after it advances the boundary, while the
// next supervisor process still needs the immutable S15 receipt to recognize the same exact
// current-batch follow-up. Reconstruct only the known typed messages and resulting batch; never
// select arbitrary historical or stale intake failures.
export function targetedSourceRefreshFollowupFailure({job} = {}) {
  const state = job?.state || {};
  const targeted = state.qualityGapRecovery?.targetedSourceRefresh || {};
  const current = Object.prototype.hasOwnProperty.call(state, "failure") ? state.failure : (job?.failure || null);
  if (current?.batchHash || (current?.stage === "S14" && current?.message === "history:strips exit: exit 1")) return current;
  const messages = new Set([
    "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",
    "targeted source-refresh artifact follow-up is no longer current",
    "targeted source-refresh artifact follow-up failed",
  ]);
  const batchHash = targeted.resultingBatchHash;
  if (!/^[a-f0-9]{64}$/i.test(String(batchHash || ""))) return current || null;
  return [...(state.failureHistory || [])].reverse().find(entry =>
    entry?.stage === "S15" &&
    entry?.classification === "review-resourcing-exhausted" &&
    messages.has(entry?.message) &&
    entry?.batchHash === batchHash
  ) || current || null;
}

// Once a targeted refresh has produced a new batch, a later review stop may expose that the
// fresh ids never reached the strip producer. This follow-up is a one-shot, current-batch
// artifact-materialization contract only: it can never issue another source search or widen the
// review frontier, and every pair must be absent from the refresh manifest's preserved ids.
export function targetedSourceRefreshFollowupEligibility({root, job, failure = job?.state?.failure} = {}) {
  const state = job?.state || {}, quality = state.qualityGapRecovery || {}, targeted = quality.targetedSourceRefresh || {};
  const priorFrontierFailure = failure?.stage === "S15" && failure?.classification === "review-resourcing-exhausted" &&
    ["typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", "targeted source-refresh artifact follow-up is no longer current", "targeted source-refresh artifact follow-up failed"].includes(failure?.message);
  const artifactMaterializationFailure = failure?.stage === "S14" && failure?.classification === "nonretryable" &&
    failure?.message === "history:strips exit: exit 1" &&
    state.terminalRecovery?.reason === "bounded S15 targeted source-refresh artifact follow-up" &&
    state.terminalRecoveryProgress?.failedStage === "targeted-source-refresh-artifacts";
  const batchHash = artifactMaterializationFailure ? targeted.resultingBatchHash : failure?.batchHash;
  if (!root || !job?.episode || state.lastProgressStage !== "S14" || (!priorFrontierFailure && !artifactMaterializationFailure) ||
      !/^[a-f0-9]{64}$/i.test(String(batchHash || "")) ||
      quality.aggregateBoundary !== "REVIEW_RESOURCE_EXHAUSTED" || quality.coverageIncomplete !== true ||
      targeted.status !== "completed" || targeted.resultingBatchHash !== batchHash ||
      state.deferredWorker || quality.transportDeferred ||
      Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) !== 0 ||
      Number(failure.gapTaxonomy?.reviewNotCompleted || 0) !== 0) return null;
  try {
    const candidates = readJson(path.join(root, "assets/history/_review/candidates.json"));
    const frontier = readJson(path.join(root, "assets/history/_review/frontier_expansion.json"));
    const manifest = readJson(path.join(root, "assets/history/_review/targeted_source_refresh.json"));
    if (candidates?.episode !== job.episode || candidates.batchHash !== batchHash ||
        frontier?.episode !== job.episode || frontier.batchHash !== batchHash ||
        manifest?.episode !== job.episode || manifest.resultingBatchHash !== batchHash ||
        manifest.refreshState !== "completed" || !Array.isArray(frontier.pairs) || !frontier.pairs.length) return null;
    const preservedByName = new Map((manifest.rows || []).map(row => [row.name, new Set(row.priorCandidateIds || [])]));
    const pairs = frontier.pairs.filter(pair => pair?.name && pair?.candidateId && preservedByName.has(pair.name) && !preservedByName.get(pair.name).has(pair.candidateId));
    if (!pairs.length || pairs.length !== Number(targeted.freshCandidateCount || 0)) return null;
    const candidateIds = new Set(Object.values(candidates.items || {}).flatMap(record => (record?.candidates || []).map(candidate => candidate?.id).filter(Boolean)));
    if (!pairs.every(pair => candidateIds.has(pair.candidateId))) return null;
    const names = [...new Set(pairs.map(pair => pair.name))].sort();
    if (JSON.stringify(names) !== JSON.stringify([...(targeted.freshNames || [])].sort())) return null;
    return {batchHash, names, pairs, manifest: path.relative(root, "assets/history/_review/targeted_source_refresh.json").replaceAll("\\", "/")};
  } catch { return null; }
}

// A small number of S15 terminal records were written before failure.engineContract
// became mandatory. This compatibility route is intentionally narrower than the
// ordinary committed-engine check: it proves the old lineage and the live S14/S15
// boundary from independent runtime artifacts, then authorizes only a supervisor-owned
// retry under the newly committed contract. It never edits or synthesizes the old failure.
export function legacyS15FailureProvenanceEligibility({root, job, failure = job?.state?.failure, authority} = {}) {
  const state = job?.state || {};
  const reject = reason => ({eligible: false, reason});
  const exactMessage = "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld";
  if (!root || !job?.episode || state.status !== "failed-nonretryable" || state.lastProgressStage !== "S14")
    return reject("legacy S15 recovery requires the failed S15/S14 boundary");
  if (failure?.stage !== "S15" || failure?.classification !== "review-resourcing-exhausted" || failure?.message !== exactMessage)
    return reject("legacy S15 recovery requires the exact typed S15 terminal failure");
  if (failure.engineContract?.commit)
    return reject("legacy S15 recovery applies only when engine provenance is absent");
  if (!hasProductionRecoveryAuthority(authority))
    return reject("legacy S15 recovery requires explicit production-recovery capability");
  const parseTime = value => typeof value === "number" ? value : Date.parse(value || 0);
  const failureAt = parseTime(failure.recordedAt);
  const authorityAt = parseTime(authority.pinnedAt);
  if (!Number.isFinite(failureAt) || !Number.isFinite(authorityAt) || authorityAt <= failureAt)
    return reject("legacy S15 recovery requires a newer authorized contract");

  const prior = state.terminalRecovery;
  const priorFailureAt = parseTime(prior?.failureRecordedAt);
  const priorAuthorityAt = parseTime(prior?.authorityPinnedAt);
  if (prior?.stage !== "S15" || prior.failureEngineCommit !== null ||
      !prior.authorityCommit || prior.authorityCommit === authority.commit ||
      !/^[a-f0-9]{64}$/i.test(String(prior.failureFingerprint || "")) ||
      !Number.isFinite(priorFailureAt) || !Number.isFinite(priorAuthorityAt) || priorFailureAt >= priorAuthorityAt)
    return reject("legacy S15 recovery lacks an older provenance-less recovery lineage");

  try {
    const cursor = readJson(path.join(root, "build", "episode_cursor.json"));
    const requiredNow = cursor?.contextFiles?.requiredNow;
    const cursorIsExact = cursor?.episode === job.episode &&
      cursor.stage?.id === "S15" && cursor.stage?.status === "FAILED_RETRYABLE" &&
      cursor.stage?.nextStageId === "S16" && cursor.recovery?.lastValidCompleted?.id === "S14" &&
      cursor.recovery?.episodeEvidenceValid === true && cursor.recovery?.engineGateReady === true &&
      state.lastProgressStage === "S14" &&
      Array.isArray(requiredNow) &&
      requiredNow.includes("assets/history/_review/selections.json") &&
      requiredNow.includes("assets/history/_review/review_attestation.json");
    if (!cursorIsExact)
      return reject("legacy S15 recovery requires current S15 cursor state with valid S14 evidence");

    const candidates = readJson(path.join(root, "assets", "history", "_review", "candidates.json"));
    const selections = readJson(path.join(root, "assets", "history", "_review", "selections.json"));
    const gapFile = path.join(root, String(failure.gapFile || "assets/history/_review/shortlist_gaps.json").replaceAll("\\", "/"));
    const gaps = readJson(gapFile);
    const batchHash = String(failure.batchHash || "");
    if (!/^[a-f0-9]{64}$/i.test(batchHash) || candidates?.episode !== job.episode || candidates?.batchHash !== batchHash ||
        selections?.episode && selections.episode !== job.episode || selections?.batchHash !== batchHash ||
        gaps?.episode !== job.episode || gaps?.batchHash !== batchHash || !Array.isArray(gaps?.gaps) ||
        state.qualityGapRecovery?.batchHash !== batchHash)
      return reject("legacy S15 recovery requires current hash-bound candidate, selection, and gap evidence");

    // The current cursor/S14 boundary is the authoritative no-downstream-conflict proof.
    // Historical S15 records may remain in the journal; only active/current progress can
    // conflict with this recovery claim.
    const journalFile = path.join(root, "build", "stage_journal.json");
    if (fs.existsSync(journalFile)) {
      const journal = readJson(journalFile);
      const active = journal?.active;
      if (active && Object.keys(active).length > 0 && active.episode === job.episode && active.stage && active.stage !== "S15")
        return reject("legacy S15 recovery conflicts with active later-stage evidence");
    }
    return {
      eligible: true,
      reason: "bounded S15 legacy provenance recovery",
      failureFingerprint: crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex"),
      legacyProvenance: {
        kind: "legacy-s15-failure-provenance",
        failureFingerprint: crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex"),
        failureRecordedAt: failure.recordedAt,
        priorRecoveryFingerprint: prior.failureFingerprint,
        priorAuthorityCommit: prior.authorityCommit,
        newAuthorityCommit: authority.commit,
        authorityPinnedAt: new Date(authorityAt).toISOString(),
        batchHash,
        cursorStage: "S15",
        lastValidCompleted: "S14",
        s14EvidenceValid: true,
        noLaterStageConflict: true,
      },
    };
  } catch {
    return reject("legacy S15 recovery evidence is unavailable or malformed");
  }
}

export function terminalRepairEligibility(job, authority, context = {}) {
  const state = job?.state || {};
  let failure = state.failure || job?.failure;
  let workflowClaimFailureCompatibility = null;
  const reconstructedTargetedSourceReplenishmentFailure = reconstructTargetedSourceReplenishmentFailure({job, root: context.root});
  if (reconstructedTargetedSourceReplenishmentFailure) failure = reconstructedTargetedSourceReplenishmentFailure;
  if (state.terminalRecovery?.reason === "bounded S15 targeted source-refresh artifact follow-up") {
    const reconstructedFollowupFailure = targetedSourceRefreshFollowupFailure({job});
    if (reconstructedFollowupFailure?.batchHash || reconstructedFollowupFailure?.stage === "S14") failure = reconstructedFollowupFailure;
  }
  let reconstructedManifestFailure = false;
  // A typed-recovery claim can fail closed after preserving the real current-batch S15
  // failure in history. Reconstruct only that exact prior failure when the live candidate
  // batch proves the same scope; unrelated engine errors remain ineligible.
  if (failure?.classification === "engine-not-ready" && failure?.stage === "S15" && failure?.message === "typed review-gap recovery manifest is missing or not current") {
    try {
      const candidates = readJson(path.join(context.root, "assets/history/_review/candidates.json"));
      const prior = [...(state.failureHistory || [])].reverse().find(entry => entry?.stage === "S15" && entry?.classification === "review-resourcing-exhausted" && entry?.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" && entry?.batchHash === candidates?.batchHash);
      if (prior && candidates?.episode === job?.episode) {
        failure = prior;
        reconstructedManifestFailure = true;
      }
    } catch { /* retain the real engine-not-ready failure */ }
  }
  // A recovery workflow can fail before the reviewer package runs when an older supervisor
  // left its durable S15 workflow order in FAILED. Reconstruct only the preserved typed review
  // boundary for the exact continuation receipt; the new recovery-tokenized workflow order will
  // then be a distinct, restart-safe unit under the next committed engine.
  if (failure?.classification === "workflow-order-not-ready" && failure?.stage === "S15" &&
      state.terminalRecovery?.reason === "bounded S15 targeted source review continuation") {
    const prior = [...(state.failureHistory || [])].reverse().find(entry =>
      entry?.stage === "S15" && entry?.classification === "review-resourcing-exhausted" &&
      entry?.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
      (!failure.batchHash || entry.batchHash === failure.batchHash));
    if (prior) failure = prior;
  }
  if (failure?.classification === "workflow-order-claim-failed" && failure?.stage === "S15") {
    workflowClaimFailureCompatibility = workflowOrderClaimFailureEligibility({root: context.root, job, failure});
    if (workflowClaimFailureCompatibility) failure = workflowClaimFailureCompatibility.failure;
  }
  if (state.status !== "failed-nonretryable" || !failure?.stage || failure.classification === "invalid-manifest")
    return {eligible: false, reason: "not a stage-scoped production terminal failure"};
  if (!authority?.ok) return {eligible: false, reason: "no machine-authorized committed reapproval"};
  if (isCursorProjectionOnlyAuthority(authority))
    return {eligible: false, reason: "cursor projection repair does not authorize terminal recovery"};
  const failureFingerprint = crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex");
  // A completed source continuation publishes an exact fresh-candidate review frontier. Check it
  // before any source-replenishment projection so the same terminal failure cannot reopen S12-S14.
  const targetedSourceReviewContinuation = targetedSourceReviewContinuationEligibility({root: context.root, job, failure});
  if (targetedSourceReviewContinuation && ["bounded S15 targeted source replenishment", "bounded S15 targeted source replenishment continuation", "bounded S15 targeted source review continuation"].includes(state.terminalRecovery?.reason) &&
      state.terminalRecovery.authorityCommit && state.terminalRecovery.authorityCommit !== authority.commit && hasProtectedApprovalAuthority(authority)) {
    return {
      eligible: true,
      reason: "bounded S15 targeted source review continuation",
      failureFingerprint,
      targetedSourceReviewContinuation,
      workflowClaimFailureCompatibility,
      recoveryContract: state.terminalRecovery?.reason === "bounded S15 targeted source replenishment continuation"
        ? S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT
        : (targetedSourceReviewContinuation.recoveryContract || S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT),
    };
  }
  const activeTargetedSourceReplenishment = targetedSourceReplenishmentRecoveryMigrationScope({root: context.root, job});
  if (activeTargetedSourceReplenishment && state.terminalRecovery?.reason === "bounded S15 targeted source replenishment" &&
      state.terminalRecovery.authorityCommit && hasProtectedApprovalAuthority(authority)) {
    return {
      eligible: true,
      reason: "bounded S15 targeted source replenishment",
      failureFingerprint: state.terminalRecovery.failureFingerprint || activeTargetedSourceReplenishment.fingerprint,
      targetedSourceReplenishment: activeTargetedSourceReplenishment,
      recoveryContract: S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT,
    };
  }
  const targetedSourceReplenishmentContinuation = targetedSourceReplenishmentContinuationEligibility({root: context.root, job, failure});
  if (targetedSourceReplenishmentContinuation && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "targeted source replenishment continuation requires a newer engine commit"};
    if (failure.engineContract?.commit && failure.engineContract.commit === authority.commit)
      return {eligible: false, reason: "targeted source replenishment continuation requires a distinct recovery contract"};
    if (state.terminalRecovery?.authorityCommit === authority.commit)
      return {eligible: false, reason: "targeted source replenishment continuation already attempted under this authority"};
    return {eligible: true, reason: "bounded S15 targeted source replenishment continuation", failureFingerprint, targetedSourceReplenishmentContinuation, recoveryContract: S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT};
  }
  const recoveries = [...(state.terminalRecoveryHistory || []), ...(state.terminalRecovery ? [state.terminalRecovery] : [])];
  if (recoveries.some(prior => prior?.attemptedAt && prior.failureFingerprint === failureFingerprint && prior.authorityCommit === authority.commit))
    return {eligible: false, reason: "terminal recovery already attempted for this failure/authority pair"};
  const legacyS15 = legacyS15FailureProvenanceEligibility({root: context.root, job, failure, authority});
  if (legacyS15.eligible)
    return legacyS15;
  const targetedSourceReplenishmentArtifactFailure = failure.stage === "S14" &&
    failure.message === "history:strips exit: exit 1" &&
    state.lastProgressStage === "S14" &&
    state.terminalRecovery?.reason === "bounded S15 targeted source replenishment" &&
    state.terminalRecoveryProgress?.failedStage === "targeted-source-replenishment-artifacts" &&
    Array.isArray(state.terminalRecoveryProgress?.completedStageIds) &&
    ["S12", "S13", "S14"].every(stageId => state.terminalRecoveryProgress.completedStageIds.includes(stageId));
  if (targetedSourceReplenishmentArtifactFailure && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "reapproval predates targeted source replenishment artifact failure"};
    if (state.terminalRecovery.authorityCommit === authority.commit)
      return {eligible: false, reason: "targeted source replenishment artifact retry already attempted under this authority"};
    return {eligible: true, reason: "bounded S15 targeted source replenishment artifact retry", failureFingerprint};
  }
  const knownS05TranscriptionFailure = failure.stage === "S05" &&
    failure.classification === "nonretryable" &&
    failure.message === "transcribe exit: exit 1";
  if (knownS05TranscriptionFailure && hasProtectedApprovalAuthority(authority))
    return {eligible: true, reason: "bounded S05 transcription retry", failureFingerprint};
  const knownS11BridgeLaunchFailure = failure.stage === "S11" &&
    failure.classification === "nonretryable" &&
    failure.message === "OpenCode worker bridge exited 1 without a result sidecar";
  if (knownS11BridgeLaunchFailure && hasProtectedApprovalAuthority(authority))
    return {eligible: true, reason: "bounded S11 OpenCode bridge recovery", failureFingerprint};
  const knownS11PacketScopeFailure = failure.stage === "S11" &&
    failure.classification === "engineering-repair-required" &&
    failure.message === "reasoning changed files outside its declared writable artifact scope";
  if (knownS11PacketScopeFailure && hasProtectedApprovalAuthority(authority))
    return {eligible: true, reason: "bounded S11 isolated review-packet recovery", failureFingerprint};
  const knownS15ReviewFailure = failure.stage === "S15" &&
    failure.classification === "nonretryable" &&
    (failure.message === "media:review:llm exit: exit 1" ||
      failure.message === "media:review:llm exit: exit 3" ||
      // Windows reports a force-terminated Node child as unsigned 0xFFFFFFFF.
      // Treat only this exact S15 review boundary as the known interrupted
      // transport case; arbitrary non-zero exits remain fail-closed.
      failure.message === "media:review:llm exit: exit 4294967295");
  if (knownS15ReviewFailure && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    // A committed AUTO producer repair may be self-repinned after the protected user gate but
    // before this terminal failure is observed.  Treat that logged, exact-HEAD auto approval as
    // newer recovery authority for this known S15 writer failure; the protected baseline remains
    // unchanged and the one-shot failure fingerprint still prevents repeat attempts.  Do not
    // generalize this to arbitrary failures or to an unrecorded/older AUTO approval.
    const autoApprovalAt = Date.parse(authority.autoApprovalAt || 0);
    const autoRepairAfterFailure = authority.autoRepinnedCommit === authority.commit &&
      Number.isFinite(autoApprovalAt) && Number.isFinite(terminalFailureAt) && autoApprovalAt > terminalFailureAt;
    // A review exit can be terminalized after the approved engine has already
    // produced new deterministic materialization progress (the adaptive
    // frontier is intentionally a separate stage). Permit exactly one normal
    // retry for that post-S14 boundary; the durable recovery fingerprint still
    // prevents a second attempt under the same authority. Older failures and
    // any retry-bearing S15 state continue to require a newer engine contract.
    const sameAuthorityPostS14 = failure.engineContract?.commit === authority.commit &&
      state.lastProgressStage === "S14" &&
      (state.counters?.S15?.retries || 0) === 0 &&
      (!state.terminalRecovery ||
        (typeof state.terminalRecovery.failureFingerprint === "string" &&
          state.terminalRecovery.failureFingerprint !== failureFingerprint)) &&
      Number.isFinite(terminalFailureAt) && terminalFailureAt > authority.pinnedAt;
    if (sameAuthorityPostS14)
      return {eligible: true, reason: "bounded S15 post-materialization retry", failureFingerprint};
    if (!Number.isFinite(terminalFailureAt) || (authority.pinnedAt <= terminalFailureAt && !autoRepairAfterFailure))
      return {eligible: false, reason: "reapproval predates terminal failure"};
    if (!failure.engineContract?.commit || failure.engineContract.commit === authority.commit)
      return {eligible: false, reason: "S15 recovery requires a newer engine commit"};
    return {eligible: true, reason: autoRepairAfterFailure ? "bounded S15 AUTO producer recovery" : ((failure.message.endsWith("exit 3") || failure.message.endsWith("exit 4294967295")) ? "bounded S15 review transport recovery" : "bounded S15 spend-ledger recovery"), failureFingerprint};
  }
  const knownS15TerminalPartialFailure = failure.stage === "S15" &&
    failure.classification === "nonretryable" &&
    failure.message === "media:review:resolve-gaps-terminal exit: exit 1" &&
    state.qualityGapRecovery?.terminalMissRecovery?.status === "failed";
  if (knownS15TerminalPartialFailure && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "reapproval predates terminal partial-write failure"};
    if (state.terminalRecovery?.authorityCommit === authority.commit)
      return {eligible: false, reason: "terminal partial-write recovery already attempted under this authority"};
    const targetedArchiveRefresh = targetedSourceRefreshEligibility({root: context.root, job, failure});
    if (targetedArchiveRefresh?.wideningKind === "public-domain-archive-evidence")
      return {eligible: true, reason: "bounded S15 targeted source refresh", failureFingerprint, targetedSourceRefresh: targetedArchiveRefresh};
    return {eligible: true, reason: "bounded S15 terminal partial-write recovery", failureFingerprint};
  }
  const knownS15QualityExhaustion = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    state.terminalRecovery?.reason !== "bounded S15 distinct assignment continuation" &&
    /^review-quality widening budget exhausted after \d+\/\d+ bounded cycle\(s\);/.test(String(failure.message || ""));
  if (knownS15QualityExhaustion && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    const coverageRecovery = state.qualityGapRecovery?.coverageRecovery;
    const providerCoverageDefer = state.qualityGapRecovery?.coverageIncomplete === true &&
      Number.isFinite(Number(coverageRecovery?.attempts)) &&
      Number.isFinite(Number(coverageRecovery?.maxAttempts)) &&
      Number(coverageRecovery.attempts) >= Number(coverageRecovery.maxAttempts) &&
      state.qualityGapRecovery?.terminalMissRecovery?.status !== "completed" &&
      !state.terminalRecoveryProgress?.deferredAt;
    // A prior S15 provider outage can leave a mixed batch looking like quality exhaustion after
    // the sparse marker was consumed. Reopen only that exact typed boundary under a newer
    // protected contract so the supervisor parks the transport frontier instead of terminalizing
    // semantic/assignment residuals or replaying S12.
    if (providerCoverageDefer) {
      if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
        return {eligible: false, reason: "reapproval predates terminal provider-coverage failure"};
      if (!failure.engineContract?.commit || failure.engineContract.commit === authority.commit)
        return {eligible: false, reason: "S15 provider-coverage defer requires a newer engine commit"};
      return {eligible: true, reason: "bounded S15 provider-coverage defer", failureFingerprint};
    }
    // A bounded quality stop is already a typed residual boundary.  When the failing
    // stage records the exact approved engine that produced it, consume the existing
    // sparse residual route under that same authority; do not force a new gate merely
    // because the stage ended after the baseline was pinned.  Legacy failures without
    // this witness still require a newer authority, preserving the old fail-closed rule.
    const qualityMeta = state.qualityGapRecovery;
    const typedResidualReady = qualityMeta?.exhausted === true &&
      typeof qualityMeta.gapFile === "string" &&
      !qualityMeta.typedRecovery?.status &&
      qualityMeta.terminalMissRecovery?.status !== "completed" &&
      state.terminalRecovery?.authorityCommit !== authority.commit;
    const sameApprovedEngine = typedResidualReady &&
      failure.engineContract?.commit === authority.commit &&
      Number.isFinite(terminalFailureAt) && Number.isFinite(authority.pinnedAt) &&
      terminalFailureAt >= authority.pinnedAt;
    const newerTypedAuthority = typedResidualReady &&
      Number.isFinite(terminalFailureAt) && Number.isFinite(authority.pinnedAt) &&
      authority.pinnedAt > terminalFailureAt;
    if (sameApprovedEngine || newerTypedAuthority)
      return {eligible: true, reason: "bounded S15 typed residual queue boundary", failureFingerprint};
    if (!Number.isFinite(terminalFailureAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "reapproval predates terminal review-quality failure"};
    if (failure.engineContract?.commit && failure.engineContract.commit === authority.commit)
      return {eligible: false, reason: "S15 review-quality recovery requires a newer engine commit"};
    return {eligible: true, reason: "bounded S15 review-quality recovery", failureFingerprint};
  }
  const targetedSourceRefreshFollowup = targetedSourceRefreshFollowupEligibility({root: context.root, job, failure});
  if (targetedSourceRefreshFollowup && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "targeted source-refresh artifact follow-up requires a newer engine commit"};
    if (failure.engineContract?.commit && failure.engineContract.commit === authority.commit)
      return {eligible: false, reason: "targeted source-refresh artifact follow-up requires a distinct recovery contract"};
    return {eligible: true, reason: "bounded S15 targeted source-refresh artifact follow-up", failureFingerprint, targetedSourceRefreshFollowup};
  }
  const targetedSourceRefreshLedgerMiss = targetedSourceRefreshLedgerMissEligibility({root: context.root, job, failure});
  if (targetedSourceRefreshLedgerMiss && hasProtectedApprovalAuthority(authority)) {
    if (failure.message === "typed review-gap recovery manifest is missing or not current") {
      if (state.terminalRecovery?.authorityCommit === authority.commit)
        return {eligible: false, reason: "targeted source-refresh ledger-miss manifest repair already attempted under this authority"};
      return {eligible: true, reason: "bounded S15 targeted source-refresh ledger-miss continuation", failureFingerprint, targetedSourceRefreshLedgerMiss};
    }
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "targeted source-refresh ledger-miss continuation requires a newer engine commit"};
    if (failure.engineContract?.commit && failure.engineContract.commit === authority.commit)
      return {eligible: false, reason: "targeted source-refresh ledger-miss continuation requires a distinct recovery contract"};
    return {eligible: true, reason: "bounded S15 targeted source-refresh ledger-miss continuation", failureFingerprint, targetedSourceRefreshLedgerMiss};
  }
  const sourceRefreshLedgerHydrationReconciliation = sourceRefreshLedgerHydrationReconciliationEligibility({root: context.root, job, failure});
  if (sourceRefreshLedgerHydrationReconciliation && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "source-refresh ledger hydration reconciliation requires a newer engine commit"};
    return {eligible: true, reason: "bounded S15 source-refresh ledger hydration reconciliation", failureFingerprint, sourceRefreshLedgerHydrationReconciliation};
  }
  const sourceRefreshGapProjectionRepair = sourceRefreshGapProjectionRepairEligibility({root: context.root, job, failure});
  if (sourceRefreshGapProjectionRepair && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "source-refresh gap projection repair requires a newer engine commit"};
    if (failure.engineContract?.commit && failure.engineContract.commit === authority.commit)
      return {eligible: false, reason: "source-refresh gap projection repair requires a distinct recovery contract"};
    return {eligible: true, reason: "bounded S15 source-refresh gap projection repair", failureFingerprint, sourceRefreshGapProjectionRepair};
  }
  const targetedSourceRefresh = targetedSourceRefreshEligibility({root: context.root, job, failure});
  if (targetedSourceRefresh && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "targeted source refresh requires a newer engine commit"};
    if (failure.engineContract?.commit && failure.engineContract.commit === authority.commit)
      return {eligible: false, reason: "targeted source refresh requires a distinct recovery contract"};
    return {eligible: true, reason: "bounded S15 targeted source refresh", failureFingerprint, targetedSourceRefresh};
  }
  const targetedSourceReplenishment = targetedSourceReplenishmentEligibility({root: context.root, job, failure});
  if (targetedSourceReplenishment && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "targeted source replenishment requires a newer engine commit"};
    if (failure.engineContract?.commit && failure.engineContract.commit === authority.commit)
      return {eligible: false, reason: "targeted source replenishment requires a distinct recovery contract"};
    return {eligible: true, reason: "bounded S15 targeted source replenishment", failureFingerprint, targetedSourceReplenishment};
  }
  const actionSourceRepair = actionSourceRepairEligibility({root: context.root, job, failure});
  if (actionSourceRepair && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "action-source repair requires a newer engine commit"};
    return {eligible: true, reason: "bounded S15 action-source repair", failureFingerprint, actionSource: actionSourceRepair};
  }
  const knownS15MixedTerminalReclassification = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "terminal review-quality recovery was already attempted for this candidate batch" &&
    state.qualityGapRecovery?.terminalMissRecovery?.status === "failed";
  if (knownS15MixedTerminalReclassification && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "reapproval predates mixed-gap terminal reclassification"};
    return {eligible: true, reason: "bounded S15 mixed-gap reclassification", failureFingerprint};
  }
  const noDownstreamResidualRecovery = Number(state.qualityGapRecovery?.typedRecovery?.assignmentActionAttempts || 0) === 0 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) === 0;
  // Checkpoint recovery is an independent continuation for a still-open, current-batch
  // REVIEW_NOT_COMPLETED frontier.  A prior bounded assignment/action pass may have consumed
  // its own queue while leaving this review frontier untouched; treating those counters as a
  // global veto strands the exact checkpoint behind a truthful terminal stop.  Keep the
  // reopened scope one-shot, current-batch, provider-free and action-free so this cannot become
  // generic S15 replay or erase the separate assignment residual.
  const checkpointReviewFrontierRecovery = (
    noDownstreamResidualRecovery &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    failure.gapTaxonomy?.reviewNotCompleted >= 100
  ) || (
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    failure.gapTaxonomy?.reviewNotCompleted >= 100 &&
    Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) === 0 &&
    Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) === 0 &&
    Number(failure.gapTaxonomy?.providerDeferred || 0) === 0 &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.repairAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.frontierOnlyAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerHydrationAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.assignmentActionAttempts || 0) <= 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) <= 1 &&
    (!Array.isArray(state.qualityGapRecovery?.typedQueues?.actionWindow) || state.qualityGapRecovery.typedQueues.actionWindow.length === 0) &&
    !state.deferredWorker &&
    !state.qualityGapRecovery?.transportDeferred &&
    failure.batchHash === state.qualityGapRecovery?.batchHash &&
    (() => {
      if (!context.root || !job.episode || !state.qualityGapRecovery?.batchHash) return false;
      try {
        const candidates = readJson(path.join(context.root, "assets", "history", "_review", "candidates.json"));
        return candidates?.episode === job.episode && candidates?.batchHash === state.qualityGapRecovery.batchHash;
      } catch { return false; }
    })()
  );
  const exactFrontierScope = exactFrontierScopeRecovery({root: context.root, job, failure});
  const typedFrontierExhaustionRepair = noDownstreamResidualRecovery && failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.repairAttempts || 0) < 1;
  const typedFrontierOnlyRepair = noDownstreamResidualRecovery && failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.repairAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.frontierOnlyAttempts || 0) < 1;
  const typedLedgerHydrationRepair = noDownstreamResidualRecovery && failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.repairAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.frontierOnlyAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerHydrationAttempts || 0) < 1;
  // Ledger hydration deliberately makes no provider calls. If exact current-batch
  // candidates still have a ledger miss afterward, permit one targeted review pass
  // for those rows only. This is not acquisition, widening, or a semantic-budget
  // reset; the existing frontier builder binds the exact candidate identities.
  const typedLedgerMissReviewRepair = noDownstreamResidualRecovery && failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.repairAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.frontierOnlyAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerHydrationAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerMissReviewAttempts || 0) < 1 &&
    Number(failure.gapTaxonomy?.rawKinds?.review_failed || 0) > 0 &&
    Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) === 0 &&
    Number(failure.gapTaxonomy?.providerDeferred || 0) === 0 &&
    !state.deferredWorker &&
    !state.qualityGapRecovery?.transportDeferred &&
    state.qualityGapRecovery?.terminalMissRecovery?.status !== "completed" &&
    !state.qualityGapRecovery?.outcomeRebind?.newBatchHash &&
    failure.batchHash === state.qualityGapRecovery?.batchHash &&
    (() => {
      if (!context.root || !job.episode || !state.qualityGapRecovery?.batchHash) return false;
      try {
        const candidates = readJson(path.join(context.root, "assets", "history", "_review", "candidates.json"));
        return candidates?.episode === job.episode && candidates?.batchHash === state.qualityGapRecovery.batchHash;
      } catch { return false; }
    })();
  const typedLedgerMissScopeCorrectionRepair = noDownstreamResidualRecovery && failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.repairAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.frontierOnlyAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerHydrationAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerMissReviewAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerMissScopeCorrectionAttempts || 0) < 1 &&
    state.terminalRecovery?.reason === "bounded S15 targeted ledger-miss review" &&
    Number(failure.gapTaxonomy?.rawKinds?.review_failed || 0) > 0 &&
    Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) === 0 &&
    Number(failure.gapTaxonomy?.providerDeferred || 0) === 0 &&
    !state.deferredWorker &&
    !state.qualityGapRecovery?.transportDeferred &&
    state.qualityGapRecovery?.terminalMissRecovery?.status !== "completed" &&
    !state.qualityGapRecovery?.outcomeRebind?.newBatchHash &&
    failure.batchHash === state.qualityGapRecovery?.batchHash &&
    (() => {
      if (!context.root || !job.episode || !state.qualityGapRecovery?.batchHash) return false;
      try {
        const candidates = readJson(path.join(context.root, "assets", "history", "_review", "candidates.json"));
        return candidates?.episode === job.episode && candidates?.batchHash === state.qualityGapRecovery.batchHash;
      } catch { return false; }
    })();
  const typedCheckpointRebuildRepair = checkpointReviewFrontierRecovery &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.repairAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.frontierOnlyAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerHydrationAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointRebuildAttempts || 0) < 1;
  const typedCheckpointMarkerRepair = checkpointReviewFrontierRecovery &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.repairAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.frontierOnlyAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerHydrationAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointRebuildAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointMarkerAttempts || 0) < 1;
  const typedCheckpointMarkerReplay = checkpointReviewFrontierRecovery &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.repairAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.frontierOnlyAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerHydrationAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointRebuildAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointMarkerAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointMarkerReplayAttempts || 0) < 1;
  const typedActionWindowRepair = failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) > 0 &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.repairAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.frontierOnlyAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerHydrationAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointRebuildAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointMarkerAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointMarkerReplayAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) < 1;
  // Assignment capacity and temporal-window evidence remain independent work after the generic
  // semantic frontier is exhausted. Give them one sparse pass without reopening semantic rows.
  const typedAssignmentActionRepair = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    state.lastProgressStage === "S14" &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.assignmentActionAttempts || 0) < 1 &&
    (Number(failure.gapTaxonomy?.globalAssignmentConflict || 0) > 0 || Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) > 0) &&
    Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) === 0 &&
    Number(failure.gapTaxonomy?.providerDeferred || 0) === 0 &&
    Number(failure.gapTaxonomy?.reviewNotCompleted || 0) === 0 &&
    (state.terminalRecovery?.reason === "bounded S15 targeted ledger-miss scope correction" ||
      (state.terminalRecovery?.reason === "bounded S15 sparse provider-coverage repair" &&
        state.qualityGapRecovery?.reconciliation?.status === "scope-violation-interrupted" &&
        state.qualityGapRecovery?.reconciliation?.batchHash === failure.batchHash) ||
      (reconstructedManifestFailure && state.terminalRecovery?.reason === "bounded S15 assignment/action residual recovery")) &&
    !state.deferredWorker &&
    !state.qualityGapRecovery?.transportDeferred &&
    state.qualityGapRecovery?.terminalMissRecovery?.status !== "completed";
  const interruptedActionWindowRepair = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    state.lastProgressStage === "S14" &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.assignmentActionAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) < 1 &&
    Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) > 0 &&
    Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) === 0 &&
    Number(failure.gapTaxonomy?.providerDeferred || 0) === 0 &&
    Number(failure.gapTaxonomy?.reviewNotCompleted || 0) === 0 &&
    state.terminalRecovery?.reason === "bounded S15 assignment/action residual recovery" &&
    state.qualityGapRecovery?.reconciliation?.status === "scope-violation-interrupted" &&
    state.qualityGapRecovery?.reconciliation?.batchHash === failure.batchHash &&
    !state.deferredWorker &&
    !state.qualityGapRecovery?.transportDeferred &&
    state.qualityGapRecovery?.terminalMissRecovery?.status !== "completed";
  // The first action-only retry can be consumed before the provider scheduler actually emits a
  // request (for example when all eligible lanes are predicted unavailable). Reopen exactly that
  // current-batch action scope once, without resetting the action budget or widening any other
  // queue. A real provider attempt, transport defer, or rate-limit outcome must not use this path.
  const actionWindowNoProviderRetry = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    (state.lastProgressStage === "S14" || state.lastProgressStage === "S15") &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.assignmentActionAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowNoProviderAttempts || 0) < 1 &&
    Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) > 0 &&
    Number(failure.gapTaxonomy?.globalAssignmentConflict || 0) >= 0 &&
    Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) === 0 &&
    Number(failure.gapTaxonomy?.providerDeferred || 0) === 0 &&
    Number(failure.gapTaxonomy?.reviewNotCompleted || 0) === 0 &&
    state.terminalRecovery?.reason === "bounded S15 interrupted action-window recovery" &&
    state.qualityGapRecovery?.reconciliation?.status === "scope-violation-interrupted" &&
    state.qualityGapRecovery?.reconciliation?.batchHash === failure.batchHash &&
    !state.deferredWorker &&
    !state.qualityGapRecovery?.transportDeferred &&
    state.qualityGapRecovery?.terminalMissRecovery?.status !== "completed" &&
    failure.batchHash === state.qualityGapRecovery?.batchHash &&
    (() => {
      if (!context.root || !job.episode) return false;
      try {
        const yieldEvidence = latestMediaReviewYield(context.root, job.episode);
        const actionNames = (state.qualityGapRecovery?.typedQueues?.actionWindow || [])
          .map(row => row?.name).filter(Boolean).sort();
        const failedNames = [...new Set(yieldEvidence?.failedAllocationNames || [])].sort();
        const attemptedAt = Date.parse(state.terminalRecovery?.attemptedAt || 0);
        const recordedAt = Date.parse(yieldEvidence?.recordedAt || 0);
        return actionNames.length === Number(failure.gapTaxonomy.videoActionWindowMissing) &&
          actionNames.length > 0 &&
          yieldEvidence?.batchHash === failure.batchHash &&
          yieldEvidence?.status === "exit-1" &&
          yieldEvidence?.providerDispatches > 0 &&
          yieldEvidence?.providerCalls === 0 &&
          yieldEvidence?.providerRequestRows === 0 &&
          yieldEvidence?.successfulProviderRequests === 0 &&
          yieldEvidence?.transportFailures === 0 &&
          yieldEvidence?.rateLimitedAttempts === 0 &&
          Number.isFinite(attemptedAt) && Number.isFinite(recordedAt) && recordedAt > attemptedAt &&
          failedNames.length === actionNames.length &&
          failedNames.every((name, index) => name === actionNames[index]);
      } catch { return false; }
    })();
  // A no-provider action retry can also be consumed by the response-cache layer: the task
  // dispatches, but every result is served from an old JSON response whose temporal window is
  // unusable.  The reviewer now disables that cache for action-required video. Reopen exactly
  // this current action scope once so the fix can reach the provider; no semantic widening or
  // upstream materialization is inferred from the stale cache evidence.
  const actionWindowCacheBypassRetry = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    (state.lastProgressStage === "S14" || state.lastProgressStage === "S15") &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.assignmentActionAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowNoProviderAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.staleActionCheckpointAttempts || 0) < 1 &&
    Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) > 0 &&
    (Number(failure.gapTaxonomy?.reviewNotCompleted || 0) === Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) ||
      Number(failure.gapTaxonomy?.rawKinds?.review_not_completed || 0) === Number(failure.gapTaxonomy?.videoActionWindowMissing || 0)) &&
    Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) === 0 &&
    Number(failure.gapTaxonomy?.providerDeferred || 0) === 0 &&
    state.terminalRecovery?.reason === "bounded S15 action-window no-provider retry" &&
    state.qualityGapRecovery?.reconciliation?.status === "scope-violation-interrupted" &&
    state.qualityGapRecovery?.reconciliation?.batchHash === failure.batchHash &&
    !state.deferredWorker &&
    !state.qualityGapRecovery?.transportDeferred &&
    state.qualityGapRecovery?.terminalMissRecovery?.status !== "completed" &&
    failure.batchHash === state.qualityGapRecovery?.batchHash &&
    (() => {
      if (!context.root || !job.episode) return false;
      try {
        const yieldEvidence = latestMediaReviewYield(context.root, job.episode);
        const candidates = readJson(path.join(context.root, "assets", "history", "_review", "candidates.json"));
        const selections = readJson(path.join(context.root, "assets", "history", "_review", "selections.json"));
        const actionNames = (state.qualityGapRecovery?.typedQueues?.actionWindow || []).map(row => row?.name).filter(Boolean).sort();
        const failedNames = [...new Set(yieldEvidence?.failedAllocationNames || [])].sort();
        const attemptedAt = Date.parse(state.terminalRecovery?.attemptedAt || 0);
        const recordedAt = Date.parse(yieldEvidence?.recordedAt || 0);
        const noDurableVerdict = actionNames.every(name => !Array.isArray(selections?.candidateVerdicts?.[name]) || selections.candidateVerdicts[name].length === 0);
        const typedActionRows = actionNames.every(name => {
          const record = candidates?.items?.[name];
          return record?.mediaType === "video" && effectiveActionRequirement(record)?.mode === "required";
        });
        return candidates?.episode === job.episode && candidates?.batchHash === failure.batchHash &&
          selections?.batchHash === failure.batchHash && actionNames.length === Number(failure.gapTaxonomy.videoActionWindowMissing) && actionNames.length > 0 &&
          typedActionRows && noDurableVerdict && yieldEvidence?.batchHash === failure.batchHash && yieldEvidence?.status === "exit-1" &&
          yieldEvidence?.providerDispatches > 0 && yieldEvidence?.providerCalls === 0 && yieldEvidence?.providerRequestRows === 0 &&
          yieldEvidence?.successfulProviderRequests === 0 && yieldEvidence?.transportFailures === 0 && yieldEvidence?.rateLimitedAttempts === 0 &&
          Number.isFinite(attemptedAt) && Number.isFinite(recordedAt) && recordedAt > attemptedAt &&
          failedNames.length === actionNames.length && failedNames.every((name, index) => name === actionNames[index]);
      } catch { return false; }
    })();
  // When the exact action-only review reached providers and every current shortlist candidate
  // still lacked a usable interval, spend one final, strictly current-batch materialization
  // attempt on the best already-fetched candidate just outside each action shortlist.  This is
  // not provider coverage or semantic widening: it cannot query, alter S12/S13, or touch any
  // non-action beat.  The separate counter prevents a failed source from reopening the loop.
  const actionWindowPoolMaterializationRetry = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    (state.lastProgressStage === "S14" || state.lastProgressStage === "S15") &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.assignmentActionAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowNoProviderAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.staleActionCheckpointAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowPoolMaterializationAttempts || 0) < 1 &&
    Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) > 0 &&
    Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) === 0 &&
    Number(failure.gapTaxonomy?.providerDeferred || 0) === 0 &&
    Number(failure.gapTaxonomy?.reviewNotCompleted || 0) === 0 &&
    state.terminalRecovery?.reason === "bounded S15 action-window cache-bypass retry" &&
    state.qualityGapRecovery?.reconciliation?.status === "scope-violation-interrupted" &&
    state.qualityGapRecovery?.reconciliation?.batchHash === failure.batchHash &&
    !state.deferredWorker &&
    !state.qualityGapRecovery?.transportDeferred &&
    state.qualityGapRecovery?.terminalMissRecovery?.status !== "completed" &&
    failure.batchHash === state.qualityGapRecovery?.batchHash &&
    (() => {
      if (!context.root || !job.episode) return false;
      try {
        const yieldEvidence = latestMediaReviewYield(context.root, job.episode);
        const actionNames = (state.qualityGapRecovery?.typedQueues?.actionWindow || []).map(row => row?.name).filter(Boolean).sort();
        const failedNames = [...new Set(yieldEvidence?.failedAllocationNames || [])].sort();
        const attemptedAt = Date.parse(state.terminalRecovery?.attemptedAt || 0);
        const recordedAt = Date.parse(yieldEvidence?.recordedAt || 0);
        return actionNames.length === Number(failure.gapTaxonomy.videoActionWindowMissing) &&
          actionNames.length > 0 && yieldEvidence?.batchHash === failure.batchHash &&
          yieldEvidence?.status === "exit-1" && Number(yieldEvidence?.providerDispatches || 0) > 0 &&
          Number(yieldEvidence?.providerRequestRows || 0) > 0 && Number(yieldEvidence?.successfulProviderRequests || 0) > 0 &&
          Number(yieldEvidence?.transportFailures || 0) === 0 && Number(yieldEvidence?.rateLimitedAttempts || 0) === 0 &&
          Number.isFinite(attemptedAt) && Number.isFinite(recordedAt) && recordedAt > attemptedAt &&
          failedNames.length === actionNames.length && failedNames.every((name, index) => name === actionNames[index]);
      } catch { return false; }
    })();
  // A prior exact action-window recovery can be consumed by the authorization boundary before
  // the reviewer reaches a provider. A newer protected contract may reopen that same current
  // action scope once, but only with the original batch/lineage and never as generic replay.
  const actionWindowTransmissionRecovery = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    state.lastProgressStage === "S14" &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.assignmentActionAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) === 1 &&
    Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) > 0 &&
    Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) === 0 &&
    Number(failure.gapTaxonomy?.providerDeferred || 0) === 0 &&
    Number(failure.gapTaxonomy?.reviewNotCompleted || 0) === 0 &&
    state.terminalRecovery?.reason === "bounded S15 interrupted action-window recovery" &&
    state.qualityGapRecovery?.reconciliation?.status === "scope-violation-interrupted" &&
    state.qualityGapRecovery?.reconciliation?.batchHash === failure.batchHash &&
    !state.deferredWorker &&
    !state.qualityGapRecovery?.transportDeferred &&
    state.qualityGapRecovery?.terminalMissRecovery?.status !== "completed" &&
    typeof failure.batchHash === "string" && /^[a-f0-9]{64}$/i.test(failure.batchHash) &&
    failure.batchHash === state.qualityGapRecovery?.batchHash &&
    !(state.terminalRecoveryHistory || []).some(entry => entry?.reason === "bounded S15 action-window transmission recovery");
  // A provider-backed action-window recovery can reach the provider successfully while the
  // pre-repair native schema still admits an unusable interval. After the schema-bound repair,
  // reopen exactly that current action scope once. This is a recovery contract for the proven
  // admissibility defect, not a generic provider retry: the batch, action names, successful
  // transport receipt, and prior transmission-recovery lineage must all agree.
  const actionWindowAdmissibilityRepair = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    state.lastProgressStage === "S14" &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.assignmentActionAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowNoProviderAttempts || 0) === 0 &&
    Number(state.qualityGapRecovery?.typedRecovery?.staleActionCheckpointAttempts || 0) === 0 &&
    Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) > 0 &&
    Number(failure.gapTaxonomy?.rawKinds?.review_not_completed || 0) === Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) &&
    Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) === 0 &&
    Number(failure.gapTaxonomy?.providerDeferred || 0) === 0 &&
    Number(failure.gapTaxonomy?.reviewNotCompleted || 0) === 0 &&
    state.terminalRecovery?.reason === "bounded S15 action-window transmission recovery" &&
    !state.deferredWorker &&
    !state.qualityGapRecovery?.transportDeferred &&
    state.qualityGapRecovery?.terminalMissRecovery?.status !== "completed" &&
    typeof failure.batchHash === "string" && /^[a-f0-9]{64}$/i.test(failure.batchHash) &&
    failure.batchHash === state.qualityGapRecovery?.batchHash &&
    !(state.terminalRecoveryHistory || []).some(entry => entry?.reason === "bounded S15 action-window admissibility repair") &&
    (() => {
      if (!context.root || !job.episode) return false;
      try {
        const yieldEvidence = latestMediaReviewYield(context.root, job.episode);
        const actionNames = (state.qualityGapRecovery?.typedQueues?.actionWindow || [])
          .map(row => row?.name).filter(Boolean).sort();
        const failedNames = [...new Set(yieldEvidence?.failedAllocationNames || [])].sort();
        const attemptedAt = Date.parse(state.terminalRecovery?.attemptedAt || 0);
        const recordedAt = Date.parse(yieldEvidence?.recordedAt || 0);
        return actionNames.length === Number(failure.gapTaxonomy.videoActionWindowMissing) &&
          actionNames.length > 0 &&
          actionNames.length === failedNames.length &&
          failedNames.every((name, index) => name === actionNames[index]) &&
          yieldEvidence?.batchHash === failure.batchHash &&
          yieldEvidence?.status === "exit-1" &&
          yieldEvidence?.providerDispatches > 0 &&
          yieldEvidence?.providerRequestRows > 0 &&
          yieldEvidence?.successfulProviderRequests > 0 &&
          yieldEvidence?.transportFailures === 0 &&
          yieldEvidence?.rateLimitedAttempts === 0 &&
          Number.isFinite(attemptedAt) && Number.isFinite(recordedAt) && recordedAt > attemptedAt;
      } catch { return false; }
    })();
  // A newer action-intent classifier may correct only current-batch legacy cue-verb false
  // positives after the one assignment/action pass. Every current action-window residual must
  // change from required to contextual; otherwise this bridge stays closed.
  const typedLegacyActionIntentRepair = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    state.lastProgressStage === "S14" &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.assignmentActionAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) < 1 &&
    Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) > 0 &&
    Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) === 0 &&
    Number(failure.gapTaxonomy?.providerDeferred || 0) === 0 &&
    !state.deferredWorker &&
    !state.qualityGapRecovery?.transportDeferred &&
    (() => {
      if (!context.root || failure.batchHash !== state.qualityGapRecovery?.batchHash) return false;
      try {
        const candidates = readJson(path.join(context.root, "assets", "history", "_review", "candidates.json"));
        const selections = readJson(path.join(context.root, "assets", "history", "_review", "selections.json"));
        if (candidates?.episode !== job.episode || candidates?.batchHash !== failure.batchHash || selections?.batchHash !== failure.batchHash) return false;
        const names = Object.entries(selections?.assignmentState?.unresolvedDetails || {})
          .filter(([, row]) => row?.reason === "review_not_completed")
          .map(([name]) => name);
        if (names.length !== Number(failure.gapTaxonomy.videoActionWindowMissing)) return false;
        return names.every(name => {
          const record = candidates?.items?.[name];
          return record?.actionRequirement?.mode === "required" && effectiveActionRequirement(record)?.mode === "contextual";
        });
      } catch { return false; }
    })();
  const recoveryTargetsCurrentBatch = (recovery) => {
    if (!recovery?.failureRecordedAt || !failure?.batchHash) return false;
    const sourceFailure = [state.failure, ...(state.failureHistory || [])]
      .find(entry => entry?.recordedAt === recovery.failureRecordedAt);
    return sourceFailure?.stage === "S15" && sourceFailure?.batchHash === failure.batchHash;
  };
  const currentBatchDistinctRecoveries = recoveries.filter(recovery =>
    recovery?.reason === "bounded S15 distinct assignment continuation" &&
    recoveryTargetsCurrentBatch(recovery));
  // Ordinary S15 reconciliation persists the new gap taxonomy by replacing the older
  // controller projection. Recover only the exact already-authorized lineage from durable
  // failure/recovery history: one action-intent pass followed by exactly one distinct-
  // assignment claim for this batch. A second distinct claim makes this false, preserving
  // the cumulative two-pass ceiling without trusting erased counters.
  const reconstructedDistinctAssignmentBoundary =
    !state.qualityGapRecovery?.aggregateBoundary &&
    !state.qualityGapRecovery?.typedRecovery &&
    state.terminalRecovery?.reason === "bounded S15 distinct assignment continuation" &&
    currentBatchDistinctRecoveries.length === 1 &&
    recoveries.some(recovery =>
      recovery?.reason === "bounded S15 action-intent correction" &&
      recoveryTargetsCurrentBatch(recovery));
  // A completed assignment/action pass can expose one different solver-binding candidate after
  // the action rows are reconciled. Allow that exact unjudged, current-batch pair once more;
  // never reopen semantic rows, materialization, or a previously judged pair.
  const typedDistinctAssignmentContinuation = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    (failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" ||
      (/^review-quality widening budget exhausted after \d+\/\d+ bounded cycle\(s\); \d+ gap\(s\) remain in /.test(String(failure.message || "")) && state.terminalRecovery?.reason === "bounded S15 distinct assignment continuation")) &&
    state.lastProgressStage === "S14" &&
    ((state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
      state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
      Number(state.qualityGapRecovery?.typedRecovery?.assignmentActionAttempts || 0) === 1 &&
      Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) === 1) ||
      reconstructedDistinctAssignmentBoundary) &&
    Number(failure.gapTaxonomy?.globalAssignmentConflict || 0) > 0 &&
    Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) === 0 &&
    Number(failure.gapTaxonomy?.providerDeferred || 0) === 0 &&
    Number(failure.gapTaxonomy?.reviewNotCompleted || 0) === 0 &&
    ["bounded S15 action-intent correction", "bounded S15 distinct assignment continuation"].includes(state.terminalRecovery?.reason) &&
    !state.deferredWorker &&
    !state.qualityGapRecovery?.transportDeferred &&
    (() => {
      if (!context.root || failure.batchHash !== state.qualityGapRecovery?.batchHash) return false;
      try {
        const candidates = readJson(path.join(context.root, "assets", "history", "_review", "candidates.json"));
        const shortlistItems = readJson(path.join(context.root, "assets", "history", "_review", "shortlist.json"))?.items || {};
        const selections = readJson(path.join(context.root, "assets", "history", "_review", "selections.json"));
        if (candidates?.episode !== job.episode || candidates?.batchHash !== failure.batchHash || selections?.batchHash !== failure.batchHash) return false;
        const storedQueues = state.qualityGapRecovery?.typedQueues || {};
        const queues = Object.keys(storedQueues).length ? storedQueues : (() => {
          const gaps = readJson(path.join(context.root, "assets", "history", "_review", "shortlist_gaps.json"));
          if (gaps?.episode !== job.episode || gaps?.batchHash !== failure.batchHash || !Array.isArray(gaps?.gaps)) throw new Error("current typed gap evidence is unavailable");
          return buildTypedReviewGapQueues(gaps.gaps, candidates.items || {});
        })();
        const requests = buildTypedReviewRecoveryRequests({
          queues,
          candidateItems: candidates.items || {},
          shortlistItems,
          candidateVerdicts: selections?.candidateVerdicts || {},
          verifierExclusions: selections?.verifierExclusions || null,
          defaultReviewContract: selections?.reviewContractSha256 || "",
          includeSemantic: false,
        });
        if (requests.assignmentPairs.length !== 1 || requests.actionRows.length !== 0) return false;
        const pair = requests.assignmentPairs[0];
        if ((selections?.candidateVerdicts?.[pair.name] || []).some(row => row?.id === pair.candidateId)) return false;
        const materialization = assignmentRecoveryMaterializationPlan({root: context.root, batchHash: failure.batchHash, pairs: [pair], candidateItems: candidates.items || {}});
        return materialization.needsMaterialization === false && materialization.readyPairs?.length === 1;
      } catch { return false; }
    })();
  // A sparse frontier pass can legitimately discover a second, current-batch materialization
  // request after the prior ledger/frontier authority has already been consumed.  Reopen only
  // that exact continuation: the previous materialization completed, the new request is hash-
  // bound and current, no provider/review rows are missing, and the semantic frontier counters
  // remain at the ledger-hydration boundary.  This is not permission for another S15 replay or
  // any S12/S13 search; the existing S14 map-declared bridge consumes the request once.
  const typedFrontierMaterializationContinuation = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    failure.gapTaxonomy?.reviewNotCompleted === 0 &&
    state.materializationRecovery?.stage === "S14" &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.repairAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.frontierOnlyAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerHydrationAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointRebuildAttempts || 0) === 0 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointMarkerAttempts || 0) === 0 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointMarkerReplayAttempts || 0) === 0 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) === 0 &&
    state.terminalRecovery?.reason === "bounded S15 ledger-hydration frontier activation" &&
    state.qualityGapRecovery?.terminalMissRecovery?.status !== "completed" &&
    currentFrontierMaterializationContinuation({root: context.root, job, state});
  const priorPostFrontierContinuation = (state.terminalRecoveryHistory || []).some(entry =>
    entry?.reason === "bounded S15 post-frontier materialization continuation" ||
    entry?.reason === "bounded S15 post-frontier materialization follow-up");
  const typedFrontierMaterializationFollowup = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    failure.gapTaxonomy?.reviewNotCompleted === 0 &&
    state.materializationRecovery?.stage === "S14" &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.repairAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.frontierOnlyAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerHydrationAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointRebuildAttempts || 0) === 0 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointMarkerAttempts || 0) === 0 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointMarkerReplayAttempts || 0) === 0 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) === 0 &&
    state.terminalRecovery?.reason === "bounded S15 post-frontier materialization continuation" &&
    !priorPostFrontierContinuation &&
    state.qualityGapRecovery?.terminalMissRecovery?.status !== "completed" &&
    currentFrontierMaterializationContinuation({root: context.root, job, state});
  // The bounded action-window frontier may already have been consumed when a later canonical
  // plan restoration exposes API pools that were only stale-outcome-bound.  That is a distinct
  // local reconciliation, not permission for another S12/S14 search: require the exact exhausted
  // typed lineage, an unchanged S14 boundary, and no prior outcome-rebind receipt in job state.
  const typedOutcomeRebindRepair = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    state.lastProgressStage === "S14" &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    typeof state.qualityGapRecovery?.gapFile === "string" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.repairAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.frontierOnlyAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerHydrationAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointRebuildAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointMarkerAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointMarkerReplayAttempts || 0) === 1 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) === 1 &&
    !state.qualityGapRecovery?.outcomeRebind?.newBatchHash;
  // The current episode boundary is already fully exhausted for typed recovery, but it still
  // contains a safe image-only illustrative subset.  A newer protected contract may consume
  // that subset directly through the existing map-declared terminal bridge; assignment,
  // provider, evidence, and video gaps remain in the durable residual file.  This is deliberately
  // a one-shot authority check, never a generic S15 replay permission.
  const selectiveTerminalResidualRepair = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    state.lastProgressStage === "S14" &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    typeof state.qualityGapRecovery?.gapFile === "string" &&
    Number(failure.gapTaxonomy?.illustrativeImageTerminal || 0) > 0 &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    state.qualityGapRecovery?.terminalMissRecovery?.status !== "completed" &&
    !state.qualityGapRecovery?.outcomeRebind?.newBatchHash;
  // Consume only a pre-guard selective bridge that recorded no eligible image
  // gaps before the explicit illustrative-image count was enforced.  This exact
  // compatibility path returns to the bounded typed frontier; it is one-shot
  // because every typed counter must still be zero.
  const selectiveTerminalNoEligibleRecovery = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "selective terminal residual proof found no eligible illustrative image gaps" &&
    state.lastProgressStage === "S14" &&
    state.terminalRecovery?.reason === "bounded S15 selective terminal residual recovery" &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    typeof state.qualityGapRecovery?.gapFile === "string" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    Number(state.qualityGapRecovery?.typedRecovery?.repairAttempts || 0) === 0 &&
    Number(state.qualityGapRecovery?.typedRecovery?.frontierOnlyAttempts || 0) === 0 &&
    Number(state.qualityGapRecovery?.typedRecovery?.ledgerHydrationAttempts || 0) === 0 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointRebuildAttempts || 0) === 0 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointMarkerAttempts || 0) === 0 &&
    Number(state.qualityGapRecovery?.typedRecovery?.checkpointMarkerReplayAttempts || 0) === 0 &&
    Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) === 0 &&
    failure.gapTaxonomy?.illustrativeImageTerminal === 0 &&
    failure.gapTaxonomy?.providerCoverageIncomplete === 0 &&
    failure.gapTaxonomy?.providerDeferred === 0 &&
    failure.gapTaxonomy?.rightsOrTechnicalFailure === 0 &&
    failure.gapTaxonomy?.evidenceRequired === 0 &&
    failure.gapTaxonomy?.factualImageSourceRequired === 0 &&
    failure.gapTaxonomy?.reviewNotCompleted === 0 &&
    state.qualityGapRecovery?.coverageIncomplete !== true &&
    !state.deferredWorker &&
    !state.qualityGapRecovery?.transportDeferred &&
    failure.batchHash === state.qualityGapRecovery?.batchHash &&
    state.qualityGapRecovery?.terminalMissRecovery?.status !== "completed" &&
    !state.qualityGapRecovery?.outcomeRebind?.newBatchHash &&
    (() => {
      if (!context.root || !job.episode || !state.qualityGapRecovery?.batchHash) return false;
      try {
        const candidates = readJson(path.join(context.root, "assets", "history", "_review", "candidates.json"));
        return candidates?.episode === job.episode && candidates?.batchHash === state.qualityGapRecovery.batchHash;
      } catch { return false; }
    })();
  // The current typed boundary can still contain a small, re-derived provider-coverage
  // frontier even when the older producer taxonomy called every row semantic.  Permit one
  // sparse acquisition repair under a newer protected contract; the run path writes the exact
  // provider/query manifest and never replays the full S12 search.
  const sparseCoverageRepair = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
    state.lastProgressStage === "S14" &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    !state.qualityGapRecovery?.coverageRecovery?.completedAt &&
    ["bounded S15 post-frontier materialization follow-up", "bounded S15 distinct assignment continuation"].includes(state.terminalRecovery?.reason);
  if (sparseCoverageRepair && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "sparse coverage repair requires a newer engine commit"};
    return {eligible: true, reason: "bounded S15 sparse provider-coverage repair", failureFingerprint};
  }
  if (selectiveTerminalResidualRepair && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    const priorFrontierAttemptAt = Date.parse(state.terminalRecovery?.attemptedAt || 0);
    const sameAuthorityFrontierFollowup = state.terminalRecovery?.authorityCommit === authority.commit &&
      state.terminalRecovery?.reason === "bounded S15 typed frontier activation" &&
      Number.isFinite(priorFrontierAttemptAt) && Number.isFinite(terminalFailureAt) && terminalFailureAt >= priorFrontierAttemptAt;
    if (!sameAuthorityFrontierFollowup && (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt))
      return {eligible: false, reason: "selective terminal recovery requires a newer engine commit"};
    return {eligible: true, reason: "bounded S15 selective terminal residual recovery", failureFingerprint};
  }
  if (selectiveTerminalNoEligibleRecovery && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "typed continuation requires a newer committed engine contract"};
    return {eligible: true, reason: "bounded S15 typed frontier activation", failureFingerprint};
  }
  if (typedAssignmentActionRepair && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    // The ledger-miss scope correction is the immediately preceding bounded route for this
    // current-batch residual. When the resulting failure carries the exact same committed
    // engine contract and receipt lineage, continue once under that already-authorized
    // production-recovery claim. Keep the newer-commit requirement as the default for every
    // unbound, provenance-less, cross-authority, wrong-batch, or otherwise unrelated case.
    const priorScopeCorrectionAt = Date.parse(state.terminalRecovery?.attemptedAt || 0);
    const terminalRecoveryHistory = [
      ...(Array.isArray(state.terminalRecoveryHistory) ? state.terminalRecoveryHistory : []),
      state.terminalRecovery,
    ].filter(entry => entry && Number.isFinite(Date.parse(entry.attemptedAt || 0)));
    const interveningRecovery = terminalRecoveryHistory.some(entry => {
      const attemptedAt = Date.parse(entry.attemptedAt);
      return entry !== state.terminalRecovery && attemptedAt > priorScopeCorrectionAt && attemptedAt < terminalFailureAt;
    });
    const currentBatchHash = failure.batchHash;
    const hasCurrentBatch = typeof currentBatchHash === "string" && /^[a-f0-9]{64}$/i.test(currentBatchHash) &&
      currentBatchHash === state.qualityGapRecovery?.batchHash;
    const latestRecoveryAt = terminalRecoveryHistory.reduce((latest, entry) => Math.max(latest, Date.parse(entry.attemptedAt)), 0);
    const sameEngineCurrentBatchContinuation =
      failure.engineContract?.commit === authority.commit &&
      state.terminalRecovery?.authorityCommit === authority.commit &&
      state.terminalRecovery?.reason === "bounded S15 targeted ledger-miss scope correction" &&
      Number(state.qualityGapRecovery?.typedRecovery?.assignmentActionAttempts || 0) === 0 &&
      Number.isFinite(priorScopeCorrectionAt) && Number.isFinite(terminalFailureAt) &&
      terminalFailureAt > priorScopeCorrectionAt &&
      !interveningRecovery &&
      priorScopeCorrectionAt === latestRecoveryAt &&
      hasCurrentBatch;
    if (!sameEngineCurrentBatchContinuation &&
        (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt))
      return {eligible: false, reason: "assignment/action recovery requires a newer engine commit"};
    return {eligible: true, reason: "bounded S15 assignment/action residual recovery", failureFingerprint};
  }
  if (interruptedActionWindowRepair && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    const priorAssignmentActionAt = Date.parse(state.terminalRecovery?.attemptedAt || 0);
    const terminalRecoveryHistory = [...(state.terminalRecoveryHistory || []), ...(state.terminalRecovery ? [state.terminalRecovery] : [])];
    const interveningRecovery = terminalRecoveryHistory.some(entry => {
      const attemptedAt = Date.parse(entry?.attemptedAt || 0);
      return entry !== state.terminalRecovery && attemptedAt > priorAssignmentActionAt && attemptedAt < terminalFailureAt;
    });
    const latestRecoveryAt = terminalRecoveryHistory.reduce((latest, entry) => Math.max(latest, Date.parse(entry?.attemptedAt || 0)), 0);
    const currentBatchHash = failure.batchHash;
    const sameEngineCurrentBatchContinuation =
      failure.engineContract?.commit === authority.commit &&
      state.terminalRecovery?.authorityCommit === authority.commit &&
      state.terminalRecovery?.reason === "bounded S15 assignment/action residual recovery" &&
      Number(state.qualityGapRecovery?.typedRecovery?.assignmentActionAttempts || 0) === 1 &&
      Number(state.qualityGapRecovery?.typedRecovery?.actionWindowAttempts || 0) === 0 &&
      typeof currentBatchHash === "string" && /^[a-f0-9]{64}$/i.test(currentBatchHash) &&
      currentBatchHash === state.qualityGapRecovery?.batchHash &&
      Number.isFinite(priorAssignmentActionAt) && Number.isFinite(terminalFailureAt) &&
      terminalFailureAt > priorAssignmentActionAt &&
      priorAssignmentActionAt === latestRecoveryAt &&
      !interveningRecovery;
    if (!sameEngineCurrentBatchContinuation &&
        (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt))
      return {eligible: false, reason: "action-window recovery requires a newer engine commit"};
    return {eligible: true, reason: "bounded S15 interrupted action-window recovery", failureFingerprint};
  }
  if (actionWindowTransmissionRecovery && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "action-window transmission recovery requires a newer engine commit"};
    if (!failure.engineContract?.commit || failure.engineContract.commit === authority.commit)
      return {eligible: false, reason: "action-window transmission recovery requires a distinct engine commit"};
    return {eligible: true, reason: "bounded S15 action-window transmission recovery", failureFingerprint};
  }
  if (actionWindowAdmissibilityRepair && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "action-window admissibility repair requires a newer engine commit"};
    if (!failure.engineContract?.commit || failure.engineContract.commit === authority.commit)
      return {eligible: false, reason: "action-window admissibility repair requires distinct prior-attempt provenance"};
    return {eligible: true, reason: "bounded S15 action-window admissibility repair", failureFingerprint};
  }
  if (actionWindowNoProviderRetry && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "action-window no-provider retry requires a newer engine commit"};
    return {eligible: true, reason: "bounded S15 action-window no-provider retry", failureFingerprint};
  }
  if (actionWindowCacheBypassRetry && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "action-window cache-bypass retry requires a newer engine commit"};
    return {eligible: true, reason: "bounded S15 action-window cache-bypass retry", failureFingerprint};
  }
  if (actionWindowPoolMaterializationRetry && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "action-window existing-pool materialization requires a newer engine commit"};
    return {eligible: true, reason: "bounded S15 action-window existing-pool materialization", failureFingerprint};
  }
  if (typedLegacyActionIntentRepair && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "action-intent correction requires a newer engine commit"};
    return {eligible: true, reason: "bounded S15 action-intent correction", failureFingerprint};
  }
  if (typedDistinctAssignmentContinuation && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "distinct assignment continuation requires a newer engine commit"};
    return {eligible: true, reason: "bounded S15 distinct assignment continuation", failureFingerprint};
  }
  if (exactFrontierScope && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "exact frontier scope recovery requires a newer engine commit"};
    return {eligible: true, reason: "bounded S15 exact frontier scope recovery", failureFingerprint, exactFrontierScope};
  }
  const postFrontierMaterialization = postFrontierMaterializationEligibility({root: context.root, job, failure});
  if (postFrontierMaterialization && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "post-frontier materialization continuation requires a newer engine commit"};
    if (!failure.engineContract?.commit || failure.engineContract.commit === authority.commit)
      return {eligible: false, reason: "post-frontier materialization continuation requires a distinct recovery contract"};
    return {
      eligible: true,
      reason: "bounded S15 post-frontier materialization continuation",
      failureFingerprint,
      recoveryContract: postFrontierMaterialization.recoveryContract,
      postFrontierMaterialization,
    };
  }
  if ((typedFrontierMaterializationContinuation || typedFrontierMaterializationFollowup) && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "reapproval predates post-frontier materialization failure"};
    return {eligible: true, reason: typedFrontierMaterializationFollowup ? "bounded S15 post-frontier materialization follow-up" : "bounded S15 post-frontier materialization continuation", failureFingerprint};
  }
  const knownS15TypedResidualBoundary = failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    (failure.message === "typed review-gap queues require bounded residual recovery; generic S15 replay and mixed terminal conversion withheld" || typedFrontierExhaustionRepair || typedFrontierOnlyRepair || typedLedgerHydrationRepair || typedLedgerMissReviewRepair || typedLedgerMissScopeCorrectionRepair || typedCheckpointRebuildRepair || typedCheckpointMarkerRepair || typedCheckpointMarkerReplay || typedActionWindowRepair) &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    typeof state.qualityGapRecovery?.gapFile === "string" &&
    (state.qualityGapRecovery?.typedRecovery?.status !== "exhausted" || typedFrontierExhaustionRepair || typedFrontierOnlyRepair || typedLedgerHydrationRepair || typedLedgerMissReviewRepair || typedLedgerMissScopeCorrectionRepair || typedCheckpointRebuildRepair || typedCheckpointMarkerRepair || typedCheckpointMarkerReplay || typedActionWindowRepair);
  const sameAuthorityTypedContinuation = knownS15TypedResidualBoundary &&
    ["bounded S15 typed residual queue boundary", "bounded S15 typed frontier activation", "bounded S15 frontier-only activation", "bounded S15 ledger-hydration frontier activation", "bounded S15 targeted ledger-miss review", "bounded S15 targeted ledger-miss scope correction", "bounded S15 checkpoint-rebuild recovery", "bounded S15 checkpoint-marker correction", "bounded S15 checkpoint-marker replay", "bounded S15 action-window frontier activation"].includes(state.terminalRecovery?.reason) &&
    Number.isFinite(Date.parse(state.terminalRecovery?.attemptedAt || "")) &&
    Number.isFinite(Date.parse(failure.recordedAt || "")) &&
    Date.parse(failure.recordedAt) > Date.parse(state.terminalRecovery.attemptedAt) &&
    (state.terminalRecovery?.authorityCommit === authority.commit ||
      // A no-dispatch/current-engine typed frontier stop can leave the recovery receipt bound
      // to the older authority that activated it. Permit only the exact frontier-only or its
      // immediately following ledger-hydration route to continue when the current failure
      // proves it was produced by this pinned engine; the explicit production-recovery
      // capability check below still keeps build-only re-pins out.
      ((typedFrontierOnlyRepair || typedLedgerHydrationRepair) &&
        state.terminalRecovery?.reason === "bounded S15 frontier-only activation" &&
        failure.engineContract?.commit === authority.commit) ||
      (typedActionWindowRepair &&
        state.terminalRecovery?.reason === "bounded S15 targeted ledger-miss scope correction" &&
        !failure.engineContract?.commit &&
        Date.parse(failure.recordedAt) > authority.pinnedAt));
  if (sameAuthorityTypedContinuation && hasProtectedApprovalAuthority(authority)) {
    const continuationReason = typedFrontierExhaustionRepair
      ? "bounded S15 typed frontier activation"
      : typedFrontierOnlyRepair
        ? "bounded S15 frontier-only activation"
        : typedLedgerHydrationRepair
          ? "bounded S15 ledger-hydration frontier activation"
          : typedLedgerMissReviewRepair
            ? "bounded S15 targeted ledger-miss review"
            : typedLedgerMissScopeCorrectionRepair
              ? "bounded S15 targeted ledger-miss scope correction"
              : typedCheckpointRebuildRepair
            ? "bounded S15 checkpoint-rebuild recovery"
            : typedCheckpointMarkerRepair
              ? "bounded S15 checkpoint-marker correction"
              : typedCheckpointMarkerReplay
                ? "bounded S15 checkpoint-marker replay"
                : typedActionWindowRepair
                  ? "bounded S15 action-window frontier activation"
                  : null;
    if (continuationReason) return {eligible: true, reason: continuationReason, failureFingerprint};
  }
  if (knownS15TypedResidualBoundary && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "reapproval predates typed review-gap boundary"};
    return {eligible: true, reason: typedActionWindowRepair ? "bounded S15 action-window frontier activation" : typedCheckpointMarkerReplay ? "bounded S15 checkpoint-marker replay" : typedCheckpointMarkerRepair ? "bounded S15 checkpoint-marker correction" : typedCheckpointRebuildRepair ? "bounded S15 checkpoint-rebuild recovery" : typedLedgerMissScopeCorrectionRepair ? "bounded S15 targeted ledger-miss scope correction" : typedLedgerMissReviewRepair ? "bounded S15 targeted ledger-miss review" : typedLedgerHydrationRepair ? "bounded S15 ledger-hydration frontier activation" : typedFrontierOnlyRepair ? "bounded S15 frontier-only activation" : typedFrontierExhaustionRepair ? "bounded S15 typed frontier activation" : "bounded S15 typed residual queue boundary", failureFingerprint};
  }
  if (typedOutcomeRebindRepair && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "reapproval predates typed outcome-rebind boundary"};
    return {eligible: true, reason: "bounded S15 candidate outcome rebind", failureFingerprint};
  }
  const knownS14InterruptedMaterialization = failure.stage === "S14" &&
    failure.classification === "nonretryable" &&
    failure.message === "history:strips exit: exit 4294967295";
  if (knownS14InterruptedMaterialization && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "reapproval predates terminal failure"};
    if (!failure.engineContract?.commit || failure.engineContract.commit === authority.commit)
      return {eligible: false, reason: "S14 interruption recovery requires a newer engine commit"};
    return {eligible: true, reason: "bounded S14 interrupted materialization recovery", failureFingerprint};
  }
  // If the wrapper survived the interrupted child, the immediate retry can hit the
  // stage journal's duplicate-run guard and surface as a plain exit 1. Only reopen
  // that exact follow-on failure when it is chained to the recorded S14 interruption
  // recovery under the same older authority; unrelated S14 exit-1 failures remain
  // fail-closed.
  const knownS14InterruptedWrapperRace = failure.stage === "S14" &&
    failure.classification === "nonretryable" &&
    failure.message === "history:strips exit: exit 1" &&
    state.terminalRecovery?.stage === "S14" &&
    state.terminalRecovery?.reason === "bounded S14 interrupted materialization recovery" &&
    state.terminalRecovery?.authorityCommit === failure.engineContract?.commit;
  if (knownS14InterruptedWrapperRace && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "reapproval predates terminal failure"};
    if (!failure.engineContract?.commit || failure.engineContract.commit === authority.commit)
      return {eligible: false, reason: "S14 wrapper-race recovery requires a newer engine commit"};
    return {eligible: true, reason: "bounded S14 interrupted wrapper recovery", failureFingerprint};
  }
  const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
  // As with the bounded S15 transport recovery above, a committed AUTO producer
  // repair may be auto-attested after this terminal S12 failure was recorded. The
  // protected baseline's pinnedAt is intentionally older; the newer exact-HEAD
  // auto approval is the recovery authority, but only for this known S12 shape.
  const knownS12StalePreflightFailure = failure.stage === "S12" &&
    failure.classification === "nonretryable" &&
    failure.message === "history:candidates exit: exit 1";
  // Older supervisors could persist a provider-preflight failure from the quality-gap widening
  // workflow as failed-nonretryable before the deferred-worker branch saw its classification.
  // Keep the recovery predicate exact and require a newer committed authority; unrelated
  // provider failures remain fail-closed.
  const knownS12ProviderPreflightFailure = failure.stage === "S12" &&
    failure.classification === "provider-retryable" &&
    failure.message === "media:preflight:s12-refresh exit: exit 1";
  const knownS09MediaPlanFailure = failure.stage === "S09" &&
    failure.classification === "nonretryable" &&
    failure.message === "media:plan:author exit: exit 1";
  // A deterministic S09 author can be interrupted while a post-S14 recovery is
  // reconciling its already-proven downstream artifacts.  Permit one retry under
  // the same approved engine for that exact lineage; the normal failure fingerprint
  // remains the one-shot guard.
  const sameAuthorityPostS14S09 = knownS09MediaPlanFailure &&
    hasProtectedApprovalAuthority(authority) &&
    failure.engineContract?.commit === authority.commit &&
    state.lastProgressStage === "S14" &&
    (state.counters?.S09?.retries || 0) === 0 &&
    Number.isFinite(terminalFailureAt) && terminalFailureAt > authority.pinnedAt;
  if (sameAuthorityPostS14S09)
    return {eligible: true, reason: "bounded S09 post-materialization retry", failureFingerprint};
  const autoApprovalAt = Date.parse(authority.autoApprovalAt || 0);
  const autoRepairAfterFailure = knownS12StalePreflightFailure &&
    authority.autoRepinnedCommit === authority.commit &&
    Number.isFinite(autoApprovalAt) && Number.isFinite(terminalFailureAt) && autoApprovalAt > terminalFailureAt;
  if (!Number.isFinite(terminalFailureAt) || (authority.pinnedAt <= terminalFailureAt && !autoRepairAfterFailure))
    return {eligible: false, reason: "reapproval predates terminal failure"};
  const historicalDefect008 = failure.stage === "S05" &&
    failure.classification === "nonretryable" && failure.message === "transcribe exit: exit 1" &&
    state.startupComplete === true &&
    state.unownedBoundary?.stage === "S05" &&
    state.unownedBoundary.classification === "unowned-stage" &&
    state.unownedBoundary.reason === "no persistent-supervisor ownership and not recovery-safe" &&
    Number.isFinite(Date.parse(state.unownedBoundary.recordedAt || 0)) &&
    Date.parse(state.unownedBoundary.recordedAt) < terminalFailureAt &&
    /\bDefect 008\b/i.test(authority.reason || "");
  // Defect-008 predates failure fingerprints and engineering-contract provenance.
  // Its original one-shot state is deliberately broader than S06 repair retries.
  if (historicalDefect008 && state.terminalRecovery?.attemptedAt)
    return {eligible: false, reason: "terminal recovery already attempted"};
  if (historicalDefect008)
    return {eligible: true, reason: "historical Defect 008 compatibility", failureFingerprint};
  if (!hasProtectedApprovalAuthority(authority))
    return {eligible: false, reason: "requires explicit current user reapproval authority"};
  if (knownS12ProviderPreflightFailure) {
    if (failure.engineContract?.commit === authority.commit)
      return {eligible: false, reason: "S12 provider-preflight recovery requires a newer committed engine contract"};
    return {eligible: true, reason: "bounded S12 provider-preflight recovery", failureFingerprint};
  }
  // The first S12 terminal record predates durable engine-contract provenance.  It is
  // still recoverable, but only as this exact known failure shape, under a newer
  // user-pinned authority and with the normal one-shot fingerprint guard above.
  // Do not generalize missing provenance to other stages or messages.
  if (knownS12StalePreflightFailure && !failure.engineContract?.commit)
    return {eligible: true, reason: "bounded S12 legacy stale-preflight recovery", failureFingerprint};
  if (!failure.engineContract?.commit || failure.engineContract.commit === authority.commit)
    return {eligible: false, reason: "requires a newer committed engineering contract"};
  if (knownS12StalePreflightFailure)
    return {eligible: true, reason: autoRepairAfterFailure ? "bounded S12 AUTO producer recovery" : "bounded S12 stale-preflight recovery", failureFingerprint};
  const knownS14FinalBatchPreflightFailure = failure.stage === "S14" &&
    failure.classification === "nonretryable" &&
    failure.message === "history:strips exit: exit 1" &&
    state.terminalRecovery?.stage === "S14" &&
    state.terminalRecovery?.reason === "bounded S14 interrupted materialization recovery" &&
    state.terminalRecovery?.authorityCommit === failure.engineContract?.commit;
  if (knownS14FinalBatchPreflightFailure)
    return {eligible: true, reason: "bounded S14 final-batch preflight recovery", failureFingerprint};
  if (knownS09MediaPlanFailure)
    return {eligible: true, reason: "newer committed S09 media-plan contract", failureFingerprint};
  if (failure.classification !== "engineering-repair-required")
    return {eligible: false, reason: "terminal failure is not an engineering repair or historical Defect 008 lineage"};
  return {eligible: true, reason: "newer committed engineering contract", failureFingerprint};
}

export function resolveCodexLauncher({
  configuredPath = process.env.CODEX_CLI_PATH,
  platform = process.platform,
  exists = fs.existsSync,
  where = (name) => spawnSync("where.exe", [name], { encoding: "utf8" }),
} = {}) {
  const unavailable = (error) => ({ found: false, runnable: false, error });
  const pathApi = platform === "win32" ? path.win32 : path;
  const describe = (launcher) => {
    if (platform === "win32" && /\.ps1$/i.test(launcher))
      return {
        found: true,
        runnable: true,
        launcher,
        executable: "powershell.exe",
        prefixArgs: [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          launcher,
        ],
      };
    if (platform === "win32" && /\.exe$/i.test(launcher))
      return {
        found: true,
        runnable: true,
        launcher,
        executable: launcher,
        prefixArgs: [],
      };
    if (platform === "win32")
      return {
        found: true,
        runnable: false,
        launcher,
        error:
          "Codex CMD/BAT or unsupported launcher is not shell-safe; configure a resolved .exe or .ps1 launcher",
      };
    return {
      found: true,
      runnable: true,
      launcher,
      executable: launcher,
      prefixArgs: [],
    };
  };
  if (configuredPath) {
    const launcher = pathApi.resolve(configuredPath);
    return exists(launcher)
      ? describe(launcher)
      : unavailable(`Configured CODEX_CLI_PATH does not exist: ${launcher}`);
  }
  if (platform !== "win32")
    return unavailable(
      "Codex CLI is unavailable; configure the global reasoning adapter",
    );
  let unsafe = null;
  for (const query of ["codex.exe", "codex.ps1", "codex.cmd", "codex.bat"]) {
    const result = where(query);
    if (result?.status !== 0) continue;
    for (const line of String(result.stdout || "").split(/\r?\n/)) {
      const launcher = line.trim().replace(/^"|"$/g, "");
      if (!pathApi.isAbsolute(launcher) || !exists(launcher)) continue;
      const resolved = describe(launcher);
      if (resolved.runnable) return resolved;
      unsafe ??= resolved;
    }
  }
  return (
    unsafe ||
    unavailable(
      "Codex CLI is unavailable; configure the global reasoning adapter",
    )
  );
}

export class AutopilotSupervisor {
  constructor({
    root,
    executor,
    reasoningAdapter,
    now = () => Date.now(),
    random = Math.random,
    observeChanges,
    instanceId,
    beforeReserveMkdir,
    isProcessAlive,
    processId = process.pid,
    gitHead,
    getLastCommittedChangeAt = lastCommittedChangeAt,
    getEngineTreeHash,
    getSourceRevision,
    candidateEngineRoot = null,
    candidateEngineTreeHash = null,
    spawnSideStage = spawn,
    stopSideStageTree = null,
    coverageReopen = attemptCoverageReopen,
  }) {
    this.root = root;
    this.coverageReopen = coverageReopen;
    this.executor = executor;
    this.reasoningAdapter = reasoningAdapter;
    this.now = now;
    this.random = random;
    this.observeChanges = observeChanges;
    this.instanceId = instanceId || crypto.randomUUID();
    this.beforeReserveMkdir = beforeReserveMkdir;
    this.gitHead = gitHead;
    this.getEngineTreeHash = getEngineTreeHash;
    this.getSourceRevision = getSourceRevision;
    this.candidateEngineRoot = candidateEngineRoot ? path.resolve(candidateEngineRoot) : null;
    this.candidateEngineTreeHash = /^[a-f0-9]{64}$/i.test(String(candidateEngineTreeHash || "")) ? String(candidateEngineTreeHash).toLowerCase() : null;
    this.getLastCommittedChangeAt = getLastCommittedChangeAt;
    this.processId = processId;
    this.spawnSideStage = spawnSideStage;
    this.stopSideStageTree = stopSideStageTree;
    this.isProcessAlive =
      isProcessAlive ||
      ((pid) => {
        if (!Number.isInteger(pid) || pid <= 0) return false;
        try {
          process.kill(pid, 0);
          return true;
        } catch (error) {
          return error?.code !== "ESRCH";
        }
      });
  }
  inspectPReadiness(options){return collectPReadiness(options);}
  timestamp() {
    return new Date(this.now()).toISOString();
  }
  adoptedEngineReleaseIdentity() {
    if (this.candidateEngineRoot && this.candidateEngineTreeHash) {
      let sourceCommit = null;
      try {
        const result = this.getSourceRevision
          ? {status: 0, stdout: this.getSourceRevision(this.candidateEngineRoot)}
          : spawnSync("git", ["rev-parse", "HEAD"], {cwd: this.candidateEngineRoot, encoding: "utf8", windowsHide: true, shell: false});
        if (!result.error && result.status === 0) sourceCommit = String(result.stdout || "").trim() || null;
      } catch { /* a candidate probe may only know its supplied tree hash */ }
      return {engineTreeHash: this.candidateEngineTreeHash, sourceCommit};
    }
    return adoptedEngineRelease(this.root);
  }
  adoptedReleaseEngineTreeHash() {
    return this.adoptedEngineReleaseIdentity()?.engineTreeHash || null;
  }
  paths(policy) {
    return {
      inbox: path.join(this.root, policy.intakeRoot || "production/inbox"),
      active: path.join(this.root, policy.activeRoot || "production/jobs"),
      completed: path.join(
        this.root,
        policy.completedRoot || "production/completed",
      ),
      reservations: path.join(this.root, "production/reservations"),
    };
  }
  persist(dir, job, patch) {
    job.state = rebuildSupervisorStateProjection({root: this.root, jobId: String(job.jobId), initialState: job.state || {}});
    const statePatch = {...patch};
    if (statePatch.failure?.stage && !statePatch.failure.inputFingerprint) {
      try {
        const fingerprint = computeStageInputFingerprint({root: this.root, episode: job.episode, stage: statePatch.failure.stage, gitHead: this.gitHead});
        statePatch.failure = {...statePatch.failure, inputFingerprint: {schemaVersion: fingerprint.schemaVersion, stage: fingerprint.stage, episode: fingerprint.episode, sha256: fingerprint.sha256, files: fingerprint.files}};
      } catch (error) {
        const value = JSON.stringify({stage: statePatch.failure.stage, episode: job.episode || null, unavailable: String(error?.message || error)});
        statePatch.failure = {...statePatch.failure, inputFingerprint: {schemaVersion: 1, stage: statePatch.failure.stage, episode: job.episode || null, sha256: crypto.createHash("sha256").update(value).digest("hex"), files: {}, unavailable: String(error?.message || error)}};
      }
    }
    if (statePatch.failure?.classification) {
      try {
        const failurePolicy = loadFailurePolicy(this.root);
        const resolved = resolveFailureClassification(statePatch.failure.classification, failurePolicy);
        const priorDisposition = statePatch.failureDisposition || job.state?.failureDisposition || {};
        statePatch.failureDisposition = {
          ...priorDisposition,
          classification: resolved.classification,
          class: resolved.class,
          action: resolved.recovery?.kind || resolved.policy.action,
          humanRequired: resolved.policy.humanRequired === true,
          ...(resolved.recovery ? {recovery: resolved.recovery} : {}),
          ...(resolved.class === "infrastructure" ? {
            environmentFingerprint: environmentFingerprint({root: this.root, policy: failurePolicy}).sha256,
            unblockCondition: "a configured environment or credential fingerprint changes",
          } : {}),
          ...(resolved.class === "creative-quality" ? {route: "W62", maxRounds: resolved.policy.maxRounds} : {}),
        };
        if (resolved.class === "transient" && resolved.recovery?.kind === "refresh-prerequisite-before-retry") {
          statePatch.failureDisposition = {...statePatch.failureDisposition, attempt: 1, nextEligibleAt: null, unblockCondition: `canonical ${resolved.recovery.refreshStage} preflight refresh before resuming the failed stage`};
          statePatch.deferredWorker = null;
        } else if (resolved.class === "transient") {
          const failureIdentity = crypto.createHash("sha256").update(JSON.stringify({
            classification: resolved.classification,
            stage: statePatch.failure.stage || null,
            inputFingerprint: statePatch.failure.inputFingerprint?.sha256 || null,
            provider: statePatch.failure.provider || statePatch.deferredWorker?.provider || null,
            deferClass: statePatch.failure.deferClass || statePatch.deferredWorker?.deferClass || null,
          })).digest("hex");
          const sameFailure = priorDisposition.failureIdentity === failureIdentity;
          const attempt = sameFailure ? (Number(priorDisposition.attempt) || 0) + 1 : 1;
          const delay = transientRetryDelay({policy: resolved.policy, attempt, random: this.random});
          const policyEligibleAt = this.now() + delay;
          const providerEligibleAt = Date.parse(statePatch.deferredWorker?.nextEligibleAt || "") || 0;
          const circuitOpen = attempt >= resolved.policy.maxAttempts;
          const repeatedHalfOpenFailure = circuitOpen && sameFailure && priorDisposition.halfOpenProbe === true;
          const circuitProbeCount = Math.max(0, Number(priorDisposition.circuitProbeCount) || 0);
          const nextEligibleAt = circuitOpen
            ? repeatedHalfOpenFailure ? null : new Date(this.now() + resolved.policy.circuitProbeMs).toISOString()
            : new Date(Math.max(policyEligibleAt, providerEligibleAt)).toISOString();
          statePatch.status = circuitOpen ? "blocked-transient-circuit" : "claimed";
          statePatch.failureDisposition = {...statePatch.failureDisposition, failureIdentity, attempt, nextEligibleAt, halfOpenProbe: repeatedHalfOpenFailure, circuitProbeCount, ...(circuitOpen ? {circuitFingerprint: dependencyFingerprint({root: this.root, policy: failurePolicy}).sha256} : {}), unblockCondition: circuitOpen ? "bounded provider circuit probe requires cooldown or a changed dependency fingerprint" : "bounded exponential backoff elapses"};
          if (!circuitOpen) statePatch.deferredWorker = {...(statePatch.deferredWorker || {}), status: "deferred-rate-limit", nextEligibleAt, deferClass: statePatch.deferredWorker?.deferClass || resolved.classification, reason: statePatch.failure.message || "transient dependency failure", recordedAt: this.timestamp()};
          else statePatch.deferredWorker = null;
        } else if (resolved.class === "infrastructure") {
          if (["failed-nonretryable", "repair-required", "claimed"].includes(statePatch.status)) statePatch.status = "blocked-infrastructure";
        } else if (resolved.class === "engine-defect") {
          const stageId = statePatch.failure.stage;
          try {
            const stageMap = stageId ? json(path.join(this.root, "production", "EXECUTION_MAP.json")) : null;
            const stage = stageMap?.stages?.find(candidate => candidate?.id === stageId);
            if (!stage) throw new Error("failure stage is absent from the current execution map");
            const repair = writeAutomaticRepairOrder({root: this.root, job, stage, failure: statePatch.failure, policy: failurePolicy, now: new Date(this.now()), journal: readStageJournal(this.root), getEngineTreeHash: this.getEngineTreeHash, getSourceRevision: this.getSourceRevision});
            if (!repair.ok) {
              statePatch.status = "blocked-human-review";
              statePatch.failureDisposition = {...statePatch.failureDisposition, humanRequired: true, unblockCondition: repair.reason, repairFingerprint: repair.fingerprint || null};
            } else {
              const priorRepairs = Array.isArray(job.state?.automaticRepairs) ? job.state.automaticRepairs : [];
              const record = {stage: stageId, repairId: repair.repairId, fingerprint: repair.fingerprint, engineTreeHash: repair.engineTreeHash || null, repairNumber: repair.repairNumber || null, status: repair.status || "pending", createdAt: this.timestamp()};
              statePatch.status = "blocked-engine-defect-repair-pending";
              statePatch.failure = {...statePatch.failure, repairId: repair.repairId, repairFingerprint: repair.fingerprint, sourceEngineTreeHash: repair.engineTreeHash || null};
              statePatch.automaticRepairs = [...priorRepairs, record].slice(-50);
              statePatch.failureDisposition = {...statePatch.failureDisposition, repairId: repair.repairId, repairFingerprint: repair.fingerprint, unblockCondition: "validated repair report plus adoption of a newer protected engine release/tree hash"};
            }
          } catch (error) {
            statePatch.status = "blocked-human-review";
            statePatch.failureDisposition = {...statePatch.failureDisposition, humanRequired: true, unblockCondition: `automatic repair order could not be safely emitted: ${error.message}`};
          }
        } else if (resolved.class === "creative-quality") {
          const stageId = statePatch.failure.stage || null;
          const taskName = resolved.policy.taskByStage?.[stageId] || null;
          const priorDecision = priorDisposition.creativeAuthorDecision;
          const inputFingerprint = statePatch.failure.inputFingerprint?.sha256 || null;
          const sameRequest = priorDecision?.stage === stageId && priorDecision?.classification === resolved.classification && priorDecision?.inputFingerprint === inputFingerprint && priorDecision?.status === "pending";
          const priorRounds = Number(job.state?.creativeQualityRounds?.[stageId]) || 0;
          const round = sameRequest ? priorDecision.round : priorRounds + 1;
          const withinBound = taskName && round <= resolved.policy.maxRounds;
          const decisionId = crypto.createHash("sha256").update(JSON.stringify({jobId: job.jobId || null, episode: job.episode || null, stage: stageId, classification: resolved.classification, inputFingerprint, round})).digest("hex").slice(0, 32);
          const queuePath = `build/runtime/creative_author_queue/${decisionId}.json`;
          const queueFile = path.join(this.root, queuePath);
          const decision = {decisionId, route: "W62", taskName, status: withinBound ? "pending" : taskName ? "round-bound-exhausted" : "blocked-no-stage-task", round, maxRounds: resolved.policy.maxRounds, stage: stageId, classification: resolved.classification, inputFingerprint, queuePath: withinBound ? queuePath : null};
          if (withinBound && !fs.existsSync(queueFile)) atomicJson(queueFile, {schemaVersion: 1, decisionId, queuePath, route: "W62", taskName, status: "pending", round, maxRounds: resolved.policy.maxRounds, episode: job.episode, jobId: job.jobId, jobPath: path.relative(this.root, path.join(dir, "job.json")).replaceAll("\\", "/"), stage: stageId, classification: resolved.classification, inputFingerprint, createdAt: this.timestamp(), contract: "Use only the configured W62 creative-author task; preserve the current review verdict until a separately validated decision is applied."});
          statePatch.status = withinBound ? "blocked-creative-author-decision" : "blocked-human-review";
          if (withinBound) statePatch.creativeQualityRounds = {...(job.state?.creativeQualityRounds || {}), [stageId]: round};
          statePatch.failureDisposition = {...statePatch.failureDisposition, humanRequired: !withinBound, creativeAuthorDecision: decision, unblockCondition: withinBound ? `W62 ${taskName} decision required within ${resolved.policy.maxRounds} rounds; current review verdict remains binding` : !taskName ? `no W62 creative-author task is configured for ${stageId || "this failure"}; human review required` : `W62 creative-author round limit ${resolved.policy.maxRounds} exhausted; human review required`};
        } else if (resolved.class === "policy-rights") {
          statePatch.status = "blocked-human-review";
          statePatch.failureDisposition = {...statePatch.failureDisposition, humanRequired: true, unblockCondition: "human resolves the policy or rights finding"};
        }
      } catch (error) {
        statePatch.status = "blocked-unknown-failure-classification";
        const blockedEngineTreeHash = this.adoptedReleaseEngineTreeHash();
        statePatch.failureDisposition = {
          class: "unknown",
          action: "fail-closed",
          unknownClassification: statePatch.failure.classification,
          reason: error instanceof UnknownFailureClassificationError ? error.message : `failure taxonomy unavailable: ${error.message}`,
          humanRequired: true,
          ...(blockedEngineTreeHash ? {blockedEngineTreeHash} : {}),
        };
      }
    }
    if (statePatch.failure?.stage) {
      try {
        const fingerprint = computeStageInputFingerprint({root: this.root, episode: job.episode, stage: statePatch.failure.stage, gitHead: this.gitHead});
        statePatch.failure = {...statePatch.failure, inputFingerprint: {
          schemaVersion: fingerprint.schemaVersion,
          stage: fingerprint.stage,
          episode: fingerprint.episode,
          sha256: fingerprint.sha256,
          files: fingerprint.files,
        }};
      } catch (error) {
        const value = JSON.stringify({stage: statePatch.failure.stage, episode: job.episode || null, unavailable: String(error?.message || error)});
        statePatch.failure = {...statePatch.failure, inputFingerprint: {
          schemaVersion: 1,
          stage: statePatch.failure.stage,
          episode: job.episode || null,
          sha256: crypto.createHash("sha256").update(value).digest("hex"),
          files: {},
          unavailable: String(error?.message || error),
        }};
      }
    }
    const currentRef = job.state?.artifactJournalRef;
    if (currentRef?.outputManifestHash) {
      const currentManifestFile = supervisorStateManifestPath(this.root, currentRef.outputManifestHash.slice("sha256:".length));
      const currentManifestBytes = fs.readFileSync(currentManifestFile, "utf8");
      if (`sha256:${sha256Text(currentManifestBytes)}` !== currentRef.outputManifestHash) throw new Error(`supervisor state manifest hash mismatch: ${currentRef.outputManifestHash}`);
      const currentManifest = JSON.parse(currentManifestBytes);
      const samePatch = currentManifest.jobId === job.jobId && Object.entries(statePatch).every(([key, value]) => isDeepStrictEqual(currentManifest.patch?.[key], value));
      if (samePatch) {
        atomicJson(path.join(dir, "job.json"), job);
        return;
      }
    }
    const updatedAt = this.timestamp();
    const stateProjectionPatch = {
      ...statePatch,
      schemaVersion: JOB_STATE_SCHEMA_VERSION,
      updatedAt,
      heartbeatAt: updatedAt,
    };
    const artifact = persistSupervisorStateArtifact({root: this.root, job, statePatch: stateProjectionPatch});
    job.state = {
      ...(job.state || {}),
      ...artifact.patch,
      artifactJournalRef: artifact.reference,
    };
    atomicJson(path.join(dir, "job.json"), job);
  }
  adoptPublishedRevision({dir, job, policy} = {}) {
    const leaseFile=path.join(dir,".supervisor-lease","owner.json");
    let lease;try{lease=json(leaseFile);}catch{return {ok:false,reason:"job revision adoption requires a valid supervisor lease"};}
    if(lease.released||lease.instanceId!==this.instanceId||lease.pid!==this.processId)return {ok:false,reason:"job revision adoption refused: current process does not own the job lease"};
    const inbox=path.join(this.root,policy.intakeRoot||"production/inbox"),revisions=[],escapedId=String(job.jobId).replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
    if(fs.existsSync(inbox)) for(const entry of fs.readdirSync(inbox,{withFileTypes:true})){
      if(!entry.isDirectory()||entry.name.startsWith("."))continue;
      const match=new RegExp(`^${escapedId}\\.rev-(\\d+)$`).exec(entry.name);
      if(!match)continue;
      const revisionDir=path.join(inbox,entry.name);
      const revision=Number(match[1]);
      try{const manifest=json(path.join(revisionDir,"job.json"));revisions.push({revision,revisionDir,manifest});}catch(error){revisions.push({revision,revisionDir,error});}
    }
    const pending=job.state?.pendingRevision,expectedRevision=pending?.revision??Number(job.revision||0)+1;
    const candidate=revisions.find(row=>row.revision===expectedRevision);
    if(!candidate){if(pending)return {ok:false,reason:`pending job revision ${expectedRevision} has no published revision directory`};const higher=revisions.filter(row=>row.revision>expectedRevision).sort((a,b)=>a.revision-b.revision)[0];if(higher)return {ok:false,reason:`published job revision sequence has a gap: expected revision ${expectedRevision} before ${higher.revision}`};return {ok:true,adopted:false};}
    if(candidate.error)return {ok:false,reason:`published job revision ${expectedRevision} has an unreadable job.json: ${candidate.error.message}`};
    if(revisions.filter(row=>row.revision===expectedRevision).length!==1)return {ok:false,reason:`published job revision ${expectedRevision} is ambiguous`};
    let map=json(path.join(this.root,"production","EXECUTION_MAP.json"));
    if(!pending&&job.pipelineId!=="p00-p13-v1"){
      const intakeStage=stageTrustworthy("episode-intake",{root:this.root,episode:job.episode});
      if(!intakeStage.ok)return {ok:false,reason:`job revision adoption requires current S04 intake: ${intakeStage.reason}`};
      const s04=resolveRecovery({root:this.root,episode:job.episode,map,journal:readStageJournal(this.root),gateState:{ok:true}}).stages.find(stage=>stage.id==="S04");
      if(s04?.state!==RecoveryState.COMPLETED_VALID)return {ok:false,reason:`job revision adoption requires current completed S04 intake: ${s04?.reason||"S04 stage is not declared"}`};
    }
    if(job.pipelineId==="p00-p13-v1"){const pState=inspectPAudioRevisionState({root:this.root,jobDir:dir,job,pending});if(!pState.ok)return {ok:false,reason:`job revision adoption requires a valid P retained-input binding: ${pState.reason}`};}else{
    const intakeFile=path.join(this.root,"build","intake",`${job.episode}.json`),bindingFile=path.join(this.root,"build","intake","current_input_binding.json"),reservationFile=path.join(this.root,"production","reservations",job.episode,"reservation.json");
    try{const intake=json(intakeFile),binding=json(bindingFile),reservation=json(reservationFile),audio=path.join(dir,job.inputs.audio),script=path.join(dir,job.inputs.script),sameFile=(left,right)=>fs.realpathSync.native(left)===fs.realpathSync.native(right),revisionAudio=path.join(dir,"revisions",`r${expectedRevision}`,candidate.manifest.inputs.audio),revisionScript=path.join(dir,"revisions",`r${expectedRevision}`,candidate.manifest.inputs.script),revisionAudioValid=pending&&(fs.existsSync(revisionAudio)&&sameFile(intake.inputs.audio.originalPath,revisionAudio)||intake.inputs.transcript?.audioSha256===binding.audio.sha256&&intake.inputs.transcript?.file===path.relative(this.root,path.join(dir,"revisions",`r${expectedRevision}`,candidate.manifest.inputs.transcript)).replaceAll("\\","/")),originalSourcesValid=pending&&binding.status==="bound"&&binding.audio.sha256===pending.from.audioSha256&&binding.script.sha256===pending.from.scriptSha256&&intake.inputs.audio.sha256===binding.audio.sha256&&intake.inputs.script.sha256===binding.script.sha256&&sameFile(intake.inputs.audio.originalPath,audio)&&sameFile(intake.inputs.script.originalPath,script);if(intake.schemaVersion!==2||intake.episode!==job.episode||intake.supervisor?.jobId!==job.jobId||binding.episode!==job.episode||binding.jobId!==job.jobId||reservation.episode!==job.episode||reservation.jobId!==job.jobId||fileDigest(path.join(this.root,binding.audio.path))!==binding.audio.sha256||fileDigest(path.join(this.root,binding.script.path))!==binding.script.sha256||intake.inputs.audio.sha256!==binding.audio.sha256||intake.inputs.script.sha256!==binding.script.sha256||(intake.inputs.structure?.sha256||null)!==(binding.structure?.sha256||null))throw new Error("S04 intake, reservation, and canonical destinations do not agree");if(pending){const revisionSourcesValid=binding.audio.sha256===pending.to.audioSha256&&binding.script.sha256===pending.to.scriptSha256&&revisionAudioValid&&sameFile(intake.inputs.script.originalPath,revisionScript);if(!originalSourcesValid&&!revisionSourcesValid)throw new Error("pending revision intake does not bind either the prior active sources or the exact revision staged for adoption");}else if(binding.status!=="bound"||binding.audio.sha256!==fileDigest(audio)||binding.script.sha256!==fileDigest(script)||!sameFile(intake.inputs.audio.originalPath,audio)||!sameFile(intake.inputs.script.originalPath,script))throw new Error("S04 intake is not bound to the current active job sources");}catch(error){return {ok:false,reason:`job revision adoption requires valid S04 intake evidence: ${error.message}`};}}
    let {manifest,revisionDir,revision}=candidate;
    try{
      if(manifest.jobId!==job.jobId||manifest.episode!==job.episode||!job.episode)throw new Error("revision jobId or episode does not match the active job");
      if(revision!==Number(job.revision||0)+1||manifest.revision!==revision)throw new Error(`revision must be the next monotonically increasing revision (${Number(job.revision||0)+1})`);
      if(typeof manifest.reason!=="string"||!manifest.reason.trim())throw new Error("revision reason is required");
      const sourceManifestSha=fileDigest(path.join(revisionDir,"job.json")),publishedRevisionDir=revisionDir,targetRoot=path.join(dir,"revisions",`r${revision}`),scriptLocale=revisionSpeechConfig(this.root);
      const pending=job.state?.pendingRevision;
      if(pending && (pending.revision!==revision || JSON.stringify(pending.inputs)!==JSON.stringify(manifest.inputs)))throw new Error("pending revision checkpoint does not match the published manifest");
      if(pending?.manifestSha256&&pending.manifestSha256!==sourceManifestSha)throw new Error("published revision manifest changed while adoption was pending");
      let validation;
      if(!pending){
        const from={revision:Number(job.revision||0),audioSha256:job.sourceHashes?.audio||fileDigest(path.join(dir,job.inputs.audio)),scriptSha256:job.sourceHashes?.script||fileDigest(path.join(dir,job.inputs.script)),sotSha256:job.sourceHashes?.sot||null,structureSha256:job.sourceHashes?.structure||null,transcriptSha256:job.sourceHashes?.transcript||null};
        const priorFingerprints={};
        for(const stage of map.stages||[])try{const fp=computeStageInputFingerprint({root:this.root,episode:job.episode,stage:stage.id,gitHead:this.gitHead});priorFingerprints[stage.id]={sha256:fp.sha256,files:fp.files,declaredInputPaths:fp.declaredInputPaths};}catch{}
        const atomicCopy=(source,target)=>{fs.mkdirSync(path.dirname(target),{recursive:true});const temp=`${target}.${process.pid}.${crypto.randomUUID()}.tmp`;try{fs.copyFileSync(source,temp,fs.constants.COPYFILE_EXCL);if(fileDigest(source)!==fileDigest(temp))throw new Error(`revision staging copy hash mismatch: ${path.relative(dir,target)}`);if(!fs.existsSync(target))renameWithRetry(temp,target);else if(fileDigest(source)!==fileDigest(target))throw new Error(`revision staging hash conflict: ${path.relative(dir,target)}`);}catch(error){try{fs.rmSync(temp,{force:true});}catch{}throw error;}};
        const copyTree=(source,dest)=>{fs.mkdirSync(dest,{recursive:true});for(const child of fs.readdirSync(source,{withFileTypes:true})){if(child.name==="job.json"||child.name==="adoption.json")continue;const src=path.join(source,child.name),target=path.join(dest,child.name);if(child.isSymbolicLink())throw new Error(`revision input contains a symbolic link: ${child.name}`);if(child.isDirectory())copyTree(src,target);else if(child.isFile())atomicCopy(src,target);else throw new Error("revision input contains an unsupported filesystem object");}};
        copyTree(revisionDir,targetRoot);
        if(fileDigest(path.join(revisionDir,"job.json"))!==sourceManifestSha)throw new Error("published revision manifest changed while staging");
        if(!manifest||typeof manifest!=="object"||Array.isArray(manifest))throw new Error("published revision job.json is missing or malformed");
        validation=validateJobRevisionInputs({jobDir:targetRoot,inputs:manifest.inputs,...scriptLocale,requireTranscript:true});
        validateTranscriptAudioBinding(json(path.join(targetRoot,manifest.inputs.transcript)),{audioSha256:validation.audioSha256,transcriptSha256:validation.transcriptSha256});
        if(manifest.validation?.sourceHashes?.audio!==validation.audioSha256||manifest.validation?.sourceHashes?.script!==validation.scriptSha256||manifest.validation?.sourceHashes?.transcript!==validation.transcriptSha256)throw new Error("published revision inputs changed after atomic publication");
        if(manifest.inputs.structure){validateStructureDeclarationFile(path.join(targetRoot,manifest.inputs.structure),fs.readFileSync(path.join(targetRoot,manifest.inputs.script),"utf8"));if(manifest.validation?.sourceHashes?.structure!==validation.structureSha256)throw new Error("published revision structure hash changed after publication");}
        if(manifest.inputs.sot){validateSotManifest(json(path.join(targetRoot,manifest.inputs.sot)),{root:this.root,episode:job.episode,sourceRoot:targetRoot});if(manifest.validation?.sourceHashes?.sot!==validation.sotSha256)throw new Error("published revision SOT hash changed after publication");}
        job.state={...(job.state||{}),pendingRevision:{revision,inputs:manifest.inputs,manifestSha256:sourceManifestSha,from,to:{audioSha256:validation.audioSha256,scriptSha256:validation.scriptSha256,sotSha256:validation.sotSha256,structureSha256:validation.structureSha256,transcriptSha256:validation.transcriptSha256},reason:manifest.reason,sourceDirectory:path.relative(this.root,revisionDir).replaceAll("\\","/"),alignment:validation.alignment,stageFingerprintsBefore:priorFingerprints,startedAt:this.timestamp()}};
        atomicJson(path.join(dir,"job.json"),job);
      }
      revisionDir=targetRoot;
      if(!manifest||typeof manifest!=="object"||Array.isArray(manifest))throw new Error("published revision job.json is missing or malformed");
      validation ||= validateJobRevisionInputs({jobDir:revisionDir,inputs:manifest.inputs,...scriptLocale,requireTranscript:true});
      validateTranscriptAudioBinding(json(path.join(revisionDir,manifest.inputs.transcript)),{audioSha256:validation.audioSha256,transcriptSha256:validation.transcriptSha256});
      if(fileDigest(path.join(publishedRevisionDir,"job.json"))!==sourceManifestSha)throw new Error("published revision manifest changed during adoption");
      if(manifest.validation?.sourceHashes?.audio!==validation.audioSha256||manifest.validation?.sourceHashes?.script!==validation.scriptSha256||manifest.validation?.sourceHashes?.transcript!==validation.transcriptSha256)throw new Error("published revision inputs changed after atomic publication");
      if(manifest.inputs.structure){validateStructureDeclarationFile(path.join(revisionDir,manifest.inputs.structure),fs.readFileSync(path.join(revisionDir,manifest.inputs.script),"utf8"));if(manifest.validation?.sourceHashes?.structure!==validation.structureSha256)throw new Error("published revision structure hash changed after publication");}
      if(manifest.inputs.sot){validateSotManifest(json(path.join(revisionDir,manifest.inputs.sot)),{root:this.root,episode:job.episode,sourceRoot:revisionDir});if(manifest.validation?.sourceHashes?.sot!==validation.sotSha256)throw new Error("published revision SOT hash changed after publication");}
      const current=json(path.join(dir,"job.json")),intake=this.executor.reviseIntake?.({root:this.root,jobDir:dir,job:current,policy,revision,candidate,validation});
      if(!intake?.ok)throw new Error(intake?.error||"supervisor revision intake route is unavailable");
      map=json(path.join(this.root,"production","EXECUTION_MAP.json"));
      // Only job-input changes invalidate here; "@engine/" drift (a release shipped while the revision was pending) is release-governed.
      const before=current.state.pendingRevision.stageFingerprintsBefore||{},after={},invalidated=[];
      if(current.pipelineId==="p00-p13-v1"){const plan=invalidatePDependents({root:this.root,job:current,stageId:"P00",changedInputs:intake.changedInputs||[],reason:`job input revision ${revision}`,map});for(const id of plan.invalidatedStageIds){const stage=(map.stages||[]).find(row=>row.id===id)||{};invalidated.push({id,name:stage.name||id,stageRunnerName:stage.stageRunnerName||null,fromFingerprint:null,toFingerprint:null,changedPaths:plan.changedInputs,evidence:stage.evidence||[]});}}else for(const stage of map.stages||[])try{const fp=computeStageInputFingerprint({root:this.root,episode:job.episode,stage:stage.id,gitHead:this.gitHead});after[stage.id]={sha256:fp.sha256,files:fp.files,declaredInputPaths:fp.declaredInputPaths};const prior=before[stage.id];const changedPaths=prior&&prior.sha256!==fp.sha256?changedFingerprintPaths(prior,fp):[];if(changedPaths.some(file=>!String(file).startsWith("@engine/")))invalidated.push({id:stage.id,name:stage.name,stageRunnerName:stage.stageRunnerName||null,fromFingerprint:prior.sha256,toFingerprint:fp.sha256,changedPaths,evidence:stage.evidence||[]});}catch{}
      const failed=job.state.failure||job.failure||{},failureStage=String(failed.stage||""),failureDisposition=job.state.failureDisposition?.class||null,terminalFailure=["failed-nonretryable","blocked-human-review"].includes(job.state.status)&&Boolean(failed.stage||failed.classification||failureDisposition),failureChanged=Boolean(failureStage)&&invalidated.some(row=>row.id===failureStage||row.name===failureStage||row.stageRunnerName===failureStage),failureUnaffected=Boolean(terminalFailure&&!failureChanged),record={revision,from:current.state.pendingRevision.from,to:current.state.pendingRevision.to,reason:manifest.reason,at:this.timestamp(),alignment:current.state.pendingRevision.alignment,changedStageFingerprints:invalidated.map(row=>({id:row.id,fromFingerprint:row.fromFingerprint,toFingerprint:row.toFingerprint,changedPaths:row.changedPaths})),invalidatedStages:invalidated.filter(row=>row.id!=="S04").map(row=>({id:row.id,fromFingerprint:row.fromFingerprint,toFingerprint:row.toFingerprint,changedPaths:row.changedPaths}))};
      if(failureUnaffected)record.preservedFailure={stage:failureStage,classification:failed.classification};
      const ledger=[...(job.state.revisionLedger||[]),record].slice(-100);atomicJson(path.join(dir,"revision_ledger.json"),{schemaVersion:1,jobId:job.jobId,episode:job.episode,revisions:ledger,updatedAt:record.at});
      recordJobInputRevision(this.root,{episode:job.episode,jobId:job.jobId,revision,from:record.from,to:record.to,reason:manifest.reason,at:record.at,invalidatedStages:record.invalidatedStages,fingerprints:{before,after}});
      atomicJson(path.join(publishedRevisionDir,"adoption.json"),{schemaVersion:1,jobId:job.jobId,episode:job.episode,revision,adoptedAt:record.at,ledger:path.relative(this.root,path.join(dir,"revision_ledger.json")).replaceAll("\\","/"),alignment:record.alignment});
      const nextInputs={...job.inputs};
      for(const key of ["audio","script","transcript","sot","structure"]){if(manifest.inputs[key])nextInputs[key]=path.relative(dir,path.join(revisionDir,manifest.inputs[key])).replaceAll("\\","/");else if(key==="sot"||key==="structure")delete nextInputs[key];}
      const sourceHashes={audio:validation.audioSha256,script:validation.scriptSha256,transcript:validation.transcriptSha256,...(validation.sotSha256?{sot:validation.sotSha256}:{}),...(validation.structureSha256?{structure:validation.structureSha256}:{})};
      const invalidatedIds=record.invalidatedStages.map(row=>row.id),resumeStage=current.pipelineId==="p00-p13-v1"?"P00":invalidatedIds[0]||job.state?.lastProgressStage||"S04";
      const adopted={...job,revision,inputs:nextInputs,sourceHashes,state:{...(job.state||{}),pendingRevision:null,revision:record,revisionLedger:ledger,revisionInvalidatedStages:invalidatedIds,revisionAdoptedAt:record.at,...(failureUnaffected?{}:{status:"claimed",failure:null,failureDisposition:null,deferredWorker:null,blockedExternal:null,terminalRecoveryProgress:null,lastProgressStage:resumeStage})}};
      adopted.sourceHashes=sourceHashes;
      if(failureChanged){adopted.state.counters={...(job.state?.counters||{}),[failureStage]:{retries:0,noProgress:0}};adopted.state.inputChangeRetryCounts={...(job.state?.inputChangeRetryCounts||{}),[failureStage]:0};}
      atomicJson(path.join(dir,"job.json"),adopted);
      return {ok:true,adopted:true,record,preservedFailure:failureUnaffected,failureStage};
    }catch(error){
      if(job.state?.pendingRevision)this.persist(dir,job,{status:"repair-required",revisionAdoptionFailure:{revision,reason:String(error.message||error),at:this.timestamp()}});
      return {ok:false,reason:error.message,revision};
    }
  }
  adoptPoolFirstFlowReleaseRevision({dir, job, release = this.adoptedEngineReleaseIdentity(), resolveFlow = resolveEpisodeMediaFlow} = {}) {
    if (!dir || !job?.jobId || !job?.episode || job.state?.status === "completed") return {ok: true, adopted: false};
    if (!release?.engineTreeHash) return {ok: true, adopted: false};
    const cursor = (() => { try { return json(path.join(this.root, "build", "episode_cursor.json")); } catch { return null; } })();
    const progressStage = String(job.state?.lastProgressStage || cursor?.recovery?.lastValidCompleted?.id || "");
    const map = json(path.join(this.root, "production", "EXECUTION_MAP.json"));
    const stageIndex = new Map((map?.stages || []).map((stage, index) => [stage.id, index]));
    const firstSourceIndex = stageIndex.get("S09");
    const completedIndex = stageIndex.get(progressStage);
    if (!Number.isInteger(firstSourceIndex) || !Number.isInteger(completedIndex) || completedIndex < firstSourceIndex - 1) return {ok: true, adopted: false};
    const profile = (() => { try { return json(path.join(this.root, "build", "intelligence", "channel_profile.json")) || {}; } catch { return {}; } })();
    const flow = resolveFlow({root: this.root, episode: job.episode, channelProfile: profile});
    if (!flow.ok || flow.flowId !== FLOW_IDS.POOL_FIRST) return {ok: true, adopted: false, blockedByFlowGate: !flow.ok, reason: flow.reason?.code || "configured flow is not pool-first"};
    const plan = (() => { try { return json(path.join(this.root, "build", "media_plan.json")); } catch { return null; } })();
    if (!plan || typeof plan !== "object") return {ok: false, reason: "active episode media plan is missing; pool-first release revision cannot establish its prior route"};
    const declaredPriorFlowId = plan.flowId || plan.flowIdentity?.flowId || null;
    // Pre-W104 schema-three media plans predate the flow identity fields. A complete
    // same-episode plan with no declared identity is the historical legacy format; the
    // supported release revision immediately invalidates it at S09 and re-authors it
    // under the currently selected flow. Malformed/cross-episode plans still fail closed.
    const legacySchemaThree = declaredPriorFlowId === null
      && Number(plan.schemaVersion) === 3
      && String(plan.episode || "").toUpperCase() === String(job.episode).toUpperCase()
      && Array.isArray(plan.items);
    const priorFlowId = declaredPriorFlowId || (legacySchemaThree ? FLOW_IDS.LEGACY : null);
    if (priorFlowId === FLOW_IDS.POOL_FIRST) return {ok: true, adopted: false, alreadyPoolFirst: true};
    if (priorFlowId !== FLOW_IDS.LEGACY) return {ok: false, reason: "active episode media plan has no recognized flow identity; release revision refuses to guess"};
    const selectionFile = path.join(this.root, "build", "config", "media_flow_selection.json");
    let selectionSha256;
    try { selectionSha256 = fileDigest(selectionFile); }
    catch { return {ok: false, reason: "configured media-flow selection data is missing or unreadable"}; }
    const routeRevisionId = crypto.createHash("sha256").update(JSON.stringify({schemaVersion: 1, jobId: job.jobId, episode: job.episode, releaseEngineTreeHash: release.engineTreeHash, flowId: flow.flowId, selectionSha256}), "utf8").digest("hex");
    const priorRevision = job.state?.poolFirstFlowReleaseRevision;
    if (priorRevision?.routeRevisionId === routeRevisionId) return {ok: true, adopted: false, repeatGuardHit: true, record: priorRevision};
    const invalidatedStages = (map.stages || []).slice(firstSourceIndex).map(stage => stage.id);
    if (invalidatedStages[0] !== "S09" || invalidatedStages.at(-1) !== "S30") return {ok: false, reason: "execution map does not declare the complete S09-S30 invalidation frontier"};
    const record = {
      schemaVersion: 1,
      kind: "validated-engine-release-media-flow-revision",
      routeRevisionId,
      jobId: job.jobId,
      episode: job.episode,
      channelId: String(profile.channel_id || profile.channel_slug || "unknown"),
      releaseEngineTreeHash: release.engineTreeHash,
      selectionSha256,
      fromFlowId: priorFlowId,
      flowId: flow.flowId,
      preservedStages: (map.stages || []).slice(0, firstSourceIndex).map(stage => stage.id),
      invalidatedStages,
      previousFailure: (() => {
        const failure = job.state?.failure || job.failure || {};
        return failure.stage || failure.classification ? {stage: failure.stage || null, classification: failure.classification || null} : null;
      })(),
      adoptedAt: this.timestamp(),
    };
    this.persist(dir, job, {
      status: "claimed",
      failure: null,
      failureDisposition: null,
      deferredWorker: null,
      blockedExternal: null,
      terminalRecoveryProgress: null,
      lastProgressStage: "S08",
      poolFirstFlowReleaseRevision: record,
    });
    return {ok: true, adopted: true, record};
  }
  hasPublishedRevision({job,policy}={}) {
    if(!job?.jobId)return false;
    const inbox=path.join(this.root,policy?.intakeRoot||"production/inbox"),expected=Number(job.state?.pendingRevision?.revision??Number(job.revision||0)+1),prefix=`${job.jobId}.rev-`;
    if(!fs.existsSync(inbox))return false;
    return fs.readdirSync(inbox,{withFileTypes:true}).some(entry=>{if(!entry.isDirectory()||!entry.name.startsWith(prefix)||entry.name.startsWith("."))return false;const match=new RegExp(`^${String(job.jobId).replace(/[.*+?^${}()|[\\]\\]/g,"\\$&")}\\.rev-(\\d+)$`).exec(entry.name);return Boolean(match&&(Number(match[1])===expected||Number(match[1])>expected));});
  }
  resumeEnvironmentBlockedFailure({dir, job} = {}) {
    const state = job?.state || {}, failure = state.failure || job?.failure || {};
    const startupFailure = state.startupFailure && !state.startupComplete;
    if (state.status !== "blocked-infrastructure" || (!failure.stage && !startupFailure)) return null;
    let resolved, current, policy;
    try {
      policy = loadFailurePolicy(this.root);
      resolved = resolveFailureClassification(failure.classification, policy);
      if (resolved.class !== "infrastructure") return null;
      current = environmentFingerprint({root: this.root, policy}).sha256;
    } catch { return null; }
    if (!state.failureDisposition?.environmentFingerprint) return null;
    let timedProbe = null;
    if (current === state.failureDisposition.environmentFingerprint) {
      // Self-healing infrastructure (a maintenance refresh that failed on a transient transfer) gets a
      // bounded timed re-probe; every other infrastructure block still waits for an environment change.
      const rule = policy?.classes?.infrastructure?.timedProbe, prior = state.infrastructureTimedProbe || {};
      const since = Date.parse(prior.lastAt || state.failureDisposition.recordedAt || state.updatedAt || "");
      if (!rule || !(rule.classifications || []).includes(failure.classification) || Number(prior.count || 0) >= Number(rule.maxProbes || 0) || !Number.isFinite(since) || this.now() - since < Number(rule.intervalMs || Infinity)) return null;
      timedProbe = {count: Number(prior.count || 0) + 1, lastAt: this.timestamp(), classification: failure.classification};
    }
    const retryStage = failure.stage || state.lastProgressStage || "startup";
    this.persist(dir, job, {
      status: "claimed", failure: null, failureDisposition: null, deferredWorker: null, blockedExternal: null,
      lastProgressStage: failure.stage || state.lastProgressStage,
      infrastructureChangeRetry: {stage: retryStage, from: state.failureDisposition.environmentFingerprint, to: current, at: this.timestamp(), ...(timedProbe ? {timedProbe: timedProbe.count} : {})},
      ...(timedProbe ? {infrastructureTimedProbe: timedProbe} : {infrastructureTimedProbe: null}),
    });
    return {stage: retryStage, environmentFingerprint: current, ...(timedProbe ? {timedProbe: timedProbe.count} : {})};
  }
  resumeAdoptedEngineRepair({dir, job} = {}) {
    const state = job?.state || {}, failure = state.failure || job?.failure || {};
    if (state.status !== "blocked-engine-defect-repair-pending" || !failure.repairId) return null;
    const engineRoot = resolveEngineRoot(this.root);
    const queue = readRepairQueue(engineRoot).find(row => row.repairId === failure.repairId);
    if (!queue) return {ok: false, status: "blocked-engine-defect-repair-pending", reason: "repair queue record is missing"};
    if (!repairRetryEligibleStatus(queue)) return {ok: false, status: "blocked-engine-defect-repair-pending", reason: `repair lane is ${queue.status}; a completed W68 repair report is required`};
    // Adoption is a channel fact (channel HEAD engine tree + gate manifest); the repair queue is an engine fact.
    const release = adoptedEngineRelease(this.root);
    if (!release || release.engineTreeHash === queue.engineTreeHash) return {ok: false, status: "blocked-engine-defect-repair-pending", reason: "a newer validated engine release/tree hash must be adopted"};
    const retry = markRepairRetry({root: engineRoot, job, queue, adoptedRelease: release, now: new Date(this.now())});
    if (!retry.ok) return {ok: false, status: "blocked-engine-defect-repair-pending", reason: retry.reason};
    const counters = {...(state.counters || {})};
    if (counters[queue.stage]) counters[queue.stage] = {...counters[queue.stage], retries: 0, noProgress: 0};
    this.persist(dir, job, {
      status: "claimed", failure: null, failureDisposition: null, deferredWorker: null, blockedExternal: null,
      lastProgressStage: queue.stage,
      counters,
      adoptedRepairRetry: {repairId: queue.repairId, stage: queue.stage, previousEngineTreeHash: queue.engineTreeHash, adoptedEngineTreeHash: release.engineTreeHash, at: this.timestamp()},
    });
    return {ok: true, status: "claimed", repairId: queue.repairId, stage: queue.stage, engineTreeHash: release.engineTreeHash};
  }
  executeW62FailureDecision({dir, job, queue} = {}) {
    if (!queue || queue.status !== "pending") return {status: "blocked-creative-author-decision", reason: "W62 decision request is not pending"};
    const failClosed = reason => {
      const blocked = {...queue, status: "blocked", blocker: {classification: "w62-decision-invalid", reason: String(reason).slice(0, 1200), recordedAt: this.timestamp()}};
      atomicJson(path.join(this.root, queue.queuePath), blocked);
      this.persist(dir, job, {status: "blocked-human-review", deferredWorker: null, failureDisposition: {...(job.state?.failureDisposition || {}), humanRequired: true, unblockCondition: blocked.blocker.reason}});
      return {status: "blocked-human-review", reason: blocked.blocker.reason};
    };
    const defer = (reason, explicitAt = null, provider = null) => {
      const policy = loadFailurePolicy(this.root);
      const transient = policy.classes.transient;
      const transportAttempts = (Number(queue.transportAttempts) || 0) + 1;
      const circuitOpen = transportAttempts >= transient.maxAttempts;
      const policyAt = this.now() + transientRetryDelay({policy: transient, attempt: transportAttempts, random: this.random});
      const providerAt = Date.parse(explicitAt || "") || 0;
      const nextEligibleAt = circuitOpen ? null : new Date(Math.max(policyAt, providerAt)).toISOString();
      const circuitFingerprint = circuitOpen ? environmentFingerprint({root: this.root, policy}).sha256 : null;
      const updated = {...queue, status: "pending", transportAttempts, nextEligibleAt, circuitOpen, ...(circuitOpen ? {circuitFingerprint} : {}), lastDefer: {classification: "creative-author-unavailable", reason: String(reason || "W62 route deferred").slice(0, 800), recordedAt: this.timestamp()}};
      atomicJson(path.join(this.root, queue.queuePath), updated);
      this.persist(dir, job, {
        status: "blocked-creative-author-decision",
        deferredWorker: circuitOpen ? null : {status: "deferred-rate-limit", nextEligibleAt, provider, reason: updated.lastDefer.reason, recordedAt: this.timestamp()},
        failureDisposition: {...(job.state?.failureDisposition || {}), nextEligibleAt, circuitOpen, creativeAuthorDecision: {...(job.state?.failureDisposition?.creativeAuthorDecision || {}), nextEligibleAt, circuitOpen, transportAttempts}, unblockCondition: circuitOpen ? "one provider-health/environment change permits a half-open W62 probe" : "W62 provider cooldown elapses; creative review verdict remains binding"},
      });
      return {status: "blocked-creative-author-decision", nextEligibleAt, reason: updated.lastDefer.reason};
    };
    const policy = readPolicy(this.root);
    const map = json(path.join(this.root, "production", "EXECUTION_MAP.json"));
    const stage = map?.stages?.find(candidate => candidate?.id === queue.stage);
    const workflow = [...(stage?.persistentSupervisor?.workflow || []), ...(stage?.outerSupervisor?.workflow || [])];
    const step = workflow.find(candidate => candidate?.owner === "creative-author" && candidate?.creativeAuthorTask === queue.taskName);
    if (!stage || !step || !this.reasoningAdapter?.run) return failClosed(`W62 task ${queue.taskName || "<missing>"} is not configured for ${queue.stage || "this stage"}`);
    let model, task;
    try {
      model = resolveCreativeAuthorModel(this.root, policy, step);
      task = taskFor(step, stage, job, dir, model);
      const evidence = inputEvidenceEnvelope(this.root, step.inputs || [], job.episode);
      task.inputEvidence = evidence.evidence;
      task.requiresFileAccess = evidence.requiresFileAccess;
      task.embeddedInputBytes = evidence.embeddedBytes;
      task.purpose = `W62 bounded creative revision for ${queue.classification} at ${queue.stage}`;
      task.repairContext = {
        validator: "hash-bound supervisor failure classification",
        error: String(job.state?.failure?.message || queue.classification || "creative-quality review failed").slice(0, 1600),
        instruction: "Use only the supplied W62 creative-author task and its declared artifacts. Produce a bounded revision for deterministic stage revalidation. Never accept a failed review, override rights, invent evidence, or weaken a validator.",
      };
      task.artifactContract.instruction = [task.artifactContract.instruction, task.repairContext.instruction].filter(Boolean).join("\n\n");
    } catch (error) {
      return failClosed(`W62 route is not safely configured: ${error.message}`);
    }

    const stageRunId = process.env.STAGE_RUN_ID;
    const isolateParentHeartbeat = validStageRunId(stageRunId);
    const controlBefore = isolateParentHeartbeat ? controlPlaneObservation(this.root, stageRunId) : null;
    if (isolateParentHeartbeat && !controlBefore) return failClosed("W62 parent stage control-plane provenance is unavailable");
    const observedBefore = this.observeChanges ? this.observeChanges("before", task) : snapshotFiles(this.root);
    const before = isolateParentHeartbeat ? snapshotReasoningFiles(this.root, stageRunId, controlBefore, observedBefore) : observedBefore;
    let result;
    try { result = this.reasoningAdapter.run(task); }
    catch (error) { return defer(`W62 creative-author route unavailable: ${error.message}`); }
    if (result?.status === "deferred-rate-limit" || result?.classification === "provider-retryable" || result?.classification === "creative-author-unavailable") {
      return defer(result.reason || result.error || "W62 author route deferred", result.nextEligibleAt, result.provider || null);
    }
    if (!result?.ok) {
      const reason = result?.error || "W62 creative-author route returned no decision";
      return failClosed(`${result?.classification || "creative-author-failed"}: ${reason}`);
    }

    const proposalCheck = result.proposal ? validateArtifactProposal({root: this.root, task, result}) : {ok: true};
    if (!proposalCheck.ok) {
      if (proposalCheck.classification === "engine-defect") releaseCreativeCallForRun(this.root, task.runId, {classification: "engine-defect", reason: proposalCheck.defectReason || "proposal-lock-mismatch"});
      return failClosed(`W62 proposal failed identity validation: ${proposalCheck.error}`);
    }
    const controlAfter = isolateParentHeartbeat ? controlPlaneObservation(this.root, stageRunId) : null;
    if (isolateParentHeartbeat && !controlAfter) {
      releaseCreativeCallForRun(this.root, task.runId, {classification: "engine-defect", reason: "lock-mismatch-after-creative-dispatch"});
      return failClosed("W62 parent stage control-plane provenance changed");
    }
    const observedAfter = this.observeChanges ? this.observeChanges("after", task) : snapshotFiles(this.root);
    const after = isolateParentHeartbeat ? snapshotReasoningFiles(this.root, stageRunId, controlAfter, observedAfter) : observedAfter;
    let changed = changedFiles(before, after);
    const sidecars = validateReasoningSidecars({root: this.root, task, result, changedFiles: changed});
    if (!sidecars.ok) {
      releaseCreativeCallForRun(this.root, task.runId, {classification: "engine-defect", reason: "reasoning-lock-or-sidecar-mismatch"});
      return failClosed("W62 task/result sidecar provenance failed validation");
    }
    changed = changed.filter(file => !sidecars.paths.includes(norm(file)));
    const infrastructure = removeVerifiedWorkerInfrastructure({root: this.root, result, before: observedBefore, after: observedAfter, changed});
    if (!infrastructure.ok) return failClosed(infrastructure.error);
    changed = infrastructure.changed;
    const allowed = new Set(task.allowedArtifacts.map(norm));
    const forbidden = changed.filter(file => !allowed.has(norm(file)));
    if (forbidden.length) return failClosed(`W62 changed undeclared creative artifacts: ${forbidden.join(", ")}`);
    const artifactPaths = changed.filter(file => allowed.has(norm(file)));
    if (!artifactPaths.length) return failClosed("W62 decision produced no changed declared creative artifact");
    let artifactHashes;
    try { artifactHashes = Object.fromEntries(artifactPaths.map(relative => {
      const absolute = path.resolve(this.root, relative);
      if (!absolute.startsWith(`${path.resolve(this.root)}${path.sep}`) || !fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) throw new Error(`W62 artifact path is unreadable or escaped the workspace: ${relative}`);
      return [norm(relative), crypto.createHash("sha256").update(fs.readFileSync(absolute)).digest("hex")];
    })); } catch (error) { return failClosed(error.message); }
    const updatedQueue = {...queue, status: "authored-awaiting-stage-validation", completedAt: this.timestamp(), runId: result.runId || task.runId, model: result.model || model.model, changedPaths: artifactPaths.map(norm), artifactHashes};
    atomicJson(path.join(this.root, queue.queuePath), updatedQueue);
    this.persist(dir, job, {
      status: "claimed", failure: null, failureDisposition: null, deferredWorker: null, blockedExternal: null,
      lastProgressStage: stage.id,
      creativeAuthorResolution: {decisionId: queue.decisionId, route: "W62", taskName: queue.taskName, stage: stage.id, round: queue.round, runId: updatedQueue.runId, changedPaths: updatedQueue.changedPaths, artifactHashes, status: "authored-awaiting-stage-validation", at: this.timestamp()},
    });
    return {ok: true, status: "claimed", decisionId: queue.decisionId, stage: stage.id, round: queue.round};
  }
  parkClassDisposition({dir, job} = {}) {
    const state = job?.state || {}, failure = state.failure || job?.failure || {};
    if (!failure.classification) return null;
    if (failure.classification === "stale-reconciliation-repeat" && failure.stage) {
      // A repeat stop holds only while the cause instance is unchanged; a new fingerprint (new TTL window, new
      // evidence, or a newly adopted engine) reopens the stage through the bounded reconciliation path.
      const recorded = String(failure.message || "").match(/fingerprint ([a-f0-9]{64})/)?.[1] || null;
      let current = null;
      try {
        const map = json(path.join(this.root, "production/EXECUTION_MAP.json"));
        const recovery = resolveRecovery({root: this.root, episode: job.episode, map, journal: readStageJournal(this.root)});
        const row = recovery.stages.find(item => item.id === failure.stage);
        if (row) current = staleReconciliationFingerprint({root: this.root, episode: job.episode, stage: {...map.stages.find(item => item.id === row.id), ...row}, cause: failure.cause});
      } catch { current = null; }
      if (recorded && current && current !== recorded) {
        this.persist(dir, job, {status: "claimed", failure: null, failureDisposition: null, staleReconciliation: null, lastProgressStage: failure.stage || state.lastProgressStage});
        return null;
      }
    }
    if (state.status === "blocked-unknown-failure-classification") {
      const currentEngineTreeHash = this.adoptedReleaseEngineTreeHash();
      const blockedEngineTreeHash = state.failureDisposition?.blockedEngineTreeHash || null;
      if (!currentEngineTreeHash || (blockedEngineTreeHash && currentEngineTreeHash === blockedEngineTreeHash)) {
        return {status: state.status, reason: state.failureDisposition?.reason || "failure classification remains unknown under the current adopted engine release"};
      }
      this.persist(dir, job, {
        status: "claimed",
        failure: null,
        failureDisposition: null,
        lastProgressStage: failure.stage || state.lastProgressStage,
        unknownFailureReevaluation: {
          classification: failure.classification,
          stage: failure.stage || null,
          previousEngineTreeHash: blockedEngineTreeHash,
          adoptedEngineTreeHash: currentEngineTreeHash,
          at: this.timestamp(),
        },
      });
      return null;
    }
    let resolved;
    try { resolved = resolveFailureClassification(failure.classification, loadFailurePolicy(this.root)); }
    catch (error) {
      const reason = error instanceof UnknownFailureClassificationError ? error.message : `failure taxonomy unavailable: ${error.message}`;
      const blockedEngineTreeHash = this.adoptedReleaseEngineTreeHash();
      this.persist(dir, job, {status: "blocked-unknown-failure-classification", failureDisposition: {class: "unknown", action: "fail-closed", unknownClassification: failure.classification, reason, humanRequired: true, ...(blockedEngineTreeHash ? {blockedEngineTreeHash} : {})}});
      return {status: "blocked-unknown-failure-classification", reason};
    }
    if (failure.classification === "provider-preflight-stale" && resolved.recovery?.kind === "refresh-prerequisite-before-retry") {
      const pending = state.providerPreflightRetry?.status === "refresh-pending" && state.providerPreflightRetry.fingerprint === failure.preflightFingerprint;
      const used = Number(state.providerPreflightRetryAttempts?.[failure.preflightFingerprint]?.attempts || 0);
      if (pending) return null;
      if (state.providerPreflightRetry?.status === "exhausted" || used >= resolved.recovery.maxAttemptsPerFingerprint)
        return {status: "failed-nonretryable", reason: `bounded ${resolved.recovery.refreshStage} refresh already used for this preflight fingerprint`};
      // This class has an explicit refresh route; it must not enter generic provider cooldown.
      return null;
    }
    let creativeCeilingRetry = false;
    if (resolved.class === "policy-rights" && failure.classification === "creative-call-ceiling") {
      try { creativeCeilingRetry = creativeCeilingLifted(this.root, failure); }
      catch (error) {
        const reason = String(error?.message || error || "unknown creative ceiling check error");
        console.error(`[autopilot] creative-ceiling-check-error: ${reason}`);
        this.persist(dir, job, {creativeCeilingCheckFailure: {classification: "creative-ceiling-check-error", reason, at: this.timestamp()}});
      }
    }
    if (creativeCeilingRetry) {
      // Calls that never reached the model are released (e.g. CLI not logged in); with budget back the stage retries
      // instead of waiting for a human (Video 1 S09, 2026-09-27). A genuinely spent budget still needs review.
      this.persist(dir, job, {status: "claimed", failure: null, failureDisposition: null, lastProgressStage: failure.stage || state.lastProgressStage, creativeBudgetRetry: {stage: failure.stage || state.lastProgressStage, at: this.timestamp()}});
      return null;
    }
    if (resolved.class === "policy-rights") {
      const reason = "human review is required for policy/rights failures";
      if (state.status !== "blocked-human-review") this.persist(dir, job, {status: "blocked-human-review", failureDisposition: {...(state.failureDisposition || {}), class: resolved.class, action: resolved.policy.action, humanRequired: true, unblockCondition: reason}});
      return {status: "blocked-human-review", reason};
    }
    if (resolved.class === "engine-defect" && state.status !== "blocked-engine-defect-repair-pending") {
      this.persist(dir, job, {status: "repair-required", failure: {...failure}});
      return {status: "blocked-engine-defect-repair-pending", reason: "engine-defect failure was migrated to the automatic repair queue"};
    }
    if (resolved.class === "infrastructure" && (state.status !== "blocked-infrastructure" || !state.failureDisposition?.environmentFingerprint)) {
      this.persist(dir, job, {status: "blocked-infrastructure", failure: {...failure}});
      return {status: "blocked-infrastructure", reason: "environment fingerprint recorded; waiting for a change"};
    }
    if (resolved.class === "creative-quality") {
      const disposition = state.failureDisposition || {};
      const decision = disposition.creativeAuthorDecision || {route: "W62", status: "pending", round: 0, maxRounds: resolved.policy.maxRounds, inputFingerprint: failure.inputFingerprint?.sha256 || null};
      const reason = `W62 creative-author decision required (round ${decision.round}/${decision.maxRounds}); current review verdict remains binding`;
      if (state.status === "blocked-creative-author-decision" && decision.queuePath) {
        let request;
        try { request = json(path.join(this.root, decision.queuePath)); } catch { return {status: "blocked-human-review", reason: "W62 decision queue record is missing or unreadable"}; }
        if (request.status !== "pending" || request.decisionId !== decision.decisionId || request.round !== decision.round || request.taskName !== decision.taskName) return {status: "blocked-creative-author-decision", nextEligibleAt: decision.nextEligibleAt || null, reason: request.status === "authored-awaiting-stage-validation" ? "W62 authored proposal is awaiting deterministic stage revalidation" : reason};
        const nextEligibleAt = Date.parse(request.nextEligibleAt || "");
        if (Number.isFinite(nextEligibleAt) && nextEligibleAt > this.now()) return {status: "blocked-creative-author-decision", nextEligibleAt: request.nextEligibleAt, reason: "W62 route cooldown has not elapsed"};
        if (request.circuitOpen) {
          const currentHealth = dependencyFingerprint({root: this.root, policy: loadFailurePolicy(this.root)}).sha256;
          if (currentHealth === request.circuitFingerprint) return {status: "blocked-creative-author-decision", nextEligibleAt: null, reason: "W62 provider health is unchanged after the bounded route circuit"};
        }
        const routed = this.executeW62FailureDecision({dir, job, queue: request});
        return routed?.ok ? null : routed;
      }
      if (state.status === "blocked-human-review") return {status: state.status, reason: disposition.unblockCondition || reason};
      if (state.status !== "blocked-creative-author-decision") {
        this.persist(dir, job, {status: "failed-nonretryable", failure: {...failure}});
        return {status: json(path.join(dir, "job.json"))?.state?.status || "blocked-creative-author-decision", reason};
      }
      return {status: state.status, nextEligibleAt: decision.nextEligibleAt || null, reason};
    }
    if (resolved.class === "engine-defect" && state.status === "blocked-engine-defect-repair-pending") {
      const retry = this.resumeAdoptedEngineRepair({dir, job});
      return retry?.ok ? null : retry;
    }
    if (resolved.class === "infrastructure" && state.status === "blocked-infrastructure") {
      const retry = this.resumeEnvironmentBlockedFailure({dir, job});
      return retry ? null : {status: "blocked-infrastructure", reason: state.failureDisposition?.unblockCondition || "environment fingerprint unchanged"};
    }
    if (resolved.class === "transient" && state.status === "blocked-transient-circuit") {
      const nextEligibleAt = state.failureDisposition?.nextEligibleAt;
      const policy = loadFailurePolicy(this.root);
      const maxCircuitProbes = policy.classes.transient.maxCircuitProbes;
      const currentHealthFingerprint = dependencyFingerprint({root: this.root, policy}).sha256;
      if (nextEligibleAt && Date.parse(nextEligibleAt) > this.now()) return {status: "blocked-transient-circuit", nextEligibleAt, reason: "bounded provider circuit probe cooldown has not elapsed"};
      if (!nextEligibleAt && currentHealthFingerprint === state.failureDisposition?.circuitFingerprint) return {status: "blocked-transient-circuit", nextEligibleAt: null, reason: "provider health and environment fingerprint are unchanged after the one circuit probe"};
      const probeCount = Number(state.failureDisposition?.circuitProbeCount) || 0;
      if (probeCount >= maxCircuitProbes) return {status: "blocked-transient-circuit", nextEligibleAt: null, reason: `provider circuit probe ceiling exhausted (${probeCount}/${maxCircuitProbes})`};
      this.persist(dir, job, {status: "claimed", failure: null, deferredWorker: null, failureDisposition: {...(state.failureDisposition || {}), circuitProbeCount: probeCount + 1, halfOpenProbe: true}, lastProgressStage: failure.stage});
      return null;
    }
    if (resolved.class === "transient" && !state.failureDisposition?.failureIdentity) {
      this.persist(dir, job, {status: "claimed", failure: {...failure}});
      return {status: "deferred-rate-limit", nextEligibleAt: json(path.join(dir, "job.json"))?.state?.failureDisposition?.nextEligibleAt || null, reason: "legacy transient failure migrated to bounded taxonomy backoff"};
    }
    return null;
  }
  reopenInputChangedFailure({dir, job, policy} = {}) {
    const state = job?.state || {};
    const failure = state.failure || job?.failure || {};
    const stageId = failure.stage;
    if (state.status !== "failed-nonretryable" || !stageId || failure.classification === "invalid-manifest") return null;
    let failureDisposition;
    try { failureDisposition = resolveFailureClassification(failure.classification, loadFailurePolicy(this.root)); }
    catch { return null; }
    let map;
    try { map = json(path.join(this.root, "production", "EXECUTION_MAP.json")); }
    catch { return null; }
    const stage = (map?.stages || []).find(candidate => candidate?.id === stageId);
    if (!stage || (!stage.script && !stage.stageRunnerName && !stage.persistentSupervisor?.workflow && !stage.outerSupervisor?.workflow && !stage.unattended?.safe)) return null;
    let current;
    try { current = computeStageInputFingerprint({root: this.root, episode: job.episode, stage: stageId, gitHead: this.gitHead}); }
    catch { return null; }

    // A validated adopted release, together with the hash-bound standing user grant, is
    // the retry authority. It is independent of the original gate pin timestamp and does
    // not depend on a per-message allow-list. The normal stage workflow retry path below
    // creates a fresh generation only for this failed stage.
    const hasAdoptionResolver = typeof this.adoptedEngineReleaseIdentity === "function";
    const adoptedRelease = hasAdoptionResolver ? this.adoptedEngineReleaseIdentity() : null;
    const standingAuthority = standingEngineReleaseRetryAuthority(this.root);
    const adoptedEngineTreeHash = String(adoptedRelease?.engineTreeHash || "").toLowerCase();
    if (standingAuthority && /^[a-f0-9]{64}$/.test(adoptedEngineTreeHash)) {
      const priorInputRetryHistory = Array.isArray(state.inputChangeRetryHistory) ? state.inputChangeRetryHistory : [];
      if (priorInputRetryHistory.some(entry => entry?.stage === stageId && entry?.source === "adopted-engine-release" && entry?.engineTreeHash === adoptedEngineTreeHash)) return null;
      const failureEngineTreeHash = /^[a-f0-9]{64}$/i.test(String(failure.engineTreeHash || "")) ? failure.engineTreeHash.toLowerCase() : null;
      const failedStageTree = engineIdentityValue(failure.inputFingerprint?.files?.["@engine/tree"]);
      let previousEngineIdentity = null;
      let engineTreeChanged = null;
      if (failureEngineTreeHash) {
        previousEngineIdentity = {kind: "engine-tree-hash", value: failureEngineTreeHash};
        engineTreeChanged = failureEngineTreeHash !== adoptedEngineTreeHash;
      } else if (/^[a-f0-9]{64}$/i.test(String(failedStageTree || ""))) {
        previousEngineIdentity = {kind: "stage-engine-fingerprint", value: failedStageTree.toLowerCase()};
        engineTreeChanged = failedStageTree.toLowerCase() !== adoptedEngineTreeHash;
      } else {
        const workflowEngineTreeHash = failedWorkflowEngineTree({root: this.root, job, stageId, failure});
        if (workflowEngineTreeHash) {
          previousEngineIdentity = {kind: "engine-tree-hash", value: workflowEngineTreeHash};
          engineTreeChanged = workflowEngineTreeHash !== adoptedEngineTreeHash;
        } else {
          const failedCommit = String(engineIdentityValue(failure.inputFingerprint?.files?.["@engine/commit"]) || failure.engineContract?.commit || "").toLowerCase();
          const adoptedSourceCommit = String(adoptedRelease.sourceCommit || "").toLowerCase();
          if (/^[a-f0-9]{40,64}$/.test(failedCommit) && /^[a-f0-9]{40,64}$/.test(adoptedSourceCommit)) {
            previousEngineIdentity = {kind: "source-commit", value: failedCommit};
            engineTreeChanged = failedCommit !== adoptedSourceCommit;
          }
        }
      }

      const alreadyRetriedOnEngine = Boolean(
        state.inputChangeRetryEngine?.[stageId] === adoptedEngineTreeHash ||
        priorInputRetryHistory.some(entry => entry?.stage === stageId && entry?.engineTreeHash === adoptedEngineTreeHash)
      );
      if (engineTreeChanged === true && !alreadyRetriedOnEngine) {
        const storedCounter = state.counters?.[stageId] || {};
        const retryIdentity = stage.retryIdentity || null;
        const counters = retryIdentity && storedCounter.retryIdentity !== retryIdentity
          ? {retries: 0, noProgress: 0, retryIdentity}
          : {...storedCounter, retries: Number(storedCounter.retries) || 0, noProgress: Number(storedCounter.noProgress) || 0, ...(retryIdentity ? {retryIdentity} : {})};
        const priorInputRetries = Number(state.inputChangeRetryCounts?.[stageId]) || 0;
        const nextRetryCount = inputChangeRetriesUsed({
          engineTreeHash: adoptedEngineTreeHash,
          lastRetryEngine: state.inputChangeRetryEngine?.[stageId],
          stageRetries: counters.retries,
          priorInputRetries,
          engineChangeConfirmed: true,
        }) + 1;
        const at = this.timestamp();
        const inputChangeRetry = {
          from: failure.inputFingerprint?.sha256 || previousEngineIdentity?.value || null,
          to: current.sha256,
          at,
          changedPaths: ["@adopted-engine/tree"],
          source: "adopted-engine-release",
          engineTreeHash: adoptedEngineTreeHash,
        };
        const inputChangeRetryHistory = [...priorInputRetryHistory, {
          stage: stageId,
          ...inputChangeRetry,
          previousEngineIdentity,
          standingAuthorization: {grantId: standingAuthority.grantId, userStatementSha256: standingAuthority.userStatementSha256},
        }];
        this.persist(dir, job, {
          status: "claimed",
          failure: null,
          failureDisposition: null,
          deferredWorker: null,
          blockedExternal: null,
          lastProgressStage: stageId,
          counters: {...(state.counters || {}), [stageId]: {...counters, retries: nextRetryCount}},
          inputChangeRetryCounts: {...(state.inputChangeRetryCounts || {}), [stageId]: nextRetryCount},
          inputChangeRetryEngine: {...(state.inputChangeRetryEngine || {}), [stageId]: adoptedEngineTreeHash},
          inputChangeRetry,
          inputChangeRetryHistory,
          inputChangeRetryPending: {stage: stageId, to: current.sha256, at},
        });
        return {stage: stageId, fingerprint: current.sha256, engineTreeHash: adoptedEngineTreeHash, previousEngineIdentity};
      }
    }

    // A plain stage exit ("nonretryable", taxonomy class control-flow) says only that the stage failed;
    // when its declared inputs/config then change, one bounded retry per change is the right response.
    // Creative-quality, policy/rights and invalid-manifest failures never reopen here.
    const genericStageExit = failureDisposition.class === "control-flow" && ["nonretryable", "workflow-order-not-ready", "workflow-step-failed"].includes(String(failure.classification || "").toLowerCase());
    const fingerprintPolicy = map?.failureInputFingerprint || {};
    if (failureDisposition.class !== "input-config" && !genericStageExit) return null;
    const classification = String(failure.classification || "").toLowerCase();
    if ((fingerprintPolicy.nonRetryableClassificationPrefixes || []).some(prefix => classification.startsWith(String(prefix).toLowerCase()))) return null;

    let changedPaths = [];
    let from = null;
    let legacy = false;
    if (failure.inputFingerprint !== undefined && failure.inputFingerprint !== null) {
      if (failure.inputFingerprint.unavailable) return null;
      if (typeof failure.inputFingerprint.sha256 !== "string" || !failure.inputFingerprint.files || typeof failure.inputFingerprint.files !== "object") return null;
      if (failure.inputFingerprint.sha256 === current.sha256) return null;
      changedPaths = changedFingerprintPaths(failure.inputFingerprint, current);
      if (!changedPaths.length) return null;
      from = failure.inputFingerprint.sha256;
    } else {
      legacy = true;
      changedPaths = committedInputChangesAfterFailure({
        root: this.root,
        inputPaths: current.declaredInputPaths,
        recordedAt: failure.recordedAt,
        getLastCommittedChangeAt: this.getLastCommittedChangeAt,
      });
      if (!changedPaths.length) return null;
    }

    // Engine identity and code changes use the adopted-release authority above. The
    // hash-validated standing authorization is itself a protected stage input, so its
    // changed fingerprint retains the independent input-change retry guard.
    const engineChangedPaths = changedPaths.filter(relative => String(relative).replaceAll("\\", "/").startsWith("@engine/"));
    const standingAuthorizationPath = `@engine/${STANDING_USER_AUTHORIZATIONS_FILE}`;
    const standingAuthorizationOnlyChange = engineChangedPaths.length > 0 &&
      engineChangedPaths.every(relative => String(relative).replaceAll("\\", "/") === standingAuthorizationPath) &&
      Boolean(standingAuthority);
    if (hasAdoptionResolver && engineChangedPaths.length && !standingAuthorizationOnlyChange) return null;

    const retryLimit = failureDisposition.policy.maxRetriesPerStageEpisode;
    if (!Number.isInteger(retryLimit) || retryLimit < 0) return null;
    const storedCounter = state.counters?.[stageId] || {};
    const retryIdentity = stage.retryIdentity || null;
    const counters = retryIdentity && storedCounter.retryIdentity !== retryIdentity
      ? {retries: 0, noProgress: 0, retryIdentity}
      : {...storedCounter, retries: Number(storedCounter.retries) || 0, noProgress: Number(storedCounter.noProgress) || 0, ...(retryIdentity ? {retryIdentity} : {})};
    const priorInputRetries = Number(state.inputChangeRetryCounts?.[stageId]) || 0;
    // Each newly adopted engine release is a fix attempt: an engine change restores ONE retry for this stage
    // (budget keyed by engine tree hash). Without it, the first retry exhausted the stage forever and every
    // later shipped fix needed a manual reopen (Video 1 S06, 2026-09-26). Still bounded: one per release.
    let engineTreeHash = null;
    // Every newly adopted engine release restores one retry for every stage, whether or not engine files appear in that
    // stage's own fingerprint (S09's did not, so a shipped fix could not reopen it; 2026-09-27).
    engineTreeHash = this.currentEngineTreeHash();
    const priorInputRetryHistory = Array.isArray(state.inputChangeRetryHistory) ? state.inputChangeRetryHistory : [];
    const alreadyRetriedOnEngine = Boolean(engineTreeHash && (
      state.inputChangeRetryEngine?.[stageId] === engineTreeHash ||
      priorInputRetryHistory.some(entry => entry?.stage === stageId && entry?.engineTreeHash === engineTreeHash)
    ));
    const usedRetries = alreadyRetriedOnEngine
      ? Math.max(1, inputChangeRetriesUsed({engineTreeHash, lastRetryEngine: state.inputChangeRetryEngine?.[stageId], stageRetries: counters.retries, priorInputRetries}))
      : inputChangeRetriesUsed({engineTreeHash, lastRetryEngine: state.inputChangeRetryEngine?.[stageId], stageRetries: counters.retries, priorInputRetries});
    const triedInputFingerprints = new Set(priorInputRetryHistory
      .filter(entry => entry?.stage === stageId && typeof entry.to === "string")
      .map(entry => entry.to));
    // A first-seen input state may reopen after the ordinary retry budget is spent, but each
    // fingerprint is eligible once and each stage gets at most six distinct input retries.
    // The ordinary budget (one retry per stage per adopted engine release) always applies first; the distinct-
    // fingerprint allowance only extends it. Applying the cap unconditionally blocked every reopen once a stage's
    // history held six fingerprints (Video 1 S06 had thirteen, 2026-09-27).
    // An identical input state (engine files included) already tried is never retried.
    if (triedInputFingerprints.has(current.sha256)) return null;
    if (usedRetries >= retryLimit && triedInputFingerprints.size >= MAX_DISTINCT_INPUT_RETRIES) return null;

    const at = this.timestamp();
    const inputChangeRetry = {from, to: current.sha256, at, changedPaths};
    const nextRetryCount = usedRetries + 1;
    const inputChangeRetryHistory = [...priorInputRetryHistory, {stage: stageId, ...inputChangeRetry, ...(engineTreeHash ? {engineTreeHash} : {}), ...(legacy ? {source: "legacy-last-committed-change"} : {})}];
    this.persist(dir, job, {
      status: "claimed",
      failure: null,
      failureDisposition: null,
      deferredWorker: null,
      blockedExternal: null,
      lastProgressStage: stageId,
      counters: {...(state.counters || {}), [stageId]: {...counters, retries: nextRetryCount}},
      inputChangeRetryCounts: {...(state.inputChangeRetryCounts || {}), [stageId]: nextRetryCount},
      ...(engineTreeHash ? {inputChangeRetryEngine: {...(state.inputChangeRetryEngine || {}), [stageId]: engineTreeHash}} : {}),
      inputChangeRetry,
      inputChangeRetryHistory,
      inputChangeRetrySource: legacy ? "legacy-last-committed-change" : "fingerprint-change",
      inputChangeRetryPending: {stage: stageId, to: current.sha256, at},
    });
    return {stage: stageId, fingerprint: current.sha256, changedPaths};
  }
  refreshCursorAfterTerminalFailure({dir, job, boundary, reason = "terminal failure"} = {}) {
    if (boundary?.phaseSteps) return {ok: true};
    if (typeof this.executor.refreshCursor !== "function") return {ok: true};
    const refreshed = this.executor.refreshCursor({
      root: this.root,
      episode: job.episode,
      boundary,
    });
    if (refreshed?.ok) return refreshed;
    const priorFailure = job.state?.failure || null;
    this.persist(dir, job, {
      // Keep the production failure as the primary stop reason. The cursor problem is a
      // secondary control-plane failure and must never overwrite or demote the S15 cause.
      status: "failed-nonretryable",
      projectionFailure: {
        classification: "cursor-projection-failed",
        underlyingClassification: refreshed?.classification || "engine-not-ready",
        stage: boundary?.id || priorFailure?.stage || null,
        message: refreshed?.error || `episode cursor refresh after ${reason} failed`,
        primaryFailure: priorFailure
          ? {classification: priorFailure.classification || null, stage: priorFailure.stage || null, message: priorFailure.message || null, recordedAt: priorFailure.recordedAt || null}
          : null,
        recordedAt: this.timestamp(),
      },
    });
    return {ok: false, ...refreshed, reason: "cursor-refresh-after-terminal-failure"};
  }
  runTerminalReviewQualityRecovery({dir, job, before, qualityRecovery, terminalMeta, terminalGapRows, preservedGapNames = []} = {}) {
    if (!terminalMeta?.packageScript || !terminalMeta?.verifyPackageScript || !qualityRecovery?.batchHash || !Array.isArray(terminalGapRows) || !terminalGapRows.length)
      return {status: "repair-required", stage: before?.id || "S15", reason: "terminal-review-quality-recovery-contract-missing"};
    const terminalAttestation = path.join(dir, "terminal-review-quality-attestation.json");
    const ladderReceiptFile = path.join(this.root, "assets", "history", "_review", "treatment_ladder_receipt.json");
    const preConversionPlanSha256 = (() => { try { return sha(path.join(this.root, "build", "media_plan.json")); } catch { return null; } })();
    const selective = preservedGapNames.length > 0;
    atomicJson(terminalAttestation, {
      schemaVersion: 1,
      kind: "terminal-review-quality",
      scope: selective ? "selective-terminal" : "complete-terminal",
      episode: job.episode,
      batchHash: qualityRecovery.batchHash,
      gapSha256: qualityRecovery.gapSha256,
      gaps: terminalGapRows.map(gap => ({name: gap.name, source: gap.source, reason: gap.reason, ...(gap.assignmentResolution ? {assignmentResolution: gap.assignmentResolution} : {})})),
      preservedGapNames: preservedGapNames.slice().sort(),
      proof: {
        exhausted: true,
        selectiveTerminal: selective,
        cycleCount: qualityRecovery.cycleCount,
        maxEpisodeWideningCycles: qualityRecovery.maxEpisodeWideningCycles,
        noYieldCycles: qualityRecovery.noYieldCycles,
        exhaustion: qualityRecovery.exhaustion || null,
        coverageRecovery: qualityRecovery.coverageRecovery ? {
          attempts: qualityRecovery.coverageRecovery.attempts,
          maxAttempts: qualityRecovery.coverageRecovery.maxAttempts,
          completedAt: qualityRecovery.coverageRecovery.completedAt || null,
          gaps: (qualityRecovery.coverageRecovery.gaps || []).slice().sort(),
        } : null,
        source: qualityRecovery.source || "review-quality",
        preConversionPlanSha256,
        generatedAt: this.timestamp(),
      },
    });
    const terminalStep = {
      id: "resolve-terminal-review-quality-gaps",
      kind: terminalMeta.kind || "exhausted-review-quality",
      packageScript: terminalMeta.packageScript,
      args: ["--attestation", terminalAttestation],
    };
    const converted = this.executor.runPackage({root: this.root, episode: job.episode, stage: before, step: terminalStep, script: terminalStep.packageScript, args: terminalStep.args, env: {}});
    const convertedDeferred = converted?.status === "deferred-rate-limit" || converted?.providerDeferred === true || converted?.result?.status === 75 || converted?.classification === "provider-retryable";
    if (convertedDeferred || !converted?.ok) {
      const classification = convertedDeferred ? "provider-retryable" : (converted?.classification || "nonretryable");
      const deferredAt = convertedDeferred ? (converted.nextEligibleAt || nextProviderEligibleAt(this.root, {explicitAt: converted.nextEligibleAt, provider: converted.provider, nowMs: this.now()})) : null;
      this.persist(dir, job, {
        status: convertedDeferred ? "claimed" : statusForFailure(classification),
        deferredWorker: convertedDeferred ? {status: "deferred-rate-limit", nextEligibleAt: deferredAt || null, provider: converted.provider || null, reason: converted.reason || "provider rate limit during terminal review-quality recovery", recordedAt: this.timestamp()} : null,
        failure: convertedDeferred ? null : {classification, stage: before.id, message: converted?.error || "terminal review-quality conversion failed", recordedAt: this.timestamp()},
        qualityGapRecovery: {...qualityRecovery, terminalMissRecovery: {status: "failed", batchHash: qualityRecovery.batchHash, scope: selective ? "selective-terminal" : "complete-terminal", gaps: terminalGapRows.length, preservedGapNames, recordedAt: this.timestamp()}},
      });
      return {status: convertedDeferred ? "deferred-rate-limit" : statusForFailure(classification), stage: before.id, reason: "terminal-review-quality-conversion-failed", nextEligibleAt: deferredAt || null};
    }
    const resultingBatchHash = (() => { try { return readJson(path.join(this.root, "assets", "history", "_review", "candidates.json")).batchHash || null; } catch { return null; } })();
    const resultingGapSha256 = (() => { try { return sha(path.join(this.root, "assets", "history", "_review", "shortlist_gaps.json")); } catch { return null; } })();
    const resultingPlanSha256 = (() => { try { return sha(path.join(this.root, "build", "media_plan.json")); } catch { return null; } })();
    const attestationSha256 = (() => { try { return sha(terminalAttestation); } catch { return null; } })();
    let treatmentLadderReceipt = null;
    try {
      treatmentLadderReceipt = readJson(ladderReceiptFile);
      if (!validateTreatmentLadderReceipt({
        receipt: treatmentLadderReceipt,
        episode: job.episode,
        batchHash: qualityRecovery.batchHash,
        gapSha256: qualityRecovery.gapSha256,
        planSha256: preConversionPlanSha256,
        resultingBatchHash,
        resultingGapSha256,
        resultingPlanSha256,
        attestationSha256,
      })) throw new Error("receipt source/result identity or seal is stale");
    } catch (error) {
      this.persist(dir, job, {status: "failed-nonretryable", deferredWorker: null, failure: {classification: "terminal-treatment-ladder-invalid", stage: before.id, message: `S15 treatment ladder receipt is missing or invalid: ${error.message}`, recordedAt: this.timestamp()}});
      return {status: "failed-nonretryable", stage: before.id, reason: "terminal-treatment-ladder-invalid"};
    }
    const verifyStep = {id: "verify-terminal-review-quality-gaps", kind: "deterministic-review-verifier", packageScript: terminalMeta.verifyPackageScript, args: []};
    const verified = this.executor.runPackage({root: this.root, episode: job.episode, stage: before, step: verifyStep, script: verifyStep.packageScript, args: [], env: {}});
    if (!verified?.ok) {
      const classification = verified?.classification || "nonretryable";
      this.persist(dir, job, {
        status: statusForFailure(classification),
        deferredWorker: null,
        failure: {classification, stage: before.id, message: verified?.error || "terminal review-quality verification failed", recordedAt: this.timestamp()},
        qualityGapRecovery: {...qualityRecovery, terminalMissRecovery: {status: "failed-verification", batchHash: qualityRecovery.batchHash, scope: selective ? "selective-terminal" : "complete-terminal", gaps: terminalGapRows.length, preservedGapNames, recordedAt: this.timestamp()}},
      });
      return {status: statusForFailure(classification), stage: before.id, reason: "terminal-review-quality-verification-failed"};
    }
    if (!before.phaseSteps && typeof this.executor.refreshCursor === "function") {
      const cursorAfterRecovery = this.executor.refreshCursor({root: this.root, episode: job.episode, boundary: before});
      if (!cursorAfterRecovery?.ok) {
        this.persist(dir, job, {status: "repair-required", failure: {classification: cursorAfterRecovery?.classification || "engine-not-ready", stage: before.id, message: cursorAfterRecovery?.error || "cursor refresh after terminal review-quality recovery failed", recordedAt: this.timestamp()}});
        return {status: "repair-required", reason: "cursor-refresh-after-terminal-review-quality"};
      }
    }
    this.persist(dir, job, {
      status: "claimed",
      deferredWorker: null,
      failure: null,
      lastProgressStage: before.id,
      qualityGapRecovery: {...qualityRecovery, treatmentLadderReceipt: {episode: String(job.episode || "").toUpperCase(), file: path.relative(this.root, ladderReceiptFile).replaceAll("\\", "/"), receiptSha256: treatmentLadderReceipt.receiptSha256, fileSha256: sha(ladderReceiptFile), sourceBatchHash: qualityRecovery.batchHash, resultingBatchHash, outcomeCount: treatmentLadderReceipt.outcomes.length, recordedAt: this.timestamp()}, terminalMissRecovery: {status: "completed", batchHash: qualityRecovery.batchHash, scope: selective ? "selective-terminal" : "complete-terminal", gaps: terminalGapRows.length, preservedGapNames, attestation: path.relative(this.root, terminalAttestation).replaceAll("\\", "/"), completedAt: this.timestamp()}, completedAt: this.timestamp()},
    });
    return {status: "progressed", stage: before.id, nextStage: before.id, terminalReviewQualityRecovery: true, convertedGaps: terminalGapRows.length, preservedGapNames};
  }
  refreshCursorBeforeTerminalEligibility({dir, job} = {}) {
    if (typeof this.executor.refreshCursor !== "function") return {ok: true};
    const refreshed = this.executor.refreshCursor({root: this.root, episode: job?.episode, boundary: null});
    if (refreshed?.ok) return {ok: true};
    const primary = job?.state?.failure || job?.failure || {};
    // The legacy cursor projector cannot represent this already hash-bound S15 terminal
    // boundary and reports a generic engineering failure. Defer only that exact projection;
    // terminalRepairEligibility still validates the live batch, gap, authority and DAG before
    // any continuation is compiled. Unrelated terminal failures remain fail-closed here.
    const typedS15Boundary = primary.stage === "S15" &&
      primary.classification === "review-resourcing-exhausted" &&
      primary.message === S15_TYPED_FRONTIER_FAILURE_MESSAGE &&
      job?.state?.lastProgressStage === "S14" &&
      job?.state?.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED";
    if (typedS15Boundary) return {ok: true, projectionDeferred: true, reason: "typed S15 terminal boundary awaits its bounded recovery decision"};
    this.persist(dir, job, {
      status: "failed-nonretryable",
      projectionFailure: {
        classification: refreshed?.classification || "engine-not-ready",
        stage: primary.stage || job?.state?.lastProgressStage || null,
        message: refreshed?.error || "episode cursor refresh before terminal recovery eligibility failed",
        primaryFailure: {
          classification: primary.classification || null,
          stage: primary.stage || null,
          message: primary.message || null,
        },
        recordedAt: this.timestamp(),
      },
    });
    return {ok: false, reason: "cursor-refresh-before-terminal-recovery", ...refreshed};
  }

  staleReconciliationAlreadyUsed({episode, stage, cause, fingerprint, job} = {}) {
    const priorAttempt = job?.state?.staleReconciliation;
    if (!fingerprint) return true;
    if (job?.state?.staleReconciliationAttempts?.[fingerprint]) return true;
    if (priorAttempt?.stage === stage && priorAttempt?.cause === cause && priorAttempt.fingerprint === fingerprint && ["attempted", "completed"].includes(priorAttempt.status)) return true;
    try {
      const journal = readStageJournal(this.root);
      return (journal.history || []).some(event =>
        event?.event === "auto-reconciled" &&
        String(event.episode || "").toUpperCase() === String(episode || "").toUpperCase() &&
        event.reconciledStage === stage &&
        event.cause === cause && event.details?.fingerprint === fingerprint
      );
    } catch {
      // A malformed journal is already a fail-closed recovery condition. Do not risk a second
      // producer attempt when the history cannot be reconciled.
      return true;
    }
  }

  staleReconciliationStop({dir, job, stage, classification, cause, costClass, action, reason} = {}) {
    const message = `${reason || "completed stage is stale"}; action: ${action || "inspect current evidence"}`;
    let failureStatus = "repair-required";
    try {
      if (resolveFailureClassification(classification || "stale-reconciliation-required", loadFailurePolicy(this.root)).class === "input-config") failureStatus = "failed-nonretryable";
    } catch { /* persist() records and fails closed on an unknown classification below. */ }
    this.persist(dir, job, {
      status: failureStatus,
      staleReconciliation: {
        status: "stopped",
        stage: stage?.id || null,
        cause: cause || "unclassified-stale",
        costClass: costClass || "c",
        action: action || null,
        reason: reason || null,
        recordedAt: this.timestamp(),
      },
      failure: {
        classification: classification || "stale-reconciliation-required",
        stage: stage?.id || null,
        cause: cause || "unclassified-stale",
        costClass: costClass || "c",
        message,
        action: action || null,
        recordedAt: this.timestamp(),
      },
    });
    const persistedStatus = json(path.join(dir, "job.json"))?.state?.status || failureStatus;
    return {
      status: persistedStatus,
      stage: stage?.id || null,
      reason: "stale-reconciliation-stop",
      classification: classification || "stale-reconciliation-required",
      cause: cause || "unclassified-stale",
      costClass: costClass || "c",
      action: action || null,
    };
  }

  reconcileStaleBoundary({dir, job, before, policy} = {}) {
    if (before?.state !== "COMPLETED_STALE") return null;
    const config = loadStalenessReconciliation(this.root);
    if (!config) return null;
    const cause = classifyStaleStage(before, config);
    if (!cause) return null;
    if (cause.class === "upstream-pending") {
      // The resolver normally returns the earliest boundary. Re-resolve legacy cursor rows
      // rather than dispatching a downstream producer or persisting a human-input failure.
      const map = json(path.join(this.root, "production/EXECUTION_MAP.json"));
      const recovery = resolveRecovery({root: this.root, episode: job.episode, map, journal: readStageJournal(this.root)});
      const upstream = recovery.stages.find(row => row.state !== RecoveryState.COMPLETED_VALID);
      if (upstream?.state === RecoveryState.COMPLETED_STALE && upstream.id !== before.id)
        return this.reconcileStaleBoundary({dir, job, before: {...map.stages.find(row => row.id === upstream.id), ...upstream}, policy});
      return {handled: true, stop: {status: "upstream-pending", stage: before.id, nextStage: upstream?.id || null, reason: cause.reason}};
    }
    const fingerprint = staleReconciliationFingerprint({root: this.root, episode: job.episode, stage: before, cause: cause.id});
    const stop = (classification, action = cause.action, reason = cause.reason) => ({
      handled: true,
      stop: this.staleReconciliationStop({dir, job, stage: before, classification, cause: cause.id, costClass: cause.class, action, reason}),
    });

    if (this.staleReconciliationAlreadyUsed({episode: job.episode, stage: before.id, cause: cause.id, fingerprint, job}))
      return stop("stale-reconciliation-repeat", "Inspect the unchanged evidence before retrying this cause instance.", `stale cause ${cause.id} with fingerprint ${fingerprint} was already auto-reconciled for ${before.id}`);
    if (cause.class === "c")
      return stop("stale-reconciliation-human-input", cause.action, cause.reason);
    if (!["a", "b"].includes(cause.class))
      return stop("stale-reconciliation-unknown-class", "Correct the staleness class table before resuming this stage.", `unknown staleness cost class ${cause.class}`);
    if (cause.class === "b" && !staleProviderAuthorization(job, before, {root: this.root, cause: cause.id}))
      return stop("stale-reconciliation-provider-budget", cause.action, `${before.id} stale cause ${cause.id} requires paid/provider work but no existing budget or authorization covers it`);
    if (cause.class === "a" && cause.rebuildSafe !== true)
      return stop("stale-reconciliation-unsafe-rebuild", "Approve a deterministic rebuild-safe producer in the staleness class table before retrying.", `${before.id} cause ${cause.id} is class a but rebuildSafe is disabled`);
    const declaredWorkflow = cause.workflow === "declared-stage-workflow";
    const steps = cause.steps || [];
    if (!steps.length && !declaredWorkflow)
      return stop("stale-reconciliation-no-producer", cause.action, `${before.id} cause ${cause.id} declares no producer steps`);
    if (cause.class === "a" && steps.some(step => !DETERMINISTIC_STALENESS_KINDS.has(String(step?.kind || ""))))
      return stop("stale-reconciliation-unsafe-step", "Correct the class table so class-a reconciliation contains deterministic/provider-free steps only.", `${before.id} cause ${cause.id} contains a non-deterministic step`);
    if (declaredWorkflow && (!(before.persistentSupervisor?.workflow || before.outerSupervisor?.workflow)?.length || before.id !== "S06"))
      return stop("stale-reconciliation-no-producer", cause.action, `${before.id} has no declared workflow for stale reconciliation`);
    if (!declaredWorkflow && typeof this.executor.runPackage !== "function")
      return stop("stale-reconciliation-executor-unavailable", "Use an executor that exposes the declared stage producer package route.", `${before.id} stale producer executor is unavailable`);

    // Seal the one-shot attempt before invoking any producer. If a child exits after consuming
    // budget but before it can publish a completion event, the next supervisor poll sees this
    // durable attempt marker and stops instead of buying the same stale cause again.
    this.persist(dir, job, {
      staleReconciliationAttempts: {...(job.state?.staleReconciliationAttempts || {}), [fingerprint]: {stage: before.id, cause: cause.id, attemptedAt: this.timestamp()}},
      staleReconciliation: {
        status: "attempted",
        fingerprint,
        stage: before.id,
        cause: cause.id,
        costClass: cause.class,
        reason: before.reason,
        attemptedAt: this.timestamp(),
      },
    });
    const beforeHashes = hashBoundEvidence(this.root, before, job.episode), executed = [];
    if (declaredWorkflow) {
      const identity = scriptAuthoringIdentityStatus({root: this.root, episode: job.episode});
      if (identity.current) {
        const step = {id: "script-validate", kind: "deterministic-validator", packageScript: "script:validate", args: [job.episode]},
          validation = this.executor.runPackage({root: this.root, episode: job.episode, stage: before, step, script: step.packageScript, args: step.args, env: {}});
        if (!validation?.ok) return {handled: true, result: {...validation, ok: false, stage: before.id, staleReconciliation: {stage: before.id, cause: cause.id, costClass: cause.class, validationOnly: true}}};
        executed.push({id: step.id, kind: step.kind, packageScript: step.packageScript, ok: true});
      } else {
      const basis = {stage: before.id, cause: cause.id, errors: identity.errors};
      const workflowRetry = {kind: "s06-authoring-input-drift", reason: "S06 authoring evidence is missing or stale", details: basis, id: sha256Object({stage: "S06", kind: "s06-authoring-input-drift", basis})};
      const result = this.executeWorkflow(before, job, dir, policy, {workflowRetry});
      if (!result?.ok) return {handled: true, result: {...result, staleReconciliation: {stage: before.id, cause: cause.id, costClass: cause.class, workflow: true}}};
      executed.push(...(result.runs || result.reasoningRuns || []).map(run => ({id: run.step || run.stepId || run.packageScript || run.kind, kind: run.kind || null, packageScript: run.packageScript || null, ok: true})));
      }
      const afterHashes = hashBoundEvidence(this.root, before, job.episode);
      try {
        recordAutoReconciled(this.root, {episode: job.episode, reconciledStage: before.id, cause: cause.id, costClass: cause.class, reason: before.reason, beforeHashes, afterHashes, steps: executed, supervisorRunId: this.instanceId, details: {fingerprint, rebuildSafe: true, workflow: "declared-stage-workflow", policy: STALENESS_CONFIG_RELATIVE}});
      } catch (error) {
        return stop("stale-reconciliation-journal-failed", "Repair the stage journal before retrying; producer output is not trusted without a reconciliation record.", `auto-reconciled journal event could not be recorded: ${error.message}`);
      }
      this.persist(dir, job, {staleReconciliation: {status: "completed", fingerprint, stage: before.id, cause: cause.id, costClass: cause.class, reason: before.reason, beforeHashes, afterHashes, completedAt: this.timestamp()}});
      return {handled: true, result: {ok: true, progressed: true, autoReconciled: true, staleReconciliation: {stage: before.id, cause: cause.id, costClass: cause.class, workflow: true, beforeHashes, afterHashes, steps: executed}}};
    }
    for (const declaredStep of steps) {
      const step = {...declaredStep};
      if (!step.packageScript) return stop("stale-reconciliation-no-producer", cause.action, `${before.id} stale step ${step.id || "unknown"} has no packageScript`);
      const args = (Array.isArray(step.args) ? step.args : []).map(value => String(value)
        .replaceAll("EP###", String(job.episode || ""))
        .replaceAll("{episode}", String(job.episode || ""))
        .replaceAll("{productionMode}", String(policy?.productionMode || "")));
      const result = this.executor.runPackage({root: this.root, episode: job.episode, stage: before, step, script: step.packageScript, args, env: {}});
      executed.push({id: step.id || step.packageScript, kind: step.kind || null, packageScript: step.packageScript, args, ok: result?.ok === true});
      if (!result?.ok) {
        return {
          handled: true,
          result: {
            ok: false,
            classification: result?.classification || "stale-reconciliation-execution-failed",
            error: result?.error || `${before.id} stale reconciliation producer failed`,
            stage: before.id,
            staleReconciliation: {stage: before.id, cause: cause.id, costClass: cause.class, steps: executed},
            ...(result || {}),
          },
        };
      }
    }
    const afterHashes = hashBoundEvidence(this.root, before, job.episode);
    try {
      recordAutoReconciled(this.root, {
        episode: job.episode,
        reconciledStage: before.id,
        cause: cause.id,
        costClass: cause.class,
        reason: before.reason,
        beforeHashes,
        afterHashes,
        steps: executed,
        supervisorRunId: this.instanceId,
        details: {fingerprint, rebuildSafe: cause.rebuildSafe === true, policy: STALENESS_CONFIG_RELATIVE},
      });
    } catch (error) {
      return stop("stale-reconciliation-journal-failed", "Repair the stage journal before retrying; producer output is not trusted without a reconciliation record.", `auto-reconciled journal event could not be recorded: ${error.message}`);
    }
    this.persist(dir, job, {
      staleReconciliation: {
        status: "completed",
        fingerprint,
        stage: before.id,
        cause: cause.id,
        costClass: cause.class,
        reason: before.reason,
        beforeHashes,
        afterHashes,
        completedAt: this.timestamp(),
      },
    });
    return {
      handled: true,
      result: {
        ok: true,
        progressed: true,
        autoReconciled: true,
        staleReconciliation: {stage: before.id, cause: cause.id, costClass: cause.class, beforeHashes, afterHashes, steps: executed},
      },
    };
  }
  normalizeFailedStageOnDisk(dir, job) {
    if (job?.state?.status !== "failed-nonretryable") return job;
    let cursor = null;
    try { cursor = json(path.join(this.root, "build", "episode_cursor.json")); } catch { /* cursor evidence is optional; fail closed below */ }
    const projection = normalizeFailedStageProjection({job, cursor});
    if (!projection.changed) return job;
    this.persist(dir, job, {
      lastProgressStage: projection.stage,
      recoveryStageNormalization: {
        from: job.state?.lastProgressStage || null,
        to: projection.stage,
        reason: projection.reason,
        evidence: {
          cursorStage: cursor?.stage?.id || null,
          lastValidCompleted: cursor?.recovery?.lastValidCompleted?.id || null,
          failureStage: job.state?.failure?.stage || job.failure?.stage || null,
          gapFile: job.state?.qualityGapRecovery?.gapFile || null,
        },
        normalizedAt: this.timestamp(),
      },
    });
    return json(path.join(dir, "job.json"));
  }
  // The single claim rule (used by claim() and by the read-only supervisor probe that preship runs against a live
  // channel with the candidate engine, so "the job stays idle after release" is caught before a release, 2026-09-26).
  isClaimable(dir, policy) {
    try {
      let job = json(path.join(dir, "job.json"));
      let activeMap;
      try { activeMap=json(path.join(this.root,"production/EXECUTION_MAP.json")); } catch { activeMap=null; }
      if(isPipelineMap(activeMap)) {
        if(job.state?.status==="completed") return false;
        const eligible=Date.parse(job.state?.deferredWorker?.nextEligibleAt||"");
        if(job.state?.deferredWorker?.status==="deferred-p-stage"&&Number.isFinite(eligible)&&eligible>this.now()) return false;
        return true;
      }
      const state = job.state || {}, failure = state.failure || job.failure || {};
      let adoptedRepairReady = false;
      const policyRoot = this.candidateEngineRoot || this.root;
      if (state.status === "blocked-unknown-failure-classification") {
        const currentEngineTreeHash = this.adoptedReleaseEngineTreeHash();
        const blockedEngineTreeHash = state.failureDisposition?.blockedEngineTreeHash;
        if (!currentEngineTreeHash || (blockedEngineTreeHash && currentEngineTreeHash === blockedEngineTreeHash)) return false;
      }
      if (state.status === "blocked-human-review") return this.hasPublishedRevision({job,policy}) || (failure.classification === "creative-call-ceiling" && safeCreativeCeilingLifted(this.root, failure));
      if (state.status === "blocked-creative-author-decision") {
        const decision = state.failureDisposition?.creativeAuthorDecision;
        if (!decision?.queuePath) return false;
        let request;
        try { request = json(path.join(this.root, decision.queuePath)); } catch { return false; }
        if (request?.status !== "pending") return false;
        const nextAttempt = Date.parse(request.nextEligibleAt || "");
        if (Number.isFinite(nextAttempt) && nextAttempt > this.now()) return false;
        if (request.circuitOpen) {
          try {
            const currentHealth = environmentFingerprint({root: this.root, policy: loadFailurePolicy(policyRoot)}).sha256;
            if (currentHealth === request.circuitFingerprint) return false;
          } catch { return false; }
        }
      }
      if (state.status === "blocked-engine-defect-repair-pending") {
        const engineRoot = resolveEngineRoot(this.root);
        const queue = readRepairQueue(engineRoot).find(row => row.repairId === failure.repairId);
        // The release is adopted in the CHANNEL (its HEAD + gate manifest); only the repair queue lives in the engine.
        const release = repairRetryEligibleStatus(queue)
          ? this.candidateEngineRoot && this.candidateEngineTreeHash ? {engineTreeHash: this.candidateEngineTreeHash} : adoptedEngineRelease(this.root)
          : null;
        if (!release || release.engineTreeHash === queue.engineTreeHash || queue.failureFingerprint !== failure.repairFingerprint || (queue.shippedEngineTreeHash && release.engineTreeHash !== queue.shippedEngineTreeHash)) return false;
        // Adoption supersedes the failed attempt's scheduling delay. The leased resume path
        // still validates/consumes the repair retry before any provider stage can dispatch.
        return true;
        adoptedRepairReady = true;
      }
      if (state.status === "blocked-transient-circuit") {
        const nextProbe = Date.parse(state.failureDisposition?.nextEligibleAt || "");
        if (Number.isFinite(nextProbe) && nextProbe > this.now()) return false;
        if (!Number.isFinite(nextProbe)) {
          try {
            const currentHealth = environmentFingerprint({root: this.root, policy: loadFailurePolicy(policyRoot)}).sha256;
            if (currentHealth === state.failureDisposition?.circuitFingerprint) return false;
          } catch { return false; }
        }
      }
      if (state.status === "blocked-infrastructure") {
        try {
          const resolved = resolveFailureClassification(failure.classification, loadFailurePolicy(policyRoot));
          if (resolved.class !== "infrastructure" || environmentFingerprint({root: this.root, policy: loadFailurePolicy(policyRoot)}).sha256 === state.failureDisposition?.environmentFingerprint) return false;
        } catch { return false; }
      }
      if (!adoptedRepairReady && state.status !== "blocked-infrastructure" && job.state?.blockedExternal?.nextProbeAt && Date.parse(job.state.blockedExternal.nextProbeAt) > this.now()) return false;
      if (!adoptedRepairReady && job.state?.deferredWorker?.nextEligibleAt && Date.parse(job.state.deferredWorker.nextEligibleAt) > this.now() && !staleUnknownProviderDefer(this.root, job.state, this.now())) return false;
      if (job.state?.status === "failed-nonretryable") {
        const terminalFailure = job.state?.failure || job.failure || {};
        if (this.hasPublishedRevision({job,policy})) return true;
        if (terminalFailure.classification === "invalid-manifest") return false;
        // Terminal reconciliation is deliberately deferred until after run() acquires
        // the lease; claim() must not write cursor or job state while merely scanning.
        return true;
      }
      return job.state?.status !== "completed";
    } catch {
      return true;
    }
  }
  claim(policy) {
    let activeMap;
    try { activeMap=json(path.join(this.root,"production","EXECUTION_MAP.json")); }
    catch(error) { return {status:"engine-not-ready",reason:`production execution map is unavailable: ${error.message}`}; }
    if(isPipelineMap(activeMap)) {
      try { loadExecutionMap(this.root); }
      catch(error) { return {status:"engine-not-ready",reason:`production execution map is malformed: ${error.message}`}; }
    } else if(activeMap && typeof activeMap === "object" &&
      (activeMap.pipelineId === "p00-p13-v1" || activeMap.entryStage === "P00" || activeMap.terminalStage === "P13" || activeMap.schemaVersion === 4 || activeMap.production === true)) {
      return {status:"engine-not-ready",reason:"production execution map is malformed: incomplete P00-P13 graph"};
    }
    // A ship drain may be written after run() checks its boundary but before this
    // claim pass begins. Honor it before sweeping, moving inbox jobs or leasing one.
    if (autopilotDrainRequested(this.root, this.processId)) return {status: "drain-requested"};
    // Channel roots are Git repos/worktrees; a bare fixture root (tests) has no runtime ledger to sweep.
    if (fs.existsSync(path.join(this.root, ".git"))) {
      const sweep = runStaleStateSweep({root: this.root, deep: false, phase: "autopilot-claim"});
      if (!sweep.ok) throw new Error("stale-state sweep did not complete safely; claim pass refused");
    }
    const p = this.paths(policy);
    for (const dir of [p.inbox, p.active])
      fs.mkdirSync(dir, { recursive: true });
    const active = fs
      .readdirSync(p.active, { withFileTypes: true })
      .filter((x) => x.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name))
      .find((x) => this.isClaimable(path.join(p.active, x.name), policy));
    if (active) {
      const dir = path.join(p.active, active.name);
      let job;
      try { job = json(path.join(dir, "job.json")); }
      catch { return dir; } // let the supervisor persist its established invalid-manifest disposition
      const authority = resolveEpisodeAuthority(this.root, {explicit: job.episode, additionalExplicit: process.env.EPISODE_ID || "", jobId: job.jobId, source: "claim"});
      if (job.episode && authority.episode !== String(job.episode).toUpperCase()) throw new Error("autopilot claim episode does not match its active-job authority");
      if (!job.episode && authority.authority.startsWith("reservation")) {
        job.episode = authority.episode;
        atomicJson(path.join(dir, "job.json"), job);
      } else if (!job.episode && authority.authority !== "idle") throw new Error("episode-less active job conflicts with current episode authority");
      return dir;
    }
    const blocked = fs.readdirSync(p.active, {withFileTypes:true}).filter(x=>x.isDirectory()).sort((a,b)=>a.name.localeCompare(b.name)).map(x=>path.join(p.active,x.name)).map(dir=>{
      try { const job=json(path.join(dir,"job.json")), state=job.state||{}, failure=state.failure||job.failure||{}; if(state.status==="completed" || failure.classification==="invalid-manifest") return null; let owner=null; try { owner=json(path.join(dir,".supervisor-lease","owner.json")); } catch {} if(owner?.released) owner=null; if(owner?.instanceId!==this.instanceId && owner?.pid && this.isProcessAlive(owner.pid)) return {status:"leased",jobId:job.jobId,episode:job.episode}; if(state.blockedExternal?.nextProbeAt && Date.parse(state.blockedExternal.nextProbeAt)>this.now()) return {status:"blocked-infrastructure",jobId:job.jobId,episode:job.episode,stage:failure.stage||state.lastProgressStage||null,nextProbeAt:state.blockedExternal.nextProbeAt,reason:state.blockedExternal.remediation||state.blockedExternal.reason||"host capability blocker"}; if(state.deferredWorker?.nextEligibleAt && Date.parse(state.deferredWorker.nextEligibleAt)>this.now()) return {status:"provider-deferred",jobId:job.jobId,episode:job.episode,stage:failure.stage||state.lastProgressStage||null,nextEligibleAt:state.deferredWorker.nextEligibleAt,reason:state.deferredWorker.reason||"provider cooldown"}; if(state.status==="failed-nonretryable") { const eligibility=terminalRepairEligibility(job,readTerminalRepairAuthority(this.root,{gitHead:this.gitHead}),{root:this.root}); if(!eligibility.eligible) return {status:"terminal-repair-ineligible",jobId:job.jobId,episode:job.episode,stage:failure.stage||null,reason:eligibility.reason}; } return null; } catch(error) { return {status:"repair-required",jobId:path.basename(dir),reason:error.message}; }
    }).find(Boolean);
    if (blocked) return blocked;
    const incoming = fs
        .readdirSync(p.inbox, { withFileTypes: true })
        .filter(
          (x) =>
            x.isDirectory() && x.name !== ".gitkeep" && !x.name.startsWith("."),
        )
        .sort((a, b) => a.name.localeCompare(b.name)),
      ready = incoming.filter((x) => {
        if(!fs.existsSync(path.join(p.inbox,x.name,"job.json")))return false;
        try{return !Number.isSafeInteger(json(path.join(p.inbox,x.name,"job.json")).revision);}catch{return true;}
      }),
      incomplete = incoming.filter(
        (x) => !fs.existsSync(path.join(p.inbox, x.name, "job.json")) && !x.name.includes(".rev-"),
      );
    if (!ready.length) {
      if (incomplete.length)
        return {
          status: "waiting-intake",
          jobDir: path.join(p.inbox, incomplete[0].name),
        };
      return null;
    }
    const next = ready[0],
      source = path.join(p.inbox, next.name);
    let target = path.join(p.active, next.name);
    let incomingJob = null;
    try { incomingJob = json(path.join(source, "job.json")); } catch { /* move it so the supervisor can record invalid-manifest evidence */ }
    // The active directory is named by the manifest jobId, not the inbox folder: job-scoped stores
    // (work orders, revisions, ledgers) are keyed by jobId, and a second name split one job across two folders.
    if (/^[a-z0-9][a-z0-9_-]{2,80}$/i.test(String(incomingJob?.jobId || "")) && !fs.existsSync(path.join(p.active, incomingJob.jobId))) target = path.join(p.active, incomingJob.jobId);
    if (incomingJob) {
      const authority = resolveEpisodeAuthority(this.root, {explicit: incomingJob.episode, additionalExplicit: process.env.EPISODE_ID || "", jobId: incomingJob.jobId, source: "claim"});
      if (incomingJob.episode && authority.episode !== String(incomingJob.episode).toUpperCase()) throw new Error("autopilot intake episode does not match its claim authority");
      if (!incomingJob.episode && authority.authority.startsWith("reservation")) {
        incomingJob.episode = authority.episode;
        atomicJson(path.join(source, "job.json"), incomingJob);
      } else if (!incomingJob.episode && authority.authority !== "idle") throw new Error("episode-less intake conflicts with current episode authority");
    }
    try {
      renameWithRetry(source, target);
      return target;
    } catch (error) {
      if (fs.existsSync(target)) return null;
      throw error;
    }
  }
  recordManifestFailure(dir, error) {
    const source = path.join(dir, "job.json"),
      exists = fs.existsSync(source),
      bytes = exists ? fs.readFileSync(source) : null,
      digest = bytes
        ? crypto.createHash("sha256").update(bytes).digest("hex")
        : null,
      base = "job.invalid.json",
      preferred = path.join(dir, base);
    let evidence = base;
    if (bytes && fs.existsSync(preferred) && sha(preferred) !== digest) {
      evidence = `job.invalid.${digest}.json`;
    }
    const evidencePath = path.join(dir, evidence);
    if (bytes && !fs.existsSync(evidencePath))
      fs.writeFileSync(evidencePath, bytes);
    let original = {};
    if (bytes)
      try {
        original = json(source);
      } catch {}
    // Keep a valid manifest jobId: a legacy directory name can differ from its jobId, and replacing it
    // detached the job from its episode reservation (EP001 canary rehearsal, 2026-10-04).
    const derived = /^[a-z0-9][a-z0-9_-]{2,80}$/i.test(String(original.jobId || "")) ? original.jobId : path.basename(dir),
      jobId = /^[a-z0-9][a-z0-9_-]{2,80}$/i.test(derived)
        ? derived
        : "invalid-job";
    const timestamp = this.timestamp(),
      originalManifest = bytes
        ? { path: evidence, sha256: digest }
        : { path: null, sha256: null, missing: true };
    atomicJson(source, {
      ...original,
      jobId,
      state: {
        ...(original.state || {}),
        status: "failed-nonretryable",
        updatedAt: timestamp,
        heartbeatAt: timestamp,
      },
      failure: {
        classification: "invalid-manifest",
        message: error.message,
        originalManifest,
        recordedAt: timestamp,
      },
    });
  }
  acquireLease(dir, job, policy) {
    const lease = path.join(dir, ".supervisor-lease"),
      ownerFile = path.join(lease, "owner.json"),
      writeOwner = (reclaimed) =>
        atomicJson(ownerFile, {
          instanceId: this.instanceId,
          pid: this.processId,
          heartbeatAt: this.timestamp(),
          ...(reclaimed ? { reclaimed: true } : {}),
        });
    try {
      fs.mkdirSync(lease);
      writeOwner(false);
      return true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let owner;
      try {
        owner = json(ownerFile);
      } catch {
        return false;
      }
      if (owner.instanceId === this.instanceId && owner.pid === this.processId && !owner.released)
        return true;
      // A handoff is valid only when the current owner recorded it itself.  A
      // definitely dead owner may be reclaimed immediately; its last heartbeat
      // cannot establish a live lease after the process has exited.
      const released =
        owner?.released === true &&
        owner?.release?.instanceId === owner.instanceId &&
        owner?.release?.pid === owner.pid &&
        ["engine-not-ready","terminal-repair-ineligible"].includes(owner?.release?.reason) &&
        Number.isFinite(Date.parse(owner.release?.releasedAt || ""));
      if (released) {
        try {
          // Keyed by instance AND release time: one supervisor process may release, reclaim and release again
          // (terminal-repair-ineligible twice), and an instance-only name collided and deadlocked the job
          // forever (Video 1, 2026-09-26: every watcher pass returned "leased").
          const archive = `${lease}.released.${owner.instanceId}.${Date.parse(owner.release.releasedAt)}`;
          if (fs.existsSync(archive)) return false;
          renameWithRetry(lease, archive);
          fs.mkdirSync(lease);
          writeOwner(true);
          return true;
        } catch {
          return false;
        }
      }
      // A malformed release record is not an ordinary dead lease: treating it
      // as reclaimable would let forged handoff provenance bypass validation.
      if (owner?.released === true) return false;
      const stale =
        this.now() - Date.parse(owner.heartbeatAt || 0) >
        Number(policy.leaseTimeoutSeconds || 900) * 1000;
      const ownerAlive = this.isProcessAlive(owner.pid);
      if (ownerAlive ? (!stale || owner.reclaimed !== true) : false) return false;
      try {
        fs.rmSync(lease, { recursive: true, force: true });
        fs.mkdirSync(lease);
        writeOwner(true);
        return true;
      } catch {
        return false;
      }
    }
  }
  heartbeat(dir) {
    const owner = path.join(dir, ".supervisor-lease", "owner.json");
    if (fs.existsSync(owner)) {
      const value = json(owner);
      if (value.instanceId === this.instanceId && value.pid === this.processId && !value.released)
        atomicJson(owner, { ...value, heartbeatAt: this.timestamp() });
    }
  }
  releaseLease(dir, reason) {
    const owner = path.join(dir, ".supervisor-lease", "owner.json");
    let value;
    try {
      value = json(owner);
    } catch {
      return null;
    }
    // No caller can release a peer's lease, including a live peer with a copied
    // instance id.  Unknown/malformed ownership is intentionally fail-closed.
    if (
      value?.released ||
      value?.instanceId !== this.instanceId ||
      value?.pid !== this.processId ||
      !["engine-not-ready","terminal-repair-ineligible"].includes(reason)
    )
      return null;
    const releasedAt = this.timestamp();
    const release = { instanceId: this.instanceId, pid: this.processId, reason, releasedAt };
    atomicJson(owner, { ...value, released: true, release, heartbeatAt: releasedAt });
    return release;
  }
  // P-branch counterpart of the legacy claim startup (2026-10-22 EP001: an A06 job reached P00 readiness with no state,
  // reservation or bound intake, so readiness could never pass). Reserve the job's episode, persist the claimed state, run
  // the authored intake, then mark startup complete; P00 itself runs through normal P dispatch. Returns null when complete.
  pPipelineStartup({dir, job, policy}) {
    // Same ownership and drain recheck as the dispatch boundary: a lost lease must not mutate the job (W309 v2 4.3).
    this.heartbeat(dir);
    let leaseOwner = null; try { leaseOwner = json(path.join(dir, ".supervisor-lease", "owner.json")); } catch {}
    if (leaseOwner?.instanceId !== this.instanceId || leaseOwner?.pid !== this.processId || leaseOwner?.released) return {status: "leased", jobId: job.jobId, episode: job.episode};
    if (autopilotDrainRequested(this.root, this.processId)) return {status: "drain-requested"};
    if (this.explicitEpisodeUnreserved(policy, job, dir)) job.episode = this.reserve(policy, job, {authoredVerified: isAuthoredJob(job)});
    this.persist(dir, job, {status: "claimed", leaseOwner: {instanceId: this.instanceId, pid: process.pid}});
    const evidence = this.executor.startupFingerprint?.({root: this.root, jobDir: dir, job, policy}) || null, previous = job.state?.startupFailure;
    if (previous && (!previous.fingerprint || !evidence?.fingerprint || evidence.fingerprint === previous.fingerprint))
      return {status: statusForFailure(job.state?.failure?.classification || previous.classification), reason: "unchanged-startup-failure", jobId: job.jobId, episode: job.episode};
    const start = this.executor.pipelineIntake ? this.executor.pipelineIntake({root: this.root, jobDir: dir, job, policy}) : {ok: true};
    if (!start?.ok) {
      const disposition = startupFailureDisposition(start, evidence, this.now());
      this.persist(dir, job, disposition.patch);
      return {status: disposition.status, reason: start?.error || "P startup failed", jobId: job.jobId, episode: job.episode};
    }
    this.persist(dir, job, {startupComplete: true, ...(job.state?.startupFailure ? {startupFailure: null} : {}), ...(job.state?.failure ? {failure: null} : {})});
    return null;
  }
  explicitEpisodeUnreserved(policy, job, dir = null) {
    if (!job.episode) return false;
    const id = job.episode.toUpperCase();
    if (isAuthoredJob(job) && dir) return this.authoredEpisodeUnreserved(policy, job, dir);
    return ![
      path.join(this.paths(policy).reservations, id),
      path.join(this.root, "scripts", id),
      path.join(this.root, "videos", id),
    ].some((dir) => fs.existsSync(dir));
  }
  // W703: A04 writes scripts/EP### before its A06 job is claimed, so an authored job reserves its episode when its publish
  // receipt binds this job and the authored script, and nothing else owns the episode. Any other state is a collision.
  authoredEpisodeUnreserved(policy, job, dir) {
    const p = this.paths(policy), id = job.episode.toUpperCase();
    if (fs.existsSync(path.join(p.reservations, id))) {
      const reservation = path.join(p.reservations, id, "reservation.json");
      let owner = null; try { owner = json(reservation).jobId; } catch {}
      if (owner === job.jobId) return false;
      throw new Error(`episode reservation collision: ${id} is reserved by ${owner || "an unreadable reservation"}`);
    }
    const {receipt} = verifyAuthoredJob({root: this.root, jobDir: dir, job});
    const script = path.join(this.root, "scripts", id, "script.md");
    if (!fs.existsSync(script) || crypto.createHash("sha256").update(fs.readFileSync(script)).digest("hex") !== receipt.scriptSha256)
      throw new Error(`authored job ${job.jobId} script differs from scripts/${id}/script.md`);
    const videos = path.join(this.root, "videos", id);
    if (fs.existsSync(videos) && fs.readdirSync(videos).some(name => name !== "CLAUDE.md"))
      throw new Error(`episode ${id} already has production output under videos/${id}`);
    for (const base of [p.active, p.completed]) {
      for (const entry of fs.existsSync(base) ? fs.readdirSync(base, {withFileTypes: true}) : []) {
        if (!entry.isDirectory() || path.resolve(base, entry.name) === path.resolve(dir)) continue;
        let other = null; try { other = json(path.join(base, entry.name, "job.json")); } catch {}
        if (other && String(other.episode || "").toUpperCase() === id && other.jobId !== job.jobId)
          throw new Error(`episode ${id} is already owned by job ${other.jobId}`);
      }
    }
    return true;
  }
  reserve(policy, job, {authoredVerified = false} = {}) {
    const p = this.paths(policy);
    fs.mkdirSync(p.reservations, { recursive: true });
    // authoredVerified: authoredEpisodeUnreserved already proved the authored folders belong to this job (W703).
    const used = (id) =>
      fs.existsSync(path.join(p.reservations, id)) ||
      (!authoredVerified && fs.existsSync(path.join(this.root, "scripts", id))) ||
      (!authoredVerified && fs.existsSync(path.join(this.root, "videos", id)));
    const explicit = job.episode?.toUpperCase();
    let candidate = explicit || `EP${String(1).padStart(3, "0")}`,
      n = 1;
    while (true) {
      if (used(candidate)) {
        if (explicit)
          throw new Error(`episode reservation collision: ${candidate}`);
        candidate = `EP${String(++n).padStart(3, "0")}`;
        continue;
      }
      this.beforeReserveMkdir?.({ candidate, job, root: this.root });
      try {
        const dir = path.join(p.reservations, candidate);
        fs.mkdirSync(dir);
        atomicJson(path.join(dir, "reservation.json"), {
          episode: candidate,
          jobId: job.jobId,
          reservedAt: this.timestamp(),
        });
        return candidate;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        if (explicit)
          throw new Error(`episode reservation collision: ${candidate}`);
        candidate = `EP${String(++n).padStart(3, "0")}`;
      }
    }
  }
  // The adopted engine tree, computed once per supervisor process (a release restarts the process).
  // Null when it cannot be computed (fixtures without git): callers then keep the pre-release behavior.
  currentEngineTreeHash() {
    if (this._engineTreeHash !== undefined) return this._engineTreeHash;
    // The channel HEAD's engine tree IS the adopted release (overlay sync); the engine checkout's HEAD moves with
    // unreleased commits and must not reset per-release budgets.
    try { this._engineTreeHash = (this.getEngineTreeHash ? this.getEngineTreeHash(this.root) : computeEngineTreeHash(this.root, "HEAD").hash) || null; }
    catch { this._engineTreeHash = null; }
    return this._engineTreeHash;
  }

  resetNoProgressForAdoptedEngine({dir, job} = {}) {
    const adoptedTreeHash = this.adoptedReleaseEngineTreeHash();
    if (!adoptedTreeHash) return job;
    const priorTreeHash = job.state?.noProgressEngineTreeHash ||
      job.state?.poolFirstFlowReleaseRevision?.releaseEngineTreeHash ||
      job.state?.adoptedRepairRetry?.adoptedEngineTreeHash || null;
    if (!priorTreeHash) {
      this.persist(dir, job, {noProgressEngineTreeHash: adoptedTreeHash});
      return json(path.join(dir, "job.json"));
    }
    if (String(priorTreeHash).toLowerCase() === String(adoptedTreeHash).toLowerCase()) return job;
    const counters = Object.fromEntries(Object.entries(job.state?.counters || {}).map(([stage, value]) => [
      stage,
      // A newly adopted engine tree is a new retry generation for every stage (2026-10-01: Video 1 S10 stayed
      // retry-limit blocked after the release that fixed its root cause).
      {...value, noProgress: 0, retries: 0},
    ]));
    const failure = job.state?.failure || job.failure || {};
    const releasableNoProgress = failure.classification === "episode-repairable" &&
      ["successful action did not advance canonical recovery", "declared stage workflow did not advance canonical evidence"].includes(failure.message);
    this.persist(dir, job, {
      counters,
      noProgressEngineTreeHash: adoptedTreeHash,
      noProgressEngineTreeReset: {previousEngineTreeHash: priorTreeHash, adoptedEngineTreeHash: adoptedTreeHash, resetStages: Object.keys(counters), at: this.timestamp()},
      ...(releasableNoProgress ? {status: "claimed", failure: null, failureDisposition: null, deferredWorker: null} : {}),
    });
    return json(path.join(dir, "job.json"));
  }

  executeWorkflow(stage, job, dir, policy, {workflowRetry: workflowRetryOverride = null} = {}) {
    const model = resolveReasoningModel(this.root, policy),
      runs = [],
      contract = stage.persistentSupervisor || stage.outerSupervisor,
      profileFile = path.join(this.root, "build/intelligence/channel_profile.json"),
      language = fs.existsSync(profileFile)
        ? json(profileFile)?.audience?.language
        : null;
    let lastArtifactAuthor = null, lastArtifactAuthorRunId = null;
    // Deterministic producers that ran after the last author (e.g. S06 script:bind). A validator-driven author repair
    // must re-run them before re-validating, or the validator sees stale derived evidence (Video 1 S06, 2026-09-27).
    let packageStepsSinceAuthor = [];
    // Keep the exact targeted-source scope visible through the post-review boundary. A completed
    // source recovery may resume with legacy typed-recovery counters, but an active exact marker
    // still means this invocation is bounded and must not fall through to generic S12-S14 widening.
    let exactTargetedFrontierActive = false;
    if (!contract?.workflow)
      return {
        ok: false,
        classification: "engineering-repair-required",
        error: "persistent workflow is missing",
      };
    // Persist the declared execution units before any child work starts.  The stage state machine
    // remains authoritative for advancement, while this job-scoped DAG makes individual workflow
    // units restart-reconstructible and auditable instead of leaving them in a transient queue.
    let recoveryToken = (stage.id === "S15" && job.state?.terminalRecovery?.authorityCommit && job.state?.terminalRecovery?.failureFingerprint
      ? `s15-recovery-${String(job.state.terminalRecovery.authorityCommit).slice(0, 16)}-${String(job.state.terminalRecovery.failureFingerprint).slice(0, 32)}`
      : null);
    const workflowStage = stage.id || stage.stageRunnerName || "workflow";
    // A cause whose generation is already all-terminal is spent: one-shot markers (creativeBudgetRetry,
    // adoptedRepairRetry) stay in job state and otherwise outrank the live generation forever, crash-looping the
    // stage on "already produced a terminal order" (Video 1 S09, 2026-09-27).
    const spentStore = workflowRetryOverride ? null : loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId}),
      spentStage = stage.id || stage.stageRunnerName || "workflow";
    let retryCause = workflowRetryOverride || workflowRetryCauseForStage(job, stage, {isSpent: cause => workflowRetryCauseSpent(spentStore, spentStage, cause.id)})
      || (spentStore ? liveWorkflowRetryCause(spentStore, spentStage) : null);
    const priorWorkflowStore = loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId}),
      priorStageOrders = Object.values(priorWorkflowStore.orders).filter(order => order.type === "RUN_STAGE_WORKFLOW" && order.stage === workflowStage),
      activeStageOrders = priorStageOrders.filter(order => [WorkOrderState.PENDING, WorkOrderState.READY, WorkOrderState.CLAIMED, WorkOrderState.DEFERRED].includes(order.status));
    if (stage.id === "S06" && !activeStageOrders.length && scriptAuthoringIdentityStatus({root: this.root, episode: job.episode}).current) {
      const step = {id: "validate-script-evidence", kind: "deterministic-validator", packageScript: "script:validate", args: [job.episode]},
        validation = this.executor.runPackage?.({root: this.root, episode: job.episode, stage, step, script: step.packageScript, args: step.args, env: {}});
      if (!validation?.ok) return {ok: false, classification: validation?.classification || "episode-repairable", error: validation?.error || "current S06 authoring identity failed script:validate", validationOnly: true};
      return {ok: true, validationOnly: true, reasoningRuns: [{kind: "workflow-package", step: step.id, packageScript: step.packageScript, validationOnly: true}]};
    }
    if (stage.id === "S06" && !retryCause && priorStageOrders.length && !activeStageOrders.length) {
      const identity = scriptAuthoringIdentityStatus({root: this.root, episode: job.episode});
      if (!identity.current) {
        const basis = {stage: "S06", errors: identity.errors};
        retryCause = {kind: "s06-authoring-input-drift", reason: "S06 authoring outputs are missing or stale", details: basis, id: sha256Object({stage: "S06", kind: "s06-authoring-input-drift", basis})};
      }
    }
    // An outer retry cause created after failure is newer authority than an older live DAG.
    // Keep resuming when the live generation already carries that cause; otherwise let the
    // work-order ledger supersede the stale generation before publishing the new one.
    const startsFreshGeneration = new Set(["input-change", "s06-authoring-input-drift", "job-revision", "pool-first-flow-release", "creative-budget-restored", "infrastructure-change", "adopted-engine-repair", "adopted-engine-release", "terminal-recovery", "bounded-stage-retry", "provider-preflight-refresh", "history-sourcing-invalidation", "s15-transport-frontier", "s15-quality-gap-recovery"]),
      supersedingStaleGeneration = retryCause && startsFreshGeneration.has(retryCause.kind) && activeStageOrders.some(order => order.inputs?.workflowRetry?.id !== retryCause.id),
      liveWorkflowOrders = supersedingStaleGeneration ? [] : activeStageOrders,
      liveGenerations = new Set(liveWorkflowOrders.map(order => JSON.stringify({retry: order.inputs?.workflowRetry || null, recoveryToken: order.inputs?.recoveryToken || null})));
    if (liveGenerations.size > 1 && !supersedingStaleGeneration) return {ok: false, classification: "workflow-order-not-ready", error: `multiple live workflow generations exist for ${workflowStage}`};
    if (liveWorkflowOrders.length) {
      // A deferred or interrupted order is still the active generation. Reconcile and resume
      // that immutable DAG, even if the outer job now carries retry telemetry from the defer.
      retryCause = liveWorkflowOrders[0].inputs?.workflowRetry || null;
      recoveryToken = liveWorkflowOrders[0].inputs?.recoveryToken || null;
    }
    const workflowStore = syncWorkflowWorkOrders({
      root: this.root,
      episode: job.episode,
      jobId: job.jobId,
      stage: stage.id || stage.stageRunnerName || "workflow",
      workflow: contract.workflow,
      recoveryToken,
      retryCause,
      engineTreeHash: this.currentEngineTreeHash(),
      supersedeLivePriorGeneration: Boolean(supersedingStaleGeneration),
      at: this.now(),
    });
    const selectedRetryId = retryCause?.id || null,
      workflowOrders = new Map(Object.values(workflowStore.orders)
      .filter(order => order.type === "RUN_STAGE_WORKFLOW" && order.stage === workflowStage &&
        (order.inputs?.workflowRetry?.id || null) === selectedRetryId &&
        (order.inputs?.recoveryToken || null) === (recoveryToken || null))
      .map(order => [String(order.inputs?.stepId || ""), order]));
    const workflowOwner = `autopilot-supervisor-${this.processId}`;
    for (const step of contract.workflow) {
      const stepId = step.id || `step-${contract.workflow.indexOf(step) + 1}`;
      const workflowOrder = workflowOrders.get(String(stepId));
      if (!workflowOrder) return {ok: false, classification: "engineering-repair-required", error: `workflow order missing for ${stepId}`};
      const currentOrder = loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId}).orders[workflowOrder.id];
      if (!currentOrder) return {ok: false, classification: "engineering-repair-required", error: `workflow order disappeared for ${stepId}`};
      // W275 item frontiers checkpoint pages, candidate checks, allocations, and render nodes;
      // this completed workflow order remains the supervisor's outer dispatch checkpoint.
      // Never rerun its package merely because the stage was interrupted after the package boundary.
      if (currentOrder.status === WorkOrderState.COMPLETED) {
        if ((step.owner === "creative-author" || step.kind === "producer") && step.artifact) {
          lastArtifactAuthor = step;
          lastArtifactAuthorRunId = currentOrder.result?.runId || null;
          packageStepsSinceAuthor = [];
        } else if (lastArtifactAuthor && step.packageScript && !/(validator|verifier)/i.test(String(step.kind || ""))) {
          const completedArgs = (step.args || []).map(value => String(value).replaceAll("EP###", job.episode).replaceAll("{channelProfile.audience.language}", String(language || "")));
          const completedEnv = Object.fromEntries(Object.entries(step.env || {}).map(([key, value]) => [key, String(value).replaceAll("EP###", job.episode)]));
          if (completedArgs.some(value => value === "") || Object.values(completedEnv).some(value => value === "")) return {ok: false, classification: "engine-not-ready", error: `completed workflow step ${stepId} cannot be reconstructed for validator repair`};
          packageStepsSinceAuthor.push({step, args: completedArgs, env: completedEnv});
        }
        runs.push({kind: "workflow-reused", step: stepId, orderId: workflowOrder.id});
        continue;
      }
      if (currentOrder.status !== WorkOrderState.READY) {
        if (currentOrder.status === WorkOrderState.DEFERRED) {
          return {ok: false, status: "deferred-rate-limit", classification: "provider-retryable", nextEligibleAt: currentOrder.nextEligibleAt, error: `workflow order ${workflowOrder.id} is deferred`};
        }
        return {ok: false, classification: currentOrder.status === WorkOrderState.BLOCKED ? "blocked-work-order" : "workflow-order-not-ready", error: `workflow order ${workflowOrder.id} is ${currentOrder.status}`};
      }
      try {
        claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: workflowOrder.id, owner: workflowOwner});
      } catch (error) {
        return {ok: false, classification: "workflow-order-claim-failed", error: error.message};
      }
      let stepOutcome = null, activeCreativeRunId = null;
      // Every early failure return records its real error on the work order (a routing/input error used to
      // surface only as "workflow step exited before durable completion", hiding the S06 job-path defect).
      const stepFail = outcome => {
        if (!outcome || outcome.ok || outcome.status === "deferred-rate-limit") return outcome;
        const validatorStep = Boolean(lastArtifactAuthorRunId && step.packageScript && /(validator|verifier)/i.test(String(step.kind || "")));
        const expectationSourceKind = outcome.gateExpectation?.source?.kind;
        const falseBlockerSuspect = validatorStep && (outcome.classification === "false-blocker-suspect"
          || outcome.gateDiagnostic?.classification === "false-blocker-suspect"
          || outcome.gateFailureDiagnostic?.classification === "false-blocker-suspect"
          || (outcome.gateExpectation && !RESOLVED_EXPECTATION_SOURCE_KINDS.has(String(expectationSourceKind || ""))));
        const defectReason = outcome.defectReason || outcome.engineDefectReason
          || (outcome.classification === "engine-defect" ? "classified-engine-defect" : null)
          || (falseBlockerSuspect ? "validator-false-blocker-suspect" : null);
        const validatorDiscard = Boolean(validatorStep && defectReason);
        const defectRunId = activeCreativeRunId || (validatorDiscard ? lastArtifactAuthorRunId : null);
        if (defectReason && defectRunId) {
          releaseCreativeCallForRun(this.root, defectRunId, {classification: "engine-defect", reason: String(outcome.defectReason || outcome.engineDefectReason || defectReason)});
        }
        const diagnosticOutcome = {
          ...outcome,
          gateId: outcome.gateId || step.id || step.packageScript || workflowStage,
          workflowStep: step.id || null,
          gateExpectation: outcome.gateExpectation || {value:null, source:{kind:"unreported", path:step.packageScript || step.kind || null}},
        };
        if (!stepOutcome) stepOutcome = diagnosticOutcome;
        return diagnosticOutcome;
      };
      try {
      this.heartbeat(dir);
      let args, stepEnv;
      try {
        args = (step.args || []).map((x) =>
          String(x)
            .replaceAll("EP###", job.episode)
            .replaceAll(
              "{channelProfile.audience.language}",
              String(language || ""),
            ),
        );
        if (args.some((x) => x === ""))
          throw new Error("authoritative channel language is missing");
        stepEnv = Object.fromEntries(Object.entries(step.env || {}).map(([key, value]) => [
          key,
          String(value).replaceAll("EP###", job.episode),
        ]));
        if (Object.values(stepEnv).some((value) => value === ""))
          throw new Error("workflow environment contains an unresolved value");
      } catch (error) {
        return stepFail({
          ok: false,
          classification: "engine-not-ready",
          error: error.message,
        });
      }
      if (step.packageScript) {
        if (step.packageScript === "media:review:llm") {
          const continuationRecovery = (["bounded S15 targeted source replenishment", "bounded S15 targeted source replenishment continuation", "bounded S15 targeted source review continuation"].includes(job.state?.terminalRecovery?.reason) ||
            job.state?.qualityGapRecovery?.targetedSourceReplenishmentContinuation?.status === "completed")
            ? readTargetedSourceReplenishmentRecovery(this.root, TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE)
            : null;
          const exactTargetedFrontier = reconcileTargetedSourceReviewFrontier({root: this.root, episode: job.episode, recovery: continuationRecovery || undefined});
          if (exactTargetedFrontier?.blocked) {
            return stepFail({ok: false, classification: "blocked-recovery-evidence", error: exactTargetedFrontier.reason});
          }
          if (exactTargetedFrontier?.active) {
            exactTargetedFrontierActive = true;
            // The execution map's normal --all route is safe only when no exact targeted
            // replenishment frontier is active. Force the canonical reviewer onto the
            // re-bound marker; the reviewer separately enforces the candidate IDs.
            args = args.filter(value => value !== "--all");
            if (!args.includes("--frontier")) args.push("--frontier");
          }
        }
        if (step.packageScript === "media:review:llm" && job.state?.deferredWorker?.status === "deferred-rate-limit") {
          // Restore a marker lost at an interrupted package boundary before launching S15 again;
          // otherwise an eligible provider defer would fall back to an ordinary --all review.
          const restored = restoreMediaReviewTransportFrontier(this.root, {episode: job.episode, deferredAt: job.state.deferredWorker.recordedAt, nowMs: this.now()});
          if (!restored && !mediaReviewDeferEvidence(this.root, {episode: job.episode})) {
            return stepFail({ok: false, classification: "blocked-recovery-evidence", error: "S15 transport defer has no reconstructable current-batch sparse frontier; refusing ordinary review replay"});
          }
        }
        let result = this.executor.runPackage({
          root: this.root,
          episode: job.episode,
          stage,
          step,
          script: step.packageScript,
          args,
          env: stepEnv,
        });
        if (!result?.ok && result?.classification === "provider-retryable" && (result?.status === 75 || result?.exitCode === 75 || result?.result?.status === 75) && step.packageScript === "media:review:llm") {
          const defer = mediaReviewDeferEvidence(this.root, {episode: job.episode});
          if (defer) result = {...result, status: "deferred-rate-limit", nextEligibleAt: defer.nextEligibleAt || result.nextEligibleAt, deferClass: defer.deferClass, transportRetryNames: defer.retryNames, transportBatchHash: defer.batchHash, frontierSha256: defer.frontierSha256};
        }
        // Never rerun an unchanged validator. One feedback-driven repair is allowed
        // only for the immediately preceding producer and only when it changes its
        // declared episode artifacts within the existing mutation boundary.
        if (!result?.ok && result?.classification === "episode-repairable" &&
            /(validator|verifier|deterministic-review-verifier)/i.test(String(step.kind || "")) &&
            lastArtifactAuthor) {
          const repairStep = {
            ...lastArtifactAuthor,
            id: `${lastArtifactAuthor.id}-validation-repair`,
            repairFailure: {validator: step.packageScript, error: result.error},
          };
          const repair = this.executeWorkflow(
            {persistentSupervisor: {workflow: [repairStep]}}, job, dir, policy,
          );
          if (repair?.status === "deferred-rate-limit") return repair;
          if (!repair?.ok) return stepFail({ok: false, ...repair});
          const changed = repair.reasoningRuns?.flatMap(run => run.changedFiles || []) || [];
          if (!changed.length) {
            // The author may be current (reused, nothing to repair) while a deterministic producer after it is stale:
            // a new engine release fixed the planner, but the reused plan predates it (Video 1 S09, 2026-09-27).
            // Re-run those producers (cheap, no model call) and validate once more before failing.
            const producers = [...(lastArtifactAuthor.packageScript ? [{step: lastArtifactAuthor, args: (lastArtifactAuthor.args || []).map(value => String(value).replaceAll("EP###", job.episode)), env: stepEnv}] : []), ...packageStepsSinceAuthor];
            if (!producers.length) return stepFail({ok: false, classification: "episode-repairable", error: "validator repair made no declared artifact change"});
            for (const prior of producers) {
              const rerun = this.executor.runPackage({root: this.root, episode: job.episode, stage, step: prior.step, script: prior.step.packageScript, args: prior.args, env: prior.env});
              if (!rerun?.ok) return stepFail({ok: false, ...rerun, error: `after validator failure, re-running ${prior.step.packageScript} failed: ${rerun?.error || "exit"}`});
            }
            const revalidated = this.executor.runPackage({root: this.root, episode: job.episode, stage, step, script: step.packageScript, args, env: stepEnv});
            if (!revalidated?.ok) return stepFail({ok: false, ...revalidated, error: `validator still fails after re-running deterministic producers: ${revalidated?.error || "exit"}`});
            runs.push({kind: "producer-rerun-revalidated", step: step.id, validator: step.packageScript, producers: producers.map(row => row.step.packageScript)});
            stepOutcome = {ok: true, result: {kind: "producer-rerun-revalidated", step: stepId, packageScript: step.packageScript}};
            continue;
          }
          for (const prior of packageStepsSinceAuthor) {
            const rerun = this.executor.runPackage({root: this.root, episode: job.episode, stage, step: prior.step, script: prior.step.packageScript, args: prior.args, env: prior.env});
            if (!rerun?.ok) return stepFail({ok: false, ...rerun, error: `after validator repair, ${prior.step.packageScript} failed: ${rerun?.error || "exit"}`});
          }
          const retry = this.executor.runPackage({
            root: this.root, episode: job.episode, stage, step, script: step.packageScript, args, env: stepEnv,
          });
           if (!retry?.ok) return stepFail({ok: false, ...retry});
           runs.push({kind: "episode-artifact-repair", step: step.id, validator: step.packageScript, reasoningRuns: repair.reasoningRuns, changedFiles: changed});
           stepOutcome = {ok: true, result: {kind: "episode-artifact-repair", step: stepId, packageScript: step.packageScript, changedFiles: changed}};
           continue;
         }
         if (!result?.ok) {
           if (result?.status === "deferred-rate-limit" || result?.classification === "provider-retryable") stepOutcome = {status: "deferred-rate-limit", nextEligibleAt: result.nextEligibleAt || nextProviderEligibleAt(this.root, {explicitAt: result.nextEligibleAt, provider: result.provider, nowMs: this.now(), providerlessAttempt: 1}), reason: result.reason || result.error};
           return stepFail({ ok: false, ...result, targetedSourceFrontierActive: exactTargetedFrontierActive });
         }
         if (!/(validator|verifier)/i.test(String(step.kind || ""))) packageStepsSinceAuthor.push({step, args, env: stepEnv});
         runs.push({
          kind: "package",
          step: step.id,
          runId: null,
          args,
           packageScript: step.packageScript,
         });
         stepOutcome = {ok: true, result: {kind: "workflow-package", step: stepId, packageScript: step.packageScript}};
         continue;
      }
      if (step.owner === "creative-author" && !step.creativeAuthorTask) return stepFail({ok: false, classification: "routing-policy-violation", error: `creative-author step ${step.id} has no explicit creativeAuthorTask`});
      let taskModel;
      try { taskModel = step.creativeAuthorTask ? resolveCreativeAuthorModel(this.root, policy, step) : model; }
      catch (error) { return stepFail({ok: false, classification: "routing-policy-violation", error: error.message}); }
      if (step.owner === "implementation-lane") {
        const route = step.implementationRoute;
        if (!route || route.adapter !== taskModel?.adapter || route.model !== taskModel?.model || route.adapter !== "codex-subscription" || route.model !== "gpt-6-luna")
          return stepFail({ok: false, classification: "routing-policy-violation", error: `implementation-lane step ${step.id} must match the configured Codex subscription Luna route`});
      }
      const resolvedInputs = resolveWorkflowInputs(this.root, step.inputs || [], job.episode);
      const task = taskFor({...step, inputs: resolvedInputs}, stage, job, dir, taskModel, this.root);
      if (step.creativeAuthorTask) {
        try {
          const routeRevision = creativeAuthorRouteRevision({root: this.root, episode: job.episode, taskName: step.creativeAuthorTask, provider: taskModel.provider, model: taskModel.model, maxOutputTokens: taskModel.maxOutputTokens});
          task.creativeCallBudget = {...(task.creativeCallBudget || {}), routeRevisionId: routeRevision.routeRevisionId, engineFileFingerprint: routeRevision.engineFileFingerprint};
        } catch (error) {
          return stepFail({ok: false, classification: "engine-defect", defectReason: "creative-route-revision-unavailable", error: `creative route revision could not be bound: ${error.message}`});
        }
      }
      const inputEnvelope=inputEvidenceEnvelope(this.root,resolvedInputs,job.episode);
      task.inputEvidence=inputEnvelope.evidence;
      task.requiresFileAccess=inputEnvelope.requiresFileAccess;
      task.embeddedInputBytes=inputEnvelope.embeddedBytes;
      if (step.creativeAuthorTask) {
        try {
          task.creativeReuseIdentity = creativeAuthorReuseIdentity({
            episode: job.episode,
            taskName: step.creativeAuthorTask,
            inputBindings: Object.fromEntries(task.inputEvidence.filter(row => row.exists && row.sha256).map(row => [row.path, row.sha256])),
            routeRevisionId: task.creativeCallBudget.routeRevisionId,
            engineFileFingerprint: task.creativeCallBudget.engineFileFingerprint,
          });
          activeCreativeRunId = task.runId;
        } catch (error) {
          return stepFail({ok: false, classification: "engine-defect", defectReason: "creative-reuse-identity-unavailable", error: `creative reuse identity could not be bound: ${error.message}`});
        }
      }
      const currentStageRunId = process.env.STAGE_RUN_ID,
        isolateParentHeartbeat = validStageRunId(currentStageRunId),
        controlBefore = isolateParentHeartbeat ? controlPlaneObservation(this.root,currentStageRunId) : null;
      if (isolateParentHeartbeat && !controlBefore) return stepFail({ok:false,classification:"engineering-repair-required",error:"current parent stage control-plane provenance cannot be observed",changedFiles:[]});
      const beforeObserved = this.observeChanges ? this.observeChanges("before", task) : snapshotFiles(this.root),
        before = isolateParentHeartbeat ? snapshotReasoningFiles(this.root,currentStageRunId,controlBefore,beforeObserved) : beforeObserved,
        result = this.reasoningAdapter.run(task);
      const deferredResult = result?.status === "deferred-rate-limit";
      const proposalCheck = deferredResult ? {ok:true} : (result?.proposal ? validateArtifactProposal({root:this.root,task,result}) : {ok:true});
      if (!proposalCheck.ok) return stepFail({ok:false,classification:"episode-repairable",error:proposalCheck.error,changedFiles:[]});
      let controlAfter = isolateParentHeartbeat ? controlPlaneObservation(this.root,currentStageRunId) : null;
      if (isolateParentHeartbeat && !controlAfter) return stepFail({ok:false,classification:"engineering-repair-required",defectReason:"lock-mismatch-after-creative-dispatch",error:"current parent stage control-plane provenance cannot be observed",changedFiles:changedFiles(before,snapshotFiles(this.root))});
      const afterObserved = this.observeChanges ? this.observeChanges("after", task) : snapshotFiles(this.root),
        after = isolateParentHeartbeat ? snapshotReasoningFiles(this.root,currentStageRunId,controlAfter,afterObserved) : afterObserved;
      let changed = changedFiles(before, after);
      const sidecars = validateReasoningSidecars({root: this.root, task, result, changedFiles: changed});
      if (!sidecars.ok) return stepFail({ok: false, classification: "engine-defect", defectReason: "reasoning-lock-or-sidecar-mismatch", error: "reasoning sidecar provenance is invalid", changedFiles: changed});
      changed = changed.filter(file => !sidecars.paths.includes(norm(file)));
      if (isolateParentHeartbeat) changed = removeVerifiedCurrentStageHeartbeat({root:this.root,runId:currentStageRunId,before:controlBefore,after:controlAfter,changed});
      const infrastructure=removeVerifiedWorkerInfrastructure({root:this.root,result,before:beforeObserved,after:afterObserved,changed});
      if(!infrastructure.ok) return stepFail({ok:false,classification:"engineering-repair-required",error:infrastructure.error,changedFiles:changed});
      changed=infrastructure.changed;
      const allowed = new Set(task.allowedArtifacts.map(norm));
      // Observational outputs of OTHER tools (doctor, stage status, maintenance/provider-watch leases and reports) may
      // change while a worker runs; they are never production artifacts or control plane. Charging them to the
      // worker failed S06 when the channel doctor ran concurrently (2026-09-26). Everything else stays fail-closed.
      const forbidden = changed.filter((file) => !allowed.has(norm(file)) && !CONCURRENT_DIAGNOSTIC_OUTPUTS.some(pattern => globPathMatches(pattern, norm(file))));
      if (forbidden.length) {
        return stepFail({
          ok: false,
          classification: forbidden.some(isProtectedPath)
            ? "engineering-repair-required"
            : "episode-repairable",
          error:
            "reasoning changed files outside its declared writable artifact scope",
          changedFiles: changed,
          unauthorized: forbidden,
        });
      }
      if (!result?.ok && !deferredResult) return stepFail({ok:false,...result,changedFiles:changed});
      // Workers on Windows may write JSON through PowerShell, which prepends a UTF-8 BOM that JSON.parse rejects
      // downstream (S06 research:evidence, 2026-09-26). Normalize every declared JSON artifact the step wrote.
      for (const file of changed) if (/.json$/i.test(file) && task.allowedArtifacts.map(norm).includes(norm(file))) {
        const target = path.join(this.root, file);
        try { const raw = fs.readFileSync(target, "utf8"); if (raw.charCodeAt(0) === 0xFEFF) fs.writeFileSync(target, raw.slice(1)); } catch {}
      }
      // A producer that exits 0 but changed nothing while any declared artifact is missing has not done the step
      // (a worker that held the task ended S06 one step later with a misleading downstream usage error; a Luna
      // author that refused left a stale narration.txt that satisfied an all-missing check, 2026-09-26).
      if (!deferredResult && Array.isArray(task.allowedArtifacts) && task.allowedArtifacts.length && !changed.length && task.allowedArtifacts.some(file => !fs.existsSync(path.join(this.root, file))))
        return stepFail({ok: false, classification: "episode-repairable", error: `producer returned success without writing its declared artifact (${task.allowedArtifacts.join(", ")})${result?.stdout ? `: ${String(result.stdout).trim().slice(-400)}` : ""}`, changedFiles: changed});
       if (deferredResult) {
         stepOutcome = {status: "deferred-rate-limit", nextEligibleAt: result.nextEligibleAt || nextProviderEligibleAt(this.root, {explicitAt: result.nextEligibleAt, provider: result.provider, nowMs: this.now(), providerlessAttempt: 1}), reason: result.reason || "workflow reasoning deferred"};
         return result;
       }
      runs.push({
        kind: task.kind,
        step: step.id,
        runId: task.runId,
        model: result.model || model,
        selectedModels: result.selectedModels || [result.model || model].filter(Boolean),
        changedFiles: changed,
        inputEvidence: task.inputEvidence,
      });
      if (task.kind === "producer" && task.allowedArtifacts.length) { lastArtifactAuthor = step; lastArtifactAuthorRunId = task.runId; packageStepsSinceAuthor = []; }
      stepOutcome = {ok: true, result: {kind: "reasoning", step: stepId, runId: task.runId, changedFiles: changed}};
    } catch (error) {
      stepOutcome = stepOutcome || {ok: false, classification: "workflow-step-failed", error: `workflow step threw: ${error.message}`};
      throw error;
    } finally {
        const current = loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId}).orders[workflowOrder.id];
        if (current?.status === WorkOrderState.CLAIMED) {
          if (stepOutcome?.status === "deferred-rate-limit") {
            deferWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: workflowOrder.id, owner: workflowOwner, nextEligibleAt: stepOutcome.nextEligibleAt || new Date(this.now() + 5 * 60 * 1000).toISOString(), reason: stepOutcome.reason || "workflow step deferred"});
          } else if (stepOutcome?.ok) {
            completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: workflowOrder.id, owner: workflowOwner, result: stepOutcome.result || {ok: true}, evidence: []});
          } else {
            // The order keeps the generic classification (S15 exact-recovery reclaim keys on it); the message carries the real cause.
            failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: workflowOrder.id, owner: workflowOwner, classification: "workflow-step-failed", message: stepOutcome?.error ? `${stepOutcome.classification || "failed"}: ${stepOutcome.error}${stepOutcome.unauthorized?.length ? ` [${stepOutcome.unauthorized.slice(0, 12).join(", ")}]` : ""}` : "workflow step exited before durable completion", engineTreeHash: this.currentEngineTreeHash()});
          }
        }
      }
    }
    return { ok: true, reasoningRuns: runs };
  }
  complete(dir, job, policy) {
    let map=null;try{map=json(path.join(this.root,"production/EXECUTION_MAP.json"));}catch{}
    if(isPipelineMap(map)) {
      const resolved=resolvePipelineBoundary({root:this.root,episode:job.episode,job,map,now:this.now()});
      if(resolved.boundary||resolved.recovery?.states?.at(-1)?.id!=="P13"||resolved.recovery?.states?.at(-1)?.state!==RecoveryState.COMPLETED_VALID)
        return {ok:false,error:"P13 receipt and closed-run verification are not current"};
      const completionFile=path.join(this.root,"build/delivery_complete.json");
      let completion;
      try{completion=json(completionFile);}catch(error){return {ok:false,error:`P13 retained delivery completion is missing: ${error.message}`};}
      const completed={jobId:job.jobId,episode:job.episode,pipelineId:map.pipelineId,deliveryComplete:{path:norm(path.relative(this.root,completionFile)),sha256:sha(completionFile)},final:completion.final,completedAt:iso()};
      this.persist(dir,job,{status:"completed",completion:completed,failure:null,deferredWorker:null});
      const target=job.jobId?completedJobDirectoryForEpisode(this.root,job.episode,job.jobId):path.join(this.paths(policy).completed,path.basename(dir));
      fs.mkdirSync(path.dirname(target),{recursive:true});
      if(!fs.existsSync(target))renameWithRetry(dir,target);
      return {ok:true,completion:completed};
    }
    let complete;
    try {
      complete = validateClose(this.root, job.episode);
    } catch (error) {
      return {
        ok: false,
        error: `canonical S30 delivery integrity failed: ${error.message}`,
      };
    }
    const close = path.join(this.root, "build/project_close.json"),
      delivery = path.join(this.root, "build/delivery_complete.json"),
      final = path.join(
        this.root,
        "videos",
        job.episode,
        `${job.episode}_FINAL.mp4`,
      ),
      completion = {
        jobId: job.jobId,
        episode: job.episode,
        finalMp4: norm(path.relative(this.root, final)),
        finalMp4Sha256: complete.final.sha256,
        metadata: complete.metadata,
        deliveryComplete: {
          path: norm(path.relative(this.root, delivery)),
          sha256: sha(delivery),
        },
        projectClose: {
          path: norm(path.relative(this.root, close)),
          sha256: sha(close),
        },
        completedAt: iso(),
        reasoningRuns: job.state?.reasoningRuns || [],
        providerCostQuota: job.state?.providerCostQuota || null,
        warnings: job.state?.warnings || [],
      };
    const diskBudget = {evictedBytes: 0, mediaRetention: {episode: job.episode, status: "RETAINED_AWAITING_CLEAR", reason: "NOT_AUTHORIZED: episode clear is a separate user-confirmed command"}};
    this.persist(dir, job, { status: "completed", completion: {...completion, diskBudget} });
    const target = job.jobId
      ? completedJobDirectoryForEpisode(this.root, job.episode, job.jobId)
      : path.join(this.paths(policy).completed, path.basename(dir));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (!fs.existsSync(target)) renameWithRetry(dir, target);
    return { ok: true, completion };
  }
  inspectSideLaneBoundary({dir, job, map, before}) {
    const config = readSupervisorSideLaneConfig(this.root);
    if (config.enabled === true) assertSideLaneEvidenceDisjoint(map, config.stages);
    const journal = readStageJournal(this.root), recovery = resolveRecovery({root: this.root, episode: job.episode, map, journal, gateState: {ok: true}});
    const slots = [];
    let occupied = false;
    const adoptCompletedSideStage = stageId => {
      const latest = this.executor.resolve({root: this.root, episode: job.episode, map});
      if (latest?.id === stageId) return null;
      const refreshed = this.executor.refreshCursor({root: this.root, episode: job.episode, boundary: latest || null});
      if (!refreshed?.ok) return {status: "repair-required", stage: stageId, reason: "side-stage-cursor-refresh-failed"};
      return {status: "progressed", stage: stageId, nextStage: latest?.id || null,
        ...(before.phaseId ? {phaseId: before.phaseId, phaseContinues: map.phases?.find(phase => phase.id === before.phaseId)?.steps?.includes(latest?.id)} : {})};
    };
    for (const stageId of config.stages) {
      const row = recovery.stages.find(item => item.id === stageId);
      let slot = inspectSupervisorSideLane({jobDir: dir, episode: job.episode, stage: stageId, map, journal, isProcessAlive: this.isProcessAlive, nowMs: this.now()});
      if (slot.status === "stale-heartbeat") {
        stopSupervisorSideLaneChild({pid: slot.stopPid, root: this.root, stopTree: this.stopSideStageTree});
        if (!this.isProcessAlive(slot.stopPid)) {
          clearSupervisorSideLaneLease(slot);
          slot = {status: "stale"};
        } else slot = {...slot, status: "active"};
      }
      if (slot.status === "active") {
        occupied = true;
        if (stageId === before?.id) return {status: "waiting-side-stage", stage: stageId, sideLane: {status: slot.status, pid: slot.lease?.ownerPid || slot.lease?.activeStageRunnerPid || slot.journalOwner?.pid || null}};
      }
      if (slot.status === "completed") {
        if (row?.state === RecoveryState.COMPLETED_VALID) {
          clearSupervisorSideLaneLease(slot);
          if (stageId === before?.id) {
            const adopted = adoptCompletedSideStage(stageId);
            if (adopted) return adopted;
          }
        }
        else if (stageId === before?.id) {
          clearSupervisorSideLaneLease(slot);
          const adopted = adoptCompletedSideStage(stageId);
          if (adopted) return adopted;
        } else if (!sideLaneMainPeers(map, stageId).includes(before?.id)) clearSupervisorSideLaneLease(slot);
      }
      if (slot.status === "failed" && stageId === before?.id) clearSupervisorSideLaneLease(slot);
      slots.push({stageId, row, slot});
    }
    if (config.enabled !== true || occupied || !before?.id) return null;
    for (const {stageId, row, slot} of slots) {
      if (slot.status !== "free" || stageId === before.id) continue;
      const eligibility = sideLaneCanRunBeside({root: this.root, episode: job.episode, map, recovery, mainStageId: before.id, sideStageId: stageId, nowMs: this.now()});
      if (!eligibility.eligible || [RecoveryState.FAILED_NONRETRYABLE, RecoveryState.AWAITING_REVIEW].includes(row?.state)) continue;
      const started = startSupervisorSideLane({root: this.root, jobDir: dir, job, stage: stageId, mainStageId: before.id, supervisorPid: this.processId, spawnChild: this.spawnSideStage, now: new Date(this.now())});
      if (["started", "occupied"].includes(started.status)) break;
    }
    return null;
  }
  inspectBoundary() {
    const policy = readPolicy(this.root), paths = this.paths(policy), candidates = [];
    for (const base of [paths.active, paths.inbox]) {
      if (!fs.existsSync(base)) continue;
      for (const entry of fs.readdirSync(base, {withFileTypes:true}).filter(x => x.isDirectory() && !x.name.startsWith("."))) candidates.push(path.join(base, entry.name));
    }
    const dir = candidates.find(candidate => {
      try { return json(path.join(candidate, "job.json"))?.state?.status !== "completed"; } catch { return false; }
    });
    if (!dir) return {boundary:null, stage:null, job:null, jobDir:null, policy};
    const job = json(path.join(dir, "job.json")), map = json(path.join(this.root, "production", "EXECUTION_MAP.json"));
    const boundary = isPipelineMap(map)
      ? (job.pipelineId==="p00-p13-v1" ? inspectPBoundary({root:this.root,job,map}).stage : {id:"MIGRATION_REQUIRED",state:"migration-required",reason:"legacy job requires explicit P pipeline migration"})
      : null;
    let leaseOwner = null;
    try { leaseOwner = json(path.join(dir, ".supervisor-lease", "owner.json")); } catch {}
    return {boundary, stage:boundary, job, jobDir:dir, policy, map, leaseOwner, instanceId:this.instanceId};
  }
  run({ dryRun = false, stopBefore = null, relinquishOnEngineNotReady = false } = {}) {
    const drainResult = last => ({status: "drain-requested", drainedAfterBoundary: Boolean(last), stage: last?.stage || last?.boundary?.id || null, lastResult: last || null,
      sideChildrenStopped: stopSupervisorSideLaneChildren({root: this.root, isProcessAlive: this.isProcessAlive, stopTree: this.stopSideStageTree}).length});
    if (autopilotDrainRequested(this.root, this.processId)) return drainResult(null);
    if (!dryRun && fs.existsSync(path.join(this.root, "build/runtime/pending_adoption.json"))) {
      let engineRoot;
      try { engineRoot = json(path.join(this.root, "build/channel_project.json")).engineRoot; }
      catch { return {status: "pending-adoption-failed", reason: "CHANNEL_PROJECT_UNREADABLE"}; }
      if (typeof engineRoot !== "string" || !engineRoot) return {status: "pending-adoption-failed", reason: "ENGINE_ROOT_MISSING"};
      const adoption = applyPendingAdoption({root: this.root, engineRoot, processId: this.processId});
      if (adoption) return adoption;
    }
    const mapFile = path.join(this.root, "production", "EXECUTION_MAP.json");
    let rawMap;
    try { rawMap = json(mapFile); }
    catch(error) { return {status:"engine-not-ready",reason:`production execution map is malformed: ${error.message}`}; }
    // Only a complete, explicitly identified P00-P13 graph enters the P
    // supervisor.  Retained-input/legacy fixture maps continue through the
    // historical reader helpers; an incomplete P descriptor fails closed
    // before any claim, lease, startup, or recovery write.
    if(isPipelineMap(rawMap)) {
      try { loadExecutionMap(this.root); }
      catch(error) { return {status:"engine-not-ready",reason:`production execution map is malformed: ${error.message}`}; }
      return runPStageBoundary({supervisor:this,dryRun,stopBefore,relinquishOnEngineNotReady});
    }
    const pDescriptor = rawMap && typeof rawMap === "object" &&
      (rawMap.pipelineId === "p00-p13-v1" || rawMap.entryStage === "P00" || rawMap.terminalStage === "P13" || rawMap.schemaVersion === 4 || rawMap.production === true);
    if(pDescriptor) return {status:"engine-not-ready",reason:"production execution map is malformed: incomplete P00-P13 graph"};
    // Hard rule (W308/W309): production runs only the P00-P13 graph. A missing or legacy S-stage map is not a fallback route.
    return {status:"engine-not-ready",reason:rawMap?"production execution map is not the P00-P13 pipeline; legacy S-stage dispatch is retired":"production execution map is missing"};
    const activeMap = rawMap;
    const phases = activeMap.phases;
    if (!Array.isArray(phases) || !phases.length) {
      const result = this.runStageBoundary({dryRun, stopBefore, relinquishOnEngineNotReady});
      return autopilotDrainRequested(this.root, this.processId) ? drainResult(result) : result;
    }
    const phaseSteps = [];
    let refreshCursorBefore = true;
    for (;;) {
      if (autopilotDrainRequested(this.root, this.processId)) return {...drainResult(phaseSteps.at(-1)), ...(phaseSteps.length ? {phaseSteps} : {})};
      const result = this.runStageBoundary({dryRun, stopBefore, relinquishOnEngineNotReady, refreshCursorBefore});
      if (autopilotDrainRequested(this.root, this.processId)) return {...drainResult(result), ...(phaseSteps.length ? {phaseSteps} : {})};
      if (result?.status !== "progressed" || dryRun) return phaseSteps.length ? {...result, phaseSteps} : result;
      if (result.phaseId) phaseSteps.push({stage: result.stage || null, nextStage: result.nextStage || null});
      else if (result.phaseCompleted) phaseSteps.push({stage: result.stage || null, nextStage: result.nextStage || null});
      else return phaseSteps.length ? {...result, phaseSteps} : result;
      if (result.phaseContinues === true) {
        refreshCursorBefore = false;
        continue;
      }
      return {...result, ...(phaseSteps.length > 1 ? {phaseSteps} : {})};
    }
  }
  runStageBoundary({ dryRun = false, stopBefore = null, relinquishOnEngineNotReady = false, refreshCursorBefore = true } = {}) {
    if(dryRun){
      const dryPolicy=readPolicy(this.root);let dryMap=null;
      try{dryMap=json(path.join(this.root,"production/EXECUTION_MAP.json"));}catch{}
      if(isPipelineMap(dryMap)){
        const activeRoot=this.paths(dryPolicy).active;
        let dirs=[];try{dirs=fs.readdirSync(activeRoot,{withFileTypes:true}).filter(row=>row.isDirectory()).sort((a,b)=>a.name.localeCompare(b.name)).map(row=>path.join(activeRoot,row.name));}catch{}
        for(const jobDir of dirs){
          let previewJob;try{previewJob=json(path.join(jobDir,"job.json"));}catch{return {status:"planned",stage:"manifest-validation",jobId:path.basename(jobDir)};}
          if(previewJob.state?.status==="completed")continue;
          if(!previewJob.episode)return {status:"planned",stage:"episode-reservation",jobId:previewJob.jobId||path.basename(jobDir)};
          const preview=resolvePipelineBoundary({root:this.root,episode:previewJob.episode,job:previewJob,map:dryMap,now:this.now()});
          return {status:"planned",stage:preview.boundary?.id||"close-validation",pipelineId:dryMap.pipelineId,jobId:previewJob.jobId};
        }
        let inboxCount=0;try{inboxCount=fs.readdirSync(this.paths(dryPolicy).inbox,{withFileTypes:true}).filter(row=>row.isDirectory()&&!row.name.startsWith(".")).length;}catch{}
        return inboxCount?{status:"planned",stage:"intake",pipelineId:dryMap.pipelineId}:{status:"idle",pipelineId:dryMap.pipelineId};
      }
    }
    if (autopilotDrainRequested(this.root, this.processId)) return {status: "drain-requested"};
    const policy = readPolicy(this.root),
      claim = this.claim(policy);
    if (!claim) return { status: "idle" };
    if (typeof claim !== "string") return claim;
    // Recheck after the filesystem claim scan, so a request arriving during that
    // scan cannot acquire a lease or start another package step.
    if (autopilotDrainRequested(this.root, this.processId)) return {status: "drain-requested"};
    const dir = claim;
    if (!this.acquireLease(dir, null, policy)) return { status: "leased" };
    let job, revisionPending=false;
    let exactSuccessorProjection = null;
    try {
      job = json(path.join(dir, "job.json"));
      // P owns its complete lifecycle. Branch before legacy startup recovery, S-stage
      // terminal recovery, cursor repair, and workflow work-order reconciliation.
      let liveMap=null;
      try { liveMap=json(path.join(this.root,"production/EXECUTION_MAP.json")); } catch { /* validateManifest reports malformed machine state */ }
      if(isPipelineMap(liveMap)) {
        const passStart=Date.now(),passId=crypto.randomUUID(),phaseEvents=[];
        let phaseStage="P00";
        const measure=(name,fn)=>{const startedAt=Date.now();try{return fn();}finally{const endedAt=Date.now();phaseEvents.push({schemaVersion:1,event:"supervisor-pass",eventId:`${passId}:${name}`,episode:job.episode,stage:phaseStage,status:"observed",phase:name,startedAt:new Date(startedAt).toISOString(),endedAt:new Date(endedAt).toISOString(),durationMs:endedAt-startedAt,recordedAt:new Date().toISOString()});}};
        try {
        job=validateManifest(this.root,dir);
        if(job.pipelineId!=="p00-p13-v1") {
          this.releaseLease(dir,"legacy-job-migration-required");
          return {status:"migration-required",jobId:job.jobId,episode:job.episode||null,reason:"legacy job requires the explicit P pipeline migration route"};
        }
        if(!job.episode){this.releaseLease(dir,"p-pipeline-requires-reserved-episode");return {status:"repair-required",reason:"P00 requires a job-owned reserved episode"};}
        const pRevision=this.adoptPublishedRevision({dir,job,policy});
        if(!pRevision.ok){this.releaseLease(dir,"job-revision-adoption-failed");return {status:"repair-required",reason:pRevision.reason,revision:pRevision.revision||null};}
        if(pRevision.adopted)job=json(path.join(dir,"job.json"));
        if(!dryRun&&job.state?.startupComplete!==true){
          const started=measure("p-startup",()=>this.pPipelineStartup({dir,job,policy}));
          if(started)return started;
          job=json(path.join(dir,"job.json"));
        }
        if(!dryRun){measure("engine-rebind",()=>{try{const rebind=applyPEngineRebind({root:this.root,episode:job.episode,job});if(rebind?.applied)console.log(`P engine rebind ${rebind.row.seq}: kept run ${rebind.row.runId.slice(0,16)}, reopened ${rebind.firstReopened||"none"} (${rebind.changedPathCount??rebind.changedPaths?.length} engine paths changed)`);}catch(error){/* fail closed: no rebind row, so P00 currency stays failed and P00 re-freezes as before. W721: never silently - a
          failed rebind costs the whole run's reuse, so the cause is logged. */console.error(`P_ENGINE_REBIND_FAILED ${String(error?.message||error).slice(0,400)}`);}});}
        const selected=measure("recovery-boundary",()=>resolvePipelineBoundary({root:this.root,episode:job.episode,job,map:liveMap,now:this.now()}));
        phaseStage=selected.boundary?.id||"P13";
        if(dryRun)return {status:"planned",stage:selected.boundary?.id||null,pipelineId:liveMap.pipelineId};
        if(selected.boundary&&stopBefore===selected.boundary.id){this.releaseLease(dir,"stop-before-P-boundary");return {status:"stopped-before",stage:selected.boundary.id,pipelineId:liveMap.pipelineId};}
        const pJobDir=path.relative(this.root,dir).replaceAll("\\","/");
        const preStageIdentity=selected.boundary?measure("stage-input-identity",()=>computePStageInputIdentity({root:this.root,episodeId:job.episode,stageId:selected.boundary.id,job,jobDir:pJobDir})):null;
        if(selected.boundary){
          const readiness=measure("readiness",()=>this.inspectPReadiness({root:this.root,episode:job.episode,jobDir:pJobDir,now:this.now(),owner:{instanceId:this.instanceId,pid:this.processId},boundary:selected,inputIdentityHash:preStageIdentity}));
          for(const id of readiness.summary?.aheadBlockingIds||[]){const row=readiness.rows?.find(candidate=>candidate.id===id);const stage=(row?.stages||[]).filter(candidate=>/^P\d+$/.test(candidate)).sort()[0]||"unknown";console.log(`P_READINESS_AHEAD_GAP ${id} stage=${stage}`);}
          if(!readiness.ready){const times=readiness.rows.filter(row=>readiness.summary.blockingIds.includes(row.id)&&row.nextEligibleAt).map(row=>row.nextEligibleAt).sort();return {status:readiness.disposition==="DEFERRED"?"deferred-p-stage":"engine-not-ready",reason:"P_PREREQUISITES_UNREADY",readiness,nextStage:selected.boundary.id,nextEligibleAt:times[0]||null};}
        }
        let pRetryRecovered=false;
        if(selected.boundary){
          const inputIdentityHash=preStageIdentity,routeHealthHash=stageRouteHealthHash({}, {root:this.root,env:process.env}),retryStore=openStageRetryStore({root:this.root}),park=retryStore.parkUnchanged({identity:{episodeId:job.episode,stageId:selected.boundary.id,inputIdentityHash},routeHealthHash,adoptedEngineTreeHash:this.adoptedReleaseEngineTreeHash(),now:this.now()});
          if(park.parked){this.releaseLease(dir,"unchanged-P-stage-result-parked");return {status:"deferred-p-stage",stage:selected.boundary.id,nextEligibleAt:park.record?.nextEligibleAt||null,reason:"unchanged P stage failure remains parked until input, route health, or typed eligibility changes"};}
          pRetryRecovered=Boolean(park.routeChanged||park.engineChanged||park.inputChanged||park.timeEligible);
          if(pRetryRecovered&&job.state?.deferredWorker?.status==="deferred-p-stage"){this.persist(dir,job,{deferredWorker:null,failure:null,status:"claimed"});job=json(path.join(dir,"job.json"));}
        }
        const deferred=job.state?.deferredWorker;
        if(selected.boundary&&deferred?.status==="paused-p-stage"&&deferred.stage===selected.boundary.id){
          if(stagePauseRequested(this.root))return {status:"paused-p-stage",stage:selected.boundary.id,reason:"STAGE_PAUSED"};
          this.persist(dir,job,{deferredWorker:null});job=json(path.join(dir,"job.json"));
        }
        if(!pRetryRecovered&&selected.boundary&&deferred?.status==="deferred-p-stage"&&deferred.stage===selected.boundary.id){
          const eligibleAt=Date.parse(deferred.nextEligibleAt||"");
          if(!Number.isFinite(eligibleAt)||eligibleAt>this.now())return {status:"deferred-p-stage",stage:selected.boundary.id,nextEligibleAt:deferred.nextEligibleAt||null,reason:deferred.reason||"P stage is waiting for its recorded eligibility"};
          this.persist(dir,job,{deferredWorker:null});job=json(path.join(dir,"job.json"));
        }
        if(!selected.boundary){
          const closed=completePJob({supervisor:this,dir,job,policy});
          return closed.ok?{status:"completed",episode:job.episode,pipelineId:liveMap.pipelineId}:{status:"repair-required",reason:"P13 receipt exists but guarded job close did not validate"};
        }
        this.heartbeat(dir);
        // W309 v2 4.3: recheck ownership and drain at the actual dispatch boundary.
        const leaseOwner=json(path.join(dir,".supervisor-lease","owner.json"));
        if(leaseOwner?.instanceId!==this.instanceId||leaseOwner?.pid!==this.processId||leaseOwner?.released)
          return {status:"leased",jobId:job.jobId,episode:job.episode};
        if(autopilotDrainRequested(this.root,this.processId)) return {status:"drain-requested"};
        const invocation=pipelineStageCommand({root:this.root,stage:selected.boundary,job});
        const priorResults=new Set(measure("result-scan-before",()=>listPipelineStageResults({root:this.root,episode:job.episode})));
        const traceLaunch=pStageTraceLaunch({root:this.root});
        const result=measure("stage-execution",()=>this.executor.runPackage?.({root:this.root,episode:job.episode,stage:selected.boundary,script:invocation.packageScript,args:invocation.args,step:{kind:"p-stage",id:selected.boundary.id},env:{...traceLaunch.env}}));
        const newResults=measure("result-scan-after",()=>listPipelineStageResults({root:this.root,episode:job.episode})).filter(file=>!priorResults.has(file));
        let stageResult=null;
        if(newResults.length===1){try{stageResult=json(newResults[0]);}catch{/* invalid result fails closed below */}}
        if(newResults.length===1){
          try{
            const invocationId=path.basename(path.dirname(newResults[0]));
            const review=json(path.join(this.root,"build/runtime/stage_wallclock_reviews",job.episode,selected.boundary.id,`${invocationId}.json`));
            if(review.stage===selected.boundary.id&&review.runId===invocationId)
              console.log(`STAGE_WALLCLOCK_REVIEW ${review.stage} ${review.verdict} ${review.wallMs}ms ${review.processCpuMs??"unknown"}ms ${review.profile?.summary?.topSelf?.[0]?.location||"unknown"}`);
          }catch{/* the runner owns diagnostic persistence; supervisor output is observational */}
        }else{
          const line=String(result?.stdout||"").split(/\r?\n/).findLast(row=>row.startsWith(`STAGE_WALLCLOCK_REVIEW ${selected.boundary.id} `));
          if(line)console.log(redactSecretText(line,{root:this.root}).slice(0,400));
        }
        let validResult=stageResult&&validatePStageResult(stageResult).ok&&stageResult.episodeId===job.episode&&stageResult.jobId===job.jobId&&stageResult.stageId===selected.boundary.id;
        let staleCompletion=null;
        // Why a COMPLETE claim was rejected. Without it every rejection logged the generic fallback below and the real
        // cause (a stale projection after adoption, 2026-10-11) had to be reconstructed by hand.
        let completionRejection=newResults.length===1?null:`expected one new invocation-bound result, found ${newResults.length}`;
        // W309 v2 2.2/4.3: a COMPLETE result is a claim, not completion evidence.
        if(validResult&&stageResult.status==="COMPLETE") {
          try {
            const expectedReceipt=`build/runtime/pipeline/${job.episode}/receipts/${selected.boundary.id}.json`;
            const receiptFile=path.join(this.root,expectedReceipt),receipt=json(receiptFile);
            const checked=resolvePipelineBoundary({root:this.root,episode:job.episode,job,map:liveMap,now:this.now()});
            const receiptBound=stageResult.receiptPath===expectedReceipt&&stageResult.receiptHash===`sha256:${sha(receiptFile)}`&&
              receipt.stageRunId===stageResult.stageRunId&&receipt.runId===stageResult.runId&&
              checked.recovery.runId===stageResult.runId;
            const freshStage=checked.recovery.states.find(row=>row.id===selected.boundary.id);
            validResult=receiptBound&&freshStage?.state===RecoveryState.COMPLETED_VALID;
            if(!validResult)completionRejection=receiptBound?`COMPLETE result revalidated as ${freshStage?.state||"missing"}: ${freshStage?.errors?.[0]||"no recovery detail"}`:
              `COMPLETE result is not bound to the current receipt and run (${[stageResult.receiptPath!==expectedReceipt&&"receiptPath",stageResult.receiptHash!==`sha256:${sha(receiptFile)}`&&"receiptHash",receipt.stageRunId!==stageResult.stageRunId&&"stageRunId",receipt.runId!==stageResult.runId&&"receipt.runId",checked.recovery.runId!==stageResult.runId&&"pointer.runId"].filter(Boolean).join(",")})`;
            if(receiptBound&&freshStage?.state===RecoveryState.COMPLETED_STALE&&freshStage.errors?.[0])
              staleCompletion=nextPStageStaleCompletion(job.state?.pStageStaleCompletion,{
                stageId:selected.boundary.id,
                inputIdentityHash:measure("post-stage-input-identity",()=>computePStageInputIdentity({root:this.root,episodeId:job.episode,stageId:selected.boundary.id,job,jobDir:pJobDir})),
                reason:redactSecretText(String(freshStage.errors[0]),{root:this.root}).slice(0,500),
              });
          } catch(error) { validResult=false; completionRejection=`COMPLETE result validation failed: ${String(error?.message||error)}`; }
        }
        try{recordPStageCodeIdentity({root:this.root,episode:job.episode,stageId:selected.boundary.id,traceDir:traceLaunch.traceDir,launcherPid:result?.pid??null});}catch{/* a missing record is treated as affected */}
        if(!result?.ok||!validResult||stageResult.status!=="COMPLETE"){
          const stderr=redactSecretText(String(result?.stderr||result?.error?.message||""),{root:this.root}).slice(-1200),
            processExitedWithoutResult=!stageResult,
            code=staleCompletion?.pause?"STALE_CHECKPOINT":stageResult?.error?.code||(processExitedWithoutResult?"STAGE_PROCESS_EXITED_WITHOUT_RESULT":null),
            // A crashed stage process pauses; a launcher that never started (engine-not-ready) hands off, and a successful exit without a result is a contract failure.
            action=staleCompletion?.pause?"PAUSE_CHECKPOINT":stageResult?.error?.action||(processExitedWithoutResult&&result?.ok!==true&&result?.classification!=="engine-not-ready"?"PAUSE_CHECKPOINT":null),
            reason=redactSecretText(String(staleCompletion?.reason||stageResult?.error?.message||(stageResult?.status==="COMPLETE"?completionRejection:null)||stderr||completionRejection||result?.error||"P stage did not produce one valid invocation-bound result"),{root:this.root}).slice(0,500),
            deferred=validResult&&["DEFERRED","BACKOFF"].includes(stageResult.status)||action==="PAUSE_CHECKPOINT",
            paused=validResult&&stageResult.status==="DEFERRED"&&["STAGE_PAUSED","PAUSE_CHECKPOINT"].includes(code)&&reason.startsWith("STAGE_PAUSED:");
          // A launcher that never spawned (engine-not-ready, e.g. NPM_EXECPATH_UNAVAILABLE) ran no stage: parking it would
          // block the unchanged stage after the launcher is fixed (2026-10-11 canary).
          if(processExitedWithoutResult&&result?.classification!=="engine-not-ready"){
            const retryStore=openStageRetryStore({root:this.root}),retryIdentity={episodeId:job.episode,stageId:selected.boundary.id,
              inputIdentityHash:measure("post-stage-input-identity",()=>computePStageInputIdentity({root:this.root,episodeId:job.episode,stageId:selected.boundary.id,job,jobDir:pJobDir})),
              routeHealthHash:stageRouteHealthHash({}, {root:this.root,env:process.env})};
            const prior=retryStore.readStageAttempt(retryIdentity);
            retryStore.recordStageClassification({identity:retryIdentity,classification:code,attempt:(prior?.attempt||0)+1,nextEligibleAt:null,routeHealthHash:retryIdentity.routeHealthHash,lastAttemptAt:this.timestamp()});
          }
          // W515: a COVERAGE_BLOCK that names its own fix (P10 un-removable overlay -> P08 replacement; P06 replan requests -> P03 re-plan) reopens that stage
          // through the engine-rebind archive instead of parking the job; bounded per cause, and any doubt leaves the block standing.
          if(!deferred&&validResult&&code==="COVERAGE_BLOCK"){
            const reopened=this.coverageReopen({root:this.root,episode:job.episode,job,failedStage:selected.boundary.id,errorCode:code,errorMessage:stageResult?.error?.message||""});
            if(reopened.reopened){
              console.log(`P coverage reopen ${reopened.record.seq}: ${selected.boundary.id} blocked, reopened from ${reopened.record.firstStage} (${reopened.record.cause})`);
              this.persist(dir,job,{pStageStaleCompletion:null,status:"claimed",failure:null,deferredWorker:null,stageReopen:{seq:reopened.record.seq,cause:reopened.record.cause,firstStage:reopened.record.firstStage,blockedStage:selected.boundary.id,recordedAt:this.timestamp()}});
              return {status:"progressed",stage:selected.boundary.id,pipelineId:liveMap.pipelineId,reopened:{seq:reopened.record.seq,cause:reopened.record.cause,firstStage:reopened.record.firstStage}};
            }
          }
          const classification=paused?"stage-paused":deferred?(action==="PAUSE_CHECKPOINT"?"pause-checkpoint":code==="AUTH_UNAVAILABLE"||code==="QUOTA_EXHAUSTED"?"credential-blocked":"provider-retryable"):result?.classification||"episode-repairable";
          const stalePatch={pStageStaleCompletion:staleCompletion?{...staleCompletion,reason:reason,recordedAt:this.timestamp()}:null};
          const patch=deferred?{...stalePatch,status:"claimed",failure:null,deferredWorker:{status:paused?"paused-p-stage":"deferred-p-stage",stage:selected.boundary.id,code:paused?"STAGE_PAUSED":code,action,nextEligibleAt:stageResult?.nextEligibleAt||null,provider:null,recordedAt:this.timestamp(),reason}}:
            {...stalePatch,status:"repair-required",failure:{stage:selected.boundary.id,classification,code,action,stderr:stderr||null,message:reason,recordedAt:this.timestamp()}};
          this.persist(dir,job,patch);
          // W309 v2 §4.3 preserves owner-controlled infrastructure handoff for P stages.
          if(relinquishOnEngineNotReady && classification === "engine-not-ready") {
            const release=this.releaseLease(dir,classification);
            if(release) {
              this.persist(dir,job,{leaseRelease:{...release,recordedAt:this.timestamp(),handoff:"owner-controlled"}});
              return {status:"relinquished",reason:classification,release};
            }
          }
          return {status:paused?"paused-p-stage":deferred?"deferred-p-stage":"failed",stage:selected.boundary.id,reason,classification,nextEligibleAt:stageResult?.nextEligibleAt||null};
        }
        const progressPatch=pStageProgressStatePatch(job.state);
        if(progressPatch)this.persist(dir,job,progressPatch);
        return {status:"progressed",stage:selected.boundary.id,pipelineId:liveMap.pipelineId};
        } finally {
          const endedAt=Date.now();
          phaseEvents.push({schemaVersion:1,event:"supervisor-pass",eventId:`${passId}:total`,episode:job.episode,stage:phaseStage,status:"observed",phase:"total",startedAt:new Date(passStart).toISOString(),endedAt:new Date(endedAt).toISOString(),durationMs:endedAt-passStart,recordedAt:new Date().toISOString()});
          try{appendStageTimingEvents(this.root,phaseEvents);}catch(error){console.warn(`P supervisor timing unavailable: ${redactSecretText(String(error?.message||error),{root:this.root})}`);}
        }
      }
      revisionPending=this.hasPublishedRevision({job,policy})||Boolean(job.state?.pendingRevision);
      if (isLegacyStartupInfrastructureFailure(job)) {
        this.persist(dir, job, {
          status: "blocked-infrastructure",
          startupFailureRecovery: {
            from: "failed-nonretryable",
            to: "blocked-infrastructure",
            at: this.timestamp(),
          },
        });
        job = json(path.join(dir, "job.json"));
      }
      if (job.state?.status === "failed-nonretryable"&&!revisionPending) {
        const reopened = this.reopenInputChangedFailure({dir, job, policy});
        if (reopened) job = json(path.join(dir, "job.json"));
      }
      const classDisposition = revisionPending ? null : this.parkClassDisposition({dir, job});
      if (classDisposition) {
        this.releaseLease(dir, classDisposition.status || "failure-policy-blocked");
        return classDisposition;
      }
      job = json(path.join(dir, "job.json"));
      if (job.state?.status === "failed-nonretryable" && !revisionPending) {
        const preflightFailure = providerPreflightFailureForAutomaticRecovery(job, this.root);
        if (preflightFailure) {
          const directive = loadFailurePolicy(this.root).classifications["provider-preflight-stale"]?.recovery,
            attempts = job.state?.providerPreflightRetryAttempts || {},
            priorAttempts = Number(attempts[preflightFailure.fingerprint]?.attempts || 0),
            priorRecoveries = [...(job.state?.terminalRecoveryHistory || []), ...(job.state?.terminalRecovery ? [job.state.terminalRecovery] : [])],
            alreadyRecovered = priorRecoveries.some(receipt => receipt?.failureFingerprint === preflightFailure.fingerprint &&
              /^bounded S12 .*stale-preflight recovery$/.test(String(receipt.reason || "")));
          if (!directive || alreadyRecovered || priorAttempts >= directive.maxAttemptsPerFingerprint) {
            this.releaseLease(dir, "provider-preflight-refresh-bound-reached");
            return {status: "failed-nonretryable", stage: "S12", reason: alreadyRecovered ? "bounded S08 refresh already consumed for this stale-preflight failure" : "bounded S08 refresh attempts exhausted for this stale-preflight fingerprint"};
          }
          const requestedAt = this.timestamp(), attempt = priorAttempts + 1;
          this.persist(dir, job, {
            status: "claimed",
            failure: preflightFailure.failure,
            deferredWorker: null,
            failureDisposition: null,
            providerPreflightRetry: {
              status: "refresh-pending",
              fingerprint: preflightFailure.fingerprint,
              stage: preflightFailure.failure.stage,
              refreshStage: directive.refreshStage,
              attempt,
              requestedAt,
              source: preflightFailure.source,
            },
            providerPreflightRetryAttempts: {
              ...attempts,
              [preflightFailure.fingerprint]: {attempts: attempt, requestedAt, status: "refresh-pending"},
            },
          });
          job = json(path.join(dir, "job.json"));
        }
      }
      if (job.state?.status === "failed-nonretryable"&&!revisionPending) {
        const cursorProjection = this.refreshCursorBeforeTerminalEligibility({dir, job});
        if (!cursorProjection.ok) {
          this.releaseLease(dir, "cursor-refresh-before-terminal-recovery");
          return {status: "failed-nonretryable", reason: cursorProjection.reason};
        }
        job = json(path.join(dir, "job.json"));
        // Repair only the exact hash-bound cursor/quality shape before evaluating terminal
        // authority; never hand-edit runtime state or generalize this to arbitrary stages.
        job = this.normalizeFailedStageOnDisk(dir, job);
        const authority = readTerminalRepairAuthority(this.root, {gitHead: this.gitHead});
        const eligibility = terminalRepairEligibility(job, authority, {root: this.root});
        if (!eligibility.eligible) {
          this.releaseLease(dir, "terminal-repair-ineligible");
          return {status: "failed-nonretryable", reason: eligibility.reason};
        }
        exactSuccessorProjection = eligibility.exactSuccessorDag?.eligible ? eligibility.exactSuccessorDag : null;
        let workflowClaimFailureSeal = null;
        if (eligibility.workflowClaimFailureCompatibility) {
          const compatibility = eligibility.workflowClaimFailureCompatibility;
          const frontierToken = `s15-frontier-compat-${crypto.createHash("sha256").update(JSON.stringify({
            episode: job.episode,
            batchHash: compatibility.batchHash,
            orderId: compatibility.order.id,
            recoveryToken: compatibility.recoveryToken,
            frontierPairs: compatibility.frontierPairs,
            reason: "workflow-order-claim-failure-compatibility-v1",
          })).digest("hex").slice(0, 48)}`;
          const sealed = sealS15Frontier({
            root: this.root,
            episode: job.episode,
            jobId: job.jobId,
            batchHash: compatibility.batchHash,
            frontierToken,
            reason: "workflow-order-claim-failure-compatibility-v1",
            at: this.now(),
          });
          workflowClaimFailureSeal = {
            kind: "legacy-s15-workflow-claim-ceiling",
            orderId: compatibility.order.id,
            batchHash: compatibility.batchHash,
            recoveryToken: compatibility.recoveryToken,
            frontierToken,
            blockedCount: sealed.frontierSeals?.at(-1)?.blockedCount || 0,
            sealedAt: sealed.frontierSeals?.at(-1)?.sealedAt || this.timestamp(),
          };
        }
        const previous = job.state.failure || job.failure;
        // The workflow-claim compatibility path reconstructs the preserved typed S15
        // boundary before writing the new receipt. Bind the receipt's lineage fields to
        // that reconstructed row, while retaining the actual workflow failure in history.
        // Without this anchor, restart cannot match the receipt fingerprint to its
        // preserved current-batch failure and resume falls back to an old S12 interruption.
        const recoveryAnchor = eligibility.workflowClaimFailureCompatibility?.failure || previous;
        this.persist(dir, job, {
          status: "claimed",
          failureHistory: [...(job.state.failureHistory || []), { ...previous, preservedAt: this.timestamp() }],
          terminalRecoveryHistory: [...(job.state.terminalRecoveryHistory || []), ...(job.state.terminalRecovery ? [job.state.terminalRecovery] : [])],
          terminalRecovery: {
            attemptedAt: this.timestamp(),
            stage: recoveryAnchor.stage,
            reason: eligibility.reason,
            authorityCommit: authority.commit,
            authorityPinnedAt: new Date(authority.pinnedAt).toISOString(),
            failureRecordedAt: recoveryAnchor.recordedAt,
            // The first legacy S12 terminal record predates durable engine-contract
            // provenance. Preserve that absence explicitly instead of dereferencing
            // a missing object while creating the one-shot recovery receipt.
            failureEngineCommit: recoveryAnchor.engineContract?.commit || null,
            failureFingerprint: eligibility.failureFingerprint,
            // Legacy S15 recovery is authorized by a new committed supervisor contract.
            // Keep its proof on the new receipt; never add provenance to the preserved
            // historical failure object itself.
            legacyProvenance: eligibility.legacyProvenance || null,
            // A deterministic post-frontier continuation carries its exact request scope
            // forward so the next supervisor pass can reconcile work orders without trying
            // to infer the scope again from a changed terminal record.
            recoveryContract: eligibility.recoveryContract || null,
            ...(eligibility.exactContinuation ? {
              manifestPath: eligibility.exactContinuation.manifestPath,
              manifestSha256: eligibility.exactContinuation.manifestSha256,
              recoveryId: eligibility.exactContinuation.manifest.recoveryId,
              recoveryToken: eligibility.exactContinuation.manifest.recoveryToken,
              frontierDigest: eligibility.exactContinuation.manifest.frontierDigest,
              batchHash: eligibility.exactContinuation.manifest.batchHash,
            } : {}),
            postFrontierMaterialization: eligibility.postFrontierMaterialization || null,
            workflowClaimFailureCompatibility: workflowClaimFailureSeal,
          },
          // A prior one-shot recovery may have completed under an older failure fingerprint.
          // Clear its progress when this newer terminal authority is claimed; otherwise the
          // supervisor can skip the newly declared recovery route and retry the failed stage
          // directly. The history remains preserved above, while this progress belongs only to
          // the current terminal-recovery attempt.
          terminalRecoveryProgress: null,
        });
        const targetedSourceRecovery = ["bounded S15 targeted source replenishment", "bounded S15 targeted source replenishment continuation"].includes(eligibility.reason) &&
          (eligibility.targetedSourceReplenishment || eligibility.targetedSourceReplenishmentContinuation);
        if (targetedSourceRecovery) {
          const continuation = eligibility.reason === "bounded S15 targeted source replenishment continuation";
          const scope = eligibility.targetedSourceReplenishmentContinuation || eligibility.targetedSourceReplenishment;
          const recoveryFile = continuation ? TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE : undefined;
          const priorReceipt = job.state?.terminalRecovery || null;
          const predecessor = targetedSourceReplenishmentPredecessor({root: this.root, job});
          const predecessorRefs = [
            priorReceipt && {kind: "terminal-recovery", fingerprint: priorReceipt.failureFingerprint || null, reason: priorReceipt.reason || null, attemptedAt: priorReceipt.attemptedAt || null},
            predecessor && {kind: "s15-failure", fingerprint: sha256Object(predecessor), batchHash: predecessor.batchHash || null, recordedAt: predecessor.recordedAt || null},
          ].filter(Boolean);
          try {
            const recovery = createOrResumeTargetedSourceReplenishmentRecovery({
              root: this.root,
              episode: job.episode,
              scope,
              authorityCommit: authority.commit,
              authorityPinnedAt: new Date(authority.pinnedAt).toISOString(),
              predecessorRefs,
              ...(recoveryFile ? {recoveryFile} : {}),
            });
            claimTargetedSourceReplenishmentRecovery({root: this.root, recoveryId: recovery.recoveryId, claimedAt: this.timestamp(), ...(recoveryFile ? {recoveryFile} : {})});
          } catch (error) {
            this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: `targeted source replenishment recovery record could not be established: ${error.message}`, recordedAt: this.timestamp()}});
            this.releaseLease(dir, "targeted-source-replenishment-recovery-record-failed");
            return {status: "repair-required", stage: "S15", reason: "targeted-source-replenishment-recovery-record-failed"};
          }
        }
      }
      job = validateManifest(this.root, dir);
    } catch (error) {
      this.recordManifestFailure(dir, error);
      return { status: "failed-nonretryable", error: error.message };
    }
    const revisionAdoption=this.adoptPublishedRevision({dir,job,policy});
    if(!revisionAdoption.ok){this.releaseLease(dir,"job-revision-adoption-failed");return {status:"repair-required",reason:revisionAdoption.reason,revision:revisionAdoption.revision||null};}
    if(revisionAdoption.adopted)job=json(path.join(dir,"job.json"));
    // No-progress is an engine-contract budget. Adoption of a new validated tree
    // is the supported release transition that resets it and reopens a matching
    // no-progress repair-required job without hand-editing durable episode state.
    job = this.resetNoProgressForAdoptedEngine({dir, job});
    const flowReleaseRevision=this.adoptPoolFirstFlowReleaseRevision({dir,job});
    if(!flowReleaseRevision.ok){this.persist(dir,job,{status:"repair-required",sourcingFlowRevisionFailure:{reason:flowReleaseRevision.reason,recordedAt:this.timestamp()}});this.releaseLease(dir,"pool-first-flow-release-revision-failed");return {status:"repair-required",reason:flowReleaseRevision.reason};}
    if(flowReleaseRevision.adopted)job=json(path.join(dir,"job.json"));
    if(revisionAdoption.preservedFailure&&!flowReleaseRevision.adopted){const failure=job.state?.failure||job.failure||{};this.releaseLease(dir,"job-revision-preserved-unaffected-terminal-failure");return {status:"failed-nonretryable",stage:revisionAdoption.failureStage||failure.stage||null,reason:"published revision preserves the unaffected terminal stage failure",revisionAdoption:revisionAdoption.record};}
    if (staleUnknownProviderDefer(this.root, job.state, this.now())) {
      const previous = job.state.deferredWorker;
      this.persist(dir, job, {
        status: "claimed",
        deferredWorker: null,
        deferredWorkerRecovery: {
          kind: "stale-unknown-provider-defer",
          previousNextEligibleAt: previous.nextEligibleAt,
          previousRecordedAt: previous.recordedAt || null,
          clearedAt: this.timestamp(),
          reason: "no active aggregate breaker; legacy provider-less date was model-specific or stale",
        },
      });
      job = json(path.join(dir, "job.json"));
    }
    this.heartbeat(dir);
    try {
      // A job may name a fresh episode; intake still requires this job's reservation, so reserve an
      // explicit id that nothing uses yet. An existing episode (resume) keeps the prior behaviour.
      if (!job.episode || this.explicitEpisodeUnreserved(policy, job, dir)) job.episode = this.reserve(policy, job, {authoredVerified: Boolean(job.episode) && isAuthoredJob(job)});
      this.persist(dir, job, {
        status: "claimed",
        leaseOwner: { instanceId: this.instanceId, pid: process.pid },
      });
      if (!job.state?.startupComplete) {
        if (dryRun) return { status: "planned", stage: "startup" };
        const startupEvidence =
          this.executor.startupFingerprint?.({
            root: this.root,
            jobDir: dir,
            job,
            policy,
          }) || null;
        const previousStartupFailure = job.state?.startupFailure;
        if (
          previousStartupFailure &&
          (!previousStartupFailure.fingerprint || !startupEvidence?.fingerprint ||
            startupEvidence.fingerprint === previousStartupFailure.fingerprint)
        )
          return {
            status: statusForFailure(
              job.state?.failure?.classification || job.failure?.classification || previousStartupFailure.classification,
            ),
            reason: "unchanged-startup-failure",
          };
        const start = this.executor.startup?.({
          root: this.root,
          jobDir: dir,
          job,
          policy,
        });
        if (!start?.ok) {
          const disposition = startupFailureDisposition(start, startupEvidence, this.now());
          this.persist(dir, job, disposition.patch);
          return {status: disposition.status, ...(disposition.status === "deferred-rate-limit" ? {nextEligibleAt: disposition.patch.deferredWorker.nextEligibleAt, provider: disposition.patch.deferredWorker.provider, deferClass: disposition.patch.deferredWorker.deferClass, reason: disposition.patch.deferredWorker.reason} : {})};
        }
        this.persist(dir, job, {
          startupComplete: true,
          startupFailure: null,
          failure: null,
        });
        const startupMap = json(path.join(this.root, "production/EXECUTION_MAP.json"));
        const setupPhase = startupMap.phases?.find(phase => phase.steps?.includes("S04"));
        if (setupPhase) {
          const nextBoundary = this.executor.resolve({root: this.root, episode: job.episode, map: startupMap});
          if (nextBoundary?.engineGate) return {status: "repair-required", stage: setupPhase.id, reason: "engine-gate-after-setup-phase"};
          if (nextBoundary && !setupPhase.steps.includes(nextBoundary.id)) {
            if (typeof this.executor.refreshCursor === "function") {
              const cursorAfterSetup = this.executor.refreshCursor({root: this.root, episode: job.episode, boundary: nextBoundary || null});
              if (!cursorAfterSetup?.ok) {
                this.persist(dir, job, {status: "repair-required", failure: {classification: cursorAfterSetup?.classification || "engine-not-ready", stage: setupPhase.id, message: cursorAfterSetup?.error || "episode cursor refresh failed after setup phase", recordedAt: this.timestamp()}});
                return {status: "repair-required", reason: "cursor-refresh-after-setup-phase"};
              }
            }
            return {status: "progressed", stage: "S04", nextStage: nextBoundary?.id || null, phaseCompleted: setupPhase.id};
          }
        }
      }
      const map = json(path.join(this.root, "production/EXECUTION_MAP.json"));
      let before = this.executor.resolve({
          root: this.root,
          episode: job.episode,
          map,
        });
      const pendingPreflightRetry = job.state?.providerPreflightRetry;
      if (before?.id !== "S08" && pendingPreflightRetry?.status === "refresh-pending" && pendingPreflightRetry.refreshStage === "S08") {
        const s08 = map.stages?.find(stage => stage.id === "S08"), journalName = s08?.journalNames?.[0] || s08?.stageRunnerName || s08?.name,
          completedRefresh = journalName ? indexedTerminalEvent(readStageJournal(this.root), job.episode, journalName) : null,
          freshStamp = inspectMediaPreflightFreshness({root: this.root, episode: job.episode, nowMs: this.now()});
        if (completedRefresh?.event === "completed" && Date.parse(completedRefresh.updatedAt || "") > Date.parse(pendingPreflightRetry.requestedAt || "") && freshStamp.ok) {
          this.persist(dir, job, {providerPreflightRetry: {...pendingPreflightRetry, status: "ready", refreshedAt: completedRefresh.updatedAt, refreshedFingerprint: freshStamp.fingerprint}});
          job = json(path.join(dir, "job.json"));
        }
      }
      const stepPhase = map.phases?.find(phase => phase.steps?.includes(before?.id));
      if (before && stepPhase) before = {...before, phaseId: stepPhase.id, phaseName: stepPhase.name, phaseIndex: map.phases.indexOf(stepPhase), phaseSteps: stepPhase.steps};
      if (!before)
        return this.complete(dir, job, policy).ok
          ? { status: "completed", episode: job.episode }
          : { status: "repair-required" };
      if (before.engineGate) return { status: "repair-required" };
      // S01-S04 are executed by the startup routine, not the stage loop. When one of them becomes
      // incomplete after startup finished (e.g. a job revision re-opened intake-dependent evidence), re-run
      // startup once for that exact boundary instead of stopping as an unowned stage. A repeat of the
      // same boundary after the re-run falls through to the fail-closed unowned-boundary stop below.
      if (job.state?.startupComplete === true && STARTUP_OWNED_STAGE_NAMES.has(before.name) && !before.persistentSupervisor && !before.outerSupervisor && !before.unattended?.safe) {
        const marker = `${before.id}:${before.state || ""}:${before.reason || ""}`;
        if (job.state?.startupRerun?.marker !== marker) {
          if (dryRun) return { status: "planned", stage: "startup" };
          this.persist(dir, job, { startupComplete: false, startupRerun: { marker, stage: before.id, recordedAt: this.timestamp() } });
          return { status: "progressed", reason: "startup-stage-reopened", stage: before.id };
        }
      }
      // A terminal review-quality stop has already consumed the ordinary widening budget. A newer
      // protected recovery contract may authorize one final deterministic shortlist/materialization
      // refresh before the single S15 retry. This never edits job state by hand: the terminal claim
      // above records the authority, and the map declares exactly which downstream stages may run.
      const terminalRecovery = job.state?.terminalRecovery;
      const terminalRecoveryProgress = job.state?.terminalRecoveryProgress || {};
      let exactReviewContinuationRebound = false;
      // A SIGINT during an earlier broad diagnostic can leave the derived cursor at S12
      // even though the durable terminal receipt now names an exact S15 continuation. Once
      // its provider cooldown is due, clear only that typed defer and rebind the cursor through
      // the canonical executor; never replay S12-S14 from a stale projection.
      if (!dryRun && terminalRecovery?.reason === "bounded S15 targeted source review continuation" &&
          before.id !== "S15" && terminalRecoveryProgress?.completedAt == null &&
          ((job.state?.deferredWorker?.status === "deferred-rate-limit" &&
            (!job.state.deferredWorker.nextEligibleAt || Date.parse(job.state.deferredWorker.nextEligibleAt) <= this.now())) ||
           (job.state?.failure?.stage === "S15" && job.state.failure.classification === "engine-not-ready" &&
            job.state.failure.message === "exact S15 continuation cursor rebind did not resolve S15"))) {
        const currentRepairFailure = reconstructTargetedSourceReplenishmentFailure({job, root: this.root}) || job.state?.failure || job.failure || [...(job.state?.failureHistory || [])].reverse().find(entry => entry?.recordedAt === terminalRecovery.failureRecordedAt) || null;
        const priorTypedReviewFailure = [...(job.state?.failureHistory || [])].reverse().find(entry =>
          entry?.stage === "S15" &&
          entry?.classification === "review-resourcing-exhausted" &&
          entry?.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
          (!currentRepairFailure?.batchHash || !entry.batchHash || entry.batchHash === currentRepairFailure.batchHash));
        const exactReviewContinuation = targetedSourceReviewContinuationEligibility({root: this.root, job: {...job, state: {...job.state, deferredWorker: null}}, failure: priorTypedReviewFailure || currentRepairFailure});
        if (!exactReviewContinuation) {
          this.persist(dir, job, {status: "repair-required", deferredWorker: null, failure: {classification: "engine-not-ready", stage: "S15", message: "exact S15 review continuation cannot reconstruct the current frontier after cursor defer", recordedAt: this.timestamp()}});
          return {status: "repair-required", stage: "S15", reason: "exact-s15-continuation-frontier-not-current"};
        }
        const s15Boundary = map.stages?.find(candidate => candidate.id === "S15");
        if (!s15Boundary || typeof this.executor.refreshCursor !== "function") {
          this.persist(dir, job, {status: "repair-required", deferredWorker: null, failure: {classification: "engine-not-ready", stage: "S15", message: "canonical S15 cursor rebinding is unavailable", recordedAt: this.timestamp()}});
          return {status: "repair-required", stage: "S15", reason: "exact-s15-continuation-cursor-rebind-unavailable"};
        }
        const previousDefer = job.state.deferredWorker;
        const previousFailure = job.state.failure;
        this.persist(dir, job, {status: "claimed", deferredWorker: null, deferredWorkerRecovery: {kind: "exact-s15-review-continuation-cursor-rebind", previousNextEligibleAt: previousDefer?.nextEligibleAt || null, previousRecordedAt: previousDefer?.recordedAt || null, previousFailure: previousFailure?.message || null, clearedAt: this.timestamp()}, failure: null});
        job = json(path.join(dir, "job.json"));
        // The cursor refresh command is intentionally derived from the stage journal and
        // cannot be forced to S15 before that stage runs. Use the already-validated map
        // boundary for this one execution and let the canonical stage journal advance the
        // cursor after the review result is durable.
        before = s15Boundary;
        exactReviewContinuationRebound = true;
      }
      const terminalRecoveryMeta = before.persistentSupervisor?.terminalRecovery;
      const recoveryProgressIsCurrent = terminalRecoveryProgress.completedAt && terminalRecovery?.attemptedAt &&
        Date.parse(terminalRecoveryProgress.completedAt) >= Date.parse(terminalRecovery.attemptedAt);
      // The legacy claim-ceiling bridge above may have selected an exact current-batch
      // continuation, but the replacement workflow order must remain unclaimed until the
      // episode/purpose/provider transmission scope is live. This mirrors the typed-frontier
      // preflight below and guarantees zero worker/provider calls while the lane is unauthorized.
      const exactContinuationFailure = terminalRecovery?.reason === "bounded S15 targeted source review continuation"
        ? [...(job.state?.failureHistory || [])].reverse().find(entry =>
            entry?.stage === "S15" && entry?.classification === "review-resourcing-exhausted" &&
            entry?.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
            entry?.batchHash === job.state?.qualityGapRecovery?.batchHash)
        : null;
      const exactContinuation = before.id === "S15" && terminalRecovery?.reason === "bounded S15 targeted source review continuation"
        ? targetedSourceReviewContinuationEligibility({root: this.root, job: {...job, state: {...job.state, deferredWorker: null}}, failure: exactContinuationFailure || job.state?.failure || job.failure})
        : null;
      if (!dryRun && exactContinuation && !recoveryProgressIsCurrent && job.state?.qualityGapRecovery?.typedRecovery?.status === "exhausted") {
        const transmission = s15CandidateReviewTransmissionEligibility({root: this.root, episode: job.episode});
        if (!transmission.eligible) {
          const priorTyped = job.state?.qualityGapRecovery?.typedRecovery || {};
          this.persist(dir, job, {
            status: "claimed",
            failure: null,
            deferredWorker: {
              status: "deferred-transmission-authorization",
              nextEligibleAt: null,
              provider: null,
              reason: "exact episode/purpose/provider candidate-review transmission authorization is required before consuming the S15 continuation",
              authorizedProviders: transmission.authorizedProviders,
              recordedAt: this.timestamp(),
            },
            qualityGapRecovery: {
              ...(job.state?.qualityGapRecovery || {}),
              typedRecovery: {
                ...priorTyped,
                status: "frontier-materialized",
                transmissionAuthorizationDefers: Number(priorTyped.transmissionAuthorizationDefers || 0) + 1,
                recordedAt: this.timestamp(),
              },
            },
          });
          return {status: "deferred-transmission-authorization", stage: "S15", reason: "transmission-authorization-required", workerCalls: 0, authorizedProviders: transmission.authorizedProviders};
        }
      }
      // Reconcile a deterministic frontier that was materialized before the supervisor could
      // record its S14 receipt.  The receipt stores the exact request scope; the helper rechecks
      // every candidate artifact/hash and refuses any changed, reviewed, foreign, or missing row.
      // Provider transmission is not touched here; only the materialization work orders move.
      const postFrontierRecovery = terminalRecovery?.reason === "bounded S15 post-frontier materialization continuation"
        ? postFrontierMaterializationEligibility({
            root: this.root,
            job,
            failure: job.state?.failure || job.failure,
            recovery: terminalRecovery.postFrontierMaterialization,
          })
        : null;
      if (!dryRun && postFrontierRecovery && !recoveryProgressIsCurrent) {
        const candidatesFile = path.join(this.root, "assets", "history", "_review", "candidates.json");
        const frontierFile = path.join(this.root, "assets", "history", "_review", "frontier_expansion.json");
        const markerPath = path.join(this.root, "assets", "history", "_review", "typed_frontier_review.json");
        const candidates = (() => { try { return readJson(candidatesFile); } catch { return null; } })();
        const materialization = assignmentRecoveryMaterializationPlan({
          root: this.root,
          batchHash: postFrontierRecovery.batchHash,
          pairs: postFrontierRecovery.pairs,
          candidateItems: candidates?.items || {},
        });
        if (!candidates || materialization.needsMaterialization || materialization.readyPairs.length !== postFrontierRecovery.pairs.length) {
          this.persist(dir, job, {
            status: "repair-required",
            deferredWorker: null,
            failure: {
              classification: "engine-not-ready",
              stage: "S14",
              message: "post-frontier materialization receipt no longer proves every exact artifact",
              recordedAt: this.timestamp(),
            },
            terminalRecoveryProgress: {failedStage: "post-frontier-materialization-reconcile"},
          });
          return {status: "repair-required", stage: "S14", reason: "post-frontier-materialization-artifact-missing"};
        }
        const workOrderStore = syncS15WorkOrders({
          root: this.root,
          episode: job.episode,
          jobId: job.jobId,
          batchHash: postFrontierRecovery.batchHash,
          frontierPairs: postFrontierRecovery.pairs,
          queues: {semantic: [], assignmentConflict: []},
        });
        const owner = "autopilot-supervisor";
        const exactOrders = postFrontierRecovery.pairs.map(pair =>
          Object.values(workOrderStore.orders || {}).find(order =>
            order?.type === "MATERIALIZE_CANDIDATE" &&
            order?.inputs?.batchHash === postFrontierRecovery.batchHash &&
            order?.inputs?.beat === pair.name &&
            order?.inputs?.candidateId === pair.candidateId));
        if (exactOrders.some(order => !order || (!["ready", "claimed", "completed"].includes(order.status)) ||
            (order.status === "claimed" && order.claimedBy !== owner))) {
          this.persist(dir, job, {
            status: "repair-required",
            deferredWorker: null,
            failure: {classification: "engine-not-ready", stage: "S14", message: "post-frontier materialization work orders are not safely claimable", recordedAt: this.timestamp()},
            terminalRecoveryProgress: {failedStage: "post-frontier-materialization-work-orders"},
          });
          return {status: "repair-required", stage: "S14", reason: "post-frontier-materialization-work-order-boundary"};
        }
        for (const [index, order] of exactOrders.entries()) {
          const pair = postFrontierRecovery.pairs[index];
          const ready = materialization.readyPairs.find(row => row.name === pair.name && row.candidateId === pair.candidateId);
          if (order.status === "ready") claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner});
          if (order.status !== "completed") completeWorkOrder({
            root: this.root,
            episode: job.episode,
            jobId: job.jobId,
            id: order.id,
            owner,
            result: {status: "materialized", batchHash: postFrontierRecovery.batchHash, candidateId: pair.candidateId},
            evidence: [
              {path: ready.artifact, sha256: ready.artifactSha256},
              {path: "assets/history/_review/candidates.json", sha256: sha(candidatesFile)},
              {path: "assets/history/_review/frontier_expansion.json", sha256: sha(frontierFile)},
            ],
          });
        }
        atomicJson(markerPath, {
          schemaVersion: 1,
          mode: "frontier",
          episode: job.episode,
          batchHash: postFrontierRecovery.batchHash,
          names: postFrontierRecovery.names,
          requestedAt: this.timestamp(),
          reviewScope: "materialization-follow-up",
          hydrateLedger: false,
          restoration: "supervisor-reconciled-post-frontier-materialization",
        });
        const priorMaterialization = job.state?.materializationRecovery || {};
        this.persist(dir, job, {
          status: "claimed",
          failure: null,
          deferredWorker: null,
          lastProgressStage: "S14",
          materializationRecovery: {
            stage: "S14",
            batchHash: postFrontierRecovery.batchHash,
            pairs: postFrontierRecovery.pairs.length,
            requestSha256: postFrontierRecovery.requestSha256,
            attempts: Number(priorMaterialization.attempts || 0) + 1,
            maxAttempts: Number(priorMaterialization.maxAttempts || 1),
            sparseReviewFile: path.relative(this.root, markerPath).replaceAll("\\", "/"),
            reviewPending: true,
            completedAt: this.timestamp(),
            source: "supervisor-reconciled-post-frontier-materialization",
          },
          terminalRecoveryProgress: {
            completedStageIds: ["S14"],
            completedAt: this.timestamp(),
            postFrontierMaterialization: true,
          },
        });
        return {status: "progressed", stage: "S14", nextStage: "S15", postFrontierMaterialization: true, materializedPairs: postFrontierRecovery.pairs.length};
      }
      if (!dryRun && terminalRecoveryMeta?.reason && terminalRecovery?.reason === terminalRecoveryMeta.reason &&
          !recoveryProgressIsCurrent) {
        const completed = new Set(terminalRecoveryProgress.completedStageIds || []);
        for (const stageId of terminalRecoveryMeta.stageIds || []) {
          if (completed.has(stageId)) continue;
          const recoveryStage = map.stages?.find(candidate => candidate.id === stageId);
          if (!recoveryStage) {
            this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: before.id, message: `terminal recovery stage ${stageId} is missing from EXECUTION_MAP`, recordedAt: this.timestamp()}});
            return {status: "repair-required", reason: "terminal-review-quality-recovery-map-missing"};
          }
          const refreshed = this.executeWorkflow(recoveryStage, job, dir, policy);
          const deferred = refreshed?.status === "deferred-rate-limit" || refreshed?.providerDeferred === true || refreshed?.result?.status === 75 || refreshed?.classification === "provider-retryable";
          if (deferred) {
            const deferredAt = refreshed.nextEligibleAt || nextProviderEligibleAt(this.root, {explicitAt: refreshed.nextEligibleAt, provider: refreshed.provider, nowMs: this.now()});
            this.persist(dir, job, {status: "claimed", deferredWorker: {status: "deferred-rate-limit", nextEligibleAt: deferredAt || null, provider: refreshed.provider || null, reason: refreshed.reason || "provider rate limit during terminal review-quality recovery", recordedAt: this.timestamp()}, terminalRecoveryProgress: {...terminalRecoveryProgress, completedStageIds: [...completed], deferredStage: recoveryStage.id}, failure: null});
            return {status: "deferred-rate-limit", nextStage: recoveryStage.id, nextEligibleAt: deferredAt || null, provider: refreshed.provider || null};
          }
          if (!refreshed?.ok) {
            this.persist(dir, job, {status: statusForFailure(refreshed?.classification || "nonretryable"), deferredWorker: null, failure: {classification: refreshed?.classification || "nonretryable", stage: recoveryStage.id, message: refreshed?.error || "terminal review-quality recovery failed", recordedAt: this.timestamp()}, terminalRecoveryProgress: {...terminalRecoveryProgress, completedStageIds: [...completed], failedStage: recoveryStage.id}});
            return {status: statusForFailure(refreshed?.classification || "nonretryable"), stage: recoveryStage.id, reason: "terminal-review-quality-recovery-failed"};
          }
          completed.add(stageId);
          this.persist(dir, job, {status: "claimed", failure: null, deferredWorker: null, lastProgressStage: recoveryStage.id, terminalRecoveryProgress: {...terminalRecoveryProgress, completedStageIds: [...completed]}});
          if (!before.phaseSteps && typeof this.executor.refreshCursor === "function") {
            const cursorAfterRecovery = this.executor.refreshCursor({root: this.root, episode: job.episode, boundary: recoveryStage});
            if (!cursorAfterRecovery?.ok) {
              this.persist(dir, job, {status: "repair-required", failure: {classification: cursorAfterRecovery?.classification || "engine-not-ready", stage: recoveryStage.id, message: cursorAfterRecovery?.error || "cursor refresh failed after terminal review-quality recovery", recordedAt: this.timestamp()}});
              return {status: "repair-required", reason: "cursor-refresh-after-terminal-review-quality-recovery"};
            }
          }
        }
        this.persist(dir, job, {status: "claimed", failure: null, deferredWorker: null, lastProgressStage: terminalRecoveryMeta.stageIds?.at(-1) || job.state?.lastProgressStage, terminalRecoveryProgress: {...terminalRecoveryProgress, completedStageIds: [...completed], completedAt: this.timestamp()}});
        return {status: "progressed", nextStage: before.id, terminalReviewQualityRecovery: true};
      }
      // The cursor is a derived recovery projection, but it is the cross-agent resume pointer.
      // Synchronize it on both sides of every executable boundary so an interrupted live run
      // cannot continue advertising an unrelated episode's stage. The package route keeps this write
      // under the canonical stage-runner authority; injected test executors may omit the hook.
      if (!dryRun && refreshCursorBefore && !exactReviewContinuationRebound && typeof this.executor.refreshCursor === "function") {
        const cursorBefore = this.executor.refreshCursor({
          root: this.root,
          episode: job.episode,
          boundary: before,
        });
        if (!cursorBefore?.ok) {
          this.persist(dir, job, {
            status: "repair-required",
            failure: {
              classification: cursorBefore?.classification || "engine-not-ready",
              stage: before.id,
              message: cursorBefore?.error || "episode cursor refresh failed before boundary execution",
              recordedAt: this.timestamp(),
            },
          });
          return { status: "repair-required", reason: "cursor-refresh-before-boundary" };
        }
      }
      if (stopBefore && before.id === stopBefore)
        return { status: revisionAdoption.adopted ? "progressed" : "stopped", stage: before.id, reason: "stop-before", revisionAdoption: revisionAdoption.adopted ? revisionAdoption.record : null };
      // A prior startup/preflight failure can outlive the successful startup that followed it
      // (the live canary migration shape has startupComplete=true).  Post-startup failures always carry
      // their required stage, so clear only an explicitly startup-shaped, stage-less residue.
      const staleStartupFailure =
        job.state?.startupComplete === true &&
        job.state?.failure &&
        !job.state.failure.stage &&
        (job.state.startupFailure ||
          ["credential-blocked", "maintenance-required", "engine-not-ready"].includes(
            job.state.failure.classification,
          ));
      if (staleStartupFailure)
        this.persist(dir, job, { failure: null, startupFailure: null });
      if (dryRun) return { status: "planned", stage: before.id };
      const materializationMeta = before.persistentSupervisor?.materializationRecovery || null;
      const materializationRequestFile = materializationMeta?.requestFile
        ? path.join(this.root, String(materializationMeta.requestFile).replaceAll("EP###", job.episode))
        : null;
      const materializationRequestBeforeSha = materializationRequestFile && fs.existsSync(materializationRequestFile)
        ? (() => { try { return sha(materializationRequestFile); } catch { return null; } })()
        : null;
      // Compatibility projection for a materialization completed immediately before the
      // materialization-follow-up marker became part of the protected contract.  Reconstruct only
      // from the exact current request that the job says S14 completed; never infer names from a
      // gap count or reopen an older batch.  Once consumed, reviewPending=false makes this inert.
      if (!dryRun && before.id === "S15" && job.state?.materializationRecovery?.completedAt && job.state.materializationRecovery.reviewPending !== false) {
        const prior = job.state.materializationRecovery;
        const request = (() => { try { return materializationRequestFile ? readJson(materializationRequestFile) : null; } catch { return null; } })();
        const candidates = (() => { try { return readJson(path.join(this.root, "assets", "history", "_review", "candidates.json")); } catch { return null; } })();
        const classified = request && candidates ? classifyExpansionRequest({request, batchHash: candidates.batchHash, episode: job.episode}) : {state: EXPANSION_REQUEST_STATE.INVALID};
        const exactRequest = classified.state === EXPANSION_REQUEST_STATE.CURRENT &&
          prior.batchHash === candidates?.batchHash && prior.requestSha256 === materializationRequestBeforeSha &&
          Array.isArray(request?.pairs) && request.pairs.length === Number(prior.pairs || 0);
        if (exactRequest) {
          const markerPath = path.join(this.root, "assets", "history", "_review", "typed_frontier_review.json");
          const sparseNames = [...new Set(request.pairs.map(row => row?.name).filter(name => typeof name === "string" && name))].sort();
          const existing = (() => { try { return readJson(markerPath); } catch { return null; } })();
          const currentMarker = existing?.schemaVersion === 1 && existing.mode === "frontier" && existing.episode === job.episode &&
            existing.batchHash === candidates.batchHash && existing.reviewScope === "materialization-follow-up" &&
            JSON.stringify(existing.names || []) === JSON.stringify(sparseNames);
          if (!currentMarker) atomicJson(markerPath, {schemaVersion: 1, mode: "frontier", episode: job.episode, batchHash: candidates.batchHash, names: sparseNames, requestedAt: this.timestamp(), reviewScope: "materialization-follow-up", hydrateLedger: false, restoration: "exact completed materialization request"});
          if (prior.reviewPending !== true) this.persist(dir, job, {materializationRecovery: {...prior, sparseReviewFile: path.relative(this.root, markerPath).replaceAll("\\", "/"), reviewPending: true, restoredAt: this.timestamp()}});
        }
      }
      const qualityGapMeta = before.persistentSupervisor?.qualityGapRecovery || null;
      const qualityGapFile = qualityGapMeta?.gapFile
        ? path.join(this.root, String(qualityGapMeta.gapFile).replaceAll("EP###", job.episode))
        : null;
      const qualityGapBeforeSha = qualityGapFile && fs.existsSync(qualityGapFile)
        ? (() => { try { return sha(qualityGapFile); } catch { return null; } })()
        : null;
      // A mixed S15 result can retain genuine residuals while its reviewer transport frontier
      // is unavailable. Park the exact current-batch transport rows first; the residual
      // taxonomy remains durable in qualityGapRecovery and is reconsidered only after transport
      // succeeds. This bridge never authorizes S12/S13/S14.
      if (!dryRun && before.id === "S15" && terminalRecovery?.reason === "bounded S15 provider-coverage defer" &&
          terminalRecoveryProgress?.deferredAt == null) {
        const restored = restoreMediaReviewTransportFrontier(this.root, {
          episode: job.episode,
          deferredAt: terminalRecovery.failureRecordedAt || job.state?.qualityGapRecovery?.exhaustedAt || this.timestamp(),
          nowMs: this.now(),
        }) || mediaReviewDeferEvidence(this.root, {episode: job.episode, batchHash: job.state?.qualityGapRecovery?.batchHash || null});
        if (!restored) {
          const authority = readTerminalRepairAuthority(this.root, {gitHead: this.gitHead});
          const reconstructed = authority?.ok
            ? durableS15FrontierRecoveryEligibility({
                root: this.root,
                job,
                authorityCommit: authority.commit,
                nowMs: this.now(),
              })
            : {eligible: false, reason: "no machine-authorized committed frontier-recovery contract"};
          if (reconstructed?.eligible) {
            const recoveryPath = path.join(this.root, "assets", "history", "_review", "typed_review_gap_recovery.json");
            const frontierFile = path.join(this.root, "assets", "history", "_review", "frontier_expansion.json");
            const actionFile = path.join(this.root, "assets", "history", "_review", "action_window_recovery.json");
            const sparseReviewFile = path.join(this.root, "assets", "history", "_review", "typed_frontier_review.json");
            const priorRecovery = job.state?.terminalRecovery || null;
            const recoveryHistory = [...(job.state?.terminalRecoveryHistory || [])];
            if (priorRecovery && !recoveryHistory.some(row => row?.attemptedAt === priorRecovery.attemptedAt && row?.failureFingerprint === priorRecovery.failureFingerprint))
              recoveryHistory.push(priorRecovery);
            const typedQueues = reconstructed.queues;
            const requests = reconstructed.requests;
            atomicJson(recoveryPath, {
              schemaVersion: 1,
              episode: job.episode,
              batchHash: reconstructed.batchHash,
              gapSha256: reconstructed.gapSha256,
              source: "supervisor-reconstructed-current-batch-frontier",
              createdAt: this.timestamp(),
              sourceRunId: reconstructed.sourceRunId,
              queues: typedQueues,
              reconstruction: {
                authorityCommit: authority.commit,
                previousAuthorityCommit: priorRecovery?.authorityCommit || null,
                previousFailureFingerprint: reconstructed.previousFailureFingerprint,
                candidatesSha256: reconstructed.candidatesSha256,
                selectionsSha256: reconstructed.selectionsSha256,
                unresolvedNames: reconstructed.unresolvedNames,
                excludedProviderCoverageNames: reconstructed.excludedProviderCoverageNames,
                reason: "mixed S15 reviewer telemetry had usable transport but the prior provider-coverage projection had no transport frontier",
              },
            });
            atomicJson(frontierFile, {
              schemaVersion: 1,
              episode: job.episode,
              batchHash: reconstructed.batchHash,
              requestedBy: "supervisor durable S15 frontier reconstruction",
              requestedAt: this.timestamp(),
              pairs: [...requests.assignmentPairs, ...requests.semanticPairs],
              assignmentPairs: requests.assignmentPairs,
              semanticPairs: requests.semanticPairs,
            });
            atomicJson(actionFile, {
              schemaVersion: 1,
              episode: job.episode,
              batchHash: reconstructed.batchHash,
              requestedBy: "supervisor durable S15 frontier reconstruction",
              requestedAt: this.timestamp(),
              rows: requests.actionRows,
            });
            atomicJson(sparseReviewFile, {
              schemaVersion: 1,
              mode: "frontier",
              episode: job.episode,
              batchHash: reconstructed.batchHash,
              names: reconstructed.names,
              requestedAt: this.timestamp(),
              reviewScope: "typed-frontier",
              hydrateLedger: false,
              continuation: "durable-current-batch-review-frontier",
              sourceRunId: reconstructed.sourceRunId,
              excludedProviderCoverageNames: reconstructed.excludedProviderCoverageNames,
            });
            const nextRecovery = {
              ...priorRecovery,
              attemptedAt: this.timestamp(),
              reason: reconstructed.reason,
              authorityCommit: authority.commit,
              authorityPinnedAt: new Date(authority.pinnedAt).toISOString(),
              frontierReconstruction: {
                status: "materialized",
                batchHash: reconstructed.batchHash,
                names: reconstructed.names,
                excludedProviderCoverageNames: reconstructed.excludedProviderCoverageNames,
                recoveryFile: path.relative(this.root, recoveryPath).replaceAll("\\", "/"),
                frontierFile: path.relative(this.root, frontierFile).replaceAll("\\", "/"),
                reconstructedAt: this.timestamp(),
                sourceRunId: reconstructed.sourceRunId,
              },
            };
            this.persist(dir, job, {
              status: "claimed",
              failure: null,
              deferredWorker: null,
              terminalRecoveryHistory: recoveryHistory,
              terminalRecovery: nextRecovery,
              terminalRecoveryProgress: {
                failedStage: "S15",
                failedReason: "durable-review-frontier-reconstructed",
                reconstructedAt: this.timestamp(),
                reconstructedNames: reconstructed.names,
              },
              qualityGapRecovery: {
                ...(job.state?.qualityGapRecovery || {}),
                typedQueues,
                typedRecovery: {
                  status: "manifested",
                  manifest: path.relative(this.root, recoveryPath).replaceAll("\\", "/"),
                  frontierFile: path.relative(this.root, frontierFile).replaceAll("\\", "/"),
                  sparseReviewFile: path.relative(this.root, sparseReviewFile).replaceAll("\\", "/"),
                  assignmentPairs: requests.assignmentPairs.length,
                  semanticPairs: requests.semanticPairs.length,
                  actionRows: requests.actionRows.length,
                  recordedAt: this.timestamp(),
                },
                frontierReconstruction: {
                  status: "materialized",
                  authorityCommit: authority.commit,
                  previousAuthorityCommit: priorRecovery?.authorityCommit || null,
                  batchHash: reconstructed.batchHash,
                  names: reconstructed.names,
                  excludedProviderCoverageNames: reconstructed.excludedProviderCoverageNames,
                  candidatesSha256: reconstructed.candidatesSha256,
                  selectionsSha256: reconstructed.selectionsSha256,
                  sourceRunId: reconstructed.sourceRunId,
                  recordedAt: this.timestamp(),
                },
              },
            });
            return {status: "progressed", stage: "S15", nextStage: "S15", durableS15FrontierReconstructed: true, names: reconstructed.names, excludedProviderCoverageNames: reconstructed.excludedProviderCoverageNames};
          }
          this.persist(dir, job, {
            status: "repair-required",
            deferredWorker: null,
            failure: {
              classification: "blocked-recovery-evidence",
              stage: "S15",
              message: "provider-coverage defer has no reconstructable current-batch transport frontier",
              recordedAt: this.timestamp(),
            },
            terminalRecoveryProgress: {...terminalRecoveryProgress, failedStage: "S15", failedReason: "transport-frontier-missing"},
          });
          return {status: "repair-required", stage: "S15", reason: "provider-coverage-frontier-missing"};
        }
        const nextEligibleAt = nextProviderEligibleAt(this.root, {
          provider: null,
          nowMs: this.now(),
          providerlessAttempt: 1,
          providerlessBaseMs: 5 * 60_000,
          providerlessMaxMs: 30 * 60_000,
        });
        this.persist(dir, job, {
          status: "claimed",
          failure: null,
          deferredWorker: {
            status: "deferred-rate-limit",
            nextEligibleAt,
            provider: null,
            deferClass: restored.deferClass || "network-transport",
            reason: "provider coverage incomplete; sparse repair exhausted; waiting for review transport recovery",
            providerlessAttempts: 1,
            transportBatchHash: restored.batchHash || null,
            transportRetryNames: restored.retryNames || [],
            frontierSha256: restored.frontierSha256 || null,
            recordedAt: this.timestamp(),
          },
          terminalRecoveryProgress: {
            ...terminalRecoveryProgress,
            deferredAt: this.timestamp(),
            deferredStage: "S15",
            restoredTransportFrontier: true,
            transportRetryNames: restored.retryNames || [],
          },
          qualityGapRecovery: {
            ...(job.state?.qualityGapRecovery || {}),
            transportDeferred: {
              status: "deferred-review-provider",
              batchHash: restored.batchHash || job.state?.qualityGapRecovery?.batchHash || null,
              names: restored.retryNames || [],
              deferClass: restored.deferClass || "network-transport",
              recordedAt: this.timestamp(),
            },
          },
        });
        return {status: "deferred-rate-limit", nextStage: "S15", nextEligibleAt, deferClass: restored.deferClass || "network-transport", transportRetryNames: restored.retryNames || []};
      }
      // Re-open only the current provider/query tuples that failed to reach a conclusive
      // result.  This is the single-use coverage-repair bridge: it preserves every prior
      // candidate/verdict, runs the canonical S12-S14 chain against coverage_repair.json, and
      // leaves semantic/assignment recovery untouched.
      if (!dryRun && terminalRecovery?.reason === "bounded S15 sparse provider-coverage repair" && before.id === "S15" && terminalRecoveryProgress?.completedAt == null) {
        const coverage = qualityGapRecoveryEligibility({
          root: this.root,
          episode: job.episode,
          stage: before,
          beforeSha256: null,
          alreadyRecovered: job.state?.qualityGapRecovery || null,
        });
        const manifestRows = coverage?.coverageRecovery?.manifest || [];
        if (!coverage?.coverageIncomplete || !manifestRows.length) {
          this.persist(dir, job, {
            status: "failed-nonretryable",
            deferredWorker: null,
            failure: {
              classification: "review-resourcing-exhausted",
              stage: "S15",
              message: "sparse provider-coverage repair found no current incomplete attempts",
              recordedAt: this.timestamp(),
            },
          });
          return {status: "failed-nonretryable", stage: "S15", reason: "sparse-coverage-repair-not-current"};
        }
        const coverageRepairFile = path.join(this.root, "assets", "history", "_review", "coverage_repair.json");
        atomicJson(coverageRepairFile, {
          schemaVersion: 1,
          episode: job.episode,
          requestBatchHash: coverage.batchHash,
          coverageState: "incomplete",
          retryBudget: coverage.coverageRecovery.maxAttempts,
          attempt: coverage.coverageRecovery.attempts,
          createdAt: this.timestamp(),
          gaps: manifestRows,
        });
        const completed = new Set();
        for (const stageId of ["S12", "S13", "S14"]) {
          const recoveryStage = map.stages?.find(candidate => candidate.id === stageId);
          if (!recoveryStage) {
            this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: `sparse coverage repair stage ${stageId} is missing from EXECUTION_MAP`, recordedAt: this.timestamp()}});
            return {status: "repair-required", reason: "sparse-coverage-repair-map-missing"};
          }
          const repaired = this.executeWorkflow(recoveryStage, job, dir, policy);
          const deferred = repaired?.status === "deferred-rate-limit" || repaired?.providerDeferred === true || repaired?.result?.status === 75 || repaired?.classification === "provider-retryable";
          if (deferred) {
            const deferredAt = repaired.nextEligibleAt || nextProviderEligibleAt(this.root, {explicitAt: repaired.nextEligibleAt, provider: repaired.provider, nowMs: this.now()});
            this.persist(dir, job, {status: "claimed", deferredWorker: {status: "deferred-rate-limit", nextEligibleAt: deferredAt || null, provider: repaired.provider || null, reason: repaired.reason || "provider cooldown during sparse coverage repair", recordedAt: this.timestamp()}, failure: null, terminalRecoveryProgress: {completedStageIds: [...completed], deferredStage: stageId}});
            return {status: "deferred-rate-limit", stage: stageId, nextEligibleAt: deferredAt || null, provider: repaired.provider || null, reason: "sparse-coverage-repair-deferred"};
          }
          if (!repaired?.ok) {
            const classification = repaired?.classification || "nonretryable";
            this.persist(dir, job, {status: statusForFailure(classification), deferredWorker: null, failure: {classification, stage: stageId, message: repaired?.error || "sparse provider-coverage repair failed", recordedAt: this.timestamp()}, terminalRecoveryProgress: {completedStageIds: [...completed], failedStage: stageId}});
            return {status: statusForFailure(classification), stage: stageId, reason: "sparse-coverage-repair-failed"};
          }
          completed.add(stageId);
          if (!before.phaseSteps && typeof this.executor.refreshCursor === "function") {
            const refreshed = this.executor.refreshCursor({root: this.root, episode: job.episode, boundary: recoveryStage});
            if (!refreshed?.ok) {
              this.persist(dir, job, {status: "repair-required", failure: {classification: refreshed?.classification || "engine-not-ready", stage: stageId, message: refreshed?.error || "cursor refresh failed during sparse coverage repair", recordedAt: this.timestamp()}});
              return {status: "repair-required", reason: "sparse-coverage-repair-cursor-failed"};
            }
          }
        }
        let currentBatchHash = coverage.batchHash;
        try { currentBatchHash = readJson(path.join(this.root, "assets", "history", "_review", "candidates.json")).batchHash || currentBatchHash; } catch { /* verifier will fail closed if the producer omitted the batch */ }
        atomicJson(path.join(this.root, "assets", "history", "_review", "typed_frontier_review.json"), {
          schemaVersion: 1,
          mode: "frontier",
          episode: job.episode,
          batchHash: currentBatchHash,
          names: manifestRows.map(row => row.name).sort(),
          requestedAt: this.timestamp(),
          coverageRepair: true,
        });
        try { fs.rmSync(coverageRepairFile, {force: true}); } catch { /* stale marker is harmless after the bound has moved */ }
        this.persist(dir, job, {
          status: "claimed",
          deferredWorker: null,
          failure: null,
          lastProgressStage: "S14",
          terminalRecoveryProgress: {completedStageIds: [...completed], completedAt: this.timestamp(), coverageRepair: true, repairedNames: manifestRows.map(row => row.name).sort()},
          qualityGapRecovery: {
            ...(job.state?.qualityGapRecovery || {}),
            coverageRecovery: {...(coverage.coverageRecovery || {}), completedAt: this.timestamp(), repairedNames: manifestRows.map(row => row.name).sort()},
          },
        });
        return {status: "progressed", stage: "S14", nextStage: "S15", sparseCoverageRepair: true, repairedNames: manifestRows.map(row => row.name).sort()};
      }
      // Complete only the current targeted refresh's missing artifact materialization. This
      // follow-up consumes the already-published fresh frontier and never searches or replays it.
      if (!dryRun && terminalRecovery?.reason === "bounded S15 targeted source-refresh artifact follow-up" && before.id === "S15" && terminalRecoveryProgress?.completedAt == null) {
        const followupFailure = targetedSourceRefreshFollowupFailure({job});
        const followup = targetedSourceRefreshFollowupEligibility({root: this.root, job, failure: followupFailure});
        if (!followup) {
          this.persist(dir, job, {status: "failed-nonretryable", deferredWorker: null, failure: {classification: "review-resourcing-exhausted", stage: "S15", message: "targeted source-refresh artifact follow-up is no longer current", batchHash: followupFailure?.batchHash || null, recordedAt: this.timestamp()}});
          return {status: "failed-nonretryable", stage: "S15", reason: "targeted-source-refresh-followup-not-current"};
        }
        const candidatesFile = path.join(this.root, "assets/history/_review/candidates.json");
        const candidates = (() => { try { return readJson(candidatesFile); } catch { return null; } })();
         const candidateArtifactPath = candidate => candidate?.mediaType === "video" ? candidate.localStrip : candidate?.mediaType === "audio" ? candidate.localWaveform : candidate?.localPreview;
         const candidatesById = new Map();
         for (const candidate of Object.values(candidates?.items || {}).flatMap(record => record?.candidates || [])) {
           if (!candidate?.id || !candidatesById.has(candidate.id) || (!candidateArtifactPath(candidatesById.get(candidate.id)) && candidateArtifactPath(candidate))) candidatesById.set(candidate.id, candidate);
         }
        const freshByName = {};
        for (const pair of followup.pairs) {
          const candidate = candidatesById.get(pair.candidateId);
          if (!candidate) continue;
          (freshByName[pair.name] ||= []).push(candidate);
        }
        const shortlistFile = path.join(this.root, "assets/history/_review/shortlist.json");
        const currentShortlist = (() => { try { return readJson(shortlistFile); } catch { return null; } })();
        const mergedShortlist = mergeTargetedSourceRefreshShortlist({shortlist: currentShortlist, episode: job.episode, batchHash: followup.batchHash, freshByName});
        if (!mergedShortlist || Object.values(freshByName).flat().length !== followup.pairs.length) {
          this.persist(dir, job, {status: "repair-required", deferredWorker: null, failure: {classification: "engine-not-ready", stage: "S14", message: "targeted source-refresh artifact follow-up cannot reconstruct its fresh shortlist", recordedAt: this.timestamp()}, terminalRecoveryProgress: {failedStage: "targeted-source-refresh-artifacts"}});
          return {status: "repair-required", stage: "S14", reason: "targeted-source-refresh-followup-shortlist-invalid"};
        }
        atomicJson(shortlistFile, mergedShortlist);
        const materialized = this.executeWorkflow({
          id: "S14-targeted-source-refresh-artifacts-follow-up",
          persistentSupervisor: {workflow: [
            {id: "targeted-source-refresh-preflight-follow-up", kind: "provider-preflight", packageScript: "media:preflight:s14-refresh", args: []},
            {id: "targeted-source-refresh-artifacts-follow-up", kind: "media-review-artifacts", packageScript: "history:strips", args: []},
          ]},
        }, job, dir, policy);
        const deferred = materialized?.status === "deferred-rate-limit" || materialized?.providerDeferred === true || materialized?.result?.status === 75;
        if (deferred || !materialized?.ok) {
          const classification = deferred ? "provider-retryable" : (materialized?.classification || "nonretryable");
          const deferredAt = deferred ? (materialized.nextEligibleAt || nextProviderEligibleAt(this.root, {explicitAt: materialized.nextEligibleAt, provider: materialized.provider, nowMs: this.now()})) : null;
          this.persist(dir, job, {status: deferred ? "claimed" : statusForFailure(classification), deferredWorker: deferred ? {status: "deferred-rate-limit", nextEligibleAt: deferredAt || null, provider: materialized.provider || null, reason: materialized.reason || "provider cooldown during targeted source-refresh artifact follow-up", recordedAt: this.timestamp()} : null, failure: deferred ? null : {classification, stage: "S14", message: materialized?.error || "targeted source-refresh artifact follow-up failed", batchHash: followup.batchHash, recordedAt: this.timestamp()}, terminalRecoveryProgress: {failedStage: "targeted-source-refresh-artifacts"}});
          return {status: deferred ? "deferred-rate-limit" : statusForFailure(classification), stage: "S14", reason: "targeted-source-refresh-followup-artifacts-failed", nextEligibleAt: deferredAt || null};
        }
         const owner = "autopilot-supervisor";
         const materializationOrders = Object.values(loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId}).orders || {})
           .filter(candidate => ["ready", "claimed"].includes(candidate.status) && (!candidate.claimedBy || candidate.claimedBy === owner) && candidate.type === "MATERIALIZE_CANDIDATE" && candidate.inputs?.batchHash === followup.batchHash && candidatesById.has(candidate.inputs?.candidateId));
         for (const order of materializationOrders) {
           if (order.status === "ready") claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner});
           const candidate = candidatesById.get(order.inputs.candidateId);
           const artifact = candidateArtifactPath(candidate);
           if (!artifact || !fs.existsSync(path.resolve(this.root, artifact))) {
             if (candidate?.reviewSkipped) {
               failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, classification: "materialization-rejected", message: `history:strips rejected ${candidate.id}: ${candidate.reviewSkipped}`});
               continue;
             }
             this.persist(dir, job, {status: "repair-required", deferredWorker: null, failure: {classification: "engine-not-ready", stage: "S14", message: `targeted source-refresh artifact is missing for ${candidate?.id || order.inputs.candidateId}`, recordedAt: this.timestamp()}, terminalRecoveryProgress: {failedStage: "targeted-source-refresh-artifacts"}});
             return {status: "repair-required", stage: "S14", reason: "targeted-source-refresh-followup-artifact-missing"};
           }
           completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, result: {status: "materialized", batchHash: followup.batchHash, candidateId: order.inputs.candidateId}, evidence: [artifact, "assets/history/_review/shortlist.json", "assets/history/_review/candidates.json"]});
         }
        this.persist(dir, job, {status: "claimed", deferredWorker: null, failure: null, lastProgressStage: "S14", terminalRecoveryProgress: {completedStageIds: ["S12", "S13", "S14"], completedAt: this.timestamp(), targetedSourceRefresh: true, sourceNames: followup.names, freshNames: followup.names}});
        if (!before.phaseSteps && typeof this.executor.refreshCursor === "function") {
          const cursorAfterRecovery = this.executor.refreshCursor({root: this.root, episode: job.episode, boundary: before});
          if (!cursorAfterRecovery?.ok) {
            this.persist(dir, job, {status: "repair-required", failure: {classification: cursorAfterRecovery?.classification || "engine-not-ready", stage: "S14", message: cursorAfterRecovery?.error || "cursor refresh after targeted source-refresh artifact follow-up failed", recordedAt: this.timestamp()}});
            return {status: "repair-required", reason: "targeted-source-refresh-followup-cursor-failed"};
          }
        }
        return {status: "progressed", stage: "S14", nextStage: "S15", targetedSourceRefreshFollowup: true, freshCandidateCount: followup.pairs.length, freshNames: followup.names};
      }
      // Replenish only the six current-batch source gaps proven insufficient by the prior
      // candidate pool. This is a one-shot production-recovery contract, not a second generic
      // S15 widening cycle: accepted candidates/evidence remain in the batch, source orders are
      // durable, and the next review marker names only candidates introduced by this refresh.
      const targetedSourceReplenishmentRecovery = terminalRecovery?.reason === "bounded S15 targeted source replenishment";
      const targetedSourceReplenishmentContinuationRecovery = terminalRecovery?.reason === "bounded S15 targeted source replenishment continuation";
      const boundedSourceReplenishmentRecovery = targetedSourceReplenishmentRecovery || targetedSourceReplenishmentContinuationRecovery;
      const currentRepairFailure = reconstructTargetedSourceReplenishmentFailure({job, root: this.root}) || job.state?.failure || job.failure || [...(job.state?.failureHistory || [])].reverse().find(entry => entry?.recordedAt === terminalRecovery?.failureRecordedAt) || null;
      // A failed work-order claim can replace the active receipt after the exact S15
      // continuation was selected. Preserve the immutable typed review boundary for this
      // named recovery reason so a restart cannot fall through into generic S12-S14 replay.
      const priorTypedReviewFailure = terminalRecovery?.reason === "bounded S15 targeted source review continuation"
        ? [...(job.state?.failureHistory || [])].reverse().find(entry =>
            entry?.stage === "S15" &&
            entry?.classification === "review-resourcing-exhausted" &&
            entry?.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
            (!currentRepairFailure?.batchHash || !entry.batchHash || entry.batchHash === currentRepairFailure.batchHash))
        : null;
      const repairFailure = priorTypedReviewFailure || currentRepairFailure;
      const exactReviewContinuation = targetedSourceReviewContinuationEligibility({root: this.root, job, failure: repairFailure});
      if (!dryRun && (terminalRecovery?.reason === "bounded S15 targeted source refresh" || boundedSourceReplenishmentRecovery) && !exactReviewContinuation && before.id === "S15" && terminalRecoveryProgress?.completedAt == null) {
        const scope = targetedSourceReplenishmentRecovery
          ? targetedSourceReplenishmentEligibility({root: this.root, job, failure: repairFailure})
          : targetedSourceReplenishmentContinuationRecovery
            ? targetedSourceReplenishmentContinuationEligibility({root: this.root, job, failure: repairFailure})
          : targetedSourceRefreshEligibility({root: this.root, job, failure: repairFailure});
        const candidatesFile = path.join(this.root, "assets/history/_review/candidates.json");
        const sourceManifest = path.join(this.root, "assets/history/_review", targetedSourceReplenishmentRecovery ? "targeted_source_replenishment.json" : targetedSourceReplenishmentContinuationRecovery ? "targeted_source_replenishment_continuation.json" : "targeted_source_refresh.json");
        const recoveryFile = targetedSourceReplenishmentContinuationRecovery ? TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE : undefined;
        const sourceLabel = targetedSourceReplenishmentRecovery ? "targeted source replenishment" : targetedSourceReplenishmentContinuationRecovery ? "targeted source replenishment continuation" : "targeted source refresh";
        const sourceTag = targetedSourceReplenishmentRecovery ? "targeted-source-replenishment" : targetedSourceReplenishmentContinuationRecovery ? "targeted-source-replenishment-continuation" : "targeted-source-refresh";
        const observedCandidates = (() => { try { return readJson(candidatesFile); } catch { return null; } })();
        const existingManifest = (() => { try { return readJson(sourceManifest); } catch { return null; } })();
        // A crash or supervisor handoff can leave the exact continuation receipt in
        // source-acquisition while S12 has already published its new candidate batch.
        // Reconcile that one immutable receipt instead of treating the newer batch as
        // an unrelated scope. The prior ids in the receipt are the proof boundary; no
        // other candidate or source request can enter this recovery.
        const interruptedContinuationAcquisition = (() => {
          const recovery = targetedSourceReplenishmentContinuationRecovery
            ? readTargetedSourceReplenishmentRecovery(this.root, recoveryFile)
            : null;
          if (!targetedSourceReplenishmentContinuationRecovery || !scope || !existingManifest || !observedCandidates ||
              !["source-acquisition", "artifact-materialization"].includes(recovery?.currentPhase) ||
              existingManifest.schemaVersion !== 1 || existingManifest.episode !== job.episode ||
              existingManifest.requestBatchHash !== scope.batchHash || existingManifest.scopeFingerprint !== scope.fingerprint ||
              existingManifest.refreshState !== "pending" || JSON.stringify(existingManifest.rows) !== JSON.stringify(scope.rows) ||
              observedCandidates.episode !== job.episode || observedCandidates.batchHash === scope.batchHash) return false;
          const generatedAt = Date.parse(observedCandidates.generatedAt || 0);
          const claimedAt = Date.parse(recovery.claimedAt || 0);
          if (!Number.isFinite(generatedAt) || !Number.isFinite(claimedAt) || generatedAt < claimedAt) return false;
          return scope.names.every(name => {
            const priorIds = new Set(scope.rows.filter(row => row.name === name).flatMap(row => row.priorCandidateIds || []));
            const providers = new Set(scope.rows.filter(row => row.name === name).map(row => row.provider));
            return (observedCandidates.items?.[name]?.candidates || []).some(candidate =>
              candidate?.id && !priorIds.has(candidate.id) && providers.has(candidate.provider));
          });
        })();
        const candidatesBefore = interruptedContinuationAcquisition
          ? {
              episode: job.episode,
              batchHash: scope.batchHash,
              items: Object.fromEntries(scope.names.map(name => {
                const priorIds = new Set(scope.rows.filter(row => row.name === name).flatMap(row => row.priorCandidateIds || []));
                const observed = observedCandidates.items?.[name] || {};
                return [name, {...observed, candidates: (observed.candidates || []).filter(candidate => priorIds.has(candidate?.id))}];
              })),
            }
          : observedCandidates;
        if (!scope || !candidatesBefore?.batchHash || candidatesBefore.batchHash !== scope.batchHash || candidatesBefore.episode !== job.episode) {
          this.persist(dir, job, {
            status: "failed-nonretryable",
            deferredWorker: null,
            failure: {
              classification: "review-resourcing-exhausted",
              stage: "S15",
              message: `bounded ${sourceLabel} is no longer current`,
              batchHash: candidatesBefore?.batchHash || repairFailure?.batchHash || null,
              recordedAt: this.timestamp(),
            },
          });
          return {status: "failed-nonretryable", stage: "S15", reason: `${sourceTag}-not-current`};
        }
        if (boundedSourceReplenishmentRecovery && existingManifest &&
            (existingManifest.requestBatchHash !== scope.batchHash || existingManifest.scopeFingerprint !== scope.fingerprint)) {
          const archiveDir = path.join(this.root, "assets/history/_review/targeted_source_replenishment_history");
          const archiveKey = String(existingManifest.scopeFingerprint || sha(sourceManifest));
          const archiveFile = path.join(archiveDir, `${archiveKey}.json`);
          if (!fs.existsSync(archiveFile)) {
            fs.mkdirSync(archiveDir, {recursive: true});
            fs.copyFileSync(sourceManifest, archiveFile);
          }
        }
        const manifest = interruptedContinuationAcquisition
          ? {...existingManifest, refreshState: "completed", completedAt: existingManifest.completedAt || this.timestamp(), resultingBatchHash: observedCandidates.batchHash}
          : existingManifest?.schemaVersion === 1 && existingManifest.episode === job.episode &&
          existingManifest.requestBatchHash === scope.batchHash && existingManifest.scopeFingerprint === scope.fingerprint &&
          existingManifest.attempt === 1 && existingManifest.maxAttempts === 1 &&
          ["pending", "completed"].includes(existingManifest.refreshState) && Array.isArray(existingManifest.rows) &&
          JSON.stringify(existingManifest.rows) === JSON.stringify(scope.rows)
          ? existingManifest
          : {
              schemaVersion: 1,
              episode: job.episode,
              requestBatchHash: scope.batchHash,
              scopeFingerprint: scope.fingerprint,
              refreshState: "pending",
              attempt: 1,
              maxAttempts: 1,
               source: `supervisor-issued-bounded-${sourceTag}`,
              createdAt: this.timestamp(),
              names: scope.names,
              rows: scope.rows,
            };
        if (interruptedContinuationAcquisition || manifest.refreshState !== "completed") atomicJson(sourceManifest, manifest);
        const sourceOrders = syncS15WorkOrders({
          root: this.root,
          episode: job.episode,
          jobId: job.jobId,
          batchHash: scope.batchHash,
          frontierPairs: [],
          queues: {semantic: [], assignmentConflict: []},
          sourceRefreshRows: manifest.rows,
        });
        if (boundedSourceReplenishmentRecovery && scope.recoveryId) {
          const sourceWorkOrderIds = Object.values(sourceOrders.orders || {})
            .filter(order => order.type === "ACQUIRE_SOURCE_CANDIDATES" && order.inputs?.batchHash === scope.batchHash)
            .map(order => order.id)
            .sort();
          const currentRecovery = readTargetedSourceReplenishmentRecovery(this.root, recoveryFile);
          if (!currentRecovery || currentRecovery.recoveryId !== scope.recoveryId) {
            this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: "targeted source replenishment recovery identity changed before acquisition", recordedAt: this.timestamp()}});
            return {status: "repair-required", stage: "S15", reason: "targeted-source-replenishment-recovery-identity-changed"};
          }
          updateTargetedSourceReplenishmentRecovery({root: this.root, recoveryId: scope.recoveryId, recoveryFile, patch: {
            currentPhase: "source-acquisition",
            sourceWorkOrderIds,
            completedWork: {...(currentRecovery.completedWork || {}), sourceQueries: [...(currentRecovery.completedWork?.sourceQueries || [])]},
          }});
        }
        const completed = new Set(terminalRecoveryProgress.completedStageIds || []);
        // If the manifest was durably marked completed before a process interruption, its
        // producer stages are already consumed. Do not let a restart turn that receipt into a
        // second S12-S14 execution with the manifest intentionally inert.
        if (manifest.refreshState === "completed") for (const stageId of ["S12", "S13", "S14"]) completed.add(stageId);
        for (const stageId of ["S12", "S13", "S14"]) {
          if (completed.has(stageId)) continue;
          const recoveryStage = map.stages?.find(candidate => candidate.id === stageId);
          if (!recoveryStage) {
            this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: `targeted source refresh stage ${stageId} is missing from EXECUTION_MAP`, recordedAt: this.timestamp()}});
             return {status: "repair-required", reason: `${sourceTag}-map-missing`};
          }
          const refreshed = this.executeWorkflow(recoveryStage, job, dir, policy);
          const deferred = refreshed?.status === "deferred-rate-limit" || refreshed?.providerDeferred === true || refreshed?.result?.status === 75 || refreshed?.classification === "provider-retryable";
          if (deferred) {
            const deferredAt = refreshed.nextEligibleAt || nextProviderEligibleAt(this.root, {explicitAt: refreshed.nextEligibleAt, provider: refreshed.provider, nowMs: this.now()});
            this.persist(dir, job, {
              status: "claimed",
               deferredWorker: {status: "deferred-rate-limit", nextEligibleAt: deferredAt || null, provider: refreshed.provider || null, reason: refreshed.reason || `provider cooldown during ${sourceLabel}`, recordedAt: this.timestamp()},
              failure: null,
              terminalRecoveryProgress: {completedStageIds: [...completed], deferredStage: stageId},
            });
             return {status: "deferred-rate-limit", stage: stageId, nextEligibleAt: deferredAt || null, provider: refreshed.provider || null, reason: `${sourceTag}-deferred`};
          }
          if (!refreshed?.ok) {
            const classification = refreshed?.classification || "nonretryable";
            this.persist(dir, job, {status: statusForFailure(classification), deferredWorker: null, failure: {classification, stage: stageId, message: refreshed?.error || "bounded targeted source refresh failed", recordedAt: this.timestamp()}, terminalRecoveryProgress: {completedStageIds: [...completed], failedStage: stageId}});
             return {status: statusForFailure(classification), stage: stageId, reason: `${sourceTag}-failed`};
          }
          completed.add(stageId);
          if (boundedSourceReplenishmentRecovery && scope.recoveryId) {
            const currentRecovery = readTargetedSourceReplenishmentRecovery(this.root, recoveryFile);
            if (currentRecovery) updateTargetedSourceReplenishmentRecovery({root: this.root, recoveryId: scope.recoveryId, recoveryFile, patch: {
              currentPhase: stageId === "S14" ? "artifact-materialization" : "source-acquisition",
              completedWork: {...(currentRecovery.completedWork || {}), producerStages: [...completed].sort()},
            }});
          }
          this.persist(dir, job, {status: "claimed", failure: null, deferredWorker: null, lastProgressStage: stageId, terminalRecoveryProgress: {completedStageIds: [...completed]}});
          if (!before.phaseSteps && typeof this.executor.refreshCursor === "function") {
            const cursorAfterRecovery = this.executor.refreshCursor({root: this.root, episode: job.episode, boundary: recoveryStage});
            if (!cursorAfterRecovery?.ok) {
               this.persist(dir, job, {status: "repair-required", failure: {classification: cursorAfterRecovery?.classification || "engine-not-ready", stage: stageId, message: cursorAfterRecovery?.error || `cursor refresh failed after ${sourceLabel}`, recordedAt: this.timestamp()}});
               return {status: "repair-required", reason: `${sourceTag}-cursor-failed`};
            }
          }
        }
        const candidatesAfter = (() => { try { return readJson(candidatesFile); } catch { return null; } })();
        if (!candidatesAfter?.batchHash || candidatesAfter.episode !== job.episode) {
          this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S12", message: "targeted source refresh did not produce a current candidate batch", recordedAt: this.timestamp()}});
           return {status: "repair-required", reason: `${sourceTag}-batch-missing`};
        }
        const canonicalCandidateIdentity = candidate => String(candidate?.downloadUrl || candidate?.recordUrl || candidate?.id || "").trim();
        const freshByName = new Map();
        for (const name of scope.names) {
          const beforeRecord = candidatesBefore.items?.[name] || {};
          const priorIds = new Set((beforeRecord.candidates || []).map(candidate => candidate?.id).filter(Boolean));
          const priorIdentities = new Set((beforeRecord.candidates || []).map(canonicalCandidateIdentity).filter(Boolean));
          const providerIds = new Set(manifest.rows.filter(row => row.name === name).map(row => row.provider));
          const fresh = (candidatesAfter.items?.[name]?.candidates || []).filter(candidate => {
            const identity = canonicalCandidateIdentity(candidate);
            return candidate?.id && !priorIds.has(candidate.id) && (!identity || !priorIdentities.has(identity)) && providerIds.has(candidate.provider);
          }).slice(0, 5);
          if (fresh.length) freshByName.set(name, fresh);
        }
        const freshPairs = [...freshByName.entries()].flatMap(([name, candidates]) => candidates.map(candidate => ({name, candidateId: candidate.id, reason: sourceTag})));
        const freshNames = [...freshByName.keys()].sort();
        if (boundedSourceReplenishmentRecovery && scope.recoveryId) {
          const currentRecovery = readTargetedSourceReplenishmentRecovery(this.root, recoveryFile);
          if (currentRecovery) updateTargetedSourceReplenishmentRecovery({root: this.root, recoveryId: scope.recoveryId, recoveryFile, patch: {
            currentPhase: "artifact-materialization",
            newlyAcquiredCandidateIds: freshPairs.map(pair => pair.candidateId).sort(),
            completedWork: {...(currentRecovery.completedWork || {}), candidatePersistence: freshPairs.map(pair => ({gapId: pair.name, candidateId: pair.candidateId}))},
          }});
        }
        const sourceCompletion = {
          ...manifest,
          refreshState: "completed",
          completedAt: this.timestamp(),
          resultingBatchHash: candidatesAfter.batchHash,
          freshNames,
          freshCandidateCount: freshPairs.length,
        };
        atomicJson(sourceManifest, sourceCompletion);
        if (freshNames.length) {
          const shortlistFile = path.join(this.root, "assets/history/_review/shortlist.json");
          const currentShortlist = (() => { try { return readJson(shortlistFile); } catch { return null; } })();
          const mergedShortlist = mergeTargetedSourceRefreshShortlist({
            shortlist: currentShortlist,
            episode: job.episode,
            batchHash: candidatesAfter.batchHash,
            freshByName: Object.fromEntries(freshByName),
          });
          if (!mergedShortlist) {
            this.persist(dir, job, {
              status: "repair-required",
              deferredWorker: null,
              failure: {
                classification: "engine-not-ready",
                stage: "S14",
                message: `${sourceLabel} cannot extend a foreign or malformed current shortlist`,
                recordedAt: this.timestamp(),
              },
              terminalRecoveryProgress: {completedStageIds: [...completed], failedStage: `${sourceTag}-shortlist`},
            });
            return {status: "repair-required", stage: "S14", reason: `${sourceTag}-shortlist-invalid`};
          }
          atomicJson(shortlistFile, mergedShortlist);
          const refreshedPreflight = this.executeWorkflow({
            id: `S14-${sourceTag}-preflight`,
            persistentSupervisor: {
              workflow: [{
                id: `${sourceTag}-preflight`,
                kind: "provider-preflight",
                packageScript: "media:preflight:s14-refresh",
                args: [],
              }],
            },
          }, job, dir, policy);
          const preflightDeferred = refreshedPreflight?.status === "deferred-rate-limit" ||
            refreshedPreflight?.providerDeferred === true || refreshedPreflight?.result?.status === 75 ||
            refreshedPreflight?.classification === "provider-retryable";
          if (preflightDeferred || !refreshedPreflight?.ok) {
            const classification = preflightDeferred ? "provider-retryable" : (refreshedPreflight?.classification || "nonretryable");
            const deferredAt = preflightDeferred
              ? (refreshedPreflight.nextEligibleAt || nextProviderEligibleAt(this.root, {explicitAt: refreshedPreflight.nextEligibleAt, provider: refreshedPreflight.provider, nowMs: this.now()}))
              : null;
            this.persist(dir, job, {
              status: preflightDeferred ? "claimed" : statusForFailure(classification),
              deferredWorker: preflightDeferred ? {status: "deferred-rate-limit", nextEligibleAt: deferredAt || null, provider: refreshedPreflight.provider || null, reason: refreshedPreflight.reason || `provider preflight before ${sourceLabel} artifact materialization`, recordedAt: this.timestamp()} : null,
              failure: preflightDeferred ? null : {classification, stage: "S14", message: refreshedPreflight?.error || `${sourceLabel} artifact preflight failed`, recordedAt: this.timestamp()},
              terminalRecoveryProgress: {completedStageIds: [...completed], failedStage: `${sourceTag}-preflight`},
            });
            return {status: preflightDeferred ? "deferred-rate-limit" : statusForFailure(classification), stage: "S14", reason: `${sourceTag}-preflight-failed`, nextEligibleAt: deferredAt || null};
          }
          const materialized = this.executeWorkflow({
            id: `S14-${sourceTag}-artifacts`,
            persistentSupervisor: {
              workflow: [{
                id: `${sourceTag}-artifacts`,
                kind: "media-review-artifacts",
                packageScript: "history:strips",
                args: [],
              }],
            },
          }, job, dir, policy);
          const deferred = materialized?.status === "deferred-rate-limit" || materialized?.providerDeferred === true || materialized?.result?.status === 75;
          if (deferred || !materialized?.ok) {
            const classification = deferred ? "provider-retryable" : (materialized?.classification || "nonretryable");
            const deferredAt = deferred ? (materialized.nextEligibleAt || nextProviderEligibleAt(this.root, {explicitAt: materialized.nextEligibleAt, provider: materialized.provider, nowMs: this.now()})) : null;
            this.persist(dir, job, {
              status: deferred ? "claimed" : statusForFailure(classification),
              deferredWorker: deferred ? {status: "deferred-rate-limit", nextEligibleAt: deferredAt || null, provider: materialized.provider || null, reason: materialized.reason || `provider cooldown during ${sourceLabel} artifact materialization`, recordedAt: this.timestamp()} : null,
              failure: deferred ? null : {classification, stage: "S14", message: materialized?.error || `${sourceLabel} artifact materialization failed`, recordedAt: this.timestamp()},
              terminalRecoveryProgress: {completedStageIds: [...completed], failedStage: `${sourceTag}-artifacts`},
            });
            return {status: deferred ? "deferred-rate-limit" : statusForFailure(classification), stage: "S14", reason: `${sourceTag}-artifacts-failed`, nextEligibleAt: deferredAt || null};
          }
        }
        const sourceOrderOwner = "autopilot-supervisor";
        const sourceOrderIds = new Set(manifest.rows.map(row => `${row.name}\u0000${row.provider}\u0000${row.queryHash}`));
        for (const order of readyWorkOrders({root: this.root, episode: job.episode, jobId: job.jobId}).filter(candidate => candidate.type === "ACQUIRE_SOURCE_CANDIDATES" && candidate.inputs?.batchHash === scope.batchHash && sourceOrderIds.has(`${candidate.inputs?.beat}\u0000${candidate.inputs?.provider}\u0000${candidate.inputs?.queryHash}`))) {
          claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner: sourceOrderOwner});
          completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner: sourceOrderOwner, result: {status: "materialized", requestBatchHash: scope.batchHash, resultingBatchHash: candidatesAfter.batchHash}, evidence: [path.relative(this.root, sourceManifest).replaceAll("\\", "/"), "assets/history/_review/candidates.json"]});
        }
        const frontierFile = path.join(this.root, "assets/history/_review/frontier_expansion.json");
        atomicJson(frontierFile, {schemaVersion: 1, episode: job.episode, batchHash: candidatesAfter.batchHash, requestedBy: `supervisor bounded ${sourceLabel}`, requestedAt: this.timestamp(), pairs: freshPairs, assignmentPairs: [], semanticPairs: freshPairs});
        const sparseReviewFile = path.join(this.root, "assets/history/_review/typed_frontier_review.json");
        if (freshNames.length) atomicJson(sparseReviewFile, {schemaVersion: 1, mode: "frontier", episode: job.episode, batchHash: candidatesAfter.batchHash, names: freshNames, requestedAt: this.timestamp(), reviewScope: sourceTag, hydrateLedger: false, source: `bounded-${sourceTag}`});
        const freshWorkOrderStore = syncS15WorkOrders({root: this.root, episode: job.episode, jobId: job.jobId, batchHash: candidatesAfter.batchHash, frontierPairs: freshPairs, queues: {semantic: [], assignmentConflict: []}});
        const nextTyped = {
          ...(job.state?.qualityGapRecovery?.typedRecovery || {}),
          status: freshNames.length ? "frontier-materialized" : (boundedSourceReplenishmentRecovery ? (targetedSourceReplenishmentContinuationRecovery ? "source-replenishment-continuation-exhausted" : "source-replenishment-exhausted") : "source-refresh-exhausted"),
          ...(targetedSourceReplenishmentRecovery ? {
            sourceReplenishmentAttempts: Number(job.state?.qualityGapRecovery?.typedRecovery?.sourceReplenishmentAttempts || 0) + 1,
            sourceReplenishmentFingerprint: scope.fingerprint,
            sourceReplenishmentNames: scope.names,
          } : targetedSourceReplenishmentContinuationRecovery ? {
            sourceReplenishmentContinuationAttempts: Number(job.state?.qualityGapRecovery?.typedRecovery?.sourceReplenishmentContinuationAttempts || 0) + 1,
            sourceReplenishmentContinuationFingerprint: scope.fingerprint,
            sourceReplenishmentContinuationNames: scope.names,
          } : {
            sourceRefreshAttempts: Number(job.state?.qualityGapRecovery?.typedRecovery?.sourceRefreshAttempts || 0) + 1,
            sourceRefreshFingerprint: scope.fingerprint,
            sourceRefreshNames: scope.names,
          }),
          freshNames,
          freshCandidateCount: freshPairs.length,
          sourceRefreshFile: path.relative(this.root, sourceManifest).replaceAll("\\", "/"),
          sparseReviewFile: freshNames.length ? path.relative(this.root, sparseReviewFile).replaceAll("\\", "/") : null,
          workOrderFile: path.relative(this.root, jobWorkOrderFile(this.root, job.jobId)).replaceAll("\\", "/"),
          workOrderCount: Object.keys(freshWorkOrderStore.orders || {}).length,
          completedAt: this.timestamp(),
        };
        if (!freshNames.length) {
          const failureRecord = {
            classification: "review-resourcing-exhausted",
            stage: "S15",
            message: `bounded ${sourceLabel} produced no new canonical candidates`,
            batchHash: candidatesAfter.batchHash,
            gapFile: repairFailure?.gapFile || "assets/history/_review/shortlist_gaps.json",
            recordedAt: this.timestamp(),
          };
          const recoveryKey = targetedSourceReplenishmentRecovery ? "targetedSourceReplenishment" : targetedSourceReplenishmentContinuationRecovery ? "targetedSourceReplenishmentContinuation" : "targetedSourceRefresh";
          const recoveryState = {status: "completed-no-new-candidates", requestBatchHash: scope.batchHash, resultingBatchHash: candidatesAfter.batchHash, names: scope.names, completedAt: this.timestamp(), recoveryContract: scope.recoveryContract || null, requiresTransmissionAuthorization: scope.requiresTransmissionAuthorization !== false};
          if (boundedSourceReplenishmentRecovery && scope.recoveryId) {
            updateTargetedSourceReplenishmentRecovery({root: this.root, recoveryId: scope.recoveryId, recoveryFile, patch: {currentPhase: "failed", terminalResult: {status: "completed-no-new-candidates", resultingBatchHash: candidatesAfter.batchHash, completedAt: recoveryState.completedAt}}});
          }
          this.persist(dir, job, {status: "failed-nonretryable", deferredWorker: null, failure: failureRecord, lastProgressStage: "S14", terminalRecoveryProgress: {completedStageIds: [...completed], completedAt: this.timestamp(), [recoveryKey]: true, sourceNames: scope.names}, qualityGapRecovery: {...(job.state?.qualityGapRecovery || {}), batchHash: candidatesAfter.batchHash, typedRecovery: nextTyped, [recoveryKey]: recoveryState}});
          const cursorAfterFailure = this.refreshCursorAfterTerminalFailure({dir, job, boundary: before, reason: `${sourceLabel} produced no new candidates`});
          if (!cursorAfterFailure.ok) return {status: "failed-nonretryable", stage: before.id, reason: cursorAfterFailure.reason, primaryReason: `${sourceTag}-no-new-candidates`};
          return {status: "failed-nonretryable", stage: "S15", reason: `${sourceTag}-no-new-candidates`, sourceNames: scope.names};
        }
        const recoveryKey = targetedSourceReplenishmentRecovery ? "targetedSourceReplenishment" : targetedSourceReplenishmentContinuationRecovery ? "targetedSourceReplenishmentContinuation" : "targetedSourceRefresh";
        const recoveryState = {status: "completed", requestBatchHash: scope.batchHash, resultingBatchHash: candidatesAfter.batchHash, names: scope.names, freshNames, freshCandidateCount: freshPairs.length, completedAt: this.timestamp(), recoveryContract: scope.recoveryContract || null, requiresTransmissionAuthorization: scope.requiresTransmissionAuthorization !== false};
        if (boundedSourceReplenishmentRecovery && scope.recoveryId) {
          updateTargetedSourceReplenishmentRecovery({root: this.root, recoveryId: scope.recoveryId, recoveryFile, patch: {currentPhase: "completed", terminalResult: {status: "completed", resultingBatchHash: candidatesAfter.batchHash, freshNames, freshCandidateCount: freshPairs.length, completedAt: recoveryState.completedAt}, completedWork: {sourceQueries: scope.rows.map(row => ({gapId: row.name, provider: row.provider, queryHash: row.queryHash})), candidatePersistence: freshPairs.map(pair => ({gapId: pair.name, candidateId: pair.candidateId})), artifactMaterialization: [...completed].sort()}}});
        }
        this.persist(dir, job, {status: "claimed", deferredWorker: null, failure: null, lastProgressStage: "S14", terminalRecoveryProgress: {completedStageIds: [...completed], completedAt: this.timestamp(), [recoveryKey]: true, sourceNames: scope.names, freshNames}, qualityGapRecovery: {...(job.state?.qualityGapRecovery || {}), batchHash: candidatesAfter.batchHash, typedRecovery: nextTyped, [recoveryKey]: recoveryState}});
        return {status: "progressed", stage: "S14", nextStage: "S15", [recoveryKey]: true, sourceNames: scope.names, freshNames, freshCandidateCount: freshPairs.length, candidateBatchHash: candidatesAfter.batchHash};
      }
      // One named physical-action residual may require a genuinely new source after the local
      // current-batch pool is exhausted. Issue at most one exact provider/query manifest, run the
      // canonical S12->S13->S14 chain, and return to an action-only S15 frontier. This route is
      // deliberately distinct from coverage repair: it never reopens other beats or relabels a
      // complete provider search as incomplete coverage.
      if (!dryRun && terminalRecovery?.reason === "bounded S15 action-source repair" && before.id === "S15" && terminalRecoveryProgress?.completedAt == null) {
        const repairFailure = job.state?.failure || job.failure || [...(job.state?.failureHistory || [])].reverse().find(entry => entry?.recordedAt === terminalRecovery.failureRecordedAt) || null;
        const scope = actionSourceRepairEligibility({root: this.root, job, failure: repairFailure});
        const candidatesFile = path.join(this.root, "assets/history/_review/candidates.json");
        const sourceManifest = path.join(this.root, "assets/history/_review/action_source_repair.json");
        if (!scope) {
          this.persist(dir, job, {status: "failed-nonretryable", deferredWorker: null, failure: {classification: "review-resourcing-exhausted", stage: "S15", message: "bounded action-source repair is no longer current", recordedAt: this.timestamp()}});
          return {status: "failed-nonretryable", stage: "S15", reason: "action-source-repair-not-current"};
        }
        const candidatesBefore = (() => { try { return readJson(candidatesFile); } catch { return null; } })();
        const registry = (() => { try { return readJson(path.join(this.root, "build/config/provider_registry.json")); } catch { return null; } })();
        const providerIds = [...new Set(scope.names.flatMap(name => {
          const record = candidatesBefore?.items?.[name];
          const expected = Array.isArray(record?.expectedProviders) ? record.expectedProviders : [];
          const allowed = ["pexels", "pixabay", "youtube"];
          return allowed.filter(id => expected.includes(id) && registry?.providers?.some(provider => provider.id === id && provider.enabled !== false && (provider.capabilities || []).includes("video")));
        }))].slice(0, 2);
        if (!providerIds.length || !candidatesBefore?.batchHash) {
          this.persist(dir, job, {status: "failed-nonretryable", deferredWorker: null, failure: {classification: "review-resourcing-exhausted", stage: "S15", message: "no approved video provider is available for bounded action-source repair", recordedAt: this.timestamp()}});
          return {status: "failed-nonretryable", stage: "S15", reason: "action-source-provider-unavailable"};
        }
        const query = "hands hold and squeeze soft sandwich bread close up video";
        const rows = scope.names.flatMap(name => providerIds.map(provider => ({
          name,
          provider,
          query,
          queryPass: 2,
          queryRole: "visible-action",
          queryHash: crypto.createHash("sha256").update(JSON.stringify({provider, query, queryRole: "visible-action"})).digest("hex"),
          priorCandidateIds: (candidatesBefore.items?.[name]?.candidates || []).map(candidate => candidate?.id).filter(Boolean),
        })));
        atomicJson(sourceManifest, {
          schemaVersion: 1,
          episode: job.episode,
          requestBatchHash: candidatesBefore.batchHash,
          repairState: "pending",
          attempt: 1,
          maxAttempts: 1,
          source: "supervisor-issued-bounded-action-source-repair",
          createdAt: this.timestamp(),
          rows,
        });
        const completed = new Set();
        for (const stageId of ["S12", "S13"]) {
          const recoveryStage = map.stages?.find(candidate => candidate.id === stageId);
          if (!recoveryStage) {
            this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: `action-source repair stage ${stageId} is missing from EXECUTION_MAP`, recordedAt: this.timestamp()}});
            return {status: "repair-required", reason: "action-source-repair-map-missing"};
          }
          const repaired = this.executeWorkflow(recoveryStage, job, dir, policy);
          const deferred = repaired?.status === "deferred-rate-limit" || repaired?.providerDeferred === true || repaired?.result?.status === 75 || repaired?.classification === "provider-retryable";
          if (deferred) {
            const deferredAt = repaired.nextEligibleAt || nextProviderEligibleAt(this.root, {explicitAt: repaired.nextEligibleAt, provider: repaired.provider, nowMs: this.now()});
            this.persist(dir, job, {status: "claimed", deferredWorker: {status: "deferred-rate-limit", nextEligibleAt: deferredAt || null, provider: repaired.provider || null, reason: repaired.reason || "provider cooldown during action-source repair", recordedAt: this.timestamp()}, failure: null, terminalRecoveryProgress: {completedStageIds: [...completed], deferredStage: stageId}});
            return {status: "deferred-rate-limit", stage: stageId, nextEligibleAt: deferredAt || null, provider: repaired.provider || null, reason: "action-source-repair-deferred"};
          }
          if (!repaired?.ok) {
            const classification = repaired?.classification || "nonretryable";
            this.persist(dir, job, {status: statusForFailure(classification), deferredWorker: null, failure: {classification, stage: stageId, message: repaired?.error || "bounded action-source repair failed", recordedAt: this.timestamp()}, terminalRecoveryProgress: {completedStageIds: [...completed], failedStage: stageId}});
            return {status: statusForFailure(classification), stage: stageId, reason: "action-source-repair-failed"};
          }
          completed.add(stageId);
        }
        const candidatesAfter = (() => { try { return readJson(candidatesFile); } catch { return null; } })();
        if (!candidatesAfter?.batchHash || candidatesAfter.episode !== job.episode) {
          this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S12", message: "action-source repair did not produce a current candidate batch", recordedAt: this.timestamp()}});
          return {status: "repair-required", reason: "action-source-repair-batch-missing"};
        }
        const actionRows = scope.names.map(name => {
          const prior = new Set(rows.filter(row => row.name === name).flatMap(row => row.priorCandidateIds || []));
          const candidates = candidatesAfter.items?.[name]?.candidates || [];
          const fresh = candidates.filter(candidate => !prior.has(candidate?.id) && providerIds.includes(candidate?.provider)).map(candidate => candidate.id).filter(Boolean).slice(0, 4);
          return {name, candidateIds: fresh};
        });
        atomicJson(path.join(this.root, "assets/history/_review/action_window_recovery.json"), {schemaVersion: 1, episode: job.episode, batchHash: candidatesAfter.batchHash, requestedBy: "supervisor bounded action-source repair", requestedAt: this.timestamp(), rows: actionRows});
        atomicJson(path.join(this.root, "assets/history/_review/frontier_expansion.json"), {schemaVersion: 1, episode: job.episode, batchHash: candidatesAfter.batchHash, requestedBy: "supervisor bounded action-source repair", requestedAt: this.timestamp(), pairs: [], assignmentPairs: [], semanticPairs: []});
        const recoveryStage = map.stages?.find(candidate => candidate.id === "S14");
        if (!recoveryStage) {
          this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: "action-source repair stage S14 is missing from EXECUTION_MAP", recordedAt: this.timestamp()}});
          return {status: "repair-required", reason: "action-source-repair-map-missing"};
        }
        const materialized = this.executeWorkflow(recoveryStage, job, dir, policy);
        const materializationDeferred = materialized?.status === "deferred-rate-limit" || materialized?.providerDeferred === true || materialized?.result?.status === 75 || materialized?.classification === "provider-retryable";
        if (materializationDeferred) {
          const deferredAt = materialized.nextEligibleAt || nextProviderEligibleAt(this.root, {explicitAt: materialized.nextEligibleAt, provider: materialized.provider, nowMs: this.now()});
          this.persist(dir, job, {status: "claimed", deferredWorker: {status: "deferred-rate-limit", nextEligibleAt: deferredAt || null, provider: materialized.provider || null, reason: materialized.reason || "provider cooldown during action-source materialization", recordedAt: this.timestamp()}, failure: null, terminalRecoveryProgress: {completedStageIds: [...completed], deferredStage: "S14"}});
          return {status: "deferred-rate-limit", stage: "S14", nextEligibleAt: deferredAt || null, provider: materialized.provider || null, reason: "action-source-materialization-deferred"};
        }
        if (!materialized?.ok) {
          const classification = materialized?.classification || "nonretryable";
          this.persist(dir, job, {status: statusForFailure(classification), deferredWorker: null, failure: {classification, stage: "S14", message: materialized?.error || "bounded action-source materialization failed", recordedAt: this.timestamp()}, terminalRecoveryProgress: {completedStageIds: [...completed], failedStage: "S14"}});
          return {status: statusForFailure(classification), stage: "S14", reason: "action-source-materialization-failed"};
        }
        completed.add("S14");
        const markerPath = path.join(this.root, "assets/history/_review/typed_frontier_review.json");
        atomicJson(markerPath, {schemaVersion: 1, mode: "frontier", episode: job.episode, batchHash: candidatesAfter.batchHash, names: scope.names, requestedAt: this.timestamp(), reviewScope: "action-only", hydrateLedger: false, source: "bounded-action-source-repair"});
        try { fs.rmSync(sourceManifest, {force: true}); } catch { /* stale manifest is hash-inert after the new batch */ }
        this.persist(dir, job, {
          status: "claimed",
          deferredWorker: null,
          failure: null,
          lastProgressStage: "S14",
          terminalRecoveryProgress: {completedStageIds: [...completed, "S14"], completedAt: this.timestamp(), actionSourceRepair: true, actionNames: scope.names},
          qualityGapRecovery: {
            ...(job.state?.qualityGapRecovery || {}),
            batchHash: candidatesAfter.batchHash,
            typedRecovery: {
              ...(job.state?.qualityGapRecovery?.typedRecovery || {}),
              status: "frontier-materialized",
              actionSourceRepairAttempts: Number(job.state?.qualityGapRecovery?.typedRecovery?.actionSourceRepairAttempts || 0) + 1,
              actionRows: actionRows.length,
              sparseReviewFile: path.relative(this.root, markerPath).replaceAll("\\", "/"),
              completedAt: this.timestamp(),
            },
          },
        });
        return {status: "progressed", stage: "S14", nextStage: "S15", actionSourceRepair: true, actionNames: scope.names, candidateBatchHash: candidatesAfter.batchHash};
      }
      // A terminal-recovery claim for the fully exhausted S15 boundary may consume only the
      // image-backed illustrative subset.  Run the map-declared terminal producer directly so
      // this one-shot repair never re-enters S13/S14 or invokes a broad S15 review replay.
      if (!dryRun && terminalRecovery?.reason === "bounded S15 selective terminal residual recovery" && terminalRecoveryProgress?.completedAt == null && before.id === "S15" && job.state?.qualityGapRecovery?.terminalMissRecovery?.status !== "completed") {
        const selectiveQuality = qualityGapRecoveryEligibility({
          root: this.root,
          episode: job.episode,
          stage: before,
          beforeSha256: null,
          alreadyRecovered: job.state?.qualityGapRecovery || null,
        });
        const candidateRows = (() => {
          try { return readJson(path.join(this.root, "assets/history/_review/candidates.json"))?.items || {}; }
          catch { return {}; }
        })();
        const terminalPlanRows = (() => {
          try { return Object.fromEntries((readJson(path.join(this.root, "build", "media_plan.json"))?.items || []).map((item) => [item.name, item])); }
          catch { return {}; }
        })();
        const terminalGapRows = (selectiveQuality?.gaps || []).map(gap => terminalGapResolutionRow({
          gap,
          record: {...(candidateRows[gap.name] || {}), ...(terminalPlanRows[gap.name] || {}), name: gap.name},
        })).filter(Boolean);
        const preservedGapNames = (selectiveQuality?.gaps || []).filter(gap => !terminalGapRows.some(candidate => candidate.name === gap.name)).map(gap => gap.name).sort();
        if (!selectiveQuality?.exhausted || !terminalGapRows.length || !before.persistentSupervisor?.terminalMissRecovery) {
          this.persist(dir, job, {
            status: "failed-nonretryable",
            deferredWorker: null,
            failure: {
              classification: "review-resourcing-exhausted",
              stage: "S15",
              message: "selective terminal residual proof found no eligible illustrative image gaps",
              batchHash: selectiveQuality?.batchHash || job.state?.qualityGapRecovery?.batchHash || null,
              recordedAt: this.timestamp(),
            },
          });
          return {status: "failed-nonretryable", stage: "S15", reason: "selective-terminal-no-eligible-gaps"};
        }
        return this.runTerminalReviewQualityRecovery({
          dir,
          job,
          before,
          qualityRecovery: selectiveQuality,
          terminalMeta: before.persistentSupervisor.terminalMissRecovery,
          terminalGapRows,
          preservedGapNames,
        });
      }
      // A canonical plan can be restored after a bounded terminal conversion while the
      // candidate sheet still carries the conversion's documented-miss outcome.  Rebind only
      // the affected current-batch records before any S15 review work.  This is deliberately
      // map-declared and one-shot: it changes no provider/query evidence and preserves the
      // existing verdict graph, so a generic S12 replay is neither needed nor permitted.
      const outcomeRebindMeta = before.persistentSupervisor?.outcomeRebind || null;
      if (!dryRun && before.id === "S15" && outcomeRebindMeta?.kind === "candidate-outcome-rebind" &&
          !job.state?.qualityGapRecovery?.outcomeRebind?.newBatchHash) {
        const rebind = reconcileCandidateOutcomeBinding({
          root: this.root,
          episode: job.episode,
          jobDir: dir,
          maxRecords: outcomeRebindMeta.maxRecords,
          now: () => this.timestamp(),
        });
        if (!rebind.ok) {
          this.persist(dir, job, {
            status: "repair-required",
            failure: {
              classification: "engine-not-ready",
              stage: "S15",
              message: rebind.error || "candidate outcome rebind was not safe to apply",
              recordedAt: this.timestamp(),
            },
          });
          return {status: "repair-required", reason: "candidate-outcome-rebind-invalid", error: rebind.error};
        }
        if (rebind.changed || rebind.alreadyApplied) {
          const nextGapSha = qualityGapFile && fs.existsSync(qualityGapFile)
            ? (() => { try { return sha(qualityGapFile); } catch { return qualityGapBeforeSha; } })()
            : qualityGapBeforeSha;
          this.persist(dir, job, {
            status: "claimed",
            failure: null,
            deferredWorker: null,
            lastProgressStage: "S15",
            qualityGapRecovery: {
              ...(job.state?.qualityGapRecovery || {}),
              batchHash: rebind.newBatchHash,
              gapSha256: nextGapSha,
              outcomeRebind: {
                status: "applied",
                oldBatchHash: rebind.oldBatchHash || null,
                newBatchHash: rebind.newBatchHash,
                names: rebind.names || [],
                providerQueries: 0,
                poolsReused: rebind.poolsReused || (rebind.names || []).length,
                receiptFile: path.relative(this.root, rebind.receiptFile || path.join(this.root, "assets/history/_review/candidate_outcome_rebind.json")).replaceAll("\\", "/"),
                appliedAt: this.timestamp(),
              },
              typedRecovery: {
                ...(job.state?.qualityGapRecovery?.typedRecovery || {}),
                status: "outcome-rebound",
                recordedAt: this.timestamp(),
              },
            },
          });
          return {status: "progressed", stage: "S15", nextStage: "S15", candidateOutcomeRebind: true, names: rebind.names || [], providerQueries: 0};
        }
      }
      // A targeted source refresh with zero new canonical IDs can advance the immutable
      // candidate batch while leaving shortlist_gaps.json bound to the request batch. Repair
      // that exact projection before rebuilding the typed manifest; never pass the stale hash
      // into a new terminal failure or use the repair as provider/recovery authority.
      if (!dryRun && before.id === "S15" && terminalRecovery?.reason === "bounded S15 source-refresh gap projection repair" &&
          !job.state?.qualityGapRecovery?.sourceRefreshGapProjection?.status) {
        const projection = reconcileSourceRefreshGapProjection({root: this.root, job, failure: job.state?.failure, now: () => this.timestamp()});
        if (!projection.ok) {
          this.persist(dir, job, {status: "repair-required", deferredWorker: null, failure: {classification: "engine-not-ready", stage: "S15", message: projection.error || "source-refresh gap projection repair was not safe to apply", recordedAt: this.timestamp()}});
          return {status: "repair-required", stage: "S15", reason: "source-refresh-gap-projection-invalid", error: projection.error};
        }
        const gapSha = (() => { try { return sha(projection.gapFile); } catch { return null; } })();
        this.persist(dir, job, {
          status: "claimed",
          failure: null,
          deferredWorker: null,
          lastProgressStage: "S14",
          qualityGapRecovery: {
            ...(job.state?.qualityGapRecovery || {}),
            batchHash: projection.newBatchHash,
            gapSha256: gapSha,
            sourceRefreshGapProjection: {
              status: "applied",
              oldBatchHash: projection.oldBatchHash,
              newBatchHash: projection.newBatchHash,
              receiptFile: path.relative(this.root, projection.receiptFile).replaceAll("\\", "/"),
              providerQueries: 0,
              freshCandidateCount: 0,
              gapCount: projection.gapCount,
              names: projection.names,
              appliedAt: this.timestamp(),
            },
          },
        });
      }
      // A corrective authority that only reclassifies an already-attempted mixed
      // terminal bridge must not replay S15. Preserve the typed gap evidence and
      // surface the aggregate boundary directly; each child queue can then be
      // reopened by its own bounded recovery contract.
      let typedRecoveryState = job.state?.qualityGapRecovery?.typedRecovery || null;
      const sourceRefreshLedgerManifestNeedsRebuild = !dryRun && ["bounded S15 targeted source-refresh ledger-miss continuation", "bounded S15 source-refresh ledger hydration reconciliation"].includes(terminalRecovery?.reason) && typedRecoveryState?.status === "manifested" && (() => {
        try {
          const currentCandidates = readJson(path.join(this.root, "assets/history/_review/candidates.json"));
          const currentManifest = readJson(path.join(this.root, "assets/history/_review/typed_review_gap_recovery.json"));
          return currentManifest?.batchHash !== currentCandidates?.batchHash;
        } catch { return true; }
      })();
      if (!dryRun && before.id === "S15" && isGenericTypedManifestRecoveryReason(terminalRecovery?.reason) && qualityGapMeta && qualityGapFile && (sourceRefreshLedgerManifestNeedsRebuild || !["manifested", "frontier-materialized"].includes(typedRecoveryState?.status))) {
        const currentGap = (() => { try { return readJson(qualityGapFile); } catch { return null; } })();
        const candidateSheet = (() => { try { return readJson(path.join(this.root, "assets/history/_review/candidates.json")); } catch { return null; } })();
        const candidateItems = candidateSheet?.items || {};
        const taxonomy = summarizeReviewGapTaxonomy(currentGap?.gaps || [], candidateItems);
        const typedQueues = buildTypedReviewGapQueues(currentGap?.gaps || [], candidateItems);
        const sourceRefreshLedgerContinuation = ["bounded S15 targeted source-refresh ledger-miss continuation", "bounded S15 source-refresh ledger hydration reconciliation"].includes(terminalRecovery?.reason) &&
          candidateSheet?.batchHash === job.state?.qualityGapRecovery?.targetedSourceRefresh?.resultingBatchHash;
        const batchHash = sourceRefreshLedgerContinuation ? candidateSheet.batchHash : (currentGap?.batchHash || job.state?.qualityGapRecovery?.batchHash || null);
        const recoveryFile = path.join(this.root, "assets", "history", "_review", "typed_review_gap_recovery.json");
        atomicJson(recoveryFile, {
          schemaVersion: 1,
          episode: job.episode,
          batchHash,
          gapSha256: (() => { try { return sha(qualityGapFile); } catch { return null; } })(),
          source: "supervisor-issued-typed-review-boundary",
          createdAt: this.timestamp(),
          queues: typedQueues,
        });
        this.persist(dir, job, {
          status: "failed-nonretryable",
          deferredWorker: null,
          // The continuation compiler minted a fresh token after this frontier pass.  The
          // previous activation marker belongs to the consumed token and must not survive into
          // the next supervisor turn: leaving activatedAt set makes the reviewer skip exact
          // marker materialization and reuse a stale targeted-source scope.
          terminalRecoveryProgress: null,
          failure: {
            classification: "review-resourcing-exhausted",
            stage: "S15",
            message: "typed review-gap queues require bounded residual recovery; generic S15 replay and mixed terminal conversion withheld",
            batchHash,
            gapFile: path.relative(this.root, qualityGapFile).replaceAll("\\", "/"),
            recoveryFile: path.relative(this.root, recoveryFile).replaceAll("\\", "/"),
            gapTaxonomy: taxonomy,
            recordedAt: this.timestamp(),
          },
          qualityGapRecovery: {
            ...(job.state?.qualityGapRecovery || {}),
            gapTaxonomy: taxonomy,
            typedQueues,
            typedRecovery: {status: "manifested", manifest: path.relative(this.root, recoveryFile).replaceAll("\\", "/"), repairAttempts: Number(typedRecoveryState?.repairAttempts || 0) + (typedRecoveryState?.status === "exhausted" && terminalRecovery?.reason === "bounded S15 typed frontier activation" ? 1 : 0), frontierOnlyAttempts: Number(typedRecoveryState?.frontierOnlyAttempts || 0) + (typedRecoveryState?.status === "exhausted" && terminalRecovery?.reason === "bounded S15 frontier-only activation" ? 1 : 0), ledgerHydrationAttempts: Number(typedRecoveryState?.ledgerHydrationAttempts || 0) + (typedRecoveryState?.status === "exhausted" && terminalRecovery?.reason === "bounded S15 ledger-hydration frontier activation" ? 1 : 0), ledgerMissReviewAttempts: Number(typedRecoveryState?.ledgerMissReviewAttempts || 0) + (typedRecoveryState?.status === "exhausted" && terminalRecovery?.reason === "bounded S15 targeted ledger-miss review" ? 1 : 0), ledgerMissScopeCorrectionAttempts: Number(typedRecoveryState?.ledgerMissScopeCorrectionAttempts || 0) + (typedRecoveryState?.status === "exhausted" && terminalRecovery?.reason === "bounded S15 targeted ledger-miss scope correction" ? 1 : 0), checkpointRebuildAttempts: Number(typedRecoveryState?.checkpointRebuildAttempts || 0) + (typedRecoveryState?.status === "exhausted" && terminalRecovery?.reason === "bounded S15 checkpoint-rebuild recovery" ? 1 : 0), checkpointMarkerAttempts: Number(typedRecoveryState?.checkpointMarkerAttempts || 0) + (typedRecoveryState?.status === "exhausted" && terminalRecovery?.reason === "bounded S15 checkpoint-marker correction" ? 1 : 0), checkpointMarkerReplayAttempts: Number(typedRecoveryState?.checkpointMarkerReplayAttempts || 0) + (typedRecoveryState?.status === "exhausted" && terminalRecovery?.reason === "bounded S15 checkpoint-marker replay" ? 1 : 0), actionWindowAttempts: Number(typedRecoveryState?.actionWindowAttempts || 0) + (typedRecoveryState?.status === "exhausted" && ["bounded S15 action-window frontier activation", "bounded S15 action-intent correction", "bounded S15 interrupted action-window recovery"].includes(terminalRecovery?.reason) ? 1 : 0), actionWindowNoProviderAttempts: Number(typedRecoveryState?.actionWindowNoProviderAttempts || 0) + (typedRecoveryState?.status === "exhausted" && terminalRecovery?.reason === "bounded S15 action-window no-provider retry" ? 1 : 0), staleActionCheckpointAttempts: Number(typedRecoveryState?.staleActionCheckpointAttempts || 0) + (typedRecoveryState?.status === "exhausted" && terminalRecovery?.reason === "bounded S15 action-window cache-bypass retry" ? 1 : 0), actionWindowPoolMaterializationAttempts: Number(typedRecoveryState?.actionWindowPoolMaterializationAttempts || 0) + (typedRecoveryState?.status === "exhausted" && terminalRecovery?.reason === "bounded S15 action-window existing-pool materialization" ? 1 : 0), assignmentActionAttempts: Number(typedRecoveryState?.assignmentActionAttempts || 0) + (typedRecoveryState?.status === "exhausted" && ["bounded S15 assignment/action residual recovery", "bounded S15 distinct assignment continuation"].includes(terminalRecovery?.reason) ? 1 : 0), actionSourceRepairAttempts: Number(typedRecoveryState?.actionSourceRepairAttempts || 0), recordedAt: this.timestamp()},
            recoveryFile: path.relative(this.root, recoveryFile).replaceAll("\\", "/"),
            aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED",
            terminalMissRecovery: null,
          },
        });
      // Continue within this same terminal-recovery claim.  The authority was already
      // consumed when the terminal failure was claimed; requiring a second re-pin just to
      // consume the manifest would turn a bounded recovery into an approval loop.
      typedRecoveryState = job.state?.qualityGapRecovery?.typedRecovery || {status: "manifested"};
      }
      // A reviewer can be interrupted after flushing valid current-batch verdict rows but before
      // it reaches its deterministic assignment phase.  If the preceding S12-S14 coverage repair
      // is complete, reconstruct only the unjudged current allocations as a one-shot typed frontier.
      // Without this bridge, the absence of a marker falls through to ordinary adaptive widening.
      if (!dryRun && before.id === "S15" && !typedRecoveryState && !job.state?.materializationRecovery?.reviewPending) {
        const interruptedReconciliation = (() => {
          try {
            const candidates = readJson(path.join(this.root, "assets/history/_review/candidates.json"));
            const selections = readJson(path.join(this.root, "assets/history/_review/selections.json"));
            const journal = readJson(path.join(this.root, "build/stage_journal.json"));
            return interruptedReviewReconciliationEligibility({episode: job.episode, jobState: job.state, candidates, selections, journal});
          } catch { return null; }
        })();
        const markerPath = path.join(this.root, "assets/history/_review/typed_frontier_review.json");
        if (interruptedReconciliation && !fs.existsSync(markerPath)) {
          atomicJson(markerPath, {
            schemaVersion: 1,
            mode: "frontier",
            episode: job.episode,
            batchHash: interruptedReconciliation.batchHash,
            names: interruptedReconciliation.names,
            requestedAt: this.timestamp(),
            reviewScope: interruptedReconciliation.reviewScope,
            hydrateLedger: false,
            continuation: interruptedReconciliation.continuation,
            sourceRunId: interruptedReconciliation.sourceRunId,
          });
          const typed = {
            status: "frontier-materialized",
            reconciliationOnly: true,
            batchHash: interruptedReconciliation.batchHash,
            names: interruptedReconciliation.names,
            sparseReviewFile: path.relative(this.root, markerPath).replaceAll("\\", "/"),
            sourceRunId: interruptedReconciliation.sourceRunId,
            completedAt: this.timestamp(),
          };
          this.persist(dir, job, {
            status: "claimed",
            failure: null,
            deferredWorker: null,
            qualityGapRecovery: {
              ...(job.state?.qualityGapRecovery || {}),
              reconciliation: {status: "scope-violation-interrupted", batchHash: interruptedReconciliation.batchHash, names: interruptedReconciliation.names, sourceRunId: interruptedReconciliation.sourceRunId, recordedAt: this.timestamp()},
              typedRecovery: typed,
            },
          });
          typedRecoveryState = typed;
        }
      }
      // Migrate the marker written by an older revision of this bridge before invoking the
      // reviewer. The continuation identity is exact, so this cannot broaden an unrelated
      // typed frontier or revive a historical marker.
      if (!dryRun && before.id === "S15") {
        const markerPath = path.join(this.root, "assets/history/_review/typed_frontier_review.json");
        try {
          const marker = readJson(markerPath), currentCandidates = readJson(path.join(this.root, "assets/history/_review/candidates.json"));
          const exactInterruptedMarker = marker?.schemaVersion === 1 && marker.mode === "frontier" && marker.episode === job.episode && job.state?.lastProgressStage === "S14" && typeof currentCandidates?.batchHash === "string" && marker.batchHash === currentCandidates.batchHash && Array.isArray(marker.names) && marker.names.length > 0 && marker.continuation === "interrupted-current-batch-reconciliation";
          if (exactInterruptedMarker && marker.reviewScope !== "reconciliation-only")
            atomicJson(markerPath, {...marker, reviewScope: "reconciliation-only", migratedAt: this.timestamp(), migration: "freeze interrupted current-batch scope"});
          if (exactInterruptedMarker) typedRecoveryState = typedRecoveryState || {status: "frontier-materialized", reconciliationOnly: true, batchHash: marker.batchHash, names: marker.names, sparseReviewFile: path.relative(this.root, markerPath).replaceAll("\\", "/"), sourceRunId: marker.sourceRunId || null};
        } catch { /* malformed marker remains fail-closed in the reviewer */ }
      }
      const storedCounters = job.state?.counters?.[before.id] || null,
        retryIdentity = before.retryIdentity || null,
        inputChangeRetryPending = job.state?.inputChangeRetryPending?.stage === before.id &&
          job.state?.inputChangeRetryPending?.at === job.state?.inputChangeRetry?.at &&
          job.state?.inputChangeRetryPending?.to === job.state?.inputChangeRetry?.to,
        priorProviderDefer = job.state?.failure?.classification === "provider-retryable" && job.state?.deferredWorker?.status === "deferred-rate-limit",
        counters = retryIdentity && storedCounters?.retryIdentity !== retryIdentity
          ? { retries: 0, noProgress: 0, retryIdentity }
          : priorProviderDefer
            ? { ...(storedCounters || {}), retries: 0, ...(retryIdentity ? { retryIdentity } : {}) }
            : storedCounters || { retries: 0, noProgress: 0 };
      if (counters.retries >= policy.retryLimit && !inputChangeRetryPending)
        return { status: "blocked-infrastructure", reason: "retry-limit" };
      // A typed S15 boundary gets one sparse residual-frontier materialization pass before invoking
      // S15 again. Existing verdicts are reused; at most one candidate is activated per assignment
      // or semantic gap, while action-window rows remain bound to their already materialized
      // sources. This prevents the old full-review replay loop.
      if (!dryRun && before.id === "S15" && isGenericTypedManifestRecoveryReason(terminalRecovery?.reason) && typedRecoveryState?.status === "manifested") {
        const recoveryPath = path.join(this.root, "assets", "history", "_review", "typed_review_gap_recovery.json");
        const manifest = (() => { try { return readJson(recoveryPath); } catch { return null; } })();
        const candidateSheet = (() => { try { return readJson(path.join(this.root, "assets", "history", "_review", "candidates.json")); } catch { return null; } })();
        const candidateItems = candidateSheet?.items || {};
        const shortlistItems = (() => { try { return readJson(path.join(this.root, "assets", "history", "_review", "shortlist.json"))?.items || {}; } catch { return {}; } })();
        const selectionCheckpoint = (() => { try { return readJson(path.join(this.root, "assets", "history", "_review", "selections.json")) || {}; } catch { return {}; } })();
        const candidateVerdicts = selectionCheckpoint.candidateVerdicts && typeof selectionCheckpoint.candidateVerdicts === "object" ? selectionCheckpoint.candidateVerdicts : {};
        if (!manifest || manifest.episode !== job.episode || manifest.batchHash !== candidateSheet?.batchHash) {
          this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: "typed review-gap recovery manifest is missing or not current", recordedAt: this.timestamp()}});
          return {status: "repair-required", reason: "typed-review-gap-manifest-invalid"};
        }
        const ledgerHydrationOnly = terminalRecovery?.reason === "bounded S15 source-refresh ledger hydration reconciliation";
        const ledgerMissOnly = !ledgerHydrationOnly && ["bounded S15 targeted ledger-miss review", "bounded S15 targeted ledger-miss scope correction", "bounded S15 targeted source-refresh ledger-miss continuation"].includes(terminalRecovery?.reason);
        const assignmentActionOnly = ["bounded S15 assignment/action residual recovery", "bounded S15 distinct assignment continuation", "bounded S15 exact frontier scope recovery"].includes(terminalRecovery?.reason);
        const actionOnly = ["bounded S15 action-intent correction", "bounded S15 interrupted action-window recovery", "bounded S15 action-window no-provider retry", "bounded S15 action-window cache-bypass retry", "bounded S15 action-window existing-pool materialization", "bounded S15 action-window transmission recovery", "bounded S15 action-window admissibility repair"].includes(terminalRecovery?.reason);
        const builtRequests = ledgerHydrationOnly ? {assignmentPairs: [], semanticPairs: [], actionRows: []} : buildTypedReviewRecoveryRequests({queues: manifest.queues, candidateItems, shortlistItems, candidateVerdicts, verifierExclusions: selectionCheckpoint.verifierExclusions || null, defaultReviewContract: selectionCheckpoint.reviewContractSha256 || "", ledgerMissOnly, includeSemantic: !assignmentActionOnly && !actionOnly});
        const baseRequests = actionOnly ? {...builtRequests, assignmentPairs: [], semanticPairs: []} : builtRequests;
        // Preserve a pending exact frontier emitted by the preceding S15 run. The typed
        // recovery queues are rebuilt from durable gap evidence, but that reconstruction does
        // not necessarily select the same candidate/beat pair that S15 just proved requires an
        // artifact. Replacing frontier_expansion.json before S14 therefore discarded the only
        // authorized materialization request and caused S15 to rediscover it on every resume.
        // Accept only a current, episode- and batch-bound request whose candidates are still in
        // the immutable batch; stale, malformed, foreign, and action-only requests remain inert.
        const existingFrontier = (() => {
          if (actionOnly) return null;
          try {
            const file = path.join(this.root, "assets", "history", "_review", "frontier_expansion.json");
            if (!fs.existsSync(file)) return null;
            const request = readJson(file);
            const classified = classifyExpansionRequest({request, batchHash: manifest.batchHash, episode: job.episode});
            if (classified.state !== EXPANSION_REQUEST_STATE.CURRENT || !Array.isArray(request.pairs)) return null;
            const valid = row => {
              const name = String(row?.name || ""), candidateId = String(row?.candidateId || "");
              return name && candidateId && Array.isArray(candidateItems?.[name]?.candidates) && candidateItems[name].candidates.some(candidate => candidate?.id === candidateId);
            };
            const normalize = row => ({
              name: String(row.name),
              candidateId: String(row.candidateId),
              ...(row.reason ? {reason: String(row.reason)} : {}),
              ...(row.why ? {why: String(row.why)} : {}),
              ...(Number.isFinite(Number(row.relevance)) ? {relevance: Number(row.relevance)} : {}),
            });
            const all = request.pairs.filter(valid).map(normalize);
            const assignment = (Array.isArray(request.assignmentPairs) ? request.assignmentPairs : []).filter(valid).map(normalize);
            const semantic = (Array.isArray(request.semanticPairs) ? request.semanticPairs : []).filter(valid).map(normalize);
            const categorized = new Set([...assignment, ...semantic].map(row => `${row.name}\u0000${row.candidateId}`));
            for (const row of all) if (!categorized.has(`${row.name}\u0000${row.candidateId}`)) semantic.push(row);
            return {assignment, semantic, pairs: all};
          } catch { return null; }
        })();
        const mergePairs = (base, preserved) => {
          const merged = [], seen = new Set();
          for (const row of [...(Array.isArray(base) ? base : []), ...(Array.isArray(preserved) ? preserved : [])]) {
            const key = `${row?.name || ""}\u0000${row?.candidateId || ""}`;
            if (!row?.name || !row?.candidateId || seen.has(key)) continue;
            seen.add(key); merged.push(row);
          }
          return merged;
        };
        const requests = existingFrontier
          ? {
              ...baseRequests,
              assignmentPairs: mergePairs(baseRequests.assignmentPairs, existingFrontier.assignment),
              semanticPairs: mergePairs(baseRequests.semanticPairs, existingFrontier.semantic),
            }
          : baseRequests;
        const frontierPairs = [...requests.assignmentPairs, ...requests.semanticPairs];
        const materializationPlan = assignmentRecoveryMaterializationPlan({root: this.root, batchHash: manifest.batchHash, pairs: frontierPairs, candidateItems});
        const actionNeedsMaterialization = actionOnly && requests.actionRows.some(row => (row.candidateIds || []).some(candidateId => {
          const candidate = candidateItems?.[row.name]?.candidates?.find(item => item?.id === candidateId);
          if (!candidate) return false;
          const artifactRel = candidate.mediaType === "video" ? candidate.localStrip : candidate.mediaType === "audio" ? candidate.localWaveform : candidate.localPreview;
          if (candidate.reviewEvidence?.batchHash !== manifest.batchHash || candidate.reviewEvidence?.candidateId !== candidateId || !artifactRel || !candidate.reviewEvidence?.artifactSha256) return true;
          try {
            const artifact = path.resolve(this.root, artifactRel);
            return !fs.existsSync(artifact) || sha(artifact) !== candidate.reviewEvidence.artifactSha256;
          } catch { return true; }
        }));
        const recoveryMaterialization = {...materializationPlan, needsMaterialization: materializationPlan.needsMaterialization || actionNeedsMaterialization, actionNeedsMaterialization, preservedCurrentFrontierPairs: existingFrontier?.pairs?.length || 0};
        const frontierFile = path.join(this.root, "assets", "history", "_review", "frontier_expansion.json");
        atomicJson(frontierFile, {schemaVersion: 1, episode: job.episode, batchHash: manifest.batchHash, requestedBy: "supervisor typed residual recovery", requestedAt: this.timestamp(), pairs: frontierPairs, assignmentPairs: requests.assignmentPairs, semanticPairs: requests.semanticPairs});
        const actionFile = path.join(this.root, "assets", "history", "_review", "action_window_recovery.json");
        atomicJson(actionFile, {schemaVersion: 1, episode: job.episode, batchHash: manifest.batchHash, requestedBy: "supervisor typed action-window recovery", requestedAt: this.timestamp(), rows: requests.actionRows});
        const sparseReviewFile = path.join(this.root, "assets", "history", "_review", "typed_frontier_review.json");
        // The marker is a review work frontier, not the solver universe. Existing exact verdicts
        // remain in selections.json and are loaded by llm_review_media.mjs for the global solve;
        // putting every previously reviewed beat in this marker reopens its initial budget and
        // turns a bounded 14-pair repair into a broad 158-beat replay.
        const sparseFrontierNames = [...new Set([
          ...requests.assignmentPairs.map(row => row.name),
          ...requests.semanticPairs.map(row => row.name),
          ...requests.actionRows.map(row => row.name),
        ])].sort();
        const ledgerHydrationNames = ledgerHydrationOnly
          ? Object.entries(candidateItems).filter(([, record]) => record?.outcome === "selected").map(([name]) => name).sort()
          : sparseFrontierNames;
        atomicJson(sparseReviewFile, {
          schemaVersion: 1,
          mode: "frontier",
          episode: job.episode,
          batchHash: manifest.batchHash,
          names: ledgerHydrationNames,
          requestedAt: this.timestamp(),
          reviewScope: ledgerHydrationOnly ? "typed-frontier" : ledgerMissOnly ? "ledger-miss-only" : actionOnly ? "action-only" : assignmentActionOnly ? "assignment-action-only" : "typed-frontier",
          hydrateLedger: ledgerHydrationOnly || terminalRecovery?.reason === "bounded S15 ledger-hydration frontier activation",
        });
        const recoveryStage = recoveryMaterialization.needsMaterialization ? map.stages?.find(candidate => candidate.id === "S14") : null;
        if (recoveryStage) {
          const materialized = this.executeWorkflow(recoveryStage, job, dir, policy);
          if (!materialized?.ok) {
            const classification = materialized?.classification || "nonretryable";
            this.persist(dir, job, {status: statusForFailure(classification), failure: {classification, stage: "S14", message: materialized?.error || "typed assignment frontier materialization failed", recordedAt: this.timestamp()}, qualityGapRecovery: {...(job.state?.qualityGapRecovery || {}), typedRecovery: {status: "exhausted", failureStage: "S14", recordedAt: this.timestamp()}}});
            return {status: statusForFailure(classification), stage: "S14", reason: "typed-assignment-frontier-failed"};
          }
        }
        this.persist(dir, job, {status: "claimed", failure: null, deferredWorker: null, lastProgressStage: recoveryStage?.id || "S15", qualityGapRecovery: {...(job.state?.qualityGapRecovery || {}), batchHash: manifest.batchHash, typedRecovery: {status: "frontier-materialized", repairAttempts: Number(typedRecoveryState?.repairAttempts || 0), frontierOnlyAttempts: Number(typedRecoveryState?.frontierOnlyAttempts || 0), ledgerHydrationAttempts: Number(typedRecoveryState?.ledgerHydrationAttempts || 0), ledgerHydrationReconciliationAttempts: Number(typedRecoveryState?.ledgerHydrationReconciliationAttempts || 0) + (ledgerHydrationOnly ? 1 : 0), ledgerMissReviewAttempts: Number(typedRecoveryState?.ledgerMissReviewAttempts || 0), ledgerMissScopeCorrectionAttempts: Number(typedRecoveryState?.ledgerMissScopeCorrectionAttempts || 0), checkpointRebuildAttempts: Number(typedRecoveryState?.checkpointRebuildAttempts || 0), checkpointMarkerAttempts: Number(typedRecoveryState?.checkpointMarkerAttempts || 0), checkpointMarkerReplayAttempts: Number(typedRecoveryState?.checkpointMarkerReplayAttempts || 0), actionWindowAttempts: Number(typedRecoveryState?.actionWindowAttempts || 0), actionWindowNoProviderAttempts: Number(typedRecoveryState?.actionWindowNoProviderAttempts || 0), staleActionCheckpointAttempts: Number(typedRecoveryState?.staleActionCheckpointAttempts || 0), actionWindowPoolMaterializationAttempts: Number(typedRecoveryState?.actionWindowPoolMaterializationAttempts || 0), assignmentActionAttempts: Number(typedRecoveryState?.assignmentActionAttempts || 0), actionSourceRepairAttempts: Number(typedRecoveryState?.actionSourceRepairAttempts || 0), assignmentPairs: requests.assignmentPairs.length, semanticPairs: requests.semanticPairs.length, assignmentMaterialization: recoveryMaterialization, actionRows: requests.actionRows.length, frontierFile: path.relative(this.root, frontierFile).replaceAll("\\", "/"), actionFile: path.relative(this.root, actionFile).replaceAll("\\", "/"), sparseReviewFile: path.relative(this.root, sparseReviewFile).replaceAll("\\", "/"), completedAt: this.timestamp()}}});
        return {status: "progressed", stage: recoveryStage?.id || "S15", nextStage: "S15", typedReviewRecovery: true, assignmentPairs: requests.assignmentPairs.length, semanticPairs: requests.semanticPairs.length, assignmentMaterialization: recoveryMaterialization, actionRows: requests.actionRows.length};
      }
      let result;
      const typedFrontierConsumed = before.id === "S15" && typedRecoveryState?.status === "frontier-materialized";
      if (!dryRun && typedFrontierConsumed) {
        // The marker is runtime evidence, not a user-authored selector. Existing verdicts remain
        // in selections.json, so do not widen this targeted marker to every selected beat: that
        // would reopen the initial review budget and defeat sparse recovery.
        try {
          const markerPath = path.join(this.root, "assets", "history", "_review", "typed_frontier_review.json");
          const candidates = readJson(path.join(this.root, "assets", "history", "_review", "candidates.json"));
          const frontierDoc = readJson(path.join(this.root, "assets", "history", "_review", "frontier_expansion.json"));
          const actionDoc = readJson(path.join(this.root, "assets", "history", "_review", "action_window_recovery.json"));
          const marker = readJson(markerPath);
          const assignmentActionOnly = marker?.reviewScope === "assignment-action-only";
          // A prior buggy consumer could overwrite the one-shot frontier with its ordinary
          // adaptive requests. The protected job checkpoint retains the exact authorized pair;
          // restore that pair through this normal supervisor transition before retrying S15.
          const checkpointPairs = assignmentActionOnly
            ? (job.state?.qualityGapRecovery?.typedRecovery?.assignmentMaterialization?.readyPairs || []).map(row => ({
                name: row?.name,
                candidateId: row?.candidateId,
                reason: "typed-global-assignment-conflict",
                relevance: Number(candidates?.items?.[row?.name]?.candidates?.find(candidate => candidate?.id === row?.candidateId)?.relevanceScore || 0),
              })).filter(row => row.name && row.candidateId)
            : null;
          const exactLedgerMissScope = marker?.reviewScope === "ledger-miss-only"
            ? currentTargetedSourceRefreshLedgerMissScope({root: this.root, job})
            : null;
          const currentFrontierPairs = checkpointPairs?.length ? checkpointPairs : exactLedgerMissScope?.pairs?.length ? exactLedgerMissScope.pairs :
            (frontierDoc?.schemaVersion === 1 && frontierDoc.batchHash === candidates?.batchHash && (!frontierDoc.episode || frontierDoc.episode === job.episode) && Array.isArray(frontierDoc.pairs) ? frontierDoc.pairs : []);
          if (assignmentActionOnly && checkpointPairs?.length)
            atomicJson(path.join(this.root, "assets", "history", "_review", "frontier_expansion.json"), {...frontierDoc, schemaVersion: 1, episode: job.episode, batchHash: candidates.batchHash, pairs: checkpointPairs, assignmentPairs: checkpointPairs, semanticPairs: [], restoredAt: this.timestamp(), restoration: "exact assignment/action checkpoint"});
          if (exactLedgerMissScope?.pairs?.length && exactLedgerMissScope.previousPairCount > exactLedgerMissScope.pairs.length)
            atomicJson(path.join(this.root, "assets", "history", "_review", "frontier_expansion.json"), {...frontierDoc, schemaVersion: 1, episode: job.episode, batchHash: candidates.batchHash, pairs: exactLedgerMissScope.pairs, assignmentPairs: [], semanticPairs: exactLedgerMissScope.pairs, narrowedAt: this.timestamp(), narrowing: "exact source-refresh ledger-miss scope"});
          const sparseNames = [...new Set([
            ...currentFrontierPairs.map(row => row?.name),
            ...(actionDoc?.schemaVersion === 1 && actionDoc.batchHash === candidates?.batchHash && (!actionDoc.episode || actionDoc.episode === job.episode) && Array.isArray(actionDoc.rows) ? actionDoc.rows.map(row => row?.name) : []),
          ].filter(name => typeof name === "string" && name))].sort();
          if (marker?.schemaVersion === 1 && marker.mode === "frontier" && marker.episode === job.episode && marker.batchHash === candidates?.batchHash && !marker.hydrateLedger && sparseNames.length && (marker.names || []).length > sparseNames.length)
            atomicJson(markerPath, {...marker, names: sparseNames, hydrateLedger: false, narrowedAt: this.timestamp(), narrowing: "exact activated frontier pairs"});
          const selections = readJson(path.join(this.root, "assets", "history", "_review", "selections.json"));
          const selectedNames = Object.entries(candidates?.items || {}).filter(([, record]) => record?.outcome === "selected").map(([name]) => name).sort();
          const verdictNames = Object.keys(selections?.candidateVerdicts || {});
          if (marker?.schemaVersion === 1 && marker.mode === "frontier" && marker.episode === job.episode && marker.batchHash === candidates?.batchHash && marker.reviewScope === "typed-frontier" && !marker.hydrateLedger && !sparseNames.length && selectedNames.length > (marker.names || []).length && verdictNames.length < selectedNames.length)
            atomicJson(markerPath, {...marker, names: selectedNames, hydrateLedger: true, ledgerHydrationAt: this.timestamp(), migration: "recover exact prior verdicts by prompt and content hash"});
          const recoveryPath = path.join(this.root, "assets", "history", "_review", "typed_review_gap_recovery.json");
          const actionPath = path.join(this.root, "assets", "history", "_review", "action_window_recovery.json");
          const manifest = readJson(recoveryPath);
          const shortlistItems = readJson(path.join(this.root, "assets", "history", "_review", "shortlist.json"))?.items || {};
          if (manifest?.episode === job.episode && manifest.batchHash === candidates?.batchHash && actionDoc?.schemaVersion === 1 && actionDoc.batchHash === candidates?.batchHash) {
            const requests = buildTypedReviewRecoveryRequests({queues: manifest.queues, candidateItems: candidates.items || {}, shortlistItems});
            atomicJson(actionPath, {...actionDoc, rows: requests.actionRows, normalizedAt: this.timestamp(), normalization: "new action candidates first"});
          }
        } catch { /* a malformed marker remains fail-closed in the reviewer */ }
      }
      if (!dryRun && typedFrontierConsumed) {
        const transmission = s15CandidateReviewTransmissionEligibility({root: this.root, episode: job.episode});
        if (!transmission.eligible) {
          const priorTyped = job.state?.qualityGapRecovery?.typedRecovery || typedRecoveryState || {};
          this.persist(dir, job, {
            status: "claimed",
            failure: null,
            deferredWorker: {
              status: "deferred-transmission-authorization",
              nextEligibleAt: null,
              provider: null,
              reason: "exact episode/purpose/provider candidate-review transmission authorization is required before consuming the S15 frontier",
              authorizedProviders: transmission.authorizedProviders,
              recordedAt: this.timestamp(),
            },
            qualityGapRecovery: {
              ...(job.state?.qualityGapRecovery || {}),
              typedRecovery: {
                ...priorTyped,
                status: "frontier-materialized",
                transmissionAuthorizationDefers: Number(priorTyped.transmissionAuthorizationDefers || 0) + 1,
                recordedAt: this.timestamp(),
              },
            },
          });
          return {status: "deferred-transmission-authorization", stage: "S15", reason: "transmission-authorization-required", workerCalls: 0, authorizedProviders: transmission.authorizedProviders};
        }
      }
      const sideLaneResult = this.inspectSideLaneBoundary({dir, job, map, before});
      if (sideLaneResult) return sideLaneResult;
      const staleReconciliation = this.reconcileStaleBoundary({dir, job, before, policy});
      if (staleReconciliation?.stop) return staleReconciliation.stop;
      const staleRecovery = before.state === "COMPLETED_STALE" ? before.staleRecovery : null,
        staleEvidenceReady = staleRecovery?.requiresExistingEvidence === true &&
          (staleRecovery.requiresCurrentInputs !== true || scriptAuthoringIdentityStatus({root: this.root, episode: job.episode}).current) && (before.evidence || []).every(relative =>
          fs.existsSync(path.join(this.root,String(relative).replaceAll("EP###",job.episode))));
      if (staleReconciliation?.result) {
        result = staleReconciliation.result;
      } else if (staleRecovery?.packageScript && staleEvidenceReady) {
        const staleStep={id:`${before.id}-stale-recovery`,kind:staleRecovery.kind || "deterministic-validator",packageScript:staleRecovery.packageScript,args:staleRecovery.args || []},
          args=staleStep.args.map(value=>String(value).replaceAll("EP###",job.episode)),
          validation=this.executor.runPackage({root:this.root,episode:job.episode,stage:before,step:staleStep,script:staleStep.packageScript,args,env:{}});
        result = !validation?.ok && validation?.classification === "episode-repairable" && (before.persistentSupervisor?.workflow || before.outerSupervisor?.workflow)
          ? this.executeWorkflow(before,job,dir,policy)
          : validation;
      } else if (
        before.persistentSupervisor?.workflow ||
        before.outerSupervisor?.workflow
      )
        result = this.executeWorkflow(before, job, dir, policy);
      else if (before.unattended?.safe) {
        const canonical = commandFor(before, job.episode);
        result = this.executor.runRecoveryStep
          ? this.executor.runRecoveryStep({
              root: this.root,
              episode: job.episode,
              map,
              stage: before,
              command: canonical,
            })
          : this.executor.runDeterministic({
              root: this.root,
              episode: job.episode,
              stage: before,
              command: canonical,
            });
      } else {
        const fingerprint = crypto
            .createHash("sha256")
            .update(
              JSON.stringify({
                stage: before.id,
                map,
                gate: fs.existsSync(
                  path.join(this.root, "build/gate_manifest.json"),
                )
                  ? sha(path.join(this.root, "build/gate_manifest.json"))
                  : null,
                evidence: (before.evidence || []).map((x) => {
                  const f = path.join(
                    this.root,
                    String(x).replaceAll("EP###", job.episode),
                  );
                  return [x, fs.existsSync(f) ? sha(f) : null];
                }),
              }),
            )
            .digest("hex"),
          prior = job.state?.unownedBoundary;
        if (prior?.fingerprint !== fingerprint)
          this.persist(dir, job, {
            status: "repair-required",
            unownedBoundary: {
              status: "blocked",
              stage: before.id,
              classification: "unowned-stage",
              reason:
                "no persistent-supervisor ownership and not recovery-safe",
              fingerprint,
              recordedAt: this.timestamp(),
            },
          });
        return {
          status: "repair-required",
          reason:
            prior?.fingerprint === fingerprint
              ? "unchanged-unowned-boundary"
              : "unowned-boundary",
        };
      }
      if (inputChangeRetryPending) {
        this.persist(dir, job, {inputChangeRetryPending: null});
        job = json(path.join(dir, "job.json"));
      }
      // Exact typed continuation results are already durably reconciled by the exact DAG branch
      // above. Return before generic quality-gap/failure handling so a typed solver residual or
      // verifier rejection cannot be converted into a RUN_STAGE_WORKFLOW failure/replay.
      if (["deferred-exact-solver-residual", "deferred-exact-solver-circuit", "exact-dag-rebound", "exact-verifier-failed", "exact-dag-transition-failed", "exact-dag-not-runnable", "exact-review-evidence-invalid"].includes(String(result?.status || ""))) return result;
      const initialProviderDeferred = result?.status === "deferred-rate-limit" || result?.providerDeferred === true || result?.result?.status === 75 || (before.id === "S15" && (result?.classification === "provider-retryable" || result?.status === 75 || result?.exitCode === 75));
      const persistProviderDefer = () => {
        const deferredAt = result.nextEligibleAt || nextProviderEligibleAt(this.root, {
          explicitAt: result.nextEligibleAt,
          provider: result.provider,
          nowMs: this.now(),
        });
        const deferClass = result.deferClass || "rate-limit";
        const rawDeferReason = String(result.reason || "").trim();
        const deferReason = deferClass === "network-transport" && (!rawDeferReason || /^provider rate limit$/i.test(rawDeferReason))
          ? "provider network transport"
          : (rawDeferReason || "provider rate limit");
        this.persist(dir, job, {
          status: "claimed",
          failure: null,
          counters: { ...(job.state?.counters || {}), [before.id]: { ...counters, retries: 0 } },
          deferredWorker: {
            status: "deferred-rate-limit",
            nextEligibleAt: deferredAt || null,
            provider: result.provider || null,
            deferClass,
            reason: deferReason,
            frontierSha256: result.frontierSha256 || null,
            transportBatchHash: result.transportBatchHash || null,
            transportRetryNames: Array.isArray(result.transportRetryNames) ? result.transportRetryNames.slice() : [],
            recordedAt: this.timestamp(),
          },
        });
        return {
          status: "deferred-rate-limit",
          nextStage: before.id,
          nextEligibleAt: deferredAt || null,
          provider: result.provider || null,
          deferClass,
          reason: deferReason,
          stagesProgressed: job.state?.stagesProgressed || [],
        };
      };
      // Pause before materialization or semantic recovery can replace the transport marker
      // with an unsealed materialization-follow-up and retry S15 inside the same cooldown.
      if (!result?.ok && before.id === "S15" && initialProviderDeferred) return persistProviderDefer();
      // Transmission authorization is a scoped permission boundary, not review exhaustion.
      // Preserve the exact durable frontier and park the job as blocked infrastructure so a
      // later authorized resume can continue without consuming a typed action attempt.
      if (!result?.ok && (result?.transmissionAuthorizationRequired === true || result?.classification === "transmission-authorization-required")) {
        const quality = job.state?.qualityGapRecovery || {};
        const typed = quality.typedRecovery;
        this.persist(dir, job, {
          status: "blocked-infrastructure",
          deferredWorker: null,
          failure: {
            classification: "transmission-authorization-required",
            stage: before.id,
            message: result.error || "scoped media-review transmission authorization is required",
            batchHash: quality.batchHash || null,
            gapFile: quality.gapFile || null,
            recordedAt: this.timestamp(),
          },
          qualityGapRecovery: {
            ...quality,
            typedRecovery: typed ? {
              ...typed,
              status: typed.status === "frontier-materialized" ? typed.status : "frontier-materialized",
              transmissionAuthorizationAttempts: Number(typed.transmissionAuthorizationAttempts || 0) + 1,
              recordedAt: this.timestamp(),
            } : typed,
          },
        });
        return {status: "blocked-infrastructure", stage: before.id, reason: "transmission-authorization-required"};
      }
      // A provider-deferred review may still have emitted a current, hash-bound
      // frontier_expansion request. Materialize that request before waiting on
      // the review provider; otherwise the next retry repeats S15 against the
      // same missing artifacts and the declared S14 recovery is stranded.
      if (!result?.ok && materializationMeta) {
        const recovery = materializationRecoveryEligibility({
          root: this.root,
          episode: job.episode,
          stage: before,
          beforeSha256: materializationRequestBeforeSha,
          alreadyRecovered: job.state?.materializationRecovery || null,
        });
        const recoveryStage = recovery && map.stages?.find(candidate => candidate.id === recovery.stageId);
        if (recovery && recoveryStage) {
          const materialized = this.executeWorkflow(recoveryStage, job, dir, policy);
          const recoveryDeferred = materialized?.status === "deferred-rate-limit" || materialized?.providerDeferred === true || materialized?.result?.status === 75 || materialized?.classification === "provider-retryable";
          if (recoveryDeferred) {
            const deferredAt = materialized.nextEligibleAt || nextProviderEligibleAt(this.root, {
              explicitAt: materialized.nextEligibleAt,
              provider: materialized.provider,
              nowMs: this.now(),
            });
            this.persist(dir, job, {
              status: "claimed",
              counters: { ...(job.state?.counters || {}), [recoveryStage.id]: { ...(job.state?.counters?.[recoveryStage.id] || {}), retries: 0, retryIdentity: recoveryStage.retryIdentity || null } },
              deferredWorker: {
                status: "deferred-rate-limit",
                nextEligibleAt: deferredAt || null,
                provider: materialized.provider || null,
                reason: materialized.reason || "provider rate limit during materialization recovery",
                recordedAt: this.timestamp(),
              },
              failure: null,
              lastProgressStage: before.id,
            });
            return {
              status: "deferred-rate-limit",
              nextStage: recoveryStage.id,
              nextEligibleAt: deferredAt || null,
              provider: materialized.provider || null,
              reason: materialized.reason || "provider rate limit during materialization recovery",
              stagesProgressed: job.state?.stagesProgressed || [],
            };
          }
          if (materialized?.ok) {
            if (!before.phaseSteps && typeof this.executor.refreshCursor === "function") {
              const cursorAfterRecovery = this.executor.refreshCursor({root: this.root, episode: job.episode, boundary: recoveryStage});
              if (!cursorAfterRecovery?.ok) {
                this.persist(dir, job, {
                  status: "repair-required",
                  failure: {classification: cursorAfterRecovery?.classification || "engine-not-ready", stage: recoveryStage.id, message: cursorAfterRecovery?.error || "cursor-refresh-after-materialization-recovery failed", recordedAt: this.timestamp()},
                });
                return {status: "repair-required", reason: "cursor-refresh-after-materialization-recovery"};
              }
            }
            // A materialization request is a bounded review frontier, not permission to reopen
            // every beat in the episode.  Bind the next S15 invocation to the exact names whose
            // artifacts were just produced.  llm_review_media still solves over every preserved
            // current-batch verdict, but it may buy new judgements only for this marker's names.
            const sparseReviewFile = path.join(this.root, "assets", "history", "_review", "typed_frontier_review.json");
            const sparseNames = [...new Set(recovery.pairs.map(row => row?.name).filter(name => typeof name === "string" && name))].sort();
            atomicJson(sparseReviewFile, {
              schemaVersion: 1,
              mode: "frontier",
              episode: job.episode,
              batchHash: recovery.batchHash,
              names: sparseNames,
              requestedAt: this.timestamp(),
              reviewScope: "materialization-follow-up",
              hydrateLedger: false,
            });
            this.persist(dir, job, {
              status: "claimed",
              counters: { ...(job.state?.counters || {}), [before.id]: {...counters, retries: 0}, [recoveryStage.id]: {...(job.state?.counters?.[recoveryStage.id] || {}), retries: 0, noProgress: 0, retryIdentity: recoveryStage.retryIdentity || null} },
              failure: null,
              deferredWorker: null,
              lastProgressStage: recoveryStage.id,
              materializationRecovery: {stage: recoveryStage.id, batchHash: recovery.batchHash, pairs: recovery.pairs.length, requestSha256: recovery.requestSha256, attempts: recovery.attempts, maxAttempts: recovery.maxAttempts, sparseReviewFile: path.relative(this.root, sparseReviewFile).replaceAll("\\", "/"), reviewPending: true, completedAt: this.timestamp()},
            });
            return {status: "progressed", stage: recoveryStage.id, nextStage: before.id, materializationRecovery: true, materializedPairs: recovery.pairs.length};
          }
          const recoveryClassification = materialized?.classification || "nonretryable";
          this.persist(dir, job, {
            status: statusForFailure(recoveryClassification),
            deferredWorker: null,
            counters: { ...(job.state?.counters || {}), [recoveryStage.id]: {...(job.state?.counters?.[recoveryStage.id] || {}), retries: (job.state?.counters?.[recoveryStage.id]?.retries || 0) + 1, retryIdentity: recoveryStage.retryIdentity || null} },
            failure: {classification: recoveryClassification, stage: recoveryStage.id, message: materialized?.error || "materialization recovery failed", recordedAt: this.timestamp()},
          });
          return {status: statusForFailure(recoveryClassification), stage: recoveryStage.id, reason: "materialization-recovery-failed"};
        }
      }
      // The one-use materialization marker has served its purpose once S15 returns a durable
      // result.  A fresh materialization request above replaces it before returning; otherwise
      // consume it here so historical scope cannot hijack a later typed recovery.
      if (!dryRun && before.id === "S15" && job.state?.materializationRecovery?.reviewPending === true) {
        const markerPath = path.join(this.root, "assets", "history", "_review", "typed_frontier_review.json");
        const marker = (() => { try { return readJson(markerPath); } catch { return null; } })();
        if (marker?.schemaVersion === 1 && marker.mode === "frontier" && marker.episode === job.episode && marker.batchHash === job.state.materializationRecovery.batchHash && marker.reviewScope === "materialization-follow-up") {
          try { fs.rmSync(markerPath, {force: true}); } catch { /* marker cleanup is retried from durable job state */ }
          this.persist(dir, job, {materializationRecovery: {...job.state.materializationRecovery, reviewPending: false, consumedAt: this.timestamp()}});
        }
      }
      // A sparse typed frontier is single-use. If the subsequent S15 solve still reports
      // quality gaps, freeze the refreshed typed queues as bounded exhaustion; never widen back
      // into the generic S12/S13/S14 recovery loop or silently convert unresolved beats to S17.
      const boundedTargetedFrontierConsumed = typedFrontierConsumed || result?.targetedSourceFrontierActive === true;
      if (!result?.ok && !initialProviderDeferred && boundedTargetedFrontierConsumed && qualityGapMeta && qualityGapFile) {
        const currentGap = (() => { try { return readJson(qualityGapFile); } catch { return null; } })();
        const candidateItems = (() => { try { return readJson(path.join(this.root, "assets", "history", "_review", "candidates.json"))?.items || {}; } catch { return {}; } })();
        const taxonomy = summarizeReviewGapTaxonomy(currentGap?.gaps || [], candidateItems);
        const typedQueues = buildTypedReviewGapQueues(currentGap?.gaps || [], candidateItems);
        const recoveryPath = path.join(this.root, "assets", "history", "_review", "typed_review_gap_recovery.json");
        const typedFailureAuthority = readTerminalRepairAuthority(this.root, {gitHead: this.gitHead});
        const frontierPairs = (() => {
          try {
            const frontier = readJson(path.join(this.root, "assets", "history", "_review", "frontier_expansion.json"));
            return frontier?.episode === job.episode && frontier?.batchHash === (currentGap?.batchHash || job.state?.qualityGapRecovery?.batchHash) && Array.isArray(frontier.pairs) ? frontier.pairs : [];
          } catch { return []; }
        })();
        const activeBatchHash = currentGap?.batchHash || job.state?.qualityGapRecovery?.batchHash || null;
        if (!activeBatchHash) {
          this.persist(dir, job, {status: "repair-required", deferredWorker: null, failure: {classification: "engine-not-ready", stage: "S15", message: "typed review-gap frontier exhaustion has no current batch hash", recordedAt: this.timestamp()}});
          return {status: "repair-required", stage: "S15", reason: "typed-review-frontier-missing-batch"};
        }
        // If the typed reducer has no exact review successor (for example a fixture with only a
        // semantic queue, or a genuinely unavailable artifact), retain the historical bounded
        // seal.  The successor compiler below is mandatory whenever eligible exact queues exist.
        if (!(typedQueues.ambiguousReview?.length || typedQueues.actionWindow?.length)) {
          const fallbackStore = syncS15WorkOrders({root: this.root, episode: job.episode, jobId: job.jobId, batchHash: activeBatchHash, frontierPairs, queues: typedQueues});
          const fallbackToken = `s15-frontier-${crypto.createHash("sha256").update(JSON.stringify({episode: job.episode, batchHash: activeBatchHash, gapSha256: (() => { try { return sha(qualityGapFile); } catch { return null; } })(), pairs: frontierPairs, reason: "typed-review-frontier-exhausted-v1"})).digest("hex").slice(0, 48)}`;
          const fallbackSealed = sealS15Frontier({root: this.root, episode: job.episode, jobId: job.jobId, batchHash: activeBatchHash, frontierToken: fallbackToken, reason: "typed-review-frontier-exhausted-v1", at: this.now()});
          atomicJson(recoveryPath, {schemaVersion: 1, episode: job.episode, batchHash: activeBatchHash, gapSha256: (() => { try { return sha(qualityGapFile); } catch { return null; } })(), source: "supervisor-issued-typed-review-boundary", exhaustedAt: this.timestamp(), queues: typedQueues, workOrders: {path: path.relative(this.root, jobWorkOrderFile(this.root, job.jobId)).replaceAll("\\", "/"), orderCount: Object.keys(fallbackSealed.orders || fallbackStore.orders || {}).length, readyCount: 0, frontierToken: fallbackToken, seal: fallbackSealed.frontierSeals?.at(-1) || null}});
          this.persist(dir, job, {status: "failed-nonretryable", deferredWorker: null, failure: {classification: "review-resourcing-exhausted", stage: "S15", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: activeBatchHash, gapFile: path.relative(this.root, qualityGapFile).replaceAll("\\", "/"), recoveryFile: path.relative(this.root, recoveryPath).replaceAll("\\", "/"), workOrderFile: path.relative(this.root, jobWorkOrderFile(this.root, job.jobId)).replaceAll("\\", "/"), gapTaxonomy: taxonomy, recordedAt: this.timestamp(), engineContract: typedFailureAuthority?.manifest?.commit ? {commit: typedFailureAuthority.manifest.commit, gatePinnedAt: typedFailureAuthority.manifest.pinnedAt || null} : null}, qualityGapRecovery: {...(job.state?.qualityGapRecovery || {}), gapTaxonomy: taxonomy, typedQueues, typedRecovery: {status: "exhausted", manifest: path.relative(this.root, recoveryPath).replaceAll("\\", "/"), recordedAt: this.timestamp()}, recoveryFile: path.relative(this.root, recoveryPath).replaceAll("\\", "/"), aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", terminalMissRecovery: null}});
          const fallbackCursor = this.refreshCursorAfterTerminalFailure({dir, job, boundary: before, reason: "typed S15 frontier exhaustion"});
          if (!fallbackCursor.ok) return {status: "failed-nonretryable", stage: before.id, reason: fallbackCursor.reason, primaryReason: "typed-review-frontier-exhausted"};
          return {status: "failed-nonretryable", stage: "S15", reason: "typed-review-frontier-exhausted", gapTaxonomy: taxonomy};
        }
        const currentGapSha256 = sha(qualityGapFile);
        const typedStore = syncS15WorkOrders({root: this.root, episode: job.episode, jobId: job.jobId, batchHash: activeBatchHash, frontierPairs, queues: typedQueues});
        const frontierToken = `s15-frontier-${crypto.createHash("sha256").update(JSON.stringify({episode: job.episode, batchHash: activeBatchHash, gapSha256: currentGapSha256, pairs: frontierPairs, queues: typedQueues, reason: "typed-review-frontier-exhausted-v1"})).digest("hex").slice(0, 48)}`;
        const sealed = sealS15Frontier({root: this.root, episode: job.episode, jobId: job.jobId, batchHash: activeBatchHash, frontierToken, reason: "typed-review-frontier-exhausted-v1", at: this.now()});
        const recoveryFile = path.relative(this.root, recoveryPath).replaceAll("\\", "/");
        const workOrderFile = path.relative(this.root, jobWorkOrderFile(this.root, job.jobId)).replaceAll("\\", "/");
        atomicJson(recoveryPath, {schemaVersion: 1, episode: job.episode, batchHash: activeBatchHash, gapSha256: currentGapSha256, source: "supervisor-issued-typed-review-boundary", exhaustedAt: this.timestamp(), queues: typedQueues, workOrders: {path: workOrderFile, orderCount: Object.keys(sealed.orders || typedStore.orders || {}).length, readyCount: 0, frontierToken, seal: sealed.frontierSeals?.at(-1) || null}});
        this.persist(dir, job, {
          status: "failed-nonretryable",
          deferredWorker: null,
          failure: {classification: "review-resourcing-exhausted", stage: "S15", message: S15_TYPED_FRONTIER_FAILURE_MESSAGE, batchHash: activeBatchHash, gapFile: path.relative(this.root, qualityGapFile).replaceAll("\\", "/"), recoveryFile, workOrderFile, gapTaxonomy: taxonomy, recordedAt: this.timestamp(), engineContract: typedFailureAuthority?.manifest?.commit ? {commit: typedFailureAuthority.manifest.commit, gatePinnedAt: typedFailureAuthority.manifest.pinnedAt || null} : null},
          qualityGapRecovery: {...(job.state?.qualityGapRecovery || {}), gapTaxonomy: taxonomy, typedQueues, typedRecovery: {status: "exhausted", manifest: recoveryFile, recordedAt: this.timestamp()}, recoveryFile, aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", terminalMissRecovery: null},
        });
        const cursor = this.refreshCursorAfterTerminalFailure({dir, job, boundary: before, reason: "typed S15 frontier exhaustion"});
        if (!cursor.ok) return {status: "failed-nonretryable", stage: before.id, reason: cursor.reason, primaryReason: "typed-review-frontier-exhausted"};
        return {status: "failed-nonretryable", stage: "S15", reason: "typed-review-frontier-exhausted", gapTaxonomy: taxonomy};
      }      // A semantic review can fail after the bounded frontier has exhausted its current pool.
      // In that case the durable review-quality gap is a request for one canonical S12->S13->S14
      // widening cycle, not another S14-only retry.  Keep provider-deferred reviews on cooldown;
      // the route is only safe when the reviewer actually produced a current, quality-bound gap.
      if (!result?.ok && !initialProviderDeferred && qualityGapMeta) {
        const qualityRecovery = qualityGapRecoveryEligibility({
          root: this.root,
          episode: job.episode,
          stage: before,
          beforeSha256: qualityGapBeforeSha,
          alreadyRecovered: job.state?.qualityGapRecovery || null,
        });
        if (qualityRecovery?.exhausted) {
          // A live marker is authoritative for the current mixed attempt. Historical metrics are
          // intentionally not consulted here; the terminal-claim bridge above is the only place
          // allowed to reconstruct a marker from an adjacent prior exit-75 telemetry row.
          const recentTransport = qualityRecovery.coverageIncomplete
            ? mediaReviewDeferEvidence(this.root, {episode: job.episode, batchHash: qualityRecovery.batchHash})
            : null;
          if (recentTransport) {
            const providerlessAttempts = Math.max(1, Number(job.state?.deferredWorker?.providerlessAttempts || 0) + 1);
            const nextEligibleAt = nextProviderEligibleAt(this.root, {
              provider: null,
              nowMs: this.now(),
              providerlessAttempt: providerlessAttempts,
              providerlessBaseMs: 5 * 60_000,
              providerlessMaxMs: 30 * 60_000,
            });
            this.persist(dir, job, {
              status: "claimed",
              deferredWorker: {
                status: "deferred-rate-limit",
                nextEligibleAt,
                provider: null,
                deferClass: recentTransport.deferClass || "network-transport",
                reason: "mixed S15 result retains provider transport frontier; semantic residuals preserved",
                providerlessAttempts,
                transportBatchHash: recentTransport.batchHash || qualityRecovery.batchHash,
                transportRetryNames: recentTransport.retryNames || [],
                frontierSha256: recentTransport.frontierSha256 || null,
                recordedAt: this.timestamp(),
              },
              failure: null,
              qualityGapRecovery: {
                ...qualityRecovery,
                transportDeferred: {
                  status: "deferred-review-provider",
                  batchHash: recentTransport.batchHash || qualityRecovery.batchHash,
                  names: recentTransport.retryNames || [],
                  deferClass: recentTransport.deferClass || "network-transport",
                  recordedAt: this.timestamp(),
                },
              },
            });
            return {status: "deferred-rate-limit", stage: "S15", nextStage: "S15", nextEligibleAt, deferClass: recentTransport.deferClass || "network-transport", transportRetryNames: recentTransport.retryNames || []};
          }
          const terminalMeta = before.persistentSupervisor?.terminalMissRecovery;
          const terminalCandidateRows = (() => {
            try { return readJson(path.join(this.root, "assets/history/_review/candidates.json"))?.items || {}; }
            catch { return {}; }
          })();
          const terminalPlanRows = (() => {
            try { return Object.fromEntries((readJson(path.join(this.root, "build", "media_plan.json"))?.items || []).map((item) => [item.name, item])); }
            catch { return {}; }
          })();
          // The terminal resolver owns the complete bounded ladder. Attest every current residual
          // so evidence, video, assignment, and provider-coverage gaps are recorded there as typed
          // holds instead of preventing the handoff before it can write its resumable receipt.
          const terminalGapRows = qualityRecovery.gaps.map((gap) => {
            const resolution = terminalGapResolutionRow({gap, record: {...(terminalCandidateRows[gap.name] || {}), ...(terminalPlanRows[gap.name] || {}), name: gap.name}});
            return {...gap, ...(resolution?.resolutionKind ? {resolutionKind: resolution.resolutionKind} : {})};
          });
          const terminalEligible = terminalGapRows.length > 0;
          const terminalNames = new Set(terminalGapRows.map(gap => gap.name));
          const preservedTerminalGapNames = (() => {
            try {
              return (readJson(path.join(this.root, String(before.persistentSupervisor?.qualityGapRecovery?.gapFile || "assets/history/_review/shortlist_gaps.json").replaceAll("EP###", job.episode))).gaps || [])
                .filter(gap => gap?.source === "review-quality" && typeof gap.name === "string" && !terminalNames.has(gap.name))
                .map(gap => gap.name).sort();
            } catch { return []; }
          })();
          // A pre-8067bfa terminal bridge could write a resolvable subset before discovering an
          // incomplete-coverage gap.  Repair that exact reversible shape before another S15 pass;
          // never hand-edit the job or silently treat the partial conversion as completion.
          const partialTerminal = terminalMeta?.repairPackageScript
            ? terminalPartialRecoveryEligibility({root: this.root, episode: job.episode, job, expectedBatchHash: qualityRecovery.batchHash})
            : null;
          if (partialTerminal) {
            const repairStep = {
              id: "repair-partial-terminal-review-state",
              kind: "deterministic-terminal-recovery",
              packageScript: terminalMeta.repairPackageScript,
              args: ["--episode", job.episode, "--job", path.relative(this.root, dir).replaceAll("\\", "/"), "--expected-batch", qualityRecovery.batchHash],
            };
            const repaired = this.executor.runPackage({
              root: this.root,
              episode: job.episode,
              stage: before,
              step: repairStep,
              script: repairStep.packageScript,
              args: repairStep.args,
              env: {},
            });
            if (!repaired?.ok) {
              this.persist(dir, job, {
                status: statusForFailure(repaired?.classification || "nonretryable"),
                deferredWorker: null,
                failure: {classification: repaired?.classification || "nonretryable", stage: before.id, message: repaired?.error || "partial terminal review repair failed", recordedAt: this.timestamp()},
              });
              return {status: statusForFailure(repaired?.classification || "nonretryable"), stage: before.id, reason: "partial-terminal-review-repair-failed"};
            }
            let repairedGapSha256 = null;
            let repairedGapCount = qualityRecovery.gapCount;
            try {
              const repairedGapFile = path.join(this.root, "assets/history/_review/shortlist_gaps.json");
              repairedGapSha256 = sha(repairedGapFile);
              repairedGapCount = (readJson(repairedGapFile).gaps || []).filter((gap) => gap?.source === "review-quality").length;
            } catch { /* the repair producer's evidence/stage wrapper will make a missing file fail closed */ }
            const resetQualityRecovery = {
              ...qualityRecovery,
              exhausted: false,
              cycleCount: 0,
              noYieldCycles: 0,
              gapCount: repairedGapCount,
              gapSha256: repairedGapSha256 || qualityRecovery.gapSha256,
              terminalMissRecovery: null,
              partialTerminalRepair: {converted: partialTerminal.convertedNames.length, restoredAt: this.timestamp()},
            };
            this.persist(dir, job, {
              status: "claimed",
              failure: null,
              deferredWorker: null,
              lastProgressStage: before.id,
              qualityGapRecovery: resetQualityRecovery,
            });
            return {status: "progressed", stage: before.id, nextStage: before.id, partialTerminalReviewRepair: true, restoredGaps: repairedGapCount};
          }
          if (terminalEligible && job.state?.qualityGapRecovery?.terminalMissRecovery?.batchHash === qualityRecovery.batchHash) {
            const message = "terminal review-quality recovery was already attempted for this candidate batch";
            this.persist(dir, job, {
              status: "failed-nonretryable",
              deferredWorker: null,
              failure: {classification: "review-resourcing-exhausted", stage: before.id, message, batchHash: qualityRecovery.batchHash, gapFile: path.relative(this.root, qualityRecovery.gapFile).replaceAll("\\", "/"), recordedAt: this.timestamp()},
            });
            return {status: "failed-nonretryable", stage: before.id, reason: "terminal-review-quality-recovery-already-attempted"};
          }
          // The terminal residual producer is intentionally narrower than the
          // quality-gap recovery boundary: it may only consume gaps already
          // classified as illustrative and image-backed.  Assignment/reuse
          // conflicts, provider gaps, evidence-required beats, and any video or
          // audio gap must remain unresolved rather than being handed to a
          // generated-image route that will (correctly) reject them after doing
          // another journaled stage launch.
          if (terminalMeta?.packageScript && terminalMeta?.verifyPackageScript && terminalEligible) {
            return this.runTerminalReviewQualityRecovery({dir, job, before, qualityRecovery, terminalMeta, terminalGapRows, preservedGapNames: preservedTerminalGapNames});
          }
          const message = `review-quality widening budget exhausted after ${qualityRecovery.cycleCount}/${qualityRecovery.maxEpisodeWideningCycles} bounded cycle(s); ${qualityRecovery.gaps.length} gap(s) remain in ${path.relative(this.root, qualityRecovery.gapFile)}`;
          const qualityAuthority = readTerminalRepairAuthority(this.root, {gitHead: this.gitHead});
          const residualTaxonomy = summarizeReviewGapTaxonomy(qualityRecovery.gaps, terminalCandidateRows);
          const residualClass = qualityRecovery.coverageIncomplete
            ? "PROVIDER_COVERAGE_INCOMPLETE"
            : (residualTaxonomy.globalAssignmentConflict || residualTaxonomy.videoActionWindowMissing
                ? "TYPED_REVIEW_RESIDUAL"
                : "SEMANTIC_EXHAUSTED");
          this.persist(dir, job, {
            status: "failed-nonretryable",
            deferredWorker: null,
            failure: {
              classification: "review-resourcing-exhausted",
              stage: before.id,
              message,
              batchHash: qualityRecovery.batchHash,
              gapFile: path.relative(this.root, qualityRecovery.gapFile).replaceAll("\\", "/"),
              residualClass,
              gapTaxonomy: residualTaxonomy,
              recordedAt: this.timestamp(),
              engineContract: qualityAuthority.manifest?.commit
                ? {commit: qualityAuthority.manifest.commit, gatePinnedAt: qualityAuthority.manifest.pinnedAt || null}
                : null,
            },
            qualityGapRecovery: {...qualityRecovery, residualClass, gapTaxonomy: residualTaxonomy, exhaustedAt: this.timestamp()},
          });
          return {status: "failed-nonretryable", stage: before.id, reason: "review-resourcing-exhausted", gaps: qualityRecovery.gaps.length, batchHash: qualityRecovery.batchHash};
        }
        if (qualityRecovery) {
          if (qualityRecovery.coverageIncomplete && qualityRecovery.coverageRecovery?.manifest?.length) {
            // Sparse coverage repair is an explicit producer input, not a hidden retry hint. The
            // candidate engine consumes only the named provider/query tuples and preserves every
            // prior successful candidate/attempt for those beats. A batch hash and episode bind
            // make a stale manifest inert on the next ordinary S12 run.
            const coverageRepairFile = path.join(this.root, "assets/history/_review/coverage_repair.json");
            atomicJson(coverageRepairFile, {
              schemaVersion: 1,
              episode: job.episode,
              requestBatchHash: qualityRecovery.batchHash,
              coverageState: "incomplete",
              retryBudget: qualityRecovery.coverageRecovery.maxAttempts,
              attempt: qualityRecovery.coverageRecovery.attempts,
              createdAt: this.timestamp(),
              gaps: qualityRecovery.coverageRecovery.manifest,
            });
          }
          const completed = new Set(
            job.state?.qualityGapRecovery?.batchHash === qualityRecovery.batchHash
              ? (job.state.qualityGapRecovery.completedStageIds || [])
              : [],
          );
          let lastRecoveryStage = null;
          for (const stageId of qualityRecovery.stageIds) {
            if (completed.has(stageId)) continue;
            const recoveryStage = map.stages?.find(candidate => candidate.id === stageId);
            if (!recoveryStage) {
              this.persist(dir, job, {
                status: "repair-required",
                failure: {classification: "engine-not-ready", stage: before.id, message: `quality-gap recovery stage ${stageId} is missing from EXECUTION_MAP`, recordedAt: this.timestamp()},
              });
              return {status: "repair-required", reason: "quality-gap-recovery-map-missing"};
            }
            const widened = this.executeWorkflow(recoveryStage, job, dir, policy);
            const widenedDeferred = widened?.status === "deferred-rate-limit" || widened?.providerDeferred === true || widened?.result?.status === 75 || widened?.classification === "provider-retryable";
            if (widenedDeferred) {
              const deferredAt = widened.nextEligibleAt || nextProviderEligibleAt(this.root, {explicitAt: widened.nextEligibleAt, provider: widened.provider, nowMs: this.now()});
              this.persist(dir, job, {
                status: "claimed",
                deferredWorker: {status: "deferred-rate-limit", nextEligibleAt: deferredAt || null, provider: widened.provider || null, reason: widened.reason || "provider rate limit during quality-gap recovery", recordedAt: this.timestamp()},
                failure: null,
                qualityGapRecovery: {...qualityRecovery, completedStageIds: [...completed], deferredStage: recoveryStage.id},
              });
              return {status: "deferred-rate-limit", nextStage: recoveryStage.id, nextEligibleAt: deferredAt || null, provider: widened.provider || null, reason: widened.reason || "provider rate limit during quality-gap recovery"};
            }
            if (!widened?.ok) {
              const classification = widened?.classification || "nonretryable";
              this.persist(dir, job, {
                status: statusForFailure(classification),
                deferredWorker: null,
                failure: {classification, stage: recoveryStage.id, message: widened?.error || "quality-gap recovery failed", recordedAt: this.timestamp()},
                qualityGapRecovery: {...qualityRecovery, completedStageIds: [...completed], failedStage: recoveryStage.id},
              });
              return {status: statusForFailure(classification), stage: recoveryStage.id, reason: "quality-gap-recovery-failed"};
            }
            completed.add(stageId);
            lastRecoveryStage = recoveryStage;
            this.persist(dir, job, {
              status: "claimed",
              failure: null,
              deferredWorker: null,
              lastProgressStage: recoveryStage.id,
              qualityGapRecovery: {...qualityRecovery, completedStageIds: [...completed]},
            });
            if (!before.phaseSteps && typeof this.executor.refreshCursor === "function") {
              const cursorAfterRecovery = this.executor.refreshCursor({root: this.root, episode: job.episode, boundary: recoveryStage});
              if (!cursorAfterRecovery?.ok) {
                this.persist(dir, job, {status: "repair-required", failure: {classification: cursorAfterRecovery?.classification || "engine-not-ready", stage: recoveryStage.id, message: cursorAfterRecovery?.error || "cursor-refresh-after-quality-gap-recovery failed", recordedAt: this.timestamp()}});
                return {status: "repair-required", reason: "cursor-refresh-after-quality-gap-recovery"};
              }
            }
          }
          if (lastRecoveryStage || completed.size === qualityRecovery.stageIds.length) {
            const completedQualityRecovery = completeQualityGapRecovery(qualityRecovery, [...completed], this.timestamp());
            this.persist(dir, job, {status: "claimed", failure: null, deferredWorker: null, lastProgressStage: lastRecoveryStage?.id || job.state?.lastProgressStage, qualityGapRecovery: completedQualityRecovery});
            return {status: "progressed", stage: lastRecoveryStage?.id || before.id, nextStage: before.id, qualityGapRecovery: true, widenedGaps: qualityRecovery.gaps.length};
          }
        }
      }
      if (initialProviderDeferred) return persistProviderDefer();
      const preflightRetry = job.state?.providerPreflightRetry;
      if (result?.ok && before.id === "S08" && preflightRetry?.status === "refresh-pending" && preflightRetry.refreshStage === "S08") {
        const freshness = inspectMediaPreflightFreshness({root: this.root, episode: job.episode, nowMs: this.now()});
        if (freshness.ok) {
          this.persist(dir, job, {providerPreflightRetry: {...preflightRetry, status: "ready", refreshedAt: this.timestamp(), refreshedFingerprint: freshness.fingerprint}});
          job = json(path.join(dir, "job.json"));
        }
      }
      const after = this.executor.resolve({
          root: this.root,
          episode: job.episode,
          map,
        }),
        beforeStageIndex = (map.stages || []).findIndex(stage => stage.id === before.id),
        afterStageIndex = after ? (map.stages || []).findIndex(stage => stage.id === after.id) : -1,
        canonicalAdvanced = !after || (!after.engineGate && (
          afterStageIndex > beforeStageIndex ||
          (beforeStageIndex < 0 && after.id !== before.id) ||
          (afterStageIndex === beforeStageIndex && after?.state === RecoveryState.COMPLETED_VALID && before.state !== RecoveryState.COMPLETED_VALID)
        )),
        // A fingerprint-bounded stale reconciliation (repeat-stopped by stale-reconciliation-repeat) is real progress
        // even though the stage itself has not advanced yet.
        reconciled = Boolean(result?.ok && result?.autoReconciled && result?.progressed),
        advanced = canonicalAdvanced || reconciled;
      const nextPhaseId = map.phases?.find(phase => phase.steps?.includes(after?.id))?.id || null;
      const isDeclaredStageAction = Boolean(before.persistentSupervisor?.workflow || before.outerSupervisor?.workflow || before.script || before.unattended?.safe);
      if (result?.ok && isDeclaredStageAction && !canonicalAdvanced && !reconciled) {
        const runs = Array.isArray(result.reasoningRuns) ? result.reasoningRuns : [];
        const reused = runs.filter(run => run.kind === "workflow-reused").map(run => run.step).filter(Boolean);
        const executed = runs.filter(run => run.kind !== "workflow-reused").map(run => run.packageScript || run.step || run.kind).filter(Boolean);
        const detail = reused.length && !executed.length
          ? `all declared workflow steps were reused as completed (${reused.join(", ")}) without executing the stage workflow`
          : `declared stage action returned success (${executed.join(", ") || before.script || before.id})`;
        result = {...result, ok: false, classification: "episode-repairable", error: `${before.id} ${detail}; canonical recovery remains ${after?.state || "unknown"}: ${after?.reason || "stage evidence did not validate"}`};
      }
      if (!result?.ok) {
        const gateDiagnostic = gateFailureDiagnostic({stage: before, result, root: this.root});
        const classification = result.classification || "nonretryable";
        let resolvedFailure;
        try { resolvedFailure = resolveFailureClassification(classification, loadFailurePolicy(this.root)); }
        catch (error) {
          this.persist(dir, job, {status: "blocked-unknown-failure-classification", failure: {classification, stage: before.id, message: result.error || error.message, gateDiagnostic, recordedAt: this.timestamp()}});
          this.releaseLease(dir, "unknown-failure-classification");
          return {status: "blocked-unknown-failure-classification", stage: before.id, classification};
        }
        if (classification === "provider-preflight-stale" && before.id === "S12") {
          const recovery = resolvedFailure.recovery,
            freshness = (() => {
              try { return inspectMediaPreflightFreshness({root: this.root, episode: job.episode, nowMs: this.now()}); }
              catch { return {fingerprint: null, failures: ["freshness-unavailable"]}; }
            })(),
            observedBindings = Array.isArray(result.preflightBindings)
              ? [...new Set(result.preflightBindings.filter(value => typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value)))]
              : [],
            bindings = observedBindings.length ? observedBindings : freshness.failures.length ? freshness.failures : ["consumer-binding-unavailable"],
            storedFingerprint = String(result.preflightFingerprint || ""),
            fingerprint = /^[a-f0-9]{64}$/i.test(storedFingerprint) ? storedFingerprint.toLowerCase() : sha256Object({
              episode: job.episode,
              stage: before.id,
              classification,
              message: result.error || null,
              bindings,
              freshness: freshness.fingerprint,
            }),
            authority = readTerminalRepairAuthority(this.root, {gitHead: this.gitHead}),
            attempts = job.state?.providerPreflightRetryAttempts || {};
          if (!recovery || recovery.kind !== "refresh-prerequisite-before-retry") {
            this.persist(dir, job, {status: "failed-nonretryable", failure: {classification, stage: before.id, message: result.error || "stale preflight recovery policy is missing", gateDiagnostic, recordedAt: this.timestamp()}});
            this.releaseLease(dir, "provider-preflight-refresh-evidence-invalid");
            return {status: "failed-nonretryable", stage: before.id, reason: "stale preflight recovery policy is missing or malformed"};
          }
          const used = Number(attempts[fingerprint]?.attempts || 0), requestedAt = this.timestamp(), attempt = used + 1,
            failure = {
              classification,
              stage: before.id,
              message: result.error || "media provider preflight is stale",
              gateDiagnostic,
              preflightFingerprint: fingerprint,
              preflightBindings: bindings,
              recordedAt: requestedAt,
              engineContract: authority.manifest?.commit ? {commit: authority.manifest.commit, gatePinnedAt: authority.manifest.pinnedAt || null} : null,
            };
          if (used >= recovery.maxAttemptsPerFingerprint) {
            this.persist(dir, job, {
              status: "failed-nonretryable",
              failure,
              deferredWorker: null,
              providerPreflightRetry: {status: "exhausted", fingerprint, stage: before.id, refreshStage: recovery.refreshStage, attempt: used},
              providerPreflightRetryAttempts: {...attempts, [fingerprint]: {...attempts[fingerprint], attempts: used, status: "exhausted"}},
            });
            this.releaseLease(dir, "provider-preflight-refresh-bound-reached");
            return {status: "failed-nonretryable", stage: before.id, reason: "bounded S08 refresh attempts exhausted for this stale-preflight fingerprint"};
          }
          this.persist(dir, job, {
            status: "claimed",
            failure,
            deferredWorker: null,
            providerPreflightRetry: {status: "refresh-pending", fingerprint, stage: before.id, refreshStage: recovery.refreshStage, attempt, requestedAt, source: "typed-consumer-failure"},
            providerPreflightRetryAttempts: {...attempts, [fingerprint]: {attempts: attempt, requestedAt, status: "refresh-pending"}},
          });
          return {status: "progressed", stage: before.id, nextStage: recovery.refreshStage, providerPreflightRefresh: true, fingerprint};
        }
        const providerRetry = resolvedFailure.class === "transient",
          hostBlocker = resolvedFailure.class === "infrastructure" && classification === "quota-blocked" ? (result.blocker || probeHostCapabilities().blocker) : null,
          next = {
            retries: providerRetry ? counters.retries + 1 : counters.retries,
            noProgress: counters.noProgress,
            ...(retryIdentity ? { retryIdentity } : {}),
          },
          status = resolvedFailure.class === "infrastructure" ? "blocked-infrastructure"
            : resolvedFailure.class === "input-config" ? "failed-nonretryable"
            : statusForFailure(classification);
        const authority = readTerminalRepairAuthority(this.root, {gitHead: this.gitHead});
        const providerlessPreflight = providerRetry && !result.provider &&
          (before.persistentSupervisor?.workflow || before.outerSupervisor?.workflow || []).some(step => step?.kind === "provider-preflight");
        const providerlessAttempt = providerlessPreflight
          ? Math.max(1, Number(job.state?.deferredWorker?.providerlessAttempts || 0) + 1)
          : 1;
        const nextEligibleAt = providerRetry
          ? nextProviderEligibleAt(this.root, {
            explicitAt: result.nextEligibleAt,
            provider: result.provider,
            nowMs: this.now(),
            providerlessAttempt: providerlessPreflight ? providerlessAttempt : 1,
          })
          : null;
        this.persist(dir, job, {
          status: providerRetry ? "claimed" : status,
          ...(providerRetry
            ? {
              deferredWorker: {
                status: "deferred-rate-limit",
                nextEligibleAt,
                provider: result.provider || null,
                deferClass: result.deferClass || "rate-limit",
                ...(providerlessPreflight ? {providerlessAttempts: providerlessAttempt} : {}),
                reason: result.reason || "provider retryable failure",
                recordedAt: this.timestamp(),
              },
            }
            : {deferredWorker: null}),
          ...(hostBlocker ? {
            blockedExternal: {
              kind: "host-capability",
              fingerprint: hostBlocker.fingerprint || null,
              capability: hostBlocker.capability || "shared production state",
              path: hostBlocker.path || null,
              remediation: hostBlocker.remediation || "Fix the shared production-state capability, then resume autopilot.",
              firstSeenAt: job.state?.blockedExternal?.fingerprint === hostBlocker.fingerprint ? (job.state.blockedExternal.firstSeenAt || this.timestamp()) : this.timestamp(),
              lastSeenAt: this.timestamp(),
              nextProbeAt: new Date(this.now() + 15 * 60 * 1000).toISOString(),
            },
          } : {blockedExternal: null}),
          counters: { ...(job.state?.counters || {}), [before.id]: next },
          failure: {
            classification,
            stage: before.id,
            message: result.error,
            gateDiagnostic,
            provider: result.provider || null,
            deferClass: result.deferClass || null,
            recordedAt: this.timestamp(),
            engineContract: authority.manifest?.commit
              ? {commit: authority.manifest.commit, gatePinnedAt: authority.manifest.pinnedAt || null}
            : null,
          },
        });
        job = json(path.join(dir, "job.json"));
        const scheduledNextEligibleAt = job.state?.failureDisposition?.nextEligibleAt || nextEligibleAt;
        if (resolvedFailure.class === "input-config" || (resolvedFailure.class === "control-flow" && job.state?.status === "failed-nonretryable")) {
          const cursorAfterFailure = this.refreshCursorAfterTerminalFailure({dir, job, boundary: before, reason: "supervisor terminal failure"});
          if (!cursorAfterFailure.ok) return {status: "failed-nonretryable", stage: before.id, reason: cursorAfterFailure.reason, primaryReason: "supervisor terminal failure"};
        }
        if (providerRetry) {
          const circuitOpen = job.state?.status === "blocked-transient-circuit";
          if (relinquishOnEngineNotReady && classification === "engine-not-ready") {
            const release = this.releaseLease(dir, classification);
            if (release) return {status: "relinquished", reason: classification, release};
          }
          return {
            status: circuitOpen ? "blocked-transient-circuit" : "deferred-rate-limit",
            nextStage: before.id,
            nextEligibleAt: scheduledNextEligibleAt,
            provider: result.provider || null,
            deferClass: result.deferClass || "rate-limit",
            reason: result.reason || "provider retryable failure",
            stagesProgressed: job.state?.stagesProgressed || [],
          };
        }
        if (["infrastructure", "engine-defect", "creative-quality", "policy-rights"].includes(resolvedFailure.class)) {
          const failureDisposition = job.state?.failureDisposition || {};
          if (relinquishOnEngineNotReady && classification === "engine-not-ready") {
            const release = this.releaseLease(dir, classification);
            if (release) {
              this.persist(dir, job, {leaseRelease: {...release, recordedAt: this.timestamp(), handoff: "owner-controlled"}});
              return {status: "relinquished", reason: classification, release};
            }
          }
          this.releaseLease(dir, failureDisposition.class || resolvedFailure.class);
          return {status: job.state?.status || status, stage: before.id, reason: failureDisposition.unblockCondition || result.error || classification, repairId: failureDisposition.repairId || null};
        }
        return { status };
      }
      const next = {
        retries: 0,
        noProgress: advanced ? 0 : counters.noProgress + 1,
        ...(retryIdentity ? { retryIdentity } : {}),
        ...(this.adoptedReleaseEngineTreeHash() ? {noProgressEngineTreeHash: this.adoptedReleaseEngineTreeHash()} : {}),
      };
      if (next.noProgress >= policy.noProgressLimit) {
        this.persist(dir, job, {
          status: "repair-required",
          counters: { ...(job.state?.counters || {}), [before.id]: next },
          failure: {
            classification: "episode-repairable",
            stage: before.id,
            message: "successful action did not advance canonical recovery",
          },
        });
        return { status: "repair-required", reason: "no-progress-limit" };
      }
      if (advanced && (!before.phaseSteps || !before.phaseSteps.includes(after?.id)) && typeof this.executor.refreshCursor === "function") {
        const cursorAfter = this.executor.refreshCursor({
          root: this.root,
          episode: job.episode,
          boundary: after,
        });
        if (!cursorAfter?.ok) {
          this.persist(dir, job, {
            status: "repair-required",
            unownedBoundary: null,
            counters: { ...(job.state?.counters || {}), [before.id]: next },
            failure: {
              classification: cursorAfter?.classification || "engine-not-ready",
              stage: after?.id || before.id,
              completedStage: before.id,
              message: cursorAfter?.error || "episode cursor refresh failed after boundary execution",
              recordedAt: this.timestamp(),
            },
            lastProgressStage: before.id,
          });
          return { status: "repair-required", reason: "cursor-refresh-after-boundary", stage: before.id };
        }
      }
      if (typedFrontierConsumed) {
        try { fs.rmSync(path.join(this.root, "assets", "history", "_review", "typed_frontier_review.json"), {force: true}); } catch { /* the marker is only a bounded review hint */ }
      }
      this.persist(dir, job, {
        status: "claimed",
        unownedBoundary: null,
        counters: { ...(job.state?.counters || {}), [before.id]: next },
        failure: null,
        failureDisposition: null,
        blockedExternal: null,
        lastProgressStage: advanced ? before.id : job.state?.lastProgressStage,
        ...(before.id === job.state?.providerPreflightRetry?.stage && job.state?.providerPreflightRetry?.status === "ready" ? {providerPreflightRetry: null} : {}),
        reasoningRuns: [
          ...(job.state?.reasoningRuns || []),
          ...(result.reasoningRuns || []),
        ],
      });
      return {
        status: advanced ? "progressed" : "no-progress",
        stage: before.id,
        nextStage: after?.id || null,
        ...(advanced && before.phaseId ? {phaseId: before.phaseId, phaseContinues: nextPhaseId === before.phaseId, phaseCompleted: nextPhaseId !== before.phaseId ? before.phaseId : null} : {}),
      };
    } finally {
      this.heartbeat(dir);
    }
  }
}
