import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {validateCandidateV2} from "./lib/candidate_normalizer.mjs";
import {assertAi33Authority,generateSunoBed,withAi33Backoff} from "./lib/ai33_suno_bed.mjs";
import {buildAmbiencePrompt} from "./generate_ambience_ai33.mjs";

const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const statement="Authorized fixture prepaid credit usage";
const cls={id:"suno-ai33-ambience",useStatus:"APPROVED_USE",useAuthority:{statement,statementSha256:hash(statement)},cost:{budget:{unit:"ai33-credits",maxPerEpisode:60000}}};
const demand={demandId:"chapter:fixture",kind:"music",chapterId:"chapter",beatId:"beat",wordStartMs:0,wordEndMs:30000,durationSec:30,role:"forest",query:"forest"};
const successTask={type:"suno_music",metadata:{major_model_version:"fixture-suno",suno_result:{clips:[{id:"short",audio_url:"https://fixture.invalid/short.mp3",duration:18},{id:"long",audio_url:"https://fixture.invalid/long.mp3",duration:32}]}},credit_cost:3600};

test("authority is verified before provider calls",async()=>{
  let calls=0;const client={get:async()=>{calls++;return {credits:100000};},postJson:async()=>{calls++;return {task_id:"task"};}};
  await assert.rejects(generateSunoBed({cls:{...cls,useAuthority:{statement,statementSha256:"0".repeat(64)}},demand,client}),error=>error.code==="AUTHORITY_MISSING");
  assert.equal(calls,0);
});

test("429 honours Retry-After then completes and records credit provenance",async()=>{
  const sleeps=[],client={get:async endpoint=>endpoint==="/v1/credits"?{credits:100000}:successTask,postJson:async()=>({task_id:"task-success"})};let createCalls=0;
  client.postJson=async()=>{createCalls++;if(createCalls===1)throw Object.assign(new Error("limited"),{status:429,retryAfter:2});return {task_id:"task-success"};};
  const result=await generateSunoBed({cls,demand,client,sleep:async ms=>sleeps.push(ms),now:()=>new Date("2026-10-08T00:00:00.000Z")});
  assert.equal(createCalls,2);assert.equal(sleeps[0],2000);assert.equal(result.creditCost,3600);assert.equal(result.provenance.creditsBefore,100000);assert.equal(result.provenance.creditsAfter,100000);assert.equal(result.provenance.clipDurationSec,32);assert.equal(result.provenance.model,"fixture-suno");assert.equal(validateCandidateV2(result.candidate).length,0);
});

test("bounded 503 retries, malformed completed task and credit budget fail closed",async()=>{
  let calls=0;const busy={get:async endpoint=>endpoint==="/v1/credits"?{credits:100000}:null,postJson:async()=>{calls++;throw Object.assign(new Error("server_busy"),{status:503,code:"server_busy"});}};
  await assert.rejects(generateSunoBed({cls,demand,client:busy,sleep:async()=>{},now:()=>new Date()}),error=>error.code==="TRANSPORT_FAILURE");assert.equal(calls,5);
  const malformed={get:async endpoint=>endpoint==="/v1/credits"?{credits:100000}:{type:"suno_music",metadata:{}},postJson:async()=>({task_id:"malformed"})};
  await assert.rejects(generateSunoBed({cls,demand,client:malformed}),error=>error.code==="PROVIDER_SHAPE_ERROR");
  let create=0;const budgetClient={get:async()=>({credits:100000}),postJson:async()=>{create++;return {task_id:"unused"};}};
  await assert.rejects(generateSunoBed({cls,demand,client:budgetClient,spentCredits:58000}),error=>error.code==="QUOTA_EXHAUSTED");assert.equal(create,0);
});

test("retry backoff exposes stable typed exhaustion and imported prompt remains safe",async()=>{
  let count=0;const waits=[];await assert.rejects(withAi33Backoff(async()=>{count++;throw Object.assign(new Error("busy"),{status:503,code:"server_busy"});},{sleep:async ms=>waits.push(ms),random:()=>0}),error=>error.code==="TRANSPORT_FAILURE");
  assert.equal(count,5);assert.deepEqual(waits,[2000,4000,8000,16000]);
  const prompt=buildAmbiencePrompt({role:"forest",durationSec:30});assert(prompt.length>0&&prompt.length<=500);assert.match(prompt,/no percussion/i);assert.doesNotMatch(prompt,/lyrics or vocals/i);
  assert.equal(assertAi33Authority(cls),true);
});
