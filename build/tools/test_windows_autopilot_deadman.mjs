import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {
  DEADMAN_CONTROL_PATHS,
  WINDOWS_DEADMAN_INTERVAL,
  assertDeadmanSourcesAtHead,
  buildWindowsDeadmanSpec,
  classifyDeadmanTaskSnapshot,
  evaluateDeadmanDecision,
  inspectDeadmanDecision,
  inspectProductionContinuity,
  parseDeadmanCli,
  verifyDeadmanWatchIntegrity,
} from "./windows_autopilot_deadman.mjs";
import {
  AUTOPILOT_WATCH_FENCE_STALE_MS,
  claimAutopilotWatchFence,
  heartbeatAutopilotWatchFence,
  inspectAutopilotWatchFence,
  releaseAutopilotWatchFence,
} from "./lib/autopilot_watch_fence.mjs";
import {GATE_FILES_HARDCODED} from "./lib/gate_integrity.mjs";
import {workspaceStartupId} from "./windows_autopilot_startup.mjs";

const workspace=String.raw`C:\repo\wassup-doc`,runtime={powershellPath:String.raw`C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`,nodePath:String.raw`C:\Program Files\nodejs\node.exe`,npmPath:String.raw`C:\Program Files\nodejs\npm.cmd`,deadmanLauncherPath:String.raw`C:\repo\wassup-doc\build\tools\windows_autopilot_deadman_watch.ps1`};
const spec=buildWindowsDeadmanSpec({workspace,runtime});
assert.match(spec.taskName,/^WassupDoc-Deadman-[a-f0-9]{16}$/);assert.equal(spec.taskName.startsWith("WassupDoc-Autopilot-"),false);
assert.equal(spec.trigger.kind,"Hourly");assert.equal(spec.trigger.interval,WINDOWS_DEADMAN_INTERVAL);assert.equal(spec.settings.multipleInstances,"IgnoreNew");assert.equal(spec.settings.wakeToRun,true);assert.equal(spec.settings.restartCount,3);assert.equal(spec.settings.executionTimeLimit,"PT10M","hourly evaluator must be short-lived and bounded");
assert.match(spec.action.arguments,/windows_autopilot_deadman_watch\.ps1/i);assert.doesNotMatch(spec.action.arguments,/windows_autopilot_watch\.ps1/i);
for(const file of ["build/tools/lib/autopilot_watch_fence.mjs","build/tools/windows_autopilot_deadman.mjs","build/tools/windows_autopilot_deadman.ps1","build/tools/windows_autopilot_deadman_watch.ps1","build/tools/test_windows_autopilot_deadman.mjs"]){assert(DEADMAN_CONTROL_PATHS.includes(file),`${file} missing from exact-head dead-man controls`);assert(GATE_FILES_HARDCODED.includes(file),`${file} must be HARDCODED protected`);}
assert(GATE_FILES_HARDCODED.includes("build/tools/test_supervisor_lease_fencing.mjs"));
assert.equal(parseDeadmanCli(["claim-watch","--launch-kind","Deadman","--owner-pid","12345"]).ownerPid,"12345","numeric owner PID must parse");
assert.throws(()=>parseDeadmanCli(["claim-watch","--launch-kind","Deadman","--owner-pid","\\d+"]),/owner-pid/,"regex text is not a numeric PID");

const healthySnapshot={installed:true,description:spec.description,action:{...spec.action},trigger:{kind:"Hourly",interval:"PT1H"},principal:{currentUser:true,logonType:"Interactive",runLevel:"Limited"},settings:{...spec.settings}};
assert.equal(classifyDeadmanTaskSnapshot(spec,healthySnapshot).healthy,true);assert.equal(classifyDeadmanTaskSnapshot(spec,{...healthySnapshot,trigger:{kind:"AtLogOn",interval:""}}).healthy,false);assert.equal(classifyDeadmanTaskSnapshot(spec,{...healthySnapshot,settings:{...healthySnapshot.settings,executionTimeLimit:"PT0S"}}).healthy,false,"persistent evaluator contract must be rejected");

