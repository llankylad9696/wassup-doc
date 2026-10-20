import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {readLedger} from "./lib/run_ledger.mjs";
import {checkStageStorage} from "./lib/production_storage.mjs";
import {runPStage} from "./lib/p_stage_runtime.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const episode=assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
const runId=`run-v1-${"a".repeat(64)}`;
const budget={minFreeBytes:100,episodeWorkBudgetBytes:1000,episodeWorkDir:"videos/{episode}/_work"};

function makeRoot(label) {
  const root=makeTestTempDir(`w696d-${label}-`);
  fs.mkdirSync(path.join(root,"build","config"),{recursive:true});
  fs.writeFileSync(path.join(root,"build","config","storage_budget.json"),JSON.stringify({production:budget}));
  return root;
}

function makeContext(root,label) {
  const stageRunId=`w696d-${label}`;
  const runDir=path.join(root,"build","runtime","pipeline",episode,"runs",runId);
  const paths={
    base:path.join(root,"build","runtime","pipeline",episode),
    run:runDir,
    receipts:path.join(root,"build","runtime","pipeline",episode,"receipts"),
    attempt:path.join(runDir,"stages","P00","attempts",stageRunId),
  };
  fs.mkdirSync(paths.attempt,{recursive:true});
  fs.mkdirSync(paths.receipts,{recursive:true});
  return {
    root,episode,jobId:"w696d-fixture-job",runId,stageId:"P00",stageRunId,attempt:1,
    inputIdentityHash:`sha256:${"b".repeat(64)}`,routeHealthHash:`sha256:${"c".repeat(64)}`,
    adoptedEngineTreeHash:null,policy:{},paths,
    retryStore:{recordStageClassification(){}},
  };
}

function storageHook({freeBytes=10000,workBytes=0}={}) {
  return options=>checkStageStorage({
    ...options,
    statfs:()=>({bavail:freeBytes,bsize:1}),
    sizeOf:()=>workBytes,
  });
}

async function runFixture({label,produce,freeBytes=10000,ledgerAppender,completePStage}={}) {
  const root=makeRoot(label),context=makeContext(root,label);
  const result=await runPStage({
    stageId:"P00",root,env:{STAGE_RUN_ID:context.stageRunId},produce,
    hooks:{
      resolveContext:async()=>context,
      checkStageStorage:storageHook({freeBytes}),
      ...(ledgerAppender?{appendLedgerEntry:ledgerAppender}:{}),
      validatePreGate:async()=>({ok:true}),
      completePStage:completePStage||(async({context:stageContext,produce:runProducer})=>{
        const produced=await runProducer(stageContext);
        const receipt={stageRunId:stageContext.stageRunId,outputs:produced.outputs||[]};
        const file=path.join(stageContext.paths.receipts,"P00.json");
        fs.writeFileSync(file,`${JSON.stringify(receipt)}\n`);
        return {receipt,reused:false};
      }),
    },
  });
  return {root,context,result,entries:()=>readLedger({root,episodeId:episode,runId})};
}

test("production storage uses free bytes and a fake episode work size",()=>{
  const root=makeRoot("budget");
  try{
    const result=checkStageStorage({root,episode,budget,statfs:volume=>{
      assert.equal(volume,path.resolve(root));
      return {bavail:250,bsize:2};
    },sizeOf:directory=>{
      assert.equal(directory,path.join(root,"videos",episode,"_work"));
      return 900;
    }});
    assert.deepEqual(result,{ok:true,freeBytes:500,episodeWorkBytes:900,limits:{minFreeBytes:100,episodeWorkBudgetBytes:1000},reason:null});
    const blocked=checkStageStorage({root,episode,budget,statfs:()=>({bavail:20,bsize:2}),sizeOf:()=>1001});
    assert.equal(blocked.ok,false);
    assert.match(blocked.reason,/free disk 40 bytes is below the 100-byte minimum/);
    assert.match(blocked.reason,/episode work directory 1001 bytes exceeds its 1000-byte budget/);
  }finally{removeTempDirSafe(root);}
});

test("episode work sizing skips a directory junction",()=>{
  const root=makeRoot("junction");
  try{
    const workDir=path.join(root,"videos",episode,"_work"),outside=path.join(root,"outside"),junction=path.join(workDir,"linked");
    fs.mkdirSync(workDir,{recursive:true});fs.mkdirSync(outside,{recursive:true});
    fs.writeFileSync(path.join(workDir,"local.bin"),"abc");
    fs.writeFileSync(path.join(outside,"large.bin"),"this linked payload must not count");
    fs.symlinkSync(outside,junction,"junction");
    const result=checkStageStorage({root,episode,budget,statfs:()=>({bavail:1000,bsize:1})});
    assert.equal(result.episodeWorkBytes,3,"junction targets are excluded from episode work bytes");
  }finally{removeTempDirSafe(root);}
});

