#!/usr/bin/env node
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {fileURLToPath} from "node:url";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {auditBoundedRenderCorrection,buildP10RenderedReviewIntent,buildP12RenderedReviewReceipt,loadRenderedReviewPolicy,auditRenderedBeatTiming} from "./lib/rendered_beat_timing.mjs";
import {auditOverlayClearance} from "./lib/overlay_clearance.mjs";
import {measureNarrationMixWindows} from "./lib/render_oracle.mjs";
import {createP12ProductionServices} from "./lib/p_delivery_adapters.mjs";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../.."),FIXTURE=JSON.parse(fs.readFileSync(new URL("./fixtures/w797/rendered_review_cases.json",import.meta.url),"utf8")),POLICY=loadRenderedReviewPolicy(ROOT);

function makeNode(caseRow,{title=false,exemption=null}={}){
  const node={nodeId:"title-node",kind:"visual",beatId:"beat-title",treatmentId:"title-fixture",wordStartMs:caseRow.startMs,wordEndMs:caseRow.endMs,treatmentParameters:{}};
  if(title)node.treatmentParameters.title="An archival title";
  if(exemption)node.treatmentParameters.documentaryHoldExemption=exemption;
  const alignment={words:[{wordId:"word-anchor",text:"Title",startMs:caseRow.startMs,endMs:caseRow.endMs}]};
  node.treatmentParameters.complianceEvidence={renderedReviewIntent:buildP10RenderedReviewIntent({node,alignment,rhythmPolicy:{captionSafeArea:{x:0.1,y:0.8,width:0.8,height:0.1}},deliveryProfile:{video:{width:100,height:100}},treatment:{}})};
  return {node,alignment};
}

function snapshotForReveal(root,chapterDir,revealedAtSeconds){
  return async ({times})=>{
    const artifacts=[];
    for(const time of times){
      const visible=revealedAtSeconds!==null&&time>=revealedAtSeconds,color=visible?{r:235,g:235,b:235}:{r:12,g:12,b:12},image=path.join(chapterDir,`.fixture-${String(time).replaceAll(".","_")}.png`);
      fs.mkdirSync(path.dirname(image),{recursive:true});await sharp({create:{width:18,height:18,channels:3,background:color}}).png().toFile(image);
      artifacts.push({time,image,metadata:{}});
    }
    return {ok:true,artifacts};
  };
}

test("rendered beat snapshots identify late reveals, dead stills and documentary exemptions",async()=>{
  const lateRoot=makeTestTempDir("w797-late-reveal-"),stillRoot=makeTestTempDir("w797-dead-still-"),exemptRoot=makeTestTempDir("w797-archival-exempt-");
  try{
    for(const [root,caseRow,options] of [[lateRoot,FIXTURE.lateReveal,{}],[stillRoot,FIXTURE.deadStill,{title:true}],[exemptRoot,{...FIXTURE.deadStill,revealedAtSeconds:3.5},{title:true,exemption:FIXTURE.archivalExemption}]]){
      const chapterDir=path.join(root,"videos/EP777/chapters/ch-1"),{node,alignment}=makeNode(caseRow,options),report=await auditRenderedBeatTiming({root,chapterDir,renderGraph:{nodes:[node]},chapterInput:{chapterId:"ch-1",presentationStartMs:0,presentationEndMs:caseRow.endMs},alignment,frameRate:FIXTURE.frameRate,policy:POLICY,snapshotRunner:snapshotForReveal(root,chapterDir,caseRow.revealedAtSeconds)});
      if(root===lateRoot){assert.ok(report.findings.some(row=>row.code===FIXTURE.lateReveal.expectedCode));assert.ok(report.findings.find(row=>row.code===FIXTURE.lateReveal.expectedCode).window.endSec>=3.7);}
      if(root===stillRoot){assert.ok(report.findings.some(row=>row.code===FIXTURE.deadStill.expectedCode));assert.ok(report.findings.some(row=>row.code==="RENDERED_BEAT_REVEAL_LATE"));}
      if(root===exemptRoot){assert.equal(report.findings.some(row=>row.code==="RENDERED_BEAT_DEAD_STILL"),false);assert.equal(report.status,"PASS");}
    }
  }finally{removeTempDirSafe(lateRoot);removeTempDirSafe(stillRoot);removeTempDirSafe(exemptRoot);}
});

