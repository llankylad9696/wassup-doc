#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AutopilotSupervisor, createNpmPackageLauncher, packageFailure, readTerminalRepairAuthority, resolveCodexLauncher } from "./lib/autopilot_supervisor.mjs";
import { inspectGateIntegrity } from "./lib/gate_integrity.mjs";
import { resolveRecovery, runRecoveryController } from "./lib/recovery_resolver.mjs";
import { readStageJournal } from "./lib/stage_journal.mjs";
import { currentBindingOwnerEvidence } from "./lib/episode_intake.mjs";
import crypto from "node:crypto";
import { writePhase35RepairBrief } from "./lib/phase35_repair_brief.mjs";
import { probeHostCapabilities } from "./lib/host_capabilities.mjs";
import { runWithS15RestoredResidualPreflight } from "./lib/autopilot_s15_restored_residual_preflight.mjs";
import { build1QualificationFixtureReasoningResult } from "./lib/build1_qualification_fixture_reasoning.mjs";
import { consumeBuild1QualificationPackageFault } from "./lib/build1_qualification_faults.mjs";
import { currentHostBootId, gitHead, writeObservedHostStartEvidence } from "./lib/host_start_continuity.mjs";
import { AUTOPILOT_WATCH_FENCE_HEARTBEAT_MS, claimAutopilotWatchFence, heartbeatAutopilotWatchFence, releaseAutopilotWatchFence } from "./lib/autopilot_watch_fence.mjs";
import { workspaceStartupId } from "./windows_autopilot_startup.mjs";
import { verifyDeadmanWatchIntegrity } from "./windows_autopilot_deadman.mjs";
const fileHash=file=>fs.existsSync(file)?crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"):null;
export const preflightClassification=root=>{try{const result=JSON.parse(fs.readFileSync(path.join(root,"build","preflight_result.json"),"utf8"));return result?.status==="FAIL"&&["credential-blocked","maintenance-required","episode-repairable","host-resource-blocked"].includes(result.classification)?result.classification:null;}catch{return null;}};
export function startupFingerprint({root,jobDir,job,policy,gate}) {
  const episode=job.episode,evidence={route:"prepare:episode",episode,jobId:job.jobId,productionMode:policy.productionMode,sourceAudio:fileHash(path.join(jobDir,job.inputs.audio)),sourceScript:fileHash(path.join(jobDir,job.inputs.script)),destinationAudio:fileHash(path.join(root,"assets","TH_Converted.mp3")),destinationScript:fileHash(path.join(root,"scripts",episode,"script.md")),destinationNarration:fileHash(path.join(root,"scripts",episode,"narration.txt")),intake:fileHash(path.join(root,"build","intake",`${episode}.json`)),binding:fileHash(path.join(root,"build","intake","current_input_binding.json")),bindingOwner:currentBindingOwnerEvidence(root),reservation:fileHash(path.join(root,"production","reservations",episode,"reservation.json")),gateManifest:fileHash(path.join(root,"build","gate_manifest.json")),gateOk:gate?.ok===true};
  return {fingerprint:crypto.createHash("sha256").update(JSON.stringify(evidence)).digest("hex"),evidence};
}
export function createAutopilotExecutor({root=process.cwd(),env={...process.env,PRODUCTION_AGENT:"codex-supervisor"},spawn=spawnSync,npmExecPath=process.env.npm_execpath,inspectGate=inspectGateIntegrity,readJournal=readStageJournal,qualificationFaultConsumer=consumeBuild1QualificationPackageFault}={}) {
const npmLauncher=createNpmPackageLauncher({root,env,spawn,npmExecPath});
const runPackage=(script,argv,step,extraEnv={},scope={})=>{const childEnv={...env,...extraEnv};const injected=qualificationFaultConsumer({root,env:childEnv,episode:scope.episode,stage:scope.stage,step,script});if(injected)return injected;const result=npmLauncher.run({packageScript:script,argv,env:extraEnv});const failure=packageFailure(result,script,step);return failure?{ok:false,...failure,...(failure.quotaBlocked?{blocker:probeHostCapabilities().blocker}:{}),result}:{ok:true,result};};
  return {
   startupFingerprint: ({jobDir,job,policy}) => startupFingerprint({root,jobDir,job,policy,gate:inspectGate(root)}),
   startup: ({jobDir,job,policy}) => {
     const gate=inspectGate(root),startup=startupFingerprint({root,jobDir,job,policy,gate});
     if (!gate.ok) return {ok:false,classification:"engine-not-ready",error:"gate integrity is not ready; autonomous production cannot start",...startup};
     // Fresh startup executes the mapped bootstrap stages in canonical order. S01 is the
     // supervisor-owned claim/resume checkpoint; these package phases are S02, S03 and S04.
     const mode = runPackage("mode",[policy.productionMode,"--episode",job.episode],{kind:"startup-mode"});
     if (!mode.ok) return {...mode,...startup};
     const preflight = runPackage("preflight",[],{kind:"package"});
     if (!preflight.ok) return {...preflight,classification:preflight.classification==="engine-not-ready"?"engine-not-ready":preflightClassification(root)||preflight.classification||"maintenance-required",...startup};
     const prepare = runPackage("prepare:episode",[job.episode,"--audio",path.join(jobDir,job.inputs.audio),"--script",path.join(jobDir,job.inputs.script),"--supervisor-job-id",job.jobId,"--supervisor-source-audio",job.inputs.audio,"--supervisor-source-script",job.inputs.script,"--engine-identity",startup.evidence.gateManifest||"unavailable"],{kind:"deterministic-validator"});
     return prepare.ok?{...prepare,...startup,startupStages:["S02","S03","S04"]}:{...prepare,...startup};
  },
  resolve: ({episode,map}) => {
   const recovery = resolveRecovery({root,episode,map,journal:readJournal(root),gateState:inspectGate(root)});
   if (!recovery.engineGateReady) return { id: "ENGINE_GATE", engineGate: true };
   if (!recovery.firstRequired) return null;
   const canonical = (map.stages || []).find((stage) => stage.id === recovery.firstRequired.id);
   if (!canonical)
    return {
     id: recovery.firstRequired.id,
     state: recovery.firstRequired.state,
     reason: recovery.firstRequired.reason,
     event: recovery.firstRequired.event,
     validator: recovery.firstRequired.validator,
     recoveryResolutionError: "recovery row has no canonical execution-map stage",
    };
   return { ...canonical, ...recovery.firstRequired };
  },
  runRecoveryStep: ({episode,map}) => {
    // The recovery controller, not autopilot, remains the sole authority on canonical
    // deterministic package commands and recovery-safe eligibility.
    const outcome=runRecoveryController({root,episode,map,getJournal:()=>readStageJournal(root),inspectGate:()=>inspectGate(root),execute:({invocation})=>npmLauncher.run({packageScript:invocation.packageScript,argv:invocation.argv})});
    if(["complete","progressed-to-boundary"].includes(outcome.outcome))return {ok:true,progressed:outcome.advances>0,outcome:outcome.outcome};
    const failure=outcome.result?packageFailure(outcome.result,outcome.invocation?.packageScript||outcome.stage?.script,outcome.stage):null;
    return {ok:false,progressed:outcome.advances>0,outcome:outcome.outcome,classification:failure?.classification||(outcome.outcome==="gate-not-ready"?"engine-not-ready":"episode-repairable"),error:failure?.error||outcome.error||outcome.decision?.reason||outcome.outcome,launcher:failure?.launcher};
  },
  refreshCursor: ({episode}) => runPackage("cursor:refresh",[episode],{kind:"deterministic-validator"}),
  runPackage: ({script,args,step,env:extraEnv,stage,episode}) => runPackage(script,args,step,extraEnv,{stage,episode})
};
}
export function createReasoningAdapter({root=process.cwd(),env={...process.env,PRODUCTION_AGENT:"codex-supervisor"},resolveLauncher=resolveCodexLauncher,spawn=spawnSync}={}) { return { run(task) {
  const qualificationFixture = build1QualificationFixtureReasoningResult({root,env,task});
  if (qualificationFixture) return qualificationFixture;
  const agentSpaceTask = task.model?.adapter === "agent-space";
  if (agentSpaceTask && task.webSearch === "live") return {ok:false,classification:"agent-space-live-access-unsupported",error:"Agent.Space worker bridge does not provide live web access; keep this task on its declared deterministic/package route."};
  if ((task.model?.adapter === "opencode-go" && task.webSearch !== "live" && task.requiresFileAccess !== true) || (agentSpaceTask && task.webSearch !== "live")) {
    const runDir=path.join(task.jobDir,"reasoning-runs");fs.mkdirSync(runDir,{recursive:true});
    const taskFile=path.join(runDir,`${task.runId}.task.json`),resultFile=path.join(runDir,`${task.runId}.result.json`);
    fs.writeFileSync(taskFile,`${JSON.stringify(task,null,2)}\n`);
    const child=spawn(process.execPath,[path.join(root,"build/tools/episode_worker_bridge.mjs"),"--task",taskFile,"--output",resultFile],{cwd:root,encoding:"utf8",env,windowsHide:true,shell:false});
    const launchError=child.status===null&&child.error;
    let bridge={}; try { bridge=JSON.parse(fs.readFileSync(resultFile,"utf8")); } catch {}
    // A bridge launch can fail before its own finally path writes a result.  The
    // caller declared both sidecars, so persist a literal failure sidecar here
    // rather than turning an infrastructure error into false provenance drift.
    if (!Object.keys(bridge).length) {
      bridge={ok:false,classification:launchError?"engine-not-ready":"nonretryable",error:launchError?`OpenCode worker bridge failed [${child.error.code||"unknown"}]: ${child.error.message}`:`OpenCode worker bridge exited ${child.status} without a result sidecar`};
      fs.writeFileSync(resultFile,`${JSON.stringify(bridge,null,2)}\n`);
    }
    const result={ok:child.status===0&&bridge.ok===true,classification:launchError?"engine-not-ready":child.status===0&&bridge.ok===true?null:bridge.classification||"nonretryable",runId:task.runId,exitCode:child.status,launcher:agentSpaceTask?"agent-space-direct":"opencode-go-direct",model:bridge.model||null,selectedModels:bridge.selectedModels||[],stdout:child.stdout||"",stderr:child.stderr||"",error:launchError?`${agentSpaceTask?"Agent.Space":"OpenCode"} worker bridge failed: ${child.error.message}`:bridge.error,proposal:bridge.proposal||null,infrastructureWrites:bridge.infrastructureWrites||[],workerTelemetry:bridge.workerTelemetry||null,taskFile:path.relative(root,taskFile).replaceAll("\\","/"),resultFile:path.relative(root,resultFile).replaceAll("\\","/")};
    // Sidecar provenance is literal: persist the exact result object returned
    // to the supervisor, not the bridge's intermediate response.
    fs.writeFileSync(resultFile,`${JSON.stringify(result,null,2)}\n`);
    return result;
  }
  const codex=resolveLauncher();
  if (!codex.found) return {ok:false,classification:"credential-blocked",error:codex.error};
  if (!codex.runnable) return {ok:false,classification:"engine-not-ready",error:codex.error};
  const runDir=path.join(task.jobDir,"reasoning-runs");fs.mkdirSync(runDir,{recursive:true});const taskFile=path.join(runDir,`${task.runId}.task.json`),resultFile=path.join(runDir,`${task.runId}.result.json`);fs.writeFileSync(taskFile,`${JSON.stringify(task,null,2)}\n`);
  // Routing is explicit: normal production uses the protected cheap tier, never an inherited default.
  const child=spawn(codex.executable,[...codex.prefixArgs,...(task.webSearch === "live"?["--search"]:[]),"exec","--model",task.model.model,JSON.stringify(task)],{cwd:root,encoding:"utf8",env});
  const launchError=child.status===null&&child.error;const result={ok:child.status===0,classification:launchError?"engine-not-ready":child.status===0?null:"nonretryable",runId:task.runId,exitCode:child.status,launcher:codex.launcher,stdout:child.stdout||"",stderr:child.stderr||"",error:launchError?`Codex launcher failed [${child.error.code||"unknown"}]: ${child.error.message}`:undefined,taskFile:path.relative(root,taskFile).replaceAll("\\","/"),resultFile:path.relative(root,resultFile).replaceAll("\\","/")};fs.writeFileSync(resultFile,`${JSON.stringify(result,null,2)}\n`);return result;
} }; }
export function runAutopilotWithPreflight({supervisor, options = {}, authorityResolver = readTerminalRepairAuthority, prepare} = {}) {
  return runWithS15RestoredResidualPreflight({supervisor, options, authorityResolver, ...(typeof prepare === "function" ? {prepare} : {})});
}
export function runBoundedCanary({supervisor, stopBefore=null, maxStages=Number.MAX_SAFE_INTEGER, dryRun=false, episode=null, jobId=null, materializationRecoveryHandoff=false}={}) {
  const progressed = [], limit = Math.max(1, Number(maxStages) || 1);
  let lastProgressStage = null, last = null;
  const brief = (kind, before, result, extra={}) => {
    const source = before || {}, stage = source.stage || source.boundary || null;
    try { return writePhase35RepairBrief({root:supervisor.root, episode:source.job?.episode, jobId:source.job?.jobId, stage, recovery:source.boundary, workflowStep:null, journal:readStageJournal(supervisor.root), currentFailure:{kind,result,...extra}, counters:source.job?.state?.counters, gateReadiness:source.boundary?.engineGate ? "not-ready" : "ready", expectedNextStage:source.boundary?.next, packageScript:stage?.script, args:[]}); } catch { return null; }
  };
  const boundary = () => typeof supervisor.inspectBoundary === "function" ? supervisor.inspectBoundary({episode, jobId}) : null;
  const order = (snapshot) => { const stages=snapshot?.map?.stages||[]; const id=snapshot?.boundary?.id||snapshot?.stage?.id; return stages.findIndex(x=>x.id===id); };
  const output = (status, before, reason, result=null, extra={}) => ({status, stagesProgressed:progressed, lastProgressStage, nextStage:before?.boundary?.id||null, stopBefore, reason, repairBrief:extra.repairBrief||null, ...extra, result});
  for (;;) {
    const before = boundary();
    const beforeJobState = JSON.stringify(before?.job?.state ?? null);
    if (!before) return output("failed", before, "unsupported-supervisor-boundary", null, {repairBrief:brief("unsupported-supervisor-boundary", before, null)});
    if (before.boundary?.engineGate) return output("failed", before, "blocked-engine", null, {repairBrief:brief("blocked-engine", before, null)});
    const beforeIndex = order(before), stopIndex = before.map?.stages?.findIndex(x=>x.id===stopBefore) ?? -1;
    if (stopBefore && beforeIndex >= 0 && stopIndex >= 0 && beforeIndex >= stopIndex) return output("stopped", before, "stop-before");
    if (progressed.length >= limit) return output("stopped", before, "max-stages");
    const result = runAutopilotWithPreflight({supervisor, options:{dryRun, stopBefore, episode, jobId}}); last = result;
    const after = boundary();
    if (["failed","failed-nonretryable","blocked-infrastructure","repair-required"].includes(result.status)) return output("failed", after || before, result.reason||result.status, result, {repairBrief:brief(result.status, before, result)});
    if (["complete","completed","idle"].includes(result.status)) return output("complete-to-boundary", after || before, result.status, result);
    // S30 is the one valid stage transition whose canonical next boundary is null while the
    // same job still exists. That means project-close ran, but AutopilotSupervisor.complete()
    // has not yet validated delivery integrity, persisted completion hashes, or moved the job.
    // Count S30 as progressed and perform exactly one canonical non-stage completion pass now;
    // otherwise the generic advancement test below would misclassify this as no-progress.
    if (before.boundary?.id === "S30" && after?.job && !after.boundary) {
      progressed.push(before.boundary.id); lastProgressStage=before.boundary.id;
      const completionResult = runAutopilotWithPreflight({supervisor, options:{dryRun, stopBefore, episode, jobId}}); last = completionResult;
      const completedAfter = boundary();
      if (["failed","failed-nonretryable","blocked-infrastructure","repair-required"].includes(completionResult.status)) return output("failed", completedAfter || after, completionResult.reason||completionResult.status, completionResult, {repairBrief:brief(completionResult.status, after, completionResult)});
      if (["complete","completed","idle"].includes(completionResult.status)) return output("complete-to-boundary", completedAfter || after, completionResult.status, completionResult);
      return output("no-progress", completedAfter || after, "terminal-completion-not-persisted", completionResult, {repairBrief:brief("terminal-completion-not-persisted", after, completionResult)});
    }
    const afterIndex = order(after), advanced = after && after.boundary && (after.boundary.id !== before.boundary.id || afterIndex > beforeIndex);
    const durableInternalProgress = !advanced && result?.status === "progressed" &&
      beforeJobState !== JSON.stringify(after?.job?.state ?? null);
    if (durableInternalProgress) {
      lastProgressStage = result?.stage || lastProgressStage;
      // Default/production behavior intentionally keeps durable same-boundary recovery inside
      // this child. Phase1 qualification may request a process boundary only after the supervisor
      // has durably persisted an S14 materialization recovery while the canonical boundary stays S15.
      const exactS15SuccessorHandoff = result?.status === "progressed" && result?.stage === "S15" && result?.nextStage === "S15" &&
        result?.reason === "typed-review-successor-rebound" && typeof result?.recoveryToken === "string" && result.recoveryToken.length > 0;
      if (materializationRecoveryHandoff === true && (result?.materializationRecovery === true || exactS15SuccessorHandoff)) {
        return output("no-progress", after || before, "unchanged-boundary", result);
      }
      continue;
    }
    if (!advanced) return output("no-progress", after || before, "unchanged-boundary", result, {repairBrief:brief("unchanged-boundary", before, result, {afterBoundary:after?.boundary||null})});
    progressed.push(before.boundary.id); lastProgressStage=before.boundary.id;
  }
}
export function watchDelayFor(result,{nowMs=Date.now()}={}) {
  if(result?.status==="progressed")return 0;
  const due=Date.parse(result?.nextEligibleAt||result?.nextProbeAt||result?.result?.nextEligibleAt||result?.result?.nextProbeAt||"");
  return Number.isFinite(due)?Math.min(15*60*1000,Math.max(1000,due-nowMs)):15000;
}
// A watch is the unattended production front door.  Parked/idle and provider-blocked
// boundaries are expected to become runnable later (often at nextEligibleAt), so keep the
// watcher resident and let watchDelayFor provide the bounded sleep.  Only terminal or
// ownership-transfer states stop the process.
export const WATCH_STOP_STATUSES=["repair-required","failed-nonretryable","terminal-repair-ineligible","relinquished"];
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const root=process.cwd(),args=process.argv.slice(2),dryRun=args.includes("--dry-run")||args.includes("--plan"),watch=args.includes("--watch"),canary=args.includes("--canary"),value=name=>{const i=args.indexOf(name);return i<0?null:args[i+1]};
  if(!watch&&!args.includes("--once")&&!dryRun&&!canary)throw new Error("usage: npm.cmd run autopilot -- --once|--watch|--canary|--dry-run");

  let watchFenceToken=String(process.env.WASSUP_DOC_WATCH_FENCE_TOKEN||"").trim(),selfOwnedWatchFence=false,watchFenceLost=false,watchHeartbeatTimer=null,scheduledTimer=null;
  if(watch&&process.platform==="win32"&&!watchFenceToken){
    const workspaceId=workspaceStartupId(path.resolve(root)),head=gitHead(root);
    const claimed=claimAutopilotWatchFence(root,{workspaceId,gitHead:head,hostBootId:currentHostBootId(),launchKind:"Manual",ownerPid:process.pid,allowTakeover:false});
    if(!claimed?.acquired)throw new Error(`autopilot --watch could not acquire the canonical watch fence: ${claimed?.reason||"unknown"}`);
    watchFenceToken=claimed.owner.token;selfOwnedWatchFence=true;process.env.WASSUP_DOC_WATCH_FENCE_TOKEN=watchFenceToken;process.env.WASSUP_DOC_WATCH_FENCE_OWNER_PID=String(process.pid);
  }
  const beatWatchFence=()=>{
    if(!watch||!watchFenceToken)return true;
    const head=gitHead(root),hostBootId=currentHostBootId();
    const beat=heartbeatAutopilotWatchFence(root,{
      token:watchFenceToken,watcherPid:process.pid,hostBootId,gitHead:head,
      integrityGuard:()=>verifyDeadmanWatchIntegrity(root),
    });
    if(beat?.ok)return true;
    watchFenceLost=true;console.error(`autopilot watch fence lost: ${beat?.reason||"unknown"}`);
    if(scheduledTimer){clearTimeout(scheduledTimer);scheduledTimer=null;}
    if(watchHeartbeatTimer){clearInterval(watchHeartbeatTimer);watchHeartbeatTimer=null;}
    return false;
  };
  const releaseSelfFence=()=>{if(selfOwnedWatchFence&&watchFenceToken){releaseAutopilotWatchFence(root,{token:watchFenceToken});selfOwnedWatchFence=false;}};
  if(selfOwnedWatchFence)process.once("exit",releaseSelfFence);
  if(watch&&!beatWatchFence()){releaseSelfFence();process.exitCode=78;}
  else {
    const supervisor=new AutopilotSupervisor({root,executor:createAutopilotExecutor({root}),reasoningAdapter:createReasoningAdapter({root}),watchFenceToken:watchFenceToken||null});
    if(canary){const result=runBoundedCanary({supervisor,stopBefore:value("--stop-before"),maxStages:value("--max-stages")||Number.MAX_SAFE_INTEGER,materializationRecoveryHandoff:args.includes("--qualification-materialization-handoff")});console.log(JSON.stringify(result));process.exitCode=["failed","no-progress"].includes(result.status)?1:0;}
    else {
      let initialResult=runAutopilotWithPreflight({supervisor,options:{dryRun,relinquishOnEngineNotReady:watch}});
      if(watch)writeObservedHostStartEvidence({root,initialResult});
      console.log(JSON.stringify(initialResult));
      if(watch&&!WATCH_STOP_STATUSES.includes(initialResult.status)&&beatWatchFence()){
        watchHeartbeatTimer=setInterval(()=>beatWatchFence(),AUTOPILOT_WATCH_FENCE_HEARTBEAT_MS);
        const schedule=(delay=15000)=>{scheduledTimer=setTimeout(()=>{
          scheduledTimer=null;if(watchFenceLost||!beatWatchFence())return;
          let result;try{result=runAutopilotWithPreflight({supervisor,options:{dryRun:false,relinquishOnEngineNotReady:true}});console.log(JSON.stringify(result));}catch(error){console.error(error.message);result={status:"watch-error"};}
          if(!beatWatchFence()||WATCH_STOP_STATUSES.includes(result?.status)){if(watchHeartbeatTimer)clearInterval(watchHeartbeatTimer);releaseSelfFence();return;}
          schedule(watchDelayFor(result));
        },delay);};
        schedule(watchDelayFor(initialResult));
      } else if(watch){releaseSelfFence();}
    }
  }
}
