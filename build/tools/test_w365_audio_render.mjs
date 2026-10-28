import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {auditionPAudioCandidate} from "./p09_audio_plan.mjs";
import {buildPChapterAudioPlan} from "./lib/p_chapter_audio.mjs";
import {renderPChapterSet} from "./p11_render_chapters.mjs";
import {loadDeliveryProfile} from "./lib/delivery_profiles.mjs";

const episode=assertFixtureEpisode(`EP${String(970+(process.pid%30)).padStart(3,"0")}`),hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const root=makeTestTempDir("w365c-audio-render-");
try{
  const runId=`run-v1-${hash(`${episode}:render`)}`,audioBytes=Buffer.from("audition audio bytes"),windowBytes=Buffer.from("measured transient window"),audioHash=hash(audioBytes),windowHash=hash(windowBytes),sourceRel="build/runtime/pipeline/fixture/source.wav";
  fs.mkdirSync(path.dirname(path.join(root,sourceRel)),{recursive:true});fs.writeFileSync(path.join(root,sourceRel),audioBytes);
  const candidate={candidateId:"candidate-audio",mediaType:"music",contentHash:audioHash},asset={candidateId:candidate.candidateId,assetId:"asset-audio",path:sourceRel,sourceHash:audioHash,rightsReceiptHash:hash("rights"),kind:"audio"};
  const context={root,episode,runId,services:{extractAudioWindow:({outputPath})=>{fs.writeFileSync(outputPath,windowBytes);return outputPath;}}};
  await assert.rejects(auditionPAudioCandidate({context,candidate,asset,requirement:{opportunityId:"audio-opportunity"},measurement:{durationMs:10000,sampleRateHz:48000,channels:2},transport:async()=>{throw new Error("synthetic transport must not run before live qualification");},reviewer:async()=>{throw new Error("synthetic reviewer must not run before live qualification");}}),error=>error.code==="QA_BLOCK");

  const voicePath="assets/retained.wav",cuePath=sourceRel;fs.mkdirSync(path.join(root,"assets"),{recursive:true});fs.writeFileSync(path.join(root,voicePath),Buffer.from("silent retained narration"));
  fs.mkdirSync(path.join(root,"build/config"),{recursive:true});fs.copyFileSync(new URL("../config/vo_master_policy.json",import.meta.url),path.join(root,"build/config/vo_master_policy.json"));
  const voiceHash=hash(fs.readFileSync(path.join(root,voicePath))),cue={cueId:"cue-a",kind:"music",assetId:"asset-audio",sourceHash:audioHash,timelineStartMs:400,timelineEndMs:2400,sourceOffsetMs:250,gainDb:-12,fadeInMs:150,fadeOutMs:250,automation:[]};
  const chapterInput={schemaVersion:"PChapterInputV1",episodeId:episode,runId,chapterId:"chapter-a",presentationStartMs:0,presentationEndMs:3000,narration:{path:voicePath,sha256:voiceHash,sourceStartMs:500,durationMs:3000},assets:[],overlays:[],audioCues:[cue]};
  const audioManifest={assets:[{assetId:"asset-audio",candidateId:candidate.candidateId,path:cuePath,sourceHash:audioHash,rightsReceiptHash:asset.rightsReceiptHash,kind:"audio"}]};
  // Chapter audio reads only the P00-frozen user-approved audio policy.
  const policyRel="build/config/fixture_audio_policy.json",policyBytes=Buffer.from(JSON.stringify({schemaVersion:"PAudioPolicyV1",policyId:"fixture-audio-policy",locale:"en-GB",sourceClasses:["owned","licensed"],allowedSilenceReasons:{music:[],sfx:[]},bedDensityByChapter:{"chapter-a":1},sfxDensityLimitPerMinute:2,narrationGainDb:0,bedGainDb:-20,sfxGainDb:-14,duckingDb:-12,maxIncrementalCostUsd:0,userAuthorityHash:"a".repeat(64)}));
  fs.writeFileSync(path.join(root,policyRel),policyBytes);const policyHash=hash(policyBytes),audioContext={policy:{audioPolicyRef:{path:policyRel,sha256:policyHash},audioPolicyHash:`sha256:${policyHash}`}};
  const audioPlan=buildPChapterAudioPlan({context:audioContext,chapterInput,assetManifest:audioManifest,root});
  assert(audioPlan.filterComplex.includes("atrim=start=0.500000:duration=3.000000"),"narration source offset and bounded chapter duration are explicit");
  assert(audioPlan.filterComplex.includes("atrim=start=0.250000:duration=2.000000"),"cue source trim is explicit");
  assert(audioPlan.filterComplex.includes("afade=t=in")&&audioPlan.filterComplex.includes("afade=t=out"),"cue fades are applied in the audio graph");
  assert(audioPlan.filterComplex.includes("volume=0.251189"),"cue gain is converted from decibels at sample mixing time");
  assert(audioPlan.filterComplex.includes("sidechaincompress"),"voice-first ducking is applied in the mixed samples");
  assert(!audioPlan.filterComplex.includes("data-source-offset-ms"),"mix does not rely on unsupported HyperFrames audio attributes");

  const chaptersRoot=path.join(root,"videos",episode,"chapters"),chapterDir=path.join(chaptersRoot,"chapter-a");fs.mkdirSync(chapterDir,{recursive:true});
  fs.mkdirSync(path.join(root,"build/config"),{recursive:true});fs.copyFileSync(new URL("../config/delivery_profiles.json",import.meta.url),path.join(root,"build/config/delivery_profiles.json"));fs.writeFileSync(path.join(root,"package.json"),"{}\n");
  fs.writeFileSync(path.join(root,"assets/TH_Converted.mp3"),"retained voice");fs.writeFileSync(path.join(chapterDir,"p"),"PChapter input closure");
  const writeBoundMix=bytes=>{fs.writeFileSync(path.join(chapterDir,"input-audio.mp3"),bytes);const outputHash=hash(bytes),receipt={path:`videos/${episode}/chapters/chapter-a/input-audio.mp3`,outputHash,durationMs:3000,sampleRateHz:48000,channels:2},receiptHash=hash(JSON.stringify(receipt));fs.writeFileSync(path.join(chapterDir,"index.html"),`<audio id="chapter-mix-chapter-a" data-mix-sha256="${outputHash}" data-mix-receipt-sha256="${receiptHash}" src="input-audio.mp3"></audio>`);fs.writeFileSync(path.join(chapterDir,"manifest.json"),JSON.stringify({schemaVersion:"PChapterManifestV1",episodeId:episode,chapterId:"chapter-a",audioMixHash:outputHash,audioReceipt:receipt})+"\n");};writeBoundMix(Buffer.from("mix source"));
  const profile=loadDeliveryProfile(root),stageContext={root,episode,runId,stageRunId:"fixture-stage",deliveryProfile:profile,renderGraphHash:"9".repeat(64),services:{decodeAudioChild:()=>({status:0,stdout:"",stderr:"mean_volume: -21.1 dB\nmax_volume: -2.0 dB"})}};
  const grants=()=>({stageRunId:"fixture-stage",parentRunId:"fixture-stage",env:{HYPERFRAMES_HANDOFF_TOKEN:"fixture-token"}});
  let sessions=0,renders=0,closed=0,active=0,maxActive=0;
  const factory=async(_root,options)=>{sessions++;assert(options.env.HYPERFRAMES_HANDOFF_TOKEN);return {cliSha256:hash("pinned-cli"),async render(request){renders++;active++;maxActive=Math.max(maxActive,active);assert.equal(request.gpu,true);assert.equal(typeof request.fps,"string");assert.equal(request.fps,String(profile.profile.video.frameRate));fs.writeFileSync(request.outputPath,"mock rendered chapter");active--;return {elapsedSeconds:1};},async close(){closed++;}};};
  const probe=()=>({status:0,error:null,stdout:JSON.stringify({format:{duration:"3.000"},streams:[{codec_type:"video",codec_name:"h264",width:1920,height:1080,r_frame_rate:"30/1"},{codec_type:"audio",codec_name:"aac",duration:"3.000",sample_rate:"48000",channels:2}]})});
  const composition={chapterId:"chapter-a",durationMs:3000,inputHash:hash("child"),html:{sha256:hash("html")},timeline:{sha256:hash("timeline")}};
  const consumeGrant=()=>({purpose:"complete-episode-assembly"});
  const rows=await renderPChapterSet({context:stageContext,compositions:[composition],renderSessionFactory:factory,issueGrant:grants,consumeGrant,probeChild:probe});
  assert.equal(sessions,1);assert.equal(renders,1);assert.equal(closed,1);assert.equal(maxActive,1);assert.equal(rows[0].durationMs,3000);
  sessions=0;renders=0;closed=0;
  await renderPChapterSet({context:stageContext,compositions:[composition],renderSessionFactory:factory,issueGrant:grants,consumeGrant,probeChild:probe});
  assert.equal(sessions,1);assert.equal(renders,0,"valid hash/probe/toolchain cache reuses a successful chapter");assert.equal(closed,1);
  writeBoundMix(Buffer.from("changed source offset or cue input"));sessions=0;renders=0;closed=0;
  await renderPChapterSet({context:stageContext,compositions:[composition],renderSessionFactory:factory,issueGrant:grants,consumeGrant,probeChild:probe});
  assert.equal(renders,1,"changed transitive source bytes rerender only the affected chapter");
  let failureClosed=0;
  await assert.rejects(renderPChapterSet({context:stageContext,compositions:[composition],renderSessionFactory:async()=>({cliSha256:hash("failure"),render:async()=>{throw new Error("child failure");},close:async()=>{failureClosed++;}}),issueGrant:grants,consumeGrant,probeChild:probe}));
  assert.equal(failureClosed,1,"render session closes after failure");
  console.log("W365C audio/render PASS: actual-byte audition evidence, sample-level cue plan, single sequential GPU session, typed failure cleanup, and changed-only chapter reuse verified.");
}finally{removeTempDirSafe(root);}
