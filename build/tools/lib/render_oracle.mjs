import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {AUDIO_QA_TARGETS,measureRenderedAudio,measureSpeechBandLufs} from "./audio_qa.mjs";
import {resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";
import {loadTreatmentRegistry} from "./treatment_registry.mjs";
export {auditBoundedRenderCorrection,auditRenderedBeatTiming,buildP12RenderedReviewReceipt,loadRenderedReviewPolicy,p12RenderedReviewWindows,runRenderedReviewSnapshot} from "./rendered_beat_timing.mjs";

// Policy source: C:/Users/munya/.agents/skills/media-use/references/mixing.md#music-under-a-voice — measure the voice and music stems separately during narration.
// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — render review consumes the documented exact-time snapshot evidence.

export const RENDER_ORACLE_LIMITS = Object.freeze({silenceNoiseDb: -60, maxSilenceRunSeconds: 2.5});
export const STATIC_HOLD_LIMITS = Object.freeze({maxDeclaredHoldSeconds: 10});
export const RENDER_ORACLE_CODES = Object.freeze(["RENDER_ORACLE_BLACK", "RENDER_ORACLE_FREEZE", "RENDER_ORACLE_SILENCE", "RENDER_ORACLE_LOUDNESS", "RENDER_ORACLE_TRUE_PEAK", "RENDER_ORACLE_CLIPPING"]);
export const STATIC_HOLD_CODE = "RENDER_ORACLE_FREEZE_STATIC";
export const FLASH_DEFAULTS = Object.freeze({flashLumaDelta: 26, maxFlashesPerSecond: 3});
export function flashFilterChain(){return "scale=320:-2,signalstats,metadata=print:key=lavfi.signalstats.YAVG";}

export function parseFlashes(stderr, config = {}){
  const deltaLimit=Number(config.flashLumaDelta??FLASH_DEFAULTS.flashLumaDelta),maximum=Number(config.maxFlashesPerSecond??FLASH_DEFAULTS.maxFlashesPerSecond);
  if(!Number.isFinite(deltaLimit)||deltaLimit<=0||deltaLimit>255||!Number.isInteger(maximum)||maximum<0)throw new TypeError("flash detection requires a luma delta in (0, 255] and a non-negative integer per-second limit");
  const frames=[],blocks=String(stderr||"").split(/(?=frame:\s*\d+\b)/g).slice(1);let invalidFrames=0;
  for(const block of blocks){
    const pts=block.match(/\bpts_time:\s*(-?(?:\d+(?:\.\d*)?|\.\d+))/),y=block.match(/lavfi\.signalstats\.YAVG\s*=\s*(-?(?:\d+(?:\.\d*)?|\.\d+))/);
    if(!pts||!y){invalidFrames++;continue;}
    const ptsTime=Number(pts[1]),luma=Number(y[1]);
    if(!Number.isFinite(ptsTime)||ptsTime<0||!Number.isFinite(luma)||luma<0||luma>255){invalidFrames++;continue;}
    frames.push({ptsTime,luma});
  }
  const measurements=frames.map(row=>({ptsTime:row.ptsTime,yAvg:row.luma}));
  if(!frames.length)return {status:"measurement-failure",reason:"no per-frame YAVG measurements were parsed",frameCount:0,frames:[],flashes:[],windows:[],defects:[]};
  if(invalidFrames)return {status:"measurement-failure",reason:"one or more frame metadata blocks lacked valid PTS or YAVG values",frameCount:frames.length,frames:measurements,flashes:[],windows:[],defects:[]};
  if(frames.some((row,index)=>index>0&&row.ptsTime<=frames[index-1].ptsTime))return {status:"measurement-failure",reason:"per-frame PTS values are not strictly increasing",frameCount:frames.length,frames:measurements,flashes:[],windows:[],defects:[]};
  const transitions=[];
  for(let i=1;i<frames.length;i++){
    const change=frames[i].luma-frames[i-1].luma;
    if(Math.abs(change)>=deltaLimit)transitions.push({direction:Math.sign(change),ptsTime:frames[i].ptsTime});
  }
  const flashes=[];
  for(let i=1;i<transitions.length;i++)if(transitions[i-1].direction===-transitions[i].direction){
    flashes.push({startSec:Number(transitions[i-1].ptsTime.toFixed(3)),endSec:Number(transitions[i].ptsTime.toFixed(3))});
    i++;
  }
  const windows=[];
  for(const flash of flashes){
    const startSec=flash.startSec,count=flashes.filter(row=>row.startSec>=startSec&&row.startSec<startSec+1).length;
    if(count>maximum&&!windows.some(row=>row.startSec===startSec))windows.push({startSec,count});
  }
  return {status:"measured",frameCount:frames.length,frames:measurements,flashes,windows,defects:windows.length?[{class:"photosensitive-flash",windows}]:[]};
}
const NON_VISUAL_NODE_KINDS = new Set(["audio", "music", "sfx"]);
const NOT_NEEDED = Object.freeze({status: "not-needed", reason: null, registrySha256: null});

export function parseDetectorRuns(stderr, kind, durationSeconds = null){
  if(!["black","freeze","silence"].includes(kind))throw new TypeError(`unsupported detector kind: ${kind}`);
  const values=[];let open=null;const pattern=new RegExp(`${kind}_(start|duration):\\s*(-?[0-9]+(?:\\.[0-9]+)?)`,"g");
  for(const match of String(stderr||"").matchAll(pattern)){if(match[1]==="start")open=Number(match[2]);else{values.push(Number(match[2]));open=null;}}
  if(open!==null&&Number.isFinite(Number(durationSeconds)))values.push(Number(Math.max(0,Number(durationSeconds)-open).toFixed(3)));
  return values.filter(Number.isFinite);
}

export function parseDetectorRunSpans(stderr, kind, durationSeconds = null){
  if(!["black","freeze","silence"].includes(kind))throw new TypeError(`unsupported detector kind: ${kind}`);
  const spans=[];let open=null;const pattern=new RegExp(`${kind}_(start|duration):\\s*(-?[0-9]+(?:\\.[0-9]+)?)`,"g");
  for(const match of String(stderr||"").matchAll(pattern)){if(match[1]==="start")open=Number(match[2]);else{spans.push({startSeconds:open,durationSeconds:Number(match[2])});open=null;}}
  if(open!==null&&Number.isFinite(Number(durationSeconds)))spans.push({startSeconds:open,durationSeconds:Number(Math.max(0,Number(durationSeconds)-open).toFixed(3))});
  return spans.filter(row=>Number.isFinite(row.startSeconds)&&Number.isFinite(row.durationSeconds));
}

export function staticHoldDeclarations(registry){
  if(!registry||!Array.isArray(registry.treatments))throw Object.assign(new TypeError("static hold declarations require a treatment registry"),{code:"SCHEMA_MISMATCH"});
  const declared=new Map();
  for(const treatment of registry.treatments){
    if(treatment?.staticHold===undefined)continue;
    const value=treatment.staticHold;
    if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).sort().join(",")!=="maxHoldSeconds,reason"||typeof value.reason!=="string"||value.reason.trim().length<12||!Number.isFinite(value.maxHoldSeconds)||value.maxHoldSeconds<=0||value.maxHoldSeconds>STATIC_HOLD_LIMITS.maxDeclaredHoldSeconds)
      throw Object.assign(new TypeError(`treatment ${treatment?.id} staticHold must be exactly {reason, maxHoldSeconds} with a stated reason of at least 12 characters and 0 < maxHoldSeconds <= 10`),{code:"SCHEMA_MISMATCH"});
    declared.set(treatment.id,{reason:value.reason.trim(),maxHoldSeconds:value.maxHoldSeconds});
  }
  return declared;
}

