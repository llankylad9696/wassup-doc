import fs from "node:fs";
import path from "node:path";

// SHARED LLM PROVIDER LIMITS (2026-07-27). Every task tool that sends media or long/many-item
// input to Gemini needs to stay within the SAME provider ceilings -- inline media size,
// beat/item batch size, output-length tolerance. Before this file, each tool hardcoded its own copy
// (llm_review_media.mjs's 20MB cap, llm_triage_candidates.mjs's 5MB preview cap,
// llm_draft_storyboard.mjs's 25-beat chunk size, llm_draft_text.mjs's 1.15x tolerance) -- exactly
// the "two copies of a check drifting apart" failure build/tools/CLAUDE.md warns about. One place,
// imported everywhere.
//
// Values here are EMPIRICALLY VERIFIED against live provider behavior this session, not guessed:
// - Gemini native video: a 2.7MB clip returned accurate content description at 528 video tokens.
// - Gemini inline media: 20MB was chosen as a safe ceiling well under any documented request-size
//   limit (Gemini's own request-size ceiling makes large video strips impractical inline).
// - Gemini free-tier RPM/TPM/RPD are NOT published in the docs (AI Studio dashboard only) -- there
//   is no discoverable hard number to encode, so callers must back off adaptively on 429 rather
//   than pre-check a limit that doesn't exist in the docs.
// - A real EP001 storyboard revision has 194 beats -- far past what one ~3500-token call can
//   review; 25 beats/chunk with 3-beat overlap (so a cross-chunk transition isn't judged blind)
//   was verified to produce full, gap-free coverage on that exact real revision.
// - A single doc-consolidation pass under-trimmed a real 6219-char doc to 5313 against a 3000
//   target (14% over); iterating with the actual overshoot named explicitly converged to 106%
//   of target in 2 passes on that same real fixture.

// Visual-triage volume cap (2026-07-28): a real EP001 media plan averaged ~51 image candidates
// per allocation (6,055 total across 119 items) -- far more than a narrowing pass needs, and more
// than the Gemini free tier's combined daily budget across every fallback model+key can cover in
// one day (see llm_routing.json's geminiModelFallback note). Metadata triage already orders
// survivors most-to-least promising; visual triage only needs to look at the front of that order,
// same "keep shortlist minimal" principle --strips already applies to materialization.
export const VISUAL_TRIAGE_MAX_CANDIDATES = 10;

export const GEMINI_MAX_INLINE_MEDIA_BYTES = 20 * 1024 * 1024;
// A smaller ceiling for PREVIEW-stage triage specifically (author_stock_shortlist/triage read a
// provider's preview thumbnail, which should always be small; a response far larger than a real
// thumbnail is a signal something is misconfigured, not a preview to trust).
export const GEMINI_MAX_PREVIEW_BYTES = 5 * 1024 * 1024;

// Beat/item-list chunking (storyboard review, and any future per-item review over a long list).
export const DEFAULT_CHUNK_SIZE = 25;
export const DEFAULT_CHUNK_OVERLAP = 3;

// OUTPUT-BUDGET CONTRACT (Build-1/GAP-001).  Every provider adapter must perform this
// admission before it dispatches a request and must validate the returned completion through
// `validateLlmCompletion` before exposing text to a caller.  The provider's max token field is
// intentionally kept separate from the requested logical ceiling: the difference is reserved
// headroom for a complete terminating envelope and is recorded in telemetry, never guessed away.
export const OUTPUT_BUDGET_SCHEMA_VERSION = 1;
export const OUTPUT_HEADROOM_RATIO = 0.35;
export const OUTPUT_BUDGET_FAILURE = "output-budget-rejected";
export const STRUCTURED_OUTPUT_FAILURE = "structured-output-rejected";

// A refusal made before the provider boundary is infrastructure/config evidence, never a
// semantic review result.  Keep this list shared so S15 can preserve the distinction through
// beat aggregation and retry the exact units once the route is healthy.
export const PRE_DISPATCH_FAILURE_CLASSES = Object.freeze(new Set([
  OUTPUT_BUDGET_FAILURE,
  STRUCTURED_OUTPUT_FAILURE,
  "resolved-provider-mismatch",
  "s15-review-scope-invalid",
  "preflight-rejected",
  "provider-deprecated",
  "episode-spend-ceiling",
  "lane-invalid",
  "routing-policy-violation",
  "credential-required",
  "credential-blocked",
  "provider-credential-missing",
  "auth-failed",
  "agent-space-auth-required",
  "claude-auth-required",
]));

