import test, {after} from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";
import {indexVideoScenes,judgeVideoMoments,loadMomentPolicy,momentOffsetsForGraph,selectMoments} from "./lib/p05_moment_index.mjs";
import {validateCandidateCheck} from "./lib/candidate_checks.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {checkpointPair} from "./p05_checks.mjs";

const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const root=fs.realpathSync(makeTestTempDir("w510-moments")),episode="EP901",runId=`run-v1-${hash("w510")}`,otherRun=`run-v1-${hash("w510-next")}`;
after(()=>removeTempDirSafe(root));
fs.mkdirSync(path.join(root,"build/config"),{recursive:true});fs.writeFileSync(path.join(root,"build/config/llm_routing.json"),JSON.stringify({claudeDesktop:{maxInputTokensPerRequest:90000}}));fs.copyFileSync(path.join(process.cwd(),"build/config/p05_demand.json"),path.join(root,"build/config/p05_demand.json"));
// W567: P05 pairs are judged by Haiku from one evidence sheet; a long video's sheet is its scene grid and Haiku names the best scenes.
function claudeStub(){const calls=[];const transport=async input=>{calls.push(input);const body=JSON.parse(input.userText);
  return {text:JSON.stringify({verdicts:body.candidates.map(row=>({candidateId:row.candidateId,grade:"IDEAL",score:92,graphic:"none",nonFocal:true,flags:[],reason:"white scene shows the dam",bestScenes:[{scene:2,score:92},{scene:3,score:30},{scene:1,score:10}]}))}),requestId:`claude-${calls.length}`};};return {calls,transport};}
const ffmpeg=resolveHyperframesBinaries().ffmpegPath,policy=loadMomentPolicy();
// Three 30 s solid-colour scenes (black, white, grey) at 90 s total: cuts at 30000 and 60000 ms.
const video=path.join(root,"videos",episode,"_work",runId,"clip.mp4");
fs.mkdirSync(path.dirname(video),{recursive:true});
const made=spawnSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","color=c=black:s=320x240:r=5:d=30","-f","lavfi","-i","color=c=white:s=320x240:r=5:d=30","-f","lavfi","-i","color=c=0x606060:s=320x240:r=5:d=30","-filter_complex","[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]","-map","[v]","-pix_fmt","yuv420p","-y",video],{shell:false,encoding:"utf8"});
assert.equal(made.status,0,made.stderr);
const bytes=fs.readFileSync(video),sourceHash=hash(bytes),durationMs=90000;
const requirement={opportunityId:"dam-aerial",purpose:"Show the dam from above",candidateTreatmentIds:["still-motion"],visualPlan:{visualRole:"establishing",idealShot:"Aerial view of the dam",subject:"dam",place:"canyon",era:null,mustShow:["dam wall"],mustAvoid:["cartoon"]}};
const scoreByColor=[10,92,30];
function stubTransport(){
  const calls=[];
  const transport=async input=>{
    calls.push(input);
    const body=JSON.parse(input.userText),scenes=body.images.map(row=>({index:row.index,score:scoreByColor[row.index]??0,caption:`scene ${row.index} solid colour`}));
    return {text:JSON.stringify({scenes}),authoredBy:{model:"stub-vision"},requestId:`stub-${calls.length}`};
  };
  return {calls,transport};
}

