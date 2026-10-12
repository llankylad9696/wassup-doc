import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {P_LUNA_TASKS,validateProductionLunaPolicy,lunaPolicyHash,runLunaCompletion,admitLunaOutputBudget} from "./lib/p_luna_routes.mjs";
import {validateLunaReceipt} from "./lib/p_luna_routes.mjs";
import {createLunaTransportFixture,makeLunaReceipt} from "./fixtures/p_luna_transport_fixture.mjs";
import {hashCodexValue} from "./lib/codex_admission_catalogue.mjs";
import {createBoundedRequest,validateBoundedWireResponse} from "./lib/codex_bounded_response.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";

const episode=FIXTURE_RANGE_LABEL.split("-")[0];
function routing(){const tasks={"p01-context-extract":{provider:"codex-subscription",model:"gpt-6-luna",maxTokens:16000,reasoningEffort:"medium",mayAccept:false},"p05-relevance":{provider:"codex-subscription",model:"gpt-6-luna",maxTokens:1500,reasoningEffort:"medium",mayAccept:false},"p06-relevance":{provider:"codex-subscription",model:"gpt-6-luna",maxTokens:1500,reasoningEffort:"medium",mayAccept:false},"p07-independent-review":{provider:"codex-subscription",model:"gpt-6-luna",maxTokens:8000,reasoningEffort:"high",mayAccept:false},"p08-independent-review":{provider:"codex-subscription",model:"gpt-6-luna",maxTokens:8000,reasoningEffort:"high",mayAccept:false},"p09-independent-review":{provider:"codex-subscription",model:"gpt-6-luna",maxTokens:8000,reasoningEffort:"high",mayAccept:false},"p12-independent-review":{provider:"codex-subscription",model:"gpt-6-luna",maxTokens:6000,reasoningEffort:"high",mayAccept:false}};return {tasks,productionLunaTransport:{id:"p-luna-subscription-v1",tasks:Object.keys(P_LUNA_TASKS),transport:"operator-host",accounts:["codex-a","codex-b","codex-c"],timeoutMs:900000,agentSpaceEnabled:false,onExhausted:"PAUSE_CHECKPOINT"}};}
function bindRouting(root,config){const file=path.join(root,"build","config","llm_routing.json");fs.mkdirSync(path.dirname(file),{recursive:true});const bytes=`${JSON.stringify(config)}\n`;fs.writeFileSync(file,bytes);return {inputHashes:{"build/config/llm_routing.json":`sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`}};}
test("W368 policy is exact and rejects route substitutions",()=>{const config=routing();assert.equal(validateProductionLunaPolicy(config).ok,true);config.tasks["p07-independent-review"].model="gpt-6-astra";assert.equal(validateProductionLunaPolicy(config).ok,false);});
test("bounded policy freezes the new admission class",()=>{const config=routing();config.productionLunaTransport.outputAdmissionClass="bounded-response-v1";config.productionLunaTransport.boundedContextCeilingTokens=131072;const first=lunaPolicyHash(config);assert.equal(validateProductionLunaPolicy(config).ok,true);config.productionLunaTransport.outputAdmissionClass="unknown-class";assert.equal(validateProductionLunaPolicy(config).ok,false);config.productionLunaTransport.outputAdmissionClass=undefined;assert.notEqual(lunaPolicyHash(config),first);});
test("seven task budgets dispatch through an injected native reservation with bound receipts",async()=>{
 let sends=0;for(const [taskName,rule] of Object.entries(P_LUNA_TASKS)){const fixture=createLunaTransportFixture({taskName,base:process.cwd()}),context=fixture.context;try{const result=await runLunaCompletion({context,taskName,routing:fixture.config,transport:async request=>{sends++;assert.equal(request.maxOutputTokens,request.outputBudget.providerOutputTokens);return {text:"{\"ok\":true}",provider:"codex-subscription",transport:"codex-exec",accountId:"codex-a",modelUsed:"gpt-6-luna",returnedModel:"gpt-6-luna",sessionId:`session-${taskName}`,requestId:`request-${taskName}`,responseId:`response-${taskName}`,usage:{available:false}};},input:{systemText:"stable",userText:"payload",logicalUnitId:`unit-${taskName}`}});assert.equal(result.routeEvidence.taskName,taskName);assert.equal(result.routeEvidence.outputBudget.requestedOutputTokens,fixture.taskSpec(taskName).maxTokens);}finally{fixture.cleanup();}}
 assert.equal(sends,7);
});
test("Luna reuses an identical cross-run completion without another transport call",async()=>{
 const fixture=createLunaTransportFixture({taskName:"p05-relevance",base:process.cwd()}),context=fixture.context,taskName="p05-relevance";let sends=0;
 const input={systemText:"stable reuse prompt",userText:"same semantic input",logicalUnitId:"reuse-unit",responseJsonSchema:{type:"object",additionalProperties:false,required:["ok"],properties:{ok:{type:"boolean"}}}};
 const transport=async()=>{sends++;return {text:"{\"ok\":true}",finishReason:"completed",provider:"codex-subscription",transport:"codex-exec",accountId:"codex-a",modelUsed:"gpt-6-luna",returnedModel:"gpt-6-luna",sessionId:"reuse-session",requestId:"reuse-request",responseId:"reuse-response",usage:{available:false}};};
 try{
  const first=await runLunaCompletion({context,taskName,routing:fixture.config,accountSelector:async()=>[{id:"codex-a"}],transport,input});
  assert.equal(sends,1);
  context.runId=`run-v1-${hashCodexValue('next fixture run').slice(7)}`;
  const second=await runLunaCompletion({context,taskName,routing:fixture.config,accountSelector:async()=>[{id:"codex-b"}],transport:async()=>{sends++;throw new Error("reuse must avoid transport");},input});
  assert.equal(sends,1);
  assert.equal(second.text,first.text);
  assert.equal(second.reusedFrom.runId,first.routeEvidence.runId);
  assert.deepEqual(second.routeEvidence.reusedFrom,second.reusedFrom);
  assert.equal(second.routeEvidence.runId,context.runId);
  assert.equal(second.routeEvidence.accountId,"codex-a","original account remains in provenance after account-free semantic reuse");
  assert.equal(validateLunaReceipt(second.routeEvidence,{context,taskName,responseText:second.text}).ok,true,"reuse must satisfy downstream admission in the consuming run");
  assert.equal(validateLunaReceipt(first.routeEvidence,{context,taskName,responseText:first.text}).ok,false,"a source receipt alone is not current-run evidence");
  context.runId=`run-v1-${hashCodexValue('changed prompt fixture run').slice(7)}`;
  const changed=await runLunaCompletion({context,taskName,routing:fixture.config,accountSelector:async()=>[{id:"codex-a"}],transport,input:{...input,userText:"changed semantic input"}});
  assert.equal(sends,2);
  assert.equal(changed.reusedFrom,undefined);
 }finally{fixture.cleanup();}
});
test("P06 relevance is registered in the exact authenticated Luna task policy",()=>{
 const expected=["p01-context-extract","p05-relevance","p06-relevance","p07-independent-review","p08-independent-review","p09-independent-review","p12-independent-review"];
 assert.deepEqual(Object.keys(P_LUNA_TASKS),expected);assert.equal(validateProductionLunaPolicy(routing()).ok,true);
 for(const mutate of [config=>{config.productionLunaTransport.tasks=config.productionLunaTransport.tasks.filter(task=>task!=="p06-relevance");},config=>{config.productionLunaTransport.tasks.splice(3,0,"p06-relevance");},config=>{config.productionLunaTransport.tasks[2]="unknown-task";}]){const config=routing();mutate(config);assert.equal(validateProductionLunaPolicy(config).ok,false);}
});
test("P06 registration preserves provider model account and no fallback restrictions",()=>{
 const config=routing(),spec=config.tasks["p06-relevance"];
 assert.deepEqual(spec,{provider:"codex-subscription",model:"gpt-6-luna",maxTokens:1500,reasoningEffort:"medium",mayAccept:false});
 assert.deepEqual(config.productionLunaTransport.accounts,["codex-a","codex-b","codex-c"]);assert.equal(config.productionLunaTransport.transport,"operator-host");assert.equal(config.productionLunaTransport.agentSpaceEnabled,false);assert.equal(config.productionLunaTransport.onExhausted,"PAUSE_CHECKPOINT");
 for(const [field,value] of [["provider","agent-space"],["model","gpt-6-astra"],["reasoningEffort","high"],["mayAccept",true],["fallbackModels",["gpt-6-sol"]]]){const changed=routing();changed.tasks["p06-relevance"][field]=value;assert.equal(validateProductionLunaPolicy(changed).ok,false,field);}
});
test("P06 receipt validates only for its current P06 task stage and frozen policy",()=>{
 const hash="sha256:"+"a".repeat(64),context={runId:"run-v1-"+"b".repeat(64),stageId:"P06",policy:{productionLunaTransport:{policyHash:hash}}};
 const p06=makeLunaReceipt({context,taskName:"p06-relevance",text:"{}"});
 const schema=JSON.parse(fs.readFileSync("build/schemas/PLunaRouteEvidenceV1.schema.json","utf8"));assert.deepEqual(validateSchema(p06,schema),[]);assert.equal(validateLunaReceipt(p06,{context,taskName:"p06-relevance",policyHash:hash}).ok,true);
 assert.equal(validateLunaReceipt(p06,{context:{...context,stageId:"P05"},taskName:"p05-relevance",policyHash:hash}).ok,false);
 const p05=makeLunaReceipt({context:{...context,stageId:"P05"},taskName:"p05-relevance",text:"{}"});assert.equal(validateLunaReceipt(p05,{context,taskName:"p06-relevance",policyHash:hash}).ok,false);
});
test("stale pre-registration Luna policy fails before P06 dispatch",async()=>{
 const fixture=createLunaTransportFixture({taskName:"p06-relevance",base:process.cwd()}),context=fixture.context;let sends=0;
 try{context.policy.productionLunaTransport.policyHash="sha256:"+"0".repeat(64);const result=await runLunaCompletion({context,taskName:"p06-relevance",routing:fixture.config,transport:async()=>{sends++;return {};},input:{systemText:"s",userText:"u"}});assert.equal(result.errorClass,"STALE_CHECKPOINT");assert.equal(sends,0);}finally{fixture.cleanup();}
});
test("missing native reservation capability rejects before transport",async()=>{
 const fixture=createLunaTransportFixture({base:process.cwd()});let sends=0;
 try{fixture.context.services.codexOutputCapability=undefined;const result=await runLunaCompletion({context:fixture.context,taskName:"p01-context-extract",routing:fixture.config,transport:async()=>{sends++;},input:{systemText:"x",userText:"y"}});assert.equal(result.errorClass,"output-budget-rejected");assert.equal(sends,0);}finally{fixture.cleanup();}
});
test("full request admission accepts exact fit and rejects one-token overflow",async()=>{
 const requested=fixtureRequested(),reserved=requested+Math.ceil(requested*.35),fit=createLunaTransportFixture({taskName:"p05-relevance",base:process.cwd(),inputTokens:2000,contextWindow:2000+reserved});
 try{const result=await admitLunaOutputBudget({context:fit.context,taskName:"p05-relevance",accountId:"codex-a",transport:"codex-exec",request:{systemText:"s",userText:"u",contract:{type:"object"}},requestedOutputTokens:requested});assert.equal(result.measurement.inputTokens+result.budget.providerOutputTokens,fit.capability({model:"gpt-6-luna",accountId:"codex-a",transport:"codex-exec"}).contextWindow);}finally{fit.cleanup();}
 const overflow=createLunaTransportFixture({taskName:"p05-relevance",base:process.cwd(),inputTokens:2001,contextWindow:2000+reserved});
 try{await assert.rejects(admitLunaOutputBudget({context:overflow.context,taskName:"p05-relevance",accountId:"codex-a",transport:"codex-exec",request:{systemText:"s",userText:"u",contract:{type:"object"}},requestedOutputTokens:requested}),e=>e.code==="output-budget-rejected");}finally{overflow.cleanup();}
});
function fixtureRequested(){return 1500;}
test("measurement and capability identity mismatches fail closed before transport",async()=>{
 for(const kind of ["wrong-model","wrong-account","wrong-transport","stale","bad-mapping","fractional","unsafe"]){const fixture=createLunaTransportFixture({taskName:"p05-relevance",base:process.cwd(),inputTokens:32});let sends=0;const originalMeasure=fixture.context.services.measureCodexInput,originalCapability=fixture.context.services.codexOutputCapability;
  if(kind==="wrong-model"||kind==="wrong-transport"||kind==="fractional"||kind==="unsafe")fixture.context.services.measureCodexInput=async args=>{const value=await originalMeasure(args);const {evidenceHash,preparedRequestId,...body}=value;if(kind==="wrong-model")body.model="gpt-6-astra";if(kind==="wrong-transport")body.transport="codex-session";if(kind==="fractional")body.inputTokens=1.5;if(kind==="unsafe")body.inputTokens=Number.MAX_SAFE_INTEGER+1;return {...body,evidenceHash:hashCodexValue(body),preparedRequestId};};
  if(kind==="wrong-account"||kind==="stale"||kind==="bad-mapping")fixture.context.services.codexOutputCapability=async args=>{const value=originalCapability(args);const {evidenceHash,...body}=value;if(kind==="wrong-account")body.accountId="codex-b";if(kind==="stale")body.expiresAt=new Date(0).toISOString();if(kind==="bad-mapping")body.reservationControlMapping={...body.reservationControlMapping,implementationHash:"bad",cliControl:null};return {...body,evidenceHash:hashCodexValue(body)};};
  try{const result=await runLunaCompletion({context:fixture.context,taskName:"p05-relevance",routing:fixture.config,transport:async()=>{sends++;return {};},input:{systemText:"s",userText:"u"}});assert.equal(result.errorClass,"output-budget-rejected",kind);assert.equal(sends,0,kind);}finally{fixture.cleanup();}
 }
});
const subscriptionBilling=accountId=>{const canonical=v=>JSON.stringify(v,(_,x)=>x&&typeof x==="object"&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x),body={accountId,source:"codex-chatgpt-subscription-login-v1",observedAt:new Date().toISOString(),incrementalChargeUsd:0};return {...body,recordHash:crypto.createHash("sha256").update(canonical(body)).digest("hex")};};
test("bounded completion rejects tampered validation before receipt",async()=>{
 const fixture=createLunaTransportFixture({base:process.cwd(),admissionClass:"bounded-response-v1"}),context=fixture.context,taskName="p01-context-extract",launcher={launcherHash:`sha256:${"c".repeat(64)}`,version:"fixture"};let sent=0;
 context.services.prepareBoundedCodexRequest=async ({request,taskName,model,accountId,transport,requestedOutputTokens,reasoningEffort,policyHash,boundedContextCeilingTokens})=>createBoundedRequest({request,taskName,model,accountId,transport,requestedOutputTokens,reasoningEffort,policyHash,boundedContextCeilingTokens,launcher,preparedRequestId:"route-bounded",clock:()=>Date.now()});context.services.subscriptionBillingEvidence=subscriptionBilling;
 try{await assert.rejects(runLunaCompletion({context,taskName,routing:fixture.config,accountSelector:async()=>[{id:"codex-a"}],transport:async request=>{sent++;const decoded=validateBoundedWireResponse({rawText:JSON.stringify({payload:"{}"}),boundedResponse:request.boundedResponse,finishReason:"completed",terminalEventType:"turn.completed",responseContract:request.responseContract});return {text:decoded.text,rawResponseHash:decoded.validation.rawResponseHash,boundedValidation:{...decoded.validation,responseHash:`sha256:${"d".repeat(64)}`},finishReason:"completed",terminalEventType:"turn.completed",provider:"codex-subscription",transport:"codex-exec",accountId:"codex-a",modelUsed:"gpt-6-luna",returnedModel:"gpt-6-luna",sessionId:"real-session",requestId:"engine-request",responseId:"engine-response",providerRequestId:null,providerResponseId:null,identitySource:"engine",usage:{available:false}};},input:{systemText:"stable",userText:"{}",logicalUnitId:"bounded-tamper",responseJsonSchema:{type:"object",additionalProperties:false,required:[],properties:{}}}}),e=>e.code==="invalid-structured-completion");assert.equal(sent,1);}finally{fixture.cleanup();}
});
test("bounded journal never caches rejected output and validates replay",async()=>{
 const fixture=createLunaTransportFixture({base:process.cwd(),admissionClass:"bounded-response-v1"}),context=fixture.context,taskName="p01-context-extract",launcher={launcherHash:`sha256:${"c".repeat(64)}`,version:"fixture"};let sent=0;
 context.services.prepareBoundedCodexRequest=async ({request,taskName,model,accountId,transport,requestedOutputTokens,reasoningEffort,policyHash,boundedContextCeilingTokens})=>createBoundedRequest({request,taskName,model,accountId,transport,requestedOutputTokens,reasoningEffort,policyHash,boundedContextCeilingTokens,launcher,preparedRequestId:`route-bounded-${sent}`,clock:()=>Date.now()});context.services.subscriptionBillingEvidence=subscriptionBilling;
 try{const input={systemText:"stable",userText:"{}",logicalUnitId:"bounded-journal",responseJsonSchema:{type:"object",additionalProperties:false,required:[],properties:{}}};const complete=async request=>{sent++;const decoded=validateBoundedWireResponse({rawText:JSON.stringify({payload:"{}"}),boundedResponse:request.boundedResponse,finishReason:"completed",terminalEventType:"turn.completed",responseContract:request.responseContract});return {text:decoded.text,rawResponseHash:decoded.validation.rawResponseHash,boundedValidation:sent===1?{...decoded.validation,responseHash:`sha256:${"d".repeat(64)}`}:decoded.validation,finishReason:"completed",terminalEventType:"turn.completed",provider:"codex-subscription",transport:"codex-exec",accountId:"codex-a",modelUsed:"gpt-6-luna",returnedModel:"gpt-6-luna",sessionId:"real-session",requestId:`request-${sent}`,responseId:`response-${sent}`,providerRequestId:null,providerResponseId:null,identitySource:"engine",usage:{available:false}};};
  await assert.rejects(runLunaCompletion({context,taskName,routing:fixture.config,accountSelector:async()=>[{id:"codex-a"}],transport:complete,input}),e=>e.code==="invalid-structured-completion");
  const second=await runLunaCompletion({context,taskName,routing:fixture.config,accountSelector:async()=>[{id:"codex-a"}],transport:complete,input});assert.equal(second.routeEvidence.admissionClass,"bounded-response-v1");
  const replay=await runLunaCompletion({context,taskName,routing:fixture.config,accountSelector:async()=>[{id:"codex-a"}],transport:async()=>{throw new Error("valid completion must be replayed")},input});assert.equal(replay.text,"{}");assert.equal(sent,2);
 }finally{fixture.cleanup();}
});

