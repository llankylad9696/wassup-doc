#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";

const ROOT=process.cwd(),SOURCE=path.join(ROOT,"research","reference_videos"),OUT=path.join(SOURCE,"analysis");
const executable=(name,candidates)=>{
  const explicit=process.env[`${name.toUpperCase()}_PATH`];
  for(const candidate of [explicit,...candidates].filter(Boolean))if(fs.existsSync(candidate))return candidate;
  const probe=spawnSync(name,["-version"],{encoding:"utf8",windowsHide:true,shell:false});
  if(probe.status===0)return name;
  throw new Error(`${name} not found; set ${name.toUpperCase()}_PATH or install the project dependencies`);
};
const FFMPEG=executable("ffmpeg",[
  path.join(ROOT,"node_modules","ffmpeg-static","ffmpeg.exe"),
  path.join(ROOT,"..","node_modules","ffmpeg-static","ffmpeg.exe"),
  path.join(process.env.LOCALAPPDATA||"","Microsoft","WinGet","Links","ffmpeg.exe"),
]);
const FFPROBE=executable("ffprobe",[
  path.join(ROOT,"node_modules","ffprobe-static","bin","win32","x64","ffprobe.exe"),
  path.join(ROOT,"..","node_modules","ffprobe-static","bin","win32","x64","ffprobe.exe"),
  path.join(process.env.LOCALAPPDATA||"","Microsoft","WinGet","Links","ffprobe.exe"),
]);
const run=(command,args,{binary=false,maxBuffer=512*1024*1024}={})=>{
  const result=spawnSync(command,args,{cwd:ROOT,encoding:binary?null:"utf8",windowsHide:true,shell:false,maxBuffer});
  if(result.status!==0)throw new Error(`${path.basename(command)} failed: ${String(result.stderr||result.stdout||"").slice(-4000)}`);
  return result;
};
const percentile=(values,p)=>{if(!values.length)return 0;const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.min(sorted.length-1,Math.floor((sorted.length-1)*p))];};
const round=value=>Number(Number(value||0).toFixed(3));
const videos=fs.readdirSync(SOURCE,{withFileTypes:true}).filter(entry=>entry.isFile()&&entry.name.toLowerCase().endsWith(".mp4")).map(entry=>path.join(SOURCE,entry.name)).sort();
if(!videos.length)throw new Error(`no MP4 references found under ${SOURCE}`);
const onlyIndexPosition=process.argv.indexOf("--only-index"),onlyIndex=onlyIndexPosition>=0?Number(process.argv[onlyIndexPosition+1]):0;
if(onlyIndexPosition>=0&&(!Number.isInteger(onlyIndex)||onlyIndex<1||onlyIndex>videos.length))throw new Error(`--only-index must be 1-${videos.length}`);
const jobs=videos.map((file,index)=>({file,index})).filter(job=>!onlyIndex||job.index===onlyIndex-1);
fs.mkdirSync(OUT,{recursive:true});

