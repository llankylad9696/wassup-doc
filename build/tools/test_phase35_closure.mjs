#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { runBoundedCanary } from "./autopilot.mjs";
import { AutopilotSupervisor } from "./lib/autopilot_supervisor.mjs";
import { writePhase35RepairBrief } from "./lib/phase35_repair_brief.mjs";

const root = process.cwd(), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "phase35-closure-"));
const syntheticEpisode = ["EP", "001"].join("");
const copy = rel => { const src=path.join(root,rel), dst=path.join(tmp,rel); fs.mkdirSync(path.dirname(dst),{recursive:true}); fs.cpSync(src,dst,{recursive:true}); };
for (const rel of ["package.json","production/EXECUTION_MAP.json","build/tools","build/config/autonomous_recovery.json","build/tools/phase35_closure.mjs"]) copy(rel);
// The closure auditor intentionally reports the full protected-runtime union. Keep the test
// harness bounded without truncating that evidence (the old default maxBuffer returned status
// null/ENOBUFS on a healthy checkout, making the regression look like an audit failure).
const spawnOptions = env => ({cwd:env.cwd,encoding:"utf8",maxBuffer:32 * 1024 * 1024,env:env.env});
const runAudit = dir => spawnSync(process.execPath,[path.join(dir,"build/tools/phase35_closure_audit.mjs")],spawnOptions({cwd:dir,env:{...process.env,PHASE35_ROOT:dir}}));
const expectAuditFail = (mutate, needle) => { const before=fs.readFileSync(path.join(tmp,"package.json")); mutate(); const result=runAudit(tmp); assert.notEqual(result.status,0,needle); assert(result.stdout.includes(needle),`${needle} finding missing: ${result.stdout}`); fs.writeFileSync(path.join(tmp,"package.json"),before); };

