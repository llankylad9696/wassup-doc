#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {buildAudioMixPlan,buildAudioStemPlan,validateMusicTimeline,validateSfxOverlays,validateSfxAutoplace,validateAmbienceBeds} from "./lib/audio_timeline.mjs";
import {validateAudioMetrics, measureRenderedAudio, measureSpeechBandWindow, remediateVoiceFirst} from "./lib/audio_qa.mjs";
import {materializeSfxAutoplace} from "./author_sfx_autoplace.mjs";
import {evictAmbienceFiles} from "./lib/ai33_music_client.mjs";

verifyGateIntegrity("mix_final_audio.mjs");
const root=process.cwd(),args=process.argv.slice(2),value=flag=>{const i=args.indexOf(flag);return i>=0?args[i+1]:"";};
const projectFile = (relative, label) => { const target = path.resolve(root, relative); if (path.isAbsolute(relative) || (target !== root && !target.startsWith(`${root}${path.sep}`))) throw new Error(`${label} must remain inside the project`); return target; };
const episode=String(value("--episode")).toUpperCase(),input=path.resolve(root,value("--input")),output=path.resolve(root,value("--output")),manifest=value("--manifest")||"assets/audio/music/music_manifest.json",sfxManifest=value("--sfx-manifest")||"assets/audio/sfx/generated_sfx_manifest.json",ambienceManifest=value("--ambience-manifest"),audioQaFile=value("--audio-qa"),autoplaceFile=value("--sfx-autoplace"),duration=Number(value("--duration")),runId=String(process.env.STAGE_RUN_ID||"");
if(!/^EP\d{3}$/.test(episode)||!value("--input")||!value("--output")||!fs.existsSync(input)||!Number.isFinite(duration)||duration<=0||!runId)throw new Error("usage: mix_final_audio --episode EP### --input <concat.mp4> --output <final.mp4> --duration <sec> [--manifest <music_manifest.json>] inside a stage run");
const timeline=validateMusicTimeline({root,episode,manifestFile:manifest,expectedDuration:duration}),generatedSfx=validateSfxOverlays({root,episode,manifestFile:sfxManifest}),ambience=ambienceManifest?validateAmbienceBeds({root,episode,manifestFile:ambienceManifest,expectedDuration:duration}):{files:[],cues:[]};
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
  const mixPlan=buildAudioMixPlan(timeline,sfx,ambience,{ elementGains, droppedSfx });
  const candidate=path.join(stemRoot,`mix-${iteration}.mp4`); renderMix(mixPlan,candidate);
  const stemPlan=buildAudioStemPlan(timeline,sfx,ambience,{ durationSec: duration, elementGains, droppedSfx });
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
    const targetPlan=buildAudioStemPlan(timeline,sfx,ambience,{ durationSec: duration, elementGains, droppedSfx, targetLabel: target.label });
    const ffargs=["-y","-i",input];
    for(const file of targetPlan.inputs) ffargs.push("-stream_loop","-1","-i",file);
    ffargs.push("-filter_complex",`${targetPlan.filterComplex};${target.label}aformat=sample_fmts=s16:sample_rates=48000:channel_layouts=mono[stem_out]`,"-map","[stem_out]","-t",String(duration),stemFile);
    const result=spawnSync(ffmpeg,ffargs,{stdio:"ignore",shell:false}); if(result.status!==0) throw new Error(`ffmpeg stem render failed at ${iteration}/${index}`); measured.push({file:stemFile,...target});
  }
  const voFile=measured.find(row=>row.type==="vo")?.file, windows=[];
  for (const stem of measured.filter(row=>row.type!=="vo")) {
    const window=stem.type==="sfx"
      ? measureSpeechBandWindow({voFile,sfxFile:stem.file,ffmpegPath:ffmpeg})
      : measureSpeechBandWindow({voFile,bedFile:stem.file,ffmpegPath:ffmpeg});
    const relatedElementIds=stem.type==="bed"
      ? [...stemPlan.labels.music,...stemPlan.labels.ambience].map(row=>row.id)
      : [stem.id];
    windows.push({...window,elementId:stem.id,type:stem.type,relatedElementIds});
  }
  return { candidate, mixPlan, metrics:{ ...measureRenderedAudio(candidate,{ffmpegPath:ffmpeg}), windows } };
};
let plan=buildAudioMixPlan(timeline,sfx,ambience,{ elementGains, droppedSfx });
try {
  if(plan.passthrough) fs.copyFileSync(input,output);
  else {
    const initialRows=[
      ...timeline.cues.filter(cue=>cue.mode!=="silence").map((_,index)=>({id:`music-${index}`,type:"music",gain:1})),
      ...(ambience.cues||ambience.beds||[]).map((_,index)=>({id:`ambience-${index}`,type:"ambience",gain:1})),
      ...sfx.cues.map((_,index)=>({id:`sfx-${index}`,type:"sfx",gain:1})),
    ];
    const remediation=remediateVoiceFirst({ elements:initialRows, maxIterations:3, measure:rows=>renderAndMeasureStems(rows, rows.reduce((max,row)=>Math.max(max,row._iteration||0),0)+1).metrics });
    const final=renderAndMeasureStems(remediation.elements, 9);
    validateAudioMetrics(final.metrics);
    fs.copyFileSync(final.candidate,output); plan=final.mixPlan;
  }
} finally { fs.rmSync(stemRoot,{recursive:true,force:true}); }
const audioQaPath = audioQaFile ? projectFile(audioQaFile, "audio QA") : null;
let audioQa = audioQaPath ? validateAudioMetrics(JSON.parse(fs.readFileSync(audioQaPath, "utf8"))) : null;
if (!audioQaPath) {
  const measured = measureRenderedAudio(output);
  audioQa = validateAudioMetrics(measured);
}
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),attestationFile=path.join(root,"build",`audio_mix_${episode}.json`),audioQaBinding=audioQaFile?{path:path.relative(root,audioQaPath).replaceAll("\\","/"),sha256:sha(audioQaPath)}:null;
let ambienceEviction = { ok: true, evicted: [], failures: [] };
if (ambience.files?.length) {
  ambienceEviction = evictAmbienceFiles({root, episode, files: ambience.files.filter(row => row.source === "ai33-reviewed-generated"), stage: "S25-audio-mix"});
  if (!ambienceEviction.ok) throw new Error(`ambience zero-retention eviction failed: ${JSON.stringify(ambienceEviction.failures)}`);
}
const evictedAmbience = new Map(ambienceEviction.evicted.map(row => [row.path, row]));
const doc={schemaVersion:1,episode,runId,mixedAt:new Date().toISOString(),musicManifest:path.relative(root,timeline.manifestFile).replaceAll("\\","/"),musicManifestSha256:timeline.manifestSha256,sfxManifest:path.relative(root,sfx.manifestFile).replaceAll("\\","/"),sfxManifestSha256:sfx.manifestSha256,...(ambienceManifest?{ambienceManifest:path.relative(root,ambience.manifestFile).replaceAll("\\","/"),ambienceManifestSha256:ambience.manifestSha256,ambienceFiles:ambience.files.map(({relative,sha256,cueId,source})=>({cueId,path:relative,sha256,source,retentionState:source==="ai33-reviewed-generated"?(evictedAmbience.has(relative)?"evicted-after-mix":"eviction-not-required"):"retained-fallback"}))}:{}),...(audioQaBinding?{audioQa:audioQaBinding,audioQaStatus:audioQa.status}:{}),...(ownedSfx.autoplaceFile?{sfxAutoplace:path.relative(root,ownedSfx.autoplaceFile).replaceAll("\\","/"),sfxAutoplaceSha256:ownedSfx.autoplaceSha256,sfxAutoplaceLibrary:path.relative(root,ownedSfx.libraryFile).replaceAll("\\","/")}:{}),input:path.relative(root,input).replaceAll("\\","/"),inputSha256:sha(input),outputSha256:sha(output),durationSec:timeline.durationSec,passthrough:plan.passthrough,mastering:plan.mastering||null,ducking:plan.ducking||null,files:[...timeline.files,...sfx.files].map(({relative,sha256,cueId})=>({cueId,path:relative,sha256}))};
const temp=`${attestationFile}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(doc,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,attestationFile);console.log(`AUDIO MIX PASS ${episode}: ${timeline.cues.length} timed cue(s), ${timeline.files.length} audio file(s)`);
for (const file of [...(ownedSfx.files || [])]) { try { fs.rmSync(file.path || file, {force:true}); } catch {} }
