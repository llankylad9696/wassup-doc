#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  OPENROUTER_SHADOW_MAX_CASES,
  OPENROUTER_SHADOW_MODEL,
  OPENROUTER_SHADOW_REQUEST_BUDGET,
  runOpenRouterShadowAnalysis,
  runOpenRouterShadowCanary,
  openRouterShadowCanPruneFrontier,
  openRouterShadowMayAuthorEvidence,
  openRouterShadowReviewerQuorumEligible,
} from "./lib/openrouter_shadow.mjs";
import {credential} from "./lib/env.mjs";
import {reserveProviderRequestBudget} from "./lib/provider_rate_limits.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "openrouter-shadow-"));
const priorKey = process.env.OPENROUTER_API_KEY;
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const media = [{mimeType: "image/png", base64: png}];
const authority = () => ({authority: "delegated-by-user", provider: "openrouter", purpose: "candidate-review-shadow"});
const t0 = Date.parse("2026-09-02T12:00:00.000Z");
const requestBudgetAttempts = budgetRoot => {
  try {
    const state=JSON.parse(fs.readFileSync(path.join(budgetRoot,"build/runtime/provider_rate_limit_state.json"),"utf8"));
    return Object.values(state.requestBudgets||{}).reduce((count,row)=>count+(Array.isArray(row?.attempts)?row.attempts.length:0),0);
  } catch { return 0; }
};
let calls = 0;
let concurrent = 0;
let maxConcurrent = 0;
const requestJsonImpl = async (_url, options) => {
  calls += 1;
  concurrent += 1;
  maxConcurrent = Math.max(maxConcurrent, concurrent);
  try {
    const body = JSON.parse(options.body);
    assert.equal(body.model, OPENROUTER_SHADOW_MODEL);
    assert.deepEqual(body.usage, {include: true}, "OpenRouter shadow requests must ask for provider usage/cost telemetry");
    assert.equal(body.messages[0].content[1].type, "image_url");
    assert.match(body.messages[0].content[1].image_url.url, /^data:image\/png;base64,/);
    assert.match(String(options.headers.authorization), /^Bearer /);
    await new Promise(resolve => setTimeout(resolve, 5));
    return {id: `fixture-${calls}`, model: OPENROUTER_SHADOW_MODEL, choices: [{message: {content: '{"semanticMatch":true,"candidateId":"model-must-not-author"}'}}], usage: {prompt_tokens: 3, completion_tokens: 2, total_tokens: 5, cost: 0}};
  } finally { concurrent -= 1; }
};

