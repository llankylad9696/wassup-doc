import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {GoogleGenAI, Modality} from "@google/genai";
import {loadEnv, credential} from "./env.mjs";
import {quotaBucketId, quotaHeadroom, reserveIfAvailable, recordCall, releaseReservation} from "./llm_rate_tracker.mjs";
import {mediaReviewTransmissionAuthority} from "./build_delegation.mjs";
import {providerBackoffSnapshot, recordProviderBackoff} from "./provider_rate_limits.mjs";
import {temporalAuthoritativeProvenanceValid, validateSealedReviewCapability} from "./llm_client.mjs";
import {
  buildGeminiLiveTemporalRequest,
  validateTemporalObservation,
  reduceTemporalObservation,
  GEMINI_LIVE_TEMPORAL_CONTRACT,
  TEMPORAL_TOOL_NAME,
} from "./gemini_live_temporal.mjs";
import {dispatchUnitMatchesSummary} from "./s15_exact_review_scope.mjs";
import {validateS15ProviderDispatchBoundary} from "./s15_provider_dispatch_boundary.mjs";
import {validate as validateJsonSchema} from "./schema_check.mjs";
import {redactSecretText} from "./secret_redaction.mjs";
import {createGeminiAdmission} from "./gemini_admission.mjs";
import {geminiKeyFingerprint} from "./gemini_key_loader.mjs";

export const GEMINI_LIVE_CAPABILITY_FILE = path.join("build", "runtime", "maintenance", "gemini_live_capabilities.json");
export const GEMINI_LIVE_ENDPOINT = "live";
// Keep semantic/schema inadmissibility separate from ordinary websocket quota cooldowns. A
// transport-successful Live response that cannot satisfy this exact temporal contract must not
// replay the same malformed/no-window cycle across the entire recovery frontier.
export const GEMINI_LIVE_TEMPORAL_ENDPOINT = "s15-live-temporal-contract";
export const GEMINI_LIVE_UNKNOWN_QUOTA_COOLDOWN_MS = 15 * 60 * 1000;

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

export function geminiLiveModelConfig(root = process.cwd()) {
  const routing = readJson(path.join(root, "build", "config", "llm_routing.json"));
  const spec = routing?.geminiLive;
  const preferredModel = String(spec?.preferredModel || "").trim();
  const fallbackModels = Array.isArray(spec?.fallbackModels) ? spec.fallbackModels.map(value => String(value || "").trim()).filter(Boolean) : [];
  const models = [...new Set([preferredModel, ...fallbackModels].filter(Boolean))];
  const limits = spec?.limits;
  if (!preferredModel || !models.length || !limits || Number(limits.tpm) <= 0
    || !Number.isFinite(Number(spec?.qualificationFreshDays)) || Number(spec.qualificationFreshDays) <= 0) return null;
  return {preferredModel, fallbackModels: models.filter(model => model !== preferredModel), models, limits: {...limits}, qualificationFreshDays: Number(spec.qualificationFreshDays), videoReviewFallback: spec.videoReviewFallback || null};
}

export function geminiLiveModels(root = process.cwd()) {
  return geminiLiveModelConfig(root)?.models || [];
}

export const GEMINI_LIVE_MODEL = geminiLiveModels()[0] || "";

/**
 * A qualification record is deliberately separate from the model catalogue. A listed model or
 * API key is not enough to open the temporal lane; the record must prove the current model,
 * function-call contract, and repository reducer were exercised together.
 */
export function loadGeminiLiveQualification(root = process.cwd(), modelName = GEMINI_LIVE_MODEL) {
  const doc = readJson(path.join(root, GEMINI_LIVE_CAPABILITY_FILE));
  const model = doc?.models?.[modelName] || (modelName === GEMINI_LIVE_MODEL ? doc?.model : null);
  if (!geminiLiveModels(root).includes(modelName) || !doc || !model || model.status !== "qualified" || model.model !== modelName || model.contract !== GEMINI_LIVE_TEMPORAL_CONTRACT) return null;
  return model;
}

export function geminiLiveLaneState(root = process.cwd(), {episode, purpose = "candidate-review", now = Date.now(), model: requestedModel = null} = {}) {
  const authority = mediaReviewTransmissionAuthority(root, {episode, purpose, provider: "gemini"});
  const config = geminiLiveModelConfig(root);
  const models = requestedModel ? [requestedModel] : (config?.models || []);
  const states = models.map(model => {
    const qualification = loadGeminiLiveQualification(root, model);
    const contractCircuit = providerBackoffSnapshot(root, {provider: "gemini", model, endpoint: GEMINI_LIVE_TEMPORAL_ENDPOINT, nowMs: now});
    const checkedAt = qualification?.checkedAt ? Date.parse(qualification.checkedAt) : NaN;
    const fresh = Number.isFinite(checkedAt) && checkedAt <= now && now - checkedAt <= (config?.qualificationFreshDays || 30) * 24 * 60 * 60 * 1000;
    return {
      model,
      contract: GEMINI_LIVE_TEMPORAL_CONTRACT,
      qualified: Boolean(authority && qualification && fresh && !contractCircuit.modelCooling),
      qualification,
      transmissionAuthorized: Boolean(authority),
      transmissionAuthority: authority,
      nextEligibleAt: contractCircuit.nextEligibleAt,
      reason: !config?.models?.includes(model) ? "live-model-not-configured" : !authority ? "transmission-authorization-required" : !qualification ? "live-qualification-required" : !fresh ? "live-qualification-stale" : contractCircuit.modelCooling ? "temporal-contract-circuited" : null,
    };
  });
  return states.find(state => state.qualified) || states[0] || {
    model: requestedModel || config?.preferredModel || "",
    contract: GEMINI_LIVE_TEMPORAL_CONTRACT,
    qualified: false,
    qualification: null,
    transmissionAuthorized: Boolean(authority),
    transmissionAuthority: authority,
    nextEligibleAt: null,
    reason: !config ? "live-model-config-invalid" : !authority ? "transmission-authorization-required" : "live-qualification-required",
  };
}

