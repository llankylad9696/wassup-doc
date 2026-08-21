#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {WorkOrderState,claimWorkOrder,completeWorkOrder,deferWorkOrder,ensureWorkOrders,failWorkOrder,loadWorkOrderStore,makeWorkOrder,reconcileWorkOrders,readyWorkOrders,runReadyWorkOrders,syncS15WorkOrders,syncWorkflowWorkOrders,workOrderPath} from "./lib/work_orders.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-")),episode="EP742",jobId="fixture-job";
const put=(relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value));return file;};
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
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

const deferred=makeWorkOrder({root,episode,jobId,stage:"S15",type:"REVIEW_CANDIDATE",inputs:{beat:"defer"},dependencies:[],allowedCapabilities:["multimodal-review"],completionContract:{validation:"media-review-v4"},attemptPolicy:{maxAttempts:1}});
ensureWorkOrders({root,episode,jobId,orders:[deferred]});
claimWorkOrder({root,episode,jobId,id:deferred.id,owner:"worker-c"});
deferWorkOrder({root,episode,jobId,id:deferred.id,owner:"worker-c",nextEligibleAt:"2999-01-01T00:00:00.000Z",reason:"provider cooldown"});
assert.equal(loadWorkOrderStore({root,episode,jobId}).orders[deferred.id].status,WorkOrderState.DEFERRED,"provider cooldown is durable and typed");
assert.equal(readyWorkOrders({root,episode,jobId}).some(order=>order.id===deferred.id),false,"deferred work is not scheduled before eligibility");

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
const ran=await runReadyWorkOrders({root,episode,jobId,policy:{routing:{maxParallelByResource:{"cpu-light":2,"cheap-llm-text":2}},classes:{}},worker:async order=>({ok:true,orderId:order.id,evidence:["evidence/result.json"]})});
assert.equal(ran.status,"complete","ready work orders execute through the existing worker DAG");
assert.equal(loadWorkOrderStore({root,episode,jobId}).orders[runnable.id].status,WorkOrderState.COMPLETED,"DAG completion is reconciled into durable state");

const s15Root=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-s15-"));
const s15Plan=syncS15WorkOrders({root:s15Root,episode,jobId:"s15-job",batchHash:"b".repeat(64),frontierPairs:[{name:"beat_one",candidateId:"provider:item"}],queues:{semantic:[{name:"semantic_one",normalizedReason:"SEMANTIC_FLOOR_FAILURE"}],assignmentConflict:[{name:"conflict_one",shortlistCandidateIds:["provider:item"]}]}});
assert.equal(Object.values(s15Plan.orders).length,4,"S15 sync creates materialization, review, semantic, and assignment work orders");
assert(Object.values(s15Plan.orders).some(order=>order.type==="MATERIALIZE_CANDIDATE"),"S15 frontier materialization is represented as a typed order");
assert(Object.values(s15Plan.orders).some(order=>order.type==="RESOLVE_ASSIGNMENT_CONFLICT"),"S15 assignment residual is represented as a typed order");
const workflowRoot=fs.mkdtempSync(path.join(os.tmpdir(),"work-orders-workflow-"));
const workflowPlan=syncWorkflowWorkOrders({root:workflowRoot,episode,jobId:"workflow-job",stage:"S19",workflow:[{id:"music",kind:"audio-worker",packageScript:"run:music"},{id:"sfx",kind:"audio-worker",packageScript:"run:sfx"}]});
const workflowOrders=Object.values(workflowPlan.orders);
assert.equal(workflowOrders.length,2,"cross-stage workflow units are persisted as typed orders");
assert.equal(workflowOrders[0].type,"RUN_STAGE_WORKFLOW","workflow order uses the generic execution type");
assert.deepEqual(workflowOrders[1].dependencies,[workflowOrders[0].id],"workflow order dependencies preserve declared sequence");
fs.rmSync(workflowRoot,{recursive:true,force:true});
fs.rmSync(s15Root,{recursive:true,force:true});
fs.rmSync(root,{recursive:true,force:true});
console.log("test_work_orders: PASS (durable typed DAG, immutable bindings, bounded transitions, redaction, and S15 plan sync)");
