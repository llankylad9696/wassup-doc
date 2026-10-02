#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createReviewPacket, discoverOpenCodeGo, isLocalOnlyModel, modelClass, normalizeModelMetadata, refreshModelCatalog, runModelTask, selectWorkers } from "./lib/model_worker_pool.mjs";
import { executeOpenCodeWorker as rawExecuteOpenCodeWorker } from "./lib/opencode_worker_executor.mjs";
import { runWorkerDag } from "./lib/worker_scheduler.mjs";
import { recordCall, recordCooldown, checkAvailability, reserveIfAvailable, releaseReservation, quotaBucketId, bindLegacyKeyBuckets } from "./lib/llm_rate_tracker.mjs";
import { configuredGeminiKeyCount, mediaReviewConcurrency } from "./lib/llm_limits.mjs";
import { conservativeGeminiInputTokens, mediaReviewModelOrder } from "./lib/llm_client.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"worker-orchestration-")); fs.mkdirSync(path.join(root,"build/config"),{recursive:true}); fs.mkdirSync(path.join(root,"build/runtime/review_packets"),{recursive:true}); fs.copyFileSync(path.join(process.cwd(),"build/config/worker_orchestration.json"),path.join(root,"build/config/worker_orchestration.json"));
const engineImplementationPath=path.join(process.cwd(),"build/tools/lib/model_worker_pool.mjs"); if(!fs.existsSync(engineImplementationPath)||!fs.statSync(engineImplementationPath).isFile()) throw new Error("worker fixture requires the current model_worker_pool.mjs from the worktree root"); fs.mkdirSync(path.join(root,"build/tools/lib"),{recursive:true}); fs.copyFileSync(engineImplementationPath,path.join(root,"build/tools/lib/model_worker_pool.mjs"));
// Successful offline fixtures carry an explicit model hard capacity.  The production adapter
// rejects a missing capacity before dispatch; this wrapper keeps the existing fixture matrix
// focused on transport/orchestration while the raw probe below pins the fail-closed boundary.
const executeOpenCodeWorker = (options = {}) => rawExecuteOpenCodeWorker({...options, metadata: {maxOutputTokens: 22000, ...(options.metadata || {})}});
const workerPolicy=JSON.parse(fs.readFileSync(path.join(root,"build/config/worker_orchestration.json")));
assert.deepEqual(workerPolicy.routing.humanEscalation,{automatic:false,models:["gpt-5.6-sol"],requireUserPause:true,monitoringForbidden:true,reasonRequired:true},"Sol must be an explicit user-paused escalation, never an automatic worker or monitor");
assert.equal(workerPolicy.director.adapter,"codex-subscription","the primary worker must use the Codex subscription");
assert.equal(workerPolicy.director.model,"gpt-6-luna","the primary worker must use the current Codex Luna model");
assert.deepEqual(workerPolicy.director.fallback,{adapter:"agent-space",model:"gpt-6-luna",condition:"codex-quota-exhausted"},"Agent.Space must be the quota-gated Luna fallback");
assert.equal(workerPolicy.director.canonicalWriter,true,"Codex Luna must be the canonical engineering writer");
assert.equal(workerPolicy.director.readOnly,false,"Codex Luna must be allowed to integrate ordinary repairs through the guarded writer boundary");
assert.equal(workerPolicy.director.directRepairDefault,true,"ordinary engineering repairs should default to the authorized Codex executor");
assert.equal(workerPolicy.director.freeModelDiscovery.allowPaidCatalogModels,false,"dynamic engineering discovery must not spend paid catalog credits by default");
assert(workerPolicy.director.delegatesTo.includes("dynamic-opencode-catalog-workers"),"optional specialists must be discovered dynamically");
assert(workerPolicy.director.delegatesTo.includes("gpt-6-luna-specialist"),"Codex Luna remains the primary bounded specialist boundary");
assert.deepEqual(workerPolicy.routing.deprecatedModelPrefixes,[["deep","seek-"].join(""),["q","wen"].join("")],"deprecated catalog model families must be excluded before selection");
assert(workerPolicy.routing.excludedModels.includes("opencode-go/muse-spark-1.2-contributor"),"private contributor model must be excluded");
assert(workerPolicy.routing.excludedModels.includes("opencode-go/ox-alpha-free"),"deprecated Ox must be excluded from optional OpenCode selection");
assert.equal(configuredGeminiKeyCount({GEMINI_API_KEY:"a",GEMINI_API_KEY_2:"b",GEMINI_API_KEY_3:"PENDING",OTHER:"c"}),2,"media lane sizing must ignore missing/PENDING credentials");
assert.equal(configuredGeminiKeyCount({GEMINI_API_KEY:"a",GEMINI_API_KEY_2:"b",GEMINI_API_KEY_2_QUOTA_GROUP:"project-a",GEMINI_QUOTA_GROUP:"project-a"}),1,"explicitly shared quota groups must not multiply media lanes");
assert.equal(mediaReviewConcurrency({keyCount:1}),12,"small credential pools retain a safe media lane floor");
assert.equal(mediaReviewConcurrency({keyCount:19}),76,"media lanes must provide four workers for each independent Gemini key");
assert.equal(mediaReviewConcurrency({keyCount:100}),76,"media lanes must cap at four workers per configured independent-key slot");
assert.deepEqual(mediaReviewModelOrder(["gemma-4-31b-it","gemini-3.5-flash-lite","gemini-3.1-flash-lite"],["gemma-4-31b-it"],{callHasAudio:false}),["gemma-4-31b-it","gemini-3.5-flash-lite","gemini-3.1-flash-lite"],"image-only media review must prefer the qualified free Gemma lane before Flash");
assert.deepEqual(mediaReviewModelOrder(["gemma-4-31b-it","gemini-3.5-flash-lite"],["gemma-4-31b-it"],{callHasAudio:true}),["gemini-3.5-flash-lite"],"audio-bearing review must exclude Gemma");
assert.deepEqual(mediaReviewModelOrder(["gemini-3.8-flash","gemma-4-31b-it","gemini-3.5-flash-lite"],["gemma-4-31b-it"],{callHasAudio:false}),["gemma-4-31b-it","gemini-3.5-flash-lite"],"bulk image review must exclude scarce 3.x Flash models");
assert(conservativeGeminiInputTokens("short prompt",[{mimeType:"image/jpeg",base64:Buffer.from("image").toString("base64")}])>1_500,"multimodal fallback accounting must include text and media");
const catalog=await refreshModelCatalog({root,discover:()=>({ok:true,models:["opencode-go/mimo-v2.5","opencode-go/mimo-v2.7","opencode-go/gpt-6-luna"]})}); assert.deepEqual(catalog.models,["opencode-go/mimo-v2.5","opencode-go/mimo-v2.7","opencode-go/gpt-6-luna"]);

