#!/usr/bin/env node
// Defect 004: real-map, temp-root proof. Never invokes package scripts, providers, or models.
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AutopilotSupervisor } from "./lib/autopilot_supervisor.mjs";
import { resolveRecovery, RecoveryState } from "./lib/recovery_resolver.mjs";
import { createAutopilotExecutor } from "./autopilot.mjs";
import {buildResidualCommands, runResiduals, materializeResidualPackets} from "./run_generated_residuals.mjs";

const sourceRoot=path.resolve(import.meta.dirname,"../.."),root=fs.mkdtempSync(path.join(os.tmpdir(),"phase35-d004-real-"));
const write=(rel,value={})=>{const file=path.join(root,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:`${JSON.stringify(value,null,2)}\n`);};
const read=rel=>JSON.parse(fs.readFileSync(path.join(sourceRoot,rel),"utf8"));
const map=read("production/EXECUTION_MAP.json"),stages=map.stages.filter(stage=>/^S(?:0[5-9]|1[0-8])$/.test(stage.id));
assert.deepEqual(stages.map(x=>x.id),["S05","S06","S07","S08","S09","S10","S11","S12","S13","S14","S15","S16","S17","S18"],"current real map owns exactly S05-S18");

// Defect 011: exercise the real stage_runner completion path in a harmless temp root.
// This proves repeated --evidence, directory hashing, EP### resolution from production mode,
// and fail-closed recovery for missing/tampered producer evidence without touching live state.
const runnerRoot=fs.mkdtempSync(path.join(os.tmpdir(),"phase35-d011-runner-")),runnerWrite=(rel,value)=>{const file=path.join(runnerRoot,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);};
runnerWrite("build/production_mode.json",JSON.stringify({episode:"EP777",mode:"codex-only"}));
runnerWrite("proofs/EP777/one.txt","one");runnerWrite("proofs/EP777/bundle/a.txt","a");runnerWrite("proofs/EP777/bundle/b.txt","b");
runnerWrite("proof_child.mjs","process.exit(0);\n");
runnerWrite("package.json",JSON.stringify({type:"module",scripts:{"proof:stage":`node build/tools/stage_runner.mjs proof-stage --evidence proofs/EP###/one.txt --evidence proofs/EP###/bundle --next "done" -- node proof_child.mjs EP777`}}));
const runner=spawnSync(process.execPath,[path.join(sourceRoot,"build/tools/stage_runner.mjs"),"proof-stage","--evidence","proofs/EP###/one.txt","--evidence","proofs/EP###/bundle","--next","done","--","node","proof_child.mjs","EP777"],{cwd:runnerRoot,encoding:"utf8",windowsHide:true,shell:false,env:{...process.env,npm_lifecycle_event:"proof:stage",PRODUCTION_AGENT:"codex"}});
assert.equal(runner.status,0,`real stage_runner temp proof failed: ${runner.stderr}`);
const runnerJournal=JSON.parse(fs.readFileSync(path.join(runnerRoot,"build/stage_journal.json"),"utf8")),runnerEvent=runnerJournal.history.find(event=>event.stage==="proof-stage"&&event.event==="completed");
assert(runnerEvent,"real stage_runner wrote a completion event");assert.deepEqual(runnerEvent.evidence.map(item=>item.path.replaceAll("\\","/")),["proofs/EP777/one.txt","proofs/EP777/bundle"],"multiple canonical evidence paths are bound and EP### resolves from production_mode.json");assert(runnerEvent.evidence.every(item=>item.sha256),"file and directory evidence receive SHA-256 bindings");
const runnerStage={id:"S99",name:"proof-stage",stageRunnerName:"proof-stage",script:"proof:stage",evidence:["proofs/EP###/one.txt","proofs/EP###/bundle"]};
let runnerRecovery=resolveRecovery({root:runnerRoot,episode:"EP777",map:{stages:[runnerStage]},journal:runnerJournal});assert.equal(runnerRecovery.stages[0].state,RecoveryState.COMPLETED_VALID,"all stage_runner-bound file and directory evidence recovers as valid");
fs.rmSync(path.join(runnerRoot,"proofs/EP777/bundle/b.txt"));runnerRecovery=resolveRecovery({root:runnerRoot,episode:"EP777",map:{stages:[runnerStage]},journal:runnerJournal});assert.equal(runnerRecovery.stages[0].state,RecoveryState.COMPLETED_STALE,"missing one required evidence item cannot recover as valid");
runnerWrite("proofs/EP777/bundle/b.txt","b-tampered");runnerRecovery=resolveRecovery({root:runnerRoot,episode:"EP777",map:{stages:[runnerStage]},journal:runnerJournal});assert.equal(runnerRecovery.stages[0].state,RecoveryState.COMPLETED_STALE,"changing one bound evidence item makes the completion stale");fs.rmSync(runnerRoot,{recursive:true,force:true});
write("production/EXECUTION_MAP.json",map);write("production/SUPERVISOR_POLICY.json",{schemaVersion:1,productionMode:"codex-only",retryLimit:3,noProgressLimit:2,reasoning:{tier:"cheap",codexModel:"fixture"},costPolicy:"build/config/llm_routing.json"});write("build/config/llm_routing.json",{ceilings:{production:"cheap"}});write("build/intelligence/channel_profile.json",{audience:{language:"en-US"}});write("production/jobs/proof/audio.mp3","fixture");write("production/jobs/proof/script.md","fixture");write("production/jobs/proof/job.json",{jobId:"proof",episode:"EP777",inputs:{audio:"audio.mp3",script:"script.md"}});