export function isPreDispatchFailure(value = {}) {
  if (value?.preDispatch === true || value?.completionStatus === "rejected-before-dispatch") return true;
  const errorClass = String(value?.errorClass || value?.code || "").trim().toLowerCase();
  return PRE_DISPATCH_FAILURE_CLASSES.has(errorClass);
}

export function classifyPreDispatchFailure(value = {}) {
  const rows = Array.isArray(value?.results) ? value.results : [];
  if (value?.preDispatchPending === true) return "provider_unavailable";
  if (rows.length) return rows.every(isPreDispatchFailure) ? "provider_unavailable" : null;
  return isPreDispatchFailure(value) ? "provider_unavailable" : null;
}

export function isPreDispatchReviewGap(value = {}) {
  const gapClass = String(value?.classification || "").trim().toLowerCase().replaceAll("_", "-");
  if (["provider-unavailable", "provider-deferred", "pre-dispatch", "pre-dispatch-refused"].includes(gapClass)) return true;
  const text = `${value?.reason || ""} ${value?.detail || ""} ${value?.error || ""}`.toLowerCase();
  return /provider output capacity is missing or unverifiable|output[- ]budget|structured[- ]output|route(?:\s+resolution)?|credential|authentication|preflight|spend ceiling/.test(text);
}

/**
 * Stable terminal envelope shared by every provider-facing adapter.  The envelope deliberately
 * carries both `errorClass` and `code`: older callers group on errorClass while newer orchestration
 * records use code as the machine-readable discriminator.  `availability` is explicit so a
 * credential/transport/preflight refusal cannot be mistaken for a successful zero-cost result.
 */
export function typedFailure({
  errorClass = "provider-error",
  reason = "provider operation failed",
  completionStatus = "non-authoritative",
  retryable = false,
  provider = null,
  model = null,
  outputBudget = null,
  completionTelemetry = null,
  usage = {},
  ...extra
} = {}) {
  const stable = String(errorClass || "provider-error").trim() || "provider-error";
  const message = String(reason || stable);
  const availability = {
    available: false,
    status: "unavailable",
    provider: provider || null,
    model: model || null,
    reason: stable,
  };
  const terminalTelemetry = completionTelemetry && typeof completionTelemetry === "object"
    ? completionTelemetry
    : {
      available: false,
      status: "unavailable",
      requestId: null,
      responseId: null,
      finishReason: null,
      usage: {available: false, promptTokens: null, completionTokens: null, totalTokens: null},
      completionStatus,
      failure: stable,
    };
  return {
    ok: false,
    fallback: true,
    retryable: Boolean(retryable),
    errorClass: stable,
    code: stable,
    reason: message,
    error: message,
    text: "",
    usage: usage && typeof usage === "object" ? usage : {},
    costUsd: 0,
    authoritative: false,
    quarantined: true,
    completionStatus,
    preDispatch: completionStatus === "rejected-before-dispatch" || PRE_DISPATCH_FAILURE_CLASSES.has(stable),
    available: false,
    availability,
    ...(outputBudget ? {outputBudget} : {}),
    completionTelemetry: terminalTelemetry,
    ...extra,
  };
}

const integer = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : fallback;
};

/**
 * Admit one output budget without performing I/O.  `requestedOutputTokens` is the logical
 * contract.  `providerMaxOutputTokens` is the provider ceiling and must not be smaller than the
 * logical contract.  A separate reservation is retained so context/quota schedulers can account
 * for the required >=35% response headroom without increasing a caller's logical answer size.
 */