test("storage block prevents the producer and records a CAPABILITY_BLOCK attempt",async()=>{
  const root=makeRoot("blocked"),context=makeContext(root,"blocked");
  let produced=0,preGateCalls=0;
  const result=await runPStage({
    stageId:"P00",root,env:{STAGE_RUN_ID:context.stageRunId},produce:async()=>{produced++;return {outputs:[]};},
    hooks:{
      resolveContext:async()=>context,
      checkStageStorage:storageHook({freeBytes:0}),
      validatePreGate:async()=>{preGateCalls++;return {ok:true};},
    },
  });
  try{
    assert.equal(produced,0,"the producer is not called after a storage refusal");
    assert.equal(preGateCalls,0,"the storage guard runs before stage work");
    assert.equal(result.status,"BLOCKED");
    assert.equal(result.error.code,"CAPABILITY_BLOCK");
    assert.equal(result.error.action,"BLOCK_RUN");
    assert.equal(result.error.retryable,false);
    assert.match(result.error.message,/^STORAGE_BLOCKED: /);
    const entries=readLedger({root,episodeId:episode,runId});
    assert.equal(entries.length,1);
    assert.equal(entries[0].status,"BLOCKED");
  }finally{removeTempDirSafe(root);}
});

test("success and thrown producer failure each append one timed RunLedger entry",async()=>{
  const successRoot=makeRoot("success"),successContext=makeContext(successRoot,"success");
  const outputPath=`videos/${episode}/_work/produced.bin`;
  fs.mkdirSync(path.dirname(path.join(successRoot,outputPath)),{recursive:true});
  const success=await runPStage({
    stageId:"P00",root:successRoot,env:{STAGE_RUN_ID:successContext.stageRunId},
    produce:async()=>{fs.writeFileSync(path.join(successRoot,outputPath),"12345");return {outputs:[{path:outputPath}]};},
    hooks:{
      resolveContext:async()=>successContext,checkStageStorage:storageHook(),validatePreGate:async()=>({ok:true}),
      completePStage:async({context,produce})=>{
        const produced=await produce(context),receipt={stageRunId:context.stageRunId,outputs:produced.outputs};
        fs.writeFileSync(path.join(context.paths.receipts,"P00.json"),JSON.stringify(receipt));
        return {receipt,reused:false};
      },
    },
  });
  try{
    assert.equal(success.status,"COMPLETE");
    const successEntries=readLedger({root:successRoot,episodeId:episode,runId});
    assert.equal(successEntries.length,1);
    assert.equal(successEntries[0].bytesWritten,5);
    assert.ok(Number.isSafeInteger(successEntries[0].wallClockMs));
    assert.ok(Date.parse(successEntries[0].endedAt)>=Date.parse(successEntries[0].startedAt));
  }finally{removeTempDirSafe(successRoot);}

  const failure=await runFixture({label:"thrown",produce:async()=>{throw new Error("fixture producer failure");}});
  try{
    assert.equal(failure.result.status,"BLOCKED");
    const entries=failure.entries();
    assert.equal(entries.length,1);
    assert.equal(entries[0].status,"BLOCKED");
    assert.equal(entries[0].bytesWritten,0);
    assert.ok(Number.isSafeInteger(entries[0].wallClockMs));
    assert.ok(Date.parse(entries[0].endedAt)>=Date.parse(entries[0].startedAt));
  }finally{removeTempDirSafe(failure.root);}
});

test("a ledger append error is logged without changing the stage result",async()=>{
  const originalError=console.error,logged=[];
  console.error=(...args)=>logged.push(args.join(" "));
  let run;
  try{
    run=await runFixture({label:"ledger-error",produce:async()=>({outputs:[]}),ledgerAppender:()=>{throw new Error("fixture ledger write error");}});
  }finally{console.error=originalError;}
  try{
    assert.equal(run.result.status,"COMPLETE");
    assert.equal(logged.length,1);
    assert.match(logged[0],/RunLedger append failed: fixture ledger write error/);
  }finally{removeTempDirSafe(run.root);}
});

console.log("W696d stage storage and RunLedger tests passed");
