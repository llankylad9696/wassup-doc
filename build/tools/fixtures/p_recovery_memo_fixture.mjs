import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath,pathToFileURL} from "node:url";

import {testTimeoutMs} from "../lib/test_timeouts.mjs";

const memoGroup=process.env.W533_MEMO_GROUP;
const entry=fileURLToPath(import.meta.url),projectRoot=process.cwd(),mockFlag="--experimental-test-module-mocks";
// Child bounds follow the harness budget for this test (bootstrap run 19: a fixed 120 s timed out under suite load).
const CHILD_TIMEOUT_MS=Math.max(60000,testTimeoutMs("test_p_recovery_memo.mjs")-10000);
const runOwnTestChild=()=>{
  const result=spawnSync(process.execPath,[mockFlag,"--test",entry],{cwd:projectRoot,env:{...process.env},encoding:"utf8",shell:false,windowsHide:true,timeout:CHILD_TIMEOUT_MS,maxBuffer:8*1024*1024});
  const output=String(result.stdout||"").slice(0,32768),errors=String(result.stderr||"").slice(0,32768);
  if(output)process.stdout.write(output);if(errors)process.stderr.write(errors);
  if(result.error)process.stderr.write(`${result.error.code||"CHILD_ERROR"}: ${result.error.message}\n`);
  return result.error?1:(result.status??1);
};