export function resolveStaticSpanEvidence({root,runConfig,renderGraph,chapterInputs,chapterDurationsMs=null,frameRate,loadRegistry=loadTreatmentRegistry}={}){
  const fps=Number(frameRate);if(!(fps>0))throw new TypeError("static span evidence requires the delivery frame rate");
  if(!Array.isArray(renderGraph?.nodes)||!Array.isArray(chapterInputs)||!chapterInputs.length)throw new TypeError("static span evidence requires the render graph and ordered chapter inputs");
  if(chapterDurationsMs!==null&&(!Array.isArray(chapterDurationsMs)||chapterDurationsMs.length!==chapterInputs.length||chapterDurationsMs.some(value=>!Number.isInteger(value)||value<=0)))throw new TypeError("static span evidence chapter durations do not match the chapter inputs");
  const registry=loadRegistry(root),frozen=runConfig?.inputHashes?.["build/config/treatment_registry.json"];
  if(typeof frozen!=="string")throw new Error("treatment registry hash is not frozen in the P00 run config");
  if(frozen!==`sha256:${registry.sha256}`)throw new Error("treatment registry differs from the P00-frozen registry");
  const declared=staticHoldDeclarations(registry),visibleNodes=[];let offsetMs=0;
  chapterInputs.forEach((chapter,index)=>{
    const presStart=chapter?.presentationStartMs,presEnd=chapter?.presentationEndMs;
    if(!Number.isInteger(presStart)||!Number.isInteger(presEnd)||presEnd<=presStart)throw new TypeError(`chapter ${chapter?.chapterId} has no presentation interval`);
    for(const node of renderGraph.nodes){
      if(NON_VISUAL_NODE_KINDS.has(node?.kind))continue;
      const start=Math.max(Number(node?.wordStartMs),presStart),end=Math.min(Number(node?.wordEndMs),presEnd);
      if(!Number.isFinite(start)||!Number.isFinite(end))throw new TypeError(`render graph node ${node?.nodeId} has no word timing`);
      if(!(end>start))continue;
      if(typeof node.treatmentId!=="string"||!node.treatmentId)throw new TypeError(`render graph node ${node.nodeId} has no treatment id`);
      visibleNodes.push({nodeId:node.nodeId,treatmentId:node.treatmentId,startSeconds:(offsetMs+start-presStart)/1000,endSeconds:(offsetMs+end-presStart)/1000,static:declared.has(node.treatmentId),reason:declared.get(node.treatmentId)?.reason??null,maxHoldSeconds:declared.get(node.treatmentId)?.maxHoldSeconds??null});
    }
    offsetMs+=chapterDurationsMs===null?presEnd-presStart:chapterDurationsMs[index];
  });
  return {status:"resolved",registrySha256:registry.sha256,toleranceSeconds:2/fps,visibleNodes};
}