const pkgFile=path.join(tmp,"package.json"), mapFile=path.join(tmp,"production/EXECUTION_MAP.json");
expectAuditFail(()=>{const p=JSON.parse(fs.readFileSync(pkgFile));p.scripts["script:validate"]=p.scripts["script:validate"].replace("--evidence scripts/EP###/narration.txt ","");fs.writeFileSync(pkgFile,JSON.stringify(p,null,2));},"FINAL_EVIDENCE_BINDING");
expectAuditFail(()=>{const p=JSON.parse(fs.readFileSync(pkgFile));p.scripts["image:review"]=p.scripts["image:review"].replace("--evidence assets/generated/_review/generated_review_attestation.json ","");fs.writeFileSync(pkgFile,JSON.stringify(p,null,2));},"FINAL_EVIDENCE_BINDING");
expectAuditFail(()=>{const p=JSON.parse(fs.readFileSync(pkgFile));p.scripts.history=p.scripts.history.replace("--evidence assets/history/_review/candidates.json ","");fs.writeFileSync(pkgFile,JSON.stringify(p,null,2));},"IDENTITY_ALIAS_BINDING");
expectAuditFail(()=>{const p=JSON.parse(fs.readFileSync(pkgFile));p.scripts["media:library:sync-binding"]=p.scripts["media:library:sync-binding"].replace("--evidence assets/history/_review/library_inventory.json ","");fs.writeFileSync(pkgFile,JSON.stringify(p,null,2));},"IDENTITY_ALIAS_BINDING");
const mapMutate = (mutate, needle) => { const before=fs.readFileSync(mapFile); mutate(JSON.parse(before)); const result=runAudit(tmp); assert.notEqual(result.status,0,needle); assert(result.stdout.includes(needle),`${needle} finding missing`); fs.writeFileSync(mapFile,before); };
mapMutate(m=>{const s=m.stages.find(x=>x.id==="S19");s.unattended={...(s.unattended||{}),safe:true};fs.writeFileSync(mapFile,JSON.stringify(m,null,2));},"ATTENDED_BOUNDARY");
mapMutate(m=>{m.stages.find(x=>x.id==="S30").script="reset";fs.writeFileSync(mapFile,JSON.stringify(m,null,2));},"DESTRUCTIVE_CLOSE");
mapMutate(m=>{m.stages.find(x=>x.id==="S22").next="S24";fs.writeFileSync(mapFile,JSON.stringify(m,null,2));},"ORDERED_FRONTIER");
mapMutate(m=>{m.stages.find(x=>x.id==="S22").evidence=["wrong.json"];fs.writeFileSync(mapFile,JSON.stringify(m,null,2));},"AGGREGATE_BRIDGE");
mapMutate(m=>{const s=m.stages.find(x=>x.id==="S06");s.persistentSupervisor.workflow[3].args=["EP###","--wrong"];fs.writeFileSync(mapFile,JSON.stringify(m,null,2));},"S06_RESEARCH_CHAIN");
mapMutate(m=>{const s=m.stages.find(x=>x.id==="S06");s.persistentSupervisor.workflow[2].webSearch="cached";fs.writeFileSync(mapFile,JSON.stringify(m,null,2));},"S06_RESEARCH_CHAIN");
mapMutate(m=>{const s=m.stages.find(x=>x.id==="S06");delete s.persistentSupervisor.workflow[2].webSearch;fs.writeFileSync(mapFile,JSON.stringify(m,null,2));},"S06_RESEARCH_CHAIN");
const residual=path.join(tmp,"build/tools/run_generated_residuals.mjs"), residualBefore=fs.readFileSync(residual,"utf8"); fs.writeFileSync(residual,residualBefore.replace('generationRoute: "codex-in-house"','generationRoute: "ai33"')); assert.notEqual(runAudit(tmp).status,0); fs.writeFileSync(residual,residualBefore);
const resolver=path.join(tmp,"build/tools/lib/recovery_resolver.mjs"), resolverBefore=fs.readFileSync(resolver,"utf8"); fs.writeFileSync(resolver,resolverBefore.replaceAll("hashPath","shaDrift")); assert.notEqual(runAudit(tmp).status,0); fs.writeFileSync(resolver,resolverBefore);
assert.equal(runAudit(tmp).status,0,"real current repo fixture must audit clean");
const autonomousFile=path.join(tmp,"build/tools/wassupdoc_autonomous.mjs"),autonomousBefore=fs.readFileSync(autonomousFile,"utf8");
const expectAutonomousContractFail=(mutate,label)=>{const changed=mutate(autonomousBefore);assert.notEqual(changed,autonomousBefore,`${label} mutation must change autonomous source`);fs.writeFileSync(autonomousFile,changed);try{const audited=runAudit(tmp);assert.notEqual(audited.status,0,label);assert(audited.stdout.includes("AUTONOMOUS_RECOVERY_CONTRACT"),`${label} finding missing: ${audited.stdout}`);}finally{fs.writeFileSync(autonomousFile,autonomousBefore);}};
expectAutonomousContractFail(text=>text.replace("boundary?.lease?.active || boundary?.boundary?.state","boundary?.lease?.active || boundary?.leaseOwner || boundary?.boundary?.state"),"raw leaseOwner metadata must fail the closure auditor");
expectAutonomousContractFail(text=>text.replace("boundary?.activeLease || ",""),"removing explicit activeLease signal must fail the closure auditor");
expectAutonomousContractFail(text=>text.replace("reasoningAdapter:createReasoningAdapter({root})",""),"missing production reasoning adapter must fail the closure auditor");
assert.equal(runAudit(tmp).status,0,"autonomous contract mutations must restore a clean fixture");

