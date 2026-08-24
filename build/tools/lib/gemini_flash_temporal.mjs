import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {runLlmTask} from "./llm_client.mjs";
import {mediaReviewTransmissionAuthority} from "./build_delegation.mjs";
import {providerBackoffSnapshot, recordProviderBackoff, reserveProviderDispatch, releaseProviderDispatch} from "./provider_rate_limits.mjs";
import {validateS15ProviderDispatchBoundary, validateS15ResolvedProvider} from "./s15_provider_dispatch_boundary.mjs";
import {
  buildTemporalFrameVerdictSchema,
  parseTemporalFrameVerdict,
  reduceTemporalFrameVerdicts,
  TEMPORAL_FRAME_VERDICT_REDUCER_VERSION,
  TEMPORAL_FRAME_VERDICT_REDUCER_CONTRACT,
} from "./temporal_frame_verdict.mjs";

export const GEMINI_FLASH_TEMPORAL_MODEL = "gemini-3.5-flash-lite";
export const GEMINI_FLASH_TEMPORAL_CONTRACT = "s15-temporal-fallback-v1";
export const GEMINI_FLASH_TEMPORAL_TASK = "temporal-frame-verdict-review";
// Keep semantic/schema inadmissibility isolated from the ordinary Gemini model quota state. A
// transport-successful response that repeatedly fails this exact temporal contract must circuit
// this model/contract lane, otherwise every unresolved video replays the same malformed-output
// cycle while healthy sibling capabilities remain idle.
export const GEMINI_FLASH_TEMPORAL_ENDPOINT = "s15-temporal-frame-contract";
export const GEMINI_FLASH_TEMPORAL_CAPABILITY_FILE = path.join("build", "runtime", "maintenance", "gemini_flash_temporal_capabilities.json");

/**
 * Build the provider-bound provenance for the exact Flash temporal fallback.
 *
 * The parent S15 route may still name Gemini Live because that is the route which
 * became unavailable.  That route metadata is useful lineage, but it must never
 * leak into the adapter request: the fallback is a distinct qualified model and
 * contract.  Keep the sealed unit fields from the parent while replacing the
 * provider identity and qualification with the current Flash qualification.
 */
export function buildGeminiFlashTemporalRouteProvenance({routeProvenance = null, qualification = null, fallbackReason = null} = {}) {
  const parent = routeProvenance && typeof routeProvenance === "object" && !Array.isArray(routeProvenance)
    ? routeProvenance
    : {};
  const qualificationFingerprint = String(
    qualification?.qualificationFingerprint
      || qualification?.probeSha256
      || "",
  ).trim() || null;
  const typedFallbackReason = String(
    fallbackReason
      || parent.fallbackReason
      || "",
  ).trim() || null;
  const providerProjectKeyBucket = String(
    qualification?.providerProjectKeyBucket
      || qualification?.projectKeyBucket
      || parent.actualProviderProjectKeyBucket
      || parent.providerProjectKeyBucket
      || "",
  ).trim() || null;
  return {
    ...parent,
    requestedCapability: "temporal-video-review",
    routeId: "direct-qualified-flash-temporal-adapter",
    requestedProvider: "gemini",
    requestedModel: GEMINI_FLASH_TEMPORAL_MODEL,
    adapterContractVersion: GEMINI_FLASH_TEMPORAL_CONTRACT,
    qualificationFingerprint,
    providerProjectKeyBucket,
    actualProviderProjectKeyBucket: providerProjectKeyBucket,
    actualQualificationFingerprint: qualificationFingerprint,
    fallbackReason: typedFallbackReason,
  };
}

