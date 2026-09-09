#!/usr/bin/env node
// LLM MEDIA REVIEW (2026-07-26). Gemini opens the REAL preview/strip/waveform for one selected
// candidate row and writes an evidence-carrying selection matching build/tools/lib/review.mjs's
// validateSelection() schema exactly. This does NOT bypass build/tools/verify_media_review.mjs --
// that gate still runs unchanged, still enforces producer!=reviewer via STAGE_RUN_ID, still enforces
// the cross-batch content-hash uniqueness check added 2026-07-26. This tool only changes WHO writes
// the evidence, not what evidence is required.
//
// Usage:
//   node build/tools/llm_review_media.mjs --name <candidateName> [--episode EPxxx]
//   node build/tools/llm_review_media.mjs --all [--episode EPxxx]
// --all (2026-07-28) reviews every "selected" item in ONE stage_runner invocation, concurrency-pooled
// and incrementally flushed -- same fix as llm_triage_candidates.mjs. Running --name once per item
// via 193 separate stage_runner calls was ruled out: stage_journal.mjs's journal write is an
// unlocked read-modify-write, so concurrent SAME-stage invocations can race and corrupt
// STAGE_STATUS.md, and a serial loop of separate npm invocations pays ~193x process-startup
// overhead on top of the same ~20s/call Gemini latency this fix already solves elsewhere. One
// process, internal concurrency, one journal entry.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
verifyGateIntegrity("llm_review_media.mjs");
import { ALIBABA_MAX_INLINE_MEDIA_BYTES, runLlmTask, temporalRouteAllowsLive, temporalAuthoritativeProvenanceValid, TEMPORAL_SCORECARD_COMPANION_ROLE } from "./lib/llm_client.mjs";
import { loadEnv } from "./lib/env.mjs";
import { configuredGeminiKeyCount, GEMINI_MAX_INLINE_MEDIA_BYTES, mediaReviewConcurrency, recentGeminiSharedScopeSignal, runWithConcurrency } from "./lib/llm_limits.mjs";
import { providerBackoffSnapshot } from "./lib/provider_rate_limits.mjs";
import {validateS15ProviderDispatchBoundary, validateS15ResolvedProvider} from "./lib/s15_provider_dispatch_boundary.mjs";
import {buildS15RestoredResidualExecutionBridge, persistAdmittedS15RestoredResidualVerdict, persistS15RestoredResidualExecutionSeal, validateS15RestoredResidualVerdict} from "./lib/s15_restored_residual_execution_bridge.mjs";
import { checkAvailability, quotaBucketId } from "./lib/llm_rate_tracker.mjs";
import { probeHostCapabilities } from "./lib/host_capabilities.mjs";
import { parseVerdictWithRetry, runJsonShapeEscalation } from "./lib/review_schema.mjs";
import { semanticPassGraph, assignGlobally, assignPartial, buildReservedReuseOwners } from "./lib/selection_graph.mjs";
import { classifyCandidates, resolveByExpansion, FRONTIER_STATUS, BUYABLE_STATES, MAX_EXPANSION_ROUNDS, MAX_REVIEWED_PER_BEAT, MAX_NEW_JUDGMENTS, INITIAL_REVIEW_BUDGET_PER_BEAT, activatedVerdicts, sparseReviewScopeContains } from "./lib/review_frontier.mjs";
import { disqualify } from "./lib/candidate_eligibility.mjs";
import { scoreCandidate, normalizeLicense, reuseAllowed, spacingAllowed, dedupeRejectedEvidence, MAX_ASSET_REUSE, MIN_REUSE_GAP } from "./lib/review.mjs";
import { lookupLedgerVerdict, lookupLedgerVerdictByPrompt, lookupLedgerVerdictsByContent, lookupLedgerVerdictForTransportRecovery, recordLedgerVerdict, markLedgerReused } from "./lib/media_review_ledger.mjs";
import { buildComparativeBatch, parseComparativeResponse, comparativeMediaReviewLimits } from "./lib/comparative_media_review.mjs";
// Tone/audience come from THIS channel's profile, not from strings baked into a shared tool -- see
// lib/channel_framing.mjs for why judging every channel's media as grocery-shopper material is worse
// than failing. Resolved once at load: it cannot change mid-run, and a missing profile must stop the
// run before any candidate is scored, not partway through the pool.
import { channelFraming } from "./lib/channel_framing.mjs";
import { episodeFrom } from "./lib/stage_journal.mjs";
import { effectiveActionRequirement } from "./lib/action_intent.mjs";
import { mediaReviewTransmissionAuthority } from "./lib/build_delegation.mjs";
import { eligibleReviewGatewayLanes, dispatchReviewGatewayLane, workConservingLaneOrder, recordReviewGatewayAdmissibility, REVIEW_GATEWAY_IDS } from "./lib/review_provider_pool.mjs";
import { selectFreeFirstRoute } from "./lib/free_first_router.mjs";
import { buildTemporalFramePacket } from "./lib/temporal_frame_packet.mjs";
import { runGeminiLiveTemporalReview, geminiLiveLaneState, GEMINI_LIVE_MODEL } from "./lib/gemini_live_client.mjs";
import { GEMINI_LIVE_TEMPORAL_CONTRACT } from "./lib/gemini_live_temporal.mjs";
import { runGeminiFlashTemporalReview, geminiFlashTemporalLaneState, GEMINI_FLASH_TEMPORAL_CONTRACT, normalizeTemporalReviewResult, temporalReviewRequired, temporalFlashFallbackRequired } from "./lib/gemini_flash_temporal.mjs";
import { decodeFrontierMarkerScope, ledgerHydrationCandidateIds } from "./lib/review_frontier_scope.mjs";
import { assessS15StoredVerdict, sealS15MissingReviewScope, sealedExactFrontierMayProceedProviderFree } from "./lib/s15_exact_review_scope.mjs";
import { readS15MaterializationFollowupDispatch } from "./lib/s15_materialization_followup_dispatch.mjs";
import { isS15VerifierEdgeExcluded, normalizeS15VerifierExclusionState, recordS15VerifierRejection, supersedeS15VerifierRejection } from "./lib/s15_verifier_exclusions.mjs";
import { hydrateStoredSelectionEvidence, partialSelectionNeedsStoredHydration } from "./lib/terminal_assignment.mjs";
import { mergeS15ExactAssignment, s15ExactParentAssignmentProjection, s15ExactParentAssignmentSha256, s15ExactCanonicalSha256 } from "./lib/s15_exact_assignment_merge.mjs";
import { applyS15RestoredResidualProviderFree } from "./lib/s15_restored_residual_provider_free.mjs";
import {buildS15ParentAssignmentSnapshot, persistS15ParentAssignmentSnapshot, reconstructCanonicalS15ParentAssignment} from "./lib/s15_parent_assignment_snapshot.mjs";
import { build1QualificationFixtureReview, resolveBuild1QualificationFixtureReviewContext } from "./lib/build1_qualification_fixture_media_review.mjs";
import {
  buildReviewAdmissibilityManifest,
  buildReviewResponseJsonSchema,
  buildReviewExecutionManifest,
  buildSelectionProjectionManifest,
  executionContractSha256,
  reviewAdmissibilityContractSha256 as hashReviewAdmissibilityContract,
  selectionProjectionSha256,
} from "./lib/review_contract_identity.mjs";

// TYPED ACTION INTENT (2026-08-07). Fail closed on an absent decision: a plan predating typed
// action intent, or one hand-edited to drop it, must not quietly lose the requirement.
// See lib/review.mjs for the full incident.
const actionRequiredFor = (record) => {
  const mode = effectiveActionRequirement(record)?.mode;
  return mode !== "contextual";
};

// Cached checkpoint rows must satisfy the same typed temporal contract as a fresh verdict. An
// older row may contain actionVisibleFrom/actionVisibleUntil=0/0 from before action-intent gating;
// it must not suppress a provider review for an action-required video. Contextual video may
// truthfully have no discrete action window.
const reviewWindowValid = (record, mediaType, selection, duration) => {
  if (mediaType !== "video") return true;
  const from = Number(selection?.actionVisibleFrom), until = Number(selection?.actionVisibleUntil);
  const usable = Number.isFinite(from) && Number.isFinite(until) && until > from;
  if (!usable) return !actionRequiredFor(record);
  const clipDuration = Number(duration);
  if (Number.isFinite(clipDuration) && clipDuration > 0 && (from < -0.25 || until > clipDuration + 0.25)) return false;
  const requiredSeconds = Number(record.timelineEndSec) - Number(record.timelineStartSec);
  if (Number.isFinite(requiredSeconds) && requiredSeconds > 0 && (until - from) + 0.25 < requiredSeconds) return false;
  return true;
};
const reviewWindowValidForCapability = (record, mediaType, selection, duration, actionRequiredOverride = null) => {
  if (actionRequiredOverride == null) return reviewWindowValid(record, mediaType, selection, duration);
  if (mediaType !== "video") return true;
  const from = Number(selection?.actionVisibleFrom), until = Number(selection?.actionVisibleUntil);
  const usable = Number.isFinite(from) && Number.isFinite(until) && until > from;
  if (!usable) return !Boolean(actionRequiredOverride);
  const clipDuration = Number(duration);
  if (Number.isFinite(clipDuration) && clipDuration > 0 && (from < -0.25 || until > clipDuration + 0.25)) return false;
  const requiredSeconds = Number(record.timelineEndSec) - Number(record.timelineStartSec);
  if (Number.isFinite(requiredSeconds) && requiredSeconds > 0 && (until - from) + 0.25 < requiredSeconds) return false;
  return true;
};

const ROOT = process.cwd();
const ROUTING = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "llm_routing.json"), "utf8"));
const S15_DISPATCH_SUMMARY_FILE = path.join(ROOT, "build", "runtime", "maintenance", "s15_exact_dispatch_summary.json");
const S15_VERIFIER_REPAIR_SUMMARY_FILE = path.join(ROOT, "build", "runtime", "maintenance", "s15_verifier_repair_dispatch_summary.json");
let restoredResidualExecution = null;
let materializationFollowupMarker = null;
function readMaterializationFollowupDispatch() {
  return readS15MaterializationFollowupDispatch({
    root: ROOT,
    marker: materializationFollowupMarker,
    episode: EP,
    jobId: String(process.env.WASSUP_DOC_JOB_ID || "").trim(),
    batchHash: sheet?.batchHash,
  });
}
function readS15DispatchSummary() {
  if (materializationFollowupMarker?.reviewScope === "materialization-follow-up") {
    const selected = readMaterializationFollowupDispatch();
    return selected.ok ? selected.summary : null;
  }
  let summary;
  const summaryPath = restoredResidualExecution?.seal?.path
    ? path.resolve(ROOT, restoredResidualExecution.seal.path)
    : EXACT_SUCCESSOR_BOUNDARY && EXACT_SUCCESSOR_DISPATCH_SUMMARY_PATH
    ? path.resolve(ROOT, EXACT_SUCCESSOR_DISPATCH_SUMMARY_PATH)
    : (VERIFIER_REPAIR_ONLY_ARG ? S15_VERIFIER_REPAIR_SUMMARY_FILE : S15_DISPATCH_SUMMARY_FILE);
  try {
    if (restoredResidualExecution?.seal?.path && (!/^[a-f0-9]{64}$/.test(restoredResidualExecution.seal.sha256) || !fs.existsSync(summaryPath) || sha256File(summaryPath).toLowerCase() !== restoredResidualExecution.seal.sha256)) return null;
    if (!restoredResidualExecution && EXACT_SUCCESSOR_BOUNDARY && (!EXACT_SUCCESSOR_DISPATCH_SUMMARY_PATH || !/^[a-f0-9]{64}$/.test(EXACT_SUCCESSOR_DISPATCH_SUMMARY_SHA256) || (summaryPath !== ROOT && !summaryPath.startsWith(`${ROOT}${path.sep}`)) || !fs.existsSync(summaryPath) || sha256File(summaryPath).toLowerCase() !== EXACT_SUCCESSOR_DISPATCH_SUMMARY_SHA256)) return null;
    summary = JSON.parse(fs.readFileSync(summaryPath, "utf8"));
  } catch { return null; }
  if (summary?.episode !== EP || summary?.stage !== "S15" || summary?.status !== "read-only-plan") return null;
  if (restoredResidualExecution && (summary.kind !== "s15-restored-residual-execution-seal-v1" || summary.frontierDigest !== restoredResidualExecution.executionIdentity)) return null;
  if (!restoredResidualExecution && EXACT_SUCCESSOR_BOUNDARY && (summary.kind !== "s15-successor-dispatch-summary-seal-v1" || summary.recoveryId !== EXACT_SUCCESSOR_RECOVERY_ID || !summary.parentDispatchSummaryPath || !/^[a-f0-9]{64}$/.test(String(summary.parentDispatchSummarySha256 || "").toLowerCase()))) return null;
  if (EXACT_SUCCESSOR_BOUNDARY) {
    const parentPath = path.resolve(ROOT, String(summary.parentDispatchSummaryPath).replaceAll("\\", "/"));
    if ((parentPath !== ROOT && !parentPath.startsWith(`${ROOT}${path.sep}`)) || !fs.existsSync(parentPath) || sha256File(parentPath).toLowerCase() !== String(summary.parentDispatchSummarySha256).toLowerCase()) return null;
    if (summary.kind === "s15-successor-dispatch-summary-seal-v1") {
      const candidateBatchPath = path.resolve(ROOT, String(summary.candidateBatchPath || "assets/history/_review/candidates.json").replaceAll("\\", "/"));
      if ((candidateBatchPath !== ROOT && !candidateBatchPath.startsWith(`${ROOT}${path.sep}`)) || !/^[a-f0-9]{64}$/.test(String(summary.candidateBatchSha256 || "").toLowerCase()) || !fs.existsSync(candidateBatchPath) || sha256File(candidateBatchPath).toLowerCase() !== String(summary.candidateBatchSha256).toLowerCase()) return null;
      const currentBatch = (() => { try { return JSON.parse(fs.readFileSync(candidateBatchPath, "utf8")); } catch { return null; } })();
      if (!currentBatch || String(currentBatch.batchHash || "").toLowerCase() !== String(summary.batchHash || "").toLowerCase() || (summary.units || []).some(unit => !/^[a-f0-9]{64}$/.test(String(unit?.artifactHash || "").toLowerCase()) || !unit?.artifactPath)) return null;
    }
  }
  return summary;
}
function s15MediaRouteExpectation({nativeMedia = false, freeFirstOnly = false, capabilityOverride = null} = {}) {
  // The durable read-only summary is the single source of the exact S15 route.  It deliberately
  // records the OmniRoute candidate even when a direct qualified adapter is selected, so a stale
  // Gemma-first fallback cannot silently replace the summary's direct Flash-Lite decision.
  const summary = readS15DispatchSummary();
  if (!summary) return null;
  // A temporal candidate is adjudicated in two bounded steps: the native Live adapter owns the
  // ordered-frame action window, then the ordinary image adapter supplies the remaining scorecard
  // fields.  The latter still carries the same sealed temporal unit, but must not be forced through
  // the Live websocket (which is not an OpenAI-compatible JSON scorecard adapter).
  const capability = capabilityOverride || (nativeMedia || freeFirstOnly ? "temporal-video-review" : "image-semantic");
  const row = summary.routing?.[capability];
  if (!row) return null;
  if (row.routeUnavailableReason) return null;
  const selected = String(row.selected || "");
  const direct = row.directQualifiedAdapter || null;
  const omni = row.omniRoute || null;
  const selectedAdapter = selected.includes("direct") ? direct : omni;
  const provider = String(selectedAdapter?.provider || (selectedAdapter === omni ? "omniroute" : "")).trim().toLowerCase();
  const model = String(selectedAdapter?.model || "").trim();
  if (!provider || !model) return null;
  return {
    requestedCapability: capability,
    routeId: String(selectedAdapter?.route || selected || `${provider}/${model}`),
    requestedProvider: provider,
    requestedModel: model,
    actualResolvedProvider: String(selectedAdapter?.actualResolvedProvider || selectedAdapter?.actualProvider || provider).trim().toLowerCase(),
    actualResolvedModel: String(selectedAdapter?.actualResolvedModel || selectedAdapter?.actualModel || model).trim(),
    omniRoute: omni,
    // Provenance follows the selected adapter, never the informational direct
    // alternative.  An OmniRoute selection must carry OmniRoute's contract and
    // qualification fingerprint into both the request and the authoritative verdict.
    adapterContractVersion: String(selectedAdapter?.adapterContractVersion || selectedAdapter?.contract || row.contract || capability),
     qualificationFingerprint: String(selectedAdapter?.qualificationFingerprint || row.qualificationFingerprint || "").trim() || null,
     actualQualificationFingerprint: String(selectedAdapter?.actualQualificationFingerprint || selectedAdapter?.qualificationFingerprint || row.qualificationFingerprint || "").trim() || null,
     providerProjectKeyBucket: String(selectedAdapter?.providerProjectKeyBucket || "").trim() || null,
     actualProviderProjectKeyBucket: String(selectedAdapter?.actualProviderProjectKeyBucket || selectedAdapter?.providerProjectKeyBucket || "").trim() || null,
     allowedProviderProjectKeyBuckets: Array.isArray(selectedAdapter?.allowedProviderProjectKeyBuckets)
       ? selectedAdapter.allowedProviderProjectKeyBuckets.map(value => String(value || "").trim()).filter(Boolean).sort()
       : Array.isArray(row.allowedProviderProjectKeyBuckets)
         ? row.allowedProviderProjectKeyBuckets.map(value => String(value || "").trim()).filter(Boolean).sort()
         : [],
     allowedProviderProjectKeyBucketsDigest: String(selectedAdapter?.allowedProviderProjectKeyBucketsDigest || row.allowedProviderProjectKeyBucketsDigest || "").trim() || null,
     rotationOwner: String(selectedAdapter?.rotationOwner || row.rotationOwner || "").trim() || null,
     directBypassReason: String(row.bypassReason || "").trim() || null,
   };
}
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// A source can be assigned to many beats (and a strip can be revisited after a resumable
// checkpoint).  Re-reading and hashing the same immutable artifact for every allocation made
// the local, ledger-backed path look like a fresh review.  Keep a bounded per-process cache keyed
// by path + size + mtime: a changed artifact naturally gets a new key, while repeated aliases pay
// the cryptographic read only once.  This is an optimization only; the cache is never persisted
// and the current file is still hashed before the first lookup or model submission.
const FILE_HASH_CACHE_LIMIT = 2048;
const fileHashCache = new Map();
const sha256File = (file) => {
  const absolute = path.resolve(file);
  const stat = fs.statSync(absolute);
  const key = `${absolute}\0${stat.size}\0${stat.mtimeMs}`;
  const cached = fileHashCache.get(key);
  if (cached) return cached;
  const digest = crypto.createHash("sha256").update(fs.readFileSync(absolute)).digest("hex");
  fileHashCache.set(key, digest);
  if (fileHashCache.size > FILE_HASH_CACHE_LIMIT) fileHashCache.delete(fileHashCache.keys().next().value);
  return digest;
};
const REVIEW_CONTRACT_SHA256=crypto.createHash("sha256").update(JSON.stringify([
  fileURLToPath(import.meta.url),
  path.join(ROOT,"build","tools","lib","review.mjs"),
  path.join(ROOT,"build","tools","lib","review_schema.mjs"),
  path.join(ROOT,"build","tools","lib","review_frontier_scope.mjs"),
  path.join(ROOT,"build","config","llm_routing.json"),
].map(file=>[path.relative(ROOT,file),sha256File(file)]))).digest("hex");
const FRAMING = channelFraming(ROOT);
const argv = process.argv.slice(2);
const arg = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : ""; };
const cleanText = value => String(value || "").trim();
const lowerText = value => cleanText(value).toLowerCase();
const NAME = arg("--name");
const ALL = argv.includes("--all");
const RESTORED_RESIDUAL_UNIT = arg("--restored-residual-unit");
const RESTORED_RESIDUAL_MODE = Boolean(RESTORED_RESIDUAL_UNIT);
// Provider-free exact solver continuation for a partially hydrated restored-residual
// checkpoint. This is deliberately a separate mode from --restored-residual-unit: the latter
// performs media review, while this mode may only merge one already-admitted hash-bound verdict
// into the durable parent assignment.
const RESTORED_RESIDUAL_SOLVER_MODE = argv.includes("--solve-restored-residual");
// Provider-free exact assignment continuation. This consumes only a planner-emitted
// deterministic-assignment action whose current hash-bound ledger verdict is still admissible;
// it never enters the media/provider dispatch path.
const RESTORED_RESIDUAL_PROVIDER_FREE_MODE = argv.includes("--apply-restored-residual-provider-free");
const RESTORED_RESIDUAL_PLAN_PATH = arg("--restored-residual-plan") || "build/runtime/maintenance/s15_restored_residual_dispatch_summary.json";
const RESTORED_RESIDUAL_PLAN_SHA256 = lowerText(arg("--restored-residual-plan-sha256"));
const RESTORED_RESIDUAL_PROVIDER_FREE_UNIT = arg("--restored-residual-provider-free-unit") || "best_intro_shot004_stock::pixabay:1729445";
const RESTORED_RESIDUAL_PROVIDER_FREE_PLAN_SHA256 = lowerText(arg("--restored-residual-provider-free-plan-sha256"));
const RESTORED_RESIDUAL_PROVIDER_FREE_SELECTIONS_SHA256 = lowerText(arg("--restored-residual-provider-free-selections-sha256"));
const RESTORED_RESIDUAL_PROVIDER_FREE_RESULT_PATH = arg("--restored-residual-provider-free-result") || "build/runtime/maintenance/s15_restored_residual_provider_free_result.json";
const RESTORED_RESIDUAL_ROUTE_SUMMARY_PATH = arg("--restored-residual-route-summary");
const RESTORED_RESIDUAL_ROUTE_SUMMARY_SHA256 = lowerText(arg("--restored-residual-route-summary-sha256"));
const RESTORED_RESIDUAL_EXECUTION_SEAL_PATH = arg("--restored-residual-execution-seal") || "build/runtime/maintenance/s15_restored_residual_execution_seal.json";
const RESTORED_RESIDUAL_VERDICT_PATH = arg("--restored-residual-verdict");
const RESTORED_RESIDUAL_SOLVER_UNIT = arg("--restored-residual-solver-unit") || "best_intro_shot004_stock::pixabay:1729445";
const RESTORED_RESIDUAL_SOLVER_PLAN_SHA256 = lowerText(arg("--restored-residual-solver-plan-sha256"));
const RESTORED_RESIDUAL_SOLVER_SEAL_PATH = arg("--restored-residual-solver-seal") || "build/runtime/maintenance/s15_restored_residual_execution_seal.best_intro_shot004_stock.stable-contract.live.json";
const RESTORED_RESIDUAL_SOLVER_SEAL_SHA256 = lowerText(arg("--restored-residual-solver-seal-sha256"));
const RESTORED_RESIDUAL_SOLVER_PARENT_SNAPSHOT_PATH = arg("--restored-residual-parent-snapshot") || "assets/history/_review/s15_parent_assignment_snapshot.v1.json";
const RESTORED_RESIDUAL_SOLVER_PARENT_SNAPSHOT_SHA256 = lowerText(arg("--restored-residual-parent-snapshot-sha256"));
const RESTORED_RESIDUAL_SOLVER_RECEIPT_PATH = arg("--restored-residual-receipt") || "build/runtime/maintenance/s15_restored_residual_hydration_receipt.best_intro_shot004_stock.json";
const RESTORED_RESIDUAL_SOLVER_RECEIPT_SHA256 = lowerText(arg("--restored-residual-receipt-sha256"));
const RESTORED_RESIDUAL_SOLVER_SELECTIONS_SHA256 = lowerText(arg("--restored-residual-selections-sha256"));
const RESTORED_RESIDUAL_SOLVER_RESULT_PATH = arg("--restored-residual-solver-result") || "build/runtime/maintenance/s15_restored_residual_solver_result.json";
const SPARSE_FRONTIER_MARKER = path.join(ROOT, "assets", "history", "_review", "typed_frontier_review.json");
const FRONTIER_ONLY_ARG = argv.includes("--frontier");
const VERIFIER_REPAIR_ONLY_ARG = argv.includes("--verifier-repair");
const VERIFIER_REPAIR_FILE = path.join(ROOT, "assets", "history", "_review", "s15_verifier_repair_work_order.json");
const TRANSPORT_FRONTIER_MARKER = path.join(ROOT, "assets", "history", "_review", "transport_review_frontier.json");
const TRANSPORT_ONLY_ARG = argv.includes("--transport-retry");
const LEDGER_RECONCILE_ARG = argv.includes("--ledger-reconcile");
const PARENT_ASSIGNMENT_RESTORE_ARG = argv.includes("--restore-parent-assignment");
let FRONTIER_ONLY = FRONTIER_ONLY_ARG;
let TRANSPORT_ONLY = TRANSPORT_ONLY_ARG;
let LEDGER_RECOVERY_ONLY = false;
let LEDGER_MISS_ONLY = false;
let ASSIGNMENT_ACTION_ONLY = false;
let ACTION_ONLY = false;
let MATERIALIZATION_FOLLOWUP_ONLY = false;
let RECONCILIATION_ONLY = false;
let TARGETED_SOURCE_REPLENISHMENT_ONLY = false;
let LEDGER_RECONCILE_ONLY = LEDGER_RECONCILE_ARG;
let targetedSourceMarker = null;
const EXACT_SUCCESSOR_FRONTIER_PATH = String(process.env.S15_EXACT_FRONTIER_PATH || process.env.S15_EXACT_NEW_ONLY_FRONTIER || "").replaceAll("\\", "/");
const EXACT_SUCCESSOR_FRONTIER_SHA256 = String(process.env.S15_EXACT_FRONTIER_SHA256 || process.env.S15_EXACT_NEW_ONLY_FRONTIER_SHA256 || "").toLowerCase();
const EXACT_SUCCESSOR_SOURCE_WORK_ID = String(process.env.S15_EXACT_SOURCE_WORK_ID || "");
const EXACT_SUCCESSOR_ALLOCATION_ID = String(process.env.S15_EXACT_ALLOCATION_ID || "");
const EXACT_SUCCESSOR_CANDIDATE_ID = String(process.env.S15_EXACT_CANDIDATE_ID || "");
const EXACT_SUCCESSOR_RECOVERY_ID = String(process.env.S15_EXACT_RECOVERY_ID || "");
const EXACT_SUCCESSOR_REVIEW_CONTRACT = String(process.env.S15_EXACT_REVIEW_CONTRACT || "media-review-v4");
const EXACT_SUCCESSOR_VERDICT_PATH = String(process.env.S15_EXACT_VERDICT_PATH || "").replaceAll("\\", "/");
const EXACT_SUCCESSOR_SOLVER_RESULT_PATH = String(process.env.S15_EXACT_SOLVER_RESULT_PATH || "").replaceAll("\\", "/");
const EXACT_SUCCESSOR_PARENT_SELECTIONS_PATH = String(process.env.S15_EXACT_PARENT_SELECTIONS_PATH || "").replaceAll("\\", "/");
const EXACT_SUCCESSOR_PARENT_SELECTIONS_SHA256 = String(process.env.S15_EXACT_PARENT_SELECTIONS_SHA256 || "").toLowerCase();
const EXACT_SUCCESSOR_PARENT_ASSIGNMENT_SHA256 = String(process.env.S15_EXACT_PARENT_ASSIGNMENT_SHA256 || "").toLowerCase();
const EXACT_SUCCESSOR_RECONCILIATION_MODE = String(process.env.S15_EXACT_PARENT_RECONCILIATION || "").trim() === "1";
const EXACT_SUCCESSOR_RECONSTRUCTION_RECEIPT_PATH = String(process.env.S15_EXACT_RECONSTRUCTION_RECEIPT_PATH || "").replaceAll("\\", "/");
const EXACT_SUCCESSOR_INFERENCE_PROVIDER = String(process.env.S15_EXACT_INFERENCE_PROVIDER || "").trim().toLowerCase();
const EXACT_SUCCESSOR_INFERENCE_MODEL = String(process.env.S15_EXACT_INFERENCE_MODEL || "").trim();
const EXACT_SUCCESSOR_EXPECTED_ACTUAL_PROVIDER = String(process.env.S15_EXACT_INFERENCE_ACTUAL_RESOLVED_PROVIDER || "").trim().toLowerCase();
const EXACT_SUCCESSOR_EXPECTED_ACTUAL_MODEL = String(process.env.S15_EXACT_INFERENCE_ACTUAL_RESOLVED_MODEL || "").trim();
const EXACT_SUCCESSOR_INFERENCE_ROUTE = String(process.env.S15_EXACT_INFERENCE_ROUTE || "").trim();
const EXACT_SUCCESSOR_INFERENCE_QUALIFICATION_FINGERPRINT = String(process.env.S15_EXACT_INFERENCE_QUALIFICATION_FINGERPRINT || "").trim();
const EXACT_SUCCESSOR_INFERENCE_PROVIDER_PROJECT_KEY_BUCKET = String(process.env.S15_EXACT_INFERENCE_PROVIDER_PROJECT_KEY_BUCKET || "").trim();
const EXACT_SUCCESSOR_EXPECTED_ACTUAL_FINGERPRINT = String(process.env.S15_EXACT_INFERENCE_ACTUAL_QUALIFICATION_FINGERPRINT || "").trim();
const EXACT_SUCCESSOR_EXPECTED_ACTUAL_BUCKET = String(process.env.S15_EXACT_INFERENCE_ACTUAL_PROVIDER_PROJECT_KEY_BUCKET || "").trim();
const EXACT_SUCCESSOR_REVIEW_MODE = Boolean(EXACT_SUCCESSOR_SOURCE_WORK_ID || EXACT_SUCCESSOR_ALLOCATION_ID || EXACT_SUCCESSOR_CANDIDATE_ID);
const EXACT_SUCCESSOR_SOLVER_MODE = Boolean(EXACT_SUCCESSOR_SOLVER_RESULT_PATH || process.env.S15_EXACT_SOLVER_ORDER_ID);
const EXACT_SUCCESSOR_MODE = EXACT_SUCCESSOR_REVIEW_MODE;
const EXACT_SUCCESSOR_BOUNDARY = EXACT_SUCCESSOR_REVIEW_MODE || EXACT_SUCCESSOR_SOLVER_MODE;
const EXACT_SUCCESSOR_DISPATCH_SUMMARY_PATH = String(process.env.S15_EXACT_DISPATCH_SUMMARY_PATH || "").replaceAll("\\", "/");
const EXACT_SUCCESSOR_DISPATCH_SUMMARY_SHA256 = String(process.env.S15_EXACT_DISPATCH_SUMMARY_SHA256 || "").toLowerCase();

// `--ledger-reconcile` is the normal-S15 provider-free exit.  It is deliberately a top-level
// mode, not a recovery marker: an exact continuation, transport retry, verifier repair, or a
// single-item invocation must never silently degrade into a broad ledger pass.  Any active
// S15_EXACT_* environment is likewise rejected so a stale supervisor environment cannot bind a
// normal reconciliation to a foreign frontier/work-order identity.
if (LEDGER_RECONCILE_ONLY) {
  const activeExactEnv = Object.entries(process.env)
    .filter(([key, value]) => key.startsWith("S15_EXACT_") && String(value || "").trim().length)
    .map(([key]) => key)
    .sort();
  const incompatible = [];
  if (!ALL) incompatible.push("--all is required");
  if (NAME) incompatible.push("--name cannot be combined with --ledger-reconcile");
  if (FRONTIER_ONLY_ARG) incompatible.push("--frontier is incompatible");
  if (TRANSPORT_ONLY_ARG) incompatible.push("--transport-retry is incompatible");
  if (VERIFIER_REPAIR_ONLY_ARG) incompatible.push("--verifier-repair is incompatible");
  if (activeExactEnv.length) incompatible.push(`active S15_EXACT_* environment: ${activeExactEnv.join(", ")}`);
  if (incompatible.length) {
    console.error(`llm_review_media: --ledger-reconcile refused: ${incompatible.join("; ")}`);
    process.exit(2);
  }
  // The existing scorer/reducer is reused, but every candidate is forced through the canonical
  // schema-2 ledger lookup and a miss returns before any adapter/route selection.
  LEDGER_RECOVERY_ONLY = true;
}
let exactSolverAdmittedRows = [];
let sparseMarkerNamesForPrecedence = null;
let transportMarkerReviewContractSha256 = null;
let transportRetryNames = new Set();
const transportRetryClasses = new Map();
// EPISODE IDENTITY IS PROVENANCE, NOT DECORATION (2026-08-08). This resolved --episode/EPISODE_ID
// only, so a canonical run started without either -- which is how the stage is normally invoked --
// silently produced an empty string. Every artifact this tool attributes then carried a blank or
// null episode: the frontier's materialization request, the ledger's episodeIds, and the reviewer
// call's own attribution. episodeFrom() is the repository's required resolver and already reads the
// declared production mode, so the canonical path resolves correctly with no flag at all.
//
// Fail closed rather than write a blank. An unattributable execution artifact is worse than a
// stopped run: it cannot be bound to a golden, and it silently pollutes a shared ledger that keys
// reuse by episode.
const EP = episodeFrom(ROOT, arg("--episode") || process.env.EPISODE_ID || "");
if (!EP) { console.error("llm_review_media: cannot resolve the episode identity -- pass --episode EPxxx, set EPISODE_ID, or declare the episode in build/production_mode.json. Refusing to write review artifacts that name no episode."); process.exit(2); }
if (!NAME && !ALL && !FRONTIER_ONLY && !VERIFIER_REPAIR_ONLY_ARG && !PARENT_ASSIGNMENT_RESTORE_ARG && !RESTORED_RESIDUAL_MODE && !RESTORED_RESIDUAL_SOLVER_MODE && !RESTORED_RESIDUAL_PROVIDER_FREE_MODE) { console.error("usage: llm_review_media.mjs (--name <candidateName> | --all | --frontier | --verifier-repair | --ledger-reconcile | --restore-parent-assignment | --restored-residual-unit <allocationId::candidateId> | --solve-restored-residual | --apply-restored-residual-provider-free) [--episode EPxxx]"); process.exit(2); }

// S15 PARENT ASSIGNMENT RESTORATION (provider-free). This is intentionally before every
// transmission-authority lookup and provider-pool construction below. The immutable typed parent
// manifest is assignment state, not a source/review frontier: restore its current-compatible
// provisional projection, merge exact current deltas, and stop. Ordinary S15 remains the only path
// that can solve a complete graph, emit final selections, or authorize S16.
if (PARENT_ASSIGNMENT_RESTORE_ARG) {
  const incompatible = [];
  if (NAME || ALL || FRONTIER_ONLY_ARG || TRANSPORT_ONLY_ARG || VERIFIER_REPAIR_ONLY_ARG || LEDGER_RECONCILE_ARG) incompatible.push("restoration cannot be combined with another review mode");
  const activeExactEnv = Object.entries(process.env).filter(([key, value]) => key.startsWith("S15_EXACT_") && cleanText(value)).map(([key]) => key).sort();
  if (activeExactEnv.length) incompatible.push(`active S15_EXACT_* environment: ${activeExactEnv.join(", ")}`);
  const manifestPath = arg("--parent-manifest") || "assets/history/_review/typed_review_gap_recovery.json";
  const manifestSha256 = lowerText(arg("--parent-manifest-sha256") || process.env.S15_PARENT_MANIFEST_SHA256);
  const jobPath = arg("--parent-job");
  const snapshotPath = arg("--parent-snapshot") || "assets/history/_review/s15_parent_assignment_snapshot.v1.json";
  if (!/^[a-f0-9]{64}$/.test(manifestSha256)) incompatible.push("--parent-manifest-sha256 is required");
  if (!jobPath) incompatible.push("--parent-job is required");
  if (incompatible.length) {
    console.error(`llm_review_media: parent assignment restoration refused: ${incompatible.join("; ")}`);
    process.exit(2);
  }
  const candidatesFile = path.join(ROOT, "assets", "history", "_review", "candidates.json");
  const selectionsFile = path.join(ROOT, "assets", "history", "_review", "selections.json");
  if (!fs.existsSync(candidatesFile) || !fs.existsSync(selectionsFile)) {
    console.error("llm_review_media: parent assignment restoration requires current candidates and selections");
    process.exit(3);
  }
  try {
    const currentCandidates = JSON.parse(fs.readFileSync(candidatesFile, "utf8"));
    const currentSelections = JSON.parse(fs.readFileSync(selectionsFile, "utf8"));
    const verifierExclusions = normalizeS15VerifierExclusionState(currentSelections.verifierExclusions, {episode: EP, batchHash: currentCandidates.batchHash});
    const deltaEdges = [];
    for (const [allocationId, selection] of Object.entries(currentSelections?.assignmentState?.provisionalSelections || {})) {
      const candidateId = cleanText(selection?.pick);
      if (!candidateId) continue;
      const authored = selection?.authoritativeAuthoredBy || selection?.authoredBy;
      const units = Array.isArray(authored?.routeProvenance?.reviewUnits) ? authored.routeProvenance.reviewUnits : [];
      const unit = units.find(row => cleanText(row?.allocationId || row?.name) === allocationId && cleanText(row?.candidateId) === candidateId);
      if (!unit || !/^[a-f0-9]{64}$/i.test(cleanText(unit?.artifactHash)) || !cleanText(unit?.reviewContract)) continue;
      const candidate = (currentCandidates.items?.[allocationId]?.candidates || []).find(row => cleanText(row?.id) === candidateId);
      const verdicts = Array.isArray(currentSelections?.candidateVerdicts?.[allocationId]) ? currentSelections.candidateVerdicts[allocationId] : [];
      const verdict = verdicts.find(row => cleanText(row?.id) === candidateId && lowerText(row?.contentHash || row?.artifactHash) === lowerText(unit.artifactHash));
      // A one-candidate exact successor review has no comparative losers to record. The normal
      // ledger-only path canonicalizes this truthful empty comparison list before admission; the
      // parent-restore path must apply the same narrow normalization or it cannot rehydrate the
      // newly admitted exact edges provider-free.
      const selectionForAdmission = selection && typeof selection === "object"
        ? {...selection, rejected: Array.isArray(selection.rejected) ? selection.rejected : []}
        : selection;
      const admissibility = candidate && verdict ? assessS15StoredVerdict({verdict, candidate, item: currentCandidates.items?.[allocationId], artifactHash: lowerText(unit.artifactHash), selected: true, selectionOverride: selectionForAdmission, reviewedCount: verdicts.length}) : {admissible: false, reason: "missing-current-hash-bound-verdict"};
      if (admissibility.admissible !== true) throw new Error(`current parent delta ${allocationId}/${candidateId} is not admissible (${admissibility.reason || "stored-verdict-rejected"})`);
      deltaEdges.push({allocationId, candidateId, artifactHash: lowerText(unit.artifactHash), reviewContract: cleanText(unit.reviewContract), sourceWorkId: cleanText(unit.sourceWorkId), selection});
    }
    const built = buildS15ParentAssignmentSnapshot({root: ROOT, episode: EP, manifestPath, manifestSha256, jobPath, currentCandidates, deltaEdges, verifierExclusions});
    const snapshotReceipt = persistS15ParentAssignmentSnapshot({root: ROOT, snapshotPath, snapshot: built.snapshot});
    const historyManifestFile = path.join(ROOT, "assets", "history", "history_manifest.json");
    const historyManifestDoc = fs.existsSync(historyManifestFile) ? JSON.parse(fs.readFileSync(historyManifestFile, "utf8")) : [];
    const historyManifestRows = Array.isArray(historyManifestDoc) ? historyManifestDoc : Array.isArray(historyManifestDoc?.assets) ? historyManifestDoc.assets : [];
    const canonical = reconstructCanonicalS15ParentAssignment({
      snapshot: built.snapshot,
      currentCandidates,
      currentSelections: {...currentSelections, verifierExclusions},
      lookupVerdictsByContent: input => lookupLedgerVerdictsByContent(ROOT, input),
      historyManifestRows,
      reviewerRunId: process.env.STAGE_RUN_ID,
    });
    const temp = `${selectionsFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(canonical.selectionDoc, null, 2)}\n`);
    fs.renameSync(temp, selectionsFile);
    console.log(`llm_review_media: restored parent assignment provider-free; compatible=${built.summary.currentCompatible}; drift=${built.summary.dependencyDrift}; delta=${built.summary.admittedDelta}; canonical=${canonical.summary.provisional}; unresolved=${canonical.summary.unresolved}; snapshot=${snapshotReceipt.path}@${snapshotReceipt.sha256}`);
    process.exit(0);
  } catch (error) {
    console.error(`llm_review_media: parent assignment restoration failed closed (${error.message})`);
    process.exit(3);
  }
}

// Media egress is authorized only by the scoped transmission record for this exact episode,
// purpose and provider. Legacy feature flags and persisted provider-specific switches are not
// positive authorization mechanisms.
const standingQwenTransmissionAuthority = mediaReviewTransmissionAuthority(ROOT, {episode: EP, purpose: "candidate-review", provider: "alibaba"});
const standingGeminiTransmissionAuthority = mediaReviewTransmissionAuthority(ROOT, {episode: EP, purpose: "candidate-review", provider: "gemini"});
const QWEN_MEDIA_ENABLED = Boolean(standingQwenTransmissionAuthority);
const configuredMediaReviewProviders = [...new Set([
  "alibaba",
  "gemini",
  ...REVIEW_GATEWAY_IDS,
  ...Object.values(ROUTING.tasks || {})
    .filter(spec => spec?.requiresVision || spec?.requiresAudio)
    .map(spec => String(spec?.provider || "").trim().toLowerCase())
    .filter(Boolean),
])];
const hasCandidateReviewTransmissionAuthority = () => configuredMediaReviewProviders.some(provider =>
  Boolean(mediaReviewTransmissionAuthority(ROOT, {episode: EP, purpose: "candidate-review", provider})));
const NO_CANDIDATE_REVIEW_TRANSMISSION_AUTHORITY = !hasCandidateReviewTransmissionAuthority();
const attachTransmissionAuthority = (result) => {
  if (!result?.authoredBy) return result;
  // Authority belongs to the requested route/combo, not to an OmniRoute-resolved backend
  // provider.  Using the actual provider here could silently replace the scoped gateway
  // authority with a different direct-provider record.
  const provider = String(result.authoredBy.requestedProvider || result.authoredBy.routeProvenance?.requestedProvider || result.authoredBy.provider || "").toLowerCase();
  const authority = provider === "alibaba" ? standingQwenTransmissionAuthority
    : provider === "gemini" ? standingGeminiTransmissionAuthority
    : result.authoredBy.transmissionAuthority;
  return authority ? {...result, authoredBy: {...result.authoredBy, transmissionAuthority: authority}} : result;
};
// Gemini/Gemma is the qualified free-first image lane.  Qwen remains an optional external sibling
// only when it is separately authorized, and is ordered after this lane by selectFreeFirstRoute.
// The `media-review` consumer narrows Gemini to the configured Gemma + Flash-Lite models, so this
// flag cannot silently spend a flagship/paid route.
const FREE_GEMINI_MEDIA_FALLBACK = (() => {
  if (!standingGeminiTransmissionAuthority) return false;
  const env = loadEnv(ROOT);
  const enabled = process.env.WASSUP_DOC_ENABLE_FREE_GEMINI_MEDIA_FALLBACK ?? env.WASSUP_DOC_ENABLE_FREE_GEMINI_MEDIA_FALLBACK;
  // The bridge is on by default only after separate Gemini transmission authority is in scope.
  // This flag can disable an authorized lane but can never enable one.
  return enabled == null ? true : /^(1|true|yes)$/i.test(String(enabled || ""));
})();

// Qwen model/provider cooldowns come from the locked, shared provider observation ledger. This
// keeps the visual lane from probing a sibling after a staggered 403/429 wave, while allowing
// recovery as soon as the bounded model/provider eligibility time has elapsed.
const qwenBackoff = (model = "*") => providerBackoffSnapshot(ROOT, {
  provider: "alibaba", model, endpoint: "chat-completions", modelPrefix: "qwen3",
});
const qwenModelCooling = (model) => qwenBackoff(model).modelCooling;
const qwenRecentlyHot = (model) => qwenBackoff(model).modelCooling;
const qwenProviderHot = () => qwenBackoff("*").providerCooling;

const orderQwenTasks = (tasks) => tasks
  .map((taskName, index) => {
    const model = ROUTING.tasks?.[taskName]?.model || "";
    return { taskName, index, cooling: qwenModelCooling(model) || qwenQuotaCooling(model), hot: qwenRecentlyHot(model) };
  })
  .sort((a, b) => Number(a.cooling) - Number(b.cooling) || Number(a.hot) - Number(b.hot) || a.index - b.index)
  .map(row => row.taskName);

// Spread independent visual judgements across every currently healthy authorized lane instead of
// sending the whole episode to the first model until it exhausts. The seed is request-bound, so
// retries/resumes choose the same initial lane for the same evidence while different allocations
// naturally fan out across Qwen3.5/VL capacity. Cooling/quota state still removes dead lanes first.
const rotateQwenTasksForInput = (tasks, input = {}) => {
  if (tasks.length < 2) return tasks;
  const seed = crypto.createHash("sha256").update(JSON.stringify({
    userText: String(input.userText || ""),
    media: (Array.isArray(input.media) ? input.media : []).map(item => ({
      mimeType: item?.mimeType || "",
      sha256: item?.sha256 || "",
      base64Length: String(item?.base64 || "").length,
    })),
  })).digest().readUInt32BE(0) % tasks.length;
  return [...tasks.slice(seed), ...tasks.slice(0, seed)];
};

const isRetryableVisualFailure = (value) => {
  if (!value?.fallback || value?.retryable !== true) return false;
  const cls = String(value.errorClass || "").toLowerCase();
  return cls === "network" || cls === "provider-unavailable" || cls === "provider-error" || cls === "http-502" || cls === "http-503" || cls === "http-504";
};

// The shared quota ledger can prove monthly-token exhaustion before a call is attempted.
// Keep exhausted lanes out of dispatch so newly added free-quota models are used immediately;
// callAlibaba's reservation remains the final cross-process authority.
const qwenQuotaBucket = (() => {
  try {
    const env = loadEnv(ROOT);
    const key = env.ALIBABA_KEY || env.ALIBABA_DASHSCOPE_API_KEY || "";
    return key ? quotaBucketId(key) : null;
  } catch { return null; }
})();
const qwenQuotaCooling = (model) => {
  try {
    const limits = ROUTING.alibabaModelLimits?.[model];
    if (!qwenQuotaBucket || !limits) return false;
    return !checkAvailability(ROOT, model, 0, limits, undefined, qwenQuotaBucket).available;
  } catch { return false; }
};
// Keep the historical aggregate task name for lane sizing and compatibility.  The actual
// per-request route is selected below from the attached evidence: image/strip payloads use the
// fast high-quota VL pool, while native video/audio stays on Omni so temporal/audio evidence is
// never silently downgraded to an image-only judgement.
const REVIEW_TASK_NAME = QWEN_MEDIA_ENABLED ? "media-review-qwen" : "media-review";
const MEDIA_TASK = ROUTING.tasks?.[REVIEW_TASK_NAME] || {};
const MEDIA_REVIEW_LANES = MEDIA_TASK.provider === "alibaba"
  // Keep concurrency bounded by the model's RPM policy while allowing the verified high-quota
  // Qwen VL lanes to use their available headroom. The shared TPM reservation and cooldown ledger
  // remain the hard limits; eight lanes is the ceiling so parallel episodes cannot create a burst
  // larger than the provider window. Lower-RPM lanes retain a floor of four for useful overlap.
  ? (qwenProviderHot() ? 1 : Math.max(1, Math.min(8, Math.max(4, Math.floor((Number(ROUTING.alibabaModelLimits?.[MEDIA_TASK.model]?.rpm) || 24) / 6)))))
  : mediaReviewConcurrency({
      keyCount: configuredGeminiKeyCount(loadEnv(ROOT)),
      sharedScope: recentGeminiSharedScopeSignal(ROOT),
    });

const REVIEW_DIR = path.join(ROOT, "assets", "history", "_review");
const CANDIDATES = path.join(REVIEW_DIR, "candidates.json");
const SELECTIONS = path.join(REVIEW_DIR, "selections.json");
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

const SHORTLIST = path.join(REVIEW_DIR, "shortlist.json");

if (!fs.existsSync(CANDIDATES)) { console.error(`missing ${path.relative(ROOT, CANDIDATES)}`); process.exit(1); }
const sheet = read(CANDIDATES);
const CURRENT_CANDIDATES_SHA256 = sha256File(CANDIDATES).toLowerCase();
for (const record of Object.values(sheet.items || {})) {
  const effective = effectiveActionRequirement(record);
  if (effective) record.actionRequirement = effective;
}
let QUALIFICATION_FIXTURE_REVIEW_CONTEXT = null;
try {
  QUALIFICATION_FIXTURE_REVIEW_CONTEXT = resolveBuild1QualificationFixtureReviewContext({
    root: ROOT,
    env: process.env,
    episode: EP,
    sheetEpisode: sheet.episode,
  });
} catch (error) {
  console.error(`llm_review_media: Build-1 fixture review identity failed closed (${error.message})`);
  process.exit(3);
}
let verifierRepairPlan = null;
if (VERIFIER_REPAIR_ONLY_ARG) {
  try { verifierRepairPlan = read(VERIFIER_REPAIR_FILE); } catch (error) {
    console.error(`llm_review_media: --verifier-repair requires ${path.relative(ROOT, VERIFIER_REPAIR_FILE)} (${error.message})`);
    process.exit(3);
  }
  if (verifierRepairPlan?.schemaVersion !== 1 || verifierRepairPlan.kind !== "s15-verifier-selected-winner-repair" || verifierRepairPlan.scope !== "selected-winners-only" || verifierRepairPlan.adaptiveWidening !== false || verifierRepairPlan.episode !== EP || verifierRepairPlan.batchHash !== sheet.batchHash || !verifierRepairPlan.recoveryId || !verifierRepairPlan.frontierDigest || !verifierRepairPlan.dispatchSummaryPath || !Array.isArray(verifierRepairPlan.units) || !verifierRepairPlan.units.length) {
    console.error("llm_review_media: verifier-repair work order is foreign, empty, malformed, or permits widening; refusing provider dispatch");
    process.exit(3);
  }
  for (const row of verifierRepairPlan.units) {
    if (!row?.allocationId || !row?.candidateId || !row?.artifactHash || !row?.reviewContract || !row?.capability || row.canonicalEvidenceComplete === true || !["image-semantic", "temporal-video-review"].includes(row.capability)) {
      console.error("llm_review_media: verifier-repair work order contains an unbound or already-admissible unit; refusing provider dispatch");
      process.exit(3);
    }
  }
}
// A provider outage is not a semantic frontier.  The marker is written only by this reviewer
// after a current-batch row returned a typed transport/rate-limit result, and is consumed once
// the same exact batch is retried.  Stale/foreign markers are inert; they never widen a new batch.
if (!LEDGER_RECONCILE_ONLY && !NO_CANDIDATE_REVIEW_TRANSMISSION_AUTHORITY && !FRONTIER_ONLY_ARG && fs.existsSync(TRANSPORT_FRONTIER_MARKER)) {
  try {
    const marker = read(TRANSPORT_FRONTIER_MARKER);
    if (marker?.schemaVersion === 1 && marker.mode === "transport" && marker.episode === EP && marker.batchHash === sheet.batchHash && Array.isArray(marker.names)) {
      TRANSPORT_ONLY = true;
      if (/^[a-f0-9]{64}$/i.test(String(marker.reviewContractSha256 || ""))) transportMarkerReviewContractSha256 = String(marker.reviewContractSha256);
      for (const name of marker.names) if (sheet.items?.[name]?.outcome === "selected") transportRetryNames.add(name);
      for (const row of Array.isArray(marker.rows) ? marker.rows : []) {
        if (row?.name && transportRetryNames.has(row.name)) transportRetryClasses.set(row.name, row.classification || "provider-transport");
      }
    }
  } catch { /* malformed marker remains inert; the normal reviewer fails closed */ }
}
if (!LEDGER_RECONCILE_ONLY && !EXACT_SUCCESSOR_BOUNDARY && fs.existsSync(SPARSE_FRONTIER_MARKER)) {
  try {
    // The pure decoder preserves the exact legacy scopes that this consumer has always
    // recognized: marker?.reviewScope === "action-only" and
    // marker?.reviewScope === "materialization-follow-up" and
    // marker?.reviewScope === "reconciliation-only" remain typed, bounded routes.
    const marker = read(SPARSE_FRONTIER_MARKER);
    if (marker?.reviewScope === "materialization-follow-up") {
      materializationFollowupMarker = marker;
      const dispatch = readMaterializationFollowupDispatch();
      if (!dispatch.ok) {
        console.error(`llm_review_media: materialization follow-up dispatch seal invalid (${dispatch.reason}); refusing global-summary fallback`);
        process.exit(3);
      }
    }
    const scope = decodeFrontierMarkerScope(marker, {
      episode: EP,
      batchHash: sheet.batchHash,
      explicitFrontier: FRONTIER_ONLY_ARG,
    });
    FRONTIER_ONLY = scope.frontierOnly;
    LEDGER_RECOVERY_ONLY = scope.ledgerRecoveryOnly;
    LEDGER_MISS_ONLY = scope.ledgerMissOnly;
    ASSIGNMENT_ACTION_ONLY = scope.assignmentActionOnly;
    ACTION_ONLY = scope.actionOnly;
    MATERIALIZATION_FOLLOWUP_ONLY = scope.materializationFollowupOnly;
    RECONCILIATION_ONLY = scope.reconciliationOnly;
    sparseMarkerNamesForPrecedence = scope.names;
  } catch { /* malformed marker remains inert; explicit --frontier remains bounded */ }
}
// Targeted source replenishment is an exact new-candidate frontier. A stale marker must stop
// before any provider call; it must never degrade to the execution map's ordinary --all route.
if (!LEDGER_RECONCILE_ONLY && !EXACT_SUCCESSOR_BOUNDARY && fs.existsSync(SPARSE_FRONTIER_MARKER)) {
  try {
    const marker = read(SPARSE_FRONTIER_MARKER);
    if (marker?.schemaVersion === 1 && marker.reviewScope === "targeted-source-replenishment") {
      targetedSourceMarker = marker;
      if (marker.episode !== EP || marker.batchHash !== sheet.batchHash) {
        console.error("llm_review_media: targeted source replenishment marker is stale or foreign; refusing broad review fallback");
        process.exit(3);
      }
      FRONTIER_ONLY = true;
      TARGETED_SOURCE_REPLENISHMENT_ONLY = true;
      LEDGER_RECOVERY_ONLY = false;
      LEDGER_MISS_ONLY = false;
      ASSIGNMENT_ACTION_ONLY = false;
      ACTION_ONLY = false;
      MATERIALIZATION_FOLLOWUP_ONLY = false;
      RECONCILIATION_ONLY = false;
      sparseMarkerNamesForPrecedence = Array.isArray(marker.names) ? new Set(marker.names) : new Set();
    }
  } catch {
    console.error("llm_review_media: targeted source replenishment marker is malformed; refusing broad review fallback");
    process.exit(3);
  }
}
// Selected-winner verifier repair has its own generated work order and exact continuation
// identity. It must not inherit a broader semantic/action/transport marker or read any historical
// frontier rows; the plan's units are the only candidate pairs eligible for this run.
if (VERIFIER_REPAIR_ONLY_ARG) {
  FRONTIER_ONLY = true;
  TRANSPORT_ONLY = false;
  LEDGER_RECOVERY_ONLY = false;
  LEDGER_MISS_ONLY = false;
  ASSIGNMENT_ACTION_ONLY = false;
  ACTION_ONLY = false;
  MATERIALIZATION_FOLLOWUP_ONLY = false;
  RECONCILIATION_ONLY = false;
  TARGETED_SOURCE_REPLENISHMENT_ONLY = false;
  sparseMarkerNamesForPrecedence = null;
}
// A transport retry has strict precedence over any older semantic-frontier marker. The prior
// marker remains on disk for audit/recovery history, but it must not activate ledger hydration or
// widen candidate work while provider evidence is the only missing input.
// When a different sparse recovery is already active, only transport rows inside that exact scope
// may preempt it. Historical rows from a broader or older attempt remain audit evidence and cannot
// hijack an assignment/action frontier.
if (TRANSPORT_ONLY && FRONTIER_ONLY && sparseMarkerNamesForPrecedence) {
  transportRetryNames = new Set([...transportRetryNames].filter(name => sparseMarkerNamesForPrecedence.has(name)));
  for (const name of [...transportRetryClasses.keys()]) if (!transportRetryNames.has(name)) transportRetryClasses.delete(name);
  if (!transportRetryNames.size) TRANSPORT_ONLY = false;
}
if (TRANSPORT_ONLY) FRONTIER_ONLY = false;

// shortlist.json is what author_stock_shortlist.mjs authored and --strips actually materialized --
// candidates.json's own per-candidate reviewIndex field is a SEPARATE, earlier ordering that can
// point at an id --strips never touched. Confirmed live (2026-07-28): falling back to reviewIndex
// picked a never-materialized candidate for 76/193 items on the first real run of this tool,
// erroring "no materialized review artifact" for every one. shortlist[name][0] is the id --strips
// actually processed, so it is the only correct default pick when no prior selections.json entry
// exists.
let shortlistByName = {};
if (fs.existsSync(SHORTLIST)) {
  try { const doc = read(SHORTLIST); if (doc.batchHash === sheet.batchHash) shortlistByName = doc.items || {}; } catch { /* fall back to reviewIndex if unreadable/stale */ }
}
// A conflict-directed frontier is an activation request, not a new shortlist producer.  S14
// materializes the exact beat/candidate pairs and leaves this current-batch request in place; on
// the next review pass those pairs must be opened by the reviewer even though they were outside the
// original three-item shortlist.  Merge only validated current-batch pairs into the in-memory
// review reservoir; never rewrite shortlist.json or activate a foreign/unknown candidate.
const FRONTIER_REQUEST = path.join(REVIEW_DIR, "frontier_expansion.json");
const sparseFrontierNames = new Set();
const sparseFrontierIdsByName = new Map();
let exactFrontierMarker = null;
// The exact continuation has two durable pair sources: semantic/assignment pairs in
// frontier_expansion.json and the separate action-window recovery rows. Keep both immutable
// inputs so the sealed dispatch scope can account for all 1,068 units (not only the 1,060 image
// pairs) before any candidate reaches a provider adapter.
const exactFrontierPairs = [];
if (RESTORED_RESIDUAL_MODE) {
  if (!RESTORED_RESIDUAL_PLAN_SHA256 || !RESTORED_RESIDUAL_ROUTE_SUMMARY_PATH || !RESTORED_RESIDUAL_ROUTE_SUMMARY_SHA256 || !RESTORED_RESIDUAL_VERDICT_PATH) {
    console.error("llm_review_media: restored residual execution requires exact plan SHA, route-summary path/SHA, and verdict path");
    process.exit(3);
  }
  try {
    const built = buildS15RestoredResidualExecutionBridge({
      root: ROOT,
      planPath: RESTORED_RESIDUAL_PLAN_PATH,
      planSha256: RESTORED_RESIDUAL_PLAN_SHA256,
      routeSummaryPath: RESTORED_RESIDUAL_ROUTE_SUMMARY_PATH,
      routeSummarySha256: RESTORED_RESIDUAL_ROUTE_SUMMARY_SHA256,
      unitSelector: RESTORED_RESIDUAL_UNIT,
    });
    const seal = persistS15RestoredResidualExecutionSeal({root: ROOT, summary: built.summary, outputPath: RESTORED_RESIDUAL_EXECUTION_SEAL_PATH});
    restoredResidualExecution = {...built, seal};
    const unit = built.summary.units[0];
    exactFrontierMarker = {kind: built.summary.kind, episode: EP, mode: "restored-residual", frontierDigest: built.executionIdentity, rows: [unit]};
    exactFrontierPairs.push({name: unit.allocationId, allocationId: unit.allocationId, candidateId: unit.candidateId, sourceWorkId: String(unit.sourceWorkId || ""), reviewContract: unit.reviewContract, reviewAdmissibilityContractSha256: unit.reviewAdmissibilityContractSha256, reviewAdmissibilityManifest: unit.reviewAdmissibilityManifest, reviewExecutionContractSha256: unit.reviewExecutionContractSha256, reviewExecutionManifest: unit.reviewExecutionManifest, selectionProjectionSha256: unit.selectionProjectionSha256, selectionProjectionManifest: unit.selectionProjectionManifest, artifactHash: unit.artifactHash, source: "s15-restored-residual"});
    sparseFrontierNames.add(unit.allocationId);
    sparseFrontierIdsByName.set(unit.allocationId, [unit.candidateId]);
    shortlistByName[unit.allocationId] = [unit.candidateId];
    FRONTIER_ONLY = true;
  } catch (error) {
    console.error(`llm_review_media: restored residual execution refused before egress (${error.message})`);
    process.exit(3);
  }
}
if (EXACT_SUCCESSOR_BOUNDARY) {
  const frontierFile = path.resolve(ROOT, EXACT_SUCCESSOR_FRONTIER_PATH);
  if (!EXACT_SUCCESSOR_FRONTIER_PATH || !/^[a-f0-9]{64}$/.test(EXACT_SUCCESSOR_FRONTIER_SHA256) || (frontierFile !== ROOT && !frontierFile.startsWith(`${ROOT}${path.sep}`)) || !fs.existsSync(frontierFile) || sha256File(frontierFile).toLowerCase() !== EXACT_SUCCESSOR_FRONTIER_SHA256) {
    console.error("llm_review_media: exact successor frontier path/SHA is missing, foreign, or drifted; refusing review");
    process.exit(3);
  }
  const frontier = read(frontierFile);
  if (frontier.kind !== "s15-deficiency-new-only-review-frontier-v1" || frontier.episode !== EP || !EXACT_SUCCESSOR_RECOVERY_ID || (EXACT_SUCCESSOR_REVIEW_MODE && (!EXACT_SUCCESSOR_SOURCE_WORK_ID || !EXACT_SUCCESSOR_ALLOCATION_ID || !EXACT_SUCCESSOR_CANDIDATE_ID))) {
    console.error("llm_review_media: exact successor frontier identity is incomplete or foreign; refusing review");
    process.exit(3);
  }
  const matches = EXACT_SUCCESSOR_REVIEW_MODE
    ? (frontier.rows || []).filter(row => String(row.allocationId) === EXACT_SUCCESSOR_ALLOCATION_ID && String(row.candidateId) === EXACT_SUCCESSOR_CANDIDATE_ID && String(row.sourceWorkId) === EXACT_SUCCESSOR_SOURCE_WORK_ID && String(row.reviewContract || "media-review-v4") === EXACT_SUCCESSOR_REVIEW_CONTRACT)
    : (frontier.rows || []);
  if ((EXACT_SUCCESSOR_REVIEW_MODE && matches.length !== 1) || (EXACT_SUCCESSOR_SOLVER_MODE && !matches.length)) {
    console.error("llm_review_media: exact successor tuple is absent or ambiguous in the sealed frontier; refusing review");
    process.exit(3);
  }
  const candidate = EXACT_SUCCESSOR_REVIEW_MODE ? sheet.items?.[EXACT_SUCCESSOR_ALLOCATION_ID]?.candidates?.find(row => String(row?.id) === EXACT_SUCCESSOR_CANDIDATE_ID) : null;
  const artifactPath = candidate?.mediaType === "video" ? candidate?.localStrip : candidate?.mediaType === "audio" ? candidate?.localWaveform : candidate?.localPreview;
  const artifactFile = artifactPath ? path.resolve(ROOT, artifactPath) : null;
  const artifactHash = String(candidate?.reviewEvidence?.artifactSha256 || candidate?.artifactHash || candidate?.contentHash || "").toLowerCase();
  if (EXACT_SUCCESSOR_REVIEW_MODE && (!candidate || !artifactFile || !fs.existsSync(artifactFile) || !/^[a-f0-9]{64}$/.test(artifactHash) || sha256File(artifactFile).toLowerCase() !== artifactHash || String(matches[0].artifactHash || "").toLowerCase() !== artifactHash)) {
    console.error("llm_review_media: exact successor candidate/artifact tuple is missing or hash-drifted; refusing review");
    process.exit(3);
  }
  exactFrontierMarker = {...frontier, mode: "exact-successor", reviewScope: "targeted-source-replenishment"};
  if (EXACT_SUCCESSOR_REVIEW_MODE) {
    exactFrontierPairs.push({name: EXACT_SUCCESSOR_ALLOCATION_ID, allocationId: EXACT_SUCCESSOR_ALLOCATION_ID, candidateId: EXACT_SUCCESSOR_CANDIDATE_ID, sourceWorkId: String(matches[0].sourceWorkId || EXACT_SUCCESSOR_SOURCE_WORK_ID), reviewContract: EXACT_SUCCESSOR_REVIEW_CONTRACT, reviewAdmissibilityContractSha256: matches[0].reviewAdmissibilityContractSha256, reviewAdmissibilityManifest: matches[0].reviewAdmissibilityManifest, reviewExecutionContractSha256: matches[0].reviewExecutionContractSha256, reviewExecutionManifest: matches[0].reviewExecutionManifest, selectionProjectionSha256: matches[0].selectionProjectionSha256, selectionProjectionManifest: matches[0].selectionProjectionManifest, artifactHash, source: "s15-deficiency-successor"});
    sparseFrontierNames.add(EXACT_SUCCESSOR_ALLOCATION_ID);
    sparseFrontierIdsByName.set(EXACT_SUCCESSOR_ALLOCATION_ID, [EXACT_SUCCESSOR_CANDIDATE_ID]);
    shortlistByName[EXACT_SUCCESSOR_ALLOCATION_ID] = [EXACT_SUCCESSOR_CANDIDATE_ID];
  } else {
    for (const row of matches) {
      const current = sheet.items?.[row.allocationId]?.candidates?.find(item => String(item?.id) === String(row.candidateId));
      const currentPath = current?.mediaType === "video" ? current?.localStrip : current?.localPreview;
      const currentFile = currentPath ? path.resolve(ROOT, currentPath) : null;
      const currentHash = String(current?.reviewEvidence?.artifactSha256 || current?.artifactHash || current?.contentHash || "").toLowerCase();
      if (!currentFile || !fs.existsSync(currentFile) || !/^[a-f0-9]{64}$/.test(currentHash) || sha256File(currentFile).toLowerCase() !== currentHash || String(row.artifactHash || "").toLowerCase() !== currentHash) {
        console.error("llm_review_media: exact successor solver frontier contains a foreign or hash-drifted candidate"); process.exit(3);
      }
      exactFrontierPairs.push({name: String(row.allocationId), allocationId: String(row.allocationId), candidateId: String(row.candidateId), sourceWorkId: String(row.sourceWorkId || ""), reviewContract: String(row.reviewContract || "media-review-v4"), reviewAdmissibilityContractSha256: row.reviewAdmissibilityContractSha256, reviewAdmissibilityManifest: row.reviewAdmissibilityManifest, reviewExecutionContractSha256: row.reviewExecutionContractSha256, reviewExecutionManifest: row.reviewExecutionManifest, selectionProjectionSha256: row.selectionProjectionSha256, selectionProjectionManifest: row.selectionProjectionManifest, artifactHash: currentHash, source: "s15-deficiency-successor"});
    }
  }
  FRONTIER_ONLY = true;
}
if (VERIFIER_REPAIR_ONLY_ARG) {
  // The generated repair order is a self-contained exact frontier. Do not consult
  // frontier_expansion.json or action_window_recovery.json in this mode: those files describe
  // the broader 44/1,060 recovery universe and are intentionally outside this repair checkpoint.
  exactFrontierMarker = verifierRepairPlan;
  for (const row of verifierRepairPlan.units) {
    const name = String(row.allocationId), candidateId = String(row.candidateId);
    const record = sheet.items?.[name];
    const candidate = record?.candidates?.find(item => String(item?.id) === candidateId);
    if (!record || record.outcome !== "selected" || !candidate || String(candidate.reviewEvidence?.artifactSha256 || "").toLowerCase() !== String(row.artifactHash).toLowerCase()) {
      console.error(`llm_review_media: verifier-repair unit is stale or foreign for ${name}/${candidateId}; refusing dispatch`);
      process.exit(3);
    }
    exactFrontierPairs.push({name, allocationId: name, candidateId, reviewContract: String(row.reviewContract), reviewAdmissibilityContractSha256: row.reviewAdmissibilityContractSha256, reviewAdmissibilityManifest: row.reviewAdmissibilityManifest, reviewExecutionContractSha256: row.reviewExecutionContractSha256, reviewExecutionManifest: row.reviewExecutionManifest, selectionProjectionSha256: row.selectionProjectionSha256, selectionProjectionManifest: row.selectionProjectionManifest, artifactHash: String(row.artifactHash).toLowerCase(), source: "verifier-repair-work-order"});
    sparseFrontierNames.add(name);
    const ids = sparseFrontierIdsByName.get(name) || [];
    if (!ids.includes(candidateId)) ids.push(candidateId);
    sparseFrontierIdsByName.set(name, ids);
    const current = Array.isArray(shortlistByName[name]) ? shortlistByName[name] : [];
    if (!current.includes(candidateId)) shortlistByName[name] = [...current, candidateId];
  }
}
if (!EXACT_SUCCESSOR_BOUNDARY && !VERIFIER_REPAIR_ONLY_ARG && FRONTIER_ONLY && fs.existsSync(SPARSE_FRONTIER_MARKER)) {
  try {
    const marker = read(SPARSE_FRONTIER_MARKER);
    exactFrontierMarker = marker;
    if (marker.schemaVersion === 1 && marker.mode === "frontier" && marker.batchHash === sheet.batchHash && marker.episode === EP && Array.isArray(marker.names)) {
      for (const name of marker.names) if (sheet.items?.[name]?.outcome === "selected") sparseFrontierNames.add(name);
    }
  } catch { /* malformed marker remains inert */ }
}
if (!EXACT_SUCCESSOR_BOUNDARY && TARGETED_SOURCE_REPLENISHMENT_ONLY && targetedSourceMarker) {
  for (const name of sparseFrontierNames) {
    const record = sheet.items?.[name];
    const ids = Array.isArray(targetedSourceMarker.candidateIdsByName?.[name])
      ? targetedSourceMarker.candidateIdsByName[name].filter(candidateId => record?.candidates?.some(candidate => candidate?.id === candidateId))
      : [];
    if (!ids.length) {
      console.error(`llm_review_media: targeted source replenishment marker has no current candidate IDs for ${name}; refusing broad fallback`);
      process.exit(3);
    }
    sparseFrontierIdsByName.set(name, [...new Set(ids)]);
  }
  if (!sparseFrontierNames.size) {
    console.error("llm_review_media: targeted source replenishment marker has no selected current names; refusing broad fallback");
    process.exit(3);
  }
}
if (!EXACT_SUCCESSOR_BOUNDARY && !VERIFIER_REPAIR_ONLY_ARG && !TARGETED_SOURCE_REPLENISHMENT_ONLY && fs.existsSync(FRONTIER_REQUEST)) {
  try {
    const frontier = read(FRONTIER_REQUEST);
    if (frontier.schemaVersion === 1 && frontier.batchHash === sheet.batchHash && (!frontier.episode || frontier.episode === EP) && Array.isArray(frontier.pairs)) {
      const byName = new Map(Object.entries(sheet.items || {}));
      for (const pair of frontier.pairs) {
        const name = String(pair?.name || ""), candidateId = String(pair?.candidateId || "");
        if ((ASSIGNMENT_ACTION_ONLY || RECONCILIATION_ONLY) && !sparseFrontierNames.has(name)) continue;
        const record = byName.get(name);
        if (!record || !candidateId || !Array.isArray(record.candidates) || !record.candidates.some(candidate => candidate?.id === candidateId)) continue;
        exactFrontierPairs.push({name, allocationId: name, candidateId, source: "frontier_expansion"});
        sparseFrontierNames.add(name);
        const ids = sparseFrontierIdsByName.get(name) || [];
        if (!ids.includes(candidateId)) ids.push(candidateId);
        sparseFrontierIdsByName.set(name, ids);
        const current = Array.isArray(shortlistByName[name]) ? shortlistByName[name] : [];
        if (!current.includes(candidateId)) shortlistByName[name] = [...current, candidateId];
      }
    }
  } catch { /* malformed/stale requests remain inert; the normal review frontier will regenerate them */ }
}
if (!EXACT_SUCCESSOR_BOUNDARY && !VERIFIER_REPAIR_ONLY_ARG && FRONTIER_ONLY && fs.existsSync(path.join(REVIEW_DIR, "action_window_recovery.json"))) {
  try {
    const action = read(path.join(REVIEW_DIR, "action_window_recovery.json"));
    if (action.schemaVersion === 1 && action.batchHash === sheet.batchHash && (!action.episode || action.episode === EP) && Array.isArray(action.rows)) {
      for (const row of action.rows) {
        const name = String(row?.name || ""), record = sheet.items?.[name];
        if (!record || !Array.isArray(row?.candidateIds)) continue;
        sparseFrontierNames.add(name);
        const current = Array.isArray(shortlistByName[name]) ? shortlistByName[name] : [];
        const valid = row.candidateIds.filter(id => record.candidates?.some(candidate => candidate?.id === id));
        const ids = sparseFrontierIdsByName.get(name) || [];
        for (const id of valid) {
          exactFrontierPairs.push({name, allocationId: name, candidateId: id, source: "action_window_recovery"});
          if (!ids.includes(id)) ids.push(id);
        }
        sparseFrontierIdsByName.set(name, ids);
        shortlistByName[name] = [...new Set([...current, ...valid])];
      }
    }
  } catch { /* malformed/stale action rows remain inert */ }
}

// The hermetic Build-1 fixture may be the first consumer of an exact continuation, before a
// provider dispatch-summary artifact exists.  Materialize that summary from the already
// hash-bound frontier marker so the normal --frontier reviewer can establish its exact scope.
// This is intentionally qualification-only and refuses to overwrite a present summary whose
// identity does not match the current episode/batch/recovery marker.
function ensureQualificationExactDispatchSummary() {
  if (!QUALIFICATION_FIXTURE_REVIEW_CONTEXT || !FRONTIER_ONLY || !exactFrontierPairs.length) return null;
  const marker = exactFrontierMarker || {};
  const recoveryId = String(marker.recoveryId || "").trim();
  const frontierDigest = String(marker.frontierDigest || "").trim().toLowerCase();
  if (!recoveryId || !/^[a-f0-9]{64}$/i.test(frontierDigest)) return null;
  const summaryFile = S15_DISPATCH_SUMMARY_FILE;
  if (fs.existsSync(summaryFile)) {
    try {
      const existing = read(summaryFile);
      if (existing?.status === "read-only-plan" && existing?.episode === EP && existing?.stage === "S15" &&
          existing?.batchHash === sheet.batchHash && existing?.recoveryId === recoveryId &&
          String(existing?.frontierDigest || "").toLowerCase() === frontierDigest && Array.isArray(existing?.units)) return existing;
    } catch { /* a malformed pre-existing summary remains a typed failure below */ }
    return null;
  }
  const units = [];
  for (const pair of exactFrontierPairs) {
    const allocationId = String(pair?.allocationId || pair?.name || "").trim();
    const candidateId = String(pair?.candidateId || "").trim();
    const record = sheet.items?.[allocationId];
    const candidate = record?.candidates?.find(row => String(row?.id || "") === candidateId);
    const artifactPath = candidate?.mediaType === "video" ? candidate?.localStrip : candidate?.mediaType === "audio" ? candidate?.localWaveform : candidate?.localPreview;
    const artifactFile = artifactPath ? path.resolve(ROOT, String(artifactPath).replaceAll("\\", "/")) : null;
    if (!allocationId || !candidateId || !record || !candidate || !artifactFile || !fs.existsSync(artifactFile) || !fs.statSync(artifactFile).isFile()) return null;
    const artifactHash = String(candidate.reviewEvidence?.artifactSha256 || "").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(artifactHash) || sha256File(artifactFile).toLowerCase() !== artifactHash) return null;
    const isTemporal = String(candidate.mediaType || record.mediaType || "").toLowerCase() === "video" && effectiveActionRequirement(record)?.mode === "required";
    units.push({
      allocationIds: [allocationId], allocationId, candidateId,
      sourceWorkId: String(pair?.sourceWorkId || ""), artifactHash,
      reviewContract: String(pair?.reviewContract || "media-review-v4"),
      capability: isTemporal ? "temporal-video-review" : "image-semantic",
      modality: isTemporal ? "video" : "image",
    });
  }
  const unique = new Set(units.map(unit => `${unit.allocationId}\u0000${unit.candidateId}`));
  if (!units.length || unique.size !== units.length) return null;
  const summary = {schemaVersion: 1, kind: "s15-exact-dispatch-summary", status: "read-only-plan", episode: EP, stage: "S15", batchHash: sheet.batchHash, recoveryId, frontierDigest, transmissionOpened: false, providerCalls: 0, networkRequests: 0, adaptiveWidening: false, broadReplayForbidden: true, units};
  fs.mkdirSync(path.dirname(summaryFile), {recursive: true});
  const temp = `${summaryFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(summary, null, 2)}\n`);
  try { fs.renameSync(temp, summaryFile); } catch (error) { try { fs.rmSync(temp, {force: true}); } catch {} throw error; }
  return summary;
}

// REVIEWER IDENTITY IS RECORDED, NOT ASSUMED (2026-08-07). verify_media_review.mjs proves ITS own
// stage is separate from candidate production, but the stage that actually drafts these verdicts --
// this one -- recorded only a role string. "independent-media-critic" is a claim; without the run id
// that produced the file there is nothing to check the claim against, and the drafting reviewer could
// have run inside the producer's own stage with no trace. The ids below make the separation an
// assertable fact. They come from the machine-issued stage context, never generated here: a
// synthesised id would prove exactly nothing while looking like proof.
const REVIEWER_RUN_ID = String(process.env.STAGE_RUN_ID || "");
const PRODUCER_RUN_ID = String(sheet.producerRunId || "");
if (!REVIEWER_RUN_ID) throw new Error("llm_review_media: no machine-issued STAGE_RUN_ID -- the drafting reviewer's independence cannot be evidenced, so it must not write verdicts");
if (!PRODUCER_RUN_ID) throw new Error("llm_review_media: candidates.json carries no producerRunId -- there is nothing to prove this review is separate from, so it must not proceed");
if (REVIEWER_RUN_ID === PRODUCER_RUN_ID) throw new Error(`llm_review_media: this stage (${REVIEWER_RUN_ID}) IS the stage that produced the candidates -- a reviewer cannot be its own producer`);
// Which model actually judged, not which model was configured: the routing chain falls back per call,
// so the configured model and the deciding one are frequently different.
const reviewerModels = new Set();
// A native Qwen transport failure is not an editorial miss.  Keep a run-scoped circuit for
// repeated unknown native-media failures so one broken Omni route cannot be retried once per
// remaining beat while the same Gemini bridge is already available.  The circuit is deliberately
// in-memory: persisted provider backoff remains the cross-process authority, while this narrower
// guard prevents a single run from rediscovering the same transport defect over and over.
const qwenRunUnavailable = new Set();
const qwenRunFailureStreak = new Map();
const reviewMetrics = {
  startedAt: Date.now(),
  reviewTaskCalls: 0,
  logicalReviewTasks: 0,
  providerDispatches: 0,
  comparativeBatches: 0,
  ledgerHits: 0,
  gatewayPoolDispatches: 0,
  gatewaySchemaAdmitted: 0,
  gatewaySchemaRejected: 0,
  freeFirstRoutes: [],
  qwenRunCircuits: [],
  authorizationRequired: false,
  qualificationFixtureReviews: 0,
  allocations: [],
};

const classifyGapReason = (value = "") => {
  const raw = String(value || "").toLowerCase();
  // Gap messages embed the allocation name (often ending in `_stock` or `_open-media`).
  // Remove quoted identifiers before semantic classification so provider/lane names cannot
  // masquerade as content deficiencies.
  const text = raw.replace(/"[^"]*"/g, " ");
  if (/strips-rejected|fetch failed|missing.*artifact|technical|ineligible/.test(text)) return "technical_failure";
  if (/reuse cap|too close|reuse|oversubscribed|conflict|spacing/.test(text)) return "reuse_conflict";
  if (/broader\/different query|no candidate/.test(text)) return "no_viable_candidate";
  if (/right|license|credit|copyright/.test(text)) return "rights_failure";
  if (/action|motion|timeline|usable window/.test(text)) return "action_missing";
  if (/duration|\btoo short\b|\bshort duration\b|\blength\b/.test(text)) return "insufficient_duration";
  if (/time|period|era|date/.test(text)) return "wrong_time_period";
  if (/location|place|geograph|factory exterior/.test(text)) return "location_missing";
  if (/named|specific|entity|subject/.test(text)) return "subject_specificity";
  if (/reuse|oversubscribed|conflict|reuse cap|spacing|too close/.test(text)) return "reuse_conflict";
  if (/resolution|quality|blur|pixel|defect/.test(text)) return "poor_resolution";
  if (/generic|stock|illustrative/.test(text)) return "generic_subject";
  return "other";
};

function gapTaxonomy() {
  const result = {};
  try {
    const file = path.join(REVIEW_DIR, "shortlist_gaps.json");
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const gap of Array.isArray(doc?.gaps) ? doc.gaps : []) {
      const key = classifyGapReason(gap?.reason || gap?.deficiency || gap?.error);
      result[key] = (result[key] || 0) + 1;
    }
  } catch { /* diagnostic only */ }
  return result;
}

function spendMetrics() {
  const result = { rows: 0, providerRequestAttempts: 0, successfulProviderRequests: 0,
    rateLimitedAttempts: 0, zeroTokenAttempts: 0, transportFailures: 0, byModel: {},
    latencyMs: { count: 0, p50: null, p95: null, max: null } };
  try {
    const file = path.join(ROOT, "build", "analytics", "llm_spend.jsonl");
    const start = new Date(reviewMetrics.startedAt).toISOString();
    const rows = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter((row) => row && row.episode === EP && String(row.at || "") >= start);
    result.rows = rows.length;
    const latencies = [];
    for (const row of rows) {
      const attempts = Math.max(1, Number(row.attempts || 1));
      result.providerRequestAttempts += attempts;
      if (row.outcome === "ok") result.successfulProviderRequests += 1;
      const errorClass = String(row.errorClass || "").toLowerCase();
      if (/rate-limit|quota/.test(errorClass)) result.rateLimitedAttempts += attempts;
      if (Number(row.promptTokens || 0) + Number(row.completionTokens || 0) === 0) result.zeroTokenAttempts += attempts;
      if (row.outcome === "error" && !/rate-limit|quota/.test(errorClass)) result.transportFailures += attempts;
      const key = `${row.provider || "unknown"}/${row.model || "unknown"}`;
      result.byModel[key] = (result.byModel[key] || 0) + 1;
      const duration = Number(row.durationMs);
      if (Number.isFinite(duration) && duration >= 0) latencies.push(duration);
    }
    latencies.sort((a, b) => a - b);
    if (latencies.length) {
      const percentile = p => latencies[Math.min(latencies.length - 1, Math.floor((latencies.length - 1) * p))];
      result.latencyMs = { count: latencies.length, p50: percentile(0.5), p95: percentile(0.95), max: latencies[latencies.length - 1] };
    }
  } catch { /* diagnostic only */ }
  return result;
}

function allocationSummary() {
  const rows = reviewMetrics.allocations.slice().sort((a, b) => b.wallMs - a.wallMs);
  const values = rows.map((row) => row.wallMs).sort((a, b) => a - b);
  const percentile = (p) => values.length ? values[Math.min(values.length - 1, Math.floor((values.length - 1) * p))] : 0;
  return { count: rows.length, p50WallMs: percentile(0.5), p95WallMs: percentile(0.95), slowest: rows.slice(0, 10) };
}

function noteQwenNativeFailure(taskName, model, result) {
  const errorClass = String(result?.errorClass || "").toLowerCase();
  if (!result?.fallback || errorClass !== "unknown") return false;
  const key = `${taskName}\0${model}`;
  const streak = (qwenRunFailureStreak.get(key) || 0) + 1;
  qwenRunFailureStreak.set(key, streak);
  if (streak < 2) return false;
  if (!qwenRunUnavailable.has(taskName)) {
    qwenRunUnavailable.add(taskName);
    reviewMetrics.qwenRunCircuits.push({ taskName, model, reason: "repeated-native-transport-unknown", streak });
  }
  return true;
}

function noteQwenSuccess(taskName, model, result) {
  if (!result || result.fallback) return;
  qwenRunFailureStreak.delete(`${taskName}\0${model}`);
}

async function runGeminiMediaReviewWithShapeEscalation(input) {
  const outcome = await runJsonShapeEscalation({
    primary: () => runLlmTask(ROOT, "media-review", input),
    stronger: () => runLlmTask(ROOT, "media-review-strong", input),
    schema: input.responseJsonSchema,
  });
  if (outcome.escalated) {
    reviewMetrics.reviewTaskCalls += 1;
    reviewMetrics.providerDispatches += 1;
  }
  return outcome.result;
}

let reviewMetricsWritten = false;
function writeReviewMetrics(status = "exit") {
  if (reviewMetricsWritten) return;
  reviewMetricsWritten = true;
  try {
    const verdicts = selectionDoc?.candidateVerdicts || {};
    const candidateVerdictRows = Object.values(verdicts).reduce((sum, rows) => sum + (Array.isArray(rows) ? rows.length : 0), 0);
    const spend = spendMetrics();
    const dir = path.join(ROOT, "build", "analytics");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "media_review_metrics.jsonl"), `${JSON.stringify({
      schemaVersion: 1,
      at: new Date().toISOString(),
      episode: EP,
      stageRunId: REVIEWER_RUN_ID || null,
      status,
      durationMs: Date.now() - reviewMetrics.startedAt,
      selectedBeats: Object.keys(sheet?.items || {}).length,
      candidateVerdictRows,
      reviewTaskCalls: reviewMetrics.reviewTaskCalls,
      logicalReviewTasks: reviewMetrics.logicalReviewTasks,
      providerDispatches: reviewMetrics.providerDispatches,
      providerRequestRows: spend.rows,
      providerRequestAttempts: spend.providerRequestAttempts,
      successfulProviderRequests: spend.successfulProviderRequests,
      rateLimitedAttempts: spend.rateLimitedAttempts,
      zeroTokenAttempts: spend.zeroTokenAttempts,
      transportFailures: spend.transportFailures,
      providerModelDistribution: spend.byModel,
      providerLatencyMs: spend.latencyMs,
      comparativeBatches: reviewMetrics.comparativeBatches,
      ledgerHits: reviewMetrics.ledgerHits,
      gatewayPoolDispatches: reviewMetrics.gatewayPoolDispatches,
      gatewaySchemaAdmitted: reviewMetrics.gatewaySchemaAdmitted,
      gatewaySchemaRejected: reviewMetrics.gatewaySchemaRejected,
      freeFirstRoutes: reviewMetrics.freeFirstRoutes,
      authorizationRequired: reviewMetrics.authorizationRequired,
      qwenRunCircuits: reviewMetrics.qwenRunCircuits,
      batchHash: sheet?.batchHash || null,
      failedAllocationNames: reviewMetrics.allocations.filter((row) => row?.status === "failed" && row?.name).map((row) => row.name),
      gapTaxonomy: gapTaxonomy(),
      allocationSummary: allocationSummary(),
      reviewerModels: [...reviewerModels],
    })}\n`, { encoding: "utf8" });
  } catch { /* metrics are diagnostic only; never change review authority */ }
}
process.on("exit", () => writeReviewMetrics(process.exitCode === 0 ? "pass" : `exit-${process.exitCode ?? 1}`));
// Shared quota-state failures are local infrastructure failures. Stop the review frontier after
// the first one so a restricted worker cannot emit hundreds of identical lock errors.
let quotaStateBlocked = null;

// Preserve provider transport classification through beat aggregation. A
// rate-limited call is not a semantic miss: if every newly activated candidate
// is blocked, the stage must return 75 so the supervisor persists a defer time
// instead of terminalizing a graph that was never actually judged.
const isRateLimitFailure = (value) => {
  const cls = String(value?.errorClass || "").toLowerCase();
  if (cls === "rate-limit" || cls === "rate-limit-predicted" || cls === "quota-window-exhausted") return true;
  const text = `${value?.error || ""} ${value?.fallback || ""}`.toLowerCase();
  return /\b429\b|rate[ -]?limit|quota.?exhaust/.test(text);
};

const isNetworkTransportFailure = (value) => {
  const cls = String(value?.errorClass || "").toLowerCase();
  if (["network", "provider-unavailable", "provider-error", "http-502", "http-503", "http-504"].includes(cls)) return true;
  const text = `${value?.error || ""} ${value?.fallback || ""}`;
  return /fetch failed|timed? ?out|ECONNRESET|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|socket hang up|aborted/i.test(text);
};

const transportClassFor = (value) => isRateLimitFailure(value)
  ? "rate-limit"
  : (isNetworkTransportFailure(value) ? "network-transport" : null);

const markTransportRetry = (name, value) => {
  const classification = transportClassFor(value);
  if (!name || !classification) return false;
  transportRetryNames.add(name);
  transportRetryClasses.set(name, classification);
  return true;
};

// A transport marker is a one-pass retry lease, not a permanent label on the allocation. Once a
// transport-only retry reaches the provider again, any non-transport result (a valid semantic
// judgement, a deterministic floor miss, or a fail-closed schema/auth error) consumes that marker.
// Without this distinction a successful Qwen request could still leave the old marker on disk and
// force the supervisor to return exit 75 forever, mistaking a real semantic result for an outage.
const currentTransportFailure = (value) => Boolean(
  transportClassFor(value) || value?.rateLimitBlocked === true || value?.transportFailure === true
);

// Provider adapters may expose both the requested combo and the identity that actually answered.
// Keep those chains distinct in authoritative evidence and reject an exact result whose resolved
// telemetry does not match the sealed selected route before the caller can admit a verdict.
function normalizeResolvedReviewResult(result, routeProvenance, boundary = null) {
  if (!result || typeof result !== "object" || result.fallback || !result.authoredBy) return result;
  const observed = result.authoredBy && typeof result.authoredBy === "object" ? result.authoredBy : {};
  const resultRoute = result.routeProvenance && typeof result.routeProvenance === "object" ? result.routeProvenance : {};
  const requestedProvider = String(routeProvenance?.requestedProvider || observed.requestedProvider || resultRoute.requestedProvider || observed.provider || "").trim().toLowerCase();
  const requestedModel = String(routeProvenance?.requestedModel || observed.requestedModel || resultRoute.requestedModel || observed.model || "").trim();
  const actualProvider = String(observed.actualResolvedProvider || resultRoute.actualResolvedProvider || observed.actualProvider || result.actualResolvedProvider || observed.provider || "").trim().toLowerCase();
  const actualModel = String(observed.actualResolvedModel || resultRoute.actualResolvedModel || observed.actualModel || result.actualResolvedModel || observed.model || "").trim();
  const actualFingerprint = String(observed.actualQualificationFingerprint || resultRoute.actualQualificationFingerprint || result.actualQualificationFingerprint || observed.qualificationFingerprint || resultRoute.qualificationFingerprint || "").trim();
  const actualBucket = String(observed.actualProviderProjectKeyBucket || resultRoute.actualProviderProjectKeyBucket || result.actualProviderProjectKeyBucket || observed.providerProjectKeyBucket || resultRoute.providerProjectKeyBucket || "").trim();
  const normalizedAuthoredBy = {
    ...observed,
    provider: actualProvider,
    model: actualModel,
    requestedProvider,
    requestedModel,
    actualResolvedProvider: actualProvider,
    actualResolvedModel: actualModel,
    actualQualificationFingerprint: actualFingerprint || null,
    actualProviderProjectKeyBucket: actualBucket || null,
    providerProjectKeyBucket: actualBucket || null,
    routeProvenance: {
      ...resultRoute,
      ...routeProvenance,
      requestedProvider,
      requestedModel,
      actualResolvedProvider: actualProvider,
      actualResolvedModel: actualModel,
      actualQualificationFingerprint: actualFingerprint || null,
      actualProviderProjectKeyBucket: actualBucket || null,
      providerProjectKeyBucket: actualBucket || null,
    },
  };
  if (boundary?.exact) {
    const resolved = validateS15ResolvedProvider({boundary, actual: {
      actualResolvedProvider: actualProvider,
      actualResolvedModel: actualModel,
      qualificationFingerprint: actualFingerprint,
      providerProjectKeyBucket: actualBucket,
      routeProvenance: normalizedAuthoredBy.routeProvenance,
    }});
    if (!resolved.ok) return {fallback: true, retryable: false, errorClass: resolved.errorClass, error: resolved.reason, routeProvenance: normalizedAuthoredBy.routeProvenance, authoredBy: normalizedAuthoredBy};
  }
  return {...result, authoredBy: normalizedAuthoredBy, routeProvenance: normalizedAuthoredBy.routeProvenance};
}

// Qwen is the authorized shared free reviewer. A Qwen rate limit is a provider
// cooldown, not permission to spend another provider's quota; propagate it to
// the supervisor as a bounded defer. Auth, transport, lock, malformed-request,
// and unknown failures remain fail-closed.
async function runMediaReviewTask(input) {
  input = {...input, transmissionPurpose: "candidate-review"};
  reviewMetrics.logicalReviewTasks += 1;
  if (quotaStateBlocked) return { ...quotaStateBlocked, repeatedQuotaStateFailure: true };
  const media = Array.isArray(input.media) ? input.media : [];
  const freeFirstOnly = input.freeFirstOnly === true;
  const visualOnly = media.length > 0 && media.every((item) => /^image\//i.test(String(item?.mimeType || "")));
  const nativeMedia = media.some((item) => /^(audio|video)\//i.test(String(item?.mimeType || "")));
  if ((EXACT_SUCCESSOR_BOUNDARY || RESTORED_RESIDUAL_MODE) && input?.routeProvenance?.dispatchSeal) {
    const summary = readS15DispatchSummary();
    const units = Array.isArray(input.routeProvenance.reviewUnits) ? input.routeProvenance.reviewUnits : [];
    const valid = Boolean(summary && units.length && units.every(unit => (summary.units || []).some(row => String(row?.allocationId || "") === String(unit?.allocationId || "") && String(row?.candidateId || "") === String(unit?.candidateId || "") && String(row?.sourceWorkId || "") === String(unit?.sourceWorkId || "") && String(row?.reviewContract || "media-review-v4") === String(unit?.reviewContract || "media-review-v4") && String(row?.artifactHash || "").toLowerCase() === String(unit?.artifactHash || "").toLowerCase())));
    if (!valid) return {fallback: true, retryable: false, errorClass: "resolved-provider-mismatch", error: "successor dispatch summary unit membership changed before adapter/provider execution"};
  }
  const routeExpectation = s15MediaRouteExpectation({nativeMedia, freeFirstOnly, capabilityOverride: input.capabilityOverride || null});
  // Every media review is bound to the current episode's persisted exact S15 dispatch plan.  If it
  // cannot be read, do not fall back to the historical Gemma-first model expansion: that is
  // precisely how the summary/runtime identity mismatch arose. No provider call is attempted.
  if (EP && (visualOnly || nativeMedia) && !routeExpectation) {
    return {fallback: true, retryable: false, errorClass: "resolved-provider-mismatch", error: "S15 exact dispatch summary is missing or malformed; refusing media dispatch"};
  }
  const routeProvenance = routeExpectation
    ? {...routeExpectation, ...(input.routeProvenance || {}), requestedProvider: routeExpectation.requestedProvider, requestedModel: routeExpectation.requestedModel}
    : input.routeProvenance || null;
  // An exact S15 continuation names one qualified capability route.  Its provider pool is
  // therefore route-exclusive: optional Qwen/Gateway siblings must not receive a unit whose seal
  // requests direct Gemini (or an explicitly qualified OmniRoute adapter).  Letting those lanes
  // enter the pool only creates deterministic resolved-provider-mismatch failures before the
  // selected route gets a chance, and obscures a real quota/defer result.
  const exactMediaRoute = Boolean(input?.routeProvenance?.dispatchSeal);
  const baseTaskNames = !QWEN_MEDIA_ENABLED
    ? ["media-review"]
    // Visual strips are the high-volume lane. Start with the fastest free VL model, then
    // escalate only when it is cooling, rate-limited, or unable to produce a valid result. This
    // preserves the independent-review contract while avoiding expensive/slow models for routine
    // narrowing; the 235B lanes remain bounded escalation options rather than default traffic.
    : (visualOnly ? ["media-review-qwen36-flash", "media-review-qwen37-flash", "media-review-qwen36-plus", "media-review-qwen35-flash", "media-review-qwen-vl-8b", "media-review-qwen-vl", "media-review-qwen-vl-plus", "media-review-qwen-vl-32b", "media-review-qwen35-122b", "media-review-qwen-vl-30b", "media-review-qwen-vl-235b", "media-review-qwen-vl-235b-thinking"] : ["media-review-qwen"]);
  const taskNames = QWEN_MEDIA_ENABLED ? orderQwenTasks(baseTaskNames) : baseTaskNames;
  // Once every authorized Qwen lane has produced a recent rate-limit/cooldown signal, probing
  // each sibling again is pure quota waste.  Keep any still-eligible sibling available, but if
  // the whole pool is cooling/hot, hand off directly to the configured free Gemini bridge.  The
  // synthetic primary preserves the existing provider-defer classification when that bridge is
  // unavailable too.
  const qwenLaneState = QWEN_MEDIA_ENABLED ? taskNames.map((taskName) => {
    const model = ROUTING.tasks?.[taskName]?.model || "";
    const runUnavailable = qwenRunUnavailable.has(taskName);
    return { taskName, model, runUnavailable, cooling: runUnavailable || qwenModelCooling(model) || qwenQuotaCooling(model), hot: qwenRecentlyHot(model) };
  }) : [];
  const qwenRunnableTaskNames = qwenLaneState.filter((row) => !row.runUnavailable && !row.cooling && !row.hot).map((row) => row.taskName);
  const qwenPoolDeferred = QWEN_MEDIA_ENABLED && qwenLaneState.length > 0 &&
    (qwenRunnableTaskNames.length === 0 || qwenProviderHot());
  // Qualified paid gateways join the same visual work pool as the existing Gemini/Qwen lanes. The
  // pool is intentionally activated only when a gateway has current benchmark evidence AND scoped
  // transmission authority; catalog presence, credentials, or a prior HTTP success cannot open it.
  // Each candidate work order receives one lane, while the outer review pool runs independent
  // candidates concurrently. A lane cooldown or repeated invalid JSON removes only that lane.
  const gatewayLanes = visualOnly && !freeFirstOnly ? eligibleReviewGatewayLanes(ROOT, {
    episode: EP,
    purpose: "candidate-review",
    media,
  }).filter((lane) => !routeExpectation || (routeExpectation.requestedProvider === lane.gatewayId && routeExpectation.requestedModel === (lane.actualModel || lane.model))) : [];
  // For image/frame evidence, put the free Gemini/Gemma lane in the same bounded pool even when
  // Alibaba authorization is present. The old code only added `media-review` after a Qwen
  // cooldown, which made the free-first planner advisory and silently kept Qwen primary.
  const poolTaskNames = [
    ...(visualOnly && FREE_GEMINI_MEDIA_FALLBACK ? ["media-review"] : []),
    ...(!exactMediaRoute && !freeFirstOnly && QWEN_MEDIA_ENABLED ? qwenRunnableTaskNames : []),
  ];
  const poolLanes = [
    ...gatewayLanes,
    ...poolTaskNames.map(taskName => ({kind: "llm-task", laneId: `task/${taskName}`, taskName})),
  ];
  // The free-first planner is advisory until a lane has explicit qualification and scoped
  // transmission authority. It only changes the order of already-eligible lanes; it never
  // creates authority, promotes a catalog entry, or replaces the canonical S15 validator.
  const routeLanes = poolLanes.map((lane) => {
    if (lane.kind === "review-gateway") return {
      laneId: lane.laneId,
      routeId: lane.laneId,
      tierId: lane.freeInventory === true ? "omniroute-image" : "optional-external",
      provider: lane.gatewayId,
      model: lane.actualModel || lane.model,
      capabilities: ["image-semantic"],
      qualificationStatus: "qualified",
      healthy: true,
      transmissionAuthorized: true,
      admissiblePerMinute: 0,
      costUsd: lane.freeInventory === true ? 0 : 1,
      latencyMs: 0,
      contract: lane.contract || null,
      qualificationFingerprint: lane.qualificationFingerprint || null,
    };
    const taskName = String(lane.taskName || "");
    const spec = ROUTING.tasks?.[taskName] || {};
    const isGemini = String(spec.provider || "").toLowerCase() === "gemini";
    const gemmaVisualModel = Array.isArray(ROUTING.gemmaModelFallback) && ROUTING.gemmaModelFallback.length
      ? ROUTING.gemmaModelFallback[0]
      : spec.model;
    const visualGeminiLane = isGemini && visualOnly && !nativeMedia;
    const routeMatches = !routeExpectation || (isGemini && routeExpectation.requestedProvider === "gemini");
    return {
      laneId: lane.laneId,
      routeId: lane.laneId,
      tierId: visualGeminiLane ? "gemma-4-31b" : (isGemini ? "gemini-flash-lite" : "optional-external"),
      provider: spec.provider,
      // The exact S15 summary wins over the old Gemma-first advisory expansion.  Gemma remains
      // available only when a freshly qualified summary explicitly selects it.
      model: routeMatches && routeExpectation ? routeExpectation.requestedModel : (visualGeminiLane ? gemmaVisualModel : spec.model),
      capabilities: nativeMedia ? [] : ["image-semantic"],
      qualificationStatus: routeMatches && isGemini ? "qualified" : "unqualified",
      healthy: true,
      transmissionAuthorized: isGemini ? Boolean(standingGeminiTransmissionAuthority) : Boolean(standingQwenTransmissionAuthority),
      admissiblePerMinute: isGemini ? 10 : 0,
      costUsd: 0,
      latencyMs: 0,
    };
  });
  const freeFirstDecision = visualOnly ? selectFreeFirstRoute({
    root: ROOT,
    task: {modality: "image", authoritativeRequired: true},
    availableLanes: routeLanes,
  }) : {ok: false, reasonCode: "TEMPORAL_REVIEW_REQUIRES_DEDICATED_LIVE_CAPABILITY"};
  reviewMetrics.freeFirstRoutes.push({
    modality: nativeMedia ? "temporal" : (freeFirstOnly ? "temporal-frame" : "image"),
    decision: freeFirstDecision.ok ? {tierId: freeFirstDecision.tierId, provider: freeFirstDecision.provider, model: freeFirstDecision.model, laneId: freeFirstDecision.laneId} : {reasonCode: freeFirstDecision.reasonCode},
  });
  const preferredLaneId = freeFirstDecision.ok ? freeFirstDecision.laneId : null;
  const orderPoolLanes = (lanes) => {
    const ordered = workConservingLaneOrder(lanes, `${EP}:candidate-review`);
    if (!preferredLaneId) return ordered;
    const index = ordered.findIndex(lane => lane.laneId === preferredLaneId);
    return index <= 0 ? ordered : [ordered[index], ...ordered.slice(0, index), ...ordered.slice(index + 1)];
  };
  if (visualOnly && poolLanes.length > 0) {
    let last = null;
    const ordered = orderPoolLanes(poolLanes);
    for (const lane of ordered) {
      reviewMetrics.reviewTaskCalls += 1;
      reviewMetrics.providerDispatches += 1;
      if (lane.kind === "review-gateway") reviewMetrics.gatewayPoolDispatches += 1;
      let result = lane.kind === "review-gateway"
        ? await dispatchReviewGatewayLane({root: ROOT, lane, episode: EP, purpose: "candidate-review", transmissionAuthority: mediaReviewTransmissionAuthority, routeProvenance, userText: input.userText, media, jsonMode: input.jsonMode, responseJsonSchema: input.responseJsonSchema, maxTokens: 4000})
        : await runLlmTask(ROOT, lane.taskName, {...input, routeProvenance});
      if (!result?.fallback && routeProvenance?.dispatchSeal) {
        const boundary = validateS15ProviderDispatchBoundary({root: ROOT, routeProvenance});
        if (!boundary.ok) result = {fallback: true, retryable: false, errorClass: boundary.errorClass, error: boundary.reason};
        else result = normalizeResolvedReviewResult(result, routeProvenance, boundary);
      } else result = normalizeResolvedReviewResult(result, routeProvenance, null);
      last = result;
      if (result?.authoredBy?.model) reviewerModels.add(`${result.authoredBy.provider}/${result.authoredBy.model}`);
      if (!result?.fallback) return attachTransmissionAuthority(result);
      // Retryable failure is confined to this lane. Do not turn it into a global S15 defer while any
      // other authorized/qualified lane remains available in this same work-conserving pool.
      if (lane.kind !== "review-gateway" && !result.retryable && !isRetryableVisualFailure(result)) return result;
    }
    if (last) return last;
  }
  if (exactMediaRoute) {
    return {
      fallback: true,
      retryable: false,
      errorClass: "resolved-provider-mismatch",
      error: "exact S15 route has no eligible adapter lane; refusing optional-provider substitution",
    };
  }
  if (freeFirstOnly) {
    return {
      fallback: true,
      retryable: true,
      errorClass: "temporal-free-lane-unavailable",
      error: "qualified free Gemini image/frame lane did not produce a usable temporal companion verdict; optional external lanes are disabled for this temporal pass",
    };
  }
  // A scoped authorization for one paid gateway must never fall through to Gemini merely because
  // that gateway is temporarily ineligible for this media shape or lane health. The exact
  // Gemini transmission authority is what enables FREE_GEMINI_MEDIA_FALLBACK; without it, return
  // a typed lane-unavailable result and leave the durable work order open for an authorized lane.
  if (!QWEN_MEDIA_ENABLED && !FREE_GEMINI_MEDIA_FALLBACK && gatewayLanes.length === 0) {
    return {
      fallback: true,
      retryable: true,
      errorClass: "provider-unavailable",
      error: "no authorized eligible candidate-review provider lane is available for this media payload; Gemini fallback is not authorized",
    };
  }
  const qwenNextEligibleAt = qwenPoolDeferred
    ? (qwenBackoff("*").nextEligibleAt || new Date(Date.now() + 90_000).toISOString())
    : null;
  // Qwen's OpenAI-compatible media ceiling is 10 MB. Native action/audio evidence can be
  // larger while still being valid for the established Gemini route (20 MB). Route only that
  // deterministic capability mismatch to the approved default reviewer; do not truncate or
  // replace the evidence with a weaker strip. This is not a rate-limit fallback: the Qwen route
  // remains free-quota-only for every request that fits its transport contract.
  const qwenPayloadTooLarge = !freeFirstOnly && QWEN_MEDIA_ENABLED && media.some((item) => {
    const base64 = String(item?.base64 || "");
    return base64 && Buffer.byteLength(base64, "base64") >= ALIBABA_MAX_INLINE_MEDIA_BYTES;
  });
  if (qwenPayloadTooLarge) {
    const fallback = await runGeminiMediaReviewWithShapeEscalation(input);
    return { ...fallback, qwenDeferred: true, qwenPayloadUnsupported: true };
  }
  let primary = qwenPoolDeferred ? {
    fallback: true,
    errorClass: "rate-limit",
    error: "all authorized Qwen media lanes are cooling down; no duplicate probe issued",
    nextEligibleAt: qwenNextEligibleAt,
  } : null;
  const dispatchTaskNames = exactMediaRoute
    ? (routeExpectation?.requestedProvider === "gemini" ? ["media-review"] : [])
    : (!freeFirstOnly && QWEN_MEDIA_ENABLED
    ? (visualOnly ? rotateQwenTasksForInput(qwenRunnableTaskNames, input) : qwenRunnableTaskNames)
    : taskNames);
  for (let index = 0; index < dispatchTaskNames.length; index += 1) {
    const taskName = dispatchTaskNames[index];
    reviewMetrics.reviewTaskCalls += 1;
    reviewMetrics.providerDispatches += 1;
    primary = (taskName === "media-review" && input.jsonMode && input.responseJsonSchema)
      ? await runGeminiMediaReviewWithShapeEscalation(input)
      : await runLlmTask(ROOT, taskName, {...input, routeProvenance});
    if (!primary?.fallback && routeProvenance?.dispatchSeal) {
      const boundary = validateS15ProviderDispatchBoundary({root: ROOT, routeProvenance});
      primary = boundary.ok ? normalizeResolvedReviewResult(primary, routeProvenance, boundary) : {fallback: true, retryable: false, errorClass: boundary.errorClass, error: boundary.reason};
    } else primary = normalizeResolvedReviewResult(primary, routeProvenance, null);
    const model = ROUTING.tasks?.[taskName]?.model || "";
    if (QWEN_MEDIA_ENABLED && nativeMedia) {
      if (primary?.fallback && String(primary.errorClass || "").toLowerCase() === "unknown") noteQwenNativeFailure(taskName, model, primary);
      else noteQwenSuccess(taskName, model, primary);
    }
    if (primary?.errorClass === "quota-state-unavailable") {
      quotaStateBlocked = primary;
      return primary;
    }
    // Qwen Omni can return an empty/symbolic response for native video/audio on a deployment that
    // otherwise accepts image requests.  Bridge this narrow transport class immediately to the
    // configured free Gemini media lane instead of returning it to the candidate loop, which would
    // rediscover the same failure for every unresolved beat.
    if (QWEN_MEDIA_ENABLED && nativeMedia && primary?.fallback && String(primary.errorClass || "").toLowerCase() === "unknown") {
      if (FREE_GEMINI_MEDIA_FALLBACK) {
        reviewMetrics.reviewTaskCalls += 1;
        reviewMetrics.providerDispatches += 1;
        const gemini = await runGeminiMediaReviewWithShapeEscalation(input);
        if (!gemini?.fallback || !isRateLimitFailure(gemini)) return { ...gemini, qwenDeferred: true, qwenTransportFallback: true };
      }
      return { ...primary, qwenDeferred: true, qwenTransportUnavailable: qwenRunUnavailable.has(taskName) };
    }
    // A transient visual transport failure is a lane failure, not a semantic verdict. Rotate to
    // the next healthy multimodal lane before surfacing the result; auth, malformed payload, and
    // schema failures remain fail-closed and never fan out blindly.
    if (visualOnly && isRetryableVisualFailure(primary)) continue;
    if (!primary?.fallback || !isRateLimitFailure(primary)) return primary;
    // A visual Qwen model can be exhausted independently of its same-provider sibling. Rotate
    // only within the explicitly authorized Alibaba free-quota pool; never spend Gemini quota as
    // a rate-limit fallback. If both siblings are unavailable, the supervisor gets a bounded
    // provider defer and persists nextEligibleAt for all sibling episodes.
  }
  if (QWEN_MEDIA_ENABLED && visualOnly && isRetryableVisualFailure(primary)) {
    if (FREE_GEMINI_MEDIA_FALLBACK) {
      reviewMetrics.reviewTaskCalls += 1;
      reviewMetrics.providerDispatches += 1;
      const gemini = await runGeminiMediaReviewWithShapeEscalation(input);
      if (!gemini?.fallback || !isRateLimitFailure(gemini)) return { ...gemini, qwenDeferred: true, qwenTransportFallback: true };
    }
    return { ...primary, qwenDeferred: true, qwenTransportUnavailable: true };
  }
  if (!QWEN_MEDIA_ENABLED || !primary?.fallback || !isRateLimitFailure(primary)) return primary;
  // Free Gemini/Gemma is a capacity bridge, not a semantic or paid fallback.  It is attempted only
  // after every authorized Qwen lane has produced a bounded rate-limit result.  The bridge defaults
  // on for the configured free-tier lanes and can be disabled with its env flag. Unknown/auth/schema failures still
  // return fail-closed; a Gemini rate-limit result is surfaced as the same provider defer.
  if (FREE_GEMINI_MEDIA_FALLBACK) {
    reviewMetrics.reviewTaskCalls += 1;
    reviewMetrics.providerDispatches += 1;
    const gemini = await runGeminiMediaReviewWithShapeEscalation(input);
    if (!gemini?.fallback || !isRateLimitFailure(gemini)) {
      return { ...gemini, qwenDeferred: true, freeGeminiFallback: true };
    }
  }
  return {
    ...primary,
    qwenDeferred: true,
    qwenRateLimit: true,
    provider: "alibaba",
    nextEligibleAt: primary.nextEligibleAt || new Date(Date.now() + 60_000).toISOString(),
  };
}

let selectionDoc = { schemaVersion: 1, batchHash: sheet.batchHash, reviewerRole: "independent-media-critic", items: {} };
if (fs.existsSync(SELECTIONS)) { try { selectionDoc = read(SELECTIONS); } catch { /* start fresh if unreadable */ } }
selectionDoc.items = selectionDoc.items || {};
selectionDoc.assignmentState = selectionDoc.assignmentState || {status: "UNKNOWN", provisionalSelections: {}, unresolved: []};
// Verifier rejections are durable exact-edge state. Keep the historical verdict rows intact and
// normalize only this derived exclusion projection; a malformed/foreign projection fails closed
// rather than silently restoring an invalid provisional winner.
try {
  selectionDoc.verifierExclusions = normalizeS15VerifierExclusionState(selectionDoc.verifierExclusions, {episode: EP, batchHash: sheet.batchHash});
} catch (error) {
  console.error(`llm_review_media: refusing malformed/foreign verifier exclusion state (${error.message})`);
  process.exit(3);
}
// An exact solver continuation is a merge against the durable parent assignment, never a
// frontier-only replacement. The supervisor binds this projection in the successor manifest;
// reload and verify it before any scoring/reducer code can mutate selection state.
let exactParentSelectionDoc = null;
if (EXACT_SUCCESSOR_SOLVER_MODE) {
  const parentRelative = EXACT_SUCCESSOR_PARENT_SELECTIONS_PATH || "assets/history/_review/selections.json";
  const parentFile = path.resolve(ROOT, parentRelative);
  const rootPath = path.resolve(ROOT);
  if ((parentFile !== rootPath && !parentFile.startsWith(`${rootPath}${path.sep}`)) || parentFile !== path.resolve(SELECTIONS) || !fs.existsSync(parentFile)) {
    console.error("llm_review_media: exact solver parent assignment path is foreign or missing");
    process.exit(3);
  }
  if (!EXACT_SUCCESSOR_RECONCILIATION_MODE && !/^[a-f0-9]{64}$/.test(EXACT_SUCCESSOR_PARENT_ASSIGNMENT_SHA256)) {
    console.error("llm_review_media: exact solver parent assignment hash is missing or malformed");
    process.exit(3);
  }
  if (EXACT_SUCCESSOR_RECONCILIATION_MODE && !/^[a-f0-9]{64}$/.test(EXACT_SUCCESSOR_PARENT_SELECTIONS_SHA256)) {
    console.error("llm_review_media: exact parent reconciliation requires the immutable parent selections proof hash");
    process.exit(3);
  }
  try { exactParentSelectionDoc = read(parentFile); } catch (error) {
    console.error(`llm_review_media: exact solver parent assignment is unreadable (${error.message})`);
    process.exit(3);
  }
  if (String(exactParentSelectionDoc?.batchHash || "").toLowerCase() !== String(sheet.batchHash || "").toLowerCase() ||
      (!EXACT_SUCCESSOR_RECONCILIATION_MODE && s15ExactParentAssignmentSha256(exactParentSelectionDoc) !== EXACT_SUCCESSOR_PARENT_ASSIGNMENT_SHA256)) {
    console.error("llm_review_media: exact solver parent assignment hash or batch identity mismatch");
    process.exit(3);
  }
}
// RESUMABLE FRONTIER CHECKPOINT (2026-08-15). An interrupted --all run must not throw away the
// beat verdicts it already flushed: doing so re-hashes/re-reads the entire batch and can retransmit
// uncached media on every restart. The immutable batch hash already binds the producer run, so use
// that binding directly rather than trusting a duplicated producerRunId field in selections.json.
// Any changed plan, producer, prompt/rubric, or schema deliberately starts a fresh frontier. The
// final verifier still checks every row and selection.
const resumableFrontier = ALL &&
  selectionDoc.batchHash === sheet.batchHash &&
  selectionDoc.candidateVerdicts && typeof selectionDoc.candidateVerdicts === "object";
// The reviewer file also contains orchestration and routing code. A change there must not erase
// a current-batch checkpoint when the exact prompt/rubric and reviewed bytes are unchanged; the
// per-row authored prompt hash below is the semantic compatibility proof.
// A transport-only retry may be the first run after a control-plane patch. The exact prior
// review graph is still valid when its batch, payload, prompt, and rubric identity are unchanged;
// the transport patch itself must not make every SQLite verdict miss. Prefer the contract recorded
// on the frontier, then the prior selection checkpoint. A malformed value falls back to the
// current contract and therefore remains fail-closed.
const TRANSPORT_REVIEW_CONTRACT_SHA256 = TRANSPORT_ONLY && /^[a-f0-9]{64}$/i.test(String(transportMarkerReviewContractSha256 || selectionDoc.reviewContractSha256 || ""))
  ? String(transportMarkerReviewContractSha256 || selectionDoc.reviewContractSha256)
  : REVIEW_CONTRACT_SHA256;
if (ALL && !resumableFrontier) {
  // A changed candidate producer/batch is a new review frontier.  Keeping the old assignment map
  // here was harmless while history:review rejected every partial document, but it left a stale
  // provisional/unresolved set bound to the previous batch when the new pass stopped before solve.
  // Reset only the derived review state; candidates, strips and the shared ledger remain reusable.
  selectionDoc.candidateVerdicts = {};
  selectionDoc.items = {};
  selectionDoc.assignmentState = {status: "UNKNOWN", candidateBatchHash: sheet.batchHash, finalSelections: 0, provisionalSelections: {}, unresolved: [], unresolvedDetails: {}};
}
// EXACT S15 DISPATCH SEAL (2026-08-23).  A typed continuation's pair request is only an
// activation hint; the read-only dispatch summary is the authority on the deduplicated
// (allocation, candidate, contract, artifact) units that actually remain missing.  Subtract
// every unit carrying admissible hash-bound evidence before scoring.  A missing/foreign/ambiguous
// seal fails closed here; in particular, an empty active set is never converted into `null` (the
// broad candidate reservoir) by the scoring path below.
let exactReviewScope = null;
if (FRONTIER_ONLY) {
  const summary = RESTORED_RESIDUAL_MODE
    ? restoredResidualExecution.summary
    : EXACT_SUCCESSOR_BOUNDARY
    ? {status: "read-only-plan", episode: EP, stage: "S15", batchHash: sheet.batchHash, units: exactFrontierPairs.map(pair => ({allocationIds: [pair.allocationId], allocationId: pair.allocationId, candidateId: pair.candidateId, sourceWorkId: pair.sourceWorkId, artifactHash: pair.artifactHash, reviewContract: pair.reviewContract, capability: "image-semantic", modality: "image"}))}
    : (readS15DispatchSummary() || ensureQualificationExactDispatchSummary());
  const marker = exactFrontierMarker;
  exactReviewScope = RESTORED_RESIDUAL_MODE
    ? (() => {
      const pairs = exactFrontierPairs.map(pair => ({...pair, capability: restoredResidualExecution.summary.units[0].capability, modality: restoredResidualExecution.summary.units[0].modality, unitKey: `${pair.allocationId}\0${pair.candidateId}\0${pair.sourceWorkId || ""}\0${pair.reviewContract}\0${pair.artifactHash}`}));
      return {ok: true, episode: EP, stage: "S15", batchHash: sheet.batchHash, recoveryId: "", frontierDigest: restoredResidualExecution.executionIdentity, activePairs: pairs, evidencePairs: [], excludedPairs: [], skippedPairs: [], idsByName: new Map([[pairs[0].name, [pairs[0].candidateId]]]), hydrationIdsByName: new Map(), missingUnitKeys: new Set(pairs.map(pair => pair.unitKey)), counts: {sealedPairs: 1, activeMissingUnits: 1, evidenceBearingUnits: 0, imageMissingUnits: pairs[0].modality === "video" ? 0 : 1, temporalMissingUnits: pairs[0].modality === "video" ? 1 : 0, excludedUnits: 0}};
    })()
    : EXACT_SUCCESSOR_BOUNDARY
    ? (() => {
      const pairs = exactFrontierPairs;
      const idsByName = new Map([...new Set(pairs.map(pair => pair.name))].map(name => [name, pairs.filter(pair => pair.name === name).map(pair => pair.candidateId)]));
      const activePairs = pairs.map(pair => ({...pair, capability: marker.rows?.find(row => String(row.allocationId) === pair.allocationId && String(row.candidateId) === pair.candidateId && String(row.sourceWorkId || "") === String(pair.sourceWorkId || ""))?.mediaType === "video" ? "temporal-video-review" : "image-semantic", modality: marker.rows?.find(row => String(row.allocationId) === pair.allocationId && String(row.candidateId) === pair.candidateId && String(row.sourceWorkId || "") === String(pair.sourceWorkId || ""))?.mediaType === "video" ? "video" : "image", unitKey: `${pair.allocationId}\0${pair.candidateId}\0${pair.sourceWorkId || ""}\0${pair.reviewContract}\0${pair.artifactHash}` }));
      return {ok: true, episode: EP, stage: "S15", batchHash: sheet.batchHash, recoveryId: marker.recoveryId, frontierDigest: marker.frontierDigest, activePairs, evidencePairs: [], excludedPairs: [], skippedPairs: [], idsByName, hydrationIdsByName: new Map(), missingUnitKeys: new Set(activePairs.map(pair => pair.unitKey)), counts: {sealedPairs: activePairs.length, activeMissingUnits: activePairs.length, evidenceBearingUnits: 0, imageMissingUnits: activePairs.filter(pair => pair.modality !== "video").length, temporalMissingUnits: activePairs.filter(pair => pair.modality === "video").length, excludedUnits: 0}};
    })()
    : sealS15MissingReviewScope({
      summary,
      episode: EP,
      stage: "S15",
      batchHash: sheet.batchHash,
      recoveryId: marker?.recoveryId,
      frontierDigest: marker?.frontierDigest,
      pairs: exactFrontierPairs,
      verifierExclusions: selectionDoc.verifierExclusions,
    });
  if (!exactReviewScope.ok) {
    console.error(`llm_review_media: refusing unsealed exact S15 frontier (${exactReviewScope.reason || exactReviewScope.errorClass})`);
    process.exit(3);
  }
  const missingSummaryUnits = (summary.units || []).filter(unit => !Array.isArray(unit?.evidenceSources) || unit.evidenceSources.length === 0).length;
  if (!exactFrontierPairs.length && missingSummaryUnits > 0) {
    console.error(`llm_review_media: sealed S15 frontier has no pair rows for ${missingSummaryUnits} missing review unit(s); refusing broad fallback`);
    process.exit(3);
  }
  console.error(`llm_review_media: sealed exact S15 scope ${exactReviewScope.counts.activeMissingUnits} missing unit(s) (${exactReviewScope.counts.imageMissingUnits} image, ${exactReviewScope.counts.temporalMissingUnits} temporal); skipped ${exactReviewScope.counts.evidenceBearingUnits} evidence-bearing and ${exactReviewScope.counts.excludedUnits || 0} canonically rejected unit(s) provider-free`);
}
// A verifier-repair continuation may target a hash-bound row that is already present in the
// resumable checkpoint but failed the independent winner contract. Do not delete that historical
// row: the canonical exact-edge exclusion state below removes it from every solver graph while
// preserving the raw/current evidence for audit and explicit same-unit supersession.
const exactDispatchSummaryPathForSeal = exactReviewScope
  ? (VERIFIER_REPAIR_ONLY_ARG
    ? String(verifierRepairPlan.dispatchSummaryPath || "")
    : RESTORED_RESIDUAL_MODE
      ? restoredResidualExecution.seal.path
    : EXACT_SUCCESSOR_BOUNDARY
      ? String(exactFrontierMarker?.inferenceRouteSealPath || EXACT_SUCCESSOR_FRONTIER_PATH)
    : MATERIALIZATION_FOLLOWUP_ONLY
      ? String(exactFrontierMarker?.dispatchSummaryPath || "")
      : "build/runtime/maintenance/s15_exact_dispatch_summary.json")
  : "";
const exactDispatchSummaryForSeal = exactDispatchSummaryPathForSeal
  ? (() => { try { return read(path.resolve(ROOT, exactDispatchSummaryPathForSeal)); } catch { return null; } })()
  : null;
const exactDispatchSummaryShaForSeal = MATERIALIZATION_FOLLOWUP_ONLY
  ? String(exactFrontierMarker?.dispatchSummarySha256 || "").toLowerCase()
  : exactDispatchSummaryPathForSeal && fs.existsSync(path.resolve(ROOT, exactDispatchSummaryPathForSeal))
    ? sha256File(path.resolve(ROOT, exactDispatchSummaryPathForSeal)).toLowerCase()
    : "";
const exactDispatchSeal = exactReviewScope ? {
  episode: exactReviewScope.episode,
  stage: exactReviewScope.stage,
  batchHash: exactReviewScope.batchHash,
  recoveryId: exactReviewScope.recoveryId,
  frontierDigest: exactReviewScope.frontierDigest,
  // The provider clients independently re-read this exact summary immediately before
  // transmission.  A selected-winner verifier repair has a narrower child summary than the
  // parent 44-unit plan; carrying its path prevents the lower boundary from accidentally
  // validating the child unit against the parent frontier (or vice versa).
  dispatchSummaryPath: exactDispatchSummaryPathForSeal,
  dispatchSummarySha256: exactDispatchSummaryShaForSeal,
  candidateBatchPath: exactDispatchSummaryForSeal?.candidateBatchPath || null,
  candidateBatchSha256: exactDispatchSummaryForSeal?.candidateBatchSha256 || null,
} : null;
function exactSuccessorDispatchUnitValid(name, candidate) {
  if (!EXACT_SUCCESSOR_BOUNDARY) return true;
  const summary = readS15DispatchSummary();
  if (!summary) return false;
  const artifactHash = String(candidate?.reviewEvidence?.artifactSha256 || candidate?.artifactHash || candidate?.contentHash || "").toLowerCase();
  const contract = String(exactDispatchUnitFor(name, candidate)?.reviewContract || EXACT_SUCCESSOR_REVIEW_CONTRACT);
  const sourceWorkId = String(exactDispatchUnitFor(name, candidate)?.sourceWorkId || EXACT_SUCCESSOR_SOURCE_WORK_ID || "");
  const unit = (summary.units || []).find(row => String(row?.allocationId || "") === String(name) && String(row?.candidateId || "") === String(candidate?.id || "") && String(row?.sourceWorkId || "") === sourceWorkId && String(row?.reviewContract || "media-review-v4") === contract && String(row?.artifactHash || "").toLowerCase() === artifactHash);
  if (!unit) return false;
  const capability = String(unit.capability || (unit.modality === "video" ? "temporal-video-review" : "image-semantic"));
  const route = summary.routing?.[capability];
  const selected = String(route?.selected || "");
  const adapter = selected.includes("direct") ? route?.directQualifiedAdapter : route?.omniRoute;
  const provider = String(adapter?.actualResolvedProvider || adapter?.provider || "").trim().toLowerCase();
  const model = String(adapter?.actualResolvedModel || adapter?.model || "").trim();
  const fingerprint = String(adapter?.actualQualificationFingerprint || adapter?.qualificationFingerprint || "").trim();
  const expectedProvider = String(EXACT_SUCCESSOR_EXPECTED_ACTUAL_PROVIDER || EXACT_SUCCESSOR_INFERENCE_PROVIDER || "").trim().toLowerCase();
  const expectedModel = String(EXACT_SUCCESSOR_EXPECTED_ACTUAL_MODEL || EXACT_SUCCESSOR_INFERENCE_MODEL || "").trim();
  const expectedFingerprint = String(EXACT_SUCCESSOR_EXPECTED_ACTUAL_FINGERPRINT || EXACT_SUCCESSOR_INFERENCE_QUALIFICATION_FINGERPRINT || "").trim();
  const adapterContract = String(adapter?.adapterContractVersion || adapter?.contract || route?.contract || "").trim();
  const expectedAdapterContract = String(unit?.inferenceAdapterContractVersion || unit?.adapterContractVersion || route?.adapterContractVersion || route?.contract || "").trim();
  const bucket = String(adapter?.actualProviderProjectKeyBucket || adapter?.providerProjectKeyBucket || "").trim();
  const expectedBucket = String(EXACT_SUCCESSOR_EXPECTED_ACTUAL_BUCKET || EXACT_SUCCESSOR_INFERENCE_PROVIDER_PROJECT_KEY_BUCKET || "").trim();
  const allowedBuckets = Array.isArray(route?.allowedProviderProjectKeyBuckets)
    ? route.allowedProviderProjectKeyBuckets.map(value => String(value || "").trim()).filter(Boolean)
    : [];
  const rotatingBucketRoute = String(route?.rotationOwner || "").trim() === "direct-gemini-adapter";
  const bucketMatches = rotatingBucketRoute ? allowedBuckets.includes(bucket) : (!expectedBucket || bucket === expectedBucket);
  return provider && model && provider === expectedProvider && model === expectedModel && (!expectedFingerprint || fingerprint === expectedFingerprint) && bucketMatches && (!expectedAdapterContract || adapterContract === expectedAdapterContract) && String(unit.sourceWorkId || "") === sourceWorkId;
}
const exactDispatchUnitFor = (name, candidate) => {
  if (!exactReviewScope) return null;
  const artifactHash = String(candidate?.reviewEvidence?.artifactSha256 || "").toLowerCase();
  const candidateId = String(candidate?.id || "");
  const candidateContract = String(candidate?.reviewContract || "");
  // Solver executions intentionally do not receive a per-unit sourceWorkId.  The sealed
  // frontier is the authoritative identity in that mode: resolve the source query from the
  // unique allocation/candidate/artifact/contract tuple, and fail closed when that tuple is
  // absent or ambiguous.  A candidate-provided sourceWorkId remains an additional constraint,
  // never a replacement for the sealed row.
  const requestedSourceWorkId = String(candidate?.sourceWorkId || (EXACT_SUCCESSOR_REVIEW_MODE ? EXACT_SUCCESSOR_SOURCE_WORK_ID : ""));
  const matches = exactReviewScope.activePairs.filter(pair =>
    pair.name === name
      && pair.candidateId === candidateId
      && pair.artifactHash === artifactHash
      && (!candidateContract || String(pair.reviewContract || "") === candidateContract)
      && (!requestedSourceWorkId || String(pair.sourceWorkId || "") === requestedSourceWorkId),
  );
  return matches.length === 1 ? matches[0] : null;
};
const verifierReviewContractFor = (name, candidate) => String(exactDispatchUnitFor(name, candidate)?.reviewContract || selectionDoc.reviewContractSha256 || REVIEW_CONTRACT_SHA256);
const verifierEdgeIdentityFor = (name, candidate, reviewContract = null) => ({
  allocationId: String(name || ""),
  candidateId: String(candidate?.id || ""),
  sourceWorkId: String(exactDispatchUnitFor(name, candidate)?.sourceWorkId || candidate?.sourceWorkId || ""),
  artifactHash: String(candidate?.reviewEvidence?.artifactSha256 || "").toLowerCase(),
  reviewContract: String(reviewContract || verifierReviewContractFor(name, candidate)),
});
const recordVerifierRejection = ({name, candidate, errors = [], reason = "verifier-contract-failure", evidence = null} = {}) => {
  if (!VERIFIER_REPAIR_ONLY_ARG) return;
  selectionDoc.verifierExclusions = recordS15VerifierRejection(selectionDoc.verifierExclusions, {
    identity: verifierEdgeIdentityFor(name, candidate),
    reason,
    errors,
    evidence,
    recordedAt: new Date().toISOString(),
    source: "llm_review_media.selected-winner-verifier",
  });
};
const recordVerifierSupersession = ({name, candidate, evidence = null} = {}) => {
  if (!VERIFIER_REPAIR_ONLY_ARG) return;
  const identity = verifierEdgeIdentityFor(name, candidate);
  selectionDoc.verifierExclusions = supersedeS15VerifierRejection(selectionDoc.verifierExclusions, {
    identity,
    admissibleEvidence: { ...(evidence || {}), admissible: true, artifactHash: identity.artifactHash, reviewContract: identity.reviewContract },
    recordedAt: new Date().toISOString(),
  });
};
// A resumable frontier already contains exact, batch-bound verdicts. Preserve the model identity
// from that checkpoint even when this pass makes zero network calls; otherwise a fast replay would
// overwrite reviewerModels with an empty array and the independent verifier would correctly reject
// the otherwise valid evidence.
if (resumableFrontier && Array.isArray(selectionDoc.reviewerModels)) {
  for (const model of selectionDoc.reviewerModels) if (String(model).trim()) reviewerModels.add(String(model));
}

// Cross-allocation collision awareness (2026-07-29): genuinely comparing every candidate surfaced a
// new problem -- several beats' honestly-best real candidate is the SAME asset (overlapping stock
// pools for similar queries), and verify_media_review.mjs's dedup check then hard-rejects every
// picker after the first. Rather than let the gate catch this after the fact every run, seed the
// same claim maps it uses (assets/history/history_manifest.json, id + content-sha256) and prefer an
// uncollided candidate when picking a winner below -- best-effort under --all's concurrency, verify
// stays the authoritative final check regardless.
const HISTORY_MANIFEST = path.join(ROOT, "assets", "history", "history_manifest.json");
// ASSET REUSE CAP (2026-07-31, user-directed): these were single-owner maps enforcing zero reuse --
// now owner LISTS, so a candidate can be claimed by up to MAX_ASSET_REUSE beats (lib/review.mjs) before
// collides() blocks it. See lib/review.mjs's header for why this is authentic competitor grammar for
// generic b-roll, not a defect.
const claimedCandidateIds = new Map();
const claimedContentShas = new Map();
let historyManifestRows = [];
// Review-frontier diversification needs a conservative bridge from already-opened bytes to
// unactivated candidate rows.  Candidate ids are provenance, not a substitute for content hash;
// this map is only used to avoid a known collision and is discarded on any conflicting observation.
const knownContentByCandidateId = new Map();
const conflictingContentIds = new Set();
const rememberContentIdentity = (id, hash) => {
  const key = String(id || ""), value = String(hash || "");
  if (!key || !/^[0-9a-f]{64}$/i.test(value) || conflictingContentIds.has(key)) return;
  const prior = knownContentByCandidateId.get(key);
  if (prior && prior !== value) { knownContentByCandidateId.delete(key); conflictingContentIds.add(key); return; }
  knownContentByCandidateId.set(key, value);
};
for (const verdicts of Object.values(selectionDoc.candidateVerdicts || {})) {
  for (const verdict of Array.isArray(verdicts) ? verdicts : []) rememberContentIdentity(verdict?.id, verdict?.contentHash);
}
for (const record of Object.values(sheet.items || {})) {
  for (const candidate of Array.isArray(record?.candidates) ? record.candidates : []) rememberContentIdentity(candidate?.id, candidate?.reviewEvidence?.artifactSha256);
}
// REUSE SPACING (2026-07-31, user-directed): owners are now {name, position} so collides()/claim()
// can enforce MIN_REUSE_GAP alongside MAX_ASSET_REUSE -- position is this beat's index in
// candidates.json's authored order (the same order author_stock_shortlist.mjs and
// verify_media_review.mjs walk), which is the closest available proxy for on-screen adjacency.
// history_manifest.json rows (seeded below) carry no ordering info across batches/episodes, so they
// stay plain owner-name strings -- reuseAllowed/spacingAllowed both treat a string owner as
// spacing-exempt but still cap-counted.
const beatPosition = new Map(Object.keys(sheet.items || {}).map((name, i) => [name, i]));
const ownerName = (o) => (typeof o === "string" ? o : o?.name);
if (fs.existsSync(HISTORY_MANIFEST)) {
  try {
    const manifestDoc = read(HISTORY_MANIFEST);
    const rows = Array.isArray(manifestDoc) ? manifestDoc : Array.isArray(manifestDoc.assets) ? manifestDoc.assets : [];
    historyManifestRows = rows;
    for (const row of rows) {
      const owner = String(row?.name || "");
      if (!owner) continue;
      if (row.candidateId) claimedCandidateIds.set(row.candidateId, [...(claimedCandidateIds.get(row.candidateId) || []), owner]);
      if (row.fileSha256) claimedContentShas.set(row.fileSha256, [...(claimedContentShas.get(row.fileSha256) || []), owner]);
    }
  } catch { /* fail open here -- verify_media_review.mjs is the hard-failing authoritative check */ }
}
// The verifier seeds cross-batch owners while replacing only the rows represented by the current
// review checkpoint. Feed the same immutable owner set into the global reducer so a candidate at
// MAX_ASSET_REUSE is rejected before it can become a provisional pick and fail history:review.
const reviewedItemsForReuse = selectionDoc.assignmentState?.status === "INCOMPLETE"
  ? (selectionDoc.assignmentState?.provisionalSelections || {})
  : (selectionDoc.items || {});
const reservedReuseOwners = buildReservedReuseOwners(historyManifestRows, Object.keys(reviewedItemsForReuse));
for (const [name, selection] of Object.entries(selectionDoc.items)) {
  if (!selection?.pick) continue;
  const owners = claimedCandidateIds.get(selection.pick) || [];
  if (!owners.some((o) => ownerName(o) === name)) claimedCandidateIds.set(selection.pick, [...owners, { name, position: beatPosition.get(name) }]);
}
// A candidate only "collides" when it's already at the reuse cap, or too close in beat order, for
// owners OTHER than this beat. --all reprocesses every selected item on each pass (not just gaps),
// and the claim maps are seeded from this item's own prior selection before it re-reviews --
// reuseAllowed's/spacingAllowed's self-inclusion check keeps an item from colliding with its own
// already-claimed pick on the next --all retry.
const collides = (candidate, name) => {
  const position = beatPosition.get(name);
  const idOwners = claimedCandidateIds.get(candidate.id);
  if (!reuseAllowed(idOwners, name) || !spacingAllowed(idOwners, name, position)) return true;
  const sha = candidate.reviewEvidence?.artifactSha256;
  if (sha) {
    const shaOwners = claimedContentShas.get(sha);
    if (!reuseAllowed(shaOwners, name) || !spacingAllowed(shaOwners, name, position)) return true;
  }
  return false;
};
const claim = (name, candidate) => {
  const position = beatPosition.get(name);
  const idOwners = claimedCandidateIds.get(candidate.id) || [];
  if (!idOwners.some((o) => ownerName(o) === name)) claimedCandidateIds.set(candidate.id, [...idOwners, { name, position }]);
  const sha = candidate.reviewEvidence?.artifactSha256;
  if (sha) {
    const shaOwners = claimedContentShas.get(sha) || [];
    if (!shaOwners.some((o) => ownerName(o) === name)) claimedContentShas.set(sha, [...shaOwners, { name, position }]);
  }
};

const EXT_MIME = { ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".mkv": "video/x-matroska", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };
const mimeFromExt = (file) => EXT_MIME[path.extname(file).toLowerCase()] || null;

const hasArtifact = (c) => {
  if (!c) return false;
  const p = c.mediaType === "video" ? c.localStrip : c.mediaType === "audio" ? c.localWaveform : c.localPreview;
  return !!p && fs.existsSync(path.resolve(ROOT, p));
};

// Every genuinely reviewable candidate for a named item, in shortlist order. FIX (2026-07-29,
// user-directed): this tool used to resolve to exactly ONE candidate (shortlist[0], or the prior
// pick) and review only that one -- whatever score it got became the final "pick", and every OTHER
// shortlisted candidate was marked rejected[] WITHOUT ever being opened or scored. Confirmed live:
// beats kept picking flatly unrelated candidates (a legislative-trade-policy transcript for a
// bread beat) while genuinely better alternates sat unreviewed at shortlist position 2-4. This is
// why the pooled-sourcing fix and the mustShow/action floor fix (both landed earlier the same
// session) never moved the failure rate -- neither touched the real bug, which is that the tool
// was never actually comparative despite review.mjs's schema demanding real comparative rejected[]
// evidence. Every materialized shortlisted candidate is now genuinely reviewed and scored; the
// best-scoring one that clears review.mjs's floor wins, or the best-scoring one overall if none
// does (an honest "nothing in the pool is good enough" is a real miss, not a bug to paper over).
// `onlyIds`, when supplied, replaces the shortlist for this call: it is how the adaptive review
// frontier asks for a specific, already-costed set of NEW candidate/beat pairs without re-opening
// anything already judged. It never widens the pool, it selects within it.
function reviewableCandidates(name, onlyIds = null) {
  const record = sheet.items?.[name];
  if (!record) return { error: `no candidate record for "${name}" in candidates.json` };
  if (record.outcome !== "selected") return { error: `candidate "${name}" outcome is "${record.outcome}", not "selected" -- this tool only reviews an already-picked rung, it does not choose one` };
  const shortlistIds = shortlistByName[name];
  // record.candidates can contain multiple entries sharing the same id (the same result surfacing
  // from more than one query pass) -- only one of them may have actually been materialized by
  // --strips. A plain `new Map(candidates.map(c=>[c.id,c]))` keeps whichever entry comes LAST,
  // which can silently be the non-materialized duplicate even when an earlier occurrence of the
  // same id genuinely has a real artifact on disk (confirmed live: hook_shot001_open-media had 4
  // materialized shortlisted candidates but only 2 were actually reviewed because of this).
  // Prefer whichever occurrence has a real artifact when duplicates exist.
  const byId = new Map();
  for (const c of record.candidates || []) { if (!byId.has(c.id) || (!hasArtifact(byId.get(c.id)) && hasArtifact(c))) byId.set(c.id, c); }
  const source = Array.isArray(onlyIds) ? onlyIds : shortlistIds;
  // An explicitly supplied frontier list is authoritative even when it is empty.  Empty means
  // there is no active pair for this beat; it must never fall through to the entire candidate
  // reservoir (which would turn evidence-bearing/foreign units back into provider work).
  const shortlisted = Array.isArray(source)
    ? source.map((id) => byId.get(id)).filter(Boolean)
    : [...(record.candidates || [])].sort((a, b) => (a.reviewIndex ?? 99) - (b.reviewIndex ?? 99));
  // MEDIA-TYPE FILTER (2026-07-31): fetch_history_media.mjs's applySelections() hard-refuses any
  // selected candidate whose mediaType doesn't equal record.mediaType (the beat's required type) --
  // this reviewer previously never checked that at all, so it could freely score and pick a video
  // candidate for an image-required beat (or vice versa), pass history:review cleanly (that gate
  // doesn't check mediaType match either), and only fail later at history:apply, after the whole
  // review pass already ran. Filter incompatible candidates out of the scoring pool up front, same
  // as the reuse-collision filter below; they never had a chance of being selectable.
  // ONE ELIGIBILITY RULE, NOT A LOCAL COPY OF ITS FIRST LINE (2026-08-08). This filtered on
  // mediaType alone -- a hand-rolled duplicate of exactly one of disqualify()'s rules -- so every
  // OTHER deterministic reason a candidate can never be applied was invisible here. The image
  // resolution floor proved it: the frontier's poolOf() below already called disqualify(), but this
  // function feeds the scoring pool AND therefore candidateVerdicts, and the global selector picks
  // from those verdicts -- so an 867px asset kept winning a 1200px beat even after eligibility was
  // fixed everywhere else. Same drift this repo's own build/tools/CLAUDE.md warns about.
  const ineligibleReason = new Map();
  for (const c of shortlisted) { if (hasArtifact(c)) { const reason = disqualify(record, c); if (reason) ineligibleReason.set(c.id, reason); } }
  const ineligible = shortlisted.filter((c) => hasArtifact(c) && ineligibleReason.has(c.id));
  // A strip/preview on disk is not, by itself, a reviewed identity.  A stale or partially
  // materialized candidate can still have a visible strip while its S14 reviewEvidence is null
  // (for example yt-dlp may have left a thumbnail after a 403).  Letting that row reach the model
  // creates a verdict with contentHash=null; the global selector must then fail closed because it
  // cannot enforce reuse/gap constraints on unknown bytes.  Exclude it before scoring and surface it
  // as a deterministic materialization/review skip so the frontier can widen or retry the source.
  const unbound = shortlisted.filter((c) => !c.reviewEvidence?.artifactSha256);
  const candidates = shortlisted.filter((c) => hasArtifact(c) && !ineligibleReason.has(c.id) && c.reviewEvidence?.artifactSha256);
  // SKIPPED-AT-STRIPS EVIDENCE (2026-07-31): a shortlisted candidate can legitimately never get a
  // materialized artifact -- history:strips already rejected it for a real, recorded reason
  // (record.reviewSkipped: presenter face-check fail, oversized download, dead link, etc.) and never
  // downloaded it. Previously these were silently invisible to reviewItem() below -- filtered out
  // right here with no trace -- which is why a youtube-heavy shortlist could fall under review.mjs's
  // ">=3 comparative rejected" floor even though the beat genuinely had that many real candidates and
  // genuinely rejected them, just for a pre-download reason instead of a post-scoring one. Surface
  // them the same way preclaimed (reuse-collision) candidates already are: real, not fabricated,
  // costs nothing extra to report since the reason already exists on disk.
  const skipped = shortlisted.filter((c) => (!hasArtifact(c) && c.reviewSkipped) || unbound.includes(c));
  if (!candidates.length && !skipped.length && !ineligible.length) return { error: `no materialized review artifact found for "${name}" -- run history:strips first` };
  return { record, candidates, skipped, ineligible, ineligibleReason };
}

// Build the prompt+media payload for reviewing ONE specific candidate against a beat's requirements.
function buildReview(record, candidate, {actionRequiredOverride = null} = {}) {
  // localStrip/localWaveform/localPreview are ALWAYS review-artifact IMAGES (a filmstrip contact
  // sheet .jpg for video, a waveform .png for audio, a thumbnail .jpg otherwise) -- never the raw
  // media itself, regardless of candidate.mediaType. Declaring "video/mp4" or "audio/mpeg" while
  // sending those image bytes is what caused Gemini's server-side 500s (it isn't a client-side
  // validation failure, so it surfaces as an opaque "Internal error"). localReviewMedia (2026-07-28
  // fix) is the actual downloaded video/audio file fetch_history_media.mjs already keeps on disk.
  // Use native media when temporal evidence is genuinely required; otherwise the current strip is
  // the smaller sufficient payload. Fall back to the strip/waveform when native media is unavailable
  // or over the inline cap so review coverage never depends on file size.
  const isVideo = candidate.mediaType === "video";
  const isAudio = candidate.mediaType === "audio";
  const actionRequired = actionRequiredOverride == null ? actionRequiredFor(record) : Boolean(actionRequiredOverride);
  // Only a beat that asserts a temporal action needs native video. Context/category beats are
  // judged from the already hash-bound six-frame strip: it contains the visual evidence this
  // rubric asks for, avoids resending the same multi-megabyte source for every allocation alias,
  // and remains eligible for the high-quota image-review route. Native audio still needs audio.
  const needsNativeMedia = isAudio || (isVideo && actionRequired);
  let resolvedArtifact = null, mimeType = null;
  const realMediaPath = candidate.localReviewMedia && path.resolve(ROOT, candidate.localReviewMedia);
  if (needsNativeMedia && realMediaPath && fs.existsSync(realMediaPath) && fs.statSync(realMediaPath).size <= GEMINI_MAX_INLINE_MEDIA_BYTES) {
    resolvedArtifact = realMediaPath;
    mimeType = mimeFromExt(realMediaPath) || (isVideo ? "video/mp4" : "audio/mpeg");
  } else {
    const artifactPath = isVideo ? candidate.localStrip : isAudio ? candidate.localWaveform : candidate.localPreview;
    if (artifactPath && fs.existsSync(path.resolve(ROOT, artifactPath))) {
      resolvedArtifact = path.resolve(ROOT, artifactPath);
      mimeType = mimeFromExt(resolvedArtifact) || "image/jpeg";
    }
  }
  if (!resolvedArtifact) {
    return { error: `candidate ${candidate.id}: no materialized review artifact found -- run history:strips first` };
  }
  const artifactBytes = fs.statSync(resolvedArtifact).size;
  if (artifactBytes > GEMINI_MAX_INLINE_MEDIA_BYTES) {
    return { error: `candidate ${candidate.id}: artifact is ${(artifactBytes / 1e6).toFixed(1)}MB, over the ${GEMINI_MAX_INLINE_MEDIA_BYTES / 1e6}MB inline limit -- use a shorter strip` };
  }
  const mustShow = Array.isArray(record.mustShow) ? record.mustShow : [];
  const mustAvoid = Array.isArray(record.mustAvoid) ? record.mustAvoid : [];

  const prompt = `You are an independent media critic reviewing ONE candidate asset for a documentary beat.
Beat context: ${record.intendedUse || record.narrativeContext || "(no context recorded)"}
Query used to find this candidate: "${candidate.query || ""}"
Candidate title/description: "${candidate.title || candidate.description || ""}"

Requirements this candidate MUST show (list each with concrete visual/audible evidence, or say it is absent):
${mustShow.map((r, i) => `${i + 1}. ${r}`).join("\n") || "(none specified)"}

${isVideo && !actionRequired ? `\nThis beat needs truthful subject or category coverage, NOT a discrete visible action: ${record.actionRequirement?.reason || "no action is asserted by the narration"}. If the clip genuinely shows no specific action, report actionVisibleFrom and actionVisibleUntil as null. Do NOT invent an interval.\n` : ""}${isVideo && actionRequired ? `\nThis beat's narration asserts a visible action: ${record.actionRequirement?.description || "the narrated action must be genuinely visible"} Report the exact seconds in which that action is visible; if you cannot see it, score this candidate low rather than reporting a window for an action that is not there.\n` : ""}
Requirements this candidate MUST NOT show (verify each is genuinely absent):
${mustAvoid.map((r, i) => `${i + 1}. ${r}`).join("\n") || "(none specified)"}

Scoring "semantic" (how well this candidate fits the beat): this beat's own mustShow list above already
states what counts as acceptable -- if it says generic/category/process footage is fine, then genuine
on-topic generic footage IS a strong fit, not a weak one. Score semantic on what the beat ACTUALLY asked
for, not on how literally it matches the exact search query:
- 8-10: shows the specific named subject/brand literally, OR shows exactly the generic/category content
  the mustShow list explicitly said was acceptable.
- 5-7: genuinely on-topic and usable (same category, same real-world context) but not the strongest
  possible fit within what mustShow allowed -- a real candidate, not a reject.
- 0-3: reserve this ONLY for content that is actually unrelated to the beat's subject, or that mustAvoid
  says must be absent and isn't.
Do not default to a low score just because the footage is generic -- check whether mustShow already
permits generic content before scoring it down.
${isVideo ? `
Scoring "action" (whether real, visible action/motion relevant to the beat is present): 8-10 = clear,
sustained relevant motion or human/production action for the whole usable window; 5-7 = some real
motion is present but brief, partial, or shares the frame with static content; 0-3 = effectively a
static shot (no meaningful motion) or the motion present is unrelated to the beat.
` : ""}Scoring "tone" (does the material's mood/register fit ${FRAMING.toneDescriptor}, not an
ad or comedy piece): 8-10 = neutral-to-serious editorial tone, no promotional gloss; 5-7 = mostly
neutral but has a mildly promotional or stylized edge; 0-3 = overtly promotional, comedic, or otherwise
tonally mismatched to the beat.
Scoring "audienceFit" (appropriate for ${FRAMING.audienceDescriptor}): 8-10 = fully
appropriate, no distracting or off-putting content; 5-7 = mostly appropriate with a minor distraction
(odd framing, unrelated background element); 0-3 = contains content that would distract or mislead a
general audience about the beat's claim.
Scoring "editability" (can this be cut/framed/timed into the beat's exact window cleanly): 8-10 =
clean in/out points, no jarring motion or ideal framing already matches 16:9 usage; 5-7 = usable with
minor cropping/trimming compromise; 0-3 = unusable framing, extreme aspect mismatch, or no clean
in/out point exists inside the required duration.
Scoring "quality" (technical: resolution, focus, exposure, noise/artifacts): 8-10 = sharp, well
exposed, no visible compression artifacts at intended display size; 5-7 = usable but visibly soft,
under/overexposed, or lightly compressed; 0-3 = blurry, badly exposed, or too low-resolution/artifact-
heavy to use.

Actually look at the attached ${candidate.mediaType}. Reply with ONLY a JSON object, no prose outside it:
{
  "verifiedContent": "<what is ACTUALLY visible/audible, concrete and literal, min 20 chars>",
  "scorecard": {"semantic": 0-10, ${isVideo ? '"action": 0-10, ' : ""}"tone": 0-10, "audienceFit": 0-10, "editability": 0-10, "quality": 0-10},
  "reason": "<why this fits or fails the beat, min 30 chars, reference the actual content>",
  "mustShowEvidence": [${mustShow.map((r) => `{"requirement": ${JSON.stringify(r)}, "evidence": "<what you actually observed, min 12 chars>"}`).join(", ")}],
  "mustAvoidEvidence": [${mustAvoid.map((r) => `{"exclusion": ${JSON.stringify(r)}, "verifiedAbsent": true|false, "evidence": "<min 12 chars>"}`).join(", ")}]${isVideo ? (actionRequired ? ',\n  "actionVisibleFrom": <seconds>, "actionVisibleUntil": <seconds>, "hasCameraMotion": true|false' : ',\n  "actionVisibleFrom": <seconds, or null if this clip shows no discrete action>, "actionVisibleUntil": <seconds, or null>, "hasCameraMotion": true|false') : ""}${isAudio ? ',\n  "auditioned": true, "audibleFrom": <seconds>, "audibleUntil": <seconds>' : ""}${candidate.provider === "youtube" ? ',\n  "transformativeUseNote": "<min 40 chars: how the narration comments on, analyzes, or contextualizes this specific clip rather than merely decorating over it>"' : ""}${candidate.relevanceWarning ? ',\n  "relevanceOverride": "<REQUIRED, min 40 chars: this candidate\'s title/query keyword match was weak (a flagged low-relevance result) -- you must explicitly state the concrete visible content that proves it genuinely shows the requested subject anyway, or you should score it too low to win>"' : ""}
}${candidate.provider === "youtube" ? `\n\nIMPORTANT for actionVisibleFrom/actionVisibleUntil on this YouTube source: the window you report IS the exact segment that gets trimmed and used, and it is capped at 9 seconds (youtube_transformative_policy.json maximumClipSeconds). If the relevant action/evidence spans longer than 9s in the source, do NOT report the full span -- pick the single strongest, most self-contained 9-second-or-shorter sub-window within it that best proves the beat's point. This source video may contain several distinct usable moments; you are only choosing the one window for THIS beat, so pick tightly rather than broadly.` : ""}`;

  return { candidate, resolvedArtifact, mimeType, isVideo, isAudio, prompt };
}

// Stable semantic identity is sealed with the review unit.  Runtime/recovery/projection data is
// intentionally kept in separate identities so a restart or route rotation cannot silently make
// an old semantic verdict admissible (or make an equivalent semantic request look new).
function reviewUnitIdentityFor({name, record, candidate, exactUnit = null, routeProvenance = null} = {}) {
  const isVideo = candidate?.mediaType === "video";
  const isAudio = candidate?.mediaType === "audio";
  const capability = String(exactUnit?.capability || (isVideo && actionRequiredFor(record) ? "temporal-video-review" : "image-semantic"));
  const currentManifest = buildReviewAdmissibilityManifest({
      requirements: record,
      candidate,
      mediaType: candidate?.mediaType,
      capability,
      reviewerCapability: capability,
      schema: buildReviewResponseJsonSchema({requirements: record, candidate}),
    });
  const currentSemanticHash = hashReviewAdmissibilityContract(currentManifest);
  // Older exact continuation summaries may carry only the hash-bound allocation/candidate/
  // artifact tuple.  Rich semantic/execution/projection identities are optional at the S15
  // summary boundary (the scope sealer derives them when present), so absence must not turn a
  // valid provider-free qualification unit into a semantic mismatch.  If a caller did provide a
  // rich identity, however, it remains fail-closed and must match the current requirements.
  if (exactUnit && exactUnit.reviewAdmissibilityContractSha256 != null && String(exactUnit.reviewAdmissibilityContractSha256 || "").toLowerCase() !== currentSemanticHash) {
    return {ok: false, errorClass: "review-contract-mismatch", error: "sealed review unit semantic identity does not match current requirements/candidate"};
  }
  const manifest = exactUnit?.reviewAdmissibilityManifest && typeof exactUnit.reviewAdmissibilityManifest === "object" ? exactUnit.reviewAdmissibilityManifest : currentManifest;
  if (exactUnit?.reviewAdmissibilityManifest && hashReviewAdmissibilityContract(manifest) !== currentSemanticHash) return {ok: false, errorClass: "review-contract-mismatch", error: "sealed review unit semantic manifest differs from current requirements/candidate"};
  const executionManifest = exactUnit?.reviewExecutionManifest && typeof exactUnit.reviewExecutionManifest === "object"
    ? exactUnit.reviewExecutionManifest
    : buildReviewExecutionManifest({
      execution: {episode: EP, stage: "S15", allocationId: name, candidateId: candidate?.id, artifactHash: candidate?.reviewEvidence?.artifactSha256 || ""},
      route: routeProvenance || {},
      recovery: {recoveryId: exactReviewScope?.recoveryId || "", frontierDigest: exactReviewScope?.frontierDigest || ""},
    });
  const projectionManifest = exactUnit?.selectionProjectionManifest && typeof exactUnit.selectionProjectionManifest === "object"
    ? exactUnit.selectionProjectionManifest
    : buildSelectionProjectionManifest({
      selection: {allocationId: name, candidateId: candidate?.id, artifactHash: candidate?.reviewEvidence?.artifactSha256 || ""},
      assignment: {batchHash: sheet?.batchHash || ""},
      planner: {reviewContract: exactUnit?.reviewContract || REVIEW_CONTRACT_SHA256},
    });
  const executionHash = executionContractSha256(executionManifest);
  const projectionHash = selectionProjectionSha256(projectionManifest);
  if (exactUnit && exactUnit.reviewExecutionContractSha256 != null && String(exactUnit.reviewExecutionContractSha256 || "").toLowerCase() !== executionHash) {
    return {ok: false, errorClass: "review-execution-mismatch", error: "sealed review unit execution identity drifted"};
  }
  if (exactUnit && exactUnit.selectionProjectionSha256 != null && String(exactUnit.selectionProjectionSha256 || "").toLowerCase() !== projectionHash) {
    return {ok: false, errorClass: "review-projection-mismatch", error: "sealed review unit selection projection identity drifted"};
  }
  return {ok: true, reviewAdmissibilityManifest: currentManifest, reviewAdmissibilityContractSha256: currentSemanticHash, reviewExecutionManifest: executionManifest, reviewExecutionContractSha256: executionHash, selectionProjectionManifest: projectionManifest, selectionProjectionSha256: projectionHash};
}

function ledgerReconcileExactProvenanceValid(entry, {allocationId, candidate, artifactHash}) {
  if (!LEDGER_RECONCILE_ONLY || entry?.legacy === true || !Array.isArray(entry?.episodeIds) || !entry.episodeIds.includes(EP)) return false;
  const authoredBy = entry?.authoredBy || entry?.verdict?.selection?.authoritativeAuthoredBy || entry?.verdict?.selection?.authoredBy;
  const route = authoredBy?.routeProvenance;
  const seal = route?.dispatchSeal;
  const reviewContract = "media-review-v4";
  if (!route || !seal || seal.episode !== EP || seal.stage !== "S15"
    || String(seal.batchHash || "") !== String(sheet.batchHash || "")
    || String(seal.candidateBatchSha256 || "").toLowerCase() !== CURRENT_CANDIDATES_SHA256) return false;
  const units = (Array.isArray(route.reviewUnits) ? route.reviewUnits : []).filter(unit =>
    String(unit?.allocationId || unit?.name || "") === String(allocationId)
      && String(unit?.candidateId || "") === String(candidate?.id || "")
      && String(unit?.artifactHash || "").toLowerCase() === String(artifactHash || "").toLowerCase()
      && String(unit?.reviewContract || "") === reviewContract
      && String(unit?.sourceWorkId || "").trim().length > 0);
  if (units.length !== 1) return false;
  const summaryRelative = String(seal.dispatchSummaryPath || "").replaceAll("\\", "/");
  const summarySha256 = String(seal.dispatchSummarySha256 || "").toLowerCase();
  const summaryFile = path.resolve(ROOT, summaryRelative);
  if (!summaryRelative || !/^[a-f0-9]{64}$/.test(summarySha256)
    || (summaryFile !== ROOT && !summaryFile.startsWith(`${ROOT}${path.sep}`))
    || !fs.existsSync(summaryFile) || sha256File(summaryFile).toLowerCase() !== summarySha256) return false;
  let summary;
  try { summary = read(summaryFile); } catch { return false; }
  if (summary?.status !== "read-only-plan" || summary?.episode !== EP || summary?.stage !== "S15"
    || String(summary?.batchHash || "") !== String(sheet.batchHash || "")
    || String(summary?.candidateBatchSha256 || "").toLowerCase() !== CURRENT_CANDIDATES_SHA256) return false;
  const sealedUnits = (Array.isArray(summary.units) ? summary.units : []).filter(unit =>
    String(unit?.allocationId || "") === String(allocationId)
      && String(unit?.candidateId || "") === String(candidate?.id || "")
      && String(unit?.sourceWorkId || "") === String(units[0].sourceWorkId)
      && String(unit?.artifactHash || "").toLowerCase() === String(artifactHash || "").toLowerCase()
      && String(unit?.reviewContract || "") === reviewContract);
  return sealedUnits.length === 1;
}

// Review exactly ONE candidate and return its scored result -- never picks, just reports.
  async function reviewCandidate(name, record, candidate, precomputed = null, options = {}) {
    const exactDispatchUnit = exactDispatchUnitFor(name, candidate);
    if (exactReviewScope && !exactDispatchUnit && !EXACT_SUCCESSOR_RECONCILIATION_MODE) {
      return {ok: false, candidate, fallback: true, retryable: false, errorClass: "s15-review-scope-invalid", error: `candidate ${candidate.id} is not an active hash-bound unit in the sealed S15 continuation`};
    }
    const priorVerdict = (selectionDoc.candidateVerdicts?.[name] || []).find(row => String(row?.id || "") === String(candidate?.id || "") && String(row?.contentHash || "").toLowerCase() === String(candidate?.reviewEvidence?.artifactSha256 || "").toLowerCase());
    const verifierIdentity = {
      allocationId: name,
      candidateId: candidate?.id,
      sourceWorkId: exactDispatchUnit?.sourceWorkId || candidate?.sourceWorkId || "",
      artifactHash: candidate?.reviewEvidence?.artifactSha256,
      reviewContract: exactDispatchUnit?.reviewContract || priorVerdict?.reviewContract || selectionDoc.reviewContractSha256 || REVIEW_CONTRACT_SHA256,
    };
    if (isS15VerifierEdgeExcluded(selectionDoc.verifierExclusions, verifierIdentity)) {
      return {ok: false, candidate, retryable: false, errorClass: "s15-verifier-rejected", error: "hash-bound candidate edge is canonically verifier-rejected; checkpoint/cache/provider reuse is forbidden"};
    }
  // The sealed S15 capability, not the candidate file extension or a stale beat-level action flag,
  // owns whether this exact unit enters the temporal lane. Contextual video candidates in the
  // image-semantic frontier must be reviewed from their hash-bound strip; only the eight
  // temporal-video-review units may open the native frame/action contract.
  const exactActionRequired = exactReviewScope
    ? (exactDispatchUnit ? exactDispatchUnit.capability === "temporal-video-review" : actionRequiredFor(record))
    : null;
  const built = buildReview(record, candidate, {actionRequiredOverride: exactReviewScope ? exactActionRequired : null});
  if (built.error) return { ok: false, candidate, error: built.error };
  const { resolvedArtifact, mimeType, isVideo, isAudio, prompt } = built;
  // Ledger trust is the exact question actually asked: real attached bytes (raw video/audio when
  // eligible, otherwise the strip/preview), exact channel-resolved prompt, MIME type, routing/model
  // policy, parser and scoring contract. Provider/id remain provenance, never a substitute for the
  // reviewed payload. This is what makes exact reuse portable across projects without replaying one
  // channel's tone/audience judgement into another.
  const contentSha256=sha256File(resolvedArtifact);
  // The sealed S15 unit binds the candidate's durable review-artifact hash.  Action-required
  // video may additionally send a native payload whose byte hash differs from that strip hash;
  // keep both identities explicit instead of overwriting the sealed edge with the transport
  // payload hash (the old telemetry did exactly that for temporal rows).
  const sealedArtifactHash = String(exactDispatchUnit?.artifactHash || candidate?.reviewEvidence?.artifactSha256 || contentSha256).toLowerCase();
  const reviewUnitIdentity = reviewUnitIdentityFor({name, record, candidate, exactUnit: exactDispatchUnit});
  if (!reviewUnitIdentity.ok) return {ok: false, candidate, fallback: true, retryable: false, errorClass: reviewUnitIdentity.errorClass, error: reviewUnitIdentity.error};
  if (EXACT_SUCCESSOR_REVIEW_MODE && !exactSuccessorDispatchUnitValid(name, candidate)) {
    return {ok: false, candidate, fallback: true, retryable: false, errorClass: "resolved-provider-mismatch", error: "exact successor dispatch summary is missing or does not contain this hash-bound review unit"};
  }
  const reviewContractSha256 = options.reviewContractSha256 || REVIEW_CONTRACT_SHA256;
  const reviewInputSha256=crypto.createHash("sha256").update(JSON.stringify({schemaVersion:1,task:"media-review",contentSha256,mimeType,prompt,reviewContractSha256})).digest("hex");
  // The restored plan already subtracted every admissible hash-bound row. Its remaining units are
  // fresh-inference work, so checkpoint/ledger reuse is both unnecessary and unsafe: it could
  // resurrect the stale provenance that made the unit remain missing. Re-admission happens only
  // after the exact provider response passes the sealed resolved-identity check below.
  let ledgerHit = RESTORED_RESIDUAL_MODE ? null : lookupLedgerVerdict(ROOT, { provider: candidate.provider, providerId: candidate.providerId, contentSha256, reviewInputSha256 });
  let transportContextRecovery = false;
  let promptRecovery = false;
  if (!ledgerHit && options.transportRecovery === true) {
    ledgerHit = lookupLedgerVerdictForTransportRecovery(ROOT, {
      provider: candidate.provider,
      providerId: candidate.providerId,
      contentSha256,
      episodeId: EP,
      mediaType: candidate.mediaType,
      mustShow: record.mustShow,
      mustAvoid: record.mustAvoid,
    });
    transportContextRecovery = Boolean(ledgerHit);
  }
  if (!ledgerHit && options.promptRecovery === true) {
    ledgerHit = lookupLedgerVerdictByPrompt(ROOT, {
      provider: candidate.provider,
      providerId: candidate.providerId,
      contentSha256,
      promptSha256: crypto.createHash("sha256").update(prompt).digest("hex"),
      mediaType: candidate.mediaType,
    });
    promptRecovery = Boolean(ledgerHit);
  }
  if (!ledgerHit && LEDGER_RECONCILE_ONLY) {
    ledgerHit = lookupLedgerVerdictsByContent(ROOT, {
      provider: candidate.provider,
      providerId: candidate.providerId,
      contentSha256,
      mediaType: candidate.mediaType,
    }).find(entry => ledgerReconcileExactProvenanceValid(entry, {
      allocationId: name,
      candidate,
      artifactHash: contentSha256,
    })) || null;
    promptRecovery = Boolean(ledgerHit);
  }
  // Normal reconciliation is explicitly schema-2-only. The schema migrator demotes historical
  // rows, but keep this consumer-side guard as well so a malformed/shared DB row carrying
  // legacy=1 can never satisfy the current graph.
  if (LEDGER_RECONCILE_ONLY && ledgerHit?.legacy === true) {
    ledgerHit = null;
    transportContextRecovery = false;
    promptRecovery = false;
  }
  // VALIDATE BEFORE REUSING (2026-07-31): a ledger hit was previously trusted unconditionally, so a
  // cached verdict written under an older bug (e.g. the unclamped actionVisibleFrom/Until window fixed
  // above) kept getting served forever, even after that bug was fixed and the specific bad entry was
  // purged elsewhere in the ledger -- confirmed live: item08_shot005_stock kept reselecting a
  // from=0/until=0 verdict across multiple purge+rerun cycles because a DIFFERENT ledger key (same
  // candidate, different intentSignature) still held the stale window. Re-check the same invariant
  // llm_review_media enforces on a fresh call before trusting a cache hit; a bad cached verdict now
  // falls through to a real re-review instead of being served forever.
  // ONE AUTHORITY ON WHETHER AN ACTION IS MANDATORY (2026-08-07). This check used to demand a finite
  // window from any cached video verdict, which is a third place independently deciding "video implies
  // action" -- the exact assumption actionRequirement replaced. On a contextual beat the correct
  // verdict has a null window, so this judged every correct cache entry invalid and forced a paid
  // re-review of the same candidate forever: the cache could never hit for contextual video. The
  // planner's actionRequirement.mode decides; this only re-checks the invariant that mode implies.
  const ledgerWindowValid = (mediaType) => reviewWindowValidForCapability(record, mediaType, ledgerHit?.verdict?.selection, candidate.duration, exactReviewScope ? exactActionRequired : null);
  // Same re-check for relevanceOverride (2026-07-31, same class of fix): a ledger entry recorded
  // before this field existed would otherwise keep being served as ok:true forever, reaching
  // selections.json and only failing later at history:apply -- confirmed live, this exact gap.
  const ledgerRelevanceValid = !candidate.relevanceWarning || String(ledgerHit?.verdict?.selection?.relevanceOverride || "").trim().length >= 40;
  // A temporal verdict is authoritative only when its cached row carries the qualified temporal
  // adjudicator identity. Older rows from the two-step implementation recorded only the image
  // scorecard author while still claiming the temporal review contract; reusing them would
  // recreate the provider-bound mismatch without any new network call.
  const cachedTemporalAuthoredBy = ledgerHit?.verdict?.selection?.authoritativeAuthoredBy
    || ledgerHit?.verdict?.selection?.temporalAuthoredBy
    || ledgerHit?.authoredBy
    || null;
  const temporalCacheRequired = isVideo && (exactReviewScope ? exactActionRequired === true : actionRequiredFor(record));
  const ledgerTemporalValid = !temporalCacheRequired || temporalAuthoritativeProvenanceValid(cachedTemporalAuthoredBy, {
    candidateId: candidate.id,
    // The authoritative temporal verdict is bound to the sealed exact-edge artifact.  For
    // action-required video the native transport payload may be a different byte sequence
    // (for example, an ordered-frame packet), so contentSha256 is telemetry/input identity only.
    // Comparing the cache against it would reject valid temporal evidence or, worse, admit a
    // verdict whose provenance is bound to a different sealed edge.
    artifactHash: sealedArtifactHash,
    requireActual: true,
    requireEvidenceIdentity: true,
  }).ok;
  if (ledgerHit && temporalCacheRequired && !ledgerTemporalValid) {
    console.error(`llm_review_media: ignoring temporal cache row without admissible temporal provenance for ${candidate.id}; requiring fresh exact temporal adjudication`);
    ledgerHit = null;
    transportContextRecovery = false;
    promptRecovery = false;
  }
  // Prompt-drift recovery changes only the lookup key; it never relaxes the current S15 evidence
  // contract. Re-run the hash-bound structural admission check before a recovered row can enter
  // candidateVerdicts/the solver graph. A malformed historical row remains a typed provider-free
  // miss in ledger-reconcile mode.
  if (ledgerHit && LEDGER_RECONCILE_ONLY) {
    // Canonical ledger rows keep candidate/content identity in indexed columns, while newer
    // materialized verdict projections also repeat it in the JSON payload. Supply the indexed
    // identity only when the older payload omits it; an explicitly conflicting payload still
    // fails the assessor.
    const storedVerdict = {
      ...ledgerHit.verdict,
      id: ledgerHit.verdict?.id ?? candidate.id,
      contentHash: ledgerHit.verdict?.contentHash ?? ledgerHit.contentSha256,
    };
    // Ledger rows are per-candidate judgments and predate comparative assembly. The final reducer
    // constructs real rejected rows from the reviewed pool; for this single-row contract check,
    // an omitted comparative array truthfully means none have been assembled yet.
    const selectionForAdmission = {
      ...storedVerdict.selection,
      rejected: Array.isArray(storedVerdict.selection?.rejected) ? storedVerdict.selection.rejected : [],
    };
    const typedPassFlags = typeof ledgerHit.verdict?.passesFloor === "boolean"
      && typeof ledgerHit.verdict?.passesTolerance === "boolean";
    const stored = typedPassFlags
      ? assessS15StoredVerdict({
        verdict: storedVerdict,
        candidate,
        item: record,
        artifactHash: contentSha256,
        selectionOverride: selectionForAdmission,
        // Any passing row is solver-eligible and can become the winner, so it must satisfy the
        // complete selection contract now. Below-floor comparative evidence remains a loser row.
        selected: ledgerHit.verdict.passesFloor || ledgerHit.verdict.passesTolerance,
        // Reconciliation rebuilds candidateVerdicts from scratch. An overwritten checkpoint must
        // not increase this row's comparative burden on restart; comparative assembly validates the
        // complete current reviewed pool later in summarizeBeat/assembleSelection.
        reviewedCount: 1,
      })
      : {admissible: false, errors: ["stored verdict pass flags are not boolean"]};
    if (!stored.admissible) {
      console.error(`llm_review_media: ignoring structurally inadmissible ledger row for ${candidate.id}: ${stored.errors.join("; ")}`);
      ledgerHit = null;
      transportContextRecovery = false;
      promptRecovery = false;
    }
  }
  if (ledgerHit && ledgerWindowValid(candidate.mediaType) && ledgerRelevanceValid) {
    reviewMetrics.ledgerHits += 1;
    markLedgerReused(ROOT, ledgerHit.ledgerKey);
    // A replayed verdict is still that model's judgement, so it belongs in the attestation's list of
    // reviewers. Only fresh calls used to register here, which meant a run served entirely from the
    // ledger named no reviewer at all and could not be attested.
    reviewerModels.add(`${ledgerHit.authoredBy.provider}/${ledgerHit.authoredBy.model}`);
    const v = ledgerHit.verdict;
    if (VERIFIER_REPAIR_ONLY_ARG) {
      const verifier = assessS15StoredVerdict({
        verdict: v,
        candidate,
        item: record,
        artifactHash: contentSha256,
        selected: true,
        selectionOverride: v.selection,
        reviewedCount: (selectionDoc.candidateVerdicts?.[name] || []).length + 1,
      });
      if (!verifier.admissible) {
        recordVerifierRejection({name, candidate, errors: verifier.errors, reason: "verifier-contract-failure", evidence: v});
        return {ok: false, candidate, errorClass: "s15-verifier-rejected", retryable: false, error: `selected-winner verifier rejected stored verdict: ${verifier.errors.join("; ")}`};
      }
      recordVerifierSupersession({name, candidate, evidence: {admissible: true, artifactHash: contentSha256, reviewContract: verifierReviewContractFor(name, candidate), evidenceHash: v?.contentHash || v?.rawResponseHash || null}});
    }
    return { ok: true, candidate, selection: { ...v.selection, pick: candidate.id }, weighted: v.weighted, passesFloor: v.passesFloor, passesTolerance: v.passesTolerance ?? scoreCandidate(v.selection?.scorecard, candidate.mediaType).passesTolerance, costUsd: 0, cacheHit: transportContextRecovery ? "ledger-transport-context" : (promptRecovery ? "ledger-prompt-recovery" : "ledger") };
  }

  // Provider-free reconstruction is a typed ledger migration, not a cache miss fallback. Return
  // before temporal/image adapter selection when no admissible exact ledger row exists; otherwise
  // an action-required video miss could open Live/Flash despite the reconciliation's zero-egress
  // contract.
  if (options.ledgerOnly) return { ok: false, candidate, errorClass: "ledger-miss", retryable: false, error: `no current ledger verdict for ${candidate.id}` };

  // Materialization-follow-up is sealed by the marker-selected summary, not by the mutable global
  // S15 filename. Re-read and rehash those exact bytes immediately before any fixture/provider
  // reviewer can run so a summary changed after workflow-token admission cannot be consumed.
  if (MATERIALIZATION_FOLLOWUP_ONLY) {
    const dispatch = readMaterializationFollowupDispatch();
    if (!dispatch.ok) return {ok: false, candidate, fallback: true, retryable: false, errorClass: "s15-review-scope-invalid", error: `materialization follow-up dispatch seal changed before review: ${dispatch.reason}`};
  }

  // Exact Build-1 qualification has a deliberately local S15 evidence producer. It is not a
  // transmission authority and never opens a model/provider: activation requires the complete
  // seeded campaign identity, current fixture source bytes, and current S14 review-artifact hash.
  // The resulting JSON still enters the ordinary normalizer/ledger/solver/verifier below. A real
  // episode, an unseeded EP9xx, or a leaked library candidate cannot take this branch.
  let qualificationFixtureAttempt = null;
  if (QUALIFICATION_FIXTURE_REVIEW_CONTEXT) {
    try {
      qualificationFixtureAttempt = build1QualificationFixtureReview({
        root: ROOT,
        env: process.env,
        episode: EP,
        sheetEpisode: sheet.episode,
        record,
        candidate,
        resolvedArtifact,
        contentSha256,
      });
    } catch (error) {
      return {ok: false, candidate, fallback: false, retryable: false, errorClass: "qualification-fixture-review-invalid", error: error.message};
    }
    if (qualificationFixtureAttempt && qualificationFixtureAttempt.ok === false) {
      return {candidate, fallback: false, ...qualificationFixtureAttempt};
    }
    if (qualificationFixtureAttempt?.ok) reviewMetrics.qualificationFixtureReviews += 1;
  }

  let temporalPacket = null;
  let temporalReview = null;
  let temporalAuthoredBy = null;
  if (!qualificationFixtureAttempt && temporalReviewRequired({isVideo, actionRequired: exactReviewScope ? exactActionRequired : actionRequiredFor(record)})) {
    // Action-required video has a distinct temporal contract. Live is the first qualified lane;
    // the exact Flash-Lite frame-verdict fallback is allowed only for a typed Live absence/transport
    // defer. Neither lane may be replaced by a single-frame/ordinary Qwen verdict.
    const temporalRoute = s15MediaRouteExpectation({nativeMedia: true, freeFirstOnly: true});
    if (EP && !temporalRoute) {
      return {
        ok: false,
        candidate,
        fallback: true,
        retryable: false,
        errorClass: "resolved-provider-mismatch",
        error: "exact S15 temporal route is unavailable or contract-circuited; refusing Flash-Lite/Live replay",
      };
    }
    const liveLane = geminiLiveLaneState(ROOT, {episode: EP, purpose: "candidate-review"});
    temporalPacket = buildTemporalFramePacket({videoPath: resolvedArtifact});
    if (!temporalPacket.ok) {
      return {ok: false, candidate, fallback: true, retryable: true, errorClass: temporalPacket.errorClass, error: temporalPacket.error};
    }
    const temporalInput = {
      root: ROOT,
      episode: EP,
      purpose: "candidate-review",
      frames: temporalPacket.frames,
      semanticRequirement: `Beat context: ${record.intendedUse || record.narrativeContext || "(no context recorded)"}\nMust show: ${(record.mustShow || []).join("; ") || "the declared subject"}\nThe narration requires this visible action: ${record.actionRequirement?.description || "the typed action requirement"}`,
      systemText: "Judge the declared subject and required action across the ordered frames.",
    };
    // Live is a separate direct adapter.  If the exact read-only plan selected direct Flash-Lite,
    // never let a stale/independently qualified Live lane dispatch first.  An OmniRoute Live plan
    // is also held closed here until a native OmniRoute temporal adapter can carry its identity;
    // silently using the direct Live socket would be a resolved-provider mismatch.
    const liveMatchesPlan = temporalRouteAllowsLive(temporalRoute);
    if (liveLane.qualified && liveMatchesPlan) {
      temporalReview = normalizeTemporalReviewResult(
        await runGeminiLiveTemporalReview({...temporalInput, systemText: `${temporalInput.systemText} Return only the required typed tool call.`, routeProvenance: {
          ...temporalRoute,
          candidateId: candidate.id,
          artifactHash: sealedArtifactHash,
          payloadArtifactHash: contentSha256,
          dispatchSeal: exactDispatchSeal,
          verifierExclusions: selectionDoc.verifierExclusions,
          reviewAdmissibilityContractSha256: reviewUnitIdentity.reviewAdmissibilityContractSha256,
          reviewExecutionContractSha256: reviewUnitIdentity.reviewExecutionContractSha256,
          selectionProjectionSha256: reviewUnitIdentity.selectionProjectionSha256,
          reviewUnits: exactDispatchUnit ? [exactDispatchUnit] : [],
        }}),
        {contract: GEMINI_LIVE_TEMPORAL_CONTRACT, model: GEMINI_LIVE_MODEL},
      );
      if (temporalReview?.authoredBy?.model) reviewerModels.add(`${temporalReview.authoredBy.provider}/${temporalReview.authoredBy.model}`);
    }
    // Flash-Lite is a separate, exact frame-verdict contract. It may cover a missing/unqualified
    // Live lane or a typed Live transport defer, but never a Live semantic/schema rejection.
    const liveTransportDeferred = temporalReview?.fallback === true && temporalReview?.retryable !== false;
    if (temporalFlashFallbackRequired({liveMatchesPlan, liveQualified: liveLane.qualified, liveTransportDeferred})) {
      const flashLane = geminiFlashTemporalLaneState(ROOT, {episode: EP, purpose: "candidate-review"});
      if (!flashLane.qualified) {
        const liveReason = temporalReview?.errorClass || liveLane.reason || "live-transport-deferred";
        return {
          ok: false,
          candidate,
          fallback: true,
          retryable: true,
          errorClass: temporalReview?.errorClass || flashLane.reason || liveReason || "temporal-review-unavailable",
          error: `action-required video has no qualified temporal lane (Live: ${liveReason}; Flash-Lite: ${flashLane.reason || "unavailable"})`,
          nextEligibleAt: temporalReview?.nextEligibleAt || null,
          provider: temporalReview?.provider || null,
          model: temporalReview?.model || null,
        };
      }
      if (temporalRoute && temporalRoute.requestedProvider !== "gemini") {
        return {ok: false, candidate, fallback: true, retryable: false, errorClass: "resolved-provider-mismatch", error: `exact temporal route ${temporalRoute.requestedProvider}/${temporalRoute.requestedModel} has no faithful native adapter`};
      }
      const fallbackReason = liveLane.reason === "temporal-contract-circuited"
        ? "live-contract-circuit"
        : liveTransportDeferred
          ? "live-transport-defer"
          : !liveMatchesPlan
            ? "live-route-not-selected"
            : (liveLane.reason || "live-unavailable");
      temporalReview = normalizeTemporalReviewResult(
        await runGeminiFlashTemporalReview({...temporalInput, routeProvenance: {
          ...temporalRoute,
          fallbackReason,
          candidateId: candidate.id,
          artifactHash: sealedArtifactHash,
          payloadArtifactHash: contentSha256,
          dispatchSeal: exactDispatchSeal,
          verifierExclusions: selectionDoc.verifierExclusions,
          reviewAdmissibilityContractSha256: reviewUnitIdentity.reviewAdmissibilityContractSha256,
          reviewExecutionContractSha256: reviewUnitIdentity.reviewExecutionContractSha256,
          selectionProjectionSha256: reviewUnitIdentity.selectionProjectionSha256,
          reviewUnits: exactDispatchUnit ? [exactDispatchUnit] : [],
        }}),
        {contract: GEMINI_FLASH_TEMPORAL_CONTRACT},
      );
      if (temporalReview?.authoredBy?.model) reviewerModels.add(`${temporalReview.authoredBy.provider}/${temporalReview.authoredBy.model}`);
    }
    // A qualified temporal lane can complete transport/schema successfully and still reject the
    // candidate deterministically (for example, no contiguous action window). That is a review
    // finding, not a provider defer: retrying it as if quota/transport failed only burns the same
    // bounded frontier again. Preserve the reducer's typed reason and counts for S15 recovery.
    if (temporalReview?.fallback !== true && temporalReview?.reduced && temporalReview.reduced.ok === false) {
      const reduced = temporalReview.reduced;
      const reasonCode = String(reduced.reasonCode || "TEMPORAL_REVIEW_REJECTED");
      const errorClass = reasonCode === "NO_VALID_ACTION_WINDOW" ? "action-window-missing" : "temporal-verdict-rejected";
      return {
        ok: false,
        candidate,
        fallback: false,
        retryable: false,
        errorClass,
        error: `qualified temporal review rejected candidate (${reasonCode}; semanticFrames=${Number(reduced.semanticCount || 0)}, actionFrames=${Number(reduced.actionCount || 0)}, positiveFrames=${Number(reduced.positiveCount || 0)})`,
        nextEligibleAt: null,
        provider: temporalReview.provider || null,
        model: temporalReview.model || null,
      };
    }
    if (temporalReview.fallback || !temporalReview.reduced?.ok) {
      return {
        ok: false,
        candidate,
        fallback: true,
        retryable: temporalReview.retryable !== false,
        errorClass: temporalReview.errorClass || temporalReview.reduced?.reasonCode || "temporal-review-rejected",
        error: temporalReview.error || "Gemini Live did not produce a valid action window",
        nextEligibleAt: temporalReview.nextEligibleAt || null,
        provider: temporalReview.provider || null,
        model: temporalReview.model || null,
      };
    }
    temporalAuthoredBy = temporalReview.authoredBy || temporalReview.routeProvenance || null;
    const temporalBinding = temporalAuthoritativeProvenanceValid(temporalAuthoredBy, {
      candidateId: candidate.id,
      artifactHash: sealedArtifactHash,
      requireActual: true,
      requireEvidenceIdentity: true,
    });
    if (!temporalBinding.ok) {
      return {
        ok: false,
        candidate,
        fallback: true,
        retryable: false,
        errorClass: "resolved-provider-mismatch",
        error: `temporal adjudication provenance is inadmissible: ${temporalBinding.reason}`,
      };
    }
  }
  const b64 = temporalPacket
    ? null
    : fs.readFileSync(resolvedArtifact).toString("base64");
  // Malformed reviewer output is a transport-class failure, not a verdict -- bounded retry with the
  // schema error named back to the model, then an explicit MODEL_OUTPUT_SCHEMA_INVALID. See
  // lib/review_schema.mjs; nothing is coerced into shape.
  const responseJsonSchema = buildReviewResponseJsonSchema({requirements: record, candidate});
  const temporalPrompt = temporalReview
    ? `${prompt}\n\nThe ordered frames were independently adjudicated by the qualified temporal contract ${temporalReview.contract || GEMINI_LIVE_TEMPORAL_CONTRACT}. Use the frames for the remaining semantic/tone/audience/editability/quality fields. Preserve the temporal action result exactly: actionVisibleFrom=${temporalReview.reduced.actionVisibleFrom}, actionVisibleUntil=${temporalReview.reduced.actionVisibleUntil}.`
    : prompt;
  const reviewMedia = temporalPacket
    ? temporalPacket.frames.map(frame => ({mimeType: frame.mimeType, base64: frame.base64}))
    : [{mimeType, base64: b64}];
  const attempted = precomputed || qualificationFixtureAttempt || await parseVerdictWithRetry(async (retryNote) => {
    const cachePolicy = exactReviewScope
      ? {disableCache: candidate.mediaType === "video" && exactActionRequired}
      : {disableCache: candidate.mediaType === "video" && actionRequiredFor(record)};
    const result = attachTransmissionAuthority(await runMediaReviewTask({ userText: temporalPrompt + retryNote, media: reviewMedia, jsonMode: true, responseJsonSchema, episode: EP, ...cachePolicy, freeFirstOnly: Boolean(temporalPacket), capabilityOverride: temporalPacket ? "image-semantic" : null, routeProvenance: temporalPacket ? {
      requestedCapability: "image-semantic",
      inferenceRole: TEMPORAL_SCORECARD_COMPANION_ROLE,
      parentTemporalProvenance: temporalAuthoredBy,
      candidateId: candidate.id,
      artifactHash: sealedArtifactHash,
      payloadArtifactHash: contentSha256,
      reviewContractSha256,
      reviewAdmissibilityContractSha256: reviewUnitIdentity.reviewAdmissibilityContractSha256,
      reviewExecutionContractSha256: reviewUnitIdentity.reviewExecutionContractSha256,
      selectionProjectionSha256: reviewUnitIdentity.selectionProjectionSha256,
      dispatchSeal: exactDispatchSeal,
      verifierExclusions: selectionDoc.verifierExclusions,
      reviewUnits: exactDispatchUnit ? [exactDispatchUnit] : [],
    } : {
      candidateId: candidate.id,
      artifactHash: contentSha256,
      reviewContractSha256,
      reviewAdmissibilityContractSha256: reviewUnitIdentity.reviewAdmissibilityContractSha256,
      reviewExecutionContractSha256: reviewUnitIdentity.reviewExecutionContractSha256,
      selectionProjectionSha256: reviewUnitIdentity.selectionProjectionSha256,
      dispatchSeal: exactDispatchSeal,
      verifierExclusions: selectionDoc.verifierExclusions,
      reviewUnits: exactDispatchUnit ? [exactDispatchUnit] : [],
    } }));
    if (result.authoredBy?.model) reviewerModels.add(`${result.authoredBy.provider}/${result.authoredBy.model}`);
    return result;
  });
  if (attempted.fallback) return {
    ok: false,
    candidate,
    fallback: attempted.fallback,
    errorClass: attempted.errorClass,
    retryable: attempted.retryable,
    // Preserve the adapter's typed reason through beat aggregation.  Without this field a
    // scope/route/quota failure became an opaque provider-deferred row, making a bounded repair
    // impossible to diagnose and inviting an unnecessary replay.
    error: attempted.lastResult?.error || attempted.lastResult?.reason || attempted.fallback,
  };
  const gatewayLane = attempted.result?.reviewLane || attempted.lastResult?.reviewLane || null;
  const markGatewayAdmissibility = (value, admissible, reason) => {
    if (gatewayLane) {
      recordReviewGatewayAdmissibility(ROOT, gatewayLane, {admissible, reason});
      if (admissible) reviewMetrics.gatewaySchemaAdmitted += 1;
      else reviewMetrics.gatewaySchemaRejected += 1;
    }
    return value;
  };
  if (!attempted.ok) return markGatewayAdmissibility({ ok: false, candidate, errorClass: attempted.errorClass, retryable: attempted.retryable, error: attempted.error }, false, attempted.errorClass || "MODEL_OUTPUT_SCHEMA_INVALID");
  const parsed = attempted.parsed;
  // The reply that actually parsed -- cost, cache state, and authorship below must describe the
  // attempt whose verdict is being used, not an earlier malformed one.
  const result = attempted.result;
  if (result?.authoredBy?.model) reviewerModels.add(`${result.authoredBy.provider}/${result.authoredBy.model}`);

  // FORCE VERBATIM requirement/exclusion TEXT (2026-07-31): the prompt already shows the model the
  // exact mustShow/mustAvoid strings via JSON.stringify(r) as a template hint, but the model's actual
  // free-form JSON response can still paraphrase them (confirmed live: plan said "Oroweat Whole
  // Wheat", model wrote "Oroweat White Wheat" in mustShowEvidence[0].requirement -- review.mjs's exact
  // string match against requirements.mustShow then failed even though the observational evidence
  // text itself was fine). Re-zip the model's evidence strings back onto the real mustShow/mustAvoid
  // array by position instead of trusting the model's own copy of the label -- the model only ever
  // needs to supply genuinely-observed `evidence`/`verifiedAbsent` values, never the label text.
  const mustShowList = Array.isArray(record.mustShow) ? record.mustShow : [];
  const mustAvoidList = Array.isArray(record.mustAvoid) ? record.mustAvoid : [];
  const rawShowEvidence = Array.isArray(parsed.mustShowEvidence) ? parsed.mustShowEvidence : [];
  const rawAvoidEvidence = Array.isArray(parsed.mustAvoidEvidence) ? parsed.mustAvoidEvidence : [];
  const selection = {
    pick: candidate.id,
    sourceWorkId: exactDispatchUnit ? String(exactDispatchUnit.sourceWorkId || "") : String(candidate?.sourceWorkId || ""),
    reviewAdmissibilityContractSha256: reviewUnitIdentity.reviewAdmissibilityContractSha256,
    reviewExecutionContractSha256: reviewUnitIdentity.reviewExecutionContractSha256,
    selectionProjectionSha256: reviewUnitIdentity.selectionProjectionSha256,
    scorecard: parsed.scorecard,
    // Some models occasionally nest the explanation only inside scorecard.reason and omit the
    // top-level field the prompt asked for -- fall back to it rather than writing an empty reason
    // that review.mjs's floor then refuses (confirmed live: gemma-4-31b-it did this for a real,
    // substantive verdict that was otherwise complete).
    reason: parsed.reason || parsed.scorecard?.reason,
    verifiedContent: parsed.verifiedContent,
    mustShowEvidence: mustShowList.map((requirement, i) => ({ requirement, evidence: rawShowEvidence[i]?.evidence })),
    mustAvoidEvidence: mustAvoidList.map((exclusion, i) => ({ exclusion, verifiedAbsent: rawAvoidEvidence[i]?.verifiedAbsent, evidence: rawAvoidEvidence[i]?.evidence })),
    // Recompute from rawRights rather than trusting candidate.license -- candidates.json is a cache
    // written at fetch time, so a normalizeLicense fix (lib/review.mjs) doesn't retroactively correct
    // already-cached candidate records; recomputing here means a fixed classifier self-heals every
    // review immediately instead of waiting on every affected item to be re-fetched.
    rightsVerdict: normalizeLicense(candidate.rawRights) === "review-required" ? candidate.license : normalizeLicense(candidate.rawRights),
    rightsEvidence: `${candidate.rawRights || candidate.license || "unknown"} recorded on the source candidate record (${candidate.provider}:${candidate.providerId})`,
    // For action-required video the Live/Flash temporal adjudicator owns the authoritative
    // action contract. The ordinary image pass is retained as a typed scorecard companion so its
    // useful semantic fields remain auditable, but it must never masquerade as the temporal author.
    authoredBy: result.authoredBy,
    authoritativeAuthoredBy: temporalAuthoredBy || result.authoredBy,
    temporalAuthoredBy: temporalAuthoredBy || null,
    scorecardAuthoredBy: temporalAuthoredBy ? result.authoredBy : null,
  };
  // relevanceOverride REQUIRED FOR relevanceWarning CANDIDATES (2026-07-31): fetch_history_media.mjs's
  // applySelections() hard-refuses any selected candidate that was flagged relevanceWarning (weak
  // query-term-coverage match) unless selection.relevanceOverride is a 40+ char justification --
  // confirmed live: llm_review_media.mjs never populated this field, so 32/180 winners this session
  // passed history:review cleanly (that gate doesn't check it) and only failed later at history:apply,
  // wasting the whole review pass. Surface it as an honest per-candidate failure here instead, at
  // review time, so a bad pick never reaches selections.json to begin with.
  if (candidate.relevanceWarning) {
    const override = String(parsed.relevanceOverride || "").trim();
    if (override.length < 40) {
      return markGatewayAdmissibility({ ok: false, candidate, error: `candidate ${candidate.id} is a relevance-warning (weak query-match) result but the model did not supply a 40+ char relevanceOverride proving the exact requested subject is visible -- either the model should have scored this too low to win, or it must justify the override` }, false, "relevance-contract-invalid");
    }
    selection.relevanceOverride = override;
  }
  // CLAMP TO REAL DURATION (2026-07-31): the model is only asked to report a window in seconds --
  // nothing previously checked it against the candidate's actual materialized duration, so a
  // hallucinated window (confirmed live: actionVisibleUntil=128 on a candidate with duration well
  // under that) got written straight into selections.json and only surfaced as a failure later, in
  // verify_media_review.mjs, after the review call was already spent. Clamp into [0, duration] here
  // so a near-miss self-corrects instead of failing the gate outright; only reject outright when
  // clamping collapses the window to nothing (from >= until), which means the model's answer wasn't
  // usable at all, not just imprecise.
  if (isVideo) {
    let from = Number(parsed.actionVisibleFrom), until = Number(parsed.actionVisibleUntil);
    if (temporalReview?.reduced?.ok) {
      // The temporal contract owns the action window. The Gemma frame pass supplies the remaining
      // S15 scorecard, but its free-form interval cannot override the repository reducer.
      from = Number(temporalReview.reduced.actionVisibleFrom);
      until = Number(temporalReview.reduced.actionVisibleUntil);
    }
    const duration = Number(candidate.duration);
    if (Number.isFinite(duration) && duration > 0) {
      from = Math.max(0, Math.min(from, duration));
      until = Math.max(0, Math.min(until, duration));
    }
    // GATED ON THE BEAT'S TYPED INTENT, NOT ON THE FILE TYPE (2026-08-07). An unusable window is
    // only a failure when the beat's own narration asserts an action. For a contextual beat the
    // honest answer IS "there is no discrete action here", and refusing it forced the model to
    // fabricate an interval to get through -- the exact evidence-invention this gate exists to
    // prevent. The fixture proved the cost: 14 video beats refused for truthfully reporting 0/0.
    const usableWindow = Number.isFinite(from) && Number.isFinite(until) && until > from;
    const requiredSeconds = Number(record.timelineEndSec) - Number(record.timelineStartSec);

    if (!usableWindow && (exactReviewScope ? exactActionRequired : actionRequiredFor(record))) {
      return markGatewayAdmissibility({ ok: false, candidate, error: `model reported an unusable actionVisibleFrom/actionVisibleUntil window (from=${parsed.actionVisibleFrom}, until=${parsed.actionVisibleUntil}, duration=${candidate.duration}) for a beat whose narration asserts a visible action` }, false, "action-window-invalid");
    }

    if (!usableWindow) {
      // Record the absence rather than storing 0/0 as though it were an interval. The clip must
      // still fill the slot; that check simply moves from the window to the clip's own duration.
      const duration = Number(candidate.duration);
      if (Number.isFinite(requiredSeconds) && requiredSeconds > 0 && Number.isFinite(duration) && duration + 0.25 < requiredSeconds) {
        return markGatewayAdmissibility({ ok: false, candidate, error: `candidate duration (${duration}s) does not cover the ${requiredSeconds.toFixed(3)}s timeline allocation for "${name}" -- this candidate cannot fill the slot regardless of score` }, false, "duration-contract-invalid");
      }
      selection.actionVisibleFrom = null;
      selection.actionVisibleUntil = null;
      selection.hasCameraMotion = typeof parsed.hasCameraMotion === "boolean" ? parsed.hasCameraMotion : false;
    } else {
      // ALLOCATION-COVERAGE CHECK (2026-07-31): applySelections() hard-refuses a video selection
      // whose usable window is shorter than the beat's timeline allocation. Mirror it here so a
      // too-short pick fails honestly at review time instead of surviving to history:apply.
      const usableSeconds = until - from;
      if (Number.isFinite(requiredSeconds) && requiredSeconds > 0 && usableSeconds + 0.25 < requiredSeconds) {
        return markGatewayAdmissibility({ ok: false, candidate, error: `model's usable window (${usableSeconds.toFixed(3)}s) does not cover the full ${requiredSeconds.toFixed(3)}s timeline allocation for "${name}" -- this candidate cannot fill the slot regardless of score` }, false, "action-window-coverage-invalid");
      }
      selection.actionVisibleFrom = from; selection.actionVisibleUntil = until; selection.hasCameraMotion = parsed.hasCameraMotion;
    }
  }
  if (isAudio) { selection.auditioned = parsed.auditioned; selection.audibleFrom = parsed.audibleFrom; selection.audibleUntil = parsed.audibleUntil; }
  // faceCheckEvidence is real evidence already computed during --strips (fetch_history_media.mjs's
  // clip-window Haar-cascade face-check on the actual downloaded youtube clip, stored on the
  // candidate record) -- reuse it rather than asking Gemini to fabricate a second, weaker claim
  // about something it can't independently verify from a preview strip. transformativeUseNote is a
  // genuine editorial judgment call the reviewer must make from the beat context, so that one comes
  // from the model.
  if (candidate.provider === "youtube") { selection.transformativeUseNote = parsed.transformativeUseNote; selection.faceCheckEvidence = candidate.faceCheckEvidence; }

  if (VERIFIER_REPAIR_ONLY_ARG) {
    const verifier = assessS15StoredVerdict({
      verdict: {selection, weighted: scoreCandidate(parsed.scorecard, candidate.mediaType).weighted, passesFloor: scoreCandidate(parsed.scorecard, candidate.mediaType).passesFloor, passesTolerance: scoreCandidate(parsed.scorecard, candidate.mediaType).passesTolerance},
      candidate,
      item: record,
      artifactHash: contentSha256,
      selected: true,
      selectionOverride: selection,
      reviewedCount: (selectionDoc.candidateVerdicts?.[name] || []).length + 1,
    });
    if (!verifier.admissible) {
      recordVerifierRejection({name, candidate, errors: verifier.errors, reason: "verifier-contract-failure", evidence: {selection, rawResponse: result?.rawResponse, authoredBy: result?.authoredBy}});
      return markGatewayAdmissibility({ok: false, candidate, errorClass: "s15-verifier-rejected", retryable: false, error: `selected-winner verifier rejected fresh verdict: ${verifier.errors.join("; ")}`}, false, "s15-verifier-rejected");
    }
    recordVerifierSupersession({name, candidate, evidence: {admissible: true, artifactHash: contentSha256, reviewContract: verifierReviewContractFor(name, candidate), evidenceHash: result?.rawResponseHash || null}});
  }
  const { weighted, passesFloor, passesTolerance } = scoreCandidate(parsed.scorecard, candidate.mediaType);
  if (RESTORED_RESIDUAL_MODE) {
    validateS15RestoredResidualVerdict({
      execution: restoredResidualExecution,
      reviewVerdict: {id:candidate.id,contentHash:sealedArtifactHash,reviewContract:exactDispatchUnit.reviewContract,reviewAdmissibilityContractSha256:reviewUnitIdentity.reviewAdmissibilityContractSha256,reviewExecutionContractSha256:reviewUnitIdentity.reviewExecutionContractSha256,selectionProjectionSha256:reviewUnitIdentity.selectionProjectionSha256,selection},
      reviewSelection: selection,
    });
  }
  // Persist the verdict for reuse by a future beat with the SAME requirements against this SAME
  // candidate (intentSignature binds provider+id/content-hash to mediaType+mustShow+mustAvoid) --
  // never blocks or fails this review if the write itself has trouble.
  recordLedgerVerdict(ROOT, {
    provider: candidate.provider, providerId: candidate.providerId, contentSha256, reviewInputSha256, mediaType:candidate.mediaType,
    verdict: { selection, weighted, passesFloor, passesTolerance }, episodeId: EP || null,
    // Ledger reuse for temporal units must recover the authoritative temporal identity, while
    // retaining the companion scorecard identity for audit. Non-temporal rows keep their legacy
    // single authoredBy shape.
    authoredBy: temporalAuthoredBy
      ? {...temporalAuthoredBy, authoritativeAuthoredBy: temporalAuthoredBy, scorecardAuthoredBy: result.authoredBy || null}
      : result.authoredBy || null,
  });
  return markGatewayAdmissibility({ ok: true, candidate, selection, weighted, passesFloor, passesTolerance, reviewInputSha256, contentHash: contentSha256, costUsd: result.costUsd, cacheHit: result.cacheHit }, true, "ledger-admitted");
}

// BOUNDED COMPARATIVE IMAGE FUNNEL (2026-08-17). This is deliberately a thin transport
// optimization around reviewCandidate's existing normalizer: every returned row still passes the
// exact same typed-action, rights, score-floor, and ledger-write code below. It is disabled for any
// ledger hit (including a stale hit whose current normalizer may reject it), native video/audio,
// duplicate IDs, oversized payloads, or any batch parse/transport failure. The caller then uses the
// unchanged one-candidate path, so this helper can never weaken independent review evidence.
async function comparativeAttempts(name, record, candidates) {
  if (!Array.isArray(candidates) || candidates.length < 2 || candidates.length > comparativeMediaReviewLimits.maxCandidates) return null;
  const exactUnits = candidates.map(candidate => exactDispatchUnitFor(name, candidate));
  if (exactReviewScope && exactUnits.some(unit => !unit)) return null;
  const prepared = [];
  for (const candidate of candidates) {
    const exactUnit = exactDispatchUnitFor(name, candidate);
    const built = buildReview(record, candidate, {actionRequiredOverride: exactReviewScope ? exactUnit?.capability === "temporal-video-review" : null});
    if (built.error || !/^image\//i.test(String(built.mimeType || ""))) return null;
    const contentSha256 = sha256File(built.resolvedArtifact);
    const reviewInputSha256 = crypto.createHash("sha256").update(JSON.stringify({
      schemaVersion: 1, task: "media-review", contentSha256, mimeType: built.mimeType,
      prompt: built.prompt, reviewContractSha256: REVIEW_CONTRACT_SHA256,
    })).digest("hex");
    // A ledger hit is intentionally a conservative batch veto. Reproducing every cache validity
    // invariant here would create a second authority; reviewCandidate remains the sole cache judge.
    if (lookupLedgerVerdict(ROOT, { provider: candidate.provider, providerId: candidate.providerId, contentSha256, reviewInputSha256 })) return null;
    prepared.push({ candidate, built, base64: fs.readFileSync(built.resolvedArtifact).toString("base64") });
  }
  const batch = buildComparativeBatch(prepared.map(row => ({ candidate: row.candidate, mimeType: row.built.mimeType, base64: row.base64, prompt: row.built.prompt })));
  if (!batch) return null;
  reviewMetrics.comparativeBatches += 1;
  const attempted = await parseVerdictWithRetry(async (retryNote) => {
    const result = attachTransmissionAuthority(await runMediaReviewTask({ userText: batch.userText + retryNote, media: batch.media, jsonMode: true, episode: EP, routeProvenance: {reviewContractSha256: REVIEW_CONTRACT_SHA256, dispatchSeal: exactDispatchSeal, verifierExclusions: selectionDoc.verifierExclusions, reviewUnits: exactUnits} }));
    if (result.authoredBy?.model) reviewerModels.add(`${result.authoredBy.provider}/${result.authoredBy.model}`);
    return result;
  });
  if (!attempted.ok) return null;
  const parsed = parseComparativeResponse(attempted.parsed, batch.candidateIds);
  if (!parsed.ok) return null;
  const result = attempted.result;
  return new Map(parsed.verdicts.map((row, index) => [row.candidateId, {
    ok: true,
    parsed: row.verdict,
    // The provider charged one request, so attribute its cost once rather than multiplying it by
    // the number of candidate rows. All rows retain the same author identity for attestation.
    result: { ...result, costUsd: index === 0 ? result.costUsd : 0, cacheHit: result.cacheHit || "comparative" },
  }]));
}

// Review EVERY materialized shortlisted candidate for a beat and pick the best-scoring one that
// clears review.mjs's floor (or the best-scoring one overall, if none does -- an honest miss).
// rejected[] is now built from candidates this tool actually opened and scored, not fabricated.
async function scoreBeatInternal(name, onlyIds = null) {
  const resolved = reviewableCandidates(name, onlyIds);
  if (resolved.error) return { ok: false, name, error: resolved.error };
  const { record, candidates, skipped, ineligible, ineligibleReason } = resolved;

  // SKIP CLAIMED CANDIDATES BEFORE SPENDING A CALL (2026-07-30, user-directed: "if an item is
  // picked by another beat we shouldn't waste calls trying to resource"). Previously every
  // shortlisted candidate was reviewed regardless of claim status, and collisions were only
  // filtered out AFTER paying for the review call -- a real, avoidable waste of quota/time on a
  // candidate that could never actually be picked. Skip them up front; still record why so the
  // collision message stays informative if nothing usable is left.
  // NO LONGER A PRE-FILTER ON A GREEDY CLAIM (2026-08-07). Skipping candidates already claimed by an
  // earlier beat saved review calls, but it decided the edit by arrival order: whichever beat was
  // scored first took the asset, and a later beat that needed it was told to go find different media.
  // The global selector enforces the cap and the gap properly, so every candidate must be scored --
  // the selector cannot choose an option nobody judged. Cost is bounded by the shortlist size.
  // ACTIVATE THE INITIAL BUDGET, NOT THE WHOLE RESERVOIR (2026-08-08). `candidates` is the beat's
  // review RESERVOIR -- deliberately wide, because the global selector and the adaptive frontier both
  // need real alternatives to reach for. Scoring all of it before the solver has said anything is
  // what made the frontier unable to control spend: measured 170 judgements over 26 beats with zero
  // adaptive expansions, because everything the frontier could have expanded into was already bought.
  //
  // `onlyIds` is the adaptive frontier activating a specific pair, so it is honoured exactly. The
  // unactivated remainder stays UNREVIEWED_ELIGIBLE and is genuinely unjudged -- it is not rejected,
  // and (see activatedVerdicts) any historical ledger verdict it may have does not speak for it.
  //
  // Initial activation takes the reservoir's own ranking order, which is relevance-ranked by
  // candidate generation and preserved by the shortlister. Choosing by scheduling convenience instead
  // would optimise the wrong thing: the first pass is asking "what is the strongest fit for this
  // beat", and constraint relief is the adaptive round's job.
  const activationLimit = Array.isArray(onlyIds) ? candidates.length : INITIAL_REVIEW_BUDGET_PER_BEAT;
  const reviewable = candidates.slice(0, activationLimit);
  const deferred = candidates.slice(activationLimit);
  const preclaimed = [];
  const preclaimedCount = preclaimed.length;

  const results = [];
  let totalCostUsd = 0;
  // Comparative batching is attempted once per beat, before the bounded per-candidate loop. A
  // null result is not an error: it means the conservative single-candidate path should run.
  // Provider-free ledger hydration must not enter the comparative optimization: that helper
  // dispatches a real multimodal request before reviewCandidate can enforce ledgerOnly.
  // Exact S15 continuations are already sealed to concrete allocation/candidate/
  // contract/artifact units.  Comparative batching uses a different multi-candidate
  // response contract and, when allowed into this path, can spend transport quota on
  // output that cannot become hash-bound S15 evidence.  Keep it disabled for exact
  // recovery; the bounded single-candidate path below is the only admissible producer.
  const comparative = LEDGER_RECOVERY_ONLY || exactReviewScope || QUALIFICATION_FIXTURE_REVIEW_CONTEXT ? null : await comparativeAttempts(name, record, reviewable);
  for (const candidate of reviewable) {
    // CHECKPOINT-FIRST REPLAY (2026-08-17). A previous pass may already contain the complete
    // semantic judgement for this exact candidate. Reuse it before rebuilding prompts, hashing
    // payloads, or touching the provider ledger. The immutable candidate batch and review contract
    // were checked before this function ran; the artifact hash check below additionally proves that
    // the bytes previously judged are still the bytes on disk. Missing/legacy/incompatible rows
    // deliberately fall through to reviewCandidate(), which can still hit the SQLite ledger or
    // perform a fresh independent call. This is a speed path, never a relaxed evidence path.
    const stored = (selectionDoc.candidateVerdicts?.[name] || []).find((row) => row?.id === candidate.id);
    const artifactHash = String(candidate.reviewEvidence?.artifactSha256 || "");
    const storedSelection = stored?.selection && typeof stored.selection === "object" ? stored.selection : null;
    const checkpointPromptMatches = (() => {
      const authoredPrompt = storedSelection?.authoredBy?.promptSha256 || stored?.authoredBy?.promptSha256;
      if (!/^[a-f0-9]{64}$/i.test(String(authoredPrompt || ""))) return false;
      try {
        const checkpointUnit = exactDispatchUnitFor(name, candidate);
        const built = buildReview(record, candidate, {actionRequiredOverride: exactReviewScope ? checkpointUnit?.capability === "temporal-video-review" : null});
        return !built.error && crypto.createHash("sha256").update(built.prompt).digest("hex") === String(authoredPrompt).toLowerCase();
      } catch { return false; }
    })();
    const checkpointUnit = exactDispatchUnitFor(name, candidate);
    const priorSelected = selectionDoc.assignmentState?.provisionalSelections?.[name] || selectionDoc.items?.[name] || null;
    const storedWinner = Boolean(priorSelected?.pick && String(priorSelected.pick) === String(candidate.id));
    const storedAdmissibility = stored
      ? assessS15StoredVerdict({
          verdict: stored,
          candidate,
          item: record,
          artifactHash,
          selected: storedWinner,
          selectionOverride: storedWinner ? priorSelected : null,
          reviewedCount: Array.isArray(selectionDoc.candidateVerdicts?.[name]) ? selectionDoc.candidateVerdicts[name].length : 0,
        })
      : {admissible: false};
    const checkpointWindowValidBase = reviewWindowValid(record, candidate.mediaType, storedSelection || stored, candidate.duration);
    const checkpointWindowValid = exactReviewScope
      ? reviewWindowValidForCapability(record, candidate.mediaType, storedSelection || stored, candidate.duration, checkpointUnit?.capability === "temporal-video-review")
      : checkpointWindowValidBase;
    const checkpoint = !RESTORED_RESIDUAL_MODE && !LEDGER_RECONCILE_ONLY && stored && /^[a-f0-9]{64}$/i.test(artifactHash) && stored.contentHash === artifactHash &&
      Number.isFinite(Number(stored.weighted)) && stored.scorecard && typeof stored.scorecard === "object" &&
      typeof stored.passesFloor === "boolean" && typeof stored.passesTolerance === "boolean" &&
      checkpointPromptMatches &&
      checkpointWindowValid &&
      storedAdmissibility.admissible === true &&
      (storedSelection ? storedSelection.scorecard && typeof storedSelection.scorecard === "object" : true)
      ? {
          ok: true,
          candidate,
          selection: {
            ...(storedSelection || {
              scorecard: stored.scorecard,
              reason: stored.reason,
              actionVisibleFrom: stored.actionVisibleFrom ?? null,
              actionVisibleUntil: stored.actionVisibleUntil ?? null,
            }),
            pick: candidate.id,
          },
          weighted: Number(stored.weighted),
          passesFloor: stored.passesFloor,
          passesTolerance: stored.passesTolerance,
          costUsd: 0,
          cacheHit: "frontier-checkpoint",
        }
      : null;
    const result = checkpoint || await reviewCandidate(name, record, candidate, comparative?.get(candidate.id) || null, LEDGER_RECOVERY_ONLY ? {ledgerOnly: true, promptRecovery: true} : {});
    totalCostUsd += result.costUsd || 0;
    results.push(result);
  }
  const scored0 = results.filter((r) => r.ok);
  if (!scored0.length) {
    if (!reviewable.length && (preclaimedCount || skipped.length || ineligible.length)) {
      const claimedBy = candidates.map((c) => `${c.id} (claimed by ${(claimedCandidateIds.get(c.id) || []).map(ownerName).join("/") || "content-hash match"}, cap ${MAX_ASSET_REUSE}, min gap ${MIN_REUSE_GAP})`).join(", ");
      const skippedBy = skipped.map((c) => `${c.id} (${c.reviewSkipped || "missing hash-bound review evidence"})`).join(", ");
      const ineligibleBy = ineligible.map((c) => `${c.id} (${ineligibleReason.get(c.id)})`).join(", ");
      // needsResourcing:true -- same autonomy fix as the post-scoring collision path below: a
      // shortlist that's entirely pre-claimed, pre-skipped, or wrong-media-type before a single
      // candidate was even opened is just as real a sourcing gap as one that's claimed after scoring,
      // and must feed the same auto-widen.
      return { ok: false, name, needsResourcing: true, error: `every shortlisted candidate for "${name}" is either already at the ${MAX_ASSET_REUSE}-use reuse cap, too close (< ${MIN_REUSE_GAP} beats) to another use, was rejected at history:strips, or is deterministically ineligible for this beat${claimedBy ? ` -- claimed: ${claimedBy}` : ""}${skippedBy ? ` -- strips-rejected: ${skippedBy}` : ""}${ineligibleBy ? ` -- ineligible: ${ineligibleBy}` : ""}`, costUsd: totalCostUsd };
    }
    const first = results.find((r) => r?.errorClass || r?.error || r?.fallback) || results[0];
    const rateLimitBlocked = results.some(isRateLimitFailure);
    // A beat-level failure can lose the provider's nested error when every candidate was
    // rejected before summarizeBeat() runs. Preserve the aggregate transport fact so a
    // transport-only retry marker is not consumed merely because the reducer's short error says
    // "no candidate". A marker is consumed only by a usable semantic/fail-closed result; an
    // allocation whose entire attempted pool was transport/rate limited remains retryable.
    const transportResults = results.filter((result) => Boolean(transportClassFor(result) || result?.rateLimitBlocked === true));
    const transportFailure = results.length > 0 && transportResults.length === results.length;
    const transportClasses = new Set(transportResults.map((result) => transportClassFor(result)).filter(Boolean));
    const transportClass = transportClasses.has("rate-limit") && transportClasses.has("network-transport")
      ? "mixed-provider"
      : ([...transportClasses][0] || null);
    return { ok: false, name, errorClass: first?.errorClass, retryable: first?.retryable, error: first?.error, fallback: first?.fallback, rateLimitBlocked, transportFailure, transportClass, costUsd: totalCostUsd, results, candidateVerdicts: [] };
  }
  return summarizeBeat({ name, record, results, context: { candidates, preclaimed, skipped, ineligible, ineligibleReason, deferred }, costUsd: totalCostUsd });
}

// Diagnostic wrapper only: keep per-allocation timing and work counters separate from the
// review authority. This makes tail latency actionable without changing scheduling, scoring,
// or retry semantics. A failed allocation is recorded just like a successful one.
async function scoreBeat(name, onlyIds = null) {
  const startedAt = Date.now();
  const beforeTasks = reviewMetrics.logicalReviewTasks;
  const beforeDispatches = reviewMetrics.providerDispatches;
  const beforeLedgerHits = reviewMetrics.ledgerHits;
  let result;
  try {
    result = await scoreBeatInternal(name, onlyIds);
    return result;
  } finally {
    const gap = result?.error || result?.assignment?.status || "";
    // Exact verifier repairs are intentionally tiny and fail closed. Preserve the typed
    // adapter reason at the allocation boundary so a provider defer cannot be mistaken for a
    // semantic miss (or trigger an unnecessary replay). This is diagnostic-only: it does not
    // alter retry, frontier, or evidence semantics.
    if (VERIFIER_REPAIR_ONLY_ARG && result && !result.ok) {
      const reason = String(result.error || result.fallback || result.errorClass || "no reason recorded").replace(/\s+/g, " ").slice(0, 500);
      console.error(`llm_review_media: verifier-repair ${name}: ${reason}`);
    }
    reviewMetrics.allocations.push({
      name,
      wallMs: Date.now() - startedAt,
      logicalReviewTasks: reviewMetrics.logicalReviewTasks - beforeTasks,
      providerDispatches: reviewMetrics.providerDispatches - beforeDispatches,
      ledgerHits: reviewMetrics.ledgerHits - beforeLedgerHits,
      candidateCount: Array.isArray(result?.results) ? result.results.length : undefined,
      status: result?.ok ? "ok" : (result?.fallback ? "provider-deferred" : "failed"),
      gapClass: classifyGapReason(gap),
      recovery: Array.isArray(onlyIds) ? "targeted-frontier" : "initial-budget",
    });
  }
}

// TURN A SET OF SCORED ROWS INTO A BEAT VERDICT. Shared by the initial review pass and by every
// adaptive-frontier expansion round, on purpose: an expansion adds judgements to a beat that already
// has some, and if the merged set were summarized by a second copy of these rules, the tolerant-tier
// question ("did NOTHING in this beat's whole reviewed pool clear the strict bar") would be answered
// against a different pool than the one the record claims. One pool, one rule, one answer.
function summarizeBeat({ name, record, results, context, costUsd }) {
  const { candidates, preclaimed, skipped, ineligible, ineligibleReason } = context;
  const scored = results.filter((r) => r.ok);
  // VERDICTS ARE EVIDENCE, NOT A BY-PRODUCT OF WINNING (2026-08-07). Built here, before any of the
  // early returns below, because the beats that fail this function are exactly the beats a global
  // selector exists to rescue: a beat whose every candidate is at the reuse cap has REAL, genuinely
  // reviewed, semantically valid candidates -- it failed on scheduling, not on merit -- and dropping
  // its verdicts because no pick emerged is what made that failure look like a sourcing gap. Proven
  // live: item_2_detail_shot001_stock reviewed three candidates, passed them, and persisted nothing.
  const verdictsOf = (rows) => rows.map((r) => {
    const exactUnit = exactDispatchUnitFor(name, r.candidate);
    const selection = r.selection || {};
    const sourceWorkId = String(exactUnit?.sourceWorkId ?? selection.sourceWorkId ?? "");
    const reviewAdmissibilityContractSha256 = String(exactUnit?.reviewAdmissibilityContractSha256 || selection.reviewAdmissibilityContractSha256 || "").toLowerCase();
    const reviewExecutionContractSha256 = String(exactUnit?.reviewExecutionContractSha256 || selection.reviewExecutionContractSha256 || "").toLowerCase();
    const selectionProjectionSha256 = String(exactUnit?.selectionProjectionSha256 || selection.selectionProjectionSha256 || "").toLowerCase();
     return {
     id: r.candidate.id,
     allocationId: name,
     sourceWorkId,
    // PROVENANCE AND MEDIA IDENTITY ARE DIFFERENT THINGS. The id says where a candidate came from;
    // the hash says what it actually is. Two fixture ids in this very corpus share one set of bytes,
    // so a reuse cap counted by id let the same visual appear six times while reporting three.
    contentHash: r.candidate.reviewEvidence?.artifactSha256 || null,
    artifactHash: r.candidate.reviewEvidence?.artifactSha256 || null,
    reviewContract: verifierReviewContractFor(name, r.candidate),
    reviewAdmissibilityContractSha256,
    reviewExecutionContractSha256,
    selectionProjectionSha256,
     weighted: r.weighted,
     passesFloor: r.passesFloor,
     passesTolerance: r.passesTolerance,
     reviewInputSha256: r.reviewInputSha256 || null,
     scorecard: r.selection.scorecard,
    reason: r.selection.reason,
    actionVisibleFrom: r.selection.actionVisibleFrom ?? null,
    actionVisibleUntil: r.selection.actionVisibleUntil ?? null,
    // Keep the complete validated selection payload in the resumable frontier. This lets a
    // future identical run replay audio/video-specific evidence (audition/window/transformative
    // notes) without reconstructing a partial selection from scorecard-only fields.
    selection,
  };
  });
  const candidateVerdicts = verdictsOf(scored);

  const passing = scored.filter((r) => r.passesFloor);
  // TOLERANT TIER (2026-07-30): only reached when NOTHING in this beat's whole reviewed pool clears
  // the strict floor -- pick from the genuinely-on-topic-but-not-strongest tier instead of falling
  // straight to "best of everything, however bad" (which is what used to happen, and why an episode's
  // whole shortlist could fail verify_media_review.mjs even when a real, honest, on-topic candidate
  // was sitting right there scored 6-7/10).
  const tolerating = scored.filter((r) => !r.passesFloor && r.passesTolerance);
  // NO SILENT "BEST OF EVERYTHING, HOWEVER BAD" (2026-07-30, user-directed autonomy fix): when
  // NEITHER the strict floor NOR the tolerant band has a single passing candidate, this used to
  // fall through to picking the highest-scoring candidate regardless -- which is how genuinely
  // awful picks (16.9/100, 28.1/100 scores seen live) ended up written to selections.json and then
  // failed verify_media_review.mjs anyway, just later and more confusingly. Surface this as an
  // honest sourcing gap instead of a doomed pick -- the caller (reviewAll) uses needsResourcing to
  // trigger an automatic broadened re-query rather than requiring a human to notice the failure.
  if (!passing.length && !tolerating.length) {
    const best = scored.reduce((b, r) => (r.weighted > b.weighted ? r : b), scored[0]);
    // Carries its scored rows even though it failed: a later expansion round can add ONE more
    // judgement to this beat and turn it into a pass, and re-reviewing the ones already judged to
    // get there would be paying twice for the same verdicts.
    return { ok: false, name, needsResourcing: true, error: `no candidate for "${name}" cleared even the tolerant floor (best: ${best.candidate.id} at ${best.weighted.toFixed(1)}/100) -- this beat's shortlist needs a broader/different query, not a pick from this pool`, costUsd, candidateVerdicts, record, results, context: { candidates, preclaimed, skipped, ineligible, ineligibleReason, usingTolerantTier: false } };
  }
  // SCORING STOPS HERE. Which candidate wins is a whole-video question -- see lib/selection_graph.mjs.
  // This function's job is to judge candidates and hand over the evidence, nothing more.
  return {
    ok: true, name, record, results, scored, candidateVerdicts,
    context: { candidates, preclaimed, skipped, ineligible, ineligibleReason, usingTolerantTier: !passing.length && tolerating.length > 0 },
    costUsd, cacheHit: results.every((r) => r.cacheHit),
  };
}

// ASSEMBLE THE SELECTION DOCUMENT for a candidate the global selector chose. Deliberately separate
// from scoring: this invents no judgement and re-opens no media, it only turns an already-scored
// candidate plus its already-known losers into the evidence-carrying record review.mjs requires.
function assembleSelection(beat, winnerId, reviewTier) {
  const { name, scored, results, context } = beat;
  const { candidates, preclaimed, skipped, ineligible, ineligibleReason } = context;
  const winner = scored.find((r) => r.candidate.id === winnerId);
  if (!winner) throw new Error(`assembleSelection: "${winnerId}" was never scored for "${name}" -- the selector may only choose from reviewed candidates`);
  // The reuse cap and the minimum gap are enforced by the selector, over the whole video, before
  // this runs. The collision bookkeeping that used to live here decided the edit by scoring order
  // and is gone: it is what reported a schedulable beat as needing a genuinely distinct source.
  // THE TIER IS THE SELECTED CANDIDATE'S OWN, passed in by the selector. Deriving it from the beat
  // pool was wrong: a tolerant candidate can win globally while a strict one exists in the same pool,
  // and the pool-derived flag then read "strict", producing a record that misstated its own evidence.
  if (reviewTier === undefined) throw new Error(`assembleSelection: no review tier supplied for "${name}" -- the tier must come from the selected candidate, never be re-inferred here`);
  if (reviewTier === "tolerant") {
    winner.selection.reviewTier = "tolerant";
    winner.selection.honestMissNote = `No candidate among the ${scored.length} reviewed for "${name}" cleared the strict 75/8 floor; picked the best genuinely on-topic candidate (weighted ${winner.weighted.toFixed(1)}/100, semantic ${winner.selection.scorecard?.semantic ?? "?"}/10) instead of failing the beat outright.`;
  }
  // RIGHTS ARE DERIVED FROM PROVENANCE, NEVER REPLAYED FROM A CACHED JUDGEMENT (2026-08-08).
  //
  // The review ledger caches the whole selection payload, rightsVerdict included, keyed on content
  // plus intent. That made a rights classification permanent at the moment it was first recorded:
  // 19 ledger entries still carried "synthetic-fixture-no-rights" from when this corpus held
  // synthetic placeholders, and replayed it onto real Pexels media -- which history:review then
  // correctly refused, twice, for two runs running.
  //
  // A reviewer judges what the media SHOWS. What the media is LICENSED as is a deterministic
  // function of the candidate record, so it is recomputed here on every assembly, cache hit or not.
  // Caching a derived rights classification is the same error as caching a derived relevance score:
  // the fix outlives the cache only if the consumer re-derives it.
  const rights = normalizeLicense(winner.candidate.rawRights);
  winner.selection.rightsVerdict = rights === "review-required" ? winner.candidate.license : rights;
  winner.selection.rightsEvidence = `${winner.candidate.rawRights || winner.candidate.license || "unknown"} recorded on the source candidate record (${winner.candidate.provider}:${winner.candidate.providerId})`;

  const losers = scored.filter((r) => r !== winner);
  const scoredRejections = losers.map((r) => {
    const dims = Object.entries(r.selection.scorecard || {});
    const failedDimension = dims.length ? dims.reduce((worst, [k, v]) => (v < worst[1] ? [k, v] : worst), dims[0])[0] : "semantic";
    return { id: r.candidate.id, failedDimension, note: `weighted ${r.weighted.toFixed(1)}/100 vs winner ${winner.weighted.toFixed(1)}/100: ${(r.selection.reason || "").slice(0, 160)}` };
  });
  // COLLISION-BASED REJECTED EVIDENCE (2026-07-31): review.mjs's floor requires >=3 comparative
  // rejected[] entries (capped at 3) against record.candidates -- the FULL provider pool, not just
  // this beat's shortlist. When a shortlist is youtube-heavy and most of its top candidates are
  // already claimed by other beats (collides()==true, filtered out of `reviewable` BEFORE spending an
  // LLM call -- the 2026-07-30 cost fix above), `scored` alone can fall below 3, even though the beat
  // genuinely had that many real candidates and genuinely rejected them, just for a collision reason
  // instead of a quality one. Fold those in as real (not fabricated) rejected[] evidence: the
  // claimedCandidateIds/claimedContentShas facts already computed by collides() are true regardless of
  // whether an LLM call is spent confirming them, so this costs nothing extra and never invents a
  // reason. Preclaimed entries are additive only when the scored losers alone don't already meet the
  // floor -- never inflate past what's true.
  const preclaimedRejections = preclaimed.map((c) => ({
    id: c.id,
    failedDimension: "reuseCollision",
    note: `already claimed by ${(claimedCandidateIds.get(c.id) || (c.reviewEvidence?.artifactSha256 ? claimedContentShas.get(c.reviewEvidence.artifactSha256) : null) || []).map(ownerName).join("/") || "another beat via content-hash match"} (cap ${MAX_ASSET_REUSE}, min gap ${MIN_REUSE_GAP} beats) -- not opened/scored for this beat since it could never be picked.`,
  }));
  // SKIPPED-AT-STRIPS REJECTED EVIDENCE (2026-07-31): same class of fix as preclaimedRejections above
  // -- a shortlisted candidate that history:strips already rejected for a real, recorded reason
  // (record.reviewSkipped) never got materialized and so never reached `candidates`/`reviewable`
  // above, but the rejection reason is real and already on disk, not fabricated. Fold it in the same
  // way so a youtube-heavy shortlist whose top picks mostly failed the presenter-face check still
  // gets genuine >=3 comparative rejected[] evidence instead of silently losing that candidate with
  // no trace.
  const skippedRejections = skipped.map((c) => ({
    id: c.id,
    failedDimension: "sourcingRejected",
    note: `rejected at history:strips, never materialized for review: ${c.reviewSkipped}`,
  }));
  // MISMATCHED-MEDIA-TYPE REJECTED EVIDENCE (2026-07-31): same class -- a materialized candidate of
  // the wrong mediaType was never eligible to be scored (fetch_history_media.mjs's applySelections
  // hard-refuses it), so it's excluded from `candidates` above; the mismatch itself is real, known
  // fact, not fabricated.
  const ineligibleRejections = ineligible.map((c) => ({
    id: c.id,
    failedDimension: "deterministicallyIneligible",
    note: `not opened or scored -- it could never be applied to this beat: ${ineligibleReason?.get(c.id) || "deterministically ineligible"}.`,
  }));
  // FAILED-REVIEW-ATTEMPT REJECTED EVIDENCE (2026-07-31): same class of fix as preclaimed/skipped/
  // ineligible above -- a candidate that WAS opened and sent for review but came back ok:false (JSON
  // parse failure, missing relevanceOverride, video window shorter than the beat's allocation, or a
  // quota/rate-limit fallback) was previously just dropped from `results` with no trace: it isn't in
  // `scored` (so scoredRejections misses it) and it was never preclaimed/skipped/ineligible (so those
  // folds miss it too). Confirmed live: item02_shot014_stock/safe01_shot003_stock/outro_shot008_stock
  // each had 3 real, materialized, un-collided candidates whose review calls genuinely ran and failed
  // (429 rate-limit fallbacks during a heavy retry pass), leaving only 2 scoredRejections -- one short
  // of review.mjs's 3-minimum floor -- even though the beat had a real, evaluated pool of 6. The
  // failure reason is real (r.error/r.fallback), never fabricated, so fold it in the same way.
  const failedReviewRejections = results
    .filter((r) => !r.ok)
    .map((r) => ({
      id: r.candidate.id,
      failedDimension: "reviewAttemptFailed",
      note: `review attempt did not produce a usable verdict, so this candidate was not scored: ${r.error || r.fallback || "unknown failure"}`,
    }));
  // SHORTLIST EXCLUSIONS, LABELLED AS SUCH (2026-08-07). A three-candidate shortlist leaves only two
  // reviewed losers, one short of the comparative-evidence floor, which counts against the FULL
  // candidate batch rather than the shortlist. These candidates were genuinely rejected -- by the
  // deterministic shortlister, on recorded relevance -- so the evidence is real. It is labelled with
  // the stage that actually rejected it and is never dressed up as a reviewer verdict: the floor is
  // there to prove a real comparison happened, and satisfying it with invented review would defeat
  // the very thing it protects.
  const consideredIds = new Set([...candidates, ...preclaimed, ...skipped, ...ineligible].map((c) => c.id));
  const shortlistRejections = (beat.record?.candidates || [])
    .filter((c) => c.id !== winner.candidate.id && !consideredIds.has(c.id))
    .map((c) => ({
      id: c.id,
      failedDimension: "notShortlisted",
      rejectionStage: "shortlist",
      note: `not shortlisted for this beat: relevance ${c.relevanceScore ?? 0} ranked below the candidates carried forward, so it was excluded deterministically before review and never judged by a reviewer.`,
    }));
  winner.selection.rejected = dedupeRejectedEvidence([
    ...scoredRejections,
    ...preclaimedRejections,
    ...skippedRejections,
    ...ineligibleRejections,
    ...failedReviewRejections,
    ...shortlistRejections,
  ]);

  return { ok: true, name, pickId: winner.candidate.id, selection: winner.selection };
}

const flush = () => {
  selectionDoc.schemaVersion = 2;
  selectionDoc.batchHash = sheet.batchHash;
  selectionDoc.reviewerRole = "independent-media-critic";
  selectionDoc.reviewerRunId = REVIEWER_RUN_ID;
  selectionDoc.candidateProducerRunId = PRODUCER_RUN_ID;
  selectionDoc.reviewContractSha256 = REVIEW_CONTRACT_SHA256;
  selectionDoc.verifierExclusions = normalizeS15VerifierExclusionState(selectionDoc.verifierExclusions, {episode: EP, batchHash: sheet.batchHash});
  // Sorted so the file is stable across runs that hit the same models in a different order.
  selectionDoc.reviewerModels = [...reviewerModels].sort();
  // Windows can briefly hold either the just-written temp file or the destination open while
  // Defender/indexers inspect it.  A process-only temp name also collided with a prior flush in
  // this same --all run, which made the next atomic rename fail with EPERM.  Keep every flush
  // independently named and retry only the bounded, known-transient rename errors; never fall
  // back to a direct/truncated write.
  const temp = `${SELECTIONS}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(SELECTIONS), { recursive: true });
  fs.writeFileSync(temp, `${JSON.stringify(selectionDoc, null, 2)}\n`);
  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try { fs.renameSync(temp, SELECTIONS); return; }
    catch (error) {
      lastError = error;
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error?.code) || attempt === 4) break;
      sleep(25 * (attempt + 1));
    }
  }
  try { fs.rmSync(temp, { force: true }); } catch {}
  throw lastError;
};

// A semantic miss is durable negative evidence for one exact assignment edge.  Exact
// continuation modes normally keep their review projection out of the global reducer, but
// leaving this negative result only in the SQLite ledger made an unchanged restart eligible to
// spend the same provider call again.  Persist only the canonical verifier-exclusion projection;
// preserve the raw ledger verdict and every unrelated selection/assignment field, and use a
// compare-and-swap on selections.json so a concurrent owner cannot be silently overwritten.
const persistExactSemanticMiss = ({name, candidate, reviewVerdict, reviewSelection} = {}) => {
  if (!RESTORED_RESIDUAL_MODE && !EXACT_SUCCESSOR_REVIEW_MODE) return false;
  const exactUnit = exactDispatchUnitFor(name, candidate);
  if (!exactUnit) throw new Error("exact semantic miss is missing its sealed review unit");
  if (reviewVerdict?.passesFloor !== false || reviewVerdict?.passesTolerance !== false) return false;
  const reviewInputSha256 = lowerText(reviewVerdict?.reviewInputSha256 || reviewSelection?.reviewInputSha256);
  if (!/^[a-f0-9]{64}$/.test(reviewInputSha256)) throw new Error("exact semantic miss is missing its reviewInputSha256");
  const identity = {
    allocationId: String(exactUnit.allocationId || name),
    candidateId: String(exactUnit.candidateId || candidate?.id || ""),
    sourceWorkId: String(exactUnit.sourceWorkId || ""),
    artifactHash: String(exactUnit.artifactHash || candidate?.reviewEvidence?.artifactSha256 || "").toLowerCase(),
    reviewContract: String(exactUnit.reviewContract || ""),
  };
  if (!identity.allocationId || !identity.candidateId || !/^[a-f0-9]{64}$/.test(identity.artifactHash) || !identity.reviewContract) {
    throw new Error("exact semantic miss has incomplete sealed edge identity");
  }
  if (!fs.existsSync(SELECTIONS)) throw new Error("exact semantic miss cannot persist without selections.json");
  const beforeHash = sha256File(SELECTIONS).toLowerCase();
  let current;
  try { current = read(SELECTIONS); } catch (error) { throw new Error(`exact semantic miss selections projection is unreadable (${error.message})`); }
  if (String(current?.episode || EP) !== String(EP) || String(current?.batchHash || "").toLowerCase() !== String(sheet.batchHash || "").toLowerCase()) {
    throw new Error("exact semantic miss selections projection is foreign or stale");
  }
  const currentExclusions = normalizeS15VerifierExclusionState(current.verifierExclusions, {episode: EP, batchHash: sheet.batchHash});
  if (isS15VerifierEdgeExcluded(currentExclusions, identity)) {
    selectionDoc.verifierExclusions = currentExclusions;
    return false;
  }
  const authoredBy = reviewSelection?.authoredBy || reviewSelection?.authoritativeAuthoredBy || null;
  const reason = String(reviewVerdict?.reason || reviewSelection?.reason || "candidate did not clear the exact semantic review floor").trim();
  const nextExclusions = recordS15VerifierRejection(currentExclusions, {
    identity,
    reason: "semantic-miss",
    errors: [reason],
    evidence: {
      reviewInputSha256,
      artifactHash: identity.artifactHash,
      reviewContract: identity.reviewContract,
      provider: authoredBy?.actualResolvedProvider || authoredBy?.provider,
      model: authoredBy?.actualResolvedModel || authoredBy?.model,
      qualificationFingerprint: authoredBy?.actualQualificationFingerprint || authoredBy?.qualificationFingerprint,
      providerProjectKeyBucket: authoredBy?.actualProviderProjectKeyBucket || authoredBy?.providerProjectKeyBucket,
      adapterContractVersion: authoredBy?.adapterContractVersion,
    },
    recordedAt: new Date().toISOString(),
    source: "llm_review_media.s15-exact-semantic-miss",
  });
  if (sha256File(SELECTIONS).toLowerCase() !== beforeHash) throw new Error("exact semantic miss selections projection changed before CAS");
  const next = {...current, verifierExclusions: nextExclusions};
  const temp = `${SELECTIONS}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`);
  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try { fs.renameSync(temp, SELECTIONS); lastError = null; break; }
    catch (error) {
      lastError = error;
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error?.code) || attempt === 4) break;
      sleep(25 * (attempt + 1));
    }
  }
  if (lastError) {
    try { fs.rmSync(temp, {force: true}); } catch {}
    throw lastError;
  }
  selectionDoc.verifierExclusions = nextExclusions;
  return true;
};

const edgeKeyForSidecar = row => [String(row?.allocationId || ""), String(row?.candidateId || ""), String(row?.sourceWorkId || ""), String(row?.artifactHash || "").toLowerCase(), String(row?.reviewContract || "media-review-v4")].join("\0");

const writeRestoredResidualVerdict = ({reviewVerdict, reviewSelection}) => {
  if (!RESTORED_RESIDUAL_MODE) return;
  const sealedUnit = restoredResidualExecution?.summary?.units?.[0];
  if (!sealedUnit || String(reviewVerdict?.sourceWorkId || "") !== String(sealedUnit.sourceWorkId || "")
    || String(reviewSelection?.sourceWorkId || "") !== String(sealedUnit.sourceWorkId || "")
    || String(reviewVerdict?.reviewAdmissibilityContractSha256 || "").toLowerCase() !== String(sealedUnit.reviewAdmissibilityContractSha256 || "").toLowerCase()
    || String(reviewVerdict?.reviewExecutionContractSha256 || "").toLowerCase() !== String(sealedUnit.reviewExecutionContractSha256 || "").toLowerCase()
    || String(reviewVerdict?.selectionProjectionSha256 || "").toLowerCase() !== String(sealedUnit.selectionProjectionSha256 || "").toLowerCase()) {
    throw new Error("restored residual verdict projection is missing or mismatched sealed unit identity");
  }
  const {unit,expected,actualProvider,actualModel,fingerprint,bucket} = validateS15RestoredResidualVerdict({execution:restoredResidualExecution,reviewVerdict,reviewSelection});
  const target = path.resolve(ROOT, RESTORED_RESIDUAL_VERDICT_PATH);
  if (target === ROOT || !target.startsWith(`${ROOT}${path.sep}`)) throw new Error("restored residual verdict path escapes project");
  fs.mkdirSync(path.dirname(target), {recursive: true});
  const reviewInputSha256 = String(reviewVerdict?.reviewInputSha256 || reviewSelection?.reviewInputSha256 || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(reviewInputSha256)) throw new Error("restored residual verdict is missing the exact reviewInputSha256 needed for ledger hydration");
  const value = {schemaVersion:1,kind:"s15-restored-residual-review-verdict-v1",admissible:true,episode:EP,planIdentity:restoredResidualExecution.plan.planIdentity,executionIdentity:restoredResidualExecution.executionIdentity,allocationId:unit.allocationId,candidateId:unit.candidateId,sourceWorkId:String(unit.sourceWorkId || ""),artifactHash:unit.artifactHash,reviewContract:unit.reviewContract,reviewAdmissibilityContractSha256:unit.reviewAdmissibilityContractSha256,reviewExecutionContractSha256:unit.reviewExecutionContractSha256,selectionProjectionSha256:unit.selectionProjectionSha256,reviewInputSha256,requestedCapability:expected.requestedCapability,route:expected.routeId,requestedProvider:expected.requestedProvider,requestedModel:expected.requestedModel,actualResolvedProvider:actualProvider,actualResolvedModel:actualModel,qualificationFingerprint:fingerprint,providerProjectKeyBucket:bucket,selection:reviewSelection,verdict:{...reviewVerdict,reviewInputSha256}};
  const temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, target);
  const parentSnapshotPath = process.env.S15_EXACT_PARENT_SNAPSHOT_PATH || "assets/history/_review/s15_parent_assignment_snapshot.v1.json";
  const receiptPath = process.env.S15_RESTORED_RESIDUAL_HYDRATION_RECEIPT_PATH
    || `build/runtime/maintenance/s15_restored_residual_hydration_receipt.${String(unit.allocationId).replace(/[^a-zA-Z0-9_.-]/g, "_")}.json`;
  const expectedSelectionsSHA = sha256File(SELECTIONS);
  persistAdmittedS15RestoredResidualVerdict({
    root: ROOT,
    execution: restoredResidualExecution,
    reviewVerdict: {...reviewVerdict, reviewInputSha256},
    reviewSelection,
    reviewInputSha256,
    sourceSidecarPath: path.relative(ROOT, target).replaceAll("\\", "/"),
    sourceSidecarSha256: sha256File(target),
    parentSnapshotPath,
    parentSnapshotSha256: sha256File(path.resolve(ROOT, parentSnapshotPath)),
    planPath: restoredResidualExecution.summary.parentPlanPath,
    planSha256: restoredResidualExecution.summary.parentPlanSha256,
    selectionsPath: path.relative(ROOT, SELECTIONS).replaceAll("\\", "/"),
    expectedSelectionsSHA,
    receiptPath,
  });
};

// The exact successor supervisor consumes immutable sidecars, not stdout or a broad
// selections.json projection.  These files are emitted only when the caller supplied
// the sealed successor tuple/path and retain the resolved reviewer identity.
const writeExactSuccessorSidecars = ({reviewVerdict = null, reviewSelection = null} = {}) => {
  if (!EXACT_SUCCESSOR_REVIEW_MODE && !EXACT_SUCCESSOR_SOLVER_MODE) return;
  const writeAtomic = (relative, value) => {
    if (!relative) throw new Error("exact successor sidecar path is missing");
    const target = path.resolve(ROOT, relative);
    if (target !== ROOT && !target.startsWith(`${ROOT}${path.sep}`)) throw new Error("exact successor sidecar path escapes the project");
    fs.mkdirSync(path.dirname(target), {recursive: true});
    const temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(temp, target);
  };
  if (EXACT_SUCCESSOR_REVIEW_MODE) {
    const candidate = sheet.items?.[EXACT_SUCCESSOR_ALLOCATION_ID]?.candidates?.find(row => String(row?.id) === EXACT_SUCCESSOR_CANDIDATE_ID);
    // Exact per-unit review has no global assignment yet.  The current semantic verdict is the
    // authoritative selection evidence for this sidecar; selectionDoc.items remains untouched until
    // the ordinary whole-episode solver path runs.  A caller may pass the just-scored row explicitly
    // so a stale legacy checkpoint cannot masquerade as the current provider verdict.
    const storedVerdict = (selectionDoc.candidateVerdicts?.[EXACT_SUCCESSOR_ALLOCATION_ID] || []).find(row => String(row?.id) === EXACT_SUCCESSOR_CANDIDATE_ID && String(row?.contentHash || "").toLowerCase() === String(candidate?.reviewEvidence?.artifactSha256 || "").toLowerCase());
    const verdict = reviewVerdict || storedVerdict;
    const selection = reviewSelection || verdict?.selection || selectionDoc.items?.[EXACT_SUCCESSOR_ALLOCATION_ID] || null;
    const authoredBy = selection?.authoritativeAuthoredBy || selection?.authoredBy || null;
    const routeProvenance = authoredBy?.routeProvenance && typeof authoredBy.routeProvenance === "object" ? authoredBy.routeProvenance : {};
    const exactUnit = exactReviewScope?.activePairs?.find(row => String(row?.allocationId) === EXACT_SUCCESSOR_ALLOCATION_ID && String(row?.candidateId) === EXACT_SUCCESSOR_CANDIDATE_ID && String(row?.sourceWorkId || "") === EXACT_SUCCESSOR_SOURCE_WORK_ID);
    const artifactHash = String(candidate?.reviewEvidence?.artifactSha256 || "").toLowerCase();
    const requestedCapability = String(authoredBy?.requestedCapability || routeProvenance.requestedCapability || exactUnit?.capability || "").trim();
    const requestedRoute = String(EXACT_SUCCESSOR_INFERENCE_ROUTE || routeProvenance.routeId || authoredBy?.routeId || "").trim();
    const authoredRoute = String(routeProvenance.routeId || authoredBy?.routeId || "").trim();
    const requestedProvider = String(authoredBy?.requestedProvider || routeProvenance.requestedProvider || "").trim().toLowerCase();
    const requestedModel = String(authoredBy?.requestedModel || routeProvenance.requestedModel || "").trim();
    const actualProvider = String(authoredBy?.actualResolvedProvider || authoredBy?.actualProvider || authoredBy?.provider || "").trim().toLowerCase();
    const actualModel = String(authoredBy?.actualResolvedModel || authoredBy?.actualModel || authoredBy?.model || "").trim();
    const actualFingerprint = String(authoredBy?.actualQualificationFingerprint || routeProvenance.actualQualificationFingerprint || authoredBy?.qualificationFingerprint || routeProvenance.qualificationFingerprint || "").trim();
    const actualBucket = String(authoredBy?.actualProviderProjectKeyBucket || routeProvenance.actualProviderProjectKeyBucket || authoredBy?.providerProjectKeyBucket || routeProvenance.providerProjectKeyBucket || "").trim();
    const expectedProvider = EXACT_SUCCESSOR_EXPECTED_ACTUAL_PROVIDER || EXACT_SUCCESSOR_INFERENCE_PROVIDER;
    const expectedModel = EXACT_SUCCESSOR_EXPECTED_ACTUAL_MODEL || EXACT_SUCCESSOR_INFERENCE_MODEL;
    const expectedFingerprint = EXACT_SUCCESSOR_EXPECTED_ACTUAL_FINGERPRINT || EXACT_SUCCESSOR_INFERENCE_QUALIFICATION_FINGERPRINT;
    const expectedBucket = EXACT_SUCCESSOR_EXPECTED_ACTUAL_BUCKET || EXACT_SUCCESSOR_INFERENCE_PROVIDER_PROJECT_KEY_BUCKET;
    const allowedBuckets = Array.isArray(routeProvenance.allowedProviderProjectKeyBuckets)
      ? routeProvenance.allowedProviderProjectKeyBuckets.map(value => String(value || "").trim()).filter(Boolean).sort()
      : [];
    const rotatingBucketRoute = String(routeProvenance.rotationOwner || "").trim() === "direct-gemini-adapter";
    const recoveryToken = String(process.env.S15_EXACT_RECOVERY_TOKEN || exactFrontierMarker?.recoveryToken || "").trim();
    const frontierDigest = String(process.env.S15_EXACT_FRONTIER_DIGEST || exactFrontierMarker?.frontierDigest || "").trim();
    const verdictHash = String(verdict?.contentHash || verdict?.artifactHash || "").toLowerCase();
    if (!candidate || !selection || selection.pick !== EXACT_SUCCESSOR_CANDIDATE_ID || !verdict || verdict.selection !== selection || String(verdict.reviewContract || "") !== EXACT_SUCCESSOR_REVIEW_CONTRACT || !/^[a-f0-9]{64}$/.test(String(exactUnit?.reviewAdmissibilityContractSha256 || "")) || !/^[a-f0-9]{64}$/.test(String(exactUnit?.reviewExecutionContractSha256 || "")) || !/^[a-f0-9]{64}$/.test(String(exactUnit?.selectionProjectionSha256 || "")) || String(verdict.reviewAdmissibilityContractSha256 || selection.reviewAdmissibilityContractSha256 || "") !== String(exactUnit?.reviewAdmissibilityContractSha256 || "") || String(verdict.reviewExecutionContractSha256 || selection.reviewExecutionContractSha256 || "") !== String(exactUnit?.reviewExecutionContractSha256 || "") || String(verdict.selectionProjectionSha256 || selection.selectionProjectionSha256 || "") !== String(exactUnit?.selectionProjectionSha256 || "") || !/^[a-f0-9]{64}$/.test(artifactHash) || verdictHash !== artifactHash || !authoredBy || !requestedCapability || !requestedRoute || !authoredRoute || authoredRoute !== requestedRoute || !requestedProvider || !requestedModel || !actualProvider || !actualModel || !expectedProvider || !expectedModel || !expectedFingerprint || !actualFingerprint || !actualBucket || actualProvider !== expectedProvider || actualModel !== expectedModel || actualFingerprint !== expectedFingerprint || (!rotatingBucketRoute && expectedBucket && actualBucket !== expectedBucket) || (rotatingBucketRoute && (!allowedBuckets.length || !allowedBuckets.includes(actualBucket))) || !recoveryToken || !frontierDigest) throw new Error("exact successor review did not produce an identity/hash-bound selection verdict");
    writeAtomic(EXACT_SUCCESSOR_VERDICT_PATH, {schemaVersion: 1, kind: "s15-deficiency-review-verdict-v1", admissible: true, episode: EP, recoveryId: EXACT_SUCCESSOR_RECOVERY_ID, recoveryToken, frontierDigest, allocationId: EXACT_SUCCESSOR_ALLOCATION_ID, candidateId: EXACT_SUCCESSOR_CANDIDATE_ID, sourceWorkId: EXACT_SUCCESSOR_SOURCE_WORK_ID, artifactHash, reviewContract: EXACT_SUCCESSOR_REVIEW_CONTRACT, reviewAdmissibilityContractSha256: exactUnit?.reviewAdmissibilityContractSha256, reviewExecutionContractSha256: exactUnit?.reviewExecutionContractSha256, selectionProjectionSha256: exactUnit?.selectionProjectionSha256, requestedCapability, route: requestedRoute, requestedProvider, requestedModel, provider: requestedProvider, model: requestedModel, actualResolvedProvider: actualProvider, actualResolvedModel: actualModel, qualificationFingerprint: actualFingerprint, actualQualificationFingerprint: actualFingerprint, providerProjectKeyBucket: actualBucket, actualProviderProjectKeyBucket: actualBucket, allowedProviderProjectKeyBuckets: allowedBuckets, rotationOwner: routeProvenance.rotationOwner || null, selection, verdict});
  }
  if (EXACT_SUCCESSOR_SOLVER_MODE) {
    const frontierFile = path.resolve(ROOT, EXACT_SUCCESSOR_FRONTIER_PATH);
    if (!EXACT_SUCCESSOR_FRONTIER_PATH || !/^[a-f0-9]{64}$/.test(EXACT_SUCCESSOR_FRONTIER_SHA256) || !fs.existsSync(frontierFile) || sha256File(frontierFile).toLowerCase() !== EXACT_SUCCESSOR_FRONTIER_SHA256) throw new Error("exact successor solver frontier path/SHA drifted");
    const frontier = read(frontierFile);
    const freshRows = Array.isArray(frontier.rows) ? frontier.rows : [];
    const admitted = exactSolverAdmittedRows.length
      ? freshRows.filter(row => exactSolverAdmittedRows.some(edge => edgeKeyForSidecar(edge) === edgeKeyForSidecar(row)))
      : freshRows.filter(row => selectionDoc.items?.[row.allocationId]?.pick === row.candidateId);
    if (!admitted.length) throw new Error("exact successor solver produced no admitted frontier edge");
    writeAtomic(EXACT_SUCCESSOR_SOLVER_RESULT_PATH, {schemaVersion: 1, kind: "s15-deficiency-new-only-solver-result-v1", episode: EP, recoveryId: String(process.env.S15_EXACT_RECOVERY_ID || frontier.recoveryId || ""), recoveryToken: String(process.env.S15_EXACT_RECOVERY_TOKEN || frontier.recoveryToken || ""), frontierDigest: String(process.env.S15_EXACT_FRONTIER_DIGEST || frontier.frontierDigest || ""), admittedEdgeCount: admitted.length, admittedEdges: admitted.map(row => ({allocationId: row.allocationId, candidateId: row.candidateId, sourceWorkId: row.sourceWorkId, artifactHash: row.artifactHash, reviewContract: row.reviewContract})), reviewedEdgesOnly: true, residualBefore: exactReconstructionReceipt?.value?.solver?.unresolved?.length ?? Number(process.env.S15_EXACT_RESIDUAL_BEFORE || admitted.length), residualAfter: exactReconstructionReceipt?.value?.solver?.unresolved?.length ?? Math.max(0, Number(process.env.S15_EXACT_RESIDUAL_BEFORE || admitted.length) - admitted.length), reconstructed: Boolean(exactReconstructionReceipt), reconstructionReceiptPath: exactReconstructionReceipt?.path || null, reconstructionReceiptSha256: exactReconstructionReceipt?.sha256 || null, providerCalls: exactReconstructionReceipt?.value?.providerCalls ?? 0, networkRequests: exactReconstructionReceipt?.value?.networkRequests ?? 0, transmissionOpened: exactReconstructionReceipt?.value?.transmissionOpened ?? false});
  }
};

// Preserve review-quality misses even when the global assignment fails closed.  The old path
// only wrote shortlist_gaps.json after a feasible assignment, so an honest semantic-pass-graph
// refusal discarded the very signal fetch_history_media.mjs needs to widen the affected searches.
// Bind the hint to this exact candidate batch/episode; stale cross-episode hints must never force
// fresh provider work on a reusable batch.
const persistResourcingGaps = (failures = [], extraGaps = []) => {
  const semanticGap = (gap) => !["provider_deferred", "transport_deferred", "rate_limit_deferred"].includes(String(gap?.classification || ""));
  const gaps = [
    ...failures
      .filter((failure) => failure?.needsResourcing && failure?.name)
      .map((failure) => ({
        name: failure.name,
        source: "review-quality",
        reason: String(failure.error || "review quality gap"),
        classification: failure.classification || null,
      })).filter(semanticGap),
    ...extraGaps
      .filter((gap) => gap?.name)
      .map((gap) => ({
        name: gap.name,
        source: "review-quality",
        reason: String(gap.reason || gap.detail || "review quality gap"),
        classification: gap.classification || null,
      })).filter(semanticGap),
  ];
  if (!gaps.length) return;
  const gapsFile = path.join(REVIEW_DIR, "shortlist_gaps.json");
  let existing = null;
  try { existing = JSON.parse(fs.readFileSync(gapsFile, "utf8")); } catch { /* start a current-batch hint */ }
  const current = existing && existing.batchHash === sheet.batchHash && (!existing.episode || existing.episode === sheet.episode)
    ? existing
    : { batchHash: sheet.batchHash, episode: sheet.episode, gaps: [] };
  // Review-quality gaps are a current-run ledger, not an append-only event log. Retaining a
  // resolved name here makes the supervisor widen the same batch again on the next retry, even
  // after S14 has materialized the missing artifact or a later verdict has cleared the beat. Keep
  // unrelated gap sources intact, but replace this run's review-quality view exactly.
  const preserved = (current.gaps || []).filter((gap) => gap?.source !== "review-quality");
  const byName = new Map(gaps.map((gap) => [gap.name, gap]));
  const nextGaps = [...preserved, ...byName.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  fs.writeFileSync(gapsFile, `${JSON.stringify({
    ...current,
    batchHash: sheet.batchHash,
    episode: sheet.episode,
    generatedAt: new Date().toISOString(),
    gaps: nextGaps,
  }, null, 2)}\n`);
  console.error(`llm_review_media: recorded ${gaps.length} current review-quality gap(s); stale resolved gaps were removed, and the next history:candidates run will widen only the remaining beats.`);
};

// Transport/rate-limit recovery is a separate frontier from semantic widening. Persist only the
// exact failed allocations, bound to the current immutable batch, so the next S15 run retries those
// rows without reopening S13/S14 or spending the three-round semantic budget again.
const persistTransportRetry = () => {
  const rows = [...transportRetryNames]
    .filter(name => sheet.items?.[name]?.outcome === "selected")
    .sort((a, b) => String(a).localeCompare(String(b)))
    .map(name => ({name, classification: transportRetryClasses.get(name) || "provider-transport"}));
  if (!rows.length) {
    if (TRANSPORT_ONLY) { try { fs.rmSync(TRANSPORT_FRONTIER_MARKER, {force: true}); } catch {} }
    return null;
  }
  const classes = new Set(rows.map(row => row.classification));
  const deferClass = classes.has("rate-limit") && classes.has("network-transport")
    ? "mixed-provider"
    : (classes.has("rate-limit") ? "rate-limit" : "network-transport");
  const marker = {
    schemaVersion: 1,
    mode: "transport",
    episode: EP,
    batchHash: sheet.batchHash,
    names: rows.map(row => row.name),
    rows,
    deferClass,
    retryOnly: true,
    reviewContractSha256: selectionDoc.reviewContractSha256 || REVIEW_CONTRACT_SHA256,
    sourceRunId: REVIEWER_RUN_ID,
    generatedAt: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(TRANSPORT_FRONTIER_MARKER), {recursive: true});
  const temp = `${TRANSPORT_FRONTIER_MARKER}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(marker, null, 2)}\n`);
  fs.renameSync(temp, TRANSPORT_FRONTIER_MARKER);
  console.error(`llm_review_media: deferred ${rows.length} transport/rate-limit allocation(s) as a sparse ${deferClass} retry frontier; semantic widening is frozen.`);
  return marker;
};

const geminiCapacityCooling = () => {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "runtime", "provider_rate_limit_state.json"), "utf8"));
    const active = Object.values(state?.observations || {}).filter((row) => row?.provider === "gemini" && row?.scope === "project-model-endpoint" && row?.eligibleAt && Date.parse(row.eligibleAt) > Date.now());
    return active.some((row) => row.model === "*") || new Set(active.map((row) => row.model)).size >= 2;
  } catch { return false; }
};

// The shared quota ledger is a cross-project production dependency.  If the current worker token
// cannot create its lock directory, discovering that inside every concurrent beat turns one local
// permission defect into 194 identical provider-looking failures.  Probe the exact lock path once
// before fan-out; an existing directory belongs to another writer and is therefore healthy.  This
// is diagnostic only and never changes routing or quota state.
function quotaLockPreflight() {
  const probe = probeHostCapabilities();
  if (probe.ok) return null;
  return {
    fallback: true,
    errorClass: "quota-state-unavailable",
    error: probe.blocker?.error || "shared production state capability failed",
    retryable: false,
    blocker: probe.blocker,
    fingerprint: probe.fingerprint,
  };
}

// FRONTIER RECOVERY HYDRATION (2026-08-18): a sparse frontier pass must not discard the
// previously judged subset merely because its checkpoint metadata was written by an older
// reviewer wrapper. Rebuild only from exact current ledger hits; a miss is never sent to a
// provider here. This keeps the recovery cheap and preserves the full-video assignment graph.
function verdictRowFromResult(result, allocationId = null) {
  const artifactHash = result.candidate.reviewEvidence?.artifactSha256 || null;
  const provenance = result.selection?.authoritativeAuthoredBy?.routeProvenance || result.selection?.authoredBy?.routeProvenance || null;
  const evidenceUnits = allocationId ? (Array.isArray(provenance?.reviewUnits) ? provenance.reviewUnits : []).filter(unit =>
    String(unit?.allocationId || unit?.name || "") === String(allocationId)
      && String(unit?.candidateId || "") === String(result.candidate?.id || "")
      && String(unit?.artifactHash || "").toLowerCase() === String(artifactHash || "").toLowerCase(),
  ) : [];
  const evidenceUnit = evidenceUnits.length === 1 ? evidenceUnits[0] : null;
  const dispatchUnit = allocationId ? exactDispatchUnitFor(allocationId, result.candidate) : null;
  const sourceWorkId = String(evidenceUnit?.sourceWorkId || dispatchUnit?.sourceWorkId || result.candidate?.sourceWorkId || "");
  const reviewContract = String(evidenceUnit?.reviewContract || dispatchUnit?.reviewContract || (allocationId ? verifierReviewContractFor(allocationId, result.candidate) : ""));
  return {
    id: result.candidate.id,
    allocationId: allocationId || null,
    contentHash: artifactHash,
    artifactHash,
    // Provider-free reconstruction must be able to prove that a hydrated verdict belongs to
    // the sealed exact contract. Keep the contract beside the durable scorecard instead of
    // inferring it from the current checkpoint/default hash during admission.
    reviewContract: reviewContract || null,
    sourceWorkId,
    weighted: result.weighted,
    passesFloor: result.passesFloor,
    passesTolerance: result.passesTolerance,
    scorecard: result.selection.scorecard,
    reason: result.selection.reason,
    actionVisibleFrom: result.selection.actionVisibleFrom ?? null,
    actionVisibleUntil: result.selection.actionVisibleUntil ?? null,
    selection: result.selection,
  };
}

async function hydrateLedgerFrontier(names, exactCandidateIdsByName = null) {
  const recoveryMode = FRONTIER_ONLY || TRANSPORT_ONLY;
  if (!recoveryMode) return 0;
  let marker;
  try { marker = read(TRANSPORT_ONLY ? TRANSPORT_FRONTIER_MARKER : SPARSE_FRONTIER_MARKER); } catch { return 0; }
  if (marker?.batchHash !== sheet.batchHash || marker.episode !== EP) return 0;
  if (FRONTIER_ONLY && !TARGETED_SOURCE_REPLENISHMENT_ONLY && marker?.hydrateLedger !== true) return 0;
  if (TRANSPORT_ONLY && (marker?.schemaVersion !== 1 || marker?.mode !== "transport" || marker?.retryOnly !== true)) return 0;
  let restored = 0;
  await runWithConcurrency(names, async (name) => {
    const record = sheet.items?.[name];
    if (!record) return;
    const byId = new Map();
    const sourceIds = exactCandidateIdsByName?.has(name)
      ? [...new Set(exactCandidateIdsByName.get(name) || [])]
      : ledgerHydrationCandidateIds(record, shortlistByName[name]);
    for (const candidate of (record.candidates || []).filter(row => sourceIds.includes(row.id))) {
      if (!hasArtifact(candidate) || !candidate.reviewEvidence?.artifactSha256) continue;
      if (!byId.has(candidate.id) || (!hasArtifact(byId.get(candidate.id)) && hasArtifact(candidate))) byId.set(candidate.id, candidate);
    }
    const rows = [];
    for (const candidate of byId.values()) {
      const result = await reviewCandidate(name, record, candidate, null, {ledgerOnly: true, promptRecovery: LEDGER_RECOVERY_ONLY, transportRecovery: TRANSPORT_ONLY, reviewContractSha256: TRANSPORT_REVIEW_CONTRACT_SHA256});
      if (!result.ok) continue;
      rows.push(verdictRowFromResult(result, name));
      restored += 1;
    }
    if (rows.length) {
      const prior = new Map((selectionDoc.candidateVerdicts?.[name] || []).map(row => [row.id, row]));
      for (const row of rows) prior.set(row.id, row);
      selectionDoc.candidateVerdicts[name] = [...prior.values()];
    }
  }, MEDIA_REVIEW_LANES);
  if (restored) console.error(`llm_review_media: rehydrated ${restored} exact ledger verdict(s) for the sparse frontier; no provider calls were made for hydration.`);
  return restored;
}

let exactReconstructionReceipt = null;

// Rebuild a lost parent checkpoint from the current batch and the canonical schema-2 ledger. This
// mode is entered only by the supervisor when the immutable successor manifest cannot bind the
// old assignment projection. It is deliberately ledger-only: every candidate goes through the
// existing artifact/prompt/contract/provenance validator and a ledger miss is typed unresolved,
// never a provider fallback.
const runExactParentReconciliation = async (names) => {
  if (!EXACT_SUCCESSOR_RECONCILIATION_MODE || !EXACT_SUCCESSOR_SOLVER_MODE) throw new Error("exact parent reconciliation requires the typed exact solver mode");
  const recoveryId = String(process.env.S15_EXACT_RECOVERY_ID || exactFrontierMarker?.recoveryId || "");
  const recoveryToken = String(process.env.S15_EXACT_RECOVERY_TOKEN || exactFrontierMarker?.recoveryToken || "");
  const frontierDigest = String(process.env.S15_EXACT_FRONTIER_DIGEST || exactFrontierMarker?.frontierDigest || "");
  const receiptPath = EXACT_SUCCESSOR_RECONSTRUCTION_RECEIPT_PATH || `assets/history/_review/s15_exact_parent_reconstruction.${recoveryId || "current"}.json`;
  const receiptFile = path.resolve(ROOT, receiptPath);
  const currentCandidatesSha256 = sha256File(CANDIDATES).toLowerCase();
  const currentFrontierFile = path.resolve(ROOT, EXACT_SUCCESSOR_FRONTIER_PATH);
  if (fs.existsSync(receiptFile)) {
    try {
      const existing = read(receiptFile);
      const currentSelectionSha256 = sha256File(SELECTIONS).toLowerCase();
      const existingFrontierSha256 = sha256File(currentFrontierFile).toLowerCase();
      if (existing?.kind === "s15-exact-parent-reconstruction-v1" && existing.episode === EP && existing.stage === "S15" && existing.batchHash === sheet.batchHash && existing.candidateBatchSha256 === currentCandidatesSha256 && existing.exactFrontierSha256 === existingFrontierSha256 && existing.recoveryId === recoveryId && existing.recoveryToken === recoveryToken && existing.frontierDigest === frontierDigest && existing.reconstructedSelectionsSha256 === currentSelectionSha256 && existing.providerCalls === 0 && existing.networkRequests === 0 && existing.transmissionOpened === false) {
        exactReconstructionReceipt = {path: receiptPath.replaceAll("\\", "/"), sha256: sha256File(receiptFile).toLowerCase(), value: existing};
        exactSolverAdmittedRows = Array.isArray(existing.admittedExactFrontierEdges) ? existing.admittedExactFrontierEdges : [];
        writeExactSuccessorSidecars();
        console.log(`llm_review_media: reused identity-bound exact parent reconstruction receipt ${receiptPath} provider-free`);
        return;
      }
    } catch { /* drifted receipt is replaced only after a fresh deterministic reconciliation */ }
  }
  const checkpointSelectionSha256 = sha256File(SELECTIONS).toLowerCase();
  const candidatesSha256 = currentCandidatesSha256;
  const candidateByName = new Map();
  for (const name of names) {
    const record = sheet.items?.[name];
    const byKey = new Map();
    for (const candidate of Array.isArray(record?.candidates) ? record.candidates : []) {
      const artifactHash = String(candidate?.reviewEvidence?.artifactSha256 || candidate?.artifactHash || candidate?.contentHash || "").toLowerCase();
      const key = `${String(candidate?.id || "")}\0${artifactHash}`;
      if (!String(candidate?.id || "") || byKey.has(key)) continue;
      byKey.set(key, candidate);
    }
    candidateByName.set(name, [...byKey.values()]);
  }
  const reconstructedVerdicts = {};
  let ledgerEligibleRows = 0;
  let ledgerMissRows = 0;
  await runWithConcurrency([...names].sort(), async (name) => {
    const record = sheet.items?.[name];
    const rows = new Map((reconstructedVerdicts[name] || []).map(row => [`${row.id}\0${String(row.contentHash || "").toLowerCase()}`, row]));
    for (const candidate of candidateByName.get(name) || []) {
      const result = await reviewCandidate(name, record, candidate, null, {ledgerOnly: true, promptRecovery: true, reviewContractSha256: REVIEW_CONTRACT_SHA256});
      if (!result?.ok) {
        if (result?.errorClass === "ledger-miss") ledgerMissRows += 1;
        continue;
      }
      const row = verdictRowFromResult(result, name);
      rows.set(`${row.id}\0${String(row.contentHash || "").toLowerCase()}`, row);
      ledgerEligibleRows += 1;
    }
    if (rows.size) reconstructedVerdicts[name] = [...rows.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)) || String(a.contentHash || "").localeCompare(String(b.contentHash || "")));
  }, MEDIA_REVIEW_LANES);
  selectionDoc.candidateVerdicts = reconstructedVerdicts;

  const graph = semanticPassGraph(reconstructedVerdicts, [...names], {
    verifierExclusions: selectionDoc.verifierExclusions,
    defaultReviewContract: selectionDoc.reviewContractSha256 || REVIEW_CONTRACT_SHA256,
  });
  const schedulable = graph.filter(row => row.eligible.length);
  const global = assignGlobally(schedulable, {reservedReuseOwners});
  const partial = global.status === "SEMANTIC_PASS_GRAPH_FEASIBLE" && global.selections.length === schedulable.length
    ? global
    : assignPartial(schedulable, {reservedReuseOwners});
  const chosenByName = new Map();
  const provisional = {};
  for (const chosen of partial.selections || []) {
    const hydrated = hydrateStoredSelectionEvidence({name: chosen.name, pick: chosen.assetId, verdictRows: reconstructedVerdicts[chosen.name] || []});
    if (!hydrated.ok) throw new Error(`exact parent reconstruction selected ${chosen.name} without admissible ledger evidence: ${hydrated.reason}`);
    chosenByName.set(chosen.name, chosen);
    provisional[chosen.name] = {...hydrated.selection, selectionState: "PROVISIONALLY_SELECTED"};
  }
  const parentState = exactParentSelectionDoc?.assignmentState || selectionDoc.assignmentState || {};
  const parentUnresolved = new Set(Array.isArray(parentState.unresolved) ? parentState.unresolved.map(value => String(value || "")).filter(Boolean) : []);
  const parentProvisional = parentState.provisionalSelections && typeof parentState.provisionalSelections === "object" ? parentState.provisionalSelections : {};
  for (const [name, prior] of Object.entries(parentProvisional)) {
    const chosen = chosenByName.get(name);
    if (chosen && String(prior?.pick || "") !== String(chosen.assetId || "")) throw new Error(`exact parent reconstruction parent provisional selection conflicts for ${name}`);
    if (!chosen && String(prior?.pick || "")) {
      const existing = (reconstructedVerdicts[name] || []).find(row => String(row?.id || "") === String(prior.pick));
      if (existing) {
        const hydrated = hydrateStoredSelectionEvidence({name, pick: prior.pick, provisionalSelection: prior, verdictRows: reconstructedVerdicts[name] || []});
        if (!hydrated.ok) throw new Error(`exact parent reconstruction cannot rehydrate existing provisional ${name}: ${hydrated.reason}`);
        provisional[name] = {...hydrated.selection, selectionState: "PROVISIONALLY_SELECTED"};
        chosenByName.set(name, {name, assetId: prior.pick, contentHash: existing.contentHash, reviewTier: existing.passesFloor ? "strict" : "tolerant"});
      }
    }
  }
  const unresolved = [...new Set(names.filter(name => !provisional[name]))].sort();
  const unresolvedDetails = Object.fromEntries(unresolved.map(name => {
    const row = graph.find(candidate => candidate.name === name);
    return [name, row?.reviewed ? {reason: "review_not_completed", detail: "current batch has no admissible schema-2 ledger verdict that clears the review contract"} : {reason: "review_not_completed", detail: "no current schema-2 review_eligible ledger verdict; provider transmission remains closed"}];
  }));
  selectionDoc.items = exactParentSelectionDoc?.items && typeof exactParentSelectionDoc.items === "object" ? {...exactParentSelectionDoc.items} : {};
  selectionDoc.assignmentState = {
    status: "INCOMPLETE",
    candidateBatchHash: sheet.batchHash,
    finalSelections: Object.keys(selectionDoc.items).length,
    provisionalSelections: provisional,
    unresolved,
    unresolvedDetails,
    coverage: {total: names.length, resolved: Object.keys(selectionDoc.items).length + Object.keys(provisional).length, unresolved: unresolved.length},
    solverStatus: global.status,
    exactParentReconciliation: {kind: "s15-exact-parent-reconciliation-v1", providerCalls: 0, transmissionOpened: false, ledgerEligibleRows, ledgerMissRows},
    updatedAt: parentState.updatedAt || new Date().toISOString(),
  };

  const exactRows = Array.isArray(exactReviewScope?.activePairs) ? exactReviewScope.activePairs : [];
  // Exact-edge admission is evidence admission, not winner selection. A sealed edge remains
  // usable by the successor solver when its reconstructed canonical ledger verdict matches the
  // exact candidate/artifact/contract tuple and clears the same semantic floors the graph uses,
  // even when global assignment deliberately selects a different candidate for that allocation.
  exactSolverAdmittedRows = exactRows.filter(row => {
    const allocationId = String(row?.allocationId || "");
    const candidateId = String(row?.candidateId || "");
    const artifactHash = String(row?.artifactHash || "").toLowerCase();
    const reviewContract = String(row?.reviewContract || "");
    const candidate = (candidateByName.get(allocationId) || []).find(item => String(item?.id || "") === candidateId && String(item?.reviewEvidence?.artifactSha256 || item?.artifactHash || item?.contentHash || "").toLowerCase() === artifactHash);
    const verdict = (reconstructedVerdicts[allocationId] || []).find(item => String(item?.id || "") === candidateId && String(item?.contentHash || item?.artifactHash || "").toLowerCase() === artifactHash);
    if (!candidate || !verdict || !reviewContract || String(verdict?.reviewContract || "") !== reviewContract || String(verdict?.sourceWorkId || "") !== String(row?.sourceWorkId || "")) return false;
    if (verdict.passesFloor !== true && verdict.passesTolerance !== true) return false;
    if (isS15VerifierEdgeExcluded(selectionDoc.verifierExclusions, {allocationId, candidateId, sourceWorkId: String(row?.sourceWorkId || ""), artifactHash, reviewContract})) return false;
    const admissibility = assessS15StoredVerdict({
      verdict,
      candidate,
      item: sheet.items?.[allocationId],
      artifactHash,
      selected: false,
    });
    return admissibility.admissible === true;
  });
  if (!exactSolverAdmittedRows.length) throw new Error("exact parent reconstruction produced no admissible exact-frontier edge");
  flush();
  const reconstructedSelectionsSha256 = sha256File(SELECTIONS).toLowerCase();
  const frontierFile = path.resolve(ROOT, EXACT_SUCCESSOR_FRONTIER_PATH);
  // receiptPath/receiptFile are bound and validated at function entry; do not derive a second
  // path after any checkpoint writes.
  if (receiptFile !== ROOT && !receiptFile.startsWith(`${ROOT}${path.sep}`)) throw new Error("exact parent reconstruction receipt path is foreign");
  const receipt = {
    schemaVersion: 1,
    kind: "s15-exact-parent-reconstruction-v1",
    episode: EP,
    stage: "S15",
    batchHash: sheet.batchHash,
    candidateBatchPath: path.relative(ROOT, CANDIDATES).replaceAll("\\", "/"),
    candidateBatchSha256: candidatesSha256,
    checkpointSelectionsPath: path.relative(ROOT, SELECTIONS).replaceAll("\\", "/"),
    checkpointSelectionsSha256: checkpointSelectionSha256,
    reconstructedSelectionsSha256,
    parentProofSelectionsSha256: EXACT_SUCCESSOR_PARENT_SELECTIONS_SHA256 || null,
    parentAssignmentSha256: /^[a-f0-9]{64}$/.test(EXACT_SUCCESSOR_PARENT_ASSIGNMENT_SHA256) ? EXACT_SUCCESSOR_PARENT_ASSIGNMENT_SHA256 : null,
    exactFrontierPath: EXACT_SUCCESSOR_FRONTIER_PATH,
    exactFrontierSha256: sha256File(frontierFile).toLowerCase(),
    recoveryId,
    recoveryToken,
    frontierDigest,
    reviewContract: "media-review-v4",
    reviewContractSha256: REVIEW_CONTRACT_SHA256,
    reconstructedCandidateVerdicts: {projectionSha256: s15ExactCanonicalSha256(reconstructedVerdicts), allocationCount: Object.keys(reconstructedVerdicts).length, verdictCount: Object.values(reconstructedVerdicts).reduce((sum, rows) => sum + rows.length, 0), ledgerEligibleRows, ledgerMissRows},
    solver: {status: global.status, graphAllocations: graph.length, schedulableAllocations: schedulable.length, selectedAllocations: partial.selections?.length || 0, finalSelections: Object.keys(selectionDoc.items).length, provisionalSelections: Object.keys(provisional).length, unresolved, unresolvedDetails, projectionSha256: s15ExactCanonicalSha256({items: selectionDoc.items, assignmentState: selectionDoc.assignmentState})},
    admittedExactFrontierEdges: exactSolverAdmittedRows.map(row => ({allocationId: row.allocationId, candidateId: row.candidateId, artifactHash: row.artifactHash, reviewContract: row.reviewContract, sourceWorkId: row.sourceWorkId})),
    providerCalls: 0,
    networkRequests: 0,
    transmissionOpened: false,
    sourceLineage: {kind: "existing-immutable-exact-frontier", sourceWorkIds: [...new Set(exactRows.map(row => row.sourceWorkId).filter(Boolean))].sort()},
  };
  const temp = `${receiptFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(receiptFile), {recursive: true});
  fs.writeFileSync(temp, `${JSON.stringify(receipt, null, 2)}\n`);
  fs.renameSync(temp, receiptFile);
  exactReconstructionReceipt = {path: receiptPath.replaceAll("\\", "/"), sha256: sha256File(receiptFile).toLowerCase(), value: receipt};
  writeExactSuccessorSidecars();
  console.log(`llm_review_media: reconstructed ${Object.keys(reconstructedVerdicts).length} allocation verdict projections provider-free; unresolved=${unresolved.length}; receipt=${receiptPath}`);
};

// NORMAL S15 LEDGER RECONCILIATION. This is intentionally separate from every recovery mode:
// it rebuilds the current selected/shortlisted graph from the canonical schema-2 ledger, then
// runs the ordinary global reducer without opening a provider, widening a source frontier, or
// mutating a recovery/work-order record. A ledger miss is a typed residual, never permission to
// fall through to an adapter.
const runLedgerReconcile = async (names) => {
  if (!LEDGER_RECONCILE_ONLY || !ALL || FRONTIER_ONLY || TRANSPORT_ONLY || VERIFIER_REPAIR_ONLY_ARG || EXACT_SUCCESSOR_BOUNDARY) {
    throw new Error("ledger reconciliation requires --all with no frontier, transport, verifier-repair, or exact successor mode");
  }
  const orderedNames = [...new Set(names.map(String))].sort();
  const scoredBeats = new Map();
  const failures = [];
  let ledgerHits = 0;
  let ledgerMisses = 0;
  const providerDispatchesBefore = reviewMetrics.providerDispatches;
  const reviewTaskCallsBefore = reviewMetrics.reviewTaskCalls;
  const gatewayDispatchesBefore = reviewMetrics.gatewayPoolDispatches;
  const comparativeBatchesBefore = reviewMetrics.comparativeBatches;

  for (const name of orderedNames) {
    const record = sheet.items?.[name];
    // A current shortlist is the bounded normal-S15 universe. If a shortlist artifact is absent,
    // use the current candidate rows (not historical allocations or recovery markers), preserving
    // their deterministic authored/review order and deduplicating repeated provider rows.
    const shortlistedIds = Array.isArray(shortlistByName[name]) && shortlistByName[name].length
      ? [...new Set(shortlistByName[name].map(String))]
      : [...new Map((record?.candidates || []).map(candidate => [String(candidate?.id || ""), candidate]))]
        .filter(([id]) => id)
        .map(([id]) => id);
    const result = await scoreBeat(name, shortlistedIds);
    for (const row of Array.isArray(result?.results) ? result.results : []) {
      if (row?.ok && String(row?.cacheHit || "").startsWith("ledger")) ledgerHits += 1;
      else if (row?.errorClass === "ledger-miss" || row?.ok !== true) ledgerMisses += 1;
    }
    // Never retain a checkpoint verdict that was not revalidated against schema-2 ledger state in
    // this run. The object is rebuilt in name order for restart-stable serialization.
    selectionDoc.candidateVerdicts = selectionDoc.candidateVerdicts || {};
    selectionDoc.candidateVerdicts[name] = (Array.isArray(result?.candidateVerdicts) ? result.candidateVerdicts : [])
      .slice()
      .sort((a, b) => String(a?.id || "").localeCompare(String(b?.id || "")) || String(a?.contentHash || "").localeCompare(String(b?.contentHash || "")));
    if (result?.ok) scoredBeats.set(name, result);
    else failures.push(result || {name, errorClass: "ledger-miss", error: "no current schema-2 ledger verdict"});
  }

  if (reviewMetrics.providerDispatches !== providerDispatchesBefore
    || reviewMetrics.reviewTaskCalls !== reviewTaskCallsBefore
    || reviewMetrics.gatewayPoolDispatches !== gatewayDispatchesBefore
    || reviewMetrics.comparativeBatches !== comparativeBatchesBefore) {
    throw new Error("ledger reconciliation opened provider/comparative dispatch despite its zero-egress contract");
  }

  const graph = semanticPassGraph(selectionDoc.candidateVerdicts || {}, orderedNames, {
    verifierExclusions: selectionDoc.verifierExclusions,
    defaultReviewContract: selectionDoc.reviewContractSha256 || REVIEW_CONTRACT_SHA256,
  });
  const schedulable = graph.filter(row => row.eligible.length);
  const global = assignGlobally(schedulable, {reservedReuseOwners});
  const graphComplete = graph.length === orderedNames.length && graph.every(row => row.eligible.length > 0);
  const solverStatus = graphComplete ? global.status : "SEMANTIC_PASS_GRAPH_INCOMPLETE";
  const feasible = graphComplete
    && global.status === "SEMANTIC_PASS_GRAPH_FEASIBLE"
    && global.selections.length === orderedNames.length;
  const previousState = selectionDoc.assignmentState && typeof selectionDoc.assignmentState === "object"
    ? selectionDoc.assignmentState
    : {};
  const updatedAt = String(previousState.updatedAt || new Date().toISOString());

  if (feasible) {
    const finalItems = {};
    for (const chosen of global.selections) {
      const scored = scoredBeats.get(chosen.name);
      if (!scored) throw new Error(`ledger reconciliation solver selected ${chosen.name} without a current ledger-scored result`);
      finalItems[chosen.name] = assembleSelection(scored, chosen.assetId, chosen.reviewTier).selection;
    }
    selectionDoc.items = finalItems;
    selectionDoc.assignmentState = {
      status: "COMPLETE",
      candidateBatchHash: sheet.batchHash,
      finalSelections: global.selections.length,
      provisionalSelections: {},
      unresolved: [],
      unresolvedDetails: {},
      coverage: {total: orderedNames.length, resolved: global.selections.length, unresolved: 0},
      solverStatus,
      ledgerReconciliation: {kind: "s15-ledger-reconciliation-v1", providerCalls: 0, networkRequests: 0, transmissionOpened: false, ledgerHits, ledgerMisses, adaptiveWidening: false},
      updatedAt,
    };
  } else {
    // The normal reducer may preserve a deterministic provisional subset, but FINAL selections are
    // written only after the entire graph is feasible. This keeps an old/overwritten checkpoint
    // from masquerading as a complete current S15 assignment.
    const partial = assignPartial(schedulable, {reservedReuseOwners});
    const provisional = {};
    for (const chosen of partial.selections || []) {
      const scored = scoredBeats.get(chosen.name);
      if (!scored) continue;
      provisional[chosen.name] = {...assembleSelection(scored, chosen.assetId, chosen.reviewTier).selection, selectionState: "PROVISIONALLY_SELECTED"};
    }
    const unresolved = orderedNames.filter(name => !provisional[name]);
    const unresolvedDetails = Object.fromEntries(unresolved.map(name => {
      const failure = failures.find(row => row?.name === name);
      const graphRow = graph.find(row => row.name === name);
      const reason = failure?.errorClass === "ledger-miss" || !graphRow?.reviewed ? "review_not_completed" : "global_assignment_conflict";
      return [name, {reason, detail: String(failure?.error || "no complete assignment was proven from current schema-2 ledger evidence").slice(0, 500)}];
    }));
    selectionDoc.items = {};
    selectionDoc.assignmentState = {
      status: "INCOMPLETE",
      candidateBatchHash: sheet.batchHash,
      finalSelections: 0,
      provisionalSelections: provisional,
      unresolved,
      unresolvedDetails,
      coverage: {total: orderedNames.length, resolved: Object.keys(provisional).length, unresolved: unresolved.length},
      solverStatus,
      ledgerReconciliation: {kind: "s15-ledger-reconciliation-v1", providerCalls: 0, networkRequests: 0, transmissionOpened: false, ledgerHits, ledgerMisses, adaptiveWidening: false},
      updatedAt,
    };
  }
  flush();
  console.log(`llm_review_media: ledger reconciliation ${feasible ? "COMPLETE" : "INCOMPLETE"} provider-free; ledgerHits=${ledgerHits}; ledgerMisses=${ledgerMisses}; unresolved=${selectionDoc.assignmentState.unresolved.length}`);
};

// RESTORED-RESIDUAL EXACT SOLVER (2026-08-26). This is the provider-free seam used after a
// single hydrated verdict has been admitted. It is intentionally independent of the stale
// generic S15 continuation constants: every input is read and CAS-checked here, then the existing
// exact-assignment merge is used to add only the one sealed edge. No provider pool, adapter,
// ledger lookup, or adaptive frontier is entered by this mode.
const runRestoredResidualSolver = async () => {
  const rootPath = path.resolve(ROOT);
  const insideProject = (relative, label) => {
    const resolved = path.resolve(rootPath, String(relative || "").replaceAll("\\", "/"));
    if (resolved === rootPath || !resolved.startsWith(`${rootPath}${path.sep}`)) throw new Error(`${label} path escapes project`);
    return resolved;
  };
  const readJsonBound = (relative, label) => {
    const file = insideProject(relative, label);
    if (!fs.existsSync(file)) throw new Error(`${label} is missing`);
    try { return {file, value: JSON.parse(fs.readFileSync(file, "utf8"))}; }
    catch (error) { throw new Error(`${label} is not valid JSON: ${error.message}`); }
  };
  const requireSha = (value, label) => {
    const digest = lowerText(value);
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error(`${label} is missing or malformed`);
    return digest;
  };
  const planRelative = RESTORED_RESIDUAL_PLAN_PATH.replaceAll("\\", "/");
  const planBound = readJsonBound(planRelative, "restored residual plan");
  const planSha = sha256File(planBound.file).toLowerCase();
  if (planSha !== requireSha(RESTORED_RESIDUAL_SOLVER_PLAN_SHA256, "restored residual plan SHA")) throw new Error("restored residual plan CAS mismatch");
  const sealBound = readJsonBound(RESTORED_RESIDUAL_SOLVER_SEAL_PATH, "restored residual execution seal");
  const sealSha = sha256File(sealBound.file).toLowerCase();
  if (sealSha !== requireSha(RESTORED_RESIDUAL_SOLVER_SEAL_SHA256, "restored residual execution seal SHA")) throw new Error("restored residual execution seal CAS mismatch");
  const snapshotBound = readJsonBound(RESTORED_RESIDUAL_SOLVER_PARENT_SNAPSHOT_PATH, "restored residual parent snapshot");
  const snapshotSha = sha256File(snapshotBound.file).toLowerCase();
  if (snapshotSha !== requireSha(RESTORED_RESIDUAL_SOLVER_PARENT_SNAPSHOT_SHA256, "restored residual parent snapshot SHA")) throw new Error("restored residual parent snapshot CAS mismatch");
  const receiptBound = readJsonBound(RESTORED_RESIDUAL_SOLVER_RECEIPT_PATH, "restored residual hydration receipt");
  const receiptSha = sha256File(receiptBound.file).toLowerCase();
  if (receiptSha !== requireSha(RESTORED_RESIDUAL_SOLVER_RECEIPT_SHA256, "restored residual hydration receipt SHA")) throw new Error("restored residual hydration receipt CAS mismatch");
  const selectionsFile = path.resolve(SELECTIONS);
  const selectionsSha = sha256File(selectionsFile).toLowerCase();
  if (selectionsSha !== requireSha(RESTORED_RESIDUAL_SOLVER_SELECTIONS_SHA256, "restored residual selections SHA")) throw new Error("restored residual selections CAS mismatch");

  const plan = planBound.value;
  const seal = sealBound.value;
  const snapshot = snapshotBound.value;
  const receipt = receiptBound.value;
  const expectedBatch = lowerText(plan.batchHash);
  if (plan.kind !== "s15-restored-residual-dispatch-summary-v1" || plan.status !== "read-only-plan" || plan.stage !== "S15" || plan.episode !== EP || !/^[a-f0-9]{64}$/.test(expectedBatch)) throw new Error("restored residual plan is foreign, malformed, or not the current sealed batch");
  if (seal.kind !== "s15-restored-residual-execution-seal-v1" || seal.status !== "read-only-plan" || seal.stage !== "S15" || seal.episode !== EP || lowerText(seal.batchHash) !== expectedBatch || cleanText(seal.planIdentity) !== cleanText(plan.planIdentity) || lowerText(seal.parentPlanSha256) !== planSha) throw new Error("restored residual execution seal is foreign or drifted from the current plan");
  if (snapshot.kind !== "s15-parent-assignment-snapshot-v1" || snapshot.stage !== "S15" || snapshot.episode !== EP || lowerText(snapshot.currentBatchHash) !== expectedBatch || !/^[a-f0-9]{64}$/i.test(String(snapshot.parentAssignmentSha256 || ""))) throw new Error("restored residual parent snapshot is foreign or malformed");
  if (receipt.kind !== "s15-restored-residual-hydration-receipt-v1" || receipt.status !== "complete" || receipt.episode !== EP || lowerText(receipt.batchHash) !== expectedBatch || cleanText(receipt.planIdentity) !== cleanText(plan.planIdentity) || cleanText(receipt.executionIdentity) !== cleanText(seal.executionIdentity) || lowerText(receipt.parentSnapshotSha256) !== snapshotSha || lowerText(receipt.planSha256) !== planSha || receipt.providerCalls !== 0 || receipt.networkRequests !== 0 || receipt.transmissionOpened !== false) throw new Error("restored residual hydration receipt is foreign, stale, or not zero-egress");
  if (sheet.episode !== EP || lowerText(sheet.batchHash) !== expectedBatch || selectionDoc.episode !== EP || lowerText(selectionDoc.batchHash) !== expectedBatch) throw new Error("restored residual sealed inputs disagree on episode/batch identity");
  const [allocationId, candidateId] = String(RESTORED_RESIDUAL_SOLVER_UNIT).split("::");
  if (!allocationId || !candidateId) throw new Error("restored residual solver unit must be allocationId::candidateId");
  const units = Array.isArray(plan.units) ? plan.units.filter(row => String(row?.allocationId || "") === allocationId && String(row?.candidateId || "") === candidateId) : [];
  if (units.length !== 1) throw new Error(units.length ? "restored residual solver unit is ambiguous" : "restored residual solver unit is outside the sealed plan");
  const unit = units[0];
  if ((unit.evidenceSources || []).length || unit.evidenceValidation?.admissible === true) throw new Error("restored residual solver unit already has admissible plan evidence");
  if (String(receipt.allocationId) !== allocationId || String(receipt.candidateId) !== candidateId || lowerText(receipt.artifactHash) !== lowerText(unit.artifactHash) || String(receipt.reviewContract) !== String(unit.reviewContract) || lowerText(receipt.reviewAdmissibilityContractSha256) !== lowerText(unit.reviewAdmissibilityContractSha256) || lowerText(receipt.reviewExecutionContractSha256) !== lowerText(unit.reviewExecutionContractSha256) || lowerText(receipt.selectionProjectionSha256) !== lowerText(unit.selectionProjectionSha256)) throw new Error("restored residual hydration receipt does not bind the exact sealed unit");
  if (!Array.isArray(snapshot.parentResidual?.allocationIds) || !snapshot.parentResidual.allocationIds.includes(allocationId)) throw new Error("restored residual solver unit is outside the parent residual");
  const sidecarBound = readJsonBound(receipt.sourceSidecarPath, "restored residual verdict sidecar");
  if (sha256File(sidecarBound.file).toLowerCase() !== lowerText(receipt.sourceSidecarSha256) || sidecarBound.value.kind !== "s15-restored-residual-review-verdict-v1" || sidecarBound.value.admissible !== true || String(sidecarBound.value.executionIdentity) !== String(seal.executionIdentity)) throw new Error("restored residual verdict sidecar CAS or identity mismatch");
  if (lowerText(receipt.afterSelectionsSha256) !== selectionsSha) throw new Error("restored residual receipt does not bind the current selections checkpoint");
  const candidate = sheet.items?.[allocationId]?.candidates?.find(row => String(row?.id || "") === candidateId);
  if (!candidate || lowerText(candidate.reviewEvidence?.artifactSha256) !== lowerText(unit.artifactHash) || lowerText(candidate.reviewEvidence?.batchHash) !== expectedBatch) throw new Error("restored residual solver candidate/artifact/batch binding is missing or drifted");
  const verdictRows = Array.isArray(selectionDoc.candidateVerdicts?.[allocationId]) ? selectionDoc.candidateVerdicts[allocationId] : [];
  const verdict = verdictRows.find(row => String(row?.id || "") === candidateId && lowerText(row?.contentHash || row?.artifactHash) === lowerText(unit.artifactHash));
  if (!verdict || !verdict.selection || String(verdict.selection.pick || "") !== candidateId || String(verdict.reviewContract || "") !== String(unit.reviewContract) || lowerText(verdict.reviewAdmissibilityContractSha256) !== lowerText(unit.reviewAdmissibilityContractSha256) || lowerText(verdict.reviewExecutionContractSha256) !== lowerText(unit.reviewExecutionContractSha256) || lowerText(verdict.selectionProjectionSha256) !== lowerText(unit.selectionProjectionSha256)) throw new Error("restored residual solver requires the exact hydrated verdict");
  const assessed = assessS15StoredVerdict({verdict, candidate, item: sheet.items?.[allocationId], artifactHash: lowerText(unit.artifactHash), selected: false});
  if (assessed.admissible !== true) throw new Error(`restored residual hydrated verdict is not admissible (${assessed.reason || "unknown"})`);
  const graph = semanticPassGraph({[allocationId]: [verdict]}, [allocationId], {verifierExclusions: selectionDoc.verifierExclusions, defaultReviewContract: selectionDoc.reviewContractSha256 || REVIEW_CONTRACT_SHA256});
  const assignment = assignGlobally(graph.filter(row => row.eligible.length), {});
  if (!assignment.selections?.some(row => String(row?.name) === allocationId && String(row?.assetId) === candidateId)) throw new Error("restored residual exact hydrated edge was not accepted by the global reducer");
  const beforeProjection = s15ExactParentAssignmentProjection(selectionDoc);
  const beforeResidual = Array.isArray(selectionDoc.assignmentState?.unresolved) ? selectionDoc.assignmentState.unresolved.length : 0;
  const parentAssignmentSha = s15ExactParentAssignmentSha256(selectionDoc);
  const merged = mergeS15ExactAssignment({parentSelectionDoc: selectionDoc, currentSelectionDoc: selectionDoc, expectedParentAssignmentSha256: parentAssignmentSha, batchHash: sheet.batchHash, selectedEdges: [{allocationId, candidateId, artifactHash: unit.artifactHash, reviewContract: unit.reviewContract, sourceWorkId: unit.sourceWorkId || "", selection: verdict.selection}]});
  const afterProjection = s15ExactParentAssignmentProjection(merged.selectionDoc);
  const changedNames = new Set([...Object.keys(beforeProjection.assignmentState?.provisionalSelections || {}), ...Object.keys(afterProjection.assignmentState?.provisionalSelections || {}), ...Object.keys(beforeProjection.assignmentState?.unresolvedDetails || {}), ...Object.keys(afterProjection.assignmentState?.unresolvedDetails || {})]);
  for (const name of changedNames) if (name !== allocationId && JSON.stringify(beforeProjection.assignmentState?.provisionalSelections?.[name] || null) !== JSON.stringify(afterProjection.assignmentState?.provisionalSelections?.[name] || null)) throw new Error(`restored residual solver changed unrelated allocation ${name}`);
  const nextSelections = merged.selectionDoc;
  const serialized = `${JSON.stringify(nextSelections, null, 2)}\n`;
  const expectedAfterSha = crypto.createHash("sha256").update(serialized).digest("hex");
  if (sha256File(selectionsFile).toLowerCase() !== selectionsSha) throw new Error("restored residual selections CAS changed before merge");
  const selectionTemp = `${selectionsFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(selectionTemp, serialized);
  fs.renameSync(selectionTemp, selectionsFile);
  const afterSelectionsSha = sha256File(selectionsFile).toLowerCase();
  if (afterSelectionsSha !== expectedAfterSha) throw new Error("restored residual solver selections postimage hash mismatch");
  const result = {schemaVersion: 1, kind: "s15-restored-residual-solver-result-v1", episode: EP, stage: "S15", batchHash: sheet.batchHash, planPath: planRelative, planSha256: planSha, executionSealPath: RESTORED_RESIDUAL_SOLVER_SEAL_PATH.replaceAll("\\", "/"), executionSealSha256: sealSha, parentSnapshotPath: RESTORED_RESIDUAL_SOLVER_PARENT_SNAPSHOT_PATH.replaceAll("\\", "/"), parentSnapshotSha256: snapshotSha, hydrationReceiptPath: RESTORED_RESIDUAL_SOLVER_RECEIPT_PATH.replaceAll("\\", "/"), hydrationReceiptSha256: receiptSha, selectionsPath: path.relative(ROOT, selectionsFile).replaceAll("\\", "/"), selectionsBeforeSha256: selectionsSha, selectionsSha256: afterSelectionsSha, exactUnit: {allocationId, candidateId, artifactHash: lowerText(unit.artifactHash), reviewContract: unit.reviewContract, sourceWorkId: unit.sourceWorkId || ""}, residualBefore: beforeResidual, residualAfter: nextSelections.assignmentState.unresolved.length, admittedEdgeCount: merged.admittedEdges.length, admittedEdges: merged.admittedEdges.map(edge => ({allocationId: edge.allocationId, candidateId: edge.candidateId, artifactHash: edge.artifactHash, reviewContract: edge.reviewContract, sourceWorkId: edge.sourceWorkId})), providerCalls: 0, networkRequests: 0, transmissionOpened: false, adaptiveWidening: false, broadReplayForbidden: true, idempotent: merged.admittedEdges.every(edge => edge.alreadyPresent)};
  const resultFile = insideProject(RESTORED_RESIDUAL_SOLVER_RESULT_PATH, "restored residual solver result");
  const resultTemp = `${resultFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(resultFile), {recursive: true});
  fs.writeFileSync(resultTemp, `${JSON.stringify(result, null, 2)}\n`);
  fs.renameSync(resultTemp, resultFile);
  console.log(`llm_review_media: restored residual exact solver ${result.idempotent ? "reused" : "admitted"} ${allocationId}/${candidateId} provider-free; residual=${beforeResidual}->${result.residualAfter}; providerCalls=0; networkRequests=0; transmissionOpened=false`);
};

// RESTORED-RESIDUAL PROVIDER-FREE ACTION (2026-08-26). The residual planner can prove that a
// current ledger verdict is admissible and choose it in the partial assignment, even while other
// units still need external review. This mode is the canonical state-owner for that one exact
// action: it re-reads the sealed summary and current checkpoint, performs no provider/adapter
// work, and CAS-merges only the planner-emitted allocation/candidate edge.
const runRestoredResidualProviderFree = async () => {
  const insideProject = (relative, label) => {
    const resolved = path.resolve(ROOT, String(relative || "").replaceAll("\\", "/"));
    if (resolved === path.resolve(ROOT) || !resolved.startsWith(`${path.resolve(ROOT)}${path.sep}`)) throw new Error(`${label} path escapes project`);
    return resolved;
  };
  const readJsonBound = (relative, label) => {
    const file = insideProject(relative, label);
    if (!fs.existsSync(file)) throw new Error(`${label} is missing`);
    try { return {file, value: read(file)}; }
    catch (error) { throw new Error(`${label} is not valid JSON: ${error.message}`); }
  };
  const requireSha = (value, label) => {
    const digest = lowerText(value);
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error(`${label} is missing or malformed`);
    return digest;
  };
  const planRelative = RESTORED_RESIDUAL_PLAN_PATH.replaceAll("\\", "/");
  const planBound = readJsonBound(planRelative, "restored residual plan");
  const planSha = sha256File(planBound.file).toLowerCase();
  if (planSha !== requireSha(RESTORED_RESIDUAL_PROVIDER_FREE_PLAN_SHA256, "provider-free plan SHA")) throw new Error("provider-free plan CAS mismatch");
  const selectionsFile = path.resolve(SELECTIONS);
  const selectionsSha = sha256File(selectionsFile).toLowerCase();
  if (selectionsSha !== requireSha(RESTORED_RESIDUAL_PROVIDER_FREE_SELECTIONS_SHA256, "provider-free selections SHA")) throw new Error("provider-free selections CAS mismatch");
  let currentSelections;
  try { currentSelections = read(selectionsFile); }
  catch (error) { throw new Error(`provider-free selections are unreadable (${error.message})`); }
  if (currentSelections?.episode && currentSelections.episode !== EP) throw new Error("provider-free selections episode mismatch");
  const [allocationId, candidateId] = String(RESTORED_RESIDUAL_PROVIDER_FREE_UNIT).split("::");
  if (!allocationId || !candidateId || String(RESTORED_RESIDUAL_PROVIDER_FREE_UNIT).split("::").length !== 2) throw new Error("provider-free unit must be allocationId::candidateId");
  const applied = applyS15RestoredResidualProviderFree({
    plan: planBound.value,
    candidates: sheet,
    selectionDoc: currentSelections,
    episode: EP,
    batchHash: sheet.batchHash,
    action: {kind: "deterministic-assignment", allocationId, candidateId, artifactHash: planBound.value?.providerFreeActions?.find(row => String(row?.allocationId) === allocationId && String(row?.candidateId) === candidateId)?.artifactHash},
    lookupVerdictsByContent: input => lookupLedgerVerdictsByContent(ROOT, input),
  });
  const nextBytes = `${JSON.stringify(applied.selectionDoc, null, 2)}\n`;
  const nextSha = crypto.createHash("sha256").update(nextBytes).digest("hex").toLowerCase();
  const changed = nextSha !== selectionsSha;
  if (sha256File(selectionsFile).toLowerCase() !== selectionsSha) throw new Error("provider-free selections CAS changed before merge");
  if (changed) {
    const temp = `${selectionsFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp, nextBytes);
    try { fs.renameSync(temp, selectionsFile); }
    catch (error) { try { fs.rmSync(temp, {force: true}); } catch {} throw error; }
  }
  const result = {
    schemaVersion: 1,
    kind: "s15-restored-residual-provider-free-result-v1",
    episode: EP,
    stage: "S15",
    batchHash: sheet.batchHash,
    planPath: planRelative,
    planSha256: planSha,
    candidatesPath: path.relative(ROOT, CANDIDATES).replaceAll("\\", "/"),
    candidatesSha256: CURRENT_CANDIDATES_SHA256,
    selectionsPath: path.relative(ROOT, selectionsFile).replaceAll("\\", "/"),
    selectionsBeforeSha256: selectionsSha,
    selectionsSha256: changed ? sha256File(selectionsFile).toLowerCase() : selectionsSha,
    ...applied,
    selectionChanged: changed,
  };
  const resultFile = insideProject(RESTORED_RESIDUAL_PROVIDER_FREE_RESULT_PATH, "provider-free result");
  const resultTemp = `${resultFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(resultFile), {recursive: true});
  fs.writeFileSync(resultTemp, `${JSON.stringify(result, null, 2)}\n`);
  try { fs.renameSync(resultTemp, resultFile); }
  catch (error) { try { fs.rmSync(resultTemp, {force: true}); } catch {} throw error; }
  console.log(`llm_review_media: restored residual provider-free ${applied.idempotent ? "reused" : "admitted"} ${allocationId}/${candidateId}; residual=${applied.residualBefore}->${applied.residualAfter}; providerCalls=0; networkRequests=0; transmissionOpened=false`);
};

const run = async () => {
  if (RESTORED_RESIDUAL_PROVIDER_FREE_MODE) {
    await runRestoredResidualProviderFree();
    return;
  }
  if (RESTORED_RESIDUAL_SOLVER_MODE) {
    await runRestoredResidualSolver();
    return;
  }
  if (!ALL && !FRONTIER_ONLY) {
    if (NO_CANDIDATE_REVIEW_TRANSMISSION_AUTHORITY && !QUALIFICATION_FIXTURE_REVIEW_CONTEXT) {
      reviewMetrics.authorizationRequired = true;
      console.error("llm_review_media: authorization-required: no scoped candidate-review transmission authority is active; durable review work remains open and no provider dispatch will be attempted.");
      process.exit(76);
    }
    // The single-item diagnostic route must use the same scorer as --all.  The old
    // reviewItem() helper was removed when scoring and global assignment were split, but this
    // branch kept calling it; every --name invocation therefore failed before touching the ledger.
    // Score the beat, choose its strongest strict/tolerant result deterministically, and assemble
    // the exact same evidence-carrying selection that the --all reducer would produce.
    const scored = await scoreBeat(NAME);
    const result = scored.ok
      ? (() => {
        const passing = scored.scored.filter((row) => row.passesFloor);
        const tolerating = scored.scored.filter((row) => !row.passesFloor && row.passesTolerance);
        const pool = passing.length ? passing : tolerating;
        const winner = pool.slice().sort((a, b) => b.weighted - a.weighted || String(a.candidate.id).localeCompare(String(b.candidate.id)))[0];
        if (!winner) return { ok: false, name: NAME, error: `single-item review produced no selectable verdict for "${NAME}"` };
        const assembled = assembleSelection(scored, winner.candidate.id, passing.length ? "strict" : "tolerant");
        return {
          ok: true,
          name: NAME,
          pickId: assembled.pickId,
          selection: assembled.selection,
          candidateVerdicts: scored.candidateVerdicts,
          costUsd: scored.costUsd || 0,
          cacheHit: scored.cacheHit,
        };
      })()
      : scored;
    // FIX (2026-07-30): this used to exit with NO message at all on failure -- confirmed live,
    // debugging a genuine collision fix took far longer than it should have because `--name X`
    // failing gave zero indication of why, unlike --all's per-item failure log. Surface the same
    // reason --all already prints before exiting.
    if (!result.ok) { console.error(`llm_review_media: ${NAME}: ${result.error || result.fallback || "no reason recorded"}`); process.exit(result.fallback ? 3 : 1); }
    selectionDoc.items[NAME] = result.selection;
    if (result.candidateVerdicts?.length) {
      selectionDoc.candidateVerdicts = selectionDoc.candidateVerdicts || {};
      selectionDoc.candidateVerdicts[NAME] = result.candidateVerdicts;
    }
    flush();
    console.log(`llm_review_media: wrote selections.items["${NAME}"] (pick ${result.pickId}, cost $${Number(result.costUsd || 0).toFixed(6)}, cache=${result.cacheHit}). Run npm run history:review separately to independently verify this evidence.`);
    return;
  }

  const names = Object.entries(sheet.items || {}).filter(([, record]) => record.outcome === "selected").map(([name]) => name);
  if (LEDGER_RECONCILE_ONLY) {
    await runLedgerReconcile(names);
    return;
  }
  if (EXACT_SUCCESSOR_RECONCILIATION_MODE) {
    await runExactParentReconciliation(names);
    return;
  }
  // A source-successor frontier is authoritative even when a newly sourced allocation is not
  // yet marked selected in the historical candidate batch.  Derive its names from the sealed
  // exact scope (whose tuple/artifact checks already ran above), while preserving the legacy
  // selected-only filter for all non-successor frontier modes.
  const reviewNames = TRANSPORT_ONLY
  ? names.filter(name => transportRetryNames.has(name))
  : (FRONTIER_ONLY
    ? (EXACT_SUCCESSOR_BOUNDARY
      ? [...(exactReviewScope?.idsByName?.keys?.() || [])]
      : names.filter(name => exactReviewScope ? exactReviewScope.idsByName.has(name) : sparseFrontierNames.has(name)))
    : names);
  // A sealed exact continuation can be fully satisfied by hash-bound stored verdicts and
  // canonical exclusions.  Keep the active provider list empty, but continue through the
  // provider-free hydration/solver/selection assembly below.  Only the validated exact scope
  // can take this branch; a legacy/non-exact marker with no current names still fails closed.
  const exactEmptyFrontier = sealedExactFrontierMayProceedProviderFree({
    frontierOnly: FRONTIER_ONLY,
    scope: exactReviewScope,
    reviewNames,
  });
if (TRANSPORT_ONLY && !reviewNames.length) {
  console.error("llm_review_media: current transport retry marker has no valid current-batch beats; refusing a broad fallback review");
  process.exit(3);
}
  if (FRONTIER_ONLY && !reviewNames.length && !exactEmptyFrontier) {
    console.error("llm_review_media: current frontier marker has no valid current-batch beats; refusing a broad fallback review");
    process.exit(3);
  }
  if (exactEmptyFrontier) {
    console.error("llm_review_media: sealed exact S15 frontier has no active missing units; continuing provider-free through stored-verdict hydration and solver");
  }
  // Transmission authority is required only when this invocation has active provider work.  Defer
  // the check until after the exact summary is sealed so a drained, valid continuation can finish
  // provider-free even when its old egress capability has already closed.  Any active or non-exact
  // scope still fails closed with the original typed authorization result.
  if (NO_CANDIDATE_REVIEW_TRANSMISSION_AUTHORITY && !QUALIFICATION_FIXTURE_REVIEW_CONTEXT && !exactEmptyFrontier && !LEDGER_RECONCILE_ONLY) {
    reviewMetrics.authorizationRequired = true;
    console.error("llm_review_media: authorization-required: no scoped candidate-review transmission authority is active; durable review work remains open and no provider dispatch will be attempted.");
    process.exit(76);
  }
  const failures = [];
  let rateLimitBlocked = false;
  let totalCostUsd = 0;
  // Hydration follows the same sparse work frontier as provider review. Passing the full episode
  // list here turned a three-beat assignment/action retry into hundreds of ledger lookups and made
  // stale marker metadata appear to reopen broad work even though no provider call was required.
  // A targeted source-replenishment batch changes the candidate-sheet hash, but it does not
  // invalidate already-admitted verdicts for untouched candidates.  Hydrate those exact ledger
  // hits provider-free across the current selected plan before scoring only the newly acquired
  // candidate IDs.  The marker remains the authorization boundary; a missing/stale marker never
  // reaches this path.
  const ledgerHydrationNames = TARGETED_SOURCE_REPLENISHMENT_ONLY ? names : reviewNames;
  if (!exactReviewScope) await hydrateLedgerFrontier(ledgerHydrationNames);
  else await hydrateLedgerFrontier([...exactReviewScope.hydrationIdsByName.keys()], exactReviewScope.hydrationIdsByName);
  // A SELECTION IS A PICK; A VERDICT IS EVIDENCE. Kept apart deliberately: a beat can fail to yield
  // a pick and still have produced real, reviewed, semantically valid verdicts -- that is exactly
  // what a reuse-cap failure IS. Writing verdicts only alongside a winning pick threw away the
  // evidence that a downstream global selector needs to tell a scheduling conflict apart from a
  // genuine shortage of media, which is the difference between rescheduling and buying more footage.
  const recordVerdicts = (name, result) => {
    if (RESTORED_RESIDUAL_MODE) return;
    if (!result.candidateVerdicts?.length) return;
    selectionDoc.candidateVerdicts = selectionDoc.candidateVerdicts || {};
    if (!FRONTIER_ONLY) {
      selectionDoc.candidateVerdicts[name] = result.candidateVerdicts;
      return;
    }
    const prior = new Map((selectionDoc.candidateVerdicts[name] || []).map((row) => [row?.id, row]));
    for (const row of result.candidateVerdicts) if (row?.id) prior.set(row.id, row);
    selectionDoc.candidateVerdicts[name] = [...prior.values()];
  };
  // PHASE 1 -- SCORE. Judge every shortlisted candidate for every beat. No beat picks a winner here,
  // because a winner is only meaningful relative to the rest of the video.
  const scoredBeats = new Map();
  // Every beat that produced real scored rows, whether or not it yielded a pick. An expansion round
  // adds to these; a beat that failed on merit is exactly the kind one more judgement can rescue.
  const beatState = new Map();
  // A drained exact scope has no provider tasks and therefore must not be blocked by a shared
  // quota-lock probe.  Keep the preflight for every path that can actually dispatch.
  const quotaPreflightFailure = reviewNames.length && !LEDGER_RECONCILE_ONLY && !QUALIFICATION_FIXTURE_REVIEW_CONTEXT ? quotaLockPreflight() : null;
  if (quotaPreflightFailure) {
    console.error(`llm_review_media: ${quotaPreflightFailure.error}`);
    // Preserve the provider-deferred contract only for real provider-rate-limit results. A quota
    // ledger permission/lock outage is local infrastructure, not a provider cooldown; use its
    // dedicated exit code so the supervisor records blocked-infrastructure instead of inventing
    // a nextEligibleAt and retrying an unchanged permission failure.
    process.exitCode = quotaPreflightFailure.errorClass === "quota-state-unavailable" ? 74 : 3;
    return;
  }
  // Media reviews carry large inline payloads and share the provider's TPM/RPM budget.  Use the
  // dedicated media-review cap; the generic pool default (48) would launch dozens of calls before
  // the aggregate breaker can observe the first rate-limit responses.
  await runWithConcurrency(reviewNames, async (name) => {
    const targetedIds = FRONTIER_ONLY
      ? (exactReviewScope ? (exactReviewScope.idsByName.get(name) || []) : (sparseFrontierIdsByName.get(name) || null))
      : null;
    // An empty exact list is an explicit no-work state, not permission to score the broad pool.
    const result = await scoreBeat(name, FRONTIER_ONLY && exactReviewScope ? targetedIds : (targetedIds?.length ? targetedIds : null));
    totalCostUsd += result.costUsd || 0;
    if (result.results?.length) beatState.set(name, result);
    if (result.ok) scoredBeats.set(name, result);
    if (!result.ok) {
      failures.push(result);
      markTransportRetry(name, result);
      if (TRANSPORT_ONLY && !currentTransportFailure(result)) transportRetryNames.delete(name);
      if (result.rateLimitBlocked || result.errorClass === "rate-limit-predicted" || result.errorClass === "rate-limit") rateLimitBlocked = true;
      recordVerdicts(name, result);
      // SCRUB STALE selections.json ENTRY ON A GENUINE GAP (2026-07-31, stale-state incident
      // remediation, same class as resolve_review_gaps.mjs's scrub): a needsResourcing failure means
      // THIS pass found nothing usable for `name` -- but if an earlier pass (possibly under an
      // older, less-strict version of this tool) already wrote a winning pick for the same name,
      // that stale entry survives untouched here and reaches history:apply as a live selection with
      // no evidence it was ever re-validated against the current mediaType/window/relevance checks.
      // Confirmed live: hook_shot018_stock/item06_shot006_stock/item04_shot001_stock/
      // item04_shot005_stock/item01_shot003_stock all failed --apply's mediaType check on stale
      // picks that this pass correctly re-flagged as gaps. Delete so the item honestly falls back to
      // history:review's documented-miss bucket until shortlist_gaps.json's auto-widen resources it.
      // Exact successor review is a per-unit handoff.  Even a semantic miss must not scrub a
      // legacy/global selection entry while this path is deciding whether to emit its sidecar;
      // the sealed supervisor owns that state transition after an admissible verdict exists.
      if (!EXACT_SUCCESSOR_REVIEW_MODE && !RESTORED_RESIDUAL_MODE && result.needsResourcing && name in selectionDoc.items) delete selectionDoc.items[name];
      if (!RESTORED_RESIDUAL_MODE) flush();
      return;
    }
    if (TRANSPORT_ONLY) transportRetryNames.delete(name);
    recordVerdicts(name, result);
    if (!RESTORED_RESIDUAL_MODE) flush();
  }, MEDIA_REVIEW_LANES);
  if (!RESTORED_RESIDUAL_MODE) flush();

  if (RESTORED_RESIDUAL_MODE) {
    const unit = restoredResidualExecution.summary.units[0];
    const exactResult = beatState.get(unit.allocationId);
    const exactFailure = exactResult || failures.find(row => row?.name === unit.allocationId) || null;
    const exactVerdict = exactResult?.candidateVerdicts?.find(row => String(row?.id) === unit.candidateId && String(row?.contentHash || row?.artifactHash || "").toLowerCase() === String(unit.artifactHash).toLowerCase());
    if (!exactResult?.ok || !exactVerdict) {
      const transportFailure = currentTransportFailure(exactFailure) || isRateLimitFailure(exactFailure) || isNetworkTransportFailure(exactFailure);
      if (!transportFailure && exactVerdict?.passesFloor === false && exactVerdict?.passesTolerance === false) {
        try {
          persistExactSemanticMiss({name: unit.allocationId, candidate: sheet.items?.[unit.allocationId]?.candidates?.find(row => String(row?.id) === String(unit.candidateId)), reviewVerdict: exactVerdict, reviewSelection: exactVerdict.selection});
        } catch (error) {
          console.error(`llm_review_media: restored residual semantic miss could not be durably retired: ${error.message}`);
          process.exitCode = 3;
          return;
        }
      }
      const reason = String(exactFailure?.error || exactFailure?.fallback || exactFailure?.errorClass || "restored residual review did not produce an admissible verdict");
      console.error(`llm_review_media: restored residual ${unit.allocationId}/${unit.candidateId} ${transportFailure ? "deferred" : "failed closed"}: ${reason}`);
      process.exitCode = transportFailure ? 75 : (exactFailure?.fallback ? 3 : 1);
      return;
    }
    writeRestoredResidualVerdict({reviewVerdict: exactVerdict, reviewSelection: exactVerdict.selection});
    console.log(`llm_review_media: wrote restored residual verdict for ${unit.allocationId}/${unit.candidateId}; returning before broad assignment.`);
    return;
  }

  // EXACT SUCCESSOR REVIEW IS A PER-UNIT HANDOFF (2026-08-25). The sealed successor supervisor
  // asks for one concrete allocation/candidate verdict, not a new whole-episode assignment. Once
  // that current hash-bound semantic verdict is recorded, emit its immutable sidecar and stop before
  // the legacy graph can fail, mutate provisional/global assignment state, persist broad gaps, or
  // enter adaptive widening. A result below both the strict and tolerant floors remains a semantic
  // miss and therefore cannot produce an admissible sidecar.
  if (EXACT_SUCCESSOR_REVIEW_MODE) {
    const exactName = EXACT_SUCCESSOR_ALLOCATION_ID;
    const exactResult = beatState.get(exactName);
    const exactFailure = exactResult || failures.find(row => row?.name === exactName) || null;
    const exactVerdict = exactResult?.candidateVerdicts?.find(row => String(row?.id) === EXACT_SUCCESSOR_CANDIDATE_ID && String(row?.contentHash || row?.artifactHash || "").toLowerCase() === String(sheet.items?.[exactName]?.candidates?.find(candidate => String(candidate?.id) === EXACT_SUCCESSOR_CANDIDATE_ID)?.reviewEvidence?.artifactSha256 || "").toLowerCase());
    if (!exactResult?.ok || !exactVerdict) {
      // Preserve a provider/rate-limit transport result as the canonical sparse retry contract.
      // The exact branch returns before the ordinary whole-episode reducer, so it must carry the
      // same exit-75/defer signal itself; otherwise the supervisor terminalizes a transient call
      // with no semantic verdict and loses the retry lease.
      const transportFailure = currentTransportFailure(exactFailure) || isRateLimitFailure(exactFailure) || isNetworkTransportFailure(exactFailure);
      if (transportFailure) {
        markTransportRetry(exactName, exactFailure);
        persistTransportRetry();
        const reason = String(exactFailure?.error || exactFailure?.fallback || exactFailure?.errorClass || "exact successor provider transport deferred");
        console.error(`llm_review_media: exact successor ${exactName} deferred provider transport: ${reason}`);
        process.exitCode = 75;
        return;
      }
      if (exactVerdict?.passesFloor === false && exactVerdict?.passesTolerance === false) {
        try {
          persistExactSemanticMiss({name: exactName, candidate: sheet.items?.[exactName]?.candidates?.find(row => String(row?.id) === EXACT_SUCCESSOR_CANDIDATE_ID), reviewVerdict: exactVerdict, reviewSelection: exactVerdict.selection});
        } catch (error) {
          console.error(`llm_review_media: exact successor semantic miss could not be durably retired: ${error.message}`);
          process.exitCode = 3;
          return;
        }
      }
      const reason = String(exactResult?.error || exactResult?.fallback || "exact successor review did not produce an admissible semantic verdict");
      console.error(`llm_review_media: exact successor ${exactName} failed closed: ${reason}`);
      process.exitCode = exactResult?.fallback ? 3 : 1;
      return;
    }
    writeExactSuccessorSidecars({reviewVerdict: exactVerdict, reviewSelection: exactVerdict.selection});
    console.log(`llm_review_media: wrote exact successor verdict for ${exactName}/${EXACT_SUCCESSOR_CANDIDATE_ID}; returning before whole-episode phases.`);
    return;
  }

  // PHASE 2 -- ASSIGN. One deterministic pass over the whole video. No model call: it reads the
  // verdicts phase 1 just wrote and nothing else. A beat with no semantically valid candidate is a
  // real media gap and is reported as one; it must not make the schedulable remainder look broken,
  // so feasibility is proven over the beats that actually have something to schedule.
  const solve = () => {
    // beatState, not scoredBeats: a beat whose activated candidates all failed the floors yields no
    // pick, so it never reaches scoredBeats -- and until it appears in the graph the frontier cannot
    // see that it is starved, let alone that it still has candidates worth buying. It enters with
    // zero eligible candidates, so it can never affect the schedulable assignment; it is here only
    // so expansion can reach it. beatState's own contract already anticipates this: "a beat that
    // failed on merit is exactly the kind one more judgement can rescue".
    // A transport-only retry reuses the prior exact verdict graph for every untouched beat. It
    // must not require those beats to be rescored merely to participate in the global solve.
    // The same preservation rule applies to a semantic frontier: FRONTIER_ONLY activates a small
    // set of new candidate/beat pairs, but the solver still owns the complete current-batch graph.
    // Excluding untouched names here turns valid checkpoint verdicts into false
    // `review_not_completed` gaps and can discard a previously feasible partial assignment.
    const preservedVerdict = (name) => Array.isArray(selectionDoc.candidateVerdicts?.[name]) &&
      selectionDoc.candidateVerdicts[name].length > 0;
    const orderedNames = FRONTIER_ONLY
      ? names
      : names.filter((n) => scoredBeats.has(n) || beatState.has(n));
    const g = semanticPassGraph(selectionDoc.candidateVerdicts || {}, orderedNames, {
      verifierExclusions: selectionDoc.verifierExclusions,
      defaultReviewContract: selectionDoc.reviewContractSha256 || REVIEW_CONTRACT_SHA256,
    });
    const schedulable = g.filter((b) => b.eligible.length);
    const assignment = assignGlobally(schedulable, { reservedReuseOwners });
    // A BEAT WITH NOTHING ELIGIBLE IS ONLY A MEDIA GAP ONCE ITS RESERVOIR IS ACTUALLY SPENT
    // (2026-08-08). When every candidate was reviewed, "all of them failed" did mean the pool was
    // wrong. Under a budgeted frontier it no longer does: the K activated candidates can all fail
    // while the one asset that answers the beat sits unreviewed at position K+1, and the beat then
    // gets dropped from the graph and reported as needing re-sourcing -- re-sourcing that returns
    // the same pool, so the widen loop converges on a false corpus miss. Observed live: a beat whose
    // literal subject was in its own reservoir at position 4 under an initial budget of 3.
    //
    // So a starved beat holding unreviewed eligible candidates is handed to the frontier as binding,
    // exactly like a scheduling dead-end. It is the same question -- which unreviewed candidate is
    // worth paying to judge -- and planExpansion already carries the rationale for this case. Only
    // when expansion is genuinely exhausted does the beat report as a resourcing gap.
    const underReviewed = g
      .filter((b) => !b.eligible.length)
      .filter((b) => poolOf(b.name).some((c) => BUYABLE_STATES.has(c.state)))
      .map((b) => ({ beat: b.name, deadEndCount: 0, contestedHashes: [] }));
    if (!underReviewed.length) return { graph: g, schedulable, assignment };
    const binding = [...(assignment.bindingBeats || []), ...underReviewed];
    return {
      graph: g,
      schedulable,
      // The synthetic refusal exists to keep the expansion loop running while there is still
      // something worth buying. It must never survive as the verdict: once expansion is exhausted a
      // starved beat is a true media gap, reported as one, and the schedulable remainder is judged
      // on its own real assignment -- which is what assignmentOverSchedulable preserves.
      assignment: { ...assignment, status: "SEMANTIC_PASS_GRAPH_INFEASIBLE", bindingBeats: binding },
      assignmentOverSchedulable: assignment,
    };
  };

  // The full deterministic pool behind each beat, labelled by state. This is where the money is:
  // every UNREVIEWED_ELIGIBLE entry is a candidate already fetched, already materialized, already
  // proven usable by the model-free rules -- and simply never shown to a reviewer because the
  // initial budget was fixed at K before anything about the assignment was known.
  const poolOf = (name) => {
    const record = sheet.items?.[name];
    if (!record) return [];
    const byId = new Map();
    for (const c of record.candidates || []) { if (!byId.has(c.id) || (!hasArtifact(byId.get(c.id)) && hasArtifact(c))) byId.set(c.id, c); }
    const pool = [...byId.values()];
    const ineligible = new Map();
    for (const c of pool) {
      // A candidate history:strips already REFUSED (dead link, oversized, face-check) is genuinely
      // ineligible and carries its recorded reason. A candidate merely never offered a strip is
      // not -- see CANDIDATE_STATE.UNMATERIALIZED_ELIGIBLE.
      const reason = disqualify(record, c) || (c.reviewSkipped && !hasArtifact(c) ? c.reviewSkipped : null);
      if (reason) ineligible.set(c.id, reason);
    }
    return classifyCandidates({
      pool: pool.map((candidate) => ({
        ...candidate,
        // S14 already binds materialized bytes even before this frontier activates the pair. A
        // previously reviewed alias can provide the same hash as well. Provider ids/titles are
        // intentionally not used as content proof.
        contentIdentity: candidate.reviewEvidence?.artifactSha256 || knownContentByCandidateId.get(candidate.id) ||
          (/^library:[0-9a-f]{8,64}$/i.test(String(candidate.id || "")) ? candidate.id : null),
      })),
      verdicts: selectionDoc.candidateVerdicts?.[name] || [],
      attemptedNoVerdict: attemptedNoVerdictFor(name),
      ineligible,
      isMaterialized: hasArtifact,
    });
  };

  // ADAPTIVE REVIEW FRONTIER (2026-08-08). A fixed K-candidate review budget can leave the whole
  // video unschedulable while genuinely eligible candidates sit unreviewed in a pool that was
  // already paid for at fetch time. Rather than raise K for all 26 beats -- most of which were never
  // in conflict -- expand only the beats the solver actually dead-ended on, one candidate each,
  // recompute, and stop the moment the graph goes feasible. The loop lives in lib/review_frontier.mjs.
  // MATERIALIZE ON DEMAND, FOR THE SELECTED PAIR ONLY. The review stage does not download media --
  // that is history:strips' job, and duplicating it here would put a second, unaudited fetch path
  // inside the reviewer. Instead the frontier records exactly which candidate/beat pairs its
  // conflict analysis needs, and the materializer picks them up. Requesting is cheap and precise;
  // eagerly materializing every candidate would cost far more than the review calls it saves.
  const materializationRequests = [];
  // Run-local record of adaptive pairs that were genuinely attempted but yielded no scored row.
  // It is deliberately not persisted as a semantic verdict: transport/no-verdict is not evidence
  // that the media failed the semantic floor. Keeping it run-local prevents duplicate spend in the
  // current frontier while preserving a later transport-only retry on a fresh invocation.
  const adaptiveNoVerdictAttempts = new Map();
  const attemptedNoVerdictFor = (name) => adaptiveNoVerdictAttempts.get(name) || new Set();
  const markAdaptiveNoVerdictAttempt = (name, candidateId) => {
    const ids = attemptedNoVerdictFor(name);
    ids.add(candidateId);
    adaptiveNoVerdictAttempts.set(name, ids);
  };
  const reviewedCountFor = (name) => {
    const rows = beatState.get(name)?.results || [];
    const represented = new Set(rows.map((row) => String(row?.candidate?.id || "")).filter(Boolean));
    let count = rows.length;
    for (const candidateId of attemptedNoVerdictFor(name)) if (!represented.has(String(candidateId))) count += 1;
    return count;
  };
  /* S15_ADAPTIVE_RESULT_GUARD_START */
  function reconcileAdaptiveReviewPairResult({ name, prior, addition, summarize }) {
    const scoredWithContext = (result) => Array.isArray(result?.results) &&
      result.results.some((row) => row?.ok === true) &&
      result?.context && Array.isArray(result.context.candidates);
    const priorScored = scoredWithContext(prior);
    const additionScored = scoredWithContext(addition);

    // A result-bearing failure is still NO VERDICT. scoreBeatInternal deliberately preserves
    // failed provider attempts in results[] for transport diagnostics, but those rows carry no
    // semantic context and must never be summarized or merged as though they were scored evidence.
    if (!additionScored) {
      if (priorScored) return { status: "addition-no-verdict", result: prior, addedVerdict: false };
      const gap = addition && typeof addition === "object" ? addition : (prior && typeof prior === "object" ? prior : {});
      return {
        status: "gap-no-verdict",
        result: { ...gap, ok: false, name: gap.name || name, candidateVerdicts: [] },
        addedVerdict: false,
      };
    }

    // A failed/malformed prior cannot contribute rows or context to a successful expansion. The
    // successful addition is already a complete summarizeBeat result, so use it directly.
    if (!priorScored) return { status: "addition-only", result: addition, addedVerdict: true };

    // Only two genuinely scored, context-bearing results may enter the merge. This is the sole path
    // that dereferences context.candidates, so the undefined receiver from failed prior/addition
    // shapes is structurally unreachable.
    return {
      status: "merged",
      result: summarize({
        name,
        record: prior.record,
        results: [...prior.results, ...addition.results],
        context: {
          candidates: [...prior.context.candidates, ...addition.context.candidates],
          preclaimed: prior.context.preclaimed,
          skipped: prior.context.skipped,
          ineligible: prior.context.ineligible,
          ineligibleReason: prior.context.ineligibleReason,
          deferred: (prior.context.deferred || []).filter((candidate) => !addition.context.candidates.some((added) => added.id === candidate.id)),
        },
        costUsd: (prior.costUsd || 0) + (addition.costUsd || 0),
      }),
      addedVerdict: true,
    };
  }
  /* S15_ADAPTIVE_RESULT_GUARD_END */

  const reviewPair = async (exposure) => {
    if (exposure.materializationRequired) {
      materializationRequests.push({ name: exposure.beat, candidateId: exposure.candidateId, relevance: exposure.relevance, why: exposure.relief });
      console.log(`  ${exposure.beat} <- ${exposure.candidateId}: needs materialization before it can be reviewed`);
      return;
    }
    const addition = await scoreBeat(exposure.beat, [exposure.candidateId]);
    totalCostUsd += addition.costUsd || 0;
    const prior = beatState.get(exposure.beat);
    if (addition.rateLimitBlocked || addition.errorClass === "rate-limit-predicted" || addition.errorClass === "rate-limit") rateLimitBlocked = true;
    if (!addition.results?.length) {
      markTransportRetry(exposure.beat, addition);
      if (TRANSPORT_ONLY && !currentTransportFailure(addition)) transportRetryNames.delete(exposure.beat);
      console.error(`  ${exposure.beat}: ${exposure.candidateId} produced no verdict (${addition.error || addition.fallback || "no reason recorded"})`);
      return;
    }
    const reconciled = reconcileAdaptiveReviewPairResult({ name: exposure.beat, prior, addition, summarize: summarizeBeat });
    if (!reconciled.addedVerdict) {
      markAdaptiveNoVerdictAttempt(exposure.beat, exposure.candidateId);
      markTransportRetry(exposure.beat, addition);
      if (TRANSPORT_ONLY && !currentTransportFailure(addition)) transportRetryNames.delete(exposure.beat);
      if (!prior && reconciled.result) beatState.set(exposure.beat, reconciled.result);
      console.error(`  ${exposure.beat}: ${exposure.candidateId} produced no scored verdict (${addition.error || addition.fallback || addition.errorClass || "no reason recorded"})`);
      return;
    }
    if (TRANSPORT_ONLY) transportRetryNames.delete(exposure.beat);
    // Merge only when both sides contain genuine scored rows. A failed prior is not evidence and a
    // successful addition is already a complete beat result, so the guard above uses it directly.
    const merged = reconciled.result;
    beatState.set(exposure.beat, merged);
    if (merged.ok) scoredBeats.set(exposure.beat, merged); else scoredBeats.delete(exposure.beat);
    // RESCUING A BEAT MUST RETRACT ITS GAP. Expansion exists precisely to relieve a beat that
    // phase 1 could not fill, so the phase-1 failure is now superseded fact. Leaving it standing
    // reported a beat as needing re-sourcing in the same run that found and picked its media.
    if (merged.ok) { for (let i = failures.length - 1; i >= 0; i -= 1) if (failures[i].name === exposure.beat) failures.splice(i, 1); }
    recordVerdicts(exposure.beat, merged);
    flush();
  };

  // PRE-SPEND MANIFEST. Printed before any call is made, because "we widened the search" is not an
  // account of what was bought. Every line here is one paid judgement.
  const announce = ({ round, frontier: plan, judgmentsSpent }) => {
    const tier2 = plan.exposures.some((e) => e.tier === 2);
    console.log(`\nADAPTIVE REVIEW FRONTIER -- round ${round}/${MAX_EXPANSION_ROUNDS}, ${tier2 ? "TIER 2: the positive-relevance frontier is exhausted on the binding beats, so zero-lexical-relevance candidates are being put to the semantic reviewer" : "tier 1: positive-relevance candidates only"}`);
    console.log(`  bounds: <=${MAX_NEW_JUDGMENTS} new judgement(s)/run (${judgmentsSpent} spent), <=${MAX_REVIEWED_PER_BEAT} reviewed candidate(s)/beat`);
    for (const e of plan.exposures) {
      console.log(`  ${e.beat} <- ${e.candidateId}  relevance ${e.relevance}  tier ${e.tier ?? 1}  prior verdict: no  remote call: yes`);
      console.log(`      ${e.relief}`);
    }
  };

  const resolved = TRANSPORT_ONLY
    ? (() => {
        const current = solve();
        return {
          ...current,
          rounds: 0,
          judgments: 0,
          beatsExpanded: new Set(),
          frontier: {status: FRONTIER_STATUS.BOUNDS_EXHAUSTED, reason: "transport-only retry: semantic frontier is frozen"},
        };
      })()
    : (FRONTIER_ONLY || TARGETED_SOURCE_REPLENISHMENT_ONLY || LEDGER_MISS_ONLY || ASSIGNMENT_ACTION_ONLY || ACTION_ONLY || MATERIALIZATION_FOLLOWUP_ONLY || RECONCILIATION_ONLY)
      ? (() => {
          const current = solve();
          return {
            ...current,
            rounds: 0,
            judgments: 0,
            beatsExpanded: new Set(),
            frontier: {status: FRONTIER_STATUS.BOUNDS_EXHAUSTED, reason: FRONTIER_ONLY ? "exact S15 continuation: adaptive widening is disabled" : TARGETED_SOURCE_REPLENISHMENT_ONLY ? "targeted source replenishment: review only newly acquired candidate IDs" : MATERIALIZATION_FOLLOWUP_ONLY ? "materialization follow-up: review only the exact newly materialized pairs" : RECONCILIATION_ONLY ? "interrupted current-batch reconciliation: semantic widening is frozen" : ACTION_ONLY ? "action-only retry: semantic widening is frozen" : ASSIGNMENT_ACTION_ONLY ? "assignment-action-only retry: semantic widening is frozen" : "ledger-miss-only retry: semantic widening is frozen"},
          };
        })()
    : await resolveByExpansion({
        solve,
        poolOf,
        reviewedCountOf: reviewedCountFor,
        reviewPair,
        onRound: announce,
        mode: "positive",
      }, MEDIA_REVIEW_LANES);
  // Unwrap the synthetic refusal (see solve): the loop has stopped, so what remains is the real
  // assignment over the beats that genuinely have something to schedule.
  const { graph, schedulable, frontier } = resolved;
  const wholeGraphAssignment = resolved.assignment;
  const assignment = resolved.assignmentOverSchedulable || resolved.assignment;
  console.log(`\nglobal assignment over ${schedulable.length} schedulable beat(s): ${assignment.status} (${assignment.steps} step(s))`);
  if (resolved.rounds) console.log(`adaptive frontier: ${resolved.rounds} round(s), ${resolved.judgments} new judgement(s), ${resolved.beatsExpanded.size} beat(s) expanded, ${names.length - resolved.beatsExpanded.size} left at the initial budget`);

  // EXACT SOLVER CONTINUATION (2026-08-25). The graph above is intentionally rebuilt from the
  // complete current-batch verdict ledger so an exact edge can be evaluated against the parent
  // assignment. Its result is *not* a new whole-episode assignment: retain the durable parent
  // selections/provisional rows and merge only selected rows whose exact tuple belongs to the
  // sealed frontier. This branch must run before the normal incomplete reducer, whose `items = {}`
  // projection is correct for a fresh global pass but would erase unrelated parent allocations.
  if (EXACT_SUCCESSOR_SOLVER_MODE) {
    const frontierRows = Array.isArray(exactReviewScope?.activePairs) ? exactReviewScope.activePairs : [];
    const frontierByKey = new Map(frontierRows.map(row => [edgeKeyForSidecar(row), row]));
    const selectedEdges = [];
    for (const chosen of assignment.selections || []) {
      const row = frontierRows.find(candidate => String(candidate?.allocationId || "") === String(chosen?.name || "") && String(candidate?.candidateId || "") === String(chosen?.assetId || "") && String(candidate?.artifactHash || "").toLowerCase() === String(chosen?.contentHash || "").toLowerCase());
      if (!row || !frontierByKey.has(edgeKeyForSidecar(row))) continue;
      const scored = scoredBeats.get(chosen.name);
      let selection;
      if (partialSelectionNeedsStoredHydration(scored, chosen.assetId)) {
        const prior = selectionDoc.assignmentState?.provisionalSelections?.[chosen.name];
        const hydrated = hydrateStoredSelectionEvidence({
          name: chosen.name,
          pick: chosen.assetId,
          provisionalSelection: prior && prior.pick === chosen.assetId ? prior : null,
          verdictRows: selectionDoc.candidateVerdicts?.[chosen.name] || [],
        });
        if (!hydrated.ok) throw new Error(`exact successor selected ${chosen.name} without admissible stored verdict evidence: ${hydrated.reason}`);
        selection = hydrated.selection;
      } else {
        selection = assembleSelection(scored, chosen.assetId, chosen.reviewTier).selection;
      }
      selectedEdges.push({...row, selection});
    }
    if (!selectedEdges.length) {
      console.error("llm_review_media: exact solver found no newly admissible sealed-frontier edge to merge");
      process.exit(1);
    }
    const merged = mergeS15ExactAssignment({
      parentSelectionDoc: exactParentSelectionDoc,
      currentSelectionDoc: selectionDoc,
      expectedParentAssignmentSha256: EXACT_SUCCESSOR_PARENT_ASSIGNMENT_SHA256,
      batchHash: sheet.batchHash,
      selectedEdges,
    });
    selectionDoc = merged.selectionDoc;
    exactSolverAdmittedRows = merged.admittedEdges.map(edge => ({...edge}));
    flush();
    writeExactSuccessorSidecars();
    console.log(`llm_review_media: merged ${exactSolverAdmittedRows.length} exact frontier edge(s) into the durable parent assignment; unrelated allocations preserved.`);
    return;
  }

  for (const beat of graph) {
    if (beat.eligible.length) continue;
    // Beats that failed in phase 1 now stay in the graph so expansion can reach them, and they
    // already reported themselves there -- reporting again would double-count one gap as two.
    if (failures.some((f) => f.name === beat.name)) continue;
    // Sparse runs are deliberately incomplete. An untouched beat has no new review result in this
    // invocation, so preserve it as review_not_completed through unresolvedDetails instead of
    // manufacturing a semantic_exhausted gap outside the active frontier.
    if (!sparseReviewScopeContains(beat.name, {frontierOnly: FRONTIER_ONLY, reviewNames})) continue;
    failures.push({ ok: false, name: beat.name, needsResourcing: true, error: `no candidate for "${beat.name}" cleared the semantic floors among the ${beat.reviewed} reviewed -- this beat needs different media, not a different schedule` });
    if (beat.name in selectionDoc.items) delete selectionDoc.items[beat.name];
  }
  if (materializationRequests.length) {
    if (VERIFIER_REPAIR_ONLY_ARG) {
      console.error(`llm_review_media: verifier-repair encountered ${materializationRequests.length} missing artifact pair(s); refusing to emit a broader frontier`);
      process.exitCode = 75;
      return;
    }
    // An unmaterialized pair cannot produce a verdict, so a later round facing the same unrelieved
    // beat legitimately re-selects it. The request is a set of pairs to fetch, not a log of asks.
    const seen = new Set();
    const requestedPairs = materializationRequests.filter((r) => {
      const key = `${r.name} ${r.candidateId}`;
      return seen.has(key) ? false : (seen.add(key), true);
    });
    const requestFile = path.join(REVIEW_DIR, "frontier_expansion.json");
    fs.writeFileSync(requestFile, `${JSON.stringify({
      schemaVersion: 1,
      batchHash: sheet.batchHash,
      episode: EP,
      requestedBy: "llm_review_media.mjs adaptive review frontier",
      requestedAt: new Date().toISOString(),
      pairs: requestedPairs,
    }, null, 2)}\n`);
    console.error(`\nMATERIALIZATION REQUIRED: the conflict-directed frontier selected ${requestedPairs.length} candidate/beat pair(s) that have no review artifact yet.`);
    for (const r of requestedPairs) console.error(`  ${r.name} <- ${r.candidateId} (relevance ${r.relevance})`);
    console.error(`  recorded in ${path.relative(ROOT, requestFile)}; run npm run history:strips to materialize exactly these pairs, then re-run this stage.`);
  }

  const unresolvedGraphRows = graph.filter((beat) => !beat.eligible.length);
  if (wholeGraphAssignment.status !== "SEMANTIC_PASS_GRAPH_FEASIBLE" || unresolvedGraphRows.length || failures.length || transportRetryNames.size > 0) {
    // Fail closed and name the conflict. Never fall back to per-beat picking: that is the greedy
    // behaviour this stage exists to replace, and it would write an edit that violates the cap.
    for (const o of assignment.oversubscribedBeats || []) console.error(`  OVERSUBSCRIBED ${o.beat}: ${o.contestedBy.join("; ")}`);
    for (const s of assignment.starvedBeats || []) console.error(`  STARVED ${s.beat}: ${s.reason}`);
    for (const b of assignment.bindingBeats || []) console.error(`  BINDING ${b.beat}: dead-ended ${b.deadEndCount}x; refused by ${b.contestedHashes.map((h) => `${String(h.contentHash).slice(0, 20)} (${h.refusals}x)`).join(", ") || "no content identity -- no eligible candidate"}`);
    if (frontier && frontier.status !== FRONTIER_STATUS.EXPANDABLE) {
      // WHY THE FRONTIER STOPPED IS A DIFFERENT QUESTION FROM WHY THE GRAPH FAILED, and they demand
      // different responses: exhausted means buy media, bounds means raise a bound deliberately, and
      // relevance-blocked means a lexical filter is withholding candidates nobody has judged -- which
      // is a defect to diagnose, never a licence to start reviewing everything.
      console.error(`  REVIEW FRONTIER: ${frontier.status}${frontier.bound ? ` -- bound reached: ${frontier.bound}` : ""}`);
      if (frontier.reason) console.error(`    ${frontier.reason}`);
    }
    // Keep a deterministic, conflict-free checkpoint for the review evidence that is already
    // usable, but never put it in selectionDoc.items: that map is reserved for FINAL_SELECTED rows
    // and is the input consumed by history:apply. An unresolved beat can still displace a
    // provisional pick when the next candidate-widening pass completes the graph.
    const partial = assignPartial(schedulable, { reservedReuseOwners });
    const selectedNames = new Set(names);
    const provisional = Object.fromEntries(partial.selections.map(chosen => {
      const scored = scoredBeats.get(chosen.name);
      // Transport-only retries deliberately do not rescore untouched beats. Reuse the prior
      // hash-bound provisional selection for those rows; a newly reviewed row still goes through
      // the normal assembler below.
      if (partialSelectionNeedsStoredHydration(scored, chosen.assetId)) {
        const prior = selectionDoc.assignmentState?.provisionalSelections?.[chosen.name];
        // A sparse retry may preserve an old provisional row, or may select an exact current-batch
        // verdict for a beat whose newly targeted scored subset did not contain the global winner.
        // In either case, reassemble only from stored hash-bound winner/loser verdicts; never infer
        // rejected[] or reviewTier from the provisional summary and never reopen media here.
        const storedVerdicts = selectionDoc.candidateVerdicts?.[chosen.name] || [];
        const hydrated = hydrateStoredSelectionEvidence({
          name: chosen.name,
          pick: chosen.assetId,
          provisionalSelection: prior && prior.pick === chosen.assetId ? prior : null,
          verdictRows: storedVerdicts,
        });
        if (!hydrated.ok) throw new Error(`partial assignment selected ${chosen.name} without admissible stored verdict evidence: ${hydrated.reason}`);
        return [chosen.name, {...hydrated.selection, selectionState: "PROVISIONALLY_SELECTED"}];
      }
      const assembled = assembleSelection(scored, chosen.assetId, chosen.reviewTier);
      return [chosen.name, {...assembled.selection, selectionState: "PROVISIONALLY_SELECTED"}];
    }));
    const provisionalNames = new Set(Object.keys(provisional));
    const failureByName = new Map(failures.filter(f => f?.name).map(f => [f.name, f]));
    const classifyUnresolved = (name) => {
      const failure = failureByName.get(name), text = `${failure?.error || ""} ${failure?.fallback || ""}`;
      if (failure?.rateLimitBlocked || failure?.errorClass === "rate-limit" || failure?.errorClass === "rate-limit-predicted" || /\b429\b|rate[ -]?limit|quota.?exhaust/i.test(text)) return "provider_deferred";
      if (isNetworkTransportFailure(failure)) return "transport_deferred";
      if (failure?.needsResourcing) return "semantic_exhausted";
      if (failure?.errorClass) return "review_failed";
      if (partial.unresolved.includes(name)) return "global_assignment_conflict";
      return "review_not_completed";
    };
    // The partial artifact is an evidence checkpoint, so every current selected allocation must be
    // represented exactly once.  This prevents an interrupted fan-out from silently dropping an
    // unreviewed beat while still allowing the independent verifier to inspect the valid subset.
    const unresolvedNames = [...new Set([
      ...partial.unresolved,
      ...failures.map(f => f.name).filter(Boolean),
      ...names.filter(name => !provisionalNames.has(name)),
    ])].filter(name => selectedNames.has(name) && !provisionalNames.has(name)).sort();
    const unresolvedDetails = Object.fromEntries(unresolvedNames.map(name => {
      const failure = failureByName.get(name);
      return [name, {
        reason: classifyUnresolved(name),
        detail: String(failure?.error || failure?.fallback || "no final assignment was proven for this allocation").slice(0, 500),
      }];
    }));
    selectionDoc.items = {};
    const transportPending = transportRetryNames.size > 0;
    selectionDoc.assignmentState = {
      status: "INCOMPLETE",
      candidateBatchHash: sheet.batchHash,
      finalSelections: 0,
      provisionalSelections: provisional,
      unresolved: unresolvedNames,
      unresolvedDetails,
      coverage: {total: names.length, resolved: provisionalNames.size, unresolved: unresolvedNames.length},
      solverStatus: assignment.status,
      updatedAt: new Date().toISOString(),
    };
    flush();
    console.error(`llm_review_media: preserved ${partial.selections.length} provisional review selection(s); ${selectionDoc.assignmentState.unresolved.length} beat(s) remain unresolved and cannot be applied.`);
    console.error(`llm_review_media: ${assignment.status} -- refusing to write a selection set that cannot satisfy MAX_ASSET_REUSE ${MAX_ASSET_REUSE} / MIN_REUSE_GAP ${MIN_REUSE_GAP}.`);
    flush();
    // Assignment failure is itself a durable, typed gap.  Preserve it in the same
    // current-batch manifest as provider/semantic misses so the supervisor can make
    // one bounded, named recovery decision instead of repeatedly re-entering S15
    // with an empty shortlist_gaps.json.
    persistTransportRetry();
    persistResourcingGaps(failures, unresolvedNames.map((name) => ({
      name,
      reason: selectionDoc.assignmentState.unresolvedDetails[name]?.detail || "no final assignment was proven for this allocation",
      classification: selectionDoc.assignmentState.unresolvedDetails[name]?.reason || "review_not_completed",
    })));
    // A graph can add deterministic needs-resourcing rows after the actual
    // provider calls have failed.  Those synthetic rows do not carry the
    // transport classification, so relying only on `rateLimitBlocked` from
    // the first pass can incorrectly turn an all-rate-limited run into a
    // terminal semantic failure.  Keep this fail-closed: defer only when no
    // usable verdict was produced and every original signal is either an
    // explicit rate-limit result or contains the provider's bounded-rate
    // error text.  Mixed semantic/provider failures still remain a real
    // review failure.
    const rateLimitOnlyFailures = failures.length > 0 &&
      failures.every((f) => !f.results?.length) &&
      failures.every((f) => f.rateLimitBlocked || isRateLimitFailure(f) ||
        /\b429\b|rate[ -]?limit|quota.?exhaust/i.test(`${f?.error || ""} ${f?.fallback || ""}`));
    // A shared LocalAppData quota lock is infrastructure, not semantic review failure. On Windows
    // a sandboxed/parallel writer can surface the lock mkdir as EPERM; defer the whole pass so the
    // supervisor can retry under the real owner rather than terminalizing an empty review batch.
    const quotaLockFailure = (f) => /(?:EPERM|EACCES).*llm_gemini_usage\.json\.lock|llm quota state lock timed out/i.test(`${f?.error || ""} ${f?.fallback || ""}`);
    const materializationGap = (f) => /no materialized review artifact|run history:strips first/i.test(String(f?.error || ""));
    // A locked shared quota ledger can coexist with stale shortlist rows that simply have no
    // strip. Those rows are deterministic local gaps, not semantic/provider verdicts; they must
    // not turn an otherwise retryable quota-lock outage into a terminal S15 failure.
    const quotaLockOnlyFailures = failures.length > 0 &&
      failures.some(quotaLockFailure) &&
      failures.every((f) => !f.results?.length && (quotaLockFailure(f) || materializationGap(f)));
    // A pure reviewer transport outage is infrastructure, not semantic exhaustion.  Defer the
    // pass after bounded client cooldown/circuit handling; mixed semantic/provider failures remain
    // fail-closed so an incomplete review can never be mistaken for a provider outage.
    const providerTransportOnlyFailures = failures.length > 0 &&
      failures.every((f) => !f.results?.length) &&
      failures.every((f) => ["network", "provider-unavailable", "provider-error", "http-502", "http-503", "http-504"].includes(String(f?.errorClass || "").toLowerCase()) ||
        /fetch failed|timed? ?out|ECONNRESET|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|socket hang up|aborted/i.test(`${f?.error || ""} ${f?.fallback || ""}`));
    // Some provider adapters surface a typed network/rate result only on their nested attempt
    // rows, while the beat reducer carries a minimal failure object.  If the aggregate predicate
    // already proves this pass is transport/rate-only, backfill the sparse retry names before
    // exiting.  This keeps a cooldown from silently becoming a broad semantic replay on the next
    // supervisor poll, without classifying mixed semantic/provider failures as transport.
    if (rateLimitOnlyFailures || providerTransportOnlyFailures) {
      for (const failure of failures) {
        if (!failure?.name) continue;
        const classification = rateLimitOnlyFailures ? "rate-limit" : "network-transport";
        transportRetryNames.add(failure.name);
        transportRetryClasses.set(failure.name, classification);
      }
      persistTransportRetry();
    }
    if (rateLimitOnlyFailures || quotaLockOnlyFailures || providerTransportOnlyFailures || rateLimitBlocked || geminiCapacityCooling() || transportPending) process.exit(75);
    process.exit(1);
  }

  // PHASE 3 -- ASSEMBLE. Turn each chosen candidate into its evidence-carrying selection record.
  for (const chosen of assignment.selections) {
    const scored = scoredBeats.get(chosen.name);
    // A provider-free exact continuation may select a winner from the complete stored verdict
    // graph even though that candidate was not part of this invocation's active missing set.
    // Reassemble it from hash-bound verdict rows, exactly as the partial checkpoint path does;
    // never manufacture a final payload from the provisional summary.
    if (partialSelectionNeedsStoredHydration(scored, chosen.assetId)) {
      const prior = selectionDoc.assignmentState?.provisionalSelections?.[chosen.name];
      const hydrated = hydrateStoredSelectionEvidence({
        name: chosen.name,
        pick: chosen.assetId,
        provisionalSelection: prior && prior.pick === chosen.assetId ? prior : null,
        verdictRows: selectionDoc.candidateVerdicts?.[chosen.name] || [],
      });
      if (!hydrated.ok) throw new Error(`assignment selected ${chosen.name} without admissible stored verdict evidence: ${hydrated.reason}`);
      const selection = {...hydrated.selection};
      delete selection.selectionState;
      selectionDoc.items[chosen.name] = selection;
    } else {
      const assembled = assembleSelection(scored, chosen.assetId, chosen.reviewTier);
      selectionDoc.items[chosen.name] = assembled.selection;
    }
    const traded = chosen.concededTo ? ` (second choice; ${chosen.concededTo.preferredId} at ${chosen.concededTo.preferredWeighted.toFixed(1)} went elsewhere to keep the video schedulable)` : "";
    console.log(`  ${chosen.name}: pick ${chosen.assetId} at ${chosen.weighted.toFixed(1)}/100${traded}`);
  }
  selectionDoc.assignmentState = {
    status: "COMPLETE",
    candidateBatchHash: sheet.batchHash,
    finalSelections: assignment.selections.length,
    provisionalSelections: {},
    unresolved: [],
    unresolvedDetails: {},
    coverage: {total: names.length, resolved: assignment.selections.length, unresolved: 0},
    solverStatus: assignment.status,
    updatedAt: new Date().toISOString(),
  };
  if (TRANSPORT_ONLY) persistTransportRetry();
  flush();
  writeExactSuccessorSidecars();

  console.log(`\nllm_review_media: reviewed ${names.length - failures.length}/${names.length} items (total $${totalCostUsd.toFixed(4)}). Run npm run history:review separately to independently verify this evidence.`);
  // FEED needsResourcing INTO shortlist_gaps.json (2026-07-30, user-directed: "runs autonomously
  // next time making the correct decision without my input"). fetch_history_media.mjs already reads
  // shortlist_gaps.json and auto-widens (doubles the candidate cap, forces a re-search bypassing
  // unchanged-record reuse) for any beat named in it -- author_stock_shortlist.mjs already writes
  // shortlist-time collision gaps here. This was the missing half: a REVIEW-TIME quality gap (every
  // shortlisted candidate scored below even the tolerant floor) never reached this file, so the
  // exact same auto-widen machinery never fired for it -- a beat could fail review every single run
  // with no automatic path to more/different candidates. Merge review-time gaps in alongside
  // shortlist-time ones so the next `history:candidates` run picks up BOTH kinds automatically, no
  // human diagnosis required. Additive: never overwrites an existing gap entry for the same name.
  persistResourcingGaps(failures);
  if (failures.length) {
    console.error(`llm_review_media: ${failures.length} item(s) did not get a review this pass -- re-run --all to retry (already-reviewed items are unaffected, this only fills gaps):`);
    for (const f of failures) console.error(`  ${f.name}: ${f.error || f.fallback}`);
    process.exit(3);
  }
};

run().catch((error) => { console.error(`llm_review_media: ${error.message}`); process.exit(1); });