test("bounded Luna skips a billing failure before dispatch and validates account C receipt",async()=>{
 const fixture=createLunaTransportFixture({base:process.cwd(),admissionClass:"bounded-response-v1"}),context=fixture.context,taskName="p01-context-extract",launcher={launcherHash:`sha256:${"c".repeat(64)}`,version:"fixture"};let sends=0;
 context.services.prepareBoundedCodexRequest=async args=>createBoundedRequest({...args,launcher,preparedRequestId:`prepared-${args.accountId}`,clock:()=>Date.now()});
 context.services.subscriptionBillingEvidence=accountId=>accountId==="codex-a"?null:subscriptionBilling(accountId);
 const input={systemText:"stable",userText:"{}",logicalUnitId:"billing-fallback",responseJsonSchema:{type:"object",additionalProperties:false,required:[],properties:{}}};
 try{
  const result=await runLunaCompletion({context,taskName,routing:fixture.config,accountSelector:async()=>[{id:"codex-a"},{id:"codex-c"}],transport:async request=>{sends++;const decoded=validateBoundedWireResponse({rawText:JSON.stringify({payload:"{}"}),boundedResponse:request.boundedResponse,finishReason:"completed",terminalEventType:"turn.completed",responseContract:request.responseContract});return {text:decoded.text,rawResponseHash:decoded.validation.rawResponseHash,boundedValidation:decoded.validation,finishReason:"completed",terminalEventType:"turn.completed",provider:"codex-subscription",transport:"codex-exec",accountId:request.account.id,modelUsed:"gpt-6-luna",returnedModel:"gpt-6-luna",sessionId:"real-session",requestId:"engine-request",responseId:"engine-response",identitySource:"engine",usage:{available:false}};},input});
  assert.equal(sends,1);assert.equal(result.accountId,"codex-c");assert.deepEqual(result.routeEvidence.attempts.map(row=>row.status),["skipped","complete"]);assert.equal(validateLunaReceipt(result.routeEvidence,{context,taskName,responseText:result.text}).ok,true);
 }finally{fixture.cleanup();}
});
test("bounded Luna parks when every account fails billing before dispatch",async()=>{
 const fixture=createLunaTransportFixture({base:process.cwd(),admissionClass:"bounded-response-v1"}),context=fixture.context;let sends=0;
 context.services.subscriptionBillingEvidence=()=>null;
 try{const result=await runLunaCompletion({context,taskName:"p01-context-extract",routing:fixture.config,accountSelector:async()=>[{id:"codex-a"},{id:"codex-b"},{id:"codex-c"}],transport:async()=>{sends++;},input:{systemText:"stable",userText:"{}",logicalUnitId:"all-unusable",responseJsonSchema:{type:"object",additionalProperties:false,required:[],properties:{}}}});assert.equal(sends,0);assert.equal(result.action,"PAUSE_CHECKPOINT");assert.equal(result.attempts.length,3);}finally{fixture.cleanup();}
});

test("a Luna refusal returned as a value keeps its reason through parsePModelJson",async()=>{
  const {parsePModelJson}=await import("./lib/p_model_json.mjs");
  const source=(await import("node:fs")).readFileSync(new URL("./lib/p_luna_routes.mjs",import.meta.url),"utf8");
  assert.match(source,/const fail=\(code,message,extra=\{\}\)=>Object\.assign\(new Error\(message\),\{code,errorClass:code,reason:message,/);
  const refusal=Object.assign(new Error("requested Luna output exceeds configured task ceiling"),{code:"output-budget-rejected",errorClass:"output-budget-rejected",reason:"requested Luna output exceeds configured task ceiling"});
  assert.throws(()=>parsePModelJson(refusal,{root:process.cwd(),taskName:"p01-context-extract"}),/requested Luna output exceeds configured task ceiling/);
});
