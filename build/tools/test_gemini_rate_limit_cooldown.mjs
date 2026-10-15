// A Gemini 429 whose body carries no parseable reset time must still cool the key for a finite time and rotate; it once produced
// a NaN cooldown ("Invalid time value") that failed the call as a non-retryable unknown error (P05 tie-break live check 2026-10-15).
import assert from "node:assert/strict";
import {geminiRateLimitCooldownMs} from "./lib/llm_client.mjs";

const now = Date.parse("2026-10-15T22:00:00.000Z");
for (const providerObservation of [null, {}, {eligibleAt: ""}, {eligibleAt: "not-a-date"}, {retryAfterMs: Number.NaN}]) {
  const cooldown = geminiRateLimitCooldownMs({providerObservation, error: {status: 429}, now});
  assert.equal(cooldown, 1000, `no usable reset time -> the 1 s floor (${JSON.stringify(providerObservation)})`);
  assert.doesNotThrow(() => new Date(now + cooldown).toISOString());
}
assert.equal(geminiRateLimitCooldownMs({providerObservation: {retryAfterMs: 7000}, now}), 7000);
assert.equal(geminiRateLimitCooldownMs({error: {retryAfterMs: 3000}, now}), 3000);
assert.equal(geminiRateLimitCooldownMs({providerObservation: {eligibleAt: "2026-10-15T22:01:00.000Z"}, now}), 60000);
assert.equal(geminiRateLimitCooldownMs({providerObservation: {eligibleAt: "2026-10-15T21:00:00.000Z"}, now}), 1000, "a past reset time never shortens the floor");
console.log("test_gemini_rate_limit_cooldown: PASS");