// The injected llmTask used by fixture qualification tests may return only provider/model,
// while the production llm_client returns the complete resolved route.  Normalize both shapes at
// the temporal adapter boundary so authoritative S15 evidence always carries the exact temporal
// capability, contract, resolved identity, key bucket and qualification binding.
function temporalAuthoredByFromResult(result, routeProvenance, transmissionAuthority = null) {
  const observed = result?.authoredBy && typeof result.authoredBy === "object" ? result.authoredBy : {};
  const provider = String(observed.actualResolvedProvider || result?.routeProvenance?.actualResolvedProvider || observed.actualProvider || observed.provider || routeProvenance?.requestedProvider || "gemini").trim().toLowerCase();
  const model = String(observed.actualResolvedModel || result?.routeProvenance?.actualResolvedModel || observed.actualModel || observed.model || routeProvenance?.requestedModel || GEMINI_FLASH_TEMPORAL_MODEL).trim();
  const fingerprint = String(observed.actualQualificationFingerprint || result?.routeProvenance?.actualQualificationFingerprint || observed.qualificationFingerprint || routeProvenance?.qualificationFingerprint || "").trim() || null;
  const bucket = String(observed.actualProviderProjectKeyBucket || result?.routeProvenance?.actualProviderProjectKeyBucket || observed.providerProjectKeyBucket || routeProvenance?.providerProjectKeyBucket || "").trim() || null;
  return {
    ...observed,
    ...routeProvenance,
    provider,
    model,
    requestedProvider: routeProvenance?.requestedProvider || observed.requestedProvider || null,
    requestedModel: routeProvenance?.requestedModel || observed.requestedModel || null,
    actualResolvedProvider: provider,
    actualResolvedModel: model,
    actualQualificationFingerprint: fingerprint,
    actualProviderProjectKeyBucket: bucket,
    providerProjectKeyBucket: bucket,
    transmissionAuthority: observed.transmissionAuthority || transmissionAuthority || null,
  };
}

// Temporal adapters are a capability boundary. A missing/empty adapter result is an unavailable
// temporal lane, never a JavaScript exception and never a semantic verdict. Keep this normalizer
// shared with the caller so a direct Live adapter and the Flash frame adapter cannot leak null into
// the S15 worker, which would otherwise abort unrelated image work in the same batch.
export function normalizeTemporalReviewResult(result, {
  contract = GEMINI_FLASH_TEMPORAL_CONTRACT,
  model = GEMINI_FLASH_TEMPORAL_MODEL,
  errorClass = "temporal-review-unavailable",
  error = "temporal review adapter returned no result",
} = {}) {
  if (result && typeof result === "object" && !Array.isArray(result) && Object.keys(result).length > 0) return result;
  return {fallback: true, retryable: true, errorClass, error, contract, model};
}

export function temporalReviewRequired({isVideo = false, actionRequired = false} = {}) {
  return Boolean(isVideo && actionRequired);
}