export function admitOutputBudget({
  requestedOutputTokens,
  maxOutputTokens,
  maxTokens,
  inputTokens = 0,
  contextWindow = null,
  headroomRatio = OUTPUT_HEADROOM_RATIO,
  provider = null,
  model = null,
  requestId = null,
  // Every supported adapter must expose a native output-limit field.  This is deliberately
  // explicit: merely mentioning a reservation in telemetry is not an admission.
  reservationControl = "max_tokens",
  supportsOutputReservation = true,
  providerMaxOutputTokens = null,
  capacitySource = null,
} = {}) {
  const requested = integer(requestedOutputTokens ?? maxTokens ?? maxOutputTokens);
  const hasProviderCapacity = providerMaxOutputTokens != null || maxOutputTokens != null;
  const providerMax = integer(providerMaxOutputTokens ?? maxOutputTokens);
  const ratio = Math.max(OUTPUT_HEADROOM_RATIO, Number.isFinite(Number(headroomRatio)) ? Number(headroomRatio) : OUTPUT_HEADROOM_RATIO);
  const headroom = Math.max(1, Math.ceil(requested * ratio));
  const reserved = requested + headroom;
  const telemetry = {
    schemaVersion: OUTPUT_BUDGET_SCHEMA_VERSION,
    requestedOutputTokens: requested,
    providerMaxOutputTokens: providerMax,
    providerOutputTokens: reserved,
    dispatchOutputTokens: reserved,
    reservedOutputTokens: reserved,
    reservedHeadroomTokens: headroom,
    headroomRatio: requested > 0 ? headroom / requested : ratio,
    minimumHeadroomRatio: OUTPUT_HEADROOM_RATIO,
    inputTokens: integer(inputTokens),
    provider: provider || null,
    model: model || null,
    requestId: requestId || null,
    reservationControl: reservationControl || null,
    reservationSupported: supportsOutputReservation === true,
    capacitySource: capacitySource || (providerMaxOutputTokens != null ? "explicit-provider-model" : maxOutputTokens != null ? "caller-ceiling" : null),
    capacityVerified: hasProviderCapacity && providerMax > 0,
    admitted: false,
    failure: null,
  };
  const fail = reason => ({ok: false, reason, errorClass: OUTPUT_BUDGET_FAILURE, budget: telemetry});
  if (requested < 1) return fail("requested output token ceiling must be a positive integer");
  if (!hasProviderCapacity || providerMax < 1) return fail("provider output capacity is missing or unverifiable");
  if (providerMax < requested) return fail("provider output ceiling is below the requested logical ceiling");
  if (!supportsOutputReservation || !["max_tokens", "max_output_tokens", "maxOutputTokens"].includes(String(reservationControl || "")))
    return fail("provider does not expose a supported native output reservation control");
  if (telemetry.reservedHeadroomTokens / requested < OUTPUT_HEADROOM_RATIO)
    return fail("provider output budget does not reserve the required 35% response headroom");
  if (reserved > providerMax) return fail(`provider output ceiling cannot reserve requested output plus 35% headroom (${reserved} > ${providerMax})`);
  const context = contextWindow == null ? null : integer(contextWindow);
  if (context != null && telemetry.inputTokens + reserved > context) {
    return fail(`input plus output reservation exceeds provider context window (${telemetry.inputTokens + reserved} > ${context})`);
  }
  telemetry.admitted = true;
  return {
    ok: true,
    requestedOutputTokens: requested,
    providerMaxOutputTokens: providerMax,
    reservedOutputTokens: reserved,
    providerOutputTokens: reserved,
    dispatchOutputTokens: reserved,
    reservedHeadroomTokens: headroom,
    headroomRatio: telemetry.headroomRatio,
    budget: telemetry,
  };
}

const TERMINAL_FINISH_REASONS = new Set(["stop", "end_turn", "tool_calls", "eos", "completed"]);

const SUPPORTED_SCHEMA_KEYS = new Set([
  "type", "properties", "required", "additionalProperties", "items", "enum", "const",
  "minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems",
]);

function plainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/** Validate only the JSON-schema subset the adapters can verify locally.  Unknown keywords,
 * references and combinators are rejected before dispatch rather than advertised as strict. */
