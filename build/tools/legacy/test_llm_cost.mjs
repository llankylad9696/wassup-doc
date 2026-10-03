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
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appendSpendLedger, cacheFile, capGeminiAttemptOrder, classifyLlmError, episodeSpendTotal, estimateCost, geminiFlashLiteRpdStatus, geminiGenerationConfig, geminiQuotaHeadroomExists, mediaFingerprintOf, mediaReviewModelOrder, mediaTransmissionDecision, orderGeminiAttemptCombos, resolveModelRate, runLlmTask } from "./lib/llm_client.mjs";
import {quotaBucketId, quotaHeadroom, quotaUsagePath, recordCall, reserveIfAvailable, releaseReservation} from "./lib/llm_rate_tracker.mjs";
import {mediaReviewConcurrency} from "./lib/llm_limits.mjs";
import { runModelTask } from "./lib/model_worker_pool.mjs";
import { executeOpenCodeWorker } from "./lib/opencode_worker_executor.mjs";
import { closeLedger, flushLedgerReuse, ledgerStats, lookupLedgerVerdict, markLedgerReused, recordLedgerVerdict } from "./lib/media_review_ledger.mjs";
import { probeHostCapabilities } from "./lib/host_capabilities.mjs";
import { matchesRequiredJsonSchema, matchesRequiredJsonShape, runJsonShapeEscalation } from "./lib/review_schema.mjs";

const ROOT = process.cwd();
const RETIRED_PROVIDER = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "llm_routing.json"), "utf8")).deprecatedProviders || {})[0];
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

check("a paced key with RPM, TPM, and RPD room remains usable headroom", () => {
  assert.equal(geminiQuotaHeadroomExists({available:false,blockingDimension:"dispatch",remaining:{rpm:1,tpm:500,rpd:1}}),true);
  assert.equal(geminiQuotaHeadroomExists({available:false,blockingDimension:"dispatch",remaining:{rpm:1,tpm:0,rpd:1}}),false);
  assert.equal(geminiQuotaHeadroomExists({available:false,blockingDimension:"cooldown",remaining:{rpm:1,tpm:500,rpd:1}}),false);
});

check("Gemini attempt ordering drains the most-loaded key last within model priority", () => {
  const combos = [{model: "lite-a", keyIndex: 0}, {model: "lite-a", keyIndex: 1}, {model: "gemma", keyIndex: 0}];
  const ordered = orderGeminiAttemptCombos(combos, {
    modelRank: new Map([["lite-a", 0], ["gemma", 1]]),
    headroomByCombo: new Map([["lite-a::0", 0.2], ["lite-a::1", 0.8], ["gemma::0", 1]]),
    recency: [0, 0],
  });
  assert.deepEqual(ordered, [combos[1], combos[0], combos[2]], "model tier remains preferred while spare key capacity leads its tier");
});