const adapterJournal={active:{},history:[]}, adapterGate={ok:true}, adapter=createAutopilotExecutor({root,readJournal:()=>adapterJournal,inspectGate:()=>adapterGate});
const syntheticStage={id:"S05",name:"transcription",script:"transcribe",evidence:["build/transcript/EP###.json"],requires:["S04"],conditional:{kind:"fixture"},persistentSupervisor:{owner:"persistent-supervisor",classification:"persistent-supervisor-owned-stage",workflow:[{id:"transcribe-narration",kind:"deterministic-validator",packageScript:"transcribe",args:["EP###"]}]}};
const resolved=adapter.resolve({episode:"EP777",map:{stages:[syntheticStage]}});
assert.equal(resolved.id,"S05","real production adapter resolves the canonical S05 stage");
assert.equal(resolved.state,RecoveryState.NOT_STARTED,"real adapter preserves recovery state on canonical stage");
assert.deepEqual(resolved.persistentSupervisor.workflow,syntheticStage.persistentSupervisor.workflow,"real adapter preserves the exact persistent workflow");
assert.equal(resolved.script,"transcribe","real adapter preserves canonical script metadata");
const ownershipBranch=stage=>stage.persistentSupervisor?.workflow||stage.outerSupervisor?.workflow?"workflow":stage.unattended?.safe?"recovery-safe":"unowned-stage";
assert.equal(ownershipBranch(resolved),"workflow","resolved recovery shape routes through supervisor ownership");
const routingRoot=fs.mkdtempSync(path.join(os.tmpdir(),"phase35-d007-routing-")),routingWrite=(rel,value)=>{const file=path.join(routingRoot,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:`${JSON.stringify(value)}\n`);};
routingWrite("production/SUPERVISOR_POLICY.json",{schemaVersion:1,productionMode:"codex-only",retryLimit:3,noProgressLimit:2,reasoning:{tier:"cheap",codexModel:"fixture"},costPolicy:"build/config/llm_routing.json"});
routingWrite("build/config/llm_routing.json",{ceilings:{production:"cheap"}});routingWrite("production/EXECUTION_MAP.json",{stages:[syntheticStage]});routingWrite("production/inbox/routing/audio.mp3","fixture");routingWrite("production/inbox/routing/script.md","fixture");routingWrite("production/inbox/routing/job.json",{jobId:"routing",episode:"EP777",inputs:{audio:"audio.mp3",script:"script.md"}});
const routingExecutor=createAutopilotExecutor({root:routingRoot,readJournal:()=>({active:{},history:[]}),inspectGate:()=>({ok:true})});
const routingSupervisor=new AutopilotSupervisor({root:routingRoot,executor:{...routingExecutor,startup:()=>({ok:true})},reasoningAdapter:{run:()=>{throw new Error("workflow execution must be stubbed after routing");}}});
routingSupervisor.executeWorkflow=()=>({ok:true,progressed:true});
assert.equal(routingSupervisor.run().status,"progressed","actual supervisor routing accepts the real adapter's owned workflow boundary");
fs.rmSync(routingRoot,{recursive:true,force:true});
assert.equal(adapter.resolve({episode:"EP777",map:{stages:[]}}),null,"no firstRequired remains null");
assert.equal(ownershipBranch(adapter.resolve({episode:"EP777",map:{stages:[{id:"S99",name:"plain-unowned"}]}})),"unowned-stage","plain non-unattended stage remains unowned");
const missingCanonicalStages={*[Symbol.iterator](){yield {id:"S99",name:"unowned"};},find:()=>undefined};
const missingCanonical=adapter.resolve({episode:"EP777",map:{stages:missingCanonicalStages}});
assert.equal(missingCanonical.id,"S99");assert.equal(missingCanonical.recoveryResolutionError,"recovery row has no canonical execution-map stage");assert.equal(ownershipBranch(missingCanonical),"unowned-stage","missing canonical stage fails closed without manufacturing ownership");
adapterGate.ok=false;assert.deepEqual(adapter.resolve({episode:"EP777",map:{stages:[syntheticStage]}}),{id:"ENGINE_GATE",engineGate:true},"engine gate remains fail closed");adapterGate.ok=true;

