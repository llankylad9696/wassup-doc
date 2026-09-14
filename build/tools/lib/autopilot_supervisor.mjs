import crypto from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {renderStageStatus} from "./stage_journal.mjs";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {safeName} from "./files.mjs";
import { commandFor } from "./recovery_resolver.mjs";
import { validateProjectClose } from "./delivery_integrity.mjs";
import { validateProfilePackReceipt } from "./profile_pack_receipt.mjs";
import { isRealProductionProofCandidate, updateProductionProof } from "./production_proof.mjs";
import { spawnSync } from "node:child_process";
import { resolveCodexLauncher } from "./codex_launcher.mjs";
export { resolveCodexLauncher } from "./codex_launcher.mjs";
import { inspectGateIntegrity, GATE_FILES, GATE_FILES_AUTO } from "./gate_integrity.mjs";
import { classifyExpansionRequest, EXPANSION_REQUEST_STATE } from "./review_frontier.mjs";
import { probeHostCapabilities } from "./host_capabilities.mjs";
import { terminalPartialRecoveryEligibility } from "./terminal_review_recovery.mjs";
import { attemptCoverageErrors, expectedAttempts, minimumComparisons } from "./sourcing_policy.mjs";
import { computeBatchHash } from "./batch_hash.mjs";
import { assignGlobally, semanticPassGraph } from "./selection_graph.mjs";
import { effectiveActionRequirement } from "./action_intent.mjs";
import { claimWorkOrder, completeWorkOrder, deferWorkOrder, ensureWorkOrders, failWorkOrder, requeuePreEgressSourceWorkOrder, makeWorkOrder, readyWorkOrders, reconcileWorkOrders, sealS15Frontier, syncS15WorkOrders, syncWorkflowWorkOrders, loadWorkOrderStore, WorkOrderState } from "./work_orders.mjs";
import { mediaReviewTransmissionAuthority, PRODUCTION_RECOVERY_CAPABILITY } from "./build_delegation.mjs";
import { TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE, claimTargetedSourceReplenishmentRecovery, createOrResumeTargetedSourceReplenishmentRecovery, readTargetedSourceReplenishmentRecovery, resolveActiveTargetedSourceReviewOperation, targetedSourceReplenishmentScopeFromRecovery, updateTargetedSourceReplenishmentRecovery } from "./targeted_source_replenishment_recovery.mjs";
import { S15_EXACT_CONTINUATION_CONTRACT, S15_EXACT_CONTINUATION_REASON, activateExactS15ContinuationMarkers, rebindExactS15SummarySeal, validateExactS15Continuation } from "./s15_recovery_activation.mjs";
import { S15_RECOVERY_CONTINUATION_BATCH, S15_RECOVERY_CONTINUATION_EPISODE, S15_RECOVERY_CONTINUATION_FRONTIER, S15_RECOVERY_CONTINUATION_ID, S15_RECOVERY_CONTINUATION_PATH, S15_RECOVERY_CONTINUATION_PURPOSE, S15_RECOVERY_PROVIDER_ROUTE, legacyGroceryEp002RecoveryScopeEligible, validateS15RecoveryManifestIdentity, writeS15RecoveryContinuation } from "./s15_recovery_continuation.mjs";
import { sealS15MissingReviewScope, sealedExactFrontierMayProceedProviderFree } from "./s15_exact_review_scope.mjs";
import {
  S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH,
  S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES,
  s15DeficiencySuccessorConflictCore,
  prepareS15DeficiencySuccessor,
  validateS15DeficiencySuccessorPreparation,
  writeS15DeficiencySuccessorPreparation,
  sealS15DeficiencySourceQueries,
  proveS15DeficiencySourceQueries,
  activateS15DeficiencySourceQueries,
} from "./s15_deficiency_successor.mjs";
import { s15ExactCanonicalSha256, s15ExactParentAssignmentSha256 } from "./s15_exact_assignment_merge.mjs";
import { loadEnv } from "./env.mjs";
import { geminiBucketSetDigest, geminiConfiguredKeyBucketPairs } from "./llm_client.mjs";
import { buildS15RestoredResidualPlan, persistS15RestoredResidualDispatchSummary } from "./s15_restored_residual_plan.mjs";
import { prepareS15CurrentBatchContinuation } from "./s15_current_batch_continuation.mjs";
import { lookupLedgerVerdictsByContent } from "./media_review_ledger.mjs";
import { build1QualificationFixtureReviewNoEgressEligibility } from "./build1_qualification_fixture_media_review.mjs";
import { readS15MaterializationFollowupDispatch, s15MaterializationFollowupDispatchPath } from "./s15_materialization_followup_dispatch.mjs";
import {
  buildReviewAdmissibilityManifest,
  buildReviewExecutionManifest,
  buildSelectionProjectionManifest,
  executionContractSha256,
  reviewAdmissibilityContractSha256,
  selectionProjectionSha256,
} from "./review_contract_identity.mjs";
import { BUILD1_PARALLELISM_POLICY, BUILD1_SCOPE, build1InheritanceConflict, normalizeBuild1Envelope, isBuild1LikeTask, isBuild1Scoped, isDeterministicWork, extractBuild1Authority, validateBuild1Task, build1ExecutionMetadata, isAllowedBuild1Worker } from "./build1_sol_authority.mjs";
import { workflowStepCheckpointState } from "./workflow_resume_cursor.mjs";

export {resolveActiveTargetedSourceReviewOperation};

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
  const providers = new Set(["alibaba", "gemini"]);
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

const iso = () => new Date().toISOString();
// Control-plane JSON may originate in Windows PowerShell, which commonly writes a
// UTF-8 BOM. Accept exactly one leading BOM; leave all other JSON semantics to
// JSON.parse so malformed input still fails closed.
export const readJson = (file) => {
  const raw = fs.readFileSync(file, "utf8");
  return JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
};
const json = readJson;
const sha = (file) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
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

// Once the exact continuation has been activated, terminalRecovery is historical receipt
// evidence and may retain the hash from the pre-rebind manifest.  The activated progress record
// is the current checkpoint, but it is trusted only after independently matching the current
// manifest's immutable episode/S15 identity.  Legacy Grocery EP002 manifests keep their original
// fixed identity; fresh continuations carry a derived workspace-bound identity. This projection never widens or reconstructs a
// frontier; it only supplies the identity needed to bind the workflow wrapper to the already
// validated exact DAG.  Foreign, malformed, or hash-drifting progress returns null so callers
// can fail closed before synchronizing a generic RUN_STAGE_WORKFLOW row.
export function exactS15WorkflowIdentity({root = process.cwd(), job} = {}) {
  const state = job?.state || {};
  const receipt = state.terminalRecovery || {};
  const progress = state.terminalRecoveryProgress || {};
  if (!/^EP\d{3,}$/.test(String(job?.episode || "")) || receipt.reason !== S15_EXACT_CONTINUATION_REASON || !progress.activatedAt) return null;
  const receiptPath = String(receipt.manifestPath || "").replaceAll("\\", "/");
  const progressPath = String(progress.manifestPath || "").replaceAll("\\", "/");
  if (receiptPath && progressPath && receiptPath !== progressPath) return null;
  const manifestPath = progressPath || receiptPath;
  if (!manifestPath) return null;
  try {
    const absoluteRoot = path.resolve(root);
    const file = path.resolve(root, manifestPath);
    if (file !== absoluteRoot && !file.startsWith(`${absoluteRoot}${path.sep}`)) return null;
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
    const manifest = readJson(file);
    const manifestSha256 = sha(file);
    const progressToken = String(progress.recoveryToken || "");
    const receiptToken = String(receipt.recoveryToken || "");
    const manifestToken = String(manifest.recoveryToken || "");
    const priorProgressPair = [...(state.terminalRecoveryHistory || [])].some(entry =>
      entry?.reason === S15_EXACT_CONTINUATION_REASON && entry?.recoveryToken === progressToken &&
      entry?.manifestSha256 === progress.manifestSha256 && entry?.recoveryId === progress.recoveryId &&
      entry?.frontierDigest === progress.frontierDigest && entry?.batchHash === progress.batchHash);
    const freshExactContinuation = Boolean(
      progressToken && receiptToken && manifestToken && manifestToken !== progressToken &&
      ((progressToken === receiptToken) || (receiptToken === manifestToken && priorProgressPair)) &&
      manifest.status === "prepared" && Array.isArray(manifest.workOrders?.ids) && manifest.workOrders.ids.length,
    );
    // A canonical exact continuation compiler may publish a fresh token after an earlier
    // activation failed before the outer job receipt was updated. Reconcile that scoped DAG
    // instead of treating the stale progress record as foreign. Arbitrary token edits remain
    // rejected because the old receipt/progress pair, exact summary seal, and a ready current
    // S15 order must all agree before this transition is accepted.
    if (String(progress.manifestSha256 || "").toLowerCase() !== manifestSha256 && !freshExactContinuation) return null;
    const manifestIdentity = validateS15RecoveryManifestIdentity({root, job, manifest});
    if (manifest.schemaVersion !== 1 || manifest.kind !== "s15-exact-recovery-continuation" ||
        !["prepared", "activated"].includes(manifest.status) || manifest.episode !== job.episode ||
        manifest.stage !== "S15" || manifest.purpose !== S15_RECOVERY_CONTINUATION_PURPOSE || !manifestIdentity.ok ||
        !/^[a-f0-9]{64}$/i.test(String(manifest.batchHash || "")) ||
        !/^[A-Za-z0-9._:-]{8,200}$/.test(String(manifest.recoveryToken || ""))) return null;
    const fields = ["batchHash", "recoveryId", "recoveryToken", "purpose", "frontierDigest"];
    for (const field of ["recoveryId", "frontierDigest"]) {
      if (String(progress[field] || "") !== String(manifest[field])) return null;
    }
    if (!freshExactContinuation && progressToken !== manifestToken) return null;
    for (const field of ["batchHash", "purpose"]) {
      if (progress[field] != null && String(progress[field]) !== String(manifest[field])) return null;
    }
    // The prior terminal receipt is immutable history.  Its token (like its hash) may belong to
    // the consumed pre-rebind continuation, so compare only the scope fields that must remain
    // attached to this episode/batch; the activated progress record owns the current token.
    for (const field of ["batchHash", "recoveryId", "purpose", "frontierDigest"]) {
      if (receipt[field] != null && String(receipt[field]) !== String(manifest[field])) return null;
    }
    if (freshExactContinuation) {
      const summarySeal = rebindExactS15SummarySeal({root, manifest});
      if (!summarySeal.ok) return null;
      const store = loadWorkOrderStore({root, episode: job.episode, jobId: job.jobId});
      const orders = manifest.workOrders.ids.map(id => store.orders?.[id]).filter(Boolean);
      const readyCurrent = orders.some(order => order.stage === "S15" && order.inputs?.recoveryToken === manifestToken &&
        order.inputs?.recoveryId === manifest.recoveryId && order.status === WorkOrderState.READY && order.type !== "RUN_STAGE_WORKFLOW");
      if (orders.length !== manifest.workOrders.ids.length || !readyCurrent) return null;
    }
    return Object.fromEntries(fields.map(field => [field, manifest[field]]));
  } catch { return null; }
}

// A sealed exact continuation may finish after its provider authority has closed, but only when
// the current read-only dispatch summary proves that no external inference remains.  This is a
// read-only supervisor preflight: it independently re-reads the summary, checks its manifest
// identity/hash, recomputes the evidence/exclusion projection, and refuses stale/foreign or
// partially drained summaries.  In particular, a summary's zero count is not trusted by itself;
// every unit must carry admissible hash-bound evidence (including temporal provenance) or an
// active canonical exact-edge exclusion.  Non-exact/active continuations return false so the
// existing typed transmission defer remains authoritative.
export function s15ExactProviderFreeContinuationEligibility({root = process.cwd(), manifest = null, checked = null, job = null} = {}) {
  try {
    const currentManifest = manifest || checked?.manifest || (() => {
      const relative = String(job?.state?.terminalRecoveryProgress?.manifestPath || job?.state?.terminalRecovery?.manifestPath || "").replaceAll("\\", "/");
      if (!relative) return null;
      const base = path.resolve(root);
      const file = path.resolve(root, relative);
      if (file !== base && !file.startsWith(`${base}${path.sep}`) || !fs.existsSync(file)) return null;
      return readJson(file);
    })();
    const manifestIdentity = validateS15RecoveryManifestIdentity({root, job: job || {episode: currentManifest?.episode}, manifest: currentManifest});
    if (!currentManifest || currentManifest.kind !== "s15-exact-recovery-continuation" || !/^EP\d{3,}$/.test(String(currentManifest.episode || "")) || currentManifest.stage !== "S15" || currentManifest.purpose !== S15_RECOVERY_CONTINUATION_PURPOSE || !manifestIdentity.ok)
      return {eligible: false, reason: "provider-free continuation requires the current exact episode/S15 manifest"};
    const seal = currentManifest.exactFrontier;
    if (!seal || seal.kind !== "s15-exact-dispatch-summary-seal-v1" || !/^[a-f0-9]{64}$/i.test(String(seal.summarySha256 || "")) || !seal.summaryPath)
      return {eligible: false, reason: "provider-free continuation requires a sealed exact dispatch summary"};
    const base = path.resolve(root);
    const summaryFile = path.resolve(root, String(seal.summaryPath));
    if (summaryFile !== base && !summaryFile.startsWith(`${base}${path.sep}`) || !fs.existsSync(summaryFile) || !fs.statSync(summaryFile).isFile())
      return {eligible: false, reason: "provider-free continuation dispatch summary is missing or foreign"};
    const summarySha256 = sha(summaryFile);
    if (summarySha256 !== String(seal.summarySha256).toLowerCase())
      return {eligible: false, reason: "provider-free continuation dispatch summary seal is stale"};
    const summary = checked?.evidence?.exactFrontier?.summary || readJson(summaryFile);
    if (summary.status !== "read-only-plan" || summary.episode !== currentManifest.episode || summary.stage !== currentManifest.stage || summary.batchHash !== currentManifest.batchHash || summary.recoveryId !== currentManifest.recoveryId || summary.frontierDigest !== currentManifest.frontierDigest || !Array.isArray(summary.units))
      return {eligible: false, reason: "provider-free continuation dispatch summary identity is foreign"};
    if (Number(summary.counts?.unitsActuallyRequiringNewExternalInference) !== 0)
      return {eligible: false, reason: "provider-free continuation summary still requires external inference"};
    const allocationRows = [...(currentManifest.queues?.ambiguousReview || []), ...(currentManifest.queues?.actionWindow || [])];
    const pairs = allocationRows.flatMap(row => (Array.isArray(row?.candidateIds) ? row.candidateIds : []).map(candidateId => ({name: row?.allocationId || row?.name, allocationId: row?.allocationId || row?.name, candidateId})));
    const pairKeys = [...new Set(pairs.map(pair => `${String(pair.allocationId || "")}\u0000${String(pair.candidateId || "")}`))].sort();
    const summaryKeys = [...new Set(summary.units.flatMap(unit => (Array.isArray(unit?.allocationIds) ? unit.allocationIds : []).map(allocationId => `${String(allocationId || "")}\u0000${String(unit?.candidateId || "")}`)))].sort();
    if (pairKeys.length !== summaryKeys.length || pairKeys.some((key, index) => key !== summaryKeys[index]))
      return {eligible: false, reason: "provider-free continuation manifest pairs do not match the current summary units"};
    if (seal.pairCount != null && Number(seal.pairCount) !== pairKeys.length)
      return {eligible: false, reason: "provider-free continuation pair count seal is stale"};
    const pairDigest = crypto.createHash("sha256").update(JSON.stringify(pairKeys)).digest("hex");
    if (seal.pairDigest && String(seal.pairDigest).toLowerCase() !== pairDigest)
      return {eligible: false, reason: "provider-free continuation pair digest seal is stale"};
    let verifierExclusions = null;
    const selectionRelative = String(currentManifest.source?.selections || "assets/history/_review/selections.json");
    const selectionFile = path.resolve(root, selectionRelative);
    if (selectionFile !== base && !selectionFile.startsWith(`${base}${path.sep}`) || !fs.existsSync(selectionFile))
      return {eligible: false, reason: "provider-free continuation verifier exclusion checkpoint is missing"};
    const selections = readJson(selectionFile);
    verifierExclusions = selections?.verifierExclusions || null;
    const scope = sealS15MissingReviewScope({summary, episode: currentManifest.episode, stage: currentManifest.stage, batchHash: currentManifest.batchHash, recoveryId: currentManifest.recoveryId, frontierDigest: currentManifest.frontierDigest, pairs, verifierExclusions});
    if (!scope.ok)
      return {eligible: false, reason: scope.reason || "provider-free continuation exact scope is invalid"};
    const units = Array.isArray(summary.units) ? summary.units : [];
    const evidenceComplete = units.every(unit => {
      const evidence = Array.isArray(unit?.evidenceSources) && unit.evidenceSources.length > 0;
      const admissible = unit?.evidenceValidation?.admissible === true && (unit?.capability !== "temporal-video-review" || unit?.evidenceValidation?.temporalProvenanceAdmissible === true);
      const allocationIds = Array.isArray(unit?.allocationIds) ? unit.allocationIds.map(value => String(value || "")).filter(Boolean) : [];
      const excluded = Boolean(unit?.verifierExcluded) && scope.excludedPairs.some(pair => allocationIds.includes(String(pair?.allocationId || pair?.name || "")) && pair.candidateId === String(unit?.candidateId || "") && pair.reviewContract === String(unit?.reviewContract || "") && pair.artifactHash === String(unit?.artifactHash || "").toLowerCase());
      return (evidence && admissible) || excluded;
    });
    if (!evidenceComplete)
      return {eligible: false, reason: "provider-free continuation has an active or inadmissible exact review unit", counts: scope.counts};
    const reviewNames = [...scope.idsByName.keys()];
    const providerFree = sealedExactFrontierMayProceedProviderFree({frontierOnly: true, scope, reviewNames});
    return providerFree
      ? {eligible: true, reason: "sealed exact S15 continuation is fully drained provider-free", summarySha256, scope, counts: scope.counts}
      : {eligible: false, reason: "provider-free continuation exact scope still contains active missing units", counts: scope.counts};
  } catch (error) {
    return {eligible: false, reason: error?.message || "provider-free continuation preflight failed"};
  }
}

// A provider-free exact continuation can still leave the deterministic global solver
// incomplete (for example because a preserved winner conflicts with another current
// allocation).  That is a typed solver residual, not permission to rebuild a generic
// S12-S14 quality-gap frontier.  Project only unresolved names that are members of the
// activated continuation's immutable allocation rows.  Consumers use this projection to
// park the exact DAG at its solver boundary without replaying the full candidate universe.
export function exactS15SolverResidualProjection({root = process.cwd(), manifest = null, selections = null, job = null} = {}) {
  try {
    const currentManifest = manifest || (() => {
      const relative = String(job?.state?.terminalRecoveryProgress?.manifestPath || job?.state?.terminalRecovery?.manifestPath || S15_RECOVERY_CONTINUATION_PATH).replaceAll("\\", "/");
      const file = path.resolve(root, relative);
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
      return readJson(file);
    })();
    const manifestIdentity = validateS15RecoveryManifestIdentity({root, job: job || {episode: currentManifest?.episode}, manifest: currentManifest});
    if (!currentManifest || currentManifest.kind !== "s15-exact-recovery-continuation" || !/^EP\d{3,}$/.test(String(currentManifest.episode || "")) || currentManifest.stage !== "S15" || currentManifest.purpose !== S15_RECOVERY_CONTINUATION_PURPOSE || !manifestIdentity.ok)
      return {eligible: false, reason: "solver residual requires the current exact episode/S15 continuation"};
    const selectionRelative = String(currentManifest.source?.selections || "assets/history/_review/selections.json");
    const base = path.resolve(root), selectionFile = path.resolve(root, selectionRelative);
    if (selectionFile !== base && !selectionFile.startsWith(`${base}${path.sep}`) || !fs.existsSync(selectionFile) || !fs.statSync(selectionFile).isFile())
      return {eligible: false, reason: "solver residual selection checkpoint is missing or foreign"};
    const selectionDoc = selections || readJson(selectionFile);
    const assignment = selectionDoc?.assignmentState;
    if (String(selectionDoc?.batchHash || "") !== String(currentManifest.batchHash || "") || (assignment?.candidateBatchHash != null && String(assignment.candidateBatchHash) !== String(currentManifest.batchHash || "")))
      return {eligible: false, reason: "solver residual selection checkpoint belongs to a foreign candidate batch"};
    if (!assignment || assignment.status !== "INCOMPLETE" || !Array.isArray(assignment.unresolved))
      return {eligible: false, reason: "solver residual requires a current INCOMPLETE assignment checkpoint"};
    const exactNames = [...new Set([
      ...(Array.isArray(currentManifest.queues?.ambiguousReview) ? currentManifest.queues.ambiguousReview : []),
      ...(Array.isArray(currentManifest.queues?.actionWindow) ? currentManifest.queues.actionWindow : []),
    ].map(row => String(row?.allocationId || row?.name || "").trim()).filter(Boolean))].sort();
    const exactNameSet = new Set(exactNames);
    const unresolved = [...new Set(assignment.unresolved.map(value => String(value || "").trim()).filter(Boolean))].sort();
    const residualNames = unresolved.filter(name => exactNameSet.has(name));
    const outOfScopeNames = unresolved.filter(name => !exactNameSet.has(name));
    if (!residualNames.length)
      return {eligible: false, reason: "solver residual has no unresolved allocation in the sealed exact continuation", exactNames, unresolved};
    const details = assignment.unresolvedDetails && typeof assignment.unresolvedDetails === "object" ? assignment.unresolvedDetails : {};
    const residualDetails = Object.fromEntries(residualNames.map(name => [name, details[name] || {reason: "review_not_completed", detail: "exact solver did not prove a final assignment"}]));
    return {
      eligible: true,
      reason: "sealed exact continuation has a deterministic solver residual",
      batchHash: currentManifest.batchHash,
      recoveryId: currentManifest.recoveryId,
      recoveryToken: currentManifest.recoveryToken,
      frontierDigest: currentManifest.frontierDigest,
      exactNames,
      unresolved,
      residualNames,
      outOfScopeNames,
      residualDetails,
      selectionPath: selectionRelative.replaceAll("\\", "/"),
    };
  } catch (error) {
    return {eligible: false, reason: error?.message || "solver residual projection failed"};
  }
}

/**
 * Read-only eligibility projection for the one proven S15 source deficiency.
 *
 * This is deliberately a control-plane seam, not a source or provider action.  It accepts
 * only the current exact continuation after its manifest, dispatch summary, candidate batch,
 * and selection checkpoint have all been rehashed from disk.  The returned intent contains the
 * six zero-edge residuals plus the two ownership-conflict alternatives; all other unresolved
 * allocations remain explicitly out of scope.  Legacy targeted-source recovery markers are
 * rejected so this projection cannot reopen S12-S14/history widening.
 */
export function s15SolverSourceDeficiencyEligibility({root = process.cwd(), job} = {}) {
  const state = job?.state || {};
  const legacyRecovery = String(state.terminalRecovery?.reason || "");
  const legacyContract = String(state.terminalRecovery?.recoveryContract || "");
  const legacyMarkerActive = marker => {
    if (!marker || typeof marker !== "object") return false;
    const status = String(marker.status || "").trim().toLowerCase();
    // Completed receipts are immutable history and must not block the new exact successor.
    // Any other marked state (including an untyped marker) remains on the legacy path and is
    // rejected so a pending/failed targeted-source operation cannot be silently replayed here.
    return !/^completed(?:-|$)/.test(status);
  };
  const legacyTargeted = /targeted source|source-refresh/i.test(legacyRecovery) ||
    ["s15-targeted-source-replenishment-v1", "s15-targeted-source-replenishment-continuation-v1"].includes(legacyContract) ||
    legacyMarkerActive(state.qualityGapRecovery?.targetedSourceReplenishment) ||
    legacyMarkerActive(state.qualityGapRecovery?.targetedSourceReplenishmentContinuation);
  if (legacyTargeted) return null;
  if (!/^EP\d{3}$/.test(String(job?.episode || "")) || state.lastProgressStage !== "S14" ||
      state.deferredWorker?.status !== "deferred-exact-solver-circuit" ||
      state.qualityGapRecovery?.typedRecovery?.status !== "solver-residual-circuit") return null;
  if (state.terminalRecovery?.reason !== S15_EXACT_CONTINUATION_REASON ||
      state.terminalRecovery?.purpose !== S15_RECOVERY_CONTINUATION_PURPOSE && state.terminalRecovery?.purpose != null) return null;

  const absoluteRoot = path.resolve(root);
  const readBound = (relative, expected, label) => {
    const normalized = norm(relative);
    if (!normalized || normalized.includes("..")) throw new Error(`${label} path is foreign`);
    const file = path.resolve(root, normalized);
    if (file === absoluteRoot || !file.startsWith(`${absoluteRoot}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile())
      throw new Error(`${label} is missing`);
    const actual = sha(file);
    if (expected != null && (!/^[a-f0-9]{64}$/i.test(String(expected || "")) || actual !== String(expected).toLowerCase()))
      throw new Error(`${label} hash drifted`);
    return {path: normalized, sha256: actual, value: readJson(file)};
  };
  const sortedUnique = values => [...new Set((Array.isArray(values) ? values : []).map(value => String(value || "").trim()).filter(Boolean))].sort();
  const digest = value => crypto.createHash("sha256").update(JSON.stringify((function canonicalize(input) {
    if (Array.isArray(input)) return input.map(canonicalize);
    if (input && typeof input === "object") return Object.fromEntries(Object.keys(input).sort().map(key => [key, canonicalize(input[key])]));
    return input;
  })(value))).digest("hex");
  const exactResiduals = [...S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES].sort();
  const allowAllocationIds = [...new Set([
    ...exactResiduals,
    s15DeficiencySuccessorConflictCore.left.allocationId,
    s15DeficiencySuccessorConflictCore.right.allocationId,
  ])].sort();
  try {
    const receipt = state.terminalRecovery || {};
    const progress = state.terminalRecoveryProgress || {};
    const manifestPath = norm(progress.manifestPath || receipt.manifestPath);
    if (!manifestPath || (receipt.manifestPath && norm(receipt.manifestPath) !== manifestPath) ||
        progress.manifestSha256 !== receipt.manifestSha256 ||
        progress.recoveryId !== receipt.recoveryId || progress.recoveryToken !== receipt.recoveryToken ||
        progress.frontierDigest !== receipt.frontierDigest || progress.batchHash !== receipt.batchHash)
      return null;
    const parentFile = readBound(manifestPath, progress.manifestSha256, "exact parent manifest");
    const parentManifest = parentFile.value;
    if (parentManifest?.schemaVersion !== 1 || parentManifest.kind !== "s15-exact-recovery-continuation" ||
        !["prepared", "activated"].includes(parentManifest.status) || parentManifest.episode !== job.episode ||
        parentManifest.stage !== "S15" || parentManifest.purpose !== "candidate-review" ||
        parentManifest.batchHash !== receipt.batchHash || parentManifest.recoveryId !== receipt.recoveryId ||
        parentManifest.recoveryToken !== receipt.recoveryToken ||
        String(parentManifest.frontierDigest || "").toLowerCase() !== String(receipt.frontierDigest || "").toLowerCase()) return null;
    const summarySeal = parentManifest.exactFrontier;
    if (!summarySeal || !/^s15-exact-dispatch-summary-seal-v\d+$/i.test(String(summarySeal.kind || ""))) return null;
    const summaryFile = readBound(summarySeal.summaryPath, summarySeal.summarySha256, "exact parent dispatch summary");
    const summary = summaryFile.value;
    if (summary?.status !== "read-only-plan" || summary.episode !== job.episode || summary.stage !== "S15" ||
        summary.batchHash !== parentManifest.batchHash || summary.recoveryId !== parentManifest.recoveryId ||
        String(summary.frontierDigest || "").toLowerCase() !== String(parentManifest.frontierDigest || "").toLowerCase() ||
        summary.transmissionOpened === true || Number(summary.providerCalls || 0) !== 0 || !Array.isArray(summary.units)) return null;
    const candidatesPath = norm(parentManifest.source?.candidates || "assets/history/_review/candidates.json");
    const selectionsPath = norm(parentManifest.source?.selections || "assets/history/_review/selections.json");
    const candidatesFile = readBound(candidatesPath, null, "current candidates");
    const selectionsExpected = state.qualityGapRecovery?.selectionSha256 || null;
    // The exact continuation does not always carry a selection hash in its marker.  Rehash the
    // bytes unconditionally; the candidate/selection batch identities below are the durable seal.
    const selectionsFile = (() => {
      const file = path.resolve(root, selectionsPath);
      if (file === absoluteRoot || !file.startsWith(`${absoluteRoot}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error("current selections is missing");
      const actual = sha(file);
      if (selectionsExpected && actual !== String(selectionsExpected).toLowerCase()) throw new Error("current selections hash drifted");
      return {path: selectionsPath, sha256: actual, value: readJson(file)};
    })();
    const candidatesSha256 = candidatesFile.sha256;
    const selectionsSha256 = selectionsFile.sha256;
    const candidates = candidatesFile.value, selections = selectionsFile.value;
    if (candidates?.episode !== job.episode || candidates.batchHash !== parentManifest.batchHash ||
        selections?.episode && selections.episode !== job.episode || selections?.batchHash !== parentManifest.batchHash ||
        selections?.assignmentState?.candidateBatchHash && selections.assignmentState.candidateBatchHash !== parentManifest.batchHash) return null;
    const assignment = selections.assignmentState;
    if (!assignment || assignment.status !== "INCOMPLETE" || assignment.solverStatus !== "SEMANTIC_PASS_GRAPH_INFEASIBLE" || !Array.isArray(assignment.unresolved)) return null;
    const unresolved = sortedUnique(assignment.unresolved);
    const residualNames = sortedUnique(state.deferredWorker.residualNames);
    const outOfScopeNames = unresolved.filter(name => !exactResiduals.includes(name));
    if (JSON.stringify(residualNames) !== JSON.stringify(exactResiduals) ||
        exactResiduals.some(name => !unresolved.includes(name)) || outOfScopeNames.length !== 21 ||
        JSON.stringify(sortedUnique(state.deferredWorker.outOfScopeNames)) !== JSON.stringify(outOfScopeNames)) return null;
    const details = state.deferredWorker.residualDetails || state.qualityGapRecovery?.typedRecovery?.residualDetails || {};
    if (exactResiduals.some(name => details?.[name]?.reason !== "review_not_completed")) return null;
    const residualFingerprint = String(state.deferredWorker.residualFingerprint || "").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(residualFingerprint)) return null;
    const expectedResidualFingerprint = crypto.createHash("sha256").update(JSON.stringify({
      selectionSha256: selectionsSha256,
      recoveryId: parentManifest.recoveryId,
      recoveryToken: parentManifest.recoveryToken,
      frontierDigest: parentManifest.frontierDigest,
      residualNames,
      outOfScopeNames,
      residualDetails: details,
    })).digest("hex");
    if (expectedResidualFingerprint !== residualFingerprint) return null;
    const candidateFor = (allocationId, candidateId) => candidates.items?.[allocationId]?.candidates?.find(candidate => String(candidate?.id || "") === candidateId) || null;
    const artifactHashFor = candidate => String(candidate?.contentHash || candidate?.artifactHash || candidate?.reviewEvidence?.artifactSha256 || candidate?.reviewEvidence?.mediaSha256 || "").toLowerCase();
    const leftConflict = candidateFor(s15DeficiencySuccessorConflictCore.left.allocationId, "pexels:20410045");
    const rightConflict = candidateFor(s15DeficiencySuccessorConflictCore.right.allocationId, "pexels:20410045");
    if (!leftConflict || !rightConflict || artifactHashFor(leftConflict) !== S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH || artifactHashFor(rightConflict) !== S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH) return null;
    const solverGraph = {
      batchHash: parentManifest.batchHash,
      solverStatus: assignment.solverStatus,
      unresolved,
      unresolvedDetails: assignment.unresolvedDetails || {},
      bindingBeats: assignment.bindingBeats || null,
      conflictCore: s15DeficiencySuccessorConflictCore,
    };
    const solverGraphSha256 = digest(solverGraph);
    const parent = {
      manifestPath,
      manifestSha256: parentFile.sha256,
      batchHash: parentManifest.batchHash,
      recoveryId: parentManifest.recoveryId,
      recoveryToken: parentManifest.recoveryToken,
      frontierDigest: String(parentManifest.frontierDigest).toLowerCase(),
      dispatchSummaryPath: summaryFile.path,
      dispatchSummarySha256: summaryFile.sha256,
    };
    const current = {
      episode: job.episode,
      stage: "S15",
      batchHash: parentManifest.batchHash,
      candidatesSha256,
      selectionsSha256,
      residualFingerprint,
      solverGraphSha256,
      candidatesPath,
      selectionsPath,
      outOfScopeNames,
      parentAssignmentSha256: s15ExactParentAssignmentSha256(selections),
    };
    const proof = {
      solverStatus: assignment.solverStatus,
      batchHash: current.batchHash,
      candidatesSha256,
      selectionsSha256,
      residualFingerprint,
      solverGraphSha256,
      zeroEligibleNames: exactResiduals,
      outOfScopeNames,
      conflictCore: s15DeficiencySuccessorConflictCore,
      requiredNovelEdges: 1,
      adaptiveWidening: false,
    };
    const requirements = [
      ...exactResiduals.map(allocationId => ({requirementId: `singleton:${allocationId}`, kind: "singleton", allocationId, allocationIds: [allocationId], requiredNovelIndependentHashes: 1})),
      {requirementId: "conflict:any-of", kind: "conflict-any-of", allocationIds: [s15DeficiencySuccessorConflictCore.left.allocationId, s15DeficiencySuccessorConflictCore.right.allocationId], requiredNovelIndependentHashes: 1, prohibitedContentHashes: [S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH]},
    ];
    const sourceRequirements = exactResiduals.map(allocationId => {
      const record = candidates.items?.[allocationId] || {};
      const candidateRows = Array.isArray(record.candidates) ? record.candidates : [];
      return {
        requirementId: `singleton:${allocationId}`,
        allocationId,
        allocationIds: [allocationId],
        mediaType: String(record.mediaType || "image").toLowerCase(),
        mustShow: Array.isArray(record.mustShow) ? record.mustShow.slice() : [],
        mustAvoid: Array.isArray(record.mustAvoid) ? record.mustAvoid.slice() : [],
        visualIntent: String(record.visualIntent || record.intendedUse || record.narrativeContext || ""),
        actionRequirement: record.actionRequirement || null,
        priorCandidateIds: candidateRows.map(candidate => String(candidate?.id || "")).filter(Boolean).sort(),
        unusableCandidateHashes: candidateRows.map(artifactHashFor).filter(value => /^[a-f0-9]{64}$/.test(value)).sort(),
        prohibitedContentHashes: [S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH],
        minimumNewIndependentHashes: 1,
        zeroEdgeReason: details[allocationId]?.detail || "solver-proof-zero-eligible-edge",
        strategy: "free-first-bounded",
        networkAllowed: false,
      };
    });
    const conflictRecord = candidates.items?.[s15DeficiencySuccessorConflictCore.right.allocationId] || {};
    sourceRequirements.push({
      requirementId: "conflict:any-of",
      allocationId: s15DeficiencySuccessorConflictCore.right.allocationId,
      allocationIds: [s15DeficiencySuccessorConflictCore.left.allocationId, s15DeficiencySuccessorConflictCore.right.allocationId],
      mediaType: String(conflictRecord.mediaType || "image").toLowerCase(),
      mustShow: Array.isArray(conflictRecord.mustShow) ? conflictRecord.mustShow.slice() : [],
      mustAvoid: Array.isArray(conflictRecord.mustAvoid) ? conflictRecord.mustAvoid.slice() : [],
      visualIntent: String(conflictRecord.visualIntent || conflictRecord.intendedUse || conflictRecord.narrativeContext || ""),
      actionRequirement: conflictRecord.actionRequirement || null,
      priorCandidateIds: [...new Set(allowAllocationIds.flatMap(allocationId => (candidates.items?.[allocationId]?.candidates || []).map(candidate => String(candidate?.id || "")).filter(Boolean)))].sort(),
      prohibitedContentHashes: [S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH],
      minimumNewIndependentHashes: 1,
      zeroEdgeReason: "ownership-conflict-core-shared-content-hash-and-reuse-gap",
      strategy: "free-first-bounded",
      networkAllowed: false,
    });
    const sourceFingerprint = digest({purpose: "targeted-source-replenishment", parent, current, proof, requirements});
    const recoveryId = `S15R-${job.episode}-${sourceFingerprint.slice(0, 32)}`;
    const recoveryToken = `s15-recovery-deficiency-${sourceFingerprint.slice(0, 48)}`;
    if (recoveryToken === parent.recoveryToken || recoveryId === parent.recoveryId) return null;
    return {
      eligible: true,
      reason: "s15-solver-source-deficiency",
      episode: job.episode,
      stage: "S15",
      parent,
      current,
      proof,
      solverGraphSha256,
      residualNames,
      outOfScopeNames,
      allowAllocationIds,
      requirements,
      requirementIds: requirements.map(requirement => requirement.requirementId),
      sourceRequirements,
      recovery: {recoveryId, recoveryToken, purpose: "targeted-source-replenishment", frontierDigest: sourceFingerprint, fresh: true},
      transmission: {opened: false, providerCalls: 0, networkAllowed: false},
      adaptiveWidening: false,
      genericReplay: false,
    };
  } catch {
    return null;
  }
}

/**
 * Compile the one exact solver-deficiency successor into a durable source-only DAG.
 *
 * This boundary is intentionally control-plane only: it reuses the read-only eligibility
 * projection, never reads broad gaps/history, never chooses an existing candidate, and never
 * invokes a source adapter.  The resulting manifest is per recovery generation and the work
 * orders are deterministic/idempotent, so a restart cannot widen the six residuals into the
 * candidate universe.
 */
export function compileS15SolverSourceDeficiencySuccessor({root = process.cwd(), job, now = () => new Date().toISOString()} = {}) {
  const intent = s15SolverSourceDeficiencyEligibility({root, job});
  if (!intent?.eligible) return intent || null;
  const successorRecoveryId = String(intent.recovery?.recoveryId || "");
  const successorToken = String(intent.recovery?.recoveryToken || "");
  const successorDigest = String(intent.recovery?.frontierDigest || "").toLowerCase();
  if (!/^EP\d{3}$/.test(String(job?.episode || "")) || !successorRecoveryId.startsWith(`S15R-${job.episode}-`) ||
      !/^S15R-EP\d{3}-[A-Za-z0-9._:-]{8,200}$/.test(successorRecoveryId) ||
      !/^[A-Za-z0-9._:-]{8,200}$/.test(successorToken) || !/^[a-f0-9]{64}$/.test(successorDigest))
    return {eligible: false, reason: "s15 solver source deficiency successor identity is malformed"};
  const relativeManifest = `assets/history/_review/s15_deficiency_successor.${successorRecoveryId}.json`;
  const manifestFile = path.resolve(root, relativeManifest);
  const base = path.resolve(root);
  if (manifestFile === base || !manifestFile.startsWith(`${base}${path.sep}`))
    return {eligible: false, reason: "s15 solver source deficiency successor manifest path is foreign"};
  const candidatesPath = String(intent.current?.candidatesPath || "assets/history/_review/candidates.json").replaceAll("\\", "/");
  const selectionsPath = String(intent.current?.selectionsPath || "assets/history/_review/selections.json").replaceAll("\\", "/");
  let candidates;
  try { candidates = readJson(path.resolve(root, candidatesPath)); } catch (error) { return {eligible: false, reason: `s15 solver source deficiency candidates are unavailable: ${error.message}`}; }
  let preparation = null;
  let reused = false;
  try {
    if (fs.existsSync(manifestFile)) {
      const existing = readJson(manifestFile);
      if (existing?.kind !== "s15-exact-deficiency-successor" || existing.sourceOnly !== true ||
          existing.recoveryId && existing.recoveryId !== successorRecoveryId ||
          existing.parent?.recoveryId !== intent.parent.recoveryId ||
          String(existing.current?.batchHash || "").toLowerCase() !== String(intent.current.batchHash || "").toLowerCase() ||
          String(existing.solverProof?.residualFingerprint || "").toLowerCase() !== String(intent.proof.residualFingerprint || "").toLowerCase())
        return {eligible: false, reason: "s15 solver source deficiency successor manifest is foreign or stale"};
      validateS15DeficiencySuccessorPreparation({root, preparation: existing});
      preparation = existing;
      reused = true;
    }
  } catch (error) {
    return {eligible: false, reason: `s15 solver source deficiency successor manifest validation failed: ${error.message}`};
  }
  if (!preparation) {
    try {
      preparation = prepareS15DeficiencySuccessor({
        root,
        parent: intent.parent,
        current: intent.current,
        proof: intent.proof,
        candidates,
        sourceOnly: true,
        now,
      });
    } catch (error) {
      return {eligible: false, reason: `s15 solver source deficiency successor preparation failed: ${error.message}`};
    }
  }
  const identity = {
    batchHash: intent.current.batchHash,
    recoveryId: successorRecoveryId,
    recoveryToken: successorToken,
    purpose: "targeted-source-replenishment",
    frontierDigest: successorDigest,
  };
  // Source acquisition rewrites the canonical candidates sheet.  Bind the
  // preparation/control DAG to the sealed parent documents and batch identity,
  // but do not make ACQUIRE/BUILD rows depend on the pre-acquisition candidates
  // bytes; otherwise the first valid source result becomes input-drift before
  // its receipt/frontier can be persisted.  The resulting candidates hash is
  // bound by the immutable receipt and the fresh new-only review orders below.
  const inputHashes = Object.fromEntries([
    [intent.parent.manifestPath, intent.parent.manifestSha256],
    [intent.parent.dispatchSummaryPath, intent.parent.dispatchSummarySha256],
    [selectionsPath, intent.current.selectionsSha256],
  ]);
  const orderSpecs = [];
  const add = (kind, inputs, dependencies = [], capabilities = ["s15-reconciler"], completionContract = {}) => {
    orderSpecs.push({kind, inputs: {...identity, ...inputs, networkAllowed: false, transmissionOpened: false, providerCalls: 0}, dependencies, capabilities, completionContract});
    return orderSpecs.length - 1;
  };
  const reconcileIndex = add("RECONCILE_S15_DEFICIENCY_SUCCESSOR", {
    parent: intent.parent,
    current: intent.current,
    residualNames: intent.residualNames.slice().sort(),
    outOfScopeNames: intent.outOfScopeNames.slice().sort(),
    allowAllocationIds: intent.allowAllocationIds.slice().sort(),
    genericReplay: false,
  }, [], ["s15-reconciler"], {validation: "s15-deficiency-reconcile-v1", exactFrontierRequired: true, networkForbidden: true});
  const requirementIds = (Array.isArray(intent.requirementIds) ? intent.requirementIds : (intent.requirements || []).map(row => row.requirementId)).filter(Boolean).sort();
  const sealIndex = add("SEAL_S15_DEFICIENCY_SOURCE_QUERIES", {requirementIds, sourceQueryCount: 7, adaptiveWidening: false}, [reconcileIndex], ["s15-source-query-sealer"], {validation: "s15-deficiency-source-query-seal-v1", exactRequirements: true, networkForbidden: true});
  const proveIndex = add("PROVE_S15_DEFICIENCY_SOURCE_QUERIES", {sourceSealOrder: sealIndex, sourceQueryCount: 7}, [sealIndex], ["s15-source-query-prover"], {validation: "s15-deficiency-source-query-proof-v1", transmissionOpened: false, providerCalls: 0, networkForbidden: true});
  const activateIndex = add("ACTIVATE_S15_DEFICIENCY_SOURCE_QUERIES", {sourceProofOrder: proveIndex, freshRecoveryIdentity: true}, [proveIndex], ["s15-source-query-activator"], {validation: "s15-deficiency-source-query-activation-v1", freshRecoveryIdentity: true, transmissionOpened: false, providerCalls: 0, networkForbidden: true});
  const sourceIndexes = [];
  for (const query of (Array.isArray(preparation.sourceQueries) ? preparation.sourceQueries : []).slice(0, 7)) {
    sourceIndexes.push(add("ACQUIRE_SOURCE_CANDIDATES", {
      sourceWorkId: query.sourceWorkId,
      requirementId: query.requirementId,
      allocationIds: query.allowedAllocationIds || [query.allocationId],
      allocationId: query.allocationId,
      queryHash: query.queryHash,
      strategyFingerprint: query.strategyFingerprint,
      cycle: query.cycle,
      mediaType: query.mediaType,
      provider: query.provider,
      query: query.query,
      queryKind: query.queryKind,
      operation: query.operation,
      endpoint: query.endpoint,
      maxResults: query.maxResults,
      adaptiveWidening: false,
      fullCandidateBatchForbidden: true,
    }, [activateIndex], ["targeted-source-replenishment"], {validation: "s15-deficiency-source-query-v1", exactSourceQueryRequired: true, networkForbiddenUntilActivated: true, transmissionOpened: false, providerCalls: 0}));
  }
  const frontierIndex = add("BUILD_S15_NEW_ONLY_REVIEW_FRONTIER", {
    sourceWorkIds: sourceIndexes.map(index => orderSpecs[index].inputs.sourceWorkId).sort(),
    exactNewOnly: true,
    candidateIds: [],
    allocationIds: intent.allowAllocationIds.slice().sort(),
    sourceDeficiency: true,
    fullCandidateBatchForbidden: true,
    historicalAllocationsForbidden: true,
    adaptiveWidening: false,
  }, sourceIndexes, ["s15-new-only-frontier-builder"], {validation: "s15-new-only-review-frontier-v1", exactSourceResultsRequired: true, candidateIdsRequired: true, broadReplayForbidden: true, networkForbidden: true});
  const orderIds = [];
  const indexToId = new Map();
  for (let index = 0; index < orderSpecs.length; index += 1) {
    const spec = orderSpecs[index];
    const dependencies = spec.dependencies.map(dep => indexToId.get(dep)).filter(Boolean);
    const order = makeWorkOrder({root, episode: job.episode, stage: "S15", type: spec.kind, inputs: spec.inputs, inputHashes, dependencies, allowedCapabilities: spec.capabilities, completionContract: spec.completionContract, attemptPolicy: {maxAttempts: 1}});
    indexToId.set(index, order.id);
    orderIds.push(order.id);
    spec.order = order;
  }
  let store;
  try {
    store = ensureWorkOrders({root, episode: job.episode, jobId: job.jobId, recoveryToken: successorToken, orders: orderSpecs.map(spec => spec.order)});
  } catch (error) {
    return {eligible: false, reason: `s15 solver source deficiency work-order persistence failed: ${error.message}`};
  }
  const manifestWithOrders = {
    ...preparation,
    status: preparation.status || "prepared",
    sourceOnly: true,
    transmission: {opened: false, providerCalls: 0, authorized: false},
    recoveryId: successorRecoveryId,
    recoveryToken: successorToken,
    frontierDigest: successorDigest,
    sourceActivation: {status: "pending", recoveryId: successorRecoveryId, recoveryToken: successorToken, frontierDigest: successorDigest, transmissionOpened: false, providerCalls: 0, networkAllowed: false},
    antiLoop: {maxCycles: 2, maxConsecutiveNoEdgeCycles: 2, cycle: 1, adaptiveWideningDisabled: true, noYieldCount: 0, stopped: false, lastYieldFingerprint: null, providerQueryCircuit: null, strategyChanged: false, sourceWorkIds: orderSpecs.filter(spec => spec.kind === "ACQUIRE_SOURCE_CANDIDATES").map(spec => spec.inputs.sourceWorkId).sort()},
    execution: {kind: "s15-source-only-successor-dag-v1", sourcePreparation: true, sourceSeal: true, sourceProof: true, sourceActivation: "pending", newOnlyReviewFrontier: true, networkAllowed: false, providerCalls: 0, orderIds: orderIds.slice(), frontierOrderId: orderIds[frontierIndex], fullCandidateBatchForbidden: true, historicalAllocationsForbidden: true, adaptiveWidening: false},
    workOrders: {path: `production/jobs/${job.jobId}/work_orders.json`, ids: orderIds.slice(), orderCount: orderIds.length, orderDigest: crypto.createHash("sha256").update(JSON.stringify(orderIds)).digest("hex"), readyCount: Object.values(store.orders || {}).filter(order => orderIds.includes(order.id) && order.status === WorkOrderState.READY).length},
    createdAt: preparation.createdAt || now(),
  };
  try {
    const written = writeS15DeficiencySuccessorPreparation({root, preparation: manifestWithOrders, manifestPath: relativeManifest});
    return {eligible: true, reused, reason: "s15-solver-source-deficiency-successor-compiled", manifest: manifestWithOrders, manifestPath: written.manifestPath, manifestSha256: written.manifestSha256, orderIds, frontierOrderId: orderIds[frontierIndex], store, transmission: {opened: false, providerCalls: 0}};
  } catch (error) {
    return {eligible: false, reason: `s15 solver source deficiency successor manifest persistence failed: ${error.message}`};
  }
}

// A failed outer job may contain only the terminal error from a superseded generic S15 wrapper,
// even though activation already materialized a current exact typed DAG.  Re-enter that DAG only
// when the activated manifest/progress identity, pair-bound summary seal and a ready current-token
// S15 order all validate.  A failed current-token workflow wrapper is also reclaimable once by the
// work-order store; the generic blocked row remains historical and no provider authority is
// granted here.
function activatedExactWorkflowResumeEligibility({root = process.cwd(), job, authority, failure} = {}) {
  const state = job?.state || {};
  if (!root || !job?.jobId || !/^EP\d{3,}$/.test(String(job.episode || "")) || state.status !== "failed-nonretryable" ||
      state.lastProgressStage !== "S14" || state.terminalRecovery?.reason !== S15_EXACT_CONTINUATION_REASON ||
      !state.terminalRecoveryProgress?.activatedAt || state.qualityGapRecovery?.typedRecovery?.status !== "frontier-materialized" ||
      failure?.stage !== "S15" || !["blocked-work-order", "workflow-order-not-ready"].includes(failure?.classification)) return null;
  const match = String(failure.message || "").match(/^workflow order (WO-[A-Za-z0-9._:-]+) is (blocked|failed)$/);
  if (!match) return null;
  const identity = exactS15WorkflowIdentity({root, job});
  if (!identity) return null;
  try {
    const store = loadWorkOrderStore({root, episode: job.episode, jobId: job.jobId});
    const blocked = store.orders?.[match[1]];
    const genericBlocked = blocked && blocked.episode === job.episode && blocked.stage === "S15" && blocked.type === "RUN_STAGE_WORKFLOW" &&
      blocked.status === WorkOrderState.BLOCKED && blocked.failure?.classification === "superseded-by-exact-frontier" &&
      String(blocked.failure?.reason || "").includes("generic RUN_STAGE_WORKFLOW");
    const exactIdentity = blocked && blocked.episode === job.episode && blocked.stage === "S15" && blocked.type === "RUN_STAGE_WORKFLOW" &&
      blocked.status === WorkOrderState.FAILED && blocked.inputs?.batchHash === identity.batchHash &&
      blocked.inputs?.recoveryId === identity.recoveryId && blocked.inputs?.recoveryToken === identity.recoveryToken &&
      blocked.inputs?.purpose === identity.purpose &&
      String(blocked.inputs?.frontierDigest || "").toLowerCase() === String(identity.frontierDigest || "").toLowerCase();
    const exactFailureHistory = exactIdentity ? store.history.filter(event => event?.orderId === blocked.id) : [];
    const priorAttempts = exactIdentity ? Math.max(0, Number(blocked.attempts || 0)) : 0;
    const maxAttempts = exactIdentity ? Math.max(1, Number(blocked.attemptPolicy?.maxAttempts || 1)) : 1;
    // An attempt-exhausted wrapper may cross terminal eligibility only when its exact current
    // identity and package contract match the bounded media review, and every consumed attempt
    // is durably recorded as a typed deferral.  Keep this predicate in lockstep with
    // reclaimExactWorkflowRows: ordinary failures, failed/stale-claim-failed history, and
    // foreign/generic wrappers remain fail-closed.
    const typedDeferralExhaustion = exactIdentity && blocked.inputs?.packageScript === "media:review:llm" &&
      blocked.failure?.classification === "attempt-exhausted" && priorAttempts >= maxAttempts &&
      exactFailureHistory.filter(event => event?.event === "deferred").length === priorAttempts &&
      !exactFailureHistory.some(event => event?.event === "failed" || event?.event === "stale-claim-failed");
    const exactFailed = exactIdentity && (blocked.failure?.classification === "workflow-step-failed" || typedDeferralExhaustion);
    if (!genericBlocked && !exactFailed) return null;
    const typedFailure = [...(Array.isArray(state.failureHistory) ? state.failureHistory : [])].reverse().find(entry =>
      entry?.stage === "S15" && entry?.classification === "review-resourcing-exhausted" &&
      entry?.message === S15_TYPED_FRONTIER_FAILURE_MESSAGE && entry?.batchHash === identity.batchHash);
    if (!typedFailure) return null;
    const manifestPath = String(state.terminalRecoveryProgress.manifestPath || state.terminalRecovery.manifestPath || "").replaceAll("\\", "/");
    const manifest = readJson(path.join(root, manifestPath));
    const summarySeal = rebindExactS15SummarySeal({root, manifest});
    if (!summarySeal.ok) return null;
    const checked = validateExactS15Continuation({
      root,
      job: {...job, state: {...state, failure: typedFailure}},
      authority,
      manifestPath,
      transmissionEligible: false,
      allowSummaryHashRefresh: true,
    });
    if (!checked.eligible || checked.manifest.recoveryToken !== identity.recoveryToken || checked.manifest.recoveryId !== identity.recoveryId)
      return null;
    const readyExact = checked.dag.orders.some(order => order.stage === "S15" && order.inputs?.recoveryToken === identity.recoveryToken && order.inputs?.recoveryId === identity.recoveryId && order.status === WorkOrderState.READY && order.type !== "RUN_STAGE_WORKFLOW");
    if (!readyExact) return null;
    return {eligible: true, exactContinuation: checked, typedFailure, blockedOrderId: blocked.id, summarySeal};
  } catch { return null; }
}

// A current exact continuation can fail after the reviewer package has started.  That
// failure is not a new post-materialization S15 retry: the activated manifest/progress,
// pair-bound summary and typed DAG are still the only valid scope.  Project this one
// hash-bound failure back to the existing continuation before the legacy review-failure
// branch can mint a generic receipt (and consequently lose --frontier).
function activatedExactContinuationReviewFailureEligibility({root = process.cwd(), job, authority, failure} = {}) {
  const state = job?.state || {};
  const knownReviewFailure = failure?.stage === "S15" && failure?.classification === "nonretryable" &&
    ["media:review:llm exit: exit 1", "media:review:llm exit: exit 3", "media:review:llm exit: exit 4294967295"].includes(String(failure.message || ""));
  const activated = /^EP\d{3,}$/.test(String(job?.episode || "")) && state.status === "failed-nonretryable" &&
    state.lastProgressStage === "S14" && state.terminalRecovery?.reason === S15_EXACT_CONTINUATION_REASON &&
    state.terminalRecoveryProgress?.activatedAt && state.qualityGapRecovery?.typedRecovery?.status === "frontier-materialized";
  if (!activated || !knownReviewFailure) return null;
  const identity = exactS15WorkflowIdentity({root, job});
  if (!identity) return {eligible: false, reason: "activated exact S15 continuation identity is unavailable or foreign"};
  const failureEngineCommit = String(failure.engineContract?.commit || "").trim().toLowerCase();
  const authorityCommit = String(authority?.commit || "").trim().toLowerCase();
  const sameAuthority = Boolean(failureEngineCommit && authorityCommit && failureEngineCommit === authorityCommit);
  if (!sameAuthority) {
    // A protected re-pin can land after the exact continuation was activated and before its
    // reviewer failure is reclaimed.  Permit exactly that one transition only when the live
    // authority commit is a real descendant of the failure's committed engine, with Git proving
    // both commit existence and ancestry.  Timestamps alone are not authority lineage: a
    // foreign branch, an older commit, or an invented hash must remain fail-closed.
    const transitionReject = reason => ({eligible: false, reason});
    if (!/^[a-f0-9]{40}$/i.test(failureEngineCommit) || !/^[a-f0-9]{40}$/i.test(authorityCommit))
      return transitionReject("activated exact S15 continuation failure lineage is foreign");
    const ancestor = spawnSync("git", ["merge-base", "--is-ancestor", failureEngineCommit, authorityCommit], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
    if (ancestor.status !== 0)
      return transitionReject("activated exact S15 continuation authority is not a strictly newer committed descendant");
    const priorTransition = [...(state.terminalRecoveryHistory || []), ...(state.terminalRecovery ? [state.terminalRecovery] : [])]
      .find(entry => entry?.reason === S15_EXACT_CONTINUATION_REASON &&
        entry?.manifestSha256 === state.terminalRecoveryProgress?.manifestSha256 &&
        entry?.failureFingerprint === crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex") &&
        entry?.authorityCommit && entry.authorityCommit !== failureEngineCommit);
    if (priorTransition)
      return transitionReject("activated exact S15 continuation already transitioned under a newer authority");
  }
  if (failure.batchHash && String(failure.batchHash) !== String(identity.batchHash))
    return {eligible: false, reason: "activated exact S15 continuation failure batch is foreign"};
  const failureAt = Date.parse(failure.recordedAt || "");
  const activatedAt = Date.parse(state.terminalRecoveryProgress.activatedAt || "");
  const attemptedAt = Date.parse(state.terminalRecovery?.attemptedAt || "");
  if (!Number.isFinite(failureAt) || !Number.isFinite(activatedAt) || failureAt <= activatedAt ||
      (Number.isFinite(attemptedAt) && failureAt <= attemptedAt))
    return {eligible: false, reason: "activated exact S15 continuation failure is not newer than its activation"};
  const typedFailure = [...(state.failureHistory || [])].reverse().find(entry =>
    entry?.stage === "S15" && entry?.classification === "review-resourcing-exhausted" &&
    entry?.message === S15_TYPED_FRONTIER_FAILURE_MESSAGE && entry?.batchHash === identity.batchHash);
  if (!typedFailure) return {eligible: false, reason: "activated exact S15 continuation typed failure lineage is missing"};
  try {
    const manifestPath = String(state.terminalRecoveryProgress.manifestPath || state.terminalRecovery.manifestPath || "").replaceAll("\\", "/");
    const manifest = readJson(path.join(root, manifestPath));
    const summarySeal = rebindExactS15SummarySeal({root, manifest});
    if (!summarySeal.ok) return {eligible: false, reason: summarySeal.reason || "activated exact S15 continuation summary seal is invalid"};
    const checked = validateExactS15Continuation({
      root,
      job: {...job, state: {...state, failure: typedFailure}},
      authority,
      manifestPath,
      transmissionEligible: false,
      allowSummaryHashRefresh: true,
    });
    if (!checked.eligible || checked.manifest.recoveryToken !== identity.recoveryToken ||
        checked.manifest.recoveryId !== identity.recoveryId || checked.manifest.frontierDigest !== identity.frontierDigest)
      return {eligible: false, reason: checked.reason || "activated exact S15 continuation DAG identity is invalid"};
    const failureFingerprint = crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex");
    const prior = [...(state.terminalRecoveryHistory || []), ...(state.terminalRecovery ? [state.terminalRecovery] : [])]
      .find(entry => entry?.reason === S15_EXACT_CONTINUATION_REASON && entry?.authorityCommit === authority.commit &&
        entry?.manifestSha256 === checked.manifestSha256 && entry?.failureFingerprint === failureFingerprint);
    if (prior) return {eligible: false, reason: "exact S15 continuation already attempted for this failure/authority pair", failureFingerprint};
    return {
      eligible: true,
      failureFingerprint,
      typedFailure,
      currentFailure: failure,
      summarySeal,
      exactContinuation: checked,
    };
  } catch (error) {
    return {eligible: false, reason: error.message || "activated exact S15 continuation validation failed"};
  }
}

// This contract is intentionally narrower than generic S15 recovery: it only authorizes
// the current hash-distinct, already-materialized frontier to reach the provider pool. The
// transmission authority is still checked by every adapter immediately before dispatch.
export const S15_PROVIDER_FRONTIER_CONTINUATION_CONTRACT = "s15-qualified-provider-frontier-v1";
export const S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT = "s15-targeted-source-replenishment-v1";
export const S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT = "s15-targeted-source-replenishment-continuation-v1";
export const S15_EXACT_SUCCESSOR_DAG_REASON = "bounded S15 exact successor DAG continuation";
const S15_TYPED_FRONTIER_FAILURE_MESSAGE = "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld";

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
  S15_EXACT_SUCCESSOR_DAG_REASON,
]);

// Exact successor continuations have their own manifest validation, activation and
// provider-bound frontier path below.  They must not be reclassified by the legacy
// typed-manifest projection, which would rebuild the historical gap queue and mint a
// replacement successor before the sealed continuation can run.
export const isGenericTypedManifestRecoveryReason = reason =>
  TYPED_MANIFEST_RECOVERY_REASONS.has(reason) && reason !== S15_EXACT_CONTINUATION_REASON;

/** A failed S15 review may have produced a current conflict-directed frontier request whose
 * missing artifacts are the only reason the stage cannot finish. This helper is intentionally
 * map-declared and hash/episode/pair bound: an old request, foreign episode, malformed pair, or
 * unrelated semantic failure must never trigger an automatic S14 download. */
export function materializationRecoveryGenerationId({job} = {}) {
  const episode = String(job?.episode || "").trim().toUpperCase(), jobId = String(job?.jobId || "").trim();
  if (!/^EP\d{3,}$/.test(episode) || !/^[a-z0-9][a-z0-9_-]{2,80}$/i.test(jobId)) return null;
  const quality = job?.state?.qualityGapRecovery || {};
  const completedStageIds = [...new Set((Array.isArray(quality.completedStageIds) ? quality.completedStageIds : [])
    .map(value => String(value || "").trim()).filter(Boolean))].sort();
  const recoveryIdentity = String(quality.fingerprint || quality.gapSha256 || "").trim().toLowerCase();
  const completedQualityGeneration = Boolean(quality.completedAt) && /^[a-f0-9]{64}$/.test(recoveryIdentity) && completedStageIds.length > 0;
  const identity = completedQualityGeneration
    ? {kind: "post-quality-gap", episode, jobId, cycleCount: Math.max(0, Number(quality.cycleCount || 0)), recoveryIdentity, completedStageIds}
    : {kind: "initial", episode, jobId};
  return crypto.createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

export function materializationRecoveryEligibility({root, episode, stage, beforeSha256 = null, alreadyRecovered = null, generationId = null} = {}) {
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
    const normalizedGenerationId = /^[a-f0-9]{64}$/i.test(String(generationId || "")) ? String(generationId).toLowerCase() : null;
    const sameBatch = alreadyRecovered?.batchHash === candidates.batchHash;
    const priorGenerationId = /^[a-f0-9]{64}$/i.test(String(alreadyRecovered?.generationId || "")) ? String(alreadyRecovered.generationId).toLowerCase() : null;
    // maxAttempts is scoped to one exact bounded materialization generation.  A completed
    // S12-S14 quality-gap recovery creates a new generation even when the candidate batch and
    // requested pair happen to hash identically.  Missing legacy generation provenance remains
    // conservative and is treated as the same generation rather than reopening old receipts.
    const sameGeneration = sameBatch && (!normalizedGenerationId || !priorGenerationId || normalizedGenerationId === priorGenerationId);
    const priorAttempts = sameGeneration ? Math.max(0, Number(alreadyRecovered?.attempts || (alreadyRecovered?.completedAt ? 1 : 0))) : 0;
    if (sameGeneration && priorAttempts >= maxAttempts) return null;
    if (!candidates.items || typeof candidates.items !== "object") return null;
    for (const pair of request.pairs) {
      const allocation = candidates.items[pair?.name];
      if (!allocation || !Array.isArray(allocation.candidates) || !allocation.candidates.some(candidate => candidate?.id === pair?.candidateId)) return null;
    }
    return {requestFile, requestSha256, batchHash: candidates.batchHash, pairs: request.pairs, stageId: meta.stageId, attempts: priorAttempts + 1, maxAttempts,
      ...(normalizedGenerationId ? {generationId: normalizedGenerationId} : {})};
  } catch { return null; }
}

// A successful S14 materialization is an explicit, one-use continuation inside the current S15
// attempt contract. The reviewer workflow row that emitted the frontier is already FAILED, so a
// later process must not blindly retry that row. Mint a distinct durable workflow identity only
// while the exact current request, candidate batch and sparse follow-up marker still match the
// supervisor's materialization receipt. This grants no provider/network authority and disappears
// as soon as reviewPending is consumed.
export function materializationFollowupWorkflowToken({root = process.cwd(), job, stage} = {}) {
  const recovery = job?.state?.materializationRecovery;
  const meta = stage?.persistentSupervisor?.materializationRecovery;
  if (!root || stage?.id !== "S15" || !meta?.requestFile || !meta?.stageId || recovery?.reviewPending !== true ||
      recovery?.stage !== meta.stageId || recovery?.stage !== "S14" || recovery?.jobId !== job?.jobId) return null;
  const attempts = Number(recovery.attempts || 0), maxAttempts = Math.max(1, Number(meta.maxAttempts || 1));
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > maxAttempts || Number(recovery.maxAttempts || maxAttempts) !== maxAttempts ||
      !Number.isInteger(Number(recovery.pairs)) || Number(recovery.pairs) < 1 || Number(recovery.pairs) > 32 ||
      !/^[a-f0-9]{64}$/i.test(String(recovery.requestSha256 || ""))) return null;
  try {
    const requestFile = path.join(root, String(meta.requestFile).replaceAll("EP###", job.episode));
    const candidatesFile = path.join(root, "assets", "history", "_review", "candidates.json");
    const markerRel = String(recovery.sparseReviewFile || "").replaceAll("\\", "/");
    if (markerRel !== "assets/history/_review/typed_frontier_review.json") return null;
    const markerFile = path.join(root, markerRel), request = readJson(requestFile), candidates = readJson(candidatesFile), marker = readJson(markerFile);
    const requestSha256 = sha(requestFile);
    if (requestSha256 !== recovery.requestSha256 || candidates?.episode !== job.episode || request?.episode !== job.episode ||
        candidates?.batchHash !== recovery.batchHash || request?.batchHash !== recovery.batchHash ||
        classifyExpansionRequest({request, batchHash: candidates.batchHash, episode: job.episode}).state !== EXPANSION_REQUEST_STATE.CURRENT ||
        !Array.isArray(request.pairs) || request.pairs.length !== Number(recovery.pairs)) return null;
    const pairs = request.pairs.map(row => ({name: String(row?.name || ""), candidateId: String(row?.candidateId || "")}));
    const pairKeys = new Set();
    for (const pair of pairs) {
      const key = `${pair.name}\u0000${pair.candidateId}`;
      if (!pair.name || !pair.candidateId || pairKeys.has(key) ||
          !(candidates?.items?.[pair.name]?.candidates || []).some(candidate => candidate?.id === pair.candidateId)) return null;
      pairKeys.add(key);
    }
    const names = [...new Set(pairs.map(row => row.name))].sort();
    if (!names.length || marker?.schemaVersion !== 1 || marker?.mode !== "frontier" || marker?.episode !== job.episode ||
        marker?.jobId !== job.jobId || marker?.batchHash !== recovery.batchHash || marker?.reviewScope !== "materialization-follow-up" || marker?.hydrateLedger !== false ||
        !Array.isArray(marker.names) || marker.names.slice().sort().join("\u0000") !== names.join("\u0000")) return null;
    const generationId = /^[a-f0-9]{64}$/i.test(String(recovery.generationId || "")) ? String(recovery.generationId).toLowerCase() : null;
    if (generationId && marker?.materializationGenerationId !== generationId) return null;
    const identity = {
      episode: job.episode,
      jobId: job.jobId,
      batchHash: recovery.batchHash,
      requestSha256,
      attempts,
      maxAttempts,
      pairs: Number(recovery.pairs),
      names,
      ...(generationId ? {generationId} : {}),
    };
    const token = `s15-materialization-followup-${crypto.createHash("sha256").update(JSON.stringify(identity)).digest("hex").slice(0, 48)}`;
    // The distinct workflow identity exists only while the exact marker-selected child summary is
    // still present and byte-identical.  This is deliberately independent of transmission
    // authority: qualification remains provider-free and production still needs the ordinary
    // candidate-review delegation before llm_review_media can transmit anything.
    const dispatch = readS15MaterializationFollowupDispatch({root, marker, episode: job.episode, jobId: job.jobId, batchHash: recovery.batchHash});
    if (!dispatch.ok) return null;
    const summary = dispatch.summary;
    if (summary?.recoveryToken !== token || summary?.recoveryId !== marker.recoveryId || summary?.frontierDigest !== marker.frontierDigest) return null;
    const scope = sealS15MissingReviewScope({summary, episode: job.episode, stage: "S15", batchHash: recovery.batchHash,
      recoveryId: marker.recoveryId, frontierDigest: marker.frontierDigest, pairs});
    if (!scope.ok || scope.activePairs.length !== pairs.length) return null;
    return token;
  } catch { return null; }
}

const normalizeMaterializationPairSet = rows => {
  const normalized = (Array.isArray(rows) ? rows : []).map(row => ({name: String(row?.name || ""), candidateId: String(row?.candidateId || "")}));
  if (normalized.some(row => !row.name || !row.candidateId)) return null;
  const keys = normalized.map(row => `${row.name}\u0000${row.candidateId}`).sort();
  return new Set(keys).size === keys.length ? keys : null;
};

function selectedMaterializationRoute(root, route = null) {
  if (!route || typeof route !== "object" || route.routeUnavailableReason) return null;
  const enriched = s15EnrichQualifiedRoute(root, route);
  const selected = String(enriched?.selected || "").trim();
  if (!selected || selected === "unavailable") return null;
  const adapter = selected.includes("direct") ? enriched.directQualifiedAdapter : enriched.omniRoute;
  if (!adapter || typeof adapter !== "object") return null;
  const provider = String(adapter.provider || (!selected.includes("direct") ? "omniroute" : enriched.requestedProvider || "")).trim().toLowerCase();
  const model = String(adapter.model || adapter.requestedModel || enriched.requestedModel || "").trim();
  const actualResolvedProvider = String(adapter.actualResolvedProvider || adapter.actualProvider || provider).trim().toLowerCase();
  const actualResolvedModel = String(adapter.actualResolvedModel || adapter.actualModel || model).trim();
  const qualificationFingerprint = String(adapter.actualQualificationFingerprint || adapter.qualificationFingerprint || enriched.qualificationFingerprint || "").trim();
  const adapterContractVersion = String(adapter.adapterContractVersion || adapter.contract || enriched.contract || "").trim();
  const providerProjectKeyBucket = String(adapter.actualProviderProjectKeyBucket || adapter.providerProjectKeyBucket || enriched.actualProviderProjectKeyBucket || enriched.providerProjectKeyBucket || "").trim();
  if (!provider || !model || !actualResolvedProvider || !actualResolvedModel || !qualificationFingerprint || !adapterContractVersion) return null;
  // The shared provider boundary requires a project/key bucket for every exact route. Direct
  // Gemini routes obtain it only through the existing current-key-bucket enrichment helper; if
  // that proof is unavailable, do not publish a child seal that would fail later at egress.
  if (!providerProjectKeyBucket) return null;
  return {
    route: enriched,
    row: {
      inferenceProvider: provider,
      inferenceModel: model,
      inferenceRoute: String(adapter.route || selected || `${provider}/${model}`),
      inferenceActualResolvedProvider: actualResolvedProvider,
      inferenceActualResolvedModel: actualResolvedModel,
      inferenceQualificationFingerprint: qualificationFingerprint,
      inferenceActualQualificationFingerprint: qualificationFingerprint,
      inferenceProviderProjectKeyBucket: providerProjectKeyBucket,
      inferenceActualProviderProjectKeyBucket: providerProjectKeyBucket,
      inferenceAllowedProviderProjectKeyBuckets: Array.isArray(adapter.allowedProviderProjectKeyBuckets)
        ? adapter.allowedProviderProjectKeyBuckets.slice().sort()
        : Array.isArray(enriched.allowedProviderProjectKeyBuckets) ? enriched.allowedProviderProjectKeyBuckets.slice().sort() : null,
      inferenceAllowedProviderProjectKeyBucketsDigest: adapter.allowedProviderProjectKeyBucketsDigest || enriched.allowedProviderProjectKeyBucketsDigest || null,
      inferenceRotationOwner: adapter.rotationOwner || enriched.rotationOwner || null,
      inferenceAdapterContractVersion: adapterContractVersion,
    },
  };
}

/**
 * Publish the one-use child dispatch seal for an exact S14->S15 materialization follow-up.
 *
 * Qualification is a local/no-egress special case and therefore carries no route. Production
 * never derives a route from configuration here: it may only copy the exact current unit contract
 * and selected qualified route from the existing canonical S15 read-only plan. In both modes the
 * child summary itself grants zero transmission authority; production still passes through the
 * ordinary mediaReviewTransmissionAuthority boundary inside llm_review_media.
 */
export function sealMaterializationFollowupDispatch({
  root = process.cwd(), job, stage, recovery, qualification = null,
  parentDispatchSummaryPath = "build/runtime/maintenance/s15_exact_dispatch_summary.json",
} = {}) {
  const discoveredQualification = qualification || build1QualificationFixtureReviewNoEgressEligibility({root, episode: job?.episode});
  const qualificationMode = discoveredQualification?.eligible === true;
  if (qualification && !qualificationMode) return null;
  if (qualificationMode && (discoveredQualification.mode !== "qualification-fixture-local" || discoveredQualification.networkAllowed !== false ||
      Number(discoveredQualification.providerCalls || 0) !== 0 || discoveredQualification.canonicalEpisode !== job?.episode)) return null;
  if (stage?.id !== "S15" || !/^EP\d{3,}$/.test(String(job?.episode || "")) || !/^[a-z0-9][a-z0-9_-]{2,80}$/i.test(String(job?.jobId || ""))) return null;
  const meta = stage?.persistentSupervisor?.materializationRecovery;
  if (!meta?.requestFile || meta.stageId !== "S14" || recovery?.stageId !== "S14" ||
      !/^[a-f0-9]{64}$/i.test(String(recovery?.requestSha256 || "")) || !Array.isArray(recovery?.pairs) ||
      recovery.pairs.length < 1 || recovery.pairs.length > 32) return null;
  try {
    const requestFile = path.join(root, String(meta.requestFile).replaceAll("EP###", job.episode));
    const candidatesFile = path.join(root, "assets", "history", "_review", "candidates.json");
    if (!fs.existsSync(requestFile) || !fs.existsSync(candidatesFile) || sha(requestFile) !== recovery.requestSha256) return null;
    const request = readJson(requestFile), candidates = readJson(candidatesFile);
    if (!/^[a-f0-9]{64}$/i.test(String(recovery.batchHash || "")) || request?.episode !== job.episode || candidates?.episode !== job.episode || request?.batchHash !== recovery.batchHash ||
        candidates?.batchHash !== recovery.batchHash || (qualificationMode && computeBatchHash(candidates).toLowerCase() !== String(recovery.batchHash).toLowerCase()) ||
        classifyExpansionRequest({request, batchHash: candidates.batchHash, episode: job.episode}).state !== EXPANSION_REQUEST_STATE.CURRENT ||
        !Array.isArray(request.pairs) || request.pairs.length !== recovery.pairs.length) return null;
    const requestedPairKeys = normalizeMaterializationPairSet(request.pairs), recoveredPairKeys = normalizeMaterializationPairSet(recovery.pairs);
    if (!requestedPairKeys || !recoveredPairKeys || requestedPairKeys.join("\u0001") !== recoveredPairKeys.join("\u0001")) return null;
    const pairs = request.pairs.map(row => ({name: String(row?.name || ""), candidateId: String(row?.candidateId || "")}));
    let parentSummary = null, parentSummarySha256 = null, parentSummaryRelative = null;
    if (!qualificationMode) {
      parentSummaryRelative = String(parentDispatchSummaryPath || "").replaceAll("\\", "/");
      if (parentSummaryRelative !== "build/runtime/maintenance/s15_exact_dispatch_summary.json") return null;
      const parentFile = path.resolve(root, parentSummaryRelative), rootPath = path.resolve(root);
      if (parentFile === rootPath || !parentFile.startsWith(`${rootPath}${path.sep}`) || !fs.existsSync(parentFile) || !fs.statSync(parentFile).isFile()) return null;
      parentSummarySha256 = sha(parentFile);
      parentSummary = readJson(parentFile);
      if (parentSummary?.kind !== "s15-exact-dispatch-summary" || parentSummary?.status !== "read-only-plan" || parentSummary?.episode !== job.episode ||
          parentSummary?.stage !== "S15" || parentSummary?.batchHash !== recovery.batchHash || !Array.isArray(parentSummary.units) || !parentSummary.routing) return null;
    }
    const pairKeys = new Set();
    const bound = [];
    for (const pair of pairs) {
      const pairKey = `${pair.name}\u0000${pair.candidateId}`;
      if (!pair.name || !pair.candidateId || pairKeys.has(pairKey)) return null;
      pairKeys.add(pairKey);
      const requirement = candidates?.items?.[pair.name];
      const options = (requirement?.candidates || []).filter(candidate => String(candidate?.id || "") === pair.candidateId);
      const valid = [];
      for (const candidate of options) {
        const artifactHash = String(candidate?.reviewEvidence?.artifactSha256 || "").trim().toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(artifactHash) || String(candidate?.reviewEvidence?.batchHash || "") !== recovery.batchHash ||
            String(candidate?.reviewEvidence?.candidateId || pair.candidateId) !== pair.candidateId) continue;
        const artifactRelative = String(candidate.mediaType === "video"
          ? (candidate.localStrip || candidate.localReviewMedia || candidate.localPreview || "")
          : (candidate.localPreview || candidate.localStrip || candidate.localReviewMedia || "")).replaceAll("\\", "/");
        const artifactFile = artifactRelative ? path.resolve(root, artifactRelative) : null;
        const rootPath = path.resolve(root);
        if (!artifactFile || artifactFile === rootPath || !artifactFile.startsWith(`${rootPath}${path.sep}`) || !fs.existsSync(artifactFile) || !fs.statSync(artifactFile).isFile() || sha(artifactFile) !== artifactHash) continue;
        valid.push({candidate, artifactHash, artifactPath: path.relative(root, artifactFile).replaceAll("\\", "/")});
      }
      const unique = [...new Map(valid.map(row => [`${row.artifactHash}\u0000${row.artifactPath}`, row])).values()];
      if (unique.length !== 1) return null;
      let contract = null, sourceWorkId = String(unique[0].candidate?.sourceWorkId || ""), capability = null, modality = null, selectedRoute = null;
      if (!qualificationMode) {
        const parentUnits = parentSummary.units.filter(unit => String(unit?.candidateId || "") === pair.candidateId &&
          (String(unit?.allocationId || "") === pair.name || (Array.isArray(unit?.allocationIds) && unit.allocationIds.map(String).includes(pair.name))));
        if (parentUnits.length !== 1) return null;
        const parentUnit = parentUnits[0];
        contract = String(parentUnit.reviewContract || "").trim();
        capability = String(parentUnit.capability || "").trim();
        modality = String(parentUnit.modality || "").trim();
        const currentMediaType = String(unique[0].candidate?.mediaType || requirement?.mediaType || "image").trim().toLowerCase();
        const expectedCapability = currentMediaType === "video" && effectiveActionRequirement(requirement || {})?.mode === "required" ? "temporal-video-review" : "image-semantic";
        if (!contract || capability !== expectedCapability || !["image", "video"].includes(modality)) return null;
        const parentArtifactHash = String(parentUnit.artifactHash || "").trim().toLowerCase();
        if (parentArtifactHash && (!/^[a-f0-9]{64}$/.test(parentArtifactHash) || parentArtifactHash !== unique[0].artifactHash)) return null;
        const parentSourceWorkId = String(parentUnit.sourceWorkId || "").trim();
        if (sourceWorkId && parentSourceWorkId && sourceWorkId !== parentSourceWorkId) return null;
        sourceWorkId ||= parentSourceWorkId;
        selectedRoute = selectedMaterializationRoute(root, parentSummary.routing?.[capability]);
        if (!selectedRoute) return null;
      }
      bound.push({pair, requirement, ...unique[0], contract, sourceWorkId, capability, modality, selectedRoute});
    }
    const names = [...new Set(pairs.map(row => row.name))].sort();
    const generationId = /^[a-f0-9]{64}$/i.test(String(recovery.generationId || "")) ? String(recovery.generationId).toLowerCase() : null;
    const identity = {episode: job.episode, jobId: job.jobId, batchHash: recovery.batchHash, requestSha256: recovery.requestSha256,
      attempts: Number(recovery.attempts || 1), maxAttempts: Number(recovery.maxAttempts || 1), pairs: pairs.length, names,
      ...(generationId ? {generationId} : {})};
    const recoveryToken = `s15-materialization-followup-${crypto.createHash("sha256").update(JSON.stringify(identity)).digest("hex").slice(0, 48)}`;
    const seed = crypto.createHash("sha256").update(JSON.stringify({kind: "s15-materialization-followup-read-only-v1", identity,
      artifacts: bound.map(row => ({name: row.pair.name, candidateId: row.pair.candidateId, artifactHash: row.artifactHash})).sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))})).digest("hex");
    const recoveryId = `S15R-${job.episode}-materialization-${seed.slice(0, 32)}`;
    const frontierDigest = crypto.createHash("sha256").update(JSON.stringify({kind: "s15-materialization-followup-frontier-v1", recoveryId, recoveryToken, seed})).digest("hex");
    const units = bound.map(({pair, requirement, candidate, artifactHash, artifactPath, contract, sourceWorkId, capability: parentCapability, modality: parentModality, selectedRoute}) => {
      const sourceMediaType = String(candidate?.mediaType || requirement?.mediaType || "image").trim().toLowerCase();
      // Source documents are materialized as image previews (for example, the fixture's
      // source-note PNG). Preserve the candidate's document identity and artifact path above,
      // but bind the review unit to the image-semantic contract consumed by S15.
      const mediaType = sourceMediaType === "document" ? "image" : sourceMediaType;
      if (!["image", "video"].includes(mediaType)) throw new Error("unsupported materialization follow-up media type");
      const action = effectiveActionRequirement(requirement || {});
      const capability = parentCapability || (mediaType === "video" && action?.mode === "required" ? "temporal-video-review" : "image-semantic");
      const modality = parentModality || mediaType;
      const reviewContract = contract || "media-review-v4";
      const reviewIdentity = s15SuccessorReviewIdentity({episode: job.episode, batchHash: recovery.batchHash, recoveryId, frontierDigest,
        row: {allocationId: pair.name, candidateId: pair.candidateId, artifactHash, reviewContract, requestedCapability: capability, ...(selectedRoute?.row || {})}, requirement, candidate});
      return {allocationIds: [pair.name], allocationId: pair.name, candidateId: pair.candidateId, sourceWorkId, reviewContract,
        artifactHash, artifactPath, capability, modality, evidenceSources: [],
        evidenceValidation: {admissible: false, temporalProvenanceAdmissible: false, errors: ["fresh exact materialization follow-up review required"]},
        ...reviewIdentity};
    });
    const routing = qualificationMode ? {} : Object.fromEntries([...new Set(bound.map(row => row.capability))].map(capability => {
      const routes = bound.filter(row => row.capability === capability).map(row => row.selectedRoute?.route).filter(Boolean);
      if (!routes.length || routes.some(route => canonicalJsonSha256(route) !== canonicalJsonSha256(routes[0]))) throw new Error("materialization follow-up route identity is ambiguous");
      return [capability, routes[0]];
    }));
    const summary = {schemaVersion: 1, kind: "s15-materialization-followup-dispatch-summary-v1", status: "read-only-plan",
      episode: job.episode, jobId: job.jobId, stage: "S15", batchHash: recovery.batchHash, recoveryId, recoveryToken, frontierDigest,
      ...(generationId ? {materializationGenerationId: generationId} : {}),
      candidateBatchPath: "assets/history/_review/candidates.json", candidateBatchSha256: sha(candidatesFile),
      materializationRequestPath: path.relative(root, requestFile).replaceAll("\\", "/"), materializationRequestSha256: recovery.requestSha256,
      ...(qualificationMode ? {} : {parentDispatchSummaryPath: parentSummaryRelative, parentDispatchSummarySha256: parentSummarySha256}),
      units, routing, transmissionOpened: false, providerCalls: 0, networkRequests: 0, adaptiveWidening: false, broadReplayForbidden: true,
      ...(qualificationMode ? {qualificationNoEgress: {campaignId: discoveredQualification.campaignId, campaignEpisodeId: discoveredQualification.campaignEpisodeId, canonicalEpisode: discoveredQualification.canonicalEpisode, networkAllowed: false, providerCalls: 0}} :
        {productionTransmissionAuthority: {grantedBySeal: false, purpose: "candidate-review", authorityRequiredAtConsumer: true}})};
    const scope = sealS15MissingReviewScope({summary, episode: job.episode, stage: "S15", batchHash: recovery.batchHash, recoveryId, frontierDigest, pairs});
    if (!scope.ok || scope.activePairs.length !== pairs.length) return null;
    const summaryRelative = s15MaterializationFollowupDispatchPath(recoveryId);
    if (!summaryRelative) return null;
    const summaryFile = path.join(root, ...summaryRelative.split("/"));
    if (fs.existsSync(summaryFile)) {
      const existing = readJson(summaryFile);
      const sameIdentity = existing?.kind === summary.kind && existing?.episode === summary.episode && existing?.batchHash === summary.batchHash &&
        existing?.recoveryId === recoveryId && existing?.frontierDigest === frontierDigest;
      if (!sameIdentity || canonicalJsonSha256(existing) !== canonicalJsonSha256(summary)) return null;
    }
    atomicJson(summaryFile, summary);
    const summarySha256 = sha(summaryFile);
    return {recoveryId, recoveryToken, frontierDigest, summaryPath: path.relative(root, summaryFile).replaceAll("\\", "/"), summarySha256, summary, scope};
  } catch { return null; }
}

// Compatibility wrapper retained for the qualification campaign tests/caller. It cannot fall
// through to production because an explicitly supplied invalid qualification context is rejected
// by sealMaterializationFollowupDispatch above.
export function sealQualificationMaterializationFollowup({root = process.cwd(), job, stage, recovery, qualification = null} = {}) {
  const noEgress = qualification || build1QualificationFixtureReviewNoEgressEligibility({root, episode: job?.episode});
  if (!noEgress?.eligible) return null;
  return sealMaterializationFollowupDispatch({root, job, stage, recovery, qualification: noEgress});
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
export function exactS15SuccessorDagEligibility({root = process.cwd(), job, failure = job?.state?.failure} = {}) {
  const state = job?.state || {};
  const successorDAG = failure?.successorDAG && typeof failure.successorDAG === "object" ? failure.successorDAG : null;
  // Historical stale-successor rebinding is a Grocery EP002 compatibility repair. Fresh generic
  // continuations derive a new identity from their current gap/context rather than rebinding this
  // fixed legacy recovery generation.
  const exactBoundary = root && job?.episode === S15_RECOVERY_CONTINUATION_EPISODE && legacyGroceryEp002RecoveryScopeEligible({root, episode: job.episode}) && state.status === "failed-nonretryable" &&
    state.lastProgressStage === "S14" && failure?.stage === "S15" &&
    failure?.classification === "review-resourcing-exhausted" &&
    failure?.message === S15_TYPED_FRONTIER_FAILURE_MESSAGE &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    [S15_EXACT_CONTINUATION_REASON, S15_EXACT_SUCCESSOR_DAG_REASON].includes(state.terminalRecovery?.reason) &&
    failure?.batchHash === state.qualityGapRecovery?.batchHash;
  if (!exactBoundary || !successorDAG) return null;
  const reject = reason => ({eligible: false, reason});
  try {
    const manifestPath = String(successorDAG.manifest || "").replaceAll("\\", "/");
    const absoluteManifest = path.resolve(root, manifestPath);
    const absoluteRoot = path.resolve(root);
    if (!manifestPath || (absoluteManifest !== absoluteRoot && !absoluteManifest.startsWith(`${absoluteRoot}${path.sep}`)))
      return reject("exact S15 successor DAG manifest path escapes the repository");
    if (!fs.existsSync(absoluteManifest) || !fs.statSync(absoluteManifest).isFile())
      return reject("exact S15 successor DAG manifest is missing");
    const manifest = readJson(absoluteManifest);
    const manifestSha256 = sha(absoluteManifest);
    const receipt = state.terminalRecovery || {};
    if (String(successorDAG.manifestSha256 || "").toLowerCase() !== manifestSha256)
      return reject("exact S15 successor DAG manifest hash does not match its receipt");
    const manifestIdentity = validateS15RecoveryManifestIdentity({root, job, manifest});
    if (manifest.schemaVersion !== 1 || manifest.kind !== "s15-exact-recovery-continuation" || !manifestIdentity.ok ||
        !["prepared", "activated"].includes(manifest.status) || manifest.episode !== S15_RECOVERY_CONTINUATION_EPISODE ||
        manifest.stage !== "S15" || manifest.purpose !== S15_RECOVERY_CONTINUATION_PURPOSE ||
        manifest.recoveryId !== S15_RECOVERY_CONTINUATION_ID || manifest.frontierDigest !== S15_RECOVERY_CONTINUATION_FRONTIER ||
        successorDAG.recoveryId !== manifest.recoveryId || successorDAG.frontierDigest !== manifest.frontierDigest ||
        successorDAG.recoveryToken !== manifest.recoveryToken || manifest.batchHash !== failure.batchHash ||
        successorDAG.batchHash && successorDAG.batchHash !== manifest.batchHash ||
        successorDAG.purpose && successorDAG.purpose !== manifest.purpose ||
        receipt.recoveryId && receipt.recoveryId !== manifest.recoveryId ||
        receipt.frontierDigest && receipt.frontierDigest !== manifest.frontierDigest ||
        receipt.batchHash && receipt.batchHash !== manifest.batchHash ||
        !/^[A-Za-z0-9._:-]{8,200}$/.test(String(manifest.recoveryToken || "")))
      return reject(`exact S15 successor DAG identity does not match the current ${S15_RECOVERY_CONTINUATION_EPISODE} frontier`);
    const candidateFile = path.join(root, "assets", "history", "_review", "candidates.json");
    const gapFile = path.resolve(root, state.qualityGapRecovery?.gapFile || failure.gapFile || "assets/history/_review/shortlist_gaps.json");
    const candidates = readJson(candidateFile), gaps = readJson(gapFile);
    if (candidates?.episode !== S15_RECOVERY_CONTINUATION_EPISODE || candidates?.batchHash !== failure.batchHash ||
        gaps?.episode !== S15_RECOVERY_CONTINUATION_EPISODE || gaps?.batchHash !== failure.batchHash || !Array.isArray(gaps?.gaps))
      return reject("exact S15 successor DAG current batch evidence is foreign or unavailable");
    const exactFrontier = manifest.exactFrontier ? (() => {
      const sealPath = path.resolve(root, String(manifest.exactFrontier.summaryPath || ""));
      const rootPath = path.resolve(root);
      if (!manifest.exactFrontier.summaryPath || (sealPath !== rootPath && !sealPath.startsWith(`${rootPath}${path.sep}`)) || !fs.existsSync(sealPath))
        throw new Error("exact S15 successor DAG dispatch-summary seal is missing");
      const summarySha256 = sha(sealPath);
      if (summarySha256 !== String(manifest.exactFrontier.summarySha256 || "").toLowerCase())
        throw new Error("exact S15 successor DAG dispatch summary changed");
      const summary = readJson(sealPath);
      if (summary.status !== "read-only-plan" || summary.episode !== S15_RECOVERY_CONTINUATION_EPISODE || summary.stage !== "S15" || summary.batchHash !== failure.batchHash ||
          summary.recoveryId !== manifest.recoveryId || summary.frontierDigest !== manifest.frontierDigest || !Array.isArray(summary.units))
        throw new Error("exact S15 successor DAG dispatch-summary seal is foreign");
      return {...manifest.exactFrontier, summaryPath: path.relative(root, sealPath).replaceAll("\\", "/"), summarySha256, summary};
    })() : null;
    const currentGapSha256 = sha(gapFile);
    if (!/^[a-f0-9]{64}$/i.test(String(manifest.gapSha256 || "")) || currentGapSha256 === String(manifest.gapSha256).toLowerCase())
      return null;
    const typedQueues = buildTypedReviewGapQueues(gaps.gaps, candidates.items || {});
    const reviewQueues = [...(typedQueues.ambiguousReview || []), ...(typedQueues.actionWindow || [])];
    if (!reviewQueues.length) return reject("exact S15 successor DAG requires the current non-empty typed frontier");
    if (reviewQueues.some(row => !Array.isArray(row.shortlistCandidateIds) || row.shortlistCandidateIds.length === 0))
      return reject("exact S15 successor DAG current typed frontier has no hash-bound candidate artifacts");
    // Never let a changed gap projection widen beyond the sealed successor receipt.  The
    // current reducer may remove rows provider-free, but it may not introduce new allocation or
    // candidate identities under the same recoveryId/frontierDigest.
    const priorQueues = [...(manifest.queues?.ambiguousReview || []), ...(manifest.queues?.actionWindow || [])];
    const priorByName = new Map(priorQueues.map(row => [String(row?.allocationId || row?.name || ""), new Set((row?.candidateIds || row?.shortlistCandidateIds || []).map(String))]));
    if (!priorByName.size || reviewQueues.some(row => {
      const name = String(row.name || ""), prior = priorByName.get(name);
      return !prior || row.shortlistCandidateIds.some(candidateId => !prior.has(String(candidateId)));
    })) return reject("exact S15 successor DAG current frontier is not a subset of its sealed receipt");
    return {
      eligible: true,
      reason: S15_EXACT_SUCCESSOR_DAG_REASON,
      manifestPath,
      manifestSha256,
      manifest,
      exactFrontier,
      currentGapFile: path.relative(root, gapFile).replaceAll("\\", "/"),
      currentGapSha256,
      typedQueues,
      reviewQueues,
      requiresTransmissionAuthorization: true,
    };
  } catch (error) {
    return reject(`exact S15 successor DAG evidence is unavailable: ${error.message}`);
  }
}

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
        if (valid) {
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
  if (["provider-deferred", "provider-rate-limited", "rate-limit", "rate-limited"].includes(explicit)) return {kind: "provider-deferred"};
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
  const productionClass = String(record?.productionClass || "").trim().toLowerCase();
  const fallbackLadder = Array.isArray(record?.fallbackLadder) ? record.fallbackLadder.map(value => String(value).trim().toLowerCase()) : [];
  const generatedResidualAuthorized = ["illustrative", "illustrative-context", "contextual"].includes(productionClass) &&
    fallbackLadder.includes("generated-last") &&
    record?.evidenceBearing !== true &&
    !/named person|named event|primary source|archival|citation|exact fact|quotation|quote|map|diagram|stat\s*card|data\s*card|timeline|evidence card|package|brand|product|ingredient|label|logo/.test(
      `${(Array.isArray(record?.mustShow) ? record.mustShow : []).join(" ")} ${(Array.isArray(record?.mustAvoid) ? record.mustAvoid : []).join(" ")}`.toLowerCase(),
    );
  return {
    eligible: record?.mediaType === "image" && classification.kind === "illustrative-terminal" && generatedResidualAuthorized,
    kind: classification.kind,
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
    const gapEpisode = String(gapsDoc.episode || "").toUpperCase();
    if (!gapEpisode || gapEpisode !== String(episode || "").toUpperCase()) return null;
    if (!gapsDoc.batchHash || gapsDoc.batchHash !== candidates.batchHash) return null;
    if (!candidates.items || typeof candidates.items !== "object") return null;
    const gapRows = (Array.isArray(gapsDoc.gaps) ? gapsDoc.gaps : [])
      .filter(gap => gap && gap.source === "review-quality" && typeof gap.name === "string" && candidates.items[gap.name])
      .map(gap => ({name: gap.name, source: "review-quality", reason: String(gap.reason || ""), classification: classifyReviewGap({gap, record: {...candidates.items[gap.name], name: gap.name}})}))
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
        gaps, coverageGaps, stageIds: [...meta.stageIds], cycleCount: priorCycleCount,
        maxEpisodeWideningCycles, minResolvedGapsPerPass, maxLowYieldRecoveryPasses,
        maxIncompleteCoverageRecoveryCycles, gapCount: gaps.length, previousYield: observedYield,
        reviewYield, noYieldCycles, lowYieldStop: lowYieldExhausted ? "consecutive-low-yield" : null,
        coverageRecovery: {
          attempts: priorCoverageRecoveryAttempts,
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
      };
    }
    if (lowYieldExhausted) {
      return {
        exhausted: true,
        gapFile,
        gapSha256,
        batchHash: gapsDoc.batchHash,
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
      };
    }
    if (priorCycleCount >= maxEpisodeWideningCycles && alreadyRecovered?.batchHash !== gapsDoc.batchHash) {
      return {
        exhausted: true,
        gapFile,
        gapSha256,
        batchHash: gapsDoc.batchHash,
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
      };
    }
    const fingerprint = crypto.createHash("sha256").update(JSON.stringify({episode: String(episode || "").toUpperCase(), batchHash: gapsDoc.batchHash, gaps})).digest("hex");
    return {gapFile, gapSha256, fingerprint, batchHash: gapsDoc.batchHash, gaps, stageIds: [...meta.stageIds], cycleCount: priorCycleCount + 1, maxEpisodeWideningCycles, minResolvedGapsPerPass, maxLowYieldRecoveryPasses, gapCount: gaps.length, previousYield: observedYield, reviewYield, noYieldCycles, lowYieldStop: null};
  } catch { return null; }
}

// A bounded S15 quality-gap recovery deliberately runs S12 before S13. S12 may replace the
// immutable candidate batch while consuming the exact review-quality gap request that triggered
// the recovery. The S13 shortlister is stricter (correctly): it only widens a gap projection whose
// batchHash equals the CURRENT candidate batch. Carry that already-authorized projection across
// the S12 boundary by changing only its batch seal. This is not a new recovery request and grants
// no provider/query authority; names/reasons must remain byte-for-byte equivalent as data, every
// named allocation must still exist, and any drift fails closed before S13 can run.
export function rebindQualityGapProjectionAfterCandidateRefresh({root, episode, qualityRecovery} = {}) {
  const normalizedEpisode = String(episode || "").trim().toUpperCase();
  if (!root || !/^EP\d{3,}$/.test(normalizedEpisode) || !qualityRecovery || qualityRecovery.coverageIncomplete === true)
    return {ok: false, error: "quality-gap projection rebind is outside the bounded semantic recovery scope"};
  const gapReference = String(qualityRecovery.gapFile || "").replaceAll("\\", "/");
  if (!gapReference) return {ok: false, error: "quality-gap projection rebind has no declared gap file"};
  const base = path.resolve(root), gapFile = path.resolve(root, gapReference), candidatesFile = path.resolve(root, "assets/history/_review/candidates.json");
  if (gapFile === base || !gapFile.startsWith(`${base}${path.sep}`) || candidatesFile === base || !candidatesFile.startsWith(`${base}${path.sep}`))
    return {ok: false, error: "quality-gap projection rebind path escapes the workspace"};
  if (![gapFile, candidatesFile].every(file => fs.existsSync(file) && fs.statSync(file).isFile()))
    return {ok: false, error: "quality-gap projection rebind inputs are missing"};
  try {
    const gapsDoc = readJson(gapFile), candidates = readJson(candidatesFile);
    const oldBatchHash = String(qualityRecovery.batchHash || ""), newBatchHash = String(candidates?.batchHash || "");
    if (String(gapsDoc?.episode || "").toUpperCase() !== normalizedEpisode || String(candidates?.episode || "").toUpperCase() !== normalizedEpisode ||
        gapsDoc?.batchHash !== oldBatchHash)
      return {ok: false, error: "quality-gap projection rebind inputs are stale or foreign"};
    // If S12 proved the same immutable batch, the original projection is already current. Preserve
    // legacy/synthetic test batch labels here; strict SHA-shaped identity is required only when a
    // real batch transition is being authorized.
    if (newBatchHash === oldBatchHash) return {ok: true, changed: false, gapFile, oldBatchHash, newBatchHash, oldGapSha256: sha(gapFile), newGapSha256: sha(gapFile)};
    if (!/^[a-f0-9]{64}$/i.test(oldBatchHash) || !/^[a-f0-9]{64}$/i.test(newBatchHash))
      return {ok: false, error: "quality-gap projection rebind requires exact old/new batch hashes"};
    const oldGapSha256 = sha(gapFile), expectedGapSha256 = String(qualityRecovery.gapSha256 || "").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(expectedGapSha256) || oldGapSha256 !== expectedGapSha256)
      return {ok: false, error: "quality-gap projection bytes changed after recovery eligibility was sealed"};
    const documentRows = Array.isArray(gapsDoc.gaps) ? gapsDoc.gaps : [];
    const authorizedRows = Array.isArray(qualityRecovery.gaps) ? qualityRecovery.gaps : [];
    const normalize = rows => rows.map(row => ({name: String(row?.name || ""), source: String(row?.source || ""), reason: String(row?.reason || "")}))
      .sort((a, b) => a.name.localeCompare(b.name) || a.source.localeCompare(b.source) || a.reason.localeCompare(b.reason));
    const currentRows = normalize(documentRows), expectedRows = normalize(authorizedRows);
    if (!currentRows.length || currentRows.length !== documentRows.length || currentRows.length !== expectedRows.length ||
        currentRows.some(row => !row.name || row.source !== "review-quality") || JSON.stringify(currentRows) !== JSON.stringify(expectedRows))
      return {ok: false, error: "quality-gap projection rows changed after the bounded request was sealed"};
    const names = currentRows.map(row => row.name);
    if (!candidates?.items || typeof candidates.items !== "object" || names.some(name => !candidates.items[name]))
      return {ok: false, error: "quality-gap projection names are not all present in the refreshed candidate batch"};
    atomicJson(gapFile, {...gapsDoc, batchHash: newBatchHash});
    const newGapSha256 = sha(gapFile);
    return {ok: true, changed: true, gapFile, oldBatchHash, newBatchHash, oldGapSha256, newGapSha256, gapCount: names.length, names};
  } catch (error) {
    return {ok: false, error: `quality-gap projection rebind failed: ${error.message}`};
  }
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
const INPUT_ENVELOPE_MAX_BYTES=512*1024;
const textInput=/\.(?:json|md|txt|srt|vtt|csv|ya?ml|mjs|js|ts|tsx|jsx|css|html)$/i;
export function inputEvidenceEnvelope(root,inputs,episode,{maxBytes=INPUT_ENVELOPE_MAX_BYTES}={}) {
  const seen=new Map(), evidence=[]; let used=0,requiresFileAccess=false;
  for(const relative of inputs || []) {
    const file=path.join(root,String(relative).replaceAll("EP###",episode)), rel=norm(path.relative(root,file)), exists=fs.existsSync(file), bytes=exists&&fs.statSync(file).isFile()?fs.readFileSync(file):null,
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
    // a disabled lane (for example an exhausted Alibaba model) and would otherwise park the whole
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
    const frontierSha256 = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    return {deferClass: marker.deferClass || "provider-transport", retryNames: marker.names.slice(), batchHash: marker.batchHash, frontierSha256, generatedAt: marker.generatedAt || null};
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
    fs.renameSync(temp, markerFile);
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
const atomicJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
};
const leaseGuardWaitArray = new Int32Array(new SharedArrayBuffer(4));
const sleepSync = (ms) => Atomics.wait(leaseGuardWaitArray, 0, 0, ms);
const osProcessAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code !== "ESRCH";
  }
};
const supervisorLeaseLostError = (message = "canonical supervisor lease ownership was lost") => {
  const error = new Error(message);
  error.code = "SUPERVISOR_LEASE_LOST";
  return error;
};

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
  const receiptBase = {
    schemaVersion: 1, status: "applying", kind: "candidate-outcome-rebind", episode,
    oldBatchHash, newBatchHash, planSha256: expectedPlanSha256, names: planResult.names,
    providerQueries: 0, poolsReused: planResult.names.length, candidateIdentitySha256: identitySha256,
    reboundCandidateIdentitySha256: planResult.reboundCandidateIdentitySha256, startedAt: now(),
  };
  atomicJson(receiptFile, receiptBase);
  for (const {file, doc} of downstream) {
    const nextDoc = {...doc};
    if (nextDoc.batchHash === oldBatchHash) nextDoc.batchHash = newBatchHash;
    if (nextDoc.candidateBatchHash === oldBatchHash) nextDoc.candidateBatchHash = newBatchHash;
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

export function readPolicy(root) {
  const file = path.join(root, "production", "SUPERVISOR_POLICY.json");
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
  return policy;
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
  if (job.episode && !/^EP\d{3,}$/i.test(job.episode))
    throw new Error("episode must match EP### when supplied");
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
const snapshotPathDisappeared=error=>error?.code==="ENOENT";
function stableSnapshotDigest(file,cacheKey) {
  for(let attempt=0;attempt<3;attempt++) {
    try {
      const before=fs.statSync(file,{bigint:true}),signature=statSignature(before),cached=snapshotHashCache.get(cacheKey);
      if(cached?.signature===signature)return cached.digest;
      const digest=sha(file),afterSignature=statSignature(fs.statSync(file,{bigint:true}));
      if(signature===afterSignature){snapshotHashCache.set(cacheKey,{signature,digest});return digest;}
    } catch(error) {
      if(!snapshotPathDisappeared(error))throw error;
      snapshotHashCache.delete(cacheKey);
      if(attempt===2)return null;
    }
  }
  throw new Error(`workspace file changed continuously during reasoning snapshot: ${file}`);
}
function snapshotDirectoryEntries(dir,{allowMissing=false}={}) {
  for(let attempt=0;attempt<3;attempt++) {
    try { return fs.readdirSync(dir,{withFileTypes:true}); }
    catch(error) {
      if(!snapshotPathDisappeared(error) || !allowMissing)throw error;
      if(attempt===2)return null;
    }
  }
  return null;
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
  const walk = (dir,allowMissing=false) => {
    const entries=snapshotDirectoryEntries(dir,{allowMissing});
    if(!entries)return;
    for (const ent of entries) {
      const full = path.join(dir, ent.name),
        rel = norm(path.relative(root, full));
      if (skipNames.has(ent.name) || skipRoots.has(rel)) continue;
      if (ent.isDirectory()) {
        // A pre-existing nested Git worktree is a separate ownership boundary, not part of this
        // project's reasoning mutation scope. Remember only repositories observed in the first
        // baseline: a worker-created directory containing `.git` is still traversed and detected.
        if (knownNested.has(rel)) {
          if (fs.existsSync(path.join(full,".git"))) continue;
          // A remembered nested worktree may later be removed/replaced. Never keep a stale
          // exclusion that would make an ordinary directory invisible to mutation snapshots.
          knownNested.delete(rel);
        }
        if (firstSnapshot && fs.existsSync(path.join(full,".git"))) { knownNested.add(rel); continue; }
        walk(full,true);
      }
      else if (ent.isFile()) {
        const cacheKey=`${rootKey}\0${rel}`,digest=stableSnapshotDigest(full,cacheKey);
        if(digest!==null){seenCacheKeys.add(cacheKey);out.set(rel,digest);}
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
const STAGE_HISTORY_CAP = 499;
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
function addedHeartbeatEvents(priorHistory,nextHistory) {
  if (!Array.isArray(priorHistory) || !Array.isArray(nextHistory) || nextHistory.length > STAGE_HISTORY_CAP) return null;
  for(let overlap=Math.min(priorHistory.length,nextHistory.length);overlap>=0;overlap--) {
    const retained=priorHistory.slice(priorHistory.length-overlap), prefix=nextHistory.slice(0,overlap), added=nextHistory.slice(overlap);
    if (!added.length || !isDeepStrictEqual(retained,prefix)) continue;
    if (isDeepStrictEqual([...priorHistory,...added].slice(-STAGE_HISTORY_CAP),nextHistory)) return added;
  }
  return null;
}
export function verifiedCurrentStageHeartbeat({root=process.cwd(),runId,before,after}={}) {
  if (!validStageRunId(runId) || !before?.journal || !after?.journal || typeof before.status !== "string" || typeof after.status !== "string") return false;
  const prior=before.journal, next=after.journal, priorRun=prior.active?.[runId], nextRun=next.active?.[runId];
  if (!validParentStageRun(priorRun,runId) || !validParentStageRun(nextRun,runId) || !timestampAdvances(prior.updatedAt,next.updatedAt)) return false;
  if (!stageStatusMatches(prior,before.status,runId) || !stageStatusMatches(next,after.status,runId)) return false;
  const events=addedHeartbeatEvents(prior.history,next.history);
  if (!events) return false;
  let current={...priorRun};
  for(const event of events) {
    if (event?.event !== "running" || event.runId !== runId || event.status !== "running" || !timestampAdvances(current.updatedAt,event.updatedAt)) return false;
    if (hasOwn(event,"note") && (typeof event.note !== "string" || (!hasOwn(current,"note") && !event.note))) return false;
    if (hasOwn(current,"note") && !hasOwn(event,"note")) return false;
    const expectedEvent={...current,status:"running",updatedAt:event.updatedAt};
    if (hasOwn(event,"note")) expectedEvent.note=event.note;
    if (!isDeepStrictEqual(event,{...expectedEvent,event:"running"})) return false;
    current=expectedEvent;
  }
  if (!timestampAdvances(current.updatedAt,next.updatedAt) || !isDeepStrictEqual(nextRun,current)) return false;
  const expected={...prior,updatedAt:next.updatedAt,active:{...prior.active,[runId]:current},history:next.history};
  if (!isDeepStrictEqual(next,expected)) return false;
  return true;
}
export function snapshotReasoningFiles(root,runId,observation,existing=snapshotFiles(root)) {
  const out=new Map(existing);
  const run=observation?.journal?.active?.[runId];
  if (!validStageRunId(runId) || !run || run.runId !== runId) return out;
  for(const file of [STAGE_JOURNAL,STAGE_STATUS,"build/stage_journal.json.lock",`build/stage_journal.json.${run.pid}.tmp`,`build/STAGE_STATUS.md.${run.pid}.tmp`]) out.delete(file);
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
const VALIDATION_REPAIR_SUFFIX = "-validation-repair";

// Validator feedback creates a short-lived internal work-order id so the repair is
// independently auditable.  That id is not a new producer contract, however: the
// reasoning task must retain the original workflow-step identity so hermetic fixtures
// (and any structured adapter) can route the bounded repair through the same declared
// producer.  Only the supervisor-generated suffix with an explicit repair payload is
// canonicalized; ordinary map/work-order ids remain literal.
function reasoningWorkflowStepId(step) {
  const id = String(step?.id || "");
  if (step?.repairFailure && id.endsWith(VALIDATION_REPAIR_SUFFIX)) {
    const source = id.slice(0, -VALIDATION_REPAIR_SUFFIX.length);
    if (source) return source;
  }
  return step?.id;
}

export function taskFor(step, stage, job, jobDir, model, root = process.cwd()) {
  const artifacts = [
    ...(step.artifacts || []),
    ...(step.artifact ? [step.artifact] : []),
  ].map((x) => String(x).replaceAll("EP###", job.episode));
  const reviewer = /independent-review/.test(step.kind || "");
  const independentReview = reviewer || /triage|research|candidate|qa|semantic/i.test(`${step.id} ${step.kind || ""}`);
  const stepBuild1 = normalizeBuild1Envelope(step || {}), stageBuild1 = normalizeBuild1Envelope(stage || {}), jobBuild1 = normalizeBuild1Envelope(job || {});
  const envelopeBuild1Semantics = [step, stage, job].some(level => isBuild1LikeTask(level || {}) || isBuild1Scoped(level || {}));
  if (envelopeBuild1Semantics && (stepBuild1.workOrderIdConflict || stageBuild1.workOrderIdConflict || jobBuild1.workOrderIdConflict)) {
    const error = new Error("Build-1 envelope declares conflicting work-order id aliases");
    error.code = "BUILD1_AUTHORITY_TARGET";
    throw error;
  }
  // Job metadata is the outer authority envelope; a stage may refine it but
  // cannot downgrade scope or disable Astra authority requirements.
  const levelConflict = build1InheritanceConflict(job || {}, stage || {});
  if (levelConflict) {
    const error = new Error(levelConflict);
    error.code = /forbidden worker/i.test(levelConflict) ? "BUILD1_WORKER_FORBIDDEN" : "BUILD1_SCOPE_CONFLICT";
    throw error;
  }
  const parentEnvelope = {
    ...(stage && typeof stage === "object" ? stage : {}),
    ...(job || {}),
    ...((stage?.inputs || job?.inputs) ? {inputs: {...(stage?.inputs || {}), ...(job?.inputs || {})}} : {}),
  };
  const inheritedMarker = [stage, job].some(level => isBuild1LikeTask(level || {}) && !isBuild1Scoped(level || {}));
  const anyBuild1Semantics = [step, stage, job].some(level => isBuild1LikeTask(level || {}) || isBuild1Scoped(level || {}));
  if (anyBuild1Semantics && [stepBuild1, stageBuild1, jobBuild1].some(envelope => envelope.workOrderIdMalformed)) {
    const error = new Error("Build-1 envelope declares a malformed work-order id alias");
    error.code = "BUILD1_AUTHORITY_TARGET";
    throw error;
  }
  const declaredWorkers = [stepBuild1, stageBuild1, jobBuild1]
    .flatMap(envelope => envelope.workerAliases || [envelope.effectiveWorkerModel || envelope.build1WorkerModel].filter(Boolean));
  if (anyBuild1Semantics && declaredWorkers.some(worker => !isAllowedBuild1Worker(worker))) {
    const error = new Error("Build-1 envelope declares a forbidden worker model");
    error.code = "BUILD1_WORKER_FORBIDDEN";
    throw error;
  }
  if (anyBuild1Semantics && [stepBuild1, stageBuild1, jobBuild1].some(envelope => envelope.buildScopeConflict || envelope.buildScopeEmpty || envelope.buildScopeMalformed || envelope.build1AuthorityRequiredMalformed || envelope.build1AuthorityRequiredConflict || envelope.build1AuthorityMalformed || envelope.build1AuthorityConflict || envelope.build1WorkerModelMalformed || envelope.build1WorkerModelConflict || envelope.providerMalformed || envelope.providerConflict || envelope.workOrderIdMalformed || envelope.providerAliases.some(value => value !== "agent-space"))) {
    const error = new Error("Build-1 envelope declares conflicting scope, authority, requirement, or worker aliases");
    error.code = "BUILD1_SCOPE_CONFLICT";
    throw error;
  }
  const inheritanceConflict = build1InheritanceConflict(parentEnvelope, step);
  if (inheritanceConflict) {
    const error = new Error(inheritanceConflict);
    error.code = "BUILD1_SCOPE_CONFLICT";
    throw error;
  }
  const hasStepScope = Object.prototype.hasOwnProperty.call(stepBuild1, "buildScope");
  const hasStageScope = Object.prototype.hasOwnProperty.call(stageBuild1, "buildScope");
  const hasJobScope = Object.prototype.hasOwnProperty.call(jobBuild1, "buildScope");
  const hasStepAuthorityRequired = Object.prototype.hasOwnProperty.call(stepBuild1, "build1AuthorityRequired");
  const hasStageAuthorityRequired = Object.prototype.hasOwnProperty.call(stageBuild1, "build1AuthorityRequired");
  const hasJobAuthorityRequired = Object.prototype.hasOwnProperty.call(jobBuild1, "build1AuthorityRequired");
  const hasStepAuthority = Object.prototype.hasOwnProperty.call(stepBuild1, "build1Authority");
  const hasStageAuthority = Object.prototype.hasOwnProperty.call(stageBuild1, "build1Authority");
  const hasJobAuthority = Object.prototype.hasOwnProperty.call(jobBuild1, "build1Authority");
  const hasStepWorker = Object.prototype.hasOwnProperty.call(stepBuild1, "workerModel");
  const hasStageWorker = Object.prototype.hasOwnProperty.call(stageBuild1, "workerModel");
  const hasJobWorker = Object.prototype.hasOwnProperty.call(jobBuild1, "workerModel");
  const build1Value = {
    ...step,
    ...((hasStepScope ? stepBuild1.buildScope : (hasStageScope ? stageBuild1.buildScope : (hasJobScope ? jobBuild1.buildScope : undefined))) !== undefined ? {buildScope: hasStepScope ? stepBuild1.buildScope : (hasStageScope ? stageBuild1.buildScope : jobBuild1.buildScope)} : {}),
    ...((hasStepAuthorityRequired ? stepBuild1.build1AuthorityRequired : (hasStageAuthorityRequired ? stageBuild1.build1AuthorityRequired : (hasJobAuthorityRequired ? jobBuild1.build1AuthorityRequired : undefined))) !== undefined ? {build1AuthorityRequired: hasStepAuthorityRequired ? stepBuild1.build1AuthorityRequired : (hasStageAuthorityRequired ? stageBuild1.build1AuthorityRequired : jobBuild1.build1AuthorityRequired)} : {}),
    ...((hasStepAuthority ? stepBuild1.build1Authority : (hasStageAuthority ? stageBuild1.build1Authority : (hasJobAuthority ? jobBuild1.build1Authority : undefined))) !== undefined ? {build1Authority: hasStepAuthority ? stepBuild1.build1Authority : (hasStageAuthority ? stageBuild1.build1Authority : jobBuild1.build1Authority)} : {}),
    ...((hasStepWorker ? stepBuild1.workerModel : (hasStageWorker ? stageBuild1.workerModel : (hasJobWorker ? jobBuild1.workerModel : undefined))) !== undefined ? {build1WorkerModel: hasStepWorker ? stepBuild1.workerModel : (hasStageWorker ? stageBuild1.workerModel : jobBuild1.workerModel)} : {}),
    ...(inheritedMarker ? {executionOnly: true} : {}),
  };
  const build1Like = isBuild1LikeTask({...build1Value, ...(inheritedMarker ? {executionOnly: true} : {})}), build1 = isBuild1Scoped(build1Value), deterministic = isDeterministicWork({...build1Value, operation: step.operation || step.kind || step.id});
  if (build1Like && !build1) {
    const error = new Error("Build-1 execution marker requires explicit scope and Astra authority");
    error.code = "BUILD1_AUTHORITY_MISSING";
    throw error;
  }
  const serialized = /lock|apply|merge|concat|final|advance|recovery|integrat|repin|phase.?1|hosted|acceptance|grocery|exact.?head/i.test(`${step.id} ${step.kind || ""} ${step.operation || ""}`);
  const authority = build1Value.build1Authority || null;
  const normalizedAuthority = authority ? extractBuild1Authority(authority) : null;
  const build1InputHashes = normalizedAuthority?.input_hashes || null;
  // Build-1 execution has one explicit Agent.Space worker lane.  The authority
  // envelope may override this with an exact discovered ID, but never leave the
  // worker implicit (the old Ox model is not a valid Build-1 executor).
  const build1Worker = build1Value.build1WorkerModel || build1Value.workerModel || build1Value.worker || build1Value.model || (build1 ? "gpt-5.6-luna" : null);
  const declaredWorkOrderIds = [...stepBuild1.workOrderIdAliases, ...stageBuild1.workOrderIdAliases, ...jobBuild1.workOrderIdAliases];
  const uniqueDeclaredWorkOrderIds = [...new Set(declaredWorkOrderIds)];
  if (build1Like && uniqueDeclaredWorkOrderIds.length > 1) {
    const error = new Error("Build-1 envelope declares competing work-order ids");
    error.code = "BUILD1_AUTHORITY_TARGET";
    throw error;
  }
  const expectedWorkOrderId = build1Like ? (uniqueDeclaredWorkOrderIds[0] || null) : null;
  if (build1 && !deterministic && !expectedWorkOrderId) {
    const error = new Error("Build-1 reasoning task requires an explicit durable work-order id");
    error.code = "BUILD1_AUTHORITY_TARGET";
    throw error;
  }
  const build1Check = build1 && !deterministic ? validateBuild1Task({root, task: {buildScope: BUILD1_SCOPE, build1AuthorityRequired: true, build1Authority: authority, ...(build1InputHashes ? {inputHashes: build1InputHashes} : {})}, authority, expectedWorkOrderId, workerModel: build1Worker, requireWorker: true}) : null;
  if (build1 && !deterministic && !build1Check?.ok) {
    const error = new Error(build1Check?.reason || "Build-1 authority rejected");
    error.code = build1Check?.code || "BUILD1_AUTHORITY_INVALID";
    throw error;
  }
  const workflowStepId = reasoningWorkflowStepId(step);
  const effectiveModel = build1 && !deterministic
    ? {...(model || {}), adapter: "agent-space", provider: "agent-space", model: build1Worker}
    : model;
  return {
    runId: `reasoning-${crypto.randomUUID()}`,
    kind: reviewer ? "independent-reviewer" : "producer",
    episode: job.episode,
    jobId: job.jobId,
    stage: stage.id,
    workflowStep: workflowStepId,
    purpose: workflowStepId,
    allowedArtifacts: artifacts,
    webSearch: step.webSearch,
    artifactContract: {
      schemaRequired: true,
      paths: artifacts,
      instruction: typeof step.instruction === "string" ? step.instruction : null,
      authoritativeInputs: (step.inputs || []).map((x) =>
        String(x).replaceAll("EP###", job.episode),
      ),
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
    model: effectiveModel,
    workerOrchestration: {
      deterministicFirst: true,
      reviewWorkspace: reviewer ? "isolated-packet" : "declared-artifacts-only",
      safeToParallelize: build1 ? (!serialized && (deterministic || independentReview)) : independentReview && !/lock|apply|merge|concat|final|advance|recovery/i.test(`${step.id} ${step.kind || ""}`),
      canonicalReducer: independentReview ? "supervisor" : null,
      canonicalWriter: build1 ? "astra-authorized-luna-execution-only" : "ox-alpha-free",
      specialistBoundary: "isolated-worktree-only",
      escalation: build1 ? ["luna", "luna-xhigh"] : (reviewer ? ["cheap-independent-families", "stronger-cheap", "dynamic-catalog-specialist", "luna"] : ["ox-canonical-writer", "dynamic-catalog-specialist", "luna-isolated-specialist"]),
      ...(build1 ? {buildScope: BUILD1_SCOPE, authorityRequired: !deterministic, executionOnly: true, localSolForbidden: true, provider: "agent-space", allowedWorkers: ["gpt-5.6-luna", "gpt-5.6-luna-xhigh"], parallelism: BUILD1_PARALLELISM_POLICY} : {}),
    },
    ...(build1 ? {buildScope: BUILD1_SCOPE, build1AuthorityRequired: !deterministic, build1Authority: authority, ...(expectedWorkOrderId ? {workOrderId: expectedWorkOrderId} : {}), build1AuthorityCheck: build1Check ? {ok: build1Check.ok, code: build1Check.code || null, reason: build1Check.reason || null} : null, executionOnly: true, localSolForbidden: true, allowedWorkers: ["gpt-5.6-luna", "gpt-5.6-luna-xhigh"]} : {}),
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
      ...(build1 ? ["Build-1 execution is permitted only with a current externally signed Astra authority and Luna/Luna-xhigh worker; native/local Sol is forbidden."] : []),
    ].filter(Boolean),
  };
}

// Duplicate durable rows are an authority-target ambiguity only when at least
// one row explicitly carries Build-1 semantics. Legacy recovery/migration rows
// may legitimately share a step id and retain their historical reconciliation.
export function hasDuplicateBuild1WorkflowRows(rows = []) {
  const byStep = new Map();
  for (const row of rows) {
    const stepId = String(row?.inputs?.stepId || "");
    const bucket = byStep.get(stepId) || [];
    bucket.push(row);
    byStep.set(stepId, bucket);
  }
  return [...byStep.values()].some(bucket => bucket.length > 1 && bucket.some(row => isBuild1LikeTask(row || {}) || isBuild1Scoped(row || {})));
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
  if (policy.reasoningAdapter === "opencode-go") return {adapter:"opencode-go",model:reasoning.codexModel||null,tier:"cheap",ceiling,escalated:false};
  if (typeof reasoning.codexModel !== "string" || !reasoning.codexModel.trim()) throw new Error("explicit cheap-tier Codex CLI model identifier is required");
  return {
    model: reasoning.codexModel,
    tier: "cheap",
    ceiling,
    escalated: false,
  };
}

export function validateArtifactProposal({root,task,result}) {
  const proposal=result?.proposal;
  if (!proposal || proposal.runId!==task.runId || proposal.episode!==task.episode || proposal.stage!==task.stage || proposal.workflowStep!==task.workflowStep) return {ok:false,error:"structured artifact proposal identity mismatch"};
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
    const relative=norm(evidence.path), file=path.join(root,relative);
    if (!evidence.path || path.isAbsolute(relative) || relative.split("/").includes("..")) return {ok:false,error:"structured artifact proposal authoritative input is stale or missing"};
    const exists=fs.existsSync(file);
    if (evidence.exists === false) {
      if (evidence.sha256 !== null || exists) return {ok:false,error:"structured artifact proposal authoritative input is stale or missing"};
      continue;
    }
    if (!exists || sha(file)!==evidence.sha256) return {ok:false,error:"structured artifact proposal authoritative input is stale or missing"};
  }
  for (const artifact of proposal.artifacts) atomicText(path.join(root,artifact.path),artifact.content);
  return {ok:true};
}
function atomicText(file,value) { fs.mkdirSync(path.dirname(file),{recursive:true}); const tmp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(tmp,value); fs.renameSync(tmp,file); }
// Generic package exit codes have no canonical provider-retry evidence path. Stage-runner
// failures record an exit/error but no provider-specific authority, so they fail closed.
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
  if (result?.status === 74 && step?.packageScript === "media:review:llm") return "quota-blocked";
  if (result?.status === 76 && step?.packageScript === "media:review:llm") return "transmission-authorization-required";
  if (result?.status === 75 && step?.packageScript === "media:review:llm") return "provider-retryable";
  if (step?.kind === "startup-mode") return "engine-not-ready";
  if (step?.kind === "provider-preflight") return "provider-retryable";
  if (
    /(validator|verifier|deterministic-review-verifier)/i.test(
      String(step?.kind || ""),
    )
  )
    return "episode-repairable";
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
        { cwd: root, stdio, env: { ...env, ...extraEnv } },
      );
      return { ...result, packageScript };
    },
  };
}
export function packageFailure(result, packageScript, step) {
  const classification = classifyPackageFailure(result, step);
  if (!classification) return null;
  const error = result?.error;
  const code = error?.code ? ` [${error.code}]` : "";
  const detail = error?.message || `exit ${result?.status}`;
  return {
    classification,
    error: `${packageScript}${result?.status === null && error ? " launch failed" : " exit"}${code}: ${detail}`,
    // Exit 75 is the canonical provider-deferred result for media review. Preserve the
    // distinction through the package boundary so the supervisor can wait without consuming
    // the finite engineering retry budget.
    providerDeferred: classification === "provider-retryable" && result?.status === 75,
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
export function statusForFailure(classification) {
  if (classification === "interrupted") return "claimed";
  if (
    [
      "engine-not-ready",
      "credential-blocked",
      "quota-blocked",
      "transmission-authorization-required",
      "budget-blocked",
      "blocked-recovery-evidence",
      "host-resource-blocked",
    ].includes(classification)
  )
    return "blocked-infrastructure";
  if (classification === "episode-repairable") return "repair-required";
  return "failed-nonretryable";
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

// A materialization-follow-up child is deliberately narrower than an ordinary S15 solve: it may
// consume only the exact marker-sealed units and cannot adaptively widen.  Once that one-use marker
// is verified and removed, a truthful typed frontier stop must therefore hand back to one fresh
// ordinary S15 process.  Reconstruct that handoff only from the durable consumed seal; never infer
// it from a reason string alone and never grant provider/network authority here.
function consumedMaterializationOrdinaryResumeEligibility({root, job, failure, authority} = {}) {
  const state = job?.state || {}, recovery = state.materializationRecovery || {};
  if (!root || !job?.jobId || failure?.stage !== "S15" || failure?.classification !== "review-resourcing-exhausted" ||
      failure?.message !== S15_TYPED_FRONTIER_FAILURE_MESSAGE || state.lastProgressStage !== "S14" ||
      state.qualityGapRecovery?.aggregateBoundary !== "REVIEW_RESOURCE_EXHAUSTED" ||
      state.qualityGapRecovery?.typedRecovery?.status !== "exhausted" || state.deferredWorker || state.qualityGapRecovery?.transportDeferred ||
      Number(failure?.gapTaxonomy?.providerCoverageIncomplete || 0) !== 0 || Number(failure?.gapTaxonomy?.providerDeferred || 0) !== 0 ||
      Number(failure?.gapTaxonomy?.reviewNotCompleted || 0) !== 0 ||
      recovery.stage !== "S14" || recovery.jobId !== job.jobId || recovery.reviewPending !== false ||
      recovery.batchHash !== failure.batchHash || !/^[a-f0-9]{64}$/i.test(String(recovery.requestSha256 || "")) ||
      !/^[A-Za-z0-9._:-]{8,200}$/.test(String(recovery.recoveryId || "")) ||
      !/^[A-Za-z0-9._:-]{8,200}$/.test(String(recovery.recoveryToken || "")) ||
      !/^[a-f0-9]{64}$/i.test(String(recovery.frontierDigest || "")) ||
      !/^[a-f0-9]{64}$/i.test(String(recovery.dispatchSummarySha256 || "")) ||
      String(recovery.sparseReviewFile || "").replaceAll("\\", "/") !== "assets/history/_review/typed_frontier_review.json") return null;
  const pairSet = Array.isArray(recovery.pairSet) ? recovery.pairSet : [];
  const durablePairKeys = normalizeMaterializationPairSet(pairSet);
  const pairCount = Number(recovery.pairs), attempts = Number(recovery.attempts), maxAttempts = Number(recovery.maxAttempts);
  if (!durablePairKeys || !Number.isInteger(pairCount) || pairCount < 1 || pairCount > 32 || pairSet.length !== pairCount ||
      !Number.isInteger(attempts) || !Number.isInteger(maxAttempts) || attempts < 1 || maxAttempts < 1 || attempts > maxAttempts) return null;
  const completedAt = Date.parse(recovery.completedAt || 0), consumedAt = Date.parse(recovery.consumedAt || 0), failureAt = Date.parse(failure.recordedAt || 0);
  if (!Number.isFinite(completedAt) || !Number.isFinite(consumedAt) || !Number.isFinite(failureAt) || consumedAt < completedAt || failureAt < consumedAt) return null;
  const markerFile = path.join(root, "assets", "history", "_review", "typed_frontier_review.json");
  if (fs.existsSync(markerFile)) return null;
  const generationId = /^[a-f0-9]{64}$/i.test(String(recovery.generationId || "")) ? String(recovery.generationId).toLowerCase() : null;
  const marker = {
    schemaVersion: 1,
    mode: "frontier",
    episode: job.episode,
    jobId: job.jobId,
    batchHash: recovery.batchHash,
    reviewScope: "materialization-follow-up",
    hydrateLedger: false,
    recoveryId: recovery.recoveryId,
    frontierDigest: recovery.frontierDigest,
    dispatchSummaryPath: recovery.dispatchSummaryPath,
    dispatchSummarySha256: recovery.dispatchSummarySha256,
    ...(generationId ? {materializationGenerationId: generationId} : {}),
  };
  const dispatch = readS15MaterializationFollowupDispatch({root, marker, episode: job.episode, jobId: job.jobId, batchHash: recovery.batchHash});
  if (!dispatch.ok || dispatch.summary?.recoveryToken !== recovery.recoveryToken || dispatch.summary?.materializationRequestSha256 !== recovery.requestSha256 ||
      (generationId ? dispatch.summary?.materializationGenerationId !== generationId : dispatch.summary?.materializationGenerationId != null)) return null;
  const summaryPairKeys = normalizeMaterializationPairSet((dispatch.summary?.units || []).map(unit => ({name: unit?.allocationId, candidateId: unit?.candidateId})));
  if (!summaryPairKeys || summaryPairKeys.join("\u0001") !== durablePairKeys.join("\u0001")) return null;
  try {
    const rootPath = path.resolve(root);
    const requestRelative = String(dispatch.summary?.materializationRequestPath || "").replaceAll("\\", "/");
    const requestFile = requestRelative ? path.resolve(root, requestRelative) : null;
    if (!requestFile || requestFile === rootPath || !requestFile.startsWith(`${rootPath}${path.sep}`) || !fs.existsSync(requestFile) ||
        !fs.statSync(requestFile).isFile() || sha(requestFile) !== recovery.requestSha256) return null;
    const request = readJson(requestFile);
    const requestPairKeys = normalizeMaterializationPairSet(request?.pairs);
    if (request?.episode !== job.episode || request?.batchHash !== recovery.batchHash ||
        classifyExpansionRequest({request, batchHash: recovery.batchHash, episode: job.episode}).state !== EXPANSION_REQUEST_STATE.CURRENT ||
        !requestPairKeys || requestPairKeys.join("\u0001") !== durablePairKeys.join("\u0001")) return null;
  } catch { return null; }
  if (!authority?.ok || failure.engineContract?.commit !== authority.commit) return null;
  const qualification = build1QualificationFixtureReviewNoEgressEligibility({root, episode: job.episode});
  const qualificationNoEgress = qualification?.eligible === true && qualification.mode === "qualification-fixture-local" &&
    qualification.networkAllowed === false && Number(qualification.providerCalls || 0) === 0 && qualification.canonicalEpisode === job.episode;
  // This same-HEAD continuation exists only for the synthetic qualification harness. Production
  // keeps the ordinary terminal-repair authority rule and therefore still requires a newer
  // approved recovery contract after a terminal failure.
  if (!qualificationNoEgress) return null;
  const identity = {
    recoveryId: recovery.recoveryId,
    recoveryToken: recovery.recoveryToken,
    frontierDigest: recovery.frontierDigest,
    requestSha256: recovery.requestSha256,
    batchHash: recovery.batchHash,
    ...(generationId ? {generationId} : {}),
  };
  const alreadyConsumed = [...(state.terminalRecoveryHistory || []), ...(state.terminalRecovery ? [state.terminalRecovery] : [])].some(entry =>
    entry?.reason === "bounded S15 consumed materialization ordinary resume" &&
    entry?.consumedMaterializationRecovery?.recoveryToken === identity.recoveryToken &&
    entry?.consumedMaterializationRecovery?.requestSha256 === identity.requestSha256 &&
    entry?.consumedMaterializationRecovery?.batchHash === identity.batchHash &&
    String(entry?.consumedMaterializationRecovery?.generationId || "") === String(identity.generationId || ""));
  if (alreadyConsumed) return {eligible: false, reason: "consumed materialization ordinary resume already attempted for this recovery"};
  return {eligible: true, reason: "bounded S15 consumed materialization ordinary resume", consumedMaterializationRecovery: identity};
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

// A typed frontier compiler creates a fresh continuation identity.  Keep the prior
// terminal receipt as immutable history, but make the fresh receipt the active recovery
// boundary before the next supervisor lease claim.  Leaving the old token active makes
// the resolver (correctly) fail closed on an identity mismatch and strands the ready DAG.
export function successorS15ContinuationPatch({job, continuation, authority, failure, now = () => new Date().toISOString()} = {}) {
  const manifest = continuation?.manifest;
  if (!manifest || !continuation?.manifestPath || !continuation?.manifestSha256)
    throw new Error("successor S15 continuation rebind requires a complete manifest receipt");
  for (const field of ["recoveryId", "recoveryToken", "frontierDigest", "batchHash"])
    if (!manifest[field]) throw new Error(`successor S15 continuation rebind is missing ${field}`);
  const currentFailure = failure || job?.state?.failure || job?.failure;
  if (!currentFailure || currentFailure.stage !== "S15")
    throw new Error("successor S15 continuation rebind requires the current S15 failure");
  const at = String(typeof now === "function" ? now() : now);
  const priorRecovery = job?.state?.terminalRecovery || null;
  const terminalRecoveryHistory = [...(job?.state?.terminalRecoveryHistory || [])];
  if (priorRecovery && !terminalRecoveryHistory.some(row => row?.attemptedAt === priorRecovery.attemptedAt && row?.failureFingerprint === priorRecovery.failureFingerprint))
    terminalRecoveryHistory.push(priorRecovery);
  const failureFingerprint = sha256Object(currentFailure);
  const failureHistory = [...(job?.state?.failureHistory || [])];
  if (!failureHistory.some(row => sha256Object(row) === failureFingerprint))
    failureHistory.push({...currentFailure, preservedAt: at});
  const authorityPinnedAt = authority?.pinnedAt == null ? null : new Date(authority.pinnedAt).toISOString();
  return {
    status: "claimed",
    failure: null,
    failureHistory,
    terminalRecoveryHistory,
    terminalRecovery: {
      ...(priorRecovery || {}),
      attemptedAt: at,
      stage: "S15",
      reason: S15_EXACT_CONTINUATION_REASON,
      authorityCommit: authority?.commit || null,
      authorityPinnedAt,
      failureRecordedAt: currentFailure.recordedAt || at,
      failureEngineCommit: currentFailure.engineContract?.commit || null,
      failureFingerprint,
      legacyProvenance: null,
      recoveryContract: S15_EXACT_CONTINUATION_CONTRACT,
      manifestPath: continuation.manifestPath,
      manifestSha256: continuation.manifestSha256,
      recoveryId: manifest.recoveryId,
      recoveryToken: manifest.recoveryToken,
      frontierDigest: manifest.frontierDigest,
      batchHash: manifest.batchHash,
      postFrontierMaterialization: null,
      workflowClaimFailureCompatibility: null,
    },
    terminalRecoveryProgress: {
      stage: "S15",
      successorCompiledAt: at,
      manifestPath: continuation.manifestPath,
      manifestSha256: continuation.manifestSha256,
      recoveryId: manifest.recoveryId,
      recoveryToken: manifest.recoveryToken,
      frontierDigest: manifest.frontierDigest,
    },
  };
}

// A previously claimed targeted replenishment is a durable operation in its own right.
// Migrate the exact active receipt once into that record; later resumes use its identity and
// scope instead of relying on where a wrapped predecessor failure happens to be stored.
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
export function exactTargetedSourceReviewContinuationEligibility({root, job, failure = job?.state?.failure} = {}) {
  const state = job?.state || {};
  if (!root || !job?.episode || state.lastProgressStage !== "S14" ||
      state.terminalRecovery?.reason !== S15_EXACT_CONTINUATION_REASON ||
      failure?.stage !== "S15" || failure?.classification !== "review-resourcing-exhausted" ||
      failure?.message !== "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" ||
      !/^[a-f0-9]{64}$/i.test(String(failure.batchHash || "")) ||
      state.qualityGapRecovery?.typedRecovery?.status !== "exhausted" ||
      state.deferredWorker || state.qualityGapRecovery?.transportDeferred ||
      Number(failure.gapTaxonomy?.providerCoverageIncomplete || 0) !== 0 ||
      Number(failure.gapTaxonomy?.providerDeferred || 0) !== 0) return null;
  const operation = resolveActiveTargetedSourceReviewOperation({root, episode: job.episode, currentBatchHash: failure.batchHash});
  if (!operation || operation.relation !== "exact-current-batch") return null;
  return {
    recoveryId: operation.recoveryId,
    batchHash: operation.batchHash,
    names: operation.names,
    pairs: operation.pairs,
    relation: operation.relation,
    recoveryFile: operation.recoveryFile,
  };
}

// A recovery workflow can fail at the claim boundary after the exact S15 frontier has already
// been materialized.  Reconstruct only the current, tokenized workflow order at its attempt
// ceiling and only when the preserved typed frontier proves the same batch.  This compatibility
// bridge never authorizes transmission; the caller still performs the normal exact authority
// preflight before claiming the replacement workflow order.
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
    const workOrderFile = path.join(root, "production", "jobs", job.jobId, "work_orders.json");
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
export function targetedSourceRefreshEligibility({root, job, failure = job?.state?.failure} = {}) {
  const state = job?.state || {};
  const quality = state.qualityGapRecovery || {};
  const typed = quality.typedRecovery || {};
  if (!root || !job?.episode || state.lastProgressStage !== "S14" || failure?.stage !== "S15" ||
      failure?.classification !== "review-resourcing-exhausted" ||
      failure?.message !== "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" ||
      !/^[a-f0-9]{64}$/i.test(String(failure.batchHash || "")) ||
      quality.aggregateBoundary !== "REVIEW_RESOURCE_EXHAUSTED" ||
      quality.coverageIncomplete !== true || quality.coverageRecovery?.attempts < quality.coverageRecovery?.maxAttempts ||
      typed.status !== "exhausted" || Number(typed.sourceRefreshAttempts || 0) >= 1 ||
      state.deferredWorker || quality.transportDeferred || quality.terminalMissRecovery?.status === "completed" ||
      Number(failure.gapTaxonomy?.videoActionWindowMissing || 0) !== 0 ||
      Number(failure.gapTaxonomy?.reviewNotCompleted || 0) !== 0) return null;
  try {
    const candidatesFile = path.join(root, "assets/history/_review/candidates.json");
    const gapFile = path.join(root, String(failure.gapFile || "assets/history/_review/shortlist_gaps.json").replaceAll("\\", "/"));
    const candidates = readJson(candidatesFile), gapsDoc = readJson(gapFile);
    if (candidates?.episode !== job.episode || candidates.batchHash !== failure.batchHash ||
        gapsDoc?.episode !== job.episode || !Array.isArray(quality.coverageRecovery?.gaps) ||
        quality.batchHash !== candidates.batchHash) return null;
    const stateGaps = new Map((Array.isArray(quality.gaps) ? quality.gaps : []).map(gap => [gap?.name, gap]));
    const currentGaps = new Map((Array.isArray(gapsDoc.gaps) ? gapsDoc.gaps : []).map(gap => [gap?.name, gap]));
    const sourceNames = [...new Set(quality.coverageRecovery.gaps)].filter(name => {
      const stateGap = stateGaps.get(name), currentGap = currentGaps.get(name);
      const kind = stateGap?.classification?.kind || stateGap?.class?.kind || currentGap?.classification;
      return typeof name === "string" && name && candidates.items?.[name] &&
        ["provider-coverage-incomplete", "semantic_exhausted", "global_assignment_conflict"].includes(kind);
    }).sort();
    if (!sourceNames.length || sourceNames.length > 6) return null;
    const registry = readJson(path.join(root, "build/config/provider_registry.json"));
    const registryById = new Map((registry.providers || []).map(provider => [provider.id, provider]));
    const providerPriority = mediaType => mediaType === "video" ? ["pexels", "pixabay", "youtube"] : ["pexels", "pixabay", "unsplash"];
    const clean = value => String(value || "").replace(/\s+/g, " ").replace(/[\u0000-\u001f]/g, " ").trim();
    const rows = [];
    for (const name of sourceNames) {
      const record = candidates.items[name], expected = new Set(Array.isArray(record.expectedProviders) ? record.expectedProviders : []);
      const providers = providerPriority(record.mediaType).filter(id => {
        const provider = registryById.get(id);
        return expected.has(id) && provider?.enabled !== false &&
          (provider.capabilities || []).includes(record.mediaType);
      }).slice(0, 2);
      if (!providers.length) continue;
      const subject = clean([...(record.mustShow || []), record.visualIntent || record.intendedUse, record.narrativeContext].join(" "));
      const suffix = record.mediaType === "video" ? "documentary b-roll footage alternate source" : "editorial documentary still alternate source";
      const query = clean(`${subject} ${suffix}`).slice(0, 220);
      if (query.length < 12) continue;
      for (const provider of providers) {
        const queryRole = "targeted-source-refresh";
        const queryHash = crypto.createHash("sha256").update(JSON.stringify({provider, query, queryRole})).digest("hex");
        rows.push({name, provider, query, queryPass: 4, queryRole, queryHash,
          priorCandidateIds: (record.candidates || []).map(candidate => candidate?.id).filter(Boolean)});
      }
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
    const registryById = new Map((registry.providers || []).map(provider => [provider.id, provider]));
    const providerPriority = mediaType => mediaType === "video" ? ["pexels", "pixabay", "youtube"] : ["pexels", "pixabay", "unsplash"];
    const clean = value => String(value || "").replace(/\s+/g, " ").replace(/[\u0000-\u001f]/g, " ").trim();
    const rows = [];
    for (const name of sourceNames) {
      const record = candidates.items[name], expected = new Set(Array.isArray(record.expectedProviders) ? record.expectedProviders : []);
      const providers = providerPriority(record.mediaType).filter(id => {
        const provider = registryById.get(id);
        return expected.has(id) && provider?.enabled !== false && (provider.capabilities || []).includes(record.mediaType);
      }).slice(0, 2);
      if (!providers.length) continue;
      const subject = clean([...(record.mustShow || []), record.visualIntent || record.intendedUse, record.narrativeContext].join(" "));
      const suffix = record.mediaType === "video" ? "documentary b-roll footage replenishment source" : "editorial documentary still replenishment source";
      const query = clean(`${subject} ${suffix}`).slice(0, 220);
      if (query.length < 12) continue;
      for (const provider of providers) {
        const queryRole = "targeted-source-replenishment";
        const queryHash = crypto.createHash("sha256").update(JSON.stringify({provider, query, queryRole})).digest("hex");
        rows.push({name, provider, query, queryPass: 4, queryRole, queryHash,
          priorCandidateIds: (record.candidates || []).map(candidate => candidate?.id).filter(Boolean)});
      }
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
    const registryById = new Map((registry.providers || []).map(provider => [provider.id, provider]));
    const providerPriority = mediaType => mediaType === "video" ? ["pexels", "pixabay", "youtube"] : ["pexels", "pixabay", "unsplash"];
    const clean = value => String(value || "").replace(/\s+/g, " ").replace(/[\u0000-\u001f]/g, " ").trim();
    const rows = [];
    for (const name of sourceNames) {
      const record = candidates.items[name], expected = new Set(Array.isArray(record.expectedProviders) ? record.expectedProviders : []);
      const providers = providerPriority(record.mediaType).filter(id => {
        const provider = registryById.get(id);
        return expected.has(id) && provider?.enabled !== false && (provider.capabilities || []).includes(record.mediaType);
      }).slice(0, 2);
      if (!providers.length) continue;
      const subject = clean([...(record.mustShow || []), record.visualIntent || record.intendedUse, record.narrativeContext].join(" "));
      const suffix = record.mediaType === "video" ? "documentary b-roll footage second replenishment source" : "editorial documentary still second replenishment source";
      const query = clean(`${subject} ${suffix}`).slice(0, 220);
      if (query.length < 12) continue;
      for (const provider of providers) {
        const queryRole = "targeted-source-replenishment-continuation";
        const queryHash = crypto.createHash("sha256").update(JSON.stringify({provider, query, queryRole})).digest("hex");
        rows.push({name, provider, query, queryPass: 4, queryRole, queryHash, priorCandidateIds: (record.candidates || []).map(candidate => candidate?.id).filter(Boolean)});
      }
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

const targetedSourcePairKey = (name, candidateId) => `${String(name || "")}\u0000${String(candidateId || "")}`;

// Candidate ids are provider identities, not allocation identities. The same fetched asset (or
// fixture row) can legitimately appear in several beat pools. Resolve an exact recovery pair only
// inside the allocation that requested it; otherwise a cross-beat duplicate id can silently bind
// the wrong query/relevance/materialization row. Within one allocation preserve the historical
// artifact-bearing preference used by the reviewer.
export function resolveTargetedSourceRefreshPairCandidates({candidateItems, pairs, hasArtifact = () => false} = {}) {
  if (!candidateItems || typeof candidateItems !== "object" || Array.isArray(candidateItems) || !Array.isArray(pairs)) return null;
  const resolved = new Map();
  for (const pair of pairs) {
    const name = String(pair?.name || ""), candidateId = String(pair?.candidateId || "");
    if (!name || !candidateId) return null;
    const rows = Array.isArray(candidateItems?.[name]?.candidates)
      ? candidateItems[name].candidates.filter(candidate => String(candidate?.id || "") === candidateId)
      : [];
    if (!rows.length) return null;
    let chosen = rows[0];
    for (const row of rows.slice(1)) if (!hasArtifact(chosen) && hasArtifact(row)) chosen = row;
    resolved.set(targetedSourcePairKey(name, candidateId), chosen);
  }
  return resolved;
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
    if (!resolveTargetedSourceRefreshPairCandidates({candidateItems: candidates.items || {}, pairs})) return null;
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
  // A prior supervisor can persist a typed blocked-recovery-evidence record after discovering
  // that activated progress lagged a freshly compiled exact successor. Preserve that diagnostic,
  // but reconstruct only the immediately preceding exact S15 review failure so the canonical
  // continuation eligibility path can adopt the sealed successor; unrelated blocked-recovery
  // errors remain ineligible.
  if (failure?.classification === "blocked-recovery-evidence" && failure?.stage === "S15" &&
      failure?.message === "activated exact S15 continuation workflow identity is unavailable or foreign" &&
      state.terminalRecovery?.reason === S15_EXACT_CONTINUATION_REASON) {
    const prior = [...(state.failureHistory || [])].reverse().find(entry =>
      entry?.stage === "S15" &&
      ((entry.classification === "nonretryable" && /^media:review:llm exit: exit (1|3|4294967295)$/.test(String(entry.message || ""))) ||
       (entry.classification === "review-resourcing-exhausted" && entry.message === S15_TYPED_FRONTIER_FAILURE_MESSAGE)));
    if (prior) failure = prior;
  }
  if (state.status !== "failed-nonretryable" || !failure?.stage || failure.classification === "invalid-manifest")
    return {eligible: false, reason: "not a stage-scoped production terminal failure"};
  if (!authority?.ok) return {eligible: false, reason: "no machine-authorized committed reapproval"};
  if (isCursorProjectionOnlyAuthority(authority))
    return {eligible: false, reason: "cursor projection repair does not authorize terminal recovery"};
  const activatedExactResume = activatedExactWorkflowResumeEligibility({root: context.root, job, authority, failure});
  if (activatedExactResume?.eligible) {
    const priorAttempt = [...(state.terminalRecoveryHistory || []), ...(state.terminalRecovery ? [state.terminalRecovery] : [])]
      .find(entry => entry?.reason === S15_EXACT_CONTINUATION_REASON && entry?.authorityCommit === authority.commit && entry?.manifestSha256 === activatedExactResume.exactContinuation.manifestSha256);
    if (priorAttempt) return {eligible: false, reason: "exact S15 continuation already attempted for this manifest/authority pair"};
    return {
      eligible: true,
      reason: S15_EXACT_CONTINUATION_REASON,
      failureFingerprint: crypto.createHash("sha256").update(JSON.stringify(activatedExactResume.typedFailure)).digest("hex"),
      recoveryContract: S15_EXACT_CONTINUATION_CONTRACT,
      exactContinuation: activatedExactResume.exactContinuation,
      activatedExactResume,
    };
  }
  const activatedExactReviewResume = activatedExactContinuationReviewFailureEligibility({root: context.root, job, authority, failure});
  if (activatedExactReviewResume) {
    if (!activatedExactReviewResume.eligible) return activatedExactReviewResume;
    return {
      eligible: true,
      reason: S15_EXACT_CONTINUATION_REASON,
      failureFingerprint: activatedExactReviewResume.failureFingerprint,
      recoveryContract: S15_EXACT_CONTINUATION_CONTRACT,
      exactContinuation: activatedExactReviewResume.exactContinuation,
      // The run claim path uses this marker to retain the activated progress record rather
      // than clearing it as if this were a generic post-materialization retry.
      activatedExactResume: activatedExactReviewResume,
    };
  }
  const failureFingerprint = crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex");
  const consumedMaterializationResume = consumedMaterializationOrdinaryResumeEligibility({root: context.root, job, failure, authority});
  if (consumedMaterializationResume) {
    if (!consumedMaterializationResume.eligible) return consumedMaterializationResume;
    return {...consumedMaterializationResume, failureFingerprint};
  }
  // A current, exact continuation manifest is a distinct recovery contract. Validate it
  // before any legacy S15 branch so a sealed frontier cannot fall through to generic replay.
  // Transmission is deliberately checked later, immediately before the reviewer package;
  // this boundary only proves the delegated recovery authority and immutable local DAG.
  // A bounded frontier run may publish a successor DAG in the contemporary failure record
  // before the outer supervisor gets a chance to promote that manifest into terminalRecovery.
  // Validate that successor directly here so the next lease claim can atomically promote the
  // new token/hash-bound continuation instead of replaying the already-consumed receipt.
  const successorDAG = failure?.successorDAG && typeof failure.successorDAG === "object" ? failure.successorDAG : null;
  const successorManifestPath = successorDAG?.manifest || null;
  const exactContinuation = validateExactS15Continuation({
    root: context.root,
    job: {...job, state: {...state, failure}},
    authority,
    ...(successorManifestPath ? {manifestPath: successorManifestPath} : {}),
    transmissionEligible: false,
  });
  if (exactContinuation.eligible && successorDAG) {
    const successorMatchesManifest = successorDAG.manifestSha256 === exactContinuation.manifestSha256 &&
      successorDAG.recoveryId === exactContinuation.manifest.recoveryId &&
      successorDAG.recoveryToken === exactContinuation.manifest.recoveryToken &&
      successorDAG.frontierDigest === exactContinuation.manifest.frontierDigest;
    if (!successorMatchesManifest) return {eligible: false, reason: "exact S15 successor DAG does not match its continuation manifest"};
  }
  if (exactContinuation.eligible) {
    const priorAttempt = [...(state.terminalRecoveryHistory || []), ...(state.terminalRecovery ? [state.terminalRecovery] : [])]
      .find(entry => entry?.reason === S15_EXACT_CONTINUATION_REASON && entry?.authorityCommit === authority.commit && entry?.manifestSha256 === exactContinuation.manifestSha256);
    if (priorAttempt) return {eligible: false, reason: "exact S15 continuation already attempted for this manifest/authority pair"};
    return {
      eligible: true,
      reason: S15_EXACT_CONTINUATION_REASON,
      failureFingerprint,
      recoveryContract: S15_EXACT_CONTINUATION_CONTRACT,
      exactContinuation,
    };
  }
  // A prior supervisor can leave the current exact typed frontier sealed without ever
  // publishing the new continuation manifest. Treat that one hash-bound S15 boundary as a
  // recoverable successor-DAG compilation request; do not route it through generic S12-S14
  // widening or the legacy cursor projector.
  const staleSuccessorDag = exactS15SuccessorDagEligibility({root: context.root, job: {...job, state: {...state, failure}}, failure});
  if (staleSuccessorDag && !staleSuccessorDag.eligible)
    return staleSuccessorDag;
  const needsExactSuccessorDag = staleSuccessorDag?.eligible === true || (failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === S15_TYPED_FRONTIER_FAILURE_MESSAGE &&
    state.lastProgressStage === "S14" &&
    state.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED" &&
    state.qualityGapRecovery?.typedRecovery?.status === "exhausted" &&
    failure.batchHash === state.qualityGapRecovery?.batchHash &&
    state.terminalRecovery?.reason === "bounded S15 targeted source review continuation" &&
    state.terminalRecovery?.recoveryContract === S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT &&
    !targetedSourceReviewContinuationEligibility({root: context.root, job, failure}));
  if (needsExactSuccessorDag && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "reapproval predates exact S15 successor frontier"};
    const priorAttempt = [...(state.terminalRecoveryHistory || []), ...(state.terminalRecovery ? [state.terminalRecovery] : [])]
      .find(entry => entry?.reason === S15_EXACT_SUCCESSOR_DAG_REASON && entry?.authorityCommit === authority.commit);
    if (priorAttempt) return {eligible: false, reason: "exact S15 successor DAG already attempted under this authority"};
    return {
      eligible: true,
      reason: S15_EXACT_SUCCESSOR_DAG_REASON,
      failureFingerprint,
      recoveryContract: "s15-exact-successor-dag-v1",
      exactSuccessorDag: staleSuccessorDag?.eligible ? staleSuccessorDag : null,
    };
  }
  const exactTargetedSourceReviewContinuation = exactTargetedSourceReviewContinuationEligibility({root: context.root, job, failure});
  if (exactTargetedSourceReviewContinuation && hasProtectedApprovalAuthority(authority)) {
    const terminalFailureAt = Date.parse(failure.recordedAt || state.updatedAt || 0);
    if (!Number.isFinite(terminalFailureAt) || !Number.isFinite(authority.pinnedAt) || authority.pinnedAt <= terminalFailureAt)
      return {eligible: false, reason: "exact targeted-source review continuation requires a newer engine commit"};
    if (!state.terminalRecovery?.authorityCommit || state.terminalRecovery.authorityCommit === authority.commit)
      return {eligible: false, reason: "exact targeted-source review continuation requires a distinct recovery authority"};
    const priorAttempt = [...(state.terminalRecoveryHistory || []), ...(state.terminalRecovery ? [state.terminalRecovery] : [])]
      .find(entry => entry?.reason === "bounded S15 targeted source review continuation" &&
        entry?.authorityCommit === authority.commit);
    if (priorAttempt) return {eligible: false, reason: "exact targeted-source review continuation already attempted under this authority"};
    return {
      eligible: true,
      reason: "bounded S15 targeted source review continuation",
      failureFingerprint,
      targetedSourceReviewContinuation: exactTargetedSourceReviewContinuation,
      recoveryContract: S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT,
    };
  }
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

const DEFAULT_HOST_BOOT_ID = `boot-${Math.round((Date.now() - os.uptime() * 1000) / 60_000)}`;

export class AutopilotSupervisor {
  constructor({
    root,
    executor,
    reasoningAdapter,
    now = () => Date.now(),
    observeChanges,
    instanceId,
    beforeReserveMkdir,
    isProcessAlive,
    processId = process.pid,
    hostBootId = DEFAULT_HOST_BOOT_ID,
    watchFenceToken = process.env.WASSUP_DOC_WATCH_FENCE_TOKEN || null,
    gitHead,
  }) {
    this.root = root;
    this.executor = executor;
    this.reasoningAdapter = reasoningAdapter;
    this.now = now;
    this.observeChanges = observeChanges;
    this.instanceId = instanceId || crypto.randomUUID();
    this.leaseId = null;
    // Internal ownership marker for the narrow guard-held lease path.  This is process-local and
    // cannot be asserted by a caller merely by passing {guardHeld:true}.
    this.heldLeaseGuards = new Set();
    this.beforeReserveMkdir = beforeReserveMkdir;
    this.gitHead = gitHead;
    this.processId = processId;
    this.hostBootId = String(hostBootId || DEFAULT_HOST_BOOT_ID);
    this.watchFenceToken = String(watchFenceToken || "").trim() || null;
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
  timestamp() {
    return new Date(this.now()).toISOString();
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
  leasePaths(dir) {
    const lease = path.join(dir, ".supervisor-lease");
    return {
      lease,
      ownerFile: path.join(lease, "owner.json"),
      // Keep arbitration outside the lease directory and outside the job directory itself.
      // Reclaim can therefore rename the lease, and S30 can move the job directory, without
      // moving/deleting the mutex that fences those operations.
      guard: `${dir}.supervisor-lease.lock`,
    };
  }
  inspectLease(dir, policy) {
    const paths = this.leasePaths(dir);
    if (!fs.existsSync(paths.lease)) return {present:false, active:false, reclaimable:true, state:"absent", owner:null};
    if (!fs.existsSync(paths.ownerFile)) return {present:true, active:false, reclaimable:true, state:"orphaned-unpublished", owner:null};
    let owner;
    try { owner = json(paths.ownerFile); }
    catch (error) { return {present:true, active:true, reclaimable:false, state:"malformed", owner:null, error:error.message}; }
    const released = owner?.released === true && owner?.release?.instanceId === owner.instanceId && owner?.release?.pid === owner.pid && (!owner?.leaseId || owner?.release?.leaseId === owner.leaseId) && ["engine-not-ready","terminal-repair-ineligible"].includes(owner?.release?.reason) && Number.isFinite(Date.parse(owner.release?.releasedAt || ""));
    if (released) return {present:true, active:false, reclaimable:true, state:"released", owner};
    if (owner?.released === true) return {present:true, active:true, reclaimable:false, state:"malformed-release", owner};
    const heartbeat = Date.parse(owner?.heartbeatAt || ""), stale = !Number.isFinite(heartbeat) || this.now() - heartbeat > Number(policy?.leaseTimeoutSeconds || 900) * 1000;
    const ownerAlive = this.isProcessAlive(owner?.pid), ownerBootId = String(owner?.hostBootId || "");
    const active = Boolean(ownerAlive && ((ownerBootId && ownerBootId === this.hostBootId) || (!ownerBootId && !stale)));
    return {present:true, active, reclaimable:!active, state:active?"active":ownerBootId && ownerBootId !== this.hostBootId?"prior-boot":ownerAlive?"expired-legacy":"dead-owner", owner, stale, ownerAlive};
  }
  withLeaseGuard(dir, callback, {timeoutMs = 500} = {}) {
    const {guard} = this.leasePaths(dir), token = crypto.randomUUID(), deadline = Date.now() + Math.max(0, Number(timeoutMs || 0));
    let acquired = false;
    while (!acquired) {
      try {
        // The guard is a sibling file, not a directory, so active-job directory scans can never
        // mistake an in-flight arbitration record for a production job. O_EXCL gives one winner.
        const fd = fs.openSync(guard, "wx");
        try {
          fs.writeFileSync(fd, `${JSON.stringify({schemaVersion: 1, token, pid: process.pid, acquiredAt: new Date().toISOString()}, null, 2)}\n`);
        } finally {
          fs.closeSync(fd);
        }
        acquired = true;
      } catch (error) {
        if (error?.code !== "EEXIST") throw error;
        let stale = false;
        try {
          const guardOwner = json(guard);
          stale = !osProcessAlive(Number(guardOwner?.pid));
        } catch {
          try { stale = Date.now() - fs.statSync(guard).mtimeMs > 30_000; } catch { stale = true; }
        }
        if (stale) {
          const tombstone = `${guard}.stale.${crypto.randomUUID()}`;
          try {
            fs.renameSync(guard, tombstone);
            fs.rmSync(tombstone, {force: true});
            continue;
          } catch (renameError) {
            if (!["ENOENT", "EEXIST", "EPERM", "EACCES"].includes(renameError?.code)) throw renameError;
          }
        }
        if (Date.now() >= deadline) return {acquired: false, value: undefined};
        sleepSync(5);
      }
    }
    this.heldLeaseGuards.add(guard);
    try {
      return {acquired: true, value: callback()};
    } finally {
      this.heldLeaseGuards.delete(guard);
      try {
        const guardOwner = json(guard);
        if (guardOwner?.token === token && guardOwner?.pid === process.pid) fs.rmSync(guard, {force: true});
      } catch { /* a replaced/removed guard is never deleted speculatively */ }
    }
  }
  ownsLeaseValue(value) {
    return Boolean(
      this.leaseId &&
      value &&
      value.released !== true &&
      value.instanceId === this.instanceId &&
      value.pid === this.processId &&
      value.leaseId === this.leaseId
    );
  }
  withLeaseOwnership(dir, callback) {
    const guarded = this.withLeaseGuard(dir, () => {
      let owner;
      try { owner = json(this.leasePaths(dir).ownerFile); } catch { throw supervisorLeaseLostError("canonical supervisor lease owner is unavailable"); }
      if (!this.ownsLeaseValue(owner)) throw supervisorLeaseLostError();
      return callback(owner);
    });
    if (!guarded.acquired) throw supervisorLeaseLostError("canonical supervisor lease ownership could not be revalidated");
    return guarded.value;
  }
  persistOwned(dir, job, patch, {productionClose = null} = {}) {
    const timestamp = this.timestamp(), nextState = {
      ...(job.state || {}),
      ...patch,
      updatedAt: timestamp,
      heartbeatAt: timestamp,
    };
    const productionProof = updateProductionProof({root:this.root,job,nextState,timestamp,closeValidation:productionClose});
    if (productionProof) nextState.productionProof = productionProof;
    atomicJson(path.join(dir, "job.json"), {...job, state: nextState});
    job.state = nextState;
    return job;
  }
  persist(dir, job, patch) {
    return this.withLeaseOwnership(dir, () => this.persistOwned(dir, job, patch));
  }
  refreshCursorAfterTerminalFailure({dir, job, boundary, reason = "terminal failure"} = {}) {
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
    const selective = preservedGapNames.length > 0;
    atomicJson(terminalAttestation, {
      schemaVersion: 1,
      kind: "terminal-review-quality",
      scope: selective ? "selective-terminal" : "complete-terminal",
      episode: job.episode,
      batchHash: qualityRecovery.batchHash,
      gapSha256: qualityRecovery.gapSha256,
      gaps: terminalGapRows.map(gap => ({name: gap.name, source: gap.source, reason: gap.reason})),
      preservedGapNames: preservedGapNames.slice().sort(),
      proof: {
        exhausted: true,
        selectiveTerminal: selective,
        cycleCount: qualityRecovery.cycleCount,
        maxEpisodeWideningCycles: qualityRecovery.maxEpisodeWideningCycles,
        noYieldCycles: qualityRecovery.noYieldCycles,
        source: qualityRecovery.source || "review-quality",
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
    if (typeof this.executor.refreshCursor === "function") {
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
      qualityGapRecovery: {...qualityRecovery, terminalMissRecovery: {status: "completed", batchHash: qualityRecovery.batchHash, scope: selective ? "selective-terminal" : "complete-terminal", gaps: terminalGapRows.length, preservedGapNames, attestation: path.relative(this.root, terminalAttestation).replaceAll("\\", "/"), completedAt: this.timestamp()}, completedAt: this.timestamp()},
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
    const typedS15Boundary = /^EP\d{3,}$/.test(String(job?.episode || "")) &&
      primary.stage === "S15" &&
      primary.classification === "review-resourcing-exhausted" &&
      primary.message === S15_TYPED_FRONTIER_FAILURE_MESSAGE &&
      job?.state?.lastProgressStage === "S14" &&
      job?.state?.qualityGapRecovery?.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED";
    if (typedS15Boundary) return {ok: true, projectionDeferred: true, reason: "typed S15 terminal boundary is cursor-projectable only after exact successor compilation"};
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
  claim(policy, {episode = null, jobId = null} = {}) {
    const p = this.paths(policy), requestedEpisode = episode ? String(episode).toUpperCase() : null, requestedJobId = jobId ? String(jobId) : null;
    const matches = job => (!requestedEpisode || String(job?.episode || "").toUpperCase() === requestedEpisode) && (!requestedJobId || String(job?.jobId || "") === requestedJobId);
    for (const dir of [p.inbox, p.active])
      fs.mkdirSync(dir, { recursive: true });
    const isActiveProductionCandidate = (entry) => {
      const dir = path.join(p.active, entry.name), manifest = path.join(dir, "job.json");
      if (fs.existsSync(manifest)) return true;
      try {
        const entries = fs.readdirSync(dir, {withFileTypes:true});
        // Active production jobs always retain either their manifest or visible payload/evidence.
        // Hidden-only directories are control-plane namespaces (for example the canonical
        // engineering writer lease) and must never be claimed or rewritten as production jobs.
        // Keep an empty directory fail-closed: it can be an interrupted inbox->active rename.
        return entries.length === 0 || entries.some(child => !child.name.startsWith("."));
      } catch {
        // An unreadable active directory is an integrity anomaly, not something to silently skip.
        return true;
      }
    };
    const active = fs
      .readdirSync(p.active, { withFileTypes: true })
      .filter((x) => x.isDirectory() && isActiveProductionCandidate(x))
      .sort((a, b) => a.name.localeCompare(b.name))
      .find((x) => {
        try {
          const dir = path.join(p.active, x.name);
          let job = json(path.join(dir, "job.json"));
          if (!matches(job)) return false;
          if (job.state?.blockedExternal?.nextProbeAt && Date.parse(job.state.blockedExternal.nextProbeAt) > this.now()) return false;
          if (job.state?.deferredWorker?.nextEligibleAt && Date.parse(job.state.deferredWorker.nextEligibleAt) > this.now() && !staleUnknownProviderDefer(this.root, job.state, this.now())) return false;
          if (job.state?.status === "failed-nonretryable") {
            const terminalFailure = job.state?.failure || job.failure || {};
            if (terminalFailure.classification === "invalid-manifest") return false;
            // Terminal reconciliation is deliberately deferred until after run() acquires
            // the lease; claim() must not write cursor or job state while merely scanning.
            return true;
          }
          return job.state?.status !== "completed";
        } catch {
          return true;
        }
      });
    if (active) return path.join(p.active, active.name);
    const blocked = fs.readdirSync(p.active, {withFileTypes:true}).filter(x=>x.isDirectory() && isActiveProductionCandidate(x)).sort((a,b)=>a.name.localeCompare(b.name)).map(x=>path.join(p.active,x.name)).map(dir=>{
      try { const job=json(path.join(dir,"job.json")), state=job.state||{}, failure=state.failure||job.failure||{}; if(!matches(job)) return null; if(state.status==="completed" || failure.classification==="invalid-manifest") return null; const lease=this.inspectLease(dir,policy),owner=lease.owner; if(lease.active && owner?.instanceId!==this.instanceId) return {status:"leased",jobId:job.jobId,episode:job.episode,leaseState:lease.state}; if(state.blockedExternal?.nextProbeAt && Date.parse(state.blockedExternal.nextProbeAt)>this.now()) return {status:"blocked-infrastructure",jobId:job.jobId,episode:job.episode,stage:failure.stage||state.lastProgressStage||null,nextProbeAt:state.blockedExternal.nextProbeAt,reason:state.blockedExternal.remediation||state.blockedExternal.reason||"host capability blocker"}; if(state.deferredWorker?.nextEligibleAt && Date.parse(state.deferredWorker.nextEligibleAt)>this.now()) return {status:"provider-deferred",jobId:job.jobId,episode:job.episode,stage:failure.stage||state.lastProgressStage||null,nextEligibleAt:state.deferredWorker.nextEligibleAt,reason:state.deferredWorker.reason||"provider cooldown"}; if(state.status==="failed-nonretryable") { const eligibility=terminalRepairEligibility(job,readTerminalRepairAuthority(this.root,{gitHead:this.gitHead}),{root:this.root}); if(!eligibility.eligible) return {status:"terminal-repair-ineligible",jobId:job.jobId,episode:job.episode,stage:failure.stage||null,reason:eligibility.reason}; } return null; } catch(error) { return {status:"repair-required",jobId:path.basename(dir),reason:error.message}; }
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
        const file = path.join(p.inbox, x.name, "job.json");
        if (!fs.existsSync(file)) return false;
        try { return matches(json(file)); } catch { return !requestedEpisode && !requestedJobId; }
      }),
      incomplete = requestedEpisode || requestedJobId ? [] : incoming.filter(
        (x) => !fs.existsSync(path.join(p.inbox, x.name, "job.json")),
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
      source = path.join(p.inbox, next.name),
      target = path.join(p.active, next.name);
    try {
      fs.renameSync(source, target);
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
    const derived = path.basename(dir),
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
  acquireLease(dir, job, policy, {guardHeld = false} = {}) {
    this.leaseId = null;
    const paths = this.leasePaths(dir);
    if (guardHeld && !this.heldLeaseGuards.has(paths.guard)) return false;
    const establishLease = () => {
      const writeOwner = (reclaimed) => {
        const leaseId = crypto.randomUUID();
        atomicJson(paths.ownerFile, {
          instanceId: this.instanceId,
          pid: this.processId,
          leaseId,
          hostBootId: this.hostBootId,
          ...(this.watchFenceToken ? {watchFenceToken: this.watchFenceToken} : {}),
          heartbeatAt: this.timestamp(),
          ...(reclaimed ? {reclaimed: true} : {}),
        });
        this.leaseId = leaseId;
      };
      const establish = (archive = null, {keepArchive = false} = {}) => {
        if (archive) {
          if (fs.existsSync(archive)) return false;
          try { fs.renameSync(paths.lease, archive); } catch { return false; }
        }
        try {
          fs.mkdirSync(paths.lease);
          writeOwner(Boolean(archive));
          if (archive && !keepArchive) fs.rmSync(archive, {recursive: true, force: true});
          return true;
        } catch {
          try { if (fs.existsSync(paths.lease)) fs.rmSync(paths.lease, {recursive: true, force: true}); } catch {}
          if (archive && fs.existsSync(archive) && !fs.existsSync(paths.lease)) {
            try { fs.renameSync(archive, paths.lease); } catch {}
          }
          this.leaseId = null;
          return false;
        }
      };
      if (!fs.existsSync(paths.lease)) return establish();
      if (!fs.existsSync(paths.ownerFile)) return establish(`${paths.lease}.orphan.${crypto.randomUUID()}`);
      let owner;
      try { owner = json(paths.ownerFile); } catch { return false; }
      if (owner.instanceId === this.instanceId && owner.pid === this.processId && !owner.released) {
        if (owner.leaseId) {
          this.leaseId = owner.leaseId;
          return true;
        }
        // Upgrade an exact legacy owner in place while the sibling guard prevents ABA.
        const leaseId = crypto.randomUUID();
        atomicJson(paths.ownerFile, {...owner, leaseId, hostBootId: owner.hostBootId || this.hostBootId});
        this.leaseId = leaseId;
        return true;
      }
      const released =
        owner?.released === true &&
        owner?.release?.instanceId === owner.instanceId &&
        owner?.release?.pid === owner.pid &&
        (!owner?.leaseId || owner?.release?.leaseId === owner.leaseId) &&
        ["engine-not-ready","terminal-repair-ineligible"].includes(owner?.release?.reason) &&
        Number.isFinite(Date.parse(owner.release?.releasedAt || ""));
      if (released) return establish(`${paths.lease}.released.${owner.instanceId}`, {keepArchive: true});
      // A malformed release record is not an ordinary dead lease: treating it as reclaimable
      // would let forged handoff provenance bypass validation.
      if (owner?.released === true) return false;
      const stale = this.now() - Date.parse(owner.heartbeatAt || 0) > Number(policy?.leaseTimeoutSeconds || 900) * 1000;
      const ownerAlive = this.isProcessAlive(owner.pid), ownerBootId = String(owner?.hostBootId || "");
      // Same-boot liveness alone is not an eternal veto. A watcher generation that has already
      // been atomically superseded may reclaim its predecessor only after the predecessor lease
      // heartbeat is stale. Fresh leases and legacy/tokenless owners retain the conservative rule;
      // the outer dead-man admits a new watch generation only when no authoritative child stage
      // or lease heartbeat remains fresh.
      const ownerWatchFenceToken = String(owner?.watchFenceToken || "").trim();
      const supersededWatchGeneration = Boolean(stale && this.watchFenceToken && ownerWatchFenceToken && ownerWatchFenceToken !== this.watchFenceToken);
      if (ownerAlive && ownerBootId && ownerBootId === this.hostBootId && !supersededWatchGeneration) return false;
      if (ownerAlive && !ownerBootId && !stale) return false;
      const priorFence = String(owner?.leaseId || owner?.instanceId || "legacy").replace(/[^A-Za-z0-9._-]/g, "_");
      return establish(`${paths.lease}.stale.${priorFence}.${crypto.randomUUID()}`);
    };
    // Successor handoff already holds the predecessor/successor sibling guard while atomically
    // moving ownership.  Re-entering withLeaseGuard on the same path would self-deadlock and
    // falsely report a leased successor; ordinary callers retain the guarded path by default.
    if (guardHeld) return establishLease() === true;
    const guarded = this.withLeaseGuard(dir, establishLease);
    return guarded.acquired && guarded.value === true;
  }
  heartbeat(dir) {
    const guarded = this.withLeaseGuard(dir, () => {
      let value;
      try { value = json(this.leasePaths(dir).ownerFile); } catch { return false; }
      if (!this.ownsLeaseValue(value)) return false;
      atomicJson(this.leasePaths(dir).ownerFile, {...value, heartbeatAt: this.timestamp()});
      return true;
    });
    return guarded.acquired && guarded.value === true;
  }
  releaseLease(dir, reason, {job = null, recordJobState = false} = {}) {
    const guarded = this.withLeaseGuard(dir, () => {
      let value;
      try { value = json(this.leasePaths(dir).ownerFile); } catch { return null; }
      // No caller can release a peer's lease. Unknown/malformed ownership is fail-closed.
      if (!this.ownsLeaseValue(value) || !["engine-not-ready","terminal-repair-ineligible"].includes(reason)) return null;
      const releasedAt = this.timestamp();
      const release = {instanceId: this.instanceId, pid: this.processId, leaseId: this.leaseId, reason, releasedAt};
      atomicJson(this.leasePaths(dir).ownerFile, {...value, released: true, release, heartbeatAt: releasedAt});
      if (job && recordJobState) {
        this.persistOwned(dir, job, {
          leaseRelease: {...release, recordedAt: this.timestamp(), handoff: "owner-controlled"},
        });
      }
      this.leaseId = null;
      return release;
    });
    return guarded.acquired ? guarded.value : null;
  }
  reserve(policy, job, {allowExistingArtifacts = false} = {}) {
    const p = this.paths(policy);
    fs.mkdirSync(p.reservations, { recursive: true });
    const used = (id) =>
      fs.existsSync(path.join(p.reservations, id)) ||
      fs.existsSync(path.join(this.root, "scripts", id)) ||
      fs.existsSync(path.join(this.root, "videos", id));
    const explicit = job.episode?.toUpperCase();
    if (explicit) {
      const dir = path.join(p.reservations, explicit), reservation = path.join(dir, "reservation.json");
      const exactExisting = () => {
        if (!fs.existsSync(dir)) return false;
        if (!fs.statSync(dir).isDirectory() || !fs.existsSync(reservation) || !fs.statSync(reservation).isFile()) throw new Error(`episode reservation collision: ${explicit}`);
        let existing;
        try { existing = json(reservation); } catch { throw new Error(`episode reservation collision: ${explicit}`); }
        if (existing?.episode === explicit && existing?.jobId === job.jobId) return true;
        throw new Error(`episode reservation collision: ${explicit}`);
      };
      if (exactExisting()) return explicit;
      // Pre-existing episode artifacts without this exact reservation belong to another/historical
      // production namespace. Never adopt them into a fresh prospective job.
      if (!allowExistingArtifacts && (fs.existsSync(path.join(this.root, "scripts", explicit)) || fs.existsSync(path.join(this.root, "videos", explicit)))) throw new Error(`episode reservation collision: ${explicit}`);
      // Publish the complete reservation namespace atomically. A crash before rename leaves only a
      // hidden sibling staging directory; restart can safely retry. A concurrent exact winner is
      // accepted idempotently, while any foreign winner remains a collision.
      const staging = path.join(p.reservations, `.reservation-${explicit}-${crypto.randomUUID()}`);
      try {
        fs.mkdirSync(staging);
        atomicJson(path.join(staging, "reservation.json"), {episode: explicit, jobId: job.jobId, reservedAt: this.timestamp()});
        fs.renameSync(staging, dir);
        return explicit;
      } catch (error) {
        try { fs.rmSync(staging, {recursive:true,force:true}); } catch {}
        if (fs.existsSync(dir) && exactExisting()) return explicit;
        if (error?.code === "EEXIST" || error?.code === "EPERM" || error?.code === "ENOTEMPTY") throw new Error(`episode reservation collision: ${explicit}`);
        throw error;
      }
    }
    let candidate = `EP${String(1).padStart(3, "0")}`,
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
  compileS15SolverSourceDeficiencySuccessor({dir, job} = {}) {
    const compiled = compileS15SolverSourceDeficiencySuccessor({root: this.root, job, now: () => this.timestamp()});
    if (!compiled?.eligible) return compiled || {eligible: false, reason: "s15 solver source deficiency successor is not eligible"};
    this.persist(dir, job, {
      status: "claimed",
      failure: null,
      deferredWorker: {status: "deferred-exact-source-successor", nextEligibleAt: null, provider: null, reason: "exact S15 solver deficiency successor is prepared with transmission closed", manifestPath: compiled.manifestPath, manifestSha256: compiled.manifestSha256, recoveryId: compiled.manifest.recoveryId || compiled.manifest.parent?.recoveryId || null, recoveryToken: compiled.manifest.recoveryToken || null, frontierDigest: compiled.manifest.frontierDigest || null, providerCalls: 0, transmissionOpened: false, recordedAt: this.timestamp()},
      terminalRecoveryProgress: {...(job.state?.terminalRecoveryProgress || {}), sourceDeficiencySuccessorCompiledAt: this.timestamp(), sourceDeficiencySuccessorManifestPath: compiled.manifestPath, sourceDeficiencySuccessorManifestSha256: compiled.manifestSha256, sourceDeficiencySuccessorOrderIds: compiled.orderIds, sourceDeficiencySuccessorFrontierOrderId: compiled.frontierOrderId},
      qualityGapRecovery: {...(job.state?.qualityGapRecovery || {}), typedRecovery: {...(job.state?.qualityGapRecovery?.typedRecovery || {}), status: "source-deficiency-successor-prepared", sourceDeficiencySuccessor: {manifestPath: compiled.manifestPath, manifestSha256: compiled.manifestSha256, orderIds: compiled.orderIds, frontierOrderId: compiled.frontierOrderId, residualNames: compiled.manifest.sourceDeficiency?.zeroEligibleAllocationIds || [], allowAllocationIds: compiled.manifest.allowedAllocationIds || [], sourceQueryCount: Array.isArray(compiled.manifest.sourceQueries) ? compiled.manifest.sourceQueries.length : 0, transmissionOpened: false, providerCalls: 0, recordedAt: this.timestamp()}}},
    });
    return compiled;
  }
  /**
   * Convert a completed source-successor solver into the current-batch restored-residual
   * handoff.  The source DAG is intentionally terminal/idempotent; this boundary is the
   * separate control-plane transition that prevents a completed source run from parking the
   * supervisor forever or falling through to the historical bb48198 continuation.  It only
   * reads the current candidate/selection/snapshot state and writes a closed, hash-bound plan
   * marker; no provider or worker package is invoked here.
   */
  handoffS15SourceSolverCompleteToRestoredResidual({dir, job, manifestPath} = {}) {
    const fail = (classification, reason) => ({
      handled: false,
      status: "s15-source-deficiency-residual-handoff-invalid",
      classification,
      reason,
      workerCalls: 0,
      providerCalls: 0,
      networkRequests: 0,
    });
    if (job?.episode !== S15_RECOVERY_CONTINUATION_EPISODE) return fail("episode-mismatch", `current-batch residual handoff is ${S15_RECOVERY_CONTINUATION_EPISODE}-only`);
    let relativeManifest = String(manifestPath || job.state?.terminalRecoveryProgress?.sourceDeficiencySuccessorManifestPath || "").replaceAll("\\", "/");
    const base = path.resolve(this.root);
    const inside = relative => {
      const normalized = String(relative || "").replaceAll("\\", "/");
      const file = path.resolve(this.root, normalized);
      if (!normalized || file === base || !file.startsWith(`${base}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
      return {relative: normalized, file};
    };
    const manifestFile = inside(relativeManifest);
    if (!manifestFile) return fail("source-successor-manifest-missing", "source-successor manifest is missing or foreign");
    let manifest;
    try { manifest = readJson(manifestFile.file); } catch (error) { return fail("source-successor-manifest-invalid", `source-successor manifest is unreadable: ${error.message}`); }
    // Keep the immutable source identity before `manifest` is optionally replaced by a fresh
    // current-batch continuation below.  The child continuation must never be confused with
    // the source generation when validating a superseded prior handoff.
    const sourceSuccessorRecoveryId = String(manifest.recoveryId || "");
    const sourceSuccessorFrontierDigest = String(manifest.frontierDigest || "").toLowerCase();
    const execution = manifest?.execution || {};
    if (manifest.kind !== "s15-exact-deficiency-successor" || manifest.sourceOnly !== true || manifest.episode !== S15_RECOVERY_CONTINUATION_EPISODE || manifest.stage !== "S15" || execution.newOnlyFrontierStatus !== "solver-complete" || manifest.transmission?.opened !== false || Number(manifest.transmission?.providerCalls) !== 0 || !new RegExp(`^S15R-${S15_RECOVERY_CONTINUATION_EPISODE}-[A-Za-z0-9._:-]{8,200}$`).test(String(manifest.recoveryId || "")) || !manifest.recoveryToken || !/^[a-f0-9]{64}$/i.test(String(manifest.frontierDigest || "")))
      return fail("source-successor-identity-invalid", "source-successor is not a closed current solver-complete DAG");
    const expectedManifestSha = String(job.state?.terminalRecoveryProgress?.sourceDeficiencySuccessorManifestSha256 || "").toLowerCase();
    if (expectedManifestSha && sha(manifestFile.file).toLowerCase() !== expectedManifestSha) return fail("source-successor-manifest-drift", "source-successor manifest bytes drifted");
    const currentBatch = String(manifest.current?.batchHash || execution.resultingBatchHash || "").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(currentBatch)) return fail("current-batch-missing", "source-successor does not carry a current candidate batch");
    const readBoundJson = (relative, label) => {
      const file = inside(relative);
      if (!file) throw new Error(`${label} is missing or foreign`);
      return { ...file, value: readJson(file.file), sha256: sha(file.file).toLowerCase() };
    };
    let candidatesFile;
    let selectionsFile;
    try {
      candidatesFile = readBoundJson(manifest.current?.candidatesPath || "assets/history/_review/candidates.json", "current candidates");
      selectionsFile = readBoundJson(manifest.current?.selectionsPath || "assets/history/_review/selections.json", "current selections");
    } catch (error) {
      return fail("current-state-missing", error.message);
    }
    const manifestCandidatesSha = String(manifest.current?.candidatesSha256 || "").toLowerCase();
    const manifestSelectionsSha = String(manifest.current?.selectionsSha256 || "").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(manifestCandidatesSha) || candidatesFile.sha256 !== manifestCandidatesSha)
      return fail("source-successor-candidates-hash-mismatch", "source-successor current candidates bytes do not match the sealed manifest hash");
    // A source-successor is immutable history. If its selection checkpoint moved on after
    // source completion, create one fresh provider-free current-batch continuation bound to
    // the actual selection/snapshot identities, then continue this handoff against that
    // in-memory identity. The source manifest itself is never rewritten or rebound.
    let currentBatchContinuation = null;
    if (!/^[a-f0-9]{64}$/.test(manifestSelectionsSha) || selectionsFile.sha256 !== manifestSelectionsSha) {
      try {
        currentBatchContinuation = prepareS15CurrentBatchContinuation({
          root: this.root,
          sourceManifestPath: relativeManifest,
          sourceManifestSha256: sha(manifestFile.file).toLowerCase(),
          candidatesPath: manifest.current?.candidatesPath || "assets/history/_review/candidates.json",
          selectionsPath: manifest.current?.selectionsPath || "assets/history/_review/selections.json",
          jobId: job.jobId,
          now: () => this.timestamp(),
        });
      } catch (error) {
        return fail("fresh-current-batch-continuation-invalid", error.message);
      }
      manifest = {
        ...manifest,
        recoveryId: currentBatchContinuation.manifest.recoveryId,
        recoveryToken: currentBatchContinuation.manifest.recoveryToken,
        frontierDigest: currentBatchContinuation.manifest.frontierDigest,
        current: {
          ...manifest.current,
          ...currentBatchContinuation.manifest.current,
        },
        currentBatchContinuation: {
          manifestPath: currentBatchContinuation.manifestPath,
          manifestSha256: currentBatchContinuation.manifestSha256,
          sourceManifestPath: relativeManifest,
          sourceManifestSha256: sha(manifestFile.file).toLowerCase(),
        },
      };
      relativeManifest = currentBatchContinuation.manifestPath;
    }
    if (String(candidatesFile.value?.batchHash || "").toLowerCase() !== currentBatch || computeBatchHash(candidatesFile.value).toLowerCase() !== currentBatch)
      return fail("current-candidate-batch-mismatch", "current candidates are foreign or their batch hash drifted");
    if (selectionsFile.value?.batchHash && String(selectionsFile.value.batchHash).toLowerCase() !== currentBatch)
      return fail("current-selection-batch-mismatch", "current selections are foreign to the source-successor batch");

    // Parent snapshots are immutable versioned checkpoints.  Select the highest numbered
    // snapshot for this exact batch; never reconstruct from the historical broad continuation.
    const snapshotDir = path.dirname(candidatesFile.file);
    const snapshots = fs.readdirSync(snapshotDir)
      .filter(name => /^s15_parent_assignment_snapshot\.v\d+\.json$/i.test(name))
      .map(name => {
        const file = path.join(snapshotDir, name);
        try {
          const value = readJson(file);
          const version = Number(name.match(/\.v(\d+)\.json$/i)?.[1] || 0);
          return value?.kind === "s15-parent-assignment-snapshot-v1" && value?.schemaVersion === 1 && value?.episode === S15_RECOVERY_CONTINUATION_EPISODE && String(value.currentBatchHash || "").toLowerCase() === currentBatch
            ? {relative: path.relative(this.root, file).replaceAll("\\", "/"), file, value, version, sha256: sha(file).toLowerCase()}
            : null;
        } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => b.version - a.version || a.relative.localeCompare(b.relative));
    const snapshotFile = snapshots[0];
    if (!snapshotFile) return fail("parent-snapshot-missing", "no current-batch parent assignment snapshot is available");
    const firstValue = (...values) => values.map(value => String(value || "").trim()).find(Boolean) || "";
    const expectedSnapshotPath = firstValue(
      manifest.current?.parentAssignmentSnapshotPath,
      manifest.current?.parentSnapshotPath,
      manifest.parentAssignmentSnapshotPath,
      manifest.parentSnapshotPath,
      execution.parentAssignmentSnapshotPath,
      execution.parentSnapshotPath,
      execution.solverCheckpoint?.parentAssignmentSnapshotPath,
      execution.solverCheckpoint?.parentSnapshotPath,
    ).replaceAll("\\", "/");
    const expectedSnapshotSha = firstValue(
      manifest.current?.parentAssignmentSnapshotSha256,
      manifest.current?.parentSnapshotSha256,
      manifest.parentAssignmentSnapshotSha256,
      manifest.parentSnapshotSha256,
      execution.parentAssignmentSnapshotSha256,
      execution.parentSnapshotSha256,
      execution.solverCheckpoint?.parentAssignmentSnapshotSha256,
      execution.solverCheckpoint?.parentSnapshotSha256,
    ).toLowerCase();
    const expectedParentAssignmentSha = firstValue(
      manifest.current?.parentAssignmentSha256,
      manifest.parentAssignmentSha256,
      execution.parentAssignmentSha256,
      execution.solverCheckpoint?.parentAssignmentSha256,
      manifest.sourceDeficiencySolverContinuation?.parentAssignmentSha256,
    ).toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(expectedParentAssignmentSha)) return fail("parent-snapshot-binding-missing", "source-successor has no canonical parent assignment identity");
    const currentSelectionsParentAssignmentSha = s15ExactParentAssignmentSha256(selectionsFile.value).toLowerCase();
    if (currentSelectionsParentAssignmentSha !== expectedParentAssignmentSha) return fail("parent-selection-assignment-mismatch", "source-successor parent assignment identity does not match current selections");
    const expectedSnapshotParentAssignmentSha = firstValue(
      manifest.current?.parentAssignmentSnapshotParentAssignmentSha256,
      manifest.current?.parentSnapshotParentAssignmentSha256,
      manifest.parentAssignmentSnapshotParentAssignmentSha256,
      manifest.parentSnapshotParentAssignmentSha256,
      execution.parentAssignmentSnapshotParentAssignmentSha256,
      execution.parentSnapshotParentAssignmentSha256,
      execution.solverCheckpoint?.parentAssignmentSnapshotParentAssignmentSha256,
      execution.solverCheckpoint?.parentSnapshotParentAssignmentSha256,
    ).toLowerCase();
    if (expectedSnapshotPath && expectedSnapshotPath !== snapshotFile.relative) return fail("parent-snapshot-path-mismatch", "source-successor parent snapshot path is not the selected current-batch snapshot");
    if (expectedSnapshotPath && !/^[a-f0-9]{64}$/.test(expectedSnapshotSha)) return fail("parent-snapshot-hash-missing", "source-successor parent snapshot path has no exact byte hash");
    if (expectedSnapshotSha && snapshotFile.sha256 !== expectedSnapshotSha) return fail("parent-snapshot-bytes-mismatch", "selected parent snapshot bytes do not match the sealed manifest hash");
    if (expectedSnapshotParentAssignmentSha && String(snapshotFile.value.parentAssignmentSha256 || "").toLowerCase() !== expectedSnapshotParentAssignmentSha) return fail("parent-snapshot-assignment-mismatch", "selected parent snapshot is not bound to its explicit cross-assignment identity");
    const snapshotProjectionSha = s15ExactCanonicalSha256({
      episode: String(snapshotFile.value.episode || "").trim(),
      historicalBatchHash: String(snapshotFile.value.historicalBatchHash || "").trim().toLowerCase(),
      manifestSha256: String(snapshotFile.value.parentManifest?.sha256 || "").trim().toLowerCase(),
      historicalProvisionalEdges: snapshotFile.value.historicalProvisionalEdges,
      parentResidual: snapshotFile.value.parentResidual,
    }).toLowerCase();
    if (snapshotProjectionSha !== String(snapshotFile.value.parentAssignmentSha256 || "").toLowerCase()) return fail("parent-snapshot-content-mismatch", "selected parent snapshot bytes do not reproduce its canonical assignment identity");
    let historyManifestRows = [];
    const historyPath = inside("assets/history/history_manifest.json");
    if (historyPath) {
      try {
        const history = readJson(historyPath.file);
        historyManifestRows = Array.isArray(history) ? history : (Array.isArray(history?.assets) ? history.assets : []);
      } catch (error) {
        return fail("history-manifest-invalid", `history manifest is unreadable: ${error.message}`);
      }
    }
    const progress = job.state?.terminalRecoveryProgress || {};
    const priorHandoff = progress.sourceDeficiencyResidualHandoff || null;
    const summaryFileFor = relative => inside(relative);
    // A restored-residual projection is a child of the immutable source-successor, not the
    // source-successor itself.  The prior handoff therefore legitimately carries a distinct
    // current-batch continuation recovery id.  Keep the source identity explicit so a stale
    // child projection can be superseded only when its immutable continuation still proves the
    // same source generation/batch; an arbitrary foreign id must remain fail-closed.
    const sourceSuccessorIdentity = {
      path: manifestFile.relative,
      sha256: sha(manifestFile.file).toLowerCase(),
      recoveryId: sourceSuccessorRecoveryId,
      frontierDigest: sourceSuccessorFrontierDigest,
    };
    const priorHandoffContinuation = (() => {
      if (!priorHandoff || typeof priorHandoff !== "object") return null;
      const continuationPath = String(priorHandoff.continuationManifestPath || "").replaceAll("\\", "/");
      const continuationFile = continuationPath ? inside(continuationPath) : null;
      if (!continuationFile || !/^[a-f0-9]{64}$/i.test(String(priorHandoff.continuationManifestSha256 || ""))) return null;
      try {
        const continuation = readJson(continuationFile.file);
        const source = continuation?.source || {};
        const valid = continuation?.kind === "s15-current-batch-restored-residual-continuation-v1" &&
          continuation?.schemaVersion === 1 && continuation?.status === "prepared" &&
          continuation?.episode === job.episode && continuation?.stage === "S15" &&
          continuation?.purpose === "restored-residual" && continuation?.scope?.exactCurrentBatch === true &&
          continuation?.scope?.broadReplayForbidden === true && continuation?.scope?.adaptiveWidening === false &&
          continuation?.transmission?.opened === false && Number(continuation?.transmission?.providerCalls || 0) === 0 &&
          Number(continuation?.transmission?.networkRequests || 0) === 0 && source?.immutable === true &&
          String(source.manifestPath || "").replaceAll("\\", "/") === sourceSuccessorIdentity.path &&
          String(source.manifestSha256 || "").toLowerCase() === sourceSuccessorIdentity.sha256 &&
          String(source.recoveryId || "") === sourceSuccessorIdentity.recoveryId &&
          String(source.frontierDigest || "").toLowerCase() === sourceSuccessorIdentity.frontierDigest &&
          String(continuation.current?.batchHash || "").toLowerCase() === currentBatch &&
          String(continuation.recoveryId || "") === String(priorHandoff.recoveryId || "") &&
          String(continuation.recoveryToken || "") === String(priorHandoff.recoveryToken || "") &&
          String(continuation.frontierDigest || "").toLowerCase() === String(priorHandoff.frontierDigest || "").toLowerCase() &&
          sha(continuationFile.file).toLowerCase() === String(priorHandoff.continuationManifestSha256).toLowerCase();
        return valid ? {continuation, file: continuationFile} : null;
      } catch { return null; }
    })();
    // A persisted read-only summary may predate the current semantic contract. It is
    // safe to reuse only when every provider-bound/projection row is still aligned with
    // the current selections contract; stale media-review-v4/fa44 rows must be rebuilt,
    // never rebound. Keep this separate from the plan identity so a contract-only repair
    // does not trip the anti-loop occurrence counter.
    let discardPersistedPlanForContractDrift = false;
    let canonicalOrphanPlan = null;
    const validatePersistedHandoff = () => {
      if (!priorHandoff || typeof priorHandoff !== "object") return null;
      const recoveryMatches = String(priorHandoff.recoveryId || "") === String(manifest.recoveryId || "");
      const sameSourceContinuation = Boolean(priorHandoffContinuation);
      const currentStateMatches = sameSourceContinuation &&
        String(priorHandoff.batchHash || "").toLowerCase() === currentBatch &&
        String(priorHandoff.candidatesSha256 || "").toLowerCase() === candidatesFile.sha256 &&
        String(priorHandoff.selectionsSha256 || "").toLowerCase() === selectionsFile.sha256 &&
        (!priorHandoff.snapshotSha256 || String(priorHandoff.snapshotSha256 || "").toLowerCase() === snapshotFile.sha256);
      if (String(priorHandoff.batchHash || "").toLowerCase() !== currentBatch || (!recoveryMatches && !sameSourceContinuation)) return fail("residual-handoff-identity-mismatch", "persisted residual handoff belongs to another source recovery or batch");
      // A prior current-batch child may be superseded when its sealed selection/snapshot bytes
      // no longer match the live source-successor state.  Preserve its immutable summary/history,
      // but rebuild the exact residual from current bytes instead of treating the old projection
      // as runnable.  The source relation above is the proof that this is a predecessor, not a
      // foreign recovery id.
      if (!recoveryMatches && sameSourceContinuation && !currentStateMatches) {
        discardPersistedPlanForContractDrift = true;
        // If the source manifest's selection seal still matches the live checkpoint, the normal
        // stale-selection branch above has not minted a fresh child yet.  Bind one now so the
        // rebuilt plan never reuses the predecessor's continuation work-order identity.
        if (!currentBatchContinuation) {
          try {
            currentBatchContinuation = prepareS15CurrentBatchContinuation({
              root: this.root,
              sourceManifestPath: sourceSuccessorIdentity.path,
              sourceManifestSha256: sourceSuccessorIdentity.sha256,
              candidatesPath: manifest.current?.candidatesPath || "assets/history/_review/candidates.json",
              selectionsPath: manifest.current?.selectionsPath || "assets/history/_review/selections.json",
              jobId: job.jobId,
              now: () => this.timestamp(),
            });
            manifest = {
              ...manifest,
              recoveryId: currentBatchContinuation.manifest.recoveryId,
              recoveryToken: currentBatchContinuation.manifest.recoveryToken,
              frontierDigest: currentBatchContinuation.manifest.frontierDigest,
              current: {...manifest.current, ...currentBatchContinuation.manifest.current},
              currentBatchContinuation: {
                manifestPath: currentBatchContinuation.manifestPath,
                manifestSha256: currentBatchContinuation.manifestSha256,
                sourceManifestPath: sourceSuccessorIdentity.path,
                sourceManifestSha256: sourceSuccessorIdentity.sha256,
              },
            };
            relativeManifest = currentBatchContinuation.manifestPath;
          } catch (error) {
            return fail("fresh-current-batch-continuation-invalid", error.message);
          }
        }
        return null;
      }
      const summaryFile = summaryFileFor(priorHandoff.summaryPath);
      if (!summaryFile || !/^[a-f0-9]{64}$/.test(String(priorHandoff.summarySha256 || "").toLowerCase())) return fail("residual-handoff-summary-drift", "persisted residual summary is missing or drifted");
      let summary;
      try { summary = readJson(summaryFile.file); } catch (error) { return fail("residual-handoff-summary-invalid", `persisted residual summary is unreadable: ${error.message}`); }
      if (summary.kind !== "s15-restored-residual-dispatch-summary-v1" || summary.status !== "read-only-plan" || summary.episode !== S15_RECOVERY_CONTINUATION_EPISODE || summary.stage !== "S15" || String(summary.batchHash || "").toLowerCase() !== currentBatch || summary.transmissionOpened !== false || Number(summary.providerCalls) !== 0 || Number(summary.networkRequests) !== 0 || summary.adaptiveWidening !== false || summary.broadReplayForbidden !== true || String(summary.planIdentity || "") !== String(priorHandoff.planIdentity || "")) return fail("residual-handoff-summary-identity-mismatch", "persisted residual summary is not the sealed current-batch plan");
      const currentReviewContract = String(selectionsFile.value?.reviewContractSha256 || "").trim();
      const projectedRows = [
        ...(Array.isArray(summary.units) ? summary.units : []),
        ...(Array.isArray(summary.imageSemanticUnits) ? summary.imageSemanticUnits : []),
        ...(Array.isArray(summary.temporalVideoReviewUnits) ? summary.temporalVideoReviewUnits : []),
      ];
      const summaryHashMatches = sha(summaryFile.file).toLowerCase() === String(priorHandoff.summarySha256).toLowerCase();
      if (!summaryHashMatches) {
        // The previous committed supervisor could persist the repaired summary before an
        // outer continuation error rewrote the job from its stale in-memory copy.  This leaves
        // a valid current-batch projection at the old path with the old marker hash.  Treat that
        // exact, closed, same-plan state as an orphaned contract-only projection and preserve it
        // beside a fresh sibling; arbitrary summary drift still fails closed below.
        let completedProjectionEvidence = false;
        let completedProjectionSummarySha256 = null;
        try {
          const continuationPath = String(priorHandoff.continuationManifestPath || "").replaceAll("\\", "/");
          const continuationFile = continuationPath ? inside(continuationPath) : null;
          const continuation = continuationFile ? readJson(continuationFile.file) : null;
          const orderId = String(priorHandoff.continuationOrderId || continuation?.workOrders?.ids?.[0] || "");
          const store = orderId ? loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId}) : null;
          const order = orderId ? store?.orders?.[orderId] : null;
          const result = order?.status === WorkOrderState.COMPLETED ? order.result?.value : null;
          completedProjectionSummarySha256 = result ? String(result.summarySha256 || "").toLowerCase() : null;
          completedProjectionEvidence = Boolean(
            continuationFile && continuation && order && result &&
            result.kind === "s15-current-batch-continuation-consumed-v1" &&
            String(result.continuationManifestPath || "").replaceAll("\\", "/") === continuationFile.relative &&
            String(result.continuationManifestSha256 || "").toLowerCase() === sha(continuationFile.file).toLowerCase() &&
            String(result.continuationManifestPath || "").replaceAll("\\", "/") === continuationPath &&
            String(result.recoveryId || "") === String(priorHandoff.recoveryId || "") &&
            String(result.recoveryToken || "") === String(priorHandoff.recoveryToken || "") &&
            String(result.frontierDigest || "").toLowerCase() === String(priorHandoff.frontierDigest || "").toLowerCase() &&
            String(result.batchHash || "").toLowerCase() === currentBatch &&
            result.exactCurrentBatch === true &&
            String(result.summaryPath || "").replaceAll("\\", "/") === String(priorHandoff.summaryPath || "").replaceAll("\\", "/") &&
            String(result.summarySha256 || "").toLowerCase() === String(priorHandoff.summarySha256 || "").toLowerCase() &&
            /^[a-f0-9]{64}$/.test(completedProjectionSummarySha256 || "") &&
            String(result.planIdentity || "") === String(priorHandoff.planIdentity || "") &&
            result.providerCalls === 0 && result.networkRequests === 0 && result.transmissionOpened === false
          );
        } catch { completedProjectionEvidence = false; }
        if (completedProjectionEvidence) {
          try {
            canonicalOrphanPlan = buildS15RestoredResidualPlan({
              snapshot: snapshotFile.value,
              candidates: candidatesFile.value,
              selections: JSON.parse(JSON.stringify(selectionsFile.value)),
              historyManifestRows,
              priorPlan: null,
              lookupVerdictsByContent: input => lookupLedgerVerdictsByContent(this.root, input),
            });
          } catch { canonicalOrphanPlan = null; }
        }
        if (!completedProjectionEvidence || !canonicalOrphanPlan || String(canonicalOrphanPlan.planIdentity || "") !== String(priorHandoff.planIdentity || "") || canonicalJsonSha256(summary) !== canonicalJsonSha256(canonicalOrphanPlan.summary) || !currentReviewContract || !projectedRows.length || projectedRows.some(row => String(row?.reviewContract || "").trim() !== currentReviewContract))
          return fail("residual-handoff-summary-drift", "persisted residual summary is missing or drifted");
        discardPersistedPlanForContractDrift = true;
      }
      if (currentReviewContract && projectedRows.some(row => String(row?.reviewContract || "").trim() !== currentReviewContract)) {
        // Rebuild against the current semantic contract. Do not feed the stale summary back as
        // priorPlan: its plan identity intentionally excludes execution/projection metadata, so
        // doing so would increment the anti-loop counter for a metadata-only correction.
        discardPersistedPlanForContractDrift = true;
        return null;
      }
      // Metadata-only candidate/selection checkpoint changes may legitimately trigger a fresh
      // read-only plan.  If both bytes are unchanged, this is the idempotent restart path.
      if (!discardPersistedPlanForContractDrift && String(priorHandoff.candidatesSha256 || "").toLowerCase() === candidatesFile.sha256 && String(priorHandoff.selectionsSha256 || "").toLowerCase() === selectionsFile.sha256) {
        return {handled: true, status: priorHandoff.status || "s15-source-deficiency-restored-residual-review-pending", workerCalls: 0, providerCalls: 0, networkRequests: 0, transmissionOpened: false, manifestPath: relativeManifest, continuationManifestPath: priorHandoff.continuationManifestPath || currentBatchContinuation?.manifestPath || null, continuationManifestSha256: priorHandoff.continuationManifestSha256 || currentBatchContinuation?.manifestSha256 || null, summaryPath: summaryFile.relative, summarySha256: String(priorHandoff.summarySha256).toLowerCase(), planIdentity: summary.planIdentity, counts: summary.counts || {units: 0, imageSemantic: 0, temporalVideoReview: 0, lockedWinners: 0}, idempotent: true};
      }
      return null;
    };
    const persisted = validatePersistedHandoff();
    if (persisted?.handled === false) return persisted;
    if (persisted?.handled) return persisted;

    // New residual units inherit the current semantic contract from the immutable selection
    // checkpoint. Legacy evidence remains typed/stale in the planner and is never rebound by
    // this handoff; the on-disk selection bytes are preserved unchanged.
    const planningSelections = JSON.parse(JSON.stringify(selectionsFile.value));
    let planResult;
    try {
      planResult = canonicalOrphanPlan || buildS15RestoredResidualPlan({
        snapshot: snapshotFile.value,
        candidates: candidatesFile.value,
        selections: planningSelections,
        historyManifestRows,
        priorPlan: discardPersistedPlanForContractDrift ? null : (priorHandoff?.summaryPath && summaryFileFor(priorHandoff.summaryPath) ? readJson(summaryFileFor(priorHandoff.summaryPath).file) : null),
        lookupVerdictsByContent: input => lookupLedgerVerdictsByContent(this.root, input),
      });
    } catch (error) {
      return fail("residual-plan-build-failed", error.message);
    }
    const baseSummaryPath = String(priorHandoff?.summaryPath || `build/runtime/maintenance/s15_restored_residual_dispatch_summary.${manifest.recoveryId}.json`).replaceAll("\\", "/");
    // A completed continuation result is immutable and may still point at the prior
    // projection bytes.  Never overwrite those bytes while correcting a semantic-contract
    // projection: write the repaired summary to a deterministic sibling path instead.
    const summaryPath = discardPersistedPlanForContractDrift
      ? `${baseSummaryPath}.contract-${crypto.createHash("sha256").update(String(selectionsFile.value?.reviewContractSha256 || "").trim()).digest("hex").slice(0, 16)}.json`
      : baseSummaryPath;
    let written;
    try { written = persistS15RestoredResidualDispatchSummary({root: this.root, summary: planResult.summary, file: summaryPath}); }
    catch (error) { return fail("residual-plan-persist-failed", error.message); }
    const handoffStatus = planResult.status === "strategy-dead"
      ? "s15-source-deficiency-restored-residual-strategy-dead"
      : planResult.summary.units.length
        ? "s15-source-deficiency-restored-residual-review-pending"
        : "s15-source-deficiency-restored-residual-plan-ready";
    const continuationManifestPath = currentBatchContinuation?.manifestPath || priorHandoff?.continuationManifestPath || null;
    const priorContinuationPath = String(priorHandoff?.continuationManifestPath || "").replaceAll("\\", "/");
    const sameContinuation = Boolean(continuationManifestPath && priorContinuationPath && String(continuationManifestPath).replaceAll("\\", "/") === priorContinuationPath);
    const priorSummaryPath = String(priorHandoff?.summaryPath || "").replaceAll("\\", "/");
    const priorSummarySha256 = String(priorHandoff?.summarySha256 || "").toLowerCase();
    const observedPriorSummarySha256 = priorSummaryPath && summaryFileFor(priorSummaryPath) ? sha(summaryFileFor(priorSummaryPath).file).toLowerCase() : null;
    let completedResultSummarySha256 = null;
    if (sameContinuation && continuationManifestPath) {
      try {
        const continuationFile = inside(continuationManifestPath);
        const continuation = continuationFile ? readJson(continuationFile.file) : null;
        const orderId = String(priorHandoff?.continuationOrderId || continuation?.workOrders?.ids?.[0] || "");
        const store = orderId ? loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId}) : null;
        const order = orderId ? store?.orders?.[orderId] : null;
        const result = order?.status === WorkOrderState.COMPLETED ? order.result?.value : null;
        if (result && String(result.summaryPath || "").replaceAll("\\", "/") === priorSummaryPath && /^[a-f0-9]{64}$/i.test(String(result.summarySha256 || ""))) completedResultSummarySha256 = String(result.summarySha256).toLowerCase();
      } catch { /* the strict continuation consumer remains authoritative if no result can be read */ }
    }
    const orphanedProjection = discardPersistedPlanForContractDrift && priorSummarySha256 && observedPriorSummarySha256 && observedPriorSummarySha256 !== priorSummarySha256
      ? {previousSummaryBytesAvailable: false, completedResultSummarySha256: completedResultSummarySha256 || priorSummarySha256, observedSummarySha256: observedPriorSummarySha256}
      : {previousSummaryBytesAvailable: true};
    const summaryProjectionRefresh = discardPersistedPlanForContractDrift && sameContinuation && priorSummaryPath && /^[a-f0-9]{64}$/.test(priorSummarySha256)
      ? {
          kind: "contract-only-summary-projection-refresh-v1",
          previousSummaryPath: priorSummaryPath,
          previousSummarySha256: priorSummarySha256,
          currentSummaryPath: written.path,
          currentSummarySha256: written.sha256,
          planIdentity: planResult.planIdentity,
          reviewContract: String(selectionsFile.value?.reviewContractSha256 || "").trim(),
          ...(completedResultSummarySha256 ? {completedResultSummarySha256} : {}),
          ...orphanedProjection,
        }
      : (sameContinuation ? priorHandoff?.summaryProjectionRefresh || null : null);
    const marker = {
      kind: "s15-source-deficiency-restored-residual-handoff-v1",
      recoveryId: manifest.recoveryId,
      recoveryToken: manifest.recoveryToken,
      frontierDigest: String(manifest.frontierDigest).toLowerCase(),
      batchHash: currentBatch,
      snapshotPath: snapshotFile.relative,
      snapshotSha256: snapshotFile.sha256,
      candidatesPath: candidatesFile.relative,
      candidatesSha256: candidatesFile.sha256,
      selectionsPath: selectionsFile.relative,
      selectionsSha256: selectionsFile.sha256,
      summaryPath: written.path,
      summarySha256: written.sha256,
      continuationManifestPath,
      continuationManifestSha256: currentBatchContinuation?.manifestSha256 || priorHandoff?.continuationManifestSha256 || null,
      summaryProjectionRefresh,
      planIdentity: planResult.planIdentity,
      status: handoffStatus,
      counts: planResult.summary.counts || {units: 0, imageSemantic: 0, temporalVideoReview: 0, lockedWinners: 0},
      transmissionOpened: false,
      providerCalls: 0,
      networkRequests: 0,
      broadReplayForbidden: true,
      adaptiveWidening: false,
      recordedAt: this.timestamp(),
    };
    const currentJob = json(path.join(dir, "job.json"));
    this.persist(dir, currentJob, {
      status: "claimed",
      failure: null,
      deferredWorker: {
        status: handoffStatus,
        nextEligibleAt: null,
        provider: null,
        reason: "source-successor solver completed; current-batch restored residual is sealed without transmission",
        recoveryId: manifest.recoveryId,
        recoveryToken: manifest.recoveryToken,
        frontierDigest: manifest.frontierDigest,
        batchHash: currentBatch,
        summaryPath: written.path,
        summarySha256: written.sha256,
        planIdentity: planResult.planIdentity,
        counts: marker.counts,
        transmissionOpened: false,
        providerCalls: 0,
        networkRequests: 0,
        recordedAt: this.timestamp(),
      },
      terminalRecoveryProgress: {
        ...(currentJob.state?.terminalRecoveryProgress || {}),
        sourceDeficiencyResidualHandoff: marker,
        sourceDeficiencyResidualPlanPath: written.path,
        sourceDeficiencyResidualPlanSha256: written.sha256,
      },
      qualityGapRecovery: {
        ...(currentJob.state?.qualityGapRecovery || {}),
        typedRecovery: {
          ...(currentJob.state?.qualityGapRecovery?.typedRecovery || {}),
          status: handoffStatus,
          sourceDeficiencyResidualHandoff: marker,
          residualPlanPath: written.path,
          residualPlanSha256: written.sha256,
          recordedAt: this.timestamp(),
        },
      },
    });
    return {handled: true, status: handoffStatus, workerCalls: 0, providerCalls: 0, networkRequests: 0, manifestPath: relativeManifest, continuationManifestPath: marker.continuationManifestPath, continuationManifestSha256: marker.continuationManifestSha256, summaryPath: written.path, summarySha256: written.sha256, planIdentity: planResult.planIdentity, counts: marker.counts, exactMissingUnits: planResult.summary.units.length, transmissionOpened: false};
  }
  /**
   * Consume exactly one sealed current-batch continuation work order.  This is a control-plane
   * handoff only: it validates every manifest/input identity, claims/completes the typed order,
   * and leaves the already-persisted restored-residual summary as the next exact boundary.  It
   * never creates review/provider work and is safe to repeat after a restart.
   */
  consumeS15CurrentBatchContinuation({dir, job, manifestPath} = {}) {
    const zero = {workerCalls: 0, providerCalls: 0, networkRequests: 0, transmissionOpened: false};
    const fail = (classification, reason) => ({handled: false, status: "s15-current-batch-continuation-invalid", classification, reason, ...zero});
    if (!job?.episode || !job?.jobId) return fail("job-identity-missing", "current-batch continuation requires an episode and job id");
    const progress = job.state?.terminalRecoveryProgress || {};
    const marker = progress.sourceDeficiencyResidualHandoff || null;
    const relativeManifest = String(manifestPath || marker?.continuationManifestPath || "").replaceAll("\\", "/");
    const base = path.resolve(this.root);
    const inside = relative => {
      const normalized = String(relative || "").replaceAll("\\", "/");
      const file = path.resolve(this.root, normalized);
      if (!normalized || file === base || !file.startsWith(`${base}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
      return {relative: normalized, file};
    };
    const manifestFile = inside(relativeManifest);
    if (!manifestFile) return fail("continuation-manifest-missing", "current-batch continuation manifest is missing or foreign");
    let continuation;
    try { continuation = readJson(manifestFile.file); } catch (error) { return fail("continuation-manifest-invalid", `current-batch continuation manifest is unreadable: ${error.message}`); }
    if (continuation?.kind !== "s15-current-batch-restored-residual-continuation-v1" || continuation?.schemaVersion !== 1 || continuation?.status !== "prepared" || continuation?.episode !== job.episode || continuation?.stage !== "S15" || continuation?.purpose !== "restored-residual" || continuation?.scope?.exactCurrentBatch !== true || continuation?.scope?.providerFree !== true || continuation?.scope?.broadReplayForbidden !== true || continuation?.scope?.adaptiveWidening !== false || continuation?.transmission?.opened !== false || Number(continuation?.transmission?.providerCalls || 0) !== 0 || Number(continuation?.transmission?.networkRequests || 0) !== 0 || !/^S15R-EP\d{3}-[A-Za-z0-9._:-]{8,200}$/.test(String(continuation?.recoveryId || "")) || !/^[A-Za-z0-9._:-]{8,200}$/.test(String(continuation?.recoveryToken || "")) || !/^[a-f0-9]{64}$/i.test(String(continuation?.frontierDigest || "")))
      return fail("continuation-identity-invalid", "current-batch continuation identity or closed-transmission seal is invalid");
    if (marker?.continuationManifestPath && String(marker.continuationManifestPath).replaceAll("\\", "/") !== manifestFile.relative) return fail("continuation-path-mismatch", "persisted handoff points at a different continuation manifest");
    if (marker?.continuationManifestSha256 && sha(manifestFile.file).toLowerCase() !== String(marker.continuationManifestSha256).toLowerCase()) return fail("continuation-manifest-drift", "current-batch continuation bytes drifted");
    const current = continuation.current || {};
    const source = continuation.source || {};
    const currentBatch = String(current.batchHash || "").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(currentBatch) || !source.immutable || !source.manifestPath || !/^[a-f0-9]{64}$/i.test(String(source.manifestSha256 || ""))) return fail("continuation-binding-missing", "current-batch continuation is missing its sealed source/current binding");
    const sourceFile = inside(source.manifestPath);
    if (!sourceFile || sha(sourceFile.file).toLowerCase() !== String(source.manifestSha256).toLowerCase()) return fail("source-successor-drift", "immutable source successor bytes do not match the continuation");
    let sourceManifest;
    try { sourceManifest = readJson(sourceFile.file); } catch (error) { return fail("source-successor-invalid", `immutable source successor is unreadable: ${error.message}`); }
    const sourceCurrentBatch = String(sourceManifest?.current?.batchHash || "").toLowerCase();
    const sourceExecutionBatch = String(sourceManifest?.execution?.resultingBatchHash || "").toLowerCase();
    if (sourceManifest?.kind !== "s15-exact-deficiency-successor" || sourceManifest?.sourceOnly !== true || sourceManifest?.episode !== job.episode || sourceManifest?.stage !== "S15" || sourceManifest?.recoveryId !== source.recoveryId || String(sourceManifest?.frontierDigest || "").toLowerCase() !== String(source.frontierDigest || "").toLowerCase() || sourceManifest?.transmission?.opened !== false || Number(sourceManifest?.transmission?.providerCalls || 0) !== 0 || sourceManifest?.execution?.newOnlyFrontierStatus !== "solver-complete") return fail("source-successor-identity-invalid", "continuation source successor is not a closed solver-complete generation");
    if (sourceCurrentBatch !== currentBatch || (sourceExecutionBatch && sourceExecutionBatch !== currentBatch)) return fail("source-successor-current-batch-mismatch", "continuation source successor current/resulting batch is foreign to the sealed continuation");
    const readBound = (relative, expected, label) => {
      const file = inside(relative);
      if (!file) throw new Error(`${label} is missing or foreign`);
      const actual = sha(file.file).toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(String(expected || "").toLowerCase()) || actual !== String(expected).toLowerCase()) throw new Error(`${label} bytes drifted`);
      return {file, value: readJson(file.file)};
    };
    let candidatesFile, selectionsFile, snapshotFile;
    try {
      candidatesFile = readBound(current.candidatesPath, current.candidatesSha256, "current candidates");
      selectionsFile = readBound(current.selectionsPath, current.selectionsSha256, "current selections");
      snapshotFile = readBound(current.parentAssignmentSnapshotPath, current.parentAssignmentSnapshotSha256, "parent assignment snapshot");
    } catch (error) { return fail("continuation-input-drift", error.message); }
    if (String(candidatesFile.value?.episode || "") !== job.episode || String(candidatesFile.value?.batchHash || "").toLowerCase() !== currentBatch || computeBatchHash(candidatesFile.value).toLowerCase() !== currentBatch) return fail("candidate-batch-mismatch", "current candidate batch is foreign or its hash does not reproduce");
    if (String(selectionsFile.value?.batchHash || "").toLowerCase() !== currentBatch || String(selectionsFile.value?.assignmentState?.candidateBatchHash || "").toLowerCase() !== currentBatch) return fail("selection-batch-mismatch", "current selections do not carry both exact candidate-batch bindings");
    if (s15ExactParentAssignmentSha256(selectionsFile.value).toLowerCase() !== String(current.parentAssignmentSha256 || "").toLowerCase()) return fail("parent-assignment-mismatch", "current selections do not reproduce the sealed parent assignment identity");
    const snapshot = snapshotFile.value;
    if (snapshot?.kind !== "s15-parent-assignment-snapshot-v1" || Number(snapshot?.schemaVersion) !== 1 || snapshot?.episode !== job.episode || snapshot?.stage !== "S15" || String(snapshot?.currentBatchHash || "").toLowerCase() !== currentBatch || String(snapshot?.parentAssignmentSha256 || "").toLowerCase() !== String(current.parentAssignmentSnapshotParentAssignmentSha256 || "").toLowerCase()) return fail("parent-snapshot-mismatch", "parent assignment snapshot is foreign or not bound to the continuation");
    const summaryFile = marker?.summaryPath ? inside(marker.summaryPath) : null;
    if (!summaryFile || !marker?.summarySha256 || sha(summaryFile.file).toLowerCase() !== String(marker.summarySha256).toLowerCase()) return fail("residual-summary-drift", "persisted restored-residual summary is missing or drifted");
    let summary;
    try { summary = readJson(summaryFile.file); } catch (error) { return fail("residual-summary-invalid", `persisted restored-residual summary is unreadable: ${error.message}`); }
    if (summary?.kind !== "s15-restored-residual-dispatch-summary-v1" || summary?.status !== "read-only-plan" || summary?.episode !== job.episode || summary?.stage !== "S15" || String(summary?.batchHash || "").toLowerCase() !== currentBatch || summary?.transmissionOpened !== false || Number(summary?.providerCalls || 0) !== 0 || Number(summary?.networkRequests || 0) !== 0 || summary?.adaptiveWidening !== false || summary?.broadReplayForbidden !== true || String(summary?.planIdentity || "") !== String(marker.planIdentity || "")) return fail("residual-summary-identity-mismatch", "persisted restored-residual summary is not the sealed current-batch plan");
    const currentReviewContract = String(selectionsFile.value?.reviewContractSha256 || "").trim();
    const summaryRows = value => [
      ...(Array.isArray(value?.units) ? value.units : []),
      ...(Array.isArray(value?.imageSemanticUnits) ? value.imageSemanticUnits : []),
      ...(Array.isArray(value?.temporalVideoReviewUnits) ? value.temporalVideoReviewUnits : []),
    ];
    if (currentReviewContract && summaryRows(summary).some(row => String(row?.reviewContract || "").trim() !== currentReviewContract)) return fail("residual-summary-contract-mismatch", "persisted restored-residual summary is not projected to the current semantic review contract");
    const ids = Array.isArray(continuation.workOrders?.ids) ? continuation.workOrders.ids.slice() : [];
    if (ids.length !== 1 || new Set(ids).size !== 1 || !continuation.workOrders?.path || !continuation.workOrders?.orderDigest) return fail("continuation-work-order-binding-missing", "continuation must name exactly one typed reconcile work order");
    const orderDigest = crypto.createHash("sha256").update(JSON.stringify(ids)).digest("hex");
    if (orderDigest !== String(continuation.workOrders.orderDigest).toLowerCase()) return fail("continuation-work-order-digest-mismatch", "continuation work-order digest drifted");
    const expectedWorkOrderPath = path.relative(this.root, path.join(this.root, "production", "jobs", job.jobId, "work_orders.json")).replaceAll("\\", "/");
    if (String(continuation.workOrders.path).replaceAll("\\", "/") !== expectedWorkOrderPath) return fail("continuation-work-order-path-mismatch", "continuation points at a foreign work-order store");
    let store;
    try { store = loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId}); } catch (error) { return fail("continuation-work-order-store-invalid", error.message); }
    const order = store.orders?.[ids[0]];
    if (!order || order.episode !== job.episode || order.stage !== "S15" || order.type !== "RECONCILE_S15_CURRENT_BATCH_CONTINUATION") return fail("continuation-work-order-identity-invalid", "sealed continuation work order is missing or foreign");
    const input = order.inputs || {};
    if (String(input.recoveryId) !== String(continuation.recoveryId) || String(input.recoveryToken) !== String(continuation.recoveryToken) || String(input.purpose) !== "restored-residual" || String(input.frontierDigest).toLowerCase() !== String(continuation.frontierDigest).toLowerCase() || String(input.batchHash).toLowerCase() !== currentBatch || input.exactCurrentBatch !== true || input.networkAllowed !== false || input.transmissionOpened !== false || Number(input.providerCalls || 0) !== 0 || Number(input.networkRequests || 0) !== 0 || order.completionContract?.validation !== "s15-current-batch-continuation-v1" || order.completionContract?.networkForbidden !== true || order.completionContract?.broadReplayForbidden !== true || order.completionContract?.exactCurrentBatchRequired !== true || order.completionContract?.sourceSuccessorImmutable !== true) return fail("continuation-work-order-seal-invalid", "continuation work order is not the exact closed typed contract");
    const expectedInputs = {[sourceFile.relative]: String(source.manifestSha256).toLowerCase(), [String(current.candidatesPath).replaceAll("\\", "/")]: String(current.candidatesSha256).toLowerCase(), [String(current.selectionsPath).replaceAll("\\", "/")]: String(current.selectionsSha256).toLowerCase(), [String(current.parentAssignmentSnapshotPath).replaceAll("\\", "/")]: String(current.parentAssignmentSnapshotSha256).toLowerCase()};
    const actualInputKeys = Object.keys(order.inputHashes || {}).sort();
    const expectedInputKeys = Object.keys(expectedInputs).sort();
    if (actualInputKeys.length !== expectedInputKeys.length || actualInputKeys.some((key, index) => key !== expectedInputKeys[index])) return fail("continuation-work-order-input-set-mismatch", "work-order input set is not the sealed continuation input set");
    for (const [relative, expected] of Object.entries(expectedInputs)) if (String(order.inputHashes?.[relative] || "").toLowerCase() !== expected) return fail("continuation-work-order-input-binding-mismatch", `work-order input hash binding mismatch: ${relative}`);
    try {
      if (makeWorkOrder({root: this.root, ...order}).immutableHash !== order.immutableHash) return fail("continuation-work-order-immutable-hash-mismatch", "work-order immutable identity does not reproduce");
    } catch (error) { return fail("continuation-work-order-immutable-hash-invalid", error.message); }
    const completedResult = order.status === WorkOrderState.COMPLETED ? (order.result?.value || {}) : null;
    if (completedResult) {
      const completedSummaryPath = String(completedResult.summaryPath || "").replaceAll("\\", "/");
      const completedSummarySha256 = String(completedResult.summarySha256 || "").toLowerCase();
      let completedSummaryMatches = completedSummaryPath === summaryFile.relative && completedSummarySha256 === String(marker.summarySha256).toLowerCase();
      if (!completedSummaryMatches && marker?.summaryProjectionRefresh?.kind === "contract-only-summary-projection-refresh-v1") {
        const projection = marker.summaryProjectionRefresh;
        const previousPath = String(projection.previousSummaryPath || "").replaceAll("\\", "/");
        const previousSha256 = String(projection.previousSummarySha256 || "").toLowerCase();
        const currentPath = String(projection.currentSummaryPath || "").replaceAll("\\", "/");
        const currentSha256 = String(projection.currentSummarySha256 || "").toLowerCase();
        const expectedCompletedSummarySha256 = /^[a-f0-9]{64}$/.test(String(projection.completedResultSummarySha256 || ""))
          ? String(projection.completedResultSummarySha256).toLowerCase()
          : previousSha256;
        const previousFile = inside(previousPath);
        let previousSummary = null;
        let previousBytesMatch = false;
        try {
          if (previousFile) {
            previousSummary = readJson(previousFile.file);
            previousBytesMatch = /^[a-f0-9]{64}$/.test(previousSha256) && sha(previousFile.file).toLowerCase() === previousSha256;
          }
        } catch {}
        const previousRows = summaryRows(previousSummary);
        let orphanCanonicalProjection = false;
        if (projection.previousSummaryBytesAvailable === false) {
          try {
            let historyManifestRows = [];
            const historyPath = inside("assets/history/history_manifest.json");
            if (historyPath) {
              const history = readJson(historyPath.file);
              historyManifestRows = Array.isArray(history) ? history : (Array.isArray(history?.assets) ? history.assets : []);
            }
            const expected = buildS15RestoredResidualPlan({
              snapshot: snapshotFile.value,
              candidates: candidatesFile.value,
              selections: JSON.parse(JSON.stringify(selectionsFile.value)),
              historyManifestRows,
              priorPlan: null,
              lookupVerdictsByContent: input => lookupLedgerVerdictsByContent(this.root, input),
            });
            const expectedSha256 = canonicalJsonSha256(expected.summary);
            orphanCanonicalProjection = String(expected.planIdentity || "") === String(summary.planIdentity || "") && expectedSha256 === canonicalJsonSha256(summary) && expectedSha256 === canonicalJsonSha256(previousSummary);
          } catch { orphanCanonicalProjection = false; }
        }
        completedSummaryMatches = currentPath === summaryFile.relative && currentSha256 === String(marker.summarySha256).toLowerCase() && String(projection.planIdentity || "") === String(summary.planIdentity || "") && String(projection.reviewContract || "") === currentReviewContract && previousFile && previousBytesMatch && previousSummary?.kind === "s15-restored-residual-dispatch-summary-v1" && previousSummary?.status === "read-only-plan" && previousSummary?.episode === job.episode && previousSummary?.stage === "S15" && String(previousSummary?.batchHash || "").toLowerCase() === currentBatch && previousSummary?.transmissionOpened === false && Number(previousSummary?.providerCalls || 0) === 0 && Number(previousSummary?.networkRequests || 0) === 0 && previousSummary?.adaptiveWidening === false && previousSummary?.broadReplayForbidden === true && String(previousSummary?.planIdentity || "") === String(summary.planIdentity || "") && currentReviewContract && previousRows.some(row => String(row?.reviewContract || "").trim() !== currentReviewContract) && completedSummaryPath === previousPath && completedSummarySha256 === expectedCompletedSummarySha256;
        if (!completedSummaryMatches && projection.previousSummaryBytesAvailable === false) {
          completedSummaryMatches = currentPath === summaryFile.relative && currentSha256 === String(marker.summarySha256).toLowerCase() && String(projection.planIdentity || "") === String(summary.planIdentity || "") && String(projection.reviewContract || "") === currentReviewContract && previousFile && /^[a-f0-9]{64}$/.test(String(projection.observedSummarySha256 || "")) && sha(previousFile.file).toLowerCase() === String(projection.observedSummarySha256).toLowerCase() && String(projection.completedResultSummarySha256 || "") === completedSummarySha256 && orphanCanonicalProjection && completedSummaryPath === previousPath && previousSummary?.kind === "s15-restored-residual-dispatch-summary-v1" && previousSummary?.status === "read-only-plan" && previousSummary?.episode === job.episode && previousSummary?.stage === "S15" && String(previousSummary?.batchHash || "").toLowerCase() === currentBatch && previousSummary?.transmissionOpened === false && Number(previousSummary?.providerCalls || 0) === 0 && Number(previousSummary?.networkRequests || 0) === 0 && previousSummary?.adaptiveWidening === false && previousSummary?.broadReplayForbidden === true && String(previousSummary?.planIdentity || "") === String(summary.planIdentity || "") && currentReviewContract && completedSummarySha256 !== String(projection.observedSummarySha256).toLowerCase();
        }
      }
      if (completedResult.kind !== "s15-current-batch-continuation-consumed-v1" || String(completedResult.continuationManifestPath || "").replaceAll("\\", "/") !== manifestFile.relative || String(completedResult.continuationManifestSha256 || "").toLowerCase() !== sha(manifestFile.file).toLowerCase() || String(completedResult.recoveryId || "") !== String(continuation.recoveryId || "") || String(completedResult.recoveryToken || "") !== String(continuation.recoveryToken || "") || String(completedResult.frontierDigest || "").toLowerCase() !== String(continuation.frontierDigest || "").toLowerCase() || String(completedResult.batchHash || "").toLowerCase() !== currentBatch || completedResult.exactCurrentBatch !== true || !completedSummaryMatches || String(completedResult.planIdentity || "") !== String(summary.planIdentity || "") || String(completedResult.orderId || "") !== String(order.id) || completedResult.providerCalls !== 0 || completedResult.networkRequests !== 0 || completedResult.transmissionOpened !== false) return fail("continuation-completed-result-invalid", "completed continuation result is foreign or not zero-egress");
      return {handled: true, status: completedResult.status || marker.status || "s15-source-deficiency-restored-residual-review-pending", continuationStatus: "consumed", continuationManifestPath: manifestFile.relative, continuationManifestSha256: sha(manifestFile.file).toLowerCase(), orderId: order.id, summaryPath: summaryFile.relative, summarySha256: String(marker.summarySha256).toLowerCase(), planIdentity: summary.planIdentity, counts: summary.counts || {}, idempotent: true, ...zero};
    }
    if (order.status !== WorkOrderState.READY) return fail("continuation-work-order-not-ready", `sealed continuation work order is ${order.status}, not ready`);
    const owner = `autopilot-current-batch-continuation-${this.processId}`;
    try {
      claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: continuation.recoveryToken});
      const result = {kind: "s15-current-batch-continuation-consumed-v1", status: marker.status || "s15-source-deficiency-restored-residual-review-pending", continuationManifestPath: manifestFile.relative, continuationManifestSha256: sha(manifestFile.file).toLowerCase(), recoveryId: continuation.recoveryId, recoveryToken: continuation.recoveryToken, frontierDigest: continuation.frontierDigest, batchHash: currentBatch, summaryPath: summaryFile.relative, summarySha256: String(marker.summarySha256).toLowerCase(), planIdentity: summary.planIdentity, counts: summary.counts || {}, exactCurrentBatch: true, orderId: order.id, providerCalls: 0, networkRequests: 0, transmissionOpened: false};
      completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: continuation.recoveryToken, result, evidence: []});
      const currentJob = json(path.join(dir, "job.json"));
      const nextMarker = {...(currentJob.state?.terminalRecoveryProgress?.sourceDeficiencyResidualHandoff || marker), continuationManifestPath: manifestFile.relative, continuationManifestSha256: result.continuationManifestSha256, continuationConsumedAt: this.timestamp(), continuationOrderId: order.id, continuationStatus: "consumed"};
      this.persist(dir, currentJob, {status: "claimed", deferredWorker: {...(currentJob.state?.deferredWorker || {}), status: result.status, reason: "current-batch restored-residual continuation consumed; exact plan remains sealed", recoveryId: continuation.recoveryId, recoveryToken: continuation.recoveryToken, frontierDigest: continuation.frontierDigest, batchHash: currentBatch, summaryPath: summaryFile.relative, summarySha256: String(marker.summarySha256).toLowerCase(), planIdentity: summary.planIdentity, counts: summary.counts || {}, transmissionOpened: false, providerCalls: 0, networkRequests: 0, recordedAt: this.timestamp()}, terminalRecoveryProgress: {...(currentJob.state?.terminalRecoveryProgress || {}), sourceDeficiencyResidualHandoff: nextMarker}});
      return {handled: true, status: result.status, continuationStatus: "consumed", continuationManifestPath: manifestFile.relative, continuationManifestSha256: result.continuationManifestSha256, orderId: order.id, summaryPath: summaryFile.relative, summarySha256: result.summarySha256, planIdentity: summary.planIdentity, counts: summary.counts || {}, idempotent: false, ...zero};
    } catch (error) {
      return fail("continuation-consume-failed", error.message);
    }
  }
  executeS15SolverSourceDeficiencyDag({dir, job} = {}) {
    const progress = job?.state?.terminalRecoveryProgress || {};
    const manifestPath = String(progress.sourceDeficiencySuccessorManifestPath || progress.manifestPath || "").replaceAll("\\", "/");
    if (!manifestPath) return {handled: false, reason: "source-deficiency successor manifest path is missing"};
    const manifestFile = path.resolve(this.root, manifestPath), base = path.resolve(this.root);
    if (manifestFile === base || !manifestFile.startsWith(`${base}${path.sep}`) || !fs.existsSync(manifestFile))
      return {handled: false, reason: "source-deficiency successor manifest is missing or foreign"};
    let manifest;
    try { manifest = readJson(manifestFile); } catch (error) { return {handled: false, reason: `source-deficiency successor manifest is unreadable: ${error.message}`}; }
    if (manifest.kind !== "s15-exact-deficiency-successor" || manifest.sourceOnly !== true || manifest.episode !== job.episode || manifest.stage !== "S15" || !/^S15R-EP\d{3}-[A-Za-z0-9._:-]{8,200}$/.test(String(manifest.recoveryId || "")) || !/^[a-f0-9]{64}$/.test(String(manifest.frontierDigest || "").toLowerCase()) || !manifest.recoveryToken || manifest.transmission?.opened !== false || Number(manifest.transmission?.providerCalls) !== 0)
      return {handled: false, reason: "source-deficiency successor manifest identity or closed-transmission seal is invalid"};
    const actualManifestSha = sha(manifestFile);
    if (progress.sourceDeficiencySuccessorManifestSha256 && String(progress.sourceDeficiencySuccessorManifestSha256).toLowerCase() !== actualManifestSha)
      return {handled: false, reason: "source-deficiency successor manifest bytes drifted"};
    const store = loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId});
    const ids = new Set(Array.isArray(manifest.workOrders?.ids) ? manifest.workOrders.ids : []);
    const owner = `autopilot-source-deficiency-${this.processId}`;
    const exactOrders = Object.values(store.orders || {}).filter(order => ids.has(order.id) && order.stage === "S15" && order.inputs?.recoveryId === manifest.recoveryId && order.inputs?.recoveryToken === manifest.recoveryToken && String(order.inputs?.frontierDigest || "").toLowerCase() === String(manifest.frontierDigest || "").toLowerCase());
    if (exactOrders.length !== ids.size) return {handled: false, reason: "source-deficiency successor work-order identity is incomplete"};
    const persistManifest = (next, patch = {}) => {
      const written = writeS15DeficiencySuccessorPreparation({root: this.root, preparation: next, manifestPath});
      const currentJob = json(path.join(dir, "job.json"));
      this.persist(dir, currentJob, {terminalRecoveryProgress: {...(currentJob.state?.terminalRecoveryProgress || {}), ...patch, sourceDeficiencySuccessorManifestPath: manifestPath, sourceDeficiencySuccessorManifestSha256: written.manifestSha256, manifestPath, manifestSha256: written.manifestSha256, recoveryId: next.recoveryId, recoveryToken: next.recoveryToken, frontierDigest: next.frontierDigest, batchHash: next.current?.batchHash || currentJob.state?.terminalRecoveryProgress?.batchHash}, qualityGapRecovery: {...(currentJob.state?.qualityGapRecovery || {}), typedRecovery: {...(currentJob.state?.qualityGapRecovery?.typedRecovery || {}), status: next.status === "source-activated" ? "source-deficiency-source-activated" : "source-deficiency-successor-prepared", sourceDeficiencySuccessor: {...(currentJob.state?.qualityGapRecovery?.typedRecovery?.sourceDeficiencySuccessor || {}), manifestPath, manifestSha256: written.manifestSha256, transmissionOpened: false, providerCalls: 0}}}});
      return {written, job: json(path.join(dir, "job.json"))};
    };
    const control = type => exactOrders.find(order => order.type === type && order.status === WorkOrderState.READY);
    const runControl = (order, result) => {
      claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: manifest.recoveryToken});
      completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: manifest.recoveryToken, result: {...result, transmissionOpened: false, providerCalls: 0}, evidence: []});
    };
    const finalizeNewOnlyFrontier = ({currentManifest, sourceReceipt, receiptPath, receiptSha256, resultingCandidates, resultingCandidatesSha256, providerCallCount}) => {
      const candidatesRelative = "assets/history/_review/candidates.json";
      const frontierPath = `assets/history/_review/s15_deficiency_new_only_frontier.${currentManifest.recoveryId}.json`;
      const sourceByWorkId = new Map((currentManifest.sourceQueries || []).map(row => [String(row.sourceWorkId), row]));
      // The parent read-only dispatch seal is the authority for the qualified inference
      // lane.  Static task routing is intentionally not consulted here: it can point at a
      // stale alias or a source provider and would make the provider-bound handoff lie about
      // the actual qualified B lane.
      const configuredInferenceRoutes = (() => {
        try {
          const summaryRelative = String(currentManifest.parent?.dispatchSummaryPath || currentManifest.parent?.exactFrontier?.summaryPath || currentManifest.exactFrontier?.summaryPath || "").replaceAll("\\", "/");
          const summaryPath = path.resolve(this.root, summaryRelative);
          const summary = readJson(summaryPath);
          const expectedSummarySha = String(currentManifest.parent?.dispatchSummarySha256 || currentManifest.parent?.exactFrontier?.summarySha256 || currentManifest.exactFrontier?.summarySha256 || "").toLowerCase();
          if (!summaryRelative || !fs.existsSync(summaryPath) || (expectedSummarySha && sha(summaryPath).toLowerCase() !== expectedSummarySha)) return {};
          const result = {};
          for (const capability of ["image-semantic", "temporal-video-review"]) {
            const row = summary?.routing?.[capability];
            if (!row || row.routeUnavailableReason) continue;
            const selected = String(row.selected || "");
            const adapter = selected.includes("direct") ? row.directQualifiedAdapter : row.omniRoute;
            const provider = String(adapter?.provider || (adapter === row.omniRoute ? "omniroute" : "")).trim().toLowerCase();
            const model = String(adapter?.model || "").trim();
            if (provider && model) {
              const baseRoute = {
              provider,
              model,
              actualResolvedProvider: String(adapter?.actualResolvedProvider || adapter?.actualProvider || provider).trim().toLowerCase(),
              actualResolvedModel: String(adapter?.actualResolvedModel || adapter?.actualModel || model).trim(),
              route: String(adapter?.route || selected || `${provider}/${model}`),
              requestedCapability: capability,
              qualificationFingerprint: String(adapter?.qualificationFingerprint || row.qualificationFingerprint || "").trim() || null,
              actualQualificationFingerprint: String(adapter?.actualQualificationFingerprint || adapter?.qualificationFingerprint || row.qualificationFingerprint || "").trim() || null,
              providerProjectKeyBucket: String(adapter?.providerProjectKeyBucket || "").trim() || null,
              actualProviderProjectKeyBucket: String(adapter?.actualProviderProjectKeyBucket || adapter?.providerProjectKeyBucket || "").trim() || null,
              adapterContractVersion: String(adapter?.adapterContractVersion || adapter?.contract || row.contract || capability),
              };
              const enrichedRoute = s15EnrichQualifiedRoute(this.root, {
                selected,
                [selected.includes("direct") ? "directQualifiedAdapter" : "omniRoute"]: baseRoute,
              });
              const enrichedAdapter = enrichedRoute[selected.includes("direct") ? "directQualifiedAdapter" : "omniRoute"] || baseRoute;
              result[capability] = {...baseRoute, ...s15RouteRowFields(enrichedAdapter)};
            }
          }
          return result;
        } catch { return {}; }
      })();
      const parentDispatchSummaryPath = String(currentManifest.parent?.dispatchSummaryPath || currentManifest.parent?.exactFrontier?.summaryPath || currentManifest.exactFrontier?.summaryPath || "").replaceAll("\\", "/");
      const parentDispatchSummarySha256 = parentDispatchSummaryPath && fs.existsSync(path.resolve(this.root, parentDispatchSummaryPath)) ? sha(path.resolve(this.root, parentDispatchSummaryPath)) : null;
      let inferenceRouteSealPath = parentDispatchSummaryPath;
      let inferenceRouteSealSha256 = parentDispatchSummarySha256;
      const rows = [...new Map((sourceReceipt.freshRows || [])
        .filter(row => row && String(row.candidateId || "").trim() && String(row.sourceWorkId || "").trim() && String(row.queryHash || "").trim())
        .map(row => {
          const source = sourceByWorkId.get(String(row.sourceWorkId));
          const reviewContract = "media-review-v4";
          const artifactHash = /^[a-f0-9]{64}$/i.test(String(row.artifactHash || "")) ? String(row.artifactHash).toLowerCase() : null;
          const route = configuredInferenceRoutes[String(row.mediaType || source?.mediaType || "image").toLowerCase() === "video" ? "temporal-video-review" : "image-semantic"] || null;
          return [
            `${row.allocationId}\u0000${row.candidateId}\u0000${row.sourceWorkId}\u0000${reviewContract}\u0000${artifactHash || ""}`,
            {
              allocationId: String(row.allocationId), candidateId: String(row.candidateId), artifactHash,
              artifactPath: row.artifactPath ? String(row.artifactPath).replaceAll("\\", "/") : null,
              sourceKey: row.sourceKey || null, mediaType: String(row.mediaType || source?.mediaType || "image").toLowerCase(),
              reviewContract, sourceWorkId: String(row.sourceWorkId), queryHash: String(row.queryHash),
              sourceProvider: source?.provider || null, provider: route?.provider || null,
               inferenceProvider: route?.provider || null, inferenceModel: route?.model || null, inferenceRoute: route?.route || null,
               inferenceActualResolvedProvider: route?.actualResolvedProvider || route?.provider || null, inferenceActualResolvedModel: route?.actualResolvedModel || route?.model || null,
               inferenceQualificationFingerprint: route?.qualificationFingerprint || null, ...s15RouteRowFields(route), inferenceAdapterContractVersion: route?.adapterContractVersion || null,
               inferenceActualQualificationFingerprint: route?.actualQualificationFingerprint || route?.qualificationFingerprint || null, inferenceActualProviderProjectKeyBucket: route?.actualProviderProjectKeyBucket || route?.providerProjectKeyBucket || null,
              requestedCapability: route?.requestedCapability || null, inferenceRouteSealPath, inferenceRouteSealSha256, query: source?.query || null,
            },
          ];
        }))].map(([, row]) => row).sort((a, b) => a.allocationId.localeCompare(b.allocationId) || a.candidateId.localeCompare(b.candidateId) || a.artifactHash.localeCompare(b.artifactHash));
      // The provider-bound child seal is deliberately not published yet. Until every source row
      // has a verified local artifact hash, only the immutable parent route seal may authorize
      // materialization. The final child summary is emitted atomically after the complete staged
      // frontier is materialized, so no provider/cache consumer can observe a null-hash unit.
      const successorDispatchSummaryPath = null;
      const successorDispatchSummarySha256 = null;
      const frontierBody = {
        schemaVersion: 1, kind: "s15-deficiency-new-only-review-frontier-v1", episode: job.episode, stage: "S15",
        recoveryId: currentManifest.recoveryId, recoveryToken: currentManifest.recoveryToken, frontierDigest: currentManifest.frontierDigest,
        sourceReceiptPath: receiptPath, sourceReceiptSha256: receiptSha256, resultingCandidatesPath: candidatesRelative,
        resultingCandidatesSha256, resultingBatchHash: String(resultingCandidates?.batchHash || resultingCandidatesSha256),
        rows, candidateIds: [...new Set(rows.map(row => row.candidateId))].sort(),
        sourceWorkIds: [...new Set(rows.map(row => row.sourceWorkId))].sort(),
        historicalArtifactHashes: [...new Set((sourceReceipt.historicalArtifactHashes || []).map(value => String(value || "").toLowerCase()).filter(value => /^[a-f0-9]{64}$/.test(value)))].sort(),
        historicalCandidateIds: [...new Set((sourceReceipt.historicalCandidateIds || []).map(String).filter(Boolean))].sort(),
        imageCount: rows.filter(row => row.mediaType !== "video").length, temporalCount: rows.filter(row => row.mediaType === "video").length,
        inferenceRouteSealPath, inferenceRouteSealSha256, parentDispatchSummaryPath, parentDispatchSummarySha256, successorDispatchSummaryPath, successorDispatchSummarySha256, adaptiveWidening: false, broadReplayForbidden: true, historicalAllocationsForbidden: true,
      };
      let frontier = null;
      const frontierFile = path.resolve(this.root, frontierPath);
      if (fs.existsSync(frontierFile)) {
        const existing = readJson(frontierFile);
        const immutable = {...existing};
        delete immutable.createdAt;
        if (JSON.stringify(immutable) !== JSON.stringify(frontierBody)) throw new Error("persisted S15 deficiency new-only frontier is foreign or drifted");
        frontier = existing;
      } else {
        frontier = {...frontierBody, createdAt: this.timestamp()};
        atomicJson(frontierFile, frontier);
      }
      const frontierSha256 = sha(path.resolve(this.root, frontierPath));
      const storeAfterSource = loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId});
      const frontierOrder = Object.values(storeAfterSource.orders || {}).find(order => order.id === currentManifest.execution?.frontierOrderId || (order.type === "BUILD_S15_NEW_ONLY_REVIEW_FRONTIER" && order.inputs?.recoveryId === currentManifest.recoveryId));
      if (!frontierOrder) throw new Error("S15 deficiency new-only frontier work order is missing after source acquisition");
      if (rows.length) {
        if (frontierOrder.status === WorkOrderState.READY) {
          claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: frontierOrder.id, owner, recoveryToken: currentManifest.recoveryToken});
          completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: frontierOrder.id, owner, recoveryToken: currentManifest.recoveryToken, result: {kind: "s15-deficiency-new-only-frontier", rowCount: rows.length, imageCount: frontier.imageCount, temporalCount: frontier.temporalCount, resultingBatchHash: frontier.resultingBatchHash}, evidence: [frontierPath, receiptPath, candidatesRelative]});
        } else if (frontierOrder.status !== WorkOrderState.COMPLETED) throw new Error(`S15 deficiency frontier is not runnable after source acquisition: ${frontierOrder.status}`);
      } else if (frontierOrder.status === WorkOrderState.READY) {
        claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: frontierOrder.id, owner, recoveryToken: currentManifest.recoveryToken});
        failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: frontierOrder.id, owner, recoveryToken: currentManifest.recoveryToken, classification: "no-admissible-new-edge", message: "exact source successor yielded no hash-bound admissible candidate"});
      } else if (frontierOrder.status !== WorkOrderState.FAILED) throw new Error(`S15 deficiency no-yield frontier is not terminal: ${frontierOrder.status}`);
      const nextOrderIds = Object.values(storeAfterSource.orders || {}).filter(order => currentManifest.workOrders?.ids?.includes(order.id)).map(order => order.id);
      const newOrderSpecs = [];
      // Materialization is the first consumer of metadata-only rows. Bind it to
      // the immutable source receipt/frontier; candidates.json is deliberately
      // rebound only after materialization writes its verified artifact hash.
      // The frontier file is an intentional per-row crash checkpoint and therefore its bytes/SHA
      // change as materialization progresses. Bind source orders to the immutable receipt only;
      // the supervisor rechecks the current frontier path/SHA immediately before each adapter.
      const materializationInputHashes = {[receiptPath]: receiptSha256};
      const materializationOrderIds = [];
      for (const row of rows) {
        const materializeOrder = makeWorkOrder({root: this.root, episode: job.episode, stage: "S15", type: "MATERIALIZE_S15_DEFICIENCY_CANDIDATE", inputs: {batchHash: frontier.resultingBatchHash, recoveryId: currentManifest.recoveryId, recoveryToken: currentManifest.recoveryToken, purpose: "targeted-source-replenishment", frontierDigest: currentManifest.frontierDigest, allocationId: row.allocationId, candidateId: row.candidateId, artifactHash: row.artifactHash, artifactPath: row.artifactPath, sourceWorkId: row.sourceWorkId, queryHash: row.queryHash, reviewContract: row.reviewContract || "media-review-v4", mediaType: row.mediaType, inferenceRouteSealPath: row.inferenceRouteSealPath || inferenceRouteSealPath, inferenceRouteSealSha256: row.inferenceRouteSealSha256 || inferenceRouteSealSha256, historicalArtifactHashes: [...new Set((frontier.historicalArtifactHashes || sourceReceipt.historicalArtifactHashes || []).map(value => String(value || "").toLowerCase()).filter(value => /^[a-f0-9]{64}$/.test(value)))].sort(), newOnly: true}, inputHashes: materializationInputHashes, dependencies: [frontierOrder.id], allowedCapabilities: ["artifact-materialization"], completionContract: {validation: "s15-deficiency-candidate-artifact-v1", exactFrontierRequired: true, sourceWorkId: row.sourceWorkId, artifactHashMayBeEstablished: true}});
        newOrderSpecs.push(materializeOrder);
        materializationOrderIds.push(materializeOrder.id);
      }
      // Append only this recovery generation.  Passing the rewritten candidate
      // batch as activeBatchHash would supersede unrelated nonterminal S15 work
      // orders owned by another recovery; recoveryToken scoping is sufficient
      // for deterministic identity/reconciliation here.
      if (newOrderSpecs.length) ensureWorkOrders({root: this.root, episode: job.episode, jobId: job.jobId, recoveryToken: currentManifest.recoveryToken, orders: newOrderSpecs});
      const persistedIds = [...new Set([...nextOrderIds, ...newOrderSpecs.map(order => order.id)])].sort();
      const nextManifest = {...currentManifest, sourceAcquisition: {...(currentManifest.sourceAcquisition || {}), frontierPath, frontierSha256, frontierRows: rows, providerCalls: providerCallCount, successorDispatchSummaryPath, successorDispatchSummarySha256, parentDispatchSummaryPath, parentDispatchSummarySha256}, execution: {...(currentManifest.execution || {}), sourceAcquisition: "completed", newOnlyFrontierStatus: rows.length ? "materialization-pending" : "circuit-stopped", newOnlyFrontierPath: frontierPath, newOnlyFrontierSha256: frontierSha256, newOnlyFrontierOrderId: frontierOrder.id, successorDispatchSummaryPath, successorDispatchSummarySha256, parentDispatchSummaryPath, parentDispatchSummarySha256, reviewOrderIds: [], materializationOrderIds: materializationOrderIds.slice().sort(), solverOrderId: null, solverCheckpoint: rows.length ? {kind: "s15-deficiency-materialization-handoff-v1", frontierPath, frontierSha256, resultingCandidatesSha256, successorDispatchSummaryPath, successorDispatchSummarySha256, materializationOrderIds: materializationOrderIds.slice().sort(), broadReplayForbidden: true} : {kind: "s15-deficiency-no-yield-circuit-v1", frontierPath, frontierSha256, broadReplayForbidden: true}, orderIds: persistedIds}, workOrders: {...(currentManifest.workOrders || {}), ids: persistedIds, orderCount: persistedIds.length, orderDigest: crypto.createHash("sha256").update(JSON.stringify(persistedIds)).digest("hex")}};
      return {nextManifest, frontier, frontierPath, frontierSha256, frontierOrder, newOrderSpecs};
    };
    const executeNewOnlyHandoff = ({currentManifest}) => {
      let execution = currentManifest.execution || {};
      const status = String(execution.newOnlyFrontierStatus || "");
      if (!["materialization-pending", "materialization-exhausted", "review-pending", "solver-pending", "solver-complete"].includes(status)) return null;
      const frontierPath = String(execution.newOnlyFrontierPath || "").replaceAll("\\", "/");
      const frontierFile = path.resolve(this.root, frontierPath);
      const rootBase = path.resolve(this.root);
      if (!frontierPath || (frontierFile !== rootBase && !frontierFile.startsWith(`${rootBase}${path.sep}`)) || !fs.existsSync(frontierFile)) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: "new-only-frontier-missing", workerCalls: 0, manifestPath};
      let frontier = readJson(frontierFile);
      if (frontier.kind !== "s15-deficiency-new-only-review-frontier-v1" || frontier.recoveryId !== currentManifest.recoveryId || frontier.recoveryToken !== currentManifest.recoveryToken || frontier.frontierDigest !== currentManifest.frontierDigest || sha(frontierFile) !== String(execution.newOnlyFrontierSha256 || "").toLowerCase()) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: "new-only-frontier-identity-mismatch", workerCalls: 0, manifestPath};
      const candidatesFile = path.resolve(this.root, "assets/history/_review/candidates.json");
      const relativeInside = value => {
        const relative = String(value || "").replaceAll("\\", "/");
        const file = path.resolve(this.root, relative);
        if (!relative || (file !== rootBase && !file.startsWith(`${rootBase}${path.sep}`))) return null;
        return {relative, file};
      };
      let expectedCandidatesSha = String(frontier.resultingCandidatesSha256 || "").toLowerCase();
      // history:strips records typed derived evidence (for example a provider thumbnail
      // rejection) in candidates.json even when it produces no artifact.  Those fields are not
      // sourcing identity and are intentionally excluded by computeBatchHash.  Rebind the
      // exact crash checkpoint only when that immutable batch hash still matches; any sourcing
      // mutation remains fail-closed as resulting-candidates-drift.
      const reconcileDerivedCandidateCheckpoint = () => {
        if (!fs.existsSync(candidatesFile)) return {ok: false};
        const currentCandidates = readJson(candidatesFile);
        const currentBatchHash = String(currentCandidates.batchHash || "").toLowerCase();
        if (!currentBatchHash || currentBatchHash !== String(frontier.resultingBatchHash || "").toLowerCase() || computeBatchHash(currentCandidates).toLowerCase() !== currentBatchHash) return {ok: false};
        const currentCandidatesSha = sha(candidatesFile).toLowerCase();
        if (currentCandidatesSha === expectedCandidatesSha) return {ok: true, candidatesSha256: currentCandidatesSha};
        frontier = {...frontier, resultingCandidatesSha256: currentCandidatesSha, resultingBatchHash: currentBatchHash};
        atomicJson(frontierFile, frontier);
        const checkpointFrontierSha = sha(frontierFile).toLowerCase();
        expectedCandidatesSha = currentCandidatesSha;
        currentManifest = {...currentManifest, execution: {...execution, newOnlyFrontierSha256: checkpointFrontierSha, resultingCandidatesSha256: currentCandidatesSha}};
        persistManifest(currentManifest, {sourceDeficiencyNewOnlyFrontierSha256: checkpointFrontierSha, sourceDeficiencyResultingCandidatesSha256: currentCandidatesSha, sourceDeficiencyMaterializationCheckpoint: true});
        return {ok: true, candidatesSha256: currentCandidatesSha, frontierSha256: checkpointFrontierSha};
      };
      const candidateCheckpoint = reconcileDerivedCandidateCheckpoint();
      if (!candidateCheckpoint.ok) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: "resulting-candidates-drift", workerCalls: 0, manifestPath};
      const recheckExactInputs = () => {
        const receiptPath = String(frontier.sourceReceiptPath || currentManifest.sourceAcquisition?.receiptPath || "").replaceAll("\\", "/");
        const receiptFile = relativeInside(receiptPath);
        const expectedReceiptSha = String(frontier.sourceReceiptSha256 || currentManifest.sourceAcquisition?.receiptSha256 || "").toLowerCase();
        const expectedRoutePath = String(frontier.inferenceRouteSealPath || "").replaceAll("\\", "/");
        const routeFile = expectedRoutePath ? relativeInside(expectedRoutePath) : null;
        const expectedRouteSha = String(frontier.inferenceRouteSealSha256 || "").toLowerCase();
        if (!receiptFile || !fs.existsSync(receiptFile.file) || !/^[a-f0-9]{64}$/.test(expectedReceiptSha) || sha(receiptFile.file).toLowerCase() !== expectedReceiptSha) return {ok: false, classification: "source-receipt-drift"};
        if (!fs.existsSync(candidatesFile) || !/^[a-f0-9]{64}$/.test(expectedCandidatesSha) || sha(candidatesFile).toLowerCase() !== expectedCandidatesSha) return {ok: false, classification: "resulting-candidates-drift"};
        if (!routeFile || !fs.existsSync(routeFile.file) || !/^[a-f0-9]{64}$/.test(expectedRouteSha) || sha(routeFile.file).toLowerCase() !== expectedRouteSha) return {ok: false, classification: "qualified-route-seal-drift"};
        try {
          const routeSummary = readJson(routeFile.file);
          const isSuccessor = routeSummary?.kind === "s15-successor-dispatch-summary-seal-v1";
          // The canonical parent dispatch writer emits the read-only plan as
          // `s15-exact-dispatch-summary`.  The v1 seal is the older fixture /
          // continuation representation.  Accept both only at this exact
          // parent-summary boundary; identity, status, routing and all hashes
          // remain independently rechecked below.
          const isParent = routeSummary?.kind === "s15-exact-dispatch-summary-seal-v1"
            || routeSummary?.kind === "s15-exact-dispatch-summary";
          if ((!isSuccessor && !isParent) || routeSummary.status !== "read-only-plan" || routeSummary.episode !== job.episode || routeSummary.stage !== "S15") return {ok: false, classification: "successor-dispatch-summary-identity-mismatch"};
          if (isSuccessor) {
            if (routeSummary.recoveryId !== currentManifest.recoveryId || routeSummary.recoveryToken !== currentManifest.recoveryToken || routeSummary.frontierDigest !== currentManifest.frontierDigest) return {ok: false, classification: "successor-dispatch-summary-identity-mismatch"};
            const parentPath = relativeInside(routeSummary.parentDispatchSummaryPath);
            if (!parentPath || !fs.existsSync(parentPath.file) || !/^[a-f0-9]{64}$/.test(String(routeSummary.parentDispatchSummarySha256 || "").toLowerCase()) || sha(parentPath.file).toLowerCase() !== String(routeSummary.parentDispatchSummarySha256).toLowerCase()) return {ok: false, classification: "successor-parent-dispatch-seal-drift"};
            if (!/^[a-f0-9]{64}$/.test(String(routeSummary.batchHash || "").toLowerCase()) || String(routeSummary.batchHash).toLowerCase() !== String(readJson(candidatesFile)?.batchHash || "").toLowerCase()) return {ok: false, classification: "successor-candidate-batch-mismatch"};
            const batchPath = relativeInside(routeSummary.candidateBatchPath || "assets/history/_review/candidates.json");
            if (!batchPath || !/^[a-f0-9]{64}$/.test(String(routeSummary.candidateBatchSha256 || "").toLowerCase()) || sha(batchPath.file).toLowerCase() !== String(routeSummary.candidateBatchSha256).toLowerCase()) return {ok: false, classification: "successor-candidate-batch-seal-drift"};
            const key = row => [row?.allocationId, row?.candidateId, row?.reviewContract || "media-review-v4", row?.artifactHash || "", row?.sourceWorkId].join("\u0000");
            const expected = new Set((frontier.rows || []).map(key));
            const actual = new Set((routeSummary.units || []).map(key));
            if (expected.size !== actual.size || [...expected].some(value => !actual.has(value)) || (routeSummary.units || []).some(unit => !/^[a-f0-9]{64}$/i.test(String(unit?.artifactHash || "")) || !unit?.artifactPath)) return {ok: false, classification: "successor-dispatch-unit-membership-mismatch"};
            const candidateSheet = readJson(candidatesFile);
            for (const row of frontier.rows || []) {
              const requirement = candidateSheet.items?.[row.allocationId] || {};
              const candidate = (requirement.candidates || []).find(value => String(value?.id || "") === String(row.candidateId || "")) || {};
              const expectedIdentity = s15SuccessorReviewIdentity({episode: job.episode, batchHash: routeSummary.batchHash, recoveryId: currentManifest.recoveryId, frontierDigest: currentManifest.frontierDigest, row, requirement, candidate});
              const unit = (routeSummary.units || []).find(value => key(value) === key(row));
              if (!unit || !unit.reviewAdmissibilityManifest || !unit.reviewExecutionManifest || !unit.selectionProjectionManifest || String(unit.reviewAdmissibilityContractSha256 || "").toLowerCase() !== expectedIdentity.reviewAdmissibilityContractSha256 || String(unit.reviewExecutionContractSha256 || "").toLowerCase() !== expectedIdentity.reviewExecutionContractSha256 || String(unit.selectionProjectionSha256 || "").toLowerCase() !== expectedIdentity.selectionProjectionSha256 || reviewAdmissibilityContractSha256(unit.reviewAdmissibilityManifest) !== expectedIdentity.reviewAdmissibilityContractSha256 || executionContractSha256(unit.reviewExecutionManifest) !== expectedIdentity.reviewExecutionContractSha256 || selectionProjectionSha256(unit.selectionProjectionManifest) !== expectedIdentity.selectionProjectionSha256) return {ok: false, classification: "successor-review-identity-mismatch"};
            }
          }
          for (const row of frontier.rows || []) {
            const capability = String(row.requestedCapability || (row.mediaType === "video" ? "temporal-video-review" : "image-semantic"));
            const route = routeSummary.routing?.[capability];
            const selected = String(route?.selected || "");
            const adapter = selected.includes("direct") ? route?.directQualifiedAdapter : route?.omniRoute;
            const provider = String(adapter?.provider || (adapter === route?.omniRoute ? "omniroute" : "")).trim().toLowerCase();
            const model = String(adapter?.model || "").trim();
            const fingerprint = String(route?.qualificationFingerprint || adapter?.qualificationFingerprint || "").trim();
            const contract = String(adapter?.adapterContractVersion || adapter?.contract || route?.contract || "").trim();
            if (!route || !provider || !model || provider !== String(row.inferenceProvider || "").trim().toLowerCase() || model !== String(row.inferenceModel || "").trim() || (row.inferenceQualificationFingerprint && fingerprint !== String(row.inferenceQualificationFingerprint).trim()) || (row.inferenceAdapterContractVersion && contract !== String(row.inferenceAdapterContractVersion).trim())) return {ok: false, classification: "successor-dispatch-route-mismatch"};
          }
        } catch { return {ok: false, classification: "successor-dispatch-summary-invalid"}; }
        return {ok: true};
      };
      // A terminal materialization exhaustion is a durable exact handoff outcome.  It has no
      // provider/review/solver child work to resume; preserve the typed failed-row projection and
      // remain closed on restart rather than treating the sealed source frontier as runnable.
      if (status === "materialization-exhausted") return {handled: true, status: "s15-source-deficiency-materialization-exhausted", workerCalls: 0, providerCalls: 0, manifestPath, materializationFailures: Array.isArray(execution.materializationFailures) ? execution.materializationFailures : []};
      const findCandidate = row => {
        const record = readJson(candidatesFile).items?.[row.allocationId];
        return (record?.candidates || []).find(candidate => String(candidate?.id || "") === String(row.candidateId || "")) || null;
      };
      const candidateArtifactPath = candidate => candidate?.artifactPath || candidate?.localPreview || candidate?.localStrip || candidate?.localWaveform || null;
      const storeNow = () => loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId});
      const owner = `autopilot-source-deficiency-handoff-${this.processId}`;
      const materializedRowKey = row => [row?.allocationId, row?.candidateId, row?.sourceWorkId, row?.reviewContract || "media-review-v4"].map(value => String(value || "")).join("\u0000");

      // Older runs may have completed materialization before the canonical review-identity
      // projection was added. Rebind that exact same recovery in place: the source receipt,
      // candidate bytes, frontier identity and recovery token remain unchanged, while old
      // nonterminal review/solver rows are retired through the work-order API and replaced with
      // identity-bound rows. No provider call or new source generation is permitted here.
      const refreshSuccessorReviewIdentitySeal = () => {
        if (!["review-pending", "solver-pending"].includes(status)) return {changed: false};
        const summaryRelative = String(execution.successorDispatchSummaryPath || frontier.successorDispatchSummaryPath || "").replaceAll("\\", "/");
        const summary = summaryRelative && relativeInside(summaryRelative);
        if (!summary || !fs.existsSync(summary.file)) return {changed: false, invalid: true, classification: "successor-dispatch-summary-missing"};
        let currentSummary;
        try { currentSummary = readJson(summary.file); } catch { return {changed: false, invalid: true, classification: "successor-dispatch-summary-invalid"}; }
        // A previously published child seal is immutable.  Do not let the
        // same-recovery identity refresh repair over a changed summary: the
        // provider-bound recheck must observe and type the drift before any
        // durable rewrite occurs.  Older pre-identity continuations have no
        // child seal hash yet and remain eligible for the in-place rebind.
        const sealedRoutePath = String(frontier.inferenceRouteSealPath || "").replaceAll("\\", "/");
        const sealedRouteSha = String(frontier.inferenceRouteSealSha256 || "").toLowerCase();
        if (sealedRoutePath === summaryRelative && /^[a-f0-9]{64}$/.test(sealedRouteSha) && sha(summary.file).toLowerCase() !== sealedRouteSha) {
          return {changed: false, invalid: true, classification: "qualified-route-seal-drift"};
        }
        // Solver-only/self-pointer continuations may intentionally bind the immutable parent
        // summary and have no child provider-bound projection to refresh. Leave that path to the
        // existing solver continuation repair; only a child successor seal is eligible here.
        if (currentSummary?.kind !== "s15-successor-dispatch-summary-seal-v1") return {changed: false};
        if (currentSummary.recoveryId !== currentManifest.recoveryId || currentSummary.recoveryToken !== currentManifest.recoveryToken || currentSummary.frontierDigest !== currentManifest.frontierDigest) return {changed: false, invalid: true, classification: "successor-dispatch-summary-identity-mismatch"};
        // Older child summaries were published before the direct Gemini adapter's bucket policy
        // became mandatory at the provider boundary. Re-project the selected route from the
        // currently configured credentials in this same exact recovery; no source or review unit
        // is widened, and an explicitly foreign/empty bucket restriction remains fail-closed.
        const enrichedRouting = Object.fromEntries(Object.entries(currentSummary.routing || {}).map(([capability, route]) => [capability, s15EnrichQualifiedRoute(this.root, route)]));
        currentSummary = {...currentSummary, routing: enrichedRouting};
        const currentCandidates = readJson(candidatesFile);
        const candidateFor = row => (currentCandidates.items?.[row.allocationId]?.candidates || []).find(value => String(value?.id || "") === String(row.candidateId || "")) || null;
        const requirementFor = row => currentCandidates.items?.[row.allocationId] || {};
        const materializationIdsForRow = row => (execution.materializationOrderIds || []).some(orderId => {
          const order = storeNow().orders?.[orderId];
          return order?.status === WorkOrderState.COMPLETED && materializedRowKey(order.inputs) === materializedRowKey(row);
        });
        const rows = (frontier.rows || [])
          .map(row => {
            const capability = String(row.requestedCapability || (row.mediaType === "video" ? "temporal-video-review" : "image-semantic"));
            const route = currentSummary.routing?.[capability] || {};
            const selected = s15Text(route.selected);
            const adapter = selected.includes("direct") ? route.directQualifiedAdapter : route.omniRoute;
            const routeBinding = {...route, ...(adapter && typeof adapter === "object" ? adapter : {})};
            return {
              ...row,
              provider: routeBinding.provider || row.provider || null,
              inferenceProvider: routeBinding.provider || row.inferenceProvider || null,
              inferenceModel: routeBinding.model || row.inferenceModel || null,
              inferenceRoute: routeBinding.route || row.inferenceRoute || null,
              inferenceActualResolvedProvider: routeBinding.actualResolvedProvider || routeBinding.actualProvider || row.inferenceActualResolvedProvider || row.inferenceProvider || null,
              inferenceActualResolvedModel: routeBinding.actualResolvedModel || routeBinding.actualModel || row.inferenceActualResolvedModel || row.inferenceModel || null,
              inferenceQualificationFingerprint: routeBinding.qualificationFingerprint || row.inferenceQualificationFingerprint || null,
              inferenceActualQualificationFingerprint: routeBinding.actualQualificationFingerprint || routeBinding.qualificationFingerprint || row.inferenceActualQualificationFingerprint || row.inferenceQualificationFingerprint || null,
              ...s15RouteRowFields(routeBinding),
              artifactHash: String(row.artifactHash || candidateFor(row)?.reviewEvidence?.artifactSha256 || candidateFor(row)?.artifactHash || "").toLowerCase(),
              artifactPath: row.artifactPath || candidateArtifactPath(candidateFor(row)),
            };
          })
          .filter(row => /^[a-f0-9]{64}$/i.test(String(row.artifactHash || "")) && row.artifactPath && materializationIdsForRow(row));
        if (!rows.length) return {changed: false};
        const identityRows = rows.map(row => ({
          ...row,
          ...s15SuccessorReviewIdentity({episode: job.episode, batchHash: currentCandidates.batchHash || expectedCandidatesSha, recoveryId: currentManifest.recoveryId, frontierDigest: currentManifest.frontierDigest, row, requirement: requirementFor(row), candidate: candidateFor(row) || {}}),
        }));
        const requiredIdentity = row => Boolean(row?.reviewAdmissibilityManifest && /^[a-f0-9]{64}$/i.test(String(row.reviewAdmissibilityContractSha256 || "")) && row?.reviewExecutionManifest && /^[a-f0-9]{64}$/i.test(String(row.reviewExecutionContractSha256 || "")) && row?.selectionProjectionManifest && /^[a-f0-9]{64}$/i.test(String(row.selectionProjectionSha256 || "")));
        const currentUnits = Array.isArray(currentSummary.units) ? currentSummary.units : [];
        const currentIdentityComplete = currentUnits.length === identityRows.length && identityRows.every(row => {
          const unit = currentUnits.find(value => String(value?.allocationId || "") === String(row.allocationId) && String(value?.candidateId || "") === String(row.candidateId) && String(value?.artifactHash || "").toLowerCase() === String(row.artifactHash).toLowerCase());
          return requiredIdentity(row) && requiredIdentity(unit) && String(unit.reviewAdmissibilityContractSha256).toLowerCase() === String(row.reviewAdmissibilityContractSha256).toLowerCase() && String(unit.reviewExecutionContractSha256).toLowerCase() === String(row.reviewExecutionContractSha256).toLowerCase() && String(unit.selectionProjectionSha256).toLowerCase() === String(row.selectionProjectionSha256).toLowerCase();
        });
        const reviewOrderIds = Array.isArray(execution.reviewOrderIds) ? execution.reviewOrderIds : [];
        const storeBefore = storeNow();
        const currentOrders = reviewOrderIds.map(id => storeBefore.orders?.[id]).filter(Boolean);
        const currentOrdersComplete = currentOrders.length === reviewOrderIds.length && currentOrders.every(order => requiredIdentity(order.inputs));
        const currentSummarySha = sha(summary.file).toLowerCase();
        const currentFrontierSealComplete = String(frontier.inferenceRouteSealPath || "").replaceAll("\\", "/") === summaryRelative && String(frontier.inferenceRouteSealSha256 || "").toLowerCase() === currentSummarySha && identityRows.every(row => String(row.inferenceRouteSealPath || "").replaceAll("\\", "/") === summaryRelative && String(row.inferenceRouteSealSha256 || "").toLowerCase() === currentSummarySha);
        if (currentIdentityComplete && currentOrdersComplete && currentFrontierSealComplete) return {changed: false};
        const retire = (id, classification) => {
          let order = storeNow().orders?.[id];
          if (!order || [WorkOrderState.COMPLETED, WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(order.status)) return;
          if (order.status !== WorkOrderState.READY) {
            reconcileWorkOrders({root: this.root, episode: job.episode, jobId: job.jobId, recoveryToken: currentManifest.recoveryToken});
            order = storeNow().orders?.[id];
          }
          if (order?.status === WorkOrderState.READY) {
            claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id, owner, recoveryToken: currentManifest.recoveryToken});
            failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id, owner, recoveryToken: currentManifest.recoveryToken, classification, message: "superseded by canonical review-identity projection in the same exact recovery"});
          }
        };
        for (const id of reviewOrderIds) retire(id, "review-identity-rebound");
        if (execution.solverOrderId) retire(execution.solverOrderId, "solver-identity-rebound");
        const currentCandidatesSha = sha(candidatesFile).toLowerCase();
        const summaryUnits = identityRows.map(row => ({allocationIds: [row.allocationId], allocationId: row.allocationId, candidateId: row.candidateId, artifactHash: row.artifactHash, artifactPath: row.artifactPath, sourceWorkId: row.sourceWorkId, reviewContract: row.reviewContract, capability: row.capability, modality: row.modality, reviewAdmissibilityManifest: row.reviewAdmissibilityManifest, reviewAdmissibilityContractSha256: row.reviewAdmissibilityContractSha256, reviewExecutionManifest: row.reviewExecutionManifest, reviewExecutionContractSha256: row.reviewExecutionContractSha256, selectionProjectionManifest: row.selectionProjectionManifest, selectionProjectionSha256: row.selectionProjectionSha256}));
        const updatedSummary = {...currentSummary, batchHash: String(currentCandidates.batchHash || expectedCandidatesSha), candidateBatchSha256: currentCandidatesSha, units: summaryUnits, transmissionOpened: false, providerCalls: 0};
        atomicJson(summary.file, updatedSummary);
        const updatedSummarySha = sha(summary.file).toLowerCase();
        const sealedIdentityRows = identityRows.map(row => ({...row, inferenceRouteSealPath: summaryRelative, inferenceRouteSealSha256: updatedSummarySha}));
        const updatedFrontier = {...frontier, rows: sealedIdentityRows, materializedRows: sealedIdentityRows, resultingCandidatesSha256: currentCandidatesSha, resultingBatchHash: String(currentCandidates.batchHash || expectedCandidatesSha), inferenceRouteSealPath: summaryRelative, inferenceRouteSealSha256: updatedSummarySha, successorDispatchSummaryPath: summaryRelative, successorDispatchSummarySha256: updatedSummarySha};
        atomicJson(frontierFile, updatedFrontier);
        const updatedFrontierSha = sha(frontierFile).toLowerCase();
        const receiptPath = String(frontier.sourceReceiptPath || currentManifest.sourceAcquisition?.receiptPath || "").replaceAll("\\", "/");
        const receiptSha = String(frontier.sourceReceiptSha256 || currentManifest.sourceAcquisition?.receiptSha256 || "").toLowerCase();
        const reviewInputHashes = {"assets/history/_review/candidates.json": currentCandidatesSha, [frontierPath]: updatedFrontierSha, [receiptPath]: receiptSha, [summaryRelative]: updatedSummarySha};
        const nextReviewOrders = [];
        const nextReviewOrderIds = [];
        for (const row of sealedIdentityRows) {
          const materializeOrderId = (execution.materializationOrderIds || []).find(id => materializedRowKey(storeNow().orders?.[id]?.inputs) === materializedRowKey(row));
          const inputs = {batchHash: updatedFrontier.resultingBatchHash, recoveryId: currentManifest.recoveryId, recoveryToken: currentManifest.recoveryToken, purpose: "candidate-review", frontierDigest: currentManifest.frontierDigest, allocationId: row.allocationId, candidateId: row.candidateId, artifactHash: row.artifactHash, artifactPath: row.artifactPath, sourceWorkId: row.sourceWorkId, queryHash: row.queryHash, sourceProvider: row.sourceProvider || null, inferenceProvider: row.inferenceProvider || row.provider || null, inferenceModel: row.inferenceModel || null, inferenceRoute: row.inferenceRoute || null, inferenceActualResolvedProvider: row.inferenceActualResolvedProvider || row.inferenceProvider || row.provider || null, inferenceActualResolvedModel: row.inferenceActualResolvedModel || row.inferenceModel || null, inferenceQualificationFingerprint: row.inferenceQualificationFingerprint || null, inferenceProviderProjectKeyBucket: row.inferenceProviderProjectKeyBucket || null, inferenceActualQualificationFingerprint: row.inferenceActualQualificationFingerprint || row.inferenceQualificationFingerprint || null, inferenceActualProviderProjectKeyBucket: row.inferenceActualProviderProjectKeyBucket || row.inferenceProviderProjectKeyBucket || null, inferenceAdapterContractVersion: row.inferenceAdapterContractVersion || null, inferenceRouteSealPath: summaryRelative, inferenceRouteSealSha256: updatedSummarySha, provider: row.inferenceProvider || row.provider || null, reviewContract: row.reviewContract, mediaType: row.mediaType, newOnly: true, ...row};
          const order = makeWorkOrder({root: this.root, episode: job.episode, stage: "S15", type: "REVIEW_S15_DEFICIENCY_NEW_ONLY", inputs, inputHashes: reviewInputHashes, dependencies: materializeOrderId ? [materializeOrderId] : [], allowedCapabilities: [row.mediaType === "video" ? "temporal-video-review" : "multimodal-review"], completionContract: {validation: row.mediaType === "video" ? "gemini-live-action-window-v1" : "media-review-v4", exactFrontierRequired: true, sourceWorkId: row.sourceWorkId, artifactHash: row.artifactHash, inferenceProvider: inputs.inferenceProvider, inferenceModel: inputs.inferenceModel, inferenceRoute: inputs.inferenceRoute, inferenceActualResolvedProvider: inputs.inferenceActualResolvedProvider, inferenceActualResolvedModel: inputs.inferenceActualResolvedModel, qualificationFingerprint: inputs.inferenceQualificationFingerprint, providerProjectKeyBucket: inputs.inferenceProviderProjectKeyBucket, actualQualificationFingerprint: inputs.inferenceActualQualificationFingerprint, actualProviderProjectKeyBucket: inputs.inferenceActualProviderProjectKeyBucket, reviewAdmissibilityContractSha256: row.reviewAdmissibilityContractSha256, reviewExecutionContractSha256: row.reviewExecutionContractSha256, selectionProjectionSha256: row.selectionProjectionSha256}});
          nextReviewOrders.push(order); nextReviewOrderIds.push(order.id);
        }
        const solverTupleDigest = crypto.createHash("sha256").update(JSON.stringify(identityRows.map(row => ({allocationId: row.allocationId, candidateId: row.candidateId, artifactHash: row.artifactHash, sourceWorkId: row.sourceWorkId, reviewContract: row.reviewContract || "media-review-v4"})).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))).digest("hex");
        const solverResultPath = `assets/history/_review/s15_deficiency_solver_result.${currentManifest.recoveryId}.${solverTupleDigest}.json`;
        const solverOrder = makeWorkOrder({root: this.root, episode: job.episode, stage: "S15", type: "SOLVE_S15_DEFICIENCY_NEW_ONLY", inputs: {batchHash: updatedFrontier.resultingBatchHash, recoveryId: currentManifest.recoveryId, recoveryToken: currentManifest.recoveryToken, purpose: "targeted-source-replenishment", frontierDigest: currentManifest.frontierDigest, frontierPath, frontierSha256: updatedFrontierSha, resultingCandidatesSha256: currentCandidatesSha, reviewOrderIds: nextReviewOrderIds.slice().sort(), materializationOrderIds: execution.materializationOrderIds || [], materializationFailures: execution.materializationFailures || [], solverResultPath, newOnly: true, broadReplayForbidden: true}, inputHashes: reviewInputHashes, dependencies: nextReviewOrderIds, allowedCapabilities: ["global-assignment-solver"], completionContract: {validation: "s15-deficiency-new-only-solver-v1", exactFrontierRequired: true, reviewedEdgesOnly: true, broadReplayForbidden: true}});
        ensureWorkOrders({root: this.root, episode: job.episode, jobId: job.jobId, recoveryToken: currentManifest.recoveryToken, orders: [...nextReviewOrders, solverOrder]});
        const next = {...currentManifest, execution: {...execution, newOnlyFrontierSha256: updatedFrontierSha, resultingCandidatesSha256: currentCandidatesSha, successorDispatchSummaryPath: summaryRelative, successorDispatchSummarySha256: updatedSummarySha, reviewOrderIds: nextReviewOrderIds.slice().sort(), solverOrderId: solverOrder.id, solverResultPath, newOnlyFrontierStatus: "review-pending", materializedRows: sealedIdentityRows, solverCheckpoint: {kind: "s15-deficiency-new-only-solver-handoff-v1", frontierPath, frontierSha256: updatedFrontierSha, resultingCandidatesSha256: currentCandidatesSha, successorDispatchSummaryPath: summaryRelative, successorDispatchSummarySha256: updatedSummarySha, reviewOrderIds: nextReviewOrderIds.slice().sort(), solverOrderId: solverOrder.id, solverResultPath, broadReplayForbidden: true, reviewedEdgesOnly: true, materializationFailures: execution.materializationFailures || [], materializedRows: sealedIdentityRows}}, workOrders: {...(currentManifest.workOrders || {}), ids: [...new Set([...(currentManifest.workOrders?.ids || []), ...nextReviewOrderIds, solverOrder.id])].sort()}};
        const persisted = persistManifest(next, {sourceDeficiencyNewOnlyFrontierSha256: updatedFrontierSha, sourceDeficiencyResultingCandidatesSha256: currentCandidatesSha, sourceDeficiencyNewOnlyStatus: "review-pending", sourceDeficiencyReviewIdentityRebound: true, sourceDeficiencyReviewIdentityReboundAt: this.timestamp()});
        return {changed: true, frontierSha256: updatedFrontierSha, successorDispatchSummarySha256: updatedSummarySha, reviewOrderIds: nextReviewOrderIds, solverOrderId: solverOrder.id, manifestSha256: persisted.written.manifestSha256};
      };
      const identityRefresh = refreshSuccessorReviewIdentitySeal();
      if (identityRefresh.invalid) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: identityRefresh.classification, workerCalls: 0, manifestPath};
      if (identityRefresh.changed) return {handled: true, status: "s15-source-deficiency-review-identity-rebound", workerCalls: 0, manifestPath, ...identityRefresh};
      const initialInputCheck = recheckExactInputs();
      if (!initialInputCheck.ok) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: initialInputCheck.classification, workerCalls: 0, manifestPath};
      // A review package can fail closed before adapter/provider execution when an older
      // supervisor emitted a unit with the semantic review contract where the adapter contract
      // was required.  The immutable failed order is history, not runnable work.  Rebind only
      // that exact unit once under the same sealed recovery/frontier; completed siblings remain
      // untouched and a retry-bearing order can never be retried again.
      const reboundPreEgressExactReview = () => {
        if (status !== "solver-pending") return {changed: false};
        const currentExecution = currentManifest.execution || {};
        const reviewIds = Array.isArray(currentExecution.reviewOrderIds) ? currentExecution.reviewOrderIds.slice() : [];
        const store = storeNow();
        const exactFailed = reviewIds
          .map(id => store.orders?.[id])
          .filter(order => order && order.stage === "S15" && order.type === "REVIEW_S15_DEFICIENCY_NEW_ONLY")
          .filter(order => order.status === WorkOrderState.FAILED)
          .filter(order => order.failure?.classification === "nonretryable" && order.failure?.message === "media:review:llm exit: exit 3")
          .filter(order => !order.result && order.inputs?.newOnly === true && !order.inputs?.singleBoundedRetry && !order.inputs?.retryOf && !order.inputs?.predecessorReviewOrderId)
          .filter(order => order.inputs?.recoveryId === currentManifest.recoveryId && order.inputs?.recoveryToken === currentManifest.recoveryToken && String(order.inputs?.frontierDigest || "").toLowerCase() === String(currentManifest.frontierDigest || "").toLowerCase())
          .sort((a, b) => a.id.localeCompare(b.id));
        if (!exactFailed.length) return {changed: false};
        const predecessor = exactFailed[0];
        const predecessorInputs = predecessor.inputs || {};
        const frontierRow = (frontier.rows || []).find(row => String(row?.allocationId || "") === String(predecessorInputs.allocationId || "") && String(row?.candidateId || "") === String(predecessorInputs.candidateId || "") && String(row?.sourceWorkId || "") === String(predecessorInputs.sourceWorkId || "") && String(row?.reviewContract || "media-review-v4") === String(predecessorInputs.reviewContract || "media-review-v4") && String(row?.artifactHash || "").toLowerCase() === String(predecessorInputs.artifactHash || "").toLowerCase());
        if (!frontierRow) return {changed: false, invalid: true, classification: "exact-review-retry-frontier-membership-mismatch"};
        const artifact = relativeInside(predecessorInputs.artifactPath);
        if (!artifact || !fs.existsSync(artifact.file) || sha(artifact.file).toLowerCase() !== String(predecessorInputs.artifactHash || "").toLowerCase()) return {changed: false, invalid: true, classification: "exact-review-retry-artifact-drift"};
        const priorRetry = Object.values(store.orders || {}).find(order => order.inputs?.retryOf === predecessor.id || order.inputs?.predecessorReviewOrderId === predecessor.id);
        if (priorRetry) return {changed: false, invalid: true, classification: "exact-review-retry-already-materialized"};
        const predecessorSolver = currentExecution.solverOrderId ? store.orders?.[currentExecution.solverOrderId] : null;
        if (!predecessorSolver || predecessorSolver.stage !== "S15" || predecessorSolver.type !== "SOLVE_S15_DEFICIENCY_NEW_ONLY" || predecessorSolver.inputs?.recoveryId !== currentManifest.recoveryId || predecessorSolver.inputs?.recoveryToken !== currentManifest.recoveryToken || predecessorSolver.inputs?.newOnly !== true) return {changed: false, invalid: true, classification: "exact-review-retry-solver-identity-mismatch"};
        // Prevent a second runnable solver from racing the manifest pointer while the replacement
        // order is being persisted.  The old row is terminal history and is never rewritten.
        if (predecessorSolver.status === WorkOrderState.READY) {
          claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: predecessorSolver.id, owner, recoveryToken: currentManifest.recoveryToken});
          failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: predecessorSolver.id, owner, recoveryToken: currentManifest.recoveryToken, classification: "exact-review-retry-rebound", message: "exact solver predecessor replaced after a pre-egress review guard failure"});
        } else if (![WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(predecessorSolver.status)) {
          return {changed: false, invalid: true, classification: "exact-review-retry-solver-not-quiescent"};
        }
        const retryInputs = {
          ...predecessorInputs,
          retryOf: predecessor.id,
          predecessorReviewOrderId: predecessor.id,
          retryAttempt: 1,
          singleBoundedRetry: true,
          retryReason: "pre-egress-exact-successor-membership-guard-repaired",
        };
        const retryContract = {
          ...(predecessor.completionContract || {}),
          retryOf: predecessor.id,
          predecessorReviewOrderId: predecessor.id,
          retryAttempt: 1,
          singleBoundedRetry: true,
        };
        const retryOrder = makeWorkOrder({root: this.root, episode: job.episode, stage: "S15", type: predecessor.type, inputs: retryInputs, inputHashes: predecessor.inputHashes || {}, dependencies: predecessor.dependencies || [], allowedCapabilities: predecessor.allowedCapabilities || ["multimodal-review"], completionContract: retryContract, attemptPolicy: {...(predecessor.attemptPolicy || {}), maxAttempts: 1}});
        const nextReviewOrderIds = reviewIds.map(id => id === predecessor.id ? retryOrder.id : id).sort();
        const retryDigest = crypto.createHash("sha256").update(JSON.stringify({recoveryId: currentManifest.recoveryId, predecessorReviewOrderId: predecessor.id, predecessorSolverOrderId: predecessorSolver.id, reviewOrderIds: nextReviewOrderIds})).digest("hex");
        const solverResultPath = `assets/history/_review/s15_deficiency_solver_result.${currentManifest.recoveryId}.${retryDigest}.json`;
        const solverInputs = {
          ...(predecessorSolver.inputs || {}),
          reviewOrderIds: nextReviewOrderIds,
          solverResultPath,
          predecessorSolverOrderId: predecessorSolver.id,
          retryOf: predecessorSolver.id,
          retryAttempt: 1,
          exactContinuation: true,
          singleBoundedContinuation: true,
        };
        const solverOrder = makeWorkOrder({root: this.root, episode: job.episode, stage: "S15", type: predecessorSolver.type, inputs: solverInputs, inputHashes: predecessorSolver.inputHashes || {}, dependencies: nextReviewOrderIds, allowedCapabilities: predecessorSolver.allowedCapabilities || ["global-assignment-solver"], completionContract: {...(predecessorSolver.completionContract || {}), predecessorSolverOrderId: predecessorSolver.id, retryOf: predecessorSolver.id, retryAttempt: 1, exactContinuation: true, singleBoundedContinuation: true}, attemptPolicy: {...(predecessorSolver.attemptPolicy || {}), maxAttempts: 1}});
        ensureWorkOrders({root: this.root, episode: job.episode, jobId: job.jobId, recoveryToken: currentManifest.recoveryToken, orders: [retryOrder, solverOrder]});
        const next = {
          ...currentManifest,
          execution: {
            ...currentExecution,
            newOnlyFrontierStatus: "review-pending",
            reviewOrderIds: nextReviewOrderIds,
            solverOrderId: solverOrder.id,
            solverResultPath,
            supersededReviewOrderIds: [...new Set([...(currentExecution.supersededReviewOrderIds || []), predecessor.id])].sort(),
            supersededSolverOrderIds: [...new Set([...(currentExecution.supersededSolverOrderIds || []), predecessorSolver.id])].sort(),
            solverCheckpoint: {
              ...(currentExecution.solverCheckpoint || {}),
              reviewOrderIds: nextReviewOrderIds,
              solverOrderId: solverOrder.id,
              solverResultPath,
              predecessorSolverOrderId: predecessorSolver.id,
              predecessorReviewOrderId: predecessor.id,
              retryAttempt: 1,
              singleBoundedContinuation: true,
            },
          },
          workOrders: {
            ...(currentManifest.workOrders || {}),
            ids: [...new Set([...(currentManifest.workOrders?.ids || []), retryOrder.id, solverOrder.id])].sort(),
          },
        };
        const persisted = persistManifest(next, {
          sourceDeficiencyNewOnlyStatus: "review-pending",
          sourceDeficiencyReviewRetry: {
            kind: "s15-exact-review-pre-egress-retry-v1",
            predecessorReviewOrderId: predecessor.id,
            retryReviewOrderId: retryOrder.id,
            predecessorSolverOrderId: predecessorSolver.id,
            retrySolverOrderId: solverOrder.id,
            recoveryId: currentManifest.recoveryId,
            recoveryToken: currentManifest.recoveryToken,
            frontierDigest: currentManifest.frontierDigest,
            providerCalls: 0,
            networkRequests: 0,
            externalSideEffect: false,
            recordedAt: this.timestamp(),
          },
        });
        return {changed: true, reviewOrderId: retryOrder.id, solverOrderId: solverOrder.id, predecessorReviewOrderId: predecessor.id, predecessorSolverOrderId: predecessorSolver.id, manifestSha256: persisted.written.manifestSha256};
      };
      const exactReviewRetry = reboundPreEgressExactReview();
      if (exactReviewRetry.invalid) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: exactReviewRetry.classification, workerCalls: 0, manifestPath};
      if (exactReviewRetry.changed) return {handled: true, status: "s15-source-deficiency-review-retry-created", workerCalls: 0, manifestPath, ...exactReviewRetry};
      // A completed exact successor is a durable idempotent handoff.  Do not
      // fall through to the legacy source/review paths on restart.
      if (status === "solver-complete") {
        const solverPath = String(execution.solverResultPath || "").replaceAll("\\", "/");
        const solverFile = relativeInside(solverPath);
        if (!solverFile || !fs.existsSync(solverFile.file) || sha(solverFile.file).toLowerCase() !== String(execution.solverResultSha256 || "").toLowerCase()) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: "solver-result-missing-or-drifted", workerCalls: 0, manifestPath};
        const solver = execution.solverOrderId ? storeNow().orders?.[execution.solverOrderId] : null;
        if (!solver || solver.status !== WorkOrderState.COMPLETED || solver.inputs?.recoveryId !== currentManifest.recoveryId || solver.inputs?.recoveryToken !== currentManifest.recoveryToken || solver.inputs?.newOnly !== true) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: "solver-completion-identity-mismatch", workerCalls: 0, manifestPath};
        return {handled: true, status: "s15-source-deficiency-solver-complete", workerCalls: 0, manifestPath, solverPath, solverOrderId: solver.id};
      }
      const materializationIds = Array.isArray(execution.materializationOrderIds) ? execution.materializationOrderIds : [];
      const sealedTupleDigest = row => crypto.createHash("sha256").update(JSON.stringify({recoveryId: currentManifest.recoveryId, allocationId: row?.allocationId, candidateId: row?.candidateId, artifactHash: row?.artifactHash || null, sourceWorkId: row?.sourceWorkId, reviewContract: row?.reviewContract || "media-review-v4"})).digest("hex");
      const materializedRows = new Map((execution.materializedRows || []).map(row => [materializedRowKey(row), row]));
      // Failed/blocked materialization is durable exact evidence, not a reason to stop
      // independent siblings.  Keep only the typed tuple projection here; raw work-order
      // status/history remains authoritative in the store and is never rewritten or replayed.
      const materializationFailures = new Map((Array.isArray(execution.materializationFailures) ? execution.materializationFailures : [])
        .filter(row => row && row.orderId)
        .map(row => [String(row.orderId), {
          orderId: String(row.orderId),
          allocationId: String(row.allocationId || ""),
          candidateId: String(row.candidateId || ""),
          sourceWorkId: String(row.sourceWorkId || ""),
          reviewContract: String(row.reviewContract || "media-review-v4"),
          classification: String(row.classification || "materialization-failed"),
        }]));
      const recordMaterializationFailure = (order, classification = null) => {
        const failure = order?.failure || {};
        materializationFailures.set(String(order.id), {
          orderId: String(order.id),
          allocationId: String(order.inputs?.allocationId || ""),
          candidateId: String(order.inputs?.candidateId || ""),
          sourceWorkId: String(order.inputs?.sourceWorkId || ""),
          reviewContract: String(order.inputs?.reviewContract || "media-review-v4"),
          classification: String(classification || failure.classification || "materialization-failed"),
        });
      };
      const exactSourceWorkOrderHashes = Object.fromEntries(exactOrders
        .filter(order => order.type === "ACQUIRE_SOURCE_CANDIDATES" && order.inputs?.sourceWorkId && /^[a-f0-9]{64}$/i.test(String(order.immutableHash || "")))
        .map(order => [String(order.inputs.sourceWorkId), String(order.immutableHash).toLowerCase()]));
      if (status === "materialization-pending") {
        const waitingOrderIds = new Set();
        let workerCalls = 0;
        for (const orderId of materializationIds) {
          const order = storeNow().orders?.[orderId];
          if (!order || order.inputs?.recoveryId !== currentManifest.recoveryId || order.inputs?.recoveryToken !== currentManifest.recoveryToken || order.inputs?.newOnly !== true) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: "new-only-materialization-order-foreign", workerCalls: 0, manifestPath};
          if (order.status === WorkOrderState.COMPLETED) {
            materializedRows.set(materializedRowKey(order.inputs), {allocationId: order.inputs.allocationId, candidateId: order.inputs.candidateId, sourceWorkId: order.inputs.sourceWorkId, queryHash: order.inputs.queryHash, reviewContract: order.inputs.reviewContract || "media-review-v4", artifactHash: order.result?.value?.artifactHash || order.inputs.artifactHash || null, artifactPath: order.result?.value?.artifactPath || order.inputs.artifactPath || null});
            continue;
          }
          // A terminal sibling is an exact failed allocation, not a dependency for the
          // remaining materialization rows.  Do not claim, requeue, or cache-read it.
          if ([WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(order.status)) {
            recordMaterializationFailure(order);
            continue;
          }
          if (order.status !== WorkOrderState.READY) {
            waitingOrderIds.add(String(order.id));
            continue;
          }
          const beforeMaterialization = recheckExactInputs();
          if (!beforeMaterialization.ok) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: beforeMaterialization.classification, workerCalls: 0, manifestPath, orderId};
          claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken});
          let candidate = findCandidate(order.inputs);
          let artifact = relativeInside(candidateArtifactPath(candidate));
          if (!artifact || !fs.existsSync(artifact.file)) {
            const currentFrontierSha = sha(frontierFile).toLowerCase();
            const currentManifestSha = sha(manifestFile).toLowerCase();
            const step = {id: `s15-deficiency-materialize-${String(order.inputs.candidateId).replace(/[^A-Za-z0-9._:-]/g, "-")}`, kind: "exact-source-deficiency-materialization", packageScript: "history:strips", args: ["--frontier", "--episode", job.episode, "--s15-exact-frontier", frontierPath, "--s15-exact-frontier-sha256", currentFrontierSha, "--s15-deficiency-manifest", manifestPath, "--s15-deficiency-manifest-sha256", currentManifestSha], env: {S15_EXACT_FRONTIER_PATH: frontierPath, S15_EXACT_FRONTIER_SHA256: currentFrontierSha, S15_EXACT_NEW_ONLY_FRONTIER: frontierPath, S15_EXACT_NEW_ONLY_FRONTIER_SHA256: currentFrontierSha, S15_EXACT_SOURCE_WORK_ID: String(order.inputs.sourceWorkId), S15_EXACT_ALLOCATION_ID: String(order.inputs.allocationId), S15_EXACT_CANDIDATE_ID: String(order.inputs.candidateId), S15_EXACT_RECOVERY_ID: String(currentManifest.recoveryId), S15_EXACT_REVIEW_CONTRACT: "media-review-v4", S15_EXACT_SOURCE_WORK_ORDER_HASHES: JSON.stringify(exactSourceWorkOrderHashes)}};
            const result = this.executor.runPackage({root: this.root, episode: job.episode, stage: {id: "S15"}, step, script: step.packageScript, args: step.args, env: step.env});
            const normalized = normalizeS15ExactPackageResult(result);
          if (!normalized.ok) {
            const preEgressLaunchFailure = result?.result?.status === null && result?.result?.error && Number(result?.result?.providerCalls || 0) === 0 && Number(result?.result?.networkRequests || 0) === 0;
            if (preEgressLaunchFailure) {
              const message = result?.error || normalized.error || "exact materialization package failed before launch";
              const fingerprint = crypto.createHash("sha256").update(JSON.stringify({orderId: order.id, classification: result?.classification || "engine-not-ready", launcherCode: result?.result?.error?.code || null, message})).digest("hex");
              try {
                requeuePreEgressSourceWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken, providerCalls: 0, networkRequests: 0, externalSideEffect: false, fingerprint, classification: "pre-egress-retryable", message});
                workerCalls += 1;
                waitingOrderIds.add(String(order.id));
                continue;
              } catch (retryError) {
                try { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken, classification: "pre-egress-circuit-open", message: `${message}; retry circuit: ${retryError.message}`}); } catch {}
                recordMaterializationFailure({...order, failure: {classification: "pre-egress-circuit-open"}});
                workerCalls += 1;
                continue;
              }
            }
            failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken, classification: result?.classification || "exact-materialization-result-invalid", message: normalized.error});
            recordMaterializationFailure({...order, failure: {classification: result?.classification || "exact-materialization-result-invalid"}});
            workerCalls += 1;
            continue;
          }
            candidate = findCandidate(order.inputs);
            artifact = relativeInside(candidateArtifactPath(candidate));
          }
          if (!artifact || !fs.existsSync(artifact.file) || !fs.statSync(artifact.file).isFile()) {
            failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken, classification: "materialization-missing-artifact", message: `exact candidate artifact is missing for ${order.inputs.candidateId}`});
            recordMaterializationFailure({...order, failure: {classification: "materialization-missing-artifact"}});
            continue;
          }
          const artifactHash = sha(artifact.file);
          const historicalArtifactHashes = new Set((frontier.historicalArtifactHashes || currentManifest.sourceAcquisition?.historicalArtifactHashes || []).map(value => String(value || "").toLowerCase()).filter(value => /^[a-f0-9]{64}$/.test(value)));
          // A metadata-only source row is not fresh evidence until its local bytes
          // are materialized.  Re-check the sealed global historical set at this
          // point because a provider can return bytes equal to an old artifact even
          // when the source response carried no hash.  Preserve the raw candidate
          // history, but never publish a provider-bound summary for this edge.
          if (historicalArtifactHashes.has(String(artifactHash).toLowerCase())) {
            failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken, classification: "historical-artifact-reuse", message: `materialized artifact hash is historically prohibited for ${order.inputs.candidateId}`});
            recordMaterializationFailure({...order, failure: {classification: "historical-artifact-reuse"}});
            continue;
          }
          if (order.inputs.artifactHash && String(order.inputs.artifactHash).toLowerCase() !== artifactHash.toLowerCase()) {
            failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken, classification: "artifact-hash-mismatch", message: `materialized artifact hash differs for ${order.inputs.candidateId}`});
            recordMaterializationFailure({...order, failure: {classification: "artifact-hash-mismatch"}});
            continue;
          }
          const currentCandidates = readJson(candidatesFile);
          const record = currentCandidates.items?.[order.inputs.allocationId];
          const target = (record?.candidates || []).find(value => String(value?.id || "") === String(order.inputs.candidateId));
          if (!target) {
            failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken, classification: "candidate-missing", message: `candidate ${order.inputs.candidateId} is absent from its exact allocation`});
            recordMaterializationFailure({...order, failure: {classification: "candidate-missing"}});
            continue;
          }
          target.artifactPath = artifact.relative; target.localPreview = artifact.relative; target.artifactHash = artifactHash;
          currentCandidates.batchHash = computeBatchHash(currentCandidates); atomicJson(candidatesFile, currentCandidates);
          expectedCandidatesSha = sha(candidatesFile).toLowerCase();
          materializedRows.set(materializedRowKey(order.inputs), {allocationId: order.inputs.allocationId, candidateId: order.inputs.candidateId, sourceWorkId: order.inputs.sourceWorkId, queryHash: order.inputs.queryHash, reviewContract: order.inputs.reviewContract || "media-review-v4", artifactHash, artifactPath: artifact.relative});
          completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken, result: {kind: "s15-deficiency-candidate-materialized", allocationId: order.inputs.allocationId, candidateId: order.inputs.candidateId, artifactHash, artifactPath: artifact.relative}, evidence: [artifact.relative, "assets/history/_review/candidates.json", frontierPath]});
          workerCalls += 1;
          // Checkpoint the candidate bytes and exact frontier together after each completed unit.
          // A process crash between units therefore resumes from the new candidates SHA without
          // replaying a completed materialization or treating the staged batch as drifted.
          const checkpointRows = frontier.rows.map(row => ({...row, ...(materializedRows.get(materializedRowKey(row)) || {})}));
          frontier = {...frontier, rows: checkpointRows, resultingCandidatesSha256: expectedCandidatesSha, resultingBatchHash: String(currentCandidates.batchHash || expectedCandidatesSha), materializedRows: checkpointRows, materializedCount: checkpointRows.filter(row => /^[a-f0-9]{64}$/i.test(String(row.artifactHash || "")) && row.artifactPath).length};
          frontier.candidateIds = [...new Set(checkpointRows.map(row => row.candidateId))].sort();
          frontier.sourceWorkIds = [...new Set(checkpointRows.map(row => row.sourceWorkId))].sort();
          atomicJson(frontierFile, frontier);
          const checkpointFrontierSha = sha(frontierFile);
          currentManifest = {...currentManifest, execution: {...currentManifest.execution, newOnlyFrontierStatus: "materialization-pending", newOnlyFrontierSha256: checkpointFrontierSha, resultingCandidatesSha256: expectedCandidatesSha, materializedRows: checkpointRows, materializationFailures: [...materializationFailures.values()].sort((a, b) => a.orderId.localeCompare(b.orderId))}};
          persistManifest(currentManifest, {sourceDeficiencyNewOnlyFrontierSha256: checkpointFrontierSha, sourceDeficiencyResultingCandidatesSha256: expectedCandidatesSha, sourceDeficiencyMaterializedRows: checkpointRows, sourceDeficiencyMaterializationFailures: [...materializationFailures.values()].sort((a, b) => a.orderId.localeCompare(b.orderId)), sourceDeficiencyNewOnlyStatus: "materialization-pending"});
        }
        const failureTuples = [...materializationFailures.values()].sort((a, b) => a.orderId.localeCompare(b.orderId));
        const materializationOrderById = new Map(materializationIds.map(orderId => [String(orderId), storeNow().orders?.[orderId]]));
        const updatedCandidatesSha = sha(candidatesFile);
        const updatedCandidates = readJson(candidatesFile);
        const updatedRowsWithoutIdentity = frontier.rows
          .map(row => ({...row, ...(materializedRows.get(materializedRowKey(row)) || {})}))
          .filter(row => /^[a-f0-9]{64}$/i.test(String(row.artifactHash || "")) && row.artifactPath && [...materializationOrderById.values()].some(order => order?.status === WorkOrderState.COMPLETED && materializedRowKey(order.inputs) === materializedRowKey(row)));
        const updatedRows = updatedRowsWithoutIdentity.map(row => {
          const requirement = updatedCandidates.items?.[row.allocationId] || {};
          const candidate = (requirement.candidates || []).find(value => String(value?.id || "") === String(row.candidateId || "")) || {};
          return {
            ...row,
            ...s15SuccessorReviewIdentity({
              episode: job.episode,
              batchHash: updatedCandidates.batchHash || updatedCandidatesSha,
              recoveryId: currentManifest.recoveryId,
              frontierDigest: currentManifest.frontierDigest,
              row,
              requirement,
              candidate,
            }),
          };
        });
        const unresolvedOrderIds = materializationIds.filter(orderId => {
          const order = materializationOrderById.get(String(orderId));
          return order && ![WorkOrderState.COMPLETED, WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(order.status);
        });
        if (unresolvedOrderIds.length) {
          return {handled: true, status: "s15-source-deficiency-materialization-pending", workerCalls, manifestPath, materializedCount: updatedRows.length, failedCount: failureTuples.length, waitingOrderIds: unresolvedOrderIds.slice().sort(), materializationFailures: failureTuples};
        }
        if (!updatedRows.length) {
          const exhaustedFrontier = {...frontier, rows: [], materializedRows: [], materializedCount: 0, materializationFailures: failureTuples, materializationStatus: "exhausted"};
          atomicJson(frontierFile, exhaustedFrontier);
          const exhaustedFrontierSha = sha(frontierFile).toLowerCase();
          currentManifest = {...currentManifest, execution: {...currentManifest.execution, newOnlyFrontierStatus: "materialization-exhausted", newOnlyFrontierSha256: exhaustedFrontierSha, materializedRows: [], materializationFailures: failureTuples, reviewOrderIds: [], solverOrderId: null, solverResultPath: null, successorDispatchSummaryPath: null, successorDispatchSummarySha256: null}};
          const persisted = persistManifest(currentManifest, {sourceDeficiencyNewOnlyFrontierSha256: exhaustedFrontierSha, sourceDeficiencyMaterializedRows: [], sourceDeficiencyMaterializationFailures: failureTuples, sourceDeficiencyNewOnlyStatus: "materialization-exhausted", sourceDeficiencyMaterializationExhausted: true});
          return {handled: true, status: "s15-source-deficiency-materialization-exhausted", workerCalls, providerCalls: 0, manifestPath, materializedCount: 0, failedCount: failureTuples.length, materializationFailures: failureTuples, manifestSha256: persisted.written.manifestSha256};
        }
        const parentSummaryPath = String(frontier.parentDispatchSummaryPath || currentManifest.parentDispatchSummaryPath || currentManifest.parent?.dispatchSummaryPath || "").replaceAll("\\", "/");
        const parentSummaryFile = parentSummaryPath ? path.resolve(this.root, parentSummaryPath) : null;
        const parentSummary = parentSummaryFile && fs.existsSync(parentSummaryFile) ? readJson(parentSummaryFile) : null;
        const parentSummaryIsCanonical = parentSummary && parentSummary.status === "read-only-plan"
          && parentSummary.episode === job.episode && parentSummary.stage === "S15"
          && (parentSummary.kind === "s15-exact-dispatch-summary-seal-v1" || parentSummary.kind === "s15-exact-dispatch-summary");
        if (!parentSummaryIsCanonical) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: "parent-dispatch-summary-missing", workerCalls: 0, manifestPath};
        const successorDispatchSummaryPath = `build/runtime/maintenance/s15_successor_dispatch_summary.${currentManifest.recoveryId}.json`;
        const successorDispatchSummaryFile = path.resolve(this.root, successorDispatchSummaryPath);
        const successorRouting = {};
        for (const row of updatedRows) {
          const capability = String(row.requestedCapability || (row.mediaType === "video" ? "temporal-video-review" : "image-semantic"));
          if (successorRouting[capability]) continue;
          const fallbackRoute = {selected: row.inferenceRoute, qualificationFingerprint: row.inferenceQualificationFingerprint, contract: row.inferenceAdapterContractVersion, omniRoute: {provider: row.inferenceProvider, model: row.inferenceModel, actualResolvedProvider: row.inferenceActualResolvedProvider || row.inferenceProvider, actualResolvedModel: row.inferenceActualResolvedModel || row.inferenceModel, route: row.inferenceRoute, qualificationFingerprint: row.inferenceQualificationFingerprint, actualQualificationFingerprint: row.inferenceActualQualificationFingerprint || row.inferenceQualificationFingerprint, providerProjectKeyBucket: row.inferenceProviderProjectKeyBucket || null, actualProviderProjectKeyBucket: row.inferenceActualProviderProjectKeyBucket || row.inferenceProviderProjectKeyBucket || null, adapterContractVersion: row.inferenceAdapterContractVersion}};
          successorRouting[capability] = s15EnrichQualifiedRoute(this.root, parentSummary.routing?.[capability] || fallbackRoute);
        }
        const successorDispatchSummary = {schemaVersion: 1, kind: "s15-successor-dispatch-summary-seal-v1", status: "read-only-plan", episode: job.episode, stage: "S15", recoveryId: currentManifest.recoveryId, recoveryToken: currentManifest.recoveryToken, frontierDigest: currentManifest.frontierDigest, parentDispatchSummaryPath: parentSummaryPath, parentDispatchSummarySha256: sha(parentSummaryFile), batchHash: String(updatedCandidates.batchHash || updatedCandidatesSha), candidateBatchPath: "assets/history/_review/candidates.json", candidateBatchSha256: updatedCandidatesSha, units: updatedRows.map(row => ({allocationIds: [row.allocationId], allocationId: row.allocationId, candidateId: row.candidateId, artifactHash: row.artifactHash, artifactPath: row.artifactPath, sourceWorkId: row.sourceWorkId, reviewContract: row.reviewContract, capability: row.capability, modality: row.modality, reviewAdmissibilityManifest: row.reviewAdmissibilityManifest, reviewAdmissibilityContractSha256: row.reviewAdmissibilityContractSha256, reviewExecutionManifest: row.reviewExecutionManifest, reviewExecutionContractSha256: row.reviewExecutionContractSha256, selectionProjectionManifest: row.selectionProjectionManifest, selectionProjectionSha256: row.selectionProjectionSha256})), routing: successorRouting, transmissionOpened: false, providerCalls: 0, adaptiveWidening: false, broadReplayForbidden: true};
        atomicJson(successorDispatchSummaryFile, successorDispatchSummary);
        const successorDispatchSummarySha256 = sha(successorDispatchSummaryFile);
        for (const row of updatedRows) { row.inferenceRouteSealPath = successorDispatchSummaryPath; row.inferenceRouteSealSha256 = successorDispatchSummarySha256; }
        const successfulMaterializationOrderIds = materializationIds.filter(orderId => {
          const order = storeNow().orders?.[orderId];
          return order?.status === WorkOrderState.COMPLETED && updatedRows.some(row => materializedRowKey(order.inputs) === materializedRowKey(row));
        }).sort();
        const updatedFrontier = {...frontier, rows: updatedRows, materializationFailures: failureTuples, materializationStatus: failureTuples.length ? "partial" : "complete", successorDispatchSummaryPath, successorDispatchSummarySha256, inferenceRouteSealPath: successorDispatchSummaryPath, inferenceRouteSealSha256: successorDispatchSummarySha256, resultingCandidatesSha256: updatedCandidatesSha, resultingBatchHash: String(updatedCandidates.batchHash || updatedCandidatesSha), materializedAt: this.timestamp(), imageCount: updatedRows.filter(row => row.mediaType !== "video").length, temporalCount: updatedRows.filter(row => row.mediaType === "video").length};
        updatedFrontier.candidateIds = [...new Set(updatedRows.map(row => row.candidateId))].sort(); updatedFrontier.sourceWorkIds = [...new Set(updatedRows.map(row => row.sourceWorkId))].sort(); atomicJson(frontierFile, updatedFrontier);
        const updatedFrontierSha = sha(frontierFile), candidatesSha = sha(candidatesFile), receiptPath = String(currentManifest.sourceAcquisition?.receiptPath || "").replaceAll("\\", "/"), receiptSha = String(currentManifest.sourceAcquisition?.receiptSha256 || "").toLowerCase();
        const reviewOrderIds = [], reviewOrders = [], reviewInputHashes = {["assets/history/_review/candidates.json"]: candidatesSha, [frontierPath]: updatedFrontierSha, [receiptPath]: receiptSha, [successorDispatchSummaryPath]: successorDispatchSummarySha256};
        for (const row of updatedRows) {
          const materializeOrderId = materializationIds.find(id => {
            const inputs = storeNow().orders?.[id]?.inputs;
            return inputs && materializedRowKey(inputs) === materializedRowKey(row);
          });
          const reviewIdentity = s15SuccessorReviewIdentity({episode: job.episode, batchHash: updatedFrontier.resultingBatchHash, recoveryId: currentManifest.recoveryId, frontierDigest: currentManifest.frontierDigest, row, requirement: updatedCandidates.items?.[row.allocationId] || {}, candidate: (updatedCandidates.items?.[row.allocationId]?.candidates || []).find(value => String(value?.id || "") === String(row.candidateId || "")) || {}});
          const reviewOrder = makeWorkOrder({root: this.root, episode: job.episode, stage: "S15", type: "REVIEW_S15_DEFICIENCY_NEW_ONLY", inputs: {batchHash: updatedFrontier.resultingBatchHash, recoveryId: currentManifest.recoveryId, recoveryToken: currentManifest.recoveryToken, purpose: "candidate-review", frontierDigest: currentManifest.frontierDigest, allocationId: row.allocationId, candidateId: row.candidateId, artifactHash: row.artifactHash, artifactPath: row.artifactPath, sourceWorkId: row.sourceWorkId, queryHash: row.queryHash, sourceProvider: row.sourceProvider || null, inferenceProvider: row.inferenceProvider || row.provider || null, inferenceModel: row.inferenceModel || null, inferenceRoute: row.inferenceRoute || null, inferenceActualResolvedProvider: row.inferenceActualResolvedProvider || row.inferenceProvider || row.provider || null, inferenceActualResolvedModel: row.inferenceActualResolvedModel || row.inferenceModel || null, inferenceQualificationFingerprint: row.inferenceQualificationFingerprint || null, inferenceProviderProjectKeyBucket: row.inferenceProviderProjectKeyBucket || null, inferenceAllowedProviderProjectKeyBuckets: row.inferenceAllowedProviderProjectKeyBuckets || null, inferenceAllowedProviderProjectKeyBucketsDigest: row.inferenceAllowedProviderProjectKeyBucketsDigest || null, inferenceRotationOwner: row.inferenceRotationOwner || null, inferenceActualQualificationFingerprint: row.inferenceActualQualificationFingerprint || row.inferenceQualificationFingerprint || null, inferenceActualProviderProjectKeyBucket: row.inferenceActualProviderProjectKeyBucket || row.inferenceProviderProjectKeyBucket || null, inferenceAdapterContractVersion: row.inferenceAdapterContractVersion || null, inferenceRouteSealPath: row.inferenceRouteSealPath || updatedFrontier.inferenceRouteSealPath || null, inferenceRouteSealSha256: row.inferenceRouteSealSha256 || updatedFrontier.inferenceRouteSealSha256 || null, provider: row.inferenceProvider || row.provider || null, reviewContract: row.reviewContract, mediaType: row.mediaType, newOnly: true, ...reviewIdentity}, inputHashes: reviewInputHashes, dependencies: [materializeOrderId], allowedCapabilities: [row.mediaType === "video" ? "temporal-video-review" : "multimodal-review"], completionContract: {validation: row.mediaType === "video" ? "gemini-live-action-window-v1" : "media-review-v4", exactFrontierRequired: true, sourceWorkId: row.sourceWorkId, artifactHash: row.artifactHash, inferenceProvider: row.inferenceProvider || row.provider || null, inferenceModel: row.inferenceModel || null, inferenceRoute: row.inferenceRoute || null, inferenceActualResolvedProvider: row.inferenceActualResolvedProvider || row.inferenceProvider || null, inferenceActualResolvedModel: row.inferenceActualResolvedModel || row.inferenceModel || null, qualificationFingerprint: row.inferenceQualificationFingerprint || null, providerProjectKeyBucket: row.inferenceProviderProjectKeyBucket || null, allowedProviderProjectKeyBuckets: row.inferenceAllowedProviderProjectKeyBuckets || null, allowedProviderProjectKeyBucketsDigest: row.inferenceAllowedProviderProjectKeyBucketsDigest || null, rotationOwner: row.inferenceRotationOwner || null, actualQualificationFingerprint: row.inferenceActualQualificationFingerprint || row.inferenceQualificationFingerprint || null, actualProviderProjectKeyBucket: row.inferenceActualProviderProjectKeyBucket || row.inferenceProviderProjectKeyBucket || null, reviewAdmissibilityContractSha256: reviewIdentity.reviewAdmissibilityContractSha256, reviewExecutionContractSha256: reviewIdentity.reviewExecutionContractSha256, selectionProjectionSha256: reviewIdentity.selectionProjectionSha256}});
          reviewOrders.push(reviewOrder); reviewOrderIds.push(reviewOrder.id);
        }
        const solverTupleDigest = crypto.createHash("sha256").update(JSON.stringify(updatedRows.map(row => ({allocationId: row.allocationId, candidateId: row.candidateId, artifactHash: row.artifactHash, sourceWorkId: row.sourceWorkId, reviewContract: row.reviewContract || "media-review-v4"})).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))).digest("hex");
        const solverResultPath = `assets/history/_review/s15_deficiency_solver_result.${currentManifest.recoveryId}.${solverTupleDigest}.json`;
        const solverOrder = makeWorkOrder({root: this.root, episode: job.episode, stage: "S15", type: "SOLVE_S15_DEFICIENCY_NEW_ONLY", inputs: {batchHash: updatedFrontier.resultingBatchHash, recoveryId: currentManifest.recoveryId, recoveryToken: currentManifest.recoveryToken, purpose: "targeted-source-replenishment", frontierDigest: currentManifest.frontierDigest, frontierPath, frontierSha256: updatedFrontierSha, resultingCandidatesSha256: candidatesSha, reviewOrderIds: reviewOrderIds.slice().sort(), materializationOrderIds: successfulMaterializationOrderIds, materializationFailures: failureTuples, solverResultPath, newOnly: true, broadReplayForbidden: true}, inputHashes: reviewInputHashes, dependencies: reviewOrderIds, allowedCapabilities: ["global-assignment-solver"], completionContract: {validation: "s15-deficiency-new-only-solver-v1", exactFrontierRequired: true, reviewedEdgesOnly: true, broadReplayForbidden: true}});
        ensureWorkOrders({root: this.root, episode: job.episode, jobId: job.jobId, recoveryToken: currentManifest.recoveryToken, orders: [...reviewOrders, solverOrder]});
        const next = {...currentManifest, execution: {...currentManifest.execution, newOnlyFrontierStatus: "review-pending", newOnlyFrontierSha256: updatedFrontierSha, successorDispatchSummaryPath, successorDispatchSummarySha256, reviewOrderIds: reviewOrderIds.slice().sort(), solverOrderId: solverOrder.id, solverResultPath, solverCheckpoint: {kind: "s15-deficiency-new-only-solver-handoff-v1", frontierPath, frontierSha256: updatedFrontierSha, resultingCandidatesSha256: candidatesSha, successorDispatchSummaryPath, successorDispatchSummarySha256, reviewOrderIds: reviewOrderIds.slice().sort(), solverOrderId: solverOrder.id, solverResultPath, broadReplayForbidden: true, reviewedEdgesOnly: true, materializationFailures: failureTuples, materializedRows: updatedRows}, materializedRows: updatedRows, materializationFailures: failureTuples}, workOrders: {...(currentManifest.workOrders || {}), ids: [...new Set([...(currentManifest.workOrders?.ids || []), ...reviewOrderIds, solverOrder.id])].sort()}};
        const persisted = persistManifest(next, {sourceDeficiencyNewOnlyFrontierSha256: updatedFrontierSha, sourceDeficiencyMaterializedRows: updatedRows, sourceDeficiencyNewOnlyStatus: "review-pending"});
        return {handled: true, status: "s15-source-deficiency-materialized", workerCalls: 1, manifestPath, frontierPath, reviewOrderIds, solverOrderId: solverOrder.id, manifestSha256: persisted.written.manifestSha256};
      }
      const reviewIds = Array.isArray(execution.reviewOrderIds) ? execution.reviewOrderIds : [];
      if (status === "review-pending") {
        const beforeReview = recheckExactInputs();
        if (!beforeReview.ok) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: beforeReview.classification, workerCalls: 0, manifestPath};
        for (const orderId of reviewIds) {
          const order = storeNow().orders?.[orderId];
          if (!order || order.inputs?.recoveryId !== currentManifest.recoveryId || order.inputs?.recoveryToken !== currentManifest.recoveryToken || order.inputs?.newOnly !== true) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: "new-only-review-order-foreign", workerCalls: 0, manifestPath};
          if (order.status === WorkOrderState.COMPLETED) continue;
          // A terminal exact-review row is durable evidence for one missing edge, not permission
          // to stall independent siblings. The reviewed-edges-only solver can consume all
          // completed verdicts and leave this exact edge in its typed residual for the next bounded
          // source/review decision.
          if ([WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(order.status)) continue;
          if (order.status !== WorkOrderState.READY) return {handled: true, status: "s15-source-deficiency-review-pending", workerCalls: 0, manifestPath, orderId, orderStatus: order.status};
          const beforeProvider = recheckExactInputs();
          if (!beforeProvider.ok) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: beforeProvider.classification, workerCalls: 0, manifestPath, orderId};
          const artifact = relativeInside(order.inputs.artifactPath);
          if (!artifact || !fs.existsSync(artifact.file) || sha(artifact.file).toLowerCase() !== String(order.inputs.artifactHash).toLowerCase()) return {handled: true, status: "s15-source-deficiency-review-blocked", classification: "artifact-hash-mismatch", workerCalls: 0, manifestPath, orderId};
          const sourceProvider = String(order.inputs.sourceProvider || "").trim().toLowerCase();
          const provider = String(order.inputs.inferenceProvider || "").trim().toLowerCase();
          const model = String(order.inputs.inferenceModel || "").trim();
          const route = String(order.inputs.inferenceRoute || "").trim();
          const fingerprint = String(order.inputs.inferenceQualificationFingerprint || "").trim();
          if (!sourceProvider || !provider || !model || !route || !fingerprint || provider === sourceProvider) return {handled: true, status: "s15-source-deficiency-review-route-mismatch", classification: "inference-provider-mismatch", workerCalls: 0, manifestPath, orderId, sourceProvider, inferenceProvider: provider, inferenceModel: model, inferenceRoute: route};
          if (!mediaReviewTransmissionAuthority(this.root, {episode: job.episode, purpose: "candidate-review", provider})) return {handled: true, status: "deferred-source-deficiency-review-transmission-closed", classification: "review-transmission-closed", workerCalls: 0, manifestPath, orderId, provider};
          claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken});
          const reviewTupleDigest = sealedTupleDigest(order.inputs);
          const verdictPath = `assets/history/_review/s15_deficiency_verdict.${currentManifest.recoveryId}.${reviewTupleDigest}.json`;
          const step = {id: `s15-deficiency-review-${reviewTupleDigest.slice(0, 16)}`, kind: "exact-source-deficiency-review", packageScript: "media:review:llm", args: ["--frontier", "--episode", job.episode, "--s15-exact-frontier", frontierPath, "--s15-exact-frontier-sha256", String(execution.newOnlyFrontierSha256 || ""), "--s15-exact-verdict", verdictPath], env: {S15_EXACT_FRONTIER_PATH: frontierPath, S15_EXACT_FRONTIER_SHA256: String(execution.newOnlyFrontierSha256 || "").toLowerCase(), S15_EXACT_NEW_ONLY_FRONTIER: frontierPath, S15_EXACT_NEW_ONLY_FRONTIER_SHA256: String(execution.newOnlyFrontierSha256 || "").toLowerCase(), S15_EXACT_SOURCE_WORK_ID: String(order.inputs.sourceWorkId), S15_EXACT_ALLOCATION_ID: String(order.inputs.allocationId), S15_EXACT_CANDIDATE_ID: String(order.inputs.candidateId), S15_EXACT_RECOVERY_ID: String(currentManifest.recoveryId), S15_EXACT_RECOVERY_TOKEN: String(currentManifest.recoveryToken), S15_EXACT_FRONTIER_DIGEST: String(currentManifest.frontierDigest), S15_EXACT_REVIEW_CONTRACT: String(order.inputs.reviewContract || "media-review-v4"), S15_EXACT_VERDICT_PATH: verdictPath, S15_EXACT_INFERENCE_PROVIDER: provider, S15_EXACT_INFERENCE_MODEL: model, S15_EXACT_INFERENCE_ROUTE: route, S15_EXACT_INFERENCE_ACTUAL_RESOLVED_PROVIDER: String(order.inputs.inferenceActualResolvedProvider || provider), S15_EXACT_INFERENCE_ACTUAL_RESOLVED_MODEL: String(order.inputs.inferenceActualResolvedModel || model), S15_EXACT_INFERENCE_QUALIFICATION_FINGERPRINT: fingerprint, S15_EXACT_INFERENCE_PROVIDER_PROJECT_KEY_BUCKET: String(order.inputs.inferenceProviderProjectKeyBucket || ""), S15_EXACT_INFERENCE_ACTUAL_QUALIFICATION_FINGERPRINT: String(order.inputs.inferenceActualQualificationFingerprint || fingerprint), S15_EXACT_INFERENCE_ACTUAL_PROVIDER_PROJECT_KEY_BUCKET: String(order.inputs.inferenceActualProviderProjectKeyBucket || order.inputs.inferenceProviderProjectKeyBucket || ""), S15_EXACT_DISPATCH_SUMMARY_PATH: String(execution.successorDispatchSummaryPath || frontier.inferenceRouteSealPath || ""), S15_EXACT_DISPATCH_SUMMARY_SHA256: String(execution.successorDispatchSummarySha256 || frontier.inferenceRouteSealSha256 || "").toLowerCase()}};
          const result = this.executor.runPackage({root: this.root, episode: job.episode, stage: {id: "S15"}, step, script: step.packageScript, args: step.args, env: step.env});
          if (!result?.ok) {
            const providerDeferred = result?.status === 75 || result?.exitCode === 75 || result?.providerDeferred === true || result?.classification === "provider-retryable" || result?.result?.status === 75;
            if (providerDeferred) {
              const nextEligibleAt = nextProviderEligibleAt(this.root, {explicitAt: result?.nextEligibleAt, provider, nowMs: this.now(), providerlessAttempt: 1});
              deferWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken, nextEligibleAt, reason: result?.error || result?.reason || "exact provider transport deferred"});
              return {handled: true, status: "deferred-source-deficiency-review", workerCalls: 1, manifestPath, orderId: order.id, provider, nextEligibleAt};
            }
            failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken, classification: result?.classification || "exact-review-failed", message: result?.error || "exact new-only review failed"}); return {handled: true, status: "s15-source-deficiency-review-failed", workerCalls: 1, manifestPath, error: result?.error || "exact new-only review failed"};
          }
          const normalized = normalizeS15ExactPackageResult(result);
          if (!normalized.ok) { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken, classification: "exact-review-result-invalid", message: normalized.error}); return {handled: true, status: "s15-source-deficiency-review-failed", workerCalls: 1, manifestPath, error: normalized.error}; }
          const packageValue = normalized.value;
          const returnedVerdictPath = packageValue?.verdictPath || step.env.S15_EXACT_VERDICT_PATH;
          const verdict = packageValue?.reviewVerdict || (returnedVerdictPath && fs.existsSync(path.resolve(this.root, returnedVerdictPath)) ? readJson(path.resolve(this.root, returnedVerdictPath)) : null);
          const expectedActualProvider = String(order.inputs.inferenceActualResolvedProvider || provider).trim().toLowerCase();
          const expectedActualModel = String(order.inputs.inferenceActualResolvedModel || order.inputs.inferenceModel || "").trim();
           const expectedActualFingerprint = String(order.inputs.inferenceActualQualificationFingerprint || fingerprint).trim();
           const expectedActualBucket = String(order.inputs.inferenceActualProviderProjectKeyBucket || order.inputs.inferenceProviderProjectKeyBucket || "").trim();
           const expectedAllowedBuckets = s15BucketSet(order.inputs.inferenceAllowedProviderProjectKeyBuckets || []);
           const rotatingBucketRoute = String(order.inputs.inferenceRotationOwner || "").trim() === "direct-gemini-adapter";
           const verdictActualProvider = String(verdict?.actualResolvedProvider || "").trim().toLowerCase();
           const verdictActualModel = String(verdict?.actualResolvedModel || "").trim();
           const verdictActualFingerprint = String(verdict?.actualQualificationFingerprint || verdict?.qualificationFingerprint || "").trim();
           const verdictActualBucket = String(verdict?.actualProviderProjectKeyBucket || verdict?.providerProjectKeyBucket || "").trim();
           const bucketMatches = rotatingBucketRoute
             ? expectedAllowedBuckets.length > 0 && expectedAllowedBuckets.includes(verdictActualBucket)
             : (!expectedActualBucket || verdictActualBucket === expectedActualBucket);
           if (!verdict || verdict.admissible !== true || verdict.candidateId !== order.inputs.candidateId || verdict.allocationId !== order.inputs.allocationId || String(verdict.sourceWorkId || "") !== String(order.inputs.sourceWorkId || "") || String(verdict.artifactHash || "").toLowerCase() !== String(order.inputs.artifactHash).toLowerCase() || String(verdict.provider || "").toLowerCase() !== provider || String(verdict.model || "") !== String(order.inputs.inferenceModel || "") || String(verdict.reviewContract || "") !== String(order.inputs.reviewContract || "") || String(verdict.recoveryId || currentManifest.recoveryId) !== currentManifest.recoveryId || !verdictActualProvider || verdictActualProvider !== expectedActualProvider || !verdictActualModel || verdictActualModel !== expectedActualModel || !expectedActualFingerprint || verdictActualFingerprint !== expectedActualFingerprint || !verdictActualBucket || !bucketMatches) { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken, classification: "inadmissible-review-verdict", message: "new-only review did not return an admissible hash-bound/provider-bound verdict"}); return {handled: true, status: "s15-source-deficiency-review-failed", workerCalls: 1, manifestPath, error: "inadmissible, provider-mismatched, or missing hash-bound review verdict"}; }
          const persistedVerdictPath = String(returnedVerdictPath || verdictPath).replaceAll("\\", "/");
          const verdictFile = path.resolve(this.root, persistedVerdictPath); if (!fs.existsSync(verdictFile)) atomicJson(verdictFile, {...verdict, schemaVersion: 1, kind: "s15-deficiency-review-verdict-v1", recoveryId: currentManifest.recoveryId, recoveryToken: currentManifest.recoveryToken, frontierDigest: currentManifest.frontierDigest, reviewContract: order.inputs.reviewContract, sourceWorkId: order.inputs.sourceWorkId});
          completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, recoveryToken: currentManifest.recoveryToken, result: {kind: "s15-deficiency-review-admitted", candidateId: order.inputs.candidateId, allocationId: order.inputs.allocationId, artifactHash: order.inputs.artifactHash, verdictPath: persistedVerdictPath}, evidence: [persistedVerdictPath, order.inputs.artifactPath, frontierPath]});
        }
        const next = {...currentManifest, execution: {...execution, newOnlyFrontierStatus: "solver-pending", reviewedRows: reviewIds.map(orderId => storeNow().orders?.[orderId]?.result?.value || null).filter(Boolean)}};
        const persisted = persistManifest(next, {sourceDeficiencyNewOnlyStatus: "solver-pending"});
        return {handled: true, status: "s15-source-deficiency-reviewed", workerCalls: 1, manifestPath, solverOrderId: execution.solverOrderId, manifestSha256: persisted.written.manifestSha256};
      }
      if (status === "solver-pending") {
        // Failed sibling reviews remain immutable residuals. Reconcile before reading the
        // solver so a stale dependency-blocked projection can reopen only the matching exact
        // reviewed-edges-only solver, without replaying any review unit.
        reconcileWorkOrders({root: this.root, episode: job.episode, jobId: job.jobId, recoveryToken: currentManifest.recoveryToken});
        let solver = storeNow().orders?.[execution.solverOrderId];
        if (!solver || solver.inputs?.recoveryId !== currentManifest.recoveryId || solver.inputs?.recoveryToken !== currentManifest.recoveryToken || solver.inputs?.newOnly !== true) return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: "new-only-solver-order-foreign", workerCalls: 0, manifestPath};
        if (solver.status !== WorkOrderState.READY) {
          if (![WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(solver.status)) return {handled: true, status: "s15-source-deficiency-solver-pending", workerCalls: 0, manifestPath, orderStatus: solver.status};
          const currentStore = storeNow();
          const continuationId = String(execution.solverContinuationOrderId || "");
          const pointer = continuationId ? currentStore.orders?.[continuationId] : null;
          // A prior supervisor revision could persist solverOrderId and
          // solverContinuationOrderId as the same failed row.  That pointer is
          // stale, not a continuation of itself.  Only an explicitly foreign
          // pointer is fatal; a same-recovery stale pointer is ignored and
          // repaired from the failed solver's immutable identity below.
          if (pointer && pointer.id !== solver.id && (pointer.inputs?.recoveryId !== currentManifest.recoveryId || pointer.inputs?.recoveryToken !== currentManifest.recoveryToken))
            return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: "solver-continuation-identity-mismatch", workerCalls: 0, manifestPath};
          const continuationIdentityMatches = order => order && order.id !== solver.id
            && order.stage === "S15"
            && order.type === solver.type
            && order.inputs?.newOnly === true
            && order.inputs?.recoveryId === currentManifest.recoveryId
            && order.inputs?.recoveryToken === currentManifest.recoveryToken
            && order.inputs?.batchHash === solver.inputs?.batchHash
            && order.inputs?.frontierDigest === currentManifest.frontierDigest
            && order.inputs?.predecessorSolverOrderId === solver.id;
          const matchingContinuations = Object.values(currentStore.orders || {}).filter(continuationIdentityMatches);
          if (matchingContinuations.length > 1)
            return {handled: true, status: "s15-source-deficiency-handoff-invalid", classification: "solver-continuation-identity-ambiguous", workerCalls: 0, manifestPath};
          let continuation = matchingContinuations[0] || null;
          if (continuation) {
            // A valid continuation may be recovered even when the manifest
            // pointer is stale/missing, but never revive a different recovery
            // or a continuation with a different predecessor.
            const nextExecution = {...execution, solverOrderId: continuation.id, solverContinuationOrderId: continuation.id, solverPredecessorOrderId: solver.id, solverContinuationCreatedAt: execution.solverContinuationCreatedAt || this.timestamp()};
            if (execution.solverOrderId !== continuation.id || execution.solverContinuationOrderId !== continuation.id || execution.solverPredecessorOrderId !== solver.id) {
              currentManifest = {...currentManifest, execution: nextExecution, workOrders: {...(currentManifest.workOrders || {}), ids: [...new Set([...(currentManifest.workOrders?.ids || []), continuation.id])].sort()}};
              execution = nextExecution;
              persistManifest(currentManifest, {sourceDeficiencySolverContinuation: {predecessorSolverOrderId: solver.id, solverContinuationOrderId: continuation.id}});
            }
            solver = continuation;
          } else {
            continuation = makeWorkOrder({root: this.root, episode: job.episode, stage: "S15", type: solver.type, inputs: {...solver.inputs, predecessorSolverOrderId: solver.id, exactContinuation: true}, inputHashes: solver.inputHashes || {}, dependencies: solver.dependencies || [], allowedCapabilities: solver.allowedCapabilities || ["global-assignment-solver"], completionContract: solver.completionContract || {validation: "s15-deficiency-new-only-solver-v1", exactFrontierRequired: true, reviewedEdgesOnly: true, broadReplayForbidden: true}});
            ensureWorkOrders({root: this.root, episode: job.episode, jobId: job.jobId, recoveryToken: currentManifest.recoveryToken, orders: [continuation]});
            const nextExecution = {...execution, solverOrderId: continuation.id, solverContinuationOrderId: continuation.id, solverPredecessorOrderId: solver.id, solverContinuationCreatedAt: this.timestamp()};
            currentManifest = {...currentManifest, execution: nextExecution, workOrders: {...(currentManifest.workOrders || {}), ids: [...new Set([...(currentManifest.workOrders?.ids || []), continuation.id])].sort()}};
            execution = nextExecution;
            persistManifest(currentManifest, {sourceDeficiencySolverContinuation: {predecessorSolverOrderId: solver.id, solverContinuationOrderId: continuation.id}});
            solver = loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId}).orders?.[continuation.id] || continuation;
          }
          if (solver.status !== WorkOrderState.READY) return {handled: true, status: "s15-source-deficiency-solver-pending", workerCalls: 0, manifestPath, orderStatus: solver.status, solverOrderId: solver.id, predecessorSolverOrderId: execution.solverPredecessorOrderId || null};
        }
        claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: solver.id, owner, recoveryToken: currentManifest.recoveryToken});
        const solverPath = String(execution.solverResultPath || solver.inputs?.solverResultPath || `assets/history/_review/s15_deficiency_solver_result.${currentManifest.recoveryId}.${String(currentManifest.frontierDigest).slice(0, 64)}.json`).replaceAll("\\", "/");
        const parentSelectionsPath = String(currentManifest.current?.selectionsPath || currentManifest.sourceDeficiency?.selectionPath || "assets/history/_review/selections.json").replaceAll("\\", "/");
        const parentSelectionsFile = path.resolve(this.root, parentSelectionsPath);
        let currentParentAssignmentSha256 = "";
        try { currentParentAssignmentSha256 = s15ExactParentAssignmentSha256(readJson(parentSelectionsFile)); } catch { /* package fails closed below */ }
        const manifestParentAssignmentSha256 = String(currentManifest.current?.parentAssignmentSha256 || "").toLowerCase();
        const reconstructionRequired = !/^[a-f0-9]{64}$/.test(manifestParentAssignmentSha256) || currentParentAssignmentSha256 !== manifestParentAssignmentSha256;
        const reconstructionReceiptPath = `assets/history/_review/s15_exact_parent_reconstruction.${currentManifest.recoveryId}.json`;
        const step = {id: "s15-deficiency-new-only-solver", kind: reconstructionRequired ? "exact-parent-reconciliation-solver" : "exact-global-assignment-solver", packageScript: "media:review:llm", args: ["--frontier", "--episode", job.episode, "--s15-exact-frontier", frontierPath, "--s15-exact-frontier-sha256", String(execution.newOnlyFrontierSha256 || ""), "--s15-exact-solver-result", solverPath], env: {S15_EXACT_FRONTIER_PATH: frontierPath, S15_EXACT_FRONTIER_SHA256: String(execution.newOnlyFrontierSha256 || "").toLowerCase(), S15_EXACT_NEW_ONLY_FRONTIER: frontierPath, S15_EXACT_NEW_ONLY_FRONTIER_SHA256: String(execution.newOnlyFrontierSha256 || "").toLowerCase(), S15_EXACT_SOLVER_ORDER_ID: solver.id, S15_EXACT_RECOVERY_ID: String(currentManifest.recoveryId), S15_EXACT_RECOVERY_TOKEN: String(currentManifest.recoveryToken), S15_EXACT_FRONTIER_DIGEST: String(currentManifest.frontierDigest), S15_EXACT_SOLVER_RESULT_PATH: solverPath, S15_EXACT_PARENT_SELECTIONS_PATH: parentSelectionsPath, S15_EXACT_PARENT_SELECTIONS_SHA256: String(currentManifest.current?.selectionsSha256 || "").toLowerCase(), S15_EXACT_PARENT_ASSIGNMENT_SHA256: reconstructionRequired ? "" : manifestParentAssignmentSha256, S15_EXACT_PARENT_RECONCILIATION: reconstructionRequired ? "1" : "0", S15_EXACT_RECONSTRUCTION_RECEIPT_PATH: reconstructionReceiptPath, S15_EXACT_DISPATCH_SUMMARY_PATH: String(execution.successorDispatchSummaryPath || frontier.inferenceRouteSealPath || ""), S15_EXACT_DISPATCH_SUMMARY_SHA256: String(execution.successorDispatchSummarySha256 || frontier.inferenceRouteSealSha256 || "").toLowerCase()}};
        const result = this.executor.runPackage({root: this.root, episode: job.episode, stage: {id: "S15"}, step, script: step.packageScript, args: step.args, env: step.env});
        if (!result?.ok) { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: solver.id, owner, recoveryToken: currentManifest.recoveryToken, classification: result?.classification || "exact-solver-failed", message: result?.error || "exact new-only solver failed"}); return {handled: true, status: "s15-source-deficiency-solver-failed", workerCalls: 1, manifestPath, error: result?.error || "exact new-only solver failed"}; }
        const normalized = normalizeS15ExactPackageResult(result);
        if (!normalized.ok) { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: solver.id, owner, recoveryToken: currentManifest.recoveryToken, classification: "exact-solver-result-invalid", message: normalized.error}); return {handled: true, status: "s15-source-deficiency-solver-failed", workerCalls: 1, manifestPath, error: normalized.error}; }
        const packageValue = normalized.value;
        const returnedSolverPath = packageValue?.solverResultPath || step.env.S15_EXACT_SOLVER_RESULT_PATH;
        const solverResult = packageValue?.solverResult || (returnedSolverPath && fs.existsSync(path.resolve(this.root, returnedSolverPath)) ? readJson(path.resolve(this.root, returnedSolverPath)) : null);
        if (!solverResult || solverResult.admittedEdgeCount < 1 || solverResult.reviewedEdgesOnly !== true || solverResult.recoveryId !== currentManifest.recoveryId || solverResult.recoveryToken !== currentManifest.recoveryToken || solverResult.frontierDigest !== currentManifest.frontierDigest || (solverResult.frontierDigest && String(solverResult.frontierDigest).toLowerCase() !== String(frontier.frontierDigest).toLowerCase())) { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: solver.id, owner, recoveryToken: currentManifest.recoveryToken, classification: "solver-result-invalid", message: "new-only solver did not publish an identity-bound residual result"}); return {handled: true, status: "s15-source-deficiency-solver-failed", workerCalls: 1, manifestPath, error: "invalid new-only solver result"}; }
        if (solverResult.reconstructed === true) {
          const receiptPath = relativeInside(solverResult.reconstructionReceiptPath);
          const receiptSha = String(solverResult.reconstructionReceiptSha256 || "").toLowerCase();
          let receipt = null;
          try { receipt = receiptPath && fs.existsSync(receiptPath.file) ? readJson(receiptPath.file) : null; } catch { receipt = null; }
          if (!receiptPath || !receipt || !/^[a-f0-9]{64}$/.test(receiptSha) || sha(receiptPath.file).toLowerCase() !== receiptSha || receipt.kind !== "s15-exact-parent-reconstruction-v1" || receipt.episode !== job.episode || receipt.stage !== "S15" || receipt.batchHash !== String(readJson(candidatesFile)?.batchHash || "") || receipt.recoveryId !== currentManifest.recoveryId || receipt.recoveryToken !== currentManifest.recoveryToken || receipt.frontierDigest !== currentManifest.frontierDigest || receipt.providerCalls !== 0 || receipt.networkRequests !== 0 || receipt.transmissionOpened !== false || solverResult.providerCalls !== 0 || solverResult.networkRequests !== 0 || solverResult.transmissionOpened !== false) {
            failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: solver.id, owner, recoveryToken: currentManifest.recoveryToken, classification: "reconstruction-receipt-invalid", message: "provider-free parent reconstruction receipt is missing, foreign, drifted, or reports egress"});
            return {handled: true, status: "s15-source-deficiency-solver-failed", workerCalls: 1, manifestPath, error: "invalid parent reconstruction receipt"};
          }
        }
        const persistedSolverPath = String(returnedSolverPath || `assets/history/_review/s15_deficiency_solver_result.${currentManifest.recoveryId}.json`).replaceAll("\\", "/"); const solverFile = path.resolve(this.root, persistedSolverPath); if (!fs.existsSync(solverFile)) atomicJson(solverFile, solverResult);
        completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: solver.id, owner, recoveryToken: currentManifest.recoveryToken, result: {kind: "s15-deficiency-solver-progressed", admittedEdgeCount: solverResult.admittedEdgeCount, residualBefore: solverResult.residualBefore || null, residualAfter: solverResult.residualAfter || null, solverPath: persistedSolverPath}, evidence: [persistedSolverPath, frontierPath]});
        const next = {...currentManifest, execution: {...execution, newOnlyFrontierStatus: "solver-complete", solverResultPath: persistedSolverPath, solverResultSha256: sha(solverFile), solverResult}};
        const persisted = persistManifest(next, {sourceDeficiencyNewOnlyStatus: "solver-complete", sourceDeficiencySolverResultPath: persistedSolverPath, sourceDeficiencySolverResultSha256: sha(solverFile)});
        return {handled: true, status: "s15-source-deficiency-solver-progressed", workerCalls: 1, manifestPath, solverPath: persistedSolverPath, manifestSha256: persisted.written.manifestSha256};
      }
      return null;
    };
    try {
      const reconcile = control("RECONCILE_S15_DEFICIENCY_SUCCESSOR");
      if (reconcile) { runControl(reconcile, {kind: "s15-source-deficiency-reconcile", residualNames: manifest.sourceDeficiency?.zeroEligibleAllocationIds || [], allocationAllowSet: manifest.allowedAllocationIds || []}); return {handled: true, status: "s15-source-deficiency-reconciled", workerCalls: 0, manifestPath}; }
      const sealOrder = control("SEAL_S15_DEFICIENCY_SOURCE_QUERIES");
      if (sealOrder && manifest.status === "prepared") {
        const sourceSeal = sealS15DeficiencySourceQueries({root: this.root, preparation: manifest, manifestPath, expectedManifestSha256: actualManifestSha});
        const next = {...manifest, status: "source-sealed", sourceSeal, sourceActivation: {...(manifest.sourceActivation || {}), status: "pending", transmissionOpened: false, providerCalls: 0}};
        persistManifest(next, {sourceDeficiencySourceSeal: true});
        runControl(sealOrder, {kind: "s15-source-query-seal", sourceOrderDigest: sourceSeal.sourceOrderDigest});
        return {handled: true, status: "s15-source-deficiency-source-sealed", workerCalls: 0, manifestPath};
      }
      const proveOrder = control("PROVE_S15_DEFICIENCY_SOURCE_QUERIES");
      if (proveOrder && manifest.status === "source-sealed") {
        const sourceProof = proveS15DeficiencySourceQueries({preparation: manifest, sourceSeal: manifest.sourceSeal});
        const next = {...manifest, sourceProof, sourceActivation: {...(manifest.sourceActivation || {}), status: "pending", transmissionOpened: false, providerCalls: 0}};
        persistManifest(next, {sourceDeficiencySourceProof: true});
        runControl(proveOrder, {kind: "s15-source-query-proof", sourceOrderDigest: sourceProof.sourceOrderDigest});
        return {handled: true, status: "s15-source-deficiency-source-proven", workerCalls: 0, manifestPath};
      }
      const activateOrder = control("ACTIVATE_S15_DEFICIENCY_SOURCE_QUERIES");
      if (activateOrder && manifest.status === "source-sealed") {
        const sourceProof = manifest.sourceProof || proveS15DeficiencySourceQueries({preparation: manifest, sourceSeal: manifest.sourceSeal});
        const activated = activateS15DeficiencySourceQueries({preparation: manifest, sourceSeal: manifest.sourceSeal, sourceProof, manifestPath, recoveryId: manifest.recoveryId, frontierDigest: manifest.frontierDigest, tokenFactory: () => manifest.recoveryToken});
        const next = {...activated, recoveryId: manifest.recoveryId, recoveryToken: manifest.recoveryToken, frontierDigest: manifest.frontierDigest, sourceActivation: {...activated.sourceActivation, recoveryId: manifest.recoveryId, recoveryToken: manifest.recoveryToken, frontierDigest: manifest.frontierDigest, transmissionOpened: false, providerCalls: 0}};
        persistManifest(next, {sourceDeficiencySourceActivated: true});
        runControl(activateOrder, {kind: "s15-source-query-activation", recoveryId: next.recoveryId, recoveryToken: next.recoveryToken, frontierDigest: next.frontierDigest});
        return {handled: true, status: "s15-source-deficiency-source-activated", workerCalls: 0, manifestPath};
      }
      const handoff = executeNewOnlyHandoff({currentManifest: manifest});
      if (handoff) return handoff;
      const sourceReady = exactOrders.filter(order => order.type === "ACQUIRE_SOURCE_CANDIDATES" && order.status === WorkOrderState.READY);
      const frontierReady = exactOrders.find(order => order.type === "BUILD_S15_NEW_ONLY_REVIEW_FRONTIER" && order.status === WorkOrderState.READY);
      if (sourceReady.length) {
        const sourceQueryByWorkId = new Map((manifest.sourceQueries || []).map(row => [String(row.sourceWorkId), row]));
        const expectedSourceWorkIds = [...sourceQueryByWorkId.keys()].sort();
        const readySourceWorkIds = [...new Set(sourceReady.map(order => String(order.inputs?.sourceWorkId || "")).filter(Boolean))].sort();
        if (readySourceWorkIds.length !== expectedSourceWorkIds.length || JSON.stringify(readySourceWorkIds) !== JSON.stringify(expectedSourceWorkIds) || sourceReady.some(order => {
          const row = sourceQueryByWorkId.get(String(order.inputs?.sourceWorkId || ""));
          return !row || String(order.inputs?.queryHash || "").toLowerCase() !== String(row.queryHash || "").toLowerCase() || String(order.inputs?.requirementId || "") !== String(row.requirementId || "") || String(order.inputs?.provider || "").toLowerCase() !== String(row.provider || "").toLowerCase() || String(order.inputs?.queryKind || "") !== String(row.queryKind || "") || String(order.inputs?.operation || "") !== String(row.operation || "") || String(order.inputs?.endpoint || "") !== String(row.endpoint || "");
        })) return {handled: true, status: "s15-source-deficiency-source-order-mismatch", classification: "exact-source-order-membership-mismatch", workerCalls: 0, manifestPath};
        const providers = [...new Set(sourceReady.flatMap(order => [order.inputs?.provider].filter(Boolean).map(value => String(value).toLowerCase())))];
        const authorized = providers.filter(provider => Boolean(mediaReviewTransmissionAuthority(this.root, {episode: job.episode, purpose: "targeted-source-replenishment", provider})));
        if (authorized.length !== providers.length) return {handled: true, status: "deferred-source-deficiency-transmission-closed", workerCalls: 0, manifestPath, sourceReadyCount: sourceReady.length, frontierReady: Boolean(frontierReady), authorizedProviders: authorized};
        const mediaPreflightPath = path.resolve(this.root, "build/media_preflight_pass.json");
        const mediaPreflightPresent = fs.existsSync(mediaPreflightPath);
        const mediaPreflightReady = (() => {
          try {
            const preflight = readJson(mediaPreflightPath);
            return preflight?.schemaVersion === 4 && preflight.status === "PASS" && Number.isFinite(Date.parse(preflight.expiresAt)) && Date.parse(preflight.expiresAt) > Date.now();
          } catch { return false; }
        })();
        if (mediaPreflightPresent && !mediaPreflightReady) return {handled: true, status: "deferred-source-deficiency-preflight", classification: "media-preflight-required", workerCalls: 0, providerCalls: 0, manifestPath, sourceReadyCount: sourceReady.length, frontierReady: Boolean(frontierReady)};
        const sourceOwner = `${owner}-provider`;
        for (const order of sourceReady) claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner: sourceOwner, recoveryToken: manifest.recoveryToken});
        const historicalCandidatesBeforeSource = readJson(path.resolve(this.root, "assets/history/_review/candidates.json"));
        const sourceWorkOrderHashes = Object.fromEntries(sourceReady.map(order => [String(order.inputs?.sourceWorkId || ""), String(order.immutableHash || "").toLowerCase()]).filter(([sourceWorkId, workOrderHash]) => sourceWorkId && /^[a-f0-9]{64}$/.test(workOrderHash)));
        if (Object.keys(sourceWorkOrderHashes).length !== sourceReady.length)
          return {handled: true, status: "s15-source-deficiency-source-order-mismatch", classification: "exact-source-work-order-hash-missing", workerCalls: 0, manifestPath};
        const step = {id: "s15-deficiency-source-candidates", kind: "targeted-source-replenishment", packageScript: "history:candidates", args: ["--candidates", "--s15-deficiency-manifest", manifestPath, "--s15-deficiency-manifest-sha256", actualManifestSha], env: {EPISODE_ID: job.episode, S15_EXACT_SOURCE_WORK_ORDER_HASHES: JSON.stringify(sourceWorkOrderHashes)}};
        const result = this.executor.runPackage({root: this.root, episode: job.episode, stage: {id: "S15"}, step, script: step.packageScript, args: step.args, env: step.env});
        if (!result?.ok) {
          const preEgressLaunchFailure = result?.result?.status === null && result?.result?.error && Number(result?.result?.providerCalls || 0) === 0 && Number(result?.result?.networkRequests || 0) === 0;
          if (preEgressLaunchFailure) {
            const message = result?.error || "exact source package failed before launch";
            const fingerprint = crypto.createHash("sha256").update(JSON.stringify({classification: result?.classification || "engine-not-ready", launcherCode: result?.result?.error?.code || null, message})).digest("hex");
            try {
              for (const order of sourceReady) requeuePreEgressSourceWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner: sourceOwner, recoveryToken: manifest.recoveryToken, providerCalls: 0, networkRequests: 0, externalSideEffect: false, fingerprint, classification: "pre-egress-retryable", message});
              return {handled: true, status: "s15-source-deficiency-pre-egress-retryable", classification: "pre-egress-retryable", workerCalls: 1, providerCalls: 0, manifestPath, error: message, retryFingerprint: fingerprint};
            } catch (retryError) {
              for (const order of sourceReady) { try { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner: sourceOwner, recoveryToken: manifest.recoveryToken, classification: "pre-egress-circuit-open", message: `${message}; retry circuit: ${retryError.message}`}); } catch {} }
              return {handled: true, status: "s15-source-deficiency-pre-egress-circuited", classification: "pre-egress-circuit-open", workerCalls: 1, providerCalls: 0, manifestPath, error: `${message}; retry circuit: ${retryError.message}`, retryFingerprint: fingerprint};
            }
          }
          for (const order of sourceReady) { try { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner: sourceOwner, recoveryToken: manifest.recoveryToken, classification: result?.classification || "source-acquisition-failed", message: result?.error || "exact source acquisition failed"}); } catch {} }
          return {handled: true, status: "s15-source-deficiency-acquisition-failed", workerCalls: 1, manifestPath, error: result?.error || "exact source acquisition failed"};
        }
        const normalizedSourceResult = normalizeS15ExactPackageResult(result);
        if (!normalizedSourceResult.ok) {
          for (const order of sourceReady) { try { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner: sourceOwner, recoveryToken: manifest.recoveryToken, classification: "exact-source-result-invalid", message: normalizedSourceResult.error}); } catch {} }
          return {handled: true, status: "s15-source-deficiency-acquisition-failed", workerCalls: 1, manifestPath, error: normalizedSourceResult.error};
        }
        const candidatesFile = path.resolve(this.root, "assets/history/_review/candidates.json");
        if (!fs.existsSync(candidatesFile)) return {handled: true, status: "s15-source-deficiency-acquisition-failed", workerCalls: 1, manifestPath, error: "exact source acquisition produced no canonical candidates file"};
        const resultingCandidates = readJson(candidatesFile), resultingCandidatesSha = sha(candidatesFile);
        const telemetryPath = path.resolve(this.root, "build", "runtime", "maintenance", `source_query_telemetry.${safeName(resultingCandidates.producerRunId || "")}.json`);
        if (!fs.existsSync(telemetryPath)) return {handled: true, status: "s15-source-deficiency-acquisition-failed", classification: "source-telemetry-missing", workerCalls: 1, manifestPath, error: "exact source acquisition produced no typed source-query telemetry"};
        const sourceTelemetry = readJson(telemetryPath);
        if (sourceTelemetry.schemaVersion !== 1 || sourceTelemetry.episode !== job.episode || sourceTelemetry.stage !== "S15" || sourceTelemetry.producerRunId !== resultingCandidates.producerRunId || sourceTelemetry.recoveryId !== manifest.recoveryId || sourceTelemetry.recoveryToken !== manifest.recoveryToken || String(sourceTelemetry.manifestSha256 || "").toLowerCase() !== actualManifestSha.toLowerCase())
          return {handled: true, status: "s15-source-deficiency-acquisition-failed", classification: "source-telemetry-identity-mismatch", workerCalls: 1, manifestPath, error: "source-query telemetry is foreign or stale"};
        const traceByWork = new Map();
        for (const trace of Array.isArray(sourceTelemetry.dispatchTrace) ? sourceTelemetry.dispatchTrace : []) {
          const sourceWorkId = String(trace?.sourceWorkId || "");
          if (!sourceWorkId) continue;
          const phases = traceByWork.get(sourceWorkId) || new Set();
          phases.add(String(trace.phase || ""));
          traceByWork.set(sourceWorkId, phases);
        }
        const sourceRowsByWork = new Map((manifest.sourceQueries || []).map(row => [String(row.sourceWorkId || ""), row]));
        const traceMismatch = Object.entries(sourceWorkOrderHashes).some(([sourceWorkId, workOrderHash]) => {
          const row = sourceRowsByWork.get(sourceWorkId), phases = traceByWork.get(sourceWorkId);
          if (!row || !phases?.has("provider-bound") || !(phases.has("adapter") || phases.has("cache"))) return true;
          return (Array.isArray(sourceTelemetry.dispatchTrace) ? sourceTelemetry.dispatchTrace : []).some(trace => String(trace.sourceWorkId || "") === sourceWorkId && (String(trace.workOrderHash || "").toLowerCase() !== workOrderHash || String(trace.requirementId || "") !== String(row.requirementId || "") || String(trace.queryKind || "") !== String(row.queryKind || "") || String(trace.query || "") !== String(row.query || "") || String(trace.operation || "") !== String(row.operation || "") || String(trace.endpoint || "") !== String(row.endpoint || "") || String(trace.recoveryId || "") !== String(manifest.recoveryId || "") || String(trace.manifestSha256 || "").toLowerCase() !== actualManifestSha.toLowerCase()));
        });
        if (traceMismatch)
          return {handled: true, status: "s15-source-deficiency-acquisition-failed", classification: "source-query-contract-identity-mismatch", workerCalls: 1, manifestPath, error: "source-query dispatch trace is missing or foreign at the provider boundary"};
        const historicalCandidateIds = new Set((manifest.sourceRequirements || []).flatMap(row => row.priorCandidateIds || []).map(String));
        const historicalArtifactHashes = new Set((manifest.sourceRequirements || []).flatMap(row => [...(row.unusableCandidateHashes || []), ...(row.prohibitedContentHashes || [])]).map(value => String(value || "").toLowerCase()).filter(value => /^[a-f0-9]{64}$/.test(value)));
        const exactAllowedAllocationIds = [...new Set((manifest.allowedAllocationIds || []).map(String).filter(Boolean))];
        const priorByAllocation = new Map(exactAllowedAllocationIds.map(allocationId => [allocationId, new Set()]));
        for (const row of manifest.sourceRequirements || []) for (const candidateId of row.priorCandidateIds || []) priorByAllocation.get(String(row.allocationId))?.add(String(candidateId));
        // The source DAG intentionally has one conflict:any-of query, but
        // historical exclusion is eight-allocation-wide: include the left
        // conflict alternative and every allowed allocation's prior evidence
        // even when no new query row is emitted for that allocation.
        for (const allocationId of exactAllowedAllocationIds) for (const candidate of historicalCandidatesBeforeSource.items?.[allocationId]?.candidates || []) {
          if (candidate?.id) historicalCandidateIds.add(String(candidate.id));
          const artifactHash = String(candidate?.contentHash || candidate?.artifactHash || candidate?.reviewEvidence?.artifactSha256 || "").toLowerCase();
          if (/^[a-f0-9]{64}$/.test(artifactHash)) historicalArtifactHashes.add(artifactHash);
          priorByAllocation.get(allocationId)?.add(String(candidate?.id || ""));
        }
        // Historical identity is global across the exact source allocation set.
        // A candidate previously used by the sibling conflict alternative (or
        // carrying a prior artifact hash under another allocation) is not fresh
        // merely because the provider returned it for the preferred side.
        for (const row of manifest.sourceQueries || []) for (const value of row.priorCandidateIds || []) historicalCandidateIds.add(String(value));
        for (const value of [manifest.solverProof?.conflictCore?.contestedContentHash, ...(manifest.solverProof?.conflictCore?.prohibitedContentHashes || [])]) if (/^[a-f0-9]{64}$/i.test(String(value || ""))) historicalArtifactHashes.add(String(value).toLowerCase());
        const freshRows = [];
        let historicalRejects = 0;
        let duplicateRejects = 0;
        const addFresh = (allocationId, sourceWorkId, queryHash, candidate) => {
          if (!candidate?.id) return false;
          if (historicalCandidateIds.has(String(candidate.id)) || priorByAllocation.get(allocationId)?.has(String(candidate.id))) {
            historicalRejects++;
            return false;
          }
          const artifactHash = String(candidate.contentHash || candidate.artifactHash || "").toLowerCase();
          if (artifactHash && historicalArtifactHashes.has(artifactHash)) {
            historicalRejects++;
            return false;
          }
          const reviewContract = "media-review-v4";
          if (freshRows.some(row => row.allocationId === String(allocationId) && row.candidateId === String(candidate.id) && row.reviewContract === reviewContract && row.artifactHash === (artifactHash || null))) {
            duplicateRejects++;
            return false;
          }
          freshRows.push({allocationId: String(allocationId), candidateId: String(candidate.id), sourceWorkId, queryHash, reviewContract, artifactHash: artifactHash || null, artifactPath: candidate.artifactPath || candidate.localPath || candidate.path || null, sourceKey: candidate.sourceKey || candidate.sourceUrl || candidate.url || candidate.mediaUrl || null, mediaType: String(candidate.mediaType || "image").toLowerCase()});
          return true;
        };
        for (const row of manifest.sourceQueries || []) {
          const allocationIds = Array.isArray(row.allowedAllocationIds) && row.allowedAllocationIds.length ? row.allowedAllocationIds : [row.allocationId];
          const candidatePool = allocationIds.flatMap(allocationId => (resultingCandidates.items?.[allocationId]?.candidates || []).map(candidate => ({allocationId, candidate}))).sort((a, b) => a.allocationId.localeCompare(b.allocationId) || String(a.candidate.id).localeCompare(String(b.candidate.id)));
          const preferred = row.requirementId === "conflict:any-of"
            ? candidatePool.filter(entry => entry.allocationId === manifest.solverProof?.conflictCore?.right?.allocationId)
            : candidatePool.filter(entry => entry.allocationId === row.allocationId);
          const fallbacks = candidatePool.filter(entry => !preferred.includes(entry));
          for (const chosen of [...preferred, ...fallbacks]) {
            if (addFresh(chosen.allocationId, row.sourceWorkId, row.queryHash, chosen.candidate)) break;
          }
        }
        const receiptPath = `assets/history/_review/s15_deficiency_source_receipt.${manifest.recoveryId}.json`;
        const sourceWorkIds = [...new Set(sourceReady.map(order => String(order.inputs.sourceWorkId || "")).filter(Boolean))].sort();
        const logicalSourceWorkUnits = Number(sourceTelemetry.logicalSourceWorkUnits || 0);
        const adapterInvocations = Number(sourceTelemetry.adapterInvocations || 0);
        if (logicalSourceWorkUnits !== sourceWorkIds.length || adapterInvocations > logicalSourceWorkUnits || Number(sourceTelemetry.providerResponses || 0) > adapterInvocations)
          return {handled: true, status: "s15-source-deficiency-acquisition-failed", classification: "source-telemetry-count-mismatch", workerCalls: 1, manifestPath, error: "source-query telemetry counts are inconsistent with the sealed seven-query frontier"};
        const providerCallCount = adapterInvocations;
        const sourceTelemetrySha256 = sha(telemetryPath);
        const receipt = {schemaVersion: 2, kind: "s15-deficiency-source-receipt-v1", episode: job.episode, stage: "S15", recoveryId: manifest.recoveryId, recoveryToken: manifest.recoveryToken, frontierDigest: manifest.frontierDigest, manifestPath, manifestSha256: actualManifestSha, resultingCandidatesPath: "assets/history/_review/candidates.json", sourceQueryCount: sourceWorkIds.length, sourceWorkIds, sourceTelemetryPath: path.relative(this.root, telemetryPath).replaceAll("\\", "/"), sourceTelemetrySha256, logicalSourceWorkUnits, adapterInvocations, networkRequests: Number(sourceTelemetry.networkRequests || 0), providerResponses: Number(sourceTelemetry.providerResponses || 0), rowsReturned: Number(sourceTelemetry.rowsReturned || 0), rowsNormalized: Number(sourceTelemetry.rowsNormalized || 0), rowsMaterialized: Number(sourceTelemetry.rowsMaterialized || 0), historicalRejects: historicalRejects + Number(sourceTelemetry.historicalRejects || 0), duplicateRejects: duplicateRejects + Number(sourceTelemetry.duplicateRejects || 0), freshRows: freshRows.length, newEligibleSolverEdges: Number(sourceTelemetry.newEligibleSolverEdges || 0), freshRows, historicalCandidateIds: [...historicalCandidateIds].sort(), historicalArtifactHashes: [...historicalArtifactHashes].sort(), providerCalls: providerCallCount, transmissionOpened: true, recordedAt: this.timestamp()};
        atomicJson(path.resolve(this.root, receiptPath), receipt);
        const receiptSha256 = sha(path.resolve(this.root, receiptPath));
        for (const order of sourceReady) completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner: sourceOwner, recoveryToken: manifest.recoveryToken, result: {kind: "s15-deficiency-source-acquired", sourceWorkId: order.inputs.sourceWorkId, freshRows: freshRows.filter(row => row.sourceWorkId === order.inputs.sourceWorkId).length, providerCalls: providerCallCount}, evidence: [receiptPath, "assets/history/_review/candidates.json"]});
        const yieldFingerprint = crypto.createHash("sha256").update(JSON.stringify(freshRows)).digest("hex");
        const antiLoop = {...(manifest.antiLoop || {}), cycle: 1, lastYieldFingerprint: yieldFingerprint, noYieldCount: freshRows.length ? 0 : Number(manifest.antiLoop?.noYieldCount || 0) + 1, stopped: !freshRows.length, providerQueryCircuit: freshRows.length ? null : {lane: providers.sort(), reason: "no-admissible-new-edge", cycle: 1}, strategyChanged: false};
        const sourceManifest = {...manifest, sourceAcquisition: {status: freshRows.length ? "completed" : "no-yield-circuited", receiptPath, receiptSha256, resultingCandidatesSha256: resultingCandidatesSha, sourceTelemetryPath: receipt.sourceTelemetryPath, sourceTelemetrySha256, logicalSourceWorkUnits, adapterInvocations, networkRequests: receipt.networkRequests, providerResponses: receipt.providerResponses, rowsReturned: receipt.rowsReturned, rowsNormalized: receipt.rowsNormalized, rowsMaterialized: receipt.rowsMaterialized, historicalRejects: receipt.historicalRejects, duplicateRejects: receipt.duplicateRejects, freshRows, historicalCandidateIds: [...historicalCandidateIds].sort(), historicalArtifactHashes: [...historicalArtifactHashes].sort(), providerCalls: providerCallCount, transmissionOpened: true}, antiLoop, transmission: {opened: false, providerCalls: 0, authorized: false}};
        const finalized = finalizeNewOnlyFrontier({currentManifest: sourceManifest, sourceReceipt: receipt, receiptPath, receiptSha256, resultingCandidates, resultingCandidatesSha256: resultingCandidatesSha, providerCallCount});
        const persisted = persistManifest(finalized.nextManifest, {sourceDeficiencySourceReceiptPath: receiptPath, sourceDeficiencySourceReceiptSha256: receiptSha256, sourceDeficiencyResultingCandidatesSha256: resultingCandidatesSha, sourceDeficiencyNewRows: freshRows, sourceDeficiencyTransmissionOpened: false, sourceDeficiencyProviderCalls: providerCallCount, sourceDeficiencyNewOnlyFrontierPath: finalized.frontierPath, sourceDeficiencyNewOnlyFrontierSha256: finalized.frontierSha256, sourceDeficiencyNewOnlyFrontierStatus: finalized.frontier.rows.length ? "ready" : "circuit-stopped"});
        return {handled: true, status: finalized.frontier.rows.length ? "s15-source-deficiency-new-only-frontier-ready" : "s15-source-deficiency-no-yield-circuit", workerCalls: 1, providerCalls: providerCallCount, manifestPath, frontierPath: finalized.frontierPath, frontierRows: finalized.frontier.rows.length, freshRows: freshRows.length, manifestSha256: persisted.written.manifestSha256};
      }
      const persistedReceiptPath = String(manifest.sourceAcquisition?.receiptPath || `assets/history/_review/s15_deficiency_source_receipt.${manifest.recoveryId}.json`).replaceAll("\\", "/");
      const persistedReceiptFile = path.resolve(this.root, persistedReceiptPath);
      if ((frontierReady || manifest.execution?.newOnlyFrontierStatus === "ready") && fs.existsSync(persistedReceiptFile)) {
        try {
          const persistedReceipt = readJson(persistedReceiptFile);
          const persistedReceiptSha = sha(persistedReceiptFile);
          if (persistedReceipt.kind !== "s15-deficiency-source-receipt-v1" || persistedReceipt.episode !== job.episode || persistedReceipt.recoveryId !== manifest.recoveryId || persistedReceipt.recoveryToken !== manifest.recoveryToken || persistedReceipt.frontierDigest !== manifest.frontierDigest || String(manifest.sourceAcquisition?.receiptSha256 || persistedReceiptSha).toLowerCase() !== persistedReceiptSha.toLowerCase() || String(persistedReceipt.resultingCandidatesPath || "") !== "assets/history/_review/candidates.json") throw new Error("persisted S15 deficiency source receipt is foreign or hash-drifting");
          if (Number(persistedReceipt.schemaVersion || 1) >= 2) {
            const telemetryFile = path.resolve(this.root, String(persistedReceipt.sourceTelemetryPath || ""));
            if (!fs.existsSync(telemetryFile) || sha(telemetryFile).toLowerCase() !== String(persistedReceipt.sourceTelemetrySha256 || "").toLowerCase()) throw new Error("persisted S15 source-query telemetry is missing or hash-drifting");
          }
          const persistedCandidatesFile = path.resolve(this.root, persistedReceipt.resultingCandidatesPath);
          if (!fs.existsSync(persistedCandidatesFile) || sha(persistedCandidatesFile).toLowerCase() !== String(persistedReceipt.resultingCandidatesSha256 || "").toLowerCase()) throw new Error("persisted S15 deficiency source candidates are foreign or hash-drifting");
          const persistedCandidates = readJson(persistedCandidatesFile);
          const persistedProviderCalls = Number(persistedReceipt.adapterInvocations ?? persistedReceipt.providerCalls ?? persistedReceipt.sourceQueryCount ?? 0);
          const finalized = finalizeNewOnlyFrontier({currentManifest: manifest, sourceReceipt: persistedReceipt, receiptPath: persistedReceiptPath, receiptSha256: persistedReceiptSha, resultingCandidates: persistedCandidates, resultingCandidatesSha256: persistedReceipt.resultingCandidatesSha256, providerCallCount: persistedProviderCalls});
          const persisted = persistManifest(finalized.nextManifest, {sourceDeficiencySourceReceiptPath: persistedReceiptPath, sourceDeficiencySourceReceiptSha256: persistedReceiptSha, sourceDeficiencyResultingCandidatesSha256: persistedReceipt.resultingCandidatesSha256, sourceDeficiencyNewOnlyFrontierPath: finalized.frontierPath, sourceDeficiencyNewOnlyFrontierSha256: finalized.frontierSha256, sourceDeficiencyNewOnlyFrontierStatus: finalized.frontier.rows.length ? "ready" : "circuit-stopped"});
          return {handled: true, status: finalized.frontier.rows.length ? "s15-source-deficiency-new-only-frontier-ready" : "s15-source-deficiency-no-yield-circuit", workerCalls: 0, providerCalls: persistedProviderCalls, manifestPath, frontierPath: finalized.frontierPath, frontierRows: finalized.frontier.rows.length, manifestSha256: persisted.written.manifestSha256};
        } catch (error) {
          return {handled: true, status: "s15-source-deficiency-receipt-invalid", classification: "source-receipt-mismatch", error: error.message, workerCalls: 0, manifestPath};
        }
      }
      if (frontierReady) return {handled: true, status: "deferred-source-deficiency-new-only-frontier", workerCalls: 0, manifestPath, sourceReadyCount: sourceReady.length, frontierReady: true};
      return {handled: true, status: "deferred-source-deficiency-successor", workerCalls: 0, manifestPath};
    } catch (error) {
      return {handled: true, status: "s15-source-deficiency-control-plane-failed", classification: "exact-source-successor-control-failed", error: error.message, workerCalls: 0, manifestPath};
    }
  }
  // A fully drained exact continuation is a typed DAG, not a normal three-step S15 workflow.
  // Run its deterministic reconcile/artifact/review units against the sealed evidence, then
  // invoke the bounded reviewer once for the global solve.  This branch is deliberately entered
  // before syncWorkflowWorkOrders so a provider-free continuation cannot claim or recreate a
  // generic RUN_STAGE_WORKFLOW wrapper.  An incomplete solve is parked on the exact SOLVE order;
  // resolve-gaps, history:review, and generic S12-S14 recovery remain untouched until a complete
  // assignment is actually proven.
  executeExactS15ProviderFreeContinuation(stage, job, dir, identity) {
    if (stage?.id !== "S15" || !identity || !/^EP\d{3,}$/.test(String(job?.episode || ""))) return null;
    let manifest = (() => {
      try {
        const relative = String(job?.state?.terminalRecoveryProgress?.manifestPath || job?.state?.terminalRecovery?.manifestPath || S15_RECOVERY_CONTINUATION_PATH).replaceAll("\\", "/");
        const file = path.resolve(this.root, relative);
        if (file !== path.resolve(this.root) && !file.startsWith(`${path.resolve(this.root)}${path.sep}`) || !fs.existsSync(file)) return null;
        return readJson(file);
      } catch { return null; }
    })();
    if (!manifest) return {ok: false, status: "exact-dag-not-runnable", classification: "exact-manifest-missing", error: "activated exact S15 continuation manifest is missing"};
    const checkedManifestIdentity = validateS15RecoveryManifestIdentity({root: this.root, job, manifest});
    const manifestIdentityMatches = manifest.kind === "s15-exact-recovery-continuation"
      && manifest.episode === job.episode
      && manifest.stage === "S15"
      && checkedManifestIdentity.ok
      && manifest.batchHash === identity.batchHash
      && manifest.recoveryId === identity.recoveryId
      && manifest.recoveryToken === identity.recoveryToken
      && manifest.purpose === identity.purpose
      && String(manifest.frontierDigest || "").toLowerCase() === String(identity.frontierDigest || "").toLowerCase();
    // The hermetic Build-1 fixture can enter this exact continuation before its
    // read-only dispatch summary has been sealed.  Let the ordinary exact
    // `--frontier` workflow create that summary once; this is deliberately scoped
    // to the committed qualification/no-egress lane.  Any non-fixture continuation
    // remains fail-closed until its summary seal is already present.
    const exactFrontierSealed = manifest.exactFrontier?.kind === "s15-exact-dispatch-summary-seal-v1"
      && /^[a-f0-9]{64}$/i.test(String(manifest.exactFrontier?.summarySha256 || ""));
    if (manifestIdentityMatches && !exactFrontierSealed && build1QualificationFixtureReviewNoEgressEligibility({root: this.root, episode: job.episode})?.eligible === true)
      return null;
    if (!manifestIdentityMatches || !exactFrontierSealed) return {ok: false, status: "exact-dag-not-runnable", classification: "exact-manifest-identity-mismatch", error: "activated exact S15 continuation manifest is foreign or stale"};
    try {
      const selectionFile = path.resolve(this.root, String(manifest.source?.selections || "assets/history/_review/selections.json"));
      const rootBase = path.resolve(this.root);
      if (selectionFile !== rootBase && !selectionFile.startsWith(`${rootBase}${path.sep}`)) throw new Error("exact S15 selection checkpoint path is foreign");
      const selectionDoc = readJson(selectionFile);
      if (String(selectionDoc?.batchHash || "") !== String(identity.batchHash || "") || (selectionDoc?.assignmentState?.candidateBatchHash != null && String(selectionDoc.assignmentState.candidateBatchHash) !== String(identity.batchHash || "")))
        return {ok: false, status: "exact-dag-not-runnable", classification: "exact-selection-batch-mismatch", error: "exact S15 selection checkpoint belongs to a foreign candidate batch"};
    } catch (error) {
      return {ok: false, status: "exact-dag-not-runnable", classification: "exact-selection-checkpoint-missing", error: error.message};
    }
    // Older activated successors may have hash-bound artifacts but no explicit review-unit
    // contract bindings. Recompile that exact sealed queue once, under a fresh token, before
    // any provider-free reuse. This is a control-plane migration only: the current summary and
    // artifact bytes are read-only inputs, no candidate universe is reconstructed, and the old
    // token/orders remain durable history while the new typed DAG becomes runnable.
    const needsReviewBindingRebind = [...(manifest.queues?.ambiguousReview || []), ...(manifest.queues?.actionWindow || [])].some(row =>
      !Array.isArray(row?.reviewBindings) || row.reviewBindings.length !== (Array.isArray(row?.candidateIds) ? row.candidateIds.length : 0));
    if (needsReviewBindingRebind) {
      try {
        const priorManifestPath = String(job.state?.terminalRecovery?.manifestPath || job.state?.terminalRecoveryProgress?.manifestPath || "").replaceAll("\\", "/");
        const sourceManifestFile = path.resolve(this.root, priorManifestPath);
        const rootBase = path.resolve(this.root);
        if (!priorManifestPath || (sourceManifestFile !== rootBase && !sourceManifestFile.startsWith(`${rootBase}${path.sep}`)) || !fs.existsSync(sourceManifestFile)) throw new Error("exact review-binding rebind source manifest is missing or foreign");
        const sourceManifestSha256 = sha(sourceManifestFile);
        const seal = manifest.exactFrontier;
        const summaryFile = path.resolve(this.root, String(seal?.summaryPath || ""));
        if (summaryFile !== rootBase && !summaryFile.startsWith(`${rootBase}${path.sep}`)) throw new Error("exact review-binding rebind summary path is foreign");
        if (!seal || !fs.existsSync(summaryFile) || sha(summaryFile) !== String(seal.summarySha256 || "").toLowerCase()) throw new Error("exact review-binding rebind requires the current sealed summary");
        const summary = readJson(summaryFile);
        if (summary.status !== "read-only-plan" || summary.episode !== job.episode || summary.stage !== "S15" || summary.batchHash !== identity.batchHash || summary.recoveryId !== identity.recoveryId || String(summary.frontierDigest || "").toLowerCase() !== String(identity.frontierDigest || "").toLowerCase()) throw new Error("exact review-binding rebind summary identity is foreign");
        const unitsByPair = new Map((summary.units || []).flatMap(unit => {
          const allocationIds = Array.isArray(unit?.allocationIds) && unit.allocationIds.length === 1 ? unit.allocationIds : [];
          const candidateId = String(unit?.candidateId || "").trim();
          if (allocationIds.length !== 1 || !candidateId) return [];
          return [[`${String(allocationIds[0])}\u0000${candidateId}`, unit]];
        }));
        const bindQueue = rows => rows.map(row => ({
          ...row,
          reviewBindings: (row.candidateIds || []).map(candidateId => {
            const unit = unitsByPair.get(`${String(row.allocationId || row.name || "")}\u0000${String(candidateId)}`);
            const artifact = (row.artifacts || []).find(value => String(value?.candidateId || "") === String(candidateId));
            if (!unit || !/^[a-f0-9]{64}$/i.test(String(unit.artifactHash || "")) || !String(unit.reviewContract || "").trim() || String(artifact?.sha256 || "").toLowerCase() !== String(unit.artifactHash || "").toLowerCase()) throw new Error(`exact review-binding rebind cannot prove ${row.allocationId || row.name}:${candidateId}`);
            return {candidateId: String(candidateId), reviewContract: String(unit.reviewContract), artifactHash: String(unit.artifactHash).toLowerCase(), artifactPath: String(artifact?.path || "").replaceAll("\\", "/")};
          }),
        }));
        const boundQueues = {ambiguousReview: bindQueue(manifest.queues?.ambiguousReview || []), actionWindow: bindQueue(manifest.queues?.actionWindow || [])};
        const summaryKeys = [...new Set((summary.units || []).flatMap(unit => (unit?.allocationIds || []).map(allocationId => `${String(allocationId)}\u0000${String(unit?.candidateId || "")}`)))].sort();
        const queueKeys = [...new Set([...boundQueues.ambiguousReview, ...boundQueues.actionWindow].flatMap(row => (row.candidateIds || []).map(candidateId => `${String(row.allocationId || row.name || "")}\u0000${String(candidateId)}`)))].sort();
        if (summaryKeys.length !== queueKeys.length || summaryKeys.some((key, index) => key !== queueKeys[index])) throw new Error("exact review-binding rebind queue does not cover the sealed summary exactly");
        const pending = job.state?.terminalRecoveryProgress?.rebindPending === true ? job.state.terminalRecoveryProgress : {};
        if (pending.rebindPending === true) {
          const pendingToken = String(pending.rebindToken || "");
          const canonicalPendingPath = `assets/history/_review/typed_review_gap_recovery.rebound.${pendingToken}.json`;
          const pendingPath = String(pending.rebindManifestPath || "").replaceAll("\\", "/");
          if (!/^s15-recovery-rebind-[a-f0-9]{32}$/.test(pendingToken) || pendingToken === String(identity.recoveryToken || "") || pendingPath !== canonicalPendingPath || String(pending.rebindSourceManifestSha256 || "").toLowerCase() !== sourceManifestSha256 || String(pending.rebindSourceBatchHash || "") !== String(identity.batchHash || "") || String(pending.rebindSourceRecoveryId || "") !== String(identity.recoveryId || "") || String(pending.rebindSourceRecoveryToken || "") !== String(identity.recoveryToken || "") || String(pending.rebindSourcePurpose || "") !== String(identity.purpose || "") || String(pending.rebindSourceFrontierDigest || "").toLowerCase() !== String(identity.frontierDigest || "").toLowerCase()) return {ok: false, status: "exact-dag-not-runnable", classification: "exact-review-binding-rebind-pending-invalid", error: "exact review-binding rebind marker is foreign or corrupt"};
        }
        const reboundToken = String(pending.rebindToken || `s15-recovery-rebind-${crypto.randomUUID().replaceAll("-", "")}`);
        const reboundPath = String(pending.rebindManifestPath || `assets/history/_review/typed_review_gap_recovery.rebound.${reboundToken}.json`).replaceAll("\\", "/");
        const reboundFile = path.resolve(this.root, reboundPath);
        const canonicalReboundPath = `assets/history/_review/typed_review_gap_recovery.rebound.${reboundToken}.json`;
        if (!/^s15-recovery-rebind-[a-f0-9]{32}$/.test(reboundToken) || reboundToken === String(identity.recoveryToken || "") || reboundPath !== canonicalReboundPath || (reboundFile !== rootBase && !reboundFile.startsWith(`${rootBase}${path.sep}`))) throw new Error("exact review-binding rebind target is foreign or malformed");
        const pendingManifest = {...manifest, status: "activated", recoveryToken: reboundToken, queues: boundQueues, reviewUnitCount: queueKeys.length, rebindPending: true};
        atomicJson(reboundFile, pendingManifest);
        // Mark the migration before syncing: if the process dies after order supersession, the
        // next pass reuses this exact token/path and completes the same migration idempotently.
        this.persist(dir, job, {terminalRecoveryProgress: {...(job.state?.terminalRecoveryProgress || {}), rebindPending: true, rebindToken: reboundToken, rebindManifestPath: reboundPath, rebindSourceManifestSha256: sourceManifestSha256, rebindSourceBatchHash: identity.batchHash, rebindSourceRecoveryId: identity.recoveryId, rebindSourceRecoveryToken: identity.recoveryToken, rebindSourcePurpose: identity.purpose, rebindSourceFrontierDigest: identity.frontierDigest, rebindStartedAt: this.timestamp()}});
        const reboundStore = syncS15WorkOrders({root: this.root, episode: job.episode, jobId: job.jobId, batchHash: identity.batchHash, queues: boundQueues, frontierPairs: [], sourceRefreshRows: [], recoveryId: identity.recoveryId, recoveryToken: reboundToken, purpose: identity.purpose, frontierDigest: identity.frontierDigest, providerRoute: S15_RECOVERY_PROVIDER_ROUTE, provisionalResults: manifest.provisionalResults || []});
        const orderIds = Object.values(reboundStore.orders).filter(order => order?.inputs?.recoveryId === identity.recoveryId && order?.inputs?.recoveryToken === reboundToken).map(order => order.id).sort();
        if (!orderIds.length) throw new Error("exact review-binding rebind produced no typed orders");
        const reboundManifest = {...pendingManifest, rebindPending: false, workOrders: {...(manifest.workOrders || {}), ids: orderIds, orderCount: orderIds.length, orderDigest: crypto.createHash("sha256").update(JSON.stringify(orderIds)).digest("hex"), readyCount: orderIds.map(id => reboundStore.orders[id]).filter(order => order?.status === "ready").length}};
        atomicJson(reboundFile, reboundManifest);
        const reboundSha = sha(reboundFile);
        this.persist(dir, job, {
          status: "claimed",
          failure: null,
          terminalRecovery: {...(job.state?.terminalRecovery || {}), manifestPath: reboundPath, manifestSha256: reboundSha, recoveryToken: reboundToken, recoveryId: identity.recoveryId, frontierDigest: identity.frontierDigest, batchHash: identity.batchHash},
          terminalRecoveryProgress: {...(job.state?.terminalRecoveryProgress || {}), rebindPending: false, rebindToken: null, rebindManifestPath: null, rebindSourceManifestSha256: null, rebindSourceBatchHash: null, rebindSourceRecoveryId: null, rebindSourceRecoveryToken: null, rebindSourcePurpose: null, rebindSourceFrontierDigest: null, manifestPath: reboundPath, manifestSha256: reboundSha, recoveryToken: reboundToken, recoveryId: identity.recoveryId, frontierDigest: identity.frontierDigest, batchHash: identity.batchHash, reboundAt: this.timestamp()},
          terminalRecoveryHistory: [...(job.state?.terminalRecoveryHistory || []), {...(job.state?.terminalRecovery || {}), reason: S15_EXACT_CONTINUATION_REASON, recoveryId: identity.recoveryId, recoveryToken: identity.recoveryToken, reboundToRecoveryToken: reboundToken, priorManifestPath, manifestPath: reboundPath, recordedAt: this.timestamp()}],
          qualityGapRecovery: {...(job.state?.qualityGapRecovery || {}), typedRecovery: {...(job.state?.qualityGapRecovery?.typedRecovery || {}), manifestPath: reboundPath, manifestSha256: reboundSha, recoveryToken: reboundToken, reboundAt: this.timestamp()}},
        });
        identity.recoveryToken = reboundToken;
        job = readJson(path.join(dir, "job.json"));
        manifest = reboundManifest;
        return {ok: false, status: "exact-dag-rebound", stage: "S15", nextStage: "S15", workerCalls: 0, recoveryId: identity.recoveryId, recoveryToken: reboundToken, manifestPath: reboundPath, boundReviewUnits: queueKeys.length};
      } catch (error) {
        return {ok: false, status: "exact-dag-not-runnable", classification: "exact-review-binding-rebind-failed", error: error.message};
      }
    }
    const drained = s15ExactProviderFreeContinuationEligibility({root: this.root, manifest, job});
    if (!drained.eligible) {
      // A current, identity-bound scope with genuine active missing units still follows the
      // existing exact external-review worker.  Stale/foreign seals, malformed summaries, and
      // any other scope defect stay fail-closed here and may not fall through to a generic DAG.
      if (/requires external inference|active or inadmissible|still contains active missing/i.test(String(drained.reason || ""))) return null;
      return {ok: false, status: "exact-dag-not-runnable", classification: "exact-continuation-not-drained", error: drained.reason || "exact S15 continuation still requires a fresh sealed scope", exactScope: drained};
    }
    const verifyExactArtifacts = () => {
      const rootBase = path.resolve(this.root);
      for (const row of [...(manifest.queues?.ambiguousReview || []), ...(manifest.queues?.actionWindow || [])]) {
        const artifacts = Array.isArray(row?.artifacts) ? row.artifacts : [];
        const bindings = Array.isArray(row?.reviewBindings) ? row.reviewBindings : [];
        for (const artifact of artifacts) {
          const relative = String(artifact?.path || "").replaceAll("\\", "/");
          const file = path.resolve(this.root, relative);
          if (!relative || (file !== rootBase && !file.startsWith(`${rootBase}${path.sep}`)) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return {ok: false, error: `exact artifact binding is missing or foreign: ${relative}`};
          const actual = sha(file);
          const binding = bindings.find(value => String(value?.candidateId || "") === String(artifact?.candidateId || ""));
          if (!/^[a-f0-9]{64}$/i.test(String(artifact?.sha256 || "")) || actual !== String(artifact.sha256).toLowerCase() || !binding || actual !== String(binding.artifactHash || "").toLowerCase()) return {ok: false, error: `exact artifact binding hash drift: ${relative}`};
        }
      }
      return {ok: true};
    };
    const artifactCheck = verifyExactArtifacts();
    if (!artifactCheck.ok) return {ok: false, status: "exact-review-evidence-invalid", error: artifactCheck.error};
    const owner = `autopilot-exact-s15-${this.processId}`;
    const currentIdentity = order => order?.stage === "S15" && order.inputs?.batchHash === identity.batchHash && order.inputs?.recoveryId === identity.recoveryId && order.inputs?.recoveryToken === identity.recoveryToken && order.inputs?.purpose === identity.purpose && String(order.inputs?.frontierDigest || "").toLowerCase() === String(identity.frontierDigest || "").toLowerCase();
    const exactOrder = type => readyWorkOrders({root: this.root, episode: job.episode, jobId: job.jobId, activeBatchHash: identity.batchHash}).find(order => currentIdentity(order) && order.type === type);
    const allReady = types => readyWorkOrders({root: this.root, episode: job.episode, jobId: job.jobId, activeBatchHash: identity.batchHash}).filter(order => currentIdentity(order) && types.has(order.type));
    const completeDeterministic = (types, resultKind) => {
      for (const order of allReady(new Set(types))) {
        if (order.type.startsWith("REVIEW_")) {
          const allocationId = String(order.inputs?.allocationId || "");
          const candidateIds = Array.isArray(order.inputs?.candidateIds) ? order.inputs.candidateIds.map(String) : [];
          const sealed = [...(drained.scope?.evidencePairs || []), ...(drained.scope?.excludedPairs || [])];
          const artifactBindings = Array.isArray(order.inputs?.artifactBindings) ? order.inputs.artifactBindings : [];
          const reviewBindings = Array.isArray(order.inputs?.reviewBindings) ? order.inputs.reviewBindings : [];
          const reviewUnits = candidateIds.map(candidateId => {
            const tuples = sealed.filter(pair => String(pair.allocationId || pair.name || "") === allocationId && String(pair.candidateId || "") === candidateId);
            const declared = reviewBindings.find(binding => String(binding?.candidateId || "") === candidateId);
            const artifact = artifactBindings.find(binding => String(binding?.candidateId || "") === candidateId);
            if (tuples.length !== 1 || !declared || !artifact || String(declared.reviewContract || "") !== String(tuples[0].reviewContract || "") || String(declared.artifactHash || "").toLowerCase() !== String(tuples[0].artifactHash || "").toLowerCase() || String(artifact.sha256 || "").toLowerCase() !== String(tuples[0].artifactHash || "").toLowerCase()) return null;
            return {allocationId, candidateId, reviewContract: tuples[0].reviewContract, artifactHash: tuples[0].artifactHash, unitKey: tuples[0].unitKey};
          });
          if (!allocationId || !candidateIds.length || reviewUnits.some(unit => !unit))
            return {ok: false, status: "exact-review-evidence-invalid", error: `exact provider-free review order ${order.id} is not covered by the sealed evidence/exclusion projection`};
          order.__exactReviewUnits = reviewUnits;
        }
        try {
          claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner});
          completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner, result: {kind: resultKind, providerCalls: 0, summarySha256: drained.summarySha256, reviewUnits: order.__exactReviewUnits || []}, evidence: []});
        } catch (error) {
          return {ok: false, status: "exact-dag-transition-failed", error: error.message};
        }
      }
      return {ok: true};
    };
    let transition = completeDeterministic(["RECONCILE_S15_RECOVERY"], "exact-reconcile-provider-free");
    if (!transition.ok) return transition;
    transition = completeDeterministic(["VERIFY_S15_ARTIFACTS"], "exact-artifact-verification-provider-free");
    if (!transition.ok) return transition;
    transition = completeDeterministic(["REVIEW_IMAGE_FRONTIER", "REVIEW_VIDEO_FRONTIER", "REVIEW_ACTION_WINDOW"], "exact-review-evidence-reuse-provider-free");
    if (!transition.ok) return transition;
    const solver = exactOrder("SOLVE_S15_ASSIGNMENT") || exactOrder("RETRY_S15_SOLVER_RESIDUAL");
    if (!solver) return {ok: false, status: "exact-dag-not-runnable", error: "sealed exact continuation did not expose its deterministic solver order"};
    try { claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: solver.id, owner}); }
    catch (error) { return {ok: false, status: "exact-dag-transition-failed", error: error.message}; }
    const solverStep = {id: "exact-s15-solver", kind: "exact-global-assignment-solver", packageScript: "media:review:llm", args: ["--frontier", "--episode", job.episode]};
    const residualSnapshot = detail => {
      const selectionRelative = String(manifest.source?.selections || "assets/history/_review/selections.json").replaceAll("\\", "/");
      const selectionFile = path.resolve(this.root, selectionRelative);
      let selectionSha256 = null;
      try { selectionSha256 = sha(selectionFile); } catch { /* typed projection below remains authoritative */ }
      const fingerprint = crypto.createHash("sha256").update(JSON.stringify({selectionSha256, recoveryId: identity.recoveryId, recoveryToken: identity.recoveryToken, frontierDigest: identity.frontierDigest, residualNames: detail.residualNames || [], outOfScopeNames: detail.outOfScopeNames || [], residualDetails: detail.residualDetails || {}})).digest("hex");
      return {fingerprint, selectionSha256};
    };
    if (solver.type === "RETRY_S15_SOLVER_RESIDUAL") {
      const prior = exactS15SolverResidualProjection({root: this.root, manifest, job});
      const priorDetail = prior.eligible ? prior : {residualNames: [], outOfScopeNames: [], residualDetails: {}};
      const priorFingerprint = residualSnapshot(priorDetail).fingerprint;
      if (String(solver.inputs?.residualFingerprint || "") === priorFingerprint) {
        try { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: solver.id, owner, classification: "exact-solver-residual-circuit", message: JSON.stringify({fingerprint: priorFingerprint, residual: priorDetail})}); } catch { /* preserve the typed circuit */ }
        this.persist(dir, job, {status: "claimed", failure: null, deferredWorker: {status: "deferred-exact-solver-circuit", nextEligibleAt: null, provider: null, reason: "identical exact solver residual reached its bounded retry circuit", residualFingerprint: priorFingerprint, residualNames: priorDetail.residualNames || [], outOfScopeNames: priorDetail.outOfScopeNames || [], recoveryId: identity.recoveryId, recoveryToken: identity.recoveryToken, frontierDigest: identity.frontierDigest, recordedAt: this.timestamp()}, qualityGapRecovery: {...(job.state?.qualityGapRecovery || {}), typedRecovery: {...(job.state?.qualityGapRecovery?.typedRecovery || {}), status: "solver-residual-circuit", residualFingerprint: priorFingerprint, recoveryId: identity.recoveryId, recoveryToken: identity.recoveryToken, frontierDigest: identity.frontierDigest, recordedAt: this.timestamp()}}});
        return {ok: false, status: "deferred-exact-solver-circuit", stage: "S15", nextStage: "S15", workerCalls: 0, exactSolverResidual: {...priorDetail, residualFingerprint: priorFingerprint}};
      }
    }
    const createResidualContinuation = (detail, residualFingerprint) => {
      const residualOrder = makeWorkOrder({
        episode: job.episode,
        stage: "S15",
        type: "RETRY_S15_SOLVER_RESIDUAL",
        inputs: {
          batchHash: identity.batchHash,
          recoveryId: identity.recoveryId,
          recoveryToken: identity.recoveryToken,
          purpose: identity.purpose,
          frontierDigest: identity.frontierDigest,
          residualNames: detail.residualNames || [],
            outOfScopeNames: detail.outOfScopeNames || [],
            residualDetails: detail.residualDetails || {},
            residualAttempt: Number(solver.inputs?.residualAttempt || 0) + 1,
            residualFingerprint,
        },
        dependencies: [],
        allowedCapabilities: ["global-assignment-solver"],
        completionContract: {validation: "assignment-solver-v2", exactFrontierRequired: true, finalSelectionRequired: true, provisionalForbidden: true, residualContinuationOnly: true},
        attemptPolicy: {maxAttempts: 1},
      });
      ensureWorkOrders({root: this.root, episode: job.episode, jobId: job.jobId, activeBatchHash: identity.batchHash, recoveryToken: identity.recoveryToken, orders: [residualOrder]});
      return residualOrder.id;
    };
    const solverResult = this.executor.runPackage({root: this.root, episode: job.episode, stage, step: solverStep, script: solverStep.packageScript, args: solverStep.args, env: {}});
    if (!solverResult?.ok) {
      const residual = exactS15SolverResidualProjection({root: this.root, manifest, job});
      const detail = residual.eligible ? residual : {eligible: false, reason: "solver did not publish an unresolved exact allocation projection"};
      const residualFingerprint = residualSnapshot(detail).fingerprint;
      let residualOrderId = null;
      try {
        residualOrderId = createResidualContinuation(detail, residualFingerprint);
      } catch (error) {
        try { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: solver.id, owner, classification: "exact-solver-residual-continuation-create-failed", message: error.message}); } catch { /* preserve the original typed solver result */ }
        return {ok: false, status: "exact-dag-transition-failed", stage: "S15", nextStage: "S15", workerCalls: 0, error: `exact solver residual continuation could not be made runnable: ${error.message}`, exactSolverResidual: detail};
      }
      try { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: solver.id, owner, classification: "exact-solver-residual", message: JSON.stringify({error: solverResult.error || "exact solver incomplete", residual: detail, continuationOrderId: residualOrderId})}); } catch { /* preserve the original typed solver result */ }
      this.persist(dir, job, {status: "claimed", failure: null, deferredWorker: {status: "deferred-exact-solver-residual", nextEligibleAt: null, provider: null, reason: "sealed exact S15 continuation requires deterministic solver reassignment", continuationOrderId: residualOrderId, residualFingerprint, residualNames: detail.residualNames || [], outOfScopeNames: detail.outOfScopeNames || [], residualDetails: detail.residualDetails || {}, recoveryId: identity.recoveryId, recoveryToken: identity.recoveryToken, frontierDigest: identity.frontierDigest, recordedAt: this.timestamp()}, qualityGapRecovery: {...(job.state?.qualityGapRecovery || {}), typedRecovery: {...(job.state?.qualityGapRecovery?.typedRecovery || {}), status: "solver-residual", continuationOrderId: residualOrderId, residualFingerprint, recoveryId: identity.recoveryId, recoveryToken: identity.recoveryToken, frontierDigest: identity.frontierDigest, residualNames: detail.residualNames || [], outOfScopeNames: detail.outOfScopeNames || [], residualDetails: detail.residualDetails || {}, recordedAt: this.timestamp()}}});
      return {ok: false, status: "deferred-exact-solver-residual", stage: "S15", nextStage: "S15", workerCalls: 0, exactSolverResidual: {...detail, continuationOrderId: residualOrderId, residualFingerprint}};
    }
    const selectionRelative = String(manifest.source?.selections || "assets/history/_review/selections.json").replaceAll("\\", "/");
    const selectionFile = path.resolve(this.root, selectionRelative);
    let assignmentComplete = false;
    try { assignmentComplete = readJson(selectionFile)?.assignmentState?.status === "COMPLETE"; } catch { /* strict failure below */ }
    if (!assignmentComplete) {
      const residual = exactS15SolverResidualProjection({root: this.root, manifest, job});
      const detail = residual.eligible ? residual : {eligible: false, reason: "exact solver did not publish an unresolved exact allocation projection"};
      const residualFingerprint = residualSnapshot(detail).fingerprint;
      let residualOrderId = null;
      try { residualOrderId = createResidualContinuation(detail, residualFingerprint); }
      catch (error) {
        try { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: solver.id, owner, classification: "exact-solver-residual-continuation-create-failed", message: error.message}); } catch { /* preserve the typed failure */ }
        return {ok: false, status: "exact-dag-transition-failed", stage: "S15", nextStage: "S15", workerCalls: 0, error: `exact solver residual continuation could not be made runnable: ${error.message}`, exactSolverResidual: detail};
      }
      try { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: solver.id, owner, classification: "exact-solver-residual", message: JSON.stringify({...detail, continuationOrderId: residualOrderId})}); } catch { /* preserve the typed failure */ }
      this.persist(dir, job, {status: "claimed", failure: null, deferredWorker: {status: "deferred-exact-solver-residual", nextEligibleAt: null, provider: null, reason: "sealed exact S15 continuation requires deterministic solver reassignment", continuationOrderId: residualOrderId, residualFingerprint, residualNames: detail.residualNames || [], outOfScopeNames: detail.outOfScopeNames || [], residualDetails: detail.residualDetails || {}, recoveryId: identity.recoveryId, recoveryToken: identity.recoveryToken, frontierDigest: identity.frontierDigest, recordedAt: this.timestamp()}, qualityGapRecovery: {...(job.state?.qualityGapRecovery || {}), typedRecovery: {...(job.state?.qualityGapRecovery?.typedRecovery || {}), status: "solver-residual", continuationOrderId: residualOrderId, residualFingerprint, recoveryId: identity.recoveryId, recoveryToken: identity.recoveryToken, frontierDigest: identity.frontierDigest, residualNames: detail.residualNames || [], outOfScopeNames: detail.outOfScopeNames || [], residualDetails: detail.residualDetails || {}, recordedAt: this.timestamp()}}});
      return {ok: false, status: "deferred-exact-solver-residual", stage: "S15", nextStage: "S15", workerCalls: 0, exactSolverResidual: {...detail, continuationOrderId: residualOrderId, residualFingerprint}};
    }
    try { completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: solver.id, owner, result: {kind: "exact-global-assignment-solver", providerCalls: 0}, evidence: []}); }
    catch (error) { return {ok: false, status: "exact-dag-transition-failed", error: error.message}; }
    const verifier = exactOrder("ATTEST_S15_REVIEW");
    if (!verifier) return {ok: false, status: "exact-dag-not-runnable", error: "complete exact solver did not expose its attestation order"};
    try { claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: verifier.id, owner}); }
    catch (error) { return {ok: false, status: "exact-dag-transition-failed", error: error.message}; }
    const verifyStep = {id: "exact-s15-verifier", kind: "exact-independent-verifier", packageScript: "history:review", args: ["--episode", job.episode]};
    const verifyResult = this.executor.runPackage({root: this.root, episode: job.episode, stage, step: verifyStep, script: verifyStep.packageScript, args: verifyStep.args, env: {}});
    if (!verifyResult?.ok) {
      try { failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: verifier.id, owner, classification: "exact-verifier-failed", message: verifyResult.error || "exact independent verifier rejected the assignment"}); } catch { /* preserve original verifier result */ }
      return {ok: false, status: "exact-verifier-failed", stage: "S15", nextStage: "S15", workerCalls: 0, error: verifyResult.error || "exact independent verifier rejected the assignment"};
    }
    try { completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: verifier.id, owner, result: {kind: "exact-independent-verifier", providerCalls: 0}, evidence: ["assets/history/_review/review_attestation.json"]}); }
    catch (error) { return {ok: false, status: "exact-dag-transition-failed", error: error.message}; }
    const final = exactOrder("VERIFY_S15_FINAL");
    if (final) {
      try { claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: final.id, owner}); completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: final.id, owner, result: {kind: "exact-final-verifier", providerCalls: 0}, evidence: ["assets/history/_review/review_attestation.json"]}); }
      catch (error) { return {ok: false, status: "exact-dag-transition-failed", error: error.message}; }
    }
    return {ok: true, progressed: true, status: "exact-s15-provider-free-complete", stage: "S15", nextStage: "S16", workerCalls: 0};
  }
  executeWorkflow(stage, job, dir, policy) {
    const model = resolveReasoningModel(this.root, policy),
      runs = [],
      contract = stage.persistentSupervisor || stage.outerSupervisor,
      profileFile = path.join(this.root, "build/intelligence/channel_profile.json"),
      language = fs.existsSync(profileFile)
        ? json(profileFile)?.audience?.language
        : null;
    let lastArtifactAuthor = null;
    const leaseLostResult = error => ({
      ok: false,
      status: "supervisor-lease-lost",
      classification: "supervisor-lease-lost",
      error: error?.message || "canonical supervisor lease ownership was lost",
    });
    const revalidateLease = () => {
      try {
        this.withLeaseOwnership(dir, () => true);
        return null;
      } catch (error) {
        if (error?.code === "SUPERVISOR_LEASE_LOST") return leaseLostResult(error);
        throw error;
      }
    };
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
    const exactS15WorkflowMode = stage.id === "S15" && job.state?.terminalRecovery?.reason === S15_EXACT_CONTINUATION_REASON;
    const exactWorkflowIdentity = exactS15WorkflowMode ? exactS15WorkflowIdentity({root: this.root, job}) : null;
    if (exactS15WorkflowMode && !exactWorkflowIdentity)
      return {ok: false, classification: "blocked-recovery-evidence", error: "activated exact S15 continuation workflow identity is unavailable or foreign"};
    if (exactS15WorkflowMode && exactWorkflowIdentity) {
      const exactProviderFree = this.executeExactS15ProviderFreeContinuation(stage, job, dir, exactWorkflowIdentity);
      if (exactProviderFree) return exactProviderFree;
    }
    const materializationFollowupToken = !exactS15WorkflowMode && stage.id === "S15"
      ? materializationFollowupWorkflowToken({root: this.root, job, stage})
      : null;
    const qualityGapRecovery = job.state?.qualityGapRecovery || null;
    const qualityGapStageIds = Array.isArray(stage?.persistentSupervisor?.qualityGapRecovery?.stageIds)
      ? stage.persistentSupervisor.qualityGapRecovery.stageIds.map(value => String(value || "").trim()).filter(Boolean)
      : [];
    const qualityGapIdentity = String(qualityGapRecovery?.fingerprint || qualityGapRecovery?.gapSha256 || "").toLowerCase();
    const qualityGapCompletedStages = new Set(Array.isArray(qualityGapRecovery?.completedStageIds) ? qualityGapRecovery.completedStageIds.map(value => String(value || "").trim()) : []);
    const qualityGapFollowupToken = !exactS15WorkflowMode && stage.id === "S15" && !materializationFollowupToken &&
      qualityGapRecovery?.completedAt && qualityGapRecovery?.exhausted !== true && qualityGapRecovery?.aggregateBoundary !== "REVIEW_RESOURCE_EXHAUSTED" &&
      /^[a-f0-9]{64}$/.test(qualityGapIdentity) && qualityGapStageIds.length > 0 && qualityGapStageIds.every(stageId => qualityGapCompletedStages.has(stageId))
      ? `s15-quality-gap-${Math.max(1, Number(qualityGapRecovery?.cycleCount || 1))}-${qualityGapIdentity}`
      : null;
    const consumedMaterializationReceipt = job.state?.terminalRecovery || {};
    const consumedMaterialization = !exactS15WorkflowMode && stage.id === "S15" && consumedMaterializationReceipt.reason === "bounded S15 consumed materialization ordinary resume"
      ? consumedMaterializationReceipt.consumedMaterializationRecovery
      : null;
    const consumedMaterializationQualification = consumedMaterialization
      ? build1QualificationFixtureReviewNoEgressEligibility({root: this.root, episode: job.episode})
      : null;
    const consumedMaterializationNoEgress = consumedMaterializationQualification?.eligible === true &&
      consumedMaterializationQualification.mode === "qualification-fixture-local" && consumedMaterializationQualification.networkAllowed === false &&
      Number(consumedMaterializationQualification.providerCalls || 0) === 0 && consumedMaterializationQualification.canonicalEpisode === job.episode;
    const consumedMaterializationWorkflowIdentity = consumedMaterialization && consumedMaterializationNoEgress &&
      /^[a-f0-9]{64}$/i.test(String(consumedMaterializationReceipt.failureFingerprint || "")) && /^[a-f0-9]{64}$/i.test(String(consumedMaterialization.batchHash || "")) &&
      /^[a-f0-9]{64}$/i.test(String(consumedMaterialization.frontierDigest || "")) && String(consumedMaterialization.recoveryId || "") && String(consumedMaterialization.recoveryToken || "")
      ? {
          batchHash: consumedMaterialization.batchHash,
          recoveryId: consumedMaterialization.recoveryId,
          recoveryToken: `s15-qualification-materialization-resume-${crypto.createHash("sha256").update(JSON.stringify({consumedMaterialization, failureFingerprint: consumedMaterializationReceipt.failureFingerprint})).digest("hex").slice(0, 48)}`,
          purpose: "qualification-ordinary-s15-resume",
          frontierDigest: consumedMaterialization.frontierDigest,
        }
      : null;
    const recoveryToken = exactWorkflowIdentity?.recoveryToken || consumedMaterializationWorkflowIdentity?.recoveryToken || (!exactS15WorkflowMode && stage.id === "S15" && job.state?.terminalRecovery?.authorityCommit && job.state?.terminalRecovery?.failureFingerprint
      ? `s15-recovery-${String(job.state.terminalRecovery.authorityCommit).slice(0, 16)}-${String(job.state.terminalRecovery.failureFingerprint).slice(0, 32)}`
      : materializationFollowupToken || qualityGapFollowupToken);
    // Build-1 metadata is explicit and inherited only from the current stage/job
    // envelope. Legacy jobs remain unscoped; a caller that declares Build-1
    // execution must carry the corresponding Astra authority into every child
    // workflow order before any reasoning adapter can be reached.
    const build1Envelope = {
      ...(stage && typeof stage === "object" ? stage : {}),
      ...(job || {}),
      stage: stage?.id || stage?.stage || stage || null,
      ...((stage?.inputs || job?.inputs) ? {inputs: {...(stage?.inputs || {}), ...(job?.inputs || {})}} : {}),
    };
    const stageBuild1 = normalizeBuild1Envelope(stage || {}), jobBuild1 = normalizeBuild1Envelope(job || {});
    const anyBuild1Semantics = [stage, job].some(level => isBuild1LikeTask(level || {}) || isBuild1Scoped(level || {}));
    if (anyBuild1Semantics && [stageBuild1, jobBuild1].some(envelope => envelope.workOrderIdMalformed)) {
      return {ok: false, classification: "build1-authority-invalid", code: "BUILD1_AUTHORITY_TARGET", providerCalls: 0, error: "Build-1 envelope declares a malformed work-order id alias"};
    }
    const declaredWorkers = [stageBuild1, jobBuild1]
      .flatMap(envelope => envelope.workerAliases || [envelope.effectiveWorkerModel || envelope.build1WorkerModel].filter(Boolean));
    if (anyBuild1Semantics && declaredWorkers.some(worker => !isAllowedBuild1Worker(worker))) {
      return {ok: false, classification: "build1-authority-invalid", code: "BUILD1_WORKER_FORBIDDEN", providerCalls: 0, error: "Build-1 envelope declares a forbidden worker model"};
    }
    if (anyBuild1Semantics && [stageBuild1, jobBuild1].some(envelope => envelope.workOrderIdConflict || envelope.buildScopeConflict || envelope.buildScopeEmpty || envelope.buildScopeMalformed || envelope.build1AuthorityRequiredMalformed || envelope.build1AuthorityRequiredConflict || envelope.build1AuthorityMalformed || envelope.build1AuthorityConflict || envelope.build1WorkerModelMalformed || envelope.build1WorkerModelConflict || envelope.providerMalformed || envelope.providerConflict || envelope.workOrderIdMalformed || envelope.providerAliases.some(value => value !== "agent-space"))) {
      return {ok: false, classification: "build1-authority-invalid", code: "BUILD1_SCOPE_CONFLICT", providerCalls: 0, error: "Build-1 stage/job envelope declares conflicting aliases"};
    }
    // Validate the real job -> stage hierarchy before projecting or claiming
    // any child work order.  Stage-first selection must not erase a scoped job.
    const levelConflict = build1InheritanceConflict(job || {}, stage || {});
    if (levelConflict) return {ok: false, classification: "build1-authority-invalid", code: /forbidden worker/i.test(levelConflict) ? "BUILD1_WORKER_FORBIDDEN" : "BUILD1_SCOPE_CONFLICT", providerCalls: 0, error: levelConflict};
    const build1ParentLike = [stage, job].some(level => isBuild1LikeTask(level || {}));
    const build1Marker = [stage, job].some(level => isBuild1LikeTask(level || {}) && !isBuild1Scoped(level || {}));
    const build1Context = {
      buildScope: stageBuild1.buildScope ?? jobBuild1.buildScope,
      build1AuthorityRequired: stageBuild1.build1AuthorityRequired ?? jobBuild1.build1AuthorityRequired,
      build1Authority: stageBuild1.build1Authority ?? jobBuild1.build1Authority,
      build1WorkerModel: stageBuild1.build1WorkerModel ?? jobBuild1.build1WorkerModel,
      inputHashes: stageBuild1.inputHashes ?? jobBuild1.inputHashes,
      build1Marker: build1Marker || (build1ParentLike && !isBuild1Scoped(build1Envelope)),
    };
    let workflowStore;
    try {
      workflowStore = this.withLeaseOwnership(dir, () => syncWorkflowWorkOrders({
        root: this.root,
        episode: job.episode,
        jobId: job.jobId,
        stage: stage.id || stage.stageRunnerName || "workflow",
        workflow: contract.workflow,
        recoveryToken,
        recoveryIdentity: exactWorkflowIdentity || consumedMaterializationWorkflowIdentity,
        ...build1Context,
        currentLeaseId: this.leaseId,
        at: this.now(),
      }));
    } catch (error) {
      if (error?.code === "SUPERVISOR_LEASE_LOST") return leaseLostResult(error);
      if (String(error?.code || "").startsWith("BUILD1_")) {
        // Planning/synchronization rejects before a durable row exists. Return the
        // original typed authority code so the outer supervisor can persist the
        // parent failed-nonretryable boundary without creating a misleading order.
        return {
          ok: false,
          classification: "build1-authority-invalid",
          code: error.code,
          error: error.message,
          providerCalls: 0,
        };
      }
      throw error;
    }
    const workflowStage = stage.id || stage.stageRunnerName || "workflow";
    const workflowRows = Object.values(workflowStore.orders)
      .filter(order => order.type === "RUN_STAGE_WORKFLOW" && order.stage === workflowStage &&
        (recoveryToken ? order.inputs?.recoveryToken === recoveryToken : !order.inputs?.recoveryToken));
    const rowsByStep = new Map();
    for (const row of workflowRows) {
      const key = String(row.inputs?.stepId || "");
      const rows = rowsByStep.get(key) || [];
      rows.push(row);
      rowsByStep.set(key, rows);
    }
    const duplicateBuild1Rows = hasDuplicateBuild1WorkflowRows(workflowRows);
    if (duplicateBuild1Rows) {
      return {ok: false, classification: "build1-authority-invalid", code: "BUILD1_AUTHORITY_TARGET", providerCalls: 0, error: "Build-1 workflow has duplicate durable rows for one step; refusing ambiguous authority-target mixing"};
    }
    const workflowOrders = new Map(workflowRows.map(order => [String(order.inputs?.stepId || ""), order]));
    const workflowOwner = `autopilot-supervisor-${this.processId}`;
    for (const step of contract.workflow) {
      const stepId = step.id || `step-${contract.workflow.indexOf(step) + 1}`;
      const workflowOrder = workflowOrders.get(String(stepId));
      if (!workflowOrder) return {ok: false, classification: "engineering-repair-required", error: `workflow order missing for ${stepId}`};
      const currentOrder = loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId}).orders[workflowOrder.id];
      if (!currentOrder) return {ok: false, classification: "engineering-repair-required", error: `workflow order disappeared for ${stepId}`};
      const inheritanceConflict = build1InheritanceConflict(build1Envelope, step) || build1InheritanceConflict(currentOrder, step);
      if (inheritanceConflict) return {ok: false, classification: "build1-authority-invalid", code: "BUILD1_SCOPE_CONFLICT", providerCalls: 0, error: inheritanceConflict, step: stepId, orderId: currentOrder.id};
      const declaredStepBuild1 = normalizeBuild1Envelope(step);
      const declaredCurrentBuild1 = normalizeBuild1Envelope(currentOrder);
      const build1WorkflowPath = [step, build1Envelope, currentOrder].some(level => isBuild1LikeTask(level || {}) || isBuild1Scoped(level || {}));
      if (build1WorkflowPath && (declaredStepBuild1.workOrderIdConflict || declaredCurrentBuild1.workOrderIdConflict)) {
        return {ok: false, classification: "build1-authority-invalid", code: "BUILD1_AUTHORITY_TARGET", providerCalls: 0, error: "workflow work-order id aliases conflict", step: stepId, orderId: currentOrder.id};
      }
      const declaredOrderIds = [...declaredStepBuild1.workOrderIdAliases, ...declaredCurrentBuild1.workOrderIdAliases];
      if (build1WorkflowPath && declaredOrderIds.some(value => value !== String(currentOrder.id))) {
        return {ok: false, classification: "build1-authority-invalid", code: "BUILD1_AUTHORITY_TARGET", providerCalls: 0, error: "declared workflow work-order id does not match the durable current row", step: stepId, orderId: currentOrder.id};
      }
      const effectiveStep = {
        ...step,
        ...(step.buildScope === undefined && currentOrder.buildScope !== undefined ? {buildScope: currentOrder.buildScope} : {}),
        ...(step.build1AuthorityRequired === undefined && currentOrder.build1AuthorityRequired !== undefined ? {build1AuthorityRequired: currentOrder.build1AuthorityRequired} : {}),
        ...(step.build1Authority === undefined && currentOrder.build1Authority ? {build1Authority: currentOrder.build1Authority} : {}),
        ...(step.build1WorkerModel === undefined && currentOrder.build1WorkerModel ? {build1WorkerModel: currentOrder.build1WorkerModel} : {}),
        ...(step.inputHashes === undefined && currentOrder.inputHashes && Object.keys(currentOrder.inputHashes).length ? {inputHashes: currentOrder.inputHashes} : {}),
        ...(step.executionOnly === undefined && (currentOrder.executionOnly === true || currentOrder.inputs?.executionOnly === true) ? {executionOnly: true} : {}),
        ...(step.localSolForbidden === undefined && (currentOrder.localSolForbidden === true || currentOrder.inputs?.localSolForbidden === true) ? {localSolForbidden: true} : {}),
        ...(step.provider === undefined && currentOrder.provider !== undefined ? {provider: currentOrder.provider} : {}),
        ...(step.adapter === undefined && currentOrder.adapter !== undefined ? {adapter: currentOrder.adapter} : {}),
        ...(step.workerOrchestration === undefined && currentOrder.workerOrchestration ? {workerOrchestration: currentOrder.workerOrchestration} : {}),
        ...(step.model === undefined && currentOrder.model !== undefined ? {model: currentOrder.model} : {}),
        workOrderId: currentOrder.id,
      };
      // A durable completed unit is the restart checkpoint. Never rerun it merely because the
      // outer stage was interrupted after the package boundary.
      if (currentOrder.status === WorkOrderState.COMPLETED) {
        let reusable = null;
        try {
          reusable = workflowStepCheckpointState({root: this.root, stage, step, order: currentOrder, episode: job.episode, requireOutputBinding: false});
        } catch (error) {
          reusable = {ok: false, reason: `workflow completion output validation failed: ${error.message}`};
        }
        if (!reusable?.ok) {
          const error = `workflow completed order ${currentOrder.id} is not reusable: ${reusable?.reason || "declared output contract is not satisfied"}`;
          return {ok: false, status: "workflow-output-missing", classification: "workflow-output-missing", error, step: stepId, orderId: currentOrder.id};
        }
        if (effectiveStep.kind === "producer" && effectiveStep.artifact) lastArtifactAuthor = effectiveStep;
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
        this.withLeaseOwnership(dir, () => claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: workflowOrder.id, owner: workflowOwner, leaseId: this.leaseId}));
      } catch (error) {
        if (error?.code === "SUPERVISOR_LEASE_LOST") return leaseLostResult(error);
        if (String(error?.code || "").startsWith("BUILD1_")) {
          // claimWorkOrder durably records an invalid Build-1 row as BLOCKED before
          // throwing. Convert that controlled rejection into a typed workflow result so
          // the outer supervisor persists the parent failed-nonretryable boundary rather
          // than leaking an exception that can strand the run or trigger a blind retry.
          return {
            ok: false,
            classification: "build1-authority-invalid",
            code: error.code,
            error: error.message,
            providerCalls: 0,
            step: stepId,
            orderId: workflowOrder.id,
          };
        }
        return {ok: false, classification: "workflow-order-claim-failed", error: error.message};
      }
      let stepOutcome = null;
      try {
      if (!this.heartbeat(dir)) return leaseLostResult(supervisorLeaseLostError());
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
        return {
          ok: false,
          classification: "engine-not-ready",
          error: error.message,
        };
      }
      if (step.packageScript) {
        if (step.packageScript === "media:review:llm") {
          stepEnv.WASSUP_DOC_JOB_ID = String(job.jobId || "");
          const exactContinuation = job.state?.terminalRecovery?.reason === S15_EXACT_CONTINUATION_REASON;
          const continuationRecovery = !exactContinuation && (["bounded S15 targeted source replenishment", "bounded S15 targeted source replenishment continuation", "bounded S15 targeted source review continuation"].includes(job.state?.terminalRecovery?.reason) ||
            job.state?.qualityGapRecovery?.targetedSourceReplenishmentContinuation?.status === "completed")
            ? readTargetedSourceReplenishmentRecovery(this.root, TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE)
            : null;
          // The exact continuation owns its full current-batch marker. Do not call the
          // targeted-source reconciler in that mode: its implicit recovery lookup would
          // rebind the marker to the older three-name source frontier.
          const exactTargetedFrontier = exactContinuation
            ? {active: false}
            : reconcileTargetedSourceReviewFrontier({root: this.root, episode: job.episode, recovery: continuationRecovery || undefined});
          if (exactTargetedFrontier?.blocked) {
            return {ok: false, classification: "blocked-recovery-evidence", error: exactTargetedFrontier.reason};
          }
          if (exactTargetedFrontier?.active) {
            exactTargetedFrontierActive = true;
            // The execution map's normal --all route is safe only when no exact targeted
            // replenishment frontier is active. Force the canonical reviewer onto the
            // re-bound marker; the reviewer separately enforces the candidate IDs.
            args = args.filter(value => value !== "--all");
            if (!args.includes("--frontier")) args.push("--frontier");
          }
          if (exactContinuation) {
            args = args.filter(value => value !== "--all");
            if (!args.includes("--frontier")) args.push("--frontier");
          }
        }
        if (step.packageScript === "media:review:llm" && job.state?.deferredWorker?.status === "deferred-rate-limit") {
          // Restore a marker lost at an interrupted package boundary before launching S15 again;
          // otherwise an eligible provider defer would fall back to an ordinary --all review.
          const restored = restoreMediaReviewTransportFrontier(this.root, {episode: job.episode, deferredAt: job.state.deferredWorker.recordedAt, nowMs: this.now()});
          if (!restored && !mediaReviewDeferEvidence(this.root, {episode: job.episode})) {
            return {ok: false, classification: "blocked-recovery-evidence", error: "S15 transport defer has no reconstructable current-batch sparse frontier; refusing ordinary review replay"};
          }
        }
        const leaseBeforePackage = revalidateLease();
        if (leaseBeforePackage) return leaseBeforePackage;
        let result = this.executor.runPackage({
          root: this.root,
          episode: job.episode,
          stage,
          step,
          script: step.packageScript,
          args,
          env: stepEnv,
        });
        const leaseAfterPackage = revalidateLease();
        if (leaseAfterPackage) return leaseAfterPackage;
        if (!result?.ok && result?.classification === "provider-retryable" && (result?.status === 75 || result?.exitCode === 75 || result?.result?.status === 75) && step.packageScript === "media:review:llm") {
          const defer = mediaReviewDeferEvidence(this.root, {episode: job.episode});
          if (defer) result = {...result, deferClass: defer.deferClass, transportRetryNames: defer.retryNames, transportBatchHash: defer.batchHash, frontierSha256: defer.frontierSha256};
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
            // Keep the parent stage identity on the bounded repair invocation. The
            // internal work-order id is intentionally unique, but the task still
            // belongs to the same Sxx producer contract and exact qualification fixture.
            {id: stage.id || stage.stageRunnerName || "workflow", persistentSupervisor: {workflow: [repairStep]}}, job, dir, policy,
          );
          if (repair?.status === "deferred-rate-limit") return repair;
          if (!repair?.ok) return {ok: false, ...repair};
          const changed = repair.reasoningRuns?.flatMap(run => run.changedFiles || []) || [];
          if (!changed.length) {
            return {ok: false, classification: "episode-repairable", error: "validator repair made no declared artifact change"};
          }
          const leaseBeforeRetry = revalidateLease();
          if (leaseBeforeRetry) return leaseBeforeRetry;
          const retry = this.executor.runPackage({
            root: this.root, episode: job.episode, stage, step, script: step.packageScript, args, env: stepEnv,
          });
          const leaseAfterRetry = revalidateLease();
          if (leaseAfterRetry) return leaseAfterRetry;
           if (!retry?.ok) return {ok: false, ...retry};
           let retryCompletionState = null;
           try {
             retryCompletionState = workflowStepCheckpointState({root: this.root, stage, step, order: currentOrder, episode: job.episode, requireOutputBinding: false});
           } catch (error) {
             retryCompletionState = {ok: false, reason: `workflow validator-repair output validation failed: ${error.message}`};
           }
           if (!retryCompletionState?.ok) {
             const error = `workflow validator repair ${stepId} reported success without satisfying its durable output contract: ${retryCompletionState?.reason || "declared output contract is not satisfied"}`;
             stepOutcome = {ok: false, classification: "workflow-output-missing", error};
             return {ok: false, status: "workflow-output-missing", classification: "workflow-output-missing", error, step: stepId, orderId: workflowOrder.id, targetedSourceFrontierActive: exactTargetedFrontierActive};
           }
           runs.push({kind: "episode-artifact-repair", step: step.id, validator: step.packageScript, reasoningRuns: repair.reasoningRuns, changedFiles: changed});
           stepOutcome = {ok: true, result: {kind: "episode-artifact-repair", step: stepId, packageScript: step.packageScript, changedFiles: changed}};
           continue;
         }
         if (!result?.ok) {
           if (result?.status === "deferred-rate-limit" || result?.classification === "provider-retryable") stepOutcome = {status: "deferred-rate-limit", nextEligibleAt: result.nextEligibleAt || nextProviderEligibleAt(this.root, {explicitAt: result.nextEligibleAt, provider: result.provider, nowMs: this.now(), providerlessAttempt: 1}), reason: result.reason || result.error};
           return { ok: false, ...result, targetedSourceFrontierActive: exactTargetedFrontierActive };
         }
          let completionState = null;
          try {
            completionState = workflowStepCheckpointState({root: this.root, stage, step, order: currentOrder, episode: job.episode, requireOutputBinding: false});
          } catch (error) {
            completionState = {ok: false, reason: `workflow package output validation failed: ${error.message}`};
          }
          if (!completionState?.ok) {
            const error = `workflow package ${stepId} reported success without satisfying its durable output contract: ${completionState?.reason || "declared output contract is not satisfied"}`;
            stepOutcome = {ok: false, classification: "workflow-output-missing", error};
            return {ok: false, status: "workflow-output-missing", classification: "workflow-output-missing", error, step: stepId, orderId: workflowOrder.id, targetedSourceFrontierActive: exactTargetedFrontierActive};
          }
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
      let task;
      try {
        task = taskFor(effectiveStep, stage, job, dir, model, this.root);
      } catch (error) {
        if (!String(error?.code || "").startsWith("BUILD1_")) throw error;
        // Authority rejection is a typed pre-provider stop.  Preserve its code
        // through the work-order failure record and never allow the generic
        // OpenCode route or an automatic retry to substitute for Build-1.
        stepOutcome = {
          ok: false,
          classification: "build1-authority-invalid",
          code: error?.code || "BUILD1_AUTHORITY_INVALID",
          error: error?.message || "Build-1 authority rejected",
          providerCalls: 0,
        };
        return {ok: false, classification: stepOutcome.classification, code: stepOutcome.code, error: stepOutcome.error, providerCalls: 0, step: stepId, orderId: workflowOrder.id};
      }
      const inputEnvelope=inputEvidenceEnvelope(this.root,step.inputs || [],job.episode);
      task.inputEvidence=inputEnvelope.evidence;
      task.requiresFileAccess=inputEnvelope.requiresFileAccess;
      task.embeddedInputBytes=inputEnvelope.embeddedBytes;
      const currentStageRunId = process.env.STAGE_RUN_ID,
        isolateParentHeartbeat = validStageRunId(currentStageRunId),
        controlBefore = isolateParentHeartbeat ? controlPlaneObservation(this.root,currentStageRunId) : null;
      if (isolateParentHeartbeat && !controlBefore) return {ok:false,classification:"engineering-repair-required",error:"current parent stage control-plane provenance cannot be observed",changedFiles:[]};
      const beforeObserved = this.observeChanges ? this.observeChanges("before", task) : snapshotFiles(this.root),
        before = isolateParentHeartbeat ? snapshotReasoningFiles(this.root,currentStageRunId,controlBefore,beforeObserved) : beforeObserved;
      const leaseBeforeReasoning = revalidateLease();
      if (leaseBeforeReasoning) return leaseBeforeReasoning;
      const result = this.reasoningAdapter.run(task);
      const leaseAfterReasoning = revalidateLease();
      if (leaseAfterReasoning) return leaseAfterReasoning;
      const deferredResult = result?.status === "deferred-rate-limit";
      if (!result?.ok && !deferredResult) return { ok: false, ...result };
      const proposalCheck = deferredResult ? {ok:true} : (result?.proposal ? validateArtifactProposal({root:this.root,task,result}) : {ok:true});
      if (!proposalCheck.ok) return {ok:false,classification:"episode-repairable",error:proposalCheck.error,changedFiles:[]};
      let controlAfter = isolateParentHeartbeat ? controlPlaneObservation(this.root,currentStageRunId) : null;
      if (isolateParentHeartbeat && !controlAfter) return {ok:false,classification:"engineering-repair-required",error:"current parent stage control-plane provenance cannot be observed",changedFiles:changedFiles(before,snapshotFiles(this.root))};
      const afterObserved = this.observeChanges ? this.observeChanges("after", task) : snapshotFiles(this.root),
        after = isolateParentHeartbeat ? snapshotReasoningFiles(this.root,currentStageRunId,controlAfter,afterObserved) : afterObserved;
      let changed = changedFiles(before, after);
      const sidecars = validateReasoningSidecars({root: this.root, task, result, changedFiles: changed});
      if (!sidecars.ok) return {ok: false, classification: "engineering-repair-required", error: "reasoning sidecar provenance is invalid", changedFiles: changed};
      changed = changed.filter(file => !sidecars.paths.includes(norm(file)));
      if (isolateParentHeartbeat) changed = removeVerifiedCurrentStageHeartbeat({root:this.root,runId:currentStageRunId,before:controlBefore,after:controlAfter,changed});
      const infrastructure=removeVerifiedWorkerInfrastructure({root:this.root,result,before:beforeObserved,after:afterObserved,changed});
      if(!infrastructure.ok) return {ok:false,classification:"engineering-repair-required",error:infrastructure.error,changedFiles:changed};
      changed=infrastructure.changed;
      const allowed = new Set(task.allowedArtifacts.map(norm));
      const forbidden = changed.filter((file) => !allowed.has(norm(file)));
      if (forbidden.length) {
        return {
          ok: false,
          classification: forbidden.some(isProtectedPath)
            ? "engineering-repair-required"
            : "episode-repairable",
          error:
            "reasoning changed files outside its declared writable artifact scope",
          changedFiles: changed,
          unauthorized: forbidden,
        };
      }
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
      if (task.kind === "producer" && task.allowedArtifacts.length) lastArtifactAuthor = step;
      stepOutcome = {ok: true, result: {kind: "reasoning", step: stepId, runId: task.runId, changedFiles: changed}};
    } finally {
        try {
          this.withLeaseOwnership(dir, () => {
            const current = loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId}).orders[workflowOrder.id];
            if (current?.status !== WorkOrderState.CLAIMED) return;
            if (stepOutcome?.status === "deferred-rate-limit") {
              deferWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: workflowOrder.id, owner: workflowOwner, leaseId: this.leaseId, nextEligibleAt: stepOutcome.nextEligibleAt || new Date(this.now() + 5 * 60 * 1000).toISOString(), reason: stepOutcome.reason || "workflow step deferred"});
            } else if (stepOutcome?.ok) {
              completeWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: workflowOrder.id, owner: workflowOwner, leaseId: this.leaseId, result: stepOutcome.result || {ok: true}, evidence: []});
            } else {
              const failureCode = stepOutcome?.code ? `${stepOutcome.code}: ` : "";
              failWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: workflowOrder.id, owner: workflowOwner, leaseId: this.leaseId, classification: stepOutcome?.classification || "workflow-step-failed", message: `${failureCode}${stepOutcome?.error || "workflow step exited before durable completion"}`});
            }
          });
        } catch (error) {
          if (error?.code !== "SUPERVISOR_LEASE_LOST") throw error;
        }
      }
    }
    return { ok: true, reasoningRuns: runs };
  }
  complete(dir, job, policy) {
    let complete;
    try {
      complete = validateProjectClose(this.root, job.episode);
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
    const target = path.join(this.paths(policy).completed, path.basename(dir));
    try {
      this.withLeaseOwnership(dir, () => {
        this.persistOwned(dir, job, { status: "completed", completion }, {productionClose: complete});
        fs.mkdirSync(path.dirname(target), { recursive: true });
        if (!fs.existsSync(target)) fs.renameSync(dir, target);
        this.leaseId = null;
      });
    } catch (error) {
      if (error?.code === "SUPERVISOR_LEASE_LOST") return {ok: false, error: error.message, classification: "supervisor-lease-lost"};
      throw error;
    }
    return { ok: true, completion };
  }
  inspectJobs({episode = null, jobId = null, includeCompleted = false} = {}) {
    const policy = readPolicy(this.root), paths = this.paths(policy), requestedEpisode = episode ? String(episode).toUpperCase() : null, requestedJobId = jobId ? String(jobId) : null, jobs = [];
    const roots = [["active", paths.active], ["inbox", paths.inbox], ...(includeCompleted ? [["completed", paths.completed]] : [])];
    for (const [location, base] of roots) {
      if (!fs.existsSync(base)) continue;
      for (const entry of fs.readdirSync(base, {withFileTypes:true}).filter(x => x.isDirectory() && !x.name.startsWith(".")).sort((a,b)=>a.name.localeCompare(b.name))) {
        const dir = path.join(base, entry.name);
        try {
          const job = json(path.join(dir, "job.json"));
          if (!includeCompleted && job?.state?.status === "completed") continue;
          if (requestedEpisode && String(job?.episode || "").toUpperCase() !== requestedEpisode) continue;
          if (requestedJobId && String(job?.jobId || "") !== requestedJobId) continue;
          const lease = this.inspectLease(dir, policy), leaseOwner = lease.owner || null;
          jobs.push({location, jobDir:dir, job, leaseOwner, lease});
        } catch {}
      }
    }
    return {schemaVersion: 1, policy, jobs};
  }
  inspectBoundary({episode = null, jobId = null} = {}) {
    const inspection = this.inspectJobs({episode, jobId}), {policy} = inspection;
    const candidates = inspection.jobs.filter(row => row.location !== "completed");
    if ((episode || jobId) && candidates.length > 1) throw new Error(`multiple unfinished jobs match autonomous inspection scope ${jobId || String(episode).toUpperCase()}`);
    const selected = candidates[0];
    if (!selected) return {boundary:null, stage:null, job:null, jobDir:null, policy};
    const {jobDir:dir, job, leaseOwner, lease} = selected, map = json(path.join(this.root, "production", "EXECUTION_MAP.json"));
    const boundary = job.episode ? this.executor.resolve({root:this.root, episode:job.episode, map}) : null;
    return {boundary, stage:boundary, job, jobDir:dir, policy, map, leaseOwner, lease, instanceId:this.instanceId};
  }
  run({ dryRun = false, stopBefore = null, relinquishOnEngineNotReady = false, episode = null, jobId = null } = {}) {
    const policy = readPolicy(this.root),
      claim = this.claim(policy, {episode, jobId});
    if (!claim) return { status: "idle" };
    if (typeof claim !== "string") return claim;
    const dir = claim;
    if (!this.acquireLease(dir, null, policy)) return { status: "leased" };
    let job;
    let exactSuccessorProjection = null;
    try {
      job = json(path.join(dir, "job.json"));
      if (job.state?.status === "failed-nonretryable") {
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
        const recoveryAnchor = eligibility.activatedExactResume?.typedFailure || eligibility.workflowClaimFailureCompatibility?.failure || previous;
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
            consumedMaterializationRecovery: eligibility.consumedMaterializationRecovery || null,
            workflowClaimFailureCompatibility: workflowClaimFailureSeal,
          },
          // A prior one-shot recovery may have completed under an older failure fingerprint.
          // Clear its progress when this newer terminal authority is claimed; otherwise the
          // supervisor can skip the newly declared recovery route and retry the failed stage
          // directly. The history remains preserved above, while this progress belongs only to
          // the current terminal-recovery attempt.
          terminalRecoveryProgress: eligibility.activatedExactResume ? (job.state?.terminalRecoveryProgress || null) : null,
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
    // A solver-circuit residual is a distinct exact source-deficiency boundary. Compile its
    // fresh per-recovery source DAG before any legacy successor/bootstrap path can inspect the
    // broad gap file. This control-plane transition performs no source/provider call.
    if (!dryRun && job.episode === S15_RECOVERY_CONTINUATION_EPISODE && legacyGroceryEp002RecoveryScopeEligible({root: this.root, episode: job.episode}) && job.state?.lastProgressStage === "S14" &&
        job.state?.deferredWorker?.status === "deferred-exact-solver-circuit" &&
        job.state?.qualityGapRecovery?.typedRecovery?.status === "solver-residual-circuit" &&
        !job.state?.terminalRecoveryProgress?.sourceDeficiencySuccessorCompiledAt) {
      const sourceSuccessor = this.compileS15SolverSourceDeficiencySuccessor({dir, job});
      if (!sourceSuccessor?.eligible) {
        this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: sourceSuccessor?.reason || "exact S15 source-deficiency successor could not be compiled", recordedAt: this.timestamp()}});
        return {status: "repair-required", stage: "S15", reason: "s15-source-deficiency-successor-compilation-failed", error: sourceSuccessor?.reason};
      }
      job = json(path.join(dir, "job.json"));
    }
    // Once the source-deficiency successor is compiled it owns this S15 boundary. Do not let
    // the legacy exact continuation/bootstrap path inspect or execute the old activated frontier
    // while the fresh source DAG is pending. This mode is persisted in progress and therefore
    // remains authoritative after restart; source/provider transmission stays closed here.
    if (!dryRun && job.state?.terminalRecoveryProgress?.sourceDeficiencySuccessorCompiledAt) {
      const sourceDag = this.executeS15SolverSourceDeficiencyDag({dir, job});
      if (!sourceDag?.handled) {
        this.persist(dir, job, {status: "repair-required", failure: {classification: "blocked-recovery-evidence", stage: "S15", message: sourceDag?.reason || "source-deficiency successor DAG is not runnable", recordedAt: this.timestamp()}});
        return {status: "repair-required", stage: "S15", reason: "s15-source-deficiency-successor-dag-invalid", error: sourceDag?.reason};
      }
      // Source work is intentionally terminal once its exact new-only solver completes.  The
      // global S15 state still has a separate current-batch residual, so hand it to the sealed
      // restored-residual planner before returning.  This transition is idempotent and remains
      // transmission-closed; it must never fall through to the historical bb48198 continuation.
      if (sourceDag.status === "s15-source-deficiency-solver-complete") {
        const residualHandoff = this.handoffS15SourceSolverCompleteToRestoredResidual({dir, job, manifestPath: sourceDag.manifestPath});
        if (!residualHandoff?.handled) {
          const currentJob = (() => { try { return json(path.join(dir, "job.json")); } catch { return job; } })();
          this.persist(dir, currentJob, {status: "repair-required", failure: {classification: "blocked-recovery-evidence", stage: "S15", message: residualHandoff?.reason || "current-batch restored residual handoff is not runnable", recordedAt: this.timestamp()}});
          return {status: "repair-required", stage: "S15", reason: "s15-source-deficiency-residual-handoff-invalid", error: residualHandoff?.reason, classification: residualHandoff?.classification};
        }
        if (residualHandoff.continuationManifestPath) {
          const continuation = this.consumeS15CurrentBatchContinuation({dir, job: json(path.join(dir, "job.json")), manifestPath: residualHandoff.continuationManifestPath});
          if (!continuation?.handled) {
            const currentJob = (() => { try { return json(path.join(dir, "job.json")); } catch { return job; } })();
            this.persist(dir, currentJob, {status: "repair-required", failure: {classification: "blocked-recovery-evidence", stage: "S15", message: continuation?.reason || "current-batch continuation work order is not runnable", recordedAt: this.timestamp()}});
            return {status: "repair-required", stage: "S15", reason: "s15-current-batch-continuation-invalid", error: continuation?.reason, classification: continuation?.classification};
          }
          return {status: continuation.status, stage: "S15", workerCalls: continuation.workerCalls || 0, providerCalls: continuation.providerCalls || 0, networkRequests: continuation.networkRequests || 0, manifestPath: residualHandoff.manifestPath, continuationManifestPath: continuation.continuationManifestPath, summaryPath: continuation.summaryPath || residualHandoff.summaryPath, summarySha256: continuation.summarySha256 || residualHandoff.summarySha256, planIdentity: continuation.planIdentity || residualHandoff.planIdentity, counts: continuation.counts || residualHandoff.counts, exactMissingUnits: residualHandoff.exactMissingUnits, continuationStatus: continuation.continuationStatus, idempotent: residualHandoff.idempotent === true && continuation.idempotent === true, transmissionOpened: false};
        }
        return {status: residualHandoff.status, stage: "S15", workerCalls: residualHandoff.workerCalls || 0, providerCalls: residualHandoff.providerCalls || 0, networkRequests: residualHandoff.networkRequests || 0, manifestPath: residualHandoff.manifestPath, summaryPath: residualHandoff.summaryPath, summarySha256: residualHandoff.summarySha256, planIdentity: residualHandoff.planIdentity, counts: residualHandoff.counts, exactMissingUnits: residualHandoff.exactMissingUnits, idempotent: residualHandoff.idempotent === true, transmissionOpened: false};
      }
      return {status: sourceDag.status, stage: "S15", workerCalls: sourceDag.workerCalls || 0, providerCalls: sourceDag.providerCalls || 0, manifestPath: sourceDag.manifestPath, sourceReadyCount: sourceDag.sourceReadyCount || 0, frontierReady: sourceDag.frontierReady || false, frontierRows: sourceDag.frontierRows || 0};
    }
    // Bootstrap the exact successor manifest for a sealed current-batch S15 failure. This is
    // deliberately before activation: the manifest and work-order DAG are produced from the
    // live candidate/gap/artifact hashes, then the ordinary transmission and activation checks
    // below decide whether the provider lane may run.
    if (!dryRun && job.state?.terminalRecovery?.reason === S15_EXACT_SUCCESSOR_DAG_REASON && !job.state?.terminalRecoveryProgress?.successorCompiledAt) {
      const qualityGapFile = path.resolve(this.root, job.state?.qualityGapRecovery?.gapFile || "assets/history/_review/shortlist_gaps.json");
      const currentGap = (() => { try { return readJson(qualityGapFile); } catch { return null; } })();
      const candidateSheet = (() => { try { return readJson(path.join(this.root, "assets/history/_review/candidates.json")); } catch { return null; } })();
      const candidateItems = candidateSheet?.items || {};
      const typedQueues = exactSuccessorProjection?.typedQueues || buildTypedReviewGapQueues(currentGap?.gaps || [], candidateItems);
      const activeBatchHash = currentGap?.batchHash || candidateSheet?.batchHash || job.state?.qualityGapRecovery?.batchHash || null;
      if (!activeBatchHash || candidateSheet?.batchHash !== activeBatchHash || !(typedQueues.ambiguousReview?.length || typedQueues.actionWindow?.length)) {
        this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: "exact S15 successor DAG requires the current non-empty typed frontier", recordedAt: this.timestamp()}});
        return {status: "repair-required", stage: "S15", reason: "exact-s15-successor-frontier-invalid"};
      }
      try {
        // A stale successor receipt is immutable history.  Compile the replacement into a
        // distinct manifest path and pass the freshly classified typed queues directly so the
        // compiler cannot resurrect the old 192-row projection from typed_review_gap_recovery.
        const successorManifestPath = "assets/history/_review/typed_review_gap_recovery.successor.json";
        const currentGapSha256 = sha(qualityGapFile);
        const continuation = writeS15RecoveryContinuation({
          root: this.root,
          episode: job.episode,
          jobId: job.jobId,
          manifestPath: successorManifestPath,
          ...(exactSuccessorProjection?.manifest ? {
            recoveryId: exactSuccessorProjection.manifest.recoveryId,
            frontierDigest: exactSuccessorProjection.manifest.frontierDigest,
          } : {}),
          expectedBatchHash: activeBatchHash,
           expectedGapSha256: currentGapSha256,
           typedQueues,
           ...(exactSuccessorProjection?.exactFrontier ? {exactFrontier: exactSuccessorProjection.exactFrontier} : {}),
           providerRoute: S15_RECOVERY_PROVIDER_ROUTE,
          now: () => this.timestamp(),
        });
        const manifest = continuation.manifest;
        const recoveryPath = path.join(this.root, "assets/history/_review/typed_review_gap_recovery.json");
        atomicJson(recoveryPath, {
          schemaVersion: 1,
          episode: job.episode,
          batchHash: activeBatchHash,
          gapSha256: sha(qualityGapFile),
          source: "supervisor-issued-typed-review-successor-dag",
          exhaustedAt: this.timestamp(),
          queues: typedQueues,
          provisionalResults: manifest.provisionalResults || [],
          workOrders: {
            path: path.relative(this.root, path.join("production", "jobs", job.jobId, "work_orders.json")).replaceAll("\\", "/"),
            orderCount: Object.keys(continuation.store.orders || {}).length,
            readyCount: Object.values(continuation.store.orders || {}).filter(order => order.stage === "S15" && order.inputs?.batchHash === activeBatchHash && order.status === "ready").length,
            frontierToken: manifest.recoveryToken,
            recoveryId: manifest.recoveryId,
            purpose: manifest.purpose,
            frontierDigest: manifest.frontierDigest,
            continuationManifest: continuation.manifestPath,
            seal: null,
          },
        });
        this.persist(dir, job, {
          status: "claimed",
          terminalRecovery: {
            ...(job.state.terminalRecovery || {}),
            reason: S15_EXACT_CONTINUATION_REASON,
            recoveryContract: S15_EXACT_CONTINUATION_CONTRACT,
            manifestPath: continuation.manifestPath,
            manifestSha256: continuation.manifestSha256,
            recoveryId: manifest.recoveryId,
            recoveryToken: manifest.recoveryToken,
            frontierDigest: manifest.frontierDigest,
            batchHash: manifest.batchHash,
          },
          terminalRecoveryProgress: {
            successorCompiledAt: this.timestamp(),
            manifestPath: continuation.manifestPath,
            manifestSha256: continuation.manifestSha256,
            recoveryId: manifest.recoveryId,
            recoveryToken: manifest.recoveryToken,
            frontierDigest: manifest.frontierDigest,
          },
          qualityGapRecovery: {
            ...(job.state.qualityGapRecovery || {}),
            batchHash: manifest.batchHash,
            typedRecovery: {
              ...(job.state.qualityGapRecovery?.typedRecovery || {}),
              status: "frontier-materialized",
              recoveryId: manifest.recoveryId,
              recoveryToken: manifest.recoveryToken,
              manifestPath: continuation.manifestPath,
              manifestSha256: continuation.manifestSha256,
              frontierDigest: manifest.frontierDigest,
              reviewScope: "exact-recovery-continuation",
              recordedAt: this.timestamp(),
            },
            recoveryFile: path.relative(this.root, recoveryPath).replaceAll("\\", "/"),
            aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED",
          },
        });
        job = json(path.join(dir, "job.json"));
      } catch (error) {
        this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: `exact S15 successor DAG compilation failed: ${error.message}`, recordedAt: this.timestamp()}});
        return {status: "repair-required", stage: "S15", reason: "exact-s15-successor-dag-compilation-failed"};
      }
    }
    // Activate the exact manifest only after the terminal receipt is durable. This keeps the
    // old sealed typed_review_gap_recovery.json immutable and makes the current continuation
    // visible through supervisor-owned markers/progress. Missing transmission authority parks
    // the typed continuation without invoking a provider or falling back to --all.
    if (!dryRun && job.state?.terminalRecovery?.reason === S15_EXACT_CONTINUATION_REASON && !job.state?.terminalRecoveryProgress?.activatedAt) {
      const authority = readTerminalRepairAuthority(this.root, {gitHead: this.gitHead});
      const transmission = s15CandidateReviewTransmissionEligibility({root: this.root, episode: job.episode});
      const checked = validateExactS15Continuation({
        root: this.root,
        job,
        authority,
        manifestPath: job.state.terminalRecovery.manifestPath,
        transmissionEligible: transmission.eligible,
      });
      if (!checked.eligible) {
        this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: checked.reason, recordedAt: this.timestamp()}});
        return {status: "repair-required", stage: "S15", reason: "exact-s15-continuation-invalid"};
      }
      // Hermetic Build-1 qualification reviews use the committed fixture oracle and must remain
      // provider-free.  Treat that exact seeded lane as locally executable here, just as the
      // ordinary typed-frontier path does; all real episodes still require explicit transmission
      // authority unless their sealed exact frontier is independently drained provider-free.
      const localNoEgress = !transmission.eligible && build1QualificationFixtureReviewNoEgressEligibility({root: this.root, episode: job.episode});
      const providerFree = !transmission.eligible && !localNoEgress?.eligible && s15ExactProviderFreeContinuationEligibility({root: this.root, manifest: checked.manifest, checked}).eligible;
      if (!transmission.eligible && !localNoEgress?.eligible && !providerFree) {
        const nextEligibleAt = new Date(this.now() + 5 * 60_000).toISOString();
        this.persist(dir, job, {
          status: "claimed",
          failure: null,
          deferredWorker: {
            status: "deferred-transmission-authorization",
            nextEligibleAt,
            provider: null,
            reason: `exact ${S15_RECOVERY_CONTINUATION_EPISODE}/S15 candidate-review transmission authorization is required before consuming the continuation`,
            authorizedProviders: transmission.authorizedProviders,
            recordedAt: this.timestamp(),
          },
          terminalRecoveryProgress: {failedStage: "S15", failedReason: "transmission-authorization-required", manifestSha256: checked.manifestSha256, recordedAt: this.timestamp()},
        });
        return {status: "deferred-transmission-authorization", stage: "S15", reason: "transmission-authorization-required", workerCalls: 0, authorizedProviders: transmission.authorizedProviders};
      }
      const markers = activateExactS15ContinuationMarkers({root: this.root, manifest: checked.manifest, evidence: checked.evidence, now: () => this.timestamp()});
      this.persist(dir, job, {
        status: "claimed",
        failure: null,
        deferredWorker: null,
        terminalRecoveryProgress: {stage: "S15", activatedAt: this.timestamp(), manifestPath: checked.manifestPath, manifestSha256: checked.manifestSha256, recoveryId: checked.manifest.recoveryId, recoveryToken: checked.manifest.recoveryToken, frontierDigest: checked.manifest.frontierDigest, markers},
        qualityGapRecovery: {
          ...(job.state?.qualityGapRecovery || {}),
          batchHash: checked.manifest.batchHash,
          typedRecovery: {
            ...(job.state?.qualityGapRecovery?.typedRecovery || {}),
            status: "frontier-materialized",
            recoveryId: checked.manifest.recoveryId,
            recoveryToken: checked.manifest.recoveryToken,
            manifestPath: checked.manifestPath,
            manifestSha256: checked.manifestSha256,
            frontierDigest: checked.manifest.frontierDigest,
            reviewScope: "exact-recovery-continuation",
            frontierFile: markers.frontierFile,
            actionFile: markers.actionFile,
            sparseReviewFile: markers.sparseReviewFile,
            recordedAt: this.timestamp(),
          },
        },
      });
      job = json(path.join(dir, "job.json"));
    }
    // A diagnostic/reconciliation pass may rewrite only metadata in the read-only dispatch
    // summary after exact activation.  Refresh that summary hash through the canonical
    // supervisor boundary, but only when the sealed pair digest/count/allocation/capability
    // partition and current artifact hashes are unchanged.  This never issues a new token or
    // widens the frontier; any identity/pair drift remains a typed repair boundary.
    if (!dryRun && job.state?.terminalRecovery?.reason === S15_EXACT_CONTINUATION_REASON && job.state?.terminalRecoveryProgress?.activatedAt) {
      const currentIdentity = exactS15WorkflowIdentity({root: this.root, job});
      if (!currentIdentity) {
        this.persist(dir, job, {status: "repair-required", failure: {classification: "blocked-recovery-evidence", stage: "S15", message: "activated exact S15 continuation workflow identity is unavailable or foreign", recordedAt: this.timestamp()}});
        return {status: "repair-required", stage: "S15", reason: "exact-s15-activated-identity-invalid"};
      }
      try {
        const manifestPath = String(job.state.terminalRecoveryProgress.manifestPath || job.state.terminalRecovery.manifestPath || "").replaceAll("\\", "/");
        const manifestFile = path.join(this.root, manifestPath);
        const manifest = json(manifestFile);
        const rebound = rebindExactS15SummarySeal({root: this.root, manifest});
        if (!rebound.ok) throw new Error(rebound.reason || "exact S15 dispatch summary seal cannot be rebound");
        if (rebound.changed) atomicJson(manifestFile, rebound.manifest);
        const manifestSha256 = sha(manifestFile);
        const receipt = job.state.terminalRecovery || {};
        const receiptNeedsRebind = String(receipt.manifestSha256 || "").toLowerCase() !== manifestSha256 || String(receipt.recoveryToken || "") !== String(currentIdentity.recoveryToken);
        if (rebound.changed || receiptNeedsRebind) {
          const progress = job.state.terminalRecoveryProgress;
          const history = [...(job.state.terminalRecoveryHistory || [])];
          if (receipt.manifestSha256 || receipt.recoveryToken) history.push({...receipt});
          this.persist(dir, job, {
            status: "claimed",
            failure: null,
            terminalRecoveryHistory: history,
            terminalRecovery: {...receipt, manifestPath, manifestSha256, ...currentIdentity},
            terminalRecoveryProgress: {...progress, manifestPath, manifestSha256, ...currentIdentity},
            qualityGapRecovery: {
              ...(job.state.qualityGapRecovery || {}),
              typedRecovery: {
                ...(job.state.qualityGapRecovery?.typedRecovery || {}),
                manifestPath,
                manifestSha256,
                ...currentIdentity,
                recordedAt: this.timestamp(),
              },
            },
          });
          job = json(path.join(dir, "job.json"));
        }
      } catch (error) {
        this.persist(dir, job, {status: "repair-required", failure: {classification: "blocked-recovery-evidence", stage: "S15", message: `exact S15 dispatch summary seal refresh failed: ${error.message}`, recordedAt: this.timestamp()}});
        return {status: "repair-required", stage: "S15", reason: "exact-s15-summary-seal-refresh-failed"};
      }
    }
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
      // Automatic episode assignment still owns its reservation before the first durable claim.
      // An explicit episode already carries its identity in the validated manifest, so write the
      // S0 claim/context first; only a genuinely prospective context-bound job needs the new
      // explicit-reservation bridge. Legacy/test continuations therefore retain their historical
      // behavior instead of being retroactively rejected for pre-existing episode artifacts.
      if (!job.episode) job.episode = this.reserve(policy, job);
      this.persist(dir, job, {
        status: "claimed",
        leaseOwner: { instanceId: this.instanceId, pid: process.pid },
      });
      job = json(path.join(dir, "job.json"));
      // Activate the new prospective bootstrap only when S0 has a trustworthy ProfilePack/intake
      // context. Legacy/unit jobs without that context retain their existing supervisor behavior
      // but can never pass final production-proof validation because context remains absent.
      const proofAtClaim = job.state?.productionProof || null,
        profileReceiptCheck = validateProfilePackReceipt(this.root),
        profileReceiptOutputs = profileReceiptCheck.ok ? Object.fromEntries((profileReceiptCheck.receipt.outputs || []).map(row => [String(row.path || "").replaceAll("\\", "/"), String(row.sha256 || "").toLowerCase()])) : {},
        observedAtClaim = Array.isArray(proofAtClaim?.stagesObserved) ? proofAtClaim.stagesObserved : [],
        bootstrapOrder = ["S01","S02","S03","S04"],
        bootstrapPrefix = observedAtClaim.length <= bootstrapOrder.length && observedAtClaim.every((stage,index) => stage === bootstrapOrder[index]),
        contextMatchesProfilePack = profileReceiptCheck.ok && proofAtClaim?.context?.channel === profileReceiptCheck.receipt.channelName && proofAtClaim?.context?.intakeProfileSha256 === profileReceiptOutputs["production/CHANNEL_PROFILE.md"] && proofAtClaim?.context?.channelIntelligenceSha256 === profileReceiptOutputs["build/intelligence/channel_profile.json"],
        freshProspective = isRealProductionProofCandidate(job) && contextMatchesProfilePack && proofAtClaim?.engine?.manifestAligned === true && proofAtClaim?.stageSequenceBreach !== true && bootstrapPrefix && (!job.state?.startupComplete || observedAtClaim.length === bootstrapOrder.length),
        bootstrapContextId = proofAtClaim?.context?.contextId || null;
      if (freshProspective && job.episode) this.reserve(policy, job);
      if (freshProspective && !observedAtClaim.includes("S01")) {
        // S01 is deliberately recoveryExcluded: it is a supervisor ownership/resume boundary,
        // not a replayable package. Record it exactly once after manifest validation, reservation,
        // lease acquisition, protected-engine binding and S0 context binding, before any S02+
        // startup package executes.
        this.persist(dir, job, {
          status: "claimed",
          lastProgressStage: "S01",
          startupBootstrap: {...(job.state?.startupBootstrap || {}), s01ObservedAt:this.timestamp(), kind:"supervisor-fresh-production-resume-v1"},
        });
        job = json(path.join(dir, "job.json"));
      }
      if (!job.state?.startupComplete) {
        if (dryRun) return { status: "planned", stage: "startup" };
        const startupEvidence =
          this.executor.startupFingerprint?.({
            root: this.root,
            jobDir: dir,
            job,
            policy,
          }) || null;
        if (
          job.state?.startupFailure?.fingerprint &&
          job.state.startupFailure.classification !== "host-resource-blocked" &&
          startupEvidence?.fingerprint === job.state.startupFailure.fingerprint
        )
          return {
            status: statusForFailure(job.state.startupFailure.classification),
            reason: "unchanged-startup-failure",
          };
        const start = this.executor.startup?.({
          root: this.root,
          jobDir: dir,
          job,
          policy,
        });
        if (!start?.ok) {
          const classification = start?.classification || "engine-not-ready",
            status = statusForFailure(classification),
            fingerprint = start?.fingerprint || startupEvidence?.fingerprint || null,
            hostResourceBlocked = classification === "host-resource-blocked",
            priorHostBlock = job.state?.blockedExternal?.kind === "startup-host-resource" ? job.state.blockedExternal : null,
            nextProbeAt = hostResourceBlocked ? new Date(this.now() + 15 * 60 * 1000).toISOString() : null;
          this.persist(dir, job, {
            status,
            failure: {
              classification,
              message: start?.error || "startup failed",
              launcher: start?.launcher || null,
            },
            startupFailure: {
              fingerprint,
              evidence: start?.evidence || startupEvidence?.evidence || null,
              classification,
              recordedAt: this.timestamp(),
            },
            ...(hostResourceBlocked ? {
              blockedExternal: {
                kind: "startup-host-resource",
                fingerprint: `startup-host-resource:${fingerprint || "unavailable"}`,
                capability: "available-memory",
                remediation: "Wait for at least 2 GiB of available memory, then let autopilot re-run S03 preflight.",
                firstSeenAt: priorHostBlock?.firstSeenAt || this.timestamp(),
                lastSeenAt: this.timestamp(),
                nextProbeAt,
              },
            } : {blockedExternal: null}),
          });
          return { status, ...(nextProbeAt ? {nextProbeAt} : {}) };
        }
        // A successful startup contract means its canonical package phases all completed. The
        // production executor runs them S02 -> S03 -> S04. Persist each checkpoint separately so
        // prospective proof is contiguous and restart-safe; a crash before startup returns success
        // records none of these inferred checkpoints and simply reruns the idempotent startup.
        if (freshProspective) {
          const completedStartupStages = Array.isArray(start?.startupStages) ? start.startupStages : [];
          if (JSON.stringify(completedStartupStages) !== JSON.stringify(["S02","S03","S04"])) {
            this.persist(dir, job, {status:"repair-required", failure:{classification:"engine-not-ready",stage:"S02",message:"fresh production startup did not attest the exact successful S02-S04 package sequence",recordedAt:this.timestamp()}});
            return {status:"repair-required",stage:"S02",reason:"fresh-startup-stage-attestation-missing"};
          }
          for (const stage of completedStartupStages) {
            if (!(job.state?.productionProof?.stagesObserved || []).includes(stage)) {
              this.persist(dir, job, {status:"claimed", lastProgressStage:stage, startupBootstrap:{...(job.state?.startupBootstrap || {}), [`${stage.toLowerCase()}ObservedAt`]:this.timestamp(), kind:"supervisor-fresh-production-resume-v1"}});
              job = json(path.join(dir, "job.json"));
            }
          }
          const startupProof = job.state?.productionProof || null;
          if (startupProof?.contextDrift === true || startupProof?.sourceDrift === true || startupProof?.context?.contextId !== bootstrapContextId) {
            this.persist(dir, job, {status:"repair-required", failure:{classification:"blocked-recovery-evidence",stage:"S04",message:"fresh production startup changed its protected engine or ProfilePack context before S04 intake reconciliation",recordedAt:this.timestamp()}});
            return {status:"repair-required",stage:"S04",reason:"fresh-startup-context-drift"};
          }
        }
        this.persist(dir, job, {
          startupComplete: true,
          startupFailure: null,
          failure: null,
          blockedExternal: null,
        });
        job = json(path.join(dir, "job.json"));
      }
      const map = json(path.join(this.root, "production/EXECUTION_MAP.json"));
      let before = this.executor.resolve({
          root: this.root,
          episode: job.episode,
          map,
        });
      if (!before)
        return this.complete(dir, job, policy).ok
          ? { status: "completed", episode: job.episode }
          : { status: "repair-required" };
      if (before.engineGate) return { status: "repair-required" };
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
        const localNoEgress = !transmission.eligible && build1QualificationFixtureReviewNoEgressEligibility({root: this.root, episode: job.episode});
        const providerFree = !transmission.eligible && !localNoEgress?.eligible && s15ExactProviderFreeContinuationEligibility({root: this.root, job}).eligible;
        if (!transmission.eligible && !localNoEgress?.eligible && !providerFree) {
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
      // The exact successor continuation is activated from a sealed S15 receipt while the
      // derived cursor may still truthfully point at S14. Rebind only this manifest-bound route
      // to the canonical S15 map boundary; never force a generic failed cursor forward.
      if (!dryRun && before.id !== "S15" && terminalRecovery?.reason === S15_EXACT_CONTINUATION_REASON &&
          terminalRecoveryProgress?.activatedAt && !recoveryProgressIsCurrent) {
        const s15Boundary = map.stages?.find(candidate => candidate.id === "S15");
        if (!s15Boundary) {
          this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: "canonical S15 cursor rebinding is unavailable", recordedAt: this.timestamp()}});
          return {status: "repair-required", stage: "S15", reason: "exact-s15-continuation-cursor-rebind-unavailable"};
        }
        before = s15Boundary;
        exactReviewContinuationRebound = true;
      }
      // The consumed materialization handoff is a fresh ordinary S15 attempt, but its
      // one-use marker has already been removed. Rebind only this exact qualification receipt
      // when the derived cursor still advertises an earlier stage; generic stale cursors remain
      // fail-closed and never get forced forward.
      if (!dryRun && before.id !== "S15" && terminalRecovery?.reason === "bounded S15 consumed materialization ordinary resume" &&
          !recoveryProgressIsCurrent) {
        const s15Boundary = map.stages?.find(candidate => candidate.id === "S15");
        if (!s15Boundary) {
          this.persist(dir, job, {status: "repair-required", failure: {classification: "engine-not-ready", stage: "S15", message: "canonical S15 cursor rebinding is unavailable", recordedAt: this.timestamp()}});
          return {status: "repair-required", stage: "S15", reason: "consumed-materialization-s15-cursor-rebind-unavailable"};
        }
        before = s15Boundary;
        exactReviewContinuationRebound = true;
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
        const priorMaterialization = job.state?.materializationRecovery || {};
        const postFrontierSealRecovery = {
          stageId: "S14",
          batchHash: postFrontierRecovery.batchHash,
          requestSha256: postFrontierRecovery.requestSha256,
          pairs: postFrontierRecovery.pairs.map(row => ({name: row.name, candidateId: row.candidateId})),
          attempts: Number(priorMaterialization.attempts || 0) + 1,
          maxAttempts: Number(priorMaterialization.maxAttempts || before.persistentSupervisor?.materializationRecovery?.maxAttempts || 1),
        };
        const qualificationNoEgress = build1QualificationFixtureReviewNoEgressEligibility({root: this.root, episode: job.episode});
        const followupSeal = sealMaterializationFollowupDispatch({root: this.root, job, stage: before, recovery: postFrontierSealRecovery,
          ...(qualificationNoEgress.eligible ? {qualification: qualificationNoEgress} : {})});
        if (!followupSeal) {
          this.persist(dir, job, {status: "repair-required", deferredWorker: null,
            failure: {classification: "engine-not-ready", stage: "S15", message: "post-frontier materialization could not establish the exact marker-bound S15 dispatch seal", recordedAt: this.timestamp()},
            terminalRecoveryProgress: {failedStage: "post-frontier-materialization-dispatch-seal"}});
          return {status: "repair-required", stage: "S15", reason: "materialization-followup-dispatch-seal-invalid"};
        }
        atomicJson(markerPath, {
          schemaVersion: 1,
          mode: "frontier",
          episode: job.episode,
          jobId: job.jobId,
          batchHash: postFrontierRecovery.batchHash,
          names: postFrontierRecovery.names,
          requestedAt: this.timestamp(),
          reviewScope: "materialization-follow-up",
          hydrateLedger: false,
          restoration: "supervisor-reconciled-post-frontier-materialization",
          recoveryId: followupSeal.recoveryId,
          frontierDigest: followupSeal.frontierDigest,
          dispatchSummaryPath: followupSeal.summaryPath,
          dispatchSummarySha256: followupSeal.summarySha256,
        });
        this.persist(dir, job, {
          status: "claimed",
          failure: null,
          deferredWorker: null,
          lastProgressStage: "S14",
          materializationRecovery: {
            stage: "S14",
            jobId: job.jobId,
            batchHash: postFrontierRecovery.batchHash,
            pairs: postFrontierRecovery.pairs.length,
            pairSet: postFrontierSealRecovery.pairs,
            requestSha256: postFrontierRecovery.requestSha256,
            attempts: postFrontierSealRecovery.attempts,
            maxAttempts: postFrontierSealRecovery.maxAttempts,
            sparseReviewFile: path.relative(this.root, markerPath).replaceAll("\\", "/"),
            reviewPending: true,
            completedAt: this.timestamp(),
            source: "supervisor-reconciled-post-frontier-materialization",
            recoveryId: followupSeal.recoveryId,
            recoveryToken: followupSeal.recoveryToken,
            frontierDigest: followupSeal.frontierDigest,
            dispatchSummaryPath: followupSeal.summaryPath,
            dispatchSummarySha256: followupSeal.summarySha256,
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
          if (typeof this.executor.refreshCursor === "function") {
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
      if (!dryRun && !exactReviewContinuationRebound && typeof this.executor.refreshCursor === "function") {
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
        return { status: "stopped", stage: before.id, reason: "stop-before" };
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
        const requestedPairKeys = normalizeMaterializationPairSet(request?.pairs), durablePairKeys = normalizeMaterializationPairSet(prior.pairSet);
        const exactRequest = classified.state === EXPANSION_REQUEST_STATE.CURRENT &&
          prior.jobId === job.jobId && prior.batchHash === candidates?.batchHash && prior.requestSha256 === materializationRequestBeforeSha &&
          Array.isArray(request?.pairs) && request.pairs.length === Number(prior.pairs || 0) && requestedPairKeys && durablePairKeys &&
          requestedPairKeys.join("\u0001") === durablePairKeys.join("\u0001");
        if (exactRequest) {
          const markerPath = path.join(this.root, "assets", "history", "_review", "typed_frontier_review.json");
          const sparseNames = [...new Set(request.pairs.map(row => row?.name).filter(name => typeof name === "string" && name))].sort();
          const qualificationNoEgress = build1QualificationFixtureReviewNoEgressEligibility({root: this.root, episode: job.episode});
          const restoredSeal = sealMaterializationFollowupDispatch({root: this.root, job, stage: before,
            recovery: {stageId: "S14", batchHash: prior.batchHash, requestSha256: prior.requestSha256, pairs: prior.pairSet,
              attempts: Number(prior.attempts || 1), maxAttempts: Number(prior.maxAttempts || materializationMeta?.maxAttempts || 1),
              ...(/^[a-f0-9]{64}$/i.test(String(prior.generationId || "")) ? {generationId: String(prior.generationId).toLowerCase()} : {})},
            ...(qualificationNoEgress.eligible ? {qualification: qualificationNoEgress} : {})});
          if (!restoredSeal) {
            this.persist(dir, job, {status: "repair-required", deferredWorker: null,
              failure: {classification: "engine-not-ready", stage: "S15", message: "completed materialization receipt cannot reconstruct its exact marker-bound dispatch seal", recordedAt: this.timestamp()}});
            return {status: "repair-required", stage: "S15", reason: "materialization-followup-dispatch-seal-invalid"};
          }
          atomicJson(markerPath, {schemaVersion: 1, mode: "frontier", episode: job.episode, jobId: job.jobId, batchHash: candidates.batchHash, names: sparseNames,
            requestedAt: this.timestamp(), reviewScope: "materialization-follow-up", hydrateLedger: false, restoration: "exact completed materialization request",
            ...(/^[a-f0-9]{64}$/i.test(String(prior.generationId || "")) ? {materializationGenerationId: String(prior.generationId).toLowerCase()} : {}),
            recoveryId: restoredSeal.recoveryId, frontierDigest: restoredSeal.frontierDigest,
            dispatchSummaryPath: restoredSeal.summaryPath, dispatchSummarySha256: restoredSeal.summarySha256});
          this.persist(dir, job, {materializationRecovery: {...prior, jobId: job.jobId, sparseReviewFile: path.relative(this.root, markerPath).replaceAll("\\", "/"), reviewPending: true,
            recoveryId: restoredSeal.recoveryId, recoveryToken: restoredSeal.recoveryToken, frontierDigest: restoredSeal.frontierDigest,
            dispatchSummaryPath: restoredSeal.summaryPath, dispatchSummarySha256: restoredSeal.summarySha256, restoredAt: this.timestamp()}});
        } else {
          this.persist(dir, job, {status: "repair-required", deferredWorker: null,
            failure: {classification: "engine-not-ready", stage: "S15", message: "completed materialization receipt lacks an exact job-bound pair set for dispatch-seal reconstruction", recordedAt: this.timestamp()}});
          return {status: "repair-required", stage: "S15", reason: "materialization-followup-durable-pair-set-invalid"};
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
          if (typeof this.executor.refreshCursor === "function") {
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
         const candidateByPair = resolveTargetedSourceRefreshPairCandidates({
           candidateItems: candidates?.items || {},
           pairs: followup.pairs,
           hasArtifact: candidate => Boolean(candidateArtifactPath(candidate)),
         });
        const freshByName = {};
        for (const pair of followup.pairs) {
          const candidate = candidateByPair?.get(targetedSourcePairKey(pair.name, pair.candidateId));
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
         const requestedPairKeys = new Set(followup.pairs.map(pair => targetedSourcePairKey(pair.name, pair.candidateId)));
         const materializationOrders = Object.values(loadWorkOrderStore({root: this.root, episode: job.episode, jobId: job.jobId}).orders || {})
           .filter(candidate => ["ready", "claimed"].includes(candidate.status) && (!candidate.claimedBy || candidate.claimedBy === owner) && candidate.type === "MATERIALIZE_CANDIDATE" && candidate.inputs?.batchHash === followup.batchHash && requestedPairKeys.has(targetedSourcePairKey(candidate.inputs?.beat, candidate.inputs?.candidateId)));
         for (const order of materializationOrders) {
           if (order.status === "ready") claimWorkOrder({root: this.root, episode: job.episode, jobId: job.jobId, id: order.id, owner});
           const candidate = candidateByPair?.get(targetedSourcePairKey(order.inputs?.beat, order.inputs?.candidateId));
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
        if (typeof this.executor.refreshCursor === "function") {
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
          if (typeof this.executor.refreshCursor === "function") {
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
          workOrderFile: path.relative(this.root, path.join("production", "jobs", job.jobId, "work_orders.json")).replaceAll("\\", "/"),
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
        const terminalGapRows = (selectiveQuality?.gaps || []).filter(gap => terminalReviewGapEligibility({
          gap,
          record: {...(candidateRows[gap.name] || {}), name: gap.name},
        }).eligible);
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
        priorProviderDefer = job.state?.failure?.classification === "provider-retryable" && job.state?.deferredWorker?.status === "deferred-rate-limit",
        counters = retryIdentity && storedCounters?.retryIdentity !== retryIdentity
          ? { retries: 0, noProgress: 0, retryIdentity }
          : priorProviderDefer
            ? { ...(storedCounters || {}), retries: 0, ...(retryIdentity ? { retryIdentity } : {}) }
            : storedCounters || { retries: 0, noProgress: 0 };
      if (counters.retries >= policy.retryLimit)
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
        const localNoEgress = !transmission.eligible && build1QualificationFixtureReviewNoEgressEligibility({root: this.root, episode: job.episode});
        const providerFree = !transmission.eligible && !localNoEgress?.eligible ? s15ExactProviderFreeContinuationEligibility({root: this.root, job}) : null;
        if (!transmission.eligible && !localNoEgress?.eligible && !providerFree?.eligible) {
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
      const staleRecovery = before.state === "COMPLETED_STALE" ? before.staleRecovery : null,
        staleEvidenceReady = staleRecovery?.requiresExistingEvidence === true && (before.evidence || []).every(relative =>
          fs.existsSync(path.join(this.root,String(relative).replaceAll("EP###",job.episode))));
      if (staleRecovery?.packageScript && staleEvidenceReady) {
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
      // Exact typed continuation results are already durably reconciled by the exact DAG branch
      // above. Return before generic quality-gap/failure handling so a typed solver residual or
      // verifier rejection cannot be converted into a RUN_STAGE_WORKFLOW failure/replay.
      if (["deferred-exact-solver-residual", "deferred-exact-solver-circuit", "exact-dag-rebound", "exact-verifier-failed", "exact-dag-transition-failed", "exact-dag-not-runnable", "exact-review-evidence-invalid"].includes(String(result?.status || ""))) return result;
      const initialProviderDeferred = result?.status === "deferred-rate-limit" || result?.providerDeferred === true || result?.result?.status === 75;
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
        const materializationGenerationId = materializationRecoveryGenerationId({job});
        const recovery = materializationRecoveryEligibility({
          root: this.root,
          episode: job.episode,
          stage: before,
          beforeSha256: materializationRequestBeforeSha,
          alreadyRecovered: job.state?.materializationRecovery || null,
          generationId: materializationGenerationId,
        });
        const recoveryStage = recovery && map.stages?.find(candidate => candidate.id === recovery.stageId);
        if (recovery && recoveryStage) {
          // S15 is reached only after the ordinary S14 workflow has already completed. Reusing
          // that stage identity here would make executeWorkflow treat those completed work
          // orders as restart checkpoints and return success without running history:strips for
          // the newly emitted adaptive frontier. Give this exact request a deterministic,
          // one-shot workflow identity so crashes resume this bounded replay, while the original
          // S14 checkpoint remains historical and untouched.
          const replayIdentity = crypto.createHash("sha256").update(JSON.stringify({requestSha256: recovery.requestSha256,
            generationId: recovery.generationId || null})).digest("hex");
          const materializationReplayStage = {
            ...recoveryStage,
            id: `${recoveryStage.id}-materialization-followup-${replayIdentity}`,
          };
          const materialized = this.executeWorkflow(materializationReplayStage, job, dir, policy);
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
            if (typeof this.executor.refreshCursor === "function") {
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
            const qualificationNoEgress = build1QualificationFixtureReviewNoEgressEligibility({root: this.root, episode: job.episode});
            const followupSeal = sealMaterializationFollowupDispatch({
              root: this.root,
              job,
              stage: before,
              recovery,
              ...(qualificationNoEgress.eligible ? {qualification: qualificationNoEgress} : {}),
            });
            if (!followupSeal) {
              this.persist(dir, job, {
                status: "repair-required",
                failure: {classification: "engine-not-ready", stage: before.id, message: "materialization follow-up could not establish the exact marker-bound read-only S15 dispatch seal", recordedAt: this.timestamp()},
                deferredWorker: null,
                lastProgressStage: recoveryStage.id,
              });
              return {status: "repair-required", stage: before.id, reason: "materialization-followup-dispatch-seal-invalid"};
            }
            atomicJson(sparseReviewFile, {
              schemaVersion: 1,
              mode: "frontier",
              episode: job.episode,
              jobId: job.jobId,
              batchHash: recovery.batchHash,
              names: sparseNames,
              requestedAt: this.timestamp(),
              reviewScope: "materialization-follow-up",
              hydrateLedger: false,
              ...(recovery.generationId ? {materializationGenerationId: recovery.generationId} : {}),
              recoveryId: followupSeal.recoveryId,
              frontierDigest: followupSeal.frontierDigest,
              dispatchSummaryPath: followupSeal.summaryPath,
              dispatchSummarySha256: followupSeal.summarySha256,
            });
            this.persist(dir, job, {
              status: "claimed",
              counters: { ...(job.state?.counters || {}), [before.id]: {...counters, retries: 0}, [recoveryStage.id]: {...(job.state?.counters?.[recoveryStage.id] || {}), retries: 0, noProgress: 0, retryIdentity: recoveryStage.retryIdentity || null} },
              failure: null,
              deferredWorker: null,
              lastProgressStage: recoveryStage.id,
              materializationRecovery: {stage: recoveryStage.id, jobId: job.jobId, batchHash: recovery.batchHash, pairs: recovery.pairs.length, pairSet: recovery.pairs.map(row => ({name: row.name, candidateId: row.candidateId})), requestSha256: recovery.requestSha256, attempts: recovery.attempts, maxAttempts: recovery.maxAttempts, ...(recovery.generationId ? {generationId: recovery.generationId} : {}), sparseReviewFile: path.relative(this.root, sparseReviewFile).replaceAll("\\", "/"), reviewPending: true, completedAt: this.timestamp(),
                recoveryId: followupSeal.recoveryId, recoveryToken: followupSeal.recoveryToken, frontierDigest: followupSeal.frontierDigest, dispatchSummaryPath: followupSeal.summaryPath, dispatchSummarySha256: followupSeal.summarySha256},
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
      let exactMaterializationFollowupConsumed = false;
      if (!dryRun && before.id === "S15" && job.state?.materializationRecovery?.reviewPending === true) {
        const recovery = job.state.materializationRecovery;
        const markerPath = path.join(this.root, "assets", "history", "_review", "typed_frontier_review.json");
        const marker = (() => { try { return readJson(markerPath); } catch { return null; } })();
        const dispatch = marker ? readS15MaterializationFollowupDispatch({root: this.root, marker, episode: job.episode, jobId: job.jobId, batchHash: recovery.batchHash}) : {ok: false};
        const durablePairKeys = normalizeMaterializationPairSet(recovery.pairSet);
        const markerMatchesRecovery = dispatch.ok && marker?.schemaVersion === 1 && marker.mode === "frontier" && marker.episode === job.episode &&
          marker.jobId === job.jobId && marker.batchHash === recovery.batchHash && marker.reviewScope === "materialization-follow-up" && marker.hydrateLedger === false &&
          (!recovery.generationId || (marker.materializationGenerationId === recovery.generationId && dispatch.summary?.materializationGenerationId === recovery.generationId)) &&
          marker.recoveryId === recovery.recoveryId && String(marker.frontierDigest || "").toLowerCase() === String(recovery.frontierDigest || "").toLowerCase() &&
          String(marker.dispatchSummaryPath || "").replaceAll("\\", "/") === String(recovery.dispatchSummaryPath || "").replaceAll("\\", "/") &&
          String(marker.dispatchSummarySha256 || "").toLowerCase() === String(recovery.dispatchSummarySha256 || "").toLowerCase() &&
          dispatch.summary?.recoveryToken === recovery.recoveryToken && dispatch.summary?.materializationRequestSha256 === recovery.requestSha256;
        const cleanupScope = markerMatchesRecovery && durablePairKeys
          ? sealS15MissingReviewScope({summary: dispatch.summary, episode: job.episode, stage: "S15", batchHash: recovery.batchHash,
            recoveryId: recovery.recoveryId, frontierDigest: recovery.frontierDigest, pairs: recovery.pairSet})
          : null;
        if (markerMatchesRecovery && cleanupScope?.ok && cleanupScope.activePairs.length === Number(recovery.pairs)) {
          let markerRemoved = false;
          try { fs.rmSync(markerPath, {force: true}); markerRemoved = !fs.existsSync(markerPath); } catch { /* marker cleanup is retried from durable job state */ }
          if (markerRemoved) {
            this.persist(dir, job, {materializationRecovery: {...recovery, reviewPending: false, consumedAt: this.timestamp()}});
            exactMaterializationFollowupConsumed = true;
          }
        }
      }
      // A sparse typed frontier is single-use. If the subsequent S15 solve still reports
      // quality gaps, freeze the refreshed typed queues as bounded exhaustion; never widen back
      // into the generic S12/S13/S14 recovery loop or silently convert unresolved beats to S17.
      const boundedTargetedFrontierConsumed = typedFrontierConsumed || exactMaterializationFollowupConsumed || result?.targetedSourceFrontierActive === true;
      // An exact S15 continuation is already sealed to one recovery identity and one
      // provider frontier.  If its review result is rejected/deferred, the ordinary
      // quality-gap reducer must not rebuild a successor from the full shortlist gap
      // document: that projection is broader than the sealed continuation and would
      // rewrite the durable frontier before the provider boundary can fail closed.
      const exactS15ContinuationActive = terminalRecovery?.reason === S15_EXACT_CONTINUATION_REASON ||
        terminalRecovery?.recoveryContract === S15_EXACT_CONTINUATION_CONTRACT;
      if (!result?.ok && !initialProviderDeferred && boundedTargetedFrontierConsumed && qualityGapMeta && qualityGapFile && !exactS15ContinuationActive) {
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
          atomicJson(recoveryPath, {schemaVersion: 1, episode: job.episode, batchHash: activeBatchHash, gapSha256: (() => { try { return sha(qualityGapFile); } catch { return null; } })(), source: "supervisor-issued-typed-review-boundary", exhaustedAt: this.timestamp(), queues: typedQueues, workOrders: {path: path.relative(this.root, path.join("production", "jobs", job.jobId, "work_orders.json")).replaceAll("\\", "/"), orderCount: Object.keys(fallbackSealed.orders || fallbackStore.orders || {}).length, readyCount: 0, frontierToken: fallbackToken, seal: fallbackSealed.frontierSeals?.at(-1) || null}});
          const gapRelative = path.relative(this.root, qualityGapFile).replaceAll("\\", "/");
          this.persist(dir, job, {status: "failed-nonretryable", deferredWorker: null, failure: {classification: "review-resourcing-exhausted", stage: "S15", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: activeBatchHash, gapFile: gapRelative, recoveryFile: path.relative(this.root, recoveryPath).replaceAll("\\", "/"), workOrderFile: path.relative(this.root, path.join("production", "jobs", job.jobId, "work_orders.json")).replaceAll("\\", "/"), gapTaxonomy: taxonomy, recordedAt: this.timestamp(), engineContract: typedFailureAuthority?.manifest?.commit ? {commit: typedFailureAuthority.manifest.commit, gatePinnedAt: typedFailureAuthority.manifest.pinnedAt || null} : null}, qualityGapRecovery: {...(job.state?.qualityGapRecovery || {}), batchHash: activeBatchHash, gapFile: gapRelative, gapTaxonomy: taxonomy, typedQueues, typedRecovery: {status: "exhausted", manifest: path.relative(this.root, recoveryPath).replaceAll("\\", "/"), recordedAt: this.timestamp()}, recoveryFile: path.relative(this.root, recoveryPath).replaceAll("\\", "/"), aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", terminalMissRecovery: null}});
          const fallbackCursor = this.refreshCursorAfterTerminalFailure({dir, job, boundary: before, reason: "typed S15 frontier exhaustion"});
          if (!fallbackCursor.ok) return {status: "failed-nonretryable", stage: before.id, reason: fallbackCursor.reason, primaryReason: "typed-review-frontier-exhausted"};
          return {status: "failed-nonretryable", stage: "S15", reason: "typed-review-frontier-exhausted", gapTaxonomy: taxonomy};
        }
        // The frontier compiler is the successor handoff for a still-incomplete S15.  The old
        // path synchronized generic rows and then sealed every current-batch order, leaving the
        // desired state with no executable work.  Compile only the current typed queues into a
        // fresh identity-bound DAG; no source discovery or generic replay is reopened here.
        let continuation;
        try {
          const successorManifestPath = "assets/history/_review/typed_review_gap_recovery.successor.json";
          const currentGapSha256 = sha(qualityGapFile);
          continuation = writeS15RecoveryContinuation({
            root: this.root,
            episode: job.episode,
            jobId: job.jobId,
            manifestPath: successorManifestPath,
            expectedBatchHash: activeBatchHash,
            expectedGapSha256: currentGapSha256,
            typedQueues,
            providerRoute: S15_RECOVERY_PROVIDER_ROUTE,
            now: () => this.timestamp(),
          });
        } catch (error) {
          this.persist(dir, job, {
            status: "repair-required",
            deferredWorker: null,
            failure: {classification: "engine-not-ready", stage: "S15", message: `typed S15 successor DAG compilation failed: ${error.message}`, recordedAt: this.timestamp()},
          });
          return {status: "repair-required", stage: "S15", reason: "typed-review-successor-dag-compilation-failed"};
        }
        const continuationStore = continuation.store;
        const continuationManifest = continuation.manifest;
        const successorFailure = {
          classification: "review-resourcing-exhausted",
          stage: "S15",
          message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",
          batchHash: currentGap?.batchHash || job.state?.qualityGapRecovery?.batchHash || null,
          gapFile: path.relative(this.root, qualityGapFile).replaceAll("\\", "/"),
          recoveryFile: path.relative(this.root, recoveryPath).replaceAll("\\", "/"),
          workOrderFile: path.relative(this.root, path.join("production", "jobs", job.jobId, "work_orders.json")).replaceAll("\\", "/"),
          gapTaxonomy: taxonomy,
          recordedAt: this.timestamp(),
          successorDAG: {
            manifest: continuation.manifestPath,
            manifestSha256: continuation.manifestSha256,
            recoveryId: continuationManifest.recoveryId,
            recoveryToken: continuationManifest.recoveryToken,
            purpose: continuationManifest.purpose,
            frontierDigest: continuationManifest.frontierDigest,
            providerRoute: S15_RECOVERY_PROVIDER_ROUTE,
            readyCount: continuationManifest.workOrders.readyCount,
          },
          // Typed terminal failures are contemporary supervisor evidence and must carry the
          // current protected engine contract.  This is new provenance for future failures;
          // it never backfills or mutates the preserved failure object already on disk.
          engineContract: typedFailureAuthority?.manifest?.commit
            ? {commit: typedFailureAuthority.manifest.commit, gatePinnedAt: typedFailureAuthority.manifest.pinnedAt || null}
            : null,
        };
        const successorRebind = successorS15ContinuationPatch({
          job,
          continuation,
          failure: successorFailure,
          authority: {
            commit: typedFailureAuthority?.manifest?.commit || this.gitHead || null,
            pinnedAt: typedFailureAuthority?.manifest?.pinnedAt || null,
          },
          now: () => this.timestamp(),
        });
        atomicJson(recoveryPath, {
          schemaVersion: 1,
          episode: job.episode,
          batchHash: activeBatchHash,
          gapSha256: (() => { try { return sha(qualityGapFile); } catch { return null; } })(),
          source: "supervisor-issued-typed-review-successor-dag",
          exhaustedAt: this.timestamp(),
          queues: typedQueues,
          provisionalResults: continuationManifest.provisionalResults || [],
          workOrders: {
            path: path.relative(this.root, path.join("production", "jobs", job.jobId, "work_orders.json")).replaceAll("\\", "/"),
            orderCount: Object.keys(continuationStore.orders || {}).length,
            readyCount: Object.values(continuationStore.orders || {}).filter(order =>
              order.stage === "S15" && order.inputs?.batchHash === activeBatchHash && order.status === "ready"
            ).length,
            frontierToken: continuationManifest.recoveryToken,
            recoveryId: continuationManifest.recoveryId,
            purpose: continuationManifest.purpose,
            frontierDigest: continuationManifest.frontierDigest,
            continuationManifest: continuation.manifestPath,
            seal: null,
          },
        });
        this.persist(dir, job, {
          ...successorRebind,
          deferredWorker: null,
          qualityGapRecovery: {
            ...(job.state?.qualityGapRecovery || {}),
            gapTaxonomy: taxonomy,
            typedQueues,
            typedRecovery: {status: "exhausted", manifest: path.relative(this.root, recoveryPath).replaceAll("\\", "/"), repairAttempts: Number(typedRecoveryState?.repairAttempts || 0), frontierOnlyAttempts: Number(typedRecoveryState?.frontierOnlyAttempts || 0), ledgerHydrationAttempts: Number(typedRecoveryState?.ledgerHydrationAttempts || 0), ledgerMissReviewAttempts: Number(typedRecoveryState?.ledgerMissReviewAttempts || 0), ledgerMissScopeCorrectionAttempts: Number(typedRecoveryState?.ledgerMissScopeCorrectionAttempts || 0), checkpointRebuildAttempts: Number(typedRecoveryState?.checkpointRebuildAttempts || 0), checkpointMarkerAttempts: Number(typedRecoveryState?.checkpointMarkerAttempts || 0), checkpointMarkerReplayAttempts: Number(typedRecoveryState?.checkpointMarkerReplayAttempts || 0), actionWindowAttempts: Number(typedRecoveryState?.actionWindowAttempts || 0), actionWindowNoProviderAttempts: Number(typedRecoveryState?.actionWindowNoProviderAttempts || 0), staleActionCheckpointAttempts: Number(typedRecoveryState?.staleActionCheckpointAttempts || 0), actionWindowPoolMaterializationAttempts: Number(typedRecoveryState?.actionWindowPoolMaterializationAttempts || 0), assignmentActionAttempts: Number(typedRecoveryState?.assignmentActionAttempts || 0), actionSourceRepairAttempts: Number(typedRecoveryState?.actionSourceRepairAttempts || 0), recordedAt: this.timestamp()},
            recoveryFile: path.relative(this.root, recoveryPath).replaceAll("\\", "/"),
            aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED",
            terminalMissRecovery: null,
          },
        });
        return {status: "progressed", stage: "S15", nextStage: "S15", reason: "typed-review-successor-rebound", gapTaxonomy: taxonomy, recoveryToken: continuationManifest.recoveryToken};
      }
      // A semantic review can fail after the bounded frontier has exhausted its current pool.
      // In that case the durable review-quality gap is a request for one canonical S12->S13->S14
      // widening cycle, not another S14-only retry.  Keep provider-deferred reviews on cooldown;
      // the route is only safe when the reviewer actually produced a current, quality-bound gap.
      if (!result?.ok && !initialProviderDeferred && qualityGapMeta && !exactS15ContinuationActive) {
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
          const terminalGapRows = qualityRecovery.gaps.filter((gap) => terminalReviewGapEligibility({
            gap,
            record: {...(terminalCandidateRows[gap.name] || {}), name: gap.name},
          }).eligible);
          const terminalEligible = terminalGapRows.length > 0;
          const preservedTerminalGapNames = qualityRecovery.gaps
            .filter(gap => !terminalGapRows.some(candidate => candidate.name === gap.name))
            .map(gap => gap.name)
            .sort();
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
            // The ordinary S12-S14 work orders are already completed by the time S15 can emit a
            // review-quality widening request. Reusing those stage identities would turn this
            // bounded recovery into a false checkpoint hit and perform no widening at all. Bind
            // every recovery stage to the exact gap request so a crash resumes the same replay,
            // while a different gap document receives a new one-shot workflow generation.
            const recoveryReplayIdentity = String(qualityRecovery.fingerprint || qualityRecovery.gapSha256 || "").toLowerCase();
            if (!/^[a-f0-9]{64}$/.test(recoveryReplayIdentity)) {
              this.persist(dir, job, {
                status: "repair-required",
                failure: {classification: "engine-not-ready", stage: before.id, message: "quality-gap recovery has no exact request identity", recordedAt: this.timestamp()},
              });
              return {status: "repair-required", reason: "quality-gap-recovery-identity-missing"};
            }
            const replayStage = {...recoveryStage, id: `${recoveryStage.id}-quality-gap-${recoveryReplayIdentity}`};
            const widened = this.executeWorkflow(replayStage, job, dir, policy);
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
            if (stageId === "S12" && qualityRecovery.stageIds?.[0] === "S12" && qualityRecovery.coverageIncomplete !== true) {
              const projection = rebindQualityGapProjectionAfterCandidateRefresh({root: this.root, episode: job.episode, qualityRecovery});
              if (!projection.ok) {
                this.persist(dir, job, {
                  status: "repair-required",
                  deferredWorker: null,
                  failure: {classification: "engine-not-ready", stage: recoveryStage.id, message: projection.error || "quality-gap projection could not be rebound after S12", recordedAt: this.timestamp()},
                  qualityGapRecovery: {...qualityRecovery, completedStageIds: [...completed], gapProjection: {status: "rejected", error: projection.error || "projection rebind failed", rejectedAt: this.timestamp()}},
                });
                return {status: "repair-required", stage: recoveryStage.id, reason: "quality-gap-projection-rebind-invalid"};
              }
              if (projection.changed) {
                Object.assign(qualityRecovery, {
                  batchHash: projection.newBatchHash,
                  gapSha256: projection.newGapSha256,
                  gapProjection: {
                    status: "applied",
                    oldBatchHash: projection.oldBatchHash,
                    newBatchHash: projection.newBatchHash,
                    oldGapSha256: projection.oldGapSha256,
                    newGapSha256: projection.newGapSha256,
                    gapCount: projection.gapCount,
                    names: projection.names,
                    providerQueries: 0,
                    appliedAt: this.timestamp(),
                  },
                });
              }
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
            if (typeof this.executor.refreshCursor === "function") {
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
      const providerDeferred = initialProviderDeferred;
      if (providerDeferred) {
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
      }
      const after = this.executor.resolve({
          root: this.root,
          episode: job.episode,
          map,
        }),
        advanced =
          Boolean(result?.progressed) ||
          after?.id !== before.id ||
          after?.state !== before.state;
      if (!result?.ok) {
        const classification = result.classification || "nonretryable",
          providerRetry = classification === "provider-retryable",
          hostBlocker = classification === "quota-blocked" ? (result.blocker || probeHostCapabilities().blocker) : null,
          next = {
            retries: providerRetry ? counters.retries + 1 : counters.retries,
            noProgress: counters.noProgress,
            ...(retryIdentity ? { retryIdentity } : {}),
          },
          status = providerRetry
            ? "blocked-infrastructure"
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
            code: result.code || null,
            message: result.error,
            recordedAt: this.timestamp(),
            engineContract: authority.manifest?.commit
              ? {commit: authority.manifest.commit, gatePinnedAt: authority.manifest.pinnedAt || null}
            : null,
          },
        });
        if (!providerRetry) {
          const cursorAfterFailure = this.refreshCursorAfterTerminalFailure({dir, job, boundary: before, reason: "supervisor terminal failure"});
          if (!cursorAfterFailure.ok) return {status: "failed-nonretryable", stage: before.id, reason: cursorAfterFailure.reason, primaryReason: "supervisor terminal failure"};
        }
        if (providerRetry) {
          return {
            status: "deferred-rate-limit",
            nextStage: before.id,
            nextEligibleAt,
            provider: result.provider || null,
            deferClass: result.deferClass || "rate-limit",
            reason: result.reason || "provider retryable failure",
            stagesProgressed: job.state?.stagesProgressed || [],
          };
        }
        if (relinquishOnEngineNotReady && classification === "engine-not-ready") {
          const release = this.releaseLease(dir, classification, {job, recordJobState: true});
          if (release) {
            return { status: "relinquished", reason: classification, release };
          }
        }
        return { status };
      }
      const next = {
        retries: 0,
        noProgress: advanced ? 0 : counters.noProgress + 1,
        ...(retryIdentity ? { retryIdentity } : {}),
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
      if (advanced && typeof this.executor.refreshCursor === "function") {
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
      // The consumed-materialization route temporarily rebinds a stale derived cursor to S15.
      // Once the ordinary S15 workflow is complete and the resolver has projected the next
      // canonical boundary (S16), persist a completion timestamp so a later canary turn does
      // not rebind that already-consumed S15 handoff back to itself.  Do not set this marker when
      // S15 is still current or when the resolver cannot prove the S16 boundary.
      const consumedMaterializationS15Advanced = exactReviewContinuationRebound &&
        terminalRecovery?.reason === "bounded S15 consumed materialization ordinary resume" &&
        result?.ok === true && after?.id === "S16";
      this.persist(dir, job, {
        status: "claimed",
        unownedBoundary: null,
        counters: { ...(job.state?.counters || {}), [before.id]: next },
        failure: null,
        blockedExternal: null,
        lastProgressStage: advanced ? before.id : job.state?.lastProgressStage,
        ...(consumedMaterializationS15Advanced
          ? {terminalRecoveryProgress: {...(job.state?.terminalRecoveryProgress || {}), stage: "S15", completedAt: this.timestamp(), consumedMaterializationS15CompletedAt: this.timestamp()}}
          : {}),
        reasoningRuns: [
          ...(job.state?.reasoningRuns || []),
          ...(result.reasoningRuns || []),
        ],
      });
      return {
        status: advanced ? "progressed" : "no-progress",
        stage: before.id,
      };
    } finally {
      this.heartbeat(dir);
    }
  }
}
