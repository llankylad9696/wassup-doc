#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { AutopilotSupervisor, classifyPackageFailure } from "./lib/autopilot_supervisor.mjs";
import { inspectGateIntegrity } from "./lib/gate_integrity.mjs";
import { resolveRecovery, runRecoveryController } from "./lib/recovery_resolver.mjs";
import { readStageJournal } from "./lib/stage_journal.mjs";
const root = process.cwd(), args = process.argv.slice(2), dryRun = args.includes("--dry-run") || args.includes("--plan"), watch = args.includes("--watch");
if (!watch && !args.includes("--once") && !dryRun) throw new Error("usage: npm.cmd run autopilot -- --once|--watch|--dry-run");
const executor = {
  startup: ({jobDir,job,policy}) => {
    const run = (script, argv) => { const bin = process.platform === "win32" ? "npm.cmd" : "npm"; return spawnSync(bin,["run",script,"--",...argv],{cwd:root,stdio:"inherit",env:{...process.env,PRODUCTION_AGENT:"codex-supervisor"}}); };
    if (!inspectGateIntegrity(root).ok) return {ok:false,classification:"engine-not-ready",error:"gate integrity is not ready; autonomous production cannot start"};
    const prepare = run("prepare:episode",[job.episode,"--audio",path.join(jobDir,job.inputs.audio),"--script",path.join(jobDir,job.inputs.script)]);
    if (prepare.status !== 0) return {ok:false,classification:"episode-repairable",error:`prepare:episode exit ${prepare.status}`};
    const mode = run("mode",[policy.productionMode,"--episode",job.episode]);
    if (mode.status !== 0) return {ok:false,classification:"engine-not-ready",error:`mode exit ${mode.status}`};
    const preflight = run("preflight",[]);
    return {ok:preflight.status===0,classification:"credential-blocked",error:`preflight exit ${preflight.status}`};
  },
  resolve: ({episode,map}) => { const recovery = resolveRecovery({root,episode,map,journal:readStageJournal(root),gateState:inspectGateIntegrity(root)}); return recovery.engineGateReady ? recovery.firstRequired : { id: "ENGINE_GATE", engineGate: true }; },
  runRecoveryStep: ({episode,map}) => {
    // The recovery controller, not autopilot, remains the sole authority on canonical
    // deterministic package commands and recovery-safe eligibility.
    const outcome=runRecoveryController({root,episode,map,getJournal:()=>readStageJournal(root),inspectGate:()=>inspectGateIntegrity(root),execute:({invocation})=>spawnSync(invocation.executable,invocation.args,{cwd:root,stdio:"inherit",env:{...process.env,PRODUCTION_AGENT:"codex-supervisor"}})});
    return {ok:["complete","progressed-to-boundary"].includes(outcome.outcome),progressed:outcome.advances>0,outcome:outcome.outcome,classification:outcome.outcome==="gate-not-ready"?"engine-not-ready":"episode-repairable",error:outcome.error||outcome.decision?.reason||outcome.outcome};
  },
  runPackage: ({script,args,step}) => { const bin=process.platform==="win32"?"npm.cmd":"npm", result=spawnSync(bin,["run",script,"--",...args],{cwd:root,stdio:"inherit",env:{...process.env,PRODUCTION_AGENT:"codex-supervisor"}}); const classification=classifyPackageFailure(result,step); return {ok:result.status===0,classification,error:script+" exit "+result.status}; }
};
const reasoningAdapter = { run(task) {
  const candidates=[process.env.CODEX_CLI_PATH,"codex","codex.cmd","codex.exe"].filter(Boolean);
  const codex=candidates.find(candidate=>path.isAbsolute(candidate)?fs.existsSync(candidate):spawnSync("where.exe",[candidate],{encoding:"utf8"}).status===0);
  const found=Boolean(codex);
  if (!found) return {ok:false,classification:"credential-blocked",error:"Codex CLI is unavailable; configure the global reasoning adapter"};
  const runDir=path.join(task.jobDir,"reasoning-runs");fs.mkdirSync(runDir,{recursive:true});const taskFile=path.join(runDir,`${task.runId}.task.json`),resultFile=path.join(runDir,`${task.runId}.result.json`);fs.writeFileSync(taskFile,`${JSON.stringify(task,null,2)}\n`);
  // Routing is explicit: normal production uses the protected cheap tier, never an inherited default.
  const child=spawnSync(codex,["exec","--model",task.model.model,JSON.stringify(task)],{cwd:root,encoding:"utf8",env:{...process.env,PRODUCTION_AGENT:"codex-supervisor"}});
  const result={ok:child.status===0,runId:task.runId,exitCode:child.status,stdout:child.stdout||"",stderr:child.stderr||"",taskFile:path.relative(root,taskFile).replaceAll("\\","/"),resultFile:path.relative(root,resultFile).replaceAll("\\","/")};fs.writeFileSync(resultFile,`${JSON.stringify(result,null,2)}\n`);return result;
} };
const supervisor = new AutopilotSupervisor({root,executor,reasoningAdapter});
do { const result = supervisor.run({dryRun}); console.log(JSON.stringify(result)); if (!watch || ["idle","blocked-infrastructure","repair-required","failed-nonretryable"].includes(result.status)) break; } while (false);
if (watch) setInterval(() => { try { console.log(JSON.stringify(supervisor.run({dryRun:false}))); } catch (error) { console.error(error.message); } }, 15000);
