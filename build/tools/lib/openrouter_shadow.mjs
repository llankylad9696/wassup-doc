// OpenRouter free multimodal shadow/assist adapter.
//
// This lane is deliberately outside the S15 evidence path. It can return a useful
// diagnostic observation for triage or a bounded canary, but it cannot author a
// review verdict, prune a frontier, satisfy a quorum, or write production state.
// Network dispatch is additionally gated by the normal exact episode/purpose/provider
// transmission authority. A key in .env is a credential, not authority.
import crypto from "node:crypto";

import {requestJson} from "./http.mjs";
import {loadEnv, credential} from "./env.mjs";
import {mediaReviewTransmissionAuthority} from "./build_delegation.mjs";
import {analysisIdentity, runAnalysis} from "./analysis_envelope.mjs";
import {admitOutputBudget, typedFailure, validateLlmCompletion} from "./llm_limits.mjs";

export const OPENROUTER_SHADOW_PROVIDER = "openrouter";
export const OPENROUTER_SHADOW_MODEL = "google/gemma-3-27b-it:free";
export const OPENROUTER_SHADOW_CONTRACT = "openrouter-free-multimodal-shadow-v1";
export const OPENROUTER_SHADOW_PURPOSE = "candidate-review-shadow";
export const OPENROUTER_SHADOW_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
export const OPENROUTER_SHADOW_MAX_CASES = 20;
export const OPENROUTER_SHADOW_MAX_MEDIA = 8;
export const OPENROUTER_SHADOW_MAX_MEDIA_BYTES = 8 * 1024 * 1024;

const IMAGE_MIME = /^image\/(?:jpeg|png|webp|gif)$/i;
const text = value => String(value ?? "").trim();

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function envValue(root, name) {
  const env = {...loadEnv(root), ...process.env};
  return credential(env, name);
}

function numericHeader(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function retryAfterMs(value) {
  if (value == null || value === "") return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000));
  const timestamp = Date.parse(String(value));
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : null;
}

function quotaTelemetry(source = null, {error = null, usage = null} = {}) {
  // requestJson intentionally returns parsed JSON rather than response headers. Keep this
  // telemetry explicit instead of guessing a free-tier limit or claiming quota remaining.
  const headers = source?.headers || source?.rateLimit || source?.rate_limit || {};
  const retry = retryAfterMs(headers["retry-after"] ?? headers.retryAfter ?? source?.retryAfter);
  return {
    provider: OPENROUTER_SHADOW_PROVIDER,
    limit: numericHeader(headers["x-ratelimit-limit"] ?? headers.limit),
    remaining: numericHeader(headers["x-ratelimit-remaining"] ?? headers.remaining),
    resetAt: headers["x-ratelimit-reset"] || headers.reset || null,
    retryAfterMs: retry,
    usage: usage && typeof usage === "object" ? {
      promptTokens: Number.isFinite(Number(usage.prompt_tokens)) ? Number(usage.prompt_tokens) : null,
      completionTokens: Number.isFinite(Number(usage.completion_tokens)) ? Number(usage.completion_tokens) : null,
      totalTokens: Number.isFinite(Number(usage.total_tokens)) ? Number(usage.total_tokens) : null,
    } : null,
    source: headers && Object.keys(headers).length ? "provider-response" : "not-returned-by-request-client",
    errorClass: error?.classification || null,
  };
}

function classifyError(error) {
  const status = Number(error?.status || error?.cause?.status || 0);
  const message = text(error?.message || error);
  if (error?.code === "OPENROUTER_CREDENTIAL_MISSING") return "credential-missing";
  if (error?.code === "OPENROUTER_TRANSMISSION_AUTHORIZATION_REQUIRED") return "transmission-authorization-required";
  if (error?.code === "OPENROUTER_CONCURRENCY_CAP" || /concurrency.*cap/i.test(message)) return "concurrency-cap";
  if (status === 401 || status === 403 || /^\s*(?:401|403)\b/.test(message) || /unauthori[sz]|invalid.*key|authentication/i.test(message)) return "auth-failed";
  if (status === 402 || /credit|payment|billing/i.test(message)) return "credit-exhausted";
  if (status === 429 || /^\s*429\b/.test(message) || /rate.?limit|quota|too many requests/i.test(message)) return "rate-limit";
  if (status === 408 || status === 425 || status >= 500 || /timeout|fetch failed|socket|network/i.test(message)) return "provider-unavailable";
  if (status === 413 || /too large|payload/i.test(message)) return "payload-too-large";
  if (status >= 400) return "request-invalid";
  return "provider-error";
}