test("narration/music windows flag only the phrase inside the masking margin",async()=>{
  const windows=FIXTURE.musicWindows.map(row=>({...row})),measureBand=(file,{startSec})=>{
    const row=windows[Math.round(startSec)];return {lufs:file==="voice.wav"?row.voiceLufs:row.musicLufs};
  },hashWindow=(file,{startSec})=>`${file}:${startSec}`;
  const report=measureNarrationMixWindows({voiceFile:"voice.wav",musicFile:"music.wav",windows,policy:POLICY,ffmpegPath:"ffmpeg-fixture",spawn:()=>{throw new Error("fake measure must not invoke ffmpeg")},measureBand,hashWindow});
  assert.equal(report.status,"FAIL");assert.equal(report.findings.length,1);assert.equal(report.findings[0].windowId,"phrase-masked");assert.ok(report.windows.find(row=>row.windowId==="phrase-clear").voiceOverMusicDb>=POLICY.narrationMix.minimumVoiceOverMusicDb.value);
  const clear=measureNarrationMixWindows({voiceFile:"voice.wav",musicFile:"music.wav",windows:windows.slice(0,1),policy:POLICY,measureBand,hashWindow});assert.equal(clear.status,"PASS");
});

test("overlay boxes report face, caption and source-text intersections with measured windows",async()=>{
  const root=makeTestTempDir("w797-overlay-clearance-");
  try{
    const chapterInput={chapterId:"ch-1",presentationStartMs:0,presentationEndMs:5000},intent={schemaVersion:"RenderedNodeReviewIntentV1",nodeId:"overlay-node",overlay:true,entranceStartMs:1000,exitMs:2000,protectedRegionRefs:["protected-region:face","protected-region:caption","protected-region:source-text"],protectedRegions:FIXTURE.protectedRegions.map(row=>({...row,startMs:1000,endMs:2000}))},overlays=[{nodeId:"overlay-node",renderedReviewIntent:intent}],snapshotRunner=async({times})=>({ok:true,artifacts:times.map(time=>({time,metadata:{crop:FIXTURE.overlayCrop}}))});
    const report=await auditOverlayClearance({root,chapterDir:path.join(root,"videos/EP777/chapters/ch-1"),chapterInput,overlays,frame:FIXTURE.overlayFrame,policy:POLICY,snapshotRunner});
    assert.equal(report.status,"FAIL");for(const id of ["tracked-face","caption-area","source-label"])assert.ok(report.findings.some(row=>row.code==="OVERLAY_CLEARANCE_INTERSECTION"&&row.protectedRegionId===id&&row.window.startMs===1000));
    const clear=await auditOverlayClearance({root,chapterDir:path.join(root,"videos/EP777/chapters/ch-1"),chapterInput,overlays:[{nodeId:"overlay-node",renderedReviewIntent:{...intent,protectedRegions:[{regionId:"clear",kind:"subject",rect:{x:0.7,y:0.7,width:0.2,height:0.2,coordinateSpace:"normalized"},startMs:1000,endMs:2000}]}}],frame:FIXTURE.overlayFrame,policy:POLICY,snapshotRunner});
    assert.equal(clear.status,"PASS");
  }finally{removeTempDirSafe(root);}
});