function makeSupervisor(start) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"phase35-supervisor-")); fs.mkdirSync(path.join(dir,"production"),{recursive:true});
  fs.writeFileSync(path.join(dir,"production","SUPERVISOR_POLICY.json"),JSON.stringify({schemaVersion:1,productionMode:"codex-only",intakeRoot:"production/inbox",activeRoot:"production/jobs",completedRoot:"production/completed",retryLimit:2,noProgressLimit:2,leaseTimeoutSeconds:900}));
  fs.writeFileSync(path.join(dir,"production","EXECUTION_MAP.json"),JSON.stringify({stages:["S18","S19","S20"].map(id=>({id,next:id==="S18"?"S19":id==="S19"?"S20":null,script:id,unattended:{safe:true},recovery:{retrySafe:true},evidence:[]}))}));
  fs.mkdirSync(path.join(dir,"production","jobs","job-a"),{recursive:true}); fs.writeFileSync(path.join(dir,"production","jobs","job-a","job.json"),JSON.stringify({jobId:"job-a",episode:syntheticEpisode,inputs:{audio:"a",script:"s"},state:{status:"claimed",startupComplete:true}})); fs.writeFileSync(path.join(dir,"production","jobs","job-a","a"),"a"); fs.writeFileSync(path.join(dir,"production","jobs","job-a","s"),"s"); fs.writeFileSync(path.join(dir,"boundary.json"),start);
  let calls=0; const executor={resolve:()=>{const id=fs.readFileSync(path.join(dir,"boundary.json"),"utf8");return {id,next:id==="S18"?"S19":id==="S19"?"S20":null,unattended:{safe:true},recovery:{retrySafe:true},evidence:[]};},runRecoveryStep:({stage})=>{calls++;fs.writeFileSync(path.join(dir,"boundary.json"),stage.id==="S18"?"S19":"S20");return {ok:true};},startup:()=>({ok:true})};
  const supervisor=new AutopilotSupervisor({root:dir,executor,reasoningAdapter:{run:()=>({ok:true})},instanceId:"same-instance"}); return {dir,supervisor,get calls(){return calls;}};
}
let s=makeSupervisor("S18"), canary=runBoundedCanary({supervisor:s.supervisor,stopBefore:"S19",maxStages:20}); assert.equal(canary.reason,"stop-before"); assert.deepEqual(canary.stagesProgressed,["S18"]); assert.equal(s.calls,1); assert.equal(s.supervisor.inspectBoundary().boundary.id,"S19");
s=makeSupervisor("S19"); canary=runBoundedCanary({supervisor:s.supervisor,stopBefore:"S19"}); assert.equal(s.calls,0); assert.equal(canary.reason,"stop-before");
s=makeSupervisor("S20"); canary=runBoundedCanary({supervisor:s.supervisor,stopBefore:"S19"}); assert.equal(s.calls,0); assert.equal(canary.reason,"stop-before");
s=makeSupervisor("S18"); const noAdvance=()=>runBoundedCanary({supervisor:s.supervisor,maxStages:20}); s.supervisor.executor.runRecoveryStep=()=>({ok:true}); assert.equal(noAdvance().reason,"unchanged-boundary"); assert.equal(s.calls,0);
s=makeSupervisor("S18"); canary=runBoundedCanary({supervisor:s.supervisor,maxStages:1}); assert.equal(canary.reason,"max-stages"); assert.equal(canary.stagesProgressed.length,1); assert.equal(s.calls,1); assert.equal(s.supervisor.inspectBoundary().instanceId,"same-instance");

// A bounded supervisor recovery can make durable progress while intentionally returning to the
// same canonical stage (for example S15 -> bounded S12-S14 quality-gap recovery -> S15). The
// canary must keep that same child process running instead of misclassifying the persisted
// recovery as an unchanged boundary. A bare "progressed" claim with no durable state delta still
// fails closed as no-progress.
{
  const stage15={id:"S15",next:"S16"}, stage16={id:"S16",next:"S17"}, map={stages:[stage15,stage16]};
  const job={jobId:"job-internal-progress",episode:syntheticEpisode,state:{status:"claimed",recoveryGeneration:0}};
  let boundary=stage15, calls=0;
  const supervisor={
    root:tmp,
    inspectBoundary:()=>({boundary,stage:boundary,job:JSON.parse(JSON.stringify(job)),map}),
    run:()=>{
      calls++;
      if(calls===1){job.state.recoveryGeneration=1;return {status:"progressed",stage:"S14",nextStage:"S15",qualityGapRecovery:true};}
      boundary=stage16;return {status:"progressed",stage:"S15"};
    },
  };
  const result=runBoundedCanary({supervisor,maxStages:1});
  assert.equal(result.reason,"max-stages","durable same-boundary recovery must continue inside the same bounded child");
  assert.deepEqual(result.stagesProgressed,["S15"],"only the canonical S15->S16 transition consumes the stage budget");
  assert.equal(calls,2,"same-boundary recovery is followed immediately by the next canonical S15 pass in the same child");

  const inertJob={jobId:"job-false-progress",episode:syntheticEpisode,state:{status:"claimed",recoveryGeneration:0}};
  let inertCalls=0;
  const inert={root:tmp,inspectBoundary:()=>({boundary:stage15,stage:stage15,job:JSON.parse(JSON.stringify(inertJob)),map}),run:()=>{inertCalls++;return {status:"progressed",stage:"S14",nextStage:"S15"};}};
  const inertResult=runBoundedCanary({supervisor:inert,maxStages:20});
  assert.equal(inertResult.reason,"unchanged-boundary","a progressed label without durable job-state change remains fail-closed");
  assert.equal(inertCalls,1);
}

