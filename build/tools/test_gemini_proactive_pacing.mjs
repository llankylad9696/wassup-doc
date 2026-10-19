#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {appendRateLimitEvent, loadLimitState, parseGemini, rateLimitEventsBetween, recordLimitObservation} from "./lib/provider_rate_limits.mjs";
import {effectiveLimits, quotaHeadroom, recordCall, recordLearnedLimit, reserveIfAvailable} from "./lib/llm_rate_tracker.mjs";
import {recordSharedGeminiCooldown} from "./lib/llm_client.mjs";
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

  const event = appendRateLimitEvent(root,{t:now,provider:"gemini",model,bucket,status:429,kind:"provider-capacity",dimensions:[],quotaValues:[]});
  assert.deepEqual(rateLimitEventsBetween(root,now,now+1),[event]);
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
