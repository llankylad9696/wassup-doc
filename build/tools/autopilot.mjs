#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AutopilotSupervisor, createNpmPackageLauncher, packageFailure, resolveCodexLauncher } from "./lib/autopilot_supervisor.mjs";
import { inspectGateIntegrity } from "./lib/gate_integrity.mjs";
import { resolveRecovery, runRecoveryController } from "./lib/recovery_resolver.mjs";
import { readStageJournal } from "./lib/stage_journal.mjs";
export function createAutopilotExecutor({root=process.cwd(),env={...process.env,PRODUCTION_AGENT:"codex-supervisor"},spawn=spawnSync,npmExecPath=process.env.npm_execpath,inspectGate=inspectGateIntegrity,readJournal=readStageJournal}={}) {
const npmLauncher=createNpmPackageLauncher({root,env,spawn,npmExecPath});
const runPackage=(script,argv,step)=>{const result=npmLauncher.run({packageScript:script,argv});const failure=packageFailure(result,script,step);return failure?{ok:false,...failure,result}:{ok:true,result};};
return {
  startup: ({jobDir,job,policy}) => {
    if (!inspectGate(root).ok) return {ok:false,classification:"engine-not-ready",error:"gate integrity is not ready; autonomous production cannot start"};
    const prepare = runPackage("prepare:episode",[job.episode,"--audio",path.join(jobDir,job.inputs.audio),"--script",path.join(jobDir,job.inputs.script)],{kind:"deterministic-validator"});
    if (!prepare.ok) return prepare;
    const mode = runPackage("mode",[policy.productionMode,"--episode",job.episode],{kind:"startup-mode"});
    if (!mode.ok) return mode;
    const preflight = runPackage("preflight",[],{kind:"package"});
    return preflight.ok?preflight:{...preflight,classification:preflight.classification==="engine-not-ready"?"engine-not-ready":"credential-blocked"};
  },
  resolve: ({episode,map}) => { const recovery = resolveRecovery({root,episode,map,journal:readJournal(root),gateState:inspectGate(root)}); return recovery.engineGateReady ? recovery.firstRequired : { id: "ENGINE_GATE", engineGate: true }; },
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
