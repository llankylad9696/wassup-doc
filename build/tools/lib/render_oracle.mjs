import path from "node:path";
import {spawnSync} from "node:child_process";
import {AUDIO_QA_TARGETS,measureRenderedAudio} from "./audio_qa.mjs";
import {resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";

export const RENDER_ORACLE_LIMITS = Object.freeze({silenceNoiseDb: -60, maxSilenceRunSeconds: 2.5});
export const RENDER_ORACLE_CODES = Object.freeze(["RENDER_ORACLE_BLACK", "RENDER_ORACLE_FREEZE", "RENDER_ORACLE_SILENCE", "RENDER_ORACLE_LOUDNESS", "RENDER_ORACLE_TRUE_PEAK", "RENDER_ORACLE_CLIPPING"]);

export function parseDetectorRuns(stderr, kind, durationSeconds = null){
  if(!["black","freeze","silence"].includes(kind))throw new TypeError(`unsupported detector kind: ${kind}`);
  const values=[];let open=null;const pattern=new RegExp(`${kind}_(start|duration):\\s*(-?[0-9]+(?:\\.[0-9]+)?)`,"g");
  for(const match of String(stderr||"").matchAll(pattern)){if(match[1]==="start")open=Number(match[2]);else{values.push(Number(match[2]));open=null;}}
  if(open!==null&&Number.isFinite(Number(durationSeconds)))values.push(Number(Math.max(0,Number(durationSeconds)-open).toFixed(3)));
  return values.filter(Number.isFinite);
}

export function measureRenderOracle({file,profile,durationSeconds,ffmpegPath,spawn=spawnSync,measureAudio=measureRenderedAudio}={}){
  if(typeof file!=="string"||!file||!profile?.quality||typeof profile.quality!=="object"||!(Number(durationSeconds)>0)||typeof ffmpegPath!=="string"||!ffmpegPath)throw new TypeError("render oracle requires a file, a delivery profile, a duration and an ffmpeg path");
  const q=profile.quality,options={encoding:"utf8",shell:false,windowsHide:true,timeout:1800000,maxBuffer:64*1024*1024};
  const video=spawn(ffmpegPath,["-hide_banner","-nostats","-i",file,"-vf",`blackdetect=d=${q.maximumBlackRunSeconds}:pix_th=0.10:pic_th=0.98,freezedetect=n=${q.freezeDetectionThresholdDb}dB:d=${q.freezeDetectionMinimumSeconds}`,"-an","-f","null","-"],options);
  if(video?.error||video?.status!==0)throw Object.assign(new Error(`render oracle video analysis failed for ${path.basename(file)}`),{code:"RENDER_FAILURE"});
  const silence=spawn(ffmpegPath,["-hide_banner","-nostats","-i",file,"-vn","-af",`silencedetect=noise=${RENDER_ORACLE_LIMITS.silenceNoiseDb}dB:d=${RENDER_ORACLE_LIMITS.maxSilenceRunSeconds}`,"-f","null","-"],options);
  if(silence?.error||silence?.status!==0)throw Object.assign(new Error(`render oracle silence analysis failed for ${path.basename(file)}`),{code:"RENDER_FAILURE"});
  let audio;try{audio=measureAudio(file,{ffmpegPath});}catch(error){if(error?.code!=="audio-qa-measurement-missing")throw error;audio={integratedLufs:null,truePeakDbtp:null,clipping:false};}
  const finiteOrNull=value=>value!==null&&Number.isFinite(Number(value))?Number(value):null;
  return {schemaVersion:"RenderOracleMeasurementV1",file:path.basename(file),durationSeconds:Number(durationSeconds),blackRunsSeconds:parseDetectorRuns(video.stderr,"black",durationSeconds),freezeRunsSeconds:parseDetectorRuns(video.stderr,"freeze",durationSeconds),silenceRunsSeconds:parseDetectorRuns(silence.stderr,"silence",durationSeconds),integratedLufs:finiteOrNull(audio.integratedLufs),truePeakDbtp:finiteOrNull(audio.truePeakDbtp),clipping:audio.clipping===true};
}

export function evaluateRenderOracle({measurement,profile,scope}={}){
  if(!["chapter","final"].includes(scope))throw new TypeError(`render oracle scope must be chapter or final: ${scope}`);
  if(measurement?.schemaVersion!=="RenderOracleMeasurementV1"||!profile?.quality||typeof profile.quality!=="object")throw new TypeError("render oracle evaluation requires a measurement and a delivery profile");
  const q=profile.quality,findings=[];
  for(const b of measurement.blackRunsSeconds||[])if(b>Number(q.maximumBlackRunSeconds)+0.001)findings.push({code:"RENDER_ORACLE_BLACK",message:`black run ${b.toFixed(3)} s exceeds ${q.maximumBlackRunSeconds} s`});
  for(const f of measurement.freezeRunsSeconds||[])if(f>Number(q.maximumFreezeRunSeconds)+0.001)findings.push({code:"RENDER_ORACLE_FREEZE",message:`freeze run ${f.toFixed(3)} s exceeds ${q.maximumFreezeRunSeconds} s`});
  for(const s of measurement.silenceRunsSeconds||[])if(s>=RENDER_ORACLE_LIMITS.maxSilenceRunSeconds)findings.push({code:"RENDER_ORACLE_SILENCE",message:`near-silence run ${s.toFixed(3)} s below ${RENDER_ORACLE_LIMITS.silenceNoiseDb} dBFS reaches the ${RENDER_ORACLE_LIMITS.maxSilenceRunSeconds} s limit`});
  const i=measurement.integratedLufs;if(!Number.isFinite(i))findings.push({code:"RENDER_ORACLE_LOUDNESS",message:"integrated loudness is not measurable"});else if(Math.abs(i-AUDIO_QA_TARGETS.integratedLufs)>AUDIO_QA_TARGETS.toleranceLu)findings.push({code:"RENDER_ORACLE_LOUDNESS",message:`integrated loudness ${i} LUFS is outside ${AUDIO_QA_TARGETS.integratedLufs} +/-${AUDIO_QA_TARGETS.toleranceLu} LU`});
  const tp=measurement.truePeakDbtp;if(!Number.isFinite(tp))findings.push({code:"RENDER_ORACLE_TRUE_PEAK",message:"true peak is not measurable"});else if(tp>AUDIO_QA_TARGETS.truePeakDbtp+0.001)findings.push({code:"RENDER_ORACLE_TRUE_PEAK",message:`true peak ${tp} dBTP exceeds ${AUDIO_QA_TARGETS.truePeakDbtp} dBTP`});
  if(measurement.clipping===true)findings.push({code:"RENDER_ORACLE_CLIPPING",message:"audio clips at 0 dBFS"});
  return {schemaVersion:"RenderOracleReportV1",scope,ok:findings.length===0,skipped:null,findings,metrics:measurement};
}

export function runChapterRenderOracle({file,renderResult=null,durationSeconds,profile,ffmpegPath=null,spawn=spawnSync,measureAudio=measureRenderedAudio}={}){
  if(renderResult&&renderResult.real===false&&renderResult.gpu!==true)return {schemaVersion:"RenderOracleReportV1",scope:"chapter",ok:true,skipped:"stub-render",findings:[],metrics:null};
  const binary=ffmpegPath||resolveHyperframesBinaries().ffmpegPath;
  return evaluateRenderOracle({measurement:measureRenderOracle({file,profile,durationSeconds,ffmpegPath:binary,spawn,measureAudio}),profile,scope:"chapter"});
}
