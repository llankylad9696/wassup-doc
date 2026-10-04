import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {P_LUNA_TASKS,validateProductionLunaPolicy,lunaPolicyHash,runLunaCompletion} from "./lib/p_luna_routes.mjs";
import {createLunaTransportFixture} from "./fixtures/p_luna_transport_fixture.mjs";

const episode=FIXTURE_RANGE_LABEL.split("-")[0];
function routing(){const tasks={"p01-context-extract":{provider:"codex-subscription",model:"gpt-6-luna",maxTokens:16000,reasoningEffort:"medium",mayAccept:false},"p05-relevance":{provider:"codex-subscription",model:"gpt-6-luna",maxTokens:1500,reasoningEffort:"medium",mayAccept:false},"p07-independent-review":{provider:"codex-subscription",model:"gpt-6-luna",maxTokens:8000,reasoningEffort:"high",mayAccept:false},"p09-independent-review":{provider:"codex-subscription",model:"gpt-6-luna",maxTokens:8000,reasoningEffort:"high",mayAccept:false},"p12-independent-review":{provider:"codex-subscription",model:"gpt-6-luna",maxTokens:6000,reasoningEffort:"high",mayAccept:false}};return {tasks,productionLunaTransport:{id:"p-luna-subscription-v1",tasks:Object.keys(P_LUNA_TASKS),transport:"operator-host",accounts:["codex-a","codex-b"],timeoutMs:900000,agentSpaceEnabled:false,onExhausted:"PAUSE_CHECKPOINT"}};}
function bindRouting(root,config){const file=path.join(root,"build","config","llm_routing.json");fs.mkdirSync(path.dirname(file),{recursive:true});const bytes=`${JSON.stringify(config)}\n`;fs.writeFileSync(file,bytes);return {inputHashes:{"build/config/llm_routing.json":`sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`}};}
test("W368 policy is exact and rejects route substitutions",()=>{const config=routing();assert.equal(validateProductionLunaPolicy(config).ok,true);config.tasks["p07-independent-review"].model="gpt-6-astra";assert.equal(validateProductionLunaPolicy(config).ok,false);});
test("five task budgets dispatch through an injected native reservation with bound receipts",async()=>{
 let sends=0;for(const [taskName,rule] of Object.entries(P_LUNA_TASKS)){const fixture=createLunaTransportFixture({taskName,base:process.cwd()}),context=fixture.context;try{const result=await runLunaCompletion({context,taskName,routing:fixture.config,transport:async request=>{sends++;assert.equal(request.maxOutputTokens,request.outputBudget.providerOutputTokens);return {text:"{\"ok\":true}",provider:"codex-subscription",transport:"codex-exec",accountId:"codex-a",modelUsed:"gpt-6-luna",returnedModel:"gpt-6-luna",sessionId:`session-${taskName}`,requestId:`request-${taskName}`,responseId:`response-${taskName}`,usage:{available:false}};},input:{systemText:"stable",userText:"payload",logicalUnitId:`unit-${taskName}`}});assert.equal(result.routeEvidence.taskName,taskName);assert.equal(result.routeEvidence.outputBudget.requestedOutputTokens,fixture.taskSpec(taskName).maxTokens);}finally{fixture.cleanup();}}
 assert.equal(sends,5);
});
test("missing native reservation capability rejects before transport",async()=>{
 const fixture=createLunaTransportFixture({base:process.cwd()});let sends=0;
 try{fixture.context.services.codexOutputCapability=undefined;const result=await runLunaCompletion({context:fixture.context,taskName:"p01-context-extract",routing:fixture.config,transport:async()=>{sends++;},input:{systemText:"x",userText:"y"}});assert.equal(result.errorClass,"output-budget-rejected");assert.equal(sends,0);}finally{fixture.cleanup();}
});