export function temporalFlashFallbackRequired({liveMatchesPlan = false, liveQualified = false, liveTransportDeferred = false} = {}) {
  // A healthy Live lane is irrelevant when the exact S15 dispatch summary selected direct
  // Flash-Lite (or another non-Live route). The worker must still enter the selected Flash lane.
  return Boolean(!liveMatchesPlan || !liveQualified || liveTransportDeferred);
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

export function loadGeminiFlashTemporalQualification(root = process.cwd()) {
  const doc = readJson(path.join(root, GEMINI_FLASH_TEMPORAL_CAPABILITY_FILE));
  const model = doc?.models?.[GEMINI_FLASH_TEMPORAL_MODEL] || doc?.model;
  if (!doc || !model || model.status !== "qualified" || model.model !== GEMINI_FLASH_TEMPORAL_MODEL || model.contract !== GEMINI_FLASH_TEMPORAL_CONTRACT) return null;
  if (model.reducerVersion !== TEMPORAL_FRAME_VERDICT_REDUCER_VERSION) return null;
  return model;
}

export function geminiFlashTemporalLaneState(root = process.cwd(), {episode, purpose = "candidate-review", now = Date.now()} = {}) {
  const authority = mediaReviewTransmissionAuthority(root, {episode, purpose, provider: "gemini"});
  const qualification = loadGeminiFlashTemporalQualification(root);
  const circuit = providerBackoffSnapshot(root, {
    provider: "gemini",
    model: GEMINI_FLASH_TEMPORAL_MODEL,
    endpoint: GEMINI_FLASH_TEMPORAL_ENDPOINT,
    nowMs: now,
  });
  const checkedAt = qualification?.checkedAt ? Date.parse(qualification.checkedAt) : NaN;
  const fresh = Number.isFinite(checkedAt) && checkedAt <= now && now - checkedAt <= 30 * 24 * 60 * 60 * 1000;
  return {
    model: GEMINI_FLASH_TEMPORAL_MODEL,
    contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
    reducerVersion: TEMPORAL_FRAME_VERDICT_REDUCER_VERSION,
    qualified: Boolean(authority && qualification && fresh && !circuit.modelCooling),
    qualification,
    transmissionAuthorized: Boolean(authority),
    transmissionAuthority: authority,
    nextEligibleAt: circuit.nextEligibleAt,
    reason: !authority ? "transmission-authorization-required" : !qualification ? "flash-temporal-qualification-required" : !fresh ? "flash-temporal-qualification-stale" : circuit.modelCooling ? "temporal-contract-circuited" : null,
  };
}

function circuitTemporalContract(root, {reason = "temporal contract output was inadmissible", now = Date.now()} = {}) {
  return recordProviderBackoff(root, {
    provider: "gemini",
    model: GEMINI_FLASH_TEMPORAL_MODEL,
    endpoint: GEMINI_FLASH_TEMPORAL_ENDPOINT,
    scope: "project-model-endpoint",
    classification: "rate-limited",
    retryAfterMs: 15 * 60 * 1000,
    source: "temporal-contract-admissibility-circuit",
    confidence: "observed",
    observedAt: new Date(now).toISOString(),
    reason,
  });
}

function frameBindingDigest(frames) {
  return crypto.createHash("sha256").update(JSON.stringify((frames || []).map(frame => ({
    frameIndex: frame.frameIndex,
    timestampSec: frame.timestampSec,
    frameHash: frame.frameHash,
  })))).digest("hex");
}

function buildPrompt({frames, semanticRequirement = "", systemText = ""} = {}) {
  const manifest = (frames || []).map(frame => ({
    frameIndex: Number(frame.frameIndex),
    timestampSec: Number(frame.timestampSec),
    frameHash: String(frame.frameHash || ""),
  }));
  return {
    systemText: `${systemText}\nThis is the bounded ${GEMINI_FLASH_TEMPORAL_CONTRACT} fallback. Judge each supplied frame independently. Return strict JSON matching the supplied schema. Return one row for every repository frameIndex. Never return timestamps, hashes, candidate ids, or action-window boundaries.`.trim(),
    userText: `${semanticRequirement}\nRepository-owned ordered frame manifest:\n${JSON.stringify(manifest)}`,
  };
}

/**
 * Run the exact Flash-Lite temporal fallback. This lane is never selected unless a current,
 * repeated qualification record and scoped Gemini transmission authority are both present.
 */
export async function runGeminiFlashTemporalReview({
  root = process.cwd(),
  episode,
  purpose = "candidate-review",
  frames = [],
  semanticRequirement = "",
  systemText = "",
  qualificationProbe = false,
  routeProvenance = null,
  llmTask = runLlmTask,
} = {}) {
  // Qualification is a tightly-scoped transport/contract probe. It may bypass the
  // *qualification record* because it is the operation that creates that record, but it
  // may never bypass the exact media-transmission authority check.
  const authority = mediaReviewTransmissionAuthority(root, {episode, purpose, provider: "gemini"});
  const lane = qualificationProbe
    ? {
      ...geminiFlashTemporalLaneState(root, {episode, purpose}),
      qualified: Boolean(authority),
      transmissionAuthorized: Boolean(authority),
      transmissionAuthority: authority,
      reason: authority ? null : "transmission-authorization-required",
    }
    : geminiFlashTemporalLaneState(root, {episode, purpose});
  if (!lane.qualified) return {fallback: true, retryable: true, errorClass: lane.reason || "temporal-flash-unavailable", contract: GEMINI_FLASH_TEMPORAL_CONTRACT, model: GEMINI_FLASH_TEMPORAL_MODEL};
  if (!Array.isArray(frames) || frames.length === 0) return {fallback: true, retryable: false, errorClass: "temporal-frame-packet-invalid", error: "Flash temporal review requires an ordered frame packet", contract: GEMINI_FLASH_TEMPORAL_CONTRACT};

  // Recheck and claim the exact model+contract at the provider-dispatch boundary. The lane state
  // above is intentionally read-only and can race with a sibling worker that is still in flight.
  // This durable lease closes that TOCTOU window: a sibling already holding a lease may finish,
  // but any NEW caller after the first inadmissible response records the circuit is rejected before
  // llmTask is entered. The endpoint/contract key keeps this circuit local to temporal work so image
  // lanes remain schedulable.
  const dispatch = reserveProviderDispatch(root, {
    provider: "gemini",
    model: GEMINI_FLASH_TEMPORAL_MODEL,
    endpoint: GEMINI_FLASH_TEMPORAL_ENDPOINT,
    contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
  });
  if (!dispatch.acquired) {
    return {
      fallback: true,
      retryable: false,
      errorClass: "temporal-contract-circuited",
      error: "temporal model+contract lane is circuited; no new dispatch permitted",
      nextEligibleAt: dispatch.nextEligibleAt || null,
      contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
      model: GEMINI_FLASH_TEMPORAL_MODEL,
    };
  }

  // Canonicalize at the last boundary before the injected provider adapter.  This
  // is deliberately after the circuit/lease check and after loading the current
  // Flash qualification, so a stale Live route can never be transmitted as Flash
  // (or vice versa), while the exact parent seal/unit identity remains intact.
  const flashRouteProvenance = buildGeminiFlashTemporalRouteProvenance({
    routeProvenance,
    qualification: lane.qualification,
  });
  const lowerBoundary = validateS15ProviderDispatchBoundary({root, routeProvenance: flashRouteProvenance});
  if (!lowerBoundary.ok) {
    releaseProviderDispatch(root, dispatch.dispatchId);
    return {fallback: true, retryable: false, errorClass: lowerBoundary.errorClass, error: lowerBoundary.reason, contract: GEMINI_FLASH_TEMPORAL_CONTRACT, model: GEMINI_FLASH_TEMPORAL_MODEL};
  }
  const prompt = buildPrompt({frames, semanticRequirement, systemText});
  const media = frames.map(frame => ({mimeType: String(frame.mimeType || "image/jpeg"), base64: String(frame.base64 || "")}));
  let result;
  try {
    result = normalizeTemporalReviewResult(await llmTask(root, GEMINI_FLASH_TEMPORAL_TASK, {
      systemText: prompt.systemText,
      userText: prompt.userText,
      media,
      jsonMode: true,
      responseJsonSchema: buildTemporalFrameVerdictSchema({frameCount: frames.length}),
      episode,
      transmissionPurpose: purpose,
      disableCache: true,
      routeProvenance: flashRouteProvenance,
    }), {
      contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
      model: GEMINI_FLASH_TEMPORAL_MODEL,
    });
  } finally {
    // A killed worker leaves only the bounded TTL lease; normal completion releases immediately.
    releaseProviderDispatch(root, dispatch.dispatchId);
  }
  const temporalAuthoredBy = temporalAuthoredByFromResult(result, flashRouteProvenance, lane.transmissionAuthority);
  if (result?.fallback) return {...result, contract: GEMINI_FLASH_TEMPORAL_CONTRACT, model: GEMINI_FLASH_TEMPORAL_MODEL};
  const resolved = validateS15ResolvedProvider({
    boundary: lowerBoundary,
    actual: {
      actualResolvedProvider: temporalAuthoredBy.actualResolvedProvider,
      actualResolvedModel: temporalAuthoredBy.actualResolvedModel,
      qualificationFingerprint: temporalAuthoredBy.actualQualificationFingerprint,
      providerProjectKeyBucket: temporalAuthoredBy.actualProviderProjectKeyBucket,
      routeProvenance: temporalAuthoredBy,
    },
  });
  if (!resolved.ok) return {fallback: true, retryable: false, errorClass: resolved.errorClass, error: resolved.reason, contract: GEMINI_FLASH_TEMPORAL_CONTRACT, model: GEMINI_FLASH_TEMPORAL_MODEL, authoredBy: temporalAuthoredBy};

  // A sibling may have crossed the inadmissibility threshold while this request was in flight.
  // Do not admit a now-untrusted response or turn it into a replacement/retry request; surface a
  // typed lane-local circuit result instead. This is deliberately after the lease release so the
  // state cannot retain a completed call as active work.
  const postDispatchLane = geminiFlashTemporalLaneState(root, {episode, purpose});
  if (postDispatchLane.reason === "temporal-contract-circuited") {
    return {
      fallback: true,
      retryable: false,
      errorClass: "temporal-contract-circuited-in-flight",
      error: "temporal model+contract lane was circuited while this dispatch was in flight",
      nextEligibleAt: postDispatchLane.nextEligibleAt || null,
      contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
      model: GEMINI_FLASH_TEMPORAL_MODEL,
      authoredBy: temporalAuthoredBy,
    };
  }

  let judgments;
  try {
    judgments = parseTemporalFrameVerdict(result.text, {frameCount: frames.length});
  } catch (error) {
    const circuit = circuitTemporalContract(root, {reason: error.message});
    return {fallback: true, retryable: false, errorClass: error.code || "temporal-frame-verdict-invalid", error: error.message, nextEligibleAt: circuit.modelEligibleAt, contract: GEMINI_FLASH_TEMPORAL_CONTRACT, model: GEMINI_FLASH_TEMPORAL_MODEL, authoredBy: temporalAuthoredBy};
  }
  let reduced;
  try {
    reduced = reduceTemporalFrameVerdicts({frames, judgments, contract: TEMPORAL_FRAME_VERDICT_REDUCER_CONTRACT});
  } catch (error) {
    return {fallback: true, retryable: false, errorClass: "temporal-reducer-invalid", error: error.message, contract: GEMINI_FLASH_TEMPORAL_CONTRACT, model: GEMINI_FLASH_TEMPORAL_MODEL, authoredBy: temporalAuthoredBy};
  }
  // Recheck after parsing/reduction as well as before parsing. Another in-flight worker can
  // circuit the lane between those awaits; admitting a response that completes after that point
  // would turn the circuit into a soft advisory and allow retry amplification on the same lane.
  const finalDispatchLane = geminiFlashTemporalLaneState(root, {episode, purpose});
  if (finalDispatchLane.reason === "temporal-contract-circuited") {
    return {
      fallback: true,
      retryable: false,
      errorClass: "temporal-contract-circuited-in-flight",
      error: "temporal model+contract lane was circuited while this dispatch was in flight",
      nextEligibleAt: finalDispatchLane.nextEligibleAt || null,
      contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
      model: GEMINI_FLASH_TEMPORAL_MODEL,
      authoredBy: temporalAuthoredBy,
    };
  }
  const actionWindow = reduced.actionWindow;
  if (!actionWindow) {
    // A parsed response that cannot produce the required action window is still an
    // inadmissible temporal-contract result.  Treat it like the schema-invalid path:
    // circuit this exact model+contract lane and return non-retryable evidence so the
    // S15 worker cannot replay the same transport-successful/no-window response.
    const circuit = circuitTemporalContract(root, {
      reason: `temporal reducer produced no admissible action window (semanticFrames=${reduced.semanticCount}; actionFrames=${reduced.actionCount}; positiveFrames=${reduced.positiveCount})`,
    });
    return {
      fallback: true,
      retryable: false,
      errorClass: "temporal-contract-circuited",
      error: "temporal contract produced no admissible action window",
      nextEligibleAt: circuit.modelEligibleAt,
      ok: false,
      reduced,
      observation: judgments,
      contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
      model: GEMINI_FLASH_TEMPORAL_MODEL,
      reducerVersion: TEMPORAL_FRAME_VERDICT_REDUCER_VERSION,
      frameBindingDigest: frameBindingDigest(frames),
      authoredBy: temporalAuthoredBy,
      transmissionAuthority: lane.transmissionAuthority,
    };
  }
  return {
    ok: true,
    reduced: {
      ...reduced,
      actionVisibleFrom: actionWindow.from,
      actionVisibleUntil: actionWindow.until,
      positiveFrameIndices: actionWindow.frameIndices,
      frameHashes: actionWindow.frameIndices.map(index => frames.find(frame => frame.frameIndex === index)?.frameHash).filter(Boolean),
      contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
      reducerVersion: TEMPORAL_FRAME_VERDICT_REDUCER_VERSION,
    },
    observation: judgments,
    contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
    model: GEMINI_FLASH_TEMPORAL_MODEL,
    reducerVersion: TEMPORAL_FRAME_VERDICT_REDUCER_VERSION,
    frameBindingDigest: frameBindingDigest(frames),
    authoredBy: temporalAuthoredBy,
    transmissionAuthority: lane.transmissionAuthority,
  };
}