// Direct OpenCode Go discovery must use the existing API key and intersect live availability with
// models.dev metadata. These are deterministic mocks: the engineering test never calls the network.
fs.writeFileSync(path.join(root,".env"),"OPENCODE_API_KEY=test-go-key\n");
const discoveryCalls=[];
const discovered=await discoverOpenCodeGo({root,requestJsonImpl:async(url,options)=>{discoveryCalls.push({url,options});if(url.endsWith("/models"))return{object:"list",data:[{id:"mimo-v2.5"},{id:"anthropic-fixture"},{id:"ox-alpha-free"},{id:"future-unknown"}]};return{"opencode-go":{models:{"mimo-v2.5":{cost:{input:.14,output:.28,cache_read:.0028},limit:{context:1000000,output:131072},modalities:{input:["text"],output:["text"]},provider:{npm:"@ai-sdk/openai-compatible"}},"anthropic-fixture":{cost:{input:2.5,output:7.5,cache_read:.5},limit:{context:1000000,output:131072},modalities:{input:["text"],output:["text"]},provider:{npm:"@ai-sdk/anthropic"}},"ox-alpha-free":{cost:{input:0,output:0,cache_read:0},limit:{context:1000000,output:131072},capabilities:["text","reasoning","structured-output"],modalities:{input:["text"],output:["text"]}}}}};}});
assert.equal(discovered.ok,true); assert.equal(discovered.metadataComplete,false); assert.deepEqual(discovered.metadataMissingModelIds,["opencode-go/future-unknown"]);
assert.equal(discovered.models.find(x=>x.id==="opencode-go/mimo-v2.5").apiStyle,"chat-completions");
assert.equal(discovered.models.find(x=>x.id==="opencode-go/mimo-v2.5").inputCost,.14);
assert.equal(discovered.models.find(x=>x.id==="opencode-go/anthropic-fixture").apiStyle,"messages");
assert.equal(discovered.models.find(x=>x.id==="opencode-go/ox-alpha-free").apiStyle,"chat-completions","Ox Alpha Free uses the validated direct Go chat-completions route");
assert.equal(modelClass("opencode-go/ox-alpha-free",JSON.parse(fs.readFileSync(path.join(root,"build/config/worker_orchestration.json"))),discovered.models.find(x=>x.id==="opencode-go/ox-alpha-free")),"bulk-cheap","Ox Alpha Free is eligible as a zero-cost cheap director when the live catalog advertises it");
assert.equal(normalizeModelMetadata({id:"opencode-go/ox-alpha-free",inputCost:0,outputCost:0,apiStyle:null}).apiStyle,"chat-completions","stale catalog rows must recover the known Ox transport style without hand-editing runtime state");
assert.equal(normalizeModelMetadata({id:"opencode-go/included-model",inputCost:1,outputCost:1,billingClass:"included",includedSubscription:true,apiStyle:"chat-completions"}).includedSubscription,true,"included-subscription metadata must survive normalization");
assert.equal(discoveryCalls[0].options.headers.authorization,"Bearer test-go-key");
assert(!JSON.stringify(discovered).includes("test-go-key"));
assert.equal(modelClass("opencode-go/gpt-6-luna",JSON.parse(fs.readFileSync(path.join(root,"build/config/worker_orchestration.json"))),{id:"opencode-go/gpt-6-luna",inputCost:.1,outputCost:.6,costUnit:"usd-per-million-tokens",apiStyle:null}),"unclassified","Luna must remain local-subscription-only and never be routed through OpenCode Go");
assert.equal(isLocalOnlyModel("opencode-go/gpt-6-luna"),true,"Luna local-only policy must be explicit at the model identity boundary");
assert.equal(isLocalOnlyModel("opencode-go/mimo-v2.5"),false,"external MiMo must remain eligible for OpenCode Go");
const retiredModelIds=["deep"+"seek-v4-flash","q"+"wen3.7-max"];
for(const retiredModel of retiredModelIds){const id=`opencode-go/${retiredModel}`;assert.equal(modelClass(id,workerPolicy,{id,apiStyle:"chat-completions",inputCost:0,outputCost:0}),"unclassified","deprecated model families cannot enter catalog selection");await assert.rejects(()=>rawExecuteOpenCodeWorker({root,model:id,metadata:{apiStyle:"chat-completions"},prompt:"must not dispatch",requestJsonImpl:async()=>{throw new Error("network must not be called");}}),error=>error.code==="provider-deprecated","deprecated model families must be refused before dispatch");}
await assert.rejects(()=>executeOpenCodeWorker({root,model:"opencode-go/gpt-6-luna",metadata:{apiStyle:"chat-completions"},prompt:"must not dispatch",requestJsonImpl:async()=>{throw new Error("network must not be called");}}),error=>error.code==="local-subscription-only");
await assert.rejects(()=>rawExecuteOpenCodeWorker({root,model:"opencode-go/mimo-v2.5",metadata:{apiStyle:"chat-completions"},prompt:"capacity required",requestJsonImpl:async()=>{throw new Error("network must not be called");}}),error=>error.code === "output-budget-rejected" && error.quarantined === true,"missing provider capacity must fail closed before dispatch");

