#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {liveWorkflowRetryCause,workflowRetryCauseSpent,WorkOrderState,claimWorkOrder,completeWorkOrder,deferWorkOrder,ensureWorkOrders,failWorkOrder,loadWorkOrderStore,makeWorkOrder,planReadyWorkOrderRoutes,planWorkOrderRoute,reconcileWorkOrders,readyWorkOrders,requeueExactMaterializationWorkOrder,requeuePreEgressSourceWorkOrder,runReadyWorkOrders,sealS15Frontier,s15WorkOrderPlan,syncS15WorkOrders,syncWorkflowWorkOrders,workOrderPath} from "./lib/work_orders.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-")),episode="EP742",jobId="fixture-job";
fs.mkdirSync(path.join(root,"build","config"),{recursive:true});
fs.copyFileSync(path.join(process.cwd(),"build","config","free_first_routing.json"),path.join(root,"build","config","free_first_routing.json"));
const put=(relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value));return file;};
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
// A new adopted engine contract must execute provider preflight and the pool-first
// media-plan workflow again. Completed predecessor work orders are not current
// evidence for either release cause.
{
  const map=JSON.parse(fs.readFileSync(path.join(process.cwd(),"production/EXECUTION_MAP.json"),"utf8"));
  for(const [stage,causeKind] of [["S08","adopted-engine-repair"],["S08","adopted-engine-release"],["S09","pool-first-flow-release"],["S09","adopted-engine-release"]]){
    const id=`release-${stage}-${causeKind}`,workflow=map.stages.find(row=>row.id===stage).persistentSupervisor.workflow;
    let prior=syncWorkflowWorkOrders({root,episode,jobId:id,stage,workflow});
    const priorSteps=new Set(Object.values(prior.orders).filter(row=>row.stage===stage&&row.inputs?.stepId).map(row=>row.id));
    assert.equal(priorSteps.size,workflow.length,`${stage} publishes one work order per declared step`);
    while(priorSteps.size){
      const ready=readyWorkOrders({root,episode,jobId:id}).filter(order=>priorSteps.has(order.id));
      assert(ready.length,`${stage} predecessor workflow remains claimable in dependency order`);
      for(const order of ready){
        claimWorkOrder({root,episode,jobId:id,id:order.id,owner:`release-${stage}-fixture`});
        completeWorkOrder({root,episode,jobId:id,id:order.id,owner:`release-${stage}-fixture`,result:{ok:true}});
        priorSteps.delete(order.id);
      }
    }
    const retryCause={id:crypto.createHash("sha256").update(`${stage}:${causeKind}`).digest("hex"),kind:causeKind,reason:"new validated engine release"};
    const next=syncWorkflowWorkOrders({root,episode,jobId:id,stage,workflow,retryCause,engineTreeHash:"b".repeat(64)});
    const generation=Object.values(next.orders).filter(row=>row.stage===stage&&row.inputs.workflowRetry?.id===retryCause.id);
    assert.equal(generation.length,workflow.length,`${stage} publishes the full declared workflow for ${causeKind}`);
    assert(generation.every(row=>row.status!==WorkOrderState.COMPLETED&&!row.reusedFromOrderId),`${stage} re-runs every completed predecessor step after release adoption`);
  }
}
const input=put("inputs/source.json",{"source":"current"}),evidence=put("evidence/result.json",{"ok":true});
const base={episode,stage:"S15",type:"MATERIALIZE_CANDIDATE",inputs:{beat:"beat_one",candidateId:"candidate_one",apiKey:"sk-secret-value-that-must-not-persist"},inputHashes:{"inputs/source.json":sha(input)},dependencies:[],allowedCapabilities:["artifact-materialization"],completionContract:{validation:"candidate-materialization-v2"},attemptPolicy:{maxAttempts:1}};
const first=makeWorkOrder({root,...base}),second=makeWorkOrder({root,...base,type:"REVIEW_CANDIDATE",inputs:{beat:"beat_one",candidateId:"candidate_one"},dependencies:[first.id],allowedCapabilities:["multimodal-review"],completionContract:{validation:"media-review-v4"}});
let store=ensureWorkOrders({root,episode,jobId,orders:[first,second]});
assert.equal(fs.existsSync(workOrderPath(root,jobId)),true,"work-order store is durably created");
assert.equal(store.orders[first.id].status,WorkOrderState.READY,"dependency-free order is immediately ready");
assert.equal(store.orders[second.id].status,WorkOrderState.PENDING,"dependent order waits for its parent");
assert.equal(store.orders[second.id].transmissionAuthority,undefined,"a work order may describe multimodal review without carrying transmission permission");
assert.equal(store.orders[second.id].allowedCapabilities.includes("multimodal-review"),true,"the work order retains its execution capability description");
assert.equal(JSON.stringify(store).includes("sk-secret-value"),false,"work-order state redacts credential-shaped values");
assert.deepEqual(readyWorkOrders({root,episode,jobId}).map(order=>order.id),[first.id],"ready list contains only dependency-ready work");
claimWorkOrder({root,episode,jobId,id:first.id,owner:"worker-a"});
assert.throws(()=>claimWorkOrder({root,episode,jobId,id:first.id,owner:"worker-b"}),/not ready|claimed/,"a claimed order cannot be claimed concurrently");
completeWorkOrder({root,episode,jobId,id:first.id,owner:"worker-a",result:{ok:true,apiKey:"sk-another-secret-value"},evidence:["evidence/result.json"]});
store=reconcileWorkOrders({root,episode,jobId});
assert.equal(store.orders[first.id].status,WorkOrderState.COMPLETED,"completed order records its result");
assert.equal(store.orders[first.id].result.evidence[0].sha256,sha(evidence),"completion records hash-bound evidence");
assert.equal(JSON.stringify(store).includes("sk-another-secret-value"),false,"completion results redact credential-shaped values");
assert.equal(store.orders[second.id].status,WorkOrderState.READY,"reconciliation releases the dependent order");

// Stale claims are reclaimed only when the owner is provably dead. Fresh claims and old
// claims owned by a live process remain claimed, while an exhausted attempt becomes terminal.
const claimFixture=makeWorkOrder({root,episode,jobId,stage:"S15",type:"LOCAL_VISION_PERCEPTION",inputs:{beat:"claim-recovery"},dependencies:[],allowedCapabilities:["localVision"],completionContract:{validation:"local-vision-v1"},attemptPolicy:{maxAttempts:3}});
ensureWorkOrders({root,episode,jobId,orders:[claimFixture]});
claimWorkOrder({root,episode,jobId,id:claimFixture.id,owner:`worker-${process.pid}`});
assert.equal(reconcileWorkOrders({root,episode,jobId,claimTtlMs:60_000}).orders[claimFixture.id].status,WorkOrderState.CLAIMED,"fresh claim remains owned");
let claimStore=loadWorkOrderStore({root,episode,jobId});
claimStore.orders[claimFixture.id].claimedAt=new Date().toISOString();
claimStore.orders[claimFixture.id].claimedPid=999999;
fs.writeFileSync(workOrderPath(root,jobId),JSON.stringify(claimStore));
claimStore=reconcileWorkOrders({root,episode,jobId,claimTtlMs:60_000});
assert.equal(claimStore.orders[claimFixture.id].status,WorkOrderState.READY,"a definitively dead owner is reclaimed without waiting for the claim TTL");
claimWorkOrder({root,episode,jobId,id:claimFixture.id,owner:`worker-${process.pid}`});
claimStore=loadWorkOrderStore({root,episode,jobId});
claimStore.orders[claimFixture.id].claimedAt="2000-01-01T00:00:00.000Z";
claimStore.orders[claimFixture.id].claimedPid=process.pid;
fs.writeFileSync(workOrderPath(root,jobId),JSON.stringify(claimStore));
assert.equal(reconcileWorkOrders({root,episode,jobId,claimTtlMs:1}).orders[claimFixture.id].status,WorkOrderState.CLAIMED,"stale claim owned by a live process is never stolen");
claimStore=loadWorkOrderStore({root,episode,jobId});
claimStore.orders[claimFixture.id].claimedPid=999999;
fs.writeFileSync(workOrderPath(root,jobId),JSON.stringify(claimStore));
claimStore=reconcileWorkOrders({root,episode,jobId,claimTtlMs:1});
assert.equal(claimStore.orders[claimFixture.id].status,WorkOrderState.READY,"stale claim from a dead owner is requeued within its attempt budget");
assert.equal(claimStore.orders[claimFixture.id].failure.classification,"stale-claim-recovered","stale claim recovery remains typed");
const exhausted=makeWorkOrder({root,episode,jobId,stage:"S15",type:"LOCAL_VISION_PERCEPTION",inputs:{beat:"claim-exhausted"},dependencies:[],allowedCapabilities:["localVision"],completionContract:{validation:"local-vision-v1"},attemptPolicy:{maxAttempts:1}});
ensureWorkOrders({root,episode,jobId,orders:[exhausted]});
claimWorkOrder({root,episode,jobId,id:exhausted.id,owner:"worker-dead"});
claimStore=loadWorkOrderStore({root,episode,jobId});
claimStore.orders[exhausted.id].claimedAt="2000-01-01T00:00:00.000Z";
claimStore.orders[exhausted.id].claimedPid=999999;
fs.writeFileSync(workOrderPath(root,jobId),JSON.stringify(claimStore));
claimStore=reconcileWorkOrders({root,episode,jobId,claimTtlMs:1});
assert.equal(claimStore.orders[exhausted.id].status,WorkOrderState.FAILED,"stale claim at the attempt ceiling fails closed");
assert.equal(claimStore.orders[exhausted.id].failure.classification,"stale-claim-attempt-exhausted","attempt exhaustion is typed");

const deferred=makeWorkOrder({root,episode,jobId,stage:"S15",type:"REVIEW_CANDIDATE",inputs:{beat:"defer"},dependencies:[],allowedCapabilities:["multimodal-review"],completionContract:{validation:"media-review-v4"},attemptPolicy:{maxAttempts:1}});
ensureWorkOrders({root,episode,jobId,orders:[deferred]});
claimWorkOrder({root,episode,jobId,id:deferred.id,owner:"worker-c"});
deferWorkOrder({root,episode,jobId,id:deferred.id,owner:"worker-c",nextEligibleAt:"2999-01-01T00:00:00.000Z",reason:"provider cooldown"});
assert.equal(loadWorkOrderStore({root,episode,jobId}).orders[deferred.id].status,WorkOrderState.DEFERRED,"provider cooldown is durable and typed");
assert.equal(readyWorkOrders({root,episode,jobId}).some(order=>order.id===deferred.id),false,"deferred work is not scheduled before eligibility");
const expiredDeferred=makeWorkOrder({root,episode,jobId,stage:"S15",type:"REVIEW_CANDIDATE",inputs:{beat:"expired-defer"},dependencies:[],allowedCapabilities:["multimodal-review"],completionContract:{validation:"media-review-v4"},attemptPolicy:{maxAttempts:1}});
ensureWorkOrders({root,episode,jobId,orders:[expiredDeferred]});
claimWorkOrder({root,episode,jobId,id:expiredDeferred.id,owner:"worker-expired"});
deferWorkOrder({root,episode,jobId,id:expiredDeferred.id,owner:"worker-expired",nextEligibleAt:"2000-01-01T00:00:00.000Z",reason:"provider cooldown"});
assert.equal(readyWorkOrders({root,episode,jobId}).some(order=>order.id===expiredDeferred.id),false,"an expired exhausted defer never re-enters the ready queue");
assert.equal(loadWorkOrderStore({root,episode,jobId}).orders[expiredDeferred.id].status,WorkOrderState.FAILED,"an expired exhausted defer terminalizes before it can re-enter the ready queue");
assert.equal(loadWorkOrderStore({root,episode,jobId}).orders[expiredDeferred.id].failure.classification,"attempt-exhausted","expired deferred attempt exhaustion remains typed");