const metricsFile=path.join(OUT,"reference_metrics.json");
let records=[];
if(fs.existsSync(metricsFile)){try{records=JSON.parse(fs.readFileSync(metricsFile,"utf8")).videos||[];}catch{}}
for(const {file,index} of jobs){
  const relativeFile=path.relative(ROOT,file).replaceAll("\\","/");
  records=records.filter(record=>record.file!==relativeFile);
  const slug=`${String(index+1).padStart(2,"0")}-${path.basename(file).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,70)}`;
  console.log(`[${index+1}/${videos.length}] ${path.basename(file)}`);
  const probe=JSON.parse(run(FFPROBE,["-v","error","-show_entries","format=duration,size,bit_rate:stream=index,codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels","-of","json",file]).stdout);
  const duration=Number(probe.format?.duration||0);
  // Windows are clamped to the real duration and merged before decoding. Unmerged, a video shorter
  // than ~180s produces overlapping windows (a 30s video yielded [0,90] AND [0,30]), which counted
  // the same seconds twice in sampledSeconds -- deflating estimatedCuts (cuts/210*duration for 30s
  // of footage) -- and counted the same cut once per overlapping window in perWindowShots, skewing
  // the average/median shot length.
  const rawWindows=[{start:0,length:Math.min(90,duration)},...[...new Set([0.25,0.5,0.75,1].map(fraction=>Math.max(0,Math.min(duration-60,duration*fraction))))].map(start=>({start,length:Math.min(60,duration-start)}))].filter(window=>window.length>0).sort((a,b)=>a.start-b.start);
  const sampleWindows=[];
  for(const window of rawWindows){
    const previous=sampleWindows[sampleWindows.length-1];
    if(previous&&window.start<=previous.start+previous.length)previous.length=Math.max(previous.length,window.start+window.length-previous.start);
    else sampleWindows.push({...window});
  }
  const cuts=[],decodeWarnings=[],successfulWindows=[];
  for(const window of sampleWindows){
    let sceneResult;
    try{sceneResult=run(FFMPEG,["-hide_banner","-nostats","-err_detect","ignore_err","-ss",String(window.start),"-t",String(window.length),"-i",file,"-an","-vf","scale=320:-2,select=gt(scene\\,0.30),showinfo","-f","null","-"]);}
    catch(error){decodeWarnings.push(`scene window ${round(window.start)}-${round(window.start+window.length)}s skipped: ${error.message.slice(-220)}`);continue;}
    successfulWindows.push(window);
    for(const match of String(sceneResult.stderr||"").matchAll(/pts_time:([0-9.]+)/g)){
      const timestamp=window.start+Number(match[1]);if(timestamp>window.start&&timestamp<window.start+window.length)cuts.push(timestamp);
    }
  }
  const dedupedCuts=[...new Map(cuts.map(value=>[value.toFixed(2),value])).values()];
  cuts.length=0;cuts.push(...dedupedCuts);
  cuts.sort((a,b)=>a-b);
  const sampledSeconds=successfulWindows.reduce((sum,window)=>sum+window.length,0);
  const perWindowShots=successfulWindows.flatMap(window=>{const local=cuts.filter(value=>value>window.start&&value<window.start+window.length),bounds=[window.start,...local,window.start+window.length];return bounds.slice(1).map((value,i)=>value-bounds[i]).filter(value=>value>0.02);});
  const hookCuts=cuts.filter(value=>value<=60),hookBounds=[0,...hookCuts,Math.min(duration,60)],hookShots=hookBounds.slice(1).map((value,i)=>value-hookBounds[i]).filter(value=>value>0.02);

  let pcm;
  try{pcm=run(FFMPEG,["-hide_banner","-loglevel","error","-err_detect","ignore_err","-i",file,"-vn","-ac","1","-ar","8000","-f","f32le","pipe:1"],{binary:true}).stdout;}
  catch(error){
    decodeWarnings.push(`full audio decode skipped: ${error.message.slice(-220)}`);
    try{pcm=run(FFMPEG,["-hide_banner","-loglevel","error","-t","300","-i",file,"-vn","-ac","1","-ar","8000","-f","f32le","pipe:1"],{binary:true}).stdout;}
    catch(fallbackError){decodeWarnings.push(`300s audio fallback also failed, audio metrics skipped: ${fallbackError.message.slice(-220)}`);pcm=Buffer.alloc(0);}
  }
  const samples=new Float32Array(pcm.buffer,pcm.byteOffset,Math.floor(pcm.byteLength/4)),windowSamples=800,rms=[];
  for(let offset=0;offset+windowSamples<=samples.length;offset+=windowSamples){
    let sum=0;for(let i=0;i<windowSamples;i++){const value=samples[offset+i];sum+=value*value;}rms.push(Math.sqrt(sum/windowSamples));
  }
  const medianRms=percentile(rms,0.5),onsets=rms.map((value,i)=>({time:i/10,strength:value-(i>=3?(rms[i-1]+rms[i-2]+rms[i-3])/3:value)}));
  const onsetFloor=percentile(onsets.map(item=>item.strength),0.99);
  const strongOnsets=onsets.filter(item=>item.strength>=onsetFloor&&item.strength>medianRms*0.18);
  const syncedCuts=cuts.filter(cut=>strongOnsets.some(onset=>Math.abs(onset.time-cut)<=0.25));

  const overviewPattern=path.join(OUT,`${slug}-overview-%02d.jpg`),overviewFile=overviewPattern.replace("%02d","01"),frameDir=path.join(OUT,`${slug}-overview-frames`);
  fs.rmSync(frameDir,{recursive:true,force:true});fs.mkdirSync(frameDir,{recursive:true});
  const overviewCount=20;
  const capturedFrames=[];
  for(let frameIndex=0;frameIndex<overviewCount;frameIndex++){
    const timestamp=Math.min(Math.max(0,duration-0.1),duration*(frameIndex+0.5)/overviewCount);
    const destination=path.join(frameDir,`frame-src-${String(frameIndex).padStart(3,"0")}.jpg`);
    try{run(FFMPEG,["-hide_banner","-loglevel","error","-y","-err_detect","ignore_err","-ss",String(timestamp),"-i",file,"-frames:v","1","-vf","scale=320:-2","-q:v","3",destination]);capturedFrames.push(destination);}
    catch(error){decodeWarnings.push(`overview frame at ${round(timestamp)}s skipped: ${error.message.slice(-180)}`);}
  }
  // capturedFrames is already in temporal order (frameIndex ascending); renumber
  // sequentially with no gaps so ffmpeg's frame-%03d.jpg glob for the tile step
  // still finds every frame while preserving chronological order.
  capturedFrames.forEach((src,i)=>{
    const dest=path.join(frameDir,`frame-${String(i).padStart(3,"0")}.jpg`);
    if(src!==dest)fs.renameSync(src,dest);
  });
  const writtenFrames=capturedFrames.length;
  if(writtenFrames)run(FFMPEG,["-hide_banner","-loglevel","error","-y","-framerate","1","-i",path.join(frameDir,"frame-%03d.jpg"),"-vf",`tile=5x${Math.ceil(writtenFrames/5)}:padding=4:margin=4`,"-frames:v","1","-q:v","3",overviewFile]);
  fs.rmSync(frameDir,{recursive:true,force:true});
  const hookPattern=path.join(OUT,`${slug}-hook-%02d.jpg`);
  run(FFMPEG,["-hide_banner","-loglevel","error","-y","-t",String(Math.min(90,duration)),"-i",file,"-vf","fps=1/3,scale=320:-2,tile=5x6:padding=4:margin=4","-fps_mode","vfr","-q:v","3",hookPattern]);

  records.push({
    file:relativeFile,
    durationSeconds:round(duration),
    bytes:Number(probe.format?.size||0),
    bitRate:Number(probe.format?.bit_rate||0),
    streams:probe.streams,
    decodeWarnings,
    edit:{
      threshold:0.30,
      sampledSeconds:round(sampledSeconds),
      sampledCuts:cuts.length,
      estimatedCuts:Math.round(cuts.length/Math.max(1,sampledSeconds)*duration),
      averageShotSeconds:round(perWindowShots.reduce((a,b)=>a+b,0)/Math.max(1,perWindowShots.length)),
      medianShotSeconds:round(percentile(perWindowShots,0.5)),
      p25ShotSeconds:round(percentile(perWindowShots,0.25)),
      p75ShotSeconds:round(percentile(perWindowShots,0.75)),
      first60Cuts:hookCuts.length,
      first60AverageShotSeconds:round(hookShots.reduce((a,b)=>a+b,0)/Math.max(1,hookShots.length)),
      sampledCutTimestampsSeconds:cuts.map(round),
    },
    audio:{
      analysisWindowSeconds:0.1,
      medianRms:round(medianRms),
      p95Rms:round(percentile(rms,0.95)),
      strongTransientCount:strongOnsets.length,
      cutsWithStrongTransient:syncedCuts.length,
      cutTransientShare:round(syncedCuts.length/Math.max(1,cuts.length)),
      topTransientTimestampsSeconds:[...strongOnsets].sort((a,b)=>b.strength-a.strength).slice(0,80).map(item=>round(item.time)).sort((a,b)=>a-b),
    },
    contactSheets:{
      overview:path.relative(ROOT,overviewPattern).replace("%02d","01").replaceAll("\\","/"),
      hook:path.relative(ROOT,hookPattern).replace("%02d","01").replaceAll("\\","/"),
    },
  });
}
records.sort((a,b)=>a.file.localeCompare(b.file));
const result={schemaVersion:1,generatedAt:new Date().toISOString(),tools:{ffmpeg:FFMPEG,ffprobe:FFPROBE},method:{sceneThreshold:0.30,sceneSampling:"first 90 seconds plus four distributed 60-second windows",overviewFrames:20,hookSamplingSeconds:3,audioWindowSeconds:0.1,limitations:"Scene sampling and mixed-track transient alignment are quantitative aids; editorial transition and SFX labels require visual review of the contact sheets and source files."},videos:records};
fs.writeFileSync(metricsFile,`${JSON.stringify(result,null,2)}\n`);
console.log(`REFERENCE ANALYSIS READY -> ${path.relative(ROOT,metricsFile)}`);