test("P12 receipt binds review sheets, audit windows, reviewer identity and delivered media; repairs preserve untouched hashes",async()=>{
  const receipt=buildP12RenderedReviewReceipt({chapterId:"ch-1",snapshotSheets:[{path:"videos/EP777/chapters/ch-1/review-1.jpg",sha256:"a".repeat(64)}],auditWindows:[{windowId:"title-node@0-7000",startMs:0,endMs:7000,frameHash:"b".repeat(64),audioWindowHash:"c".repeat(64),windowKind:"beat-timing",status:"PASS"}],
    reviewerIdentity:{provider:"codex-subscription",model:"gpt-6-luna",sessionId:"review-session",requestId:"review-request"},reviewerRequestId:"review-request",reviewerResponseId:"review-response",
    deliveredMedia:{sourceSha256:"d".repeat(64),framePacketHashes:["a".repeat(64)],audioPacketHashes:["e".repeat(64)]}});
  assert.deepEqual(receipt.snapshotSheets.map(row=>row.path),["videos/EP777/chapters/ch-1/review-1.jpg"]);assert.equal(receipt.auditWindows[0].windowId,"title-node@0-7000");assert.equal(receipt.reviewerResponseId,"review-response");assert.equal(receipt.deliveredMedia.audioPacketHashes[0],"e".repeat(64));assert.match(receipt.receiptSha256,/^[a-f0-9]{64}$/);
  const previousWindows=[{windowId:"touched",startMs:0,endMs:1000,frameHash:"1",audioWindowHash:"2"},{windowId:"untouched",startMs:2000,endMs:3000,frameHash:"3",audioWindowHash:"4"}],currentWindows=[{...previousWindows[0]},{...previousWindows[1],frameHash:"changed-frame",audioWindowHash:"changed-audio"}],correction=auditBoundedRenderCorrection({previousWindows,currentWindows,changeManifest:{touchedWindows:[{startMs:0,endMs:1000}]}});
  assert.equal(correction.status,"FAIL");assert.deepEqual(correction.findings.filter(row=>row.windowId==="untouched").map(row=>row.field),["frameHash","audioWindowHash"]);
});

test("P12 review transport receives the exact snapshot sheets and measured audit windows",async()=>{
  const root=makeTestTempDir("w797-p12-transport-receipt-"),chapterId="ch-1",receiptPath="videos/EP777/chapters/ch-1/reviewer-receipt.json",snapshotSheets=[{path:"videos/EP777/chapters/ch-1/review-1.jpg",sha256:"a".repeat(64)}],
    auditWindows=[{windowId:"title-node@0-7000",startMs:0,endMs:7000,frameHash:"b".repeat(64),audioWindowHash:"c".repeat(64),windowKind:"beat-timing",status:"PASS"}],receipt=buildP12RenderedReviewReceipt({chapterId,snapshotSheets,auditWindows}),
    receiptFile=path.join(root,receiptPath),receiptBytes=Buffer.from(`${JSON.stringify(receipt,null,2)}\n`),receiptSha256=crypto.createHash("sha256").update(receiptBytes).digest("hex");
  let received=null;
  try{
    fs.mkdirSync(path.dirname(receiptFile),{recursive:true});fs.writeFileSync(receiptFile,receiptBytes);
    const context={root,episode:"EP777",runId:`run-v1-${"d".repeat(64)}`,stageId:"P12",serviceCapability:true,policy:{actualMediaReview:true},services:{adapterTools:new Map(),pRouteClients:{},
      p12ActualMediaReviewTransport:async request=>{received={receipts:request.renderedReviewReceipts,framePackets:request.packets[0].framePackets};return {reviewerIdentity:{provider:"fixture-reviewer",model:"fixture-model",sessionId:"review-session",requestId:"review-request"},requestId:"review-request",responseId:"review-response",inputHashes:{}};}}};
    const services=createP12ProductionServices({context}),packet={itemId:`chapter:${chapterId}`,path:"videos/EP777/chapters/ch-1/render.mp4",sha256:"d".repeat(64),mediaType:"video/mp4",
      framePackets:[...snapshotSheets.map(row=>({...row,mediaType:"image/jpeg"}))],audioStems:[{path:"videos/EP777/chapters/ch-1/audio.wav",sha256:"e".repeat(64),mediaType:"audio/wav",source:"P11-audited-chapter-audio"}],
      renderedReviewReceipt:{path:receiptPath,sha256:receiptSha256,receiptSha256:receipt.receiptSha256}};
    const review=await services.review({scope:"P12_CHAPTERS",episodeId:"EP777",runId:context.runId,producerIdentity:{sessionId:"producer-session",requestId:"producer-request"},mediaManifest:{items:[packet]}});
    assert.deepEqual(received.receipts[0].snapshotSheets,snapshotSheets);assert.deepEqual(received.receipts[0].auditWindows,auditWindows);assert.deepEqual(received.framePackets.map(row=>row.path),snapshotSheets.map(row=>row.path));
    assert.equal(review.inputHashes[`renderedReviewReceipt:${packet.itemId}`],`sha256:${crypto.createHash("sha256").update(fs.readFileSync(receiptFile)).digest("hex")}`);
  }finally{removeTempDirSafe(root);}
});
