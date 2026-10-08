import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {FIXTURE_EPISODE_RE} from "./lib/fixture_episode.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {classifyPFailure,commitPStage,validatePStageResult,writePArtifact,installPStageCodexServices} from "./lib/p_stage_runtime.mjs";
import {createRunConfig} from "./lib/stage_input_fingerprint.mjs";
import {computeWorkUnitKey} from "./lib/work_unit_key.mjs";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
test("typed failure classification preserves action and eligibility",()=>{
  const value=classifyPFailure({error:{code:"CAPABILITY_UNAVAILABLE",action:"PAUSE_CHECKPOINT",retryable:true,nextEligibleAt:"2030-01-01T00:00:00.000Z",message:"typed pause"}});
  assert.equal(value.status,"BLOCKED");assert.equal(value.error.code,"CAPABILITY_UNAVAILABLE");assert.equal(value.error.action,"PAUSE_CHECKPOINT");assert.equal(value.error.retryable,true);assert.equal(value.nextEligibleAt,"2030-01-01T00:00:00.000Z");assert.equal(value.error.nextEligibleAt,value.nextEligibleAt);
});
const episode=`EP9${String(Date.now()%100).padStart(2,"0")}`;assert.match(episode,FIXTURE_EPISODE_RE);
const h=`sha256:${"a".repeat(64)}`,input={episodeId:episode,channelId:"fixture-channel",engineCommit:"0".repeat(40),adoptedEngineTreeHash:"1".repeat(64),profileHash:h,policyHash:h,capabilitySnapshotHash:h,deliveryProfileHash:h,providerContractHashes:{},inputHashes:{"script.md":h},reasoningEffort:"medium"};
assert.equal(createRunConfig(input).runId,createRunConfig({...input,inputHashes:{"script.md":h}}).runId);assert.notEqual(createRunConfig(input).runId,createRunConfig({...input,inputHashes:{"script.md":`sha256:${"b".repeat(64)}`}}).runId);
const schema=JSON.parse(fs.readFileSync(new URL("../schemas/PipelineStageReceiptV1.schema.json",import.meta.url),"utf8"));assert.ok(validateSchema({schemaVersion:"PipelineStageReceiptV1",unexpected:true},schema).length);
assert.equal(classifyPFailure({error:{code:"TRANSPORT_FAILURE",message:"offline"},attempt:1}).status,"BACKOFF");assert.equal(classifyPFailure({error:{code:"TRANSPORT_FAILURE",message:"offline"},attempt:3}).status,"BLOCKED");
assert.equal(classifyPFailure({error:{code:"TRANSPORT_FAILURE",message:"offline"},attempt:1,now:1_800_000_000_000}).nextEligibleAt,new Date(1_800_000_060_000).toISOString(),"first transport backoff is bounded to one minute");
assert.equal(classifyPFailure({error:{code:"RENDER_FAILURE",message:"renderer failed"},attempt:1}).status,"BACKOFF");assert.equal(classifyPFailure({error:{code:"RENDER_FAILURE",message:"renderer failed"},attempt:2}).status,"BLOCKED");
assert.equal(classifyPFailure({error:{code:"AUTH_UNAVAILABLE",message:"auth unavailable",nextEligibleAt:"2030-01-01T00:00:00.000Z"},attempt:1}).nextEligibleAt,"2030-01-01T00:00:00.000Z");
assert.equal(classifyPFailure({error:{code:"STALE_CHECKPOINT",message:"changed"},attempt:1}).error.action,"REOPEN_CHECKPOINT");
const admissionFailure=classifyPFailure({error:{code:"output-budget-rejected",admissionReason:"NATIVE_RESERVATION_UNQUALIFIED",message:"sanitized"}});assert.equal(admissionFailure.error.code,"output-budget-rejected");assert.equal(admissionFailure.error.action,"BLOCK_RUN");assert.equal(admissionFailure.error.retryable,false);assert.match(admissionFailure.error.message,/output-budget-rejected:NATIVE_RESERVATION_UNQUALIFIED/);
const explicitMeasure=async()=>({inputTokens:0,source:"fixture",evidenceHash:h}),serviceContext={root:process.cwd(),services:{measureCodexInput:explicitMeasure}};await installPStageCodexServices(serviceContext);assert.equal(serviceContext.services.measureCodexInput,explicitMeasure);assert.equal(typeof serviceContext.services.codexOutputCapability,"function");
const resultSchema=JSON.parse(fs.readFileSync(new URL("../schemas/PipelineStageResultV1.schema.json",import.meta.url),"utf8"));
const failure={schemaVersion:"PipelineStageResultV1",episodeId:episode,jobId:"fixture-job",runId:createRunConfig(input).runId,stageId:"P00",stageRunId:"attempt-1",status:"BLOCKED",receiptPath:"build/receipt.json",receiptHash:h,error:null,nextEligibleAt:null};
assert.deepEqual(validateSchema(failure,resultSchema),[]);assert.equal(validatePStageResult(failure).ok,false,"failure results cannot carry a receipt");
const root=makeTestTempDir("p-stage-runtime-fixture-");
try {
  const runConfig=createRunConfig(input),checkpointStore=openCheckpointStore({root,runId:runConfig.runId});
  const context={root,episode,jobId:"fixture-job",runId:runConfig.runId,runConfig,stageId:"P00",stageRunId:"attempt-1",paths:{base:path.join(root,"build","runtime","pipeline",episode),run:path.join(root,"build","runtime","pipeline",episode,"runs",runConfig.runId),receipts:path.join(root,"build","runtime","pipeline",episode,"receipts")},checkpointStore};
  const configPath=`build/runtime/pipeline/${episode}/runs/${runConfig.runId}/run_config.json`;
  const row=await writePArtifact({context,role:"run-config",relativePath:configPath,payload:runConfig,schema:"RunConfigV1"});
  const key=computeWorkUnitKey({runId:runConfig.runId,stageId:"P00",unitType:"bind",unitId:"run-config",producerVersion:"p-stage-v1",inputHashes:input.inputHashes});
  checkpointStore.writeCheckpoint(key,{workUnitId:key,runId:runConfig.runId,inputHashes:input.inputHashes,status:"running",attempt:1,retryClass:"none",startedAt:new Date().toISOString()});
  checkpointStore.completeCheckpoint(key,row.manifestHash);
  fs.writeFileSync(path.join(root,configPath),"{}");
  await assert.rejects(()=>writePArtifact({context,role:"run-config",relativePath:configPath,payload:runConfig,schema:"RunConfigV1"}),/STALE_CHECKPOINT/);
  const invalidContext={...context,paths:{...context.paths,receipts:path.join(root,"empty-receipts")}};
  await assert.rejects(()=>commitPStage({context:invalidContext,outputs:[],workUnits:[]}),/P00 output/);
  assert.equal(fs.existsSync(path.join(invalidContext.paths.receipts,"P00.json")),false,"failed output validation must not publish a receipt");
} finally {removeTempDirSafe(root);}
for(const relative of ["p00_bind_qualify.mjs","p01_script_evidence.mjs","p02_narration_alignment.mjs","lib/p_retained_adapters.mjs"]){const source=fs.readFileSync(new URL(`./${relative}`,import.meta.url),"utf8");assert(!/(?:spawn|spawnSync)\s*\(|(?:https?|ftp):\/\//i.test(source),`${relative} must not introduce ASR/TTS/network child dispatch`);}
const runtimeSource=fs.readFileSync(new URL("./lib/p_stage_runtime.mjs",import.meta.url),"utf8");assert(runtimeSource.indexOf("await installPStageCodexServices(context")<runtimeSource.indexOf("createProductionMediaServices({context})"),"Codex service defaults install before media adapters");assert(runtimeSource.indexOf("await installPStageCodexServices(context")<runtimeSource.indexOf("createP12ProductionServices({context})"),"Codex service defaults install before delivery adapters");
console.log("P stage runtime tests passed");