test("one ffmpeg pass finds the three scenes with scaled keyframes and caches by content hash",()=>{
  let spawns=0;const spawn=(...args)=>{spawns++;return spawnSync(...args);};
  const first=indexVideoScenes({root,episode,file:video,sourceHash,durationMs,policy,spawn});
  assert.equal(spawns,1);assert.equal(first.reused,false);
  assert.deepEqual(first.scenes.map(row=>row.startMs),[0,30000,60000]);
  assert.deepEqual(first.scenes.map(row=>row.endMs),[30000,60000,90000]);
  for(const [index] of first.scenes.entries()){
    const frame=path.join(first.dir,`${String(index).padStart(4,"0")}.jpg`);
    assert(fs.existsSync(frame));
    const probe=spawnSync(ffmpeg,["-hide_banner","-i",frame],{shell:false,encoding:"utf8"});
    const size=/(\d{2,4})x(\d{2,4})/.exec(probe.stderr.split("Video:")[1]||"");
    assert(size&&Math.max(Number(size[1]),Number(size[2]))<=512,"keyframe long edge is at most 512");
  }
  const again=indexVideoScenes({root,episode,file:video,sourceHash,durationMs,policy,spawn});
  assert.equal(spawns,1,"a rerun never re-detects");assert.equal(again.reused,true);
  assert.deepEqual(again.scenes,first.scenes);
  const otherEpisodeIndex=indexVideoScenes({root,episode,file:video,sourceHash,durationMs,policy:{...policy,sceneScoreThreshold:0.5},spawn});
  assert.equal(spawns,2,"a changed detection recipe is a different cache identity");assert.equal(otherEpisodeIndex.reused,false);
});
test("a corrupted keyframe invalidates the cache and detection reruns once",()=>{
  let spawns=0;const spawn=(...args)=>{spawns++;return spawnSync(...args);};
  const cached=indexVideoScenes({root,episode,file:video,sourceHash,durationMs,policy,spawn});
  fs.writeFileSync(path.join(cached.dir,"0001.jpg"),"tampered");
  const rebuilt=indexVideoScenes({root,episode,file:video,sourceHash,durationMs,policy,spawn});
  assert.equal(spawns,1);assert.equal(rebuilt.reused,false);
  assert.equal(indexVideoScenes({root,episode,file:video,sourceHash,durationMs,policy,spawn}).reused,true);
});
test("short videos and bad hashes are refused before any ffmpeg work",()=>{
  assert.throws(()=>indexVideoScenes({root,episode,file:video,sourceHash,durationMs:30000,policy}),/measured long video/);
  assert.throws(()=>indexVideoScenes({root,episode,file:video,sourceHash:"nope",durationMs,policy}),/measured long video/);
});
test("scenes are judged in one batched call with image hashes in the prompt, then cached",async()=>{
  const {calls,transport}=stubTransport(),context={root,episode,runId};
  const judged=await judgeVideoMoments({context,requirement,file:video,sourceHash,durationMs,transport});
  assert.equal(calls.length,1,"one batched vision call");
  assert.equal(calls[0].task,"media-triage-visual");assert.equal(calls[0].media.length,3);
  const index=indexVideoScenes({root,episode,file:video,sourceHash,durationMs,policy});
  for(const scene of index.scenes)assert(calls[0].userText.includes(scene.imageSha256));
  assert(calls[0].userText.includes("Aerial view of the dam"));
  assert.equal(judged.moments[0].startMs,30000);assert.equal(judged.moments[0].score,92);
  assert(judged.moments[0].endMs-judged.moments[0].startMs<=policy.momentWindowMs);
  assert.equal(judged.assessment.verdict,"MATCH");assert.equal(judged.assessment.imageSha256,index.scenes[1].imageSha256);
  assert.deepEqual(judged.momentIndex,{status:"INDEXED",sourceSha256:sourceHash,durationMs,sceneCount:3,reason:null});
  const again=await judgeVideoMoments({context,requirement,file:video,sourceHash,durationMs,transport});
  assert.equal(calls.length,1,"unchanged shot and scenes reuse the cached judgement");
  assert.equal(again.judgementReused,true);assert.deepEqual(again.moments,judged.moments);
  const other=await judgeVideoMoments({context,requirement:{...requirement,visualPlan:{...requirement.visualPlan,idealShot:"Workers pouring concrete"}},file:video,sourceHash,durationMs,transport});
  assert.equal(calls.length,2,"a different shot is judged again");assert.equal(other.indexReused,true);
});
test("a malformed or partial judge reply fails closed",async()=>{
  const context={root,episode,runId},fresh={...requirement,opportunityId:"x",visualPlan:{...requirement.visualPlan,idealShot:"Something never judged before"}};
  await assert.rejects(judgeVideoMoments({context,requirement:fresh,file:video,sourceHash,durationMs,transport:async()=>({text:JSON.stringify({scenes:[{index:0,score:50,caption:"only one"}]})})}),{code:"SCHEMA_MISMATCH"});
  await assert.rejects(judgeVideoMoments({context,requirement:fresh,file:video,sourceHash,durationMs,transport:async()=>({text:"not json"})}),{code:"SCHEMA_MISMATCH"});
  await assert.rejects(judgeVideoMoments({context,requirement:fresh,file:video,sourceHash,durationMs,transport:async()=>({fallback:true})}),{code:"TRANSPORT_FAILURE"});
});
test("large scene sets are judged in batches",async()=>{
  const {calls,transport}=stubTransport(),context={root,episode,runId},small={...policy,judgeBatchSize:2};
  const fresh={...requirement,visualPlan:{...requirement.visualPlan,idealShot:"Batch probe shot"}};
  // keep the cache identity of the real recipe: batch size is part of the policy hash, so this also proves re-indexing is bounded.
  const judged=await judgeVideoMoments({context,requirement:fresh,file:video,sourceHash,durationMs,transport,policy:small});
  assert.deepEqual(calls.map(call=>call.media.length),[2,1]);assert.equal(judged.moments[0].startMs,30000);
});
test("moment windows merge adjacent good scenes and never overlap",()=>{
  const scenes=[{startMs:0,endMs:2000},{startMs:2000,endMs:4000},{startMs:4000,endMs:9000},{startMs:9000,endMs:20000}];
  const scores=[{score:80,caption:"a"},{score:75,caption:"b"},{score:20,caption:"c"},{score:70,caption:"d"}];
  const moments=selectMoments({scenes,scores,policy,durationMs:20000});
  assert.deepEqual(moments[0],{startMs:0,endMs:4000,score:80,caption:"a"});
  assert(moments.every((row,i)=>moments.slice(i+1).every(other=>row.endMs<=other.startMs||row.startMs>=other.endMs)));
  assert(moments.some(row=>row.startMs===9000&&row.endMs===15000));
});