// A materialization-recovery bridge is also durable same-boundary progress. Default/production
// bounded-canary behavior must consume it in the same child. Qualification may explicitly request
// a process handoff, but only after the durable S14 recovery result is actually persisted.
{
  const stage15={id:"S15",next:"S16"}, stage16={id:"S16",next:"S17"}, map={stages:[stage15,stage16]};
  const makeMaterializationSupervisor=()=>{
    const job={jobId:"job-materialization-progress",episode:syntheticEpisode,state:{status:"claimed"}};
    let boundary=stage15,calls=0;
    return {
      supervisor:{
        root:tmp,
        inspectBoundary:()=>({boundary,stage:boundary,job:JSON.parse(JSON.stringify(job)),map}),
        run:()=>{
          calls++;
          if(calls===1){job.state.materializationRecovery={stage:"S14",reviewPending:true,completedAt:"2026-09-04T00:00:00.000Z"};return {status:"progressed",stage:"S14",nextStage:"S15",materializationRecovery:true,materializedPairs:1};}
          boundary=stage16;return {status:"progressed",stage:"S15"};
        },
      },
      calls:()=>calls,
    };
  };
  const ordinary=makeMaterializationSupervisor();
  const ordinaryResult=runBoundedCanary({supervisor:ordinary.supervisor,maxStages:1});
  assert.equal(ordinaryResult.reason,"max-stages","default bounded canary must continue durable S14 materialization recovery in the same child");
  assert.deepEqual(ordinaryResult.stagesProgressed,["S15"]);
  assert.equal(ordinary.calls(),2,"default materialization recovery must immediately re-enter S15 in the same child");

  const qualification=makeMaterializationSupervisor();
  const handoffResult=runBoundedCanary({supervisor:qualification.supervisor,maxStages:30,materializationRecoveryHandoff:true});
  assert.equal(handoffResult.status,"no-progress","explicit qualification materialization handoff must terminate the current child nonzero");
  assert.equal(handoffResult.reason,"unchanged-boundary");
  assert.equal(handoffResult.nextStage,"S15");
  assert.equal(handoffResult.result?.status,"progressed");
  assert.equal(handoffResult.result?.stage,"S14");
  assert.equal(handoffResult.result?.materializationRecovery,true);
  assert.equal(handoffResult.result?.materializedPairs,1);
  assert.equal(qualification.calls(),1,"qualification handoff must stop before same-child S15 re-entry so the orchestrator can mint a fresh PID/token");
}

{
  const terminalRoot=fs.mkdtempSync(path.join(os.tmpdir(),"phase35-terminal-canary-"));
  const terminalStage={id:"S30",next:null,script:"project:close",unattended:{safe:true},recovery:{retrySafe:true},evidence:["build/project_close.json"]};
  const terminalMap={stages:[terminalStage]};
  const terminalJob={jobId:"job-terminal",episode:syntheticEpisode,state:{status:"claimed",startupComplete:true}};
  let stageDone=false, completed=false, runCalls=0;
  const terminalSupervisor={
    root:terminalRoot,
    inspectBoundary:()=>completed
      ? {boundary:null,stage:null,job:null,map:terminalMap}
      : stageDone
        ? {boundary:null,stage:null,job:terminalJob,map:terminalMap}
        : {boundary:terminalStage,stage:terminalStage,job:terminalJob,map:terminalMap},
    run:()=>{
      runCalls++;
      if(!stageDone){stageDone=true;return {status:"progressed",stage:"S30"};}
      completed=true;terminalJob.state.status="completed";return {status:"completed",episode:syntheticEpisode};
    },
  };
  try {
    const terminalCanary=runBoundedCanary({supervisor:terminalSupervisor,maxStages:1});
    assert.equal(terminalCanary.status,"complete-to-boundary","final stage budget must include the supervisor's non-stage completion pass");
    assert.deepEqual(terminalCanary.stagesProgressed,["S30"]);
    assert.equal(runCalls,2,"S30 execution must be followed by exactly one canonical completion pass");
    assert.equal(completed,true);
  } finally {
    fs.rmSync(terminalRoot,{recursive:true,force:true});
  }
}