const failed=makeWorkOrder({root,episode,jobId,stage:"S15",type:"RESOLVE_ASSIGNMENT_CONFLICT",inputs:{beat:"conflict"},dependencies:[],allowedCapabilities:["global-assignment-solver"],completionContract:{validation:"assignment-solver-v2"},attemptPolicy:{maxAttempts:1}});
ensureWorkOrders({root,episode,jobId,orders:[failed]});
claimWorkOrder({root,episode,jobId,id:failed.id,owner:"worker-d"});
failWorkOrder({root,episode,jobId,id:failed.id,owner:"worker-d",classification:"semantic-infeasible",message:"no admissible assignment"});
assert.equal(loadWorkOrderStore({root,episode,jobId}).orders[failed.id].status,WorkOrderState.FAILED,"terminal worker failure remains durable");
assert.throws(()=>claimWorkOrder({root,episode,jobId,id:failed.id,owner:"worker-d"}),/not ready|attempt ceiling/ ,"terminal failure cannot be retried through the same order");

const drift=makeWorkOrder({root,episode,jobId,stage:"S15",type:"RESOLVE_SEMANTIC_GAP",inputs:{beat:"drift"},inputHashes:{"inputs/source.json":sha(input)},dependencies:[],allowedCapabilities:["semantic-review"],completionContract:{validation:"media-review-v4"},attemptPolicy:{maxAttempts:1}});
ensureWorkOrders({root,episode,jobId,orders:[drift]});
fs.writeFileSync(input,"changed");
assert.equal(reconcileWorkOrders({root,episode,jobId}).orders[drift.id].status,WorkOrderState.BLOCKED,"input drift blocks rather than reusing stale work");
fs.writeFileSync(input,JSON.stringify({source:"current"}));
const cycleA=makeWorkOrder({root,episode,jobId,stage:"S15",type:"RESOLVE_SEMANTIC_GAP",inputs:{beat:"cycle-a"},dependencies:["WO-cycle-b"],allowedCapabilities:["semantic-review"],completionContract:{validation:"media-review-v4"},attemptPolicy:{maxAttempts:1},id:"WO-cycle-a"});
const cycleB=makeWorkOrder({root,episode,jobId,stage:"S15",type:"RESOLVE_SEMANTIC_GAP",inputs:{beat:"cycle-b"},dependencies:[cycleA.id],allowedCapabilities:["semantic-review"],completionContract:{validation:"media-review-v4"},attemptPolicy:{maxAttempts:1},id:"WO-cycle-b"});
assert.throws(()=>ensureWorkOrders({root,episode,jobId,orders:[cycleA,cycleB]}),/cycle|depends on missing/,"dependency cycles fail closed before persistence");
assert.throws(()=>ensureWorkOrders({root,episode,jobId,orders:[{...first,inputs:{beat:"changed-core"}}]}),/identity drift/ ,"same order id cannot silently change its immutable input contract");

const runnable=makeWorkOrder({root,episode,jobId,stage:"S15",type:"MATERIALIZE_CANDIDATE",inputs:{beat:"runnable"},dependencies:[],allowedCapabilities:["artifact-materialization"],completionContract:{validation:"candidate-materialization-v2"},attemptPolicy:{maxAttempts:1}});
ensureWorkOrders({root,episode,jobId,orders:[runnable]});
const routeLanes=[
  {tierId:"local-deterministic",laneId:"local",qualificationStatus:"qualified",healthy:true,transmissionAuthorized:false},
  {tierId:"gemma-4-26b",laneId:"gemma",qualificationStatus:"qualified",healthy:true,transmissionAuthorized:true},
];
const runnableRoute=planWorkOrderRoute({root,order:runnable,availableLanes:routeLanes});
assert.equal(runnableRoute.route.tierId,"local-deterministic","deterministic artifact work must use the local route first");
assert.equal(runnableRoute.authorityMinted,false,"route planning never grants authority");
const reviewOrder=makeWorkOrder({root,episode,jobId,stage:"S15",type:"REVIEW_CANDIDATE",inputs:{beat:"route-review"},dependencies:[],allowedCapabilities:["multimodal-review"],completionContract:{validation:"media-review-v4"},attemptPolicy:{maxAttempts:1}});
ensureWorkOrders({root,episode,jobId,orders:[reviewOrder]});
assert.equal(planReadyWorkOrderRoutes({root,orders:[reviewOrder],availableLanes:routeLanes})[0].route.tierId,"gemma-4-26b","image review work should select the qualified capable lane");
const temporalOrder=makeWorkOrder({root,episode,jobId,stage:"S15",type:"REVIEW_TEMPORAL_CANDIDATE",inputs:{beat:"route-temporal"},dependencies:[],allowedCapabilities:["temporal-video-review"],completionContract:{validation:"gemini-live-temporal-review-v1"},attemptPolicy:{maxAttempts:1}});
ensureWorkOrders({root,episode,jobId,orders:[temporalOrder]});
const temporalLanes=[...routeLanes,{tierId:"gemini-3.1-flash-live-preview",laneId:"gemini-live",qualificationStatus:"qualified",healthy:true,transmissionAuthorized:true}];
assert.equal(planWorkOrderRoute({root,order:temporalOrder,availableLanes:temporalLanes}).route.tierId,"gemini-3.1-flash-live-preview","temporal work must select a qualified temporal lane");
assert.equal(planWorkOrderRoute({root,order:reviewOrder,availableLanes:[{tierId:"gemma-4-26b",laneId:"gemma-denied",qualificationStatus:"qualified",healthy:true,transmissionAuthorized:false}]}).route.ok,false,"missing transmission authority must fail closed at route planning");
let observedRoute=null;
const ran=await runReadyWorkOrders({root,episode,jobId,policy:{routing:{maxParallelByResource:{"cpu-light":2,"cheap-llm-text":2}},classes:{}},availableLanes:[...routeLanes,{tierId:"gemini-3.1-flash-live-preview",laneId:"gemini-live",qualificationStatus:"qualified",healthy:true,transmissionAuthorized:true}],worker:async (order,route)=>{observedRoute=route;return {ok:true,orderId:order.id,evidence:["evidence/result.json"]};}});
assert.equal(ran.status,"complete","ready work orders execute through the existing worker DAG");
assert(observedRoute && observedRoute.authorityMinted===false,"workers receive a route plan without authority minting");
assert.equal(loadWorkOrderStore({root,episode,jobId}).orders[runnable.id].status,WorkOrderState.COMPLETED,"DAG completion is reconciled into durable state");

const deniedRoot=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-route-denied-"));
fs.mkdirSync(path.join(deniedRoot,"build","config"),{recursive:true});
fs.copyFileSync(path.join(process.cwd(),"build","config","free_first_routing.json"),path.join(deniedRoot,"build","config","free_first_routing.json"));
const denied=makeWorkOrder({root:deniedRoot,episode,jobId:"denied-job",stage:"S15",type:"REVIEW_CANDIDATE",inputs:{beat:"denied"},dependencies:[],allowedCapabilities:["multimodal-review"],completionContract:{validation:"media-review-v4"},attemptPolicy:{maxAttempts:1}});
ensureWorkOrders({root:deniedRoot,episode,jobId:"denied-job",orders:[denied]});
let workerCalls=0;
const deniedRun=await runReadyWorkOrders({root:deniedRoot,episode,jobId:"denied-job",policy:{routing:{maxParallelByResource:{"cheap-llm-text":1}},classes:{}},availableLanes:[],worker:async()=>{workerCalls+=1;return {ok:true};}});
assert.equal(workerCalls,0,"route denial must not invoke the worker");
assert.equal(deniedRun.status,"deferred","route denial is a typed bounded defer");
assert.equal(loadWorkOrderStore({root:deniedRoot,episode,jobId:"denied-job"}).orders[denied.id].status,WorkOrderState.DEFERRED,"route denial is durable");
fs.rmSync(deniedRoot,{recursive:true,force:true});

const s15Root=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-s15-"));
const s15Plan=syncS15WorkOrders({root:s15Root,episode,jobId:"s15-job",batchHash:"b".repeat(64),sourceRefreshRows:[{name:"source_gap",provider:"pexels",queryHash:"q".repeat(64),query:"new source query",queryRole:"targeted-source-refresh"}],frontierPairs:[{name:"beat_one",candidateId:"provider:item"}],queues:{semantic:[{name:"semantic_one",normalizedReason:"SEMANTIC_FLOOR_FAILURE"}],assignmentConflict:[{name:"conflict_one",shortlistCandidateIds:["provider:item"]}]}});
assert.equal(Object.values(s15Plan.orders).length,5,"S15 sync creates source acquisition, materialization, review, semantic, and assignment work orders");
assert(Object.values(s15Plan.orders).some(order=>order.type==="MATERIALIZE_CANDIDATE"),"S15 frontier materialization is represented as a typed order");
assert(Object.values(s15Plan.orders).some(order=>order.type==="RESOLVE_ASSIGNMENT_CONFLICT"),"S15 assignment residual is represented as a typed order");
const sourceOrder=Object.values(s15Plan.orders).find(order=>order.type==="ACQUIRE_SOURCE_CANDIDATES");
assert(sourceOrder,"targeted source replenishment is represented as a durable acquisition order");
assert.deepEqual(sourceOrder.allowedCapabilities,["source-acquisition"],"source acquisition does not imply media transmission authority");
assert.equal(sourceOrder.transmissionAuthority,undefined,"source work orders never carry provider egress permission");
const frontierToken="s15-frontier-fixture-token";
const sealed=sealS15Frontier({root:s15Root,episode,jobId:"s15-job",batchHash:"b".repeat(64),frontierToken,reason:"typed-review-frontier-exhausted-v1"});
assert.equal(Object.values(sealed.orders).filter(order=>order.status===WorkOrderState.BLOCKED).length,5,"typed S15 exhaustion blocks every nonterminal order in the active batch");
assert.equal(readyWorkOrders({root:s15Root,episode,jobId:"s15-job",activeBatchHash:"b".repeat(64)}).length,0,"sealed S15 exhaustion leaves no ready work orders");
assert.equal(loadWorkOrderStore({root:s15Root,episode,jobId:"s15-job"}).frontierSeals.at(-1).token,frontierToken,"frontier seal records the explicit recovery token");
syncS15WorkOrders({root:s15Root,episode,jobId:"s15-job",batchHash:"b".repeat(64),frontierPairs:[{name:"beat_one",candidateId:"provider:item"}],queues:{semantic:[{name:"semantic_one"}],assignmentConflict:[{name:"conflict_one"}]}});
assert.equal(readyWorkOrders({root:s15Root,episode,jobId:"s15-job",activeBatchHash:"b".repeat(64)}).length,0,"syncing the same sealed batch cannot reactivate work without a new recovery token");
assert.throws(()=>syncS15WorkOrders({root:s15Root,episode,jobId:"s15-job",batchHash:"b".repeat(64),recoveryToken:frontierToken,queues:{semantic:[{name:"same-token"}]}}),/new recovery token/,"reusing the exhausted token cannot reactivate a sealed batch");
const workflowRoot=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-workflow-"));
const workflowPlan=syncWorkflowWorkOrders({root:workflowRoot,episode,jobId:"workflow-job",stage:"S19",workflow:[{id:"music",kind:"audio-worker",packageScript:"run:music"},{id:"sfx",kind:"audio-worker",packageScript:"run:sfx"}]});
const workflowOrders=Object.values(workflowPlan.orders);
assert.equal(workflowOrders.length,2,"cross-stage workflow units are persisted as typed orders");
assert.equal(workflowOrders[0].type,"RUN_STAGE_WORKFLOW","workflow order uses the generic execution type");
assert.deepEqual(workflowOrders[1].dependencies,[workflowOrders[0].id],"workflow order dependencies preserve declared sequence");
const recoveryWorkflow=syncWorkflowWorkOrders({root:workflowRoot,episode,jobId:"workflow-job",stage:"S19",recoveryToken:"s15-recovery-new-token",workflow:[{id:"music",kind:"audio-worker",packageScript:"run:music"},{id:"sfx",kind:"audio-worker",packageScript:"run:sfx"}]});
assert.notEqual(Object.values(recoveryWorkflow.orders).find(order=>order.inputs?.stepId==="music"&&order.inputs?.recoveryToken==="s15-recovery-new-token")?.id,workflowOrders[0].id,"a new explicit recovery token creates a distinct workflow identity");

