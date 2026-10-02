#!/usr/bin/env node
import {assertSideLaneEvidenceDisjoint, readSupervisorSideLaneConfig} from "./lib/supervisor_side_lane.mjs";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {flagValue, writeJson} from "./lib/files.mjs";
import { AutopilotSupervisor, createNpmPackageLauncher, packageFailure, resolveCodexLauncher } from "./lib/autopilot_supervisor.mjs";
import { inspectGateIntegrity } from "./lib/gate_integrity.mjs";
import { resolveRecovery, runRecoveryController } from "./lib/recovery_resolver.mjs";
import { readStageJournal } from "./lib/stage_journal.mjs";
import { currentBindingOwnerEvidence } from "./lib/episode_intake.mjs";
import crypto from "node:crypto";
import { writeRepairBrief } from "./lib/repair_brief.mjs";
import { probeHostCapabilities } from "./lib/host_capabilities.mjs";
import {prepareWorkflowResumeCursor, sealCurrentWorkflowResumeCursor} from "./lib/workflow_resume_preflight.mjs";
import {channelDoctorIdentity} from "./channel_doctor.mjs";
import {resolveEpisodeAuthority} from "./lib/episode_arbitration.mjs";
import {loadEnv, credential, resolveEngineRoot} from "./lib/env.mjs";
import {creativeAuthorTaskRoute} from "./lib/llm_client.mjs";
import {runAutomaticRepairPass} from "./auto_repair_runner.mjs";
import {runStaleStateSweep} from "./lib/stale_state.mjs";
import {acknowledgeAutopilotDrain, registerAutopilotWatcher, removeAutopilotWatcher, stopAutopilot} from "./lib/autopilot_drain.mjs";
import {buildResumeAudit, formatResumeAudit} from "./resume_audit.mjs";
import {prepareOmniRouteRequest} from "./lib/omniroute_lifecycle.mjs";
const fileHash=file=>fs.existsSync(file)?crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"):null;
const preflightClassification=root=>{try{const result=JSON.parse(fs.readFileSync(path.join(root,"build","preflight_result.json"),"utf8"));return result?.status==="FAIL"&&["credential-blocked","maintenance-required","episode-repairable"].includes(result.classification)?result.classification:null;}catch{return null;}};
export function startupFingerprint({root,jobDir,job,policy,gate,doctorIdentity=channelDoctorIdentity}) {
  const episode=job.episode;
  let doctorFingerprint="unavailable";
  try { doctorFingerprint=doctorIdentity({root,jobDir,job})?.fingerprint||doctorFingerprint; } catch (error) { doctorFingerprint=`error:${String(error?.message||error)}`; }
  const evidence={route:"prepare:episode",episode,jobId:job.jobId,productionMode:policy.productionMode,revision:job.revision||0,sourceAudio:fileHash(path.join(jobDir,job.inputs.audio)),sourceScript:fileHash(path.join(jobDir,job.inputs.script)),sourceSot:job.inputs.sot?fileHash(path.join(jobDir,job.inputs.sot)):null,sourceStructure:job.inputs.structure?fileHash(path.join(jobDir,job.inputs.structure)):null,sourceTranscript:job.inputs.transcript?fileHash(path.join(jobDir,job.inputs.transcript)):null,channelDoctorFingerprint:doctorFingerprint,destinationAudio:fileHash(path.join(root,"assets","TH_Converted.mp3")),destinationScript:fileHash(path.join(root,"scripts",episode,"script.md")),destinationNarration:fileHash(path.join(root,"scripts",episode,"narration.txt")),destinationSot:fileHash(path.join(root,"scripts",episode,"sot.json")),destinationStructure:fileHash(path.join(root,"scripts",episode,"structure.json")),intake:fileHash(path.join(root,"build","intake",`${episode}.json`)),binding:fileHash(path.join(root,"build","intake","current_input_binding.json")),bindingOwner:currentBindingOwnerEvidence(root),reservation:fileHash(path.join(root,"production","reservations",episode,"reservation.json")),gateManifest:fileHash(path.join(root,"build","gate_manifest.json")),gateOk:gate?.ok===true};
  return {fingerprint:crypto.createHash("sha256").update(JSON.stringify(evidence)).digest("hex"),evidence};
}
export function createAutopilotExecutor({root=process.cwd(),env={...process.env,PRODUCTION_AGENT:"codex-supervisor"},spawn=spawnSync,npmExecPath=process.env.npm_execpath,inspectGate=inspectGateIntegrity,readJournal=readStageJournal,doctorIdentity=channelDoctorIdentity,arbitrateEpisode=resolveEpisodeAuthority}={}) {
const npmLauncher=createNpmPackageLauncher({root,env,spawn,npmExecPath});
const runPackage=(script,argv,step,extraEnv={})=>{
 const providerPreflight=["preflight","providers","media:preflight","media:preflight:s08","media:preflight:s12-refresh","media:preflight:s14-refresh"].includes(script),
   invocationId=providerPreflight||script==="history:candidates"?crypto.randomUUID():null,
   result=npmLauncher.run({packageScript:script,argv,env:{...extraEnv, ...(invocationId?{PREFLIGHT_INVOCATION_ID:invocationId}:{})}}),
   failure=packageFailure(result,script,step,{root,invocationId});
 if(script==="history:candidates"&&invocationId)try{fs.rmSync(path.join(root,"build","runtime","media_preflight_failures",`${invocationId}.json`),{force:true});}catch{}
 return failure?{ok:false,...failure,...(failure.quotaBlocked?{blocker:probeHostCapabilities().blocker}:{}),result}:{ok:true,result};
};
  return {
   startupFingerprint: ({jobDir,job,policy}) => startupFingerprint({root,jobDir,job,policy,gate:inspectGate(root),doctorIdentity}),
   reviseIntake: ({jobDir,job,revision}) => {
     const inputs=job.state?.pendingRevision?.inputs;if(!inputs)return {ok:false,error:"supervisor revision checkpoint has no published inputs"};
     const revisionRoot=path.join(jobDir,"revisions",`r${revision}`),source=relative=>relative?path.join(revisionRoot,relative):null,sourceRelative=relative=>relative?path.relative(jobDir,source(relative)).replaceAll("\\","/"):null;
     const args=[job.episode,"--audio",source(inputs.audio),"--script",source(inputs.script),"--transcript",source(inputs.transcript),"--supervisor-job-id",job.jobId,"--supervisor-source-audio",sourceRelative(inputs.audio),"--supervisor-source-script",sourceRelative(inputs.script),"--supervisor-source-transcript",sourceRelative(inputs.transcript),"--supervisor-revision","--supervisor-revision-number",String(revision),"--replace","--engine-identity",fileHash(path.join(root,"build","gate_manifest.json"))||"unavailable"];
     if(inputs.sot)args.push("--sot",source(inputs.sot),"--supervisor-source-sot",sourceRelative(inputs.sot));
     if(inputs.structure)args.push("--structure",source(inputs.structure),"--supervisor-source-structure",sourceRelative(inputs.structure));
     return runPackage("prepare:episode",args,{kind:"deterministic-validator"});
   },
   startup: ({jobDir,job,policy}) => {
     try { arbitrateEpisode(root,{explicit:job?.episode||"",additionalExplicit:process.env.EPISODE_ID||"",jobId:job?.jobId||null,source:"claim"}); }
     catch(error) { return {ok:false,classification:"engine-not-ready",error:`autopilot startup episode arbitration refused the job: ${error.message}`}; }
     const gate=inspectGate(root),startup=startupFingerprint({root,jobDir,job,policy,gate,doctorIdentity});
     if (!gate.ok) return {ok:false,classification:"engine-not-ready",error:"gate integrity is not ready; autonomous production cannot start",...startup};
     const doctor=runPackage("channel:doctor",[job.episode,"--job",jobDir],{kind:"deterministic-validator"});
     if (!doctor.ok) return {ok:false,classification:"engine-not-ready",error:`channel doctor blocked startup; see build/doctor/report.json and build/doctor/summary.txt. ${doctor.error||"doctor route failed"}`,...startup};
     const prepareArgs=[job.episode,"--audio",path.join(jobDir,job.inputs.audio),"--script",path.join(jobDir,job.inputs.script),"--supervisor-job-id",job.jobId,"--supervisor-source-audio",job.inputs.audio,"--supervisor-source-script",job.inputs.script,"--engine-identity",startup.evidence.gateManifest||"unavailable"];
     if(job.inputs.sot)prepareArgs.push("--sot",path.join(jobDir,job.inputs.sot),"--supervisor-source-sot",job.inputs.sot);
     if(job.inputs.structure)prepareArgs.push("--structure",path.join(jobDir,job.inputs.structure),"--supervisor-source-structure",job.inputs.structure);
     if(job.inputs.transcript)prepareArgs.push("--transcript",path.join(jobDir,job.inputs.transcript),"--supervisor-source-transcript",job.inputs.transcript);
     const prepare = runPackage("prepare:episode",prepareArgs,{kind:"deterministic-validator"});
     if (!prepare.ok) return {...prepare,...startup};
     const mode = runPackage("mode",[policy.productionMode,"--episode",job.episode],{kind:"startup-mode"});
     if (!mode.ok) return {...mode,...startup};
     const preflight = runPackage("preflight",[],{kind:"package"});
      return preflight.ok?{...preflight,...startup}:{...preflight,classification:preflight.classification==="engine-not-ready"?"engine-not-ready":preflightClassification(root)||preflight.classification||"maintenance-required",...startup};
  },
  resolve: ({episode,map}) => {
   // AUTO-tier drift self-repins at the next gated invocation (verifyGateIntegrity -> autoRepin). Treating it as
   // "engine gate not ready" here meant no gated stage ever ran to repin it: a release that changed an AUTO file
   // (fetch_history_media.mjs, Video 1 S14, 2026-09-27) deadlocked the supervisor in repair-required. HARDCODED drift still blocks.
   const rawGate=inspectGate(root),autoOnly=rawGate&&rawGate.ok===false&&Array.isArray(rawGate.driftedHardcoded)&&rawGate.driftedHardcoded.length===0&&Array.isArray(rawGate.driftedAuto)&&rawGate.driftedAuto.length>0;
   const recovery = resolveRecovery({root,episode,map,journal:readJournal(root),gateState:autoOnly?{...rawGate,ok:true,autoDriftPendingRepin:rawGate.driftedAuto}:rawGate});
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
  runPackage: ({script,args,step,env:extraEnv}) => runPackage(script,args,step,extraEnv)
};
}
const isLunaModel = model => /(?:^|[-./])gpt-6-luna(?:$|[-./])/i.test(String(model || ""));
const isAstraModel = model => /(?:^|[-./])gpt-6-astra(?:$|[-./])/i.test(String(model || ""));
// Agent.Space is a Luna fallback only while the Codex subscription quota marker is active.
// The key is passed only in the child environment, never logged.
const CODEX_QUOTA_MARKER=".tmp/codex_quota_exhausted_until";
function codexQuotaExhausted(root){
  for(const base of [root,resolveEngineRoot(root)]){try{const until=Date.parse(fs.readFileSync(path.join(base,CODEX_QUOTA_MARKER),"utf8").trim());if(Number.isFinite(until)&&until>Date.now())return true;}catch{}}
  return false;
}
function agentSpaceFallback(root,env=process.env){
  // The key normally lives in the Windows user environment (lanes use it the same way); .env is the fallback.
  const key=String(env?.AGENT_SPACE_API_KEY||credential(loadEnv(root),"AGENT_SPACE_API_KEY")||"").trim();
  if(!key||/^PENDING$/i.test(key))return null;
  return codexQuotaExhausted(root)?{key,reason:"codex-quota-exhausted"}:null;
}
// A Codex usage-limit exit records the marker (lanes and the supervisor share it) so the retry goes to Agent.Space.
export function codexUsageLimited(stderr){ return /usage limit|hit your usage|rate limit reached|insufficient_quota|quota (?:exceeded|exhausted)|plan limit/i.test(String(stderr||"")); }
function recordCodexExhausted(root,stderr){
  const stated=String(stderr||"").match(/try again (?:at|after) ([^.\n]+)/i)?.[1], at=Date.parse(stated||"");
  const until=Number.isFinite(at)&&at>Date.now()?new Date(at):new Date(Date.now()+5*60*60*1000);
  const file=path.join(resolveEngineRoot(root),CODEX_QUOTA_MARKER);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`${until.toISOString()}\n`);
  return until.toISOString();
}
// Supervisor tasks identify themselves so the worker applies AGENTS.md "Supervisor-issued production tasks"
// (authorized by the job lease and task contract) instead of holding for control-packet identity (S06, 2026-09-26).
// The worker's own last ERROR line (a provider rejection such as "The model request could not be completed")
// becomes the step's recorded cause instead of a generic exit (2026-09-26).
// Agent.Space drops that a fresh session survives (lanes retry the same way, plan/tools/lane.sh). "The model request
// could not be completed" (invalid_request) hit a lane at 24K tokens and the S06 author twice (2026-09-26): it is a
// service drop, not a bad request, so the step is deferred and re-run in a fresh session instead of failing S06.
export function agentSpaceTransient(stderr){
  return /Reconnecting\.\.\. 5\/5|stream disconnected before completion|websocket closed by server|unexpected status 50[234]|The request result could not be confirmed|The model request could not be completed/.test(String(stderr||""));
}
export function workerErrorLine(stderr,status){
  const last=String(stderr||"").split(/\r?\n/).map(line=>line.trim()).filter(line=>/^ERROR:/i.test(line)).at(-1)||"";
  let detail=last;
  try{const parsed=JSON.parse(last.replace(/^ERROR:\s*/i,""));if(parsed?.error?.message)detail=`${parsed.error.message}${parsed.error.code?` (${parsed.error.code})`:""}`;}catch{}
  return `worker exited ${status}${detail?`: ${detail.slice(0,300)}`:""}`;
}
function supervisorTaskPrompt(task){
  return `SUPERVISOR TASK — issued by the persistent autopilot supervisor for job ${task.jobId||"?"} (${task.episode||"?"} ${task.stage||""} ${task.workflowStep?.id||task.workflowStep||""}) under its live job lease. Authorized per AGENTS.md "Supervisor-issued production tasks": no control-packet match is required. Perform exactly this task, write only allowedArtifacts, honour restrictions. Task JSON:
${JSON.stringify(task)}`;
}
export function createReasoningAdapter({root=process.cwd(),env={...process.env,PRODUCTION_AGENT:"codex-supervisor"},resolveLauncher=resolveCodexLauncher,spawn=spawnSync}={}) { return { run(task) {
  const modelName=task.model?.model;
  const localLuna=isLunaModel(modelName);
  const validCreativeRoute = (candidate) => {
    if (!candidate?.creativeAuthorTask || candidate.model?.adapter !== "llm-client") return false;
    try {
      const configured = creativeAuthorTaskRoute(root, candidate.creativeAuthorTask);
      return configured.allowlisted && candidate.model.provider === configured.provider && candidate.model.model === configured.model && Number(candidate.model.maxOutputTokens) === Number(configured.maxTokens);
    } catch { return false; }
  };
  if (task.creativeAuthorTask && !validCreativeRoute(task)) return {ok:false,classification:"routing-policy-violation",error:"creative authorship must match its configured allowlisted task route"};
  if (task.model?.adapter === "llm-client") {
    if (!task.creativeAuthorTask || !validCreativeRoute(task)) return {ok:false,classification:"routing-policy-violation",error:"llm-client adapter is reserved for explicitly configured allowlisted creative tasks"};
    const runDir=path.join(task.jobDir,"reasoning-runs");fs.mkdirSync(runDir,{recursive:true});
    const spendPath=path.join(root,"build","analytics","llm_spend.jsonl"),spendBefore=fileHash(spendPath);
    const taskFile=path.join(runDir,`${task.runId}.task.json`),resultFile=path.join(runDir,`${task.runId}.result.json`);
    fs.writeFileSync(taskFile,`${JSON.stringify(task,null,2)}\n`);
    const child=spawn(process.execPath,[path.join(root,"build/tools/creative_author_bridge.mjs"),"--task",taskFile,"--output",resultFile],{cwd:root,encoding:"utf8",env,windowsHide:true,shell:false});
    const launchError=child.status===null&&child.error;let bridge={};try{bridge=JSON.parse(fs.readFileSync(resultFile,"utf8"));}catch{}
    if(!Object.keys(bridge).length){bridge={ok:false,classification:launchError?"engine-not-ready":"nonretryable",error:launchError?`Creative-author bridge failed [${child.error.code||"unknown"}]: ${child.error.message}`:`Creative-author bridge exited ${child.status} without a result sidecar`};fs.writeFileSync(resultFile,`${JSON.stringify(bridge,null,2)}\n`);}
    const spendAfter=fileHash(spendPath),infrastructureWrites=spendAfter!==spendBefore?[{path:"build/analytics/llm_spend.jsonl",beforeSha256:spendBefore,afterSha256:spendAfter}]:[];
    const result={...bridge,ok:child.status===0&&bridge.ok===true,classification:launchError?"engine-not-ready":child.status===0&&bridge.ok===true?null:bridge.classification||"nonretryable",runId:task.runId,exitCode:child.status,launcher:"llm-client-creative-author",infrastructureWrites,stdout:child.stdout||"",stderr:child.stderr||"",taskFile:path.relative(root,taskFile).replaceAll("\\","/"),resultFile:path.relative(root,resultFile).replaceAll("\\","/")};
    fs.writeFileSync(resultFile,`${JSON.stringify(result,null,2)}\n`);
    return result;
  }
  if (isAstraModel(modelName)) return {ok:false,classification:"routing-policy-violation",error:"Astra authority calls must use Agent.Space; the local Codex worker cannot dispatch gpt-6-astra"};
  if (localLuna && task.model?.adapter && task.model.adapter !== "codex-subscription") return {ok:false,classification:"routing-policy-violation",error:"gpt-6-luna uses the Codex subscription; Agent.Space is available only through the quota-gated fallback"};
  if (task.model?.adapter === "opencode-go" && task.webSearch !== "live" && task.requiresFileAccess !== true) {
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
    const result={ok:child.status===0&&bridge.ok===true,classification:launchError?"engine-not-ready":child.status===0&&bridge.ok===true?null:bridge.classification||"nonretryable",runId:task.runId,exitCode:child.status,launcher:"opencode-go-direct",model:bridge.model||null,selectedModels:bridge.selectedModels||[],stdout:child.stdout||"",stderr:child.stderr||"",error:launchError?`OpenCode worker bridge failed: ${child.error.message}`:bridge.error,proposal:bridge.proposal||null,infrastructureWrites:bridge.infrastructureWrites||[],taskFile:path.relative(root,taskFile).replaceAll("\\","/"),resultFile:path.relative(root,resultFile).replaceAll("\\","/")};
    // Sidecar provenance is literal: persist the exact result object returned
    // to the supervisor, not the bridge's intermediate response.
    fs.writeFileSync(resultFile,`${JSON.stringify(result,null,2)}\n`);
    return result;
  }
  const codex=resolveLauncher();
  if (!codex.found) return {ok:false,classification:"credential-blocked",error:codex.error};
  if (!codex.runnable) return {ok:false,classification:"engine-not-ready",error:codex.error};
  const runDir=path.join(task.jobDir,"reasoning-runs");fs.mkdirSync(runDir,{recursive:true});const taskFile=path.join(runDir,`${task.runId}.task.json`),resultFile=path.join(runDir,`${task.runId}.result.json`);fs.writeFileSync(taskFile,`${JSON.stringify(task,null,2)}\n`);
  // Direct Codex subscription is primary. Agent.Space is selected only while its shared quota marker is active.
  const agentSpace=localLuna?agentSpaceFallback(root,env):null;
  if(localLuna&&codexQuotaExhausted(root)&&!agentSpace)return {ok:false,classification:"credential-blocked",error:"Codex subscription quota is exhausted and the Agent.Space fallback is unavailable"};
  const codexDirect=localLuna&&!agentSpace;
  const codexDirectArgs=["-c",'model_provider="openai"',"-c",'service_tier="priority"',"-c",'model_reasoning_effort="high"',"-s","workspace-write","-c",'approval_policy="never"',"-c",`sandbox_workspace_write.network_access=${task.webSearch === "live"}`,"-c","features.apps=false","-c","features.browser_use=false","-c","features.computer_use=false"];
  const agentSpaceArgs=agentSpace?["-c",'model_providers.agent-space.name="Agent.Space"',"-c",'model_providers.agent-space.base_url="https://api.agent.space/v1"',"-c",'model_providers.agent-space.wire_api="responses"',"-c",'model_providers.agent-space.env_key="AGENT_SPACE_API_KEY"',"-c",'model_provider="agent-space"',"-c",'service_tier="priority"',"-c",'model_reasoning_effort="high"',"-s","workspace-write","-c",'approval_policy="never"',"-c",`sandbox_workspace_write.network_access=${task.webSearch === "live"}`]:[];
  // The task is fed on stdin ("-"): a 400 KB task as one argv element hit Windows ENAMETOOLONG (S06, 2026-09-26).
  const argv=agentSpace?[...codex.prefixArgs,...(task.webSearch === "live"?["--search"]:[]),"exec",...agentSpaceArgs,"--model","gpt-6-luna","-"]
    :codexDirect?[...codex.prefixArgs,...(task.webSearch === "live"?["--search"]:[]),"exec",...codexDirectArgs,"--model","gpt-6-luna","-"]
    :[...codex.prefixArgs,...(task.webSearch === "live"?["--search"]:[]),...(localLuna?["-c",'model_provider="openai"']:[]),"exec","--model",task.model.model,"-"];
  const child=spawn(codex.executable,argv,{cwd:root,encoding:"utf8",env:agentSpace?{...env,AGENT_SPACE_API_KEY:agentSpace.key}:env,input:supervisorTaskPrompt(task),maxBuffer:64*1024*1024});
  const launchError=child.status===null&&child.error;const result={ok:child.status===0,classification:launchError?"engine-not-ready":child.status===0?null:"nonretryable",runId:task.runId,exitCode:child.status,launcher:agentSpace?"agent-space/gpt-6-luna":codexDirect?"codex-subscription/gpt-6-luna":codex.launcher,stdout:child.stdout||"",stderr:child.stderr||"",error:launchError?`Codex launcher failed [${child.error.code||"unknown"}]: ${child.error.message}`:child.status!==0?workerErrorLine(child.stderr,child.status):undefined,taskFile:path.relative(root,taskFile).replaceAll("\\","/"),resultFile:path.relative(root,resultFile).replaceAll("\\","/")};if(!result.ok&&!launchError&&agentSpace&&agentSpaceTransient(child.stderr)){result.classification="provider-retryable";result.status="deferred-rate-limit";result.provider="agent-space";result.nextEligibleAt=new Date(Date.now()+2*60*1000).toISOString();result.reason=`Agent.Space transient drop; a fresh session retries: ${result.error}`;}
  if(!result.ok&&!launchError&&!agentSpace&&localLuna&&codexUsageLimited(child.stderr)){const until=recordCodexExhausted(root,child.stderr);result.classification="provider-retryable";result.status="deferred-rate-limit";result.provider="codex";result.nextEligibleAt=new Date(Date.now()+60*1000).toISOString();result.reason=`Codex quota exhausted until ${until}; the retry runs on Agent.Space`;}
  else if(!result.ok&&!launchError&&codexDirect&&agentSpaceTransient(child.stderr)){result.classification="provider-retryable";result.status="deferred-rate-limit";result.provider="codex";result.nextEligibleAt=new Date(Date.now()+2*60*1000).toISOString();result.reason=`Codex transient drop; a fresh session retries: ${result.error}`;}
  fs.writeFileSync(resultFile,`${JSON.stringify(result,null,2)}\n`);return result;
} }; }
function workflowCursorReceipt(cursor) {
  return {
    status: cursor?.status || null,
    jobId: cursor?.jobId || cursor?.snapshot?.job?.jobId || null,
    episode: cursor?.episode || cursor?.snapshot?.job?.episode || null,
    checked: Number(cursor?.checked || 0),
    valid: Number(cursor?.valid || 0),
    adopted: Array.isArray(cursor?.adopted) ? cursor.adopted : [],
    invalidated: Array.isArray(cursor?.invalidated) ? cursor.invalidated : [],
    cascaded: Array.isArray(cursor?.cascaded) ? cursor.cascaded : [],
    changed: cursor?.changed === true || cursor?.migration?.changed === true,
    wouldRepair: cursor?.wouldRepair === true,
  };
}

