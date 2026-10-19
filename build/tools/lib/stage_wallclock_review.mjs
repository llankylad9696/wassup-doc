import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {execFile} from "node:child_process";
import {pathToFileURL} from "node:url";
import {validate} from "./schema_check.mjs";
import {redactSecretText} from "./secret_redaction.mjs";
import {renameWithRetry} from "./files.mjs";
import {readStageReuseAudits} from "./reuse_audit.mjs";
import {summarizeShipTrends} from "./ship_wallclock_review.mjs";
import {rateLimitEventsBetween} from "./provider_rate_limits.mjs";

const STAGE=/^P(?:0\d|1[0-3])$/;
const EPISODE=/^EP\d{3}$/;
const KEEP_PROFILES=3;
const schema=JSON.parse(fs.readFileSync(new URL("../../schemas/StageWallclockReviewV1.schema.json",import.meta.url),"utf8"));
const safeId=value=>typeof value==="string"&&/^[a-zA-Z0-9_-]{1,160}$/.test(value);
const readJson=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const relative=(root,file)=>path.relative(root,file).replaceAll("\\","/");
const inside=(root,file)=>{const base=path.resolve(root),target=path.resolve(base,file);if(!target.startsWith(`${base}${path.sep}`))throw new Error("review path escapes checkout");for(let current=target;current!==base;current=path.dirname(current)){try{if(fs.lstatSync(current).isSymbolicLink())throw new Error("review path crosses a link");}catch(error){if(error.code!=="ENOENT")throw error;}}return target;};
const finite=value=>Number.isFinite(Number(value))&&Number(value)>=0?Number(value):null;
const median=values=>{if(!values.length)return null;const sorted=[...values].sort((a,b)=>a-b);return (sorted[Math.floor((sorted.length-1)/2)]+sorted[Math.floor(sorted.length/2)])/2;};
const comparableCount=(prior,current)=>prior==null||current==null?prior==null&&current==null:Number.isFinite(Number(prior))&&Number(prior)>=Number(current);
export function stageWorkComparable(prior,current){
  return ["total","fresh"].every(key=>comparableCount(prior.workUnits?.[key],current.workUnits?.[key]))
    && comparableCount(prior.provider?.calls,current.provider?.calls)
    && comparableCount(prior.modelCalls,current.modelCalls);
}
export function stageTrend(current,prior){
  const comparable=prior.filter(row=>row.status==="completed"&&stageWorkComparable(row,current)).sort((a,b)=>Date.parse(a.endedAt)-Date.parse(b.endedAt));
  const baseline=comparable.filter(row=>finite(row.wallMs)!==null).sort((a,b)=>a.wallMs-b.wallMs)[0]||null;
  const lastFive=[...comparable.slice(-4),current];
  const monotonic=lastFive.length===5&&lastFive.every((row,index)=>index===0||row.wallMs>lastFive[index-1].wallMs);
  const slower=!!baseline&&current.wallMs>baseline.wallMs*1.25;
  const frameShares=rows=>{const shares=new Map();for(const row of rows||[])shares.set(row.location,Math.max(shares.get(row.location)||0,row.share));return shares;};
  const old=frameShares(baseline?.profile?.summary?.topInclusive),now=frameShares(current.profile?.summary?.topInclusive);
  const hotspots=[...now].map(([location,share])=>({location,share,baselineShare:old.get(location)||0,shareGrowth:share-(old.get(location)||0)})).filter(row=>row.shareGrowth>0).sort((a,b)=>b.shareGrowth-a.shareGrowth).slice(0,5);
  return {baselineRunId:baseline?.runId||null,baselineMs:baseline?.wallMs??null,comparableRuns:comparable.length,monotonic,slower,hotspots};
}

