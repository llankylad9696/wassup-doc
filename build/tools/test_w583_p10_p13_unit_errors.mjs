#!/usr/bin/env node
// W583: one bad unit must never BLOCK a whole P10/P11/P13 stage. A raw error with an unknown code reaching classifyPFailure
// becomes SCHEMA_MISMATCH BLOCKED non-retryable and stops the unattended pipeline for hours. Each case below closes only
// its own unit (P10 fingerprint skip / P08 replacement flag) or becomes retryable (P11 RENDER_FAILURE, P10/P13 locks ->
// TRANSPORT_FAILURE), while siblings proceed; ffmpeg that cannot start and programming errors still throw.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import sharp from "sharp";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {fingerprintSelectedAssets} from "./lib/p_visual_integrity.mjs";
import {enhancePSelectedMedia} from "./lib/p_media_enhance.mjs";
import {loadFramingPolicy} from "./lib/media_geometry.mjs";
import {mixPChapterAudio} from "./lib/p_chapter_audio.mjs";
import {p11RenderErrorCode} from "./p11_render_chapters.mjs";
import {purgeP13RunMedia} from "./lib/episode_media_retention.mjs";
import {writeClearAuthorization} from "./lib/episode_clear_gate.mjs";
import {classifyPFailure} from "./lib/p_stage_runtime.mjs";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const EPISODE=assertFixtureEpisode(["EP","9","58"].join(""),"W583 unit-error fixture"),RUN=`run-v1-${"a".repeat(64)}`;
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const retryable=error=>classifyPFailure({error}).error.retryable===true;
const quiet=async fn=>{const warn=console.warn;console.warn=()=>{};try{return await fn();}finally{console.warn=warn;}};
async function png(root,name,hue=0){const file=path.join(root,"assets",name);fs.mkdirSync(path.dirname(file),{recursive:true});await sharp({create:{width:640,height:360,channels:3,background:{r:40+hue,g:120,b:200-hue}}}).png().toFile(file);return `assets/${name}`;}
function junk(root,name){const file=path.join(root,"assets",name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`not media ${name}`);return `assets/${name}`;}
const asset=(root,id,rel,kind)=>({assetId:`asset-${id}`,candidateId:`cand-${id}`,kind,path:rel,sourceHash:sha(path.join(root,rel)),rightsReceiptHash:"b".repeat(64),geometry:{width:640,height:360}});
function graphFor(assets){return {nodes:assets.map((a,i)=>({nodeId:`node-${i}`,kind:"visual",assetId:a.assetId,beatId:`beat-${i}`,treatmentParameters:{visualIntegrity:{grade:{reason:null}}}})),assetRefs:assets.map(a=>({assetId:a.assetId,sourceHash:a.sourceHash}))};}
const enhancePolicy={enabled:true,upscale:{enabled:false},filmRestore:{enabled:false}};
// Synthetic 160x90 luma probe: black top/bottom bars around moving texture, so the plan crops and builds a derivative.
function letterboxFrames(){const w=160,h=90,out=Buffer.alloc(w*h*6);for(let f=0;f<6;f++)for(let y=0;y<h;y++)for(let x=0;x<w;x++)out[f*w*h+y*w+x]=y<12||y>=78?0:60+((x*7+y*13+f*37)%150);return out;}

test("P10 fingerprints: an undecodable still and a video whose frame grab fails lose only their own fingerprint",async()=>{
  const root=makeTestTempDir("w583-fp-");
  try{
    const good=asset(root,"good",await png(root,"good.png"),"image"),bad=asset(root,"bad",junk(root,"bad.png"),"image"),vid=asset(root,"vid",junk(root,"vid.mp4"),"video");
    const failingGrab=()=>({status:1,stdout:Buffer.alloc(0),stderr:Buffer.from("moov atom not found")});
    const result=await quiet(()=>fingerprintSelectedAssets({root,assetManifest:{assets:[bad,vid,good]},ffmpegPath:"ffmpeg-fixture",spawn:failingGrab}));
    assert.deepEqual([...result.keys()],[good.sourceHash],"the healthy sibling is fingerprinted");
    assert.deepEqual(result.skipped.map(row=>row.assetId).sort(),["asset-bad","asset-vid"]);
    assert.equal(fs.existsSync(path.join(root,"build/runtime/visual_fingerprints",`${bad.sourceHash}.json`)),false,"a failed fingerprint is never cached");
    // Engine defect: ffmpeg that cannot start stays fatal.
    const missing=()=>({status:null,error:Object.assign(new Error("spawnSync ffmpeg ENOENT"),{code:"ENOENT"}),stdout:null});
    await assert.rejects(fingerprintSelectedAssets({root,assetManifest:{assets:[vid]},ffmpegPath:"ffmpeg-missing",spawn:missing}),error=>error.code==="CAPABILITY_BLOCK"&&error.engineDefect===true);
    // Programming error inside the frame grab is not a media problem.
    await assert.rejects(fingerprintSelectedAssets({root,assetManifest:{assets:[vid]},spawn:()=>{throw new TypeError("bug");}}),TypeError);
    // Most visuals failing at once is an engine defect, not three bad assets.
    const many=["x1","x2","x3"].map(id=>asset(root,id,junk(root,`${id}.png`),"image"));
    await assert.rejects(quiet(()=>fingerprintSelectedAssets({root,assetManifest:{assets:[...many,good]}})),error=>error.code==="COVERAGE_BLOCK"&&error.engineDefect===true);
  }finally{removeTempDirSafe(root);}
});