export function validateStructuredSchema(schema, pathName = "schema") {
  if (!plainObject(schema)) return {ok: false, reason: `${pathName} must be a JSON object`};
  for (const key of Object.keys(schema)) {
    if (!SUPPORTED_SCHEMA_KEYS.has(key)) return {ok: false, reason: `${pathName} uses unsupported or unverifiable keyword ${key}`};
  }
  const types = schema.type == null ? [] : (Array.isArray(schema.type) ? schema.type : [schema.type]);
  const allowedTypes = new Set(["object", "array", "string", "number", "integer", "boolean", "null"]);
  if (types.length && types.some(type => !allowedTypes.has(type))) return {ok: false, reason: `${pathName}.type is unsupported`};
  if (schema.properties != null) {
    if (!plainObject(schema.properties)) return {ok: false, reason: `${pathName}.properties must be an object`};
    for (const [key, child] of Object.entries(schema.properties)) {
      const checked = validateStructuredSchema(child, `${pathName}.properties.${key}`);
      if (!checked.ok) return checked;
    }
  }
  if (schema.items != null) {
    const checked = validateStructuredSchema(schema.items, `${pathName}.items`);
    if (!checked.ok) return checked;
  }
  if (schema.required != null && (!Array.isArray(schema.required) || schema.required.some(key => typeof key !== "string")))
    return {ok: false, reason: `${pathName}.required must be an array of strings`};
  if (schema.additionalProperties != null && typeof schema.additionalProperties !== "boolean")
    return {ok: false, reason: `${pathName}.additionalProperties must be boolean`};
  for (const key of ["minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems"]) {
    if (schema[key] != null && (!Number.isInteger(schema[key]) || schema[key] < 0) && ["minLength", "maxLength", "minItems", "maxItems"].includes(key))
      return {ok: false, reason: `${pathName}.${key} must be a non-negative integer`};
    if (schema[key] != null && !Number.isFinite(Number(schema[key]))) return {ok: false, reason: `${pathName}.${key} must be numeric`};
  }
  if (schema.enum != null && (!Array.isArray(schema.enum) || !schema.enum.length)) return {ok: false, reason: `${pathName}.enum must be a non-empty array`};
  return {ok: true};
}

function schemaTypeMatches(value, type) {
  if (type === "null") return value === null;
  if (type === "object") return plainObject(value);
  if (type === "array") return Array.isArray(value);
  if (type === "string") return typeof value === "string";
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  if (type === "integer") return Number.isInteger(value);
  if (type === "boolean") return typeof value === "boolean";
  return true;
}

export function validateStructuredValue(value, schema, pathName = "response") {
  const checked = validateStructuredSchema(schema);
  if (!checked.ok) return checked;
  const types = schema.type == null ? [] : (Array.isArray(schema.type) ? schema.type : [schema.type]);
  if (types.length && !types.some(type => schemaTypeMatches(value, type))) return {ok: false, reason: `${pathName} has the wrong JSON type`};
  if (schema.enum && !schema.enum.some(candidate => JSON.stringify(candidate) === JSON.stringify(value))) return {ok: false, reason: `${pathName} is not in enum`};
  if (schema.const !== undefined && JSON.stringify(schema.const) !== JSON.stringify(value)) return {ok: false, reason: `${pathName} does not match const`};
  if (typeof value === "string") {
    if (schema.minLength != null && value.length < schema.minLength) return {ok: false, reason: `${pathName} is shorter than minLength`};
    if (schema.maxLength != null && value.length > schema.maxLength) return {ok: false, reason: `${pathName} exceeds maxLength`};
  }
  if (typeof value === "number") {
    if (schema.minimum != null && value < schema.minimum) return {ok: false, reason: `${pathName} is below minimum`};
    if (schema.maximum != null && value > schema.maximum) return {ok: false, reason: `${pathName} exceeds maximum`};
  }
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) return {ok: false, reason: `${pathName} has fewer than minItems`};
    if (schema.maxItems != null && value.length > schema.maxItems) return {ok: false, reason: `${pathName} exceeds maxItems`};
    if (schema.items) for (let i = 0; i < value.length; i++) {
      const child = validateStructuredValue(value[i], schema.items, `${pathName}[${i}]`);
      if (!child.ok) return child;
    }
  }
  if (plainObject(value)) {
    for (const key of schema.required || []) if (!Object.prototype.hasOwnProperty.call(value, key)) return {ok: false, reason: `${pathName} is missing required property ${key}`};
    const properties = plainObject(schema.properties) ? schema.properties : {};
    if (schema.additionalProperties === false) for (const key of Object.keys(value)) if (!Object.prototype.hasOwnProperty.call(properties, key)) return {ok: false, reason: `${pathName} contains unsupported property ${key}`};
    for (const [key, childSchema] of Object.entries(properties)) if (Object.prototype.hasOwnProperty.call(value, key)) {
      const child = validateStructuredValue(value[key], childSchema, `${pathName}.${key}`);
      if (!child.ok) return child;
    }
  }
  return {ok: true};
}

