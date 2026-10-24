// A Gemini 429 whose body carries no parseable reset time must still cool the key for a finite time and rotate; it once produced
// a NaN cooldown ("Invalid time value") that failed the call as a non-retryable unknown error (P05 tie-break live check 2026-10-15).
import assert from "node:assert/strict";
import {geminiRateLimitCooldownMs, geminiCountTokensRequestBody, waitForDispatchSlot, geminiComboExcluded, excludeGeminiCombo, GEMINI_COMBO_EXCLUSION_MS} from "./lib/llm_client.mjs";
import fs from "node:fs";
import {requestJson,withRequestPolicy} from "./lib/http.mjs";
import {validateGeminiMediaEscalationRoute} from "./lib/gemini_media_escalation.mjs";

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
// countTokens rejects a top-level systemInstruction (live 2026-10-16: every strict-media P12/P09 count failed TOKEN_COUNT_UNAVAILABLE);
// a payload with one is counted as a generateContentRequest carrying the model, so the count covers exactly what is sent.
const contents = [{role: "user", parts: [{text: "x"}]}], systemInstruction = {parts: [{text: "observe"}]};
assert.deepEqual(geminiCountTokensRequestBody({model: "gemini-3.5-flash-lite", body: {contents}}), {contents});
const counted = geminiCountTokensRequestBody({model: "gemini-3.5-flash-lite", body: {contents, systemInstruction, generationConfig: {thinkingConfig: {thinkingLevel: "high"}}}});
assert.deepEqual(counted, {generateContentRequest: {model: "models/gemini-3.5-flash-lite", systemInstruction, contents}});
assert.equal(Object.hasOwn(counted, "systemInstruction"), false, "never a top-level systemInstruction");
const escalation=validateGeminiMediaEscalationRoute(process.cwd());
assert.equal(escalation.group.totalWallTimeMs,180000,"the media bound is frozen in the route policy");
const slotStarted=Date.now();
await assert.rejects(waitForDispatchSlot({dispatchAt:slotStarted+60_000},slotStarted+50),error=>error.code==="MEDIA_WALL_TIMEOUT");
assert(Date.now()-slotStarted<500,"an out-of-bound paced slot leaves no sleeping timer");
let fetches=0;
const retryStarted=Date.now();
await assert.rejects(withRequestPolicy({totalDeadlineMs:50},()=>requestJson("https://example.invalid/media",{fetchImpl:async()=>{fetches++;return {ok:false,status:503,statusText:"unavailable",text:async()=>"",headers:{get:()=>null}};}},30_000,0)),/503|deadline/);
assert.equal(fetches,1,"the total request deadline stops the default 503 retry loop before backoff");
assert(Date.now()-retryStarted<500,"the bounded retry path leaves no pending backoff timer");
// W735: a failed model/key combo is excluded only until its eligible time; it used to stay excluded for the whole process, so a
// capacity wave that touched every key locked the P05 judge out locally (EP001 2026-10-24 23:03, ~150 ms failures, no network).
const combo = "gemini-w735-fixture::3", t0 = Date.now();
assert.equal(geminiComboExcluded(combo, t0), false);
excludeGeminiCombo(combo, t0 + 1000);
assert.equal(geminiComboExcluded(combo, t0 + 999), true, "excluded until its eligible time");
assert.equal(geminiComboExcluded(combo, t0 + 1001), false, "eligible again after it - never a process-lifetime exclusion");
excludeGeminiCombo(combo, t0 + 5000); excludeGeminiCombo(combo, t0 + 2000);
assert.equal(geminiComboExcluded(combo, t0 + 4000), true, "a shorter later exclusion never shortens a longer one");
assert.ok(GEMINI_COMBO_EXCLUSION_MS.credential >= 60 * 60_000 && GEMINI_COMBO_EXCLUSION_MS.transport <= 60_000);
const client = fs.readFileSync(new URL("./lib/llm_client.mjs", import.meta.url), "utf8");
assert.ok(!client.includes("exhaustedGeminiCombos.has(") && !client.includes("exhaustedGeminiCombos.add("), "no unexpiring set membership remains");
assert.ok(client.includes("exhaustedGeminiCombos.set(comboKey, Date.parse(eligibleAt));"), "a 429/403 exclusion ends at the provider's eligible time");
console.log("test_gemini_rate_limit_cooldown: PASS");
