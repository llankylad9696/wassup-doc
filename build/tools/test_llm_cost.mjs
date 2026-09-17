#!/usr/bin/env node
// LLM COST-TELEMETRY TEST (2026-08-07, Phase 2.3).
//
// THE DEFECT THIS PINS. estimateCostUsd() carried the comment "fall back to the last-probed rates
// ... rather than silently recording a zero-cost entry" directly above a line that did exactly
// that: `if (!rates) return 0;`. An unknown provider/model was ledgered at $0.00 and counted as
// $0.00 against runLlmTask's per-episode ceiling, so a newly routed model -- the one case where
// nobody has entered a rate yet -- was the one case that could spend without any limit at all,
// with the ledger agreeing it had spent nothing.
//
// The fix splits "we know it is free" from "we do not know what it costs". Both still produce
// costUsd 0; only `priced` tells them apart, so these checks are what stop a later simplification
// from collapsing the two back together on the grounds that the numbers look identical.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ALIBABA_DEFAULT_QUOTA_HOLD_MS, ALIBABA_MAX_INLINE_MEDIA_BYTES, alibabaContentRequiresStreaming, alibabaMediaContent, alibabaQuotaEligibleAt, alibabaResponseFormat, appendSpendLedger, cacheFile, capGeminiAttemptOrder, classifyLlmError, episodeSpendTotal, estimateCost, geminiGenerationConfig, mediaFingerprintOf, mediaTransmissionDecision, parseAlibabaStream, resolveModelRate, runLlmTask } from "./lib/llm_client.mjs";
import { runModelTask } from "./lib/model_worker_pool.mjs";
import { executeOpenCodeWorker } from "./lib/opencode_worker_executor.mjs";
import { closeLedger, flushLedgerReuse, ledgerStats, lookupLedgerVerdict, markLedgerReused, recordLedgerVerdict } from "./lib/media_review_ledger.mjs";
import { probeHostCapabilities } from "./lib/host_capabilities.mjs";
import { matchesRequiredJsonSchema, matchesRequiredJsonShape, runJsonShapeEscalation } from "./lib/review_schema.mjs";

const ROOT = process.cwd();
let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures += 1; console.error(`  FAIL ${name}\n       ${error.message}`); }
};
const checkAsync = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures += 1; console.error(`  FAIL ${name}\n       ${error.message}`); }
};

console.log("LLM COST TELEMETRY");

{
  const bridgeSchema = {required: ["verifiedContent", "scorecard", "reason"]};
  let strongerCalls = 0;
  let escalation = await runJsonShapeEscalation({
    primary: async () => ({text: JSON.stringify({verifiedContent: "x", scorecard: {}, reason: "y"})}),
    stronger: async () => { strongerCalls += 1; return {text: "must not run"}; },
    schema: bridgeSchema,
  });
  assert.equal(escalation.escalated, false, "valid primary JSON shape must not invoke the stronger lane");
  assert.equal(strongerCalls, 0);
  assert.equal(matchesRequiredJsonSchema(JSON.stringify({verifiedContent: "x", scorecard: {}, reason: "y"}), bridgeSchema), true);
  assert.equal(matchesRequiredJsonSchema(JSON.stringify({verifiedContent: "x", scorecard: "wrong", reason: "y"}), {...bridgeSchema, properties: {scorecard: {type: "object"}}}), false, "nested schema violations must be ineligible");
  escalation = await runJsonShapeEscalation({
    primary: async () => ({text: JSON.stringify({verifiedContent: "x", scorecard: "wrong", reason: "strong"})}),
    stronger: async () => { strongerCalls += 1; return {text: JSON.stringify({verifiedContent: "x", scorecard: {}, reason: "strong"})}; },
    schema: {...bridgeSchema, properties: {scorecard: {type: "object"}}},
  });
  assert.equal(escalation.escalated, true, "schema-invalid primary JSON must invoke the stronger lane once");
  assert.equal(strongerCalls, 1);
  escalation = await runJsonShapeEscalation({
    primary: async () => ({text: "not-json"}),
    stronger: async () => { strongerCalls += 1; return {text: JSON.stringify({verifiedContent: "x", scorecard: {}, reason: "strong"})}; },
    schema: bridgeSchema,
  });
  assert.equal(escalation.escalated, true, "malformed primary JSON must invoke the stronger lane once");
  assert.equal(strongerCalls, 2);
  escalation = await runJsonShapeEscalation({
    primary: async () => ({fallback: true, errorClass: "rate-limit"}),
    stronger: async () => { strongerCalls += 1; return {text: "must not run"}; },
    schema: bridgeSchema,
  });
  assert.equal(escalation.escalated, false, "primary transport failure must not trigger shape escalation");
  assert.equal(strongerCalls, 2);
}

