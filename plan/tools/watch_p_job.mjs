import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {setTimeout as timer} from "node:timers/promises";
import {redactSecretText} from "../../build/tools/lib/secret_redaction.mjs";

const P_IDS=Array.from({length:14},(_,i)=>`P${String(i).padStart(2,"0")}`);
const usage="Usage: node plan/tools/watch_p_job.mjs <channel-dir> [until-stage-regex] [interval-s] [--episode EPnnn] [--job-id ID] [--until Pnn] [--interval-seconds N] [--stall-seconds N] [--once]";
export function parseWatchArgs(argv){
  const args=[...argv];if(args.includes("--help")){if(args.length!==1)throw Object.assign(new Error("--help cannot be combined with other arguments"),{exitCode:64});return {help:true};}
  if(!args.length||args[0].startsWith("--"))throw Object.assign(new Error(usage),{exitCode:64});
  const root=args.shift();let regex=null,interval=120,until="P13",stall=900,episode=null,jobId=null,once=false,modernUntil=false,modernInterval=false;const seen=new Set(),positionals=[];
  while(args.length){const x=args.shift();if(!x.startsWith("--")){positionals.push(x);continue;}if(seen.has(x))throw Object.assign(new Error(`duplicate option ${x}`),{exitCode:64});seen.add(x);if(x==="--once"){once=true;continue;}if(!["--episode","--job-id","--until","--interval-seconds","--stall-seconds"].includes(x)||!args.length||args[0].startsWith("--"))throw Object.assign(new Error(`invalid option ${x}`),{exitCode:64});const value=args.shift();if(x==="--episode")episode=value;else if(x==="--job-id")jobId=value;else if(x==="--until"){until=value;modernUntil=true;}else if(x==="--interval-seconds"){interval=positive(value);modernInterval=true;}else if(x==="--stall-seconds")stall=positive(value);}
  if(positionals.length>2)throw Object.assign(new Error("too many positional arguments"),{exitCode:64});if(positionals.length){regex=positionals[0];}if(positionals.length>1){if(modernInterval)throw Object.assign(new Error("positional interval conflicts with --interval-seconds"),{exitCode:64});interval=positive(positionals[1]);}
  if(regex!==null&&modernUntil)throw Object.assign(new Error("positional regex conflicts with --until"),{exitCode:64});
  if(episode!==null&&!/^EP\d{3}$/i.test(episode))throw Object.assign(new Error("episode must match EPnnn"),{exitCode:64});episode=episode?.toUpperCase()||null;
  if(jobId!==null&&(!jobId||/[\\/:]/.test(jobId)||jobId==="."||jobId===".."))throw Object.assign(new Error("job id is invalid"),{exitCode:64});
  if(regex!==null){if(/S\s*\d{1,2}/i.test(regex))throw Object.assign(new Error("S-stage tokens are not supported; migrate the job to the P00-P13 pipeline"),{exitCode:64});let re;try{re=new RegExp(regex);}catch{throw Object.assign(new Error("invalid stage regex"),{exitCode:64});}const matches=P_IDS.filter(id=>re.test(id));if(!matches.length)throw Object.assign(new Error("stage regex matches no canonical P stage"),{exitCode:64});return {root,targets:matches,regex,intervalMs:interval*1000,stallMs:stall*1000,episode,jobId,once};}
  if(!/^P(?:0[0-9]|1[0-3])$/.test(until))throw Object.assign(new Error("--until must be one exact stage P00..P13"),{exitCode:64});
  return {root,targets:[until],intervalMs:interval*1000,stallMs:stall*1000,episode,jobId,once};
}
function positive(x){if(!/^\d+$/.test(String(x))||Number(x)<=0)throw Object.assign(new Error("interval and stall seconds must be positive integers"),{exitCode:64});return Number(x);}
function json(file){return JSON.parse(fs.readFileSync(file,"utf8"));}
function validEpisode(x){return typeof x==="string"&&/^EP\d{3}$/.test(x);}
function listJobs(root){const rows=[];for(const parent of ["production/jobs","production/completed"]){const dir=path.join(root,parent);if(!fs.existsSync(dir))continue;for(const ent of fs.readdirSync(dir,{withFileTypes:true})){if(!ent.isDirectory()||ent.isSymbolicLink())continue;const file=path.join(dir,ent.name,"job.json");if(!fs.existsSync(file))throw new Error(`missing manifest ${path.relative(root,file).replaceAll("\\","/")}`);let job;try{job=json(file);}catch(error){throw new Error(`malformed manifest ${path.relative(root,file).replaceAll("\\","/")}: ${error.message}`);}rows.push({job,file,parent});}}return rows;}
export function selectWatchJob({root,episode=null,jobId=null}={}){
  root=path.resolve(root);if(!fs.existsSync(root)||!fs.statSync(root).isDirectory())throw new Error("channel root must be an existing directory");
  if(!episode&&!jobId){try{episode=json(path.join(root,"build/production_mode.json")).episode;}catch{}if(!validEpisode(episode))throw Object.assign(new Error("no valid production-mode episode; pass --episode or --job-id"),{exitCode:3});}
  const all=listJobs(root),matches=all.filter(({job})=>(!episode||job.episode===episode)&&(!jobId||job.jobId===jobId));
  if(matches.length!==1){const candidates=matches.length?matches:all.filter(({job})=>(!episode||job.episode===episode)||(!jobId||job.jobId===jobId));const detail=candidates.map(({job,file})=>`${job.jobId||"?"}/${job.episode||"?"} ${path.relative(root,file).replaceAll("\\","/")}`).join(", ");throw Object.assign(new Error(`${matches.length?"ambiguous":"no"} job match${detail?`: ${detail}`:""}`),{exitCode:3});}
  const row=matches[0],j=row.job;if(typeof j.jobId!=="string"||!j.jobId||!validEpisode(j.episode)||j.pipelineId!=="p00-p13-v1"||!j.state||typeof j.state!=="object"||typeof j.state.status!=="string"||!j.state.status)throw Object.assign(new Error("selected job manifest is malformed or requires P pipeline migration"),{exitCode:3});
  return {...row,root,jobId:j.jobId,episode:j.episode};
}
function safeRel(root,p){if(typeof root!=="string"||!root||typeof p!=="string"||!p||path.isAbsolute(p))return null;const resolved=path.resolve(root,p);return resolved.startsWith(`${root}${path.sep}`)?resolved:null;}
function treeRecords(root,dirs){const out=[];for(const dir of dirs){if(!fs.existsSync(dir))continue;const walk=d=>{for(const ent of fs.readdirSync(d,{withFileTypes:true})){if(ent.isSymbolicLink())continue;const f=path.join(d,ent.name),st=fs.lstatSync(f);if(st.isDirectory())walk(f);else if(st.isFile())out.push([path.relative(root,f).replaceAll("\\","/"),st.size,st.mtimeMs]);}};walk(dir);}return out.sort((a,b)=>a[0].localeCompare(b[0]));}
const sha=file=>`sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`;
const stable=value=>JSON.stringify(value&&typeof value==="object"&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):Array.isArray(value)?value.map(x=>JSON.parse(stable(x))):value);
export function readWatchSnapshot({root,episode,job,now=Date.now(),resolveBoundary=null}={}){
  const current=path.join(root,"production", "jobs", job.jobId,"job.json");
  // The selected job may atomically move between the two supervisor-owned directories.
  let picked=selectWatchJob({root,episode,jobId:job.jobId});
  if(!picked)throw new Error("selected job disappeared");
  const doc=picked.job,manifestBytes=fs.readFileSync(picked.file,"utf8"),base=path.join(root,"build/runtime/pipeline",episode),pointerFile=path.join(base,"current.json");let pointer=null,pointerExists=fs.existsSync(pointerFile),pointerBytes=pointerExists?fs.readFileSync(pointerFile,"utf8"):null;if(pointerExists)pointer=JSON.parse(pointerBytes);
  const mod=awaitImportBoundary();
  return mod.then(async resolver=>{
    const boundary=(resolveBoundary||resolver.resolvePipelineBoundary)({root,episode,job:doc,now});if(!boundary||boundary.pipeline!==true||!boundary.recovery)throw new Error("selected job does not resolve to the P00-P13 pipeline");
    const recovery=boundary.recovery,states=recovery.states;
    if(!Array.isArray(states)||states.length!==14||new Set(states.map(x=>x.id)).size!==14||states.some((x,i)=>x.id!==P_IDS[i]))throw new Error("P resolver returned an invalid canonical state graph");
    if(pointerExists&&(pointer.episodeId!==episode||pointer.jobId!==doc.jobId||typeof pointer.runId!=="string"||!pointer.runId))throw new Error("current pipeline pointer identity is malformed or mismatched");
    if(recovery.runId&&(!pointer||recovery.runId!==pointer.runId))throw new Error("recovery run identity differs from current pointer");
    if(!pointerExists&&states.some(s=>s.state!=="NOT_STARTED"))throw new Error("receipt claims exist without current pointer");
    const p13=path.join(base,"receipts","P13.json");if(fs.existsSync(p13)){const receipt=json(p13);if(!pointer||receipt.runId!==pointer.runId||receipt.jobId!==doc.jobId||receipt.episodeId!==episode)throw new Error("P13 receipt identity differs from selected job and pointer");}
    const runDir=pointer?.runId?path.join(base,"runs",pointer.runId):base,receiptDir=path.join(base,"receipts");
    const semantic={status:doc.state.status,lastProgressStage:doc.state.lastProgressStage??null,failure:doc.state.failure??null,deferredWorker:doc.state.deferredWorker??null,completion:doc.state.completion??null,pointer:pointer?{episodeId:pointer.episodeId,jobId:pointer.jobId,runId:pointer.runId}:null,recovery:{pipelineId:recovery.pipelineId,runId:recovery.runId,states:states.map(s=>({id:s.id,state:s.state,errors:s.errors||[]})),firstRequired:recovery.firstRequired?.id||null,blocker:recovery.blocker||null,closedRun:recovery.closedRun===true},files:treeRecords(root,[runDir,receiptDir])};
    const after=selectWatchJob({root,episode,jobId:doc.jobId});const afterPointer=fs.existsSync(pointerFile)?fs.readFileSync(pointerFile,"utf8"):null;
    if(fs.readFileSync(after.file,"utf8")!==manifestBytes||afterPointer!==pointerBytes)throw new Error("transient snapshot changed during collection");
    return {root,jobId:doc.jobId,episode,jobPath:path.relative(root,picked.file).replaceAll("\\","/"),jobStatus:doc.state.status,state:doc.state,runId:recovery.runId||pointer?.runId||null,states,firstRequired:recovery.firstRequired?.id||null,closedRun:recovery.closedRun===true,blocker:recovery.blocker||null,deferred:doc.state.deferredWorker??null,nextEligibleAt:doc.state.deferredWorker?.nextEligibleAt||null,completion:doc.state.completion||null,progressKey:crypto.createHash("sha256").update(JSON.stringify(semantic)).digest("hex"),pointer,pointerExists,recovery};
  });
}
function awaitImportBoundary(){return import("../../build/tools/lib/p_pipeline_supervisor.mjs");}
const terminal=(kind,exitCode,reason,snapshot)=>({kind,exitCode,reason,snapshot});
export function classifyWatchSnapshot(s,{targets=["P13"],requireClosedJob=targets.includes("P13"),now=Date.now()}={}){
  if(!s||!s.state||!Array.isArray(s.states)||s.states.length!==14)return terminal("BROKEN",3,"invalid watcher snapshot",s);
  const status=s.jobStatus;
  if(status==="repair-required"||status.startsWith("failed")||status==="beginning-failed")return terminal("FAILED",2,JSON.stringify(s.state.failure||{status}),s);
  if(["blocked","cancelled","rejected","migration-required"].includes(status))return terminal("BLOCKED",2,`job status ${status}`,s);
  const active=["queued","claimed","running","leased","ready","pending","paused","deferred","backoff"].includes(status)||status.startsWith("deferred-");
  if(status==="completed"&&!(s.closedRun&&s.firstRequired===null&&s.blocker===null&&s.states[13].state==="COMPLETED_VALID"))return terminal("BROKEN",3,"completed job lacks validated P13 close evidence",s);
  if(status==="completed"){
    const c=s.completion,deliveryPath=c?.deliveryComplete&&safeRel(s.root,c.deliveryComplete.path);if(!c||c.jobId!==s.jobId||c.episode!==s.episode||c.pipelineId!=="p00-p13-v1"||!c.final||!validTimestamp(c.completedAt)||!deliveryPath||typeof c.deliveryComplete.sha256!=="string")return terminal("BROKEN",3,"completed close binding is malformed",s);
    try{const delivery=JSON.parse(fs.readFileSync(deliveryPath,"utf8"));if(sha(deliveryPath)!==c.deliveryComplete.sha256||stable(c.final)!==stable(delivery.final))return terminal("BROKEN",3,"delivery-complete binding is stale or mismatched",s);}catch{return terminal("BROKEN",3,"delivery-complete file is missing or malformed",s);}
  }
  if(!active&&status!=="completed")return terminal("BROKEN",3,`unknown job status ${status}`,s);
  const d=s.deferred;if(d!==null&&d!==undefined){if(typeof d!=="object"||typeof d.status!=="string"||!d.status)return terminal("BROKEN",3,"malformed defer record",s);if(d.nextEligibleAt!=null&&!validTimestamp(d.nextEligibleAt))return terminal("BROKEN",3,"malformed defer eligibility timestamp",s);
    // An elapsed defer is the supervisor retrying, not a stop (EP001 2026-10-22: the watcher exited on a P03 defer whose retry
    // was already running); a dead supervisor is still caught by the stall timer.
    if(d.nextEligibleAt!=null&&Date.parse(d.nextEligibleAt)<=now)return terminal("ACTIVE",10,`defer elapsed at ${d.nextEligibleAt}; supervisor retrying ${d.stage||s.firstRequired}`,s);
    return terminal("DEFERRED",75,JSON.stringify({stage:d.stage,code:d.code,reason:d.reason,nextEligibleAt:d.nextEligibleAt??null}),s);}
  if(["deferred","backoff"].includes(status)||status.startsWith("deferred-"))return terminal("DEFERRED",75,JSON.stringify({stage:s.firstRequired,nextEligibleAt:s.nextEligibleAt}),s);
  if(status==="paused")return terminal("BLOCKED",2,"paused without a defer record",s);
  if(s.blocker)return terminal(status==="completed"?"BROKEN":"BLOCKED",status==="completed"?3:2,s.blocker,s);
  if(status==="completed")return terminal("COMPLETED",0,"validated P13 close and delivery binding",s);
  if(!requireClosedJob&&targets.every(target=>s.states.findIndex(x=>x.id===target)>=0&&s.states.slice(0,P_IDS.indexOf(target)+1).every(x=>x.state==="COMPLETED_VALID")))return terminal("TARGET_REACHED",0,`validated through ${targets.at(-1)}`,s);
  return terminal("ACTIVE",10,"waiting for supervisor-owned progress",s);
}
function validTimestamp(x){return typeof x==="string"&&Number.isFinite(Date.parse(x));}
function emit(write,kind,code,reason,s){const payload={status:kind,exitCode:code,jobId:s?.jobId??null,episode:s?.episode??null,firstRequired:s?.firstRequired??null,lastValidCompleted:[...(s?.states||[])].reverse().find(x=>x.state==="COMPLETED_VALID")?.id||null,reason:short(redactSecretText(String(reason||"")),500),nextEligibleAt:s?.nextEligibleAt??null};write(JSON.stringify(payload));}
function short(s,n){return s.length>n?`${s.slice(0,n-1)}…`:s;}
export async function watchPJob(options,{snapshot=readWatchSnapshot,clock=Date.now,sleep=(ms)=>timer(ms),write=console.log}={}){
  const root=path.resolve(options.root);let pinned=null,lastKey=null,unchangedSince=null,interrupted=null,signalResolve;const signals={SIGINT:130,SIGTERM:143},handlers={};const stopped=new Promise(resolve=>{signalResolve=resolve;});
  try{
    for(const [sig,code] of Object.entries(signals)){handlers[sig]=()=>{interrupted=code;signalResolve(code);};process.once(sig,handlers[sig]);}
    while(true){if(interrupted){emit(write,"INTERRUPTED",interrupted,"watcher stopped by signal",null);return interrupted;}let s;try{if(!pinned)pinned=selectWatchJob({root,episode:options.episode,jobId:options.jobId});try{s=await snapshot({root,episode:pinned.episode,job:pinned.job,now:clock()});}catch(error){if(!/transient snapshot changed/i.test(String(error.message||error)))throw error;s=await snapshot({root,episode:pinned.episode,job:pinned.job,now:clock()});}}catch(error){const e=terminal("BROKEN",3,redactSecretText(error.message||error,{root}),null);emit(write,e.kind,e.exitCode,e.reason,null);return 3;}
      const result=classifyWatchSnapshot(s,{targets:options.targets||["P13"],requireClosedJob:(options.targets||["P13"]).includes("P13"),now:clock()});if(result.kind!=="ACTIVE"){emit(write,result.kind,result.exitCode,result.reason,s);return result.exitCode;}
      const now=clock();if(lastKey!==s.progressKey){lastKey=s.progressKey;unchangedSince=now;}else if(now-unchangedSince>=options.stallMs){emit(write,"STALLED",4,`no selected-job progress for ${options.stallMs/1000} seconds`,s);return 4;}
      emit(write,"ACTIVE",10,result.reason,s);if(options.once)return 10;const outcome=await Promise.race([Promise.resolve(sleep(options.intervalMs)).then(()=>null),stopped]);if(outcome){emit(write,"INTERRUPTED",outcome,"watcher stopped by signal",s);return outcome;}
    }
  }finally{for(const sig of Object.keys(signals))process.removeListener(sig,handlers[sig]);}
}
export async function main(argv=process.argv.slice(2)){let o;try{o=parseWatchArgs(argv);}catch(error){console.error(short(redactSecretText(error.message),500));return error.exitCode||64;}if(o.help){console.log(usage);return 0;}try{const root=path.resolve(o.root),initial=selectWatchJob({root,episode:o.episode,jobId:o.jobId}),pinned={...o,root,episode:initial.episode,jobId:initial.jobId,targets:o.targets,intervalMs:o.intervalMs,stallMs:o.stallMs};return await watchPJob(pinned);}catch(error){console.log(JSON.stringify({status:"BROKEN",exitCode:3,reason:short(redactSecretText(error.message||error),500)}));return 3;}}
if(import.meta.url===pathToFileURL(process.argv[1]||"").href)main().then(code=>{process.exitCode=code;});
