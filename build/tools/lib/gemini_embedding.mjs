// Gemini Embedding 2 ranking adapter.
//
// This adapter is intentionally ranking-only. It may order candidate metadata, but its output
// cannot be admitted as a review verdict, selection, attestation, factual evidence, or action
// window. Network use requires an exact episode/purpose/provider transmission authorization; when
// unavailable it returns a deterministic lexical ranking without blocking the caller.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {requestJson} from "./http.mjs";
import {loadEnv, credential} from "./env.mjs";
import {quotaBucketId} from "./llm_rate_tracker.mjs";
import {providerBackoffSnapshot, recordProviderBackoff} from "./provider_rate_limits.mjs";
import {mediaReviewTransmissionAuthority} from "./build_delegation.mjs";
import {analysisIdentity, runAnalysis} from "./analysis_envelope.mjs";
import {createGeminiAdmission} from "./gemini_admission.mjs";
import {geminiKeyFingerprint} from "./gemini_key_loader.mjs";

export const GEMINI_EMBEDDING_MODEL = "gemini-embedding-2";
export const GEMINI_EMBEDDING_CONTRACT = "embedding-ranking-v1";
export const GEMINI_EMBEDDING_PURPOSE = "candidate-ranking";
export const MAX_EMBEDDING_CANDIDATES = 8;

const tokenise = (value) => [...new Set(String(value || "").toLowerCase().split(/[^a-z0-9]+/).filter(token => token.length >= 3))];

export function cosineSimilarity(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || !left.length || left.length !== right.length) return null;
  let dot = 0, leftNorm = 0, rightNorm = 0;
  for (let i = 0; i < left.length; i++) {
    const a = Number(left[i]), b = Number(right[i]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    dot += a * b; leftNorm += a * a; rightNorm += b * b;
  }
  if (!leftNorm || !rightNorm) return null;
  return dot / Math.sqrt(leftNorm * rightNorm);
}

export function deterministicEmbeddingRank(query, candidates = []) {
  const queryTokens = new Set(tokenise(query));
  const rows = candidates.map((candidate, index) => {
    const tokens = tokenise(candidate?.text);
    const overlap = tokens.filter(token => queryTokens.has(token)).length;
    const score = queryTokens.size ? overlap / queryTokens.size : 0;
    return {id: String(candidate?.id || ""), score, rank: index, method: "deterministic-overlap"};
  });
  rows.sort((a, b) => b.score - a.score || a.rank - b.rank || a.id.localeCompare(b.id));
  return rows.map((row, index) => ({...row, rank: index + 1}));
}

function geminiKeyRecords(root) {
  const env = loadEnv(root);
  const names = Object.keys(env).filter(name => /^GEMINI_API_KEY(_\d+)?$/.test(name))
    .sort((a, b) => (Number(a.split("_").pop()) || 1) - (Number(b.split("_").pop()) || 1));
  // Every configured key is a separate project bucket unless the operator explicitly declares a
  // shared quota group.  Do not silently cap this advisory lane at the first two credentials: a
  // quota/auth failure on those projects must be able to rotate through the same complete project
  // pool that the authoritative Gemini client uses.  The embedding path remains ranking-only and
  // its deterministic fallback still protects S15 when no embedding project is eligible.
  return names.map((name, index) => {
    const key = credential(env, name);
    if (!key) return null;
    const suffix = name === "GEMINI_API_KEY" ? "" : name.slice("GEMINI_API_KEY".length);
    const explicitGroup = env[`${name}_QUOTA_GROUP`] || env[`GEMINI_QUOTA_GROUP${suffix}`];
    return {index, name, key, bucketId: quotaBucketId(explicitGroup || key), fingerprint: geminiKeyFingerprint(key)};
  }).filter(Boolean);
}

function authorityFor(root, episode, purpose, provider) {
  try { return mediaReviewTransmissionAuthority(root, {episode, purpose, provider}); }
  catch { return null; }
}