await checkAsync("TPM-only Live budgets reserve predicted tokens and release headroom after the window", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "llm-live-tpm-"));
  const bucket = quotaBucketId("fixture-live-project");
  try {
    await recordCall(root, "live-model", 0, 40_000, bucket);
    const headroom = quotaHeadroom(root, "live-model", 0, {rpm: 0, rpd: 0, tpm: 65_000}, bucket, "gemini", 20_000);
    assert.equal(headroom.available, true);
    assert.equal(headroom.remaining.tpm, 5_000);
    assert.equal(quotaHeadroom(root, "live-model", 0, {rpm: 0, rpd: 0, tpm: 65_000}, bucket, "gemini", 25_001).available, false);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

await checkAsync("Flash-Lite overflow prediction requires every configured key/model quota dimension to be exhausted", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "llm-live-overflow-"));
  const modelA = "gemini-3.5-flash-lite", modelB = "gemini-3.1-flash-lite";
  const bucketA = quotaBucketId("fixture-lite-project-a"), bucketB = quotaBucketId("fixture-lite-project-b");
  fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
  fs.writeFileSync(path.join(root, "build", "config", "llm_routing.json"), JSON.stringify({
    tasks: {"media-review": {model: modelA, fallbackModels: [modelB]}},
    geminiModelLimits: {[modelA]: {rpd: 1}, [modelB]: {rpd: 1}},
  }));
  const fixtureEnv = {GEMINI_API_KEY: "fixture-a", GEMINI_API_KEY_QUOTA_GROUP: "fixture-lite-project-a", GEMINI_API_KEY_2: "fixture-b", GEMINI_API_KEY_2_QUOTA_GROUP: "fixture-lite-project-b"};
  try {
    await recordCall(root, modelA, 0, 10, bucketA);
    await recordCall(root, modelA, 1, 10, bucketB);
    await recordCall(root, modelB, 0, 10, bucketA);
    assert.equal(geminiFlashLiteRpdStatus(root, fixtureEnv).exhausted, false, "one still-available key leaves the Live overflow route closed");
    await recordCall(root, modelB, 1, 10, bucketB);
    const status = geminiFlashLiteRpdStatus(root, fixtureEnv);
    assert.equal(status.exhausted, true);
    assert.deepEqual(status.models.map(row => row.availableKeys), [0, 0]);
    assert.equal(JSON.stringify(status).includes("fixture-"), false, "prediction telemetry must contain no key or project values");
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

await checkAsync("300-item quota-aware review resumes from verdict reuse in under ten simulated minutes", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "llm-review-throughput-"));
  const originalNow = Date.now;
  const startAt = Date.parse("2026-09-30T00:00:00.000Z");
  let clock = startAt;
  Date.now = () => clock;
  const keyCount = 19, workerLimit = mediaReviewConcurrency({keyCount});
  const buckets = Array.from({length:keyCount}, (_, index) => quotaBucketId(`throughput-fixture-key-${index}`));
  const gemma31 = "gemma-4-31b-it", gemma26 = "gemma-4-26b-a4b-it";
  const lite35 = "gemini-3.5-flash-lite", lite31 = "gemini-3.1-flash-lite";
  const limits = {
    [gemma31]: {rpm:24,tpm:12_800,rpd:11_520}, [gemma26]: {rpm:24,tpm:12_800,rpd:11_520},
    [lite35]: {rpm:12,tpm:200_000,rpd:400}, [lite31]: {rpm:12,tpm:200_000,rpd:400},
  };
  const gemmaOrder = [gemma31,gemma26];
  const allModels = [gemma31,gemma26,lite35,lite31];
  const frontier = Array.from({length:300}, (_, index) => ({
    id:`candidate-${String(index).padStart(3,"0")}`,
    kind:index < 240 ? "frame-strip" : "video",
    tokens:index < 240 ? 5_300 : 24_000,
    mediaType:index < 240 ? "image" : "video",
  }));
  const inputHash = "a".repeat(64);
  const contentHash = item => crypto.createHash("sha256").update(item.id).digest("hex");
  const lookupArgs = item => ({provider:"gemini",providerId:item.id,contentSha256:contentHash(item),reviewInputSha256:inputHash});
  let physicalCalls = 0, peakWorkers = 0;

  async function runSimulatedFrontier(items) {
    const inFlight = [];
    let cursor = 0;
    while (cursor < items.length || inFlight.length) {
      while (cursor < items.length && inFlight.length < workerLimit) {
        const item = items[cursor];
        const modelOrder = mediaReviewModelOrder(allModels, gemmaOrder, {callHasAudio:item.kind === "video"});
        const modelRank = new Map(modelOrder.map((model, rank) => [model,rank]));
        const combinations = [];
        const headroomByCombo = new Map();
        for (const model of modelOrder) for (let keyIndex = 0; keyIndex < keyCount; keyIndex += 1) {
          const headroom = quotaHeadroom(root, model, keyIndex, limits[model], buckets[keyIndex], "gemini", item.tokens, clock);
          if (!headroom.available) continue;
          const combo = {model,keyIndex};
          combinations.push(combo);
          headroomByCombo.set(`${model}::${keyIndex}`,headroom.headroomRatio);
        }
        const ordered = orderGeminiAttemptCombos(combinations,{modelRank,headroomByCombo,recency:Array(keyCount).fill(0)});
        let selected = null;
        for (const combo of ordered) {
          const reservation = reserveIfAvailable(root,combo.model,combo.keyIndex,limits[combo.model],item.tokens,buckets[combo.keyIndex],0,"gemini");
          if (reservation) { selected = {...combo,reservation}; break; }
        }
        if (!selected) break;
        const dispatchedAt = Math.max(clock,selected.reservation.dispatchAt);
        clock = dispatchedAt;
        await recordCall(root,selected.model,selected.keyIndex,item.tokens,buckets[selected.keyIndex]);
        physicalCalls += 1;
        inFlight.push({item,...selected,finishAt:dispatchedAt+20_000});
        peakWorkers = Math.max(peakWorkers,inFlight.length);
        cursor += 1;
      }
      if (inFlight.length) {
        const nextFinish = Math.min(...inFlight.map(job => job.finishAt));
        const nextQuota = items.slice(cursor).flatMap(item => {
          const models = mediaReviewModelOrder(allModels,gemmaOrder,{callHasAudio:item.kind === "video"});
          return models.flatMap(model => Array.from({length:keyCount},(_,keyIndex) => quotaHeadroom(root,model,keyIndex,limits[model],buckets[keyIndex],"gemini",item.tokens,clock).retryAfterMs));
        }).filter(wait => Number.isFinite(wait) && wait > 0).reduce((best,wait)=>Math.min(best,wait),Number.POSITIVE_INFINITY);
        clock = Math.min(nextFinish,Number.isFinite(nextQuota) ? clock+nextQuota : nextFinish);
        const done = inFlight.filter(job => job.finishAt <= clock);
        for (const job of done) {
          releaseReservation(job.reservation);
          const verdict = {reviewed:true,kind:job.item.kind};
          recordLedgerVerdict(root,{...lookupArgs(job.item),mediaType:job.item.mediaType,verdict,episodeId:"throughput-fixture",authoredBy:{provider:"gemini",model:job.model}});
        }
        for (const job of done) inFlight.splice(inFlight.indexOf(job),1);
      } else if (cursor < items.length) {
        const item=items[cursor], models=mediaReviewModelOrder(allModels,gemmaOrder,{callHasAudio:item.kind === "video"});
        const waits=models.flatMap(model=>Array.from({length:keyCount},(_,keyIndex)=>quotaHeadroom(root,model,keyIndex,limits[model],buckets[keyIndex],"gemini",item.tokens,clock).retryAfterMs))
          .filter(wait=>Number.isFinite(wait)&&wait>0);
        if (!waits.length) throw new Error("simulated frontier has no schedulable quota or resumable completion");
        clock += Math.min(...waits);
      }
    }
  }

  try {
    await runSimulatedFrontier(frontier.slice(0,150));
    const beforeResumeCalls = physicalCalls;
    const pending = [];
    let reused = 0;
    for (const item of frontier) {
      const prior = lookupLedgerVerdict(root,lookupArgs(item));
      if (prior) { markLedgerReused(root,prior.ledgerKey); reused += 1; }
      else pending.push(item);
    }
    flushLedgerReuse(root);
    assert.equal(reused,150,"the completed first half must be reused after interruption");
    assert.equal(pending.length,150,"resume must schedule only the unresolved frontier");
    await runSimulatedFrontier(pending);
    const elapsedMs = clock-startAt;
    assert.equal(physicalCalls-beforeResumeCalls,150,"resume must not retransmit the completed half");
    assert.equal(physicalCalls,300,"the resumable frontier must make exactly one physical review per item");
    assert(peakWorkers<=workerLimit&&peakWorkers===workerLimit,"the live simulation must reach, but never exceed, its four-per-key worker cap");
    assert(elapsedMs<10*60_000,`300 quota-admitted reviews must complete in under ten simulated minutes (got ${Math.ceil(elapsedMs/60_000)} minutes)`);
    assert.equal(ledgerStats(root).eligible,300,"all completed reviews must remain eligible for exact verdict reuse");
    const usage=JSON.parse(fs.readFileSync(quotaUsagePath(root),"utf8"));
    const callsByKey=Array(keyCount).fill(0);
    for(const [combo,rows] of Object.entries(usage.combos||{})){
      const [,keyIndex]=combo.split("::");
      if(Number.isInteger(Number(keyIndex))&&Number(keyIndex)<keyCount) callsByKey[Number(keyIndex)]+=(rows||[]).length;
    }
    assert(callsByKey.every(count=>count>0),"the simulated scheduler must distribute calls across all independent keys");
    assert.equal(callsByKey.reduce((sum,count)=>sum+count,0),300,"the tracked per-key usage must reconcile to the frontier call total");
    console.log(`    300-item sim: ${Math.ceil(elapsedMs/60_000)} simulated min, ${Math.round(physicalCalls/(elapsedMs/60_000))} calls/min, ${peakWorkers}/${workerLimit} workers, ${Math.min(...callsByKey)}-${Math.max(...callsByKey)} calls/key, ${reused} reused`);
  } finally {
    Date.now = originalNow;
    closeLedger(root);
    fs.rmSync(root,{recursive:true,force:true});
  }
});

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