export function runWithWorkflowPreflight({supervisor, options = {}, prepareWorkflow = prepareWorkflowResumeCursor, sealWorkflow = sealCurrentWorkflowResumeCursor} = {}) {
  const root = supervisor?.root || process.cwd();
  const workflow = prepareWorkflow({root, supervisor, dryRun: options?.dryRun === true});
  if (workflow?.blocked || workflow?.ok === false) {
    return {status: "repair-required", stage: workflow?.snapshot?.boundary?.id || null, reason: workflow?.status || "workflow-resume-cursor-blocked", error: workflow?.reason || null, workflowResumeCursor: workflowCursorReceipt(workflow)};
  }
  if (options?.dryRun === true && workflow?.wouldRepair) {
    return {status: "planned", stage: workflow?.snapshot?.boundary?.id || null, reason: "workflow-resume-cursor-repair-required-before-reuse", workflowResumeCursor: workflowCursorReceipt(workflow)};
  }
  const supervisorResult = supervisor.run(options);
  const sealed = sealWorkflow({root, supervisor, snapshot: workflow?.snapshot});
  if (sealed?.blocked || sealed?.ok === false) {
    return {status: "repair-required", stage: sealed?.snapshot?.boundary?.id || workflow?.snapshot?.boundary?.id || null, reason: sealed?.status || "workflow-resume-cursor-seal-failed", error: sealed?.reason || null, supervisorResult, workflowResumeCursor: workflowCursorReceipt(sealed)};
  }
  return {...supervisorResult, workflowResumeCursor: workflowCursorReceipt(sealed)};
}