const goal={complete:false,currentHead:"a".repeat(40),rows:[{id:"protected-engine-current",ok:true}]},stalled={ok:true,failures:[],latestAuthorityMs:null,latestAuthorityAt:null,liveLeases:[],staleLeases:[],activeStages:[],staleStages:[]},runningDeadman={installed:true,owned:true,healthy:true,state:"Running"},readyStartup={installed:true,owned:true,healthy:true,state:"Ready"},absentFence={present:false,live:false,stale:true,owner:null,reason:"absent"};
const decide=overrides=>evaluateDeadmanDecision({branch:"Build-1",goal,startupScheduler:readyStartup,deadmanScheduler:runningDeadman,watchFence:absentFence,production:stalled,scheduledInvocation:true,...overrides});
assert.equal(decide({}).action,"start-watch");assert.equal(decide({startupScheduler:{...readyStartup,state:"Running"},watchFence:{present:true,live:false,stale:true,owner:{token:"stale"},reason:"stale-heartbeat"}}).action,"start-watch","Scheduler Running cannot permanently veto recovery after the direct watcher generation heartbeat is stale");assert.equal(decide({branch:"feature"}).reason,"not-canonical-build1");assert.equal(decide({goal:{...goal,complete:true}}).reason,"goal-complete");assert.equal(decide({goal:{...goal,rows:[{id:"protected-engine-current",ok:false}]}}).reason,"protected-engine-not-current");assert.equal(decide({deadmanScheduler:{...runningDeadman,state:"Ready"}}).reason,"deadman-scheduled-invocation-not-live");assert.equal(decide({watchFence:{live:true,owner:{token:"live"}}}).reason,"live-watcher-fence");assert.equal(decide({watchFence:{malformed:true,reason:"bad"}}).reason,"watch-fence-invalid");assert.equal(decide({production:{...stalled,activeStages:[{runId:"r1"}]}}).reason,"active-authoritative-stage");assert.equal(decide({production:{...stalled,liveLeases:[{jobId:"j1"}]}}).reason,"live-supervisor-lease");assert.equal(decide({production:{...stalled,ok:false,failures:["bad"]}}).reason,"production-continuity-invalid");

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"wassup-deadman-adversary-"));
try{
  fs.mkdirSync(path.join(tmp,"production","jobs","job1",".supervisor-lease"),{recursive:true});fs.mkdirSync(path.join(tmp,"build"),{recursive:true});
  fs.writeFileSync(path.join(tmp,"production","SUPERVISOR_POLICY.json"),JSON.stringify({activeRoot:"production/jobs",leaseTimeoutSeconds:900}));fs.writeFileSync(path.join(tmp,"production","jobs","job1","job.json"),JSON.stringify({jobId:"job1",episode:"EP-FIXTURE",state:{status:"claimed",updatedAt:"2026-09-03T11:59:59.000Z"}}));
  const now=Date.parse("2026-09-03T12:00:00.000Z");
  fs.writeFileSync(path.join(tmp,"build","stage_journal.json"),JSON.stringify({active:{outer:{runId:"outer",stage:"production-autopilot",status:"running",pid:7001,updatedAt:"2026-09-03T11:59:50.000Z"},child:{runId:"child",stage:"render",status:"running",pid:7003,updatedAt:"2026-09-03T11:59:45.000Z"}}}));
  fs.writeFileSync(path.join(tmp,"production","jobs","job1",".supervisor-lease","owner.json"),JSON.stringify({instanceId:"i1",leaseId:"l1",pid:7002,hostBootId:"boot-test",heartbeatAt:"2026-09-03T11:59:30.000Z"}));
  let state=inspectProductionContinuity(tmp,{nowMs:now,processAlive:pid=>[7001,7002,7003].includes(pid),bootId:"boot-test"});assert.equal(state.ok,true);assert.equal(state.activeStages.length,1,"outer watcher-shell heartbeat alone is not semantic progress");assert.equal(state.activeStages[0].stage,"render");assert(state.staleStages.some(x=>x.state==="outer-watcher-shell-heartbeat-not-progress"));assert.equal(state.liveLeases.length,1);assert.equal(state.latestAuthorityAt,"2026-09-03T11:59:45.000Z");
  fs.writeFileSync(path.join(tmp,"build","stage_journal.json"),JSON.stringify({active:{outer:{runId:"outer",stage:"production-autopilot",status:"running",pid:7001,updatedAt:"2026-09-03T11:59:59.000Z"}}}));fs.writeFileSync(path.join(tmp,"production","jobs","job1",".supervisor-lease","owner.json"),JSON.stringify({instanceId:"i1",leaseId:"l1",pid:7002,hostBootId:"boot-test",heartbeatAt:"2026-09-03T11:00:00.000Z"}));
  state=inspectProductionContinuity(tmp,{nowMs:now,processAlive:()=>true,bootId:"boot-test"});assert.equal(state.activeStages.length,0);assert.equal(state.liveLeases.length,0);assert.equal(state.staleLeases[0].state,"live-pid-stale-heartbeat");assert.equal(state.latestAuthorityAt,null,"fresh job timestamp and outer shell heartbeat are not progress authority");assert.equal(evaluateDeadmanDecision({branch:"Build-1",goal,startupScheduler:readyStartup,deadmanScheduler:runningDeadman,watchFence:absentFence,production:state,scheduledInvocation:true}).action,"start-watch");
  fs.writeFileSync(path.join(tmp,"production","jobs","job1",".supervisor-lease","owner.json"),JSON.stringify({instanceId:"i1",leaseId:"l1",pid:7002,hostBootId:"boot-test",heartbeatAt:"2026-09-03T11:59:59.000Z"}));state=inspectProductionContinuity(tmp,{nowMs:now,processAlive:()=>false,bootId:"boot-test"});assert.equal(state.liveLeases.length,0,"fresh-looking dead PID is not authority");
  fs.writeFileSync(path.join(tmp,"production","jobs","job1",".supervisor-lease","owner.json"),"{bad");assert.equal(inspectProductionContinuity(tmp,{nowMs:now,processAlive:()=>false,bootId:"boot-test"}).ok,false,"malformed ownership fails closed");
}finally{fs.rmSync(tmp,{recursive:true,force:true});}

