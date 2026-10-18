import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {spawnSync} from "node:child_process";
import {auditPVisualSequence,bindPVisualIntegrity,fingerprintSelectedAssets,requirePVisualSequence} from "./lib/p_visual_integrity.mjs";
import {loadFramingPolicy} from "./lib/media_geometry.mjs";
import {renderGraphHash} from "./lib/render_graph.mjs";
import {pVisualFramingStyle,resolvePVisualSource} from "./lib/p_render_adapters.mjs";
import {resolveLookFfmpegPath} from "./lib/look_grade.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const H=x=>x.repeat(64);
function fixture(count=2,{sameHash=false,sameIntent=false,kind="image",provider="stock",creator=null,place=""}={}){
  const beats=[],nodes=[],assets=[],candidates=[],opportunities=[];
  for(let i=0;i<count;i++){const id=`beat-${i}`,candidateId=`candidate-${i}`,assetId=`asset-${i}`,sourceHash=sameHash?H("a"):(i.toString(16).padStart(64,"0"));
    beats.push({beatId:id,wordStartMs:i*1000,wordEndMs:(i+1)*1000,opportunityIds:[`op-${i}`]});
    nodes.push({nodeId:`node-${i}`,kind:"visual",beatId:id,assetId,wordStartMs:i*1000,wordEndMs:(i+1)*1000,sourceHash});
    assets.push({assetId,candidateId,kind,sourceHash,geometry:{width:800,height:1200}});
    candidates.push({candidateId,providerId:provider,creator});
    opportunities.push({opportunityId:`op-${i}`,visualPlan:{subject:sameIntent?"same subject":`subject ${i}`,visualRole:sameIntent?"archival":i%2?"location":"process",place}});
  }
  return {renderGraph:{nodes},allocation:{beats},assetManifest:{assets},candidates,opportunities};
}
test("P10 blocks exact reuse and near duplicates, except an explicit same-subject same-role recurrence",()=>{
  const repeated=fixture(2,{sameHash:true});const result=auditPVisualSequence(repeated);
  assert.equal(result.findings[0].type,"asset-reuse");assert.equal(result.findings[0].repairStage,"P08/P07");
  assert.throws(()=>requirePVisualSequence(result),error=>error.code==="COVERAGE_BLOCK"&&error.findings.length>0);
  assert.equal(auditPVisualSequence(fixture(2,{sameHash:true,sameIntent:true})).ok,true);
  const near=fixture();const fingerprint={perceptualHash:"0123456789abcdef",embedding:[0.6,0.8]};
  const fingerprints=new Map(near.assetManifest.assets.map(a=>[a.sourceHash,fingerprint]));
  assert.equal(auditPVisualSequence({...near,fingerprints}).findings[0].type,"near-duplicate");
});
test("P10 audits still runs, media tiers, locations and creators across the timeline",()=>{
  const rows=fixture(4,{provider:"pexels",creator:"same creator",place:"hospital"});
  const types=auditPVisualSequence(rows).findings.map(f=>f.type);
  for(const type of ["long-still-run","repeated-media-tier","location-adjacency","creator-adjacency"])assert.ok(types.includes(type),type);
});
test("fingerprints are cached by selected content hash, without re-reading the source",async()=>{
  const root=fs.mkdtempSync(path.join(process.cwd(),"build/runtime/w507-fingerprint-"));
  try{const file=path.join(root,"image.png");await sharp({create:{width:48,height:48,channels:3,background:{r:70,g:110,b:160}}}).png().toFile(file);const sourceHash=crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");const assetManifest={assets:[{assetId:"asset",kind:"image",sourceHash,path:"image.png"}]};
    const first=await fingerprintSelectedAssets({root,assetManifest});assert.ok(first.get(sourceHash)?.perceptualHash);
    fs.unlinkSync(file);const second=await fingerprintSelectedAssets({root,assetManifest});assert.equal(JSON.stringify(second.get(sourceHash)),JSON.stringify(first.get(sourceHash)));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test("P10 binds measured framing and grade into the hashed graph and closure",async()=>{
  const sourceHash=H("a"),rights=H("b"),beatId="beat-one",assetId="asset-one";
  const node={nodeId:"node-one",kind:"visual",beatId,assetId,treatmentId:"video",wordStartMs:0,wordEndMs:1000,startSec:0,endSec:1,sourceHash,rightsReceipt:rights,treatmentParameters:{},treatmentParametersHash:renderGraphHash({}),geometry:{width:800,height:1200},rendererDependencies:[]};
  const graph={schemaVersion:"RenderGraphV2",episodeId:"EP901",lockHash:H("c"),sourceHashes:{allocation:H("d"),overlays:H("e"),audio:H("f"),assets:H("1"),capabilitySnapshot:H("2")},capabilitySnapshotHash:H("3"),foreignKeys:[{kind:"beat",id:beatId,ref:"candidate-one"}],wordTiming:[{nodeId:node.nodeId,wordStartMs:0,wordEndMs:1000,startSec:0,endSec:1}],nodes:[node],edges:[],assetRefs:[{assetId,sourceHash,rightsReceipt:rights}],rightsReceipts:[{assetId,receiptHash:rights}],rendererDependencies:[],closed:true};graph.graphHash=renderGraphHash(graph);
  const assetManifest={assets:[{assetId,candidateId:"candidate-one",kind:"image",sourceHash,geometry:{width:800,height:1200}}]};
  const bound=await bindPVisualIntegrity({renderGraph:graph,assetManifest,profile:{visualStyle:{lookGrade:"deep-blue-teal"}},fingerprints:new Map([[sourceHash,{perceptualHash:"0".repeat(16),embedding:[1,0]}]]),framingPolicy:loadFramingPolicy(process.cwd())});
  assert.equal(bound.renderGraph.nodes[0].geometry.fit,"pillarbox-blur");
  assert.match(pVisualFramingStyle(bound.renderGraph.nodes[0]),/object-fit:contain/);
  assert.equal(bound.renderGraph.nodes[0].treatmentParameters.visualIntegrity.grade.look,"deep-blue-teal");
  assert.equal(bound.renderGraph.nodes[0].treatmentParameters.visualIntegrity.grade.applied,true);
  assert.equal(bound.assetClosure.graphHash,bound.renderGraph.graphHash);
});
test("evidentiary material keeps its source colours and is not graded",async()=>{
  const sourceHash=H("a"),rights=H("b");const node={nodeId:"node-evidence",kind:"visual",beatId:"beat",assetId:"asset",treatmentId:"document",wordStartMs:0,wordEndMs:1000,startSec:0,endSec:1,sourceHash,rightsReceipt:rights,treatmentParameters:{},treatmentParametersHash:renderGraphHash({}),geometry:{width:800,height:1200},rendererDependencies:[]};
  const graph={schemaVersion:"RenderGraphV2",episodeId:"EP901",lockHash:H("c"),sourceHashes:{allocation:H("d"),overlays:H("e"),audio:H("f"),assets:H("1"),capabilitySnapshot:H("2")},capabilitySnapshotHash:H("3"),foreignKeys:[{kind:"beat",id:"beat",ref:"candidate"}],wordTiming:[{nodeId:node.nodeId,wordStartMs:0,wordEndMs:1000,startSec:0,endSec:1}],nodes:[node],edges:[],assetRefs:[{assetId:"asset",sourceHash,rightsReceipt:rights}],rightsReceipts:[{assetId:"asset",receiptHash:rights}],rendererDependencies:[],closed:true};graph.graphHash=renderGraphHash(graph);
  const bound=await bindPVisualIntegrity({renderGraph:graph,assetManifest:{assets:[{assetId:"asset",kind:"image",sourceHash,geometry:{width:800,height:1200}}]},framingPolicy:loadFramingPolicy(process.cwd())});
  assert.equal(bound.renderGraph.nodes[0].treatmentParameters.visualIntegrity.grade.applied,false);
  assert.equal(bound.renderGraph.nodes[0].geometry.fit,"document-fit");
});
test("P11 materializes and reuses the exact P10 LUT grade for an image",async t=>{
  const probe=spawnSync(resolveLookFfmpegPath(process.cwd()),["-version"],{encoding:"utf8",windowsHide:true,shell:false});
  if(probe.error?.code==="EPERM"||probe.error?.code==="ENOENT"){t.skip(`FFmpeg execution unavailable: ${probe.error.code}`);return;}
  // Test temp root outside the repo (an in-repo mkdtemp put a random absolute path into the canonical trace and failed preship
  // validation_recorded on 2026-10-18).
  const root=makeTestTempDir("w507-grade-");
  try{const source=path.join(root,"source.png");await sharp({create:{width:40,height:40,channels:3,background:{r:120,g:90,b:60}}}).png().toFile(source);
    const sourceHash=crypto.createHash("sha256").update(fs.readFileSync(source)).digest("hex");
    const asset={assetId:"asset-grade",kind:"image",path:"source.png",sourceHash};
    const node={assetId:asset.assetId,sourceHash,treatmentParameters:{visualIntegrity:{grade:{look:"deep-blue-teal",applied:true,inputColorSpace:"srgb"}}}};
    const first=resolvePVisualSource({root,episode:"EP901",runId:"run-one",asset,node});assert.notEqual(first,source);assert.ok(fs.existsSync(first));
    const firstHash=crypto.createHash("sha256").update(fs.readFileSync(first)).digest("hex");assert.notEqual(firstHash,sourceHash);
    const second=resolvePVisualSource({root,episode:"EP901",runId:"run-one",asset,node});assert.equal(second,first);assert.equal(crypto.createHash("sha256").update(fs.readFileSync(second)).digest("hex"),firstHash);
    assert.equal(resolvePVisualSource({root,episode:"EP901",runId:"run-one",asset,node:{...node,treatmentParameters:{visualIntegrity:{grade:{applied:false}}}}}),source);
  }finally{removeTempDirSafe(root);}
});
