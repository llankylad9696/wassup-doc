import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {checkpointPair,closedBeforeContent} from "./lib/p05_pair.mjs";
import {adaptS12ProviderFrontier,planProviderSearch,dispatchProviderSearch} from "./lib/p_media_adapters.mjs";
import {buildP05JudgeSheet} from "./lib/p05_claude_judge.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";

const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const root=fs.realpathSync(makeTestTempDir("w682-preview-first")),episode="EP932",runId=`run-v1-${hash("w682-preview")}`;
const work=path.join(root,"videos",episode,"_work",runId),config=path.join(root,"build/config");
const requirement={opportunityId:"beat-preview",purpose:"show the required place",relevanceRubric:{minimumScore:50,minimumCoverage:0.5},visualPlan:{visualRole:"establishing",idealShot:"a dam beside dry shoreline",subject:"dam",place:"Lake Mead",era:null,mustShow:[],mustAvoid:[]}};
const makeCandidate=(id,bytes=1000)=>({schemaVersion:"2.0.0",candidateId:id,providerId:"fixture",providerItemId:`${id}-item`,mediaType:"video",sourceUrl:"https://source.example.test/item",directUrl:"https://media.example.test/video.mp4",thumbnailUrl:"https://thumb.example.test/preview.jpg",rights:{status:"KNOWN",license:"cc-by",statement:"Fixture rights",evidenceUri:"https://source.example.test/rights"},technical:{mimeType:"video/mp4",codec:"h264",bytes,width:1280,height:720,durationMs:8000,frameRate:24,colorSpace:null,audioChannels:null},relevance:{queryTerms:["dam"],matchedTerms:["dam"],coverage:1,score:90,warning:false},contentHash:null,requestHash:hash(`${id}-request`),fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"VALUE",rights:"VALUE",mimeType:"VALUE",codec:"VALUE",bytes:"VALUE",width:"VALUE",height:"VALUE",durationMs:"VALUE",frameRate:"VALUE",colorSpace:"NOT_APPLICABLE",audioChannels:"NOT_APPLICABLE",contentHash:"ABSENT"},provenance:{contractHash:hash("contract"),requestHash:hash(`${id}-request`),rawRecordHash:hash(`${id}-raw`),queryVariantId:`${id}-query`,retrievedAt:"2026-10-19T00:00:00.000Z"},transferRecipe:{providerId:"fixture",providerItemId:`${id}-item`,recordUri:"https://source.example.test/item",adapterHash:hash("adapter"),contractHash:hash("contract"),sourceKind:"video",renditionPolicy:"provider-default",providerMetadata:{}}});
function prepare(){fs.mkdirSync(config,{recursive:true});fs.copyFileSync("build/config/p05_demand.json",path.join(config,"p05_demand.json"));fs.mkdirSync(work,{recursive:true});}
function context(services){return {root,episode,runId,stageId:"P05",policy:{productionLunaTransport:{policyHash:"fixture"},transferTimeoutMs:1000},profile:{relevanceRubric:requirement.relevanceRubric},services};}
let fullDownloads=0,previewDownloads=0,fullReviews=0,verdict="REJECT";const materializedIds=new Set();
function services(){return {downloadMedia:async(url,destination,{maxBytes})=>{if(url.includes("thumb"))previewDownloads++;else fullDownloads++;const bytes=Buffer.from("preview fixture");assert(bytes.length<=maxBytes);fs.writeFileSync(destination,bytes);},
  materializeCandidate:async({candidate})=>{if(!materializedIds.has(candidate.candidateId)){fullDownloads++;materializedIds.add(candidate.candidateId);}const file=path.join(work,`full-${candidate.candidateId}.mp4`);if(!fs.existsSync(file))fs.writeFileSync(file,"full fixture media");return {file,sourceHash:hash("full fixture media"),probe:{status:"PASS",measured:{fileSha256:hash("full fixture media"),bytes:18,width:1280,height:720,durationMs:8000,codec:"h264"}}};},
  p05MaterializationGate:async(_candidate,run)=>run(),p05VisualJudge:async({previewFiles,remoteIndex})=>{if(previewFiles||remoteIndex){return {schemaVersion:"VisualAssessmentV1",verdict:verdict==="REJECT"?"MISMATCH":"MATCH",score:verdict==="REJECT"?0:90,caption:"fixture preview",shotScale:null,violated:[],imageSha256:hash("preview-sheet"),model:"claude-haiku-5-5",requestId:"preview",grade:verdict,judgementKey:hash("preview-key")};}fullReviews++;return {schemaVersion:"VisualAssessmentV1",verdict:"MATCH",score:90,caption:"full media reviewed",shotScale:null,violated:[],imageSha256:hash("full-sheet"),model:"claude-haiku-5-5",requestId:"full",grade:"IDEAL",judgementKey:hash("full-key")};},
  p05Relevance:async()=>({status:"VALUE",value:{queryTerms:["dam"],matchedTerms:["dam"],coverage:1,score:90,warning:false},authoredBy:{provider:"fixture",model:"fixture"},routeVersion:"fixture"})};}