const s06WorkflowRoot=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-s06-")),s06Job="s06-selective-job";
const s06Put=(relative,value)=>{const file=path.join(s06WorkflowRoot,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);};
s06Put("scripts/"+episode+"/script.md","Narration revision one.\n");
s06Put("research/"+episode+"/evidence_queries.json","{\"items\":[]}\n");
s06Put("research/"+episode+"/evidence_research.json","{\"results\":[]}\n");
const s06Workflow=[
  {id:"author-evidence-queries",kind:"author",packageScript:"query-plan",inputs:["scripts/"+episode+"/script.md"]},
  {id:"research-evidence",kind:"producer",packageScript:"research",args:["--input","research/"+episode+"/evidence_queries.json"]},
  {id:"author-script-evidence",kind:"author",packageScript:"script",inputs:["scripts/"+episode+"/script.md","research/"+episode+"/evidence_research.json"]},
];
const completeS06Workflow=(job,orders)=>{
  for(const order of orders){
    const owner="s06-workflow-fixture";
    claimWorkOrder({root:s06WorkflowRoot,episode,jobId:job,id:order.id,owner});
    completeWorkOrder({root:s06WorkflowRoot,episode,jobId:job,id:order.id,owner,result:{ok:true}});
  }
};
const s06Initial=syncWorkflowWorkOrders({root:s06WorkflowRoot,episode,jobId:s06Job,stage:"S06",workflow:s06Workflow});
completeS06Workflow(s06Job,Object.values(s06Initial.orders));
const formattingRetry={kind:"s06-authoring-input-drift",id:crypto.createHash("sha256").update("s06-formatting-retry").digest("hex"),reason:"repair authored package formatting"};
const s06FormattingReuse=syncWorkflowWorkOrders({root:s06WorkflowRoot,episode,jobId:s06Job,stage:"S06",workflow:s06Workflow,retryCause:formattingRetry});
const s06FormattingOrders=Object.values(s06FormattingReuse.orders).filter(order=>order.inputs?.workflowRetry?.id===formattingRetry.id);
assert(s06FormattingOrders.length===s06Workflow.length&&s06FormattingOrders.every(order=>order.status===WorkOrderState.COMPLETED&&order.reusedFromOrderId),
  "a formatting-only author retry preserves every completed S06 step whose declared input identity remains current");

const s06SelectiveJob="s06-selective-step-job";
const s06SelectiveInitial=syncWorkflowWorkOrders({root:s06WorkflowRoot,episode,jobId:s06SelectiveJob,stage:"S06",workflow:s06Workflow});
completeS06Workflow(s06SelectiveJob,Object.values(s06SelectiveInitial.orders));
s06Put("research/"+episode+"/evidence_queries.json","{\"items\":[{\"query\":\"revised source query\"}]}\n");
const selectiveDrift={kind:"s06-authoring-input-drift",id:crypto.createHash("sha256").update("s06-research-input-drift").digest("hex"),reason:"evidence query input changed"};
const s06SelectivePlan=syncWorkflowWorkOrders({root:s06WorkflowRoot,episode,jobId:s06SelectiveJob,stage:"S06",workflow:s06Workflow,retryCause:selectiveDrift});
const s06SelectiveOrders=Object.values(s06SelectivePlan.orders).filter(order=>order.inputs?.workflowRetry?.id===selectiveDrift.id),
  s06SelectiveByStep=new Map(s06SelectiveOrders.map(order=>[order.inputs.stepId,order]));
assert.equal(s06SelectiveOrders.length,s06Workflow.length,"step-level S06 drift publishes the full replacement DAG");
assert.equal(s06SelectiveByStep.get("author-evidence-queries").status,WorkOrderState.COMPLETED,"an unchanged authored query step is reused");
assert(s06SelectiveByStep.get("author-evidence-queries").reusedFromOrderId,"reused S06 query step proves its completed predecessor");
assert(s06SelectiveOrders.filter(order=>["research-evidence","author-script-evidence"].includes(order.inputs.stepId)).every(order=>order.status!==WorkOrderState.COMPLETED&&!order.reusedFromOrderId),
  "a changed research input invalidates that research step and only its dependent authoring step");

const s06ChangedJob="s06-input-change-job";
const s06ChangedInitial=syncWorkflowWorkOrders({root:s06WorkflowRoot,episode,jobId:s06ChangedJob,stage:"S06",workflow:s06Workflow});
completeS06Workflow(s06ChangedJob,Object.values(s06ChangedInitial.orders));
s06Put("scripts/"+episode+"/script.md","Narration revision two.\n");
const changedInputRetry={kind:"input-change",id:crypto.createHash("sha256").update("s06-input-retry").digest("hex"),reason:"script input changed"};
const s06ChangedPlan=syncWorkflowWorkOrders({root:s06WorkflowRoot,episode,jobId:s06ChangedJob,stage:"S06",workflow:s06Workflow,retryCause:changedInputRetry});
const s06ChangedOrders=Object.values(s06ChangedPlan.orders).filter(order=>order.inputs?.workflowRetry?.id===changedInputRetry.id);
assert(s06ChangedOrders.length===s06Workflow.length&&s06ChangedOrders.every(order=>order.status!==WorkOrderState.COMPLETED&&!order.reusedFromOrderId),
  "a changed narration input invalidates the S06 query, research, and authored-package chain");
fs.rmSync(s06WorkflowRoot,{recursive:true,force:true});

// A sealed S15 frontier must heal stale pre-seal S12-S14 workflow rows atomically. This
// mirrors the live store's nine ready plus two pending rows and preserves only an explicit
// post-seal workflow carrying a genuinely new recovery token.
const lifecycleRoot=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-frontier-lifecycle-"));
const lifecycleJob="lifecycle-job", lifecycleBatch="c".repeat(64);
const staleStages=["S12","S13","S14","S14-targeted-source-refresh-artifacts-follow-up","S14-targeted-source-replenishment-artifacts","S14-targeted-source-replenishment-preflight","S14-targeted-source-replenishment-continuation-preflight","S14-targeted-source-replenishment-continuation-artifacts"];
for (const [index,stage] of staleStages.entries()) syncWorkflowWorkOrders({root:lifecycleRoot,episode,jobId:lifecycleJob,stage,workflow:[{id:`stale-${index}`,kind:"stage-worker",packageScript:`run:stale-${index}`}]});
syncWorkflowWorkOrders({root:lifecycleRoot,episode,jobId:lifecycleJob,stage:"S14-targeted-source-refresh-artifacts-follow-up",workflow:[{id:"chain-a",kind:"stage-worker",packageScript:"run:chain-a"},{id:"chain-b",kind:"stage-worker",packageScript:"run:chain-b"},{id:"chain-c",kind:"stage-worker",packageScript:"run:chain-c"}]});
syncS15WorkOrders({root:lifecycleRoot,episode,jobId:lifecycleJob,batchHash:lifecycleBatch,queues:{semantic:[{name:"frontier-sealed"}]}});
const preSealReady=readyWorkOrders({root:lifecycleRoot,episode,jobId:lifecycleJob});
assert.equal(preSealReady.filter(order=>order.type==="RUN_STAGE_WORKFLOW").length,9,"fixture reproduces nine ready stale workflow rows before the seal");
assert.equal(loadWorkOrderStore({root:lifecycleRoot,episode,jobId:lifecycleJob}).orders[Object.values(loadWorkOrderStore({root:lifecycleRoot,episode,jobId:lifecycleJob}).orders).find(order=>order.inputs?.stepId==="chain-b")?.id].status,WorkOrderState.PENDING,"fixture retains two pending stale workflow rows before the seal");
const lifecycleToken="s15-frontier-lifecycle-token";
let lifecycleSealed=sealS15Frontier({root:lifecycleRoot,episode,jobId:lifecycleJob,batchHash:lifecycleBatch,frontierToken:lifecycleToken,reason:"typed-review-frontier-exhausted-v1"});
let lifecycleStore=loadWorkOrderStore({root:lifecycleRoot,episode,jobId:lifecycleJob});
const staleRows=Object.values(lifecycleStore.orders).filter(order=>order.type==="RUN_STAGE_WORKFLOW" && /^(?:S12|S13|S14)(?:-|$)/.test(order.stage));
assert.equal(staleRows.length,11,"fixture contains the full eleven-row stale workflow frontier");
assert(staleRows.every(order=>order.status===WorkOrderState.BLOCKED && order.failure?.classification==="superseded-by-s15-frontier-seal"),"the S15 seal supersedes all pre-seal S12-S14 workflow rows with a typed failure");
assert.equal(lifecycleSealed.frontierSeals.at(-1).readyCount,0,"sealed frontier readyCount excludes stale non-S15 workflow rows");
assert.equal(readyWorkOrders({root:lifecycleRoot,episode,jobId:lifecycleJob}).filter(order=>order.type==="RUN_STAGE_WORKFLOW").length,0,"stale workflow rows never re-enter the generic ready queue");
// Same-token sealing is idempotent but still reconciles a store written by the older revision.
const legacyStore=loadWorkOrderStore({root:lifecycleRoot,episode,jobId:lifecycleJob});
const legacyId=staleRows[0].id;
legacyStore.orders[legacyId].status=WorkOrderState.READY;
legacyStore.orders[legacyId].failure=null;
fs.writeFileSync(workOrderPath(lifecycleRoot,lifecycleJob),JSON.stringify(legacyStore));
lifecycleSealed=sealS15Frontier({root:lifecycleRoot,episode,jobId:lifecycleJob,batchHash:lifecycleBatch,frontierToken:lifecycleToken,reason:"typed-review-frontier-exhausted-v1"});
assert.equal(loadWorkOrderStore({root:lifecycleRoot,episode,jobId:lifecycleJob}).orders[legacyId].status,WorkOrderState.BLOCKED,"same-token reconciliation self-heals a stale pre-seal workflow");
const postSeal=syncWorkflowWorkOrders({root:lifecycleRoot,episode,jobId:lifecycleJob,stage:"S14-targeted-source-refresh-artifacts-follow-up",recoveryToken:"s15-frontier-new-recovery-token",workflow:[{id:"post-seal",kind:"stage-worker",packageScript:"run:post-seal"}]});
assert.equal(postSeal.orders[Object.values(postSeal.orders).find(order=>order.inputs?.stepId==="post-seal")?.id].status,WorkOrderState.READY,"post-seal workflow with a new recovery token remains admissible");
fs.rmSync(lifecycleRoot,{recursive:true,force:true});
const newerPlan=syncS15WorkOrders({root:workflowRoot,episode,jobId:"workflow-job",batchHash:"a".repeat(64),queues:{semantic:[{name:"old"}]}});
const oldId=Object.values(newerPlan.orders).find(order=>order.inputs?.beat==="old").id;
syncS15WorkOrders({root:workflowRoot,episode,jobId:"workflow-job",batchHash:"b".repeat(64),queues:{semantic:[{name:"new"}]}});
const superseded=loadWorkOrderStore({root:workflowRoot,episode,jobId:"workflow-job"});
assert.equal(superseded.orders[oldId].status,WorkOrderState.BLOCKED,"obsolete S15 batch orders are superseded before they can rerun");
assert(!readyWorkOrders({root:workflowRoot,episode,jobId:"workflow-job"}).some(order=>order.id===oldId),"obsolete S15 orders never re-enter the ready queue");