test("P10 enhancement: unusable media is flagged for P08 replacement while siblings finish",async()=>{
  const root=makeTestTempDir("w583-enh-");
  try{
    const good=asset(root,"good",await png(root,"good.png"),"image"),bad=asset(root,"bad",junk(root,"bad.png"),"image"),vid=asset(root,"vid",junk(root,"vid.mp4"),"video");
    const assets=[bad,vid,good],workspace=path.join(root,"ws"),framingPolicy=loadFramingPolicy(ROOT);
    const failingProbe=async()=>({status:1,stdout:Buffer.alloc(0),stderr:Buffer.from("Invalid data found when processing input")});
    await assert.rejects(enhancePSelectedMedia({root,episodeId:EPISODE,runId:RUN,renderGraph:graphFor(assets),assetManifest:{assets},framingPolicy,policy:enhancePolicy,runner:failingProbe,ffmpegPath:"ffmpeg-fixture",workspace,poolLimit:2}),error=>{
      assert.equal(error.code,"COVERAGE_BLOCK");assert.equal(error.repairStage,"P08");assert.equal(error.engineDefect,undefined);
      assert.deepEqual(error.findings.map(row=>row.assetId).sort(),["asset-bad","asset-vid"],"only the unusable assets are flagged");
      return true;});
    const flags=JSON.parse(fs.readFileSync(path.join(workspace,"runs",`${RUN}.replacement_flags.json`),"utf8"));
    assert.deepEqual(flags.findings.map(row=>row.candidateId).sort(),["cand-bad","cand-vid"],"the W515 replacement flags name the bad candidates");
    assert.equal(fs.existsSync(path.join(workspace,"probes",`${good.sourceHash}.json`)),true,"the healthy sibling was probed");
    // Engine defect: ffmpeg cannot start -> fatal, nothing flagged.
    const ws2=path.join(root,"ws2"),missing=async()=>({status:null,error:Object.assign(new Error("spawn ENOENT"),{code:"ENOENT"}),stdout:Buffer.alloc(0),stderr:Buffer.alloc(0)});
    await assert.rejects(enhancePSelectedMedia({root,episodeId:EPISODE,runId:RUN,renderGraph:graphFor([vid,good]),assetManifest:{assets:[vid,good]},framingPolicy,policy:enhancePolicy,runner:missing,ffmpegPath:"ffmpeg-missing",workspace:ws2}),error=>error.code==="CAPABILITY_BLOCK"&&error.engineDefect===true);
    assert.equal(fs.existsSync(path.join(ws2,"runs")),false,"an engine defect never flags media for replacement");
    // Programming error stays a programming error.
    await assert.rejects(enhancePSelectedMedia({root,episodeId:EPISODE,runId:RUN,renderGraph:graphFor([vid]),assetManifest:{assets:[vid]},framingPolicy,policy:enhancePolicy,runner:async()=>{throw new TypeError("bug");},ffmpegPath:"x",workspace:path.join(root,"ws3")}),TypeError);
    // Most assets failing at once: engine defect suspected, nothing flagged.
    const many=["y1","y2","y3"].map(id=>asset(root,id,junk(root,`${id}.png`),"image")),ws4=path.join(root,"ws4");
    await assert.rejects(enhancePSelectedMedia({root,episodeId:EPISODE,runId:RUN,renderGraph:graphFor([...many,good]),assetManifest:{assets:[...many,good]},framingPolicy,policy:enhancePolicy,runner:failingProbe,ffmpegPath:"x",workspace:ws4}),error=>error.code==="COVERAGE_BLOCK"&&error.engineDefect===true&&!error.repairStage);
    assert.equal(fs.existsSync(path.join(ws4,"runs")),false);
  }finally{removeTempDirSafe(root);}
});