export function classifyStaticFreezeRun({run,evidence}={}){
  const tol=Number(evidence?.toleranceSeconds),innerStart=Number(run?.startSeconds)+tol,innerEnd=Number(run?.startSeconds)+Number(run?.durationSeconds)-tol;
  if(!(tol>0)||!Array.isArray(evidence?.visibleNodes)||!Number.isFinite(innerStart)||!Number.isFinite(innerEnd)||!(innerEnd>innerStart))return null;
  const overlapping=evidence.visibleNodes.filter(node=>node.startSeconds<innerEnd&&node.endSeconds>innerStart);
  if(!overlapping.length||overlapping.some(node=>node.static!==true))return null;
  let cursor=innerStart;
  for(const node of [...overlapping].sort((a,b)=>a.startSeconds-b.startSeconds)){if(node.startSeconds>cursor+0.001)return null;cursor=Math.max(cursor,node.endSeconds);}
  if(cursor<innerEnd-0.001)return null;
  const runStart=Number(run.startSeconds),runEnd=runStart+Number(run.durationSeconds);
  for(const node of [...overlapping].sort((a,b)=>a.startSeconds-b.startSeconds)){
    const held=Math.min(node.endSeconds,runEnd)-Math.max(node.startSeconds,runStart),cap=Number(node.maxHoldSeconds);
    if(!(cap>0)||held>cap+tol)return {code:"RENDER_ORACLE_FREEZE",capExceeded:true,treatmentId:node.treatmentId,nodeId:node.nodeId,heldSeconds:Number(held.toFixed(3)),maxHoldSeconds:cap>0?cap:null};
  }
  return {code:STATIC_HOLD_CODE,startSeconds:run.startSeconds,durationSeconds:run.durationSeconds,nodeIds:overlapping.map(node=>node.nodeId),treatmentIds:[...new Set(overlapping.map(node=>node.treatmentId))],reasons:[...new Set(overlapping.map(node=>node.reason))]};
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
  return {schemaVersion:"RenderOracleMeasurementV1",file:path.basename(file),durationSeconds:Number(durationSeconds),blackRunsSeconds:parseDetectorRuns(video.stderr,"black",durationSeconds),freezeRunsSeconds:parseDetectorRuns(video.stderr,"freeze",durationSeconds),freezeRunSpans:parseDetectorRunSpans(video.stderr,"freeze",durationSeconds),silenceRunsSeconds:parseDetectorRuns(silence.stderr,"silence",durationSeconds),integratedLufs:finiteOrNull(audio.integratedLufs),truePeakDbtp:finiteOrNull(audio.truePeakDbtp),clipping:audio.clipping===true};
}

