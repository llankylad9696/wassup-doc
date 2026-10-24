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
  p05MaterializationGate:async(_candidate,run)=>run(),p05VisualJudge:async({previewFiles})=>{if(previewFiles){return {schemaVersion:"VisualAssessmentV1",verdict:verdict==="REJECT"?"MISMATCH":"MATCH",score:verdict==="REJECT"?0:90,caption:"fixture preview",shotScale:null,violated:[],imageSha256:hash("preview-sheet"),model:"claude-haiku-5-5",requestId:"preview",grade:verdict,judgementKey:hash("preview-key")};}fullReviews++;return {schemaVersion:"VisualAssessmentV1",verdict:"MATCH",score:90,caption:"full media reviewed",shotScale:null,violated:[],imageSha256:hash("full-sheet"),model:"claude-haiku-5-5",requestId:"full",grade:"IDEAL",judgementKey:hash("full-key")};},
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
  const selfVideo={...makeCandidate("self-video",67846377),directUrl:"http://media.example.test/film.mp4",thumbnailUrl:"http://media.example.test/film.mp4"};
  const remoteRejected=await checkpointPair(context({...services(),sampleRemoteVideoFrames:async(url,base,options)=>{sampled={url,...options};const frames=[0,1].map(i=>`${base}-${i}.jpg`);for(const frame of frames)fs.writeFileSync(frame,"frame");return frames;}}),{candidate:selfVideo,requirement},null);
  assert.equal(sampled.url,"https://media.example.test/film.mp4","sampled over HTTPS from the media itself");assert.equal(sampled.frames,6);
  assert.ok(closedBeforeContent(remoteRejected),"remote keyframes reject before any transfer");assert.deepEqual(counts(),before);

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