// A fresh exact S15 recovery generation is distinct from the sealed frontier.  It may
// consume only typed ambiguous-review/action-window allocations with explicit candidate ids;
// generic semantic/source queues and incomplete identity are rejected before any order is built.
const recoveryRoot=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-s15-recovery-generation-"));
const recoveryBatch="b".repeat(64), recoveryId=`S15R-${episode}-bb48198d-8539db52-6ddc62bc`, recoveryToken="s15-recovery-generation-token-v2", recoveryPurpose="candidate-review", recoveryDigest="6ddc62bcc3ef8b6d1ff6014f8f3c5b8e6c9da273f55a0f9fa79a2af64beb6688";
const recoveryQueues={ambiguousReview:[
  {name:"image_allocation",mediaType:"image",candidateIds:["img:two","img:one"],reason:"REVIEW_NOT_COMPLETED"},
  {name:"video_allocation",mediaType:"video",candidateIds:["vid:one"],reason:"REVIEW_NOT_COMPLETED"},
],actionWindow:[{name:"action_allocation",mediaType:"video",candidateIds:["vid:action"],reason:"ACTION_WINDOW_MISSING"}]};
const recoveryPlan=s15WorkOrderPlan({episode:episode,batchHash:recoveryBatch,recoveryId,recoveryToken,purpose:recoveryPurpose,frontierDigest:recoveryDigest,queues:recoveryQueues});
assert.equal(recoveryPlan.length,9,"exact recovery creates reconcile, artifact verification, three typed reviews, solve, attestation, S15 verification, and S16 apply");
assert.equal(recoveryPlan.filter(order=>order.type==="REVIEW_IMAGE_FRONTIER").length,1,"ambiguous image recovery is a typed per-allocation order");
assert.equal(recoveryPlan.filter(order=>order.type==="REVIEW_VIDEO_FRONTIER").length,1,"ambiguous video recovery is a typed per-allocation order");
assert.equal(recoveryPlan.filter(order=>order.type==="REVIEW_ACTION_WINDOW").length,1,"action-window recovery is a separate typed temporal order");
assert.equal(recoveryPlan.filter(order=>order.type==="RESOLVE_SEMANTIC_GAP"||order.type==="RESOLVE_ASSIGNMENT_CONFLICT"||order.type==="ACQUIRE_SOURCE_CANDIDATES").length,0,"exact recovery does not create generic replay work");
const recoveryReview=recoveryPlan.find(order=>order.inputs?.allocationId==="image_allocation");
assert.deepEqual(recoveryReview.inputs.candidateIds,["img:one","img:two"],"candidate frontier is canonicalized and remains exact");
assert.equal(recoveryReview.inputs.recoveryId,recoveryId,"recovery id is retained in immutable order inputs");
assert.equal(recoveryReview.inputs.recoveryToken,recoveryToken,"recovery token is retained in immutable order inputs");
assert.equal(recoveryReview.inputs.purpose,recoveryPurpose,"recovery purpose is retained in immutable order inputs");
assert.equal(recoveryReview.inputs.frontierDigest,recoveryDigest,"frontier digest is retained in immutable order inputs");
const reversedPlan=s15WorkOrderPlan({episode:episode,batchHash:recoveryBatch,recoveryId,recoveryToken,purpose:recoveryPurpose,frontierDigest:recoveryDigest,queues:{...recoveryQueues,ambiguousReview:[{...recoveryQueues.ambiguousReview[0],candidateIds:["img:one","img:two"]},...recoveryQueues.ambiguousReview.slice(1)]}});
assert.equal(reversedPlan.find(order=>order.inputs?.allocationId==="image_allocation").id,recoveryReview.id,"candidate ordering cannot change exact recovery identity");
const changedTokenPlan=s15WorkOrderPlan({episode:episode,batchHash:recoveryBatch,recoveryId,recoveryToken:"s15-recovery-generation-token-v3",purpose:recoveryPurpose,frontierDigest:recoveryDigest,queues:recoveryQueues});
assert.notEqual(changedTokenPlan.find(order=>order.inputs?.allocationId==="image_allocation").id,recoveryReview.id,"a new recovery token cannot collide with a prior generation id");
assert.throws(()=>s15WorkOrderPlan({episode:episode,batchHash:recoveryBatch,recoveryId,recoveryToken,purpose:recoveryPurpose,frontierDigest:recoveryDigest,queues:{...recoveryQueues,semantic:[{name:"generic"}]}}),/generic review queues/,"generic queue widening fails closed");
assert.throws(()=>s15WorkOrderPlan({episode:episode,batchHash:recoveryBatch,recoveryId,recoveryToken,purpose:recoveryPurpose,frontierDigest:recoveryDigest,queues:{ambiguousReview:[{name:"missing-candidate-ids",mediaType:"image"}]}}),/exact candidate ids/,"missing exact candidate frontier fails closed");
assert.throws(()=>s15WorkOrderPlan({episode:episode,batchHash:recoveryBatch,recoveryId,recoveryToken,purpose:recoveryPurpose,frontierDigest:recoveryDigest,queues:{ambiguousReview:[{name:"wrong-batch",mediaType:"image",candidateIds:["img:one"],batchHash:"c".repeat(64)}]}}),/different batch/,"foreign batch allocations fail closed");
assert.throws(()=>s15WorkOrderPlan({episode:episode,batchHash:recoveryBatch,recoveryToken}),/requires recoveryId, recoveryToken, purpose, and frontierDigest together/,"partial recovery identity fails closed");
sealS15Frontier({root:recoveryRoot,episode:episode,jobId:"recovery-job",batchHash:recoveryBatch,frontierToken:"s15-old-frontier-token",reason:"typed-review-frontier-exhausted-v1"});
const recoveredStore=syncS15WorkOrders({root:recoveryRoot,episode:episode,jobId:"recovery-job",batchHash:recoveryBatch,recoveryId,recoveryToken,purpose:recoveryPurpose,frontierDigest:recoveryDigest,queues:recoveryQueues});
assert.equal(Object.values(recoveredStore.orders).filter(order=>order.inputs?.recoveryId===recoveryId).length,9,"new recovery generation is admitted only with a complete identity");
assert.throws(()=>syncS15WorkOrders({root:recoveryRoot,episode:episode,jobId:"recovery-job",batchHash:recoveryBatch,recoveryId,recoveryToken:"s15-old-frontier-token",purpose:recoveryPurpose,frontierDigest:recoveryDigest,queues:recoveryQueues}),/new recovery token/,"sealed frontier token cannot be reused for a recovery generation");
assert.equal(readyWorkOrders({root:recoveryRoot,episode:episode,jobId:"recovery-job",activeBatchHash:recoveryBatch}).length,1,"only the exact recovery reconciler is initially ready");
fs.rmSync(recoveryRoot,{recursive:true,force:true});

// A sealed exact frontier supersedes every legacy/generic S15 workflow row that lacks the
// current immutable recovery identity, including rows carrying a foreign recovery token.  The
// typed continuation remains the sole runnable entry point and no generic/adaptive replay is
// recreated on a later sync or restart boundary.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "work-orders-s15-generic-supersession-"));
  const batchHash = "d".repeat(64), oldToken = "s15-frontier-generic-supersession";
  syncWorkflowWorkOrders({root, episode:episode, jobId:"supersession-job", stage:"S15", workflow:[{id:"generic-no-frontier", kind:"provider-review", packageScript:"media:review:llm"}]});
  syncWorkflowWorkOrders({root, episode:episode, jobId:"supersession-job", stage:"S15", recoveryToken:"foreign-recovery-token", workflow:[{id:"generic-foreign-token", kind:"provider-review", packageScript:"media:review:llm"}]});
  assert.equal(readyWorkOrders({root, episode:episode, jobId:"supersession-job"}).filter(order=>order.type==="RUN_STAGE_WORKFLOW").length, 2, "legacy S15 workflow fixture starts runnable before exact frontier sealing");
  sealS15Frontier({root, episode:episode, jobId:"supersession-job", batchHash, frontierToken:oldToken, reason:"typed-review-frontier-exhausted-v1"});
  let store = loadWorkOrderStore({root, episode:episode, jobId:"supersession-job"});
  const genericRows = Object.values(store.orders).filter(order=>order.type==="RUN_STAGE_WORKFLOW" && order.stage==="S15");
  assert.equal(genericRows.length, 2, "fixture contains both missing-identity and foreign-token generic S15 rows");
  assert(genericRows.every(order=>order.status===WorkOrderState.BLOCKED && order.failure?.classification==="superseded-by-exact-frontier"), "sealed exact frontier fail-closes every stale generic S15 workflow row with one typed reason");
  assert.equal(readyWorkOrders({root, episode:episode, jobId:"supersession-job", activeBatchHash:batchHash}).filter(order=>order.type==="RUN_STAGE_WORKFLOW").length, 0, "stale generic S15 workflow rows never re-enter the ready queue");

  const continuationBatch = batchHash, continuationId = `S15R-${episode}-cc48198d-8539db52-6ddc62bc`, continuationToken = "s15-recovery-generic-supersession-v2", continuationDigest = "e".repeat(64);
  syncS15WorkOrders({root, episode:episode, jobId:"supersession-job", batchHash:continuationBatch, recoveryId:continuationId, recoveryToken:continuationToken, purpose:"candidate-review", frontierDigest:continuationDigest, queues:{ambiguousReview:[{name:"exact-image", mediaType:"image", candidateIds:["img:exact"], reason:"REVIEW_NOT_COMPLETED"}]}});
  const ready = readyWorkOrders({root, episode:episode, jobId:"supersession-job", activeBatchHash:continuationBatch});
  assert.equal(ready.length, 1, "exact S15 continuation has one runnable reconciler after generic rows are superseded");
  assert.equal(ready[0].type, "RECONCILE_S15_RECOVERY", "exact current continuation remains the typed runnable entry point");
  assert.equal(ready[0].inputs.recoveryToken, continuationToken, "runnable reconciler is bound to the current recovery token");
  const exactWorkflow = syncWorkflowWorkOrders({
    root,
    episode:episode,
    jobId:"supersession-job",
    stage:"S15",
    recoveryToken: continuationToken,
    recoveryIdentity: {
      batchHash: continuationBatch,
      recoveryId: continuationId,
      recoveryToken: continuationToken,
      purpose:"candidate-review",
      frontierDigest: continuationDigest,
    },
    workflow:[{id:"exact-frontier-review", kind:"provider-review", packageScript:"media:review:llm"}],
  });
  const exactWorkflowRow = Object.values(exactWorkflow.orders).find(order => order.inputs?.stepId === "exact-frontier-review");
  assert.equal(exactWorkflowRow.status, WorkOrderState.READY, "identity-bound exact workflow wrapper remains runnable beside the typed DAG");
  assert.equal(exactWorkflowRow.inputs.recoveryId, continuationId, "exact workflow wrapper carries the recovery id");
  assert.equal(exactWorkflowRow.inputs.frontierDigest, continuationDigest, "exact workflow wrapper carries the frontier digest");
  syncWorkflowWorkOrders({root, episode:episode, jobId:"supersession-job", stage:"S15", workflow:[{id:"post-seal-generic", kind:"provider-review", packageScript:"media:review:llm"}]});
  store = loadWorkOrderStore({root, episode:episode, jobId:"supersession-job"});
  const allGeneric = Object.values(store.orders).filter(order=>order.type==="RUN_STAGE_WORKFLOW" && /^S15(?:-|$)/.test(order.stage));
  const exactRows = allGeneric.filter(order => order.inputs?.recoveryId === continuationId && order.inputs?.recoveryToken === continuationToken);
  const genericRowsAfter = allGeneric.filter(order => !exactRows.includes(order));
  assert(genericRowsAfter.every(order=>order.status===WorkOrderState.BLOCKED && order.failure?.classification==="superseded-by-exact-frontier"), "post-seal generic sync cannot reopen adaptive S15 replay");
  assert(exactRows.some(order => order.status === WorkOrderState.READY), "restart reconciliation preserves the identity-bound exact workflow wrapper");
  fs.rmSync(root, {recursive:true, force:true});
}