function processRows(){
  return new Promise(resolve=>{
    const windows=process.platform==="win32";
    const command=windows?"powershell.exe":"ps";
    const args=windows?["-NoProfile","-NonInteractive","-Command","Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CreationDate,UserModeTime,KernelModeTime,WorkingSetSize | ConvertTo-Json -Compress"]:["-eo","pid=,ppid=,time=,rss="];
    execFile(command,args,{windowsHide:true,timeout:15000,maxBuffer:8*1024*1024},(error,stdout)=>{
      if(error)return resolve([]);
      try{
        if(windows){const parsed=JSON.parse(stdout);resolve((Array.isArray(parsed)?parsed:[parsed]).map(row=>({pid:Number(row.ProcessId),ppid:Number(row.ParentProcessId),identity:String(row.CreationDate||row.ProcessId),cpuMs:(Number(row.UserModeTime||0)+Number(row.KernelModeTime||0))/10000,rssBytes:Number(row.WorkingSetSize||0)})));}
        else resolve(stdout.trim().split(/\r?\n/).map(line=>{const match=line.trim().match(/^(\d+)\s+(\d+)\s+([\d:-]+)\s+(\d+)$/);if(!match)return null;const [dayPart,timePart]=match[3].includes("-")?match[3].split("-"):["0",match[3]];const parts=timePart.split(":").map(Number);return {pid:Number(match[1]),ppid:Number(match[2]),identity:match[1],cpuMs:(Number(dayPart)*86400+parts.reduce((n,v)=>n*60+v,0))*1000,rssBytes:Number(match[4])*1024};}).filter(Boolean));
      }catch{resolve([]);}
    });
  });
}
export function createStageResourceSampler(rootPid,{intervalMs=10000,readRows=processRows}={}){
  const known=new Set([rootPid]),cpuByProcess=new Map();let peakRssBytes=0,busy=false,observed=false;
  async function sample(){
    if(busy)return;busy=true;
    try{
      const rows=await readRows();if(rows.some(row=>row.pid===rootPid))observed=true;let changed=true;
      while(changed){changed=false;for(const row of rows)if(known.has(row.ppid)&&!known.has(row.pid)){known.add(row.pid);changed=true;}}
      let currentRss=0;
      for(const row of rows)if(known.has(row.pid)){
        currentRss+=finite(row.rssBytes)||0;
        const key=`${row.pid}:${row.identity}`;
        cpuByProcess.set(key,Math.max(cpuByProcess.get(key)||0,finite(row.cpuMs)||0));
      }
      peakRssBytes=Math.max(peakRssBytes,currentRss);
    }finally{busy=false;}
  }
  const timer=setInterval(()=>{void sample();},intervalMs);
  const first=setTimeout(()=>{void sample();},0);
  // W575: the 5-minute stage check-in reads the live process-tree CPU without stopping the sampler.
  return {sample,snapshot(){return {cpuMs:observed?[...cpuByProcess.values()].reduce((n,value)=>n+value,0):null,observed};},stop(){clearTimeout(first);clearInterval(timer);return {rootCpuMs:observed?[...cpuByProcess].filter(([key])=>key.startsWith(`${rootPid}:`)).reduce((n,[,value])=>n+value,0):null,childCpuMs:observed?[...cpuByProcess].filter(([key])=>!key.startsWith(`${rootPid}:`)).reduce((n,[,value])=>n+value,0):null,peakRssBytes:peakRssBytes||null,cpuTreeObserved:observed};}};
}

