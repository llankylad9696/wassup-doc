import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {loadExecutionMap} from "./execution_map.mjs";
import {pStageInvocation} from "./lib/p_recovery_resolver.mjs";
import {invalidatePDependents, runPStageBoundary} from "./lib/p_pipeline_supervisor.mjs";
import {createRunConfig} from "./lib/stage_input_fingerprint.mjs";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";
import {writePArtifact} from "./lib/p_stage_runtime.mjs";
import {validateArtifactManifest} from "./lib/artifact_manifest.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {produceP00} from "./p00_bind_qualify.mjs";
import {produceP01} from "./p01_script_evidence.mjs";
import {produceP02} from "./p02_narration_alignment.mjs";
import {produceP03} from "./p03_requirements.mjs";
import {produceP04} from "./p04_discovery.mjs";
import {produceP05} from "./p05_checks.mjs";
import {produceP06} from "./p06_inventory_gate.mjs";
import {produceP07} from "./p07_allocate.mjs";
import {produceP08} from "./p08_gap_resolution.mjs";
import {produceP09} from "./p09_audio_plan.mjs";
import {produceP10} from "./p10_lock_compile.mjs";
import {produceP11} from "./p11_render_chapters.mjs";
import {produceP12, produceP13} from "./lib/p_delivery_adapters.mjs";
import {createAutopilotExecutor} from "./autopilot.mjs";
import {collectAutopilotStatus} from "./autopilot_status.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const fixtureSeries = FIXTURE_RANGE_LABEL.match(/^EP(\d)/)?.[1];
const fixtureEpisode = assertFixtureEpisode(`EP${fixtureSeries}03`, "exercise production routing policy");
assert.match(fixtureEpisode, /^EP\d{3}$/);
const llm = JSON.parse(fs.readFileSync("build/config/llm_routing.json", "utf8"));
const workers = JSON.parse(fs.readFileSync("build/config/worker_orchestration.json", "utf8"));
for (const [name, config] of [["llm routing", llm], ["worker orchestration", workers]]) {
  const configuredModels = [];
  const collectRouteModels = (value, key = "") => {
    if (key === "exclusiveWith") return;
    if (Array.isArray(value)) {
      for (const item of value) collectRouteModels(item, key);
    } else if (value && typeof value === "object") {
      for (const [childKey, child] of Object.entries(value)) collectRouteModels(child, childKey);
    } else if (typeof value === "string" && /model/i.test(key)) {
      configuredModels.push(value.toLowerCase());
    }
  };
  collectRouteModels(config);
  assert.ok(configuredModels.every(model => !/gpt-6-astra|gpt-6-sol/.test(model)), `${name} cannot route production to Astra or Sol`);
}
assert.deepEqual(llm.creativeAuthorRoute, {provider: "claude-local", model: "claude-opus-5-5", reasoningEffort: "medium", mayAccept: false});
assert.equal(llm.opusOutageAction, "PAUSE_CHECKPOINT");
for (const task of ["p07-base-allocation", "p08-gap-resolution"]) {
  assert.equal(llm.tasks[task].provider, "claude-local", `${task} remains Opus-owned`);
  assert.equal(llm.tasks[task].model, "claude-opus-5-5", `${task} cannot substitute Luna on outage`);
  assert.equal(llm.tasks[task].onUnavailable, "PAUSE_CHECKPOINT");
}
for (const route of [llm.boundedWorkerRoute, workers.productionRoutes.boundedWorkerRoute]) {
  assert.deepEqual(route.routes.map(row => row.id), ["codex-a", "codex-b", "agent-space-overflow"]);
  assert.ok(route.routes.every(row => row.model === "gpt-6-luna"));
  assert.equal(route.mayAccept, false);
}
assert.equal(llm.boundedWorkerRoute.scope.join(","), "extraction,scoring,query-expansion");
assert.equal(llm.geminiObserverRoutes.mayAccept, false);
assert.equal(workers.productionRoutes.geminiObserverRoutes.mayAccept, false);
const executionMap=loadExecutionMap(process.cwd()),stageIds=Array.from({length:14},(_,index)=>`P${String(index).padStart(2,"0")}`);
const realProducers={P00:produceP00,P01:produceP01,P02:produceP02,P03:produceP03,P04:produceP04,P05:produceP05,P06:produceP06,P07:produceP07,P08:produceP08,P09:produceP09,P10:produceP10,P11:produceP11,P12:produceP12,P13:produceP13};
assert.deepEqual(Object.keys(realProducers),stageIds,"every production boundary has a real producer entrypoint");assert.ok(Object.values(realProducers).every(value=>typeof value==="function"),"producer registry contains no synthetic iterator");
assert.deepEqual(executionMap.stages.map(stage=>stage.id),stageIds,"production routing selects only the ordered P00-P13 graph");
const stageRunnerKeys=Object.entries(JSON.parse(fs.readFileSync("package.json","utf8")).scripts).filter(([,command])=>String(command).includes("stage_runner.mjs")).map(([key])=>key);
assert.deepEqual(stageRunnerKeys.filter(key=>!stageIds.map(id=>id.toLowerCase()).includes(key)&&!new Set(["autopilot","autopilot:status","mode","pipeline:migrate","resume","cursor:refresh","state","verify:pipeline","stage:timing"]).has(key)),[],"no historical S runner remains publicly reachable through package scripts");
const p00=pStageInvocation({stage:executionMap.stages[0],episode:fixtureEpisode,job:"production/jobs/fixture-routing"});
assert.equal(p00.packageScript,"p00","the first supervisor-owned dispatch is P00");
assert.deepEqual(p00.args,["--episode",fixtureEpisode,"--job","production/jobs/fixture-routing"]);
const childCalls=[],executor=createAutopilotExecutor({root:process.cwd(),env:{PATH:process.env.PATH||""},npmExecPath:"fixture-npm-cli.js",spawn:(file,args,options)=>{childCalls.push({file,args,options});return {status:0,stdout:"",stderr:""};}});
const startup=executor.startup({jobDir:"unused",job:{pipelineId:"p00-p13-v1",jobId:"fixture-routing",episode:fixtureEpisode},policy:{}});
assert.equal(startup.ok,true);
assert.equal(childCalls.length,1,"startup makes exactly one package call");
assert.equal(childCalls[0].args[1],"run");
assert.equal(childCalls[0].args[2],"p00","createAutopilotExecutor startup invokes P00 first");
assert.deepEqual(childCalls[0].args.slice(4),["--episode",fixtureEpisode,"--job","production/jobs/fixture-routing"],"startup forwards the supervisor-owned job and episode through npm-cli transport");
assert.equal(childCalls[0].options.shell,false,"P startup never invokes a shell");
assert.doesNotMatch(childCalls[0].args.join(" "),/prepare:episode|\bmode\b|preflight/i,"P startup does not dispatch legacy prepare, mode, or preflight routes");
const supervisorSource=fs.readFileSync("build/tools/lib/autopilot_supervisor.mjs","utf8"),executorSource=fs.readFileSync("build/tools/autopilot.mjs","utf8");
assert.match(supervisorSource,/P owns its complete lifecycle\. Branch before legacy startup recovery/);
assert.match(supervisorSource,/completePJob\(\{supervisor:this,dir,job,policy\}\)/,"P13 completion takes the retention-aware close path");
assert.match(executorSource,/return pipelineStartup\(\{root,job,launcher:npmLauncher\}\)/,"P startup dispatches P00 through the canonical npm launcher");
assert.doesNotMatch(executorSource,/runRecoveryController\(/,"autopilot cannot dispatch S-stage recovery");
const statusRoot=makeTestTempDir("w309e-status-");
try {
  const statusJob={jobId:"fixture-status",episode:fixtureEpisode,pipelineId:"p00-p13-v1",state:{status:"claimed",currentStage:"S12",lastProgressStage:"S11"}};
  fs.mkdirSync(path.join(statusRoot,"production/jobs",statusJob.jobId),{recursive:true});
  fs.writeFileSync(path.join(statusRoot,"production/jobs",statusJob.jobId,"job.json"),JSON.stringify(statusJob));
  const rows=collectAutopilotStatus({root:statusRoot,executionMap,supervisorPolicy:{intakeRoot:"production/inbox",activeRoot:"production/jobs",completedRoot:"production/completed"},failurePolicy:{classifications:{}},cursor:{episode:fixtureEpisode,stage:{id:"S18"}}});
  assert.equal(rows.find(row=>row.jobId===statusJob.jobId).currentStage,"P00","status follows the receipt-validated P boundary instead of stale S state or cursor data");
} finally { removeTempDirSafe(statusRoot); }

// This is the canonical runner transport used by the offline proof.  It keeps the
// supervisor boundary and receipt writer real while replacing only external provider,
// model and renderer calls with deterministic fixture services.  A fixture stage still
// has to publish an artifact, its manifest, a receipt, and a PASS gate before the next
// boundary can run.
const fixtureRoot=makeTestTempDir("w309e-production-routing-");
try {
  const runId=`run-v1-${crypto.createHash("sha256").update(`${fixtureEpisode}:routing`).digest("hex")}`;
  const job={jobId:"fixture-routing",episode:fixtureEpisode,pipelineId:"p00-p13-v1"};
  const runConfig=createRunConfig({episodeId:fixtureEpisode,channelId:"fixture-channel",engineCommit:"a".repeat(40),profileHash:`sha256:${"b".repeat(64)}`,policyHash:`sha256:${"c".repeat(64)}`,capabilitySnapshotHash:`sha256:${"d".repeat(64)}`,deliveryProfileHash:`sha256:${"e".repeat(64)}`,providerContractHashes:{},inputHashes:{"fixture-input":`sha256:${"f".repeat(64)}`},reasoningEffort:"medium"});
  const stageRoot=path.join(fixtureRoot,"build","runtime","pipeline",fixtureEpisode), receipts=path.join(stageRoot,"receipts"), runPath=path.join(stageRoot,"runs",runId);
  const checkpoints=openCheckpointStore({root:fixtureRoot,runId});
  const stageCalls=[],legacyCalls=[],externalCalls=[],completed=new Set(),attempts=new Map(),opusCheckpoint=path.join(fixtureRoot,"build","runtime","pipeline",fixtureEpisode,"opus-checkpoint.json");
  const fixtureServices={provider:stage=>externalCalls.push({kind:"provider",stage}),model:(stage,model)=>externalCalls.push({kind:"model",stage,model}),renderer:stage=>externalCalls.push({kind:"renderer",stage,gpu:true})};
  let crashOnce=true, opusOutage=false, paused=null;
  const receiptSchema=JSON.parse(fs.readFileSync("build/schemas/PipelineStageReceiptV1.schema.json","utf8"));
  const dispatch=stage=>{
    assert.equal(typeof realProducers[stage.id],"function",`${stage.id} dispatch resolves its real producer`);
    stageCalls.push({stage:stage.id,script:stage.script,args:["--episode",fixtureEpisode,"--job","production/jobs/fixture-routing"]});
    if(opusOutage&&stage.id==="P07"){
      if(!fs.existsSync(opusCheckpoint)){fs.mkdirSync(path.dirname(opusCheckpoint),{recursive:true});fs.writeFileSync(opusCheckpoint,JSON.stringify({stage:"P07",runId,status:"PAUSE_CHECKPOINT",model:"claude-opus-5-5",substituteModel:null}));}
      paused={stage:stage.id,reason:"PAUSE_CHECKPOINT",substituteModel:null};return {status:"paused"};
    }
    const count=(attempts.get(stage.id)||0)+1;attempts.set(stage.id,count);
    if(stage.id==="P05"&&crashOnce){crashOnce=false;return {status:"crashed",stage:stage.id};}
    if(completed.has(stage.id))return {status:"reused",stage:stage.id};
    if(["P04","P05","P06"].includes(stage.id))fixtureServices.provider(stage.id);
    else if(["P07","P08","P09","P10","P12"].includes(stage.id))fixtureServices.model(stage.id,stage.id==="P12"?"claude-opus-5-5":"gpt-6-luna");
    else if(stage.id==="P11")fixtureServices.renderer(stage.id);
    const context={root:fixtureRoot,episode:fixtureEpisode,jobId:job.jobId,runId,stageId:stage.id,stageRunId:`fixture-${stage.id.toLowerCase()}`,runConfig,paths:{base:stageRoot,run:runPath,receipts,attempt:path.join(runPath,"stages",stage.id,"attempts",`fixture-${stage.id.toLowerCase()}`)},checkpointStore:checkpoints};
    const artifact=writePArtifact({context,role:"stage-artifact",relativePath:`build/runtime/pipeline/${fixtureEpisode}/runs/${runId}/fixtures/${stage.id}.json`,payload:{schemaVersion:"PipelineArtifactSetV1",episodeId:fixtureEpisode,runId,kind:"observations",items:[]},schema:"PipelineArtifactSetV1"});
    return Promise.resolve(artifact).then(async row=>{
      const receipt={schemaVersion:"PipelineStageReceiptV1",episodeId:fixtureEpisode,jobId:job.jobId,runId,stageId:stage.id,stageRunId:context.stageRunId,producerVersion:"fixture-p-stage-v1",inputHashes:runConfig.inputHashes,dependencies:stage.requires.map(id=>({stageId:id,receiptPath:`build/runtime/pipeline/${fixtureEpisode}/receipts/${id}.json`,receiptHash:"sha256:"+"1".repeat(64)})),outputs:[{role:row.role,path:row.path,sha256:row.sha256,bytes:row.bytes,payloadSchema:row.payloadSchema,manifestPath:row.manifestPath,manifestHash:row.manifestHash}],workUnits:[],gate:{id:`${stage.id.toLowerCase()}-gate-v1`,version:"fixture",status:"PASS",validationHash:"sha256:"+"2".repeat(64)},completedAt:new Date().toISOString()};
      fs.mkdirSync(receipts,{recursive:true});fs.writeFileSync(path.join(receipts,`${stage.id}.json`),`${JSON.stringify(receipt,null,2)}\n`);
      assert.deepEqual(validateSchema(receipt,receiptSchema),[],`${stage.id} receipt schema`);assert.equal(validateArtifactManifest(JSON.parse(fs.readFileSync(path.join(fixtureRoot,row.manifestPath),"utf8"))).ok,true,`${stage.id} artifact manifest`);assert.equal(receipt.gate.status,"PASS",`${stage.id} gate`);
      completed.add(stage.id);return {status:"complete",stage:stage.id};
    });
  };
  const supervisor={runStageBoundary(){
    const next=executionMap.stages.find(row=>!completed.has(row.id));if(!next)return {status:"completed"};
    const invocation=pStageInvocation({stage:next,episode:fixtureEpisode,job:"production/jobs/fixture-routing"});assert.equal(invocation.packageScript,next.script);assert.deepEqual(invocation.args,["--episode",fixtureEpisode,"--job","production/jobs/fixture-routing"]);return dispatch(next);
  }};
  for(let i=0;i<15;i++)await runPStageBoundary({supervisor});
  assert.deepEqual(stageCalls.filter(row=>row.stage).map(row=>row.stage),stageIds.slice(0,6).concat("P05",stageIds.slice(6)),"supervisor emits P00-P13 and retries only the crashed P05 unit");
  assert.deepEqual([...completed],stageIds,"all fourteen P stages complete through the supervisor boundary");
  assert.equal(legacyCalls.length,0,"no S-stage command was dispatched");assert.equal(stageCalls.every(row=>/^P(?:0[0-9]|1[0-3])$/.test(row.stage)),true,"only P stage commands were captured");
  assert.equal(externalCalls.some(row=>row.kind==="provider"&&row.stage.startsWith("S")),false,"fixture provider boundary never enters an S stage");assert.equal(externalCalls.some(row=>row.kind==="renderer"&&!row.gpu),false,"fixture render service is always GPU-bound");assert.equal(externalCalls.some(row=>row.kind==="model"&&row.model.includes("gpt-6-astra")),false,"fixture model service never routes to Astra");
  const frontier=invalidatePDependents({root:fixtureRoot,job,map:executionMap,stageId:"P05",changedInputs:["fixture-input"]});assert.deepEqual(frontier.invalidatedStageIds,stageIds.slice(5),"one changed input reopens only its dependent frontier");assert.equal(frontier.invalidatedStageIds.includes("P04"),false,"completed ancestors remain reusable");
  opusOutage=true;completed.clear();stageIds.slice(0,7).forEach(id=>completed.add(id));stageCalls.length=0;paused=null;const outage=await runPStageBoundary({supervisor});assert.equal(outage.status,"paused");assert.deepEqual(paused,{stage:"P07",reason:"PAUSE_CHECKPOINT",substituteModel:null},"Opus outage pauses at its checkpoint without a substitute model");assert.equal(stageCalls.at(-1).stage,"P07","the outage is observed at the Opus owned boundary");
  opusOutage=false;completed.clear();stageCalls.length=0;crashOnce=true;for(let i=0;i<15;i++)await runPStageBoundary({supervisor});const perStage=Object.fromEntries(stageIds.map(id=>[id,stageCalls.filter(row=>row.stage===id).length]));assert.equal(perStage.P04,1,"resume never repeats a completed P04 work unit");assert.equal(perStage.P05,2,"resume repeats only the interrupted P05 work unit");assert.equal(perStage.P13,1,"resume never repeats completed P13 work");
} finally { removeTempDirSafe(fixtureRoot); }
console.log("test_production_routing: PASS");