// A current exact S15 workflow wrapper that failed after its package boundary is reclaimable once
// under the same immutable identity.  Its dependent wrapper is reopened only as pending; it
// becomes ready after the reclaimed parent completes.  Foreign/generic rows are not part of this
// bridge and remain covered by the supersession fixture above.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "work-orders-s15-exact-reclaim-"));
  const batchHash = "f".repeat(64), sealedToken = "s15-frontier-exact-reclaim-sealed";
  const recoveryId = "S15R-EP742-ff48198d-8539db52-6ddc62bc";
  const recoveryToken = "s15-recovery-exact-workflow-reclaim-v2", frontierDigest = "1".repeat(64);
  sealS15Frontier({root, episode:episode, jobId:"exact-reclaim-job", batchHash, frontierToken:sealedToken, reason:"typed-review-frontier-exhausted-v1"});
  const identity = {batchHash, recoveryId, recoveryToken, purpose:"candidate-review", frontierDigest};
  let store = syncWorkflowWorkOrders({
    root,
    episode:episode,
    jobId:"exact-reclaim-job",
    stage:"S15",
    recoveryToken,
    recoveryIdentity:identity,
    workflow:[
      {id:"exact-reclaim-parent", kind:"provider-review", packageScript:"media:review:llm"},
      {id:"exact-reclaim-child", kind:"provider-review", packageScript:"media:review:llm"},
    ],
  });
  const parent = Object.values(store.orders).find(order => order.inputs?.stepId === "exact-reclaim-parent");
  const child = Object.values(store.orders).find(order => order.inputs?.stepId === "exact-reclaim-child");
  assert.equal(parent.status, WorkOrderState.READY, "exact current workflow parent starts runnable");
  assert.equal(child.status, WorkOrderState.PENDING, "exact dependent wrapper waits for its parent");
  claimWorkOrder({root, episode:episode, jobId:"exact-reclaim-job", id:parent.id, owner:"exact-reclaim-worker"});
  failWorkOrder({root, episode:episode, jobId:"exact-reclaim-job", id:parent.id, owner:"exact-reclaim-worker", classification:"workflow-step-failed", message:"workflow step exited before durable completion"});
  store = loadWorkOrderStore({root, episode:episode, jobId:"exact-reclaim-job"});
  assert.equal(store.orders[parent.id].status, WorkOrderState.FAILED, "fixture records the failed exact wrapper");
  assert.equal(store.orders[child.id].status, WorkOrderState.BLOCKED, "failed exact parent blocks its dependent before reclaim");
  store = syncWorkflowWorkOrders({root, episode:episode, jobId:"exact-reclaim-job", stage:"S15", recoveryToken, recoveryIdentity:identity, workflow:[{id:"exact-reclaim-parent", kind:"provider-review", packageScript:"media:review:llm"},{id:"exact-reclaim-child", kind:"provider-review", packageScript:"media:review:llm"}]});
  assert.equal(store.orders[parent.id].status, WorkOrderState.READY, "same exact recovery identity reclaims the failed wrapper");
  assert.equal(store.orders[parent.id].attempts, 1, "reclaim preserves the bounded attempt count");
  assert.equal(store.orders[child.id].status, WorkOrderState.PENDING, "reclaim reopens only the exact dependent projection");
  assert.equal(store.history.filter(event => event.event === "exact-workflow-reclaimed" && event.orderId === parent.id).length, 1, "reclaim is recorded exactly once");
  store = syncWorkflowWorkOrders({root, episode:episode, jobId:"exact-reclaim-job", stage:"S15", recoveryToken, recoveryIdentity:identity, workflow:[{id:"exact-reclaim-parent", kind:"provider-review", packageScript:"media:review:llm"},{id:"exact-reclaim-child", kind:"provider-review", packageScript:"media:review:llm"}]});
  assert.equal(store.history.filter(event => event.event === "exact-workflow-reclaimed" && event.orderId === parent.id).length, 1, "restart cannot amplify exact wrapper reclaim");
  claimWorkOrder({root, episode:episode, jobId:"exact-reclaim-job", id:parent.id, owner:"exact-reclaim-worker-2"});
  completeWorkOrder({root, episode:episode, jobId:"exact-reclaim-job", id:parent.id, owner:"exact-reclaim-worker-2", result:{ok:true}});
  assert.equal(readyWorkOrders({root, episode:episode, jobId:"exact-reclaim-job"}).some(order => order.id === child.id), true, "reclaimed exact child becomes runnable only after parent completion");
  fs.rmSync(root, {recursive:true, force:true});
}

// A current exact wrapper that exhausted its bounded budget only through typed deferrals may be
// reclaimed once. The reclaim preserves the immutable max-attempt policy but exposes exactly one
// final claim; foreign/semantic terminal failures and a second exhaustion remain terminal.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "work-orders-s15-exact-defer-reclaim-"));
  const batchHash = "e".repeat(64), sealedToken = "s15-frontier-exact-defer-sealed";
  const identity = {
    batchHash,
    recoveryId: "S15R-EP742-ee48198d-8539db52-6ddc62bc",
    recoveryToken: "s15-recovery-exact-defer-reclaim-v2",
    purpose: "candidate-review",
    frontierDigest: "2".repeat(64),
  };
  sealS15Frontier({root, episode:episode, jobId:"exact-defer-reclaim-job", batchHash, frontierToken:sealedToken, reason:"typed-review-frontier-exhausted-v1"});
  let store = syncWorkflowWorkOrders({
    root,
    episode:episode,
    jobId:"exact-defer-reclaim-job",
    stage:"S15",
    recoveryToken:identity.recoveryToken,
    recoveryIdentity:identity,
    workflow:[{id:"exact-defer-parent", kind:"provider-review", packageScript:"media:review:llm"}],
  });
  const parent = Object.values(store.orders).find(order => order.inputs?.stepId === "exact-defer-parent");
  assert.equal(parent.status, WorkOrderState.READY, "typed-deferral exact wrapper starts runnable");
  claimWorkOrder({root, episode:episode, jobId:"exact-defer-reclaim-job", id:parent.id, owner:"exact-defer-worker-1"});
  deferWorkOrder({root, episode:episode, jobId:"exact-defer-reclaim-job", id:parent.id, owner:"exact-defer-worker-1", nextEligibleAt:"2000-01-01T00:00:00.000Z", reason:"provider cooldown"});
  claimWorkOrder({root, episode:episode, jobId:"exact-defer-reclaim-job", id:parent.id, owner:"exact-defer-worker-2"});
  deferWorkOrder({root, episode:episode, jobId:"exact-defer-reclaim-job", id:parent.id, owner:"exact-defer-worker-2", nextEligibleAt:"2000-01-01T00:00:00.000Z", reason:"provider cooldown"});
  store = loadWorkOrderStore({root, episode:episode, jobId:"exact-defer-reclaim-job"});
  assert.equal(store.orders[parent.id].status, WorkOrderState.FAILED, "two expired typed deferrals terminalize the wrapper");
  assert.equal(store.orders[parent.id].failure.classification, "attempt-exhausted", "typed deferral exhaustion remains typed before reclaim");
  assert.equal(store.history.filter(event => event.event === "deferred" && event.orderId === parent.id).length, 2, "history proves both attempts were deferrals");
  store = syncWorkflowWorkOrders({
    root,
    episode:episode,
    jobId:"exact-defer-reclaim-job",
    stage:"S15",
    recoveryToken:identity.recoveryToken,
    recoveryIdentity:identity,
    workflow:[{id:"exact-defer-parent", kind:"provider-review", packageScript:"media:review:llm"}],
  });
  assert.equal(store.orders[parent.id].status, WorkOrderState.READY, "same exact identity reclaims only typed-deferral exhaustion");
  assert.equal(store.orders[parent.id].attempts, 1, "reclaim exposes one final bounded claim");
  assert.equal(store.orders[parent.id].attemptPolicy.maxAttempts, 2, "reclaim does not mutate the immutable attempt policy");
  assert.equal(store.orders[parent.id].failure.reclaimReason, "typed-deferral-attempt-exhausted", "reclaim reason is durable and typed");
  assert.equal(store.history.filter(event => event.event === "exact-workflow-reclaimed" && event.orderId === parent.id).length, 1, "typed-deferral reclaim is recorded once");
  store = syncWorkflowWorkOrders({
    root,
    episode:episode,
    jobId:"exact-defer-reclaim-job",
    stage:"S15",
    recoveryToken:identity.recoveryToken,
    recoveryIdentity:identity,
    workflow:[{id:"exact-defer-parent", kind:"provider-review", packageScript:"media:review:llm"}],
  });
  assert.equal(store.orders[parent.id].status, WorkOrderState.READY, "restart leaves the one-time reclaimed wrapper runnable without amplification");
  assert.equal(store.orders[parent.id].attempts, 1, "restart does not reset or expand the final bounded claim");
  claimWorkOrder({root, episode:episode, jobId:"exact-defer-reclaim-job", id:parent.id, owner:"exact-defer-worker-final"});
  completeWorkOrder({root, episode:episode, jobId:"exact-defer-reclaim-job", id:parent.id, owner:"exact-defer-worker-final", result:{ok:true}});
  assert.equal(loadWorkOrderStore({root, episode:episode, jobId:"exact-defer-reclaim-job"}).orders[parent.id].status, WorkOrderState.COMPLETED, "the final bounded claim completes normally");
  fs.rmSync(root, {recursive:true, force:true});
}

