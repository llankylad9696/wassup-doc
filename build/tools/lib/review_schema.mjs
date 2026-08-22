// BOUNDED, CLASSIFIED RECOVERY FROM MALFORMED REVIEWER OUTPUT (2026-08-07).
//
// A model that replies with prose, a bare array, a markdown fence, or truncated JSON has not judged
// the candidate badly -- it has failed to answer in the requested SHAPE. That is a transport-class
// failure, not a verdict, and treating it as a verdict threw away a perfectly good candidate over a
// formatting slip. Here it is retried a bounded number of times with the specific schema error named
// back to the model, and if the model still cannot answer in shape the failure is reported as
// MODEL_OUTPUT_SCHEMA_INVALID: explicit, classified, and retryable, never disguised as a low score.
//
// NOTHING HERE COERCES. A single-element array is not unwrapped into the object it resembles; a
// string that looks like JSON is not re-parsed; missing fields are not defaulted. Silently repairing
// a malformed verdict invents agreement the model never expressed, and the only thing this reviewer
// is for is that its answer is genuinely its own. Fail loudly instead.
//
import { validate as validateJsonSchema } from "./schema_check.mjs";

// This lives in lib/ with the caller injected so the behaviour is testable against malformed output
// without a network call -- the retry path is precisely the one that must not first be observed in
// production.

/** How many EXTRA attempts a schema failure earns. A model that cannot answer in shape twice more
 *  will not answer in shape on the tenth try, and every attempt re-sends the full inline media. */
export const REVIEW_SCHEMA_MAX_RETRIES = 2;

/** Why a reply could not be used, phrased for the model rather than for a log line. */
export function describeSchemaFailure(value, parseError) {
  if (parseError) return `the reply was not valid JSON (${parseError.message})`;
  if (Array.isArray(value)) return "the reply was a JSON array, not a verdict object";
  if (value === null) return "the reply was null, not a verdict object";
  return `the reply was a JSON ${typeof value}, not a verdict object`;
}

/**
 * Detect the narrow output-shape failure that justifies a bounded stronger-model attempt.
 * Full schema, evidence, action-window and ledger admission remain caller-owned checks.
 */
export function matchesRequiredJsonShape(text, schema) {
  let value;
  try { value = JSON.parse(String(text || "")); }
  catch { return false; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const required = Array.isArray(schema?.required) ? schema.required : [];
  return required.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

/**
 * Check the complete provider response contract before deciding whether a stronger lane should
 * be tried. Native provider structured-output controls are useful but not authoritative: a
 * provider can return an object with the right top-level keys while violating nested types,
 * array cardinality, additionalProperties, or action-window fields. The downstream reviewer
 * remains the admission authority; this predicate only decides whether to spend one bounded
 * stronger-model attempt.
 */
export function matchesRequiredJsonSchema(text, schema) {
  let value;
  try { value = JSON.parse(String(text || "")); }
  catch { return false; }
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return false;
  return validateJsonSchema(value, schema).length === 0;
}

/**
 * Give a configured stronger JSON-capable lane one bounded chance after a primary lane
 * transport-successfully returns output that violates the configured JSON schema. Transport
 * failures remain the primary lane's typed result and do not trigger an unrelated escalation.
 */
export async function runJsonShapeEscalation({primary, stronger, schema} = {}) {
  if (typeof primary !== "function" || typeof stronger !== "function")
    throw new Error("runJsonShapeEscalation requires primary and stronger attempt functions");
  const first = await primary();
  if (first?.fallback || matchesRequiredJsonSchema(first?.text, schema))
    return {result: first, escalated: false};
  return {result: await stronger(), escalated: true, primary: first};
}

/**
 * Call `attempt(retryNote, attemptIndex)` until it yields a verdict OBJECT or the retries run out.
 *
 * `attempt` returns whatever the LLM client returned; this only inspects `.fallback` (a transport
 * failure, surfaced immediately and NOT retried here -- the client owns its own backoff) and
 * `.text`. Everything else about the reply is the caller's business.
 *
 * Resolves to either `{ ok: true, parsed, attempts, result }` or
 * `{ ok: false, errorClass: "MODEL_OUTPUT_SCHEMA_INVALID", retryable: true, error, attempts }`,
 * or `{ ok: false, fallback }` when the client gave up.
 */
export async function parseVerdictWithRetry(attempt, maxRetries = REVIEW_SCHEMA_MAX_RETRIES) {
  let schemaError = null;
  let lastResult = null;
  let attempts = 0;
  for (let index = 0; index <= maxRetries; index += 1) {
    const retryNote = schemaError
      ? `\n\nYour previous reply could not be used: ${schemaError}. Reply with ONLY the JSON object described above -- no prose, no markdown fence, no array wrapper.`
      : "";
    const result = await attempt(retryNote, index);
    lastResult = result;
    attempts += 1;
    if (result?.fallback) return { ok: false, fallback: result.reason, errorClass: result.errorClass, retryable: result.retryable, attempts, lastResult: result };
    let value;
    try { value = JSON.parse(result?.text); }
    catch (error) { schemaError = describeSchemaFailure(undefined, error); continue; }
    // Valid JSON is not necessarily a verdict OBJECT (2026-08-06). JSON.parse("null") returns null,
    // and reading .scorecard off it throws an uncaught TypeError that takes down the whole pool
    // instead of failing this one candidate.
    if (!value || typeof value !== "object" || Array.isArray(value)) { schemaError = describeSchemaFailure(value); continue; }
    return { ok: true, parsed: value, attempts, result };
  }
  return {
    ok: false,
    errorClass: "MODEL_OUTPUT_SCHEMA_INVALID",
    retryable: true,
    error: `model did not return a verdict object after ${attempts} attempt(s): ${schemaError}`,
    attempts,
    lastResult,
  };
}
