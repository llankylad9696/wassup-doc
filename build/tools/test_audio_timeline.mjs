#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {buildAudioMixPlan,buildMusicMixPlan,validateMusicTimeline,validateSfxOverlays} from "./lib/audio_timeline.mjs";
import {validateSfxPlan} from "./validate_sfx_plan.mjs";

const projectRoot=process.cwd(),episode=`EP${String(900).padStart(3,"0")}`,root=fs.mkdtempSync(path.join(os.tmpdir(),"audio-timeline-")),write=(rel,value)=>{const file=path.join(root,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);return file;},sha=rel=>crypto.createHash("sha256").update(fs.readFileSync(path.join(root,rel))).digest("hex");
write("build/music_plan.json","plan");write("review.json","review");write("music/a.mp3","a-bytes");write("music/b.mp3","b-bytes");
write(`videos/${episode}/build/transcript/audio.json`,JSON.stringify({segments:[{start:0,end:180,text:"fixture"}]}));assert.deepEqual(validateSfxPlan({episode,cues:[]},root),{episode,cues:0,durationSec:180,maxGeneratedCues:2});assert.throws(()=>validateSfxPlan({episode,cues:[{name:"boom",text:"precise short impact",beatId:"beat-1",startSec:5,durationSeconds:2,volume:.4,priorMissEvidence:["owned miss","provider miss"]}]},root),/substantive owned-library/);
const manifest={schemaVersion:2,episode,planFile:"build/music_plan.json",planSha256:sha("build/music_plan.json"),reviewAttestation:"review.json",reviewAttestationSha256:sha("review.json"),cues:[
  {id:"opening",mode:"owned-library",file:"music/a.mp3",fileSha256:sha("music/a.mp3"),startSec:0,endSec:4,status:"selected-owned",mix:{integratedLufs:-24,narrationDuckingDb:-10}},
  {id:"breath",mode:"silence",startSec:4,endSec:6,status:"intentional-silence"},
  {id:"close",mode:"suno-generated",file:"music/b.mp3",fileSha256:sha("music/b.mp3"),startSec:6,endSec:10,status:"selected-reviewed",mix:{integratedLufs:-24,narrationDuckingDb:-9}},
]};write("music_manifest.json",JSON.stringify(manifest));
const timeline=validateMusicTimeline({root,episode,manifestFile:"music_manifest.json",expectedDuration:10});assert.equal(timeline.files.length,2);const plan=buildMusicMixPlan(timeline);assert.equal(plan.inputs.length,2);assert.match(plan.filterComplex,/adelay=6000/);assert.match(plan.filterComplex,/sidechaincompress/);
write("sfx_plan.json","sfx-plan");write("sfx/click.mp3","click-bytes");const sfxManifest={schemaVersion:2,episode,plan:"sfx_plan.json",planSha256:sha("sfx_plan.json"),producerRunId:"producer",reviewerRunId:"reviewer",reviewAttestation:"sfx_attestation.json",cues:[{name:"click",file:"sfx/click.mp3",fileSha256:sha("sfx/click.mp3"),startSec:2.5,durationSeconds:1,volume:.4,status:"approved"}]};write("sfx_manifest.json",JSON.stringify(sfxManifest));write("sfx_attestation.json",JSON.stringify({manifestSha256:sha("sfx_manifest.json"),producerRunId:"producer",reviewerRunId:"reviewer",reviewedCueNames:["click"]}));const sfx=validateSfxOverlays({root,episode,manifestFile:"sfx_manifest.json"}),audioPlan=buildAudioMixPlan(timeline,sfx);assert.equal(audioPlan.inputs.length,3);assert.match(audioPlan.filterComplex,/adelay=2500/);
const allSilence=structuredClone(manifest);allSilence.cues=[{id:"quiet",mode:"silence",startSec:0,endSec:10,status:"intentional-silence"}];write("music_manifest.json",JSON.stringify(allSilence));assert.equal(buildMusicMixPlan(validateMusicTimeline({root,episode,manifestFile:"music_manifest.json",expectedDuration:10})).passthrough,true);
write("empty_sfx_plan.json",JSON.stringify({episode,cues:[]}));const emptyGeneration=spawnSync(process.execPath,[path.join(projectRoot,"build/tools/generate_sfx_ai33.mjs"),"--plan","empty_sfx_plan.json"],{cwd:root,encoding:"utf8",env:{...process.env,STAGE_RUN_ID:"fixture-stage",PRODUCTION_AGENT:"fixture"}});assert.equal(emptyGeneration.status,0,emptyGeneration.stderr);assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,"assets/audio/sfx/generated_sfx_manifest.json"),"utf8")).cues,[],"zero-generation path writes a truthful empty manifest without contacting AI33");
const ffmpeg=process.env.FFMPEG_PATH||path.join(projectRoot,"node_modules","ffmpeg-static","ffmpeg.exe"),ffprobe=process.env.FFPROBE_PATH||path.join(projectRoot,"node_modules","ffprobe-static","bin","win32",process.arch==="ia32"?"ia32":"x64","ffprobe.exe"),base=path.join(root,"base.mp4"),toneA=path.join(root,"tone-a.wav"),toneB=path.join(root,"tone-b.wav"),click=path.join(root,"click.wav"),mixed=path.join(root,"mixed.mp4");
for(const command of [
  ["-y","-f","lavfi","-i","color=c=black:s=320x180:d=3","-f","lavfi","-i","sine=frequency=220:duration=3","-shortest","-c:v","libx264","-c:a","aac",base],
  ["-y","-f","lavfi","-i","sine=frequency=440:duration=1",toneA],
  ["-y","-f","lavfi","-i","sine=frequency=660:duration=1",toneB],
  ["-y","-f","lavfi","-i","sine=frequency=880:duration=0.2",click],
]){const result=spawnSync(ffmpeg,command,{encoding:"utf8"});assert.equal(result.status,0,result.stderr);}
const liveTimeline={files:[{path:toneA},{path:toneB}],cues:[{id:"a",mode:"owned-library",startSec:0,endSec:1,integratedLufs:-24,duckDb:-10,inputIndex:1},{id:"silence",mode:"silence",startSec:1,endSec:2},{id:"b",mode:"suno-generated",startSec:2,endSec:3,integratedLufs:-24,duckDb:-10,inputIndex:2}]},liveSfx={files:[{path:click}],cues:[{name:"click",startSec:1.5,durationSeconds:.2,volume:.4}]},livePlan=buildAudioMixPlan(liveTimeline,liveSfx),liveArgs=["-y","-i",base];for(const file of livePlan.inputs)liveArgs.push("-stream_loop","-1","-i",file);liveArgs.push("-filter_complex",livePlan.filterComplex,"-map","0:v","-map",livePlan.outputLabel,"-c:v","copy","-c:a","aac","-b:a","128k",mixed);const liveMix=spawnSync(ffmpeg,liveArgs,{encoding:"utf8"});assert.equal(liveMix.status,0,liveMix.stderr);const mixedDuration=Number(spawnSync(ffprobe,["-v","error","-show_entries","format=duration","-of","csv=p=0",mixed],{encoding:"utf8"}).stdout.trim());assert(Math.abs(mixedDuration-3)<.15,`mixed duration ${mixedDuration} must preserve the locked 3s timeline within codec padding`);
assert(livePlan.inputs.includes(click), "mixed audio plan includes an owned SFX input");
for(const mutate of [
  doc=>{doc.cues[1].startSec=5;},doc=>{doc.cues[0].fileSha256="0".repeat(64);},doc=>{doc.episode=`EP${String(901).padStart(3,"0")}`;},doc=>{doc.cues[0].status="unreviewed";},doc=>{doc.cues[0].file="../escape.mp3";},
]){const broken=structuredClone(manifest);mutate(broken);write("music_manifest.json",JSON.stringify(broken));assert.throws(()=>validateMusicTimeline({root,episode,manifestFile:"music_manifest.json",expectedDuration:10}));}
fs.rmSync(root,{recursive:true,force:true});console.log("test_audio_timeline: PASS");
