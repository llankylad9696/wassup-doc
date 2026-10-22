#!/usr/bin/env node
import {poolSliceJournalStageName} from "./lib/pool_slice_stream.mjs";
import {spawn, spawnSync} from "node:child_process";
import {assertNoExternalPublication} from "./lib/external_action_guard.mjs";
import {redactPersistedSecrets,redactSecretText} from "./lib/secret_redaction.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {jobDirectoryForEpisode} from "./lib/job_store.mjs";
import {beginStage,episodeFrom,readStageJournal,REVIEW_YIELD_EXIT_CODE,TERMINAL_RESET_STAGE} from "./lib/stage_journal.mjs";
import {resolveEpisodeAuthority} from "./lib/episode_arbitration.mjs";
import {applyEngineGateDecision,engineStageForRunner,evaluateEngineGate,readEngineGateMode} from "./lib/engine_gate.mjs";
import {stageIdForRunner} from "./lib/stage_timing.mjs";
import {consumeThenEvict,ensureStageDiskBudget,loadDiskBudgetConfig,recordDiskBudgetLedger} from "./lib/disk_budget.mjs";
import {readJson} from "./lib/files.mjs";
import {readW194DryrunContext} from "./lib/w194_dryrun_guard.mjs";
import {heartbeatSupervisorSideLaneLeaseFromEnv} from "./lib/supervisor_side_lane_lease.mjs";
import {loadExecutionMap} from "./execution_map.mjs";
import {validatePxx} from "./lib/p_stage_gates.mjs";
import {validatePStageReceipt,validatePStageResult} from "./lib/p_stage_runtime.mjs";
import {createStageResourceSampler,profileDirectory,writeStageWallclockReview} from "./lib/stage_wallclock_review.mjs"
import {startStageCheckin,STALL_STOP_CHECKINS,STAGE_CHECKIN_INTERVAL_MS} from "./lib/stage_checkin.mjs";
import {pendingBridgeRequests} from "./lib/claude_session_bridge.mjs";
import {interactiveUserApprovalStdio} from "./lib/gate_integrity.mjs";

const args=process.argv.slice(2),separator=args.indexOf("--");
if (separator < 1) throw new Error("Usage: stage_runner.mjs <stage> [--next text] [--evidence path] -- <command> [args...]");
const meta=args.slice(0,separator),childArgv=args.slice(separator+1),stage=meta[0];
const values=flag=>meta.flatMap((value,index)=>value===flag ? [meta[index+1]] : []).filter(Boolean);
const next=values("--next").at(-1) || "Read build/STAGE_STATUS.md and continue the next incomplete pipeline stage.";
const explicitEpisode=childArgv.find(value=>/^EP\d{3}$/i.test(value));
const environmentEpisode=process.env.EPISODE_ID||"";
// production-mode may declare a fresh episode that has no job yet (authoring precedes intake); every other stage keeps the
// job/reservation/cursor authority rule.
const resolveRunnerEpisode=()=>{
  try { return episodeFrom(process.cwd(),explicitEpisode||"",environmentEpisode); }
  catch (error) {
    if (stage!=="production-mode"||!explicitEpisode) throw error;
    return resolveEpisodeAuthority(process.cwd(),{explicit:explicitEpisode,source:"new-authoring"}).episode;
  }
};
if (!childArgv.length) throw new Error("No child command supplied");
assertNoExternalPublication(childArgv[0],childArgv.slice(1));

