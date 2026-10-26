#!/usr/bin/env node
import {assertSideLaneEvidenceDisjoint, readSupervisorSideLaneConfig} from "./lib/supervisor_side_lane.mjs";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {flagValue, writeJson} from "./lib/files.mjs";
import { AutopilotSupervisor, createNpmPackageLauncher, packageFailure, resolveCodexLauncher } from "./lib/autopilot_supervisor.mjs";
import { inspectGateIntegrity } from "./lib/gate_integrity.mjs";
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
import {acknowledgeAutopilotDrain, registerAutopilotWatcher, removeAutopilotWatcher, resumeAfterStagePause, stopAutopilot} from "./lib/autopilot_drain.mjs";
import {buildResumeAudit, formatResumeAudit} from "./resume_audit.mjs";
import {prepareOmniRouteRequest} from "./lib/omniroute_lifecycle.mjs";
import {appendReleaseTimingEvents,appendStageTimingEvents} from "./lib/stage_timing.mjs";
import {reviewWatcherRestart} from "./lib/ship_wallclock_review.mjs";
import {isPipelineMap,pipelineAuthoredIntake,pipelineStartup,resolvePipelineBoundary} from "./lib/p_pipeline_supervisor.mjs";
import {loadExecutionMap} from "./execution_map.mjs";
import {redactPersistedSecrets,redactSecretText} from "./lib/secret_redaction.mjs";
import {bindPAudioRevision} from "./lib/p_input_revision.mjs";
import {runEnginePulseTick} from "./lib/engine_pulse.mjs";
const fileHash=file=>fs.existsSync(file)?crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"):null;
export function startupFingerprint({root,jobDir,job,policy,gate,doctorIdentity=channelDoctorIdentity}) {
  const episode=job.episode;
  if(job.pipelineId==="p00-p13-v1"){
    const descriptor={jobId:job.jobId,episodeId:episode,revision:job.revision||0,pipelineId:job.pipelineId,inputs:job.inputs||{},retainedBoundaryPath:job.retainedBoundaryPath||null};
    const evidence={route:"p00-bind-qualify",descriptorHash:crypto.createHash("sha256").update(JSON.stringify(descriptor)).digest("hex"),inputBinding:fileHash(path.join(root,"build","intake","current_input_binding.json")),executionMap:fileHash(path.join(root,"production","EXECUTION_MAP.json")),gateManifest:fileHash(path.join(root,"build","gate_manifest.json")),gateOk:gate?.ok===true};
    return {fingerprint:crypto.createHash("sha256").update(JSON.stringify(evidence)).digest("hex"),evidence};
  }
  let doctorFingerprint="unavailable";
  try { doctorFingerprint=doctorIdentity({root,jobDir,job})?.fingerprint||doctorFingerprint; } catch (error) { doctorFingerprint=`error:${String(error?.message||error)}`; }
  const evidence={route:"prepare:episode",episode,jobId:job.jobId,productionMode:policy.productionMode,revision:job.revision||0,sourceAudio:fileHash(path.join(jobDir,job.inputs.audio)),sourceScript:fileHash(path.join(jobDir,job.inputs.script)),sourceSot:job.inputs.sot?fileHash(path.join(jobDir,job.inputs.sot)):null,sourceStructure:job.inputs.structure?fileHash(path.join(jobDir,job.inputs.structure)):null,sourceTranscript:job.inputs.transcript?fileHash(path.join(jobDir,job.inputs.transcript)):null,channelDoctorFingerprint:doctorFingerprint,destinationAudio:fileHash(path.join(root,"assets","TH_Converted.mp3")),destinationScript:fileHash(path.join(root,"scripts",episode,"script.md")),destinationNarration:fileHash(path.join(root,"scripts",episode,"narration.txt")),destinationSot:fileHash(path.join(root,"scripts",episode,"sot.json")),destinationStructure:fileHash(path.join(root,"scripts",episode,"structure.json")),intake:fileHash(path.join(root,"build","intake",`${episode}.json`)),binding:fileHash(path.join(root,"build","intake","current_input_binding.json")),bindingOwner:currentBindingOwnerEvidence(root),reservation:fileHash(path.join(root,"production","reservations",episode,"reservation.json")),gateManifest:fileHash(path.join(root,"build","gate_manifest.json")),gateOk:gate?.ok===true};
  return {fingerprint:crypto.createHash("sha256").update(JSON.stringify(evidence)).digest("hex"),evidence};
}
export function createAutopilotExecutor({root=process.cwd(),env={...process.env,PRODUCTION_AGENT:"codex-supervisor"},spawn=spawnSync,npmExecPath=process.env.npm_execpath,inspectGate=inspectGateIntegrity,readJournal=readStageJournal,doctorIdentity=channelDoctorIdentity,arbitrateEpisode=resolveEpisodeAuthority}={}) {
const npmLauncher=createNpmPackageLauncher({root,env,spawn,npmExecPath});
const runPackage=(script,argv,step,extraEnv={})=>{
 const result=npmLauncher.run({packageScript:script,argv,env:{...extraEnv}}),
   failure=packageFailure(result,script,step,{root,invocationId:null});
 return failure?{ok:false,...failure,...(failure.quotaBlocked?{blocker:probeHostCapabilities().blocker}:{}),result}:{ok:true,result};
};
  return {
   pipelineIntake: ({job}) => pipelineAuthoredIntake({root,job,launcher:npmLauncher}),
   startupFingerprint: ({jobDir,job,policy}) => startupFingerprint({root,jobDir,job,policy,gate:inspectGate(root),doctorIdentity}),
   reviseIntake: ({jobDir,job,revision}) => {
     if(job?.pipelineId==="p00-p13-v1"){try{return bindPAudioRevision({root,jobDir,job,revision});}catch(error){return {ok:false,classification:"episode-repairable",error:`P input revision binding refused: ${error.message}`};}}
     const inputs=job.state?.pendingRevision?.inputs;if(!inputs)return {ok:false,error:"supervisor revision checkpoint has no published inputs"};
     const revisionRoot=path.join(jobDir,"revisions",`r${revision}`),source=relative=>relative?path.join(revisionRoot,relative):null,sourceRelative=relative=>relative?path.relative(jobDir,source(relative)).replaceAll("\\","/"):null;
     const args=[job.episode,"--audio",source(inputs.audio),"--script",source(inputs.script),"--transcript",source(inputs.transcript),"--supervisor-job-id",job.jobId,"--supervisor-source-audio",sourceRelative(inputs.audio),"--supervisor-source-script",sourceRelative(inputs.script),"--supervisor-source-transcript",sourceRelative(inputs.transcript),"--supervisor-revision","--supervisor-revision-number",String(revision),"--replace","--engine-identity",fileHash(path.join(root,"build","gate_manifest.json"))||"unavailable"];
     if(inputs.sot)args.push("--sot",source(inputs.sot),"--supervisor-source-sot",sourceRelative(inputs.sot));
     if(inputs.structure)args.push("--structure",source(inputs.structure),"--supervisor-source-structure",sourceRelative(inputs.structure));
     return runPackage("prepare:episode",args,{kind:"deterministic-validator"});
   },
   startup: ({jobDir,job,policy}) => {
     let activeMap;
     try { activeMap=JSON.parse(fs.readFileSync(path.join(root,"production/EXECUTION_MAP.json"),"utf8")); }
     catch(error) { return {ok:false,classification:"engine-not-ready",error:`production execution map is unavailable: ${error.message}`}; }
     if(isPipelineMap(activeMap)) {
       if(job?.pipelineId!=="p00-p13-v1")return {ok:false,classification:"engine-not-ready",error:"legacy jobs require explicit P pipeline migration"};
       return pipelineStartup({root,job,launcher:npmLauncher});
     }
     return {ok:false,classification:"engine-not-ready",error:"legacy jobs require explicit P pipeline migration"};
  },
  resolve: ({episode,map}) => {
   const pipeline=resolvePipelineBoundary({root,episode,map});
   if(pipeline.pipeline) return pipeline.boundary;
   return null;
  },
  runRecoveryStep: ({episode,map}) => {
    if(isPipelineMap(map)) return {ok:false,progressed:false,outcome:"p-stage-owned-by-supervisor-boundary",classification:"engine-not-ready",error:"P recovery must run through the leased P-stage supervisor boundary"};
    return {ok:false,progressed:false,outcome:"migration-required",classification:"engine-not-ready",error:"legacy S recovery is not selectable in production"};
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
    fs.writeFileSync(taskFile,`${JSON.stringify(redactPersistedSecrets(task,{root,env}),null,2)}\n`);
    const child=spawn(process.execPath,[path.join(root,"build/tools/creative_author_bridge.mjs"),"--task",taskFile,"--output",resultFile],{cwd:root,encoding:"utf8",env,windowsHide:true,shell:false});
    const launchError=child.status===null&&child.error;let bridge={};try{bridge=JSON.parse(fs.readFileSync(resultFile,"utf8"));}catch{}
    if(!Object.keys(bridge).length){bridge={ok:false,classification:launchError?"engine-not-ready":"nonretryable",error:launchError?`Creative-author bridge failed [${child.error.code||"unknown"}]: ${child.error.message}`:`Creative-author bridge exited ${child.status} without a result sidecar`};fs.writeFileSync(resultFile,`${JSON.stringify(redactPersistedSecrets(bridge,{root,env}),null,2)}\n`);}
    const spendAfter=fileHash(spendPath),infrastructureWrites=spendAfter!==spendBefore?[{path:"build/analytics/llm_spend.jsonl",beforeSha256:spendBefore,afterSha256:spendAfter}]:[];
    const result={...bridge,ok:child.status===0&&bridge.ok===true,classification:launchError?"engine-not-ready":child.status===0&&bridge.ok===true?null:bridge.classification||"nonretryable",runId:task.runId,exitCode:child.status,launcher:"llm-client-creative-author",infrastructureWrites,stdout:child.stdout||"",stderr:child.stderr||"",taskFile:path.relative(root,taskFile).replaceAll("\\","/"),resultFile:path.relative(root,resultFile).replaceAll("\\","/")};
    const redacted=redactPersistedSecrets(result,{root,env});
    fs.writeFileSync(resultFile,`${JSON.stringify(redacted,null,2)}\n`);
    return redacted;
  }
  if (isAstraModel(modelName)) return {ok:false,classification:"routing-policy-violation",error:"Astra authority calls must use Agent.Space; the local Codex worker cannot dispatch gpt-6-astra"};
  if (localLuna && task.model?.adapter && task.model.adapter !== "codex-subscription") return {ok:false,classification:"routing-policy-violation",error:"gpt-6-luna uses the Codex subscription; Agent.Space is available only through the quota-gated fallback"};
  if (task.model?.adapter === "opencode-go") return {ok:false,classification:"routing-policy-violation",error:"OpenCode catalog models are restricted to isolated engineering diagnostics and cannot produce episode artifacts"};
  // W309 v2 section 1: no unresolved or unsupported production worker fallback.
  if (!localLuna) return {ok:false,classification:"routing-policy-violation",error:"production workers must use the configured gpt-6-luna route"};
  const codex=resolveLauncher();
  if (!codex.found) return {ok:false,classification:"credential-blocked",error:codex.error};
  if (!codex.runnable) return {ok:false,classification:"engine-not-ready",error:codex.error};
  const runDir=path.join(task.jobDir,"reasoning-runs");fs.mkdirSync(runDir,{recursive:true});const taskFile=path.join(runDir,`${task.runId}.task.json`),resultFile=path.join(runDir,`${task.runId}.result.json`);fs.writeFileSync(taskFile,`${JSON.stringify(redactPersistedSecrets(task,{root,env}),null,2)}\n`);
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
  const child=spawn(codex.executable,argv,{cwd:root,encoding:"utf8",env:agentSpace?{...env,AGENT_SPACE_API_KEY:agentSpace.key}:env,input:supervisorTaskPrompt(task),maxBuffer:64*1024*1024,shell:false});
  const launchError=child.status===null&&child.error;const result={ok:child.status===0,classification:launchError?"engine-not-ready":child.status===0?null:"nonretryable",runId:task.runId,exitCode:child.status,launcher:agentSpace?"agent-space/gpt-6-luna":codexDirect?"codex-subscription/gpt-6-luna":codex.launcher,stdout:child.stdout||"",stderr:child.stderr||"",error:launchError?`Codex launcher failed [${child.error.code||"unknown"}]: ${child.error.message}`:child.status!==0?workerErrorLine(child.stderr,child.status):undefined,taskFile:path.relative(root,taskFile).replaceAll("\\","/"),resultFile:path.relative(root,resultFile).replaceAll("\\","/")};if(!result.ok&&!launchError&&agentSpace&&agentSpaceTransient(child.stderr)){result.classification="provider-retryable";result.status="deferred-rate-limit";result.provider="agent-space";result.nextEligibleAt=new Date(Date.now()+2*60*1000).toISOString();result.reason=`Agent.Space transient drop; a fresh session retries: ${result.error}`;}
  if(!result.ok&&!launchError&&!agentSpace&&localLuna&&codexUsageLimited(child.stderr)){const until=recordCodexExhausted(root,child.stderr);result.classification="provider-retryable";result.status="deferred-rate-limit";result.provider="codex";result.nextEligibleAt=new Date(Date.now()+60*1000).toISOString();result.reason=`Codex quota exhausted until ${until}; the retry runs on Agent.Space`;}
  else if(!result.ok&&!launchError&&codexDirect&&agentSpaceTransient(child.stderr)){result.classification="provider-retryable";result.status="deferred-rate-limit";result.provider="codex";result.nextEligibleAt=new Date(Date.now()+2*60*1000).toISOString();result.reason=`Codex transient drop; a fresh session retries: ${result.error}`;}
  const redacted=redactPersistedSecrets(result,{root,env});
  fs.writeFileSync(resultFile,`${JSON.stringify(redacted,null,2)}\n`);return redacted;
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

export function runWithWorkflowPreflight({supervisor, options = {}, prepareWorkflow = prepareWorkflowResumeCursor, sealWorkflow = sealCurrentWorkflowResumeCursor, readMap = loadExecutionMap} = {}) {
  const root = supervisor?.root || process.cwd();
  // P00-P13 recovery is receipt-owned. A generic legacy cursor must never repair,
  // seal, or redirect a P job before the persistent supervisor selects its boundary.
  let activeMap;
  try { activeMap = readMap(root); }
  catch (error) { return {status: "engine-not-ready", reason: `production execution map is malformed: ${String(error?.message || error)}`}; }
  if (isPipelineMap(activeMap)) return supervisor.run(options);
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
// watch loop launches build/tools/maintenance_daily.mjs as a detached child so production never
// waits on it; the tool itself defers while a render or delivery stage is active and only
// auto-applies qualified free routing replacements.
// W744 (user 2026-10-25: "the updates shouldn't happen at a certain time they should be triggered by us trying to run
// an episode ... my laptop may be off at that time"): running an episode is the trigger, not a clock. Due = no report
// in the last 20 h, at any hour; offline (the tool writes offline_deferred.json) retries 15 min later. The channel and
// its engine each run their own pass, so engine-owned skills and director orders update from the episode run too.
const MAINTENANCE_DUE_MS=20*60*60*1000,MAINTENANCE_OFFLINE_RETRY_MS=15*60*1000;
const dailyMaintenanceRunning=new Set();
const maintenanceStamp=(root,name)=>{try{return Date.parse(JSON.parse(fs.readFileSync(path.join(root,"build","runtime","maintenance",name),"utf8"))?.checkedAt||"");}catch{return NaN;}};
export function dailyMaintenanceDue(root,now=new Date()){
  const at=now.getTime(),report=maintenanceStamp(root,"daily_report.json"),offline=maintenanceStamp(root,"offline_deferred.json");
  if(Number.isFinite(report)&&at-report<MAINTENANCE_DUE_MS)return false;
  if(Number.isFinite(offline)&&offline>(Number.isFinite(report)?report:-Infinity)&&at-offline<MAINTENANCE_OFFLINE_RETRY_MS)return false;
  return true;
}
export function maintenanceRoots(root){
  const engine=resolveEngineRoot(root);
  return [...new Set([path.resolve(root),engine].filter(dir=>fs.existsSync(path.join(dir,"build","tools","maintenance_daily.mjs"))))];
}
function maybeRunDailyMaintenance(root,now=new Date()){
  for(const dir of maintenanceRoots(root)){
    if(dailyMaintenanceRunning.has(dir)||!dailyMaintenanceDue(dir,now))continue;
    dailyMaintenanceRunning.add(dir);
    const done=()=>dailyMaintenanceRunning.delete(dir);
    try{const child=spawn(process.execPath,[path.join(dir,"build","tools","maintenance_daily.mjs")],{cwd:dir,stdio:"ignore",windowsHide:true,shell:false});child.on("exit",done);child.on("error",done);}
    catch(error){done();console.error(`daily maintenance launch failed (${dir}): ${error.message}`);}
  }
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
export const WATCH_STOP_STATUSES=["relinquished", "drain-requested", "paused-p-stage"];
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

// W765 collection: stages run under spawnSync, so the watch loop is blocked for a whole stage; the pulse ticks in its own sidecar
// process (one per channel, exits with this watcher) and the per-pass tick below stays as the between-stage check.
export function startEnginePulseSidecar(root, {spawnChild = spawn} = {}) {
  const unavailable = error => console.warn(`ENGINE_PULSE sidecar unavailable: ${redactSecretText(String(error?.message || error), {root})}`);
  try {
    const child = spawnChild(process.execPath, [path.join(root, "build", "tools", "engine_pulse_sidecar.mjs"), "--root", root, "--parent-pid", String(process.pid)], {cwd: root, stdio: "ignore", windowsHide: true, shell: false});
    child?.on?.("error", unavailable);
    child?.unref?.();
    return child;
  } catch (error) { unavailable(error); return null; }
}

function recordEnginePulseTick(root) {
  try {
    const result = runEnginePulseTick({root});
    if (result.transitions.length) console.log(`ENGINE_PULSE transitions=${result.transitions.length} tick=${result.snapshot.tickDurationMs}ms`);
    return result;
  } catch (error) {
    console.warn(`ENGINE_PULSE unavailable: ${redactSecretText(String(error?.message || error), {root})}`);
    return null;
  }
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
function anyOmniRouteConfigured(root){
  const map=readJsonFile(path.join(root,"production","EXECUTION_MAP.json")),routing=readJsonFile(path.join(root,"build","config","llm_routing.json"));
  return !map||!routing||JSON.stringify(map).toLowerCase().includes("omniroute")||JSON.stringify(routing).toLowerCase().includes("omniroute");
}
export function nextStageUsesOmniRoute({root = process.cwd(), supervisor, snapshot = null} = {}) {
  if(!anyOmniRouteConfigured(root))return false;
  snapshot ||= supervisor?.inspectBoundary?.();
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
export async function runOmniRouteReadyWatcherPass({root = process.cwd(), supervisor, ensure = prepareOmniRouteRequest, run = runWatcherPass, onPhase = null} = {}) {
  const routeStart=Date.now(),configured=anyOmniRouteConfigured(root);
  if(!configured){onPhase?.("omniroute-route-scope",routeStart,Date.now());onPhase?.("omniroute-health",Date.now(),Date.now(),"skipped");return run({supervisor});}
  const startedAt=Date.now(),snapshot=supervisor?.inspectBoundary?.(),stage=snapshot?.boundary?.id,episode=snapshot?.job?.episode;
  const phaseEvents=[],passId=crypto.randomUUID();
  const record=(phase,start)=>{if(!/^EP\d{3}$/.test(String(episode||""))||!/^P(?:0\d|1[0-3])$/.test(String(stage||"")))return;const end=Date.now();phaseEvents.push({schemaVersion:1,event:"supervisor-pass",eventId:`${passId}:${phase}`,episode,stage,status:"observed",phase,startedAt:new Date(start).toISOString(),endedAt:new Date(end).toISOString(),durationMs:end-start,recordedAt:new Date().toISOString()});};
  const flush=()=>{if(!phaseEvents.length)return;try{appendStageTimingEvents(root,phaseEvents);}catch(error){console.warn(`OmniRoute pass timing unavailable: ${redactSecretText(String(error?.code||error?.message||error),{root})}`);}};
  const usesOmni=nextStageUsesOmniRoute({root,supervisor,snapshot});record("omniroute-route-scope",startedAt);onPhase?.("omniroute-route-scope",routeStart,Date.now());
  if (!usesOmni){onPhase?.("omniroute-health",Date.now(),Date.now(),"skipped");flush();return run({supervisor});}
  const healthStarted=Date.now();
  try {
    const health = await ensureOmniRouteForVideoRun({root, ensure});
    if (health?.ok === false) throw new Error(health.reason || "OmniRoute health check failed");
  } catch (error) {
    record("omniroute-health",healthStarted);onPhase?.("omniroute-health",healthStarted,Date.now());flush();
    return {status: "blocked-omniroute-health", nextStage: supervisor?.inspectBoundary?.()?.boundary?.id || null,
      reason: "next stage requires a configured OmniRoute route", error: String(error?.message || error)};
  }
  record("omniroute-health",healthStarted);onPhase?.("omniroute-health",healthStarted,Date.now());flush();
  return run({supervisor});
}
export function recordWatcherStartupTiming({root,supervisor,startedMs,phases}){
  const snapshot=supervisor?.inspectBoundary?.();
  const episode=snapshot?.job?.episode||readJsonFile(path.join(root,"build/episode_cursor.json"))?.episode;
  if(!/^EP\d{3}$/.test(String(episode||"")))return [];
  const stage=snapshot?.boundary?.id||"P00",end=Date.now(),id=crypto.randomUUID();
  const file=path.join(root,"build/runtime/stage_timing",`${episode}.jsonl`);
  let existing=[];
  try{existing=fs.existsSync(file)?fs.readFileSync(file,"utf8").split(/\r?\n/).filter(Boolean).flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}}):[];}catch{}
  for(const phase of ["engine-rebind","readiness"]){const name=phase==="engine-rebind"?"engine-rebind-decision":"readiness";const row=existing.findLast(row=>row.event==="supervisor-pass"&&row.phase===phase&&Date.parse(row.startedAt)>=startedMs);phases.push(row?{phase:name,startedMs:Date.parse(row.startedAt),endedMs:Date.parse(row.endedAt)}:{phase:name,startedMs:end,endedMs:end,status:"not-reached"});}
  phases.push({phase:"ready",startedMs,endedMs:end});
  const events=phases.map(row=>({schemaVersion:1,event:"watcher-startup",eventId:`${id}:${row.phase}`,episode,stage,status:row.status||"observed",phase:row.phase,startedAt:new Date(row.startedMs).toISOString(),endedAt:new Date(row.endedMs).toISOString(),durationMs:Math.max(0,row.endedMs-row.startedMs),recordedAt:new Date().toISOString()}));
  const written=appendStageTimingEvents(root,events);
  appendReleaseTimingEvents(root,[{...events.find(row=>row.phase==="ready"),episode:null}],{episode:null});
  const trend=reviewWatcherRestart({root,episode,startedMs,endedMs:end});
  console.log(`SHIP_RESTART_TREND ${trend.verdict} ${trend.durationMs}ms baseline=${trend.baselineMs??"none"}ms`);
  return written;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const root=process.cwd(),args=process.argv.slice(2),dryRun=args.includes("--dry-run")||args.includes("--plan"),watch=args.includes("--watch"),canary=args.includes("--canary"),value=name=>flagValue(args,name,null);
  if(args.includes("--stop")||args.includes("--pause")){
    if(args.includes("--stop")&&args.includes("--pause"))throw new Error("--stop and --pause cannot be combined");
    const pause=args.includes("--pause");
    const waitMs=Number(value("--wait-ms")||15*60*1000);
    if(!Number.isSafeInteger(waitMs)||waitMs<1||waitMs>60*60*1000)throw new Error("--wait-ms must be an integer from 1 to 3600000");
    try{console.log(JSON.stringify(stopAutopilot({root,waitMs,pause,reason:value("--reason")||"operator-requested pause"})));}
    catch(error){console.error(`autopilot ${pause?"pause":"stop"} refused: ${error.message}`);process.exitCode=1;}
  } else {
  if(!watch&&!args.includes("--once")&&!dryRun&&!canary)throw new Error("usage: npm.cmd run autopilot -- --once|--watch|--canary|--dry-run");
  const sideLaneConfig=readSupervisorSideLaneConfig(root),activeMap=loadExecutionMap(root);
  if(!isPipelineMap(activeMap))throw new Error("legacy execution maps require explicit P pipeline migration");
  // The side lane is S-map machinery; it is checked only when enabled (disabled on the P00-P13 map).
  if(sideLaneConfig.enabled===true)assertSideLaneEvidenceDisjoint(activeMap,sideLaneConfig.stages);
  const supervisor=new AutopilotSupervisor({root,executor:createAutopilotExecutor({root}),reasoningAdapter:createReasoningAdapter({root})});
  if(canary){ const result=runBoundedCanary({supervisor,stopBefore:value("--stop-before"),maxPhases:value("--max-phases")||Number.MAX_SAFE_INTEGER}); console.log(JSON.stringify(result)); process.exitCode=["failed","no-progress"].includes(result.status)?1:0; }
  else {
  if(watch){registerAutopilotWatcher(root);process.on("exit",()=>removeAutopilotWatcher(root));}
  if(watch&&!dryRun)startEnginePulseSidecar(root);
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
  let initialResult;const startupStarted=Math.round(performance.timeOrigin),startupPhases=[];
  const markStartup=(phase,startedMs,endedMs=Date.now(),status="observed")=>startupPhases.push({phase,startedMs,endedMs,status});
  if(watch)markStartup("bootstrap",startupStarted);
  if(watch){drainPollTimer=setInterval(finishIfDrained,250);if(finishIfDrained())process.exit(0);const phaseStart=Date.now();try{const quick=runStaleStateSweep({root,deep:false,pruneOwnedStores:true,phase:"autopilot-watcher-start-quick"});if(!quick.ok)throw new Error("stale-state quick sweep could not complete safely");const sweep=runStaleStateSweep({root,deep:true,pruneOwnedStores:true,timingPhase:"autopilot-watcher-start",phase:"autopilot-watcher-start"});if(!sweep.ok)throw new Error("stale-state sweep could not complete safely");initialResult={staleStateSweep:sweep};console.log(JSON.stringify(initialResult));initialResult=null;}catch(error){console.error(error?.stack||error?.message||String(error));initialResult={status:"watch-error",error:`startup stale-state sweep failed: ${String(error?.message||error)}`};}finally{markStartup("stale-state-sweep",phaseStart);}}
  if(watch){const phaseStart=Date.now();try{recordWatcherResumeAudit(root);}finally{markStartup("resume-audit",phaseStart);}}
  if(!initialResult) do { try{const phaseStart=Date.now();initialResult=watch&&!dryRun?await runOmniRouteReadyWatcherPass({root,supervisor,onPhase:markStartup}):runAutopilotWithPreflight({supervisor,options:{dryRun,relinquishOnEngineNotReady:watch}});if(watch)markStartup("first-supervisor-pass",phaseStart);}catch(error){if(!watch)throw error;console.error(error?.stack||error?.message||String(error));initialResult={status:"watch-error",error:String(error?.message||error)};} if(watch)recordEnginePulseTick(root); console.log(JSON.stringify(initialResult)); if(watch&&finishIfDrained())process.exit(0); if(!watch||WATCH_STOP_STATUSES.includes(initialResult.status))break; } while(false);
  if(watch)try{recordWatcherStartupTiming({root,supervisor,startedMs:startupStarted,phases:startupPhases});}catch(error){console.warn(`watcher startup timing unavailable: ${redactSecretText(String(error?.message||error),{root})}`);}  if(watch&&initialResult?.status==="paused-p-stage"&&resumeAfterStagePause(root))initialResult={status:"ship-adoption-pause-released"};
  if(watch&&!WATCH_STOP_STATUSES.includes(initialResult?.status)) {
    const schedule=(delay=15000)=>{
      if(scheduleTimer)clearTimeout(scheduleTimer);
      scheduleTimer=setTimeout(async()=>{
        let result;
        try {maybeRunDailyMaintenance(root);result=await runOmniRouteReadyWatcherPass({root,supervisor});}
        catch(error){console.error(error?.stack||error?.message||String(error));result={status:"watch-error",error:String(error?.message||error)};}
        recordEnginePulseTick(root);console.log(JSON.stringify(result));
        if(finishIfDrained())return;
        // W720: a ship pause only brings the stage to a boundary for its adoption; release it and continue (pending adoption runs first).
        if(result?.status==="paused-p-stage"&&resumeAfterStagePause(root)){initialResult=result;schedule(0);return;}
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