// Atomic watcher generations are boot-bound and expire by heartbeat even when their wrapper PID remains alive.
const fenceRoot=fs.mkdtempSync(path.join(os.tmpdir(),"wassup-watch-fence-"));
try{
  const workspaceId="1".repeat(64),head="2".repeat(40),t0=Date.parse("2026-09-03T12:00:00Z"),alive=()=>true,bootA="boot-generation-a",bootB="boot-generation-b",integrity=()=>({ok:true,head});
  const first=claimAutopilotWatchFence(fenceRoot,{workspaceId,gitHead:head,hostBootId:bootA,launchKind:"Deadman",ownerPid:8101,nowMs:t0,processAlive:alive,token:"watch-generation-old",allowTakeover:true});
  assert.equal(first.acquired,true);assert.equal(first.owner.hostBootId,bootA);assert.equal(inspectAutopilotWatchFence(fenceRoot,{hostBootId:bootA,nowMs:t0,processAlive:alive}).live,true);
  const foreignBoot=inspectAutopilotWatchFence(fenceRoot,{hostBootId:bootB,nowMs:t0+1,processAlive:alive});assert.equal(foreignBoot.live,false);assert.equal(foreignBoot.reason,"boot-generation-mismatch","same PID on a new boot is never live ownership");
  assert.equal(heartbeatAutopilotWatchFence(fenceRoot,{token:"watch-generation-old",watcherPid:8201,hostBootId:bootB,gitHead:head,integrityGuard:integrity,nowMs:t0+2,processAlive:alive}).reason,"watch-fence-boot-generation-mismatch","old-boot generation cannot renew after reboot");
  assert.equal(claimAutopilotWatchFence(fenceRoot,{workspaceId,gitHead:head,hostBootId:bootA,launchKind:"AtLogOn",ownerPid:8102,nowMs:t0+1000,processAlive:alive,token:"watch-generation-race",allowTakeover:true}).acquired,false,"fresh same-boot owner wins concurrent cross-launch arbitration");
  const later=t0+AUTOPILOT_WATCH_FENCE_STALE_MS+1,second=claimAutopilotWatchFence(fenceRoot,{workspaceId,gitHead:head,hostBootId:bootA,launchKind:"Deadman",ownerPid:8103,nowMs:later,processAlive:alive,token:"watch-generation-new",allowTakeover:true});assert.equal(second.acquired,true,"alive wrapper cannot mask a stale direct watcher heartbeat forever");assert.equal(second.prior.owner.token,"watch-generation-old");
  assert.equal(heartbeatAutopilotWatchFence(fenceRoot,{token:"watch-generation-old",watcherPid:8201,hostBootId:bootA,gitHead:head,integrityGuard:integrity,nowMs:later+1,processAlive:alive}).ok,false,"superseded generation cannot heartbeat winner");
  assert.equal(heartbeatAutopilotWatchFence(fenceRoot,{token:"watch-generation-new",watcherPid:8202,hostBootId:bootA,gitHead:head,nowMs:later+2,processAlive:alive}).reason,"watch-fence-integrity-guard-required","heartbeat cannot renew without integrity revalidation");
  assert.equal(heartbeatAutopilotWatchFence(fenceRoot,{token:"watch-generation-new",watcherPid:8202,hostBootId:bootA,gitHead:head,integrityGuard:()=>({ok:false,reason:"protected-drift"}),nowMs:later+3,processAlive:alive}).reason,"watch-fence-integrity-revalidation-failed","protected/source drift blocks renewal");
  assert.equal(heartbeatAutopilotWatchFence(fenceRoot,{token:"watch-generation-new",watcherPid:8202,hostBootId:bootA,gitHead:head,integrityGuard:integrity,nowMs:later+4,processAlive:alive}).ok,true);
  assert.equal(releaseAutopilotWatchFence(fenceRoot,{token:"watch-generation-old",nowMs:later+5,processAlive:alive}).released,false);assert.equal(releaseAutopilotWatchFence(fenceRoot,{token:"watch-generation-new",nowMs:later+6,processAlive:alive}).released,true);
}finally{fs.rmSync(fenceRoot,{recursive:true,force:true});}