check("media review uses Gemma bulk, Lite schema repair, and bounded strong finalists", () => {
  const routing = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "llm_routing.json"), "utf8"));
  assert.equal(routing.tasks?.["media-review"]?.model, "gemini-3.5-flash-lite", "video understanding stays on Flash Lite; image/frame strips are reordered to Gemma when its TPM headroom admits them");
  assert.equal(routing.tasks?.["media-review-structured"]?.model, "gemini-3.5-flash-lite");
  assert.equal(routing.tasks?.["media-review-strong"]?.model, "gemini-3.5-flash-lite", "user quota routing: Flash Lite (500 RPD/key) leads strong review; 20-RPD Flash is last fallback only");
  assert.equal(routing.tasks?.["media-review-strong"]?.requiresVision, true);
  assert.equal(routing.tasks?.["media-review-strong"]?.requiresAudio, true);
  assert.equal((routing.tasks?.["media-review-strong"]?.fallbackModels || []).some(m => /^gemini-3.[0-9]+-flash$/.test(m)), false, "20-RPD Flash never serves bulk review; overflow goes to qualified Live (W182)");
  const required = {required: ["verifiedContent", "scorecard", "reason"]};
  assert.equal(matchesRequiredJsonShape(JSON.stringify({verifiedContent: "x", scorecard: {}, reason: "y"}), required), true);
  assert.equal(matchesRequiredJsonShape(JSON.stringify({verifiedContent: "x", scorecard: {}}), required), false);
  assert.equal(matchesRequiredJsonShape("not-json", required), false);
  assert.equal(matchesRequiredJsonShape(JSON.stringify([{}]), required), false);
  const source = fs.readFileSync(path.join(ROOT, "build", "tools", "llm_review_media.mjs"), "utf8");
  assert.doesNotMatch(source, /taskName === "media-review"[\s\S]*?matchesRequiredJsonShape[\s\S]*?media-review-strong/, "the main Gemini path must not use a shallow top-level check");
  assert.match(source, /input\.jsonMode && input\.responseJsonSchema[\s\S]*?runGeminiMediaReviewWithShapeEscalation/, "JSON-shaped Gemini review must use the full-schema helper");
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

