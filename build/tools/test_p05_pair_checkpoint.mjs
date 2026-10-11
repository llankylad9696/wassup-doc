import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {checkpointPair} from "./p05_checks.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const root=makeTestTempDir("p05-pair-checkpoint"),runId=`run-v1-${"a".repeat(64)}`;
const candidate={candidateId:"candidate-a"},requirement={opportunityId:"requirement-a",relevanceRubric:{minimumScore:50,minimumCoverage:0.5}};
let calls=0;
const context={root,episode:"EP937",runId,stageId:"P05",policy:{productionLunaTransport:{policyHash:"fixture"}},capabilitySnapshot:null,services:{candidateChecks:async()=>{calls++;return {check:{decision:"REJECT"},checkContext:{requirement},materialization:null,checkedCandidate:candidate};}}};
try{
  const pair={candidate,requirement};
  assert.equal((await checkpointPair(context,pair,null)).status,"COMPLETE");
  assert.equal((await checkpointPair(context,pair,null)).status,"COMPLETE");
  assert.equal(calls,1,"a completed exact pair reuses its checkpoint");
  await checkpointPair(context,{candidate,requirement:{...requirement,relevanceRubric:{minimumScore:70,minimumCoverage:0.5}}},null);
  assert.equal(calls,2,"changed rubric changes pair identity");
  const deferred={...context,services:{candidateChecks:async()=>{throw Object.assign(new Error("offline"),{code:"TRANSPORT_FAILURE"});}}};
  const failed=await checkpointPair(deferred,{candidate:{candidateId:"candidate-b"},requirement},null);
  assert.equal(failed.status,"DEFERRED");assert.equal(failed.cause.code,"TRANSPORT_FAILURE");
  assert.equal(failed.reviewed.check.decision,"REJECT");
  assert.equal(failed.reviewed.check.checks.find(row=>row.type==="relevance").status,"UNKNOWN");
  const store=JSON.parse(fs.readFileSync(path.join(root,"build/runtime/pipeline/stage_retries.json"),"utf8"));
  assert(Object.keys(store.workUnits).some(key=>key.includes("P05:deferred:")),"deferred pair has durable typed work-unit evidence");
  console.log("P05 pair checkpoint tests passed");
}finally{removeTempDirSafe(root);}