function circuitLiveTemporalContract(root, {model = GEMINI_LIVE_MODEL, reason = "temporal contract output was inadmissible", now = Date.now()} = {}) {
  return recordProviderBackoff(root, {
    provider: "gemini",
    model,
    endpoint: GEMINI_LIVE_TEMPORAL_ENDPOINT,
    scope: "project-model-endpoint",
    classification: "rate-limited",
    retryAfterMs: GEMINI_LIVE_UNKNOWN_QUOTA_COOLDOWN_MS,
    source: "temporal-contract-admissibility-circuit",
    confidence: "observed",
    observedAt: new Date(now).toISOString(),
    reason,
  });
}

function geminiLiveCredentials(root) {
  const env = {...loadEnv(root), ...process.env};
  const names = Object.keys(env)
    .filter(name => /^GEMINI_API_KEY(?:_\d+)?$/.test(name))
    .sort((a, b) => (a === "GEMINI_API_KEY" ? 0 : Number(a.slice(15) || 0)) - (b === "GEMINI_API_KEY" ? 0 : Number(b.slice(15) || 0)));
  return names.map((name, index) => {
    const value = credential(env, name);
    if (!value) return null;
    const suffix = name === "GEMINI_API_KEY" ? "" : name.slice("GEMINI_API_KEY".length);
    const explicit = env[`${name}_QUOTA_GROUP`] || env[`GEMINI_QUOTA_GROUP${suffix}`];
    return {index, name, key: value, bucketId: quotaBucketId(explicit || value)};
  }).filter(Boolean);
}

function estimateGeminiLiveTokens({frames = [], semanticRequirement = "", systemText = ""} = {}) {
  // Reserve a conservative per-frame estimate, text, and output room until the Live stream reports
  // usage metadata. Keep whichever is larger so missing metadata cannot undercount the 65K TPM cap.
  const outputReserve = 4096;
  return Math.max(1, frames.length * 1024 + Math.ceil((String(semanticRequirement).length + String(systemText).length) / 4) + outputReserve);
}

function orderGeminiLiveKeys(root, model, candidates, limits, estimatedTokens) {
  return candidates.map(keyRecord => ({
    keyRecord,
    headroom: quotaHeadroom(root, model, keyRecord.index, limits, keyRecord.bucketId, "gemini", estimatedTokens),
  })).filter(row => row.headroom.available)
    .sort((a, b) => b.headroom.headroomRatio - a.headroom.headroomRatio
      || a.headroom.retryAfterMs - b.headroom.retryAfterMs
      || a.keyRecord.index - b.keyRecord.index)
    .map(row => row.keyRecord);
}

function liveCredentialCooling(root, credentialRecord, model = GEMINI_LIVE_MODEL, now = Date.now()) {
  try {
    const state = readJson(path.join(root, "build", "runtime", "provider_rate_limit_state.json"));
    return Object.values(state?.observations || {}).some(row =>
      row?.provider === "gemini" && row?.scopeIdHash === credentialRecord.bucketId &&
      (row?.model === model || row?.model === "*") &&
      Number.isFinite(Date.parse(row?.eligibleAt || "")) && Date.parse(row.eligibleAt) > now);
  } catch { return false; }
}

function toolCallObservation(message) {
  const calls = message?.toolCall?.functionCalls || [];
  const call = calls.find(item => item?.name === TEMPORAL_TOOL_NAME);
  if (!call) return null;
  return {call, calls};
}

function liveErrorMessage(value) {
  const error = value?.error || value;
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error?.message) return String(error.message);
  if (error?.reason) return `code=${error?.code || error?.status || "unknown"} reason=${String(error.reason)}`;
  try { return JSON.stringify(error); } catch { return String(error); }
}

function liveCloseMessage(event) {
  const code = Number.isFinite(event?.code) ? ` code=${event.code}` : "";
  const reason = event?.reason ? ` reason=${String(event.reason)}` : "";
  return `Gemini Live socket closed before typed observation${code}${reason}`;
}

// Direct Gemini Live does not pass through the OpenAI-compatible gateway, so the SDK response
// cannot supply the route telemetry that OmniRoute returns in response headers.  Build the same
// explicit provenance shape here from the immutable direct adapter identity, the configured key
// bucket, the exact dispatch route and the current qualification record.  The bucket is a hash
// (never the secret key itself) and is therefore safe to persist in authoritative evidence.
function directLiveRouteProvenance({routeProvenance = null, qualification = null, keyRecord = null, model = GEMINI_LIVE_MODEL} = {}) {
  const requestedCapability = String(routeProvenance?.requestedCapability || "temporal-video-review").trim();
  const requestedProvider = String(routeProvenance?.requestedProvider || "gemini").trim().toLowerCase();
  const requestedModel = String(routeProvenance?.requestedModel || model).trim();
  const qualificationFingerprint = String(routeProvenance?.qualificationFingerprint || qualification?.qualificationFingerprint || qualification?.probeSha256 || "").trim() || null;
  return {
    schemaVersion: 1,
    requestedCapability,
    routeId: String(routeProvenance?.routeId || routeProvenance?.route || "direct-qualified-gemini-live-adapter").trim(),
    requestedProvider,
    requestedModel,
    actualResolvedProvider: "gemini",
    actualResolvedModel: model,
    providerProjectKeyBucket: keyRecord?.bucketId || null,
    actualProviderProjectKeyBucket: keyRecord?.bucketId || null,
    adapterContractVersion: String(routeProvenance?.adapterContractVersion || routeProvenance?.contract || GEMINI_LIVE_TEMPORAL_CONTRACT).trim(),
    qualificationFingerprint,
    actualQualificationFingerprint: qualificationFingerprint,
    qualificationProbeSha256: qualification?.probeSha256 || null,
    candidateId: routeProvenance?.candidateId == null ? null : String(routeProvenance.candidateId),
    artifactHash: routeProvenance?.artifactHash == null ? null : String(routeProvenance.artifactHash),
    ...(routeProvenance?.payloadArtifactHash == null ? {} : {payloadArtifactHash: String(routeProvenance.payloadArtifactHash)}),
    directBypassReason: routeProvenance?.directBypassReason || routeProvenance?.bypassReason || null,
  };
}

