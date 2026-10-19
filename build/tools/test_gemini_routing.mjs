import assert from "node:assert/strict";
import fs from "node:fs";
import {createGeminiReviewScheduler,selectGeminiObserverModels,validateGeminiObservation} from "./lib/gemini_review_scheduler.mjs";
import {classifyLlmError,geminiReviewRetryMaxTokens,geminiReviewRetryPolicy} from "./lib/llm_client.mjs";
import {validateEditorialModelOptions,P_EDITORIAL_TASKS} from "./lib/p_editorial_options.mjs";
const config={geminiObserverRoutes:{stills:{models:["gemma-4-26b-a4b-it","gemma-4-31b-it"]},temporal:{models:["gemini-3.5-flash-lite","gemini-3.1-flash-lite"]},finalWatchThrough:{models:["gemini-3.8-flash"]},live:{models:["gemini-3.8-live"]}}};
const keys=[{keyFingerprint:"0123456789abcdef",projectId:"p1"}];
const evidence={cells:[...Object.values(config.geminiObserverRoutes).flatMap(r=>r.models.map(model=>({model,keyFingerprint:keys[0].keyFingerprint,status:"QUALIFIED"})))],liveIndependence:{status:"UNKNOWN",independentCapacity:false}};
assert.deepEqual(selectGeminiObserverModels({config,evidence,job:{mediaKind:"still"},keyCandidates:keys}),["gemma-4-26b-a4b-it","gemma-4-31b-it"]);
assert.deepEqual(selectGeminiObserverModels({config,evidence,job:{mediaKind:"temporal"},keyCandidates:keys}),["gemini-3.5-flash-lite","gemini-3.1-flash-lite"]);
assert.deepEqual(selectGeminiObserverModels({config,evidence,job:{mediaKind:"final-review"},keyCandidates:keys}),["gemini-3.8-flash"]);
assert.deepEqual(selectGeminiObserverModels({config,evidence,job:{mediaKind:"temporal"},keyCandidates:keys}).filter(x=>x.includes("live")),[]);
const observation={schemaVersion:"1.0.0",observationId:"obs-1",requestId:"req-1",task:"frame-review",model:"gemma-4-31b-it",keyFingerprint:keys[0].keyFingerprint,mediaHashes:["a".repeat(64)],observedAt:new Date().toISOString(),findings:[{summary:"visible subject"}],confidence:.9,usage:{inputTokens:100,outputTokens:30,mediaTokens:0},providerRequestId:"provider-1",mayAccept:false};
assert.equal(validateGeminiObservation(observation),true); assert.equal(validateGeminiObservation({...observation,mayAccept:true}),false); assert.equal(validateGeminiObservation({...observation,findings:[{verdict:"PASS"}]}),false);
let checkpointReason=null;
const scheduler=createGeminiReviewScheduler({admission:{reserve(){throw new Error("no dispatch expected")}},observer:async()=>observation,config,evidence,checkpointPause:async value=>{checkpointReason=value.reason;}});
const paused=await scheduler.pauseAtCheckpoint("opus-unavailable"); assert.equal(paused.pausedAtCheckpoint,true); assert.equal(checkpointReason,"opus-unavailable");
assert.equal((await scheduler.drain()).pausedAtCheckpoint,true);
const worker=JSON.parse(fs.readFileSync("build/config/worker_orchestration.json","utf8")); const routing=JSON.parse(fs.readFileSync("build/config/llm_routing.json","utf8"));
const semantic=routing.tasks["semantic-frame-review"];
// W629 (F22): the semantic reviewer is exactly one pinned model; a fallback chain made identical frames flip with quota.
assert.equal(semantic.model,"gemini-3.5-flash-lite","the treatment semantic reviewer is pinned to flash-lite");
assert.deepEqual(semantic.fallbackModels,[],"the semantic reviewer has no fallback chain");
assert.equal(routing.tasks["media-triage-visual"].model,"gemma-4-26b-a4b-it");
assert.deepEqual(routing.tasks["media-triage-visual"].fallbackModels,["gemma-4-31b-it","gemini-3.5-flash-lite"]);
assert.equal(semantic.maxTokens,48000,"the pinned semantic reviewer runs thinking high inside the largest request the output ceiling admits");
assert.equal(semantic.allowModelFallback,false);
assert.deepEqual(semantic.googleRequestFormat,{mediaResolution:"MEDIA_RESOLUTION_HIGH",thinkingLevel:"high"});
assert.equal(semantic.mayAccept,false);
assert.equal(routing.tasks["semantic-frame-review-tiebreak"].model,"claude-haiku-5-5","a split semantic review vote is tie-broken by Claude Haiku (independent model family)");
assert.equal(geminiReviewRetryMaxTokens(semantic.maxTokens,routing.geminiModelLimits[semantic.model].maxOutputTokens),48545,"the truncation retry stays under the flash-lite ceiling with thirty-five percent headroom");
// Output ceilings are the provider-reported outputTokenLimit (Google models API 2026-10-15: 3.5 Flash-Lite 65536).
const declaredCeilings={"gemma-4-31b-it":8192,"gemma-4-26b-a4b-it":8192,"gemini-3.5-flash-lite":65536,"gemini-3.1-flash-lite":8192};
for (const model of ["gemini-3.5-flash-lite"]) assert.equal(routing.geminiModelLimits[model].maxOutputTokens,declaredCeilings[model],`${model} declares its output ceiling`);
assert.deepEqual(geminiReviewRetryPolicy("semantic-frame-review"),{attemptCap:2,maxPhysicalAttempts:8,continueAfterTransportPair:true,retrySameKeyTransport:false},"semantic reviews rotate to a second key (the same pinned model) before reporting the model unavailable");
assert.equal(classifyLlmError({status:500}),"provider-error","all 5xx responses use the retryable provider-error path");
// The authority exclusivity declaration is governance metadata, not a production model route.
const workerProductionRoutes=structuredClone(worker); delete workerProductionRoutes.routingContract?.authority?.exclusiveWith;
assert.equal(routing.geminiObserverRoutes.mayAccept,false); assert.ok(!/astra|\bsol\b/i.test(JSON.stringify(workerProductionRoutes)));
const optionValidation=validateEditorialModelOptions(routing); assert.equal(optionValidation.ok,true,JSON.stringify(optionValidation.errors));
assert.deepEqual(routing.editorialModelOptions.models,["claude-opus-5-5"]); // user 2026-10-12: creative decisions are Opus 5.5 only assert.deepEqual([...routing.editorialModelOptions.tasks].sort(),Object.keys(P_EDITORIAL_TASKS).sort());
for(const [taskName,spec] of Object.entries(routing.tasks)){if(Object.hasOwn(P_EDITORIAL_TASKS,taskName)){assert.equal(spec.editorialOptionsRef,routing.editorialModelOptions.id);assert.equal(spec.mayAccept,false);for(const field of ["provider","model","reasoningEffort","fallbackModels"])assert.equal(Object.hasOwn(spec,field),false);}else assert.equal(Object.hasOwn(spec,"editorialOptionsRef"),false);}
const ordinaryRouting=structuredClone(routing);delete ordinaryRouting.editorialModelOptions;assert.ok(!/astra|\bsol\b/i.test(JSON.stringify(ordinaryRouting)));
assert.equal(Object.hasOwn(routing.tasks,"p05-adjudicate"),false,"P05 has no Opus adjudication task");
for(const mutate of [copy=>{copy.tasks["semantic-frame-review"].model="gpt-6-astra";},copy=>{copy.tasks["p01-context-adjudicate"].fallbackModels=["gpt-6-sol"];}]){const copy=structuredClone(routing);mutate(copy);assert.equal(validateEditorialModelOptions(copy).ok,false);}
console.log("test_gemini_routing: PASS");