export function evaluateRenderOracle({measurement,profile,scope,staticSpanResolver=null}={}){
  if(!["chapter","final"].includes(scope))throw new TypeError(`render oracle scope must be chapter or final: ${scope}`);
  if(measurement?.schemaVersion!=="RenderOracleMeasurementV1"||!profile?.quality||typeof profile.quality!=="object")throw new TypeError("render oracle evaluation requires a measurement and a delivery profile");
  const q=profile.quality,findings=[];
  for(const b of measurement.blackRunsSeconds||[])if(b>Number(q.maximumBlackRunSeconds)+0.001)findings.push({code:"RENDER_ORACLE_BLACK",message:`black run ${b.toFixed(3)} s exceeds ${q.maximumBlackRunSeconds} s`});
  const freezeRuns=measurement.freezeRunsSeconds||[],freezeLimit=Number(q.maximumFreezeRunSeconds)+0.001,longFreezes=freezeRuns.map((f,index)=>({f,index})).filter(row=>row.f>freezeLimit),exemptions=[];
  let staticSpans=NOT_NEEDED,evidence=null;
  if(longFreezes.length){
    const spans=measurement.freezeRunSpans;
    if(!Array.isArray(spans)||spans.length!==freezeRuns.length||spans.some((row,i)=>!Number.isFinite(row?.startSeconds)||Math.abs(Number(row?.durationSeconds)-Number(freezeRuns[i]))>0.001))staticSpans={status:"unavailable",reason:"freeze run start times are missing from the measurement",registrySha256:null};
    else if(typeof staticSpanResolver!=="function")staticSpans={status:"unavailable",reason:"no static span resolver was supplied",registrySha256:null};
    else{try{evidence=staticSpanResolver();if(evidence?.status!=="resolved"||!Array.isArray(evidence.visibleNodes)||!(evidence.toleranceSeconds>0))throw new Error("static span resolver returned malformed evidence");staticSpans={status:"resolved",reason:null,registrySha256:evidence.registrySha256??null};}
      catch(error){evidence=null;staticSpans={status:"unavailable",reason:String(error?.message||error),registrySha256:null};}}
  }
  for(const {f,index} of longFreezes){const exempt=evidence?classifyStaticFreezeRun({run:measurement.freezeRunSpans[index],evidence}):null;if(exempt?.code===STATIC_HOLD_CODE)exemptions.push(exempt);else findings.push({code:"RENDER_ORACLE_FREEZE",message:exempt?.capExceeded?`freeze run ${f.toFixed(3)} s holds static treatment ${exempt.treatmentId} for ${exempt.heldSeconds.toFixed(3)} s, above its declared maximum ${exempt.maxHoldSeconds===null?"(undeclared)":`${exempt.maxHoldSeconds} s`}`:`freeze run ${f.toFixed(3)} s exceeds ${q.maximumFreezeRunSeconds} s`});}
  for(const s of measurement.silenceRunsSeconds||[])if(s>=RENDER_ORACLE_LIMITS.maxSilenceRunSeconds)findings.push({code:"RENDER_ORACLE_SILENCE",message:`near-silence run ${s.toFixed(3)} s below ${RENDER_ORACLE_LIMITS.silenceNoiseDb} dBFS reaches the ${RENDER_ORACLE_LIMITS.maxSilenceRunSeconds} s limit`});
  const i=measurement.integratedLufs;if(!Number.isFinite(i))findings.push({code:"RENDER_ORACLE_LOUDNESS",message:"integrated loudness is not measurable"});else if(Math.abs(i-AUDIO_QA_TARGETS.integratedLufs)>AUDIO_QA_TARGETS.toleranceLu)findings.push({code:"RENDER_ORACLE_LOUDNESS",message:`integrated loudness ${i} LUFS is outside ${AUDIO_QA_TARGETS.integratedLufs} +/-${AUDIO_QA_TARGETS.toleranceLu} LU`});
  const tp=measurement.truePeakDbtp;if(!Number.isFinite(tp))findings.push({code:"RENDER_ORACLE_TRUE_PEAK",message:"true peak is not measurable"});else if(tp>AUDIO_QA_TARGETS.truePeakDbtp+0.001)findings.push({code:"RENDER_ORACLE_TRUE_PEAK",message:`true peak ${tp} dBTP exceeds ${AUDIO_QA_TARGETS.truePeakDbtp} dBTP`});
  if(measurement.clipping===true)findings.push({code:"RENDER_ORACLE_CLIPPING",message:"audio clips at 0 dBFS"});
  return {schemaVersion:"RenderOracleReportV1",scope,ok:findings.length===0,skipped:null,findings,exemptions,staticSpans,metrics:measurement};
}