export function normalizeStructuredContract({jsonMode = false, responseFormat = null, responseJsonSchema = null} = {}) {
  if (!jsonMode && responseFormat == null && responseJsonSchema == null) return {ok: true, strictJson: false, schema: null, responseFormat: null};
  const format = responseFormat || (responseJsonSchema ? {type: "json_schema", json_schema: {name: "structured_output", strict: true, schema: responseJsonSchema}} : {type: "json_object"});
  if (!plainObject(format) || !["json_object", "json_schema"].includes(format.type)) return {ok: false, errorClass: STRUCTURED_OUTPUT_FAILURE, reason: "unsupported response_format type"};
  if (format.type === "json_object") return {ok: true, strictJson: true, schema: {type: "object"}, responseFormat: {type: "json_object"}};
  const descriptor = format.json_schema;
  if (!plainObject(descriptor) || descriptor.strict !== true || typeof descriptor.name !== "string" || !descriptor.name.trim()) return {ok: false, errorClass: STRUCTURED_OUTPUT_FAILURE, reason: "json_schema requires a named strict schema"};
  const checked = validateStructuredSchema(descriptor.schema, "response_format.json_schema.schema");
  if (!checked.ok) return {ok: false, errorClass: STRUCTURED_OUTPUT_FAILURE, reason: checked.reason};
  return {ok: true, strictJson: true, schema: descriptor.schema, responseFormat: {type: "json_schema", json_schema: {...descriptor, strict: true}}};
}

function normalizeUsage(usage) {
  if (!usage || typeof usage !== "object") return {promptTokens: null, completionTokens: null, totalTokens: null, available: false};
  const pick = (...keys) => {
    for (const key of keys) {
      const number = Number(usage[key]);
      if (Number.isFinite(number) && number >= 0) return number;
    }
    return null;
  };
  const promptTokens = pick("promptTokens", "prompt_tokens", "inputTokens", "input_tokens");
  const completionTokens = pick("completionTokens", "completion_tokens", "outputTokens", "output_tokens");
  const totalTokens = pick("totalTokens", "total_tokens");
  return {promptTokens, completionTokens, totalTokens, available: promptTokens != null || completionTokens != null || totalTokens != null};
}

/**
 * Validate one provider completion envelope.  A response that is truncated, has no terminal
 * reason, has no assistant text, or is not a complete structured envelope is non-authoritative.
 * This function is pure and intentionally does not retry or write a new telemetry sink.
 */
