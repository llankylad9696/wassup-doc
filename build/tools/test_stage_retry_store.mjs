import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawn} from "node:child_process";
import {openStageRetryStore} from "./lib/stage_retry_store.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

test("legacy retry state migrates once, preserves rows, and remains archived",()=>{
  const root=makeTestTempDir("stage-retry-migration-");
  try{
    const file=path.join(root,"build/runtime/pipeline/stage_retries.json");
    fs.mkdirSync(path.dirname(file),{recursive:true});
    const identity={episodeId:"EP999",stageId:"P04",inputIdentityHash:`sha256:${"a".repeat(64)}`};
    const key=`${identity.episodeId}:${identity.stageId}:${identity.inputIdentityHash}`;
    const workUnits=Object.fromEntries(Array.from({length:120},(_,i)=>[`run:P04:unit-${i}`,{workUnitId:`run:P04:unit-${i}`,outputBytesHash:`sha256:${i}`} ]));
    fs.writeFileSync(file,JSON.stringify({schemaVersion:"StageRetryStoreV1",stages:{[key]:{...identity,attempt:2}},workUnits}));
    const snapshot=openStageRetryStore({root,readOnly:true});
    assert.equal(snapshot.readStageAttempt(identity).attempt,2);
    assert.equal(fs.existsSync(file),true);
    assert.throws(()=>snapshot.writeWorkUnit("x",{}),/read-only/);
    const store=openStageRetryStore({root});
    assert.equal(store.readStageAttempt(identity).attempt,2);
    assert.deepEqual(store.listWorkUnits({prefix:"run:P04:"}),workUnits);
    assert.equal(fs.existsSync(file),false);
    assert.equal(fs.readdirSync(path.dirname(file)).filter(name=>name.startsWith("stage_retries.json.migrated-")).length,1);
    assert.equal(openStageRetryStore({root}).readWorkUnit("run:P04:unit-119").workUnitId,"run:P04:unit-119");
    store.deleteWorkUnits(["run:P04:unit-0"]);
    assert.equal(store.readWorkUnit("run:P04:unit-0"),null);
    assert.equal(Object.keys(store.listWorkUnits({prefix:"run:P04:"})).length,119);
  }finally{removeTempDirSafe(root);}
});

test("held P00 failure releases once for a newly adopted engine tree and holds again after recurrence",()=>{
  const root=makeTestTempDir("stage-retry-adoption-");
  try{
    const store=openStageRetryStore({root}),identity={episodeId:"EP999",stageId:"P00",inputIdentityHash:`sha256:${"a".repeat(64)}`},routeHealthHash="same-route";
    const adoption=path.join(root,"build/runtime/engine_release_adoption.json");
    fs.mkdirSync(path.dirname(adoption),{recursive:true});
    const oldTree="a".repeat(64),newTree="b".repeat(64);
    fs.writeFileSync(adoption,JSON.stringify({engineTreeHash:oldTree}));
    const first=store.recordStageClassification({identity,classification:"CAPABILITY_BLOCK",attempt:1,routeHealthHash});
    assert.equal(first.adoptedEngineTreeHash,oldTree,"classification records the adopted release identity");
    assert.equal(store.parkUnchanged({identity,routeHealthHash}).parked,true);
    fs.writeFileSync(adoption,JSON.stringify({engineTreeHash:newTree}));
    const released=store.parkUnchanged({identity,routeHealthHash});
    assert.equal(released.engineChanged,true,"adoption releases the held failure with unchanged input and route hashes");
    assert.equal(released.parked,false);
    const repeated=store.recordStageClassification({identity,classification:"CAPABILITY_BLOCK",attempt:2,routeHealthHash});
    assert.equal(repeated.adoptedEngineTreeHash,newTree);
    assert.equal(store.parkUnchanged({identity,routeHealthHash}).parked,true,"same failure is held again on the adopted release");
  }finally{removeTempDirSafe(root);}
});

test("work-unit replacement protects unchanged identity and sharded updates leave other rows intact",()=>{
  const root=makeTestTempDir("stage-retry-units-");
  try{
    const store=openStageRetryStore({root});
    const row={inputIdentityHash:"one",inputHashesHash:"two",dependencyIdentitiesHash:"three",outputBytesHash:"four"};
    store.writeWorkUnit("run:P05:one",row);store.writeWorkUnit("run:P05:two",{...row});
    store.writeWorkUnit("__proto__",{...row});
    assert.deepEqual(store.listWorkUnits({prefix:"__proto__"})["__proto__"],row);
    assert.equal(Object.keys(store.listWorkUnits({prefix:"run:P05:"})).length,2);
    assert.equal(fs.existsSync(path.join(root,"build/runtime/pipeline/stage_retries.sqlite")),true,"W741: rows live in one database file");
    assert.throws(()=>store.writeWorkUnit("run:P05:one",{...row,outputBytesHash:"other"}),{code:"STALE_CHECKPOINT"});
    assert.deepEqual(store.listWorkUnits({prefix:"run:P05:"}),{"run:P05:one":row,"run:P05:two":row});
  }finally{removeTempDirSafe(root);}
});

