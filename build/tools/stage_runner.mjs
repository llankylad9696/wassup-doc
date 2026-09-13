#!/usr/bin/env node
import {spawn, spawnSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {beginStage,episodeFrom,readStageJournal,REVIEW_YIELD_EXIT_CODE,TERMINAL_RESET_STAGE} from "./lib/stage_journal.mjs";
import {resolveMediaExecutable} from "./lib/platform_tool_resolver.mjs";

const args=process.argv.slice(2),separator=args.indexOf("--");
if (separator < 1) throw new Error("Usage: stage_runner.mjs <stage> [--next text] [--evidence path] -- <command> [args...]");
const meta=args.slice(0,separator),childArgv=args.slice(separator+1),stage=meta[0];
const values=flag=>meta.flatMap((value,index)=>value===flag ? [meta[index+1]] : []).filter(Boolean);
const next=values("--next").at(-1) || "Read build/STAGE_STATUS.md and continue the next incomplete pipeline stage.";
const explicitEpisode=childArgv.find(value=>/^EP\d{3}$/i.test(value));
const evidence=values("--evidence").map(value=>value.replaceAll("EP###",episodeFrom(process.cwd(),explicitEpisode)||"EP###"));
const handoffTools=values("--handoff-tool");
if(handoffTools.length>1)throw new Error("stage_runner accepts at most one handoff tool per approved package route");
const handoffTool=handoffTools[0]||"";
if (!childArgv.length) throw new Error("No child command supplied");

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
  let scripts={};try{scripts=JSON.parse(fs.readFileSync(packageFile,"utf8")).scripts||{};}catch(error){throw new Error(`cannot read HARDCODED package scripts: ${error.message}`);}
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
if(handoffTool){
  const childTool=childArgv[1] ? path.basename(String(childArgv[1]).replaceAll("\\","/")) : "";
  if(!(approvedScript==="slice"&&stage==="episode-slice"&&handoffTool==="slice_episode.mjs"&&childTool==="slice_episode.mjs"&&/^EP\d{3}$/i.test(explicitEpisode||"")))
    throw new Error("handoff authority is reserved for the approved episode-slice -> slice_episode.mjs package route with one explicit episode");
}
// Gate reapproval is maintenance/change-control, not the S02 production-mode producer.  The
// public npm route stays user-compatible, but its journal identity must never complete or fail
// an episode stage merely because it shares the same package entry point.
const journalStage=approvedScript==="mode"&&childArgv.includes("--reapprove-gates")
  ? "production-gate-reapproval"
  : stage;
// Keep the atomic-wrapper contract visibly bound to the repository-pinned media packages while
// delegating platform/arch/path selection to the shared resolver. This preserves the architecture
// proof that children receive project media binaries without re-implementing Windows/Linux paths.
const projectPinnedMediaPackages=[
  path.join(process.cwd(),"node_modules","ffmpeg-static"),
  path.join(process.cwd(),"node_modules","ffprobe-static"),
];
const ffmpegPath=resolveMediaExecutable("ffmpeg").executable||"";
const ffprobePath=resolveMediaExecutable("ffprobe").executable||"";
if(projectPinnedMediaPackages.every(candidate=>fs.existsSync(candidate))&&(!ffmpegPath||!ffprobePath)){
  throw new Error("project-pinned media packages are installed but their executables could not be resolved");
}
const ytDlpPath=[process.env.YT_DLP_PATH,path.join(process.cwd(),"build","runtime","bin",process.platform==="win32"?"yt-dlp.exe":"yt-dlp")].filter(Boolean).find(candidate=>fs.existsSync(candidate))||"";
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
// 2026-07-17 user directive: no OS-level popups for routine stage events (msg.exe toast removed).
// Progress is tracked via build/stage_journal.json / build/STAGE_STATUS.md and reported by the
// agent's own periodic check-ins (~12-15 min on long jobs), never a per-stage system notification.
const internalToken=crypto.randomBytes(32).toString("hex"),internalTokenHash=crypto.createHash("sha256").update(internalToken).digest("hex");
// An approved stage may launch a tightly bound helper (for example preflight's media-provider
// probe). The helper receives the same unforgeable token and this owner PID; stage_context
// accepts only that exact descendant relationship, never a copied run ID by itself.
const tracker=beginStage(journalStage,{episode:explicitEpisode || "",next,command:childArgv,details:{internalTokenHash,approvedScript,declaredStage:journalStage===stage?undefined:stage,allowDescendants:true}});
childEnv.STAGE_RUN_ID=tracker.runId;childEnv.PIPELINE_INTERNAL_TOKEN=internalToken;
let handoffTracker=null,handoffToken="",handoffTokenHash="",handoffGrantFile="";
const clearHandoffGrant=()=>{
  if(!handoffGrantFile||!handoffTokenHash)return;
  let current=null;try{current=JSON.parse(fs.readFileSync(handoffGrantFile,"utf8"));}catch{}
  if(current?.tokenHash===handoffTokenHash&&current?.stageRunId===handoffTracker?.runId)fs.rmSync(handoffGrantFile,{force:true});
};
if(handoffTool){
  const handoffEpisode=explicitEpisode.toUpperCase(),handoffInternalToken=crypto.randomBytes(32).toString("hex"),handoffInternalTokenHash=crypto.createHash("sha256").update(handoffInternalToken).digest("hex");
  handoffTracker=beginStage("s24-slice-handoff",{episode:handoffEpisode,next:"return exact slice evidence to S24 structural audit",command:childArgv,details:{internalTokenHash:handoffInternalTokenHash,approvedScript,parentStageRunId:tracker.runId,allowDescendants:true}});
  handoffToken=crypto.randomBytes(32).toString("hex");handoffTokenHash=crypto.createHash("sha256").update(handoffToken).digest("hex");
  const orchestratorSha256=crypto.createHash("sha256").update(JSON.stringify([process.execPath,...process.argv.slice(1)])).digest("hex");
  handoffGrantFile=path.join(process.cwd(),"build","handoff_authorization.json");
  const grant={schemaVersion:2,episode:handoffEpisode,purpose:"complete-episode-assembly",tokenHash:handoffTokenHash,parentRunId:tracker.runId,stageRunId:handoffTracker.runId,orchestratorSha256,allowedTools:[handoffTool],usedTools:[],issuedAt:new Date().toISOString(),expiresAtMs:Date.now()+4*60*60*1000};
  const grantTemp=`${handoffGrantFile}.${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.rmSync(handoffGrantFile,{force:true});
  fs.writeFileSync(grantTemp,`${JSON.stringify(grant,null,2)}\n`,{flag:"wx"});
  fs.renameSync(grantTemp,handoffGrantFile);
  childEnv.STAGE_RUN_ID=handoffTracker.runId;childEnv.PIPELINE_INTERNAL_TOKEN=handoffInternalToken;childEnv.PARENT_STAGE_RUN_ID=tracker.runId;
  childEnv.HYPERFRAMES_RUN_EPISODE="1";childEnv.HYPERFRAMES_HANDOFF_TOKEN=handoffToken;childEnv.HYPERFRAMES_ORCHESTRATOR_SHA256=orchestratorSha256;
}
const childCommand=/^(?:node|node\.exe)$/i.test(childArgv[0])?process.execPath:childArgv[0];
const child=spawn(childCommand,childArgv.slice(1),{cwd:process.cwd(),stdio:"inherit",shell:false,env:childEnv});
const heartbeat=setInterval(()=>{tracker.heartbeat("child process still running");handoffTracker?.heartbeat("guarded S24 slice child still running");},15000);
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
  handoffTracker?.interrupt(`received ${signal}`);
  clearHandoffGrant();
  tracker.interrupt(`received ${signal}`);
};
process.once("SIGINT",()=>stop("SIGINT")); process.once("SIGTERM",()=>stop("SIGTERM"));
let settled=false;
child.once("error",error=>{ if(settled)return; settled=true; clearInterval(heartbeat); handoffTracker?.fail(error); clearHandoffGrant(); tracker.fail(error); process.exitCode=1; });
child.once("close",code=>{ if(settled)return; settled=true; clearInterval(heartbeat); const journal=readStageJournal(),terminalReset=code===0&&journal.lastCompleted?.stage===TERMINAL_RESET_STAGE&&!journal.active?.[tracker.runId];if(terminalReset){process.exitCode=0;return;}
  if(handoffTracker){if(code===0)handoffTracker.complete({summary:"exact S24 slice handoff completed"});else handoffTracker.fail(`guarded slice exited ${code}`);clearHandoffGrant();}
  // H1 (2026-07-27): a deliberate review-yield exit is not a failure -- park the journal entry
  // instead of marking it failed, so STAGE_STATUS.md and a rerun both treat it correctly.
  if (code===REVIEW_YIELD_EXIT_CODE) { tracker.park(`command yielded for mandatory human review (exit ${code})`); }
  else if (code===0){tracker.complete({evidence,summary:`command exited 0`});} else {tracker.fail(`command exited ${code}`);} process.exitCode=code ?? 1; });