try {
  delete process.env.OPENROUTER_API_KEY;
  const missing = await runOpenRouterShadowAnalysis({root, episode: "EP-FIXTURE", prompt: "missing key", media, authorityResolver: authority, requestJsonImpl});
  assert.equal(missing.ok, false);
  assert.equal(missing.errorClass, "credential-missing");
  assert.equal(missing.reviewerQuorumEligible, false);
  assert.equal(calls, 0, "missing OpenRouter key must fail closed before network dispatch");

  assert.equal(credential({Openrouter_API_KEY:"fixture-openrouter-key"},"OPENROUTER_API_KEY",{caseInsensitive:true}),"fixture-openrouter-key","a unique case-only credential alias must resolve");
  assert.equal(credential({Openrouter_API_KEY:"fixture-a",openrouter_api_key:"fixture-b"},"OPENROUTER_API_KEY",{caseInsensitive:true}),"","conflicting case-only aliases must fail closed");
  assert.equal(credential({OPENROUTER_API_KEY:"fixture-canonical",Openrouter_API_KEY:"fixture-alias"},"OPENROUTER_API_KEY",{caseInsensitive:true}),"fixture-canonical","the canonical key name must win when explicitly present");
  fs.writeFileSync(path.join(root,".env"),"Openrouter_API_KEY=fixture-openrouter-key\n");
  const denied = await runOpenRouterShadowAnalysis({root, episode: "EP-FIXTURE", prompt: "denied", media, authorityResolver: () => null, requestJsonImpl, now:t0});
  assert.equal(denied.ok, false);
  assert.equal(denied.status, "deferred");
  assert.equal(denied.errorClass, "transmission-authorization-required");
  assert.equal(calls, 0, "credential alone must not grant media transmission authority");

  const accepted = await runOpenRouterShadowAnalysis({root, episode: "EP-FIXTURE", prompt: "authorized shadow", media, authorityResolver: authority, requestJsonImpl, now:t0});
  assert.equal(accepted.ok, true);
  assert.equal(accepted.value.authority, "assist-only");
  assert.equal(accepted.value.authoritative, false);
  assert.equal(accepted.value.evidenceAdmission, false);
  assert.equal(accepted.value.reviewerQuorumEligible, false);
  assert.equal(accepted.value.canPruneFrontier, false);
  assert.match(accepted.identity.input.hash, /^[a-f0-9]{64}$/);
  assert.equal(accepted.quota.usage.totalTokens, 5);
  assert.equal(accepted.quota.usage.costUsd, 0);
  assert.equal(accepted.actualCostUsd, 0);
  assert.equal(accepted.costKnown, true);
  assert.equal(accepted.quota.localBudget.source,"openrouter-documented-free-plan-conservative");
  assert.deepEqual(accepted.quota.localBudget.windows.map(row=>[row.kind,row.limit]),[["requests-minute",20],["requests-day",50]]);
  assert.equal(calls, 1);

  const [first, second] = await Promise.all([
    runOpenRouterShadowAnalysis({root, episode: "EP-FIXTURE", prompt: "concurrency a", media, authorityResolver: authority, requestJsonImpl, now:t0+1_000}),
    runOpenRouterShadowAnalysis({root, episode: "EP-FIXTURE", prompt: "concurrency b", media, authorityResolver: authority, requestJsonImpl, now:t0+1_000}),
  ]);
  assert.equal([first, second].filter(result => result.ok).length, 1, "shadow lane must allow one in-flight call");
  assert.equal([first, second].filter(result => result.errorClass === "concurrency-cap").length, 1, "second concurrent call must defer at the lane cap");
  assert.equal(maxConcurrent, 1);

  const fixtureCases = Array.from({length: OPENROUTER_SHADOW_MAX_CASES + 2}, (_, index) => ({episode: "EP-FIXTURE", prompt: `canary ${index}`, media, now:t0+(index+1)*61_000}));
  const canary = await runOpenRouterShadowCanary({root, cases: fixtureCases, authorityResolver: authority, requestJsonImpl});
  assert.equal(canary.caseCount, OPENROUTER_SHADOW_MAX_CASES);
  assert.equal(canary.ok, true);
  assert.equal(canary.authoritative, false);
  assert.equal(canary.evidenceAdmission, false);
  assert.equal(calls, 1 + 1 + OPENROUTER_SHADOW_MAX_CASES, "bounded canary should make exactly one request per case");
  assert.equal(openRouterShadowMayAuthorEvidence(), false);
  assert.equal(openRouterShadowCanPruneFrontier(), false);
  assert.equal(openRouterShadowReviewerQuorumEligible(), false);

  let rateCalls = 0;
  const rateLimited = async () => {
    rateCalls += 1;
    const error = new Error("429 OpenRouter free-tier rate limit");
    error.status = 429;
    error.retryAfterMs = 7_000;
    throw error;
  };
  const observedAt = t0 + 22 * 61_000;
  const beforeRateBudget=requestBudgetAttempts(root);
  const firstRate = await runOpenRouterShadowAnalysis({root, episode: "EP-FIXTURE", prompt: "rate-limit first", media, authorityResolver: authority, requestJsonImpl: rateLimited, now: observedAt});
  assert.equal(firstRate.ok, false);
  assert.equal(firstRate.errorClass, "rate-limit");
  assert.equal(firstRate.defer?.eligibleAt, new Date(observedAt+90_000).toISOString(), "the first 429 must return the exact durable cooldown it persisted");
  assert.equal(firstRate.defer?.retryAfterMs, 90_000, "the first 429 must expose the bounded durable retry delay in milliseconds");
  assert(!JSON.stringify(firstRate).includes("fixture-openrouter-key"), "OpenRouter failure telemetry must never serialize the credential");
  assert.equal(rateCalls, 1);
  assert.equal(requestBudgetAttempts(root),beforeRateBudget+1,"a provider failure must retain its pre-dispatch local request reservation");
  const suppressed = await runOpenRouterShadowAnalysis({root, episode: "EP-FIXTURE", prompt: "rate-limit suppressed", media, authorityResolver: authority, requestJsonImpl: rateLimited, now: observedAt + 1_000});
  assert.equal(suppressed.ok, false);
  assert.equal(suppressed.status, "deferred");
  assert.equal(suppressed.errorClass, "provider-circuit-active");
  assert.equal(suppressed.defer?.eligibleAt, firstRate.defer?.eligibleAt, "subsequent suppression must report the same persisted eligibility boundary");
  assert.equal(rateCalls, 1, "durable OpenRouter cooldown must suppress the next network dispatch");
  assert.equal(requestBudgetAttempts(root),beforeRateBudget+1,"a cooldown-suppressed retry must not consume another daily request reservation");
  assert(!fs.readFileSync(path.join(root, "build", "runtime", "provider_rate_limit_state.json"), "utf8").includes("fixture-openrouter-key"), "durable provider backoff state must remain credential-free");

  const routeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openrouter-shadow-route-"));
  fs.writeFileSync(path.join(routeRoot,".env"),"Openrouter_API_KEY=fixture-openrouter-key\n");
  let routeCalls = 0;
  const routeIneligible = await runOpenRouterShadowAnalysis({
    root: routeRoot, episode: "EP-FIXTURE", prompt: "route mismatch", media, authorityResolver: authority,
    requestJsonImpl: async () => { routeCalls += 1; const error = new Error("unknown_model: No endpoints found that can handle the requested parameters."); error.status = 400; throw error; },
    now: observedAt + 200_000,
  });
  assert.equal(routeIneligible.ok, false);
  assert.equal(routeIneligible.status, "unavailable");
  assert.equal(routeIneligible.errorClass, "route-ineligible");
  assert.equal(routeIneligible.defer, null, "an impossible route must not create a retry cooldown for the same request shape");
  assert.equal(routeCalls, 1, "an impossible OpenRouter route is attempted at most once by the shadow adapter");
  fs.rmSync(routeRoot,{recursive:true,force:true});

  const budgetRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openrouter-shadow-budget-"));
  fs.writeFileSync(path.join(budgetRoot,".env"),"Openrouter_API_KEY=fixture-openrouter-key\n");
  const rpmTime=t0+2*24*60*60*1000;
  for(let index=0;index<20;index++) assert.equal(reserveProviderRequestBudget(budgetRoot,{provider:"openrouter",endpoint:"chat-completions",scope:"account-provider",windows:OPENROUTER_SHADOW_REQUEST_BUDGET,nowMs:rpmTime,source:"fixture"}).acquired,true);
  let budgetCalls=0;
  const rpmBlocked=await runOpenRouterShadowAnalysis({root:budgetRoot,episode:"EP-FIXTURE",prompt:"rpm blocked",media,authorityResolver:authority,requestJsonImpl:async()=>{budgetCalls++;return{};},now:rpmTime+1});
  assert.equal(rpmBlocked.status,"deferred"); assert.equal(rpmBlocked.errorClass,"local-request-budget-exhausted"); assert.equal(budgetCalls,0,"local RPM exhaustion must stop before network dispatch"); assert.equal(rpmBlocked.quota.localBudget.windows.find(row=>row.kind==="requests-minute").remaining,0);
  const dayRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openrouter-shadow-day-budget-"));
  fs.writeFileSync(path.join(dayRoot,".env"),"Openrouter_API_KEY=fixture-openrouter-key\n");
  for(let index=0;index<50;index++) assert.equal(reserveProviderRequestBudget(dayRoot,{provider:"openrouter",endpoint:"chat-completions",scope:"account-provider",windows:OPENROUTER_SHADOW_REQUEST_BUDGET,nowMs:rpmTime+index*61_000,source:"fixture"}).acquired,true);
  const dayNow=rpmTime+50*61_000; budgetCalls=0;
  const dayBlocked=await runOpenRouterShadowAnalysis({root:dayRoot,episode:"EP-FIXTURE",prompt:"daily blocked",media,authorityResolver:authority,requestJsonImpl:async()=>{budgetCalls++;return{};},now:dayNow});
  assert.equal(dayBlocked.errorClass,"local-request-budget-exhausted"); assert.equal(budgetCalls,0,"local daily exhaustion must stop before network dispatch"); assert.equal(dayBlocked.quota.localBudget.windows.find(row=>row.kind==="requests-day").remaining,0);
  const persistedBudget=fs.readFileSync(path.join(dayRoot,"build/runtime/provider_rate_limit_state.json"),"utf8"); assert(!persistedBudget.includes("fixture-openrouter-key"),"durable OpenRouter request budget must never persist credentials");
  fs.rmSync(budgetRoot,{recursive:true,force:true}); fs.rmSync(dayRoot,{recursive:true,force:true});
  console.log("openrouter shadow tests: ok");
} finally {
  if (priorKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = priorKey;
  fs.rmSync(root, {recursive: true, force: true});
}
