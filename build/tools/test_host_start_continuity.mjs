#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {workspaceStartupId} from "./windows_autopilot_startup.mjs";
import {HOST_START_CONTROL_PATHS,HOST_START_MAX_LOGON_DELAY_MS,assertHostStartSourcesAtHead,currentHostBootId,validateAtLogOnTaskRunProvenance,verifyHostStartContinuity,writeHostStartAcceptance,writeObservedHostStartEvidence} from "./lib/host_start_continuity.mjs";
import {claimAutopilotWatchFence,heartbeatAutopilotWatchFence} from "./lib/autopilot_watch_fence.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"host-start-continuity-"));
try{
  const nowMs=Date.UTC(2026,8,2,19,0,30),uptimeSeconds=3600,launchedAt=new Date(nowMs-30000).toISOString(),logonAt=new Date(nowMs-60000).toISOString(),head="a".repeat(40);
  const workspaceId=workspaceStartupId(path.resolve(root)),taskName=`WassupDoc-Autopilot-${workspaceId.slice(0,16)}`;
  const sourceEvidence=[{path:"package.json",sha256:"1".repeat(64)}],sourceGuard=()=>sourceEvidence;
  const instanceId="11111111-2222-3333-4444-555555555555",triggerRecordId=7001,processRecordId=7002,launcherProcessId=5151;
  const triggerEvent={id:119,recordId:triggerRecordId,timeCreated:new Date(nowMs-45000).toISOString(),data:{TaskName:`\\${taskName}`,UserName:"MJ\\munya",InstanceId:instanceId}};
  const processEvent={id:129,recordId:processRecordId,timeCreated:new Date(nowMs-44000).toISOString(),data:{TaskName:`\\${taskName}`,Path:instanceId,ProcessID:String(launcherProcessId),Priority:"7"}};
  const manualEvent={id:110,recordId:7003,timeCreated:triggerEvent.timeCreated,data:{TaskName:`\\${taskName}`,InstanceId:instanceId,UserContext:"MJ\\munya"}};
  assert.equal(validateAtLogOnTaskRunProvenance({taskName,launcherProcessId,launchedAt,triggerEvent,processEvent}).ok,true,"Event 119 + matching Event 129 proves the exact AtLogOn task instance");
  const manual=validateAtLogOnTaskRunProvenance({taskName,launcherProcessId,launchedAt,triggerEvent:manualEvent,processEvent});
  assert.equal(manual.ok,false,"Event 110 on-demand/manual launch cannot satisfy AtLogOn provenance even inside the logon window");
  assert(manual.failures.some(failure=>/Event 119/.test(failure)),"manual launch rejection names the missing Event 119 logon trigger");
  const events=new Map([[triggerRecordId,triggerEvent],[processRecordId,processEvent]]),taskEventReader=recordId=>events.get(Number(recordId));
  const bootId=currentHostBootId({nowMs,uptimeSeconds}),watchToken="host-start-watch-generation-001",processAlive=pid=>[launcherProcessId,4242].includes(Number(pid));
  const claimed=claimAutopilotWatchFence(root,{workspaceId,gitHead:head,hostBootId:bootId,launchKind:"AtLogOn",ownerPid:launcherProcessId,nowMs:nowMs-30000,processAlive,token:watchToken,allowTakeover:true});assert.equal(claimed.acquired,true);
  assert.equal(heartbeatAutopilotWatchFence(root,{token:watchToken,watcherPid:4242,hostBootId:bootId,gitHead:head,integrityGuard:()=>({ok:true,head}),nowMs:nowMs-1000,processAlive}).ok,true);
  const env={WASSUP_DOC_HOST_START_LAUNCH_ID:"fixture-launch-001",WASSUP_DOC_HOST_START_TASK_NAME:taskName,WASSUP_DOC_HOST_START_WORKSPACE_ID:workspaceId,WASSUP_DOC_HOST_START_LAUNCHED_AT:launchedAt,WASSUP_DOC_HOST_START_LOGON_SESSION_ID:"12345",WASSUP_DOC_HOST_START_LOGON_AT:logonAt,WASSUP_DOC_HOST_START_TRIGGER_EVENT_RECORD_ID:String(triggerRecordId),WASSUP_DOC_HOST_START_PROCESS_EVENT_RECORD_ID:String(processRecordId),WASSUP_DOC_HOST_START_TASK_INSTANCE_ID:instanceId,WASSUP_DOC_HOST_START_LAUNCHER_PROCESS_ID:String(launcherProcessId),WASSUP_DOC_WATCH_FENCE_TOKEN:watchToken,WASSUP_DOC_WATCH_FENCE_OWNER_PID:String(launcherProcessId)};
  const observed=writeObservedHostStartEvidence({root,head,nowMs,uptimeSeconds,processId:4242,initialResult:{status:"idle"},sourceGuard,env,processAlive});
  assert.ok(observed?.file&&fs.existsSync(observed.file),"real watcher handshake writer persists an immutable launch receipt");
  assert.equal(observed.receipt.hostBootId,currentHostBootId({nowMs,uptimeSeconds}));
  assert.equal(observed.receipt.initialResult.status,"idle","receipt is written after an observed supervisor result exists");
  assert.equal(observed.receipt.logonSessionId,"12345");
  assert.equal(observed.receipt.logonAt,logonAt);
  assert.equal(observed.receipt.taskScheduler.triggerRecordId,triggerRecordId);
  assert.equal(observed.receipt.taskScheduler.processRecordId,processRecordId);
  assert.equal(observed.receipt.watchFence.token,watchToken);
  assert.equal(observed.receipt.watchFence.ownerPid,launcherProcessId);
  assert.equal(observed.receipt.watchFence.watcherPid,4242);
  assert.throws(()=>writeObservedHostStartEvidence({root,head,nowMs,uptimeSeconds,processId:4242,initialResult:{status:"idle"},sourceGuard,processAlive,env:{...env,WASSUP_DOC_HOST_START_LAUNCH_ID:"fixture-launch-no-watch-generation",WASSUP_DOC_WATCH_FENCE_TOKEN:""}}),/watch-fence generation provenance/i,"host-start evidence cannot be minted without the launcher watch-fence generation token");
  assert.match(observed.receipt.truthBoundary,/Event 119/i);
  assert.throws(()=>writeObservedHostStartEvidence({root,head,nowMs,uptimeSeconds,processId:4242,initialResult:{status:"idle"},sourceGuard,env,processAlive}),/already exists/,"one launch id cannot be overwritten with a fabricated second observation");
  assert.throws(()=>writeObservedHostStartEvidence({root,head,nowMs,uptimeSeconds,initialResult:{status:"idle"},sourceGuard,env:{...env,WASSUP_DOC_HOST_START_LAUNCH_ID:"fixture-launch-stale",WASSUP_DOC_HOST_START_LOGON_AT:new Date(Date.parse(launchedAt)-HOST_START_MAX_LOGON_DELAY_MS-1).toISOString()}}),/temporally bound/i,"a manually started scheduled task long after logon cannot fabricate AtLogOn continuity");
  assert.throws(()=>writeObservedHostStartEvidence({root,head,nowMs,uptimeSeconds,initialResult:{status:"idle"},sourceGuard,env:{...env,WASSUP_DOC_HOST_START_LAUNCH_ID:"fixture-launch-no-event",WASSUP_DOC_HOST_START_TRIGGER_EVENT_RECORD_ID:""}}),/Task Scheduler AtLogOn run provenance/i,"host-start evidence refuses missing Task Scheduler trigger provenance");

  const startupStatus=()=>({schemaVersion:1,operation:"status",workspace:path.resolve(root),taskName,scheduler:{installed:true,owned:true,healthy:true,state:"Running",lastRunTime:launchedAt,lastTaskResult:267009}});
  const options={root,platform:"win32",branch:"Build-1",startupStatus,nowMs,uptimeSeconds,processAlive,head,evidence:{file:observed.file,doc:observed.receipt},sourceGuard,taskEventReader};
  const verified=verifyHostStartContinuity(options);
  assert.equal(verified.ok,true,verified.failures.join("; "));
  const accepted=writeHostStartAcceptance(options);
  assert.equal(accepted.ok,true,accepted.failures.join("; "));
  assert.equal(accepted.receipt.kind,"host-start-continuity-proof");
  assert.equal(accepted.receipt.gitHead,head);
  assert.equal(accepted.receipt.launchId,"fixture-launch-001");
  assert.equal(accepted.receipt.logonSessionId,"12345");
  assert.equal(accepted.receipt.taskScheduler.instanceId,instanceId);
  assert(accepted.receipt.checks.some(row=>row.id==="task-scheduler-logon-trigger-provenance"&&row.status==="PASS"),"acceptance records the Event 119/129 provenance check");
  assert(accepted.receipt.checks.some(row=>row.id==="watch-generation-bound"&&row.status==="PASS"),"acceptance records exact live watch-generation binding");
  assert(accepted.receipt.evidence.some(row=>row.path==="package.json"),"acceptance binds exact-HEAD startup control source alongside observed launch evidence");
  assert.match(accepted.receipt.truthBoundary,/on-demand\/manual task starts are rejected/i);

  const manualReader=recordId=>Number(recordId)===triggerRecordId?manualEvent:processEvent;
  const manualVerified=verifyHostStartContinuity({...options,taskEventReader:manualReader});
  assert.equal(manualVerified.ok,false,"manual Start-ScheduledTask evidence cannot satisfy continuity even inside the valid logon window");
  assert(manualVerified.failures.some(failure=>/Event 119/.test(failure)),"manual Start-ScheduledTask rejection survives independent receipt revalidation");
  assert.equal(verifyHostStartContinuity({...options,processAlive:()=>false}).ok,false,"dead watcher PID cannot prove unattended continuity");
  assert.equal(verifyHostStartContinuity({...options,watchFenceInspector:()=>({present:false,live:false,owner:null,reason:"absent"})}).ok,false,"an alive PID without the current watch-fence generation cannot prove host continuity");
  assert.equal(verifyHostStartContinuity({...options,watchFenceInspector:()=>({present:true,live:true,owner:{...claimed.owner,watcherPid:9999},heartbeatAt:new Date(nowMs-1000).toISOString()})}).ok,false,"a different live watcher PID cannot satisfy an AtLogOn receipt by PID reuse");
  assert.equal(verifyHostStartContinuity({...options,watchFenceInspector:()=>({present:true,live:true,owner:{...claimed.owner,token:"foreign-watch-generation",watcherPid:4242},heartbeatAt:new Date(nowMs-1000).toISOString()})}).ok,false,"a foreign watch-fence generation token cannot satisfy host continuity");
  assert.equal(verifyHostStartContinuity({...options,startupStatus:()=>({...startupStatus(),scheduler:{...startupStatus().scheduler,state:"Ready"}})}).ok,false,"healthy registration without a running watcher is insufficient");
  assert.equal(verifyHostStartContinuity({...options,head:"b".repeat(40)}).ok,false,"prior-HEAD launch evidence cannot satisfy exact-head acceptance");
  assert.equal(verifyHostStartContinuity({...options,branch:"codex/worker"}).ok,false,"a noncanonical worker checkout cannot mint host acceptance");
  assert.equal(verifyHostStartContinuity({...options,branch:null,workspaceAuthority:()=>({ok:true,kind:"runtime-preserving-release",failures:[]})}).ok,true,"a validated detached runtime-preserving exact-release workspace may prove its own host-start continuity");
  assert.equal(verifyHostStartContinuity({...options,uptimeSeconds:60}).ok,false,"prior-boot launch evidence cannot satisfy current-host acceptance");
}finally{fs.rmSync(root,{recursive:true,force:true});}

