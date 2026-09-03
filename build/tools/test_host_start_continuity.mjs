#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {workspaceStartupId} from "./windows_autopilot_startup.mjs";
import {HOST_START_CONTROL_PATHS,HOST_START_MAX_LOGON_DELAY_MS,assertHostStartSourcesAtHead,currentHostBootId,verifyHostStartContinuity,writeHostStartAcceptance,writeObservedHostStartEvidence} from "./lib/host_start_continuity.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"host-start-continuity-"));
try{
  const nowMs=Date.UTC(2026,8,2,19,0,30),uptimeSeconds=3600,launchedAt=new Date(nowMs-30000).toISOString(),logonAt=new Date(nowMs-60000).toISOString(),head="a".repeat(40);
  const workspaceId=workspaceStartupId(path.resolve(root)),taskName=`WassupDoc-Autopilot-${workspaceId.slice(0,16)}`;
  const sourceEvidence=[{path:"package.json",sha256:"1".repeat(64)}],sourceGuard=()=>sourceEvidence;
  const observed=writeObservedHostStartEvidence({root,head,nowMs,uptimeSeconds,processId:4242,initialResult:{status:"idle"},sourceGuard,env:{WASSUP_DOC_HOST_START_LAUNCH_ID:"fixture-launch-001",WASSUP_DOC_HOST_START_TASK_NAME:taskName,WASSUP_DOC_HOST_START_WORKSPACE_ID:workspaceId,WASSUP_DOC_HOST_START_LAUNCHED_AT:launchedAt,WASSUP_DOC_HOST_START_LOGON_SESSION_ID:"12345",WASSUP_DOC_HOST_START_LOGON_AT:logonAt}});
  assert.ok(observed?.file&&fs.existsSync(observed.file),"real watcher handshake writer persists an immutable launch receipt");
  assert.equal(observed.receipt.hostBootId,currentHostBootId({nowMs,uptimeSeconds}));
  assert.equal(observed.receipt.initialResult.status,"idle","receipt is written after an observed supervisor result exists");
  assert.equal(observed.receipt.logonSessionId,"12345");
  assert.equal(observed.receipt.logonAt,logonAt);
  assert.match(observed.receipt.truthBoundary,/not synthetic/i);
  assert.throws(()=>writeObservedHostStartEvidence({root,head,nowMs,uptimeSeconds,initialResult:{status:"idle"},sourceGuard,env:{WASSUP_DOC_HOST_START_LAUNCH_ID:"fixture-launch-001",WASSUP_DOC_HOST_START_TASK_NAME:taskName,WASSUP_DOC_HOST_START_WORKSPACE_ID:workspaceId,WASSUP_DOC_HOST_START_LAUNCHED_AT:launchedAt,WASSUP_DOC_HOST_START_LOGON_SESSION_ID:"12345",WASSUP_DOC_HOST_START_LOGON_AT:logonAt}}),/already exists/,"one launch id cannot be overwritten with a fabricated second observation");
  assert.throws(()=>writeObservedHostStartEvidence({root,head,nowMs,uptimeSeconds,initialResult:{status:"idle"},sourceGuard,env:{WASSUP_DOC_HOST_START_LAUNCH_ID:"fixture-launch-stale",WASSUP_DOC_HOST_START_TASK_NAME:taskName,WASSUP_DOC_HOST_START_WORKSPACE_ID:workspaceId,WASSUP_DOC_HOST_START_LAUNCHED_AT:launchedAt,WASSUP_DOC_HOST_START_LOGON_SESSION_ID:"12345",WASSUP_DOC_HOST_START_LOGON_AT:new Date(Date.parse(launchedAt)-HOST_START_MAX_LOGON_DELAY_MS-1).toISOString()}}),/temporally bound/i,"a manually started scheduled task long after logon cannot fabricate AtLogOn continuity");

  const startupStatus=()=>({schemaVersion:1,operation:"status",workspace:path.resolve(root),taskName,scheduler:{installed:true,owned:true,healthy:true,state:"Running",lastRunTime:launchedAt,lastTaskResult:267009}});
  const options={root,platform:"win32",branch:"Build-1",startupStatus,nowMs,uptimeSeconds,processAlive:pid=>pid===4242,head,evidence:{file:observed.file,doc:observed.receipt},sourceGuard};
  const verified=verifyHostStartContinuity(options);
  assert.equal(verified.ok,true,verified.failures.join("; "));
  const accepted=writeHostStartAcceptance(options);
  assert.equal(accepted.ok,true,accepted.failures.join("; "));
  assert.equal(accepted.receipt.kind,"host-start-continuity-proof");
  assert.equal(accepted.receipt.gitHead,head);
  assert.equal(accepted.receipt.launchId,"fixture-launch-001");
  assert.equal(accepted.receipt.logonSessionId,"12345");
  assert(accepted.receipt.evidence.some(row=>row.path==="package.json"),"acceptance binds exact-HEAD startup control source alongside observed launch evidence");
  assert.match(accepted.receipt.truthBoundary,/Real Windows AtLogOn host acceptance only/);

  assert.equal(verifyHostStartContinuity({...options,processAlive:()=>false}).ok,false,"dead watcher PID cannot prove unattended continuity");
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
for(const name of ["WASSUP_DOC_HOST_START_LOGON_SESSION_ID","WASSUP_DOC_HOST_START_LOGON_AT"]) assert.match(launcher,new RegExp(name),`${name} must bind host-start evidence to the real current interactive logon`);
assert.match(launcher,/Win32_LoggedOnUser[\s\S]*Win32_LogonSession/,"scheduled launcher resolves the current user's interactive Windows logon session before starting the watcher");
assert.match(launcher,/TotalMinutes -gt 10/,"scheduled launcher refuses manual task starts that are not near a real logon trigger");
const autopilot=fs.readFileSync(path.join(process.cwd(),"build/tools/autopilot.mjs"),"utf8");
assert.match(autopilot,/writeObservedHostStartEvidence\(\{root,initialResult\}\)/,"watcher writes host-start evidence only after the first canonical reconciliation result returns");

console.log("test_host_start_continuity: PASS (live scheduler + current boot + exact HEAD + observed reconciliation + live watcher are all required; synthetic registration tests remain non-authoritative)");