export function profileDirectory(root,episode,stage){
  if(!EPISODE.test(episode)||!STAGE.test(stage))throw new Error("invalid profile identity");
  return inside(root,`build/runtime/stage_profiles/${episode}/${stage}`);
}
function frameLocation(root,frame){
  const raw=String(frame?.url||"").split(/[?#]/,1)[0];
  let label="unknown";
  if(raw.startsWith("node:"))label=raw;
  else if(raw.startsWith("file:")){
    try{const file=decodeURIComponent(new URL(raw).pathname).replace(/^\/([a-zA-Z]:\/)/,"$1");const full=path.resolve(file);label=full.startsWith(`${path.resolve(root)}${path.sep}`)?relative(root,full):path.basename(full);}catch{label="external";}
  }else if(raw&&!path.isAbsolute(raw)&&!path.win32.isAbsolute(raw)&&!raw.replaceAll("\\","/").split("/").includes("..")&&!raw.includes("://"))label=raw.replaceAll("\\","/");
  else if(raw)label=path.basename(raw);
  return redactSecretText(`${label}:${Math.max(0,Number(frame?.lineNumber??-1)+1)}`,{root});
}
export function summarizeCpuProfile(profile,{root=process.cwd(),limit=8}={}){
  if(!profile||!Array.isArray(profile.nodes)||!Array.isArray(profile.samples))throw new Error("CPU profile is malformed");
  const nodes=new Map(profile.nodes.map(node=>[node.id,node]));
  const parents=new Map();for(const node of profile.nodes){if(node.parent!=null)parents.set(node.id,node.parent);for(const child of node.children||[])parents.set(child,node.id);}
  const counts=new Map();const inclusive=new Map();
  const usable=profile.samples.filter(id=>!new Set(["(idle)","(program)","(root)"]).has(nodes.get(id)?.callFrame?.functionName));
  for(const id of usable){
    const node=nodes.get(id);if(!node)continue;
    counts.set(id,(counts.get(id)||0)+1);
    const seen=new Set();let current=node;
    while(current&&!seen.has(current.id)){seen.add(current.id);inclusive.set(current.id,(inclusive.get(current.id)||0)+1);current=nodes.get(parents.get(current.id));}
  }
  const total=usable.length;
  const top=(map)=>[...map].filter(([id])=>!new Set(["(idle)","(program)","(root)"]).has(nodes.get(id)?.callFrame?.functionName)).map(([id,count])=>({location:frameLocation(root,nodes.get(id)?.callFrame),samples:count,share:total?count/total:0})).sort((a,b)=>b.samples-a.samples||a.location.localeCompare(b.location)).slice(0,limit);
  return {samples:total,topSelf:top(counts),topInclusive:top(inclusive)};
}
export function readProfileSummary(root,episode,stage,runId){
  profileDirectory(root,episode,stage);
  if(!safeId(runId))throw new Error("invalid profile run ID");
  const exact=inside(root,`build/runtime/stage_profiles/${episode}/${stage}/${runId}.cpuprofile`);
  const file=exact;
  if(!fs.existsSync(file))return {path:null,summary:{samples:0,topSelf:[],topInclusive:[]},status:"missing"};
  try{
    const original=readJson(file);
    const sanitized={startTime:original.startTime,endTime:original.endTime,nodes:original.nodes?.map(node=>({id:node.id,callFrame:{functionName:redactSecretText(String(node.callFrame?.functionName||""),{root}),scriptId:String(node.callFrame?.scriptId||"0"),url:frameLocation(root,node.callFrame).replace(/:\d+$/,""),lineNumber:node.callFrame?.lineNumber??-1,columnNumber:node.callFrame?.columnNumber??-1},hitCount:node.hitCount??0,...(node.parent!=null?{parent:node.parent}:{}),...(Array.isArray(node.children)?{children:node.children}:{})})),samples:original.samples,timeDeltas:original.timeDeltas};
    const summary=summarizeCpuProfile(sanitized,{root});
    const temporary=`${file}.${process.pid}.tmp`;fs.writeFileSync(temporary,JSON.stringify(sanitized));renameWithRetry(temporary,file,{removeSourceOnFailure:true});
    return {path:relative(root,file),summary,status:"complete"};
  }
  catch{try{fs.rmSync(file,{force:true});fs.rmSync(`${file}.${process.pid}.tmp`,{force:true});}catch{}return {path:null,summary:{samples:0,topSelf:[],topInclusive:[]},status:"malformed"};}
}
export function retainProfiles(root,episode,stage,keep=KEEP_PROFILES){
  profileDirectory(root,episode,stage);
  const base=inside(root,"build/runtime/stage_profiles");if(!fs.existsSync(base))return;
  const files=[];
  for(const folder of fs.readdirSync(base,{withFileTypes:true}).filter(row=>row.isDirectory()&&!row.isSymbolicLink()&&EPISODE.test(row.name))){
    const dir=inside(root,path.join("build/runtime/stage_profiles",folder.name,stage));if(!fs.existsSync(dir)||!fs.lstatSync(dir).isDirectory())continue;
    for(const row of fs.readdirSync(dir,{withFileTypes:true}).filter(item=>item.isFile()&&!item.isSymbolicLink()&&item.name.endsWith(".cpuprofile"))){const file=path.join(dir,row.name);files.push({file,mtime:fs.statSync(file).mtimeMs});}
  }
  files.sort((a,b)=>b.mtime-a.mtime);
  for(const row of files.slice(keep))fs.rmSync(row.file);
}
function historyRoots(root){
  const roots=new Set([path.resolve(root)]);
  for(let parent=path.resolve(root),depth=0;depth<4;depth++,parent=path.dirname(parent)){
    const channels=path.join(parent,"channels");
    if(!fs.existsSync(channels)||!fs.lstatSync(channels).isDirectory()||fs.lstatSync(channels).isSymbolicLink())continue;
    for(const row of fs.readdirSync(channels,{withFileTypes:true})){
      if(!row.isDirectory()||row.isSymbolicLink())continue;
      const project=path.join(channels,row.name);
      if(fs.existsSync(path.join(project,"build/channel_project.json")))roots.add(project);
    }
  }
  return [...roots];
}
function history(root,stage,currentRunId){
  const records=[];
  for(const project of historyRoots(root)){
    const base=path.join(project,"build/runtime/stage_wallclock_reviews");if(!fs.existsSync(base))continue;
    for(const episode of fs.readdirSync(base,{withFileTypes:true}).filter(row=>row.isDirectory()&&EPISODE.test(row.name))){
      const dir=path.join(base,episode.name,stage);if(!fs.existsSync(dir))continue;
      for(const row of fs.readdirSync(dir,{withFileTypes:true}).filter(x=>x.isFile()&&x.name.endsWith(".json"))){try{const record=readJson(path.join(dir,row.name));if(record.runId!==currentRunId&&record.status==="completed"&&finite(record.wallMs)!==null)records.push(record);}catch{}}
    }
  }
  return records;
}
function phaseRows(root,episode,stage,runId){
  const file=inside(root,`build/runtime/stage_timing/${episode}.jsonl`);if(!fs.existsSync(file))return [];
  return fs.readFileSync(file,"utf8").split(/\r?\n/).filter(Boolean).flatMap(line=>{try{const row=JSON.parse(line);return row.stage===stage&&row.runId===runId&&row.phase&&finite(row.durationMs)!==null?[{phase:/^[a-zA-Z0-9_.:-]{1,80}$/.test(String(row.phase))?String(row.phase):"unknown",durationMs:row.durationMs}]:[];}catch{return [];}});
}
export function reviewVerdict({wallMs,budgetMs,medianMs,profile,workUnits=null,previous=[]}){
  const top=profile?.topSelf?.[0];
  const growing=top&&workUnits?.total>0&&previous.some(row=>row.workUnits?.total>0&&row.workUnits.total<workUnits.total&&row.profile?.summary?.topSelf?.some(frame=>frame.location===top.location&&frame.share<top.share));
  if(top&&(top.share>0.25||growing))return "CPU_BOUND_HOTSPOT";
  if(wallMs>budgetMs)return "OVER_TARGET";
  if(medianMs!==null&&wallMs>medianMs*1.2)return "SLOWER_THAN_HISTORY";
  return "OK";
}
function queueWorkItem(root,record){
  const top=record.trend?.hotspots?.[0]?.location||record.profile.summary.topSelf[0]?.location||"stage-total";
  const key=crypto.createHash("sha256").update(`${record.stage}:${top}`).digest("hex").slice(0,16);
  const dir=inside(root,fs.existsSync(path.join(root,"plan","tools"))?"plan/orders/auto":"build/runtime/repair_queue/stage_wallclock");fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,`stage-wallclock-${record.stage}-${key}.json`);
  const evidence={schemaVersion:1,kind:"stage-speed-up",repairType:record.verdict==="OVER_TARGET"?"STAGE_OVER_TARGET":"STAGE_SPEED_REVIEW",status:"queued",stage:record.stage,episode:record.episode,hotspot:top,latestReview:record.reviewPath,verdict:record.verdict,wallMs:record.wallMs,budgetMs:record.budgetMs,history:record.history,trend:record.trend,workUnits:record.workUnits,profile:record.profile.summary};
  fs.writeFileSync(file,`${JSON.stringify(evidence,null,2)}\n`);
  return relative(root,file);
}
export function writeStageWallclockReview({root=process.cwd(),episode,stage,runId,status,startedAt,endedAt,processCpuMs=null,peakRssBytes=null,workUnits=null,provider=null,modelCalls=null,profile=null}={}){
  if(!EPISODE.test(episode)||!STAGE.test(stage)||!safeId(runId)||!Number.isFinite(Date.parse(startedAt))||!Number.isFinite(Date.parse(endedAt)))throw new Error("invalid wall-clock review identity");
  const wallMs=Math.max(0,Date.parse(endedAt)-Date.parse(startedAt));
  const prior=history(root,stage,runId),durations=prior.map(row=>row.wallMs),medianMs=median(durations),bestMs=durations.length?Math.min(...durations):null;
  const budgetMs=readJson(inside(root,"build/config/duration_budgets.json")).stages?.[stage]?.budgetMs;
  if(!Number.isSafeInteger(budgetMs)||budgetMs<=0)throw new Error("duration budget missing for stage");
  const profileData=profile||readProfileSummary(root,episode,stage,runId);
  const reviewPath=`build/runtime/stage_wallclock_reviews/${episode}/${stage}/${runId}.json`;
  const rateEvents=rateLimitEventsBetween(root,Date.parse(startedAt),Date.parse(endedAt)+1);
  const byKind={};for(const event of rateEvents)byKind[event.kind]=(byKind[event.kind]||0)+1;
  const record={schemaVersion:"StageWallclockReviewV1",episode,stage,runId,status,startedAt,endedAt,wallMs,processCpuMs:finite(processCpuMs),waitMs:finite(processCpuMs)===null?null:wallMs-processCpuMs,peakRssBytes:finite(peakRssBytes),phases:phaseRows(root,episode,stage,runId),workUnits:workUnits||{fresh:null,reused:null,failed:null,total:null},provider:provider||{calls:null,latencyMs:null},modelCalls:modelCalls??null,profile:profileData,history:{completedRuns:prior.length,medianMs,bestMs},budgetMs,verdict:null,reviewPath,workItemPath:null,rateLimits:{events:rateEvents.length,byKind}};
  record.trend=stageTrend(record,prior);
  record.verdict=record.trend.slower||record.trend.monotonic?"SLOWER_FOR_SAME_WORK":reviewVerdict({wallMs,budgetMs,medianMs,profile:profileData.summary,workUnits:record.workUnits,previous:prior});
  // W541: a reuse defect in this run (over-broad identity, untraceable input, undeclared path) outranks the timing verdict.
  record.reuseAudit=readStageReuseAudits({root,episode,stageId:stage,since:startedAt}).map(({classification,component,defect})=>({classification,component,defect}));
  if(record.reuseAudit.some(row=>row.defect))record.verdict="REUSE_DEFECT";
  if(record.verdict==="OK"&&record.rateLimits.events>0)record.verdict="RATE_LIMIT_DEFECT";
  if(record.verdict!=="OK"){
    const top=record.trend.hotspots[0]?.location||record.profile.summary.topSelf[0]?.location||"stage-total";
    const key=crypto.createHash("sha256").update(`${record.stage}:${top}`).digest("hex").slice(0,16);
    record.workItemPath=`${fs.existsSync(path.join(root,"plan","tools"))?"plan/orders/auto":"build/runtime/repair_queue/stage_wallclock"}/stage-wallclock-${stage}-${key}.json`;
  }
  const errors=validate(record,schema);if(errors.length)throw new Error(`wall-clock review is invalid: ${errors.join("; ")}`);
  if(record.workItemPath)queueWorkItem(root,record);
  const file=inside(root,reviewPath);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`${JSON.stringify(record,null,2)}\n`);
  retainProfiles(root,episode,stage);
  return record;
}
export function summarizeStageTrends(root=process.cwd(),limit=5){
  if(!Number.isSafeInteger(limit)||limit<1)throw new Error("summary limit must be positive");
  const lines=[];
  for(let n=0;n<=13;n++){
    const stage=`P${String(n).padStart(2,"0")}`;
    const runs=history(root,stage,"").sort((a,b)=>Date.parse(a.endedAt)-Date.parse(b.endedAt));
    if(!runs.length)continue;
    lines.push(`${stage}:`);
    for(const run of runs.slice(-limit)){
      const trend=stageTrend(run,runs.filter(row=>Date.parse(row.endedAt)<Date.parse(run.endedAt)));
      lines.push(`  ${run.episode} ${run.runId} ${run.wallMs}ms baseline=${trend.baselineMs??"none"}ms verdict=${trend.slower||trend.monotonic?"SLOWER_FOR_SAME_WORK":run.verdict} monotonic=${trend.monotonic}`);
    }
  }
  return lines.join("\n")||"No completed stage reviews.";
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href&&process.argv.includes("--summary")){
  const arg=name=>{const index=process.argv.indexOf(name);return index<0?null:process.argv[index+1];};
  const root=arg("--root")||process.cwd(),limit=Number(arg("--last")||5);
  console.log(`${summarizeStageTrends(root,limit)}\nShips:\n${summarizeShipTrends(root,limit,arg("--channel-root"))}`);
}
