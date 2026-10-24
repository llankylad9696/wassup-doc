import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {completePStage,readPStageReuseBoundary,recordPStageReuseBoundary} from "./lib/p_stage_runtime.mjs";
import {readReuseLedger} from "./lib/reuse_ledger.mjs";

const episode="EP998",sha=bytes=>`sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`;
function fixture(){
  const root=makeTestTempDir("w505-short-circuit-");
  const put=(relative,bytes)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);return file;};
  const output=(stageId,role,payload)=>{const relative=`build/runtime/pipeline/${episode}/runs/run-fixture/${stageId}-${role}.json`,bytes=`${JSON.stringify(payload)}\n`;put(relative,bytes);put(`${relative}.manifest.json`,"manifest");return {role,path:relative,sha256:sha(bytes),payloadSchema:"FixtureV1",manifestPath:`${relative}.manifest.json`,manifestHash:sha("manifest")};};
  // The code-read-set fixture is explicit so changing implementation bytes is observable.
  const code="build/tools/p01_script_evidence.mjs";put(code,"implementation-one\n");
  const previous={episodeId:episode,jobId:"fixture-job",runId:"run-fixture",stageId:"P00",outputs:[output("P00","run-config",{value:"upstream"})]};
  const inputHashes={"build/config/provider_registry.json":sha("policy-one")};
  const receipt={episodeId:episode,jobId:"fixture-job",runId:"run-fixture",stageId:"P01",stageRunId:"stage-run-one",completedAt:"2026-10-01T00:00:00.000Z",inputHashes,dependencies:[{contentIdentity:sha("dependency")}],outputs:[output("P01","script-package",{value:"retained"})]};
  const receiptPath=`build/runtime/pipeline/${episode}/receipts/P01.json`;
  put(`build/runtime/pipeline/${episode}/receipts/P00.json`,`${JSON.stringify(previous)}\n`);
  put(receiptPath,`${JSON.stringify(receipt)}\n`);
  recordPStageReuseBoundary({root,receipt,previousReceipt:previous});
  const context={root,episode,jobId:"fixture-job",runId:"run-fixture",stageId:"P01",runConfig:{inputHashes},paths:{receipts:path.join(root,`build/runtime/pipeline/${episode}/receipts`)}};
  return {root,context,receipt,put,code};
}

for(const scenario of ["unchanged","changed-input","missing-output","changed-output-hash","changed-code","gate-failed","retry-after-failure"]){
  test(`P01 ${scenario}: producer decision uses receipt identity and verified bytes`,async()=>{
    const f=fixture();
    try{
      if(scenario==="changed-input")f.context.runConfig={inputHashes:{...f.context.runConfig.inputHashes,"build/config/provider_registry.json":sha("policy-two")}};
      if(scenario==="missing-output")fs.rmSync(path.join(f.root,f.receipt.outputs[0].path));
      if(scenario==="changed-output-hash")f.put(f.receipt.outputs[0].path,'{ "value": "retained" }\n');
      if(scenario==="changed-code")f.put(f.code,"implementation-two\n");
      if(scenario==="retry-after-failure"){f.context.inputIdentityHash=sha("retry-input");f.context.retryStore={readStageAttempt:()=>({lastAttemptAt:"2026-10-02T00:00:00.000Z"})};}
      let producerCalls=0,commitCalls=0,validationCalls=0;
      const newReceipt={...f.receipt,stageRunId:"stage-run-two"};
      const result=await completePStage({context:f.context,produce:async()=>{producerCalls++;return {outputs:[]};},commit:async()=>{commitCalls++;return newReceipt;},validateReceipt:async({stageId})=>{validationCalls++;const ok=scenario!=="gate-failed"||stageId!=="P01";return {ok,errors:ok?[]:["gate rejected"]};}});
      if(scenario==="unchanged"){
        assert.equal(producerCalls,0);assert.equal(commitCalls,0);assert.equal(validationCalls,2);
        assert.deepEqual(result.receipt,f.receipt);assert.equal(result.reused,true);
      }else{
        assert.equal(producerCalls,1);assert.equal(commitCalls,1);assert.equal(result.reused,false);
        assert.equal(validationCalls,scenario==="gate-failed"?2:scenario==="changed-input"||scenario==="changed-code"?1:0);
      }
      const rows=readReuseLedger({ledgerPath:path.join(f.root,`build/runtime/pipeline/${episode}/reuse_ledger.jsonl`)}).filter(row=>row.step==="p-stage-short-circuit");
      assert.equal(rows.length,1);assert.equal(rows[0].outcome,scenario==="unchanged"?"hit":"miss");
      assert.equal(readPStageReuseBoundary({root:f.root,episode,stageId:"P01"}).outcome,"ran");
    }finally{removeTempDirSafe(f.root);}
  });
}

// W721 (2026-10-24): P13 is the only declared non-reusable stage; P04 goes through the normal receipt check plus p04LiveGuard.
for(const stageId of ["P13"]){
  test(`${stageId} reruns its live or side-effect producer`,async()=>{
    const f=fixture();
    try{
      f.context.stageId=stageId;
      let calls=0;
      const result=await completePStage({context:f.context,produce:async()=>{calls++;return {outputs:[]};},commit:async()=>({...f.receipt,stageId})});
      assert.equal(calls,1);assert.equal(result.reused,false);assert.equal(result.reason,"non-reusable-stage");
      const rows=readReuseLedger({ledgerPath:path.join(f.root,`build/runtime/pipeline/${episode}/reuse_ledger.jsonl`)});
      assert.equal(rows.at(-1).missReason,"non-reusable-stage");
    }finally{removeTempDirSafe(f.root);}
  });
}

test("P04 is checked for reuse like any stage (W721), not declared non-reusable",async()=>{
  const f=fixture();
  try{
    f.context.stageId="P04";
    let calls=0;
    const result=await completePStage({context:f.context,produce:async()=>{calls++;return {outputs:[]};},commit:async()=>({...f.receipt,stageId:"P04"})});
    assert.equal(calls,1,"no P04 receipt exists in the fixture, so it runs");assert.equal(result.reused,false);
    assert.equal(result.reason,"receipt-missing");
  }finally{removeTempDirSafe(f.root);}
});
