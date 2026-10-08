import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {buildAudioMixPlan,buildAudioStemPlan} from "./audio_timeline.mjs";
import {measureRenderedAudio} from "./audio_qa.mjs";
import {resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";
import {buildVoMasterFilter,loadVoMasterPolicy} from "./vo_master.mjs";
import {validate as validateSchema} from "./schema_check.mjs";

const digestFile=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const db=value=>10**(Number(value)/20);
const sec=value=>(Number(value)/1000).toFixed(6);
function contextPolicyForAudio(context,root){
  const ref=context?.policy?.audioPolicyRef,expected=context?.policy?.audioPolicyHash;
  if(!ref||typeof ref.path!=="string"||! /^[a-f0-9]{64}$/.test(ref.sha256||"")||expected!==`sha256:${ref.sha256}`)throw Object.assign(new Error("chapter audio requires the P00-frozen user-approved audio policy"),{code:"POLICY_BLOCK"});
  const base=path.resolve(root),file=path.resolve(base,ref.path);if(path.isAbsolute(ref.path)||path.win32.isAbsolute(ref.path)||!file.startsWith(`${base}${path.sep}`)||!fs.existsSync(file))throw Object.assign(new Error("chapter audio policy reference is unsafe or unavailable"),{code:"POLICY_BLOCK"});
  const bytes=fs.readFileSync(file),sha256=crypto.createHash("sha256").update(bytes).digest("hex");if(sha256!==ref.sha256)throw Object.assign(new Error("chapter audio policy bytes changed after P00"),{code:"POLICY_BLOCK"});
  let document;try{document=JSON.parse(bytes.toString("utf8"));}catch{throw Object.assign(new Error("chapter audio policy is malformed"),{code:"POLICY_BLOCK"});}
  const schema=JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../schemas/PAudioPolicyV1.schema.json"),"utf8")),errors=validateSchema(document,schema);if(errors.length)throw Object.assign(new Error(`chapter audio policy is invalid: ${errors.join("; ")}`),{code:"POLICY_BLOCK"});
  return {document,sha256};
}

export function buildPChapterAudioPlan({context,chapterInput,assetManifest,root=process.cwd(),voicePolicy=null}={}){
  if(chapterInput?.schemaVersion!=="PChapterInputV1"||!Array.isArray(chapterInput.audioCues)||!Array.isArray(assetManifest?.assets))throw new TypeError("chapter audio requires a validated PChapterInput and current assets");
  const assets=new Map(assetManifest.assets.map(row=>[row.assetId,row]));
  const durationMs=chapterInput.presentationEndMs-chapterInput.presentationStartMs;
  const cues=chapterInput.audioCues.map(cue=>{const asset=assets.get(cue.assetId);if(!asset||asset.sourceHash!==cue.sourceHash||(asset.assetKind||asset.kind)!=="audio")throw new TypeError(`audio cue ${cue.cueId} has a dangling or non-audio asset`);const file=path.resolve(root,asset.path);if(!fs.existsSync(file)||digestFile(file)!==cue.sourceHash)throw new TypeError(`audio cue ${cue.cueId} source bytes changed`);if(cue.timelineStartMs<0||cue.timelineEndMs>durationMs||cue.timelineEndMs<=cue.timelineStartMs||cue.sourceOffsetMs<0||cue.fadeInMs+cue.fadeOutMs>cue.timelineEndMs-cue.timelineStartMs)throw new TypeError(`audio cue ${cue.cueId} has invalid trim or boundaries`);return {...cue,path:file,fileSha256:cue.sourceHash,startSec:Number(sec(cue.timelineStartMs)),endSec:Number(sec(cue.timelineEndMs)),durationSeconds:Number(sec(cue.timelineEndMs-cue.timelineStartMs)),sourceStartSec:Number(sec(cue.sourceOffsetMs)),volume:db(cue.gainDb),fadeInMs:cue.fadeInMs,fadeOutMs:cue.fadeOutMs};});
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
  const keyedCueIndices=cues.map((_,index)=>index),voiceKeys=new Map();
  const labels=[];
  if(keyedCueIndices.length){const outputs=[...keyedCueIndices.map(index=>`[voice_key_${index}]`),"[voice_main]"];filters.push(`[voice]asplit=${outputs.length}${outputs.join("")}`);keyedCueIndices.forEach(index=>voiceKeys.set(index,`[voice_key_${index}]`));labels.push("[voice_main]");}else labels.push("[voice]");
  for(let i=0;i<cues.length;i++){
    const cue=cues[i],start=sec(cue.timelineStartMs),duration=sec(cue.timelineEndMs-cue.timelineStartMs),source=sec(cue.sourceOffsetMs),fadeIn=sec(cue.fadeInMs),fadeOut=sec(cue.fadeOutMs),fadeOutStart=sec(cue.timelineEndMs-cue.fadeOutMs);
    const fade=`${cue.fadeInMs?`,afade=t=in:st=0:d=${fadeIn}`:""}${cue.fadeOutMs?`,afade=t=out:st=${fadeOutStart}:d=${fadeOut}`:""}`;
    filters.push(`[${i+1}:a]atrim=start=${source}:duration=${duration},asetpts=PTS-STARTPTS,volume=${cue.volume.toFixed(6)}${fade},adelay=${Math.round(Number(start)*1000)}:all=1,apad=whole_dur=${sec(durationMs)}[cue_pre_${i}]`);
    const duckRatio=Number(Math.max(2,Math.min(20,Math.abs(frozen.document.duckingDb)/3)).toFixed(2));
    const protection=cue.kind==="music"?`sidechaincompress=threshold=0.02:ratio=${duckRatio}:attack=180:release=650:makeup=1`:`alimiter=limit=0.5,sidechaincompress=threshold=0.02:ratio=${duckRatio}:attack=5:release=180:makeup=1`;
    filters.push(`[cue_pre_${i}]${voiceKeys.get(i)}${protection}[cue${i}]`);labels.push(`[cue${i}]`);
  }
  filters.push(`${labels.join("")}amix=inputs=${labels.length}:duration=longest:normalize=0,atrim=duration=${sec(durationMs)},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[out]`);
  return {durationMs,inputs:[narrationFile,...cues.map(c=>c.path)],filterComplex:filters.join(";"),outputLabel:"[out]",inputHashes:{narration:chapterInput.narration.sha256,audioPolicy:frozen.sha256,...Object.fromEntries(cues.map(c=>[c.cueId,c.sourceHash]))},applied:{cues:cues.map(({cueId,kind,timelineStartMs,timelineEndMs,sourceOffsetMs,gainDb,fadeInMs,fadeOutMs})=>({cueId,kind,timelineStartMs,timelineEndMs,sourceOffsetMs,gainDb,fadeInMs,fadeOutMs})),duckingDb:frozen.document.duckingDb,narrationGainDb:frozen.document.narrationGainDb,ducking:"music sidechain compressed from retained narration",voiceFilterHash:crypto.createHash("sha256").update(voiceFilter).digest("hex")},plannerHashes:{music:crypto.createHash("sha256").update(JSON.stringify(musicPlan)).digest("hex"),stems:crypto.createHash("sha256").update(JSON.stringify(stemPlan)).digest("hex")}};
}

export function mixPChapterAudio({context,chapterInput,assetManifest,spawn=spawnSync,measure=measureRenderedAudio,ffmpegPath=null,ffprobePath=null}={}){
  const root=path.resolve(context?.root||process.cwd()),dir=path.join(root,"videos",context.episode,"chapters",chapterInput.chapterId);fs.mkdirSync(dir,{recursive:true});
  const plan=buildPChapterAudioPlan({context,chapterInput,assetManifest,root,voicePolicy:context.services?.voiceMasterPolicy});
  const output=path.join(dir,"chapter_mix.wav"),temp=path.join(dir,`.chapter_mix.${process.pid}.${crypto.randomUUID()}.wav`),binaries=resolveHyperframesBinaries();
  const args=[];for(const input of plan.inputs)args.push("-i",input);args.push("-filter_complex",plan.filterComplex,"-map",plan.outputLabel,"-t",sec(plan.durationMs),"-ar","48000","-ac","2","-c:a","pcm_s24le","-y",temp);
  const result=spawn(ffmpegPath||binaries.ffmpegPath,args,{cwd:root,shell:false,windowsHide:true,encoding:"utf8",timeout:Math.max(30000,plan.durationMs*20)});
  if(result?.error||result?.status!==0||!fs.existsSync(temp))throw Object.assign(new Error(`chapter audio mix failed${result?.error?`: ${result.error.message}`:` with exit ${result?.status}`}`),{code:result?.error?.code==="ETIMEDOUT"?"TIMEOUT":"RENDER_FAILURE"});
  fs.renameSync(temp,output);
  const probe=spawn(ffprobePath||binaries.ffprobePath,["-v","error","-show_entries","format=duration:stream=sample_rate,channels,codec_name","-of","json",output],{cwd:root,shell:false,windowsHide:true,encoding:"utf8",timeout:30000});
  if(probe?.error||probe?.status!==0)throw Object.assign(new Error("chapter mix probe failed"),{code:"RENDER_FAILURE"});
  const parsed=JSON.parse(probe.stdout||"{}"),stream=(parsed.streams||[]).find(row=>row.codec_type==="audio")||parsed.streams?.[0],durationMs=Math.round(Number(parsed.format?.duration)*1000),metrics=measure(output,{ffmpegPath:ffmpegPath||binaries.ffmpegPath});
  if(!Number.isFinite(durationMs)||Math.abs(durationMs-plan.durationMs)>20||Number(stream?.sample_rate)!==48000||Number(stream?.channels)!==2||metrics.clipping||!Number.isFinite(metrics.truePeakDbtp))throw Object.assign(new Error("measured chapter mix does not meet the audio envelope"),{code:"QA_BLOCK"});
  const outputHash=digestFile(output),receipt={schemaVersion:"PChapterAudioReceiptV1",chapterId:chapterInput.chapterId,inputHash:crypto.createHash("sha256").update(JSON.stringify({chapterInput,plan:plan.inputHashes})).digest("hex"),inputHashes:plan.inputHashes,applied:plan.applied,plannerHashes:plan.plannerHashes,path:path.relative(root,output).replaceAll("\\","/"),outputHash,sampleRateHz:Number(stream.sample_rate),channels:Number(stream.channels),durationMs,loudness:{integratedLufs:metrics.integratedLufs,truePeakDbtp:metrics.truePeakDbtp,clipping:metrics.clipping,method:metrics.method}};
  return {path:receipt.path,sha256:outputHash,receipt};
}