test("W741: a pre-database row-file store is read before the import, imported once, and archived",()=>{
  const root=makeTestTempDir("stage-retry-import-");
  try{
    const dir=path.join(root,"build/runtime/pipeline/stage_retries.d");
    const put=(kind,key,value)=>{const h=crypto.createHash("sha256").update(key).digest("hex"),file=path.join(dir,kind,h.slice(0,2),`${h}.json`);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify({key,value})+String.fromCharCode(10));return file;};
    for(let i=0;i<40;i++)put("units",`EP999:P05:pair:${i}`,{outputBytesHash:`b${i}`});
    const last=put("units","EP999:P06:unit",{outputBytesHash:"p6"});
    fs.writeFileSync(`${last}.123.00000000-0000-4000-8000-000000000000.tmp`,"{");
    const identity={episodeId:"EP999",stageId:"P05",inputIdentityHash:`sha256:${"c".repeat(64)}`};put("stages",`EP999:P05:${identity.inputIdentityHash}`,{...identity,attempt:3});
    const before=openStageRetryStore({root,readOnly:true});
    assert.equal(Object.keys(before.listWorkUnits({episode:"EP999",stageId:"P05"})).length,40,"read-only before the import reads the row files");
    assert.equal(fs.existsSync(path.join(root,"build/runtime/pipeline/stage_retries.sqlite")),false,"a read-only open never creates the database");
    const store=openStageRetryStore({root});
    assert.equal(fs.existsSync(dir),false,"the row-file store is archived after the import");
    assert.equal(fs.readdirSync(path.dirname(dir)).filter(name=>name.startsWith("stage_retries.d.migrated-")).length,1);
    assert.equal(Object.keys(store.listWorkUnits({episode:"EP999",stageId:"P05"})).length,40,"a stage prefix lists only its own rows");
    assert.equal(store.readWorkUnit("EP999:P06:unit").outputBytesHash,"p6","an interrupted temp file is ignored, its row kept");
    assert.equal(store.readStageAttempt(identity).attempt,3);
    assert.equal(Object.keys(openStageRetryStore({root,readOnly:true}).listWorkUnits({prefix:"EP999:"})).length,41,"read-only after the import reads the database");
  }finally{removeTempDirSafe(root);}
});

test("separate processes can write distinct work units without losing rows",async()=>{
  const root=makeTestTempDir("stage-retry-concurrent-");
  try{
    const moduleUrl=new URL("./lib/stage_retry_store.mjs",import.meta.url).href;
    const source="const {openStageRetryStore}=await import(process.argv[1]);const store=openStageRetryStore({root:process.argv[2]});for(let i=0;i<12;i++)store.writeWorkUnit(`run:P04:${process.argv[3]}-${i}`,{outputBytesHash:`${process.argv[3]}-${i}`});";
    await Promise.all(Array.from({length:4},(_,id)=>new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,["--input-type=module","-e",source,moduleUrl,root,String(id)],{stdio:"ignore",windowsHide:true,shell:false});
      child.on("error",reject);child.on("exit",code=>code===0?resolve():reject(new Error(`retry writer ${id} exited ${code}`)));
    })));
    assert.equal(Object.keys(openStageRetryStore({root}).listWorkUnits({prefix:"run:P04:"})).length,48);
  }finally{removeTempDirSafe(root);}
});

test("no production reader bypasses the store API (a direct stage_retries.json read finds nothing after migration)",()=>{
  for(const file of ["p05_checks.mjs","lib/p_engine_rebind.mjs","lib/operator_ui_snapshot.mjs"]){
    const source=fs.readFileSync(new URL(`./${file}`,import.meta.url),"utf8");
    assert.doesNotMatch(source,/stage_retries\.json/,`${file} reads the retry store through openStageRetryStore`);
  }
  assert.match(fs.readFileSync(new URL("./p05_checks.mjs",import.meta.url),"utf8"),/openStageRetryStore\(\{root:context\.root\}\)\.listWorkUnits\(\{episode:context\.episode,stageId:"P05"\}\)/,"P05 replays prior pairs from the store");
});