export async function embedTextViaRest({root, text, taskType = "RETRIEVAL_DOCUMENT", timeoutMs = 20_000, request = requestJson} = {}) {
  const keyRecords = geminiKeyRecords(root);
  if (!keyRecords.length) throw Object.assign(new Error("GEMINI_API_KEY is missing or PENDING"), {code: "EMBEDDING_CREDENTIAL_MISSING"});
  const env = loadEnv(root);
  const base = String(env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  const admission = createGeminiAdmission({root});
  let lastError;
  for (const keyRecord of keyRecords) {
    // Embedding is ranking-only, but a quota response still consumes the project's window. Keep
    // the cooldown lane-local so a blocked project does not suppress healthy sibling projects.
    let cooling = false;
    try {
      const snapshot = providerBackoffSnapshot(root, {
        provider: "gemini",
        model: GEMINI_EMBEDDING_MODEL,
        endpoint: "embedContent",
        scope: "project-model-endpoint",
        scopeIdHash: keyRecord.bucketId,
      });
      cooling = snapshot.modelCooling || snapshot.providerCooling;
    } catch { /* a diagnostic cooldown ledger cannot grant or deny ranking authority */ }
    if (cooling) continue;
    let reservation;
    try {
      reservation = admission.reserve({requestId: crypto.randomUUID(), task: "embedding", model: GEMINI_EMBEDDING_MODEL,
        candidates: [{projectId: keyRecord.bucketId, keyFingerprint: keyRecord.fingerprint, keyLabel: keyRecord.name}],
        inputTokens: Math.max(1, Math.ceil(Buffer.byteLength(String(text || ""), "utf8") / 3)), maxOutputTokens: 0, priority: "normal"});
      admission.markDispatched({reservationId: reservation.reservationId});
      const response = await request(`${base}/v1beta/models/${GEMINI_EMBEDDING_MODEL}:embedContent`, {
        method: "POST",
        headers: {"x-goog-api-key": keyRecord.key, "content-type": "application/json"},
        body: JSON.stringify({
          model: `models/${GEMINI_EMBEDDING_MODEL}`,
          content: {parts: [{text: String(text || "")}]},
          embedContentConfig: {taskType, outputDimensionality: 768},
        }),
      }, timeoutMs, 1);
      const values = response?.embedding?.values || response?.embeddings?.[0]?.values;
      if (!Array.isArray(values) || !values.length) throw Object.assign(new Error("Gemini embedding response contained no numeric values"), {code: "EMBEDDING_RESPONSE_INVALID"});
      admission.reconcile({reservationId: reservation.reservationId, outcome: "success", actualInputTokens: Number(response?.usageMetadata?.promptTokenCount || Math.max(1, Math.ceil(Buffer.byteLength(String(text || ""), "utf8") / 3))), actualOutputTokens: 0, actualMediaTokens: 0, providerRequestId: response?.responseId || null});
      return values;
    } catch (error) {
      lastError = error;
      const status = Number(error?.status || 0);
      if (reservation?.reservationId) {
        if (status === 429 || (status === 403 && error?.quotaMetric)) admission.record429({reservationId: reservation.reservationId, status, quotaMetric: error.quotaMetric, quotaScope: "model", retryAfterMs: error.retryAfterMs ?? null, retryAfterRaw: error.retryAfter || null, providerRequestId: error.providerRequestId || null});
        else admission.reconcile({reservationId: reservation.reservationId, outcome: "uncertain"});
      }
      if ([403, 429, 500, 502, 503, 504].includes(status)) {
        try {
          recordProviderBackoff(root, {
            provider: "gemini",
            model: GEMINI_EMBEDDING_MODEL,
            endpoint: "embedContent",
            scope: "project-model-endpoint",
            scopeIdHash: keyRecord.bucketId,
            classification: status === 429 ? "rate-limited" : "provider-unavailable",
            retryAfterMs: Number(error?.retryAfterMs || 0) || undefined,
            status,
            source: "gemini-embedding-rest",
          });
        } catch { /* cooldown telemetry never changes the deterministic fallback contract */ }
      }
      if (![401, 403, 429, 500, 502, 503, 504].includes(Number(error?.status || 0))) break;
    }
  }
  throw lastError || new Error("Gemini embedding request failed");
}

export async function rankCandidates({
  root = process.cwd(),
  episode = "",
  query = "",
  candidates = [],
  maxCandidates = MAX_EMBEDDING_CANDIDATES,
  purpose = GEMINI_EMBEDDING_PURPOSE,
  provider = "gemini",
  authorityResolver = authorityFor,
  embedText = null,
  timeoutMs = 20_000,
} = {}) {
  const bounded = candidates.filter(candidate => candidate?.id != null).slice(0, Math.max(0, Math.min(MAX_EMBEDDING_CANDIDATES, Number(maxCandidates) || 0)));
  const authority = authorityResolver(root, episode, purpose, provider);
  const identity = analysisIdentity({
    input: {query: String(query || ""), candidates: bounded.map(candidate => ({id: String(candidate.id), text: String(candidate.text || "")}))},
    root,
    capability: "candidate-ranking",
    operation: "semantic-rank",
    provider,
    model: GEMINI_EMBEDDING_MODEL,
    backend: "gemini-rest",
    // An unauthorized deterministic fallback must not poison the cache for a later, explicitly
    // authorized embedding pass. The transmission mode is part of the execution contract, not
    // runtime evidence, so changing it invalidates only this bounded ranking task.
    contract: {
      contract: GEMINI_EMBEDDING_CONTRACT,
      purpose,
      maxCandidates: bounded.length,
      transmissionMode: authority ? "authorized" : "unauthorized",
    },
  });
  const deterministic = () => ({ranking: deterministicEmbeddingRank(query, bounded), method: "deterministic-overlap", authoritative: false});
  const invoke = authority
    ? async () => {
        const embed = embedText || ((value, options) => embedTextViaRest({root, text: value, timeoutMs, ...options}));
        const queryVector = await embed(String(query || ""), {taskType: "RETRIEVAL_QUERY"});
        const rows = [];
        for (const candidate of bounded) {
          const vector = await embed(String(candidate.text || ""), {taskType: "RETRIEVAL_DOCUMENT"});
          const score = cosineSimilarity(queryVector, vector);
          if (score == null) throw Object.assign(new Error(`embedding vector for ${candidate.id} is invalid`), {code: "EMBEDDING_VECTOR_INVALID"});
          rows.push({id: String(candidate.id), score, method: GEMINI_EMBEDDING_MODEL});
        }
        rows.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
        return {ranking: rows.map((row, index) => ({...row, rank: index + 1})), method: GEMINI_EMBEDDING_MODEL, authoritative: false};
      }
    : () => { throw Object.assign(new Error("candidate-ranking transmission authorization is not active"), {code: "EMBEDDING_AUTHORIZATION_REQUIRED"}); };
  const envelope = await runAnalysis({
    root,
    namespace: "gemini-embedding",
    identity,
    invoke,
    fallback: deterministic,
    timeoutMs,
    provenance: {provider, model: GEMINI_EMBEDDING_MODEL, backend: "gemini-rest", purpose, transmissionAuthorized: Boolean(authority)},
  });
  return {
    ...envelope,
    value: envelope.value || deterministic(),
    authority: authority ? {purpose, provider, episode: String(episode || "").toUpperCase()} : null,
  };
}

export function embeddingMayAuthorEvidence() { return false; }
