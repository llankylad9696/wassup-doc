import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {validateEditorialModelOptions,resolveEditorialOptions,runEditorialCompletion,validateEditorialReceipt,policyHash} from "./lib/p_editorial_options.mjs";
import {runLlmTask} from "./lib/llm_client.mjs";
import {createPRouteClients} from "./lib/p_route_clients.mjs";

const sourceRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../.."),episode=assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
function fixture(){const root=fs.mkdtempSync(path.join(os.tmpdir(),"w363-editorial-"));fs.mkdirSync(path.join(root,"build/config"),{recursive:true});const routing=JSON.parse(fs.readFileSync(path.join(sourceRoot,"build/config/llm_routing.json"),"utf8"));fs.writeFileSync(path.join(root,"build/config/llm_routing.json"),JSON.stringify(routing));return {root,routing,close:()=>fs.rmSync(root,{recursive:true,force:true})};}
function context(f,runId="run-v1-"+"a".repeat(64),stageId="P07"){const group=f.routing.editorialModelOptions,taskSpecs=Object.fromEntries(group.tasks.map(name=>[name,f.routing.tasks[name]]));return {root:f.root,episode,runId,stageId,policy:{paidApiBudgetUsd:0,editorialModelOptions:{group:structuredClone(group),taskSpecs,policyHash:policyHash(f.routing)}},services:{}};}
const input={systemText:"stable instructions",userText:"{\"fixture\":true}",jsonMode:true,requestedOutputTokens:120};

test("editorial option validation enforces exact scope, choices and bounded effort",()=>{
 const f=fixture();try{assert.equal(validateEditorialModelOptions(f.routing).ok,true);assert.deepEqual(f.routing.editorialModelOptions.models,["claude-opus-5-5"]);
  for(const models of [["gpt-6-astra"],["gpt-6-sol"],["claude-opus-5-5"],["gpt-6-sol","claude-opus-5-5"],["claude-opus-5-5","gpt-6-astra","gpt-6-sol"]])assert.equal(validateEditorialModelOptions({...f.routing,editorialModelOptions:{...f.routing.editorialModelOptions,models}}).ok,true);
  for(const models of [[],["gpt-6-astra","gpt-6-astra"],["gpt-6-luna"],["astra"],["gpt-6-astra","foreign-model"],["gpt-6-astra","gpt-6-sol","claude-opus-5-5","extra"]])assert.equal(validateEditorialModelOptions({...f.routing,editorialModelOptions:{...f.routing.editorialModelOptions,models}}).ok,false);
  for(const mutate of [r=>r.tasks["p07-base-allocation"].model="gpt-6-astra",r=>r.tasks["p01-context-extract"].fallbackModels=["gpt-6-sol"],r=>r.tasks["other-task"]={editorialOptionsRef:f.routing.editorialModelOptions.id},r=>r.creativeAuthorRouteAllowlist.push("codex-subscription/gpt-6-astra"),r=>r.editorialModelOptions.reasoningEffort="xhigh"]){const bad=structuredClone(f.routing);mutate(bad);assert.equal(validateEditorialModelOptions(bad).ok,false);}
  assert.throws(()=>resolveEditorialOptions({routing:f.routing,taskName:"p07-base-allocation",context:context(f,"run","P08")}),/active P-stage/);
 }finally{f.close();}
});