if(!process.execArgv.includes(mockFlag)){
  process.exitCode=runOwnTestChild();
}else if(process.env.W454B7_REAL_P04_REGRESSION==="1"){
  process.exitCode=await runRealP04Regression();
}else if(process.env.W454B7_CHILD_PROBE==="1"){
  process.exitCode=await runFreshProcessProbe();
}else{
  const {after,before,test,mock}=await import("node:test");
  const {createArtifactManifest}=await import("../lib/artifact_manifest.mjs");
  const {assertFixtureEpisode,FIXTURE_RANGE_LABEL}=await import("../lib/fixture_episode.mjs");
  const {canonicalizeForHash,sha256Hex}=await import("../lib/stage_input_fingerprint.mjs");
  const {loadExecutionMap}=await import("../execution_map.mjs");
  const counters={gate:new Map(),currency:0};
  const gateControl={fail:new Set(),throws:new Set(),hook:null};
  const currencyControl={fail:false};
  const pStageGatesUrl=new URL("../lib/p_stage_gates_eager.mjs",import.meta.url);
  const p00ContextUrl=new URL("../lib/p00_context.mjs",import.meta.url);
  mock.module(pStageGatesUrl,{exports:{validatePStage:input=>{
    const stageId=input.stageId;counters.gate.set(stageId,(counters.gate.get(stageId)||0)+1);
    if(gateControl.hook)gateControl.hook(input);
    if(gateControl.throws.has(stageId))throw new Error(`fixture gate threw ${stageId}`);
    if(stageId==="P13"&&fs.existsSync(path.join(input.root,"purged-fixture.bin")))return {ok:false,errors:["fixture purged media reappeared"]};
    return gateControl.fail.has(stageId)?{ok:false,errors:[`fixture gate rejected ${stageId}`]}:{ok:true,errors:[]};
  },validatePxx:{}}});
  mock.module(p00ContextUrl,{exports:{resolveApprovedProfile:()=>null,loadBoundP00Context:()=>null,assessP00Currency:({root,episode,runId})=>{
    counters.currency+=1;
    if(currencyControl.fail)return {ok:false,code:"STALE_CHECKPOINT",errors:["fixture P00 currency failure"]};
    return {ok:true,errors:[],context:{contextHash:"fixture-context-current",inputHashes:{},runConfig:{runId},profile:{profileId:"fixture"},capabilitySnapshot:{}}};
  }}});
  const {resolvePRecovery}=await import("../lib/p_recovery_resolver.mjs");
  const {pStageReceiptContentIdentity}=await import("../lib/p_stage_runtime.mjs");
  const map=loadExecutionMap(projectRoot),fixtureEpisode=assertFixtureEpisode(`EP9${String(process.pid%100).padStart(2,"0")}`,`exercise W454B7 receipt memo contracts (${FIXTURE_RANGE_LABEL})`);
  const fixtureRunId=`run-v1-${sha256Hex(`w454b7:${process.pid}`).slice("sha256:".length)}`;
  const fixtureJobId=`fixture-w454b7-${process.pid}`;
  const scratchParent=path.resolve(process.env.TQP_TEST_TEMP_ROOT||path.join(projectRoot,".tmp")),scratchPrefix=`w454b7-recovery-memo-${process.pid}-`;
  let scratchRoot;
  const resetCounters=()=>{counters.gate.clear();counters.currency=0;gateControl.fail.clear();gateControl.throws.clear();gateControl.hook=null;currencyControl.fail=false;};
  const writeJson=(root,relative,value)=>{const file=path.join(root,...relative.split("/"));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`${JSON.stringify(value,null,2)}\n`);return file;};
  const readJson=file=>JSON.parse(fs.readFileSync(file,"utf8"));
  const fileHash=file=>`sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`;
  const pipeline=`build/runtime/pipeline/${fixtureEpisode}`;
  const receiptFile=(root,id)=>path.join(root,...`${pipeline}/receipts/${id}.json`.split("/"));
  const outputFile=(root,row)=>path.join(root,...row.path.split("/"));
  const manifestFile=(root,row)=>path.join(root,...row.manifestPath.split("/"));
  const gateHash=(id,outputs)=>sha256Hex(canonicalizeForHash({stageId:id,outputs,errors:[]}));
  const stageId=index=>`P${String(index).padStart(2,"0")}`;

  before(()=>{fs.mkdirSync(scratchParent,{recursive:true});scratchRoot=fs.mkdtempSync(path.join(scratchParent,scratchPrefix));});
  after(()=>{
    if(!scratchRoot||!fs.existsSync(scratchRoot))return;
    const resolved=path.resolve(scratchRoot);assert.equal(path.dirname(resolved),scratchParent);assert.ok(path.basename(resolved).startsWith(scratchPrefix));
    const assertNoLinks=directory=>{const stat=fs.lstatSync(directory);assert.equal(stat.isSymbolicLink(),false,"fixture cleanup refuses links");if(stat.isDirectory())for(const name of fs.readdirSync(directory))assertNoLinks(path.join(directory,name));};
    assertNoLinks(resolved);fs.rmSync(resolved,{recursive:true,force:false});
  });

  function writeOutput(root,id,role,payload){
    const rel=id==="P00"&&role==="run-config"?`${pipeline}/runs/${fixtureRunId}/run_config.json`:`${pipeline}/runs/${fixtureRunId}/stage-files/${id}/${role}.json`;
    const manifestRel=`${rel}.manifest.json`,bytes=Buffer.from(`${JSON.stringify(payload)}\n`),digest=sha256Hex(bytes);
    const manifest=createArtifactManifest({runId:fixtureRunId,artifactType:role,producerVersion:"w454b7-fixture-v1",contentHash:digest,payloadSchema:{name:"FixtureArtifactV1",version:"V1"},sourceRefs:[],metadata:{stageId:id,episodeId:fixtureEpisode}});
    const file=path.join(root,...rel.split("/")),manifestPath=path.join(root,...manifestRel.split("/"));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);fs.writeFileSync(manifestPath,`${JSON.stringify(manifest,null,2)}\n`);
    return {role,path:rel,sha256:digest,bytes:bytes.byteLength,payloadSchema:"FixtureArtifactV1",manifestPath:manifestRel,manifestHash:fileHash(manifestPath)};
  }

  function makeFixture(name,{through=5,withAdoption=true}={}){
    const root=path.join(scratchRoot,name);fs.mkdirSync(path.join(root,"build","runtime"),{recursive:true});
    fs.mkdirSync(path.join(root,"build","config"),{recursive:true});fs.mkdirSync(path.join(root,"build","schemas"),{recursive:true});
    writeJson(root,"build/config/llm_routing.json",{fixture:true});writeJson(root,"build/schemas/FixtureSchemaV1.schema.json",{type:"object"});
    if(withAdoption)writeJson(root,"build/runtime/engine_release_adoption.json",{engineTreeHash:"fixture-tree"});
    let previous=null;
    for(let index=0;index<=through;index+=1){
      const id=stageId(index),outputs=[];
      if(index===0){
        outputs.push(writeOutput(root,id,"run-config",{runId:fixtureRunId}));
        outputs.push(writeOutput(root,id,"input-set",{episodeId:fixtureEpisode,jobId:fixtureJobId,files:[]}));
        outputs.push(writeOutput(root,id,"retained-boundary",{episodeId:fixtureEpisode,sourceJobId:fixtureJobId,artifacts:[]}));
      }else if(index===2){
        outputs.push(writeOutput(root,id,"alignment-binding",{audioInput:{audioPath:"assets/fixture-audio.bin",audioSha256:sha256Hex("audio")}}));
      }else if(index===3){
        outputs.push(writeOutput(root,id,"opportunities",{schemaVersion:"PipelineArtifactSetV1",episodeId:fixtureEpisode,runId:fixtureRunId,kind:"opportunities",items:[]}));
      }else outputs.push(writeOutput(root,id,`stage-${id.toLowerCase()}`,{stageId:id,fixture:true,value:`${name}:${id}`}));
      const dependencies=previous?[{stageId:previous.stageId,receiptPath:`${pipeline}/receipts/${previous.stageId}.json`,receiptHash:fileHash(receiptFile(root,previous.stageId)),contentIdentity:pStageReceiptContentIdentity(previous)}]:[];
      const receipt={schemaVersion:"PipelineStageReceiptV1",episodeId:fixtureEpisode,jobId:fixtureJobId,runId:fixtureRunId,stageId:id,stageRunId:`${id}-attempt-one`,producerVersion:"w454b7-fixture-v1",inputHashes:{},dependencies,outputs,workUnits:[],gate:{id:`${id.toLowerCase()}-gate-v1`,version:"1",status:"PASS",validationHash:gateHash(id,outputs)},completedAt:"2026-10-09T10:00:00.000Z"};
      writeJson(root,`${pipeline}/receipts/${id}.json`,receipt);previous=receipt;
    }
    const p00=JSON.parse(fs.readFileSync(receiptFile(root,"P00"),"utf8")),runConfig=p00.outputs.find(row=>row.role==="run-config");
    writeJson(root,`${pipeline}/current.json`,{schemaVersion:"PipelinePointerV1",episodeId:fixtureEpisode,jobId:fixtureJobId,runId:fixtureRunId,runConfigPath:runConfig.path,runConfigHash:runConfig.sha256});
    fs.mkdirSync(path.join(root,"build","intake"),{recursive:true});fs.mkdirSync(path.join(root,"scripts",fixtureEpisode),{recursive:true});fs.mkdirSync(path.join(root,"videos",fixtureEpisode,"build","transcript"),{recursive:true});
    writeJson(root,`build/intake/${fixtureEpisode}.json`,{inputs:{audio:{file:"assets/fixture-audio.bin",durationMs:1}}});writeJson(root,"build/intake/current_input_binding.json",{episode:fixtureEpisode,audio:{path:"assets/fixture-audio.bin",sha256:sha256Hex("audio")}});
    writeJson(root,`videos/${fixtureEpisode}/build/transcript/audio.json`,{audioSha256:sha256Hex("audio"),audioDurationMs:1,audioFile:"assets/fixture-audio.bin"});
    writeJson(root,`scripts/${fixtureEpisode}/script_package.v2.json`,{schemaVersion:"ScriptPackageV2",beats:[]});
    fs.mkdirSync(path.join(root,"assets"),{recursive:true});fs.writeFileSync(path.join(root,"assets/fixture-audio.bin"),"audio");
    writeJson(root,"build/config/data_source_registry.json",{sources:[{enabled:true,contractRef:{file:"build/config/data_contract.json"}}]});writeJson(root,"build/config/data_contract.json",{fixture:true});
    writeJson(root,"build/intelligence/channel_profile.json",{fixture:true});
    writeJson(root,`videos/${fixtureEpisode}/build/transcript/narration_alignment.v1.json`,{fixture:true});
    return root;
  }

  async function makeSyntheticResolver(name,gateCalls){
    const engine=path.join(scratchRoot,`${name}-engine`),lib=path.join(engine,"build/tools/lib"),tools=path.join(engine,"build/tools"),schemas=path.join(engine,"build/schemas");
    fs.mkdirSync(lib,{recursive:true});fs.mkdirSync(schemas,{recursive:true});
    fs.copyFileSync(path.join(projectRoot,"build/tools/lib/p_recovery_resolver.mjs"),path.join(lib,"p_recovery_resolver.mjs"));
    const modules=["recovery_resolver.mjs","execution_map.mjs","schema_check.mjs","artifact_manifest.mjs","p_stage_gates_eager.mjs","p_stage_gates.mjs","p00_context.mjs","p_stage_runtime.mjs","stage_input_fingerprint.mjs","validate_once_policy.mjs","model_call_reuse.mjs"];
    for(const name of modules){const file=path.join(name==="execution_map.mjs"?tools:lib,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,"export {};\n");}
    fs.mkdirSync(path.join(lib,"p_stage_gates"),{recursive:true});fs.writeFileSync(path.join(lib,"p_stage_gates","P00.mjs"),"export {};\n");
    writeJson(engine,"build/schemas/PipelineStageReceiptV1.schema.json",{type:"object"});writeJson(engine,"build/schemas/FixtureSchemaV1.schema.json",{type:"object"});
    const spec=(file)=>pathToFileURL(file),hashCanonical=value=>{
      const normalize=value=>Array.isArray(value)?value.map(normalize):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,normalize(value[key])])):value;
      return JSON.stringify(normalize(value));
    };
    const contentIdentity=receipt=>sha256Hex(hashCanonical({stageId:receipt.stageId,outputs:receipt.outputs.map(row=>({role:row.role,sha256:row.sha256})).sort((a,b)=>a.role<b.role?-1:a.role>b.role?1:0)}));
    const depErrors=({receipt,previousReceipt,previousReceiptHash,requireReceiptHash=false}={})=>{
      if(receipt?.stageId==="P00")return receipt.dependencies?.length===0?[]:["P00 must not have dependencies"];
      const prior=`P${String(Number(String(receipt?.stageId||"").slice(1))-1).padStart(2,"0")}`,dependency=receipt?.dependencies?.[0];
      if(!previousReceipt||previousReceipt.stageId!==prior||previousReceipt.episodeId!==receipt.episodeId||previousReceipt.jobId!==receipt.jobId||previousReceipt.runId!==receipt.runId)return ["stage dependency predecessor identity is missing or stale"];
      if(receipt.dependencies?.length!==1||dependency?.stageId!==prior)return ["stage dependency binding is malformed"];
      if(dependency.contentIdentity!==undefined&&dependency.contentIdentity!==contentIdentity(previousReceipt))return ["stage dependency content identity is stale"];
      if(dependency.contentIdentity===undefined&&dependency.receiptHash!==previousReceiptHash)return ["stage dependency receipt hash is stale"];
      if(requireReceiptHash&&dependency.receiptHash!==previousReceiptHash)return ["closed stage dependency receipt hash is stale"];
      return [];
    };
    const exportsByModule={
      "recovery_resolver.mjs":{RecoveryState:{NOT_STARTED:"NOT_STARTED",COMPLETED_VALID:"COMPLETED_VALID",COMPLETED_STALE:"COMPLETED_STALE"}},
      "execution_map.mjs":{loadExecutionMap:()=>map},
      "schema_check.mjs":{validate:()=>[]},
      "artifact_manifest.mjs":{validateArtifactManifest:()=>({ok:true,errors:[]})},
      "p_stage_gates_eager.mjs":{validatePStage:({stageId})=>{gateCalls.set(stageId,(gateCalls.get(stageId)||0)+1);return {ok:true,errors:[]};}},
      "p_stage_gates.mjs":{},
      "p00_context.mjs":{assessP00Currency:({runId})=>({ok:true,errors:[],context:{contextHash:"synthetic-current-context",inputHashes:{},runConfig:{runId},profile:{}}})},
      "p_stage_runtime.mjs":{pStageDependencyErrors:depErrors,pStageReceiptContentIdentity:contentIdentity},
      "stage_input_fingerprint.mjs":{canonicalizeForHash:hashCanonical,sha256Hex:value=>`sha256:${crypto.createHash("sha256").update(value).digest("hex")}`},
      "validate_once_policy.mjs":{VALIDATE_ONCE_CEILING_MS:604800000},
      // W454B3D2: the resolver verifies receipt modelCalls reusedFrom bindings (synthetic receipts carry none).
      "model_call_reuse.mjs":{verifyModelCallReuseSync:()=>({ok:true,errors:[]})},
    };
    for(const name of modules)mock.module(spec(path.join(name==="execution_map.mjs"?tools:lib,name)),{exports:exportsByModule[name]});
    const imported=await import(spec(path.join(lib,"p_recovery_resolver.mjs")).href);
    return {engine,resolvePRecovery:imported.resolvePRecovery};
  }

  function configureP00Scope(root,runId,jobId){
    const writeRunOutput=(role,payload)=>{
      const relative=role==="run-config"?`${pipeline}/runs/${runId}/run_config.json`:`${pipeline}/runs/${runId}/stage-files/P00/${role}.json`,manifestPath=`${relative}.manifest.json`,bytes=Buffer.from(`${JSON.stringify(payload)}\n`),digest=sha256Hex(bytes),manifest=createArtifactManifest({runId,artifactType:role,producerVersion:"w454b7-eviction",contentHash:digest,payloadSchema:{name:"FixtureArtifactV1",version:"V1"},sourceRefs:[],metadata:{stageId:"P00",episodeId:fixtureEpisode}}),file=path.join(root,...relative.split("/")),manifestFile=path.join(root,...manifestPath.split("/"));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);fs.writeFileSync(manifestFile,`${JSON.stringify(manifest,null,2)}\n`);return {role,path:relative,sha256:digest,bytes:bytes.length,payloadSchema:"FixtureArtifactV1",manifestPath,manifestHash:fileHash(manifestFile)};
    };
    const outputs=[writeRunOutput("run-config",{runId}),writeRunOutput("input-set",{episodeId:fixtureEpisode,jobId,files:[]}),writeRunOutput("retained-boundary",{episodeId:fixtureEpisode,sourceJobId:jobId,artifacts:[]})],receipt={schemaVersion:"PipelineStageReceiptV1",episodeId:fixtureEpisode,jobId,runId,stageId:"P00",stageRunId:"P00-attempt",producerVersion:"w454b7-eviction",inputHashes:{},dependencies:[],outputs,workUnits:[],gate:{id:"p00-gate-v1",version:"1",status:"PASS",validationHash:gateHash("P00",outputs)},completedAt:"2026-10-09T10:00:00.000Z"};
    writeJson(root,`${pipeline}/receipts/P00.json`,receipt);writeJson(root,`${pipeline}/current.json`,{schemaVersion:"PipelinePointerV1",episodeId:fixtureEpisode,jobId,runId,runConfigPath:outputs[0].path,runConfigHash:outputs[0].sha256});
  }

  const resolve=(root,{at=Date.now(),customMap=map}={})=>resolvePRecovery({root,episode:fixtureEpisode,job:{episode:fixtureEpisode},map:customMap,now:at});
  const count=id=>counters.gate.get(id)||0;
  const setOutputPayload=(root,row,payload)=>{
    const bytes=Buffer.from(`${JSON.stringify(payload)}\n`),digest=sha256Hex(bytes),file=outputFile(root,row),manifestPath=manifestFile(root,row),manifest=readJson(manifestPath);
    fs.writeFileSync(file,bytes);manifest.contentHash=digest;manifest.artifactId=(awaitArtifactId(digest));fs.writeFileSync(manifestPath,`${JSON.stringify(manifest,null,2)}\n`);
    row.sha256=digest;row.bytes=bytes.byteLength;row.manifestHash=fileHash(manifestPath);
  };
  const awaitArtifactId=digest=>`artifact-v1-${digest.slice("sha256:".length)}`;
  const updateReceipt=(root,id,mutate)=>{const file=receiptFile(root,id),receipt=readJson(file);mutate(receipt);receipt.gate.validationHash=gateHash(id,receipt.outputs);writeJson(root,`${pipeline}/receipts/${id}.json`,receipt);};

  if(memoGroup==="a") test("unchanged eligible P04 and P05 receipts run once per process while currency and checkedAt stay fresh",()=>{
    resetCounters();const root=makeFixture("unchanged",{through:5});
    const first=resolve(root,{at:1000}),second=resolve(root,{at:2000});
    assert.equal(first.states[4].state,"COMPLETED_VALID");assert.equal(first.states[5].state,"COMPLETED_VALID");
    assert.deepEqual([...counters.gate.entries()].sort(),Array.from({length:6},(_,i)=>[stageId(i),1]));
    assert.equal(counters.currency,2);assert.deepEqual(second.states,first.states);assert.equal(second.firstRequired.id,"P06");assert.notEqual(second.checkedAt,first.checkedAt);
  });

  if(memoGroup==="a") test("touching an output invalidates and reseeds, while changed bytes and deletion stay stale",()=>{
    resetCounters();const root=makeFixture("output-mutation",{through:4});resolve(root,{at:10000});
    const receipt=readJson(receiptFile(root,"P04")),row=receipt.outputs[0],file=outputFile(root,row),before=fs.statSync(file,{bigint:true});
    const touched=new Date(Number(before.mtimeMs)+2000);fs.utimesSync(file,touched,touched);
    assert.notEqual(fs.statSync(file,{bigint:true}).ctimeNs,before.ctimeNs,"the restored-mtime guard has a changed ctime");
    resolve(root,{at:11000});assert.equal(count("P04"),2);
    const original=fs.readFileSync(file),originalManifest=fs.readFileSync(manifestFile(root,row)),stableStat=fs.statSync(file,{bigint:true});fs.writeFileSync(file,original);fs.utimesSync(file,new Date(Number(stableStat.atimeMs)),new Date(Number(stableStat.mtimeMs)));
    assert.notEqual(fs.statSync(file,{bigint:true}).ctimeNs,stableStat.ctimeNs,"same-size content write with restored mtime changes ctime");resolve(root,{at:11500});assert.equal(count("P04"),3);
    const different=Buffer.from(JSON.stringify({different:"a longer changed payload"})+"\n");
    fs.writeFileSync(file,different);const stale=resolve(root,{at:12000});assert.equal(stale.states[4].state,"COMPLETED_STALE");assert.ok(stale.states[4].errors[0].includes("output hash mismatch"));
    fs.writeFileSync(file,original);resolve(root,{at:12500});fs.unlinkSync(manifestFile(root,row));const missingManifest=resolve(root,{at:12750});assert.equal(missingManifest.states[4].state,"COMPLETED_STALE");
    fs.writeFileSync(manifestFile(root,row),originalManifest);resolve(root,{at:12900});fs.unlinkSync(file);const missing=resolve(root,{at:13000});assert.equal(missing.states[4].state,"COMPLETED_STALE");
  });

  if(memoGroup==="a") test("manifest metadata, pointer, map, root, and run identities cannot borrow a pass",()=>{
    resetCounters();const root=makeFixture("identity-binding",{through:4});resolve(root,{at:20000});
    const receipt=readJson(receiptFile(root,"P04")),manifest=manifestFile(root,receipt.outputs[0]);
    const replacement=path.join(path.dirname(manifest),"replacement.tmp");fs.writeFileSync(replacement,fs.readFileSync(manifest));fs.renameSync(replacement,manifest);resolve(root,{at:21000});assert.equal(count("P04"),2);
    const changedMap=structuredClone(map);changedMap.stages[4].name="fixture map revision";resolve(root,{at:21500,customMap:changedMap});assert.equal(count("P04"),3,"the whole active map is part of the identity");
    const pointer=path.join(root,...`${pipeline}/current.json`.split("/"));const pointerValue=readJson(pointer);pointerValue.runId="run-v1-"+"a".repeat(64);writeJson(root,`${pipeline}/current.json`,pointerValue);assert.equal(resolve(root,{at:22000}).firstRequired.id,"P00");
    const valid=makeFixture("identity-second-root",{through:4});resolve(valid,{at:23000});assert.equal(count("P04"),4);
  });

  if(memoGroup==="a") test("gate-hash, malformed receipt, and stale owner bindings do not reuse a prior pass",()=>{
    resetCounters();const root=makeFixture("receipt-invalidations",{through:4});resolve(root,{at:23500});
    const original=fs.readFileSync(receiptFile(root,"P04")),invalid=readJson(receiptFile(root,"P04"));invalid.gate.validationHash="sha256:"+"0".repeat(64);writeJson(root,`${pipeline}/receipts/P04.json`,invalid);
    assert.equal(resolve(root,{at:23600}).states[4].state,"COMPLETED_STALE");fs.writeFileSync(receiptFile(root,"P04"),original);assert.equal(resolve(root,{at:23700}).states[4].state,"COMPLETED_VALID");assert.equal(count("P04"),3);
    const wrongSchema=readJson(receiptFile(root,"P04"));wrongSchema.schemaVersion="MalformedReceipt";writeJson(root,`${pipeline}/receipts/P04.json`,wrongSchema);assert.equal(resolve(root,{at:23800}).states[4].state,"COMPLETED_STALE");
    const wrongOwner=makeFixture("wrong-owner",{through:4}),ownerPointer=readJson(path.join(wrongOwner,...`${pipeline}/current.json`.split("/")));ownerPointer.jobId="other-fixture-job";writeJson(wrongOwner,`${pipeline}/current.json`,ownerPointer);assert.equal(resolve(wrongOwner,{at:23900}).firstRequired.id,"P00");
  });

  if(memoGroup==="b") test("out-of-root paths and links refuse memo eligibility",()=>{
    resetCounters();const root=makeFixture("unsafe-path",{through:4});resolve(root,{at:23950});
    updateReceipt(root,"P04",receipt=>{receipt.outputs[0].path="C:\\outside\\payload.json";});assert.equal(resolve(root,{at:23975}).states[4].state,"COMPLETED_STALE");
    resetCounters();const linked=makeFixture("symlink-output",{through:4});resolve(linked,{at:23980});
    const receipt=readJson(receiptFile(linked,"P04")),file=outputFile(linked,receipt.outputs[0]),backup=`${file}.fixture-backup`;fs.renameSync(file,backup);
    try{fs.symlinkSync(path.basename(backup),file);resolve(linked,{at:23985});resolve(linked,{at:23990});assert.equal(count("P04"),3,"a file link never creates a memo hit");}
    catch(error){if(!["EPERM","EACCES","ENOSYS","EINVAL"].includes(error.code))throw error;}
    finally{if(fs.existsSync(file)&&fs.lstatSync(file).isSymbolicLink())fs.unlinkSync(file);if(fs.existsSync(backup))fs.renameSync(backup,file);}
  });

  if(memoGroup==="b") test("non-output P02 audio and P03 script-package inputs invalidate their own bodies",()=>{
    resetCounters();const root=makeFixture("non-output-inputs",{through:3});resolve(root,{at:24000});
    fs.writeFileSync(path.join(root,"assets/fixture-audio.bin"),"audio changed");resolve(root,{at:25000});assert.equal(count("P02"),2);
    writeJson(root,`scripts/${fixtureEpisode}/script_package.v2.json`,{schemaVersion:"ScriptPackageV2",beats:[{fixture:true}]});resolve(root,{at:26000});
    assert.equal(count("P02"),3);assert.equal(count("P03"),2);
  });

  if(memoGroup==="b") test("source, schema, and newly-created engine-rebind ledger changes invalidate",()=>{
    resetCounters();const root=makeFixture("guard-mutations",{through:4});resolve(root,{at:27000});
    writeJson(root,"build/schemas/AddedAfterWarm.schema.json",{type:"object"});resolve(root,{at:28000});assert.equal(count("P04"),2);
    const runDirectory=path.join(root,...`${pipeline}/runs/${fixtureRunId}`.split("/"));fs.mkdirSync(runDirectory,{recursive:true});fs.writeFileSync(path.join(runDirectory,"engine_rebinds.jsonl"),"{}\n");
    resolve(root,{at:29000});assert.equal(count("P04"),3);
  });

  if(memoGroup==="b") test("B2 content dependency remains authoritative and legacy receipts retain hash fallback",()=>{
    resetCounters();const root=makeFixture("b2-content",{through:5});resolve(root,{at:34000});
    updateReceipt(root,"P04",receipt=>{receipt.completedAt="2026-10-10T10:00:00.000Z";receipt.stageRunId="P04-attempt-two";});
    resolve(root,{at:35000});assert.equal(count("P04"),2);assert.equal(count("P05"),1,"same admitted output content preserves downstream memo after predecessor bookkeeping changes");
    const p04=readJson(receiptFile(root,"P04")),p04row=p04.outputs[0],p04file=outputFile(root,p04row),changed={stageId:"P04",fixture:true,value:"same-length-value"};
    setOutputPayload(root,p04row,changed);updateReceipt(root,"P04",receipt=>{receipt.outputs=p04.outputs;});
    const stale=resolve(root,{at:36000});assert.equal(stale.states[5].state,"COMPLETED_STALE");assert.ok(stale.states[5].errors[0].includes("content identity is stale"));
    void p04file;

    resetCounters();const legacyRoot=makeFixture("b2-legacy",{through:5}),p05=readJson(receiptFile(legacyRoot,"P05"));delete p05.dependencies[0].contentIdentity;p05.dependencies[0].receiptHash=fileHash(receiptFile(legacyRoot,"P04"));writeJson(legacyRoot,`${pipeline}/receipts/P05.json`,p05);
    resolve(legacyRoot,{at:37000});updateReceipt(legacyRoot,"P04",receipt=>{receipt.completedAt="2026-10-11T10:00:00.000Z";});
    const legacyStale=resolve(legacyRoot,{at:38000});assert.equal(legacyStale.states[5].state,"COMPLETED_STALE");assert.ok(legacyStale.states[5].errors[0].includes("receipt hash is stale"));
  });

  if(memoGroup==="c") test("seven-day expiry, clock rollback, and the 128-scope bound use process-local insertion time",async()=>{
    resetCounters();const root=makeFixture("ttl",{through:0});resolve(root,{at:100000});resolve(root,{at:100000+604800000});assert.equal(count("P00"),2,"the exact shared ceiling expires");
    resolve(root,{at:100001});assert.equal(count("P00"),3,"a negative memo age forces a fresh body");resolve(root,{at:100002});assert.equal(count("P00"),4,"the rollback selection is not reseeded");
    const sourceRoot=makeFixture("source-census",{through:0}),sourceCalls=new Map(),sourceResolver=await makeSyntheticResolver("source-census",sourceCalls),p00Map={...map,stages:map.stages.slice(0,1)};
    sourceResolver.resolvePRecovery({root:sourceRoot,episode:fixtureEpisode,job:{episode:fixtureEpisode},map:p00Map,now:150000});
    fs.writeFileSync(path.join(sourceResolver.engine,"build/tools/helper.mjs"),"export const changed=1;\n");sourceResolver.resolvePRecovery({root:sourceRoot,episode:fixtureEpisode,job:{episode:fixtureEpisode},map:p00Map,now:150001});assert.equal(sourceCalls.get("P00"),2,"source-tree metadata mutation forces validation");
    writeJson(sourceResolver.engine,"build/schemas/AddedAfterWarm.schema.json",{type:"string"});sourceResolver.resolvePRecovery({root:sourceRoot,episode:fixtureEpisode,job:{episode:fixtureEpisode},map:p00Map,now:150002});assert.equal(sourceCalls.get("P00"),3,"schema membership mutation forces validation");
    const sourceRun=path.join(sourceRoot,...`${pipeline}/runs/${fixtureRunId}`.split("/"));fs.mkdirSync(sourceRun,{recursive:true});fs.writeFileSync(path.join(sourceRun,"engine_rebinds.jsonl"),"{}\n");sourceResolver.resolvePRecovery({root:sourceRoot,episode:fixtureEpisode,job:{episode:fixtureEpisode},map:p00Map,now:150003});assert.equal(sourceCalls.get("P00"),4,"a newly-created rebind ledger changes the common guard");
    const scopeRoot=makeFixture("scope-limit",{through:0}),syntheticCalls=new Map(),synthetic=await makeSyntheticResolver("scope-limit",syntheticCalls),scopeMap={...map,stages:map.stages.slice(0,1)};
    let firstReceipt=null,firstPointer=null;
    for(let index=0;index<129;index+=1){const runId=`run-v1-${sha256Hex(`scope:${index}`).slice(7)}`,jobId=`${fixtureJobId}-scope-${index}`;configureP00Scope(scopeRoot,runId,jobId);if(index===0){firstReceipt=fs.readFileSync(receiptFile(scopeRoot,"P00"));firstPointer=fs.readFileSync(path.join(scopeRoot,...`${pipeline}/current.json`.split("/")));}synthetic.resolvePRecovery({root:scopeRoot,episode:fixtureEpisode,job:{episode:fixtureEpisode},map:scopeMap,now:200000+index});}
    assert.equal(syntheticCalls.get("P00"),129);
    fs.writeFileSync(receiptFile(scopeRoot,"P00"),firstReceipt);fs.writeFileSync(path.join(scopeRoot,...`${pipeline}/current.json`.split("/")),firstPointer);
    synthetic.resolvePRecovery({root:scopeRoot,episode:fixtureEpisode,job:{episode:fixtureEpisode},map:scopeMap,now:201000});assert.equal(syntheticCalls.get("P00"),130,"the first of 129 scopes was evicted");
  });

  if(memoGroup==="c") test("P00 currency failure and gate failure evict a prior successful body result",()=>{
    resetCounters();const root=makeFixture("failure-eviction",{through:4});resolve(root,{at:30000});
    currencyControl.fail=true;assert.equal(resolve(root,{at:31000}).states[4].state,"COMPLETED_STALE");currencyControl.fail=false;
    gateControl.fail.add("P04");assert.equal(resolve(root,{at:32000}).states[4].state,"COMPLETED_STALE");assert.equal(resolve(root,{at:32500}).states[4].state,"COMPLETED_STALE");gateControl.fail.clear();
    assert.equal(resolve(root,{at:33000}).states[4].state,"COMPLETED_VALID");assert.equal(count("P04"),4);
    writeJson(root,"build/config/data_contract.json",{fixture:true,changed:true});
    gateControl.throws.add("P04");assert.equal(resolve(root,{at:34000}).states[4].state,"COMPLETED_STALE");gateControl.throws.clear();
    assert.equal(resolve(root,{at:35000}).states[4].state,"COMPLETED_VALID");assert.equal(count("P04"),6,"a thrown gate evicts and is never memoized");
  });

  if(memoGroup==="c") test("missing adoption disables memo and P06 always runs its gate",()=>{
    resetCounters();const root=makeFixture("unsupported-live",{through:6,withAdoption:false});
    resolve(root,{at:40000});resolve(root,{at:41000});assert.equal(count("P04"),2);assert.equal(count("P06"),2);
  });

  if(memoGroup==="c") test("unsafe metadata and a race during validation are misses, and a race returns stale",()=>{
    resetCounters();const root=makeFixture("unsafe-race",{through:4});resolve(root,{at:42000});
    const receipt=readJson(receiptFile(root,"P04")),target=outputFile(root,receipt.outputs[0]),originalLstatForUnreadable=fs.lstatSync;
    const unreadable=mock.method(fs,"lstatSync",(file,...args)=>{if(path.resolve(String(file))===path.resolve(target))throw Object.assign(new Error("fixture stat denied"),{code:"EACCES"});return originalLstatForUnreadable(file,...args);});
    resolve(root,{at:43000});unreadable.mock.restore();assert.equal(count("P04"),2,"unreadable stat target disables reuse but the real body still runs");
    const originalLstat=fs.lstatSync,unknownInode=mock.method(fs,"lstatSync",(file,...args)=>{
      const stat=originalLstat(file,...args);if(path.resolve(String(file))!==path.resolve(target))return stat;
      return new Proxy(stat,{get(inner,key){if(key==="ino")return 0n;const value=Reflect.get(inner,key,inner);return typeof value==="function"?value.bind(inner):value;}});
    });
    resolve(root,{at:44000});unknownInode.mock.restore();assert.equal(count("P04"),3,"unsupported inode metadata cannot create a hit");
    gateControl.hook=input=>{if(input.stageId==="P04")fs.writeFileSync(target,"changed during gate\n");};
    // A real output change during validation is caught by the uncached re-validation of the current bytes.
    const raced=resolve(root,{at:45000});gateControl.hook=null;assert.equal(raced.states[4].state,"COMPLETED_STALE");assert.ok(raced.states[4].errors.length>0);
  });

  if(memoGroup==="d") test("a guard-only change during validation is a memo miss, never a stale stage (2026-10-11 frontier flapping)",()=>{
    resetCounters();const root=makeFixture("guard-race",{through:4});resolve(root,{at:42000});
    const routing=path.join(root,"build/config/llm_routing.json"),bytes=fs.readFileSync(routing);
    gateControl.hook=input=>{if(input.stageId==="P04"){fs.writeFileSync(routing,bytes);const later=new Date(Date.now()+5000);fs.utimesSync(routing,later,later);}};
    const raced=resolve(root,{at:46000});gateControl.hook=null;
    assert.equal(raced.states[4].state,"COMPLETED_VALID",`identical bytes rewritten mid-validation keep the stage valid: ${JSON.stringify(raced.states[4].errors)}`);
  });

  if(memoGroup==="d") test("P06 and P09 remain live, and closed P13 ignores purged predecessor media but rechecks final evidence",()=>{
    resetCounters();const root=makeFixture("late-gates",{through:9});resolve(root,{at:46000});resolve(root,{at:47000});assert.equal(count("P06"),2);assert.equal(count("P09"),2);
    gateControl.fail.add("P09");assert.equal(resolve(root,{at:48000}).states[9].state,"COMPLETED_STALE");gateControl.fail.clear();
    const closed=makeFixture("closed-p13",{through:13});const first=resolve(closed,{at:49000});assert.equal(first.closedRun,true);assert.equal(count("P13"),1);
    const p01=readJson(receiptFile(closed,"P01"));fs.unlinkSync(outputFile(closed,p01.outputs[0]));fs.writeFileSync(path.join(closed,"purged-fixture.bin"),"recreated");
    const second=resolve(closed,{at:50000});assert.equal(second.closedRun,false);assert.equal(second.firstRequired.id,"P13");assert.equal(count("P13"),2);
    const final=makeFixture("closed-final-media",{through:13});resolve(final,{at:51000});const p13=readJson(receiptFile(final,"P13"));fs.unlinkSync(outputFile(final,p13.outputs[0]));
    const finalStale=resolve(final,{at:52000});assert.equal(finalStale.closedRun,false);assert.equal(finalStale.firstRequired.id,"P13");
  });

  if(memoGroup==="d") test("the real-gate child covers P04 registry and opportunity references",()=>{
    const result=spawnSync(process.execPath,[mockFlag,entry],{cwd:projectRoot,env:{...process.env,W454B7_REAL_P04_REGRESSION:"1"},encoding:"utf8",shell:false,windowsHide:true,timeout:CHILD_TIMEOUT_MS,maxBuffer:2*1024*1024});
    if(result.error?.code==="EPERM")return;
    assert.equal(result.status,0,`${result.stderr||""}${result.stdout||""}`);
  });

  if(memoGroup==="d") test("a fresh process has an empty memo",()=>{
    const root=makeFixture("fresh-process",{through:4});resolve(root,{at:50000});
    const result=spawnSync(process.execPath,[mockFlag,entry],{cwd:projectRoot,env:{...process.env,W454B7_CHILD_PROBE:"1",W454B7_PROBE_ROOT:root},encoding:"utf8",shell:false,windowsHide:true,timeout:CHILD_TIMEOUT_MS,maxBuffer:1024*1024});
    if(result.error?.code==="EPERM")return;
    assert.equal(result.status,0,`${result.stderr||""}${result.stdout||""}`);assert.match(result.stdout,/"P04":1/);
  });
}