function deferTelemetry(classification, error, now = Date.now()) {
  const retry = retryAfterMs(error?.retryAfterMs);
  const bounded = retry == null ? null : Math.min(Math.max(retry, 1_000), 24 * 60 * 60 * 1000);
  return {
    status: "deferred",
    classification,
    eligibleAt: bounded == null ? null : new Date(now + bounded).toISOString(),
    retryAfterMs: bounded,
  };
}

function decodeMediaItem(item, index, {root, maxBytes}) {
  const mimeType = text(item?.mimeType).toLowerCase();
  if (!IMAGE_MIME.test(mimeType)) throw Object.assign(new Error(`OpenRouter shadow accepts image media only (item ${index})`), {code: "OPENROUTER_MEDIA_UNSUPPORTED"});
  let base64 = text(item?.base64);
  if (base64.startsWith("data:")) {
    const marker = ";base64,";
    const markerIndex = base64.indexOf(marker);
    if (markerIndex < 0) throw Object.assign(new Error(`OpenRouter shadow media item ${index} is not base64 data`), {code: "OPENROUTER_MEDIA_INVALID"});
    const declared = base64.slice(5, markerIndex).toLowerCase();
    if (declared && declared !== mimeType) throw Object.assign(new Error(`OpenRouter shadow media item ${index} MIME does not match its data URL`), {code: "OPENROUTER_MEDIA_INVALID"});
    base64 = base64.slice(markerIndex + marker.length);
  }
  if (!base64 || !/^[A-Za-z0-9+/=\s]+$/.test(base64)) throw Object.assign(new Error(`OpenRouter shadow media item ${index} has invalid base64`), {code: "OPENROUTER_MEDIA_INVALID"});
  const bytes = Buffer.from(base64, "base64");
  if (!bytes.length || bytes.length > maxBytes) throw Object.assign(new Error(`OpenRouter shadow media item ${index} exceeds the ${maxBytes} byte cap`), {code: "OPENROUTER_MEDIA_SIZE_CAP"});
  const artifactHash = text(item?.artifactHash) || sha256(bytes);
  if (!/^[a-f0-9]{64}$/i.test(artifactHash)) throw Object.assign(new Error(`OpenRouter shadow media item ${index} artifactHash is not SHA-256`), {code: "OPENROUTER_ARTIFACT_HASH_INVALID"});
  return {index, mimeType, base64: base64.replace(/\s+/g, ""), bytes: bytes.length, artifactHash: artifactHash.toLowerCase()};
}

function normalizedMedia(media, options = {}) {
  if (!Array.isArray(media) || !media.length) throw Object.assign(new Error("OpenRouter shadow requires at least one image artifact"), {code: "OPENROUTER_MEDIA_MISSING"});
  if (media.length > OPENROUTER_SHADOW_MAX_MEDIA) throw Object.assign(new Error(`OpenRouter shadow accepts at most ${OPENROUTER_SHADOW_MAX_MEDIA} artifacts`), {code: "OPENROUTER_MEDIA_COUNT_CAP"});
  const maxBytes = Math.min(Number(options.maxMediaBytes || OPENROUTER_SHADOW_MAX_MEDIA_BYTES), OPENROUTER_SHADOW_MAX_MEDIA_BYTES);
  return media.map((item, index) => decodeMediaItem(item, index, {root: options.root, maxBytes}));
}

function parseContent(response) {
  const content = response?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) return content.map(item => text(item?.text || item?.content)).filter(Boolean).join("\n");
  return text(content);
}