const briefRoot=fs.mkdtempSync(path.join(os.tmpdir(),"phase35-brief-")); const briefEpisode=["EP","002"].join(""); const briefFile=writePhase35RepairBrief({root:briefRoot,episode:briefEpisode,jobId:"job",stage:{id:"S06",evidence:["scripts/EP###/narration.txt"]},packageScript:"script:validate",args:["--token=TOPSECRET"],currentFailure:{message:"Authorization: Bearer TOPSECRET",nested:{apiKey:"TOPSECRET"}},journal:{history:[{episode:briefEpisode,event:"password=TOPSECRET"}]},gateReadiness:{secret:"TOPSECRET"}}); const serialized=fs.readFileSync(briefFile,"utf8"); assert(!serialized.includes("TOPSECRET"),"entire repair brief must be secret-free"); assert(serialized.includes("scripts/"+briefEpisode+"/narration.txt")&&!serialized.includes("scripts/"+["EP","EP","002"].join("")+"/"),"EP### expansion must produce "+briefEpisode+", never the doubled prefix");

const dry=spawnSync("node",[path.join(root,"build/tools/phase35_closure.mjs"),"--dry-run","--max-iterations=1"],spawnOptions({cwd:root,env:process.env})); assert.equal(dry.status,0,`controller DryRun must pass: ${dry.stdout}\n${dry.stderr}`);

const controllerRoot = fs.mkdtempSync(path.join(os.tmpdir(),"phase35-controller-"));
for (const rel of ["package.json","production/EXECUTION_MAP.json","build/tools","build/config/autonomous_recovery.json","build/tools/phase35_closure.mjs"]) {
  const src=path.join(root,rel), dst=path.join(controllerRoot,rel); fs.mkdirSync(path.dirname(dst),{recursive:true}); fs.cpSync(src,dst,{recursive:true});
}
fs.mkdirSync(path.join(controllerRoot,"build/config"),{recursive:true}); fs.writeFileSync(path.join(controllerRoot,"build/STAGE_STATUS.md"),"synthetic protected runtime\n");
fs.mkdirSync(path.join(controllerRoot,"production/jobs"),{recursive:true}); fs.writeFileSync(path.join(controllerRoot,"production/jobs/existing.txt"),"existing protected runtime\n");
// Keep the controller assertions' git-diff semantics without copying the canonical repository
// metadata. The real checkout currently contains multi-gigabyte loose-object/garbage state;
// cloning it into every temporary fixture was the dominant source of the no-output timeout.
const gitFixture = (args, label) => {
  const result = spawnSync("git", args, {cwd:controllerRoot, encoding:"utf8", env:{...process.env, GIT_CONFIG_NOSYSTEM:"1"}});
  assert.equal(result.status, 0, `${label} failed: ${result.stdout}\n${result.stderr}`);
  return result;
};
gitFixture(["init"], "disposable git init");
gitFixture(["add", "-A"], "disposable git add");
gitFixture(["-c", "user.name=Phase35 Fixture", "-c", "user.email=phase35-fixture@example.invalid", "commit", "--no-gpg-sign", "-m", "baseline"], "disposable git baseline commit");
const fixtureCount = gitFixture(["count-objects", "-v"], "disposable git count").stdout.match(/count:\s*(\d+)/i);
assert(fixtureCount && Number(fixtureCount[1]) < 5000, `disposable git fixture is not bounded: ${gitFixture(["count-objects", "-v"], "disposable git recount").stdout}`);
const controllerPackage=path.join(controllerRoot,"package.json");
const makeAuditFailure = () => { const p=JSON.parse(fs.readFileSync(controllerPackage)); p.scripts["script:validate"]=p.scripts["script:validate"].replace("--evidence scripts/EP###/narration.txt ",""); fs.writeFileSync(controllerPackage,JSON.stringify(p,null,2)); };
const fakePath=path.join(controllerRoot,process.platform==="win32"?"fake-codex.ps1":"fake-codex.sh"), fakeLog=path.join(controllerRoot,"fake-codex-calls.log");
const psLiteral=value=>String(value).replaceAll("'","''");
const writeFake = ({exit=0}={}) => fs.writeFileSync(fakePath,process.platform==="win32"
  ? `Add-Content -LiteralPath '${psLiteral(fakeLog)}' -Value 'call'\nif ($env:FAKE_ACTION -eq 'modify') { Add-Content -LiteralPath '${psLiteral(path.join(controllerRoot,"build/STAGE_STATUS.md"))}' -Value 'changed' }\nif ($env:FAKE_ACTION -eq 'create') { Set-Content -LiteralPath '${psLiteral(path.join(controllerRoot,"production/jobs/new-protected.txt"))}' -Value 'created' }\nif ($env:FAKE_ACTION -eq 'delete') { Remove-Item -LiteralPath '${psLiteral(path.join(controllerRoot,"build/STAGE_STATUS.md"))}' -Force -ErrorAction SilentlyContinue }\nexit ${exit}\n`
  : `#!/bin/bash\necho "call">>"${fakeLog}"\nif [[ "$FAKE_ACTION" == "modify" ]]; then echo "changed">>"${path.join(controllerRoot,"build/STAGE_STATUS.md")}"; fi\nif [[ "$FAKE_ACTION" == "create" ]]; then echo "created">"${path.join(controllerRoot,"production/jobs/new-protected.txt")}"; fi\nif [[ "$FAKE_ACTION" == "delete" ]]; then rm -f "${path.join(controllerRoot,"build/STAGE_STATUS.md")}"; fi\nexit ${exit}\n`);