try{
  prepare();
  // (a) A negative preview closes its unit before any full-media transfer.
  const rejected=await checkpointPair(context(services()),{candidate:makeCandidate("preview-reject"),requirement},null);
  assert.equal(rejected.status,"COMPLETE");assert.equal(closedBeforeContent(rejected),true,"preview reject closes before full-media transfer");assert.equal(rejected.reviewed.check.decision,"REJECT");assert.equal(rejected.reviewed.check.checks.find(row=>row.type==="relevance").reason,"preview-reject: fixture preview");assert.equal(rejected.reviewed.check.checks.find(row=>row.type==="technical").reason,"preview only; media not transferred");assert.ok(rejected.reviewed.relevanceReceipt);assert.equal(rejected.reviewed.check.checkedPair,undefined);assert.equal(fullDownloads,0);assert.equal(previewDownloads,1);

  // (b) An accepted preview continues into the existing full materialization and review.
  verdict="IDEAL";
  const accepted=await checkpointPair(context(services()),{candidate:makeCandidate("preview-accept"),requirement},null);
  assert.equal(accepted.status,"COMPLETE");assert.equal(accepted.reviewed.materialization.status,"MATERIALIZED");assert.equal(fullDownloads,1,"one full media transfer follows an accepted preview");assert.equal(fullReviews,1,"the full review still runs");

  // (c) W729: a known oversized video is no longer closed; it is reviewed (preview) and fetched as a bounded clip, never lost.
  const capped=await checkpointPair(context(services()),{candidate:makeCandidate("over-cap",104857601),requirement},null);
  assert.equal(capped.status,"COMPLETE");assert.notEqual(capped.reviewed.check.checks.find(row=>row.type==="technical").reason,"over transfer cap: 104857601 > 104857600");

  // (c1) W729: a preview that is the candidate's own media is not a preview. An image skips the preview step (one transfer);
  // a video is previewed by keyframes read remotely, and a negative verdict closes it before any transfer.
  verdict="REJECT";
  const counts=()=>({fullDownloads,previewDownloads});
  let before=counts();
  const selfImage={...makeCandidate("self-image"),mediaType:"image",directUrl:"https://media.example.test/scan.jpg",thumbnailUrl:"https://media.example.test/scan.jpg"};
  await checkpointPair(context(services()),{candidate:selfImage,requirement},null);
  assert.equal(previewDownloads,before.previewDownloads,"the original is never downloaded as its own preview");assert.equal(fullDownloads,before.fullDownloads+1,"one transfer");
  before=counts();let sampled=null;
  const selfVideoBase=makeCandidate("self-video",67846377),selfVideo={...selfVideoBase,technical:{...selfVideoBase.technical,durationMs:120000},directUrl:"http://media.example.test/film.mp4",thumbnailUrl:"http://media.example.test/film.mp4"};
  const remoteRejected=await checkpointPair(context({...services(),remoteVideoDurationMs:async()=>120000,indexRemoteVideoScenes:async(options)=>{sampled=options;const dir=path.join(work,"remote-index");fs.mkdirSync(dir,{recursive:true});const scenes=[0,1,2].map(k=>{fs.writeFileSync(path.join(dir,`000${k}.jpg`),"frame");return {startMs:k*40000,endMs:(k+1)*40000,imageSha256:hash(String(k))};});return {schemaVersion:1,durationMs:options.durationMs,scenes,dir};}}),{candidate:selfVideo,requirement},null);
  assert.equal(sampled.url,"https://media.example.test/film.mp4","scanned over HTTPS from the media itself");assert.equal(sampled.segments,12,"one keyframe per 10 s of film");
  assert.ok(closedBeforeContent(remoteRejected),"remote keyframes reject before any transfer");assert.deepEqual(counts(),before);

  // (c1c) W730: an accepted film is cut where the judge located the shot. A 2 h film (24 x 5 min segments) is located coarse, the best
  // segment is rescanned on its own, and both transfers of the pair request the same window; the check's moments are in clip time.
  {
    const scans=[],windows=[];let judgeCalls=0;
    const longFilm={...selfVideoBase,candidateId:"long-film",technical:{...selfVideoBase.technical,durationMs:7_200_000},directUrl:"https://media.example.test/long.mp4",thumbnailUrl:"https://media.example.test/long.mp4"};
    const accept=(extra={})=>({schemaVersion:"VisualAssessmentV1",verdict:"MATCH",score:90,caption:"high scalers",shotScale:null,violated:[],imageSha256:hash("scan"),model:"claude-haiku-5-5",requestId:"scan",grade:"IDEAL",judgementKey:hash(`scan-${judgeCalls}`),...extra});
    const located=await checkpointPair(context({...services(),
      indexRemoteVideoScenes:async input=>{const options={startMs:0,endMs:input.durationMs,...input};scans.push(options);const span=options.endMs-options.startMs,dir=path.join(work,`scan-${options.startMs}`);fs.mkdirSync(dir,{recursive:true});
        const scenes=Array.from({length:options.segments},(_,k)=>{fs.writeFileSync(path.join(dir,`${String(k).padStart(4,"0")}.jpg`),"frame");return {startMs:options.startMs+Math.round(span*k/options.segments),endMs:options.startMs+Math.round(span*(k+1)/options.segments),imageSha256:hash(`${options.startMs}-${k}`)};});
        return {schemaVersion:1,durationMs:options.durationMs,scenes,dir};},
      p05VisualJudge:async({remoteIndex})=>{judgeCalls++;if(!remoteIndex)return accept();return remoteIndex.scenes[0].startMs===0?accept({bestScenes:[{sceneIndex:10,score:90}]}):accept({bestScenes:[{sceneIndex:3,score:92},{sceneIndex:4,score:80}]});},
      materializeCandidate:async args=>{windows.push(args.clipWindow);const file=path.join(work,"long-clip.mp4");fs.writeFileSync(file,"clip bytes");
        return {file,sourceHash:hash("clip bytes"),derivative:{kind:"clip",sourceStartMs:Math.round(args.clipWindow.startSec*1000),sourceDurationMs:Math.round(args.clipWindow.durationSec*1000)},probe:{status:"PASS",measured:{fileSha256:hash("clip bytes"),bytes:10,width:1920,height:1080,durationMs:24000,codec:"h264"}}};}}),
      {candidate:longFilm,requirement},null);
    assert.equal(scans.length,2,"coarse scan, then the best 5 min segment rescanned");assert.deepEqual([scans[1].startMs,scans[1].endMs,scans[1].segments],[3_000_000,3_300_000,24]);
    // Fine scenes are 12.5 s: scene 3 = 3037.5-3050 s, scene 4 joins (80 >= 92-20) -> 3037.5-3062.5 s + 2 s handles = 29 s.
    assert.deepEqual(windows[0],{startSec:3035.5,durationSec:29},"cut where the shot is, 50 minutes in");assert.ok(windows.every(w=>JSON.stringify(w)===JSON.stringify(windows[0])),"both transfers request one window");
    assert.deepEqual(located.reviewed.check.moments.map(row=>[row.startMs,row.endMs,row.score]),[[2000,14500,92],[14500,27000,80]],"moments in clip time");
    assert.equal(located.reviewed.check.momentIndex.status,"INDEXED");assert.equal(located.reviewed.check.momentIndex.durationMs,29000);
  }

  // (c1b) A preview over the engine transfer ceiling falls through to the candidate's own review instead of deferring the pair.
  before=counts();
  const tooBig=await checkpointPair(context({...services(),downloadMedia:async()=>{throw Object.assign(new Error("Download exceeds"),{code:"PROVIDER_CONTENT_TOO_LARGE"});}}),{candidate:makeCandidate("big-preview"),requirement},null);
  assert.equal(tooBig.status,"COMPLETE","not deferred");assert.equal(tooBig.reviewed.materialization.status,"MATERIALIZED");
  verdict="IDEAL";

  // (c2) An http:// archive preview (NASA SVS) is fetched over HTTPS, never closed on its scheme (EP001 P05 2026-10-23).
  const fetched=[];const svs=context({...services(),downloadMedia:async(url,destination)=>{fetched.push(url);fs.writeFileSync(destination,"preview fixture");}});
  await checkpointPair(svs,{candidate:{...makeCandidate("svs-http"),thumbnailUrl:"http://thumb.example.test/svs.png"},requirement},null);
  assert.deepEqual(fetched,["https://thumb.example.test/svs.png"]);

  // (d) The extracted planner/dispatcher's non-demand empty fixture matches the prior non-demand result shape.
  const emptyRequirement=[{opportunityId:"fixture-beat",mediaType:"image"}],fixtureResult={runId,queryLedger:[],candidateLedger:[],candidateRecords:[]};
  const frontierContext={root:process.cwd(),episode,runId,profile:{channelId:"fixture"},services:{providerPreflight:async()=>({providers:[]}),providerFrontier:async()=>fixtureResult},checkpointStore:{}};
  const plan=await planProviderSearch({context:frontierContext,requirements:emptyRequirement});
  const dispatched=await dispatchProviderSearch({context:frontierContext,plan,queries:[]});
  const legacy=await adaptS12ProviderFrontier({context:frontierContext,requirements:emptyRequirement});
  assert.deepEqual(dispatched.queryLedger,legacy.queryLedger);assert.deepEqual(dispatched.candidateRecords,legacy.candidateRecords);

  // (e) A transport failure without its own URL is attributed to the candidate's host.
  const failedContext=context({candidateChecks:async()=>{throw Object.assign(new Error("connection reset"),{code:"TRANSPORT_FAILURE"});}});
  const transport=await checkpointPair(failedContext,{candidate:{...makeCandidate("transport"),directUrl:"https://media.example.test/video.mp4"},requirement},null);
  assert.equal(transport.cause.host,"media.example.test");

  // The preview layout is an actual tiled JPEG sheet produced by the existing ffmpeg sheet pipeline.
  const image=path.join(work,"tile.jpg"),ffmpeg=resolveHyperframesBinaries().ffmpegPath;
  const made=(await import("node:child_process")).spawnSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","color=c=0x335577:s=320x180","-frames:v","1","-y",image],{shell:false});
  assert.equal(made.status,0,String(made.stderr));
  const sheet=await buildP05JudgeSheet({root,episode,file:image,previewFiles:[image,image],mediaKind:"image"});assert.equal(sheet.layout,"preview");
  // The production preview route: materializeP05Preview falls back to the production services' downloadMedia, which was built
  // but not returned, so every preview candidate deferred CAPABILITY_UNAVAILABLE (EP001 P05 met 3/379, 2026-10-23).
  const {createProductionMediaServices}=await import("./lib/p_production_media_services.mjs");
  assert.equal(typeof createProductionMediaServices({context:{root,episode,runId}}).downloadMedia,"function","production services expose the preview download route");
  console.log("test_w682_preview_first: PASS");
}finally{removeTempDirSafe(root);}
