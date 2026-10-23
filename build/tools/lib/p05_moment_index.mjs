// W510: moment-level indexing of long source videos for P05 (pick the right few seconds, not the whole file).
// One ffmpeg pass detects scene cuts and writes one scaled keyframe per scene; the result is cached by source content
// hash in the episode media CAS, so reruns never re-detect. Scenes are judged against the shot visualPlan in batched
// vision calls (media-triage-visual route) and the judgement is cached too. P10 reads the recorded moments through
// momentOffsetsForGraph and binds the best moment start as the video source offset (same field fair-use windows use).
import crypto from "node:crypto";
import fs from "node:fs";
import {Worker} from "node:worker_threads";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";

const HASH=/^[a-f0-9]{64}$/;
const hash=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const digest=value=>hash(JSON.stringify(canonical(value)));
const fail=(code,message)=>Object.assign(new Error(message),{code});
export const MOMENT_RECIPE_VERSION="p05-scenes-v2";
const POLICY_INTEGERS=["minimumDurationMs","minimumSceneMs","keyframeLongEdge","momentWindowMs","continuationScoreDrop","maximumScenes","judgeBatchSize","maximumMoments"];

/** Engine policy beside this module (not the project root), so a missing file fails closed in every checkout. */
export const MOMENT_POLICY_FILE=fileURLToPath(new URL("../../config/p05_moment_index.json",import.meta.url));
export function loadMomentPolicy(){
  const policy=JSON.parse(fs.readFileSync(MOMENT_POLICY_FILE,"utf8"));
  const integers=POLICY_INTEGERS.every(key=>Number.isSafeInteger(policy[key]));
  if(policy.schemaVersion!==1||!integers||policy.minimumDurationMs<1000||!Number.isFinite(policy.sceneScoreThreshold)||policy.sceneScoreThreshold<=0||policy.sceneScoreThreshold>=1||policy.minimumSceneMs<0||policy.keyframeLongEdge>512||policy.keyframeLongEdge<64||policy.momentWindowMs<1000||policy.continuationScoreDrop<0||policy.continuationScoreDrop>100||policy.maximumScenes<1||policy.judgeBatchSize<1||policy.maximumMoments<1)throw fail("SCHEMA_MISMATCH","P05 moment index policy is invalid");
  return policy;
}
function streamHash(file){
  const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink())throw fail("TECHNICAL_REJECT","P05 moment source is not a regular file");
  const sum=crypto.createHash("sha256"),buffer=Buffer.allocUnsafe(1<<20),fd=fs.openSync(file,"r");
  try{for(let read;(read=fs.readSync(fd,buffer,0,buffer.length,null))>0;)sum.update(buffer.subarray(0,read));}finally{fs.closeSync(fd);}
  return sum.digest("hex");
}
function casDirectory({root,episode,sourceHash,policy}){
  if(!/^EP\d{3,}$/.test(String(episode||""))||!HASH.test(String(sourceHash||"")))throw fail("MISSING_FIELD","P05 moment index needs episode and source hash");
  const base=path.resolve(root),cas=path.resolve(base,"videos",episode,"_work","cas","moments");
  fs.mkdirSync(cas,{recursive:true});
  const realBase=fs.realpathSync(base),realCas=fs.realpathSync(cas);
  if(realCas!==path.resolve(realBase,path.relative(base,cas))||!realCas.startsWith(`${realBase}${path.sep}`))throw fail("TECHNICAL_REJECT","P05 moment CAS escapes transient episode storage");
  return path.join(cas,hash(JSON.stringify({sourceHash,policy:canonical(policy),recipeVersion:MOMENT_RECIPE_VERSION})));
}
const frameName=index=>`${String(index).padStart(4,"0")}.jpg`;
function readIndex(dir,sourceHash,policy){
  try{
    const row=JSON.parse(fs.readFileSync(path.join(dir,"index.json"),"utf8"));
    if(row.schemaVersion!==1||row.sourceHash!==sourceHash||row.recipeVersion!==MOMENT_RECIPE_VERSION||JSON.stringify(canonical(row.policy))!==JSON.stringify(canonical(policy))||!Array.isArray(row.scenes)||!row.scenes.length)return null;
    for(const [index,scene] of row.scenes.entries()){
      const file=path.join(dir,frameName(index)),stat=fs.lstatSync(file);
      if(!stat.isFile()||stat.isSymbolicLink()||!Number.isSafeInteger(scene.startMs)||!Number.isSafeInteger(scene.endMs)||scene.endMs<=scene.startMs||!HASH.test(scene.imageSha256)||hash(fs.readFileSync(file))!==scene.imageSha256)return null;
    }
    return row;
  }catch{return null;}
}
function writeAtomic(file,text){const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,text,{flag:"wx"});fs.renameSync(temp,file);}

