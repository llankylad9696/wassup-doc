#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AutopilotSupervisor, createNpmPackageLauncher, packageFailure, resolveCodexLauncher } from "./lib/autopilot_supervisor.mjs";
import { inspectGateIntegrity } from "./lib/gate_integrity.mjs";
import { resolveRecovery, runRecoveryController } from "./lib/recovery_resolver.mjs";
import { readStageJournal } from "./lib/stage_journal.mjs";
import { currentBindingOwnerEvidence } from "./lib/episode_intake.mjs";
import crypto from "node:crypto";
const fileHash=file=>fs.existsSync(file)?crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"):null;
const preflightClassification=root=>{try{const result=JSON.parse(fs.readFileSync(path.join(root,"build","preflight_result.json"),"utf8"));return result?.status==="FAIL"&&["credential-blocked","maintenance-required","episode-repairable"].includes(result.classification)?result.classification:null;}catch{return null;}};
export function startupFingerprint({root,jobDir,job,policy,gate}) {
  const episode=job.episode,evidence={route:"prepare:episode",episode,jobId:job.jobId,productionMode:policy.productionMode,sourceAudio:fileHash(path.join(jobDir,job.inputs.audio)),sourceScript:fileHash(path.join(jobDir,job.inputs.script)),destinationAudio:fileHash(path.join(root,"assets","TH_Converted.mp3")),destinationScript:fileHash(path.join(root,"scripts",episode,"script.md")),destinationNarration:fileHash(path.join(root,"scripts",episode,"narration.txt")),intake:fileHash(path.join(root,"build","intake",`${episode}.json`)),binding:fileHash(path.join(root,"build","intake","current_input_binding.json")),bindingOwner:currentBindingOwnerEvidence(root),reservation:fileHash(path.join(root,"production","reservations",episode,"reservation.json")),gateManifest:fileHash(path.join(root,"build","gate_manifest.json")),gateOk:gate?.ok===true};
  return {fingerprint:crypto.createHash("sha256").update(JSON.stringify(evidence)).digest("hex"),evidence};
}
export function createAutopilotExecutor({root=process.cwd(),env={...process.env,PRODUCTION_AGENT:"codex-supervisor"},spawn=spawnSync,npmExecPath=process.env.npm_execpath,inspectGate=inspectGateIntegrity,readJournal=readStageJournal}={}) {
const npmLauncher=createNpmPackageLauncher({root,env,spawn,npmExecPath});
const runPackage=(script,argv,step)=>{const result=npmLauncher.run({packageScript:script,argv});const failure=packageFailure(result,script,step);return failure?{ok:false,...failure,result}:{ok:true,result};};
  return {
   startupFingerprint: ({jobDir,job,policy}) => startupFingerprint({root,jobDir,job,policy,gate:inspectGate(root)}),
   startup: ({jobDir,job,policy}) => {
     const gate=inspectGate(root),startup=startupFingerprint({root,jobDir,job,policy,gate});
     if (!gate.ok) return {ok:false,classification:"engine-not-ready",error:"gate integrity is not ready; autonomous production cannot start",...startup};
     const prepare = runPackage("prepare:episode",[job.episode,"--audio",path.join(jobDir,job.inputs.audio),"--script",path.join(jobDir,job.inputs.script),"--supervisor-job-id",job.jobId,"--supervisor-source-audio",job.inputs.audio,"--supervisor-source-script",job.inputs.script,"--engine-identity",startup.evidence.gateManifest||"unavailable"],{kind:"deterministic-validator"});
     if (!prepare.ok) return {...prepare,...startup};
     const mode = runPackage("mode",[policy.productionMode,"--episode",job.episode],{kind:"startup-mode"});
     if (!mode.ok) return {...mode,...startup};
     const preflight = runPackage("preflight",[],{kind:"package"});
      return preflight.ok?{...preflight,...startup}:{...preflight,classification:preflight.classification==="engine-not-ready"?"engine-not-ready":preflightClassification(root)||preflight.classification||"maintenance-required",...startup};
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
    const outcome=runRecoveryController({root,episode,map,getJournal:()=>readJournal(root),inspectGate:()=>inspectGate(root),execute:({invocation})=>npmLauncher.run({packageScript:invocation.packageScript,argv:invocation.argv})});
    if(["complete","progressed-to-boundary"].includes(outcome.outcome))return {ok:true,progressed:outcome.advances>0,outcome:outcome.outcome};
    const failure=outcome.result?packageFailure(outcome.result,outcome.invocation?.packageScript||outcome.stage?.script,outcome.stage):null;
    return {ok:false,progressed:outcome.advances>0,outcome:outcome.outcome,classification:failure?.classification||(outcome.outcome==="gate-not-ready"?"engine-not-ready":"episode-repairable"),error:failure?.error||outcome.error||outcome.decision?.reason||outcome.outcome,launcher:failure?.launcher};
  },
  runPackage: ({script,args,step}) => runPackage(script,args,step)
};
}
export function createReasoningAdapter({root=process.cwd(),env={...process.env,PRODUCTION_AGENT:"codex-supervisor"}}={}) { return { run(task) {
  const codex=resolveCodexLauncher();
  if (!codex.found) return {ok:false,classification:"credential-blocked",error:codex.error};
  if (!codex.runnable) return {ok:false,classification:"engine-not-ready",error:codex.error};
  const runDir=path.join(task.jobDir,"reasoning-runs");fs.mkdirSync(runDir,{recursive:true});const taskFile=path.join(runDir,`${task.runId}.task.json`),resultFile=path.join(runDir,`${task.runId}.result.json`);fs.writeFileSync(taskFile,`${JSON.stringify(task,null,2)}\n`);
  // Routing is explicit: normal production uses the protected cheap tier, never an inherited default.
  const child=spawnSync(codex.executable,[...codex.prefixArgs,"exec","--model",task.model.model,JSON.stringify(task)],{cwd:root,encoding:"utf8",env});
  const launchError=child.status===null&&child.error;const result={ok:child.status===0,classification:launchError?"engine-not-ready":child.status===0?null:"nonretryable",runId:task.runId,exitCode:child.status,launcher:codex.launcher,stdout:child.stdout||"",stderr:child.stderr||"",error:launchError?`Codex launcher failed [${child.error.code||"unknown"}]: ${child.error.message}`:undefined,taskFile:path.relative(root,taskFile).replaceAll("\\","/"),resultFile:path.relative(root,resultFile).replaceAll("\\","/")};fs.writeFileSync(resultFile,`${JSON.stringify(result,null,2)}\n`);return result;
} }; }
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const root=process.cwd(),args=process.argv.slice(2),dryRun=args.includes("--dry-run")||args.includes("--plan"),watch=args.includes("--watch");
  if(!watch&&!args.includes("--once")&&!dryRun)throw new Error("usage: npm.cmd run autopilot -- --once|--watch|--dry-run");
  const supervisor=new AutopilotSupervisor({root,executor:createAutopilotExecutor({root}),reasoningAdapter:createReasoningAdapter({root})});
  do { const result=supervisor.run({dryRun}); console.log(JSON.stringify(result)); if(!watch||["idle","blocked-infrastructure","repair-required","failed-nonretryable"].includes(result.status))break; } while(false);
  if(watch)setInterval(()=>{try{console.log(JSON.stringify(supervisor.run({dryRun:false})));}catch(error){console.error(error.message);}},15000);
}