async function runFreshProcessProbe(){
  const {mock}=await import("node:test"),root=process.env.W454B7_PROBE_ROOT;
  mock.module(new URL("../lib/p_stage_gates_eager.mjs",import.meta.url),{exports:{validatePStage:({stageId})=>{globalThis.__w454b7Calls??={};globalThis.__w454b7Calls[stageId]=(globalThis.__w454b7Calls[stageId]||0)+1;return {ok:true,errors:[]};}}});
  mock.module(new URL("../lib/p_stage_runtime.mjs",import.meta.url),{exports:{pStageDependencyErrors:()=>[],pStageReceiptContentIdentity:()=>"sha256:"+"0".repeat(64)}});
  mock.module(new URL("../lib/p00_context.mjs",import.meta.url),{exports:{assessP00Currency:()=>({ok:true,errors:[],context:{contextHash:"fixture-context-current",inputHashes:{}}})}});
  const {resolvePRecovery}=await import("../lib/p_recovery_resolver.mjs"),{loadExecutionMap}=await import("../execution_map.mjs"),{assertFixtureEpisode}=await import("../lib/fixture_episode.mjs");
  // The parent fixture owns the episode identity; the child reads it from the single fixture episode directory.
  const file=path.join(root,"build/runtime/pipeline"),episodes=fs.readdirSync(file,{withFileTypes:true}).filter(row=>row.isDirectory()).map(row=>row.name);
  if(episodes.length!==1)throw new Error(`fresh-process probe expects one fixture episode, found ${episodes.length}`);
  const episode=assertFixtureEpisode(episodes[0],"fresh W454B7 child process identity");
  const pointer=JSON.parse(fs.readFileSync(path.join(file,episode,"current.json"),"utf8"));
  const fixtureMap=loadExecutionMap(projectRoot);
  // The fixture identity is encoded in the persisted pointer; use it instead of inventing an episode.
  resolvePRecovery({root,episode:pointer.episodeId,job:{episode:pointer.episodeId},map:fixtureMap},{ });
  process.stdout.write(JSON.stringify(globalThis.__w454b7Calls||{}));return 0;
}