const candidate={schemaVersion:"2.0.0",candidateId:"archive-film",providerId:"fixture",providerItemId:"film",mediaType:"open-video",sourceUrl:"https://fixture.invalid/film",directUrl:"https://fixture.invalid/film.mp4",thumbnailUrl:null,rights:{status:"KNOWN",license:"cc-by",statement:"Fixture attribution",evidenceUri:"https://fixture.invalid/rights"},technical:{mimeType:"video/mp4",codec:"h264",bytes:bytes.length,width:320,height:240,durationMs,frameRate:5,colorSpace:null,audioChannels:null},relevance:{queryTerms:["dam"],matchedTerms:["dam"],coverage:1,score:90,warning:false},contentHash:sourceHash,requestHash:hash("request"),fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",mimeType:"VALUE",codec:"VALUE",bytes:"VALUE",width:"VALUE",height:"VALUE",durationMs:"VALUE",frameRate:"VALUE",colorSpace:"NOT_APPLICABLE",audioChannels:"NOT_APPLICABLE",contentHash:"VALUE"},provenance:{contractHash:hash("contract"),requestHash:hash("request"),rawRecordHash:hash("raw"),queryVariantId:"q",retrievedAt:"2026-10-12T00:00:00.000Z"},transferRecipe:{providerId:"fixture",providerItemId:"film",recordUri:"https://fixture.invalid/film",adapterHash:hash("adapter"),contractHash:hash("contract"),sourceKind:"video",renditionPolicy:"provider-default",providerMetadata:{}}};
const capabilitySnapshot={schemaVersion:"CapabilitySnapshotV1",registryHash:hash("registry"),treatments:[{id:"still-motion",status:"qualified",requiredDataKinds:[]}]};
const probeFor=file=>({status:"PASS",measured:{fileSha256:sourceHash,mimeType:"video/mp4",codec:"h264",bytes:bytes.length,width:320,height:240,durationMs,frameRate:5},evidenceRef:{sha256:sourceHash,source:"fixture"}});
function pairContext({run,transport,extra={}}){
  const file=path.join(root,"videos",episode,"_work",run,"clip.mp4");
  if(!fs.existsSync(file)){fs.mkdirSync(path.dirname(file),{recursive:true});fs.copyFileSync(video,file);}
  return {root,episode,runId:run,stageId:"P05",capabilitySnapshot,policy:{relevanceRubric:{minimumScore:60,minimumCoverage:0.5}},services:{
    materializeCandidate:async()=>({file,probe:probeFor(file),rightsReceiptHash:hash("rights"),recipeHash:hash("recipe")}),
    p05Relevance:async()=>({status:"VALUE",value:{queryTerms:["dam"],matchedTerms:["dam"],coverage:1,score:90,warning:false},routeVersion:"fixture/luna",authoredBy:{model:"gpt-6-luna"}}),
    p05ClaudeTransport:transport,estimateClaudeInputTokens:()=>1000,...extra}};
}

test("P05 records moments on the check for a long video and replaces the 3-frame sample",async()=>{
  const {calls,transport}=claudeStub(),shotRequirement={...requirement,visualPlan:{...requirement.visualPlan,idealShot:"Aerial view through the P05 pair"}};
  let frameSamples=0;
  const context=pairContext({run:runId,transport,extra:{extractP05VisualFrame:()=>{frameSamples++;return Buffer.from("x");}}});
  const result=await checkpointPair(context,{candidate,requirement:shotRequirement},null);
  assert.equal(result.status,"COMPLETE");
  const check=result.reviewed.check;
  assert.equal(check.decision,"ELIGIBLE_FOR_EDITORIAL_REVIEW");
  assert.equal(check.moments[0].startMs,30000);assert.deepEqual(Object.keys(check.moments[0]).sort(),["caption","endMs","score","startMs"]);
  assert.equal(check.momentIndex.status,"INDEXED");assert.equal(check.momentIndex.sceneCount,3);
  assert.equal(check.visualAssessment.verdict,"MATCH");assert.equal(check.visualAssessment.score,92);
  assert.equal(frameSamples,0,"the long video does not also pay for the 3-frame sample");
  assert.deepEqual(validateCandidateCheck(check),[]);
  assert.equal(calls.length,1);
  const sameRunAgain=await checkpointPair(context,{candidate,requirement:shotRequirement},null);
  assert.equal(calls.length,1);assert.deepEqual(sameRunAgain.reviewed.check.moments,check.moments);
  const next=pairContext({run:otherRun,transport});
  const rerun=await checkpointPair(next,{candidate,requirement:shotRequirement},null);
  assert.equal(calls.length,1,"a new run reuses the pair without re-judging");assert.deepEqual(rerun.reviewed.check.moments,check.moments);
  const indexFile=path.join(root,"videos",episode,"_work","cas","moments");
  const stamps=fs.readdirSync(indexFile).filter(name=>!name.includes(".tmp")).map(name=>fs.statSync(path.join(indexFile,name,"index.json")).mtimeMs);
  const sibling={...shotRequirement,opportunityId:"dam-second-pair",visualPlan:{...shotRequirement.visualPlan,idealShot:"A second shot on the same film"}};
  const second=await checkpointPair(next,{candidate,requirement:sibling},null);
  assert.equal(calls.length,2,"a different requirement judges again");
  assert.deepEqual(fs.readdirSync(indexFile).filter(name=>!name.includes(".tmp")).map(name=>fs.statSync(path.join(indexFile,name,"index.json")).mtimeMs).sort(),stamps.sort(),"the second pair never re-detects scenes");
  assert.equal(second.reviewed.check.moments[0].startMs,30000);
});
test("a retryable vision failure defers the pair instead of caching an empty index",async()=>{
  const failing=async()=>{throw Object.assign(new Error("desktop session not answering"),{code:"claude-desktop-unavailable"});};
  const deferredRequirement={...requirement,opportunityId:"dam-deferred",visualPlan:{...requirement.visualPlan,idealShot:"Deferral probe shot"}};
  const result=await checkpointPair(pairContext({run:runId,transport:failing}),{candidate,requirement:deferredRequirement},null);
  assert.equal(result.status,"DEFERRED");assert.equal(result.cause.code,"claude-desktop-unavailable");
  assert.equal(result.reviewed.check.decision,"REJECT");
});
test("a non-retryable index failure keeps the pair and records an unavailable index",async()=>{
  const unavailableRequirement={...requirement,opportunityId:"dam-unavailable",visualPlan:{...requirement.visualPlan,idealShot:"Malformed reply probe shot"}};
  let fallbackCalls=0;
  const sampled=async input=>{fallbackCalls++;const body=JSON.parse(input.userText);assert.equal(body.candidates[0].evidence,"three-frames","an unavailable index falls back to the three-frame sheet");return {text:JSON.stringify({verdicts:body.candidates.map(row=>({candidateId:row.candidateId,grade:"SUBSTITUTE",score:75,graphic:"none",nonFocal:true,flags:[],reason:"sampled"}))}),requestId:"sampled"};};
  const result=await checkpointPair(pairContext({run:runId,transport:sampled,extra:{p05IndexScenes:async()=>{throw Object.assign(new Error("scene detection crashed"),{code:"RENDER_FAILURE"});}}}),{candidate,requirement:unavailableRequirement},null);
  assert.equal(result.status,"COMPLETE");
  assert.equal(result.reviewed.check.momentIndex.status,"UNAVAILABLE");assert.deepEqual(result.reviewed.check.moments,[]);
  assert.equal(fallbackCalls,1);assert.equal(result.reviewed.check.visualAssessment.verdict,"PARTIAL");
  assert.deepEqual(validateCandidateCheck(result.reviewed.check),[]);
});
test("short videos and stills never touch the moment index",async()=>{
  const shortCandidate={...candidate,technical:{...candidate.technical,durationMs:20000}};
  let transported=0;
  const context=pairContext({run:runId,transport:async()=>{transported++;return {text:"{}"};},extra:{p05VisualJudge:async()=>({schemaVersion:"VisualAssessmentV1",verdict:"MATCH",score:80,caption:"x",shotScale:null,violated:[],imageSha256:hash("s"),model:"stub",requestId:null})}});
  context.services.materializeCandidate=async()=>({file:path.join(root,"videos",episode,"_work",runId,"clip.mp4"),probe:{...probeFor(),measured:{...probeFor().measured,durationMs:20000}},rightsReceiptHash:hash("rights"),recipeHash:hash("recipe")});
  const result=await checkpointPair(context,{candidate:shortCandidate,requirement:{...requirement,opportunityId:"short-clip"}},null);
  assert.equal(result.status,"COMPLETE");assert.equal(result.reviewed.check.visualAssessment.score,80,"the standard judge is used");
  assert.equal(result.reviewed.check.moments,undefined);assert.equal(result.reviewed.check.momentIndex,undefined);assert.equal(transported,0);
});

const asset={assetId:"asset-film",candidateId:"archive-film",kind:"video",sourceHash};
const eligible=(moments,requirementId="req-a",overrides={})=>({candidateId:"archive-film",requirementId,decision:"ELIGIBLE_FOR_EDITORIAL_REVIEW",checkedPair:{sourceContentSha256:sourceHash},momentIndex:{status:"INDEXED",sourceSha256:sourceHash,durationMs:90000,sceneCount:3,reason:null},moments,...overrides});
const allocation={beats:[{beatId:"b1",candidateId:"archive-film",wordStartMs:0,opportunityIds:["req-a"]},{beatId:"b2",candidateId:"archive-film",wordStartMs:10000,opportunityIds:["req-a"]},{beatId:"b3",candidateId:"archive-film",wordStartMs:20000,opportunityIds:["req-a"]}]};
const graph={nodes:[{nodeId:"n1",assetId:"asset-film",beatId:"b1",wordStartMs:0,wordEndMs:5000},{nodeId:"n2",assetId:"asset-film",beatId:"b2",wordStartMs:10000,wordEndMs:15000},{nodeId:"n3",assetId:"asset-film",beatId:"b3",wordStartMs:20000,wordEndMs:28000}]};
test("offset resolver binds the best fitting moment, prefers distinct moments, and respects existing windows",()=>{
  const moments=[{startMs:30000,endMs:36000,score:92,caption:"best"},{startMs:60000,endMs:66000,score:80,caption:"second"},{startMs:5000,endMs:6500,score:40,caption:"short and weak"}];
  const out=momentOffsetsForGraph({renderGraph:graph,assetManifest:{assets:[asset]},checks:[eligible(moments)],allocation,overlays:{overlays:[]}});
  assert.equal(out.get("n1").sourceOffsetMs,30000);
  assert.equal(out.get("n2").sourceOffsetMs,60000,"the second use of the same film picks the next moment");
  assert.equal(out.get("n3").sourceOffsetMs,30000,"a node longer than every window starts at the best moment that leaves enough source");
  const preset=new Map([["n1",{sourceOffsetMs:7000}]]);
  assert.equal(momentOffsetsForGraph({renderGraph:graph,assetManifest:{assets:[asset]},checks:[eligible(moments)],allocation,excerptWindows:preset}).get("n1").sourceOffsetMs,7000);
  // F21 part B: a tracked overlay plays from the moment its subject was grounded (its keyframes are relative to it).
  const trackedOverlay={selectedCandidateId:"archive-film",beatId:"b2",wordStartMs:10000,requiresTracking:true,transformMapping:{sourceToRender:{cropX:0,cropY:0,cropW:1,cropH:1},timeScale:1,timeOffsetSec:42.5}};
  const tracked=momentOffsetsForGraph({renderGraph:graph,assetManifest:{assets:[asset]},checks:[eligible(moments)],allocation:{beats:allocation.beats.filter(row=>row.beatId!=="b2")},overlays:{overlays:[trackedOverlay]}}).get("n2");
  assert.deepEqual([tracked.sourceOffsetMs,tracked.source],[42500,"tracking-anchor"]);
});
test("offset resolver ignores rejected, unindexed, stale-hash and too-late moments",()=>{
  const moments=[{startMs:85000,endMs:89000,score:90,caption:"near the end"}];
  const base={renderGraph:graph,assetManifest:{assets:[asset]},allocation};
  assert.equal(momentOffsetsForGraph({...base,checks:[eligible(moments,"req-a",{decision:"REJECT"})]}).size,0);
  assert.equal(momentOffsetsForGraph({...base,checks:[eligible(moments,"req-a",{momentIndex:{status:"UNAVAILABLE",sourceSha256:null,durationMs:90000,sceneCount:0,reason:"RENDER_FAILURE"}})]}).size,0);
  assert.equal(momentOffsetsForGraph({...base,checks:[eligible(moments,"req-a",{checkedPair:{sourceContentSha256:hash("other")}})]}).size,0);
  const late=momentOffsetsForGraph({...base,checks:[eligible(moments)]});
  assert.equal(late.has("n3"),false,"an 8 s node cannot start 5 s before the end");
  assert.equal(late.get("n1").sourceOffsetMs,85000,"a 5 s node still fits in the remaining 5 s of source");
});

test("P10 feeds moment offsets into chapter excerpt windows (fair-use windows take precedence)",()=>{
  const p10=fs.readFileSync(new URL("./p10_lock_compile.mjs",import.meta.url),"utf8");
  // W710 D: held shots continue from their first unit's window, so the moment windows are wrapped once more by continueHeldShots.
  assert.match(p10,/held=continueHeldShots\(\{[^;]*windows:momentOffsetsForGraph\(\{[^;]*excerptWindows:excerptWindowsForGraph\([^;]*excerptWindows=held\.windows;/,"P10 must wrap the fair-use windows with momentOffsetsForGraph, then continue held shots");
});