function tokenize(command){
  const out=[];let current="",quoted=false;
  for(let i=0;i<command.length;i++){
    const char=command[i];
    if(char==='"'){quoted=!quoted;continue;}
    if(/\s/.test(char)&&!quoted){if(current){out.push(current);current="";}continue;}
    current+=char;
  }
  if(quoted)throw new Error("package script contains an unterminated quote");
  if(current)out.push(current);
  return out;
}
function same(left,right){return left.length===right.length&&left.every((value,index)=>value===right[index]);}
function startsWith(actual,prefix){return actual.length>=prefix.length&&prefix.every((value,index)=>actual[index]===value);}
function approvedInvocation(){
  const lifecycle=String(process.env.npm_lifecycle_event||"");
  const packageFile=path.join(process.cwd(),"package.json");
  let scripts={};try{scripts=readJson(packageFile).scripts||{};}catch(error){throw new Error(`cannot read HARDCODED package scripts: ${error.message}`);}
  const command=String(scripts[lifecycle]||"");
  const tokens=tokenize(command),runnerIndex=tokens.findIndex(value=>value.replaceAll("\\","/")==="build/tools/stage_runner.mjs");
  if(!lifecycle||runnerIndex<0)throw new Error("stage_runner is npm-script-only; direct invocation and forged arbitrary stages are refused");
  const expected=tokens.slice(runnerIndex+1),split=expected.indexOf("--");
  if(split<1)throw new Error(`approved package route ${lifecycle} has no atomic child boundary`);
  const expectedMeta=expected.slice(0,split),expectedChild=expected.slice(split+1);
  if(!same(meta,expectedMeta)||!startsWith(childArgv,expectedChild)){
    throw new Error(`stage_runner invocation does not match HARDCODED package route "${lifecycle}"`);
  }
  return lifecycle;
}
const approvedScript=approvedInvocation();
// A confirmed clear acts after terminal close, when normal production episode arbitration is idle.
// Its own command validates the final hash and episode-specific user confirmation.
const runnerEpisode=approvedScript==="episode:clear" ? String(explicitEpisode||"").toUpperCase() : resolveRunnerEpisode();
if(approvedScript==="episode:clear"&&!/^EP\d{3}$/.test(runnerEpisode))throw new Error("episode clear requires an explicit EP### selector");
const isPStage=/^P(?:0[0-9]|1[0-3])$/.test(stage);
let pJob=null,pJobId=null,pMap=null;
if(isPStage){
  pMap=loadExecutionMap(process.cwd());
  const declared=pMap.stages.find(row=>row.id===stage), fixed=declared?.executable?.replaceAll("/","\\");
  if(!declared||approvedScript!==stage.toLowerCase()||childArgv[1]?.replaceAll("/","\\")!==fixed)throw new Error("P stage route differs from the validated production map");
  if(readEngineGateMode(process.cwd())!=="enforce")throw new Error("P stage requires enforce-only engine gate mode");
  const pArgs=childArgv.slice(2);if(pArgs.length!==4||pArgs[0]!=="--episode"||pArgs[2]!=="--job"||pArgs.some((value,index)=>index%2===0&&!value)||pArgs[1]!==runnerEpisode)throw new Error("P stage accepts only the current episode and supervisor-resolved job arguments");
  const jobFlag=childArgv.indexOf("--job"),jobRelative=jobFlag>=0?String(childArgv[jobFlag+1]||"").replaceAll("\\","/"):"";
  if(jobFlag<0||!jobRelative.startsWith("production/jobs/")||jobRelative.split("/").some(part=>!part||part==="."||part===".."))throw new Error("P stage requires the supervisor-resolved claimed job path");
  pJobId=jobRelative.split("/").at(-1);
  try{pJob=readJson(path.join(process.cwd(),jobRelative,"job.json"));}catch{throw new Error("P stage claimed job manifest is missing or malformed");}
  // The directory may differ from the jobId (legacy jobs); it must be the one the job store resolves for that jobId.
  pJobId=String(pJob.jobId||"");
  if(!pJobId||path.resolve(jobDirectoryForEpisode(process.cwd(),runnerEpisode,pJobId,{requireMatch:true}))!==path.resolve(process.cwd(),jobRelative)||String(pJob.episode||"").toUpperCase()!==String(runnerEpisode||"").toUpperCase()||pJob.pipelineId!=="p00-p13-v1")throw new Error("P stage job identity or pipeline selection is stale");
  const leaseFile=path.join(process.cwd(),jobRelative,".supervisor-lease","owner.json");
  let lease;try{lease=readJson(leaseFile);}catch{throw new Error("P stage requires a current supervisor lease");}
  const leaseAge=Date.now()-Date.parse(lease.heartbeatAt||"");
  if(lease.released===true||!Number.isSafeInteger(Number(lease.pid))||!Number.isFinite(leaseAge)||leaseAge<0||leaseAge>120000)throw new Error("P stage supervisor lease is stale or released");
  const handler=validatePxx[stage],prior=stage==="P00"?{}:{[declared.requires[0]]:true};
  const pre=await handler({context:{root:process.cwd(),episode:runnerEpisode,jobId:pJobId,paths:{receipts:path.join(process.cwd(),"build/runtime/pipeline",runnerEpisode,"receipts")}},outputs:[],phase:"pre",evidence:prior});
  if(!pre.ok)throw new Error(`P stage pre-dispatch gate failed: ${pre.errors.join("; ")}`);
}
const w194SmokeContext=readW194DryrunContext(process.cwd(),"smoke");
if(w194SmokeContext){
  if(!/^(?:node|node\.exe)$/i.test(childArgv[0]))throw new Error("W194 smoke mode only accepts the real Node package target");
  const smokeEnv={...process.env,W194_REAL_COMMAND_DRYRUN_SMOKE_CHILD:"1"};
  const smokeResult=spawnSync(process.execPath,childArgv.slice(1),{cwd:process.cwd(),encoding:"utf8",shell:false,windowsHide:true,env:smokeEnv,timeout:20000});
  if(smokeResult.stdout)process.stdout.write(redactSecretText(smokeResult.stdout,{env:smokeEnv}));
  if(smokeResult.stderr)process.stderr.write(redactSecretText(smokeResult.stderr,{env:smokeEnv}));
  if(smokeResult.error)throw new Error(`W194 real-command smoke target failed to start: ${redactSecretText(smokeResult.error.message,{env:smokeEnv})}`);
  process.exit(smokeResult.status??1);
}
const evidence=values("--evidence").map(value=>value.replaceAll("EP###",runnerEpisode||"EP###"));
function w181ShadowStageAuthorization(root,stageId,episode){
  if(process.env.W181_SHADOW_ONLY!=="1"||!["S13","S15","S16","S17","S18"].includes(stageId))return null;
  const normalizedRoot=path.resolve(root).replaceAll("\\","/");
  if(!/\/\.tmp\/shadow\//i.test(`${normalizedRoot}/`))return null;
  try{
    const marker=readJson(path.join(root,".shadow-channel.json"));
    if(marker.kind!=="copied-channel-state"||marker.mediaBytesCopied!==false||marker.orderId!=="W181-S16-S18-FINISH"||String(marker.episode||"").toUpperCase()!==String(episode||"").toUpperCase())return null;
    return {orderId:marker.orderId,stageId};
  }catch{return null;}
}
const diskStage = approvedScript === "history:strips" ? "S14" : approvedScript === "gen" ? "S23" : approvedScript === "run:episode" ? "S25" : null;

const lifetimeAfterSuccess = {
  "history:review": ["transient-candidate"],
  "media:generated-review": ["transient-candidate"],
  "sfx:review": ["render-intermediate"],
  "music:review": ["render-intermediate"],
  "audit:semantic": ["render-intermediate"],
};

function recipeForPath(root, relative) {
  const wanted = String(relative || "").replaceAll("\\", "/");
  const docs = ["assets/history/_review/candidates.json", "assets/history/history_manifest.json", "assets/history/_review/selections.json"];
  const walk = value => {
    if (!value || typeof value !== "object") return null;
    if ((value.path || value.file || value.localPath || value.mediaPath || value.artifactPath) && String(value.path || value.file || value.localPath || value.mediaPath || value.artifactPath).replaceAll("\\", "/") === wanted) {
      const provider = value.provider || value.sourceProvider || value.provenance?.provider;
      const sourceUrl = value.sourceUrl || value.downloadUrl || value.recordUrl || value.previewUrl || value.url || value.provenance?.sourceUrl;
      const sha256 = value.sourceSha256 || value.mediaSha256 || value.contentHash || value.sha256 || value.fileSha256 || value.artifactSha256;
      if (provider && sourceUrl && /^[a-f0-9]{32,64}$/i.test(String(sha256 || ""))) return {provider, sourceUrl, sha256: String(sha256).toLowerCase()};
    }
    for (const child of Object.values(value)) { const found = walk(child); if (found) return found; }
    return null;
  };
  for (const doc of docs) { try { const found = walk(readJson(path.join(root, doc))); if (found) return found; } catch {} }
  return null;
}

function evictAfterSuccess(script, episode) {
  const lifetimes = lifetimeAfterSuccess[script];
  if (!lifetimes) return null;
  try {
    const root = process.cwd(), config = loadDiskBudgetConfig(root);
    const result = consumeThenEvict({root, config, lifetime: lifetimes, stage: script, episode, recipeByPath: relative => recipeForPath(root, relative), retainDeliverable: true});
    if (result.failures.length) console.error(`lifetime eviction blocked after ${script}: ${result.failures.map(row => `${row.path}: ${row.error}`).join("; ")}`);
    if(result.code)console.error(`lifetime eviction deferred after ${script}: ${result.code}: ${result.reason}`);
    return result;
  } catch (error) { console.error(`lifetime eviction unavailable after ${script}: ${error.message}`); return null; }
}
if (diskStage) {
  try {
    const episode = runnerEpisode;
    const config = loadDiskBudgetConfig(process.cwd());
    const budget = ensureStageDiskBudget({root: process.cwd(), stage: diskStage, episode, config});
    if (budget.evicted?.length || budget.freedBytes) recordDiskBudgetLedger(process.cwd(), {operation: "pre-stage-eviction", stage: diskStage, episode, projectedBytes: budget.projectedBytes, targetBytes: budget.targetBytes, availableBytes: budget.availableBytes, freedBytes: budget.freedBytes, evicted: budget.evicted});
    if (!budget.ok) throw new Error(`${budget.classification || "disk_budget_insufficient"} class=C stage=${diskStage} episode=${episode || "unknown"} needed=${budget.detail?.bytesNeeded ?? budget.requiredBytes} free=${budget.detail?.bytesAvailable ?? budget.availableBytes} reserve=${budget.floorBytes} evictable=${budget.detail?.bytesEvictable ?? budget.candidatesBytes}`);
  } catch (error) {
    if (/disk_budget_insufficient|NOT_AUTHORIZED_EPISODE_MEDIA/.test(String(error?.message || error))) { console.error(error.message); process.exit(78); }
    throw error;
  }
}
// Gate reapproval is maintenance/change-control, not the S02 production-mode producer.  The
// public npm route stays user-compatible, but its journal identity must never complete or fail
// an episode stage merely because it shares the same package entry point.
const journalStage=approvedScript==="mode"&&childArgv.includes("--reapprove-gates")
  ? "production-gate-reapproval"
  : poolSliceJournalStageName(stage,{route:approvedScript,args:childArgv,sliceKey:process.env.POOL_STREAM_SLICE_KEY});
// P stages carry their own map id as the timing stage (W455): budgets, terminal durations and active-overrun events.
const timingStageId=journalStage===stage ? (isPStage ? stage : stageIdForRunner(process.cwd(),stage,approvedScript)) : null;
function bundledBinary(name){
  const arch=process.arch==="ia32"?"ia32":"x64";
  const candidates=name==="ffmpeg"
    ? [
        process.env.FFMPEG_PATH,
        path.join(process.cwd(),"node_modules","ffmpeg-static","ffmpeg.exe"),
        path.join(process.cwd(),"..","node_modules","ffmpeg-static","ffmpeg.exe"),
        path.join(process.env.LOCALAPPDATA||"","Microsoft","WinGet","Links","ffmpeg.exe"),
      ]
    : [
        process.env.FFPROBE_PATH,
        path.join(process.cwd(),"node_modules","ffprobe-static","bin","win32",arch,"ffprobe.exe"),
        path.join(process.cwd(),"..","node_modules","ffprobe-static","bin","win32",arch,"ffprobe.exe"),
        path.join(process.env.LOCALAPPDATA||"","Microsoft","WinGet","Links","ffprobe.exe"),
      ];
  return candidates.filter(Boolean).find(candidate=>fs.existsSync(candidate))||"";
}
const ffmpegPath=bundledBinary("ffmpeg"),ffprobePath=bundledBinary("ffprobe"),ytDlpPath=[process.env.YT_DLP_PATH,path.join(process.cwd(),"build","runtime","bin",process.platform==="win32"?"yt-dlp.exe":"yt-dlp")].filter(Boolean).find(candidate=>fs.existsSync(candidate))||"";
const binaryDirectories=[ffmpegPath,ffprobePath,ytDlpPath].filter(Boolean).map(file=>path.dirname(file));
// Windows preserves environment-variable casing from the parent process. npm can expose both
// PATH and Path with different values, so choosing only the first one can drop Git (and other
// required executables) from an atomic stage's child process.
const inheritedPathValues=[process.env.PATH,process.env.Path,process.env.path].filter(Boolean);
const inheritedPathDirectories=inheritedPathValues.flatMap(value=>String(value).split(path.delimiter).filter(Boolean));
const childPath=[...new Set([...binaryDirectories,...inheritedPathDirectories])].join(path.delimiter);
const childEnv={...process.env,FFMPEG_PATH:ffmpegPath||process.env.FFMPEG_PATH,FFPROBE_PATH:ffprobePath||process.env.FFPROBE_PATH,YT_DLP_PATH:ytDlpPath||process.env.YT_DLP_PATH,STAGE_RUN_ID:"",PIPELINE_INTERNAL_TOKEN:"",PIPELINE_STAGE_OWNER_PID:String(process.pid)};
for(const key of Object.keys(childEnv))if(key.toLowerCase()==="path")delete childEnv[key];
childEnv[process.platform==="win32"?"Path":"PATH"]=childPath;
// An engine-only checkout can legitimately have no active episode. Resume then reports idle
// without opening the stage journal or rewriting the cursor/status projections.
if(approvedScript==="resume"&&!episodeFrom(process.cwd(),explicitEpisode||"")){
  const childCommand=/^(?:node|node\.exe)$/i.test(childArgv[0])?process.execPath:childArgv[0];
  const result=spawnSync(childCommand,childArgv.slice(1),{cwd:process.cwd(),encoding:"utf8",shell:false,env:childEnv});
  if(result.stdout)process.stdout.write(redactSecretText(result.stdout,{env:childEnv}));
  if(result.stderr)process.stderr.write(redactSecretText(result.stderr,{env:childEnv}));
  if(result.error)throw new Error(redactSecretText(result.error.message,{env:childEnv}));
  process.exit(result.status??1);
}
// 2026-07-17 user directive: no OS-level popups for routine stage events (msg.exe toast removed).
// Progress is tracked via build/stage_journal.json / build/STAGE_STATUS.md and reported by the
// agent's own periodic check-ins (~12-15 min on long jobs), never a per-stage system notification.
const internalToken=crypto.randomBytes(32).toString("hex"),internalTokenHash=crypto.createHash("sha256").update(internalToken).digest("hex");
// An approved stage may launch a tightly bound helper (for example preflight's media-provider
// probe). The helper receives the same unforgeable token and this owner PID; stage_context
// accepts only that exact descendant relationship, never a copied run ID by itself.
const tracker=beginStage(journalStage,{next:redactSecretText(next,{env:childEnv}),command:redactPersistedSecrets(childArgv,{env:childEnv}),details:{internalTokenHash,approvedScript,timingStageId:timingStageId||undefined,timingTool:approvedScript,declaredStage:journalStage===stage?undefined:stage,jobId:pJobId||undefined,allowDescendants:true}});
childEnv.STAGE_RUN_ID=tracker.runId;childEnv.PIPELINE_INTERNAL_TOKEN=internalToken;
const childCommand=/^(?:node|node\.exe)$/i.test(childArgv[0])?process.execPath:childArgv[0];
const wallclockStartedAt=new Date().toISOString();
// W577: every P stage child reports any timer of a minute or more (LONG_TIMER) with its call site.
const longTimerAudit=pathToFileURL(path.join(process.cwd(),"build","tools","lib","long_timer_audit.mjs")).href;
if(isPStage){childEnv.TQP_LONG_TIMER_EPISODE=String(runnerEpisode).toUpperCase();childEnv.TQP_LONG_TIMER_STAGE=stage;}
const profileArgs=isPStage?[`--import=${longTimerAudit}`,`--cpu-prof`,`--cpu-prof-interval=50000`,`--cpu-prof-dir=${profileDirectory(process.cwd(),runnerEpisode,stage)}`,`--cpu-prof-name=${tracker.runId}.cpuprofile`]:[];
if(isPStage)fs.mkdirSync(profileDirectory(process.cwd(),runnerEpisode,stage),{recursive:true});
// A user gate re-approval must see the user's real terminal: production_mode refuses it unless stdin AND stdout are TTYs, and
// piped output made the user route impossible (2026-10-22, titanic-works voice change). Only that interactive case inherits.
const interactiveUserApproval=interactiveUserApprovalStdio({stage,childArgv,agent:childEnv.PRODUCTION_AGENT,stdinTTY:process.stdin.isTTY,stdoutTTY:process.stdout.isTTY});
const child=spawn(childCommand,[...profileArgs,...childArgv.slice(1)],{cwd:process.cwd(),stdio:interactiveUserApproval?"inherit":["inherit","pipe","pipe"],shell:false,env:childEnv});
const resourceSampler=isPStage?createStageResourceSampler(child.pid):null;
const heartbeatSideLaneRunner=()=>heartbeatSupervisorSideLaneLeaseFromEnv(process.cwd(),childEnv,{stageRunnerPid:process.pid,journalStage,stageRunId:tracker.runId});
heartbeatSideLaneRunner();
let forwardedBytes=0;
const forwardSafeOutput=(source,destination)=>{
  let pending="";
  source.setEncoding("utf8");
  source.on("data",chunk=>{
    forwardedBytes+=Buffer.byteLength(chunk);
    pending+=chunk;
    const newline=pending.lastIndexOf("\n");
    if(newline>=0){destination.write(redactSecretText(pending.slice(0,newline+1),{env:childEnv}));pending=pending.slice(newline+1);}
  });
  source.on("end",()=>{if(pending)destination.write(redactSecretText(pending,{env:childEnv}));});
};
if(!interactiveUserApproval){forwardSafeOutput(child.stdout,process.stdout);forwardSafeOutput(child.stderr,process.stderr);}
// W575: every P stage is checked at five minutes and every five minutes after; a stage that is measurably idle (no CPU,
// no output, no pending Claude bridge request) across consecutive check-ins is stopped as STAGE_STALLED and resumes later.
let stalledStop=null;
const stageCheckin=isPStage?startStageCheckin({root:process.cwd(),episode:String(runnerEpisode).toUpperCase(),stage,runId:tracker.runId,
  readCpuMs:()=>resourceSampler?.snapshot().cpuMs??null,readOutputBytes:()=>forwardedBytes,readBridgePending:()=>pendingBridgeRequests(process.cwd()).length,
  onStalled:record=>{stalledStop=record;try{if(process.platform==="win32"&&child.pid)spawnSync("taskkill",["/PID",String(child.pid),"/T","/F"],{stdio:"ignore",windowsHide:true});else child.kill("SIGTERM");}catch{}}}):null;
const heartbeat=setInterval(()=>{
  try{tracker.heartbeat("child process still running");}
  catch(error){console.warn(`stage heartbeat deferred: ${redactSecretText(String(error?.code||error?.message||error),{env:childEnv})}`);}
  try{heartbeatSideLaneRunner();}
  catch(error){console.warn(`side lane heartbeat deferred: ${redactSecretText(String(error?.code||error?.message||error),{env:childEnv})}`);}
},15000);
// On Windows, killing the stage wrapper's immediate Node child does not reliably terminate the
// nested stage_runner/reviewer descendants that child spawned.  That left a supposedly stopped
// production stage continuing to spend provider quota and mutate checkpoints after Ctrl+C.  The
// taskkill tree is scoped to this wrapper's own PID; Unix keeps the existing signal path.
const stop=signal=>{
  try {
    if (process.platform === "win32" && child.pid) {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } else child.kill(signal);
  } catch {}
  tracker.interrupt(`received ${signal}`);
};
process.once("SIGINT",()=>stop("SIGINT")); process.once("SIGTERM",()=>stop("SIGTERM"));
let settled=false;
let wallclockReviewEmitted=false;
function emitWallclockReview(code,required=false){
  if(!isPStage)return;
  if(wallclockReviewEmitted)return;
  const resources=resourceSampler?.stop()||{};
  try{
    const episode=String(runnerEpisode).toUpperCase(),runsRoot=path.join(process.cwd(),"build/runtime/pipeline",episode,"runs");
    let metrics=null,resultStatus=null;
    if(fs.existsSync(runsRoot))for(const run of fs.readdirSync(runsRoot,{withFileTypes:true}).filter(row=>row.isDirectory())){
      const file=path.join(runsRoot,run.name,"stages",stage,"attempts",tracker.runId,"wallclock_metrics.json");
      if(fs.existsSync(file)){metrics=readJson(file);try{resultStatus=readJson(path.join(path.dirname(file),"result.json")).status;}catch{}break;}
    }
    const ownCpuMs=metrics?.processCpuMs??resources.rootCpuMs??null;
    // A root-only CPU value must not be labelled as process-tree CPU when OS sampling was denied.
    const processCpuMs=ownCpuMs==null||!resources.cpuTreeObserved?null:ownCpuMs+(resources.childCpuMs||0);
    const status=required||process.exitCode===0?"completed":code===REVIEW_YIELD_EXIT_CODE?"parked":["DEFERRED","BACKOFF"].includes(resultStatus)||code===75?"deferred":"failed";
    const record=writeStageWallclockReview({root:process.cwd(),episode,stage,runId:tracker.runId,status,startedAt:wallclockStartedAt,endedAt:new Date().toISOString(),processCpuMs,peakRssBytes:Math.max(metrics?.peakRssBytes||0,resources.peakRssBytes||0)||null,workUnits:metrics?.workUnits,provider:metrics?.provider,modelCalls:metrics?.modelCalls});
    wallclockReviewEmitted=true;
    console.log(`STAGE_WALLCLOCK_REVIEW ${stage} ${record.verdict} ${record.wallMs}ms ${record.processCpuMs??"unknown"}ms ${record.profile.summary.topSelf[0]?.location||"unknown"}`);
    return record;
  }catch(error){console.error(`STAGE_WALLCLOCK_REVIEW ${stage} unavailable: ${redactSecretText(String(error?.message||error),{env:childEnv})}`);if(required)throw error;}
}
child.once("error",error=>{ if(settled)return; settled=true; clearInterval(heartbeat); stageCheckin?.stop(); heartbeatSupervisorSideLaneLeaseFromEnv(process.cwd(),childEnv,{clearStageRunner:true}); tracker.fail(error); process.exitCode=1; emitWallclockReview(null); });
child.once("close",async code=>{ if(settled)return; settled=true; clearInterval(heartbeat); stageCheckin?.stop(); heartbeatSupervisorSideLaneLeaseFromEnv(process.cwd(),childEnv,{clearStageRunner:true}); try{ const journal=readStageJournal(),terminalReset=code===0&&journal.lastCompleted?.stage===TERMINAL_RESET_STAGE&&!journal.active?.[tracker.runId];if(terminalReset){process.exitCode=0;return;}
  // H1 (2026-07-27): a deliberate review-yield exit is not a failure -- park the journal entry
  // instead of marking it failed, so STAGE_STATUS.md and a rerun both treat it correctly.
  if (code===REVIEW_YIELD_EXIT_CODE) { tracker.park(`command yielded for mandatory human review (exit ${code})`); }
  else if (code===0){
    const root=process.cwd();
    try {
      if(isPStage){
        const episode=String(runnerEpisode||"").toUpperCase(),runsRoot=path.join(root,"build/runtime/pipeline",episode,"runs");
        let resultFile=null;
        try{for(const run of fs.readdirSync(runsRoot,{withFileTypes:true}).filter(row=>row.isDirectory())){const candidate=path.join(runsRoot,run.name,"stages",stage,"attempts",tracker.runId,"result.json");if(fs.existsSync(candidate)){resultFile=candidate;break;}}}catch{}
        if(!resultFile)throw new Error("P stage did not persist its invocation-bound result");
        const pResult=readJson(resultFile),resultCheck=validatePStageResult(pResult);
        if(!resultCheck.ok||pResult.stageId!==stage||pResult.stageRunId!==tracker.runId||pResult.episodeId!==episode||pResult.jobId!==pJobId)throw new Error(`P stage result is invalid or belongs to another invocation: ${resultCheck.errors.join("; ")}`);
        if(code!==0||pResult.status!=="COMPLETE"){
          tracker.fail(`P stage ${pResult.status.toLowerCase()}: ${pResult.error?.code||"typed outcome"}`,{details:{pStageResultPath:path.relative(root,resultFile).replaceAll("\\","/"),pStageResultHash:crypto.createHash("sha256").update(fs.readFileSync(resultFile)).digest("hex"),status:pResult.status}});
          process.exitCode=code??1;return;
        }
        const expectedReceipt=`build/runtime/pipeline/${episode}/receipts/${stage}.json`;
        if(pResult.receiptPath!==expectedReceipt)throw new Error("P stage result points at a foreign receipt");
        const receiptFile=path.resolve(root,pResult.receiptPath),receipt=readJson(receiptFile),receiptHash=`sha256:${crypto.createHash("sha256").update(fs.readFileSync(receiptFile)).digest("hex")}`;
        if(receiptHash!==pResult.receiptHash)throw new Error("P stage result receipt hash is stale");
        const verified=await validatePStageReceipt({root,episode,jobId:pJobId,runId:pResult.runId,stageId:stage,receipt,phase:"resume"});
        if(!verified.ok)throw new Error(`P post-stage gate failed: ${verified.errors.join("; ")}`);
        emitWallclockReview(code,true);
        tracker.complete({evidence:[path.relative(root,receiptFile).replaceAll("\\","/")],summary:`${stage} receipt and gate passed`,details:{pipelineId:pMap.pipelineId,runId:pResult.runId,receiptHash:pResult.receiptHash,gate:receipt.gate}});
        process.exitCode=0;return;
      }
      const stageId=engineStageForRunner(root,stage);
      const shadowAuthorization=w181ShadowStageAuthorization(root,stageId,runnerEpisode);
      if(shadowAuthorization){
        tracker.complete({evidence,summary:`${shadowAuthorization.orderId} shadow-only ${stageId} child completed`,details:{shadowOnly:true,orderId:shadowAuthorization.orderId,productionGateEvaluation:"not-run-in-copied-shadow",mediaEviction:"not-run-in-copied-shadow"}});
        process.exitCode=0;
      }else if (stageId){
        const mode=readEngineGateMode(root);
        const git=spawnSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}),head=String(git.stdout||"").trim();
        const verdict=await evaluateEngineGate({root,episode:runnerEpisode,stageId,head}),decision=applyEngineGateDecision({mode,verdict,code});
        if (decision.shouldFail) tracker.fail(decision.message,{details:{engineGate:verdict}});
        else { const lifetimeEviction = evictAfterSuccess(approvedScript, runnerEpisode); tracker.complete({evidence,summary:`command exited 0`,details:{engineGate:verdict, ...(lifetimeEviction ? {lifetimeEviction: {freedBytes: lifetimeEviction.freedBytes, evicted: lifetimeEviction.evicted, failures: lifetimeEviction.failures, code:lifetimeEviction.code||null, reason:lifetimeEviction.reason||null}} : {})}}); }
        process.exitCode=decision.exitCode;
      } else { const lifetimeEviction = evictAfterSuccess(approvedScript, runnerEpisode); tracker.complete({evidence,summary:`command exited 0`, details: lifetimeEviction ? {lifetimeEviction: {freedBytes: lifetimeEviction.freedBytes, evicted: lifetimeEviction.evicted, failures: lifetimeEviction.failures, code:lifetimeEviction.code||null, reason:lifetimeEviction.reason||null}} : undefined}); process.exitCode=code ?? 1; }
    } catch(error) {
      const gateError=error?.code?`${error.code}: `:"ENGINE_GATE_FAILURE: ";
      tracker.fail(`engine gate: ${gateError}${redactSecretText(error?.message||String(error),{env:childEnv})}`);
      process.exitCode=1;
    }
  } else {tracker.fail(stalledStop?`STAGE_STALLED: no CPU, output or Claude bridge request across ${STALL_STOP_CHECKINS} check-ins ${STAGE_CHECKIN_INTERVAL_MS/60000} minutes apart`:`command exited ${code}`); process.exitCode=code ?? 1;}
  } finally { emitWallclockReview(code); }
});