test("P10 enhancement: a locked derivative rename is retried, then fails retryable instead of raw EPERM",async()=>{
  const root=makeTestTempDir("w583-lock-");const rename=fs.renameSync;
  try{
    const vid=asset(root,"vid",junk(root,"vid.mp4"),"video"),framingPolicy=loadFramingPolicy(ROOT);
    const runner=async(command,args)=>{if(args.includes("rawvideo"))return {status:0,stdout:letterboxFrames(),stderr:Buffer.alloc(0)};fs.writeFileSync(args.at(-1),"not a real mp4");return {status:0,stdout:"",stderr:""};};
    let blocked=0,limit=Infinity;
    fs.renameSync=(from,to)=>{if(String(to).includes(`${path.sep}derivatives${path.sep}`)&&String(to).endsWith(".mp4")&&blocked<limit){blocked++;throw Object.assign(new Error("EBUSY: resource busy or locked"),{code:"EBUSY"});}return rename(from,to);};
    await assert.rejects(enhancePSelectedMedia({root,episodeId:EPISODE,runId:RUN,renderGraph:graphFor([vid]),assetManifest:{assets:[vid]},framingPolicy,policy:enhancePolicy,runner,ffmpegPath:"x",workspace:path.join(root,"ws")}),error=>{
      assert.equal(error.code,"TRANSPORT_FAILURE");assert.ok(retryable(error),"a lock is retryable");return true;});
    assert.ok(blocked>=5,`the rename was retried (${blocked} tries)`);
    // A lock that clears is absorbed: the derivative lands; its unreadable bytes then close only this asset (P08 flag).
    blocked=0;limit=2;
    await assert.rejects(enhancePSelectedMedia({root,episodeId:EPISODE,runId:RUN,renderGraph:graphFor([vid]),assetManifest:{assets:[vid]},framingPolicy,policy:enhancePolicy,runner,ffmpegPath:"x",workspace:path.join(root,"ws2")}),error=>error.code==="COVERAGE_BLOCK"&&error.repairStage==="P08"&&/unreadable/.test(error.findings[0].reason));
    assert.equal(blocked,2);
  }finally{fs.renameSync=rename;removeTempDirSafe(root);}
});

test("P11: an ffmpeg time-out is a retryable RENDER_FAILURE; Node codes never reach the stage raw; a missing ffmpeg stays fatal",async()=>{
  const root=makeTestTempDir("w583-p11-");
  try{
    fs.mkdirSync(path.join(root,"assets"),{recursive:true});fs.mkdirSync(path.join(root,"build/config"),{recursive:true});fs.copyFileSync(path.join(ROOT,"build/config/vo_master_policy.json"),path.join(root,"build/config/vo_master_policy.json"));
    const voice=Buffer.from("retained voice"),hash=value=>crypto.createHash("sha256").update(value).digest("hex");fs.writeFileSync(path.join(root,"assets/retained.wav"),voice);
    const policy=Buffer.from(JSON.stringify({schemaVersion:"PAudioPolicyV1",policyId:"fixture-audio-policy",locale:"en-GB",sourceClasses:["owned","licensed"],allowedSilenceReasons:{music:[],sfx:[]},bedDensityByChapter:{"ch-1":1},sfxDensityLimitPerMinute:2,narrationGainDb:0,bedGainDb:-22,sfxGainDb:-12,duckingDb:-10,maxIncrementalCostUsd:0,userAuthorityHash:"a".repeat(64)}));fs.writeFileSync(path.join(root,"build/config/audio.json"),policy);
    const context={root,episode:EPISODE,runId:"run-fixture",policy:{audioPolicyRef:{path:"build/config/audio.json",sha256:hash(policy)},audioPolicyHash:`sha256:${hash(policy)}`}};
    const chapterInput={schemaVersion:"PChapterInputV1",chapterId:"ch-1",presentationStartMs:0,presentationEndMs:3000,narration:{path:"assets/retained.wav",sha256:hash(voice),sourceStartMs:0,durationMs:3000},audioCues:[]};
    const spawnWith=code=>()=>({status:null,error:Object.assign(new Error(`spawnSync ffmpeg ${code}`),{code}),stdout:"",stderr:""});
    assert.throws(()=>mixPChapterAudio({context,chapterInput,assetManifest:{assets:[]},spawn:spawnWith("ETIMEDOUT"),ffmpegPath:"ffmpeg",ffprobePath:"ffprobe"}),error=>error.code==="RENDER_FAILURE"&&retryable(error));
    assert.throws(()=>mixPChapterAudio({context,chapterInput,assetManifest:{assets:[]},spawn:spawnWith("ENOENT"),ffmpegPath:"ffmpeg",ffprobePath:"ffprobe"}),error=>error.code==="CAPABILITY_BLOCK"&&!retryable(error));
    for(const code of ["ETIMEDOUT","EPERM","ENOSPC","TIMEOUT",undefined])assert.equal(p11RenderErrorCode(code),"RENDER_FAILURE",`chapter-set code ${code}`);
    for(const code of ["QA_BLOCK","STALE_CHECKPOINT","PAUSE_CHECKPOINT","RENDER_FAILURE"])assert.equal(p11RenderErrorCode(code),code,"domain codes pass through");
    const source=fs.readFileSync(path.join(ROOT,"build/tools/p11_render_chapters.mjs"),"utf8");
    assert.match(source,/code:p11RenderErrorCode\(error\.code\)/,"the chapter-set wrapper maps codes");
    assert.match(source,/while\(!firstError&&next<rows\.length\)/,"every chapter is required: the first chapter error still stops the set");
  }finally{removeTempDirSafe(root);}
});