let transportCall=null;
let transport=await executeOpenCodeWorker({root,model:"opencode-go/mimo-v2.5",metadata:{apiStyle:"chat-completions"},prompt:"return JSON",requestJsonImpl:async(url,options)=>{transportCall={url,options};return{choices:[{message:{content:'{"findings":[],"recommendation":"ok"}'},finish_reason:"stop"}]};}});
assert.equal(transport.value,'{"findings":[],"recommendation":"ok"}'); assert(transportCall.url.endsWith("/chat/completions")); assert.equal(JSON.parse(transportCall.options.body).model,"mimo-v2.5"); assert.equal(transportCall.options.headers.authorization,"Bearer test-go-key");
const proposalResponseFormat={type:"json_schema",json_schema:{name:"bounded_repair",strict:true,schema:{type:"object",additionalProperties:false,required:["rationale","edits"],properties:{rationale:{type:"string"},edits:{type:"array"}}}}};
await executeOpenCodeWorker({root,model:"opencode-go/mimo-v2.5",metadata:{apiStyle:"chat-completions"},prompt:"return a bounded repair",responseFormat:proposalResponseFormat,requestJsonImpl:async(url,options)=>{transportCall={url,options};return{choices:[{message:{content:'{"rationale":"ok","edits":[]}'},finish_reason:"stop"}]};}});
assert.deepEqual(JSON.parse(transportCall.options.body).response_format,proposalResponseFormat,"validated chat-completions workers must receive the declared native structured-output contract");
let malformedCalls=0;
await assert.rejects(
  () => executeOpenCodeWorker({root,model:"opencode-go/mimo-v2.5",metadata:{apiStyle:"chat-completions"},prompt:"malformed",requestJsonImpl:async()=>{malformedCalls++;return{choices:[{message:{content:'{"ok":true}'}}]};}}),
  error => error.code === "missing-termination" && error.quarantined === true && error.completionStatus === "non-authoritative",
  "missing terminal metadata must propagate a typed quarantined failure",
);
assert.equal(malformedCalls,1,"terminal completion failure must not trigger an automatic retry");
transport=await executeOpenCodeWorker({root,model:"opencode-go/anthropic-fixture",metadata:{apiStyle:"messages"},prompt:"return JSON",requestJsonImpl:async(url,options)=>{transportCall={url,options};return{content:[{type:"text",text:'{"findings":[],"recommendation":"ok"}'}],stop_reason:"end_turn"};}});
assert(transportCall.url.endsWith("/messages")); assert.equal(JSON.parse(transportCall.options.body).model,"anthropic-fixture"); assert.equal(transportCall.options.headers["x-api-key"],"test-go-key"); assert.equal(transportCall.options.headers["anthropic-version"],"2023-06-01");
transport=await executeOpenCodeWorker({root,model:"opencode-go/mimo-v2.5",metadata:{apiStyle:"chat-completions"},prompt:"describe this image",media:[{mimeType:"image/png",base64:"iVBORw0KGgo="}],requestJsonImpl:async(url,options)=>{transportCall={url,options};return{choices:[{message:{content:"pixel"},finish_reason:"stop"}]};}});
const imageBody=JSON.parse(transportCall.options.body); assert.equal(imageBody.messages[0].content[0].type,"text"); assert.equal(imageBody.messages[0].content[1].type,"image_url"); assert(imageBody.messages[0].content[1].image_url.url.startsWith("data:image/png;base64,"));
await assert.rejects(()=>executeOpenCodeWorker({root,model:"opencode-go/anthropic-fixture",metadata:{apiStyle:"messages"},prompt:"image",media:[{mimeType:"image/png",base64:"iVBORw0KGgo="}],requestJsonImpl:async()=>({})}),/chat-completions model/);
const rateError=new Error("429 quota"); rateError.status=429; rateError.retryAfterMs=7000; await assert.rejects(()=>executeOpenCodeWorker({root,model:"opencode-go/mimo-v2.5",metadata:{apiStyle:"chat-completions"},prompt:"x",requestJsonImpl:async()=>{throw rateError;}}),error=>error.status===429&&error.headers["retry-after"]==="7"&&!error.message.includes("test-go-key"));
const task=(id,extra={})=>({taskId:id,role:"review",risk:"low",modality:"text",inputs:[],inputHashes:{source:id},dependencies:[],requiredCapabilities:["text"],allowedModelClasses:["bulk-cheap"],preferredFamilies:["mimo","mimo"],outputSchema:{type:"object"},promptVersion:"v1",...extra});
let calls=0; let r=await runModelTask({root,task:task("det"),deterministic:()=>({pass:true}),callModel:()=>{calls++;return {}}}); assert.equal(r.modelCalls,0); assert.equal(calls,0,"deterministic task must use zero models");
r=await runModelTask({root,task:task("cheap"),callModel:({model})=>{calls++;return {model}}}); assert.equal(r.selected[0].model,"opencode-go/mimo-v2.5"); assert.equal(calls,1);
fs.writeFileSync(path.join(root,"build/runtime/opencode_go_models.json"),JSON.stringify({authoritative:true,models:["opencode-go/mimo-v2.5","opencode-go/mimo-v2.7","opencode-go/ox-alpha-free"],modelMetadata:[{id:"opencode-go/mimo-v2.5",inputCost:.14,outputCost:.28,costUnit:"usd-per-million-tokens",apiStyle:"chat-completions",capabilities:["text","image"]},{id:"opencode-go/mimo-v2.7",inputCost:.14,outputCost:.28,costUnit:"usd-per-million-tokens",apiStyle:"chat-completions",capabilities:["text"]},{id:"opencode-go/ox-alpha-free",inputCost:0,outputCost:0,costUnit:"usd-per-million-tokens",apiStyle:"chat-completions",capabilities:["text","reasoning","structured-output"]}]}));
const directorTask=task("director",{preferredModels:["opencode-go/ox-alpha-free"],preferredFamilies:["mimo","mimo"]}); assert.notEqual(selectWorkers({root,task:directorTask}).selected[0]?.model,"opencode-go/ox-alpha-free","deprecated Ox director preference must be rejected by the active catalog policy");
fs.writeFileSync(path.join(root,"build/runtime/opencode_go_qualification.json"),JSON.stringify({schemaVersion:1,models:{"opencode-go/ox-alpha-free":{status:"qualified",schema:"worker-json-v1"},"opencode-go/mimo-v2.5":{status:"qualified",schema:"worker-json-v1"},"opencode-go/mimo-v2.7":{status:"qualified",schema:"worker-json-v1"}}}));
const engineeringTask=task("engineering-director",{engineering:true,dynamicPool:true,preferZeroCost:true,allowPaidCatalogModels:true,preferredFamilies:["mimo","mimo"]}); assert.equal(selectWorkers({root,task:engineeringTask}).selected[0].model,"opencode-go/mimo-v2.5","engineering pool must use the qualified external fallback once deprecated Ox is excluded");
const paidEngineeringCatalog={authoritative:true,models:["opencode-go/ox-alpha-free"],modelMetadata:[{id:"opencode-go/ox-alpha-free",inputCost:0,outputCost:0,costUnit:"usd-per-million-tokens",apiStyle:"chat-completions",capabilities:["text"]}]}; fs.writeFileSync(path.join(root,"build/runtime/opencode_go_models.json"),JSON.stringify(paidEngineeringCatalog)); assert.equal(selectWorkers({root,task:engineeringTask}).selected.length,0,"an Ox-only engineering catalog must fail closed");
const privateCatalog={authoritative:true,models:["opencode-go/muse-spark-1.2-contributor","opencode-go/ox-alpha-free","opencode-go/mimo-v2.5"],modelMetadata:[{id:"opencode-go/muse-spark-1.2-contributor",inputCost:0,outputCost:0,costUnit:"usd-per-million-tokens",apiStyle:"chat-completions",capabilities:["text"]},{id:"opencode-go/ox-alpha-free",inputCost:0,outputCost:0,costUnit:"usd-per-million-tokens",apiStyle:"chat-completions",capabilities:["text"]},{id:"opencode-go/mimo-v2.5",inputCost:.14,outputCost:.28,costUnit:"usd-per-million-tokens",apiStyle:"chat-completions",capabilities:["text"]}]}; fs.writeFileSync(path.join(root,"build/runtime/opencode_go_models.json"),JSON.stringify(privateCatalog)); assert.equal(selectWorkers({root,task:engineeringTask}).selected[0].model,"opencode-go/mimo-v2.5","private contributor and deprecated Ox must remain excluded even when catalog metadata says free");
const invalidSchemaTask=task("invalid-schema",{engineering:true,dynamicPool:true,allowPaidCatalogModels:true,outputSchema:{type:"object",required:["required"]}}); for(let i=0;i<3;i++){const invalid=await runModelTask({root,task:invalidSchemaTask,force:true,callModel:()=>({wrong:true})}); assert.match(invalid.status,/provider-contract/,"transport success with invalid output must remain a typed contract failure");} const unhealthy=selectWorkers({root,task:invalidSchemaTask}); assert.equal(unhealthy.selected.length,0,"repeated invalid output must circuit only that worker lane"); fs.rmSync(path.join(root,"build/runtime/worker_pool_state.json"),{force:true});
fs.writeFileSync(path.join(root,"build/runtime/opencode_go_models.json"),JSON.stringify({...privateCatalog,stale:true})); assert.equal(selectWorkers({root,task:engineeringTask}).selected.length,0,"stale engineering catalogs must fail closed"); fs.writeFileSync(path.join(root,"build/runtime/opencode_go_models.json"),JSON.stringify(privateCatalog));
const freeDirectorTask=task("free-director",{freeOnly:true,preferredFamilies:["mimo","mimo"]}); assert.equal(selectWorkers({root,task:freeDirectorTask}).selected.length,0,"free-only routing must fail closed when only deprecated Ox and paid entries remain");
const paidOnlyCatalog={authoritative:true,models:["opencode-go/mimo-v2.5"],modelMetadata:[{id:"opencode-go/mimo-v2.5",inputCost:.14,outputCost:.28,costUnit:"usd-per-million-tokens",apiStyle:"chat-completions",capabilities:["text","image"]}]}; fs.writeFileSync(path.join(root,"build/runtime/opencode_go_models.json"),JSON.stringify(paidOnlyCatalog)); assert.equal(selectWorkers({root,task:freeDirectorTask}).selected.length,0,"free-only director routing must fail closed when only paid catalog entries remain");
fs.writeFileSync(path.join(root,"build/runtime/opencode_go_models.json"),JSON.stringify({authoritative:true,models:["opencode-go/mimo-v2.5","opencode-go/mimo-v2.7","opencode-go/ox-alpha-free"],modelMetadata:[{id:"opencode-go/mimo-v2.5",inputCost:.14,outputCost:.28,costUnit:"usd-per-million-tokens",apiStyle:"chat-completions",capabilities:["text","image"]},{id:"opencode-go/mimo-v2.7",inputCost:.14,outputCost:.28,costUnit:"usd-per-million-tokens",apiStyle:"chat-completions",capabilities:["text"]},{id:"opencode-go/ox-alpha-free",inputCost:0,outputCost:0,costUnit:"usd-per-million-tokens",apiStyle:"chat-completions",capabilities:["text","reasoning","structured-output"]}]}));
const imageTask=task("image-capability",{requiredCapabilities:["text","image"],preferredFamilies:["mimo","mimo"]}); assert.equal(selectWorkers({root,task:imageTask}).selected[0].model,"opencode-go/mimo-v2.5","image triage must select a validated image-capable external model, never text-only deprecated model");
fs.writeFileSync(path.join(root,"build/runtime/opencode_go_models.json"),JSON.stringify({authoritative:true,models:["opencode-go/mimo-v2.5"]})); assert.equal(selectWorkers({root,task:task("fallback")}).selected[0].model,"opencode-go/mimo-v2.5");
fs.writeFileSync(path.join(root,"build/runtime/opencode_go_models.json"),JSON.stringify(catalog)); const limited=task("limited"); let limitedCalls=0; r=await runModelTask({root,task:limited,callModel:()=>{limitedCalls++;throw new Error("429 rate limit")}}); assert.equal(r.ok,false); assert(fs.existsSync(path.join(root,"build/runtime/provider_rate_limit_state.json"))); r=await runModelTask({root,task:limited,callModel:()=>{limitedCalls++;return {}}}); assert.equal(limitedCalls,1,"account-subscription exhaustion blocks sibling Go models");
fs.rmSync(path.join(root,"build/runtime/worker_pool_state.json"),{force:true});
fs.rmSync(path.join(root,"build/runtime/provider_rate_limit_state.json"),{force:true});
const cached=task("cached"); r=await runModelTask({root,task:cached,callModel:()=>{calls++;return {same:true}}}); const before=calls; r=await runModelTask({root,task:cached,callModel:()=>{calls++;return {same:false}}}); assert.equal(calls,before); r=await runModelTask({root,task:{...cached,inputHashes:{source:"changed"}},callModel:()=>{calls++;return {changed:true}}}); assert.equal(calls,before+1,"changed bound input must invalidate cache");
const high=task("high",{risk:"high",allowedModelClasses:["bulk-cheap"]}); r=await runModelTask({root,task:high,callModel:()=>({answer:1})}); assert.equal(r.selected.length,2); assert.equal(r.agreement,true); const disagree=task("disagree",{risk:"high",allowedModelClasses:["bulk-cheap"]}); r=await runModelTask({root,task:disagree,callModel:({model})=>({answer:model.includes("mimo")?1:2})}); assert.equal(r.selected.length,2,"disagreement remains bounded to two workers");
const laneFallback=task("lane-fallback",{risk:"high",allowedModelClasses:["bulk-cheap"],outputSchema:{type:"object",required:["answer"]}}); let laneCalls=0; r=await runModelTask({root,task:laneFallback,callModel:()=>{laneCalls++;return laneCalls===1?{wrong:true}:{answer:1};}}); assert.equal(laneCalls,2,"one invalid lane must not prevent the other selected lane from running"); assert.equal(r.ok,false); assert.equal(r.status,"worker-quorum-unmet","a partial high-risk result must not be promoted without its independent quorum");
const failed=task("failed"); let failedCalls=0; await runModelTask({root,task:failed,callModel:()=>{failedCalls++;throw new Error("permanent failure")}}); await runModelTask({root,task:failed,callModel:()=>{failedCalls++;return {}}}); assert.equal(failedCalls,1,"unchanged failed request must not be blindly retried");
fs.writeFileSync(path.join(root,"source.txt"),"review only"); const packet=createReviewPacket({root,task:task("packet"),sourceFiles:["source.txt"]}); assert(fs.existsSync(packet.taskFile)); assert(!fs.existsSync(path.join(packet.dir,"source.txt")),"cheap reviewer must not receive live-repo path"); assert(fs.existsSync(path.join(packet.dir,"source","source.txt")));
const missingPacketRoot=path.join(root,"production","jobs","missing-parent","review-packets"),nestedPacket=createReviewPacket({root,task:task("nested-packet"),packetRoot:missingPacketRoot}); assert(fs.existsSync(nestedPacket.taskFile),"review packet creates a missing job-local parent directory");
let active=0,maxActive=0,order=[]; const dag=await runWorkerDag({policy:JSON.parse(fs.readFileSync(path.join(root,"build/config/worker_orchestration.json"))),resourceClass:"cheap-llm-text",tasks:[{taskId:"a",dependencies:[]},{taskId:"b",dependencies:[]},{taskId:"c",dependencies:["a","b"]}],runTask:async t=>{active++;maxActive=Math.max(maxActive,active);await new Promise(x=>setTimeout(x,5));order.push(t.taskId);active--;return t.taskId},reduce:entries=>{assert.deepEqual(entries.map(x=>x[0]),["a","b","c"]);assert(order.indexOf("c")>order.indexOf("a")&&order.indexOf("c")>order.indexOf("b"));}}); assert(dag.reducerCalled); assert(maxActive<=2); assert(maxActive>=2,"independent DAG tasks should overlap");