export function runAutopilotWithPreflight({supervisor, options = {}} = {}) {
  return runWithWorkflowPreflight({supervisor, options});
}
export function runBoundedCanary({supervisor, stopBefore=null, maxPhases=Number.MAX_SAFE_INTEGER, dryRun=false, runBoundary=runAutopilotWithPreflight}={}) {
  const progressed = [], phasesProgressed = [], limit = Math.max(1, Number(maxPhases) || 1);
  let lastProgressStage = null, last = null;
  const brief = (kind, before, result, extra={}) => {
    const source = before || {}, stage = source.stage || source.boundary || null;
    try { return writeRepairBrief({root:supervisor.root, episode:source.job?.episode, jobId:source.job?.jobId, stage, recovery:source.boundary, workflowStep:null, journal:readStageJournal(supervisor.root), currentFailure:{kind,result,...extra}, counters:source.job?.state?.counters, gateReadiness:source.boundary?.engineGate ? "not-ready" : "ready", expectedNextStage:source.boundary?.next, packageScript:stage?.script, args:[]}); } catch { return null; }
  };
  const boundary = () => typeof supervisor.inspectBoundary === "function" ? supervisor.inspectBoundary() : null;
  const position = (snapshot, stepId = snapshot?.boundary?.id || snapshot?.stage?.id) => {
    const phases = snapshot?.map?.phases || [], phaseIndex = phases.findIndex(phase => phase.id === stepId || phase.steps?.includes(stepId));
    if (phaseIndex >= 0) {
      const phase = phases[phaseIndex], phaseBoundary = phase.id === stepId;
      return {index: phaseIndex, id: phase.id, stepId, stepIndex: phaseBoundary ? 0 : phase.steps.indexOf(stepId), phaseBoundary, phaseAware: true};
    }
    const stages = snapshot?.map?.stages || [];
    return {index: stages.findIndex(stage => stage.id === stepId), id: stepId, stepId, stepIndex: 0, phaseBoundary: false, phaseAware: false};
  };
  const output = (status, before, reason, result=null, extra={}) => ({status, stagesProgressed:progressed, phasesProgressed, lastProgressStage, nextStage:before?.boundary?.id||null, stopBefore, reason, repairBrief:extra.repairBrief||null, ...extra, result});
  for (;;) {
    const before = boundary();
    if (!before) return output("failed", before, "unsupported-supervisor-boundary", null, {repairBrief:brief("unsupported-supervisor-boundary", before, null)});
    if (before.boundary?.engineGate) return output("failed", before, "blocked-engine", null, {repairBrief:brief("blocked-engine", before, null)});
    const beforePosition = position(before), stopPosition = position(before, stopBefore);
    const beforeIndex = beforePosition.index, stopIndex = stopPosition.index;
    const reachedStop = beforePosition.phaseAware && stopPosition.phaseAware && beforeIndex === stopIndex
      ? stopPosition.phaseBoundary || beforePosition.stepIndex >= stopPosition.stepIndex
      : beforeIndex >= 0 && stopIndex >= 0 && beforeIndex >= stopIndex;
    if (stopBefore && beforeIndex >= 0 && stopIndex >= 0 && reachedStop) return output("stopped", before, "stop-before");
    if (phasesProgressed.length >= limit) return output("stopped", before, "max-phases");
    const result = runBoundary({supervisor, options:{dryRun, stopBefore}}); last = result;
    const after = boundary();
    const partialPhaseSteps = Array.isArray(result.phaseSteps) ? result.phaseSteps.map(row => row.stage).filter(Boolean) : [];
    if (["failed","failed-nonretryable","blocked-infrastructure","repair-required"].includes(result.status)) {
      progressed.push(...partialPhaseSteps);
      lastProgressStage = partialPhaseSteps.at(-1) || lastProgressStage;
      return output("failed", after || before, result.reason||result.status, result, {repairBrief:brief(result.status, before, result)});
    }
    if (["deferred-rate-limit","deferred-transmission-authorization","waiting-active-lease","waiting-side-stage","leased"].includes(result.status)) {
      progressed.push(...partialPhaseSteps);
      lastProgressStage = partialPhaseSteps.at(-1) || lastProgressStage;
      return output(result.status, after || before, result.reason||result.status, result);
    }
    if (["complete","completed","idle"].includes(result.status)) return output("complete-to-boundary", after || before, result.status, result);
    const afterPosition = position(after), afterIndex = afterPosition.index,
      advanced = after && after.boundary && (afterPosition.id !== beforePosition.id || afterIndex > beforeIndex || afterPosition.stepId !== beforePosition.stepId);
    if (!advanced) return output("no-progress", after || before, "unchanged-boundary", result, {repairBrief:brief("unchanged-boundary", before, result, {afterBoundary:after?.boundary||null})});
    const completedSteps = Array.isArray(result.phaseSteps) ? result.phaseSteps.map(row => row.stage).filter(Boolean) : [result.stage || before.boundary.id];
    progressed.push(...completedSteps);
    // Startup can complete P1 in one handoff before the current resolver exposes an
    // in-phase identity. Prefer the supervisor's explicit completed phase when present.
    const completedPhase = result.phaseCompleted || result.phaseId;
    if (completedPhase) phasesProgressed.push(completedPhase);
    else if (!beforePosition.phaseAware || afterPosition.id !== beforePosition.id) phasesProgressed.push(beforePosition.id);
    lastProgressStage = completedSteps.at(-1) || before.boundary.id;
  }
}
// DAILY MAINTENANCE (2026-09-23, user-directed automatic daily model/API/routing updates): the
// watch loop launches build/tools/maintenance_daily.mjs once per local day after 04:00 as a
// detached child so production never waits on it; the tool itself defers while a render or
// delivery stage is active and only auto-applies qualified free routing replacements.
let dailyMaintenanceRunning=false;
const localDay=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
export function dailyMaintenanceDue(root,now=new Date()){
  if(now.getHours()<4)return false;
  try{const report=JSON.parse(fs.readFileSync(path.join(root,"build","runtime","maintenance","daily_report.json"),"utf8"));if(report?.checkedAt&&localDay(new Date(report.checkedAt))===localDay(now))return false;}catch{}
  return true;
}
function maybeRunDailyMaintenance(root,now=new Date()){
  if(dailyMaintenanceRunning||!dailyMaintenanceDue(root,now))return;
  dailyMaintenanceRunning=true;
  try{const child=spawn(process.execPath,[path.join(root,"build","tools","maintenance_daily.mjs")],{cwd:root,stdio:"ignore",windowsHide:true,shell:false});child.on("exit",()=>{dailyMaintenanceRunning=false;});child.on("error",()=>{dailyMaintenanceRunning=false;});}
  catch(error){dailyMaintenanceRunning=false;console.error(`daily maintenance launch failed: ${error.message}`);}
}
export function watchDelayFor(result,{nowMs=Date.now()}={}) {
  if(result?.status==="progressed")return 0;
  // Terminal-looking job states are re-checked slowly, not abandoned: a newly adopted engine release, a
  // changed input or a timed maintenance probe reopens them without anyone restarting the watcher.
  if(WATCH_SLOW_STATUSES.includes(result?.status))return 5*60*1000;
  const due=Date.parse(result?.nextEligibleAt||result?.result?.nextEligibleAt||"");
  return Number.isFinite(due)?Math.min(15*60*1000,Math.max(1000,due-nowMs)):15000;
}
// A watch is the unattended production front door.  Parked/idle and provider-blocked
// boundaries are expected to become runnable later (often at nextEligibleAt), so keep the
// watcher resident and let watchDelayFor provide the bounded sleep.  Only terminal or
// ownership-transfer states stop the process.
// Only an ownership transfer ends a watcher. Repair-required / failed-nonretryable / terminal states used to
// exit the process, so every self-healable failure needed a manual restart (2026-09-26); they now poll slowly.
export const WATCH_STOP_STATUSES=["relinquished", "drain-requested"];
export const WATCH_SLOW_STATUSES=["repair-required","blocked-engine-defect-repair-pending","failed-nonretryable","terminal-repair-ineligible","watch-error"];

