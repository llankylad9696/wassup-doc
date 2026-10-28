#!/usr/bin/env node
// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — rendered chapter audio is checked against its stable timeline identity.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createRequire} from "node:module";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {buildPChapterAudioPlan,chapterMasterFilter,CHAPTER_MASTER,mixPChapterAudio,parseLoudnormJson} from "./lib/p_chapter_audio.mjs";
import {loadRenderedReviewPolicy,measureNarrationMixWindows} from "./lib/render_oracle.mjs";
import {validateDecodedAudioIdentity} from "./p11_render_chapters.mjs";

const EP_A=assertFixtureEpisode(["EP","9","45"].join("")),hash=value=>crypto.createHash("sha256").update(value).digest("hex"),summary='[Parsed_loudnorm_0 @ 0x1]\n{\n "input_i" : "-23.51",\n "input_tp" : "-5.02",\n "input_lra" : "1.50",\n "input_thresh" : "-33.81",\n "output_i" : "-14.03",\n "target_offset" : "0.03"\n}\n';
function fixture(root,{cues,voiceBytes=Buffer.from("retained voice"),bedBytes=Buffer.from("music bed")}={}){
  fs.mkdirSync(path.join(root,"assets"),{recursive:true});fs.mkdirSync(path.join(root,"build/config"),{recursive:true});fs.copyFileSync(new URL("../config/vo_master_policy.json",import.meta.url),path.join(root,"build/config/vo_master_policy.json"));
  fs.writeFileSync(path.join(root,"assets/retained.wav"),voiceBytes);fs.writeFileSync(path.join(root,"assets/bed.wav"),bedBytes);
  const policy={schemaVersion:"PAudioPolicyV1",policyId:"fixture-audio-policy",locale:"en-GB",sourceClasses:["owned","licensed"],allowedSilenceReasons:{music:[],sfx:[]},bedDensityByChapter:{"ch-1":1},sfxDensityLimitPerMinute:2,narrationGainDb:0,bedGainDb:-22,sfxGainDb:-12,duckingDb:-10,maxIncrementalCostUsd:0,userAuthorityHash:"a".repeat(64)},policyBytes=Buffer.from(JSON.stringify(policy)),policyPath="build/config/fixture_audio_policy.json";fs.writeFileSync(path.join(root,policyPath),policyBytes);const policyHash=hash(policyBytes),bedHash=hash(bedBytes),voiceHash=hash(voiceBytes);
  const context={root,episode:EP_A,runId:"run-fixture",policy:{audioPolicyRef:{path:policyPath,sha256:policyHash},audioPolicyHash:`sha256:${policyHash}`}},chapterInput={schemaVersion:"PChapterInputV1",chapterId:"ch-1",presentationStartMs:0,presentationEndMs:3000,narration:{path:"assets/retained.wav",sha256:voiceHash,sourceStartMs:0,durationMs:3000},audioCues:cues.map(cue=>({...cue,assetId:"asset-bed",sourceHash:bedHash}))},assetManifest={assets:[{assetId:"asset-bed",path:"assets/bed.wav",sourceHash:bedHash,kind:"audio"}]};return {context,chapterInput,assetManifest,bedHash};
}
const cue=(extra={})=>({cueId:"cue-a",kind:"music",timelineStartMs:400,timelineEndMs:2400,sourceOffsetMs:250,gainDb:-12,fadeInMs:150,fadeOutMs:250,automation:[],...extra});
test("decoded P11 audio is present, duration-bound, and not silent",()=>{
  const probe={format:{duration:"3.000"},streams:[{codec_type:"audio",duration:"3.000"}]},receipt={durationMs:3000,loudness:{integratedLufs:-14}},identity={chapterId:"fixture",audioElementId:"chapter-mix-fixture",mixSha256:"a".repeat(64),mixReceiptHash:"b".repeat(64)};
  const valid=validateDecodedAudioIdentity({probe,decodeResult:{status:0,stderr:"[Parsed_volumedetect] mean_volume: -21.1 dB\n[Parsed_volumedetect] max_volume: -2.0 dB"},receipt,fps:30,...identity});assert.equal(valid.streamCount,1);assert.equal(valid.meanDb,-21.1);assert.equal(valid.maxDb,-2);
  assert.throws(()=>validateDecodedAudioIdentity({probe:{format:{duration:"3.000"},streams:[]},decodeResult:{status:0},receipt,fps:30,...identity}),/no decoded audio stream/);
  assert.throws(()=>validateDecodedAudioIdentity({probe:{format:{duration:"3.000"},streams:[{codec_type:"audio",duration:"2.900"}]},decodeResult:{status:0},receipt,fps:30,...identity}),/more than one frame/);
  assert.throws(()=>validateDecodedAudioIdentity({probe,decodeResult:{status:0,stderr:"mean_volume: -inf dB\nmax_volume: -inf dB"},receipt,fps:30,...identity}),/is silent/);
});
test("mastering plan and fade guards",()=>{
  const root=makeTestTempDir("w446-audio-plan-");try{const f=fixture(root,{cues:[cue()]}),plan=buildPChapterAudioPlan({...f,root});assert(plan.filterComplex.includes("volume=0.251189,highpass=f=20,bass=g=-3:f=120,afade=t=in:st=0:d=0.150000,afade=t=out:st=1.750000:d=0.250000,adelay=400:all=1"));assert(plan.filterComplex.includes("[voice]asplit=3[voice_key_0][voice_main][voice_stem_pre]"));assert(plan.filterComplex.includes("[cue_ducked_0]asplit=2[cue0][music_part_0]"));assert.equal(plan.outputLabel,"[premix]");assert.deepEqual(plan.stemLabels,{voice:"[voice_stem]",music:"[music_stem]"});assert.equal(plan.applied.minCueFadeMs,30);assert.equal(plan.applied.musicTrimDb,0);
    const trimmed=buildPChapterAudioPlan({...f,root,musicTrimDb:-6});assert(trimmed.filterComplex.includes("volume=0.125893"));assert.throws(()=>buildPChapterAudioPlan({...f,root,musicTrimDb:1}),/musicTrimDb must/);
    const short=fixture(root,{cues:[cue({timelineStartMs:0,timelineEndMs:2000,fadeInMs:0,fadeOutMs:10})]}),guarded=buildPChapterAudioPlan({...short,root});assert.deepEqual(guarded.applied.cues[0]&&{fadeInMs:guarded.applied.cues[0].fadeInMs,fadeOutMs:guarded.applied.cues[0].fadeOutMs},{fadeInMs:30,fadeOutMs:30});assert(guarded.filterComplex.includes("afade=t=in:st=0:d=0.030000,afade=t=out:st=1.970000:d=0.030000"));
    const tiny=fixture(root,{cues:[cue({kind:"sfx",timelineStartMs:0,timelineEndMs:50,fadeInMs:20,fadeOutMs:25})]}),tinyPlan=buildPChapterAudioPlan({...tiny,root});assert.deepEqual({fadeInMs:tinyPlan.applied.cues[0].fadeInMs,fadeOutMs:tinyPlan.applied.cues[0].fadeOutMs},{fadeInMs:25,fadeOutMs:25});
    const sfxOnly=fixture(root,{cues:[cue({kind:"sfx"})]}),sfxPlan=buildPChapterAudioPlan({...sfxOnly,root});assert.equal(sfxPlan.stemLabels,null);assert(!sfxPlan.filterComplex.includes("[voice_stem_pre]"));
  }finally{removeTempDirSafe(root);}
});
test("loudnorm summary parses two-pass inputs",()=>{
  const measured=parseLoudnormJson(summary);assert.deepEqual(measured,{inputI:-23.51,inputTp:-5.02,inputLra:1.5,inputThresh:-33.81,targetOffset:0.03});assert.equal(chapterMasterFilter(measured),"loudnorm=I=-14:TP=-1.5:LRA=20:measured_I=-23.51:measured_TP=-5.02:measured_LRA=1.5:measured_thresh=-33.81:offset=0.03:linear=true:print_format=summary,aresample=48000");assert.equal(CHAPTER_MASTER.truePeakDbtp,-1.5);assert.throws(()=>parseLoudnormJson('{"input_i":"-inf"}'),error=>error.code==="QA_BLOCK");assert.throws(()=>parseLoudnormJson(""),error=>error.code==="QA_BLOCK");
});
test("voice over music remediation and post-master QA",()=>{
  const root=makeTestTempDir("w446-audio-mix-");try{const f=fixture(root,{cues:[cue()]}),filters=[],stemMusic=[-25,-31],spawn=(binary,args)=>{if(binary==="ffprobe-fixture")return {status:0,stdout:JSON.stringify({format:{duration:"3.000000"},streams:[{codec_type:"audio",codec_name:"pcm_s24le",sample_rate:"48000",channels:2}]})};if(args.includes("-filter_complex")){filters.push(args[args.indexOf("-filter_complex")+1]);for(let i=0;i<args.length;i++)if(args[i]==="-c:a"&&args[i+1]==="pcm_s24le"&&args[i+2]?.endsWith(".wav"))fs.writeFileSync(args[i+2],"wav");return {status:0,stderr:""};}if(args.includes("null"))return {status:0,stderr:summary};const out=args.at(-1);fs.writeFileSync(out,"mastered");return {status:0,stderr:""};},measure=file=>{const base=path.basename(file);if(base.startsWith(".voice_stem"))return {integratedLufs:-20};if(base.startsWith(".music_stem"))return {integratedLufs:stemMusic.shift()};return {integratedLufs:-14.1,truePeakDbtp:-1.6,clipping:false,method:"fixture"};};
    const result=mixPChapterAudio({...f,spawn,measure,ffmpegPath:"ffmpeg-fixture",ffprobePath:"ffprobe-fixture"});assert.equal(result.receipt.voiceOverMusicDb,11);assert.equal(result.receipt.musicTrimDb,-6);assert.equal(result.receipt.remediated,true);assert.equal(result.receipt.master.measured.inputI,-23.51);assert.equal(result.receipt.master.mode,"two-pass-linear");assert.equal(filters.length,2);assert(filters[1].includes("volume=0.125893"));assert(!fs.readdirSync(path.join(root,"videos",EP_A,"chapters/ch-1")).some(name=>/^\.(chapter_premix|voice_stem|music_stem|chapter_mix\.)/.test(name)));
  }finally{removeTestTemp(root);}
});
test("chapter voice/music stems retain phrase-level rendered review hashes",()=>{
  const windows=[{windowId:"phrase-0001",startMs:0,endMs:1000,wordIds:["w-1","w-2"]}],review=measureNarrationMixWindows({voiceFile:".voice_stem.fixture.wav",musicFile:".music_stem.fixture.wav",windows,
    policy:loadRenderedReviewPolicy(process.cwd()),measureBand:(file)=>({lufs:file.includes("voice")?-20:-31}),hashWindow:(file,options)=>`${file}:${options.startSec}:${options.durationSec}`});
  assert.equal(review.status,"PASS");assert.equal(review.windows[0].voiceOverMusicDb,11);assert.match(review.windows[0].audioWindowHash,/^[a-f0-9]{64}$/);
});
function removeTestTemp(root){removeTempDirSafe(root);}
test("real ffmpeg chapter master",{timeout:120000},()=>{
  const require=createRequire(import.meta.url),ffmpeg=require("ffmpeg-static"),ffprobe=require("ffprobe-static").path;if(!ffmpeg||!fs.existsSync(ffmpeg)||!fs.existsSync(ffprobe))return;
  const root=makeTestTempDir("w446-audio-real-");try{fs.mkdirSync(path.join(root,"assets"),{recursive:true});const mk=(file,source)=>{const result=require("node:child_process").spawnSync(ffmpeg,["-hide_banner","-y","-f","lavfi","-i",source,"-ac","2","-c:a","pcm_s16le",file],{encoding:"utf8",shell:false,windowsHide:true,timeout:90000});if(result.error?.code==="EPERM"||result.status===null)return false;assert.equal(result.status,0,result.stderr);return true;};if(!mk(path.join(root,"assets/retained.wav"),"sine=frequency=220:sample_rate=48000:duration=4")||!mk(path.join(root,"assets/bed.wav"),"anoisesrc=color=pink:sample_rate=48000:duration=4:amplitude=0.1"))return;
    const original=fixture(root,{cues:[{...cue(),timelineStartMs:0,timelineEndMs:3000,gainDb:-22,fadeInMs:100,fadeOutMs:150}],voiceBytes:fs.readFileSync(path.join(root,"assets/retained.wav")),bedBytes:fs.readFileSync(path.join(root,"assets/bed.wav"))});const result=mixPChapterAudio({...original,ffmpegPath:ffmpeg,ffprobePath:ffprobe});assert(result.receipt.loudness.integratedLufs>=-15&&result.receipt.loudness.integratedLufs<=-13);assert(result.receipt.loudness.truePeakDbtp<=-1);assert(result.receipt.voiceOverMusicDb>=10);assert.equal(result.receipt.remediated,false);assert.equal(result.receipt.sampleRateHz,48000);assert.equal(result.receipt.channels,2);assert(fs.existsSync(path.join(root,result.path)));
  }finally{removeTempDirSafe(root);}
});