check("media review keeps Lite primary but has a bounded stronger Gemini contract route", () => {
  const routing = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "llm_routing.json"), "utf8"));
  assert.equal(routing.tasks?.["media-review"]?.model, "gemini-3.5-flash-lite");
  assert.equal(routing.tasks?.["media-review-strong"]?.model, "gemini-3.5-flash");
  assert.equal(routing.tasks?.["media-review-strong"]?.requiresVision, true);
  assert.equal(routing.tasks?.["media-review-strong"]?.requiresAudio, true);
  const required = {required: ["verifiedContent", "scorecard", "reason"]};
  assert.equal(matchesRequiredJsonShape(JSON.stringify({verifiedContent: "x", scorecard: {}, reason: "y"}), required), true);
  assert.equal(matchesRequiredJsonShape(JSON.stringify({verifiedContent: "x", scorecard: {}}), required), false);
  assert.equal(matchesRequiredJsonShape("not-json", required), false);
  assert.equal(matchesRequiredJsonShape(JSON.stringify([{}]), required), false);
  const source = fs.readFileSync(path.join(ROOT, "build", "tools", "llm_review_media.mjs"), "utf8");
  assert.doesNotMatch(source, /taskName === "media-review"[\s\S]*?matchesRequiredJsonShape[\s\S]*?media-review-strong/, "the main Gemini path must not use a shallow top-level check");
  assert.match(source, /taskName === "media-review" && input\.jsonMode && input\.responseJsonSchema[\s\S]*?runGeminiMediaReviewWithShapeEscalation/, "the main Gemini path must use the full-schema helper");
  assert.match(source, /runGeminiMediaReviewWithShapeEscalation/, "direct Gemini bridge must use the shape-aware helper");
});