export function recordWatcherResumeAudit(root, {audit = buildResumeAudit, log = console.log} = {}) {
  let report;
  try {report = audit({root});}
  catch {report = {schemaVersion: 1, status: "audit-error", checkedAt: new Date().toISOString(), stages: [], gates: [], humanStops: 1, exitCode: 1};}
  try {writeJson(path.join(root, "build/runtime/resume_audit.json"), report);}
  catch {report = {...report, status: "audit-record-failed", exitCode: 1};}
  log(formatResumeAudit(report));
  return report;
}

// A validated adoption wakes a sleeping watcher; normal claim/lease and repair gates still
// determine eligibility. The marker itself never authorizes a retry.
export function createAdoptionWakeup({root, wake, watchFile = fs.watchFile, unwatchFile = fs.unwatchFile} = {}) {
  const file = path.join(root, "build/runtime/engine_release_adoption.json");
  let identity = fileHash(file);
  const changed = () => {
    const next = fileHash(file);
    if (!next || next === identity) return;
    identity = next;
    wake();
  };
  watchFile(file, {interval: 250, persistent: false}, changed);
  return () => unwatchFile(file, changed);
}

export function runWatcherPass({supervisor, run = runAutopilotWithPreflight, repair = runAutomaticRepairPass, options = {dryRun: false, relinquishOnEngineNotReady: true}} = {}) {
  // Re-admit an adopted repair before considering another repair lane, including at startup.
  let result = run({supervisor, options});
  if (WATCH_SLOW_STATUSES.includes(result?.status)) {
    const repaired = repair({root: supervisor.root});
    if (repaired.status !== "idle") {
      result = {...run({supervisor, options}), automaticRepair: repaired};
    }
  }
  return result;
}
export async function ensureOmniRouteForVideoRun({root = process.cwd(), ensure = prepareOmniRouteRequest} = {}) {
  return ensure({root, base: "http://localhost:20128/v1"});
}
function readJsonFile(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}
export function nextStageUsesOmniRoute({root = process.cwd(), supervisor} = {}) {
  const snapshot = supervisor?.inspectBoundary?.();
  const stageId = snapshot?.boundary?.id || snapshot?.stage?.id;
  const map = snapshot?.map || readJsonFile(path.join(root, "production", "EXECUTION_MAP.json"));
  const stage = map?.stages?.find(row => row?.id === stageId);
  if (!stage) return false;
  const llmRouting = readJsonFile(path.join(root, "build", "config", "llm_routing.json"));
  const reviewRouting = readJsonFile(path.join(root, "build", "config", "review_gateway_policy.json"));
  const routeIsOmni = route => {
    if (!route || typeof route !== "object") return false;
    const directRoute = [route.provider, route.gateway, route.adapter, route.route].some(value => String(value || "").toLowerCase().includes("omniroute"));
    if (directRoute && reviewRouting?.gateways?.omniroute) return true;
    const taskName = route.creativeAuthorTask || route.llmTask || route.taskRoute;
    const configuredTask = taskName && llmRouting?.tasks?.[taskName];
    if (configuredTask && [configuredTask.provider, configuredTask.adapter, configuredTask.route].some(value => String(value || "").toLowerCase().includes("omniroute"))) return true;
    return false;
  };
  const inspect = value => {
    if (!value || typeof value !== "object") return false;
    if (Array.isArray(value)) return value.some(inspect);
    if (routeIsOmni(value)) return true;
    return Object.values(value).some(inspect);
  };
  if (inspect(stage)) return true;
  return false;
}
export async function runOmniRouteReadyWatcherPass({root = process.cwd(), supervisor, ensure = prepareOmniRouteRequest, run = runWatcherPass} = {}) {
  let warning = null;
  try {
    const health = await ensureOmniRouteForVideoRun({root, ensure});
    if (health?.ok === false) throw new Error(health.reason || "OmniRoute health check failed");
  } catch (error) {
    if (nextStageUsesOmniRoute({root, supervisor})) {
      return {status: "blocked-omniroute-health", nextStage: supervisor?.inspectBoundary?.()?.boundary?.id || null,
        reason: "next stage requires a configured OmniRoute route", error: String(error?.message || error)};
    }
    warning = `OmniRoute health/start check failed; proceeding because the next stage has no configured OmniRoute route: ${String(error?.message || error)}`;
  }
  const result = await run({supervisor});
  return warning ? {...result, warning} : result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const root=process.cwd(),args=process.argv.slice(2),dryRun=args.includes("--dry-run")||args.includes("--plan"),watch=args.includes("--watch"),canary=args.includes("--canary"),value=name=>flagValue(args,name,null);
  if(args.includes("--stop")){
    const waitMs=Number(value("--wait-ms")||15*60*1000);
    if(!Number.isSafeInteger(waitMs)||waitMs<1||waitMs>60*60*1000)throw new Error("--wait-ms must be an integer from 1 to 3600000");
    try{console.log(JSON.stringify(stopAutopilot({root,waitMs})));}
    catch(error){console.error(`autopilot stop refused: ${error.message}`);process.exitCode=1;}
  } else {
  if(!watch&&!args.includes("--once")&&!dryRun&&!canary)throw new Error("usage: npm.cmd run autopilot -- --once|--watch|--canary|--dry-run");
  const sideLaneConfig=readSupervisorSideLaneConfig(root),mapFile=path.join(root,"production","EXECUTION_MAP.json");
  if(fs.existsSync(mapFile))assertSideLaneEvidenceDisjoint(JSON.parse(fs.readFileSync(mapFile,"utf8")),sideLaneConfig.stages);
  const supervisor=new AutopilotSupervisor({root,executor:createAutopilotExecutor({root}),reasoningAdapter:createReasoningAdapter({root})});
  if(canary){ const result=runBoundedCanary({supervisor,stopBefore:value("--stop-before"),maxPhases:value("--max-phases")||Number.MAX_SAFE_INTEGER}); console.log(JSON.stringify(result)); process.exitCode=["failed","no-progress"].includes(result.status)?1:0; }
  else {
  if(watch){registerAutopilotWatcher(root);process.on("exit",()=>removeAutopilotWatcher(root));}
  let drainPollTimer=null,scheduleTimer=null,stopAdoptionWakeup=null;
  const finishIfDrained=()=>{
    const status=acknowledgeAutopilotDrain(root);
    if(!status)return false;
    console.log(JSON.stringify(status));
    if(drainPollTimer)clearInterval(drainPollTimer);
    if(scheduleTimer)clearTimeout(scheduleTimer);
    stopAdoptionWakeup?.();
    removeAutopilotWatcher(root);
    process.exit(0);
  };
  // An unexpected exception in one pass must never kill the unattended watcher; it is logged and retried slowly.
  let initialResult;
  if(watch){drainPollTimer=setInterval(finishIfDrained,250);if(finishIfDrained())process.exit(0);try{let omniWarning=null;try{await ensureOmniRouteForVideoRun({root});}catch(error){omniWarning=`OmniRoute health/start check failed during watcher startup; per-pass route scope will decide whether to hold: ${String(error?.message||error)}`;}const sweep=runStaleStateSweep({root,deep:true,phase:"autopilot-watcher-start"});if(!sweep.ok)throw new Error("stale-state sweep could not complete safely");initialResult={staleStateSweep:sweep,...(omniWarning?{warning:omniWarning}:{})};console.log(JSON.stringify(initialResult));initialResult=null;}catch(error){console.error(error?.stack||error?.message||String(error));initialResult={status:"watch-error",error:`startup stale-state sweep failed: ${String(error?.message||error)}`};}}
  if(watch)recordWatcherResumeAudit(root);
  if(!initialResult) do { try{initialResult=watch&&!dryRun?await runOmniRouteReadyWatcherPass({root,supervisor}):runAutopilotWithPreflight({supervisor,options:{dryRun,relinquishOnEngineNotReady:watch}});}catch(error){if(!watch)throw error;console.error(error?.stack||error?.message||String(error));initialResult={status:"watch-error",error:String(error?.message||error)};} console.log(JSON.stringify(initialResult)); if(watch&&finishIfDrained())process.exit(0); if(!watch||WATCH_STOP_STATUSES.includes(initialResult.status))break; } while(false);
  if(watch&&!WATCH_STOP_STATUSES.includes(initialResult?.status)) {
    const schedule=(delay=15000)=>{
      if(scheduleTimer)clearTimeout(scheduleTimer);
      scheduleTimer=setTimeout(async()=>{
        let result;
        try {maybeRunDailyMaintenance(root);result=await runOmniRouteReadyWatcherPass({root,supervisor});console.log(JSON.stringify(result));}
        catch(error){console.error(error?.stack||error?.message||String(error));result={status:"watch-error",error:String(error?.message||error)};}
        if(finishIfDrained())return;
        if(WATCH_STOP_STATUSES.includes(result?.status)){stopAdoptionWakeup?.();return;}
        initialResult=result;schedule(watchDelayFor(result));
      },delay);
    };
    stopAdoptionWakeup=createAdoptionWakeup({root,wake:()=>{supervisor._engineTreeHash=undefined;recordWatcherResumeAudit(root);schedule(0);}});
    process.on("exit",()=>stopAdoptionWakeup?.());
    schedule(watchDelayFor(initialResult));
  }
  }
  }
}