// A launcher/validator failure before egress retries the exact source generation once. The
// dependent frontier reopens, the immutable source identity is preserved, and the same failure
// fingerprint cannot obtain a third attempt.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "work-orders-pre-egress-source-"));
  const batchHash = "f".repeat(64), recoveryId = "S15R-EP742-pre-egress-source-identity", recoveryToken = "s15-recovery-pre-egress-source-v1", purpose = "targeted-source-replenishment", frontierDigest = "1".repeat(64);
  const identity = {batchHash, recoveryId, recoveryToken, purpose, frontierDigest};
  const source = makeWorkOrder({root, episode:episode, jobId:"pre-egress-job", stage:"S15", type:"ACQUIRE_SOURCE_CANDIDATES", inputs:{...identity, sourceWorkId:"S15D-PRE-EGRESS-1", requirementId:"singleton:pre-egress", allocationId:"pre-egress", allocationIds:["pre-egress"], provider:"brandfetch", query:"example.com", queryKind:"domain", operation:"brand-domain-lookup", endpoint:"https://api.brandfetch.io/v2/brands/domain/{domain}", strategyFingerprint:"a".repeat(64), strategy:"free-first-brandfetch-querykind-domain-final", cycle:2, mediaType:"image", maxResults:20, adaptiveWidening:false, fullCandidateBatchForbidden:true, networkAllowed:false, transmissionOpened:false, providerCalls:0}, dependencies:[], allowedCapabilities:["targeted-source-replenishment"], completionContract:{validation:"s15-deficiency-source-query-v1", exactSourceQueryRequired:true}, attemptPolicy:{maxAttempts:1}});
  const frontier = makeWorkOrder({root, episode:episode, jobId:"pre-egress-job", stage:"S15", type:"BUILD_S15_NEW_ONLY_REVIEW_FRONTIER", inputs:{...identity, sourceWorkIds:[source.inputs.sourceWorkId], exactNewOnly:true, fullCandidateBatchForbidden:true, historicalAllocationsForbidden:true, adaptiveWidening:false}, dependencies:[source.id], allowedCapabilities:["s15-new-only-frontier-builder"], completionContract:{validation:"s15-new-only-review-frontier-v1", exactSourceResultsRequired:true}, attemptPolicy:{maxAttempts:1}});
  ensureWorkOrders({root, episode:episode, jobId:"pre-egress-job", recoveryToken, orders:[source, frontier]});
  claimWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:source.id, owner:"pre-egress-worker"});
  failWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:source.id, owner:"pre-egress-worker", recoveryToken, classification:"engine-not-ready", message:"history:candidates launch failed [NPM_EXECPATH_UNAVAILABLE]"});
  let store = loadWorkOrderStore({root, episode:episode, jobId:"pre-egress-job"});
  assert.equal(store.orders[source.id].status, WorkOrderState.FAILED, "pre-egress fixture starts with a typed source failure");
  assert.equal(store.orders[frontier.id].status, WorkOrderState.BLOCKED, "failed source blocks only its exact frontier dependent");
  const fingerprint = "b".repeat(64);
  store = requeuePreEgressSourceWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:source.id, recoveryToken, providerCalls:0, networkRequests:0, externalSideEffect:false, fingerprint, classification:"pre-egress-retryable", message:"launcher unavailable before provider dispatch"});
  assert.equal(store.orders[source.id].status, WorkOrderState.READY, "zero-egress source failure reopens the same immutable work order");
  assert.equal(store.orders[source.id].attempts, 0, "pre-egress retry does not consume the provider attempt budget");
  assert.equal(store.orders[frontier.id].status, WorkOrderState.PENDING, "exact frontier dependent reopens without broad replay");
  assert.equal(store.history.filter(event => event.event === "pre-egress-requeued" && event.orderId === source.id).length, 1, "pre-egress retry is durably recorded once");
  assert.throws(() => requeuePreEgressSourceWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:source.id, recoveryToken, providerCalls:0, networkRequests:0, externalSideEffect:false, fingerprint, classification:"pre-egress-retryable", message:"launcher unavailable before provider dispatch"}), /fingerprint already consumed/, "the same pre-egress fingerprint cannot loop a third attempt");
  claimWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:source.id, owner:"pre-egress-worker-final", recoveryToken});
  completeWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:source.id, owner:"pre-egress-worker-final", recoveryToken, result:{kind:"source-dispatch-ready"}});

  // The circuit is keyed to the complete immutable strategy envelope. A materially different
  // strategy gets its own bounded opportunity even when it targets the same recovery frontier.
  const loopJobId = "pre-egress-loop-job";
  const loopSource = makeWorkOrder({root, episode:episode, jobId:loopJobId, stage:"S15", type:"ACQUIRE_SOURCE_CANDIDATES", inputs:{...source.inputs}, dependencies:[], allowedCapabilities:["targeted-source-replenishment"], completionContract:{validation:"s15-deficiency-source-query-v1", exactSourceQueryRequired:true}, attemptPolicy:{maxAttempts:1}});
  ensureWorkOrders({root, episode:episode, jobId:loopJobId, recoveryToken, orders:[loopSource]});
  claimWorkOrder({root, episode:episode, jobId:loopJobId, id:loopSource.id, owner:"pre-egress-loop-worker-1", recoveryToken});
  failWorkOrder({root, episode:episode, jobId:loopJobId, id:loopSource.id, owner:"pre-egress-loop-worker-1", recoveryToken, classification:"engine-not-ready", message:"first loop launcher failure before provider dispatch"});
  store = requeuePreEgressSourceWorkOrder({root, episode:episode, jobId:loopJobId, id:loopSource.id, recoveryToken, providerCalls:0, networkRequests:0, externalSideEffect:false, fingerprint:"c".repeat(64), classification:"pre-egress-retryable", message:"first loop launcher unavailable before provider dispatch"});
  assert.equal(store.orders[loopSource.id].status, WorkOrderState.READY, "the same source strategy may consume its first bounded zero-yield requeue");
  claimWorkOrder({root, episode:episode, jobId:loopJobId, id:loopSource.id, owner:"pre-egress-loop-worker-2", recoveryToken});
  failWorkOrder({root, episode:episode, jobId:loopJobId, id:loopSource.id, owner:"pre-egress-loop-worker-2", recoveryToken, classification:"engine-not-ready", message:"second loop launcher failure before provider dispatch"});
  store = requeuePreEgressSourceWorkOrder({root, episode:episode, jobId:loopJobId, id:loopSource.id, recoveryToken, providerCalls:0, networkRequests:0, externalSideEffect:false, fingerprint:"d".repeat(64), classification:"pre-egress-retryable", message:"second loop launcher unavailable before provider dispatch"});
  assert.equal(store.orders[loopSource.id].status, WorkOrderState.READY, "the same source strategy may consume its second bounded zero-yield requeue");
  assert.equal(store.history.filter(event => event.event === "pre-egress-requeued" && event.orderId === loopSource.id).length, 2, "source strategy requeue history remains durable across distinct error fingerprints");
  assert.equal(Object.values(store.sourceStrategyRequeues || {}).includes(2), true, "source strategy retry count is persisted outside diagnostic history");
  const legacyStore = loadWorkOrderStore({root, episode:episode, jobId:loopJobId});
  delete legacyStore.sourceStrategyRequeues;
  fs.writeFileSync(workOrderPath(root, loopJobId), `${JSON.stringify(legacyStore, null, 2)}\n`);
  const compactionNoise = Array.from({length: 1100}, (_, index) => makeWorkOrder({root, episode:episode, jobId:loopJobId, stage:"S99", type:`COMPACTION_FIXTURE_${index}`, inputs:{index}, dependencies:[], allowedCapabilities:["deterministic"], completionContract:{validation:"fixture"}, attemptPolicy:{maxAttempts:1}}));
  ensureWorkOrders({root, episode:episode, jobId:loopJobId, recoveryToken, orders:compactionNoise});
  store = loadWorkOrderStore({root, episode:episode, jobId:loopJobId});
  assert.equal(store.history.some(event => event.event === "pre-egress-requeued" && event.orderId === loopSource.id), false, "fixture compaction removes old diagnostic retry events");
  assert.equal(Object.values(store.sourceStrategyRequeues || {}).includes(2), true, "legacy strategy circuit survives history compaction");
  claimWorkOrder({root, episode:episode, jobId:loopJobId, id:loopSource.id, owner:"pre-egress-loop-worker-3", recoveryToken});
  failWorkOrder({root, episode:episode, jobId:loopJobId, id:loopSource.id, owner:"pre-egress-loop-worker-3", recoveryToken, classification:"engine-not-ready", message:"third loop launcher failure before provider dispatch"});
  assert.throws(() => requeuePreEgressSourceWorkOrder({root, episode:episode, jobId:loopJobId, id:loopSource.id, recoveryToken, providerCalls:0, networkRequests:0, externalSideEffect:false, fingerprint:"e".repeat(64), classification:"pre-egress-retryable", message:"third loop launcher unavailable before provider dispatch"}), /strategy fingerprint exhausted/, "the same source strategy cannot obtain a third zero-yield requeue");

  const changedStrategy = makeWorkOrder({root, episode:episode, jobId:loopJobId, stage:"S15", type:"ACQUIRE_SOURCE_CANDIDATES", inputs:{...identity, sourceWorkId:source.inputs.sourceWorkId, requirementId:source.inputs.requirementId, allocationId:source.inputs.allocationId, allocationIds:source.inputs.allocationIds, provider:"open-license", query:"example license", queryKind:"keyword", operation:"search", endpoint:"https://api.open-license.example/search", strategyFingerprint:"c".repeat(64), strategy:"free-first-open-license-semantic-after-brandfetch-no-yield", cycle:3, mediaType:"image", maxResults:20, adaptiveWidening:false, fullCandidateBatchForbidden:true, networkAllowed:false, transmissionOpened:false, providerCalls:0}, dependencies:[], allowedCapabilities:["targeted-source-replenishment"], completionContract:{validation:"s15-deficiency-source-query-v1", exactSourceQueryRequired:true}, attemptPolicy:{maxAttempts:1}});
  store = ensureWorkOrders({root, episode:episode, jobId:loopJobId, recoveryToken, orders:[changedStrategy]});
  claimWorkOrder({root, episode:episode, jobId:loopJobId, id:changedStrategy.id, owner:"pre-egress-worker-changed", recoveryToken});
  failWorkOrder({root, episode:episode, jobId:loopJobId, id:changedStrategy.id, owner:"pre-egress-worker-changed", recoveryToken, classification:"engine-not-ready", message:"changed strategy launcher failure before provider dispatch"});
  store = requeuePreEgressSourceWorkOrder({root, episode:episode, jobId:loopJobId, id:changedStrategy.id, recoveryToken, providerCalls:0, networkRequests:0, externalSideEffect:false, fingerprint:"f".repeat(64), classification:"pre-egress-retryable", message:"changed strategy launcher unavailable before provider dispatch"});
  assert.equal(store.orders[changedStrategy.id].status, WorkOrderState.READY, "a materially different source strategy remains runnable");
  assert.equal(readyWorkOrders({root, episode:episode, jobId:"pre-egress-job"}).some(order => order.id === frontier.id), true, "the exact frontier becomes runnable after the retried source completes");
  claimWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:frontier.id, owner:"pre-egress-frontier-worker", recoveryToken});
  completeWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:frontier.id, owner:"pre-egress-frontier-worker", recoveryToken, result:{kind:"new-only-frontier"}});
  const materialization = makeWorkOrder({root, episode:episode, jobId:"pre-egress-job", stage:"S15", type:"MATERIALIZE_S15_DEFICIENCY_CANDIDATE", inputs:{...identity, allocationId:"pre-egress", candidateId:"brandfetch:pre-egress", sourceWorkId:source.inputs.sourceWorkId, queryHash:"c".repeat(64), reviewContract:"media-review-v4", newOnly:true, artifactHash:null, artifactPath:null}, dependencies:[frontier.id], allowedCapabilities:["artifact-materialization"], completionContract:{validation:"s15-deficiency-candidate-artifact-v1", exactFrontierRequired:true, artifactHashMayBeEstablished:true}, attemptPolicy:{maxAttempts:1}});
  ensureWorkOrders({root, episode:episode, jobId:"pre-egress-job", recoveryToken, orders:[materialization]});
  assert.equal(readyWorkOrders({root, episode:episode, jobId:"pre-egress-job"}).some(order => order.id === materialization.id), true, "the exact materialization unit becomes runnable after its frontier parent completes");
  claimWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:materialization.id, owner:"pre-egress-materialization-worker", recoveryToken});
  failWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:materialization.id, owner:"pre-egress-materialization-worker", recoveryToken, classification:"engine-not-ready", message:"history:strips gate validation stopped before package execution"});
  store = requeuePreEgressSourceWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:materialization.id, recoveryToken, providerCalls:0, networkRequests:0, externalSideEffect:false, fingerprint:"d".repeat(64), classification:"pre-egress-retryable", message:"history:strips gate validation stopped before package execution"});
  assert.equal(store.orders[materialization.id].status, WorkOrderState.READY, "zero-egress materialization failure reopens the same exact unit");
  assert.throws(() => requeuePreEgressSourceWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:materialization.id, recoveryToken, providerCalls:0, networkRequests:0, externalSideEffect:false, fingerprint:"d".repeat(64), classification:"pre-egress-retryable", message:"history:strips gate validation stopped before package execution"}), /fingerprint already consumed/, "the same materialization pre-egress fingerprint cannot loop a third attempt");
  claimWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:materialization.id, owner:"pre-egress-materialization-worker-final", recoveryToken});
  completeWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:materialization.id, owner:"pre-egress-materialization-worker-final", recoveryToken, result:{kind:"candidate-materialized", artifactHash:"e".repeat(64)}});
  assert.equal(loadWorkOrderStore({root, episode:episode, jobId:"pre-egress-job"}).orders[materialization.id].status, WorkOrderState.COMPLETED, "the retried exact materialization unit completes without a new recovery");
  const fallbackMaterialization = makeWorkOrder({root, episode:episode, jobId:"pre-egress-job", stage:"S15", type:"MATERIALIZE_S15_DEFICIENCY_CANDIDATE", inputs:{...identity, allocationId:"pre-egress", candidateId:"brandfetch:pre-egress-fallback", sourceWorkId:source.inputs.sourceWorkId, queryHash:"c".repeat(64), reviewContract:"media-review-v4", newOnly:true, artifactHash:null, artifactPath:null}, dependencies:[frontier.id], allowedCapabilities:["artifact-materialization"], completionContract:{validation:"s15-deficiency-candidate-artifact-v1", exactFrontierRequired:true, artifactHashMayBeEstablished:true}, attemptPolicy:{maxAttempts:1}});
  ensureWorkOrders({root, episode:episode, jobId:"pre-egress-job", recoveryToken, orders:[fallbackMaterialization]});
  claimWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:fallbackMaterialization.id, owner:"pre-egress-materialization-fallback", recoveryToken});
  failWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:fallbackMaterialization.id, owner:"pre-egress-materialization-fallback", recoveryToken, classification:"materialization-missing-artifact", message:"preview request returned no review artifact"});
  store = requeueExactMaterializationWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:fallbackMaterialization.id, recoveryToken, providerCalls:0, networkRequests:1, externalSideEffect:false, fingerprint:"f".repeat(64), message:"bounded direct-download fallback is available"});
  assert.equal(store.orders[fallbackMaterialization.id].status, WorkOrderState.READY, "one typed provider-response fallback reopens only the exact materialization unit");
  assert.throws(() => requeueExactMaterializationWorkOrder({root, episode:episode, jobId:"pre-egress-job", id:fallbackMaterialization.id, recoveryToken, providerCalls:0, networkRequests:1, externalSideEffect:false, fingerprint:"f".repeat(64), message:"bounded direct-download fallback is available"}), /retry already consumed/, "materialization fallback cannot amplify after its one retry");

  // A distinct pre-egress infrastructure failure (for example an expired media preflight)
  // may reopen the same sealed source unit without consuming the source-strategy circuit, but
  // it is independently capped at two outcomes and cannot become an unbounded retry loop.
  const infrastructureJobId = "pre-egress-infrastructure-job";
  const infrastructureSource = makeWorkOrder({root, episode:episode, jobId:infrastructureJobId, stage:"S15", type:"ACQUIRE_SOURCE_CANDIDATES", inputs:{...source.inputs}, dependencies:[], allowedCapabilities:["targeted-source-replenishment"], completionContract:{validation:"s15-deficiency-source-query-v1", exactSourceQueryRequired:true}, attemptPolicy:{maxAttempts:1}});
  ensureWorkOrders({root, episode:episode, jobId:infrastructureJobId, recoveryToken, orders:[infrastructureSource]});
  for (const [index, fingerprint] of [[1,"1".repeat(64)],[2,"2".repeat(64)]]) {
    const worker = `pre-egress-infrastructure-worker-${index}`;
    claimWorkOrder({root, episode:episode, jobId:infrastructureJobId, id:infrastructureSource.id, owner:worker, recoveryToken});
    failWorkOrder({root, episode:episode, jobId:infrastructureJobId, id:infrastructureSource.id, owner:worker, recoveryToken, classification:"media-preflight-required", message:`media preflight unavailable before source dispatch ${index}`});
    store = requeuePreEgressSourceWorkOrder({root, episode:episode, jobId:infrastructureJobId, id:infrastructureSource.id, recoveryToken, providerCalls:0, networkRequests:0, externalSideEffect:false, fingerprint, classification:"pre-egress-infrastructure-retryable", message:`media preflight refreshed after bounded infrastructure failure ${index}`, countStrategyAttempt:false});
    assert.equal(store.orders[infrastructureSource.id].status, WorkOrderState.READY, `bounded infrastructure retry ${index} reopens the same sealed source unit`);
  }
  assert.equal(Object.keys(store.sourceStrategyRequeues || {}).length, 0, "infrastructure retries do not consume the source-strategy circuit");
  claimWorkOrder({root, episode:episode, jobId:infrastructureJobId, id:infrastructureSource.id, owner:"pre-egress-infrastructure-worker-final", recoveryToken});
  failWorkOrder({root, episode:episode, jobId:infrastructureJobId, id:infrastructureSource.id, owner:"pre-egress-infrastructure-worker-final", recoveryToken, classification:"media-preflight-required", message:"third media preflight failure"});
  assert.throws(() => requeuePreEgressSourceWorkOrder({root, episode:episode, jobId:infrastructureJobId, id:infrastructureSource.id, recoveryToken, providerCalls:0, networkRequests:0, externalSideEffect:false, fingerprint:"3".repeat(64), classification:"pre-egress-infrastructure-retryable", message:"third media preflight failure", countStrategyAttempt:false}), /infrastructure retry exhausted/, "infrastructure failure cannot obtain a third bounded retry");
  fs.rmSync(root, {recursive:true, force:true});
}

