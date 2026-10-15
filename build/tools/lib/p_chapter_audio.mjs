import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {buildAudioMixPlan,buildAudioStemPlan} from "./audio_timeline.mjs";
import {AUDIO_QA_TARGETS,AudioQaError,measureRenderedAudio,validateAudioMetrics} from "./audio_qa.mjs";
import {resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";
import {buildVoMasterFilter,loadVoMasterPolicy} from "./vo_master.mjs";
import {validate as validateSchema} from "./schema_check.mjs";

const digestFile=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const db=value=>10**(Number(value)/20);
const sec=value=>(Number(value)/1000).toFixed(6);
export const MIN_CUE_FADE_MS=30;
export const MUSIC_SHELF_FILTER="highpass=f=20,bass=g=-3:f=120";
export const MIN_VOICE_OVER_MUSIC_DB=10;
export const CHAPTER_MASTER=Object.freeze({integratedLufs:AUDIO_QA_TARGETS.integratedLufs,truePeakDbtp:-1.5,lra:20});
const qa=message=>Object.assign(new Error(message),{code:"QA_BLOCK"});
export function parseLoudnormJson(stderr){
  const blocks=[...String(stderr||"").matchAll(/\{[^{}]*"input_i"[^{}]*\}/g)];
  if(!blocks.length)throw qa("chapter loudness measurement printed no loudnorm summary");
  let raw;try{raw=JSON.parse(blocks.at(-1)[0]);}catch{throw qa("chapter loudness measurement summary is not JSON");}
  const measured={inputI:Number(raw.input_i),inputTp:Number(raw.input_tp),inputLra:Number(raw.input_lra),inputThresh:Number(raw.input_thresh),targetOffset:Number(raw.target_offset)};
  if(Object.values(measured).some(value=>!Number.isFinite(value)))throw qa("chapter loudness measurement is not finite");
  return measured;
}
export function chapterMasterFilter(measured){
  return `loudnorm=I=${CHAPTER_MASTER.integratedLufs}:TP=${CHAPTER_MASTER.truePeakDbtp}:LRA=${CHAPTER_MASTER.lra}:measured_I=${measured.inputI}:measured_TP=${measured.inputTp}:measured_LRA=${measured.inputLra}:measured_thresh=${measured.inputThresh}:offset=${measured.targetOffset}:linear=true:print_format=summary,aresample=48000`;
}
function contextPolicyForAudio(context,root){
  const ref=context?.policy?.audioPolicyRef,expected=context?.policy?.audioPolicyHash;
  if(!ref||typeof ref.path!=="string"||! /^[a-f0-9]{64}$/.test(ref.sha256||"")||expected!==`sha256:${ref.sha256}`)throw Object.assign(new Error("chapter audio requires the P00-frozen user-approved audio policy"),{code:"POLICY_BLOCK"});
  const base=path.resolve(root),file=path.resolve(base,ref.path);if(path.isAbsolute(ref.path)||path.win32.isAbsolute(ref.path)||!file.startsWith(`${base}${path.sep}`)||!fs.existsSync(file))throw Object.assign(new Error("chapter audio policy reference is unsafe or unavailable"),{code:"POLICY_BLOCK"});
  const bytes=fs.readFileSync(file),sha256=crypto.createHash("sha256").update(bytes).digest("hex");if(sha256!==ref.sha256)throw Object.assign(new Error("chapter audio policy bytes changed after P00"),{code:"POLICY_BLOCK"});
  let document;try{document=JSON.parse(bytes.toString("utf8"));}catch{throw Object.assign(new Error("chapter audio policy is malformed"),{code:"POLICY_BLOCK"});}
  const schema=JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../schemas/PAudioPolicyV1.schema.json"),"utf8")),errors=validateSchema(document,schema);if(errors.length)throw Object.assign(new Error(`chapter audio policy is invalid: ${errors.join("; ")}`),{code:"POLICY_BLOCK"});
  return {document,sha256};
}

export function buildPChapterAudioPlan({context,chapterInput,assetManifest,root=process.cwd(),voicePolicy=null,musicTrimDb=0}={}){
  if(chapterInput?.schemaVersion!=="PChapterInputV1"||!Array.isArray(chapterInput.audioCues)||!Array.isArray(assetManifest?.assets))throw new TypeError("chapter audio requires a validated PChapterInput and current assets");
  if(!Number.isFinite(musicTrimDb)||musicTrimDb>0)throw new TypeError("musicTrimDb must be a finite number <= 0");
  const assets=new Map(assetManifest.assets.map(row=>[row.assetId,row]));
  const durationMs=chapterInput.presentationEndMs-chapterInput.presentationStartMs;
  const cues=chapterInput.audioCues.map(cue=>{const asset=assets.get(cue.assetId);if(!asset||asset.sourceHash!==cue.sourceHash||(asset.assetKind||asset.kind)!=="audio")throw new TypeError(`audio cue ${cue.cueId} has a dangling or non-audio asset`);const file=path.resolve(root,asset.path);if(!fs.existsSync(file)||digestFile(file)!==cue.sourceHash)throw new TypeError(`audio cue ${cue.cueId} source bytes changed`);if(cue.timelineStartMs<0||cue.timelineEndMs>durationMs||cue.timelineEndMs<=cue.timelineStartMs||cue.sourceOffsetMs<0||cue.fadeInMs+cue.fadeOutMs>cue.timelineEndMs-cue.timelineStartMs)throw new TypeError(`audio cue ${cue.cueId} has invalid trim or boundaries`);return {...cue,path:file,fileSha256:cue.sourceHash,startSec:Number(sec(cue.timelineStartMs)),endSec:Number(sec(cue.timelineEndMs)),durationSeconds:Number(sec(cue.timelineEndMs-cue.timelineStartMs)),sourceStartSec:Number(sec(cue.sourceOffsetMs)),volume:db(cue.gainDb+(cue.kind==="music"?musicTrimDb:0)),fadeInMs:cue.fadeInMs,fadeOutMs:cue.fadeOutMs};});
  const narrationFile=path.resolve(root,chapterInput.narration.path);if(!fs.existsSync(narrationFile)||digestFile(narrationFile)!==chapterInput.narration.sha256)throw new TypeError("retained narration bytes are stale");
  const frozen=contextPolicyForAudio(context,root);
  const timeline={files:[{path:narrationFile,fileSha256:chapterInput.narration.sha256}],cues:[]};
  const music={files:cues.filter(c=>c.kind==="music").map(c=>({path:c.path,fileSha256:c.sourceHash})),cues:[]};
  const sfx={files:cues.filter(c=>!music.files.some(x=>x.path===c.path)).map(c=>({path:c.path,fileSha256:c.sourceHash})),cues:[]};
  const voiceClips=cues.map(c=>({id:c.cueId,kind:c.kind,path:c.path,fileSha256:c.sourceHash,sourceStartSec:c.sourceStartSec,startSec:c.startSec,durationSeconds:c.durationSeconds,endSec:c.endSec,volume:c.volume,fadeInMs:c.fadeInMs,fadeOutMs:c.fadeOutMs,duckMusicDb:c.kind==="music"?frozen.document.duckingDb:0,ambienceDb:-30}));
  const options={durationSec:durationMs/1000,voiceClips,root,voPolicy:voicePolicy,masterVoice:true};
  // Keep the proven audio timeline/stem planners as the source of the trim, gain,
  // fades, ducking and voice chain contract; the chapter compiler executes a
  // chapter-local graph with the same deterministic filters.
  const musicPlan=buildAudioMixPlan({...timeline,cues:[]},music,{files:[],cues:[]},options);
  const stemPlan=buildAudioStemPlan({...timeline,cues:[]},sfx,{files:[],cues:[]},options);
  const voPolicy=voicePolicy||loadVoMasterPolicy(root);
  const voiceFilter=`${buildVoMasterFilter({policy:voPolicy})},volume=${Math.pow(10,frozen.document.narrationGainDb/20).toFixed(6)}`;
  const filters=[`[0:a]atrim=start=${sec(chapterInput.narration.sourceStartMs)}:duration=${sec(durationMs)},asetpts=PTS-STARTPTS,${voiceFilter}[voice]`];
  const keyedCueIndices=cues.map((_,index)=>index),voiceKeys=new Map(),musicIndices=cues.flatMap((cue,index)=>cue.kind==="music"?[index]:[]),withStems=musicIndices.length>0,appliedFades=new Map();
  const labels=[];
  if(keyedCueIndices.length){const outputs=[...keyedCueIndices.map(index=>`[voice_key_${index}]`),"[voice_main]",...(withStems?["[voice_stem_pre]"]:[])];filters.push(`[voice]asplit=${outputs.length}${outputs.join("")}`);keyedCueIndices.forEach(index=>voiceKeys.set(index,`[voice_key_${index}]`));labels.push("[voice_main]");}else labels.push("[voice]");
  for(let i=0;i<cues.length;i++){
    const cue=cues[i],cueMs=cue.timelineEndMs-cue.timelineStartMs,guard=Math.min(MIN_CUE_FADE_MS,Math.floor(cueMs/2));
    let fadeInMs=Math.max(cue.fadeInMs,guard),fadeOutMs=Math.max(cue.fadeOutMs,guard);
    if(fadeInMs+fadeOutMs>cueMs){if(fadeInMs>=fadeOutMs)fadeInMs=cueMs-fadeOutMs;else fadeOutMs=cueMs-fadeInMs;}
    appliedFades.set(cue.cueId,{fadeInMs,fadeOutMs});
    const start=sec(cue.timelineStartMs),duration=sec(cueMs),source=sec(cue.sourceOffsetMs);
    const shelf=cue.kind==="music"?`,${MUSIC_SHELF_FILTER}`:"";
    const fade=`,afade=t=in:st=0:d=${sec(fadeInMs)},afade=t=out:st=${sec(cueMs-fadeOutMs)}:d=${sec(fadeOutMs)}`;
    filters.push(`[${i+1}:a]atrim=start=${source}:duration=${duration},asetpts=PTS-STARTPTS,volume=${cue.volume.toFixed(6)}${shelf}${fade},adelay=${Math.round(Number(start)*1000)}:all=1,apad=whole_dur=${sec(durationMs)}[cue_pre_${i}]`);
    const duckRatio=Number(Math.max(2,Math.min(20,Math.abs(frozen.document.duckingDb)/3)).toFixed(2));
    const protection=cue.kind==="music"?`sidechaincompress=threshold=0.02:ratio=${duckRatio}:attack=180:release=650:makeup=1`:`alimiter=limit=0.5,sidechaincompress=threshold=0.02:ratio=${duckRatio}:attack=5:release=180:makeup=1`;
    if(cue.kind==="music"){filters.push(`[cue_pre_${i}]${voiceKeys.get(i)}${protection}[cue_ducked_${i}]`);filters.push(`[cue_ducked_${i}]asplit=2[cue${i}][music_part_${i}]`);}
    else filters.push(`[cue_pre_${i}]${voiceKeys.get(i)}${protection}[cue${i}]`);
    labels.push(`[cue${i}]`);
  }
  filters.push(`${labels.join("")}amix=inputs=${labels.length}:duration=longest:normalize=0,atrim=duration=${sec(durationMs)},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[premix]`);
  if(withStems){filters.push(`[voice_stem_pre]atrim=duration=${sec(durationMs)},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[voice_stem]`);filters.push(`${musicIndices.map(index=>`[music_part_${index}]`).join("")}amix=inputs=${musicIndices.length}:duration=longest:normalize=0,atrim=duration=${sec(durationMs)},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[music_stem]`);}
  return {durationMs,inputs:[narrationFile,...cues.map(c=>c.path)],filterComplex:filters.join(";"),outputLabel:"[premix]",stemLabels:withStems?{voice:"[voice_stem]",music:"[music_stem]"}:null,inputHashes:{narration:chapterInput.narration.sha256,audioPolicy:frozen.sha256,...Object.fromEntries(cues.map(c=>[c.cueId,c.sourceHash]))},applied:{cues:cues.map(({cueId,kind,timelineStartMs,timelineEndMs,sourceOffsetMs,gainDb})=>({cueId,kind,timelineStartMs,timelineEndMs,sourceOffsetMs,gainDb,...appliedFades.get(cueId)})),minCueFadeMs:MIN_CUE_FADE_MS,musicShelf:MUSIC_SHELF_FILTER,musicTrimDb,duckingDb:frozen.document.duckingDb,narrationGainDb:frozen.document.narrationGainDb,ducking:"music sidechain compressed from retained narration",voiceFilterHash:crypto.createHash("sha256").update(voiceFilter).digest("hex")},plannerHashes:{music:crypto.createHash("sha256").update(JSON.stringify(musicPlan)).digest("hex"),stems:crypto.createHash("sha256").update(JSON.stringify(stemPlan)).digest("hex")}};
}

export function mixPChapterAudio({context,chapterInput,assetManifest,spawn=spawnSync,measure=measureRenderedAudio,ffmpegPath=null,ffprobePath=null}={}){
  const root=path.resolve(context?.root||process.cwd()),dir=path.join(root,"videos",context.episode,"chapters",chapterInput.chapterId);fs.mkdirSync(dir,{recursive:true});
  const binaries=ffmpegPath&&ffprobePath?null:resolveHyperframesBinaries(),ffmpeg=ffmpegPath||binaries.ffmpegPath,ffprobe=ffprobePath||binaries.ffprobePath;
  const token=`${process.pid}.${crypto.randomUUID()}`,output=path.join(dir,"chapter_mix.wav"),premix=path.join(dir,`.chapter_premix.${token}.wav`),voiceStem=path.join(dir,`.voice_stem.${token}.wav`),musicStem=path.join(dir,`.music_stem.${token}.wav`),temp=path.join(dir,`.chapter_mix.${token}.wav`);
  const durationMs=chapterInput.presentationEndMs-chapterInput.presentationStartMs,timeout=Math.max(30000,durationMs*20),pcm=["-ar","48000","-ac","2","-c:a","pcm_s24le"];
  const run=(args,label)=>{const result=spawn(ffmpeg,args,{cwd:root,shell:false,windowsHide:true,encoding:"utf8",timeout,maxBuffer:64*1024*1024});if(result?.error||result?.status!==0)throw Object.assign(new Error(`${label} failed${result?.error?`: ${result.error.message}`:` with exit ${result?.status}`}`),{code:result?.error?.code==="ENOENT"?"CAPABILITY_BLOCK":"RENDER_FAILURE"});return result;}; // W583: a time-out was "TIMEOUT" (unknown -> SCHEMA_MISMATCH BLOCKED); it is a retryable render failure. A missing ffmpeg stays an engine defect.
  let plan,musicTrimDb=0,remediated=false,voiceOverMusicDb=null,measured;
  try{
    for(let attempt=0;attempt<2;attempt++){
      plan=buildPChapterAudioPlan({context,chapterInput,assetManifest,root,voicePolicy:context.services?.voiceMasterPolicy,musicTrimDb});
      const args=["-hide_banner","-nostats","-y"];for(const input of plan.inputs)args.push("-i",input);
      args.push("-filter_complex",plan.filterComplex,"-map",plan.outputLabel,"-t",sec(plan.durationMs),...pcm,premix);
      if(plan.stemLabels)args.push("-map",plan.stemLabels.voice,"-t",sec(plan.durationMs),...pcm,voiceStem,"-map",plan.stemLabels.music,"-t",sec(plan.durationMs),...pcm,musicStem);
      run(args,"chapter audio mix");
      if(!fs.existsSync(premix)||plan.stemLabels&&(!fs.existsSync(voiceStem)||!fs.existsSync(musicStem)))throw Object.assign(new Error("chapter audio mix wrote no premix or stems"),{code:"RENDER_FAILURE"});
      if(!plan.stemLabels){voiceOverMusicDb=null;break;}
      const voice=measure(voiceStem,{ffmpegPath:ffmpeg}),music=measure(musicStem,{ffmpegPath:ffmpeg});
      voiceOverMusicDb=Number((Number(voice.integratedLufs)-Number(music.integratedLufs)).toFixed(3));
      if(!Number.isFinite(voiceOverMusicDb))throw qa("chapter stem loudness is not measurable");
      if(voiceOverMusicDb>=MIN_VOICE_OVER_MUSIC_DB)break;
      if(attempt===1)throw qa(`chapter mix voice-over-music margin ${voiceOverMusicDb} dB is below ${MIN_VOICE_OVER_MUSIC_DB} dB after one music trim of ${musicTrimDb} dB`);
      musicTrimDb=Number((voiceOverMusicDb-MIN_VOICE_OVER_MUSIC_DB-1).toFixed(3));remediated=true;
    }
    measured=parseLoudnormJson(run(["-hide_banner","-nostats","-i",premix,"-af",`loudnorm=I=${CHAPTER_MASTER.integratedLufs}:TP=${CHAPTER_MASTER.truePeakDbtp}:LRA=${CHAPTER_MASTER.lra}:print_format=json`,"-f","null","-"],"chapter loudness measurement").stderr);
    run(["-hide_banner","-nostats","-y","-i",premix,"-af",chapterMasterFilter(measured),...pcm,temp],"chapter loudness normalization");
    if(!fs.existsSync(temp))throw Object.assign(new Error("chapter loudness normalization wrote no output"),{code:"RENDER_FAILURE"});
    fs.renameSync(temp,output);
  }finally{for(const file of [premix,voiceStem,musicStem,temp])fs.rmSync(file,{force:true});}
  const probe=spawn(ffprobe,["-v","error","-show_entries","format=duration:stream=sample_rate,channels,codec_name","-of","json",output],{cwd:root,shell:false,windowsHide:true,encoding:"utf8",timeout:30000});
  if(probe?.error||probe?.status!==0)throw Object.assign(new Error("chapter mix probe failed"),{code:"RENDER_FAILURE"});
  const parsed=JSON.parse(probe.stdout||"{}"),stream=(parsed.streams||[]).find(row=>row.codec_type==="audio")||parsed.streams?.[0],actualDurationMs=Math.round(Number(parsed.format?.duration)*1000),metrics=measure(output,{ffmpegPath:ffmpeg});
  if(!Number.isFinite(actualDurationMs)||Math.abs(actualDurationMs-plan.durationMs)>20||Number(stream?.sample_rate)!==48000||Number(stream?.channels)!==2)throw qa("measured chapter mix does not meet the audio envelope");
  try{validateAudioMetrics({integratedLufs:metrics.integratedLufs,truePeakDbtp:metrics.truePeakDbtp,clipping:metrics.clipping});}catch(error){if(error instanceof AudioQaError)throw qa(`measured chapter mix does not meet the audio envelope: ${error.code}: ${error.message}`);throw error;}
  const outputHash=digestFile(output),receipt={schemaVersion:"PChapterAudioReceiptV1",chapterId:chapterInput.chapterId,inputHash:crypto.createHash("sha256").update(JSON.stringify({chapterInput,plan:plan.inputHashes})).digest("hex"),inputHashes:plan.inputHashes,applied:plan.applied,plannerHashes:plan.plannerHashes,path:path.relative(root,output).replaceAll("\\","/"),outputHash,sampleRateHz:Number(stream.sample_rate),channels:Number(stream.channels),durationMs:actualDurationMs,loudness:{integratedLufs:metrics.integratedLufs,truePeakDbtp:metrics.truePeakDbtp,clipping:metrics.clipping,method:metrics.method},master:{targetIntegratedLufs:CHAPTER_MASTER.integratedLufs,targetTruePeakDbtp:CHAPTER_MASTER.truePeakDbtp,targetLra:CHAPTER_MASTER.lra,mode:"two-pass-linear",measured},voiceOverMusicDb,minVoiceOverMusicDb:MIN_VOICE_OVER_MUSIC_DB,musicTrimDb,remediated};
  return {path:receipt.path,sha256:outputHash,receipt};
}
