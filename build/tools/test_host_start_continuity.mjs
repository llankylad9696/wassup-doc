#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {workspaceStartupId} from "./windows_autopilot_startup.mjs";
import {currentHostBootId,verifyHostStartContinuity,writeHostStartAcceptance,writeObservedHostStartEvidence} from "./lib/host_start_continuity.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"host-start-continuity-"));
try{
  const nowMs=Date.UTC(2026,8,2,19,0,30),uptimeSeconds=3600,launchedAt=new Date(nowMs-30000).toISOString(),head="a".repeat(40);
  const workspaceId=workspaceStartupId(path.resolve(root)),taskName=`WassupDoc-Autopilot-${workspaceId.slice(0,16)}`;
  const observed=writeObservedHostStartEvidence({root,head,nowMs,uptimeSeconds,processId:4242,initialResult:{status:"idle"},env:{WASSUP_DOC_HOST_START_LAUNCH_ID:"fixture-launch-001",WASSUP_DOC_HOST_START_TASK_NAME:taskName,WASSUP_DOC_HOST_START_WORKSPACE_ID:workspaceId,WASSUP_DOC_HOST_START_LAUNCHED_AT:launchedAt}});
  assert.ok(observed?.file&&fs.existsSync(observed.file),"real watcher handshake writer persists an immutable launch receipt");
  assert.equal(observed.receipt.hostBootId,currentHostBootId({nowMs,uptimeSeconds}));
  assert.equal(observed.receipt.initialResult.status,"idle","receipt is written after an observed supervisor result exists");
  assert.match(observed.receipt.truthBoundary,/not synthetic/i);
  assert.throws(()=>writeObservedHostStartEvidence({root,head,nowMs,uptimeSeconds,initialResult:{status:"idle"},env:{WASSUP_DOC_HOST_START_LAUNCH_ID:"fixture-launch-001",WASSUP_DOC_HOST_START_TASK_NAME:taskName,WASSUP_DOC_HOST_START_WORKSPACE_ID:workspaceId,WASSUP_DOC_HOST_START_LAUNCHED_AT:launchedAt}}),/already exists/,"one launch id cannot be overwritten with a fabricated second observation");

  const startupStatus=()=>({schemaVersion:1,operation:"status",workspace:path.resolve(root),taskName,scheduler:{installed:true,owned:true,healthy:true,state:"Running",lastRunTime:launchedAt,lastTaskResult:267009}});
  const options={root,platform:"win32",branch:"Build-1",startupStatus,nowMs,uptimeSeconds,processAlive:pid=>pid===4242,head,evidence:{file:observed.file,doc:observed.receipt}};
  const verified=verifyHostStartContinuity(options);
  assert.equal(verified.ok,true,verified.failures.join("; "));
  const accepted=writeHostStartAcceptance(options);
  assert.equal(accepted.ok,true,accepted.failures.join("; "));
  assert.equal(accepted.receipt.kind,"host-start-continuity-proof");
  assert.equal(accepted.receipt.gitHead,head);
  assert.equal(accepted.receipt.launchId,"fixture-launch-001");
  assert.match(accepted.receipt.truthBoundary,/Real host acceptance only/);

  assert.equal(verifyHostStartContinuity({...options,processAlive:()=>false}).ok,false,"dead watcher PID cannot prove unattended continuity");
  assert.equal(verifyHostStartContinuity({...options,startupStatus:()=>({...startupStatus(),scheduler:{...startupStatus().scheduler,state:"Ready"}})}).ok,false,"healthy registration without a running watcher is insufficient");
  assert.equal(verifyHostStartContinuity({...options,head:"b".repeat(40)}).ok,false,"prior-HEAD launch evidence cannot satisfy exact-head acceptance");
  assert.equal(verifyHostStartContinuity({...options,branch:"codex/worker"}).ok,false,"a noncanonical worker checkout cannot mint host acceptance");
  assert.equal(verifyHostStartContinuity({...options,uptimeSeconds:60}).ok,false,"prior-boot launch evidence cannot satisfy current-host acceptance");
}finally{fs.rmSync(root,{recursive:true,force:true});}

const launcher=fs.readFileSync(path.join(process.cwd(),"build/tools/windows_autopilot_watch.ps1"),"utf8");
for(const name of ["WASSUP_DOC_HOST_START_LAUNCH_ID","WASSUP_DOC_HOST_START_TASK_NAME","WASSUP_DOC_HOST_START_WORKSPACE_ID","WASSUP_DOC_HOST_START_LAUNCHED_AT"]) assert.match(launcher,new RegExp(name),`${name} must be supplied only by the scheduled launcher`);
const autopilot=fs.readFileSync(path.join(process.cwd(),"build/tools/autopilot.mjs"),"utf8");
assert.match(autopilot,/writeObservedHostStartEvidence\(\{root,initialResult\}\)/,"watcher writes host-start evidence only after the first canonical reconciliation result returns");

console.log("test_host_start_continuity: PASS (live scheduler + current boot + exact HEAD + observed reconciliation + live watcher are all required; synthetic registration tests remain non-authoritative)");