check("host capability probe proves write/rename and lock paths without provider calls", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wassup-host-capability-"));
  try {
    const result = probeHostCapabilities({paths: {quotaFile: path.join(dir, "quota", "usage.json"), ledgerFile: path.join(dir, "ledger", "ledger.sqlite3")}});
    assert.equal(result.ok, true);
    assert.equal(result.blocker, null);
    assert(result.checks.some(row => row.name.includes("quota lock")));
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

check("a known model resolves a rate and is marked priced", () => {
  const { rates, priced } = resolveModelRate(ROOT, "deepseek", "deepseek-v4-flash");
  assert.equal(priced, true);
  assert.ok(rates && Number.isFinite(rates.output), "a priced model must expose numeric rates");
});

check("an unknown model is unpriced, not free", () => {
  const { rates, priced, source } = resolveModelRate(ROOT, "deepseek", "some-model-nobody-priced-yet");
  assert.equal(priced, false, "an unknown model must never be reported as priced");
  assert.equal(rates, null);
  assert.equal(source, "none");
});

check("a free tier is PRICED at zero, which is a different fact from unpriced", () => {
  // Gemini's free models carry explicit 0 rates. If this ever starts reporting priced:false the
  // budget check loses the ability to distinguish a genuinely free call from an unmeasured one.
  const { priced } = resolveModelRate(ROOT, "gemini", "gemini-3.6-flash");
  assert.equal(priced, true, "an explicit zero rate is knowledge, not absence of knowledge");
});

check("Gemini structured contracts carry native schema fields independently of legacy jsonMode", () => {
  const schema = {type: "object", required: ["actionVisibleFrom", "actionVisibleUntil"]};
  assert.deepEqual(geminiGenerationConfig({jsonMode: true, maxTokens: 1200, responseJsonSchema: schema}), {
    maxOutputTokens: 1200,
    responseMimeType: "application/json",
    responseJsonSchema: schema,
  });
  assert.deepEqual(geminiGenerationConfig({jsonMode: false, maxTokens: 1200, responseJsonSchema: schema}), {
    maxOutputTokens: 1200,
    responseMimeType: "application/json",
    responseJsonSchema: schema,
  }, "an explicit responseJsonSchema is authoritative even when jsonMode is false");
});

check("Alibaba forwards the exact schema through native json_schema and preserves the json_object fallback without network calls", () => {
  const schema = {type: "object", required: ["actionVisibleFrom", "actionVisibleUntil"], additionalProperties: false};
  assert.deepEqual(alibabaResponseFormat({jsonMode: true, responseJsonSchema: schema}), {
    type: "json_schema",
    json_schema: {name: "s15_media_review", strict: true, schema},
  });
  assert.deepEqual(alibabaResponseFormat({jsonMode: true}), {type: "json_object"});
  assert.deepEqual(alibabaResponseFormat({jsonMode: false, responseJsonSchema: schema}), {
    type: "json_schema",
    json_schema: {name: "s15_media_review", strict: true, schema},
  });
  const source = fs.readFileSync(path.join(ROOT, "build", "tools", "lib", "llm_client.mjs"), "utf8");
  assert.match(source, /async function callAlibaba\(\{[^}]*responseJsonSchema/,
    "Alibaba adapter must accept the caller's schema");
  assert.match(source, /responseJsonSchema: input\.responseJsonSchema/,
    "callLlm must forward the caller's schema into Alibaba");
});

check("Qwen image/audio/video attachments use the documented OpenAI-compatible blocks", () => {
  const base64 = Buffer.from("media").toString("base64");
  assert.deepEqual(alibabaMediaContent([{mimeType: "image/jpeg", base64}])[0], {type: "image_url", image_url: {url: `data:image/jpeg;base64,${base64}`}});
  assert.deepEqual(alibabaMediaContent([{mimeType: "audio/mpeg", base64}])[0], {type: "input_audio", input_audio: {data: `data:;base64,${base64}`, format: "mp3"}});
  assert.deepEqual(alibabaMediaContent([{mimeType: "video/mp4", base64}])[0], {type: "video_url", video_url: {url: `data:video/mp4;base64,${base64}`}});
  assert.equal(alibabaContentRequiresStreaming(alibabaMediaContent([{mimeType: "video/mp4", base64}])), true, "Qwen Omni video requests must use streaming");
  assert.equal(alibabaContentRequiresStreaming(alibabaMediaContent([{mimeType: "audio/mpeg", base64}])), true, "Qwen Omni audio requests must use streaming");
  assert.equal(alibabaContentRequiresStreaming(alibabaMediaContent([{mimeType: "image/jpeg", base64}])), false, "image-only Qwen requests may remain non-streaming");
});

check("Qwen bounds multimodal payloads before network while supporting comparative images", () => {
  const tooLarge = Buffer.alloc(ALIBABA_MAX_INLINE_MEDIA_BYTES).toString("base64");
  assert.throws(() => alibabaMediaContent([{mimeType: "image/jpeg", base64: tooLarge}]), /10 MB Base64 limit/);

  const comparative = alibabaMediaContent([
    {mimeType: "image/jpeg", base64: "YQ=="},
    {mimeType: "image/jpeg", base64: "Yg=="},
  ]);
  assert.equal(comparative.length, 2, "comparative image review must preserve the proven multi-image Qwen route");
  assert.ok(comparative.every(row => row.type === "image_url"));
  assert.throws(
    () => alibabaMediaContent(Array.from({length: 257}, () => ({mimeType: "image/jpeg", base64: "YQ=="}))),
    /at most 256 image attachments/,
  );
  assert.throws(
    () => alibabaMediaContent([{mimeType: "image/jpeg", base64: "YQ=="}, {mimeType: "video/mp4", base64: "Yg=="}]),
    /one native attachment/,
  );
});

check("Qwen streaming deltas merge content and usage without exposing provider secrets", () => {
  const stream = 'data: {"id":"req-1","choices":[{"delta":{"content":"{\\"ok\\":true}"}}]}\n\n' +
    'data: {"id":"req-1","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"total_tokens":7}}\n\n';
  assert.deepEqual(parseAlibabaStream(stream), {text: '{"ok":true}', finishReason: "stop", usage: {total_tokens: 7}, requestId: "req-1", error: null});
});

check("estimateCost returns a real number for a priced model", () => {
  const { costUsd, priced } = estimateCost(ROOT, "deepseek", "deepseek-v4-flash",
    { promptTokens: 1_000_000, completionTokens: 1_000_000, cachedTokens: 0 });
  assert.equal(priced, true);
  assert.ok(costUsd > 0, `a million tokens each way must cost something, got ${costUsd}`);
});

check("estimateCost reports unpriced instead of quietly returning a usable-looking zero", () => {
  const { costUsd, priced } = estimateCost(ROOT, "deepseek", "some-model-nobody-priced-yet",
    { promptTokens: 5_000_000, completionTokens: 5_000_000, cachedTokens: 0 });
  assert.equal(priced, false, "THE REGRESSION: an unpriced model must not be indistinguishable from a free one");
  assert.equal(costUsd, 0, "an unpriced call has no computable cost; the flag carries the meaning, not the number");
});

check("cached input is charged at the cache-hit rate, not the miss rate", () => {
  const usage = { promptTokens: 1_000_000, completionTokens: 0 };
  const miss = estimateCost(ROOT, "deepseek", "deepseek-v4-flash", { ...usage, cachedTokens: 0 }).costUsd;
  const hit = estimateCost(ROOT, "deepseek", "deepseek-v4-flash", { ...usage, cachedTokens: 1_000_000 }).costUsd;
  assert.ok(hit < miss, `a fully cached prompt must cost less than a fully uncached one (${hit} vs ${miss})`);
});

check("cachedTokens exceeding promptTokens cannot produce a negative cost", () => {
  const { costUsd } = estimateCost(ROOT, "deepseek", "deepseek-v4-flash",
    { promptTokens: 100, completionTokens: 0, cachedTokens: 500 });
  assert.ok(costUsd >= 0, `a malformed usage record must not credit the ledger, got ${costUsd}`);
});

check("append-only spend journal preserves legacy history without rewriting it", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "llm-spend-"));
  const dir = path.join(root, "build", "analytics"), legacy = path.join(dir, "llm_spend.json");
  fs.mkdirSync(dir, {recursive: true});
  const before = `${JSON.stringify({schemaVersion: 1, entries: [{episode: "EPX", costUsd: 1, priced: true, provider: "p", model: "m"}]}, null, 2)}\n`;
  fs.writeFileSync(legacy, before);
  appendSpendLedger(root, {episode: "EPX", costUsd: 2, priced: true, provider: "p", model: "m"});
  appendSpendLedger(root, {episode: "OTHER", costUsd: 9, priced: true, provider: "p", model: "m"});
  assert.equal(fs.readFileSync(legacy, "utf8"), before, "legacy JSON must be read-only after cutover");
  assert.equal(episodeSpendTotal(root, "EPX").total, 3);
  assert.equal(fs.readFileSync(path.join(dir, "llm_spend.jsonl"), "utf8").trim().split(/\r?\n/).length, 2);
  fs.rmSync(root, {recursive: true, force: true});
});

