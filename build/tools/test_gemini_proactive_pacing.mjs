#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {appendRateLimitEvent, loadLimitState, parseGemini, rateLimitEventsBetween, recordLimitObservation} from "./lib/provider_rate_limits.mjs";
import {effectiveLimits, quotaHeadroom, recordCall, recordLearnedLimit, reserveIfAvailable} from "./lib/llm_rate_tracker.mjs";
import {recordSharedGeminiCooldown, acquireGeminiSlot, releaseGeminiSlot, geminiCapacitySignal, geminiSlotLimit, sharedGeminiPauseRemainingMs, GEMINI_ADAPTIVE_CONCURRENCY, GEMINI_CAPACITY_PAUSE_MAX_MS} from "./lib/llm_client.mjs";
import {writeStageWallclockReview} from "./lib/stage_wallclock_review.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("gemini-proactive-pacing-");
const now = Date.now();
try {
  const clientSource=fs.readFileSync(path.resolve("build/tools/lib/llm_client.mjs"),"utf8");
  assert.match(clientSource,/capacity429 \|\| \(allowSharedQuotaInference && !alternativeHeadroom\)/,"provider-declared capacity trips the shared breaker without the quota-inference opt-in");
  const capacity = parseGemini({error:{message:"capacity"}}, {nowMs:now});
  assert.equal(capacity.classification, "provider-capacity");
  const noQuotaValue = {error:{details:[{"@type":"type.googleapis.com/google.rpc.QuotaFailure",violations:[{quotaMetric:"generate_requests_per_minute",quotaId:"rpm"}]}]}};
  const withQuotaValue = {error:{details:[{"@type":"type.googleapis.com/google.rpc.QuotaFailure",violations:[{quotaMetric:"generate_requests_per_minute",quotaId:"rpm",quotaValue:"15"}]}]}};
  const before = parseGemini(noQuotaValue, {nowMs:now}), learned = parseGemini(withQuotaValue, {nowMs:now});
  assert.equal(learned.classification, "rate-limited");
  assert.equal(learned.dimensions[0].quotaValue, 15);
  assert.equal(learned.blocking, before.blocking);
  assert.equal(learned.eligibleAt, before.eligibleAt);

  const bucket = "bucket:test-gemini", model = "gemini-test";
  assert(recordLearnedLimit(root, {model,bucketId:bucket,dimension:"requests-minute",quotaValue:10,observedAt:now}));
  assert.equal(effectiveLimits(root,model,bucket,{rpm:15,tpm:1000,rpd:100}).rpm,9);
  assert(recordLearnedLimit(root, {model,bucketId:"bucket:stale",dimension:"requests-minute",quotaValue:10,observedAt:now-8*24*60*60*1000}));
  assert.equal(effectiveLimits(root,model,"bucket:stale",{rpm:15}).rpm,15);
  for (let index=0; index<10; index++) await recordCall(root,model,index,1,bucket);
  assert.equal(quotaHeadroom(root,model,0,{rpm:15},bucket,"gemini").available,false);
  assert.equal(reserveIfAvailable(root,model,0,{rpm:15},1,bucket),false);

  const cooldownRoot = makeTestTempDir("gemini-capacity-cooldown-");
  try {
    for (const [scopeIdHash, observedAt] of [["bucket:a",new Date(now-500).toISOString()]])
      recordLimitObservation(cooldownRoot,{provider:"gemini",model,scope:"project-model-endpoint",scopeIdHash,classification:"provider-capacity",dimensions:[],eligibleAt:new Date(now+60_000).toISOString(),observedAt,source:"fixture",confidence:"observed",retryable:true});
    const eligibleAt=new Date(now+60_000).toISOString();
    assert.equal(recordSharedGeminiCooldown(cooldownRoot,model,"bucket:b",eligibleAt,1000,true,2),true);
    const defaultRoot=makeTestTempDir("gemini-capacity-default-");
    try {
      recordLimitObservation(defaultRoot,{provider:"gemini",model,scope:"project-model-endpoint",scopeIdHash:"bucket:a",classification:"provider-capacity",dimensions:[],eligibleAt,observedAt:new Date().toISOString(),source:"fixture",confidence:"observed",retryable:true});
      assert.equal(recordSharedGeminiCooldown(defaultRoot,model,"bucket:b",eligibleAt,1000,true),false);
    } finally { removeTempDirSafe(defaultRoot); }
  } finally { removeTempDirSafe(cooldownRoot); }

  // W731: a capacity wave pauses the model for at most 30 s even after earlier waves escalated the ladder; a quota wave keeps it.
  assert.ok(clientSource.includes("capacity429 ? 2 : 3, capacity429);"),"capacity 429s pass the capacity flag to the shared pause");
  for (const [capacity, check] of [[true, ms => ms <= GEMINI_CAPACITY_PAUSE_MAX_MS], [false, ms => ms >= 120_000]]) {
    const ladderRoot = makeTestTempDir(`gemini-capacity-ladder-${capacity}-`);
    try {
      recordLimitObservation(ladderRoot,{provider:"gemini",model,endpoint:"generateContent",scope:"project-model-endpoint",classification:"shared-scope-rate-limited",dimensions:[],retryAfterMs:480000,cooldownLevel:4,eligibleAt:new Date(Date.now()-1000).toISOString(),observedAt:new Date(Date.now()-20_000).toISOString(),source:"fixture",confidence:"observed",retryable:true});
      recordLimitObservation(ladderRoot,{provider:"gemini",model,endpoint:"generateContent",scope:"project-model-endpoint",scopeIdHash:"bucket:a",classification:"provider-capacity",dimensions:[],eligibleAt:new Date(Date.now()+5000).toISOString(),observedAt:new Date().toISOString(),source:"fixture",confidence:"observed",retryable:true});
      assert.equal(recordSharedGeminiCooldown(ladderRoot,model,"bucket:b",new Date(Date.now()+1000).toISOString(),1000,true,2,capacity),true);
      const pause = sharedGeminiPauseRemainingMs(ladderRoot,[model]);
      assert.ok(check(pause), `capacity=${capacity} pause ${pause} ms`);
    } finally { removeTempDirSafe(ladderRoot); }
  }
  // Adaptive concurrency: halve once per burst on capacity, floor at min, +1 after a full round of successes, waiters wait.
  const aimd = "gemini-aimd-fixture";
  assert.equal(geminiSlotLimit(aimd), GEMINI_ADAPTIVE_CONCURRENCY.initial);
  const t0 = Date.now(); assert.equal(geminiCapacitySignal(aimd, t0), 32); assert.equal(geminiCapacitySignal(aimd, t0 + 500), 32, "one burst halves once");
  assert.equal(geminiCapacitySignal(aimd, t0 + 2_500), 16); assert.equal(geminiCapacitySignal(aimd, t0 + 5_000), 8); assert.equal(geminiCapacitySignal(aimd, t0 + 7_500), GEMINI_ADAPTIVE_CONCURRENCY.min);
  for (let i = 0; i < 8; i++) await acquireGeminiSlot(aimd);
  let admitted = false; const waiter = acquireGeminiSlot(aimd).then(() => { admitted = true; });
  await new Promise(resolve => setTimeout(resolve, 20)); assert.equal(admitted, false, "the ninth call waits at limit 8");
  releaseGeminiSlot(aimd, "success"); await waiter; assert.equal(admitted, true);
  await assert.rejects(acquireGeminiSlot(aimd, 10), error => error.retryable === true && error.code === "rate-limit-predicted", "a bounded wait fails typed and retryable");
  for (let i = 0; i < 8; i++) releaseGeminiSlot(aimd, "success");
  assert.equal(geminiSlotLimit(aimd), 10, "W734: a full round of successes raises the limit by a quarter (8 -> 10)");
  for (let round = 0; round < 10; round++) { const limit = geminiSlotLimit(aimd); for (let i = 0; i < limit; i++) { await acquireGeminiSlot(aimd); releaseGeminiSlot(aimd, "success"); } }
  assert.equal(geminiSlotLimit(aimd), GEMINI_ADAPTIVE_CONCURRENCY.max, "eleven rounds climb from the floor back to the ceiling (~3 min at 17 s)");

  const event = appendRateLimitEvent(root,{t:now,provider:"gemini",model,bucket,status:429,kind:"provider-capacity",dimensions:[],quotaValues:[]});
  assert.deepEqual(rateLimitEventsBetween(root,now,now+1),[event]);
  // W737: the provider's message and status ride on the event, bounded and with long tokens masked.
  const worded = appendRateLimitEvent(root,{t:now+5,provider:"gemini",model,bucket,status:429,kind:"provider-capacity",dimensions:[],quotaValues:[],message:"Resource has been exhausted (e.g. check quota). project AIzaSyA1234567890abcdefghijklmnop "+"x".repeat(400),providerStatus:"RESOURCE_EXHAUSTED"});
  assert.equal(worded.providerStatus,"RESOURCE_EXHAUSTED");
  assert.ok(worded.message.startsWith("Resource has been exhausted") && worded.message.length <= 200 && !worded.message.includes("AIzaSy"), worded.message);
  assert.ok(clientSource.includes("message:providerError?.message||null,providerStatus:providerError?.status||null"), "llm_client passes Google's message and status");
  const eventFile=path.join(root,"build/runtime/rate_limit_events.jsonl");
  fs.writeFileSync(eventFile,`${Array.from({length:5000},(_,index)=>JSON.stringify({...event,t:index})).join("\n")}\n`);
  appendRateLimitEvent(root,{...event,t:5000});
  const trimmed=fs.readFileSync(eventFile,"utf8").trim().split(/\r?\n/);
  assert.equal(trimmed.length,4000);
  assert.equal(JSON.parse(trimmed[0]).t,1001);

  const wallRoot=makeTestTempDir("gemini-rate-review-");
  try {
    fs.mkdirSync(path.join(wallRoot,"build/config"),{recursive:true});
    fs.copyFileSync(path.resolve("build/config/duration_budgets.json"),path.join(wallRoot,"build/config/duration_budgets.json"));
    const startedAt="2026-10-12T10:00:00.000Z", endedAt="2026-10-12T10:00:01.000Z", rateAt=Date.parse(startedAt)+500;
    appendRateLimitEvent(wallRoot,{t:rateAt,provider:"gemini",model,bucket,status:429,kind:"provider-capacity",dimensions:[],quotaValues:[]});
    const review=writeStageWallclockReview({root:wallRoot,episode:"EP901",stage:"P04",runId:"with-rate",status:"completed",startedAt,endedAt,profile:{path:null,status:"missing",summary:{samples:0,topSelf:[],topInclusive:[]}}});
    assert.equal(review.verdict,"RATE_LIMIT_DEFECT");
    assert.equal(review.rateLimits.events,1);
    assert.equal(review.rateLimits.byKind["provider-capacity"],1);
    const clean=writeStageWallclockReview({root:wallRoot,episode:"EP901",stage:"P04",runId:"without-rate",status:"completed",startedAt:"2026-10-12T11:00:00.000Z",endedAt:"2026-10-12T11:00:01.000Z",profile:{path:null,status:"missing",summary:{samples:0,topSelf:[],topInclusive:[]}}});
    assert.equal(clean.rateLimits.events,0);
    assert.equal(clean.verdict,"OK");
  } finally { removeTempDirSafe(wallRoot); }
  console.log("PASS Gemini proactive key-aware pacing");
} finally { removeTempDirSafe(root); }
