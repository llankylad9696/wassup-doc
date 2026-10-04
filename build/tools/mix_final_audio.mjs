#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {flagValue,renameWithRetry} from "./lib/files.mjs";
import {buildAudioMixPlan,buildAudioStemPlan,validateMusicTimeline,validateSfxOverlays,validateSfxAutoplace,validateAmbienceBeds} from "./lib/audio_timeline.mjs";
import {validateAudioMetrics, measureRenderedAudio, measureSpeechBandWindow, remediateVoiceFirst} from "./lib/audio_qa.mjs";
import {materializeSfxAutoplace} from "./author_sfx_autoplace.mjs";
import {evictAmbienceFiles} from "./lib/ai33_music_client.mjs";
import {loadPersistedAdaptiveContract} from "./lib/adaptive_contract.mjs";
import {buildSectionBoundaries, sectionNameFor} from "./lib/section_boundaries.mjs";
import {loadVoMasterPolicy} from "./lib/vo_master.mjs";
import {buildSotMixCues,readSotManifest} from "./lib/sot_phase_b.mjs";
import {build1080MasterArgs,loadDeliveryProfile} from "./lib/delivery_profiles.mjs";
import {requireAi33NarrationProfile} from "./lib/narration_profile.mjs";

verifyGateIntegrity("mix_final_audio.mjs");
const root=process.cwd(),args=process.argv.slice(2),value=flag=>flagValue(args,flag);
if (args.includes("--chapter-owned")) {
  const episode=String(value("--episode")).toUpperCase(),input=path.resolve(root,value("--input")),output=path.resolve(root,value("--output")),stageRunId=String(process.env.STAGE_RUN_ID||""),runId=String(process.env.PIPELINE_RUN_ID||"");
  if(!/^EP\d{3}$/.test(episode)||!value("--input")||!value("--output")||!fs.existsSync(input)||!stageRunId||!/^run-v1-[a-f0-9]{64}$/.test(runId))throw new Error("chapter-owned audio verification requires episode, input/output and current pipeline/stage identities");
  if(path.relative(root,output).replaceAll("\\","/")!==`videos/${episode}/_tmp_final.mp4`)throw new Error("chapter-owned audio output must target this episode's guarded concat temporary file");
  const ffprobe=process.env.FFPROBE_PATH||"ffprobe",probe=spawnSync(ffprobe,["-v","error","-show_entries","stream=codec_type,codec_name","-of","json",input],{encoding:"utf8",shell:false,windowsHide:true});
  if(probe.error||probe.status!==0)throw new Error(`chapter-owned audio continuity probe failed: ${probe.error?.message||probe.stderr||probe.status}`);
  const streams=JSON.parse(probe.stdout).streams||[];
  if(!streams.some(row=>row.codec_type==="audio"))throw new Error("chapter-owned audio continuity failed: P11 render contains no audio stream");
  fs.copyFileSync(input,output);
  const profile=loadDeliveryProfile(root),sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),doc={schemaVersion:2,episode,runId:stageRunId,pipelineRunId:runId,stageRunId,ownership:"P11_CHAPTER_RENDER",deliveryProfile:{id:profile.id,path:profile.path,sha256:profile.sha256},input:path.relative(root,input).replaceAll("\\","/"),inputSha256:sha(input),output:path.relative(root,output).replaceAll("\\","/"),outputSha256:sha(output),audioStreams:streams.filter(row=>row.codec_type==="audio").map(row=>({codec:row.codec_name||"unknown"})),continuity:"byte-identical-chapter-owned-audio",cueMixAppliedInP11:true,additionalCueMixApplied:false,verifiedAt:new Date().toISOString()};
  const attestationFile=path.join(root,"build",`audio_mix_${episode}.json`),temp=`${attestationFile}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temp,`${JSON.stringify(doc,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,attestationFile,{removeSourceOnFailure:true});
  console.log(`CHAPTER-OWNED AUDIO PASS ${episode}: input and output hashes bound; no second cue mix applied`);
  process.exit(0);
}
const deliveryProfile=loadDeliveryProfile(root);
const adaptiveContract=loadPersistedAdaptiveContract(root);
const baseVoPolicy=loadVoMasterPolicy(root);
const narrationProfileFile=path.join(root,"build","config","narration_profile.json"),narrationProfile=requireAi33NarrationProfile(JSON.parse(fs.readFileSync(narrationProfileFile,"utf8")));
const narrationProfileSha256=crypto.createHash("sha256").update(fs.readFileSync(narrationProfileFile)).digest("hex");
const bodyVoice=adaptiveContract?.values?.sections?.body?.voice;
const adaptiveVoPolicy=bodyVoice?{...baseVoPolicy,filters:{...baseVoPolicy.filters,presenceLift:{...baseVoPolicy.filters.presenceLift,gainDb:Number(bodyVoice.presenceEqDb)},deEsser:{...baseVoPolicy.filters.deEsser,intensity:Number(bodyVoice.deEssStrength)}}}:baseVoPolicy;
const projectFile = (relative, label) => { const target = path.resolve(root, relative); if (path.isAbsolute(relative) || (target !== root && !target.startsWith(`${root}${path.sep}`))) throw new Error(`${label} must remain inside the project`); return target; };
const episode=String(value("--episode")).toUpperCase(),input=path.resolve(root,value("--input")),output=path.resolve(root,value("--output")),manifest=value("--manifest")||"assets/audio/music/music_manifest.json",sfxManifest=value("--sfx-manifest")||"assets/audio/sfx/generated_sfx_manifest.json",ambienceManifest=value("--ambience-manifest")||"build/ambience_manifest.json",sotManifestFile=value("--sot")||`scripts/${episode}/sot.json`,audioQaFile=value("--audio-qa"),autoplaceFile=value("--sfx-autoplace"),duration=Number(value("--duration")),runId=String(process.env.STAGE_RUN_ID||"");
if(!/^EP\d{3}$/.test(episode)||!value("--input")||!value("--output")||!fs.existsSync(input)||!Number.isFinite(duration)||duration<=0||!runId)throw new Error("usage: mix_final_audio --episode EP### --input <concat.mp4> --output <final.mp4> --duration <sec> [--manifest <music_manifest.json>] inside a stage run");
if(path.relative(root,output).replaceAll("\\","/")!==`videos/${episode}/_tmp_final.mp4`)throw new Error("final audio mix output must target this episode's guarded concat temporary file");
const timeline=validateMusicTimeline({root,episode,manifestFile:manifest,expectedDuration:duration}),generatedSfx=validateSfxOverlays({root,episode,manifestFile:sfxManifest}),ambience=validateAmbienceBeds({root,episode,manifestFile:ambienceManifest,expectedDuration:duration});
const sotBinding=readSotManifest(root,episode,{file:sotManifestFile}),voiceClips=sotBinding?buildSotMixCues(sotBinding.document,{root,episode,durationSec:duration}):[];
const sectionBoundaries=buildSectionBoundaries({durationSec:duration,sections:timeline.cues});
if (autoplaceFile) await materializeSfxAutoplace({root, episode, planFile: autoplaceFile});
const ownedSfx=autoplaceFile?validateSfxAutoplace({root,episode,autoplaceFile}):{files:[],cues:[]},sfx={...generatedSfx,files:[...generatedSfx.files,...ownedSfx.files],cues:[...generatedSfx.cues,...ownedSfx.cues]};
const ffmpeg=process.env.FFMPEG_PATH||"ffmpeg";
let elementGains={music:[],ambience:[],sfx:[]},droppedSfx=[];
const stemRoot=path.join(root,"build","runtime","audio-stems",episode,runId); fs.mkdirSync(stemRoot,{recursive:true});
const renderMix = (mixPlan, destination) => {
  if (mixPlan.passthrough) { fs.copyFileSync(input, destination); return; }
  const ffargs=["-y","-i",input]; for(const file of mixPlan.inputs) ffargs.push("-stream_loop","-1","-i",file);
  ffargs.push("-filter_complex",mixPlan.filterComplex,"-map","0:v","-map",mixPlan.outputLabel,"-c:v","copy","-c:a","aac","-b:a","192k",destination);
  const result=spawnSync(ffmpeg,ffargs,{stdio:"inherit",shell:false}); if(result.status!==0) throw new Error(`ffmpeg music timeline mix failed with exit ${result.status}`);
};
const renderAndMeasureStems = (rows, iteration) => {
  elementGains={
    music:rows.filter(row=>row.type==="music").map(row=>row.gain),
    ambience:rows.filter(row=>row.type==="ambience").map(row=>row.gain),
    sfx:rows.filter(row=>row.type==="sfx").map(row=>row.gain),
  };
  droppedSfx=rows.filter(row=>row.type==="sfx"&&row.dropped).map(row=>Number(row.id.split("-").pop()));
  const mixPlan=buildAudioMixPlan(timeline,sfx,ambience,{ elementGains, droppedSfx, voiceClips, voPolicy:adaptiveVoPolicy, voiceId:narrationProfile.voiceId, root });
  const candidate=path.join(stemRoot,`mix-${iteration}.mp4`); renderMix(mixPlan,candidate);
    const stemPlan=buildAudioStemPlan(timeline,sfx,ambience,{ durationSec: duration, elementGains, droppedSfx, voiceClips, voPolicy:adaptiveVoPolicy, voiceId:narrationProfile.voiceId, root });
  const targets=[
    {id:"vo",type:"vo",label:stemPlan.labels.vo},
    ...(stemPlan.labels.bed?[{id:"bed",type:"bed",label:stemPlan.labels.bed}]:[]),
    ...stemPlan.labels.music.map(row=>({id:row.id,type:"music",label:row.label})),
    ...stemPlan.labels.ambience.map(row=>({id:row.id,type:"ambience",label:row.label})),
    ...stemPlan.labels.sfx.map(row=>({id:row.id,type:"sfx",label:row.label})),
  ].filter(row=>row.label);
  const measured=[];
  for (let index=0; index<targets.length; index += 1) {
    const target=targets[index],stemFile=path.join(stemRoot,`iteration-${iteration}-stem-${index}.wav`);
    const targetPlan=buildAudioStemPlan(timeline,sfx,ambience,{ durationSec: duration, elementGains, droppedSfx, voiceClips, targetLabel: target.label, voPolicy:adaptiveVoPolicy, voiceId:narrationProfile.voiceId, root });
    const ffargs=["-y","-i",input];
    for(const file of targetPlan.inputs) ffargs.push("-stream_loop","-1","-i",file);
    ffargs.push("-filter_complex",`${targetPlan.filterComplex};${target.label}aformat=sample_fmts=s16:sample_rates=48000:channel_layouts=mono[stem_out]`,"-map","[stem_out]","-t",String(duration),stemFile);
    const result=spawnSync(ffmpeg,ffargs,{stdio:"ignore",shell:false}); if(result.status!==0) throw new Error(`ffmpeg stem render failed at ${iteration}/${index}`); measured.push({file:stemFile,...target});
  }
  const voFile=measured.find(row=>row.type==="vo")?.file, windows=[];
  const audibleMusic=timeline.cues.filter(cue=>cue.mode!=="silence"), ambienceCues=ambience.cues||ambience.beds||[];
  for (const stem of measured.filter(row=>row.type!=="vo")) {
    const index=Number(stem.id.split("-").at(-1));
    const sourceCue=stem.type==="music"?audibleMusic[index]:stem.type==="ambience"?ambienceCues[index]:stem.type==="sfx"?sfx.cues[index]:null;
    const sourceStart=Number(sourceCue?.startSec??0),sourceEnd=Number(sourceCue?.endSec??(sourceStart+Number(sourceCue?.durationSeconds||duration)));
    const targetSections=stem.type==="bed"?sectionBoundaries:sectionBoundaries.filter(boundary=>!sourceCue?.sectionName||boundary.name===sourceCue.sectionName);
    for(const boundary of targetSections){
      const startSec=Math.max(boundary.startSec,stem.type==="bed"?boundary.startSec:sourceStart),endSec=Math.min(boundary.endSec,stem.type==="bed"?boundary.endSec:sourceEnd);
      if(endSec<=startSec)continue;
      const spanSec=endSec-startSec,sectionName=boundary.name;
      const window=stem.type==="sfx"
        ? measureSpeechBandWindow({voFile,sfxFile:stem.file,ffmpegPath:ffmpeg,startSec,durationSec:spanSec})
        : measureSpeechBandWindow({voFile,bedFile:stem.file,ffmpegPath:ffmpeg,startSec,durationSec:spanSec});
      const extra=stem.type==="ambience"?{ambienceLevelDb:Number(sourceCue?.levelDb),ambienceMeasuredLufs:measureRenderedAudio(stem.file,{ffmpegPath:ffmpeg,startSec,durationSec:spanSec}).integratedLufs}:{};
      const relatedElementIds=stem.type==="bed"?[...stemPlan.labels.music,...stemPlan.labels.ambience].map(row=>row.id):[stem.id];
      windows.push({...window,...extra,elementId:stem.id,type:stem.type,sectionName,relatedElementIds});
    }
  }
  for(const boundary of sectionBoundaries){
    const spanSec=Math.max(0,boundary.endSec-boundary.startSec);if(!spanSec)continue;
    const events=sfx.cues.filter(cue=>Number(cue.startSec)>=boundary.startSec&&Number(cue.startSec)<boundary.endSec);
    const perMinute=events.length*60/spanSec;
    windows.push({type:"sfx-density",sectionName:boundary.name,sfxPerMinute:perMinute,stingerPerMinute:events.filter(cue=>cue.kind==="stinger").length*60/spanSec,riserPerMinute:events.filter(cue=>cue.kind==="riser").length*60/spanSec,whooshPerMinute:events.filter(cue=>cue.kind==="whoosh").length*60/spanSec});
  }
  return { candidate, mixPlan, metrics:{ ...measureRenderedAudio(candidate,{ffmpegPath:ffmpeg}), windows } };
};
let plan=buildAudioMixPlan(timeline,sfx,ambience,{ elementGains, droppedSfx, voiceClips, voPolicy:adaptiveVoPolicy, voiceId:narrationProfile.voiceId, root });
try {
  const preProfileOutput=path.join(stemRoot,"pre-profile.mp4");
  if(plan.passthrough) fs.copyFileSync(input,preProfileOutput);
  else {
    const initialRows=[
      ...timeline.cues.filter(cue=>cue.mode!=="silence").map((_,index)=>({id:`music-${index}`,type:"music",gain:1})),
      ...(ambience.cues||ambience.beds||[]).map((_,index)=>({id:`ambience-${index}`,type:"ambience",gain:1})),
      ...sfx.cues.map((_,index)=>({id:`sfx-${index}`,type:"sfx",gain:1})),
    ];
    const remediation=remediateVoiceFirst({ elements:initialRows, maxIterations:3, qaOptions:{adaptiveContract}, measure:rows=>renderAndMeasureStems(rows, rows.reduce((max,row)=>Math.max(max,row._iteration||0),0)+1).metrics });
    const final=renderAndMeasureStems(remediation.elements, 9);
    validateAudioMetrics(final.metrics,{adaptiveContract});
    fs.copyFileSync(final.candidate,preProfileOutput); plan=final.mixPlan;
  }
  const encoded=spawnSync(ffmpeg,build1080MasterArgs({input:preProfileOutput,output,profile:deliveryProfile.profile}),{stdio:"inherit",shell:false,windowsHide:true,timeout:7200000});
  if(encoded.error||encoded.status!==0)throw new Error(`delivery-profile master encoding failed: ${encoded.stderr||encoded.error?.message||encoded.status}`);
} finally { fs.rmSync(stemRoot,{recursive:true,force:true}); }
const audioQaPath = audioQaFile ? projectFile(audioQaFile, "audio QA") : null;
let audioQa = audioQaPath ? validateAudioMetrics(JSON.parse(fs.readFileSync(audioQaPath, "utf8")),{adaptiveContract}) : null;
if (!audioQaPath) {
  const measured = measureRenderedAudio(output);
  audioQa = validateAudioMetrics(measured,{adaptiveContract});
}
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),attestationFile=path.join(root,"build",`audio_mix_${episode}.json`),audioQaBinding=audioQaFile?{path:path.relative(root,audioQaPath).replaceAll("\\","/"),sha256:sha(audioQaPath)}:null;
let ambienceEviction = { ok: true, evicted: [], failures: [] };
if (ambience.files?.length) {
  ambienceEviction = evictAmbienceFiles({root, episode, files: ambience.files.filter(row => row.source === "ai33-reviewed-generated"), stage: "S25-audio-mix"});
  if (!ambienceEviction.ok) throw new Error(`ambience zero-retention eviction failed: ${JSON.stringify(ambienceEviction.failures)}`);
}
const evictedAmbience = new Map(ambienceEviction.evicted.map(row => [row.path, row]));
const doc={schemaVersion:1,episode,runId,mixedAt:new Date().toISOString(),adaptiveContractSha256:adaptiveContract?.contractSha256||null,deliveryProfile:{id:deliveryProfile.id,path:deliveryProfile.path,sha256:deliveryProfile.sha256},narrationVoiceId:narrationProfile.voiceId,narrationProfile:"build/config/narration_profile.json",narrationProfileSha256,musicManifest:path.relative(root,timeline.manifestFile).replaceAll("\\","/"),musicManifestSha256:timeline.manifestSha256,musicStems:timeline.stemFiles.map(({cueId,name,relative,sha256})=>({cueId,name,path:relative,sha256,providerSupplied:true})),sfxManifest:path.relative(root,sfx.manifestFile).replaceAll("\\","/"),sfxManifestSha256:sfx.manifestSha256,...(sotBinding?{sotManifest:sotBinding.file,sotManifestSha256:sotBinding.sha256,sotClips:voiceClips.map(cue=>({id:cue.id,path:path.relative(root,cue.path).replaceAll("\\","/"),sha256:cue.fileSha256,startSec:cue.startSec,endSec:cue.endSec,audioMode:cue.audioMode}))}:{}),ambienceManifest:path.relative(root,ambience.manifestFile).replaceAll("\\","/"),ambienceManifestSha256:ambience.manifestSha256,ambienceFiles:ambience.files.map(({relative,sha256,cueId,source})=>({cueId,path:relative,sha256,source,retentionState:source==="ai33-reviewed-generated"?(evictedAmbience.has(relative)?"evicted-after-mix":"eviction-not-required"):"retained-fallback"})),...(audioQaBinding?{audioQa:audioQaBinding,audioQaStatus:audioQa.status}:{}),...(ownedSfx.autoplaceFile?{sfxAutoplace:path.relative(root,ownedSfx.autoplaceFile).replaceAll("\\","/"),sfxAutoplaceSha256:ownedSfx.autoplaceSha256,sfxAutoplaceLibrary:path.relative(root,ownedSfx.libraryFile).replaceAll("\\","/")}:{}),input:path.relative(root,input).replaceAll("\\","/"),inputSha256:sha(input),outputSha256:sha(output),durationSec:timeline.durationSec,passthrough:plan.passthrough,mastering:plan.mastering||null,ducking:plan.ducking||null,files:[...timeline.files,...sfx.files,...(sotBinding?.document.clips||[]).map(clip=>({cueId:clip.id,path:clip.file,sha256:clip.fileSha256||sha(projectFile(clip.file,"SOT audio"))}))].map(({relative,sha256,cueId,path:rel})=>({cueId,path:relative||rel,sha256}))};
const temp=`${attestationFile}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(doc,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,attestationFile,{removeSourceOnFailure:true});console.log(`AUDIO MIX PASS ${episode}: ${timeline.cues.length} timed cue(s), ${timeline.files.length} audio file(s)`);
for (const file of [...(ownedSfx.files || [])]) { try { fs.rmSync(file.path || file, {force:true}); } catch {} }