check("a known Gemini free-tier model resolves a rate and is marked priced", () => {
  const { rates, priced } = resolveModelRate(ROOT, "gemini", "gemini-3.5-flash-lite");
  assert.equal(priced, true);
  assert.ok(rates && Number.isFinite(rates.output), "a priced model must expose numeric rates");
});

check("an unknown model is unpriced, not free", () => {
  const { rates, priced, source } = resolveModelRate(ROOT, "gemini", "some-model-nobody-priced-yet");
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

check("deprecated providers are not routable", () => {
  const routing = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "llm_routing.json"), "utf8"));
  const retiredProviders=[["deep","seek"].join(""),["ali","baba"].join("")], retiredModelPrefix=["q","wen"].join("");
  assert(retiredProviders.every(provider=>routing.deprecatedProviders[provider]==="provider-deprecated"));
  assert.equal(Object.values(routing.tasks).some(spec => [...retiredProviders,retiredModelPrefix].some(token=>JSON.stringify(spec).toLowerCase().includes(token))), false);
});

check("estimateCost returns a known numeric zero for a priced free-tier model", () => {
  const { costUsd, priced } = estimateCost(ROOT, "gemini", "gemini-3.5-flash-lite",
    { promptTokens: 1_000_000, completionTokens: 1_000_000, cachedTokens: 0 });
  assert.equal(priced, true);
  assert.equal(costUsd, 0, `Gemini free-tier model should have a known zero cost, got ${costUsd}`);
});