export function runChapterRenderOracle({file,renderResult=null,durationSeconds,profile,ffmpegPath=null,spawn=spawnSync,measureAudio=measureRenderedAudio,staticSpanResolver=null}={}){
  if(renderResult&&renderResult.real===false&&renderResult.gpu!==true)return {schemaVersion:"RenderOracleReportV1",scope:"chapter",ok:true,skipped:"stub-render",findings:[],exemptions:[],staticSpans:NOT_NEEDED,metrics:null};
  const binary=ffmpegPath||resolveHyperframesBinaries().ffmpegPath;
  return evaluateRenderOracle({measurement:measureRenderOracle({file,profile,durationSeconds,ffmpegPath:binary,spawn,measureAudio}),profile,scope:"chapter",staticSpanResolver});
}

export function narrationPhraseWindows(words, {startMs = 0, endMs = Infinity} = {}) {
  if (!Array.isArray(words)) throw new TypeError("narration mix review requires current word alignment");
  const selected = words.filter(row => Number.isInteger(row?.startMs) && Number.isInteger(row?.endMs) && row.endMs > row.startMs && row.startMs < endMs && row.endMs > startMs)
    .map(row => ({wordId: row.wordId, text: String(row.text || ""), startMs: Math.max(startMs, row.startMs), endMs: Math.min(endMs, row.endMs)}));
  if (selected.some(row => !row.wordId)) throw Object.assign(new TypeError("narration mix alignment contains an unbound word"), {code: "SCHEMA_MISMATCH"});
  const phrases = [];
  let current = null;
  for (const word of selected) {
    if (!current) current = {startMs: word.startMs, endMs: word.endMs, wordIds: [word.wordId]};
    else { current.endMs = word.endMs; current.wordIds.push(word.wordId); }
    if (/[.!?][\"'”’)]*$/.test(word.text)) { phrases.push(current); current = null; }
  }
  if (current) phrases.push(current);
  return phrases.map((row, index) => ({windowId: `phrase-${String(index + 1).padStart(4, "0")}`, ...row}));
}

export function hashRenderedAudioWindow(file, {startSec = 0, durationSec, ffmpegPath = null, spawn = spawnSync} = {}) {
  if (typeof file !== "string" || !file || typeof ffmpegPath !== "string" || !ffmpegPath || !(Number(durationSec) > 0) || !Number.isFinite(Number(startSec)) || Number(startSec) < 0)
    throw new TypeError("audio window hashing requires a file, ffmpeg path and positive window");
  const result = spawn(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-ss", String(startSec), "-i", file, "-t", String(durationSec), "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000", "-acodec", "pcm_s16le", "-f", "s16le", "-"],
    {encoding: null, shell: false, windowsHide: true, timeout: 120000, maxBuffer: 32 * 1024 * 1024});
  if (result?.error || result?.status !== 0 || !Buffer.isBuffer(result.stdout) || !result.stdout.length)
    throw Object.assign(new Error("rendered audio window hash measurement failed"), {code: "RENDER_FAILURE"});
  return crypto.createHash("sha256").update(result.stdout).digest("hex");
}

/** Measure each aligned speech phrase on the bound voice/music stems, before P11 purges them. */
export function measureNarrationMixWindows({voiceFile = null, musicFile = null, windows, policy, ffmpegPath = null, spawn = spawnSync, measureBand = measureSpeechBandLufs, hashWindow = hashRenderedAudioWindow} = {}) {
  if (!Array.isArray(windows) || !policy?.narrationMix?.minimumVoiceOverMusicDb || !Array.isArray(policy?.narrationMix?.speechBandHz?.value)) throw new TypeError("narration mix window review requires phrase windows and a sourced policy");
  const required = Number(policy.narrationMix.minimumVoiceOverMusicDb.value), speechBand = policy.narrationMix.speechBandHz.value;
  if (!Number.isFinite(required) || required < 0 || typeof measureBand !== "function") throw new TypeError("narration mix window review policy or measurer is invalid");
  if (!musicFile) return {schemaVersion: "NarrationMixWindowReviewV1", status: "NOT_NEEDED", ok: true, reason: "no-music-stem", findings: [], windows: []};
  if (typeof voiceFile !== "string" || !voiceFile) throw Object.assign(new TypeError("narration mix window review has music but no bound voice stem"), {code: "MISSING_FIELD"});
  const findings = [], measured = [];
  for (const window of windows) {
    if (!Number.isInteger(window?.startMs) || !Number.isInteger(window?.endMs) || window.endMs <= window.startMs || typeof window.windowId !== "string") throw Object.assign(new TypeError("narration mix phrase window is malformed"), {code: "SCHEMA_MISMATCH"});
    const options = {ffmpegPath: ffmpegPath || undefined, spawn, startSec: window.startMs / 1000, durationSec: (window.endMs - window.startMs) / 1000, speechBand};
    const voice = measureBand(voiceFile, options), music = measureBand(musicFile, options), voiceSpeechBandLufs = Number(voice?.lufs), musicSpeechBandLufs = Number(music?.lufs);
    if (!Number.isFinite(voiceSpeechBandLufs) || !Number.isFinite(musicSpeechBandLufs)) throw Object.assign(new Error(`narration mix phrase ${window.windowId} has incomplete stem level measurements`), {code: "QA_BLOCK"});
    const voiceOverMusicDb = Number((voiceSpeechBandLufs - musicSpeechBandLufs).toFixed(3));
    const audioHashOptions = {startSec: window.startMs / 1000, durationSec: (window.endMs - window.startMs) / 1000, ffmpegPath, spawn};
    const audioWindowHash = typeof hashWindow === "function" ? crypto.createHash("sha256").update(JSON.stringify({voice: hashWindow(voiceFile, audioHashOptions), music: hashWindow(musicFile, audioHashOptions)})).digest("hex") : null;
    const row = {...window, voiceSpeechBandLufs, musicSpeechBandLufs, voiceOverMusicDb, requiredVoiceOverMusicDb: required, audioWindowHash,
      measuredBy: "ffmpeg-bandpass-ebur128-stems"};
    measured.push(row);
    if (voiceOverMusicDb < required) findings.push({code: "NARRATION_MUSIC_MASKING", windowId: window.windowId,
      window: {startMs: window.startMs, endMs: window.endMs}, voiceOverMusicDb, requiredVoiceOverMusicDb: required});
  }
  return {schemaVersion: "NarrationMixWindowReviewV1", status: findings.length ? "FAIL" : "PASS", ok: findings.length === 0, reason: null, findings, windows: measured};
}
