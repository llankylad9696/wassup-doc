#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {runBoundedCanary} from "./autopilot.mjs";
import {MAX_CANARY_STAGES,STOP_BEFORE,REPAIR_MODELS,REPAIR_CONTRACTS,classifyRepair,commitAcceptedRepair,createAutonomousSupervisor,runAutonomous,repairSourceIsolated,runEngineeringRepair} from "./wassupdoc_autonomous.mjs";

const root=process.cwd(), episode="EP002";
assert.equal(MAX_CANARY_STAGES,13); assert.equal(STOP_BEFORE,"S19");
assert.deepEqual(REPAIR_MODELS,["gpt-5.6-luna","gpt-5.6-terra"],"automatic repair has no Sol route");
const controllerSource=fs.readFileSync(path.join(root,"build/tools/wassupdoc_autonomous.mjs"),"utf8");
assert.match(controllerSource,/phase35_worker_bridge\.mjs/,"repair diagnosis uses the canonical OpenCode Go bridge");
assert(!/spawnSync\(\s*["']opencode|OPENCODE_EXECUTABLE|powershell(?:\.exe)?/i.test(controllerSource),"controller introduces no OpenCode CLI or PowerShell wrapper");
const wiredSupervisor=createAutonomousSupervisor({root});
assert.equal(typeof wiredSupervisor.reasoningAdapter?.run,"function","default autonomous supervisor must include the declared production reasoning adapter");
assert.equal(typeof wiredSupervisor.executor?.runPackage,"function","default autonomous supervisor must retain its package executor");
const temp=fs.mkdtempSync(path.join(os.tmpdir(),"wassupdoc-auto-test-"));
const write=(rel,value)=>{const file=path.join(temp,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);};
write("build/config/autonomous_recovery.json",JSON.stringify({schemaVersion:1,stateFile:"build/runtime/autonomous_recovery.json",canary:{stopBefore:"S19",maxStages:13},repair:{primaryModel:"opencode-go/ox-alpha-free",primaryWriter:"canonical-checkout",specialistModels:REPAIR_MODELS,models:REPAIR_MODELS}}));
write("build/tools/sample.mjs","old\n"); write("build/tools/wassupdoc_autonomous.mjs","old controller\n"); write("build/tools/test_wassupdoc_autonomous.mjs","old test\n");
write("build/runtime/protected.json","runtime\n"); write("production/jobs/existing.json","job\n"); write("production/reservations/existing.json","reservation\n");
const committed=async()=>({commit:"synthetic-commit",clean:true});
const gitCalls=[];const committedViaGit=commitAcceptedRepair({root:temp,files:["build/tools/sample.mjs"],runGit:(_root,args)=>{gitCalls.push(args);if(args[0]==="rev-parse")return"synthetic-commit";if(args[0]==="status"||args[0]==="diff")return"";return"";}});
assert.equal(committedViaGit.commit,"synthetic-commit");assert.deepEqual(gitCalls.map(x=>x[0]),["diff","add","commit","rev-parse","status","push"],"accepted repair commits and cleans its exact slice before a gate can be requested");

// The real bounded-canary loop, not a parameter-only mock, must stop at S19 and honor a cap.
const makeCanarySupervisor=(start="S06")=>{
  const stages=Array.from({length:14},(_,i)=>({id:`S${String(i+6).padStart(2,"0")}`})); let cursor=start, calls=[];
  return {root:temp,calls,inspectBoundary:()=>({boundary:{id:cursor},stage:{id:cursor},map:{stages}}),run:()=>{calls.push(cursor);const i=stages.findIndex(x=>x.id===cursor);cursor=stages[i+1]?.id||cursor;return {status:"progressed"};}};
};
let bounded=makeCanarySupervisor("S06"); let result=runBoundedCanary({supervisor:bounded,stopBefore:"S19",maxStages:13});
assert.deepEqual(result.stagesProgressed,["S06","S07","S08","S09","S10","S11","S12","S13","S14","S15","S16","S17","S18"]);
assert.equal(result.reason,"stop-before"); assert(!bounded.calls.includes("S19"),"S19 must never execute");
bounded=makeCanarySupervisor("S06"); result=runBoundedCanary({supervisor:bounded,maxStages:13});
assert.equal(result.reason,"max-stages"); assert.equal(result.stagesProgressed.length,13,"13-stage cap is hard");

let maintenanceCalls=0,preflightCalls=0,canaryCalls=0;
const normal=await runAutonomous({root:temp,episode,maintenance:async()=>{maintenanceCalls++;return{status:"PASS"};},preflight:async()=>{preflightCalls++;return{ok:true};},supervisor:{inspectBoundary:selector=>{assert.equal(selector.episode,episode,"autonomous inspection is episode-scoped");return{job:{episode,jobId:"target-job"}};}},canary:args=>{canaryCalls++;assert.equal(args.stopBefore,"S19");assert.equal(args.maxStages,13);assert.equal(args.episode,episode,"bounded canary stays episode-pinned");assert.equal(args.jobId,"target-job","bounded canary stays pinned to the inspected job");return{status:"stopped",reason:"stop-before",stagesProgressed:[]};}});
assert.equal(normal.repairClass,"normal-recovery");assert.equal(maintenanceCalls,1);assert.equal(preflightCalls,1);assert.equal(canaryCalls,1,"maintenance then preflight must precede production");
let forbidden=0; await assert.rejects(()=>runAutonomous({root:temp,episode:"EP900",maintenance:async()=>{forbidden++;},preflight:async()=>{forbidden++;}}),/EP900/);assert.equal(forbidden,0,"EP900 rejects before maintenance/preflight/runtime writes");
await assert.rejects(()=>runAutonomous({root:temp,episode,maintenance:async()=>({}),supervisor:{inspectBoundary:()=>({job:{episode:"EP003"}})}}),/does not match active job/,"requested episode stays pinned");

const future=new Date(Date.now()+60000).toISOString();
const defer=await runAutonomous({root:temp,episode,maintenance:async()=>({}),preflight:async()=>({ok:true}),supervisor:{inspectBoundary:()=>({job:{episode},nextEligibleAt:future})}});
assert.equal(defer.status,"deferred-rate-limit");assert.equal(defer.nextEligibleAt,future);
const resumed=await runAutonomous({root:temp,episode,maintenance:async()=>({}),preflight:async()=>({ok:true}),supervisor:{inspectBoundary:()=>({job:{episode}})},canary:()=>({status:"stopped"})});assert.equal(resumed.status,"stopped","expired/deferred work resumes automatically");
let boundedCanaryCalls=0;
const explicitLease=await runAutonomous({root:temp,episode,maintenance:async()=>({}),preflight:async()=>({ok:true}),supervisor:{inspectBoundary:()=>({job:{episode},lease:{active:true,state:"active"}})},canary:()=>{boundedCanaryCalls++;return{status:"unexpected"};}});
assert.equal(explicitLease.status,"waiting-active-lease","pure supervisor lease projection makes an active writer wait");assert.equal(boundedCanaryCalls,0,"explicit active leases must not call the bounded canary");
const leaseMetadata=await runAutonomous({root:temp,episode,maintenance:async()=>({}),preflight:async()=>({ok:true}),supervisor:{inspectBoundary:()=>({job:{episode},leaseOwner:{pid:123}})},canary:args=>{boundedCanaryCalls++;assert.equal(args.stopBefore,"S19");assert.equal(args.maxStages,13);return{status:"stopped"};}});
assert.equal(leaseMetadata.status,"stopped","lease-owner metadata alone must flow to bounded supervisor arbitration");assert.equal(boundedCanaryCalls,1,"lease-owner metadata must not short-circuit the bounded canary");assert(fs.existsSync(path.join(temp,"production/reservations/existing.json")),"lease/reservation state is preserved");

assert.equal(classifyRepair({episodeRepair:true}),"episode-repair");assert.equal(classifyRepair({engineeringRepair:true}),"engineering-source-repair");assert.equal(classifyRepair({gateChanged:true}),"awaiting-user-gate");
const failed=await repairSourceIsolated({root:temp,files:["build/tools/sample.mjs"],edit:async({workspace})=>writeFile(workspace,"build/tools/sample.mjs","bad\n"),validate:async()=>({ok:false,reason:"reject"}),commit:committed});
assert(!failed.ok&&failed.restored);assert.equal(fs.readFileSync(path.join(temp,"build/tools/sample.mjs"),"utf8"),"old\n","failed isolated repair rolls source back");assert.equal(fs.readFileSync(path.join(temp,"build/runtime/protected.json"),"utf8"),"runtime\n","failed repair preserves runtime");
const interrupted=await assert.rejects(()=>repairSourceIsolated({root:temp,files:["build/tools/sample.mjs"],edit:async()=>{throw new Error("interrupted model repair");},validate:async()=>({ok:true}),commit:committed}),/interrupted model repair/);void interrupted;
assert.equal(fs.readFileSync(path.join(temp,"build/tools/sample.mjs"),"utf8"),"old\n","interrupted repair is resumable without partial source");
const hard=await repairSourceIsolated({root:temp,files:["build/tools/wassupdoc_autonomous.mjs"],edit:async({workspace})=>writeFile(workspace,"build/tools/wassupdoc_autonomous.mjs","accepted controller\n"),validate:async()=>({ok:true}),commit:committed});assert.equal(hard.status,"awaiting-user-gate","accepted HARDCODED repair must be committed before the user gate");assert.equal(hard.committed.commit,"synthetic-commit");
fs.writeFileSync(path.join(temp,"build/tools/wassupdoc_autonomous.mjs"),"old controller\n");
const canonicalPolicyFile="build/config/worker_orchestration.json", canonicalPolicyBefore=fs.readFileSync(path.join(root,canonicalPolicyFile),"utf8");
const specialistProposal=await repairSourceIsolated({root,files:[canonicalPolicyFile],edit:async({workspace})=>fs.appendFileSync(path.join(workspace,canonicalPolicyFile),"\n"),validate:async({workspace})=>{JSON.parse(fs.readFileSync(path.join(workspace,canonicalPolicyFile),"utf8"));return{ok:true};},commit:async()=>{throw new Error("Luna must not commit the canonical checkout");}});
assert.equal(specialistProposal.ok,false,"a Luna proposal must not be accepted as a canonical repair");assert.equal(specialistProposal.status,"specialist-proposal");assert.match(specialistProposal.proposal.patch, /worker_orchestration\.json/);assert.equal(fs.readFileSync(path.join(root,canonicalPolicyFile),"utf8"),canonicalPolicyBefore,"isolated Luna proposal must leave the canonical checkout unchanged");
const modelOrder=[];const engineering=await runEngineeringRepair({root:temp,files:["build/tools/sample.mjs"],repair:async ctx=>{assert.equal(ctx.kind,"deterministic-opencode-diagnosis");return{ok:true};},edit:async({workspace,model})=>{modelOrder.push(model);writeFile(workspace,"build/tools/sample.mjs",model==="gpt-5.6-luna"?"bad\n":"good\n");},validate:async({workspace})=>({ok:fs.readFileSync(path.join(workspace,"build/tools/sample.mjs"),"utf8")==="good\n"}),commit:committed});
assert.equal(engineering.ok,true);assert.deepEqual(modelOrder,["gpt-5.6-luna","gpt-5.6-terra"],"repair model order is Luna then Terra only");

// A real failed controller result reaches the bounded engineering caller only when a deterministic
// failure contract says it is engineering-owned.  The caller receives a fixed scope, never worker
// supplied paths, and a protected accepted repair stops at the user gate without rerunning S06.
let diagnosisCalls=0, editCalls=0, postGateCanary=0;
const engineeringBoundary={job:{episode,state:{failure:{classification:"engineering-repair-required",repairContract:"autonomous-recovery-caller"}}}};
const engineeringRun=await runAutonomous({root:temp,episode,maintenance:async()=>({}),supervisor:{inspectBoundary:()=>engineeringBoundary},canary:()=>{postGateCanary++;return{status:"failed",reason:"synthetic engineering failure"};},repair:async ctx=>{diagnosisCalls++;assert.equal(ctx.kind,"deterministic-opencode-diagnosis");assert.deepEqual(ctx.files,REPAIR_CONTRACTS["autonomous-recovery-caller"].files);return{ok:true,degraded:true};},edit:async({workspace,model})=>{editCalls++;assert.equal(model,"gpt-5.6-luna");for(const rel of REPAIR_CONTRACTS["autonomous-recovery-caller"].files)writeFile(workspace,rel,`${model}\n`);},validate:async()=>({ok:true}),commit:committed,revalidate:async()=>({ok:true})});
assert.equal(engineeringRun.status,"awaiting-user-gate");assert.equal(diagnosisCalls,1);assert.equal(editCalls,1);assert.equal(postGateCanary,1,"a gate-bound repair never reruns an unchanged production stage");
const beforeNonEngineering=fs.readFileSync(path.join(temp,"build/tools/wassupdoc_autonomous.mjs"),"utf8");
const nonEngineering=await runAutonomous({root:temp,episode,maintenance:async()=>({}),supervisor:{inspectBoundary:()=>({job:{episode,state:{failure:{classification:"episode-repairable"}}}})},canary:()=>({status:"failed"}),repair:async()=>{throw new Error("episode failure must not invoke source repair");}});
assert.equal(nonEngineering.repairClass,"episode-repair");assert.equal(fs.readFileSync(path.join(temp,"build/tools/wassupdoc_autonomous.mjs"),"utf8"),beforeNonEngineering,"non-engineering failure cannot mutate source");
const deferredRepair=await runAutonomous({root:temp,episode,maintenance:async()=>({}),supervisor:{inspectBoundary:()=>engineeringBoundary},canary:()=>({status:"no-progress"}),engineeringCaller:async()=>({engineeringRepair:true,status:"deferred-rate-limit",nextEligibleAt:future})});
assert.equal(deferredRepair.status,"deferred-rate-limit");assert.equal(deferredRepair.nextEligibleAt,future,"worker defers propagate without a retry loop");
let revalidated=0, resumedCanary=0;
const nongated=await runAutonomous({root:temp,episode,maintenance:async()=>({}),supervisor:{inspectBoundary:()=>({job:{episode}})},canary:()=>({status:resumedCanary++===0?"failed":"stopped"}),engineeringCaller:async()=>({ok:true,status:"accepted-engineering-repair",engineeringRepair:true}),revalidate:async()=>{revalidated++;return{ok:true};}});
assert.equal(nongated.status,"stopped");assert.equal(revalidated,1);assert.equal(resumedCanary,2,"accepted non-gated repair revalidates before one justified recovery transition");
let repinCalls=0, oxResumeCanary=0;
const oxGated=await runAutonomous({root:temp,episode,maintenance:async()=>({}),supervisor:{inspectBoundary:()=>({job:{episode}})},canary:()=>({status:oxResumeCanary++===0?"failed":"stopped"}),engineeringCaller:async()=>({ok:true,status:"accepted-engineering-repair",engineeringRepair:true,hardcoded:["build/config/worker_orchestration.json"],committed:{commit:"synthetic-ox-commit",clean:true}}),repin:async({repair})=>{repinCalls++;assert.equal(repair.model,undefined);assert.equal(repair.committed.commit,"synthetic-ox-commit");return{ok:true,commit:repair.committed.commit,pinnedBy:"agent"};}});
assert.equal(oxGated.status,"stopped");assert.equal(repinCalls,1,"Ox protected repairs use the delegated repin path");assert.equal(oxResumeCanary,2,"a successfully repinned Ox repair resumes once");
const old=process.env.PRODUCTION_AGENT;process.env.PRODUCTION_AGENT="user";await assert.rejects(()=>runAutonomous({root:temp,episode,maintenance:async()=>({})}),/refuses inherited/);if(old===undefined)delete process.env.PRODUCTION_AGENT;else process.env.PRODUCTION_AGENT=old;

const child=spawnSync(process.execPath,[path.join(root,"build/tools/wassupdoc_autonomous.mjs"),"--episode","EP900"],{cwd:root,encoding:"utf8",env:{...process.env,PRODUCTION_AGENT:"codex"}});
assert.notEqual(child.status,0,"real CLI entrypoint must execute and reject EP900");assert.match(child.stderr,/EP900 is not an allowed live canary/);assert(!/maintenance|preflight|autonomous_recovery\.json/i.test(child.stdout+child.stderr.replace(/EP900[^\n]*/,"")),"EP900 rejection precedes maintenance/preflight/production");
console.log("test_wassupdoc_autonomous: PASS (real CLI, runtime/lease preservation, S19 stop, 13-stage cap, pinning, delegated Ox re-pin, defer/resume, repair isolation/rollback, user authority, interrupted repair, Luna/Terra order)");

function writeFile(workspace,relative,value){const file=path.join(workspace,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);}