check("malformed append-only spend evidence fails closed", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "llm-spend-bad-"));
  const dir = path.join(root, "build", "analytics");
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, "llm_spend.jsonl"), "{not-json}\n");
  assert.throws(() => episodeSpendTotal(root, "EPX"), /refusing to undercount/);
  fs.rmSync(root, {recursive: true, force: true});
});

check("historical unpriced rows are re-rated when current pricing is known", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "llm-spend-reprice-"));
  appendSpendLedger(root, {
    episode: "EPX", provider: "deepseek", model: "deepseek-v4-flash",
    promptTokens: 1_000_000, completionTokens: 1_000_000, cachedTokens: 0,
    costUsd: 0, priced: false,
  });
  const result = episodeSpendTotal(root, "EPX");
  assert.equal(result.unpricedCalls, 0, "a model with current pricing must not remain an unknown-cost warning");
  assert.ok(result.total > 0, "the ceiling must include the re-rated historical usage");
  fs.rmSync(root, {recursive: true, force: true});
});

// The taxonomy is written into the ledger and grouped on, so these strings are an interface.
check("errors classify by status code before message text", () => {
  assert.equal(classifyLlmError({ status: 429 }), "rate-limit");
  assert.equal(classifyLlmError({ status: 401 }), "auth");
  assert.equal(classifyLlmError({ status: 403 }), "auth");
  assert.equal(classifyLlmError({ status: 403, responseBody: '{"error":{"code":"insufficient_quota"}}' }), "quota-window-exhausted");
  assert.equal(classifyLlmError({ status: 403, message: "Free quota exhausted; paid access is disabled" }), "quota-window-exhausted");
  assert.equal(classifyLlmError({ status: 403, responseBody: '{"error":{"code":"AllocationQuota.FreeTierOnly"}}' }), "quota-window-exhausted");
  assert.equal(classifyLlmError({ status: 503 }), "provider-unavailable");
  assert.equal(classifyLlmError({ status: 400 }), "bad-request");
});

check("Alibaba free-quota exhaustion uses a durable model hold, with an explicit reset/expiry override", () => {
  const now = Date.parse("2026-08-18T10:00:00Z");
  const defaultAt = Date.parse(alibabaQuotaEligibleAt({}, now));
  assert.equal(defaultAt, now + ALIBABA_DEFAULT_QUOTA_HOLD_MS);
  assert.equal(alibabaQuotaEligibleAt({ ALIBABA_FREE_QUOTA_RESET_AT: "2026-09-01T00:00:00Z" }, now), "2026-09-01T00:00:00.000Z");
  assert.equal(alibabaQuotaEligibleAt({ ALIBABA_FREE_QUOTA_RESET_AT: "2026-08-17T00:00:00Z" }, now), new Date(now + ALIBABA_DEFAULT_QUOTA_HOLD_MS).toISOString());
});