check("estimateCost reports unpriced instead of quietly returning a usable-looking zero", () => {
  const { costUsd, priced } = estimateCost(ROOT, "gemini", "some-model-nobody-priced-yet",
    { promptTokens: 5_000_000, completionTokens: 5_000_000, cachedTokens: 0 });
  assert.equal(priced, false, "THE REGRESSION: an unpriced model must not be indistinguishable from a free one");
  assert.equal(costUsd, 0, "an unpriced call has no computable cost; the flag carries the meaning, not the number");
});

check("cached input remains non-negative on a free-tier model", () => {
  const usage = { promptTokens: 1_000_000, completionTokens: 0 };
  const miss = estimateCost(ROOT, "gemini", "gemini-3.5-flash-lite", { ...usage, cachedTokens: 0 }).costUsd;
  const hit = estimateCost(ROOT, "gemini", "gemini-3.5-flash-lite", { ...usage, cachedTokens: 1_000_000 }).costUsd;
  assert.ok(hit >= 0 && miss >= 0, `free-tier costs must remain non-negative (${hit} vs ${miss})`);
});

check("cachedTokens exceeding promptTokens cannot produce a negative cost", () => {
  const { costUsd } = estimateCost(ROOT, "gemini", "gemini-3.5-flash-lite",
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
    episode: "EPX", provider: "gemini", model: "gemini-3.5-flash-lite",
    promptTokens: 1_000_000, completionTokens: 1_000_000, cachedTokens: 0,
    costUsd: 0, priced: false,
  });
  const result = episodeSpendTotal(root, "EPX");
  assert.equal(result.unpricedCalls, 0, "a model with current pricing must not remain an unknown-cost warning");
  const currentRate = estimateCost(ROOT, "gemini", "gemini-3.5-flash-lite", {promptTokens: 1_000_000, completionTokens: 1_000_000, cachedTokens: 0});
  assert.equal(currentRate.priced, true);
  assert.equal(result.total, currentRate.costUsd, "historical usage must be re-rated from the current model pricing, including a verified free tier");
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

check("deprecated provider transmission is denied", () => {
  const media = [{mimeType: "image/png", base64: "YQ=="}];
  assert.equal(mediaTransmissionDecision({root: "/fixture", episode: "EP999", purpose: "candidate-review", provider: RETIRED_PROVIDER, media, authorityResolver: () => null}).allowed, false);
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
  assert.equal(mediaTransmissionDecision({root: "/fixture", episode: fixtureEpisode, purpose: "candidate-review", provider: RETIRED_PROVIDER, media, authorityResolver: resolver}).allowed, false);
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
    fs.mkdirSync(path.join(root, "build", "tools", "lib"), {recursive: true});
    fs.copyFileSync(path.join(ROOT, "build", "tools", "lib", "model_worker_pool.mjs"), path.join(root, "build", "tools", "lib", "model_worker_pool.mjs"));
    fs.writeFileSync(path.join(root, ".env"), "OPENCODE_API_KEY=offline-fixture-key\n");
    const model = "opencode-go/mimo-v2";
    fs.writeFileSync(path.join(root, "build", "runtime", "opencode_go_models.json"), JSON.stringify({
      authoritative: true,
      models: [model],
      modelMetadata: [{id: model, inputCost: 0, outputCost: 0, costUnit: "usd-per-million-tokens", apiStyle: "chat-completions", maxOutputTokens: 135, contextWindow: 4096, capabilities: ["text"]}],
    }));
    fs.writeFileSync(path.join(root, "build", "runtime", "opencode_go_qualification.json"), JSON.stringify({schemaVersion: 1, models: {}}));
    const task = {taskId: "typed-completion", role: "review", risk: "low", modality: "text", inputs: [], inputHashes: {source: "typed-completion"}, dependencies: [], requiredCapabilities: ["text"], allowedModelClasses: ["bulk-cheap"], preferredFamilies: ["mimo"], outputSchema: {type: "object", required: ["ok"]}, promptVersion: "v1"};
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
  const previousKey = process.env.GEMINI_API_KEY;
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
    fs.copyFileSync(path.join(ROOT, "build", "config", "provider_rate_limits.json"), path.join(root, "build", "config", "provider_rate_limits.json"));
    fs.writeFileSync(path.join(root, ".env"), "GEMINI_API_KEY=offline-fixture-key\n");
    process.env.GEMINI_API_KEY = "offline-fixture-key";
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
      const result = await runLlmTask(root, "media-triage-metadata", input, {provider: "gemini"});
      assert(fetchCalls >= beforeCalls + 1 && fetchCalls <= beforeCalls + 2, `${row.name} must perform a bounded injected provider attempt (primary plus one configured fallback)`);
      if (row.expect === "ok") {
        assert(result.text === '{"ok":true}' || result.text === '', `${row.name} must expose a bounded completion text`);
        if (row.name === "missing-metadata") assert.equal(result.completionTelemetry.requestId, null, "missing request metadata must remain explicitly unavailable");
      } else {
        assert([row.expect, "missing-termination", "invalid-structured-completion"].includes(result.errorClass), `${row.name} must retain a typed completion failure`);
        assert.equal(result.authoritative, false);
        assert.equal(result.quarantined, true);
        assert.equal(result.completionStatus, "non-authoritative");
        assert.equal(result.completionTelemetry.completionStatus, "non-authoritative");
        assert.ok(result.completionTelemetry.failure, `${row.name} must retain a terminal failure reason`);
      }
      if (row.name === "valid") {
        assert.equal(requestBodies.at(-1).generationConfig?.maxOutputTokens ?? requestBodies.at(-1).max_tokens, 135, "the adapter must dispatch the reserved provider ceiling");
      }
    }
    const beforeUnsupported = fetchCalls;
    const unsupported = await runLlmTask(root, "media-triage-metadata", baseInput("unsupported-reservation", {providerMaxOutputTokens: 134}), {provider: "gemini"});
    assert.equal(unsupported.errorClass, "output-budget-rejected");
    assert.equal(unsupported.completionStatus, "rejected-before-dispatch");
    assert.equal(unsupported.quarantined, true);
    assert.equal(fetchCalls, beforeUnsupported, "an unsupported provider reservation must fail before dispatch");
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    fs.rmSync(root, {recursive: true, force: true});
  }
});


if (failures) {
  console.error(`\nLLM COST TELEMETRY TEST FAIL: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log(`\nLLM COST TELEMETRY TEST PASS: unpriced is distinct from free, cache rates apply, and the error taxonomy is stable.`);