let position=0;const packages=[],tasks=[];
const executor={startup:()=>({ok:true}),resolve:()=>position<stages.length?stages[position]:map.stages.find(x=>x.id==="S19"),runPackage:({stage,step,script,args})=>{assert.equal(stage.id,stages[position].id,"executor stage is real current-map stage");assert.equal(script,step.packageScript);packages.push({stage:stage.id,step:step.id,script,args});const packageSteps=stage.persistentSupervisor.workflow.filter(x=>x.packageScript);if(packageSteps.at(-1).id===step.id)position++;return {ok:true};}};
const reasoningAdapter={run:task=>{tasks.push(task);for(const rel of task.allowedArtifacts)write(rel,{schemaVersion:1,producerRunId:task.runId,episode:task.episode});return {ok:true};}};
const supervisor=new AutopilotSupervisor({root,executor,reasoningAdapter});
for(const stage of stages)assert.equal(supervisor.run().status,"progressed",`${stage.id} advances only after the real resolver position changes`);
assert.equal(position,stages.length,"real S18 advances into the real S19 boundary");
for(const stage of stages){for(const step of stage.persistentSupervisor.workflow.filter(x=>x.packageScript)){const actual=packages.find(x=>x.stage===stage.id&&x.step===step.id);assert(actual,`${stage.id}/${step.id} package route executed`);assert.equal(actual.script,step.packageScript);assert.deepEqual(actual.args,(step.args||[]).map(x=>String(x).replaceAll("EP###","EP777").replaceAll("{channelProfile.audience.language}","en-US")));}}
const s17Workflow=map.stages.find(stage=>stage.id==="S17").persistentSupervisor.workflow;
assert(!s17Workflow.some(step=>step.packageScript==="image:generate:pollinations"||step.packageScript==="image:register"),"S17 cannot use unbound per-image commands");
const residualProfile={schemaVersion:1,modelFamily:"gpt-image-2",routes:{"pollinations-api":{provider:"pollinations"}},quality:"high",target:{aspectRatio:"16:9",width:1920,height:1080},disclosure:{required:false}};
write("build/config/generated_image_profile.json",residualProfile);
const residualPlan={schemaVersion:1,episode:"EP777",residuals:[
  {allocationId:"allocation-1",beatId:"b001",prompt:"A substantive first branded documentary reconstruction with the named product, factual scene constraints, natural light, coherent geometry, and clear full-frame composition.",intendedUse:"first residual",factualConstraints:["fact one"],sourceNotes:["source one"],priorMissEvidence:[{provider:"library",outcome:"searched-zero-candidates",evidenceFile:"evidence/one.json"},{provider:"archive",outcome:"candidates-rejected",evidenceFile:"evidence/two.json"}]},
  {allocationId:"allocation-2",beatId:"b002",prompt:"A substantive second branded documentary reconstruction with a distinct scene, factual constraints, natural light, coherent geometry, and clear full-frame composition.",intendedUse:"second residual",factualConstraints:["fact two"],sourceNotes:["source two"],priorMissEvidence:[{provider:"library",outcome:"searched-zero-candidates",evidenceFile:"evidence/one.json"},{provider:"archive",outcome:"candidates-rejected",evidenceFile:"evidence/two.json"}]}
]};
write("evidence/one.json",{valid:true});write("evidence/two.json",{valid:true});write("build/generated_residual_plan.json",residualPlan);
const residualAttestation={schemaVersion:1,episode:"EP777",terminalMisses:[{allocationId:"allocation-1"},{allocationId:"allocation-2"}]};write("assets/history/_review/terminal_miss_attestation.json",residualAttestation);
const packets=materializeResidualPackets({root,episode:"EP777",planFile:path.join(root,"build/generated_residual_plan.json"),attestationFile:path.join(root,"assets/history/_review/terminal_miss_attestation.json")});
assert.equal(packets.length,2,"two terminal residuals materialize");assert(packets.every(item=>item.packet.generationRoute==="pollinations-api"),"every materialized packet selects Pollinations");
const commands=buildResidualCommands({root,packets});assert.deepEqual(commands.map(command=>command.argv.slice(2)),[
  ["--packet","build/image_prompts/EP777_b001.json"],["--file","build/task_cache/generated_images/EP777_b001.jpg","--packet","build/image_prompts/EP777_b001.json"],
  ["--packet","build/image_prompts/EP777_b002.json"],["--file","build/task_cache/generated_images/EP777_b002.jpg","--packet","build/image_prompts/EP777_b002.json"]
],"two residuals have exact packet/file argv");
const executed=[];runResiduals({root,episode:"EP777",planFile:path.join(root,"build/generated_residual_plan.json"),attestationFile:path.join(root,"assets/history/_review/terminal_miss_attestation.json"),execute:command=>{executed.push(command);return {status:0};}});assert.deepEqual(executed.map(command=>[command.tool,...command.argv.slice(2)]),[
  ["image:generate:pollinations","--packet","build/image_prompts/EP777_b001.json"],["image:register","--file","build/task_cache/generated_images/EP777_b001.jpg","--packet","build/image_prompts/EP777_b001.json"],
  ["image:generate:pollinations","--packet","build/image_prompts/EP777_b002.json"],["image:register","--file","build/task_cache/generated_images/EP777_b002.jpg","--packet","build/image_prompts/EP777_b002.json"]
],"fake execution invokes both residuals without provider calls");
for(const item of packets){const file=`assets/generated/images/EP777_${item.packet.beatId}.jpg`;write(file,"already-registered-fixture");}
write("assets/generated/generated_image_manifest.json",{schemaVersion:1,assets:packets.map(item=>({episode:"EP777",beatId:item.packet.beatId,generationRoute:"pollinations-api",promptPacketSha256:crypto.createHash("sha256").update(fs.readFileSync(item.packetFile)).digest("hex"),file:`assets/generated/images/EP777_${item.packet.beatId}.jpg`}))});
const resumed=[];runResiduals({root,episode:"EP777",planFile:path.join(root,"build/generated_residual_plan.json"),attestationFile:path.join(root,"assets/history/_review/terminal_miss_attestation.json"),execute:command=>{resumed.push(command);return {status:0};}});assert.equal(resumed.length,0,"restart skips already registered hash-bound residual outputs");
for(const stage of stages){for(const step of stage.persistentSupervisor.workflow.filter(x=>!x.packageScript)){const task=tasks.find(x=>x.stage===stage.id&&x.workflowStep===step.id);assert(task,`${stage.id}/${step.id} reasoning task executed`);assert.deepEqual(task.allowedArtifacts,(step.artifacts||[step.artifact]).filter(Boolean).map(x=>x.replaceAll("EP###","EP777")));assert.deepEqual(task.inputEvidence.map(x=>x.path),(step.inputs||[]).map(x=>x.replaceAll("EP###","EP777")));}}
for(const id of ["S11","S15","S17"]){const task=tasks.find(x=>x.stage===id&&x.kind==="independent-reviewer");assert(task,`${id} has a separate reviewer authoring run`);assert(task.inputEvidence.some(x=>/bundle|manifest/.test(x.path)),`${id} reviewer receives visible media/provenance evidence`);}
const s15=tasks.find(x=>x.stage==="S15"&&x.kind==="independent-reviewer"),visible=s15.inputEvidence.find(x=>x.path.endsWith("visible_review_bundle.json"));assert(visible&&visible.sha256===null,"missing visible S14 bundle is explicit rather than silently approved");
const s17={...map.stages.find(x=>x.id==="S17"),requires:[]},condition=s17.conditional,attestation={schemaVersion:1,episode:"EP777",terminalMisses:[],bindings:{}};for(const rel of condition.requires){write(rel,{fixture:true});attestation.bindings[rel]=crypto.createHash("sha256").update(fs.readFileSync(path.join(root,rel))).digest("hex");}write(condition.evidence,attestation);const recovery=resolveRecovery({root,episode:"EP777",map:{stages:[s17]},journal:{active:{},history:[]}});assert.equal(recovery.stages[0].state,RecoveryState.COMPLETED_VALID,"only a validated zero-miss attestation skips S17");attestation.terminalMisses=["allocation-1"];write(condition.evidence,attestation);assert.notEqual(resolveRecovery({root,episode:"EP777",map:{stages:[s17]},journal:{active:{},history:[]}}).stages[0].state,RecoveryState.COMPLETED_VALID,"remaining terminal miss requires S17");write(condition.evidence,{schemaVersion:1,episode:"EP777",terminalMisses:[]});assert.notEqual(resolveRecovery({root,episode:"EP777",map:{stages:[s17]},journal:{active:{},history:[]}}).stages[0].state,RecoveryState.COMPLETED_VALID,"malformed/stale miss evidence fails closed");
const boundaryStages=["S16","S17","S18"].map(id=>({...map.stages.find(stage=>stage.id===id)})),s16=boundaryStages[0],s17Boundary=boundaryStages[1],s18=boundaryStages[2];s16.evidence=["boundary/s16.json"];s16.requires=[];s17Boundary.requires=["S16"];s17Boundary.conditional={kind:"validated-terminal-miss-attestation",evidence:"boundary/misses.json",field:"terminalMisses",requires:["boundary/s16.json"]};s18.evidence=["boundary/s18.json"];s18.requires=["S16","S17:if-needed"];delete s18.recoveryValidator;delete s18.recoveryAuthoritativeCheckpoint;
const boundaryMap={stages:[s16,s17Boundary,s18]},boundaryJournal={active:{},history:[]},boundaryHash=rel=>crypto.createHash("sha256").update(fs.readFileSync(path.join(root,rel))).digest("hex"),complete=(stage,evidence)=>boundaryJournal.history.push({stage:stage.name,episode:"EP777",event:"completed",updatedAt:new Date(Date.now()+boundaryJournal.history.length).toISOString(),evidence:evidence.map(rel=>({path:rel,exists:true,sha256:boundaryHash(rel)}))});write("boundary/s16.json",{valid:true});complete(s16,s16.evidence);write("boundary/misses.json",{schemaVersion:1,episode:"EP777",terminalMisses:[],bindings:{"boundary/s16.json":boundaryHash("boundary/s16.json")}});write("boundary/s18.json",{valid:true});let boundaryRecovery=resolveRecovery({root,episode:"EP777",map:boundaryMap,journal:boundaryJournal});assert.equal(boundaryRecovery.firstRequired.id,"S18","real resolver advances valid S16 and conditional S17 to the next canonical boundary");complete(s18,s18.evidence);boundaryRecovery=resolveRecovery({root,episode:"EP777",map:boundaryMap,journal:boundaryJournal});assert.equal(boundaryRecovery.firstRequired,null,"real resolver reaches the S18 boundary only with valid producer evidence");write("boundary/s16.json",{stale:true});boundaryRecovery=resolveRecovery({root,episode:"EP777",map:boundaryMap,journal:boundaryJournal});assert.equal(boundaryRecovery.stages.find(row=>row.id==="S16").state,RecoveryState.COMPLETED_STALE,"stale upstream evidence fails closed");assert.notEqual(boundaryRecovery.stages.find(row=>row.id==="S17").state,RecoveryState.COMPLETED_VALID,"upstream invalidation prevents conditional S17 recovery");
fs.rmSync(root,{recursive:true,force:true});console.log("test_phase35_defect004: PASS (real S05-S18 map, S19 boundary, argv, reasoning contracts, independent reviews, zero-miss authority)");