test("P13: a locked purge target is retried, siblings still purge, and the purge fails retryable then resumes",()=>{
  const root=makeTestTempDir("w583-p13-");const rm=fs.rmSync;
  try{
    const a=`videos/${EPISODE}/chapters/chapter-one/render.mp4`,b=`videos/${EPISODE}/chapters/chapter-two/render.mp4`,c=`build/runtime/pipeline/${EPISODE}/runs/run-fixture/audio/audition.wav`;
    for(const relative of [a,b,c,`videos/${EPISODE}/${EPISODE}_FINAL.mp4`]){const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,relative);}
    writeClearAuthorization({root,episode:EPISODE,statement:`I confirm ${EPISODE} is safe to clear`});
    let tries=0,limit=Infinity;
    fs.rmSync=(file,options)=>{if(String(file).endsWith(path.join("chapter-one","render.mp4"))&&tries<limit){tries++;throw Object.assign(new Error("EBUSY: resource busy or locked"),{code:"EBUSY"});}return rm(file,options);};
    const lockRetry={attempts:5,baseDelayMs:5};
    assert.throws(()=>purgeP13RunMedia({root,episode:EPISODE,runId:"run-fixture",paths:[a,b,c],lockRetry}),error=>{assert.equal(error.code,"TRANSPORT_FAILURE");assert.ok(retryable(error));assert.deepEqual(error.lockedPaths,[a]);return true;});
    assert.equal(tries,5,"bounded retry");
    assert.equal(fs.existsSync(path.join(root,b)),false,"sibling purged");assert.equal(fs.existsSync(path.join(root,c)),false,"sibling purged");assert.equal(fs.existsSync(path.join(root,a)),true);
    // The lock clears after two more tries: the resumed purge absorbs it and completes.
    tries=0;limit=2;
    const done=purgeP13RunMedia({root,episode:EPISODE,runId:"run-fixture",paths:[a,b,c],lockRetry});
    assert.equal(done.status,"PURGED");assert.deepEqual(done.purgedPaths,[a,b,c].sort());assert.equal(fs.existsSync(path.join(root,a)),false);
    // A non-lock filesystem error is not swallowed.
    const d=`videos/${EPISODE}/chapters/chapter-three/render.mp4`;fs.mkdirSync(path.dirname(path.join(root,d)),{recursive:true});fs.writeFileSync(path.join(root,d),d);
    fs.rmSync=(file,options)=>{if(String(file).endsWith(path.join("chapter-three","render.mp4")))throw Object.assign(new Error("EIO"),{code:"EIO"});return rm(file,options);};
    assert.throws(()=>purgeP13RunMedia({root,episode:EPISODE,runId:"run-two",paths:[d],lockRetry}),error=>error.code==="EIO");
  }finally{fs.rmSync=rm;removeTempDirSafe(root);}
});