export function validateLlmCompletion({response, provider = null, model = null, budget = null, strictJson = false, responseFormat = null, responseJsonSchema = null} = {}) {
  const base = {
    provider: provider || null,
    model: model || null,
    requestId: response?.requestId || response?.responseId || response?.id || null,
    responseId: response?.responseId || response?.id || null,
    budget: budget || null,
    usage: normalizeUsage(response?.usage),
    completionStatus: "invalid",
  };
  const fail = (reason, errorClass = "incomplete-completion") => ({ok: false, errorClass, reason, telemetry: {...base, completionStatus: "non-authoritative", failure: reason}});
  if (!response || typeof response !== "object") return fail("provider returned no completion envelope");
  const finishRaw = response.finishReason ?? response.finish_reason ?? response.choices?.[0]?.finish_reason ?? response.stop_reason;
  const finishReason = String(finishRaw ?? "").trim().toLowerCase();
  if (!finishReason) return fail("provider completion omitted a terminal finish reason", "missing-termination");
  if (["length", "max_tokens", "content_filter", "cancelled", "canceled", "timeout", "truncated"].includes(finishReason)) return fail(`provider completion terminated non-authoritatively (${finishReason})`, "truncated-completion");
  if (!TERMINAL_FINISH_REASONS.has(finishReason)) return fail(`provider completion has unknown terminal reason (${finishReason})`, "incomplete-completion");
  let text = response.text;
  if (text == null && response.choices?.[0]?.message) text = response.choices[0].message.content;
  if (Array.isArray(text)) text = text.map(item => typeof item === "string" ? item : item?.text || item?.content || "").join("");
  text = String(text ?? "").trim();
  if (!text) return fail("provider completion contained no assistant text", "empty-completion");
  if (strictJson || responseFormat || responseJsonSchema) {
    const contract = normalizeStructuredContract({jsonMode: true, responseFormat, responseJsonSchema});
    if (!contract.ok) return fail(contract.reason, contract.errorClass || STRUCTURED_OUTPUT_FAILURE);
    let parsed;
    try { parsed = JSON.parse(text); }
    catch { return fail("strict structured completion is not valid JSON", "invalid-structured-completion"); }
    const shape = validateStructuredValue(parsed, contract.schema);
    if (!shape.ok) return fail(shape.reason, "invalid-structured-completion");
  }
  // Usage is evidence to inspect, not a standalone rejection condition.  Providers may report
  // completion/reasoning accounting that is a few tokens above the caller's logical answer
  // ceiling even when the transport terminated normally and the payload is complete.  Preserve
  // both counts so the active authority can disposition the overage without silently treating it
  // as truncation.  Actual truncation was rejected above from the terminal finish reason.
  const requestedOutputTokens = Number.isFinite(Number(budget?.requestedOutputTokens))
    ? Number(budget.requestedOutputTokens)
    : null;
  const returnedCompletionTokens = base.usage.completionTokens;
  const usageOverage = requestedOutputTokens != null
    && returnedCompletionTokens != null
    && returnedCompletionTokens > requestedOutputTokens;
  const completionStatus = usageOverage ? "complete_with_usage_overage" : "complete";
  const completeTelemetry = {
    ...base,
    completionStatus,
    finishReason,
    failure: null,
    usageOverage,
    requestedOutputTokens,
    returnedCompletionTokens,
  };
  return {
    ok: true,
    text,
    finishReason,
    usage: completeTelemetry.usage,
    requestId: completeTelemetry.requestId,
    responseId: completeTelemetry.responseId,
    telemetry: completeTelemetry,
  };
}

/**
 * Split a list into overlapping windows so no item is judged with zero context of its neighbors,
 * while guaranteeing every item appears in at least one chunk (verified against a real 194-item
 * storyboard revision: 9 chunks, 194/194 unique ids covered, no gaps).
 */
export function chunkWithOverlap(list, chunkSize = DEFAULT_CHUNK_SIZE, overlap = DEFAULT_CHUNK_OVERLAP) {
  // Fail closed on a non-array: the old `!Array.isArray(list) || ...` early return handed back
  // [list], so a caller that passed a string (or an object of items) got one "chunk" that is not a
  // list of items at all, and the reviewer downstream silently judged garbage instead of erroring.
  if (!Array.isArray(list)) throw new Error(`chunkWithOverlap: expected an array, got ${list === null ? "null" : typeof list}`);
  if (list.length <= chunkSize) return [list];
  const step = Math.max(1, chunkSize - overlap);
  const chunks = [];
  for (let start = 0; start < list.length; start += step) {
    chunks.push(list.slice(start, start + chunkSize));
    if (start + chunkSize >= list.length) break;
  }
  return chunks;
}

// Iterative-tightening defaults for text-compression tasks (doc consolidation, and any future
// "shrink text to a target size" task). A single pass is not a budget; iterate with the actual
// overshoot named explicitly, bounded so a stubborn model can never loop forever.
export const COMPRESSION_TOLERANCE = 1.15; // accept up to 15% over target before retrying
export const COMPRESSION_MAX_PASSES = 3;

/**
 * Fetch a remote resource and reject anything larger than maxBytes BEFORE reading the full body
 * into memory where avoidable -- content-length is checked first when present, then the actual
 * buffer size is checked as a fallback for servers that omit it.
 */
