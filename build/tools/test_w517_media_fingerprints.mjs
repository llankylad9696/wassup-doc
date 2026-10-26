import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {fingerprintP05Frame,createProductionMediaServices} from "./lib/p_production_media_services.mjs";
import {fingerprintSelectedAssets} from "./lib/p_visual_integrity.mjs";
import {recordChannelMemoryAtP13,readChannelMediaMemory,priorUseFlag} from "./lib/channel_media_memory.mjs";
import {removeTempDirSafe} from "./lib/test_temp.mjs";
import {allocateBaseAndSignature as allocateBaseAndSignatureWithRhythm} from "./p07_base_allocation.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {loadEditRhythmPolicy} from "./lib/edit_rhythm.mjs";

const hash=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const loadedRhythmPolicy=loadEditRhythmPolicy(process.cwd()).policy,fixtureRhythmPolicy={...loadedRhythmPolicy,rest:{...loadedRhythmPolicy.rest,heavyIntensityThreshold:2},treatments:{...loadedRhythmPolicy.treatments,graphicCategories:[],heavyCategories:[],textTreatmentPatterns:[],animatedTreatmentPatterns:[]}};
const fixtureRhythmPlan=args=>{const requirements=Array.isArray(args?.opportunities)?args.opportunities:args?.opportunities?.requirements||[],ids=[...new Set(requirements.map(row=>row.beatId).filter(Boolean))];return {schemaVersion:"EditRhythmPlanV1",heroBeatIds:ids,sections:[{sectionId:"fixture",startMs:0,endMs:1_000_000_000,heroBeatIds:ids,graphicsBudget:{overlaysPerMinute:1_000_000,signatureTreatmentsPerSection:1_000_000},intensityCurve:ids.map(beatId=>({beatId,intensity:0})),restWindows:[]}]};};
const allocateBaseAndSignature=args=>allocateBaseAndSignatureWithRhythm({rhythmPlan:args.rhythmPlan||fixtureRhythmPlan(args),rhythmPolicy:args.rhythmPolicy||fixtureRhythmPolicy,...args});
const root=fs.mkdtempSync(path.join(os.tmpdir(),"w517-fingerprints-"));
const episode="EP900",runId=`run-v1-${hash("w517")}`;
test.after(()=>removeTempDirSafe(root));
const pattern=async seed=>{
  const width=96,height=96,pixels=Buffer.alloc(width*height*3);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const offset=(y*width+x)*3,block=seed==="A"?Math.floor(x/16)%2:Math.floor(y/8)%2;
    pixels[offset]=block?225:20;pixels[offset+1]=seed==="A"?40:215;pixels[offset+2]=seed==="A"?40:75;
  }
  return sharp(pixels,{raw:{width,height,channels:3}}).jpeg({quality:95}).toBuffer();
};