// A stage retry gets a distinct immutable DAG generation. Completed steps are copied as
// completed checkpoints, terminal rows stay terminal, and each failed/blocked predecessor is
// linked to exactly one successor in the durable work-order ledger.
{
  const retryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "work-orders-workflow-retry-"));
  const retryJob = "workflow-retry-job";
  const workflow = [
    {id:"prepare",kind:"deterministic-producer",packageScript:"fixture:prepare"},
    {id:"run",kind:"stage-worker",packageScript:"fixture:run"},
    {id:"verify",kind:"deterministic-validator",packageScript:"fixture:verify"},
  ];
  const firstGeneration = syncWorkflowWorkOrders({root:retryRoot,episode,jobId:retryJob,stage:"S05",workflow});
  const oldRows = Object.values(firstGeneration.orders).filter(order=>order.stage==="S05" && order.type==="RUN_STAGE_WORKFLOW");
  const oldByStep = new Map(oldRows.map(order=>[order.inputs.stepId,order]));
  claimWorkOrder({root:retryRoot,episode,jobId:retryJob,id:oldByStep.get("prepare").id,owner:"workflow-prepare"});
  completeWorkOrder({root:retryRoot,episode,jobId:retryJob,id:oldByStep.get("prepare").id,owner:"workflow-prepare",result:{ok:true}});
  claimWorkOrder({root:retryRoot,episode,jobId:retryJob,id:oldByStep.get("run").id,owner:"workflow-run"});
  failWorkOrder({root:retryRoot,episode,jobId:retryJob,id:oldByStep.get("run").id,owner:"workflow-run",classification:"workflow-step-failed",message:"fixture stage failure"});

  const retryCause = {id:"a".repeat(64),kind:"input-change",reason:"S05 input fingerprint changed to fixture revision 2",details:{inputFingerprint:"e".repeat(64),attempt:1}};
  let retried = syncWorkflowWorkOrders({root:retryRoot,episode,jobId:retryJob,stage:"S05",workflow,retryCause});
  const newRows = Object.values(retried.orders).filter(order=>order.stage==="S05" && order.type==="RUN_STAGE_WORKFLOW" && order.inputs.workflowRetry?.id===retryCause.id);
  const newByStep = new Map(newRows.map(order=>[order.inputs.stepId,order]));
  assert.equal(newRows.length,3,"retry publishes one cause-bound order per workflow step");
  assert.notEqual(newByStep.get("run").id,oldByStep.get("run").id,"retry identity changes the failed stage order id");
  assert.equal(retried.orders[oldByStep.get("run").id].status,WorkOrderState.FAILED,"supersession never mutates a terminal predecessor back to open");
  assert.equal(newByStep.get("prepare").status,WorkOrderState.COMPLETED,"completed workflow work is reused as a new-generation checkpoint");
  assert.equal(newByStep.get("prepare").reusedFromOrderId,oldByStep.get("prepare").id,"reused order records its source checkpoint");
  assert.equal(newByStep.get("run").status,WorkOrderState.READY,"the replacement failed step is runnable after its reused dependency");
  assert.equal(newByStep.get("verify").status,WorkOrderState.PENDING,"later work waits on the replacement predecessor");
  const supersessions = retried.history.filter(event=>event.event==="workflow-order-superseded" && event.causeId===retryCause.id);
  assert.deepEqual(supersessions.map(event=>event.predecessorId).sort(),[oldByStep.get("run").id,oldByStep.get("verify").id].sort(),"ledger records failed and dependency-blocked predecessor IDs");
  assert(supersessions.every(event=>event.successorId && event.reason===retryCause.reason),"ledger binds each predecessor to its successor and retry reason");
  assert.equal(Object.values(retried.workflowRetryCauses).filter(row=>row.causeId===retryCause.id).length,1,"the retry cause is durably consumed once");
  assert.equal(Object.values(retried.workflowRetryCauses).find(row=>row.causeId===retryCause.id).causeDetails.inputFingerprint,retryCause.details.inputFingerprint,"retry ledger retains the exact fingerprint-bound cause");

  const repeated = syncWorkflowWorkOrders({root:retryRoot,episode,jobId:retryJob,stage:"S05",workflow,retryCause});
  assert.equal(Object.values(repeated.orders).filter(order=>order.inputs.workflowRetry?.id===retryCause.id).length,3,"same-cause restart resumes the already-published generation");
  assert.equal(repeated.history.filter(event=>event.event==="workflow-order-superseded" && event.causeId===retryCause.id).length,2,"same-cause restart does not duplicate supersession events");
  assert.throws(()=>syncWorkflowWorkOrders({root:retryRoot,episode,jobId:retryJob,stage:"S05",workflow,retryCause:{id:"b".repeat(64),kind:"transient-backoff",reason:"second retry while the first generation is live"}}),/live workflow order prevents/ ,"a new retry cannot open a second live stage generation");

  claimWorkOrder({root:retryRoot,episode,jobId:retryJob,id:newByStep.get("run").id,owner:"workflow-retry-run"});
  failWorkOrder({root:retryRoot,episode,jobId:retryJob,id:newByStep.get("run").id,owner:"workflow-retry-run",classification:"workflow-step-failed",message:"same retry cause failed again"});
  // Within its attempt budget the failed successor is requeued once; after the budget is spent the cause is terminal.
  const requeued=syncWorkflowWorkOrders({root:retryRoot,episode,jobId:retryJob,stage:"S05",workflow,retryCause});
  assert.equal(requeued.orders[newByStep.get("run").id].status,WorkOrderState.READY,"an in-budget failure of the same cause is requeued, not a second supersession");
  claimWorkOrder({root:retryRoot,episode,jobId:retryJob,id:newByStep.get("run").id,owner:"workflow-retry-run-2"});
  failWorkOrder({root:retryRoot,episode,jobId:retryJob,id:newByStep.get("run").id,owner:"workflow-retry-run-2",classification:"workflow-step-failed",message:"same retry cause failed again after its last attempt"});
  assert.throws(()=>syncWorkflowWorkOrders({root:retryRoot,episode,jobId:retryJob,stage:"S05",workflow,retryCause}),/already produced a terminal order/ ,"the same cause cannot supersede its failed successor twice once the attempt budget is spent");
  // A newly adopted engine tree grants the exhausted step ONE fresh attempt (the release may fix what failed it);
  // the same engine tree never grants twice, and a failure recorded on the current engine gets no grant.
  const runId=newByStep.get("run").id;
  const granted=syncWorkflowWorkOrders({root:retryRoot,episode,jobId:retryJob,stage:"S05",workflow,retryCause,engineTreeHash:"1".repeat(64)});
  assert.equal(granted.orders[runId].status,WorkOrderState.READY,"an exhausted step is requeued once after a new engine release");
  assert(granted.history.some(event=>event.event==="workflow-order-attempt-budget-granted-for-engine-release"&&event.orderId===runId));
  claimWorkOrder({root:retryRoot,episode,jobId:retryJob,id:runId,owner:"workflow-retry-run-3"});
  failWorkOrder({root:retryRoot,episode,jobId:retryJob,id:runId,owner:"workflow-retry-run-3",classification:"workflow-step-failed",message:"still failing on the new engine",engineTreeHash:"1".repeat(64)});
  assert.throws(()=>syncWorkflowWorkOrders({root:retryRoot,episode,jobId:retryJob,stage:"S05",workflow,retryCause,engineTreeHash:"1".repeat(64)}),/already produced a terminal order/,"one engine tree grants at most one fresh budget");
  const regranted=syncWorkflowWorkOrders({root:retryRoot,episode,jobId:retryJob,stage:"S05",workflow,retryCause,engineTreeHash:"2".repeat(64)});
  assert.equal(regranted.orders[runId].status,WorkOrderState.READY,"the next engine release grants again");
  fs.rmSync(retryRoot,{recursive:true,force:true});
}