async function runRealP04Regression(){
  const {mock}=await import("node:test");
  mock.module(new URL("../lib/p00_context.mjs",import.meta.url),{exports:{assessP00Currency:({runId})=>({ok:true,errors:[],context:{contextHash:"real-p04-fixture-context",inputHashes:{},runConfig:{runId}}}),resolveApprovedProfile:()=>null,loadBoundP00Context:()=>null,loadChannelTargetLock:()=>({targets:null})}});
  const [resolverModule,mapModule,artifactModule,runtimeModule,gateModule,fingerprintModule,fixtureModule]=await Promise.all([
    import("../lib/p_recovery_resolver.mjs"),import("../execution_map.mjs"),import("../lib/artifact_manifest.mjs"),import("../lib/p_stage_runtime.mjs"),import("../lib/p_stage_gates/P04.mjs"),import("../lib/stage_input_fingerprint.mjs"),import("../lib/fixture_episode.mjs"),
  ]);
  const {resolvePRecovery}=resolverModule,{loadExecutionMap}=mapModule,{createArtifactManifest}=artifactModule,{pStageReceiptContentIdentity}=runtimeModule,{validateP04}=gateModule,{canonicalizeForHash,sha256Hex}=fingerprintModule,{assertFixtureEpisode}=fixtureModule;
  const root=fs.mkdtempSync(path.join(process.env.TQP_TEST_TEMP_ROOT||path.join(projectRoot,".tmp"),"w454b7-real-p04-")),episode=assertFixtureEpisode(`EP9${String(process.pid%100).padStart(2,"0")}`,"real W454B7 P04 registry reference regression"),runId=`run-v1-${sha256Hex(`real-p04:${process.pid}`).slice(7)}`,jobId=`fixture-real-p04-${process.pid}`,base=`build/runtime/pipeline/${episode}`,map=loadExecutionMap(projectRoot);
  const write=(relative,value)=>{const file=path.join(root,...relative.split("/"));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`${JSON.stringify(value,null,2)}\n`);return file;};
  const row=(stageId,role,payload)=>{const relative=stageId==="P00"&&role==="run-config"?`${base}/runs/${runId}/run_config.json`:`${base}/runs/${runId}/stage-files/${stageId}/${role}.json`,manifestPath=`${relative}.manifest.json`,bytes=Buffer.from(`${JSON.stringify(payload)}\n`),digest=sha256Hex(bytes),manifest=createArtifactManifest({runId,artifactType:role,producerVersion:"w454b7-real-p04",contentHash:digest,payloadSchema:{name:"FixtureArtifactV1",version:"V1"},sourceRefs:[],metadata:{stageId,episodeId:episode}});const file=path.join(root,...relative.split("/")),manifestFile=path.join(root,...manifestPath.split("/"));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);write(manifestPath,manifest);return {role,path:relative,sha256:digest,bytes:bytes.length,payloadSchema:"FixtureArtifactV1",manifestPath,manifestHash:`sha256:${crypto.createHash("sha256").update(fs.readFileSync(manifestFile)).digest("hex")}`};};
  try{
    write("build/schemas/FixtureSchemaV1.schema.json",{type:"object"});
    const registry=JSON.parse(fs.readFileSync(path.join(projectRoot,"build/config/data_source_registry.json"),"utf8"));registry.sources.find(source=>source.id==="wikidata").contractRef.file="build/config/fixture-data-contract.json";
    // Keyed sources enabled by W753e (GeoNames, Sketchfab) bind a separate, never-mutated fixture contract.
    const keyed={};for(const source of registry.sources.filter(source=>source.enabled&&source.contractRef&&source.contractRef.file==="build/config/provider_contracts.json")){source.contractRef.file="build/config/fixture-keyed-contract.json";const [group,id]=source.contractRef.path.split(".");(keyed[group]||(keyed[group]={}))[id]={fixture:true};}
    write("build/config/fixture-keyed-contract.json",keyed);
    write("build/config/data_source_registry.json",registry);write("build/config/fixture-data-contract.json",{geodataProviders:{wikidata:{fixture:true}}});write("build/config/llm_routing.json",{});write("build/runtime/engine_release_adoption.json",{engineTreeHash:"fixture"});
    const receipts=[];
    for(let index=0;index<=4;index+=1){const stageId=`P${String(index).padStart(2,"0")}`,outputs=[];
      if(index===0){outputs.push(row(stageId,"run-config",{runId}));outputs.push(row(stageId,"input-set",{episodeId:episode,jobId,files:[]}));outputs.push(row(stageId,"retained-boundary",{episodeId:episode,sourceJobId:jobId,artifacts:[]}));}
      else if(index===3)outputs.push(row(stageId,"opportunities",{schemaVersion:"PipelineArtifactSetV1",episodeId:episode,runId,kind:"opportunities",items:[{opportunityId:"fixture-opportunity",dataRefs:[{kind:"coordinates",refIds:[]}],context:{places:[],entities:[]}}]}));
      else if(index===4){
        const provider={schemaVersion:"ProviderPreflightV1",current:true,providers:[],checkedAt:"2026-10-09T10:00:00Z"};
        const set=(kind,items=[])=>({schemaVersion:"PipelineArtifactSetV1",episodeId:episode,runId,kind,items});
        const {canonicalHash}=await import("../lib/data_source_router.mjs"),{sealDataValueRow,sealDataValueSet}=await import("../lib/p_data_values.mjs");
        const dataValue=sealDataValueRow({opportunityId:"fixture-opportunity",dataKind:"coordinates",refId:null,query:{label:null,contextTerms:[]},status:"UNRESOLVED",sourceId:null,value:null,provenance:null,rights:null,attempts:[],code:"NO_REF_IDS"});
        const data=sealDataValueSet({episodeId:episode,runId,registryHash:canonicalHash(registry),values:[dataValue]});
        outputs.push(row(stageId,"provider-preflight",provider),row(stageId,"candidates",set("candidates")),row(stageId,"query-ledger",set("queryLedger")),row(stageId,"candidate-ledger",set("candidateLedger")),row(stageId,"source-materializations",{schemaVersion:"AssetMaterializationManifestV1",episodeId:episode,runId,assets:[]}),row(stageId,"data-values",data));
      }else outputs.push(row(stageId,`stage-${stageId.toLowerCase()}`,{stageId}));
      const dependencies=receipts.length?[{stageId:receipts.at(-1).stageId,receiptPath:`${base}/receipts/${receipts.at(-1).stageId}.json`,receiptHash:`sha256:${crypto.createHash("sha256").update(fs.readFileSync(path.join(root,...`${base}/receipts/${receipts.at(-1).stageId}.json`.split("/")))).digest("hex")}`,contentIdentity:pStageReceiptContentIdentity(receipts.at(-1))}]:[];
      const receipt={schemaVersion:"PipelineStageReceiptV1",episodeId:episode,jobId,runId,stageId,stageRunId:`${stageId}-attempt`,producerVersion:"w454b7-real-p04",inputHashes:{},dependencies,outputs,workUnits:[],gate:{id:`${stageId.toLowerCase()}-gate-v1`,version:"1",status:"PASS",validationHash:sha256Hex(canonicalizeForHash({stageId,outputs,errors:[]}))},completedAt:"2026-10-09T10:00:00Z"};write(`${base}/receipts/${stageId}.json`,receipt);receipts.push(receipt);
    }
    const p00=receipts[0].outputs[0];write(`${base}/current.json`,{schemaVersion:"PipelinePointerV1",episodeId:episode,jobId,runId,runConfigPath:p00.path,runConfigHash:p00.sha256});
    const p03Row=receipts[3].outputs[0],p03File=path.join(root,...p03Row.path.split("/"));
    const rewriteOutput=(stageIndex,outputIndex,payload)=>{
      const receipt=receipts[stageIndex],output=receipt.outputs[outputIndex],bytes=Buffer.from(`${JSON.stringify(payload)}\n`),digest=sha256Hex(bytes),payloadFile=path.join(root,...output.path.split("/")),manifestFile=path.join(root,...output.manifestPath.split("/")),manifest=JSON.parse(fs.readFileSync(manifestFile,"utf8"));
      fs.writeFileSync(payloadFile,bytes);manifest.contentHash=digest;manifest.artifactId=`artifact-v1-${digest.slice(7)}`;fs.writeFileSync(manifestFile,`${JSON.stringify(manifest,null,2)}\n`);output.sha256=digest;output.bytes=bytes.length;output.manifestHash=`sha256:${crypto.createHash("sha256").update(fs.readFileSync(manifestFile)).digest("hex")}`;
      write(`${base}/receipts/${receipt.stageId}.json`,receipt);receipt.gate.validationHash=sha256Hex(canonicalizeForHash({stageId:receipt.stageId,outputs:receipt.outputs,errors:[]}));write(`${base}/receipts/${receipt.stageId}.json`,receipt);
    };
    let calls=0;
    const options={assessCurrency:({root:fixtureRoot,episode:fixtureEpisode,runId:fixtureRunId})=>({ok:true,errors:[],context:{contextHash:"real-p04-fixture-context",inputHashes:{},runConfig:{runId:fixtureRunId},profile:{}}}),validateGate:(input)=>{
      if(input.stageId!=="P04")return {ok:true,errors:[]};
      calls+=1;
      const context={root,episode,runId,jobId,paths:{receipts:path.join(root,...`${base}/receipts`.split("/"))},capabilitySnapshot:null,profile:null,policy:null};
      return validateP04({context,outputs:input.outputs,phase:"resume"});
    }};
    const run=()=>resolvePRecovery({root,episode,job:{episode},map:{...map,stages:map.stages.slice(0,5)}},options);
    const first=run();assert.equal(first.states[4].state,"COMPLETED_VALID",JSON.stringify(first.states[4].errors));
    const second=run();assert.equal(second.states[4].state,"COMPLETED_VALID");assert.equal(calls,1,"unchanged real P04 gate is memoized");
    write("build/config/fixture-data-contract.json",{geodataProviders:{wikidata:null}});const third=run();assert.equal(third.states[4].state,"COMPLETED_STALE");assert.equal(calls,2,"contract metadata change forces the real gate");
    write("build/config/fixture-data-contract.json",{geodataProviders:{wikidata:{valid:true}}});
    rewriteOutput(3,0,{schemaVersion:"PipelineArtifactSetV1",episodeId:episode,runId,kind:"opportunities",items:[]});
    const updatedP03=JSON.parse(fs.readFileSync(path.join(root,...`${base}/receipts/P03.json`.split("/")),"utf8")),p04=JSON.parse(fs.readFileSync(path.join(root,...`${base}/receipts/P04.json`.split("/")),"utf8"));
    p04.dependencies[0].receiptHash=`sha256:${crypto.createHash("sha256").update(fs.readFileSync(path.join(root,...`${base}/receipts/P03.json`.split("/")))).digest("hex")}`;p04.dependencies[0].contentIdentity=pStageReceiptContentIdentity(updatedP03);write(`${base}/receipts/P04.json`,p04);
    const fourth=run();assert.equal(fourth.states[4].state,"COMPLETED_STALE");assert.equal(calls,3,"malformed opportunities force the real gate and failure");
    return 0;
  }catch(error){process.stderr.write(`${error.stack||error.message}\n`);return 1;}
  finally{if(fs.existsSync(root)){const lstat=file=>fs.lstatSync(file);const check=directory=>{if(lstat(directory).isSymbolicLink())throw new Error("unsafe real-gate fixture cleanup link");if(lstat(directory).isDirectory())for(const name of fs.readdirSync(directory))check(path.join(directory,name));};check(root);fs.rmSync(root,{recursive:true,force:false});}}
}