function parseStructured(textValue) {
  const stripped = String(textValue || "").trim();
  if (!stripped) return null;
  try {
    const parsed = JSON.parse(stripped);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}

function assertNoEvidenceClaims(value) {
  return {
    ...(value && typeof value === "object" ? value : {text: text(value)}),
    authority: "assist-only",
    authoritative: false,
    evidenceAdmission: false,
    reviewerQuorumEligible: false,
    canPruneFrontier: false,
  };
}

let activeCalls = 0;

/**
 * Run one hash-bound, non-authoritative OpenRouter multimodal assist call.
 *
 * The returned envelope is diagnostic-only. Callers must not use its value to
 * select a candidate, close a gap, create an attestation, or satisfy S15 quorum.
 */
export async function runOpenRouterShadowAnalysis({
  root = process.cwd(),
  episode = "",
  purpose = OPENROUTER_SHADOW_PURPOSE,
  prompt = "",
  media = [],
  model = OPENROUTER_SHADOW_MODEL,
  timeoutMs = 45_000,
  maxTokens = 800,
  providerMaxOutputTokens = null,
  providerContextWindow = null,
  requestJsonImpl = requestJson,
  authorityResolver = mediaReviewTransmissionAuthority,
  now = Date.now(),
} = {}) {
  let prepared;
  try { prepared = normalizedMedia(media, {root}); }
  catch (error) {
    const classification = classifyError(error);
    return {ok: false, status: "unavailable", errorClass: classification, code: classification, error: text(error.message), shadow: true, authoritative: false, quarantined: true, completionStatus: "rejected-before-dispatch", available: false, availability: {available: false, status: "unavailable", provider: OPENROUTER_SHADOW_PROVIDER, reason: classification}, reviewerQuorumEligible: false, canPruneFrontier: false, quota: quotaTelemetry(null, {error: {classification}}), defer: null};
  }
  const artifacts = prepared.map(item => ({index: item.index, mimeType: item.mimeType, bytes: item.bytes, artifactHash: item.artifactHash}));
  const identity = analysisIdentity({
    input: {episode: text(episode).toUpperCase(), purpose: text(purpose).toLowerCase(), prompt: text(prompt), artifacts},
    root,
    capability: "multimodal-shadow-assist",
    operation: "visual-observation",
    provider: OPENROUTER_SHADOW_PROVIDER,
    model,
    backend: "openrouter-chat-completions",
    contract: {id: OPENROUTER_SHADOW_CONTRACT, maxTokens: Math.max(1, Number(maxTokens) || 800), mediaCount: prepared.length},
  });
  const outputBudget = admitOutputBudget({
    requestedOutputTokens: maxTokens,
    providerMaxOutputTokens,
    contextWindow: providerContextWindow,
    provider: OPENROUTER_SHADOW_PROVIDER,
    model,
    reservationControl: "max_tokens",
    capacitySource: providerMaxOutputTokens != null ? "caller-authoritative" : null,
  });
  const base = {identity, shadow: true, authoritative: false, evidenceAdmission: false, reviewerQuorumEligible: false, canPruneFrontier: false, provider: OPENROUTER_SHADOW_PROVIDER, model, outputBudget: outputBudget.budget};
  if (!outputBudget.ok) return {...base, ok: false, status: "unavailable", errorClass: outputBudget.errorClass, code: outputBudget.errorClass, error: outputBudget.reason, authoritative: false, quarantined: true, completionStatus: "rejected-before-dispatch", available: false, availability: {available: false, status: "unavailable", provider: OPENROUTER_SHADOW_PROVIDER, reason: outputBudget.errorClass}, quota: quotaTelemetry(null, {error: {classification: outputBudget.errorClass}}), defer: null};
  const key = envValue(root, "OPENROUTER_API_KEY");
  if (!key) {
    const error = Object.assign(new Error("OPENROUTER_API_KEY is missing or PENDING"), {code: "OPENROUTER_CREDENTIAL_MISSING"});
    const classification = classifyError(error);
    return {...base, ok: false, status: "unavailable", errorClass: classification, code: classification, error: error.message, authoritative: false, quarantined: true, completionStatus: "rejected-before-dispatch", available: false, availability: {available: false, status: "unavailable", provider: OPENROUTER_SHADOW_PROVIDER, reason: classification}, quota: quotaTelemetry(null, {error: {classification}}), defer: null};
  }
  let authority = null;
  try { authority = authorityResolver(root, {episode, purpose, provider: OPENROUTER_SHADOW_PROVIDER}); } catch { authority = null; }
  if (!authority) {
    const error = Object.assign(new Error("OpenRouter shadow media transmission requires exact episode/purpose/provider authority"), {code: "OPENROUTER_TRANSMISSION_AUTHORIZATION_REQUIRED"});
    const classification = classifyError(error);
    return {...base, ok: false, status: "deferred", errorClass: classification, code: classification, error: error.message, authoritative: false, quarantined: true, completionStatus: "rejected-before-dispatch", available: false, availability: {available: false, status: "deferred", provider: OPENROUTER_SHADOW_PROVIDER, reason: classification}, quota: quotaTelemetry(null, {error: {classification}}), defer: deferTelemetry(classification, error, now)};
  }
  if (activeCalls >= 1) {
    const error = Object.assign(new Error("OpenRouter shadow lane concurrency is capped at one in-flight request"), {code: "OPENROUTER_CONCURRENCY_CAP"});
    const classification = classifyError(error);
    return {...base, ok: false, status: "deferred", errorClass: classification, code: classification, error: error.message, authoritative: false, quarantined: true, completionStatus: "rejected-before-dispatch", available: false, availability: {available: false, status: "deferred", provider: OPENROUTER_SHADOW_PROVIDER, reason: classification}, quota: quotaTelemetry(null, {error: {classification}}), defer: deferTelemetry(classification, error, now)};
  }
  const invoke = async () => {
    if (activeCalls >= 1) throw Object.assign(new Error("OpenRouter shadow lane concurrency is capped at one in-flight request"), {code: "OPENROUTER_CONCURRENCY_CAP"});
    activeCalls += 1;
    try {
      const content = [{type: "text", text: text(prompt)}, ...prepared.map(item => ({type: "image_url", image_url: {url: `data:${item.mimeType};base64,${item.base64}`}}))];
      const response = await requestJsonImpl(OPENROUTER_SHADOW_ENDPOINT, {
        method: "POST",
        headers: {authorization: `Bearer ${key}`, "content-type": "application/json", "x-title": "Wassup Doc shadow assist"},
        body: JSON.stringify({model, messages: [{role: "user", content}], temperature: 0, max_tokens: outputBudget.providerOutputTokens, response_format: {type: "json_object"}}),
      }, timeoutMs, 1);
      const responseText = parseContent(response);
      if (!responseText) throw Object.assign(new Error("OpenRouter shadow response contained no content"), {code: "OPENROUTER_RESPONSE_INVALID"});
      const completion = validateLlmCompletion({
        response: {...response, text: responseText, finishReason: response?.choices?.[0]?.finish_reason, requestId: response?.id, responseId: response?.id},
        provider: OPENROUTER_SHADOW_PROVIDER,
        model: text(response?.model) || model,
        budget: outputBudget.budget,
        strictJson: true,
      });
      if (!completion.ok) {
        throw Object.assign(new Error(completion.reason), {code: completion.errorClass, completionTelemetry: completion.telemetry, outputBudget: outputBudget.budget, quarantined: true, completionStatus: "non-authoritative"});
      }
      const usage = response?.usage || null;
      return {observation: assertNoEvidenceClaims(parseStructured(completion.text) || {text: completion.text}), usage, actualModel: text(response?.model) || model, requestId: text(response?.id), responseId: completion.responseId, finishReason: completion.finishReason, outputBudget: outputBudget.budget, completionTelemetry: completion.telemetry, quota: quotaTelemetry(response, {usage})};
    } finally { activeCalls = Math.max(0, activeCalls - 1); }
  };
  const envelope = await runAnalysis({
    root,
    namespace: "openrouter-shadow",
    identity,
    invoke,
    timeoutMs,
    provenance: {provider: OPENROUTER_SHADOW_PROVIDER, model, backend: "openrouter-chat-completions", purpose, transmissionAuthorized: true, authoritative: false, evidenceAdmission: false},
  });
  if (envelope.ok) {
    const value = envelope.value || {};
    return {...base, ...envelope, status: envelope.status, value: assertNoEvidenceClaims(value.observation || value), actualModel: value.actualModel || model, requestId: value.requestId || "", responseId: value.responseId || null, finishReason: value.finishReason || null, usage: value.usage || null, outputBudget: value.outputBudget || outputBudget.budget, completionTelemetry: value.completionTelemetry || null, quota: value.quota || quotaTelemetry(null), defer: null};
  }
  const classification = classifyError(envelope.error || {});
  return {...base, ...envelope, status: envelope.status === "unavailable" ? "unavailable" : envelope.status, ok: false, errorClass: classification, code: classification, authoritative: false, quarantined: true, completionStatus: "non-authoritative", available: false, availability: {available: false, status: envelope.status || "unavailable", provider: OPENROUTER_SHADOW_PROVIDER, reason: classification}, quota: quotaTelemetry(null, {error: {classification}}), defer: ["rate-limit", "provider-unavailable", "credit-exhausted"].includes(classification) ? deferTelemetry(classification, envelope.error, now) : null};
}

/**
 * Execute at most twenty independent fixture cases sequentially. This is a canary/shadow
 * harness only; it never writes work orders or converts observations into review evidence.
 */
export async function runOpenRouterShadowCanary({cases = [], maxCases = OPENROUTER_SHADOW_MAX_CASES, ...options} = {}) {
  const bounded = Array.isArray(cases) ? cases.slice(0, Math.min(OPENROUTER_SHADOW_MAX_CASES, Math.max(0, Number(maxCases) || 0))) : [];
  const results = [];
  for (const item of bounded) results.push(await runOpenRouterShadowAnalysis({...options, ...item}));
  return {
    ok: results.every(result => result.ok === true),
    status: results.length ? (results.every(result => result.ok === true) ? "completed" : "partial") : "empty",
    caseCount: results.length,
    maxCases: OPENROUTER_SHADOW_MAX_CASES,
    results,
    authoritative: false,
    evidenceAdmission: false,
    reviewerQuorumEligible: false,
    canPruneFrontier: false,
  };
}

export function openRouterShadowMayAuthorEvidence() { return false; }
export function openRouterShadowCanPruneFrontier() { return false; }
export function openRouterShadowReviewerQuorumEligible() { return false; }
export {classifyError as classifyOpenRouterShadowError};
