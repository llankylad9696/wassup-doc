#!/usr/bin/env node
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {evaluateRenderOracle,measureNarrationMixWindows,measureRenderOracle,narrationPhraseWindows,parseDetectorRuns,runChapterRenderOracle} from "./lib/render_oracle.mjs";
import {auditPChapterOutput} from "./lib/p_chapter_audit.mjs";
import {loadDeliveryProfile} from "./lib/delivery_profiles.mjs";

const require=createRequire(import.meta.url),EP_A=assertFixtureEpisode(["EP","9","45"].join("")),sha=value=>crypto.createHash("sha256").update(value).digest("hex"),profile=loadDeliveryProfile(process.cwd()).profile;
test("detector runs include terminal-open intervals",()=>{assert.deepEqual(parseDetectorRuns("black_start:0 black_duration:1 black_start:2","black",5),[1,3]);assert.deepEqual(parseDetectorRuns("lavfi.freezedetect.freeze_start: 1 lavfi.freezedetect.freeze_duration: 2","freeze",4),[2]);assert.deepEqual(parseDetectorRuns("silence_start: 1.2 silence_end: 4.5 | silence_duration: 3.3","silence",5),[3.3]);assert.throws(()=>parseDetectorRuns("","both"),/unsupported detector kind/);});
test("oracle evaluation uses frozen targets and stable finding order",()=>{
  const measurement={schemaVersion:"RenderOracleMeasurementV1",file:"x.mp4",durationSeconds:4,blackRunsSeconds:[0.2],freezeRunsSeconds:[1.1],silenceRunsSeconds:[2.5],integratedLufs:-17,truePeakDbtp:-0.5,clipping:true};
  const report=evaluateRenderOracle({measurement,profile,scope:"final"});assert.deepEqual(report.findings.map(row=>row.code),["RENDER_ORACLE_BLACK","RENDER_ORACLE_FREEZE","RENDER_ORACLE_SILENCE","RENDER_ORACLE_LOUDNESS","RENDER_ORACLE_TRUE_PEAK","RENDER_ORACLE_CLIPPING"]);assert.equal(report.scope,"final");assert.throws(()=>evaluateRenderOracle({measurement,profile,scope:"both"}),/scope must be chapter or final/);
});
test("aligned speech phrases receive separate music-masking windows",()=>{
  const words=[{wordId:"w-1",text:"The",startMs:0,endMs:200},{wordId:"w-2",text:"answer.",startMs:200,endMs:500},{wordId:"w-3",text:"Later",startMs:800,endMs:1000},{wordId:"w-4",text:"today?",startMs:1000,endMs:1300}],windows=narrationPhraseWindows(words);
  assert.deepEqual(windows.map(row=>row.wordIds),[["w-1","w-2"],["w-3","w-4"]]);
  const policy={narrationMix:{minimumVoiceOverMusicDb:{value:10},speechBandHz:{value:[1000,4000]}},},review=measureNarrationMixWindows({voiceFile:"voice.wav",musicFile:"music.wav",windows,policy,measureBand:(file,{startSec})=>({lufs:file==="voice.wav"?-20:startSec===0?-31:-29}),hashWindow:(file,{startSec})=>`${file}:${startSec}`});
  assert.deepEqual(review.findings.map(row=>row.windowId),["phrase-0002"]);assert.equal(review.windows[0].audioWindowHash.length,64);
});
test("measurement commands and stub skip",()=>{
  const calls=[],spawn=(binary,args,options)=>{calls.push({binary,args,options});return {status:0,stderr:""};},measureAudio=()=>({integratedLufs:-14,truePeakDbtp:-2,clipping:false});
  const measured=measureRenderOracle({file:"C:/fixture/render.mp4",profile,durationSeconds:3,ffmpegPath:"ffmpeg-fixture",spawn,measureAudio});assert.equal(calls.length,2);assert.equal(calls[0].args[calls[0].args.indexOf("-vf")+1],"blackdetect=d=0.05:pix_th=0.10:pic_th=0.98,freezedetect=n=-50dB:d=1");assert.equal(calls[1].args[calls[1].args.indexOf("-af")+1],"silencedetect=noise=-60dB:d=2.5");assert.equal(measured.file,"render.mp4");assert.equal(runChapterRenderOracle({file:"x",renderResult:{real:false},durationSeconds:3,profile,spawn:()=>{throw Error("should skip");}}).skipped,"stub-render");
});
test("chapter audit requires passing oracle",()=>{
  const root=makeTestTempDir("w446-render-audit-");try{
    fs.mkdirSync(path.join(root,"build/schemas"),{recursive:true});fs.copyFileSync(new URL("../schemas/PChapterAuditV1.schema.json",import.meta.url),path.join(root,"build/schemas/PChapterAuditV1.schema.json"));
    const dir=path.join(root,"videos",EP_A,"chapters/ch-1");fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,"render.mp4"),"render bytes");fs.writeFileSync(path.join(dir,"chapter_mix.wav"),"mix bytes");
    const audioReceipt={path:`videos/${EP_A}/chapters/ch-1/chapter_mix.wav`,outputHash:sha("mix bytes"),durationMs:3000,sampleRateHz:48000,channels:2},probe={format:{duration:"3.000"},streams:[{codec_type:"video",codec_name:"h264",width:1920,height:1080,r_frame_rate:"30/1"},{codec_type:"audio",codec_name:"aac",sample_rate:"48000",channels:2}]},context={episode:EP_A,runId:"run-fixture",deliveryProfile:loadDeliveryProfile(process.cwd())},renderGraph={graphHash:"a".repeat(64)},chapterInput={chapterId:"ch-1",presentationStartMs:0,presentationEndMs:3000},composition={inputHash:"b".repeat(64)};
    const failing=evaluateRenderOracle({measurement:{schemaVersion:"RenderOracleMeasurementV1",file:"x",durationSeconds:3,blackRunsSeconds:[0.2],freezeRunsSeconds:[],silenceRunsSeconds:[],integratedLufs:-14,truePeakDbtp:-2,clipping:false},profile,scope:"chapter"});
    assert.throws(()=>auditPChapterOutput({root,context,renderGraph,chapterInput,composition,audioReceipt,probe,oracle:failing}),error=>error.code==="QA_BLOCK"&&error.message.includes("render oracle RENDER_ORACLE_BLACK: black run 0.200 s exceeds 0.05 s"));
    const passing=evaluateRenderOracle({measurement:{schemaVersion:"RenderOracleMeasurementV1",file:"x",durationSeconds:3,blackRunsSeconds:[],freezeRunsSeconds:[],silenceRunsSeconds:[],integratedLufs:-14,truePeakDbtp:-2,clipping:false},profile,scope:"chapter"});const audit=auditPChapterOutput({root,context,renderGraph,chapterInput,composition,audioReceipt,probe,oracle:passing});assert.equal(audit.chapters[0].pass,true);assert.equal(audit.measurements.oracle.ok,true);
    assert.throws(()=>auditPChapterOutput({root,context,renderGraph,chapterInput,composition,audioReceipt,probe}),error=>error.code==="QA_BLOCK"&&error.message.includes("measured render renderOracle check failed"));
  }finally{removeTempDirSafe(root);}
});
test("oracle production path is wired and real ffmpeg detects black and silence",{timeout:120000},()=>{
  const ffmpeg=require("ffmpeg-static");if(!ffmpeg||!fs.existsSync(ffmpeg))return;
    const root=makeTestTempDir("w446-oracle-");try{
    const make=(file,video,audio)=>{const r=require("node:child_process").spawnSync(ffmpeg,["-hide_banner","-y","-f","lavfi","-i",video,"-f","lavfi","-i",audio,"-shortest","-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac",file],{encoding:"utf8",shell:false,windowsHide:true,timeout:90000});if(r.error?.code==="EPERM"||r.status===null)return false;assert.equal(r.status,0,r.stderr);return true;};
    const black=path.join(root,"black.mp4"),silent=path.join(root,"silent.mp4");if(!make(black,"color=c=black:s=320x180:r=30:d=3","sine=frequency=440:sample_rate=48000:duration=3")||!make(silent,"testsrc2=s=320x180:r=30:d=3","anoisesrc=sample_rate=48000:amplitude=0.0001:duration=3"))return;
    const blackCodes=evaluateRenderOracle({measurement:measureRenderOracle({file:black,profile,durationSeconds:3,ffmpegPath:ffmpeg}),profile,scope:"chapter"}).findings.map(row=>row.code);assert(blackCodes.includes("RENDER_ORACLE_BLACK"));assert(blackCodes.includes("RENDER_ORACLE_FREEZE"));assert(blackCodes.includes("RENDER_ORACLE_LOUDNESS"));assert(!blackCodes.includes("RENDER_ORACLE_SILENCE"));
    const silentCodes=evaluateRenderOracle({measurement:measureRenderOracle({file:silent,profile,durationSeconds:3,ffmpegPath:ffmpeg}),profile,scope:"chapter"}).findings.map(row=>row.code);assert(silentCodes.includes("RENDER_ORACLE_SILENCE"));assert(silentCodes.includes("RENDER_ORACLE_LOUDNESS"));assert(!silentCodes.includes("RENDER_ORACLE_BLACK"));
    const missing=measureRenderOracle({file:silent,profile,durationSeconds:3,ffmpegPath:ffmpeg,measureAudio:()=>{throw Object.assign(Error("x"),{code:"audio-qa-measurement-missing"});}});assert.equal(missing.integratedLufs,null);assert(evaluateRenderOracle({measurement:missing,profile,scope:"chapter"}).findings.some(row=>row.message==="integrated loudness is not measurable"));
    const p11=fs.readFileSync(new URL("./p11_render_chapters.mjs",import.meta.url),"utf8"),p12=fs.readFileSync(new URL("./lib/p_delivery_adapters.mjs",import.meta.url),"utf8");assert(p11.includes("runChapterRenderOracle")&&p11.includes("spawnSync,oracle});"));assert(p12.includes("evaluateRenderOracle(")&&p12.includes("delivery/render_oracle.json")&&p12.includes("P12 final render oracle failed"));
  }finally{removeTempDirSafe(root);}
});