test("desktop unavailability is capacity-deferred and allows the declared Sol fallback", async () => {
 const f=fixture(),previousHost=process.env.P_EDITORIAL_HOST;process.env.P_EDITORIAL_HOST="claude";
 try {
  f.routing.editorialModelOptions.models=["claude-opus-5-5","gpt-6-sol"];
  fs.writeFileSync(path.join(f.root,"build/config/llm_routing.json"),JSON.stringify(f.routing));
  const ctx=context(f,"run-v1-"+"e".repeat(64)),retryAfterAt=new Date(Date.now()+300000).toISOString();
  const transports={claude:async()=>{throw Object.assign(new Error("desktop unavailable"),{code:"claude-desktop-unavailable",retryable:true,accepted:false,retryAfterAt,bridgeRequestId:"bridge-fixture"});},accounts:[{id:"codex-a",home:"fixture-a"}],codex:async()=>({text:"{\"ok\":true}",sessionId:"sol-session",requestId:"sol-request",accountId:"codex-a",modelUsed:"gpt-6-sol",usage:{available:false}})};
  const result=await runEditorialCompletion({context:ctx,taskName:"p07-base-allocation",input:{...input,userText:"desktop-fallback-fixture"},transports});
  assert.equal(result.routeEvidence.selectedModel,"gpt-6-sol");
  assert.equal(result.routeEvidence.attempts[0].code,"claude-desktop-unavailable");
  assert.equal(result.routeEvidence.attempts[0].nextEligibleAt,retryAfterAt);
  assert.equal(result.routeEvidence.attempts[0].requestId,"bridge-fixture");
 } finally {if(previousHost===undefined)delete process.env.P_EDITORIAL_HOST;else process.env.P_EDITORIAL_HOST=previousHost;f.close();}
});

test("bridge envelope is accepted for the Opus editorial route", async () => {
 const f=fixture(),previousHost=process.env.P_EDITORIAL_HOST;process.env.P_EDITORIAL_HOST="claude";
 try {
  f.routing.editorialModelOptions.models=["claude-opus-5-5","gpt-6-sol"];
  fs.writeFileSync(path.join(f.root,"build/config/llm_routing.json"),JSON.stringify(f.routing));
  const ctx=context(f,"run-v1-"+"e".repeat(64));
  const transports={claude:async()=>({text:"{\"ok\":true}",sessionId:"sol-session",requestId:"sol-request",responseId:"sol-response",accountId:"codex-a",modelUsed:"gpt-6-sol",usage:{available:false},provider:"claude-desktop",transport:"bridge",model:"claude-opus-5-5"}),accounts:[{id:"codex-a",home:"fixture-a"}],codex:async()=>({text:"{\"ok\":true}",sessionId:"sol-session",requestId:"sol-request",accountId:"codex-a",modelUsed:"gpt-6-sol",usage:{available:false}})};
  const result=await runEditorialCompletion({context:ctx,taskName:"p07-base-allocation",input:{...input,userText:"desktop-fallback-fixture"},transports});
  assert.equal(result.routeEvidence.selectedModel,"claude-opus-5-5");
  assert.equal(result.routeEvidence.attempts[0].provider,"claude-local");
  assert.equal(result.routeEvidence.attempts[0].transport,"claude-desktop-session");
  assert.notEqual(result.routeEvidence.attempts[0].status,"failed");
 } finally {if(previousHost===undefined)delete process.env.P_EDITORIAL_HOST;else process.env.P_EDITORIAL_HOST=previousHost;f.close();}
});

test("a foreign transport answering the Opus route stays a shape error", async () => {
 const f=fixture(),previousHost=process.env.P_EDITORIAL_HOST;process.env.P_EDITORIAL_HOST="claude";
 try {
  f.routing.editorialModelOptions.models=["claude-opus-5-5","gpt-6-sol"];
  fs.writeFileSync(path.join(f.root,"build/config/llm_routing.json"),JSON.stringify(f.routing));
  const ctx=context(f,"run-v1-"+"e".repeat(64));
  const transports={claude:async()=>({text:"{\"ok\":true}",sessionId:"sol-session",requestId:"sol-request",responseId:"sol-response",accountId:"codex-a",modelUsed:"gpt-6-sol",usage:{available:false},provider:"codex-subscription",transport:"codex-exec",model:"claude-opus-5-5"}),accounts:[{id:"codex-a",home:"fixture-a"}],codex:async()=>({text:"{\"ok\":true}",sessionId:"sol-session",requestId:"sol-request",accountId:"codex-a",modelUsed:"gpt-6-sol",usage:{available:false}})};
  await assert.rejects(runEditorialCompletion({context:ctx,taskName:"p07-base-allocation",input:{...input,userText:"desktop-fallback-fixture"},transports}),error=>error.code==="PROVIDER_SHAPE_ERROR");
  const journal=JSON.parse(fs.readFileSync(path.join(f.root,"build/runtime/pipeline",episode,"runs",ctx.runId,"editorial-options.json"),"utf8"));
  const attempt=Object.values(journal.units).flatMap(unit=>unit.attempts||[]).find(row=>row.model==="claude-opus-5-5");
  assert.equal(attempt.code,"PROVIDER_SHAPE_ERROR");
 } finally {if(previousHost===undefined)delete process.env.P_EDITORIAL_HOST;else process.env.P_EDITORIAL_HOST=previousHost;f.close();}
});

