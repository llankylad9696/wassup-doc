import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {FIXTURE_EPISODE_RE} from "./lib/fixture_episode.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {classifyPFailure,commitPStage,validatePStageResult,writePArtifact,installPStageCodexServices} from "./lib/p_stage_runtime.mjs";
import {modelCallIdentity,writeModelCallReuse} from "./lib/model_call_reuse.mjs";
import {resolvePRecovery,verifyReceiptModelCallReuse} from "./lib/p_recovery_resolver.mjs";
import {createRunConfig} from "./lib/stage_input_fingerprint.mjs";
import {canonicalizeForHash,sha256Hex} from "./lib/stage_input_fingerprint.mjs";
import {createArtifactManifest} from "./lib/artifact_manifest.mjs";
import {computeWorkUnitKey} from "./lib/work_unit_key.mjs";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
test("typed failure classification preserves action and eligibility",()=>{
  const value=classifyPFailure({error:{code:"CAPABILITY_UNAVAILABLE",action:"PAUSE_CHECKPOINT",retryable:true,nextEligibleAt:"2030-01-01T00:00:00.000Z",message:"typed pause"}});
  assert.equal(value.status,"BLOCKED");assert.equal(value.error.code,"CAPABILITY_UNAVAILABLE");assert.equal(value.error.action,"PAUSE_CHECKPOINT");assert.equal(value.error.retryable,true);assert.equal(value.nextEligibleAt,"2030-01-01T00:00:00.000Z");assert.equal(value.error.nextEligibleAt,value.nextEligibleAt);
});
test("a director pause mid-stage writes a valid retryable DEFERRED result, never a crash",()=>{
  // 2026-10-16: STAGE_PAUSED was missing from the result schema's code enum, so the paused P04 wrote no result.json and the
  // supervisor held it as STAGE_PROCESS_EXITED_WITHOUT_RESULT (nonretryable).
  const classified=classifyPFailure({error:Object.assign(new Error("STAGE_PAUSED: director hold"),{code:"STAGE_PAUSED"})});
  assert.equal(classified.status,"DEFERRED");assert.equal(classified.error.retryable,true);
  const result={schemaVersion:"PipelineStageResultV1",episodeId:"EP901",jobId:"fixture-job",runId:`run-v1-${"a".repeat(64)}`,stageId:"P04",stageRunId:"fixture-run",status:classified.status,receiptPath:null,receiptHash:null,error:classified.error,nextEligibleAt:null};
  const checked=validatePStageResult(result);assert.equal(checked.ok,true,checked.errors.join("; "));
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
  const reuseRoot=path.join(root,"reuse"),identity=modelCallIdentity({episode,owner:"fixture-owner",fields:{task:"fixture-task"}}),source={recordedAt:new Date().toISOString(),requestId:"source-request",responseId:"source-response",runId:"source-run",sessionId:"source-session",stageRunId:"source-stage-run"};
  const reuseRecord=await writeModelCallReuse({root:reuseRoot,episode,identity:identity.identity,identitySha256:identity.identitySha256,source,result:{status:"PASS",value:"fixture"},validation:{status:"PASS",validatorIdentityHash:h,validate:async()=>true}});
  const reusedFrom={runId:source.runId,requestId:source.requestId,identitySha256:identity.identitySha256,recordSha256:reuseRecord.recordSha256};
  const modelCall={taskName:"fixture-task",logicalUnitId:h,executionHash:h,provider:"codex-subscription",model:"gpt-6-luna",transport:"fixture",accountId:null,sessionId:"session",requestId:"request",responseId:null,policyHash:h,reusedFrom};
  const reusedReceipt={modelCalls:[modelCall]};
  assert.deepEqual(verifyReceiptModelCallReuse({root:reuseRoot,episode,receipt:reusedReceipt}),{results:[{index:0,reusedFrom,ok:true,errors:[]}],errors:[]},"a valid reuse binding verifies");
  assert.deepEqual(verifyReceiptModelCallReuse({root:reuseRoot,episode,receipt:{modelCalls:[{...modelCall,reusedFrom:{...reusedFrom,runId:"foreign-run"}}]}}).errors.length,1,"foreign source identity is stale");
  assert.deepEqual(verifyReceiptModelCallReuse({root:reuseRoot,episode,receipt:{modelCalls:[{...modelCall,reusedFrom:{...reusedFrom,recordSha256:h}}]}}).errors.length,1,"tampered source binding is stale");
  const reuseFile=path.join(reuseRoot,"build","runtime","pipeline",episode,"model_calls",`${identity.identitySha256.slice("sha256:".length)}.json`);
  fs.writeFileSync(reuseFile,"{}\n");
  assert.equal(verifyReceiptModelCallReuse({root:reuseRoot,episode,receipt:reusedReceipt}).errors.length,1,"tampered source record is stale");
  fs.rmSync(reuseFile);
  assert.equal(verifyReceiptModelCallReuse({root:reuseRoot,episode,receipt:reusedReceipt}).errors.length,1,"missing source is stale");
  fs.mkdirSync(path.join(path.dirname(reuseFile),"quarantine"),{recursive:true});fs.writeFileSync(path.join(path.dirname(reuseFile),"quarantine","source.bad"),"{}\n");
  assert.equal(verifyReceiptModelCallReuse({root:reuseRoot,episode,receipt:reusedReceipt}).errors.length,1,"quarantined source is stale");
  assert.deepEqual(verifyReceiptModelCallReuse({root:reuseRoot,episode,receipt:{modelCalls:[{...modelCall,reusedFrom:undefined}].map(({reusedFrom:_ignored,...row})=>row)}}),{results:[],errors:[]},"receipts without reusedFrom retain existing validation behavior");
  assert.equal(validateSchema({...modelCall,reusedFrom:{...reusedFrom,unexpected:true}},schema.properties.modelCalls.items.oneOf[0]).length>0,true,"malformed reuse bindings fail receipt schema validation");
  await writeModelCallReuse({root:reuseRoot,episode,identity:identity.identity,identitySha256:identity.identitySha256,source,result:{status:"PASS",value:"fixture"},validation:{status:"PASS",validatorIdentityHash:h,validate:async()=>true}});
  const runId=`run-v1-${"b".repeat(64)}`,jobId="fixture-reuse-job",runConfigPath=`build/runtime/pipeline/${episode}/runs/${runId}/run_config.json`,manifestPath=`${runConfigPath}.manifest.json`,receiptPath=`build/runtime/pipeline/${episode}/receipts/P00.json`,runConfigBytes=`${JSON.stringify({episodeId:episode})}\n`,outputHash=sha256Hex(runConfigBytes),manifest=createArtifactManifest({runId,artifactType:"run-config",producerVersion:"p-stage-v1",contentHash:outputHash,payloadSchema:{name:"RunConfigV1",version:"V1"},sourceRefs:[],metadata:{stageId:"P00",episodeId:episode}}),manifestBytes=`${JSON.stringify(manifest)}\n`,manifestHash=sha256Hex(manifestBytes),output={role:"run-config",path:runConfigPath,sha256:outputHash,bytes:Buffer.byteLength(runConfigBytes),payloadSchema:"RunConfigV1",manifestPath,manifestHash};
  fs.mkdirSync(path.dirname(path.join(reuseRoot,runConfigPath)),{recursive:true});fs.mkdirSync(path.dirname(path.join(reuseRoot,receiptPath)),{recursive:true});fs.writeFileSync(path.join(reuseRoot,runConfigPath),runConfigBytes);fs.writeFileSync(path.join(reuseRoot,manifestPath),manifestBytes);fs.writeFileSync(path.join(reuseRoot,"build/runtime/pipeline",episode,"current.json"),JSON.stringify({episodeId:episode,jobId,runId,runConfigPath,runConfigHash:outputHash}));
  const writeReuseReceipt=reference=>{const outputs=[output],receipt={schemaVersion:"PipelineStageReceiptV1",episodeId:episode,jobId,runId,stageId:"P00",stageRunId:"fixture-stage-run",producerVersion:"p-stage-v1",inputHashes:{},dependencies:[],outputs,workUnits:[],modelCalls:[{...modelCall,reusedFrom:reference}],gate:{id:"p00-gate-v1",version:"1",status:"PASS",validationHash:sha256Hex(canonicalizeForHash({stageId:"P00",outputs,errors:[]}))},completedAt:new Date().toISOString()};fs.writeFileSync(path.join(reuseRoot,receiptPath),`${JSON.stringify(receipt)}\n`);};
  const resolveReuse=()=>resolvePRecovery({root:reuseRoot,episode,job:{episode},map:{pipelineId:"p00-p13-v1",stages:[{id:"P00",name:"P00"}]}},{assessCurrency:()=>({ok:true,errors:[]}),validateGate:()=>({ok:true,errors:[]})}).states[0];
  writeReuseReceipt(reusedFrom);assert.equal(resolveReuse().state,"COMPLETED_VALID",`resolver accepts a valid source binding: ${resolveReuse().errors.join("; ")}`);
  writeReuseReceipt({...reusedFrom,runId:"foreign-run"});assert.equal(resolveReuse().state,"COMPLETED_STALE","resolver stales a foreign source binding");
  writeReuseReceipt({...reusedFrom,recordSha256:h});assert.equal(resolveReuse().state,"COMPLETED_STALE","resolver stales a tampered binding");
  writeReuseReceipt(reusedFrom);fs.writeFileSync(reuseFile,"{}\n");assert.equal(resolveReuse().state,"COMPLETED_STALE","resolver stales a tampered source record");
  fs.rmSync(reuseFile);assert.equal(resolveReuse().state,"COMPLETED_STALE","resolver stales a missing source");
  fs.mkdirSync(path.join(path.dirname(reuseFile),"quarantine"),{recursive:true});fs.writeFileSync(path.join(path.dirname(reuseFile),"quarantine","source.bad"),"{}\n");assert.equal(resolveReuse().state,"COMPLETED_STALE","resolver stales a quarantined source");
  const runConfig=createRunConfig(input),checkpointStore=openCheckpointStore({root,runId:runConfig.runId});
  const context={root,episode,jobId:"fixture-job",runId:runConfig.runId,runConfig,stageId:"P00",stageRunId:"attempt-1",paths:{base:path.join(root,"build","runtime","pipeline",episode),run:path.join(root,"build","runtime","pipeline",episode,"runs",runConfig.runId),receipts:path.join(root,"build","runtime","pipeline",episode,"receipts")},checkpointStore};
  const configPath=`build/runtime/pipeline/${episode}/runs/${runConfig.runId}/run_config.json`;
  const row=await writePArtifact({context,role:"run-config",relativePath:configPath,payload:runConfig,schema:"RunConfigV1"});
  const key=computeWorkUnitKey({runId:runConfig.runId,stageId:"P00",unitType:"bind",unitId:"run-config",producerVersion:"p-stage-v1",inputHashes:input.inputHashes});
  checkpointStore.writeCheckpoint(key,{workUnitId:key,runId:runConfig.runId,inputHashes:input.inputHashes,status:"running",attempt:1,retryClass:"none",startedAt:new Date().toISOString()});
  checkpointStore.completeCheckpoint(key,row.manifestHash);
  fs.writeFileSync(path.join(root,configPath),"{}");
  await assert.rejects(()=>writePArtifact({context,role:"run-config",relativePath:configPath,payload:runConfig,schema:"RunConfigV1"}),/STALE_CHECKPOINT/);
  // Shared-path output (scripts/<ep>/...): a newer run supersedes an older run's output and manifest; the same run still may not rewrite it.
  const sharedPath=`scripts/${episode}/shared_output.json`;
  await writePArtifact({context,role:"shared-output",relativePath:sharedPath,payload:runConfig,schema:"RunConfigV1"});
  fs.writeFileSync(path.join(root,sharedPath),"{\"older\":true}\n");
  await assert.rejects(()=>writePArtifact({context,role:"shared-output",relativePath:sharedPath,payload:runConfig,schema:"RunConfigV1"}),/STALE_CHECKPOINT/,"the same run cannot replace its changed shared output");
  const newerRun={...context,runId:`run-v1-${"c".repeat(64)}`};
  const superseded=await writePArtifact({context:newerRun,role:"shared-output",relativePath:sharedPath,payload:runConfig,schema:"RunConfigV1"});
  assert.equal(superseded.manifest.runId,newerRun.runId,"a newer run supersedes an older run's shared output and manifest");
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,`${sharedPath}.manifest.json`),"utf8")).runId,newerRun.runId);
  const kept=path.join(root,"build","runtime","pipeline",episode,"runs",runConfig.runId,"superseded",sharedPath);
  assert.equal(fs.readFileSync(kept,"utf8"),"{\"older\":true}\n","the older run's output is moved into its own run folder, not deleted");
  assert.equal(JSON.parse(fs.readFileSync(`${kept}.manifest.json`,"utf8")).runId,runConfig.runId);
  const invalidContext={...context,paths:{...context.paths,receipts:path.join(root,"empty-receipts")}};
  await assert.rejects(()=>commitPStage({context:invalidContext,outputs:[],workUnits:[]}),/P00 output/);
  assert.equal(fs.existsSync(path.join(invalidContext.paths.receipts,"P00.json")),false,"failed output validation must not publish a receipt");
} finally {removeTempDirSafe(root);}
for(const relative of ["p00_bind_qualify.mjs","p01_script_evidence.mjs","p02_narration_alignment.mjs","lib/p_retained_adapters.mjs"]){const source=fs.readFileSync(new URL(`./${relative}`,import.meta.url),"utf8");assert(!/(?:spawn|spawnSync)\s*\(|(?:https?|ftp):\/\//i.test(source),`${relative} must not introduce ASR/TTS/network child dispatch`);}
const runtimeSource=fs.readFileSync(new URL("./lib/p_stage_runtime.mjs",import.meta.url),"utf8");assert(runtimeSource.indexOf("await installPStageCodexServices(context")<runtimeSource.indexOf("createProductionMediaServices({context})"),"Codex service defaults install before media adapters");assert(runtimeSource.indexOf("await installPStageCodexServices(context")<runtimeSource.indexOf("createP12ProductionServices({context})"),"Codex service defaults install before delivery adapters");
{const failureStart=runtimeSource.indexOf("classifyPFailure({error"),failureBlock=runtimeSource.slice(failureStart,runtimeSource.indexOf("const payload={schemaVersion:",failureStart));assert(["error_detail.json","redactSecretText(JSON.stringify({schemaVersion:1,stageId,chain}","item=item.cause","admissionReason"].every(token=>failureBlock.includes(token)),"a failed P attempt records the redacted original error and cause chain in error_detail.json");}
console.log("P stage runtime tests passed");
// P02 owns narration_alignment.v1.json: P00 must never freeze it as an input, or every later run's P02 finds P00 stale (2026-10-11).
assert.match(runtimeSource,/if\(path\.basename\(rel\)==="narration_alignment\.v1\.json"\)continue;/,"P00 never freezes P02's narration alignment output");
// One source of truth for stage error codes: every classifier code must be writable in a stage result (EP001 rehearsal 2026-10-17:
// VISUAL_MIX_TARGET_MISSED was classifier-only and crashed the P07 stage-result write instead of blocking the run cleanly).
{const common=JSON.parse(fs.readFileSync(new URL("../schemas/CommonErrorV1.schema.json",import.meta.url),"utf8")).properties.code.enum,stageResult=JSON.parse(fs.readFileSync(new URL("../schemas/PipelineStageResultV1.schema.json",import.meta.url),"utf8")).properties.error.properties.code.enum;
assert.deepEqual([...stageResult].sort(),[...common].sort(),"PipelineStageResultV1 error codes equal CommonErrorV1 codes");
for(const code of common.filter(row=>row!=="STAGE_PAUSED")){const classified=classifyPFailure({error:Object.assign(new Error(`fixture ${code}`),{code})});assert.equal(classified.error.code,code,`${code} keeps its code`);assert.deepEqual(validateSchema(classified.error,JSON.parse(fs.readFileSync(new URL("../schemas/CommonErrorV1.schema.json",import.meta.url),"utf8"))),[],`${code} classifies to a valid CommonErrorV1`);}
const mix=classifyPFailure({error:Object.assign(new Error("VISUAL_MIX_TARGET_MISSED maps actual 0 target 2"),{code:"VISUAL_MIX_TARGET_MISSED"})});assert.deepEqual([mix.error.action,mix.status],["BLOCK_RUN","BLOCKED"]);}