test("P13 selected-source cache writes fingerprints and P05 first-frame match reaches P07 priorUse",async()=>{
  const bytes=await pattern("A"),different=await pattern("B"),sourceHash=hash(bytes);
  const relative=`videos/${episode}/_work/${runId}/selected.jpg`,file=path.join(root,relative);
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);
  const asset={assetId:"asset-a",candidateId:"old-item",sourceHash,kind:"image",path:relative};
  const first=await fingerprintSelectedAssets({root,assetManifest:{assets:[asset]}});
  fs.unlinkSync(file);
  const second=await fingerprintSelectedAssets({root,assetManifest:{assets:[asset]}});
  assert.deepEqual(second.get(sourceHash),first.get(sourceHash),"P10 source-hash cache is reused without media bytes");
  const old={candidateId:"old-item",providerId:"old-provider",mediaType:"image"};
  const artifacts={"P05/candidates":{items:[old]},"P05/checks":{items:[]},"P03/opportunities":{items:[]},"P05/query-ledger":{items:[]},"P08/assets":{assets:[asset]},"P10/graph":{nodes:[{kind:"visual",assetId:"asset-a",beatId:"beat-a"}]},"P06/candidates":{items:[old]}};
  const readArtifact=({stageId,role})=>artifacts[`${stageId}/${role}`];
  assert.equal(recordChannelMemoryAtP13({context:{root,episode:"EP001",runId},readArtifact,fingerprints:second}).usage,1);
  const usage=readChannelMediaMemory(root).usage[0];
  assert.deepEqual(usage.perceptualFingerprint,first.get(sourceHash));
  const judge=async (frame,id)=>{
    const context={root,episode,runId,stageId:"P05",services:{extractP05VisualFrame:()=>frame,p05VisualJudgeTransport:async()=>({text:JSON.stringify({verdict:"MATCH",score:90,caption:"visible scene",shotScale:"wide",violated:[]}),authoredBy:{model:"fixture-vision"},requestId:"judge-1"})}};
    return createProductionMediaServices({context}).p05VisualJudge({candidate:{candidateId:id,technical:{}},requirement:{opportunityId:"op",visualPlan:{subject:"scene"}},file:path.join(root,"placeholder.jpg"),mediaKind:"image"});
  };
  fs.writeFileSync(path.join(root,"placeholder.jpg"),bytes);
  const same=await judge(bytes,"new-item"),other=await judge(different,"different-item");
  assert.deepEqual(same.perceptualFingerprint,first.get(sourceHash));
  const candidateSchema=JSON.parse(fs.readFileSync(new URL("../schemas/CandidateV2.schema.json",import.meta.url),"utf8"));
  const checkSchema=JSON.parse(fs.readFileSync(new URL("../schemas/CandidateCheckV1.schema.json",import.meta.url),"utf8"));
  assert.deepEqual(validateSchema(same.perceptualFingerprint,candidateSchema.properties.perceptualFingerprint),[]);
  assert.deepEqual(validateSchema(same,checkSchema.properties.visualAssessment),[]);
  const memory=readChannelMediaMemory(root);
  const p06Candidates=[{providerId:"new-provider",candidateId:"new-item",contentHash:hash("different bytes"),perceptualFingerprint:same.perceptualFingerprint},{providerId:"new-provider",candidateId:"different-item",contentHash:hash("other bytes"),perceptualFingerprint:other.perceptualFingerprint}];
  const annotated=p06Candidates.map(row=>{const priorUse=priorUseFlag(memory,row,{episodeId:"EP002"});return priorUse?{...row,priorUse}:row;});
  assert.deepEqual(annotated[0].priorUse,{used:false,nearDuplicate:true,episodes:["EP001"]});
  assert.equal(annotated[1].priorUse,undefined);
  const opportunities={episodeId:episode,requirements:[{opportunityId:"op-base",beatId:"beat-base",kind:"base",requiredness:"MANDATORY",candidateTreatmentIds:["push"],wordIds:["w-000001"]}]};
  const wordAlignment={episodeId:episode,words:[{wordId:"w-000001",text:"first",startMs:0,endMs:500,confidence:1}]};
  const inventory={schemaVersion:"InventorySummaryV1",candidateHash:hash("c"),capabilitySnapshotHash:hash("d"),terminalGap:[],usable:annotated.map(row=>({candidateId:row.candidateId,opportunityId:"op-base",treatmentOptions:["push"]})),qualifiedTreatmentCoverage:{covered:1,total:1,opportunities:[{opportunityId:"op-base",status:"COVERED"}]}};
  inventory.capabilitySnapshot={registryHash:inventory.capabilitySnapshotHash,treatments:[{id:"push",status:"qualified"}]};
  let request;
  await allocateBaseAndSignature({inventory,opportunities,wordAlignment,candidates:annotated,checks:[],opusClient:async req=>{request=req;return {text:JSON.stringify({beats:[{beatId:"beat-base",candidateId:"different-item",treatmentId:"push",opportunityIds:["op-base"],rationale:"fresh scene",fallbackChain:[],parameterOptions:[]}]}),authoredBy:{provider:"claude-local",model:"claude-opus-5-5",requestId:req.requestId},routeProvenance:{routeId:"claude-local/claude-opus-5-5"}};},opusBudget:{remainingUsd:1,estimatedUsd:0.2,reservationId:"budget-w517"}});
  const summaries=Object.fromEntries(JSON.parse(request.userText).options[0].options.map(option=>[option.candidateId,option.candidateSummary]));
  assert.deepEqual(summaries["new-item"].priorUse,{used:false,nearDuplicate:true,episodes:["EP001"]});
  assert.equal("priorUse" in summaries["different-item"],false);
});

test("P05 image SHA cache avoids a second computation; failure leaves optional evidence absent",async()=>{
  const frame=await pattern("A"),compute=async bytes=>{calls++;return (await fingerprintSelectedAssets({root,assetManifest:{assets:[{assetId:"x",candidateId:"x",sourceHash:hash(bytes),kind:"image",path:"frame.jpg"}]}})).get(hash(bytes));};
  fs.writeFileSync(path.join(root,"frame.jpg"),frame);
  let calls=0;
  const cacheEpisode="EP901";
  const first=await fingerprintP05Frame({root,episode:cacheEpisode,frame,compute});
  const second=await fingerprintP05Frame({root,episode:cacheEpisode,frame,compute:()=>{throw new Error("cache miss");}});
  assert.equal(calls,1);assert.deepEqual(second,first);
  await assert.rejects(fingerprintP05Frame({root,episode:cacheEpisode,frame:await pattern("B"),compute:()=>{throw new Error("decode failed");}}),/decode failed/);
  const absentRoot=fs.mkdtempSync(path.join(os.tmpdir(),"w517-absent-"));
  try{
    const readArtifact=({stageId,role})=>({"P05/candidates":{items:[{candidateId:"x",providerId:"p",mediaType:"image"}]},"P05/checks":{items:[]},"P03/opportunities":{items:[]},"P05/query-ledger":{items:[]},"P08/assets":{assets:[{assetId:"a",candidateId:"x",sourceHash:hash(frame),kind:"image"}]},"P10/graph":{nodes:[{kind:"visual",assetId:"a"}]},"P06/candidates":{items:[{candidateId:"x",providerId:"p",mediaType:"image"}]}})[`${stageId}/${role}`];
    recordChannelMemoryAtP13({context:{root:absentRoot,episode:"EP001",runId},readArtifact});
    assert.equal(readChannelMediaMemory(absentRoot).usage[0].perceptualFingerprint,null);
  }finally{removeTempDirSafe(absentRoot);}
});