// SHARED CONCURRENCY POOL (2026-07-28): llm_triage_candidates.mjs, llm_review_frames.mjs, and
// llm_review_audio.mjs each grew their own copy of this exact loop -- the "two copies of a check
// drifting apart" failure this file exists to prevent. One place, imported everywhere.
// RAISED 8->24 (2026-07-30): 8 was sized defensively for a 2-key pool where a burst of concurrent
// calls all racing the SAME combo could overshoot before any of them got recorded. Two things
// changed: (1) llm_rate_tracker.mjs's reserveIfAvailable now claims a combo's slot synchronously
// before the network call, so a combo already at its ceiling is skipped in favor of the next
// combo instead of firing anyway -- concurrency can no longer cause overshoot, only wall-clock
// efficiency changes; (2) the key pool grew from 2 to 14 live keys (2026-07-30), so there are far
// more genuinely-available combos to spread a burst across at once. 24 is a wall-clock-driven
// choice, not a safety ceiling -- raise it further if a real run shows most of the pool sitting
// idle mid-batch.
// RAISED 2026-07-30 (user-directed: "this run determines how other runs work for future videos so
// we have to implement all fixes the moment we find an issue" -- no half-optimized baseline). 24 was
// set when the key pool was 7 keys and the reservation system had a real TOCTOU race; both are fixed
// now (23 keys, synchronous reserve-before-call, fail-closed on known-exhausted combos, ~20%
// safety-margined limits). Combined primary-model capacity alone is ~24rpm x 23 keys = ~550/min for
// gemma-4-31b-it, before its 26B sibling and the Flash fallback chain are even touched -- 24
// concurrent lanes couldn't come close to saturating that. Raising is safe specifically because the
// reservation/fail-closed system now self-limits correctly instead of overshooting: a combo with no
// room just gets skipped, it never gets hammered.
export const REVIEW_CONCURRENCY = 48;

// MEDIA-CARRYING REVIEWS ARE NOT RATE-LIMITED THE SAME WAY (2026-08-07). Every justification above
// reasons about REQUESTS per minute, and on that axis 48 is genuinely safe. It is the wrong axis for
// media review. A call carrying an inline video strip spends up to GEMINI_MAX_INLINE_MEDIA_BYTES of
// base64 -- thousands of times a text call's token cost -- so 48 concurrent lanes blow the TOKENS-per
// -minute ceiling long before they trouble the request ceiling, and the reservation system cannot
// prevent it: it reserves a slot per REQUEST, so it counts a 20MB video call and a one-line text call
// identically. Confirmed live on the EP900 fixture -- a 429 storm at 48 lanes on inline video, with
// the request budget nowhere near exhausted.
//
// ADAPTIVE MEDIA LANES (2026-08-15). A fixed 12 is a safe floor, not a key-pool size. The first
// key-count experiment proved that credential count alone is not quota authority: 19 configured
// credentials produced a synchronized 429 wave, which is consistent with a shared project/model
// boundary. Start with the configured pool when no shared-scope evidence exists, but immediately
// cap future batches after a recent cross-key outage. The cap is deliberately a scheduler backstop;
// llm_rate_tracker remains the authoritative RPM/TPM/RPD reservation gate.
export const MEDIA_REVIEW_MIN_CONCURRENCY = 12;
export const MEDIA_REVIEW_MAX_CONCURRENCY = 48;
export const MEDIA_REVIEW_LANES_PER_CREDENTIAL = 2;
export const MEDIA_REVIEW_SHARED_SCOPE_MAX_CONCURRENCY = 6;
// Keep a cross-process warm-up brake after a synchronized provider throttle.  A one-minute
// Retry-After only protects the current calls; immediately rebuilding a 38-lane pool after that
// minute recreates the same burst before the provider's rolling minute/TPM window has recovered.
// The breaker still ramps back to the configured key-derived capacity once this observation window
// is quiet, so healthy pools are not permanently underfilled.
export const MEDIA_REVIEW_SHARED_SCOPE_LOOKBACK_MS = 30 * 60 * 1000;