const runController = ({action="none",exit=0,max=1,dry=false,repair=false}={}) => {
  writeFake({exit}); if(fs.existsSync(fakeLog)) fs.rmSync(fakeLog); if(repair) makeAuditFailure();
  const env={...process.env,PHASE35_CODEX_EXE:fakePath,FAKE_ACTION:action};
  if(process.platform!=="win32")fs.chmodSync(fakePath,0o755);
  return spawnSync("node",[path.join(controllerRoot,"build/tools/phase35_closure.mjs"),...(dry?["--dry-run"]:[]),`--max-iterations=${max}`],spawnOptions({cwd:controllerRoot,env}));
};
const callCount=()=>fs.existsSync(fakeLog)?fs.readFileSync(fakeLog,"utf8").trim().split(/\r?\n/).filter(Boolean).length:0;
const dryController=runController({dry:true}); assert.equal(dryController.status,0,`DryRun must pass: ${dryController.stdout}\n${dryController.stderr}`); assert.equal(callCount(),0,"DryRun must invoke fake Codex zero times");
const dirtyPath=path.join(controllerRoot,"build/STAGE_STATUS.md"), dirtyBefore=fs.readFileSync(dirtyPath); fs.writeFileSync(dirtyPath,Buffer.concat([dirtyBefore,Buffer.from("preexisting dirty runtime\n")])); assert.equal(runController({repair:true}).status,1,"persistent audit failure must fail");
assert.equal(callCount(),1,"MaxIterations=1 must invoke fake Codex at most once");
assert.equal(runController({repair:true,max:2}).status,1,"persistent audit failure must stop after MaxIterations"); assert.equal(callCount(),2,"persistent audit failure must invoke fake Codex exactly MaxIterations times");
let proof=runController({action:"modify",repair:true}); assert.equal(proof.status,1); assert((proof.stdout+proof.stderr).includes("build/STAGE_STATUS.md"),`modified protected file path missing: ${proof.stdout}\n${proof.stderr}`);
proof=runController({action:"create",repair:true}); assert.equal(proof.status,1); assert((proof.stdout+proof.stderr).includes("production/jobs/new-protected.txt"),`created protected file path missing: ${proof.stdout}\n${proof.stderr}`);
proof=runController({action:"delete",repair:true}); assert.equal(proof.status,1); assert((proof.stdout+proof.stderr).includes("build/STAGE_STATUS.md"),`deleted protected file path missing: ${proof.stdout}\n${proof.stderr}`);
proof=runController({action:"none",exit:7,repair:true}); assert.equal(proof.status,1); assert((proof.stdout+proof.stderr).includes("exit code 7"),`nonzero Codex exit missing: ${proof.stdout}\n${proof.stderr}`); assert.equal(callCount(),1,"nonzero Codex exit must stop after one iteration");
console.log("test_phase35_closure: PASS (auditor evidence, real supervisor boundary, zero S19 execution, repair-brief scan, controller snapshot union, fake Codex mutation/nonzero/iteration tests, DryRun)");