test("editorial options dispatcher progresses only on typed capacity exhaustion, persists identity and reuses completion",async()=>{
 const f=fixture(),previousHost=process.env.P_EDITORIAL_HOST;process.env.P_EDITORIAL_HOST="claude";
 try{f.routing.editorialModelOptions.models=["gpt-6-astra","gpt-6-sol"];fs.writeFileSync(path.join(f.root,"build/config/llm_routing.json"),JSON.stringify(f.routing));const ctx=context(f,"run-v1-"+"b".repeat(64));let calls=0;
  const transports={accounts:[{id:"codex-a",home:"fixture-a"}],codex:async req=>{calls++;if(req.model==="gpt-6-astra")throw Object.assign(new Error("model quota"),{code:"QUOTA_EXHAUSTED",scope:"model",nextEligibleAt:new Date(Date.now()+60000).toISOString()});return {text:"{\"ok\":true}",sessionId:"codex-session",requestId:"sol-request",responseId:"sol-response",accountId:"codex-a",modelUsed:"gpt-6-sol",usage:{available:false}};}};
  const done=await runEditorialCompletion({context:ctx,taskName:"p07-base-allocation",input,transports});assert.equal(done.routeEvidence.selectedModel,"gpt-6-sol");assert.equal(done.substituteModel,"gpt-6-sol");assert.equal(done.routeEvidence.accountId,"codex-a");assert.equal(done.routeEvidence.attempts.length,2);assert.equal(validateEditorialReceipt(done,{taskName:"p07-base-allocation",policy:ctx.policy.editorialModelOptions}).ok,true);
  const reused=await runEditorialCompletion({context:ctx,taskName:"p07-base-allocation",input,transports});assert.equal(reused.routeEvidence.executionHash,done.routeEvidence.executionHash);assert.equal(calls,2,"completed work reuses the accepted execution without probing a model again");
  const otherRun=context(f,"run-v1-"+"f".repeat(64)),crossRun=await runEditorialCompletion({context:otherRun,taskName:"p07-base-allocation",input,transports:{...transports,accounts:[{id:"codex-b",home:"fixture-b"}],codex:async()=>{throw new Error("account switch must reuse the completed answer");}}});assert.equal(calls,2,"identical semantic prompt reuses across runs without transport");assert.deepEqual(crossRun.reusedFrom,{runId:ctx.runId,requestId:done.requestId,identitySha256:crossRun.reusedFrom.identitySha256,recordSha256:crossRun.reusedFrom.recordSha256});assert.equal(crossRun.routeEvidence.accountId,"codex-a","original account remains provenance");assert.equal(crossRun.routeEvidence.executionHash,done.routeEvidence.executionHash,"original route evidence remains intact");assert.equal(crossRun.routeEvidence.attempts.length,2,"original attempt proof remains intact");assert.equal(crossRun.runId,otherRun.runId);
  const changed=await runEditorialCompletion({context:ctx,taskName:"p07-base-allocation",input:{...input,userText:"{\"fixture\":false}"},transports});assert.equal(calls,3,"changed semantic prompt makes one eligible call after the recorded Astra cooldown");
  let reopenedCalls=0,admissionCalls=0;ctx.services.agentSpaceAdmission=async()=>{admissionCalls++;return {authorized:true,balanceAvailable:true,incrementalCostUsd:0,evidenceHash:"sha256:"+"e".repeat(64),expiresAt:new Date(Date.now()+60000).toISOString()};};const reopened=await runEditorialCompletion({context:ctx,taskName:"p07-base-allocation",input:{...input,userText:"{\"new-unit\":true}"},transports:{accounts:[{id:"codex-a",home:"fixture-a"}],codex:async req=>{reopenedCalls++;return {text:"{\"ok\":true}",sessionId:"codex-session",requestId:"fresh-sol",accountId:"codex-a",modelUsed:req.model,usage:{available:false}};},agentSpace:async()=>{throw new Error("disabled Agent.Space must not run");}}});assert.equal(reopened.routeEvidence.selectedModel,"gpt-6-sol");assert.equal(reopenedCalls,1,"model cooldown survives a process-like reopen");assert.equal(admissionCalls,0,"balance evidence and API keys cannot enable the disabled Agent.Space route");
  const damaged=structuredClone(done);damaged.routeEvidence.accountId="codex-b";assert.equal(validateEditorialReceipt(damaged,{taskName:"p07-base-allocation",policy:ctx.policy.editorialModelOptions}).ok,false);
  const wrongContext={...ctx,policy:{editorialModelOptions:{...ctx.policy.editorialModelOptions,policyHash:"sha256:"+"0".repeat(64)}}};assert.throws(()=>resolveEditorialOptions({routing:f.routing,taskName:"p07-base-allocation",context:wrongContext}),/frozen/);
  const notCapacity={...transports,codex:async()=>{calls++;throw Object.assign(new Error("authentication denied"),{code:"AUTH_UNAVAILABLE"});}};await assert.rejects(runEditorialCompletion({context:{...ctx,runId:"run-v1-"+"c".repeat(64)},taskName:"p07-base-allocation",input:{...input,userText:"{\"auth-probe\":true}"},transports:notCapacity}),e=>e.code==="AUTH_UNAVAILABLE");
 }finally{if(previousHost===undefined)delete process.env.P_EDITORIAL_HOST;else process.env.P_EDITORIAL_HOST=previousHost;f.close();}
});