/** Count distinct non-empty Gemini quota units without exposing their values. */
export function configuredGeminiKeyCount(env = {}) {
  const identities = new Set();
  for (const name of Object.keys(env)
    .filter((name) => /^GEMINI_API_KEY(?:_\d+)?$/.test(name))
    .sort((a, b) => (Number(a.split("_").pop()) || 1) - (Number(b.split("_").pop()) || 1))) {
    const value = String(env[name] || "").trim();
    if (!value || /^PENDING$/i.test(value)) continue;
    const suffix = name === "GEMINI_API_KEY" ? "" : name.slice("GEMINI_API_KEY".length);
    const group = String(env[`${name}_QUOTA_GROUP`] || env[`GEMINI_QUOTA_GROUP${suffix}`] || "").trim();
    identities.add(group ? `group:${group}` : `key:${value}`);
  }
  return identities.size;
}

/** Detect recent explicitly-declared shared-scope Gemini throttling without exposing keys or
 * treating independent project failures as a project outage. The runtime observation is
 * deliberately short-lived so a healthy pool can ramp back up after the provider window clears. */
export function recentGeminiSharedScopeSignal(root, lookbackMs = MEDIA_REVIEW_SHARED_SCOPE_LOOKBACK_MS) {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(root, "build", "runtime", "provider_rate_limit_state.json"), "utf8"));
    const now = Date.now();
    const rows = Object.values(state?.observations || {}).filter(row =>
      row?.provider === "gemini" && row?.scope === "project-model-endpoint" &&
      ["rate-limited", "shared-scope-rate-limited", "rate-limit-predicted"].includes(row?.classification) &&
      Date.parse(row?.observedAt || "") >= now - lookbackMs &&
      Date.parse(row?.eligibleAt || "") > now,
    );
    // Independent per-key failures are not evidence of a shared project boundary. A wildcard
    // observation is written only by the explicitly enabled shared-scope circuit breaker;
    // otherwise this scheduler must preserve the configured per-key lane capacity.
    return rows.some(row => row.model === "*" || row.classification === "shared-scope-rate-limited");
  } catch { return false; }
}

/** Return the adaptive media/audio review cap without touching persistent quota state. */
export function mediaReviewConcurrency({ keyCount = 0, min = MEDIA_REVIEW_MIN_CONCURRENCY, max = MEDIA_REVIEW_MAX_CONCURRENCY, sharedScope = false, sharedMax = MEDIA_REVIEW_SHARED_SCOPE_MAX_CONCURRENCY } = {}) {
  const keys = Math.max(1, Math.floor(Number(keyCount) || 0));
  const floor = Math.max(1, Math.floor(Number(min) || MEDIA_REVIEW_MIN_CONCURRENCY));
  const ceiling = Math.max(floor, Math.floor(Number(max) || MEDIA_REVIEW_MAX_CONCURRENCY));
  const computed = Math.min(ceiling, Math.max(floor, keys * MEDIA_REVIEW_LANES_PER_CREDENTIAL));
  return sharedScope ? Math.min(computed, Math.max(1, Math.floor(Number(sharedMax) || MEDIA_REVIEW_SHARED_SCOPE_MAX_CONCURRENCY))) : computed;
}

// Compatibility alias for smaller tools that have not yet adopted adaptive resolution.
export const MEDIA_REVIEW_CONCURRENCY = MEDIA_REVIEW_MIN_CONCURRENCY;
export async function runWithConcurrency(items, worker, limit = REVIEW_CONCURRENCY) {
  let cursor = 0;
  const results = new Array(items.length);
  async function lane() {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}

export async function fetchWithSizeCap(url, maxBytes) {
  // Callers treat a null return as "no usable preview, keep the candidate for full review"
  // (never a rejection) -- a network failure fetching a third-party preview host is the same
  // "couldn't triage this one" case as a missing/oversized preview, not a fatal error. Without
  // this try/catch, one CDN hiccup on any of the 193 items threw uncaught and aborted the whole
  // triage batch (confirmed live: identical "fetch failed" abort on two consecutive runs at the
  // same candidate, 2026-07-28).
  let response;
  try { response = await fetch(url, { signal: AbortSignal.timeout(15000) }); }
  catch { return null; }
  if (!response.ok) return null;
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maxBytes) return null;
  let buffer;
  try { buffer = Buffer.from(await response.arrayBuffer()); }
  catch { return null; }
  if (buffer.length > maxBytes) return null;
  return buffer;
}