{
  const repo=fs.mkdtempSync(path.join(os.tmpdir(),"host-start-source-binding-"));
  const run=(...args)=>spawnSync("git",args,{cwd:repo,encoding:"utf8",windowsHide:true,shell:false});
  for(const relative of HOST_START_CONTROL_PATHS){const file=path.join(repo,...relative.split("/"));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`fixture ${relative}\n`);}
  assert.equal(run("init","--quiet").status,0);assert.equal(run("config","user.email","host-start@example.invalid").status,0);assert.equal(run("config","user.name","Host Start Test").status,0);assert.equal(run("add",".").status,0);assert.equal(run("commit","--quiet","-m","baseline").status,0);
  fs.mkdirSync(path.join(repo,"build/runtime"),{recursive:true});fs.writeFileSync(path.join(repo,"build/runtime/live-evidence.json"),"preserve\n");
  assert.equal(assertHostStartSourcesAtHead(repo).length,HOST_START_CONTROL_PATHS.length,"unrelated dirty runtime evidence does not block exact-HEAD host-start source validation");
  const target=HOST_START_CONTROL_PATHS.find(relative=>relative.endsWith("host_start_continuity.mjs"));
  assert.equal(run("update-index","--assume-unchanged",target).status,0);fs.appendFileSync(path.join(repo,...target.split("/")),"semantic drift\n");
  assert.throws(()=>assertHostStartSourcesAtHead(repo),/differs from current HEAD/,"assume-unchanged cannot hide host-start acceptance source drift");
  fs.rmSync(repo,{recursive:true,force:true});
}

