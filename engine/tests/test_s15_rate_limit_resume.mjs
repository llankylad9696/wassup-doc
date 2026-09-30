import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import vm from "node:vm";
import {parse} from "acorn";
import {simple} from "acorn-walk";
import {sealTransportReviewFrontier, reviewRetryEligibleAt} from "../../build/tools/lib/review_frontier_scope.mjs";
import {mediaReviewModelOrder, geminiConfiguredKeyBucketPairs} from "../../build/tools/lib/llm_client.mjs";
import {AutopilotSupervisor, mediaReviewDeferEvidence} from "../../build/tools/lib/autopilot_supervisor.mjs";
import {loadWorkOrderStore, WorkOrderState} from "../../build/tools/lib/work_orders.mjs";
import {runJsonShapeEscalation} from "../../build/tools/lib/review_schema.mjs";
const root=process.cwd(), episode="EP900", now=Date.now(), due=new Date(now+3_600_000).toISOString();
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
fs.mkdirSync(path.join(root,"build/runtime"),{recursive:true});
const temp=fs.mkdtempSync(path.join(root,"build/runtime/w163-"));
const put=(relative,value)=>{const f=path.join(temp,relative);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,JSON.stringify(value));return f;};
const read=relative=>JSON.parse(fs.readFileSync(path.join(temp,relative)));
const source=fs.readFileSync(path.join(root,"build/tools/llm_review_media.mjs"),"utf8");
function declarations(code) {const nodes=new Map();simple(parse(code,{ecmaVersion:"latest",sourceType:"module"}),{FunctionDeclaration(n){nodes.set(n.id.name,n);},VariableDeclarator(n){if(n.id.type==="Identifier")nodes.set(n.id.name,n);}});return nodes;}
function bind(code,names,globals){const nodes=declarations(code), ctx=vm.createContext({console,process,...globals});for(const name of names){const n=nodes.get(name);assert(n,name);vm.runInContext((n.type==="VariableDeclarator"?"var ":"")+code.slice(n.start,n.end),ctx);}return ctx;}
try {
  const sheet={episode,batchHash:"b".repeat(64),items:{one:{outcome:"selected",candidates:[{id:"done",reviewEvidence:{artifactSha256:hash("done")}},{id:"retry",reviewEvidence:{artifactSha256:hash("retry")}},{id:"not-materialized"}]},untouched:{outcome:"selected",candidates:[]}}};
  const candidatesFile=put("assets/history/_review/candidates.json",sheet), candidateBatchSha256=hash(fs.readFileSync(candidatesFile));
  const legacy={schemaVersion:1,mode:"transport",retryOnly:true,episode,batchHash:sheet.batchHash,names:["one"],rows:[{name:"one",classification:"rate-limit",nextEligibleAt:due}],nextEligibleAt:due,deferClass:"rate-limit"};
  const options={episode,sheet,candidateBatchSha256,shortlist:{one:["done","retry","not-materialized"]}};
  const sealed=sealTransportReviewFrontier(legacy,options);
  assert.equal(sealed.units.length,3);
  assert.equal(sealed.units.find(u=>u.candidateId==="not-materialized").materializationRequired,true);
  assert.deepEqual(sealTransportReviewFrontier(sealed,options),sealed);
  assert.throws(()=>sealTransportReviewFrontier({...sealed,names:["untouched"]},options),/seal drifted/);
  assert.throws(()=>sealTransportReviewFrontier(sealed,{...options,candidateBatchSha256:hash("changed")}),/seal drifted/);
  assert.throws(()=>sealTransportReviewFrontier(legacy,{...options,episode:"EP901"}),/foreign/);
  assert.throws(()=>sealTransportReviewFrontier({...legacy,names:["absent"]},options),/no exact/);
  assert.equal(reviewRetryEligibleAt([{retryAfterMs:3_600_000}],now),due);
  assert.equal(reviewRetryEligibleAt([{nextEligibleAt:due},{nextEligibleAt:new Date(now+7200_000).toISOString()}],now),due);
  assert.equal(reviewRetryEligibleAt([],now),new Date(now+60_000).toISOString());
  const names=new Set(), ids=new Map(), classes=new Map(), deadlines=new Map();
  const scope=bind(source,["markTransportRetry","persistTransportRetry"],{
    fs,path,crypto,EP:episode,sheet,CURRENT_CANDIDATES_SHA256:candidateBatchSha256,shortlistByName:options.shortlist,
    transportRetryNames:names,transportRetryIds:ids,transportRetryClasses:classes,transportRetryDeadlines:deadlines,
    TRANSPORT_ONLY:false,TRANSPORT_FRONTIER_MARKER:path.join(temp,"assets/history/_review/transport_review_frontier.json"),
    selectionDoc:{reviewContractSha256:hash("old contract")},REVIEW_CONTRACT_SHA256:hash("current contract"),REVIEWER_RUN_ID:"fixture-reviewer",exactReviewScope:null,
    transportClassFor:r=>r?.errorClass==="rate-limit"?"rate-limit":null,reviewRetryEligibleAt,sealTransportReviewFrontier,
    renameWithRetry:(a,b)=>fs.renameSync(a,b),
  });
  assert.equal(scope.markTransportRetry("one",{ok:true,results:[{ok:true,candidate:{id:"done"}},{ok:false,errorClass:"rate-limit",candidate:{id:"retry"},nextEligibleAt:due}]}),true,"passing candidate cannot hide a pending review");
  scope.persistTransportRetry();const exact=read("assets/history/_review/transport_review_frontier.json");
  assert.deepEqual(exact.units.map(u=>u.candidateId),["retry"],"only failed units are retried");
  assert.equal(exact.nextEligibleAt,due);
  assert.equal(mediaReviewDeferEvidence(temp,{episode}).nextEligibleAt,due);
  put("assets/history/_review/transport_review_frontier.json",{...exact,nextEligibleAt:new Date(now).toISOString()});
  assert.equal(mediaReviewDeferEvidence(temp,{episode}),null,"tampered deferral timing is rejected");
  put("assets/history/_review/transport_review_frontier.json",exact);
  // Exercise the real workflow work-order boundary: numeric exit 75 must become a typed
  // defer, preserve its deadline, and resume the same unit without rerunning its predecessor.
  for(const relative of ["production/SUPERVISOR_POLICY.json","build/config/failure_policy.json","build/schemas/failure_policy.schema.json","build/config/llm_routing.json","build/schemas/creative_author_policy.schema.json"]) {const f=path.join(temp,relative);fs.mkdirSync(path.dirname(f),{recursive:true});fs.copyFileSync(path.join(root,relative),f);}
  const job={episode,jobId:"w163-fixture"},dir=path.join(temp,"production/jobs",job.jobId);fs.mkdirSync(dir,{recursive:true});
  const stage={id:"S15",persistentSupervisor:{workflow:[{id:"before",kind:"deterministic-producer",packageScript:"fixture:before"},{id:"review",kind:"independent-review-draft",packageScript:"media:review:llm"}]}}, calls=[];
  let clock=now, attempts=0;
  const supervisor=new AutopilotSupervisor({root:temp,executor:{runPackage:({script})=>{calls.push(script);return script==="media:review:llm"&&attempts++===0?{ok:false,classification:"provider-retryable",status:75,exitCode:75,error:"SEMANTIC_PASS_GRAPH_INFEASIBLE (incomplete review)"}:{ok:true};}},reasoningAdapter:{},now:()=>clock});
  const policy=read("production/SUPERVISOR_POLICY.json");
  const first=supervisor.executeWorkflow(stage,job,dir,policy);
  assert.equal(first.status,"deferred-rate-limit");assert.equal(first.nextEligibleAt,due);
  const orders=()=>Object.values(loadWorkOrderStore({root:temp,episode,jobId:job.jobId}).orders);
  assert.equal(orders().find(o=>o.inputs.stepId==="review").status,WorkOrderState.DEFERRED);
  assert.equal(orders().find(o=>o.inputs.stepId==="review").nextEligibleAt,due);
  assert.equal(supervisor.executeWorkflow(stage,job,dir,policy).status,"deferred-rate-limit");assert.equal(calls.length,2,"no launch before provider reset");
  clock=Date.parse(due)+1;assert.equal(supervisor.executeWorkflow(stage,job,dir,policy).ok,true);
  assert.deepEqual(calls,["fixture:before","media:review:llm","media:review:llm"]);
  // Execute the actual early-defer branch: the following materialization/quality recovery
  // must be unreachable even when the partial graph reports infeasible and requests S14.
  const supSource=fs.readFileSync(path.join(root,"build/tools/lib/autopilot_supervisor.mjs"),"utf8");
  const from=supSource.indexOf("      const initialProviderDeferred ="),to=supSource.indexOf("      // Transmission authorization",from);
  let persisted;
  const ctx=vm.createContext({result:first,before:{id:"S15"},dir,job:{state:{}},counters:{retries:2},supervisor:{root:temp,now:()=>now,timestamp:()=>new Date(now).toISOString(),persist:(_d,_j,p)=>persisted=p}});
  const paused=vm.runInContext("(function(){"+supSource.slice(from,to)+"throw Error('unexpected materialization recovery');}).call(supervisor)",ctx);
  assert.equal(paused.status,"deferred-rate-limit");assert.equal(persisted.failure,null);assert.equal(persisted.deferredWorker.nextEligibleAt,due);
  const checkpoint={candidateVerdicts:{one:[{id:"done"}],untouched:[{id:"prior"}]}};
  const merge=bind(source,["recordVerdicts"],{selectionDoc:checkpoint,FRONTIER_ONLY:false,TRANSPORT_ONLY:true});
  merge.recordVerdicts("one",{candidateVerdicts:[{id:"retry"}]});
  assert.deepEqual(Array.from(checkpoint.candidateVerdicts.one,r=>r.id),["done","retry"],"transport-only review merges evidence instead of discarding completed candidates");
  const youtubePolicy=JSON.parse(fs.readFileSync(path.join(root,"build/config/youtube_transformative_policy.json"),"utf8"));
  const solver=bind(source,["solve"],{selectionDoc:checkpoint,names:["one","untouched"],FRONTIER_ONLY:false,TRANSPORT_ONLY:true,scoredBeats:new Map(),beatState:new Map(),REVIEW_CONTRACT_SHA256:hash("review"),reservedReuseOwners:new Map(),YOUTUBE_POLICY:youtubePolicy,semanticPassGraph:(_v,names)=>names.map(name=>({name,eligible:[{id:name}]})),assignGlobally:()=>({status:"SEMANTIC_PASS_GRAPH_FEASIBLE"}),poolOf:()=>[],BUYABLE_STATES:new Set()});
  assert.deepEqual(Array.from(solver.solve().graph,r=>r.name),["one","untouched"],"the global solver retains untouched verdicts on sparse retry");
  const routing=JSON.parse(fs.readFileSync(path.join(root,"build/config/llm_routing.json")));
  const bulk=[routing.tasks["media-review"].model,...routing.tasks["media-review"].fallbackModels];
  assert.deepEqual(mediaReviewModelOrder(bulk,routing.gemmaModelFallback).slice(0,2),routing.gemmaModelFallback);
  assert(mediaReviewModelOrder([...bulk,"gemini-3.8-flash"],routing.gemmaModelFallback).every(m=>!m.endsWith("-flash")));
  assert(mediaReviewModelOrder(bulk,routing.gemmaModelFallback,{callHasAudio:true}).every(m=>m.endsWith("flash-lite")));
  assert.match(fs.readFileSync(path.join(root,"build/tools/lib/llm_client.mjs"),"utf8"),/taskName === "media-review" && !dispatch.explicit && spec.allowModelFallback !== false/);
  const shapeCalls=[];const shape=bind(source,["runGeminiMediaReviewWithShapeEscalation"],{ROOT:temp,runJsonShapeEscalation,reviewMetrics:{reviewTaskCalls:0,providerDispatches:0},runLlmTask:async(_r,task)=>{shapeCalls.push(task);return {text:task==="media-review"?"{}":'{"ok":true}'};}});
  const input={responseJsonSchema:{type:"object",required:["ok"],properties:{ok:{type:"boolean"}}}};
  await shape.runGeminiMediaReviewWithShapeEscalation(input);assert.deepEqual(shapeCalls.splice(0),["media-review","media-review-structured"]);
  await shape.runGeminiMediaReviewWithShapeEscalation({...input,reviewFinalist:true});assert.deepEqual(shapeCalls,["media-review","media-review-strong"]);
  const projects=routing.geminiKeyPool.keyCount;
  const daily=models=>projects*models.reduce((n,m)=>n+routing.geminiModelLimits[m].rpd,0);
  assert(daily(routing.gemmaModelFallback)>=705*3,"full triage plus bounded attempts fits one quota day");
  assert(daily(routing.tasks["media-review-structured"].fallbackModels.concat(routing.tasks["media-review-structured"].model))>=705*3);
  assert(projects*routing.geminiModelLimits[routing.tasks["media-review-strong"].model].rpd>=235,"one strong finalist per beat fits even the primary strong bucket pool");
  assert.equal(new Set(geminiConfiguredKeyBucketPairs({GEMINI_API_KEY:"fixture-key-a",GEMINI_API_KEY_2:"fixture-key-b",GEMINI_API_KEY_QUOTA_GROUP:"same",GEMINI_API_KEY_2_QUOTA_GROUP:"same"}).map(p=>p.bucketId)).size,1,"shared-project credentials never multiply quota");
} finally {assert(path.resolve(temp).startsWith(path.join(root,"build/runtime")+path.sep));fs.rmSync(temp,{recursive:true,force:true});}
console.log("s15_rate_limit_resume: PASS (sealed retry, mixed graph, cooldown, workflow resume, model buckets)");