// Heartbeat integrity verifier requires exact source bytes, Build-1, exact goal HEAD and protected currentness.
{
  const head="3".repeat(40),base={sourceGuard:()=>true,headResolver:()=>head,branchResolver:()=>"Build-1",goalEvaluator:()=>({currentHead:head,rows:[{id:"protected-engine-current",ok:true}]})};
  assert.equal(verifyDeadmanWatchIntegrity(process.cwd(),base).ok,true);
  assert.equal(verifyDeadmanWatchIntegrity(process.cwd(),{...base,sourceGuard:()=>{throw new Error("drift")}}).reason,"source-integrity-invalid");
  assert.equal(verifyDeadmanWatchIntegrity(process.cwd(),{...base,goalEvaluator:()=>({currentHead:head,rows:[{id:"protected-engine-current",ok:false}]})}).reason,"protected-integrity-not-current");
}

const sourceRepo=fs.mkdtempSync(path.join(os.tmpdir(),"wassup-deadman-source-"));
try{for(const rel of DEADMAN_CONTROL_PATHS){const file=path.join(sourceRepo,...rel.split("/"));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`fixture ${rel}\n`);}const git=(...args)=>spawnSync("git",args,{cwd:sourceRepo,encoding:"utf8",windowsHide:true,shell:false});assert.equal(git("init","--quiet").status,0);git("config","user.email","deadman@example.invalid");git("config","user.name","Deadman Test");git("add",".");assert.equal(git("commit","--quiet","-m","baseline").status,0);assert.equal(assertDeadmanSourcesAtHead(sourceRepo),true);const drift=DEADMAN_CONTROL_PATHS.find(x=>x.endsWith("windows_autopilot_deadman.mjs"));git("update-index","--assume-unchanged",drift);fs.appendFileSync(path.join(sourceRepo,...drift.split("/")),"drift\n");assert.throws(()=>assertDeadmanSourcesAtHead(sourceRepo),/differs from current HEAD/);}finally{fs.rmSync(sourceRepo,{recursive:true,force:true});}