/** One ffmpeg decode: downscale, select scene cuts, and emit the scaled keyframes. Cached by source content hash. */
export function indexVideoScenes({root,episode,file,sourceHash,durationMs,policy=loadMomentPolicy(),spawn=spawnSync,ffmpegPath=null}={}){
  if(!HASH.test(String(sourceHash||""))||!Number.isSafeInteger(durationMs)||durationMs<=policy.minimumDurationMs)throw fail("MISSING_FIELD","P05 scene index requires a measured long video");
  const dir=casDirectory({root,episode,sourceHash,policy}),cached=readIndex(dir,sourceHash,policy);
  if(cached)return {...cached,dir,reused:true};
  const temp=`${dir}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.mkdirSync(temp,{recursive:true});
  try{
    const edge=policy.keyframeLongEdge,filter=`scale=${edge}:${edge}:force_original_aspect_ratio=decrease:flags=bilinear,select='eq(n,0)+gt(scene,${policy.sceneScoreThreshold})',showinfo`;
    const result=spawn(ffmpegPath||resolveHyperframesBinaries().ffmpegPath,["-hide_banner","-loglevel","info","-i",file,"-an","-sn","-vf",filter,"-fps_mode","vfr","-q:v","4",path.join(temp,"%04d.jpg")],{cwd:root,shell:false,windowsHide:true,encoding:"utf8",timeout:600000,maxBuffer:64*1024*1024});
    if(result.error||result.status!==0)throw fail("RENDER_FAILURE","P05 scene detection and keyframe extraction failed");
    const times=[...String(result.stderr||"").matchAll(/showinfo[^\r\n]*\bn:\s*\d+[^\r\n]*\bpts_time:\s*(-?[\d.]+)/g)].map(match=>Math.max(0,Math.round(Number(match[1])*1000)));
    const files=fs.readdirSync(temp).filter(name=>/^\d{4}\.jpg$/.test(name)).sort();
    if(!times.length||times.length!==files.length||times.some((time,i)=>!Number.isSafeInteger(time)||i>0&&time<=times[i-1]))throw fail("TECHNICAL_REJECT","P05 scene timestamps do not match the extracted keyframes");
    // A scene's interval runs to the next detected cut, including any cut that is later discarded as too short.
    const all=times.map((startMs,i)=>({name:files[i],startMs,endMs:Math.min(durationMs,i+1<times.length?times[i+1]:durationMs)})).filter(scene=>scene.startMs<durationMs&&scene.endMs>scene.startMs);
    if(!all.length)throw fail("TECHNICAL_REJECT","P05 detected no usable scene");
    let kept=all.filter(scene=>scene.endMs-scene.startMs>=policy.minimumSceneMs);if(!kept.length)kept=[all.reduce((a,b)=>b.endMs-b.startMs>a.endMs-a.startMs?b:a)];
    if(kept.length>policy.maximumScenes)kept=[...kept].sort((a,b)=>(b.endMs-b.startMs)-(a.endMs-a.startMs)||a.startMs-b.startMs).slice(0,policy.maximumScenes).sort((a,b)=>a.startMs-b.startMs);
    const final=`${temp}.final`;fs.mkdirSync(final);
    const scenes=kept.map((scene,i)=>{const bytes=fs.readFileSync(path.join(temp,scene.name));fs.writeFileSync(path.join(final,frameName(i)),bytes);return {startMs:scene.startMs,endMs:scene.endMs,imageSha256:hash(bytes)};});
    fs.rmSync(temp,{recursive:true,force:true});fs.renameSync(final,temp);
    const row={schemaVersion:1,recipeVersion:MOMENT_RECIPE_VERSION,sourceHash,policy:canonical(policy),scenes};
    fs.writeFileSync(path.join(temp,"index.json"),`${JSON.stringify(row)}\n`);
    if(fs.existsSync(dir)){const current=readIndex(dir,sourceHash,policy);if(current)return {...current,dir,reused:true};fs.rmSync(dir,{recursive:true,force:true});}
    fs.renameSync(temp,dir);return {...row,dir,reused:false};
  }finally{for(const leftover of [temp,`${temp}.final`])if(fs.existsSync(leftover))fs.rmSync(leftover,{recursive:true,force:true});}
}

/** Keep ffmpeg's synchronous scene scan off the stage event loop so other requirements can advance. */
export function indexVideoScenesConcurrent(options){return new Promise((resolve,reject)=>{
  const worker=new Worker(`const {parentPort,workerData}=require('node:worker_threads');import(workerData.module).then(({indexVideoScenes})=>parentPort.postMessage({value:indexVideoScenes(workerData.options)})).catch(error=>parentPort.postMessage({error:{code:error.code||'RENDER_FAILURE',message:String(error.message||'scene index failed')}}));`,{eval:true,workerData:{module:import.meta.url,options}});
  worker.once("message",message=>message.error?reject(Object.assign(new Error(message.error.message),{code:message.error.code})):resolve(message.value));
  worker.once("error",reject);worker.once("exit",code=>{if(code!==0)reject(fail("RENDER_FAILURE","P05 scene index worker exited unexpectedly"));});
});}

const shotOf=requirement=>{const plan=requirement?.visualPlan;return plan?{idealShot:plan.idealShot,subject:plan.subject,place:plan.place,era:plan.era,mustShow:plan.mustShow,mustAvoid:plan.mustAvoid,visualRole:plan.visualRole}:{context:requirement?.context||null,purpose:requirement?.purpose||null};};
const SYSTEM_TEXT="Observe each attached scene image. Return strict JSON {scenes:[{index,score,caption}]} with every requested index once, in order. Base scores on visible shot fit only.";
const validScores=(parsed,indexes)=>Array.isArray(parsed?.scenes)&&parsed.scenes.length===indexes.length&&parsed.scenes.every((row,i)=>row?.index===indexes[i]&&Number.isInteger(row.score)&&row.score>=0&&row.score<=100&&typeof row.caption==="string"&&row.caption.length<=160);

/** Merge adjacent well-scoring scenes into one window, then pick non-overlapping windows best first. */
export function selectMoments({scenes,scores,policy,durationMs}){
  const windows=scenes.map((scene,i)=>{
    let end=scene.endMs,j=i;
    while(end-scene.startMs<policy.momentWindowMs&&j+1<scenes.length&&scenes[j+1].startMs===end&&scores[j+1].score>=scores[i].score-policy.continuationScoreDrop){j++;end=scenes[j].endMs;}
    return {startMs:scene.startMs,endMs:Math.min(end,scene.startMs+policy.momentWindowMs,durationMs),score:scores[i].score,caption:scores[i].caption};
  }).filter(row=>row.endMs>row.startMs).sort((a,b)=>b.score-a.score||a.startMs-b.startMs);
  const chosen=[];for(const row of windows){if(chosen.length>=policy.maximumMoments)break;if(chosen.every(item=>row.endMs<=item.startMs||row.startMs>=item.endMs))chosen.push(row);}
  return chosen;
}

export async function judgeVideoMoments({context,requirement,file,sourceHash,durationMs,transport=null,policy=loadMomentPolicy(),indexScenes=indexVideoScenes}={}){
  const options={root:context.root,episode:context.episode,file,sourceHash,durationMs,policy};
  const index=await (indexScenes===indexVideoScenes?indexVideoScenesConcurrent(options):indexScenes(options));
  const shot=shotOf(requirement),imageHashes=index.scenes.map(row=>row.imageSha256);
  const judgementKey=digest({sourceHash,recipeVersion:MOMENT_RECIPE_VERSION,policy,shot,imageHashes}),judgementFile=path.join(index.dir,`judgement-${judgementKey}.json`);
  let judged=null;
  try{const row=JSON.parse(fs.readFileSync(judgementFile,"utf8"));if(row.judgementKey===judgementKey&&validScores({scenes:row.scores},index.scenes.map((_,i)=>i)))judged=row;}catch{/* absent or stale: judge again */}
  const judgementReused=Boolean(judged);
  if(!judged){
    const scores=[];let model=null,requestId=null;
    for(let first=0;first<index.scenes.length;first+=policy.judgeBatchSize){
      const indexes=index.scenes.map((_,i)=>i).slice(first,first+policy.judgeBatchSize);
      const media=indexes.map(i=>({mimeType:"image/jpeg",base64:fs.readFileSync(path.join(index.dir,frameName(i))).toString("base64")}));
      const userText=JSON.stringify(canonical({shot,images:indexes.map(i=>({index:i,startMs:index.scenes[i].startMs,endMs:index.scenes[i].endMs,sha256:index.scenes[i].imageSha256})),instruction:"Score each actual scene image against the shot. Return every requested index in order with integer score 0-100 and a visible-facts caption of at most 160 characters. Do not infer unseen facts or select media."}));
      const response=typeof transport==="function"?await transport({task:"media-triage-visual",userText,media,context}):await (await import("./llm_client.mjs")).runLlmTask(context.root,"media-triage-visual",{episode:context.episode,requestId:`p05-moments-${digest({sourceHash,requirementId:requirement?.opportunityId||null,images:indexes.map(i=>imageHashes[i])}).slice(0,24)}`,systemText:SYSTEM_TEXT,userText,media,jsonMode:true,transmissionPurpose:"candidate-triage"});
      if(response?.fallback||typeof response?.text!=="string")throw fail("TRANSPORT_FAILURE","P05 moment judge returned no model text");
      let parsed;try{parsed=JSON.parse(response.text);}catch{throw fail("SCHEMA_MISMATCH","P05 moment judge returned malformed JSON");}
      if(!validScores(parsed,indexes))throw fail("SCHEMA_MISMATCH","P05 moment judge omitted or malformed a scene");
      scores.push(...parsed.scenes.map(row=>({index:row.index,score:row.score,caption:row.caption})));
      model=String(response.authoredBy?.model||response.routeProvenance?.requestedModel||model||"gemma-4-26b-a4b-it");requestId=response.requestId||requestId;
    }
    judged={schemaVersion:1,judgementKey,scores,model,requestId};
    writeAtomic(judgementFile,`${JSON.stringify(judged)}\n`);
  }
  const moments=selectMoments({scenes:index.scenes,scores:judged.scores,policy,durationMs});
  if(!moments.length)throw fail("TECHNICAL_REJECT","P05 moment judge produced no usable moment");
  const best=moments[0],bestScene=index.scenes.find(row=>row.startMs===best.startMs);
  const assessment={schemaVersion:"VisualAssessmentV1",verdict:best.score>=70?"MATCH":best.score>=40?"PARTIAL":"UNVIEWABLE",score:best.score,caption:best.caption,shotScale:null,violated:[],imageSha256:bestScene.imageSha256,model:judged.model||"gemma-4-26b-a4b-it",requestId:judged.requestId||null};
  return {moments,assessment,momentIndex:{status:"INDEXED",sourceSha256:sourceHash,durationMs,sceneCount:index.scenes.length,reason:null},indexReused:index.reused,judgementReused};
}

/**
 * Visual-judge wrapper for P05. Long videos get a scene-level judgement (never MISMATCH: a low-scoring scene does not
 * prove the film lacks a matching moment); everything else, and any non-deferrable failure, uses the standard judge.
 * `state.result` carries the moments out; `state.deferred` carries a retryable error the caller must rethrow.
 */
export function createLongVideoVisualJudge({context,fallbackJudge,state,transport=null,policy=null}={}){
  return async function p05MomentAwareVisualJudge(args={}){
    const {candidate,requirement,file,mediaKind}=args,durationMs=Math.round(Number(candidate?.technical?.durationMs));
    const active=policy||loadMomentPolicy();
    const delegate=()=>(fallbackJudge?fallbackJudge(args):null);
    if(mediaKind!=="video"||!Number.isSafeInteger(durationMs)||durationMs<=active.minimumDurationMs||typeof file!=="string")return delegate();
    try{
      const sourceHash=streamHash(file),judged=await judgeVideoMoments({context,requirement,file,sourceHash,durationMs,transport,policy:active});
      state.result={moments:judged.moments,momentIndex:judged.momentIndex};return judged.assessment;
    }catch(error){
      if(["TRANSPORT_FAILURE","RATE_LIMIT","AUTH_UNAVAILABLE","QUOTA_EXHAUSTED","CAPABILITY_UNAVAILABLE"].includes(error?.code))state.deferred=error;
      else state.result={moments:[],momentIndex:{status:"UNAVAILABLE",sourceSha256:null,durationMs,sceneCount:0,reason:String(error?.code||"ERROR")}};
      return delegate();
    }
  };
}

/**
 * Source offsets for long-video nodes, shaped like excerptWindowsForGraph so the result can be passed to
 * buildPChapterInputIndex as `excerptWindows`. Existing entries (fair-use windows) win. Nodes of one candidate prefer
 * distinct moments of similar score; a node longer than every window starts at the best moment that still leaves enough source.
 */
export function momentOffsetsForGraph({renderGraph,assetManifest,checks,allocation,overlays,excerptWindows=new Map()}={}){
  const policy=loadMomentPolicy(),out=new Map(excerptWindows),assets=new Map((assetManifest?.assets||[]).map(row=>[row.assetId,row])),used=new Map();
  for(const node of renderGraph?.nodes||[]){
    if(out.has(node.nodeId))continue;
    const asset=assets.get(node.assetId);if(!asset||!(["video","open-video"].includes(asset.assetKind||asset.kind)))continue;
    const base=(allocation?.beats||[]).find(row=>row.beatId===node.beatId&&row.candidateId===asset.candidateId&&row.wordStartMs===node.wordStartMs);
    const overlay=(overlays?.overlays||[]).find(row=>row.selectedCandidateId===asset.candidateId&&row.beatId===node.beatId&&row.wordStartMs===node.wordStartMs);
    // F21 part B: a tracked overlay's keyframes are relative to the source moment its subject was grounded at (render t=0 = source
    // timeOffsetSec), so it must play from exactly there.
    if(overlay?.requiresTracking&&Number.isFinite(overlay.transformMapping?.timeOffsetSec)){const start=Math.round(overlay.transformMapping.timeOffsetSec*1000),span=node.wordEndMs-node.wordStartMs;out.set(node.nodeId,{sourceOffsetMs:start,sourceStartMs:start,sourceEndMs:start+span,score:null,source:"tracking-anchor"});continue;}
    const ids=base?.opportunityIds||[overlay?.opportunityId].filter(Boolean),duration=node.wordEndMs-node.wordStartMs;
    if(!Number.isFinite(duration)||duration<=0)continue;
    const rows=(checks||[]).filter(row=>row.candidateId===asset.candidateId&&ids.includes(row.requirementId)&&row.decision==="ELIGIBLE_FOR_EDITORIAL_REVIEW"&&row.checkedPair?.sourceContentSha256===asset.sourceHash&&row.momentIndex?.status==="INDEXED"&&Array.isArray(row.moments));
    const sourceDurationMs=Math.max(0,...rows.map(row=>Number(row.momentIndex.durationMs)||0));
    const seen=new Set(),ranked=rows.flatMap(row=>row.moments).filter(row=>Number.isSafeInteger(row.startMs)&&Number.isSafeInteger(row.endMs)&&row.endMs>row.startMs&&!seen.has(`${row.startMs}:${row.endMs}`)&&seen.add(`${row.startMs}:${row.endMs}`)).sort((a,b)=>b.score-a.score||a.startMs-b.startMs);
    const fits=ranked.filter(row=>row.endMs-row.startMs>=duration);
    const pool=fits.length?fits:ranked.filter(row=>row.startMs+duration<=sourceDurationMs);
    const taken=used.get(asset.candidateId)||[],free=pool.filter(row=>taken.every(span=>row.startMs+duration<=span[0]||row.startMs>=span[1]));
    // Variety never costs relevance: a fresh moment is used only when it scores within the continuation margin of the best.
    const pick=free.length&&free[0].score>=pool[0].score-policy.continuationScoreDrop?free[0]:pool[0];
    if(!pick)continue;
    taken.push([pick.startMs,pick.startMs+duration]);used.set(asset.candidateId,taken);
    out.set(node.nodeId,{sourceOffsetMs:pick.startMs,sourceStartMs:pick.startMs,sourceEndMs:Math.max(pick.endMs,pick.startMs+duration),score:pick.score,source:"p05-moment"});
  }
  return out;
}

/**
 * W711 (2026-10-23): the source spans a requirement's own eligible pair check approved for a candidate: its recorded P05 moments,
 * merged where they touch. null when the check carries no scene index (the pair was judged on the clip as a whole, the same
 * standard a single unindexed node plays under). [] when no eligible check exists, so nothing is approved.
 */
export function approvedSourceSpans({checks=[],candidateId,requirementIds=[],sourceHash}={}){
  const rows=checks.filter(row=>row.candidateId===candidateId&&requirementIds.includes(row.requirementId)&&row.decision==="ELIGIBLE_FOR_EDITORIAL_REVIEW"&&(!sourceHash||!row.checkedPair?.sourceContentSha256||row.checkedPair.sourceContentSha256===sourceHash));
  if(!rows.length)return [];
  const indexed=rows.filter(row=>row.momentIndex?.status==="INDEXED"&&Array.isArray(row.moments));
  if(!indexed.length)return null;
  const spans=indexed.flatMap(row=>row.moments).filter(row=>Number.isSafeInteger(row.startMs)&&Number.isSafeInteger(row.endMs)&&row.endMs>row.startMs).map(row=>[row.startMs,row.endMs]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const merged=[];for(const span of spans){const last=merged.at(-1);if(last&&span[0]<=last[1])last[1]=Math.max(last[1],span[1]);else merged.push([...span]);}
  return merged;
}