const launcher=fs.readFileSync(path.join(process.cwd(),"build/tools/windows_autopilot_watch.ps1"),"utf8");
for(const name of ["WASSUP_DOC_HOST_START_LAUNCH_ID","WASSUP_DOC_HOST_START_TASK_NAME","WASSUP_DOC_HOST_START_WORKSPACE_ID","WASSUP_DOC_HOST_START_LAUNCHED_AT"]) assert.match(launcher,new RegExp(name),`${name} must be supplied only by the scheduled launcher`);
for(const name of ["WASSUP_DOC_HOST_START_LOGON_SESSION_ID","WASSUP_DOC_HOST_START_LOGON_AT","WASSUP_DOC_HOST_START_TRIGGER_EVENT_RECORD_ID","WASSUP_DOC_HOST_START_PROCESS_EVENT_RECORD_ID","WASSUP_DOC_HOST_START_TASK_INSTANCE_ID","WASSUP_DOC_HOST_START_LAUNCHER_PROCESS_ID"]) assert.match(launcher,new RegExp(name),`${name} must bind host-start evidence to the exact scheduled run`);
assert.match(launcher,/Win32_LoggedOnUser[\s\S]*Win32_LogonSession/,"scheduled launcher resolves the current user's interactive Windows logon session before starting the watcher");
assert.match(launcher,/Id=@\(110,119,129\)/,"scheduled launcher queries on-demand, logon-trigger, and process-launch Task Scheduler events");
assert.match(launcher,/event\.Id -eq 119[\s\S]*event\.Id -eq 110/,"scheduled launcher distinguishes Event 119 logon trigger from Event 110 on-demand/manual launch");
assert.match(launcher,/Event 129 does not bind this launcher PID/,"scheduled launcher binds Task Scheduler process provenance to its own PID");
assert.match(launcher,/on-demand\/manual Task Scheduler launch \(Event 110\) cannot satisfy AtLogOn host-start continuity/,"manual Start-ScheduledTask is explicitly refused even inside the logon window");
assert.match(launcher,/TotalMinutes -gt 10/,"scheduled launcher retains the current-logon temporal fence in addition to exact trigger provenance");
const autopilot=fs.readFileSync(path.join(process.cwd(),"build/tools/autopilot.mjs"),"utf8");
assert.match(autopilot,/writeObservedHostStartEvidence\(\{root,initialResult\}\)/,"watcher writes host-start evidence only after the first canonical reconciliation result returns");

console.log("test_host_start_continuity: PASS (Event 119 + matching Event 129 proves genuine AtLogOn run; manual Event 110 starts fail closed; live scheduler/current boot/exact HEAD/reconciliation/live watcher remain required)");