// An S06 source/input drift may close an unclaimed/deferred old DAG and publish a fresh
// generation. A genuinely live claimed owner still blocks supersession.
{
  const retryRoot=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-s06-input-change-")),retryJob="s06-input-change-job",
    workflow=[{id:"author",kind:"author",artifact:"scripts/EP742/beats.json"},{id:"validate",kind:"deterministic-validator",packageScript:"script:validate"}],
    old=syncWorkflowWorkOrders({root:retryRoot,episode,jobId:retryJob,stage:"S06",workflow}),
    cause={id:"c".repeat(64),kind:"s06-authoring-input-drift",reason:"script/research input identity changed",details:{inputIdentity:"d".repeat(64)}};
  const next=syncWorkflowWorkOrders({root:retryRoot,episode,jobId:retryJob,stage:"S06",workflow,retryCause:cause});
  const oldRows=Object.values(next.orders).filter(order=>order.stage==="S06"&&!order.inputs.workflowRetry),newRows=Object.values(next.orders).filter(order=>order.stage==="S06"&&order.inputs.workflowRetry?.id===cause.id);
  assert.equal(oldRows.length,2,"previous S06 generation remains auditable");
  assert(oldRows.every(order=>order.status===WorkOrderState.BLOCKED&&order.failure?.classification==="superseded-by-s06-input-change"),"changed S06 inputs terminalize old unclaimed work instead of reusing it");
  assert.equal(newRows.length,2,"new S06 identity publishes a complete replacement DAG");
  const liveRoot=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-s06-live-owner-")),liveJob="s06-live-owner-job",
    first=syncWorkflowWorkOrders({root:liveRoot,episode,jobId:liveJob,stage:"S06",workflow}),claimed=Object.values(first.orders).find(order=>order.status===WorkOrderState.READY);
  claimWorkOrder({root:liveRoot,episode,jobId:liveJob,id:claimed.id,owner:`s06-live-${process.pid}`});
  assert.throws(()=>syncWorkflowWorkOrders({root:liveRoot,episode,jobId:liveJob,stage:"S06",workflow,retryCause:cause}),/live workflow order prevents/,"S06 input drift cannot duplicate a genuinely live claim");
  const completedRoot=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-s06-completed-drift-")),completedJob="s06-completed-drift-job",
    completed=syncWorkflowWorkOrders({root:completedRoot,episode,jobId:completedJob,stage:"S06",workflow});
  for(const step of workflow){const row=Object.values(loadWorkOrderStore({root:completedRoot,episode,jobId:completedJob}).orders).find(order=>order.stage==="S06"&&order.inputs.stepId===step.id&&!order.inputs.workflowRetry);claimWorkOrder({root:completedRoot,episode,jobId:completedJob,id:row.id,owner:`s06-complete-${step.id}`});completeWorkOrder({root:completedRoot,episode,jobId:completedJob,id:row.id,owner:`s06-complete-${step.id}`,result:{ok:true}});}
  const changedCause={id:"e".repeat(64),kind:"input-change",reason:"S06 input changed",details:{inputFingerprint:"f".repeat(64)}},changed=syncWorkflowWorkOrders({root:completedRoot,episode,jobId:completedJob,stage:"S06",workflow,retryCause:changedCause}),changedRows=Object.values(changed.orders).filter(order=>order.stage==="S06"&&order.inputs.workflowRetry?.id===changedCause.id);
  assert(changedRows.every(order=>order.status!==WorkOrderState.COMPLETED&&!order.reusedFromOrderId),"S06 input-change retry invalidates completed authoring and research work instead of copying stale completion");
  assert.equal(changed.history.filter(event=>event.event==="s06-workflow-step-invalidated-by-input-change").length,2,"S06 invalidation is recorded for each completed predecessor");
  {
    // A retry generation whose step failed WITHIN its attempt budget (interrupted worker) is requeued on re-entry,
    // with its dependency-blocked successors, instead of throwing and stranding the stage.
    const rRoot=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-requeue-")),rJob="requeue-job",wf=[{id:"a",kind:"author"},{id:"b",kind:"deterministic-validator",packageScript:"x",args:[]}];
    const cause={id:"c".repeat(64),kind:"input-change",reason:"engine release",details:{}};
    const gen=syncWorkflowWorkOrders({root:rRoot,episode,jobId:rJob,stage:"S06",workflow:wf,retryCause:cause});
    const first=Object.values(gen.orders).find(order=>order.inputs.stepId==="a"&&order.inputs.workflowRetry?.id===cause.id);
    claimWorkOrder({root:rRoot,episode,jobId:rJob,id:first.id,owner:"o"});failWorkOrder({root:rRoot,episode,jobId:rJob,id:first.id,owner:"o",classification:"workflow-step-failed",message:"workflow step exited before durable completion"});
    const again=syncWorkflowWorkOrders({root:rRoot,episode,jobId:rJob,stage:"S06",workflow:wf,retryCause:cause});
    assert.equal(again.orders[first.id].status,WorkOrderState.READY,"an in-budget failed step is requeued on re-entry");
    assert(again.history.some(event=>event.event==="workflow-order-requeued-within-attempt-budget"));
    fs.rmSync(rRoot,{recursive:true,force:true});
  }
  {
    // A job input revision re-runs completed steps in ANY stage (e.g. S05 transcription), never copies them forward.
    const revRoot=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-revision-")),revJob="revision-job",s05=[{id:"transcribe-narration",kind:"remote-producer",packageScript:"transcribe",args:[]}];
    syncWorkflowWorkOrders({root:revRoot,episode,jobId:revJob,stage:"S05",workflow:s05});
    const first=Object.values(loadWorkOrderStore({root:revRoot,episode,jobId:revJob}).orders).find(order=>order.stage==="S05");
    claimWorkOrder({root:revRoot,episode,jobId:revJob,id:first.id,owner:"rev-owner"});completeWorkOrder({root:revRoot,episode,jobId:revJob,id:first.id,owner:"rev-owner",result:{value:"old transcript"}});
    const revCause={id:"d".repeat(64),kind:"job-revision",reason:"job input revision 1 invalidated this stage",details:{revision:1}},revised=syncWorkflowWorkOrders({root:revRoot,episode,jobId:revJob,stage:"S05",workflow:s05,retryCause:revCause});
    const revRow=Object.values(revised.orders).find(order=>order.stage==="S05"&&order.inputs.workflowRetry?.id===revCause.id);
    assert.notEqual(revRow.status,WorkOrderState.COMPLETED,"a revision re-runs the completed S05 step");assert.equal(revRow.reusedFromOrderId,undefined);
    // A history-sourcing invalidation receipt does the same: Video 1 S13 reused its pre-invalidation shortlist order and never re-ran (2026-09-28).
    const s13=[{id:"produce-media-shortlist",kind:"deterministic-producer",packageScript:"media:shortlist",args:[]}];
    syncWorkflowWorkOrders({root:revRoot,episode,jobId:revJob,stage:"S13",workflow:s13});
    const shortlist=Object.values(loadWorkOrderStore({root:revRoot,episode,jobId:revJob}).orders).find(order=>order.stage==="S13");
    claimWorkOrder({root:revRoot,episode,jobId:revJob,id:shortlist.id,owner:"rev-owner"});completeWorkOrder({root:revRoot,episode,jobId:revJob,id:shortlist.id,owner:"rev-owner",result:{value:"old shortlist"}});
    const receiptCause={id:"e".repeat(64),kind:"history-sourcing-invalidation",reason:"history sourcing receipt retired this stage",details:{receiptSha256:"f".repeat(64),generationPolicy:2}};
    const reSourced=syncWorkflowWorkOrders({root:revRoot,episode,jobId:revJob,stage:"S13",workflow:s13,retryCause:receiptCause});
    const s13Row=Object.values(reSourced.orders).find(order=>order.stage==="S13"&&order.inputs.workflowRetry?.id===receiptCause.id);
    assert(s13Row,"the invalidation receipt mints a fresh S13 generation");
    assert.notEqual(s13Row.status,WorkOrderState.COMPLETED,"an invalidation receipt re-runs the completed S13 shortlist step");
  const {workflowRetryCauseForStage}=await import("./lib/autopilot_supervisor.mjs");
    assert.equal(workflowRetryCauseForStage({state:{}},{id:"S13",state:"NOT_STARTED",event:{event:"invalidated",receiptSha256:"f".repeat(64),updatedAt:"2026-09-28T13:57:35.294Z"}})?.kind,"history-sourcing-invalidation","a receipt-retired stage yields a fresh-generation cause");
    fs.rmSync(revRoot,{recursive:true,force:true});
  }
  {
    const receiptRoot=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-s15-receipt-refresh-")),receiptJob="s15-receipt-refresh-job",
      s15Workflow=[
        {id:"draft-independent-media-review",kind:"independent-review-draft",packageScript:"media:review:llm",args:["--all"]},
        {id:"resolve-small-review-gaps",kind:"deterministic-producer",packageScript:"media:review:resolve-gaps",args:["--max","5"]},
        {id:"verify-independent-media-review",kind:"deterministic-review-verifier",packageScript:"history:review",args:[]},
      ];
    const first=syncWorkflowWorkOrders({root:receiptRoot,episode,jobId:receiptJob,stage:"S15",workflow:s15Workflow});
    for(const step of s15Workflow){
      const row=Object.values(loadWorkOrderStore({root:receiptRoot,episode,jobId:receiptJob}).orders).find(order=>order.stage==="S15"&&order.inputs.stepId===step.id&&!order.inputs.workflowRetry);
      claimWorkOrder({root:receiptRoot,episode,jobId:receiptJob,id:row.id,owner:`s15-first-${step.id}`});
      completeWorkOrder({root:receiptRoot,episode,jobId:receiptJob,id:row.id,owner:`s15-first-${step.id}`,result:{ok:true}});
    }
    const cause={id:"b".repeat(64),kind:"adopted-engine-repair",reason:"new engine tree repairs current S15 receipt validation",details:{}};
    const retried=syncWorkflowWorkOrders({root:receiptRoot,episode,jobId:receiptJob,stage:"S15",workflow:s15Workflow,retryCause:cause,engineTreeHash:"c".repeat(64)});
    const replacements=Object.values(retried.orders).filter(order=>order.stage==="S15"&&order.inputs.workflowRetry?.id===cause.id);
    assert.equal(replacements.length,s15Workflow.length,"an adopted engine repair publishes a complete fresh S15 workflow");
    assert(replacements.every(order=>order.status!==WorkOrderState.COMPLETED&&!order.reusedFromOrderId),"draft, resolver receipt, and verifier all rerun against current copied evidence");
    assert.equal(retried.history.filter(event=>event.event==="s15-treatment-ladder-workflow-step-invalidated-by-recovery").length,s15Workflow.length,"the old S15 workflow completions are durably invalidated by the adopted engine retry");
    assert(Object.values(retried.orders).filter(order=>order.stage==="S15"&&!order.inputs.workflowRetry).every(order=>order.status===WorkOrderState.COMPLETED),"the prior generation remains auditable as completed evidence");
    fs.rmSync(receiptRoot,{recursive:true,force:true});
  }
  fs.rmSync(completedRoot,{recursive:true,force:true});fs.rmSync(liveRoot,{recursive:true,force:true});fs.rmSync(retryRoot,{recursive:true,force:true});
}

fs.rmSync(workflowRoot,{recursive:true,force:true});
// Spent one-shot causes (all orders terminal) are skipped; the newest live ledgered generation is resumable (S09 crash loop, 2026-09-27).
{
  const store={orders:{a:{status:WorkOrderState.FAILED},b:{status:WorkOrderState.BLOCKED},c:{status:WorkOrderState.READY},d:{status:WorkOrderState.PENDING}},workflowRetryCauses:{}};
  store.workflowRetryCauses.spent={stage:"S09",causeId:"budget",causeKind:"creative-budget-restored",successorOrderIds:["a","b"]};
  store.workflowRetryCauses.live={stage:"S09",causeId:"input",causeKind:"input-change",reason:"inputs changed",causeDetails:{to:"x"},successorOrderIds:["c","d"]};
  assert.equal(liveWorkflowRetryCause(store,"S09").id,"input");
  assert.equal(liveWorkflowRetryCause(store,"S10"),null);
  assert.equal(typeof workflowRetryCauseSpent(store,"S09","budget"),"boolean");
}
fs.rmSync(s15Root,{recursive:true,force:true});
fs.rmSync(root,{recursive:true,force:true});
console.log("test_work_orders: PASS (durable typed DAG, immutable bindings, bounded transitions, redaction, and S15 plan sync)");