// Gemini quotas are project/model-wide, not multiplied by API-key rotation. Four calls spread
// across four keys must consume the single model RPM/RPD bucket, and reservations must enforce the
// same aggregate ceiling before any network request is launched.
const quotaRoot=fs.mkdtempSync(path.join(os.tmpdir(),"llm-quota-")); fs.mkdirSync(path.join(quotaRoot,"build/analytics"),{recursive:true});
const quotaLimits={rpm:4,rpd:4,tpm:1000};
for(let i=0;i<4;i++) await recordCall(quotaRoot,"gemini-test",i,100);
assert.equal(checkAvailability(quotaRoot,"gemini-test",0,quotaLimits,4).available,false,"rotating keys must not multiply project RPM/RPD");
const reservationRoot=fs.mkdtempSync(path.join(os.tmpdir(),"llm-reservation-")); fs.mkdirSync(path.join(reservationRoot,"build/analytics"),{recursive:true});
const handles=[]; for(let i=0;i<4;i++){const h=reserveIfAvailable(reservationRoot,"gemini-test",i,quotaLimits,100); assert(h,"aggregate reservation should admit four calls"); handles.push(h);}
assert.equal(reserveIfAvailable(reservationRoot,"gemini-test",4,quotaLimits,100),false,"fifth in-flight call must be rejected project-wide");
handles.forEach(releaseReservation);
// Hashed project buckets also reserve launch time.  Two independent episodes targeting the same
// project/model cannot burst back-to-back; a sibling project remains independently eligible.
const pacedRoot=fs.mkdtempSync(path.join(os.tmpdir(),"llm-paced-")); fs.mkdirSync(path.join(pacedRoot,"build/analytics"),{recursive:true});
const pacedBucket=quotaBucketId("paced-project"), pacedLimits={rpm:4,rpd:20,tpm:1000};
const pacedA=reserveIfAvailable(pacedRoot,"gemini-paced",0,pacedLimits,100,pacedBucket,20_000);
const pacedB=reserveIfAvailable(pacedRoot,"gemini-paced",1,pacedLimits,100,pacedBucket,20_000);
assert(pacedA && pacedB,"paced bucket should admit bounded future slots");
assert(Number(pacedB.dispatchAt)-Number(pacedA.dispatchAt)>=14_000,"launches must be spaced from the project/model RPM budget");
assert.equal(checkAvailability(pacedRoot,"gemini-paced",0,pacedLimits,2,pacedBucket).available,false,"future paced launch must be visible cross-process");
const siblingBucket=quotaBucketId("paced-sibling");
assert.equal(checkAvailability(pacedRoot,"gemini-paced",0,pacedLimits,1,siblingBucket).available,true,"independent project bucket must not inherit sibling pacing");
releaseReservation(pacedA); releaseReservation(pacedB);
// Explicit hashed project buckets allow genuinely separate Gemini projects to use their own
// ceilings, while callers that omit a bucket retain the conservative legacy aggregate behavior.
const projectA=quotaBucketId("project-a"), projectB=quotaBucketId("project-b"), bucketRoot=fs.mkdtempSync(path.join(os.tmpdir(),"llm-buckets-"));
for(let i=0;i<4;i++) await recordCall(bucketRoot,"gemini-test",i,100,projectA);
assert.equal(checkAvailability(bucketRoot,"gemini-test",0,quotaLimits,4,projectA).available,false,"one project bucket respects its own RPM/RPD ceiling");
assert.equal(checkAvailability(bucketRoot,"gemini-test",0,quotaLimits,4,projectB).available,true,"an independent project bucket is not throttled by a sibling project");
recordCooldown(bucketRoot,"gemini-test",projectB,Date.now()+60_000,"rate-limited");
assert.equal(checkAvailability(bucketRoot,"gemini-test",0,quotaLimits,4,projectB).available,false,"provider Retry-After is shared across processes through the bucket ledger");
const boundRoot=fs.mkdtempSync(path.join(os.tmpdir(),"llm-bind-")); await recordCall(boundRoot,"gemini-test",0,100);
assert.equal(bindLegacyKeyBuckets(boundRoot,["gemini-test"],[projectA]),true,"legacy rows migrate to the current hashed key bucket");
assert.equal(checkAvailability(boundRoot,"gemini-test",0,{rpm:1,rpd:1,tpm:1000},1,projectA).available,false,"migrated spend remains quota-visible");
const monthLimits={rpm:10,rpd:10,tpm:1000,monthly:1}; const monthRoot=fs.mkdtempSync(path.join(os.tmpdir(),"llm-month-")); await recordCall(monthRoot,"gemini-test",0,10,projectA);
assert.equal(checkAvailability(monthRoot,"gemini-test",0,monthLimits,1,projectA).available,false,"optional monthly ceilings are enforced when supplied");
fs.rmSync(bucketRoot,{recursive:true,force:true}); fs.rmSync(boundRoot,{recursive:true,force:true}); fs.rmSync(monthRoot,{recursive:true,force:true}); fs.rmSync(pacedRoot,{recursive:true,force:true});
console.log("test_worker_orchestration: PASS (direct Go API discovery/execution, cost routing, cache, cooldown, isolated packets, bounded DAG, deterministic reducer)");
