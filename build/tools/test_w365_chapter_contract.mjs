import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {buildPChapterInputIndex,readPChapterInputs,validatePChapterInputIndex} from "./lib/p_chapter_inputs.mjs";

const episode=assertFixtureEpisode(`EP${String(930+(process.pid%60)).padStart(3,"0")}`),hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const runId=`run-v1-${hash(`${episode}:chapter-contract`)}`,contextHash=hash("P00 context"),sourceHash=hash("visual bytes"),audioHash=hash("retained audio"),rightsHash=hash("rights");
const root=makeTestTempDir("w365c-chapter-contract-");
try{
  const context={root,episode,runId,contextHash};
  const chapterIds=["intro","body"];
  const binding={audioInput:{audioPath:"assets/retained.wav",audioSha256:audioHash,durationMs:12000,sampleRateHz:48000,channels:2,sourceStartMs:0},chapterWordSpans:[{chapterId:chapterIds[0],startWordId:"w-000001",endWordId:"w-000002",startMs:2000,endMs:4000},{chapterId:chapterIds[1],startWordId:"w-000003",endWordId:"w-000004",startMs:7000,endMs:9000}]};
  const alignment={provenance:{inputFingerprint:hash("alignment")},audio:{durationMs:12000,sampleRateHz:48000,channels:2},words:[{wordId:"w-000001",text:"one",startMs:2000,endMs:3000},{wordId:"w-000002",text:"two",startMs:3000,endMs:4000},{wordId:"w-000003",text:"three",startMs:7000,endMs:8000},{wordId:"w-000004",text:"four",startMs:8000,endMs:9000}]};
  const deliveryProfile={sha256:hash("profile")},assetManifest={schemaVersion:"AssetMaterializationManifestV1",episodeId:episode,runId,assets:[{assetId:"materialized-asset",candidateId:"candidate-alias",kind:"image",path:"videos/fixture/asset.png",sourceHash,rightsReceiptHash:rightsHash,geometry:{width:1920,height:1080}}]};
  const node={nodeId:"node-one",kind:"visual",beatId:"beat-one",assetId:"materialized-asset",treatmentId:"still-motion",wordStartMs:3000,wordEndMs:4000,sourceHash,rightsReceipt:rightsHash,treatmentParameters:{zoom:1.1},rendererDependencies:[]};
  const graph={graphHash:hash("graph"),nodes:[node]},closure={closureHash:hash("closure")};
  const built=buildPChapterInputIndex({context,renderGraph:graph,assetClosure:closure,alignment,alignmentBinding:binding,deliveryProfile,assetManifest});
  assert.equal(built.index.schemaVersion,"PChapterInputIndexV1");
  assert.deepEqual(built.index.chapters.map(row=>[row.presentationStartMs,row.presentationEndMs]),[[0,7000],[7000,12000]],"leading and inter-chapter silence is included in an exact partition");
  assert.equal(built.index.chapters.length,chapterIds.length,"chapter count comes from retained spans");
  assert.equal(built.children[0].payload.assets[0].assetId,"materialized-asset","candidate aliases resolve through canonical asset IDs");
  assert.equal(built.children[0].payload.narration.sourceStartMs,0);
  assert.equal(built.children[1].payload.narration.sourceStartMs,7000);
  assert.equal(validatePChapterInputIndex(built.index,{children:built.children.map(row=>row.payload),context}).ok,true);
  for(const row of built.children){const file=path.join(root,row.path);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`${JSON.stringify(row.payload,null,2)}\n`);}
  assert.equal(readPChapterInputs({root,index:built.index,context}).length,2);
  const changed=structuredClone(built.children.map(row=>row.payload));changed[0].narration.sourceStartMs++;
  assert.equal(validatePChapterInputIndex(built.index,{children:changed}).ok,false,"child tampering invalidates its indexed hash");
  const missing=structuredClone(built.index);missing.chapters.pop();
  assert.equal(validatePChapterInputIndex(missing,{children:built.children.map(row=>row.payload)}).ok,false,"missing chapter rows cannot pass");
  const duplicate=structuredClone(built.index);duplicate.chapters[1].chapterId=duplicate.chapters[0].chapterId;
  assert.equal(validatePChapterInputIndex(duplicate,{children:built.children.map(row=>row.payload)}).ok,false,"duplicate chapter identities cannot pass");
  console.log("W365C chapter contract PASS: strict child/index binding, retained-span chapter count, audio partition including pauses, and alias-to-asset mapping verified.");
}finally{removeTempDirSafe(root);}
