// Gemini 429 bodies reach the classifier whole, and only a read body with no quota violation counts as provider capacity.
// 2026-10-24: http.mjs cut error bodies to 500 chars; Google's per-minute 429 (QuotaFailure + Help + RetryInfo, ~1,700 chars)
// became unparseable, llm_client took every 429 for provider capacity, and the shared breaker idled all 19 keys.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {request, RESPONSE_BODY_CLASSIFIER_MAX} from "./lib/http.mjs";
import {parseGemini} from "./lib/provider_rate_limits.mjs";

// Shape of the live response captured 2026-10-24 (gemini-3.5-flash-lite, 22-request burst on one key).
const perMinute429 = JSON.stringify({error: {code: 429, status: "RESOURCE_EXHAUSTED",
  message: "You exceeded your current quota, please check your plan and billing details. For more information on this error, " +
    "head to: https://ai.google.dev/gemini-api/docs/rate-limits. To monitor your current usage, head to: https://ai.dev/usage?tab=rate-limit. " +
    "\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 15, model: gemini-3.5-flash-lite\nPlease retry in 41.2s.",
  details: [
    {"@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{
      quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests",
      quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier",
      quotaDimensions: {location: "global", model: "gemini-3.5-flash-lite"}, quotaValue: "15"}]},
    {"@type": "type.googleapis.com/google.rpc.Help", links: [{description: "Learn more about Gemini API quotas", url: "https://ai.google.dev/gemini-api/docs/rate-limits"}]},
    {"@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "41s"},
  ]}}, null, 2);
assert.ok(perMinute429.length > 1200, "fixture is longer than the old 500-char cut");
assert.ok(RESPONSE_BODY_CLASSIFIER_MAX >= 8192, "classifier body limit holds a full Gemini error body");

const server = http.createServer((req, res) => { res.writeHead(429, {"content-type": "application/json"}); res.end(perMinute429); });
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
try {
  const url = `http://127.0.0.1:${server.address().port}/v1beta/models/gemini-3.5-flash-lite:generateContent`;
  const error = await request(url, {method: "POST", body: "{}"}, 5000).then(() => null, e => e);
  assert.ok(error, "a 429 throws");
  assert.equal(error.status, 429);
  assert.ok(error.message.length < 700, "the human message stays bounded");
  const body = JSON.parse(error.responseBody);
  const observed = parseGemini(body, {nowMs: Date.now()});
  assert.equal(observed.classification, "rate-limited", "a per-minute 429 is a key rate limit, not provider capacity");
  assert.deepEqual(observed.dimensions.map(d => d.kind), ["requests-minute"]);
  assert.equal(observed.dimensions[0].quotaValue, 15);
  assert.equal(observed.retryAfterMs, 41_000);
} finally {
  server.close();
}

// A body with no QuotaFailure is still provider capacity.
assert.equal(parseGemini({error: {code: 429, message: "The model is overloaded."}}).classification, "provider-capacity");

// llm_client: an unread body never counts as capacity (so it never trips the model-wide breaker).
const client = fs.readFileSync(path.resolve("build/tools/lib/llm_client.mjs"), "utf8");
assert.match(client, /const capacity429 = error\.status === 429 && providerObservation\?\.classification === "provider-capacity";/,
  "capacity429 requires a parsed provider-capacity observation");
assert.doesNotMatch(client, /providerObservation == null \|\| providerObservation\.classification === "provider-capacity"/,
  "an unparsed 429 body must not be classified as provider capacity");
console.log("test_gemini_429_body_classification: PASS");