test("both runLlmTask and P route clients enter the same frozen dispatcher",async()=>{
 const f=fixture(),previousHost=process.env.P_EDITORIAL_HOST;process.env.P_EDITORIAL_HOST="claude";
 try{f.routing.editorialModelOptions.models=["gpt-6-astra"];fs.writeFileSync(path.join(f.root,"build/config/llm_routing.json"),JSON.stringify(f.routing));const ctx=context(f,"run-v1-"+"d".repeat(64));let calls=0;ctx.services.editorialTransports={accounts:[{id:"codex-b",home:"fixture-b"}],codex:async req=>{calls++;return {text:"{\"ok\":true}",sessionId:"host-session",requestId:`request-${calls}`,responseId:"response",accountId:"codex-b",modelUsed:req.model,usage:{available:false}};}};
  const raw=await runLlmTask(f.root,"p07-base-allocation",{...input,pEditorialContext:ctx});assert.equal(raw.routeEvidence.provider,"codex-subscription");
  const clients=createPRouteClients({context:ctx});const result=await clients.opusClient.complete({task:"p07-base-allocation",systemText:input.systemText,userText:`${input.userText} `,jsonMode:true,requestedOutputTokens:120});assert.equal(result.model,"gpt-6-astra");assert.equal(result.routeEvidence.accountId,"codex-b");assert.equal(calls,2);
 }finally{if(previousHost===undefined)delete process.env.P_EDITORIAL_HOST;else process.env.P_EDITORIAL_HOST=previousHost;f.close();}
});

// 2026-10-17 EP001 rehearsal: production Opus runs through the Claude desktop bridge (transport claude-desktop-session, W531), but every
// editorial schema that accepts Claude routes listed only claude-code-cli, so P07 overlays, P08, P09 and their reviews rejected live receipts.
test("every schema that accepts a Claude editorial route accepts the desktop-bridge transport",()=>{
  const dir=new URL("../schemas/",import.meta.url),missing=[];
  for(const name of fs.readdirSync(dir)){const schema=JSON.parse(fs.readFileSync(new URL(name,dir),"utf8"));const walk=(node,where)=>{if(!node||typeof node!=="object")return;for(const [key,value] of Object.entries(node)){if(key==="transport"&&Array.isArray(value?.enum)&&value.enum.includes("claude-code-cli")&&!value.enum.includes("claude-desktop-session"))missing.push(`${name}${where}`);walk(value,`${where}.${key}`);}};walk(schema,"");}
  assert.deepEqual(missing,[]);
});