export function classifyGeminiLiveError(error, {root = process.cwd()} = {}) {
  const rawMessage = [
    error?.message,
    error?.reason,
    error?.error?.message,
    error?.error?.reason,
    error?.details,
    error,
  ].filter(value => value != null).map(value => typeof value === "string" ? value : liveErrorMessage(value)).join(" ");
  const message = redactSecretText(rawMessage, {root});
  const status = Number(error?.status || error?.statusCode || error?.liveCloseCode || error?.code || error?.error?.status || error?.error?.code || 0) || null;
  const quota = status === 429 || /\b429\b|quota|resource exhausted|rate[ -]?limit|too many requests|exceeded your current/i.test(message);
  return {
    errorClass: quota ? "quota-window-exhausted" : "provider-error",
    retryable: true,
    status,
    quota,
    message,
  };
}

/**
 * Submit an ordered, repository-bound frame set to Gemini Live. The model can only return the
 * typed tool payload; timestamps, hashes and the final action window stay repository-owned.
 * This function is not reachable from production review until geminiLiveLaneState() is qualified.
 */
async function runGeminiLiveTemporalReviewWithKey({
  root = process.cwd(),
  model = GEMINI_LIVE_MODEL,
  episode,
  purpose = "candidate-review",
  frames = [],
  semanticRequirement = "",
  systemText = "",
  timeoutMs = 45_000,
  aiFactory = null,
  apiKey = "",
  keyRecord = null,
  qualificationProbe = false,
  routeProvenance = null,
  sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  // Validate the capability/contract identity before reading the mutable
  // dispatch bytes.  A capability mutation is a typed route mismatch, while
  // a well-typed route then proceeds through the shared lower-boundary seal.
  const capabilityBinding = validateSealedReviewCapability({route: routeProvenance || {}});
  if (!capabilityBinding.ok) return {fallback: true, retryable: false, errorClass: "resolved-provider-mismatch", error: capabilityBinding.reason, contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
  if (routeProvenance?.dispatchSeal) {
    let summary = null;
    const summaryPath = String(routeProvenance.dispatchSeal.dispatchSummaryPath || "build/runtime/maintenance/s15_exact_dispatch_summary.json").trim();
    const resolvedSummaryPath = path.resolve(root, summaryPath);
    const resolvedRoot = path.resolve(root);
    if (resolvedSummaryPath === resolvedRoot || !resolvedSummaryPath.startsWith(`${resolvedRoot}${path.sep}`)) return {fallback: true, retryable: false, errorClass: "s15-review-scope-invalid", error: "exact S15 dispatch summary path escapes the repository root", contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
    try { summary = JSON.parse(fs.readFileSync(resolvedSummaryPath, "utf8")); } catch { /* typed below */ }
    const units = Array.isArray(routeProvenance.reviewUnits) ? routeProvenance.reviewUnits : [];
    if (!units.length) return {fallback: true, retryable: false, errorClass: "s15-review-scope-invalid", error: "exact S15 Live dispatch seal carries no review units", contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
    for (const unit of units) {
      const check = dispatchUnitMatchesSummary({summary, seal: routeProvenance.dispatchSeal, unit, verifierExclusions: routeProvenance.verifierExclusions || null});
      if (!check.ok) return {fallback: true, retryable: false, errorClass: "s15-review-scope-invalid", error: check.reason, contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
    }
    const lowerBoundary = validateS15ProviderDispatchBoundary({root, routeProvenance});
    if (!lowerBoundary.ok) return {fallback: true, retryable: false, errorClass: lowerBoundary.errorClass, error: lowerBoundary.reason, contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
  }
  // Live is a direct adapter and therefore does not pass through llm_client's OpenAI-compatible
  // dispatch function. Re-run the same sealed-capability guard immediately before the SDK/session
  // boundary so a caller cannot relabel a temporal unit or substitute an image contract here.
  const lane = qualificationProbe
    ? (() => {
        const authority = mediaReviewTransmissionAuthority(root, {episode, purpose, provider: "gemini"});
        return {
          ...geminiLiveLaneState(root, {episode, purpose, model}),
          qualified: Boolean(authority),
          transmissionAuthorized: Boolean(authority),
          transmissionAuthority: authority,
          reason: authority ? null : "transmission-authorization-required",
        };
      })()
    : geminiLiveLaneState(root, {episode, purpose, model});
  if (!lane.qualified) return {fallback: true, retryable: true, errorClass: lane.reason || "temporal-live-unavailable", contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
  const expectedProvider = String(routeProvenance?.requestedProvider || routeProvenance?.provider || "gemini").trim().toLowerCase();
  const expectedModel = String(routeProvenance?.requestedModel || routeProvenance?.model || model).trim();
  if (routeProvenance && (expectedProvider !== "gemini" || expectedModel !== model)) {
    return {
      fallback: true,
      retryable: false,
      errorClass: "resolved-provider-mismatch",
      error: `direct Gemini Live adapter cannot satisfy ${expectedProvider}/${expectedModel}`,
      contract: GEMINI_LIVE_TEMPORAL_CONTRACT,
      routeProvenance: {...directLiveRouteProvenance({routeProvenance, qualification: lane.qualification, keyRecord, model}), actualResolvedProvider: "gemini", actualResolvedModel: model},
    };
  }
  const sealedBucket = String(routeProvenance?.actualProviderProjectKeyBucket || routeProvenance?.providerProjectKeyBucket || "").trim();
  const selectedBucket = String(keyRecord?.bucketId || "").trim();
  if (routeProvenance?.dispatchSeal && sealedBucket && selectedBucket !== sealedBucket) {
    return {
      fallback: true,
      retryable: false,
      errorClass: "resolved-provider-mismatch",
      error: "direct Gemini Live key bucket differs from the sealed selected route",
      contract: GEMINI_LIVE_TEMPORAL_CONTRACT,
      routeProvenance: {...routeProvenance, requestedProvider: expectedProvider, requestedModel: expectedModel, actualResolvedProvider: "gemini", actualResolvedModel: model, actualProviderProjectKeyBucket: selectedBucket || null},
    };
  }
  const liveProvenance = directLiveRouteProvenance({routeProvenance, qualification: lane.qualification, keyRecord, model});
  // An exact S15 route must carry a real configured key bucket and a current qualification
  // fingerprint before any successful observation can become authoritative evidence. Fixture
  // qualification probes intentionally omit these values because they never author S15 evidence.
  if (routeProvenance?.dispatchSeal && (!liveProvenance.providerProjectKeyBucket || !liveProvenance.qualificationFingerprint)) {
    return {
      fallback: true,
      retryable: false,
      errorClass: !liveProvenance.providerProjectKeyBucket ? "resolved-provider-project-key-bucket-missing" : "qualification-fingerprint-missing",
      error: !liveProvenance.providerProjectKeyBucket
        ? "direct Gemini Live exact dispatch has no configured provider project/key bucket"
        : "direct Gemini Live exact dispatch has no qualification fingerprint",
      contract: GEMINI_LIVE_TEMPORAL_CONTRACT,
      routeProvenance: liveProvenance,
    };
  }
  const liveIdentity = temporalAuthoritativeProvenanceValid(liveProvenance, {
    candidateId: routeProvenance?.candidateId,
    artifactHash: routeProvenance?.artifactHash,
    requireActual: true,
    requireEvidenceIdentity: Boolean(routeProvenance?.dispatchSeal),
  });
  if (!liveIdentity.ok) return {fallback: true, retryable: false, errorClass: "resolved-provider-mismatch", error: liveIdentity.reason, contract: GEMINI_LIVE_TEMPORAL_CONTRACT, routeProvenance: liveProvenance};
  const request = buildGeminiLiveTemporalRequest({frames, semanticRequirement, systemText});
  if (!apiKey && !aiFactory) return {fallback: true, retryable: true, errorClass: "provider-unavailable", error: "Gemini API key is unavailable for the qualified Live lane", contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
  const liveConfig = geminiLiveModelConfig(root);
  if (!liveConfig || !liveConfig.models.includes(model)) return {fallback: true, retryable: false, errorClass: "live-model-not-configured", contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
  if (!qualificationProbe && (!Number.isInteger(Number(liveConfig.limits?.sessionSlots)) || Number(liveConfig.limits.sessionSlots) < 1
    || !Number.isFinite(Number(liveConfig.limits?.sessionTokenBudget)) || Number(liveConfig.limits.sessionTokenBudget) <= 0)) {
    return {fallback: true, retryable: true, errorClass: "live-session-capacity-unqualified", error: "Gemini Live session capacity has not been qualified", model, contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
  }
  const estimatedTokens = estimateGeminiLiveTokens({frames, semanticRequirement, systemText: request.systemText});
  const sharedAdmission = createGeminiAdmission({root});
  let sharedReservation;
  let sharedStartedAt = Date.now();
  try {
    sharedReservation = sharedAdmission.reserve({
      requestId: crypto.randomUUID(), task: qualificationProbe ? "live-qualification" : "live-temporal-review", model,
      candidates: [{projectId: keyRecord?.bucketId || `qualification-fixture:${model}`, keyFingerprint: geminiKeyFingerprint(keyRecord?.key || apiKey), keyLabel: keyRecord?.name || "GEMINI_API_KEY"}],
      inputTokens: Math.max(1, estimatedTokens - 4096), maxOutputTokens: 4096, sessionTokens: estimatedTokens,
      isLiveSession: !qualificationProbe, quotaScope: "model",
    });
    sharedAdmission.markDispatched({reservationId: sharedReservation.reservationId});
  } catch (error) {
    return {fallback: true, retryable: true, errorClass: error?.code === "GEMINI_SESSION_LIMIT" ? "live-session-capacity-unqualified" : "gemini-admission-unavailable", error: error?.message || "Gemini shared admission rejected Live review", model, contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
  }
  const reservation = reserveIfAvailable(root, model, keyRecord?.index ?? 0, liveConfig.limits, estimatedTokens, keyRecord?.bucketId || null, 0, "gemini");
  if (!reservation) {
    sharedAdmission.reconcile({reservationId: sharedReservation.reservationId, outcome: "not-dispatched"});
    if (!qualificationProbe) sharedAdmission.closeLiveSession({reservationId: sharedReservation.reservationId});
    return {fallback: true, retryable: true, errorClass: "rate-limit-predicted", error: `Gemini Live ${model} has no predicted per-key TPM headroom`, model, contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
  }
  let providerAttempted = false;
  let recordedTokens = estimatedTokens;
  let liveReviewCompleted = false;
  let ai;
  let session;
  let settled = false;
  let resolveMessage;
  let rejectMessage;
  const messagePromise = new Promise((resolve, reject) => { resolveMessage = resolve; rejectMessage = reject; });
  // Setup failures can return before the typed-message await is reached; attach a handler now so
  // the deliberately shared rejection remains observable without becoming an unhandled rejection.
  void messagePromise.catch(() => {});
  let resolveSetup;
  let rejectSetup;
  let setupSettled = false;
  const setupPromise = new Promise((resolve, reject) => { resolveSetup = resolve; rejectSetup = reject; });
  // The SDK's connect() promise waits forever if the server closes before setupComplete. Keep the
  // deliberate close/timeout rejection observed even while that SDK promise is still pending.
  void setupPromise.catch(() => {});
  const timer = setTimeout(() => rejectMessage(new Error("Gemini Live temporal review timed out")), timeoutMs);
  const setupTimer = setTimeout(() => {
    if (!setupSettled) {
      setupSettled = true;
      const error = new Error("Gemini Live setup did not complete before timeout");
      rejectSetup(error);
      if (!settled) { settled = true; rejectMessage(error); }
    }
  }, timeoutMs);
  const fail = (error) => {
    const value = error instanceof Error ? error : new Error(liveErrorMessage(error));
    if (!setupSettled) { setupSettled = true; rejectSetup(value); }
    if (!settled) { settled = true; rejectMessage(value); }
  };
  try {
    // Keep SDK construction and custom test/fallback factories inside the same typed boundary as
    // the socket. An auth/quota failure here must reach the exact Flash-Lite fallback, not escape
    // as an uncaught rejection before the Live result reducer can classify it.
    ai = aiFactory ? await aiFactory({root, model, keyIndex: keyRecord?.index ?? null, keyName: keyRecord?.name ?? null}) : new GoogleGenAI({apiKey});
    providerAttempted = true;
    const connectPromise = ai.live.connect({
      model,
      config: {
        // Gemini 3.1 Flash Live Preview rejects TEXT-only responses. The temporal contract still
        // consumes the typed function call; AUDIO is the model-supported response modality.
        responseModalities: [Modality.AUDIO],
        thinkingConfig: {thinkingLevel: "minimal"},
        systemInstruction: {parts: [{text: request.systemText}]},
        tools: request.tools,
        toolConfig: request.toolConfig,
        realtimeInputConfig: {automaticActivityDetection: {disabled: true}},
      },
      callbacks: {
        onmessage: (message) => {
          const reportedTokens = Number(message?.usageMetadata?.totalTokenCount || message?.usageMetadata?.promptTokenCount || 0);
          if (Number.isFinite(reportedTokens) && reportedTokens > 0) recordedTokens = Math.max(recordedTokens, reportedTokens);
          if (message?.setupComplete && !setupSettled) {
            setupSettled = true;
            resolveSetup(message.setupComplete);
          }
          if (message?.error && !settled) {
            fail(new Error(`Gemini Live server error: ${liveErrorMessage(message)}`));
            return;
          }
          const found = toolCallObservation(message);
          if (found && !settled) { settled = true; resolveMessage(found); }
        },
        onerror: (error) => fail(new Error(`Gemini Live socket error: ${liveErrorMessage(error)}`)),
        onclose: (event) => {
          const close = new Error(liveCloseMessage(event));
          close.liveCloseCode = Number(event?.code || 0) || null;
          fail(close);
        },
      },
    });
    // A pre-setup websocket close must win over the SDK's never-settling connect promise. The SDK
    // itself resolves `connect()` only after setupComplete, though, so racing its promise against
    // our setup marker and assigning the race result can return the marker object instead of the
    // Live Session. That exact ordering occurred on the real Gemini socket and surfaced as a false
    // `session lacks sendRealtimeInput` failure before any media was sent. Let either boundary win
    // the first race, but always take the actual session from connectPromise before sending media.
    const firstBoundary = await Promise.race([
      connectPromise.then((value) => ({kind: "session", value})),
      setupPromise.then(() => ({kind: "setup"})),
    ]);
    session = firstBoundary?.kind === "session" ? firstBoundary.value : await connectPromise;
    await setupPromise;
    // Gemini 3.1 Live uses sendRealtimeInput for text/video updates. This lane is video-only:
    // activityStart/activityEnd are VAD turn markers and sending them without audio causes the
    // server to close the socket with code 1007. The ordered packet itself is the bounded turn.
    if (typeof session.sendRealtimeInput !== "function") {
      throw new Error("Gemini Live session lacks sendRealtimeInput for the temporal contract");
    }
    if (request.userText) await Promise.resolve(session.sendRealtimeInput({text: request.userText}));
    const orderedFrames = [...frames].sort((a, b) => Number(a.frameIndex) - Number(b.frameIndex));
    for (let index = 0; index < orderedFrames.length; index += 1) {
      const previous = index ? Number(orderedFrames[index - 1].timestampSec) : null;
      const current = Number(orderedFrames[index].timestampSec);
      // Google documents a maximum of one video frame per second.  Preserve the repository
      // timestamp order while pacing the socket, even if the packet was extracted faster.
      if (index && Number.isFinite(previous) && Number.isFinite(current)) {
        const deltaMs = Math.max(1000, Math.ceil(Math.max(0, current - previous) * 1000));
        await sleep(deltaMs);
      }
      await Promise.resolve(session.sendRealtimeInput({video: {
        data: orderedFrames[index].base64,
        mimeType: orderedFrames[index].mimeType,
      }}));
    }
    const found = await messagePromise;
    const unknown = found.calls.filter(item => item?.name !== TEMPORAL_TOOL_NAME);
    if (unknown.length) throw new Error("Gemini Live returned an unknown tool call");
    const observation = validateTemporalObservation(found.call.args || {}, frames.length);
    session.sendToolResponse({functionResponses: found.calls.map(call => ({id: call.id, name: call.name, response: {output: {accepted: true}}}))});
    const reduced = reduceTemporalObservation({frames, observation});
    if (!reduced.ok) {
      const circuit = circuitLiveTemporalContract(root, {model, reason: reduced.reasonCode || "temporal reducer rejected the Live observation"});
      return {
        fallback: true,
        retryable: true,
        errorClass: "temporal-contract-circuited",
        error: `Gemini Live temporal contract rejected the observation (${reduced.reasonCode || "inadmissible"})`,
        nextEligibleAt: circuit.modelEligibleAt,
        reduced,
        observation,
        contract: GEMINI_LIVE_TEMPORAL_CONTRACT,
        model,
        transmissionAuthority: lane.transmissionAuthority,
        routeProvenance: liveProvenance,
      };
    }
    liveReviewCompleted = true;
    return {
      ok: true,
      observation,
      reduced,
      contract: GEMINI_LIVE_TEMPORAL_CONTRACT,
      model,
      transmissionAuthority: lane.transmissionAuthority,
      routeProvenance: liveProvenance,
      // Keep the direct adapter's identity in the same field used by the gateway/llm client so
      // S15 attestation and reviewer accounting cannot lose the temporal adjudicator.
      authoredBy: {...liveProvenance, transmissionAuthority: lane.transmissionAuthority},
    };
  } catch (error) {
    const classified = classifyGeminiLiveError(error, {root});
    let nextEligibleAt = null;
    const contractInvalid = /typed tool call|temporal response|unknown tool call|positiveFrameIndices|confidence|rejectReason/i.test(classified.message);
    if (contractInvalid) {
      try {
        const observed = circuitLiveTemporalContract(root, {model, reason: classified.message});
        nextEligibleAt = observed?.modelEligibleAt || null;
      } catch {
        // Preserve the typed contract failure even if the shared backoff ledger is temporarily busy.
      }
    }
    if (classified.quota) {
      try {
        const observed = recordProviderBackoff(root, {
          provider: "gemini",
          model,
          endpoint: GEMINI_LIVE_ENDPOINT,
          scope: "project-model-endpoint",
          scopeIdHash: keyRecord?.bucketId || null,
          classification: "quota-window-exhausted",
          retryAfterMs: GEMINI_LIVE_UNKNOWN_QUOTA_COOLDOWN_MS,
          status: classified.status,
          source: "gemini-live-websocket",
        });
        nextEligibleAt = observed?.modelEligibleAt || null;
      } catch {
        // The provider classification is still returned.  The review frontier remains bounded
        // and the supervisor will retain the exact failed allocation if the shared ledger is busy.
      }
    }
    return {
      fallback: true,
      retryable: classified.retryable,
      errorClass: contractInvalid ? "temporal-contract-circuited" : classified.errorClass,
      error: classified.message,
      provider: "gemini",
      model,
      keyIndex: keyRecord?.index ?? null,
      keyName: keyRecord?.name ?? null,
      status: classified.status,
      nextEligibleAt,
      contract: GEMINI_LIVE_TEMPORAL_CONTRACT,
    };
  } finally {
    clearTimeout(timer);
    clearTimeout(setupTimer);
    try { session?.close?.(); } catch { /* best effort */ }
    try {
      if (providerAttempted) await recordCall(root, model, keyRecord?.index ?? 0, recordedTokens, keyRecord?.bucketId || null);
    } finally {
      if (reservation && reservation !== true) releaseReservation(reservation);
      const actualInputTokens = Math.min(recordedTokens, sharedReservation.reservedInputTokens);
      const actualOutputTokens = Math.max(0, recordedTokens - actualInputTokens);
      sharedAdmission.reconcile({reservationId: sharedReservation.reservationId, outcome: liveReviewCompleted ? "success" : "uncertain",
        ...(liveReviewCompleted ? {actualInputTokens, actualOutputTokens, actualMediaTokens: 0, latencyMs: Math.max(0, Date.now() - sharedStartedAt)} : {})});
      if (!qualificationProbe) sharedAdmission.closeLiveSession({reservationId: sharedReservation.reservationId, actualSessionTokens: recordedTokens});
    }
  }
}

/** Select only configured, fresh-qualified Live models and spread each attempt across buckets by
 * predicted TPM headroom. A sealed route pins one model; ordinary routes may use the configured
 * preferred/fallback order. */
export async function runGeminiLiveTemporalReview(options = {}) {
  const {root = process.cwd(), aiFactory = null} = options;
  const config = geminiLiveModelConfig(root);
  if (!config) return {fallback: true, retryable: false, errorClass: "live-model-config-invalid", contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
  const requestedModel = String(options.routeProvenance?.requestedModel || options.routeProvenance?.model || "").trim();
  const models = requestedModel ? [requestedModel] : config.models;
  if (models.some(model => !config.models.includes(model))) return {fallback: true, retryable: false, errorClass: "resolved-provider-mismatch", model: requestedModel, error: "requested Live model is not in the configured preferred/fallback list", contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
  const credentials = aiFactory ? [{index: null, name: null, key: "", bucketId: null}] : geminiLiveCredentials(root);
  if (!credentials.length) return {fallback: true, retryable: true, errorClass: "provider-unavailable", error: "Gemini API key is unavailable for the qualified Live lane", contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
  const estimatedTokens = estimateGeminiLiveTokens({frames: options.frames, semanticRequirement: options.semanticRequirement, systemText: options.systemText});
  let last = null;
  for (const model of models) {
    const lane = options.qualificationProbe
      ? (() => {
          const authority = mediaReviewTransmissionAuthority(root, {episode: options.episode, purpose: options.purpose || "candidate-review", provider: "gemini"});
          return {qualified: Boolean(authority), reason: authority ? null : "transmission-authorization-required"};
        })()
      : geminiLiveLaneState(root, {episode: options.episode, purpose: options.purpose || "candidate-review", model});
    if (!lane.qualified) {
      last = {fallback: true, retryable: true, errorClass: lane.reason || "temporal-live-unavailable", model, contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
      continue;
    }
    const cooled = credentials.filter(key => aiFactory || !liveCredentialCooling(root, key, model));
    const ordered = aiFactory ? cooled : orderGeminiLiveKeys(root, model, cooled, config.limits, estimatedTokens);
    for (const keyRecord of ordered) {
      let result;
      try {
        result = await runGeminiLiveTemporalReviewWithKey({...options, root, model, aiFactory, apiKey: keyRecord.key, keyRecord});
      } catch (error) {
        const classified = classifyGeminiLiveError(error, {root});
        let nextEligibleAt = null;
        if (classified.quota) {
          try {
            const observed = recordProviderBackoff(root, {
              provider: "gemini", model, endpoint: GEMINI_LIVE_ENDPOINT,
              scope: "project-model-endpoint", scopeIdHash: keyRecord?.bucketId || null,
              classification: "quota-window-exhausted", retryAfterMs: GEMINI_LIVE_UNKNOWN_QUOTA_COOLDOWN_MS,
              status: classified.status, source: "gemini-live-websocket",
            });
            nextEligibleAt = observed?.modelEligibleAt || null;
          } catch { /* preserve the typed defer if the shared backoff ledger is busy */ }
        }
        result = {fallback: true, retryable: classified.retryable, errorClass: classified.errorClass, error: classified.message,
          provider: "gemini", model, keyIndex: keyRecord?.index ?? null, keyName: keyRecord?.name ?? null,
          status: classified.status, nextEligibleAt, contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
      }
      last = result;
      if (!result?.fallback) return result;
      if (!result.retryable || !["quota-window-exhausted", "rate-limit-predicted"].includes(result.errorClass)) return result;
    }
  }
  return last || {fallback: true, retryable: true, errorClass: "live-lane-unavailable",
    error: "no configured, currently qualified Gemini Live model/key bucket has TPM headroom",
    provider: "gemini", model: requestedModel || config.preferredModel, contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
}

export const GEMINI_LIVE_MEDIA_REVIEW_CONTRACT = "gemini-live-media-review-v1";
const GEMINI_LIVE_MEDIA_REVIEW_TOOL = "submitMediaReview";

async function runGeminiLiveStructuredReviewWithKey({root, model, episode, purpose, frames, userText, systemText, responseJsonSchema, aiFactory, apiKey, keyRecord, routeProvenance, timeoutMs = 45_000, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))}) {
  const lane = geminiLiveLaneState(root, {episode, purpose, model});
  if (!lane.qualified) return {fallback: true, retryable: true, errorClass: lane.reason || "live-qualification-required", model, contract: GEMINI_LIVE_MEDIA_REVIEW_CONTRACT};
  const liveConfig = geminiLiveModelConfig(root);
  const estimatedTokens = estimateGeminiLiveTokens({frames, semanticRequirement: userText, systemText});
  const reservation = reserveIfAvailable(root, model, keyRecord?.index ?? 0, liveConfig.limits, estimatedTokens, keyRecord?.bucketId || null, 0, "gemini");
  if (!reservation) return {fallback: true, retryable: true, errorClass: "rate-limit-predicted", model, contract: GEMINI_LIVE_MEDIA_REVIEW_CONTRACT};
  let providerAttempted = false;
  let recordedTokens = estimatedTokens;
  let session;
  let settled = false;
  let setupSettled = false;
  let resolveMessage;
  let rejectMessage;
  let resolveSetup;
  let rejectSetup;
  const messagePromise = new Promise((resolve, reject) => { resolveMessage = resolve; rejectMessage = reject; });
  const setupPromise = new Promise((resolve, reject) => { resolveSetup = resolve; rejectSetup = reject; });
  void messagePromise.catch(() => {});
  void setupPromise.catch(() => {});
  const timer = setTimeout(() => rejectMessage(new Error("Gemini Live media review timed out")), timeoutMs);
  const setupTimer = setTimeout(() => {
    if (!setupSettled) { setupSettled = true; const error = new Error("Gemini Live setup did not complete before timeout"); rejectSetup(error); if (!settled) { settled = true; rejectMessage(error); } }
  }, timeoutMs);
  const fail = error => {
    const value = error instanceof Error ? error : new Error(liveErrorMessage(error));
    if (!setupSettled) { setupSettled = true; rejectSetup(value); }
    if (!settled) { settled = true; rejectMessage(value); }
  };
  const tools = [{functionDeclarations: [{name: GEMINI_LIVE_MEDIA_REVIEW_TOOL, description: "Return the complete requested candidate media-review verdict using only observed frames.", parameters: responseJsonSchema}]}];
  const qualification = lane.qualification;
  const provenance = directLiveRouteProvenance({routeProvenance: {
    ...routeProvenance,
    requestedCapability: "image-semantic",
    requestedProvider: "gemini",
    requestedModel: model,
    adapterContractVersion: GEMINI_LIVE_MEDIA_REVIEW_CONTRACT,
    qualificationFingerprint: qualification?.probeSha256 || qualification?.qualificationFingerprint || null,
  }, qualification, keyRecord, model});
  try {
    const capabilityBinding = validateSealedReviewCapability({route: provenance});
    if (!capabilityBinding.ok) return {fallback: true, retryable: false, errorClass: "resolved-provider-mismatch", error: capabilityBinding.reason, contract: GEMINI_LIVE_MEDIA_REVIEW_CONTRACT};
    const ai = aiFactory ? await aiFactory({root, model, keyIndex: keyRecord?.index ?? null, keyName: keyRecord?.name ?? null}) : new GoogleGenAI({apiKey});
    providerAttempted = true;
    const connectPromise = ai.live.connect({model, config: {
      responseModalities: [Modality.AUDIO],
      thinkingConfig: {thinkingLevel: "minimal"},
      systemInstruction: {parts: [{text: `${systemText}\nReturn exactly one ${GEMINI_LIVE_MEDIA_REVIEW_TOOL} function call matching the supplied schema.`}]},
      tools,
      toolConfig: {functionCallingConfig: {mode: "ANY", allowedFunctionNames: [GEMINI_LIVE_MEDIA_REVIEW_TOOL]}},
      realtimeInputConfig: {automaticActivityDetection: {disabled: true}},
    }, callbacks: {
      onmessage: message => {
        const reported = Number(message?.usageMetadata?.totalTokenCount || message?.usageMetadata?.promptTokenCount || 0);
        if (Number.isFinite(reported) && reported > 0) recordedTokens = Math.max(recordedTokens, reported);
        if (message?.setupComplete && !setupSettled) { setupSettled = true; resolveSetup(message.setupComplete); }
        if (message?.error && !settled) { fail(new Error(`Gemini Live server error: ${liveErrorMessage(message)}`)); return; }
        const calls = message?.toolCall?.functionCalls || [];
        const call = calls.find(item => item?.name === GEMINI_LIVE_MEDIA_REVIEW_TOOL);
        if (call && !settled) { settled = true; resolveMessage({call, calls}); }
      },
      onerror: error => fail(new Error(`Gemini Live socket error: ${liveErrorMessage(error)}`)),
      onclose: event => { const error = new Error(liveCloseMessage(event)); error.liveCloseCode = Number(event?.code || 0) || null; fail(error); },
    }});
    const firstBoundary = await Promise.race([connectPromise.then(value => ({kind: "session", value})), setupPromise.then(() => ({kind: "setup"}))]);
    session = firstBoundary?.kind === "session" ? firstBoundary.value : await connectPromise;
    await setupPromise;
    if (typeof session.sendRealtimeInput !== "function") throw new Error("Gemini Live session lacks sendRealtimeInput for media review");
    if (userText) await Promise.resolve(session.sendRealtimeInput({text: userText}));
    const ordered = [...frames].sort((a, b) => Number(a.frameIndex) - Number(b.frameIndex));
    for (let index = 0; index < ordered.length; index += 1) {
      if (index) {
        const delta = Math.max(1000, Math.ceil((Number(ordered[index].timestampSec) - Number(ordered[index - 1].timestampSec)) * 1000));
        await sleep(delta);
      }
      await Promise.resolve(session.sendRealtimeInput({video: {data: ordered[index].base64, mimeType: ordered[index].mimeType}}));
    }
    const found = await messagePromise;
    if (found.calls.some(item => item?.name !== GEMINI_LIVE_MEDIA_REVIEW_TOOL)) throw new Error("Gemini Live returned an unknown media-review function call");
    const verdict = found.call.args;
    const schemaErrors = validateJsonSchema(verdict, responseJsonSchema);
    if (schemaErrors.length) throw new Error(`Gemini Live media-review output failed its schema: ${schemaErrors.slice(0, 4).join("; ")}`);
    session.sendToolResponse({functionResponses: found.calls.map(call => ({id: call.id, name: call.name, response: {output: {accepted: true}}}))});
    return {text: JSON.stringify(verdict), provider: "gemini", model, modelUsed: model, costUsd: 0, attempts: 1,
      routeProvenance: {...provenance, actualResolvedProvider: "gemini", actualResolvedModel: model},
      authoredBy: {...provenance, transmissionAuthority: lane.transmissionAuthority}};
  } catch (error) {
    const classified = classifyGeminiLiveError(error, {root});
    let nextEligibleAt = null;
    if (classified.quota) {
      try {
        const observed = recordProviderBackoff(root, {provider: "gemini", model, endpoint: GEMINI_LIVE_ENDPOINT,
          scope: "project-model-endpoint", scopeIdHash: keyRecord?.bucketId || null,
          classification: "quota-window-exhausted", retryAfterMs: GEMINI_LIVE_UNKNOWN_QUOTA_COOLDOWN_MS,
          status: classified.status, source: "gemini-live-media-review"});
        nextEligibleAt = observed?.modelEligibleAt || null;
      } catch { /* typed response remains useful without the cooldown row */ }
    }
    return {fallback: true, retryable: classified.retryable, errorClass: classified.quota ? "quota-window-exhausted" : classified.errorClass,
      error: classified.message, provider: "gemini", model, nextEligibleAt, contract: GEMINI_LIVE_MEDIA_REVIEW_CONTRACT};
  } finally {
    clearTimeout(timer);
    clearTimeout(setupTimer);
    try { session?.close?.(); } catch { /* best effort */ }
    try { if (providerAttempted) await recordCall(root, model, keyRecord?.index ?? 0, recordedTokens, keyRecord?.bucketId || null); }
    finally { if (reservation && reservation !== true) releaseReservation(reservation); }
  }
}

/** Non-sealed overflow route for video scorecards after every configured Flash-Lite key is
 * predicted out of RPD. Exact S15 allocations are rejected here and keep their sealed route. */
export async function runGeminiLiveStructuredReview(options = {}) {
  const {root = process.cwd(), episode, purpose = "candidate-review", aiFactory = null} = options;
  if (options.routeProvenance?.dispatchSeal || (options.routeProvenance?.reviewUnits || []).length) return {fallback: true, retryable: false, errorClass: "resolved-provider-mismatch", error: "Live overflow cannot replace a sealed S15 review route", contract: GEMINI_LIVE_MEDIA_REVIEW_CONTRACT};
  if (!Array.isArray(options.frames) || !options.frames.length || !options.responseJsonSchema || typeof options.responseJsonSchema !== "object") return {fallback: true, retryable: false, errorClass: "live-media-review-input-invalid", contract: GEMINI_LIVE_MEDIA_REVIEW_CONTRACT};
  const config = geminiLiveModelConfig(root);
  if (!config) return {fallback: true, retryable: false, errorClass: "live-model-config-invalid", contract: GEMINI_LIVE_MEDIA_REVIEW_CONTRACT};
  const authority = mediaReviewTransmissionAuthority(root, {episode, purpose, provider: "gemini"});
  if (!authority) return {fallback: true, retryable: true, errorClass: "transmission-authorization-required", contract: GEMINI_LIVE_MEDIA_REVIEW_CONTRACT};
  const requestedModel = String(options.routeProvenance?.requestedModel || "").trim();
  const models = requestedModel ? [requestedModel] : config.models;
  if (models.some(model => !config.models.includes(model))) return {fallback: true, retryable: false, errorClass: "live-model-not-configured", model: requestedModel, contract: GEMINI_LIVE_MEDIA_REVIEW_CONTRACT};
  const credentials = aiFactory ? [{index: null, name: null, key: "", bucketId: null}] : geminiLiveCredentials(root);
  if (!credentials.length) return {fallback: true, retryable: true, errorClass: "provider-unavailable", contract: GEMINI_LIVE_MEDIA_REVIEW_CONTRACT};
  let last = null;
  for (const model of models) {
    const lane = geminiLiveLaneState(root, {episode, purpose, model});
    if (!lane.qualified) { last = {fallback: true, retryable: true, errorClass: lane.reason || "live-qualification-required", model, contract: GEMINI_LIVE_MEDIA_REVIEW_CONTRACT}; continue; }
    const estimate = estimateGeminiLiveTokens({frames: options.frames, semanticRequirement: options.userText, systemText: options.systemText});
    const eligible = aiFactory ? credentials : orderGeminiLiveKeys(root, model, credentials.filter(key => !liveCredentialCooling(root, key, model)), config.limits, estimate);
    for (const keyRecord of eligible) {
      const admission = createGeminiAdmission({root});
      let reservation;
      try {
        reservation = admission.reserve({requestId: crypto.randomUUID(), task: "live-structured-media-review", model,
          candidates: [{projectId: keyRecord.bucketId || `qualification-fixture:${model}`, keyFingerprint: geminiKeyFingerprint(keyRecord.key), keyLabel: keyRecord.name || "GEMINI_API_KEY"}],
          inputTokens: Math.max(1, estimate - 4096), maxOutputTokens: 4096, sessionTokens: estimate, isLiveSession: true, quotaScope: "model"});
        admission.markDispatched({reservationId: reservation.reservationId});
      } catch (error) {
        last = {fallback: true, retryable: true, errorClass: error?.code === "GEMINI_SESSION_LIMIT" ? "live-session-capacity-unqualified" : "gemini-admission-unavailable", model};
        continue;
      }
      let result;
      try { result = await runGeminiLiveStructuredReviewWithKey({...options, root, model, episode, purpose, aiFactory, apiKey: keyRecord.key, keyRecord}); }
      finally {
        admission.reconcile({reservationId: reservation.reservationId, outcome: "uncertain"});
        admission.closeLiveSession({reservationId: reservation.reservationId});
      }
      last = result;
      if (!result.fallback) return result;
      if (!result.retryable || !["quota-window-exhausted", "rate-limit-predicted"].includes(result.errorClass)) return result;
    }
  }
  return last || {fallback: true, retryable: true, errorClass: "live-lane-unavailable", contract: GEMINI_LIVE_MEDIA_REVIEW_CONTRACT};
}