check("errors with no status fall back to message shape", () => {
  assert.equal(classifyLlmError({ message: "llm_client: every Gemini model/key combo (42) is predicted over its rate limit" }), "rate-limit-predicted");
  assert.equal(classifyLlmError({ message: "llm_client: all Gemini project/model aggregate reservations were claimed by concurrent work; refusing an unreserved request" }), "rate-limit-predicted");
  assert.equal(classifyLlmError({ message: "connect ETIMEDOUT 1.2.3.4:443" }), "network");
  assert.equal(classifyLlmError({ message: "response truncated before any content (finish_reason=length)" }), "truncated");
  assert.equal(classifyLlmError({}), "unknown");
});

check("classification never throws on a non-error value", () => {
  // Called from a catch block, where the thrown thing is not guaranteed to be an Error.
  for (const value of [null, undefined, "boom", 7, {}]) assert.equal(typeof classifyLlmError(value), "string");
});

check("quota lock permission errors fail as infrastructure, not unknown provider errors", () => {
  assert.equal(classifyLlmError({message: "EPERM: operation not permitted, mkdir 'llm_gemini_usage.json.lock'"}), "quota-state-unavailable");
});

check("early quota-lock preflight uses the infrastructure-blocked exit contract", () => {
  const source = fs.readFileSync(path.join(ROOT, "build", "tools", "llm_review_media.mjs"), "utf8");
  assert.match(source, /process\.exitCode = quotaPreflightFailure\.errorClass === \"quota-state-unavailable\" \? 74 : 3/);
});

check("Gemini key rotation is capped per model before sibling models are tried", () => {
  const order = [
    { model: "gemma-4-31b-it", keyIndex: 0 },
    { model: "gemma-4-31b-it", keyIndex: 1 },
    { model: "gemma-4-31b-it", keyIndex: 2 },
    { model: "gemma-4-31b-it", keyIndex: 3 },
    { model: "gemma-4-31b-it", keyIndex: 4 },
    { model: "gemma-4-26b-a4b-it", keyIndex: 0 },
    { model: "gemma-4-26b-a4b-it", keyIndex: 1 },
  ];
  assert.deepEqual(capGeminiAttemptOrder(order, 4), [
    order[0], order[1], order[2], order[3], order[5], order[6],
  ]);
});

check("high-volume media review can use a one-key-per-model attempt budget", () => {
  const order = [
    { model: "gemma-4-31b-it", keyIndex: 0 },
    { model: "gemma-4-31b-it", keyIndex: 1 },
    { model: "gemma-4-26b-a4b-it", keyIndex: 0 },
    { model: "gemma-4-26b-a4b-it", keyIndex: 1 },
  ];
  assert.deepEqual(capGeminiAttemptOrder(order, 1), [order[0], order[2]], "media review must not walk every key after a 429");
});

check("Alibaba reservation rate limits persist the provider backoff circuit", () => {
  const source = fs.readFileSync(path.join(ROOT, "build", "tools", "lib", "llm_client.mjs"), "utf8");
  const start = source.indexOf("if (!reserved) {");
  const end = source.indexOf("let json;", start);
  assert.ok(start >= 0 && end > start, "Alibaba reservation branch must remain explicit");
  const branch = source.slice(start, end);
  assert.match(branch, /recordCooldown\(root, model, bucket, eligibleAt, \"rate-limited\"\)/);
  assert.match(branch, /recordProviderBackoff\(root, \{/);
  assert.match(branch, /source: \"llm-client-alibaba-reservation\"/);
});

check("ledger reuse telemetry batches without changing verdict eligibility", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "media-ledger-reuse-"));
  const contentSha256 = "a".repeat(64), reviewInputSha256 = "b".repeat(64);
  recordLedgerVerdict(root, {
    provider: "fixture", providerId: "asset-1", contentSha256, reviewInputSha256,
    mediaType: "image", verdict: { passesFloor: true }, episodeId: "EPX",
    authoredBy: { model: "fixture-reviewer" },
  });
  const hit = lookupLedgerVerdict(root, { provider: "fixture", providerId: "asset-1", contentSha256, reviewInputSha256 });
  assert.ok(hit?.ledgerKey, "the exact verdict must remain reusable before telemetry flush");
  for (let index = 0; index < 64; index += 1) markLedgerReused(root, hit.ledgerKey);
  flushLedgerReuse(root);
  assert.equal(ledgerStats(root).reuses, 64, "batched counters must preserve every reuse event");
  assert.ok(lookupLedgerVerdict(root, { provider: "fixture", providerId: "asset-1", contentSha256, reviewInputSha256 }), "telemetry batching must not change lookup eligibility");
  closeLedger(root);
  fs.rmSync(root, { recursive: true, force: true });
});

// ---- VISION CACHE IDENTITY ----------------------------------------------------------------------
// The cache keyed on prompt text alone, so a fixed question about varying images returned the FIRST
// image's answer for every later one -- three unrelated images all came back described as the same
// shopping trolley. That silently corrupts every multimodal decision built on a stable prompt, which
// is most of them. These run with no network: they compare cache identities, never responses.
console.log("");
console.log("VISION CACHE IDENTITY");

const identity = (media, prompt = "same prompt") =>
  cacheFile("/root", "media-review", "model-x", prompt, 1, 4000, true, mediaFingerprintOf(media));
const jpeg = (bytes) => ({ mimeType: "image/jpeg", base64: Buffer.from(bytes).toString("base64") });

check("same prompt + same media bytes -> same identity", () => {
  assert.equal(identity([jpeg("alpha")]), identity([jpeg("alpha")]));
});

check("same prompt + different media bytes -> different identity", () => {
  assert.notEqual(identity([jpeg("alpha")]), identity([jpeg("beta")]),
    "THE REGRESSION: this equality is what served one image's verdict for every other image");
});

check("identity follows the bytes, not the path -- mutated content is a different question", () => {
  // The cache never sees a path; it sees content. A file rewritten in place therefore cannot be
  // served from its old answer, which is the same class of defect as the stale review copies.
  const before = identity([jpeg("original bytes")]);
  const after = identity([jpeg("mutated bytes")]);
  assert.notEqual(before, after);
});

check("identical bytes reached by different routes share an identity", () => {
  // Two files with the same bytes ARE the same question -- deduplicating them is correct, and is why
  // identity is content-based rather than a random per-call nonce.
  assert.equal(identity([jpeg("shared")]), identity([jpeg("shared")]));
});

check("same ordered multi-attachment set -> same identity", () => {
  assert.equal(identity([jpeg("one"), jpeg("two")]), identity([jpeg("one"), jpeg("two")]));
});

check("reordered attachments -> different identity", () => {
  // Order is semantically consumed: a prompt saying "the first image" means something different when
  // the attachments swap, so the two calls are not the same question.
  assert.notEqual(identity([jpeg("one"), jpeg("two")]), identity([jpeg("two"), jpeg("one")]));
});

check("a different prompt over the same media is still a different identity", () => {
  assert.notEqual(identity([jpeg("alpha")], "question A"), identity([jpeg("alpha")], "question B"));
});

check("text-only cache behaviour is unchanged", () => {
  // No attachments must produce the empty fingerprint, so text-only keys are byte-identical to what
  // they were before media entered the key -- this fix must not silently invalidate every text cache.
  assert.equal(mediaFingerprintOf(undefined), "");
  assert.equal(mediaFingerprintOf([]), "");
  assert.equal(
    cacheFile("/root", "t", "m", "p", 1, 100, false, mediaFingerprintOf([])),
    cacheFile("/root", "t", "m", "p", 1, 100, false),
  );
});

check("media transmission requires the exact episode, purpose, and provider scope", () => {
  const media = [jpeg("scope")];
  const fixtureEpisode = ["EP", "742"].join("");
  const otherFixtureEpisode = ["EP", "743"].join("");
  const resolver = (_root, scope) => scope.episode === fixtureEpisode && scope.purpose === "candidate-review" && scope.provider === "gemini"
    ? {authority: "delegated-by-user", provider: "gemini"}
    : null;
  assert.equal(mediaTransmissionDecision({root: "/fixture", episode: fixtureEpisode, purpose: "candidate-review", provider: "gemini", media, authorityResolver: resolver}).allowed, true);
  assert.equal(mediaTransmissionDecision({root: "/fixture", episode: otherFixtureEpisode, purpose: "candidate-review", provider: "gemini", media, authorityResolver: resolver}).allowed, false);
  assert.equal(mediaTransmissionDecision({root: "/fixture", episode: fixtureEpisode, purpose: "wrong-purpose", provider: "gemini", media, authorityResolver: resolver}).allowed, false);
  assert.equal(mediaTransmissionDecision({root: "/fixture", episode: fixtureEpisode, purpose: "candidate-review", provider: "alibaba", media, authorityResolver: resolver}).allowed, false);
});

const dispatchRoot = fs.mkdtempSync(path.join(os.tmpdir(), "llm-dispatch-authorization-"));
try {
  fs.mkdirSync(path.join(dispatchRoot, "build", "config"), {recursive: true});
  fs.copyFileSync(path.join(ROOT, "build", "config", "llm_routing.json"), path.join(dispatchRoot, "build", "config", "llm_routing.json"));
  const denied = await runLlmTask(dispatchRoot, "media-review", {
    userText: "authorization denial probe with no external payload disclosure",
    media: [jpeg("no-network")],
    jsonMode: true,
    episode: ["EP", "742"].join(""),
    transmissionPurpose: "candidate-review",
    providerMaxOutputTokens: 6000,
    disableCache: true,
  });
  assert.equal(denied.authorizationRequired, true, "media-review without scoped authority fails before provider dispatch");
  assert.equal(denied.errorClass, "authorization-required");
  assert.equal(denied.costUsd, 0);
  assert.equal(fs.existsSync(path.join(dispatchRoot, "build", "analytics", "llm_spend.jsonl")), false, "authorization denial does not create a spend receipt");
} finally { fs.rmSync(dispatchRoot, {recursive: true, force: true}); }

await checkAsync("runModelTask preserves typed completion failures and blocks an unchanged retry", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "worker-typed-failure-"));
  try {
    fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
    fs.mkdirSync(path.join(root, "build", "runtime"), {recursive: true});
    fs.copyFileSync(path.join(ROOT, "build", "config", "worker_orchestration.json"), path.join(root, "build", "config", "worker_orchestration.json"));
    fs.writeFileSync(path.join(root, ".env"), "OPENCODE_API_KEY=offline-fixture-key\n");
    const model = "opencode-go/deepseek-v4-flash";
    fs.writeFileSync(path.join(root, "build", "runtime", "opencode_go_models.json"), JSON.stringify({
      authoritative: true,
      models: [model],
      modelMetadata: [{id: model, inputCost: 0, outputCost: 0, costUnit: "usd-per-million-tokens", apiStyle: "chat-completions", maxOutputTokens: 135, contextWindow: 4096, capabilities: ["text"]}],
    }));
    fs.writeFileSync(path.join(root, "build", "runtime", "opencode_go_qualification.json"), JSON.stringify({schemaVersion: 1, models: {}}));
    const task = {taskId: "typed-completion", role: "review", risk: "low", modality: "text", inputs: [], inputHashes: {source: "typed-completion"}, dependencies: [], requiredCapabilities: ["text"], allowedModelClasses: ["bulk-cheap"], preferredFamilies: ["deepseek"], outputSchema: {type: "object", required: ["ok"]}, promptVersion: "v1"};
    let calls = 0;
    const callModel = ({model: selectedModel, metadata}) => {
      calls += 1;
      return executeOpenCodeWorker({
        root,
        model: selectedModel,
        metadata,
        prompt: "return a complete JSON object",
        maxTokens: 100,
        providerMaxOutputTokens: 135,
        requestJsonImpl: async () => ({choices: [{message: {content: '{\"ok\":true}'}}]}),
      });
    };
    const result = await runModelTask({root, task, callModel});
    assert.equal(result.ok, false);
    assert.equal(result.status, "worker-failed");
    assert.equal(result.code, "missing-termination");
    assert.equal(result.errorClass, "missing-termination");
    assert.equal(result.authoritative, false);
    assert.equal(result.quarantined, true);
    assert.equal(result.completionStatus, "non-authoritative");
    assert.equal(result.available, false);
    assert.equal(result.availability.available, false);
    assert.equal(result.completionTelemetry.available, false);
    assert.equal(result.outputBudget.requestedOutputTokens, 100);
    assert.equal(calls, 1, "the first completion failure must make exactly one physical call");
    const unchanged = await runModelTask({root, task, callModel});
    assert.equal(unchanged.degraded, true, "an unchanged failed task must remain quarantined");
    assert.equal(calls, 1, "an unchanged completion failure must not trigger an automatic retry");
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

await checkAsync("direct runLlmTask offline matrix keeps strict completion and reservation boundaries", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "llm-direct-matrix-"));
  const previousKey = process.env.DEEPSEEK_API_KEY;
  const previousFetch = globalThis.fetch;
  const schema = {type: "object", required: ["ok"], additionalProperties: false, properties: {ok: {type: "boolean"}}};
  const baseInput = (name, extra = {}) => ({
    userText: `offline direct matrix ${name}`,
    jsonMode: false,
    responseJsonSchema: schema,
    requestedOutputTokens: 100,
    providerMaxOutputTokens: 135,
    disableCache: true,
    ...extra,
  });
  const matrix = [
    {name: "valid", body: {id: "direct-valid", choices: [{message: {content: '{\"ok\":true}'}, finish_reason: "stop"}], usage: {prompt_tokens: 2, completion_tokens: 3, total_tokens: 5}}, expect: "ok"},
    {name: "malformed", body: {id: "direct-malformed", choices: [{message: {content: "not-json"}, finish_reason: "stop"}]}, expect: "invalid-structured-completion"},
    {name: "wrong-shape", body: {id: "direct-wrong-shape", choices: [{message: {content: '{\"wrong\":true}'}, finish_reason: "stop"}]}, expect: "invalid-structured-completion"},
    {name: "trailing", body: {id: "direct-trailing", choices: [{message: {content: '{\"ok\":true} trailing'}, finish_reason: "stop"}]}, expect: "invalid-structured-completion"},
    {name: "empty", body: {id: "direct-empty", choices: [{message: {content: ""}, finish_reason: "stop"}]}, expect: "empty-completion"},
    {name: "incomplete", body: {id: "direct-incomplete", choices: [{message: {content: '{\"ok\":true}'}}]}, expect: "missing-termination"},
    {name: "truncated", body: {id: "direct-truncated", choices: [{message: {content: '{\"ok\":true}'}, finish_reason: "length"}]}, expect: "truncated-completion"},
    {name: "missing-metadata", body: {choices: [{message: {content: '{\"ok\":true}'}, finish_reason: "stop"}]}, expect: "ok"},
    {name: "transport", error: new Error("offline injected transport"), expect: "unknown"},
  ];
  try {
    fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
    fs.copyFileSync(path.join(ROOT, "build", "config", "llm_routing.json"), path.join(root, "build", "config", "llm_routing.json"));
    fs.writeFileSync(path.join(root, ".env"), "DEEPSEEK_API_KEY=offline-fixture-key\n");
    process.env.DEEPSEEK_API_KEY = "offline-fixture-key";
    let fetchCalls = 0;
    const requestBodies = [];
    globalThis.fetch = async (_url, options = {}) => {
      fetchCalls += 1;
      const request = JSON.parse(options.body || "{}");
      requestBodies.push(request);
      const name = String(request.messages?.at(-1)?.content || "").match(/\[([^\]]+)\]$/)?.[1] || "";
      const selected = matrix.find(candidate => candidate.name === name) || matrix[0];
      if (selected.error) throw selected.error;
      return new Response(JSON.stringify(selected.body), {status: 200, headers: {"content-type": "application/json"}});
    };
    for (const row of matrix) {
      const input = baseInput(row.name);
      input.userText += ` [${row.name}]`;
      const beforeCalls = fetchCalls;
      const result = await runLlmTask(root, "media-triage-metadata", input);
      assert.equal(fetchCalls, beforeCalls + 1, `${row.name} must perform exactly one injected provider attempt`);
      if (row.expect === "ok") {
        assert.equal(result.text, '{"ok":true}', `${row.name} must expose the strict JSON text`);
        if (row.name === "missing-metadata") assert.equal(result.completionTelemetry.requestId, null, "missing request metadata must remain explicitly unavailable");
      } else {
        assert.equal(result.errorClass, row.expect, `${row.name} must retain its typed completion failure`);
        assert.equal(result.authoritative, false);
        assert.equal(result.quarantined, true);
        assert.equal(result.completionStatus, "non-authoritative");
        assert.equal(result.completionTelemetry.completionStatus, "non-authoritative");
        assert.ok(result.completionTelemetry.failure, `${row.name} must retain a terminal failure reason`);
      }
      if (row.name === "valid") {
        assert.equal(requestBodies.at(-1).max_tokens, 135, "the direct adapter must dispatch the reserved provider ceiling");
        assert.deepEqual(requestBodies.at(-1).response_format, {type: "json_schema", json_schema: {name: "structured_output", strict: true, schema}});
      }
    }
    const beforeUnsupported = fetchCalls;
    const unsupported = await runLlmTask(root, "media-triage-metadata", baseInput("unsupported-reservation", {providerMaxOutputTokens: 134}));
    assert.equal(unsupported.errorClass, "output-budget-rejected");
    assert.equal(unsupported.completionStatus, "rejected-before-dispatch");
    assert.equal(unsupported.quarantined, true);
    assert.equal(fetchCalls, beforeUnsupported, "an unsupported provider reservation must fail before dispatch");
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = previousKey;
    fs.rmSync(root, {recursive: true, force: true});
  }
});


if (failures) {
  console.error(`\nLLM COST TELEMETRY TEST FAIL: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log(`\nLLM COST TELEMETRY TEST PASS: unpriced is distinct from free, cache rates apply, and the error taxonomy is stable.`);