const liveRoot=process.cwd(),liveHead=spawnSync("git",["rev-parse","HEAD"],{cwd:liveRoot,encoding:"utf8"}).stdout.trim(),workspaceId=workspaceStartupId(liveRoot),taskName=`WassupDoc-Deadman-${workspaceId.slice(0,16)}`,mockGoal={complete:false,currentHead:liveHead,firstUnmet:"fixture",rows:[{id:"protected-engine-current",ok:true}]};
const common={root:liveRoot,scheduledInvocation:true,taskName,workspaceId,finalSpawnCheck:true,sourceGuard:()=>true,goalEvaluator:()=>mockGoal,startupStatus:()=>({taskName:"startup",scheduler:{installed:true,owned:true,healthy:true,state:"Ready"}}),deadmanStatus:()=>({taskName,scheduler:{installed:true,owned:true,healthy:true,state:"Ready"}}),branchResolver:()=>"Build-1",productionInspector:()=>stalled,watchFenceInspector:()=>absentFence};
assert.equal(inspectDeadmanDecision({...common,expectedHead:"b".repeat(40)}).reason,"exact-head-changed-before-spawn");assert.equal(inspectDeadmanDecision({...common,expectedHead:liveHead}).action,"start-watch");

const helper=fs.readFileSync(new URL("./windows_autopilot_deadman.ps1",import.meta.url),"utf8"),evaluator=fs.readFileSync(new URL("./windows_autopilot_deadman_watch.ps1",import.meta.url),"utf8"),watcher=fs.readFileSync(new URL("./windows_autopilot_watch.ps1",import.meta.url),"utf8"),autopilot=fs.readFileSync(new URL("./autopilot.mjs",import.meta.url),"utf8"),fence=fs.readFileSync(new URL("./lib/autopilot_watch_fence.mjs",import.meta.url),"utf8"),implementation=[fs.readFileSync(new URL("./windows_autopilot_deadman.mjs",import.meta.url),"utf8"),helper,evaluator,fence].join("\n");
assert.match(helper,/actualWorkspaceId[\s\S]*actualTaskName[\s\S]*actualDescription[\s\S]*actualLauncher/);assert.match(helper,/\$PSCommandPath[\s\S]*actualHelper/);assert.match(helper,/ExecutionTimeLimit \(New-TimeSpan -Minutes 10\)/);
assert.match(evaluator,/Start-Process[\s\S]*-WindowStyle Hidden/);assert.doesNotMatch(evaluator,/&\s*\$NpmPath\s+run\s+autopilot\s+--\s+--watch/i);assert.match(evaluator,/WASSUP_DOC_HOST_START_\*/);
assert.match(watcher,/claim-watch[\s\S]*WASSUP_DOC_WATCH_FENCE_TOKEN[\s\S]*release-watch/,"both launch routes use one atomic generation fence");assert.match(watcher,/LaunchKind[\s\S]*Deadman[\s\S]*spawn-guard[\s\S]*--expected-head/,"dead-man reruns exact HEAD/protected/source guard immediately before ownership claim");assert.match(watcher,/Win32_LoggedOnUser[\s\S]*Win32_LogonSession/);assert.match(watcher,/WASSUP_DOC_HOST_START_LAUNCH_ID[\s\S]*WASSUP_DOC_HOST_START_LOGON_SESSION_ID/);
assert.match(autopilot,/verifyDeadmanWatchIntegrity[\s\S]*heartbeatAutopilotWatchFence[\s\S]*integrityGuard[\s\S]*AUTOPILOT_WATCH_FENCE_HEARTBEAT_MS/,"watch heartbeat revalidates exact protected/source integrity before renewal");assert.match(fence,/hostBootId[\s\S]*sameBoot[\s\S]*boot-generation-mismatch/,"watch fence is bound to the current host boot generation");assert.match(fence,/openSync\(guard,"wx"\)/,"cross-launch arbitration uses an exclusive atomic guard");
assert.doesNotMatch(implementation,/Grocery|ProfilePack|hosted|analytics/i);assert.doesNotMatch(implementation,/gate-provision|gate-export|performance:|profilepack:|production_submit/i);

console.log("test_windows_autopilot_deadman: PASS (numeric owner PID, boot-bound generation fence, integrity-gated heartbeat, detached hourly evaluator, stale-live takeover, authority-bound progress)");
