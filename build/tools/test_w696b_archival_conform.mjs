import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {makeTestTempDir} from "./lib/test_temp.mjs";
import {enhancePSelectedMedia,spawnAsync} from "./lib/p_media_enhance.mjs";
import {loadMediaEnhancePolicy} from "./lib/media_enhance.mjs";
import {loadFramingPolicy} from "./lib/media_geometry.mjs";
import {resolveLookFfmpegPath} from "./lib/look_grade.mjs";
import {renderGraphHash,validateRenderGraph} from "./lib/render_graph.mjs";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const ffmpeg=resolveLookFfmpegPath(ROOT),policy=loadMediaEnhancePolicy(ROOT),framingPolicy=loadFramingPolicy(ROOT);
const PROFILE={fps:24,width:1920,height:1080},EPISODE="EP901",RUN=`run-v1-${"a".repeat(64)}`;
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function createVideo(root,name,{width,height,fps,filter=""}){
  const relative=`assets/${name}.mp4`,file=path.join(root,relative);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const result=spawnSync(ffmpeg,["-v","error","-f","lavfi","-i",`testsrc2=s=${width}x${height}:r=${fps}:d=1${filter}`,"-c:v","libx264","-pix_fmt","yuv420p","-an","-y",file],{encoding:"utf8",windowsHide:true,shell:false});
  assert.equal(result.status,0,`fixture video failed: ${result.stderr}`);
  return relative;
}

function fixtureInputs(root){
  const files={archive43:createVideo(root,"archive43",{width:640,height:480,fps:16}),wide24:createVideo(root,"wide24",{width:1280,height:720,fps:24}),generated:createVideo(root,"generated",{width:640,height:480,fps:16,filter:",hue=h=37"})};
  const specs=[
    {id:"archive43",file:files.archive43,provider:"internet-archive",size:[640,480]},
    {id:"evidentiary",file:files.archive43,provider:"internet-archive",size:[640,480],evidentiary:true},
    {id:"wide24",file:files.wide24,provider:"internet-archive",size:[1280,720]},
    {id:"generated",file:files.generated,provider:"gpt-image-2.5-flare",size:[640,480]},
  ];
  const assets=[],nodes=[],candidates=[];
  for(const [index,spec] of specs.entries()){
    const sourceHash=sha(path.join(root,spec.file)),assetId=`asset-${spec.id}`,candidateId=`candidate-${spec.id}`,rightsReceiptHash=crypto.createHash("sha256").update(spec.id).digest("hex");
    assets.push({assetId,candidateId,kind:"video",path:spec.file,sourceHash,rightsReceiptHash,recipe:{providerId:spec.provider,sourceUrl:null,providerItemId:spec.id,contractHash:"c".repeat(64),parametersHash:"d".repeat(64)},geometry:{width:spec.size[0],height:spec.size[1]},probeHash:sourceHash,lifetime:"selected-asset",inputHashes:{},...(spec.evidentiary?{evidenceBearing:true}:{})});
    candidates.push({candidateId,providerId:spec.provider});
    const parameters={visualIntegrity:{framing:"full-bleed",framingKind:"video",textBearing:false,grade:{reason:spec.evidentiary?"evidentiary source remains truthful":null,applied:!spec.evidentiary}}};
    nodes.push({nodeId:`node-${spec.id}`,kind:"visual",beatId:`beat-${spec.id}`,assetId,treatmentId:"video",wordStartMs:index*1000,wordEndMs:(index+1)*1000,startSec:index,endSec:index+1,sourceHash,rightsReceipt:rightsReceiptHash,treatmentParameters:parameters,treatmentParametersHash:renderGraphHash(parameters),geometry:{width:spec.size[0],height:spec.size[1],fit:"full-bleed"},rendererDependencies:[]});
  }
  const renderGraph={schemaVersion:"RenderGraphV2",episodeId:EPISODE,lockHash:"c".repeat(64),sourceHashes:{allocation:"d".repeat(64),overlays:"e".repeat(64),audio:"f".repeat(64),assets:"1".repeat(64),capabilitySnapshot:"2".repeat(64)},capabilitySnapshotHash:"3".repeat(64),foreignKeys:nodes.map(node=>({kind:"beat",id:node.beatId,ref:`candidate-${node.assetId.slice(6)}`})),wordTiming:nodes.map(node=>({nodeId:node.nodeId,wordStartMs:node.wordStartMs,wordEndMs:node.wordEndMs,startSec:node.startSec,endSec:node.endSec})),nodes,edges:[],assetRefs:assets.map(asset=>({assetId:asset.assetId,sourceHash:asset.sourceHash,rightsReceipt:asset.rightsReceiptHash})),rightsReceipts:assets.map(asset=>({assetId:asset.assetId,receiptHash:asset.rightsReceiptHash})),rendererDependencies:[],closed:true};
  renderGraph.graphHash=renderGraphHash(renderGraph);
  assert.equal(validateRenderGraph(renderGraph).ok,true);
  return {files,renderGraph,assetManifest:{schemaVersion:"AssetMaterializationManifestV1",episodeId:EPISODE,runId:RUN,assets},candidates};
}

function recordedProbeRunner(root,files){
  const stderrBySource=new Map([
    [path.join(root,files.archive43),"Input #0, mov,mp4\n  Stream #0:0: Video: h264 (High), yuv420p, 640x480, 16 fps, 16 tbr, 16384 tbn\n"],
    [path.join(root,files.wide24),"Input #0, mov,mp4\n  Stream #0:0: Video: h264 (High), yuv420p, 1280x720, 24 tbr, 24 tbn\n"],
    [path.join(root,files.generated),"Input #0, mov,mp4\n  Stream #0:0: Video: h264 (High), yuv420p, 640x480, 16384 tbn\n"],
  ]);
  const calls=[];
  const runner=async(command,args,options)=>{
    const result=await spawnAsync(command,args,options),source=args[args.indexOf("-i")+1];
    calls.push({source,args:[...args]});
    if(args.includes("rawvideo"))return {...result,stderr:Buffer.from(stderrBySource.get(source)||"")};
    return result;
  };
  return {runner,calls};
}

test("archival-video-conform: archival inputs get fps conform, blur fill, and stripped audio",async()=>{
  const root=makeTestTempDir("w696b-archival-conform-"),inputs=fixtureInputs(root),io=recordedProbeRunner(root,inputs.files);
  const result=await enhancePSelectedMedia({root,episodeId:EPISODE,runId:RUN,...inputs,deliveryProfile:PROFILE,framingPolicy,policy,ffmpegPath:ffmpeg,runner:io.runner});
  const row=id=>result.provenance.rows.find(item=>item.assetId===`asset-${id}`),fourThree=row("archive43"),wide=row("wide24"),generated=row("generated"),evidentiary=row("evidentiary");

  assert.ok(fourThree.recipe.filters.includes("fps=24"));
  assert.ok(fourThree.recipe.filterComplex.includes("split[fgsrc][bgsrc]"));
  assert.ok(fourThree.recipe.filterComplex.includes("gblur=sigma=30,eq=brightness=-0.08"));
  assert.deepEqual(fourThree.after,{width:PROFILE.width,height:PROFILE.height});
  assert.ok(fourThree.recipe.steps.includes("fps-conform"));
  assert.ok(fourThree.recipe.steps.includes("blur-fill"));
  assert.ok(fourThree.recipe.steps.includes("audio-stripped"));
  const archiveRenders=io.calls.filter(call=>call.source===path.join(root,inputs.files.archive43)&&!call.args.includes("rawvideo"));
  assert.equal(archiveRenders.length,2,"the archival and evidentiary variants each render");
  assert.ok(archiveRenders.every(call=>call.args.includes("-an")),"both archival derivatives strip audio");
  assert.ok(archiveRenders.every(call=>call.args.includes("-filter_complex")));

  assert.ok(!wide.recipe.filters.some(filter=>filter.startsWith("fps=")));
  assert.ok(!wide.recipe.steps.includes("fps-conform"));
  assert.ok(!wide.recipe.steps.includes("blur-fill"));
  assert.ok(wide.recipe.steps.includes("audio-stripped"));
  assert.equal(wide.recipe.filterComplex,undefined);

  assert.equal(generated.derivativePath,null);
  assert.deepEqual(result.assetManifest.assets.find(asset=>asset.assetId==="asset-generated"),inputs.assetManifest.assets.find(asset=>asset.assetId==="asset-generated"));
  assert.ok(!io.calls.some(call=>call.source===path.join(root,inputs.files.generated)&&!call.args.includes("rawvideo")));

  assert.equal(evidentiary.evidentiary,true);
  assert.ok(evidentiary.recipe.filters.includes("fps=24"));
  assert.ok(evidentiary.recipe.filterComplex.includes("split[fgsrc][bgsrc]"));
  assert.ok(evidentiary.recipe.steps.includes("audio-stripped"));
  assert.equal(evidentiary.archivalRestoration,false);
  assert.doesNotMatch(JSON.stringify(evidentiary.recipe),/hqdn3d|deflicker|unsharp/i);

  const probeDir=path.join(root,"build","runtime","pipeline",EPISODE,"media-enhancement","probes");
  const archiveProbe=JSON.parse(fs.readFileSync(path.join(probeDir,`${fourThree.sourceSha256}.json`),"utf8"));
  const wideProbe=JSON.parse(fs.readFileSync(path.join(probeDir,`${wide.sourceSha256}.json`),"utf8"));
  assert.equal(archiveProbe.frameRate,16);
  assert.equal(wideProbe.frameRate,24,"tbr is accepted when fps is absent");
  const generatedProbe=JSON.parse(fs.readFileSync(path.join(probeDir,`${generated.sourceSha256}.json`),"utf8"));
  assert.equal(generatedProbe.frameRate,null,"an unreported source cadence is retained as null");
  assert.doesNotMatch(JSON.stringify(result.provenance),/minterpolate/i);
  assert.doesNotMatch(JSON.stringify(io.calls.map(call=>call.args)),/minterpolate/i);

  const changedPolicy={...policy,archivalConform:{...policy.archivalConform,blurSigma:31}};
  const changed=await enhancePSelectedMedia({root,episodeId:EPISODE,runId:`run-v1-${"b".repeat(64)}`,...inputs,deliveryProfile:PROFILE,framingPolicy,policy:changedPolicy,ffmpegPath:ffmpeg,runner:io.runner});
  assert.notEqual(changed.provenance.rows.find(item=>item.assetId==="asset-archive43").recipeHash,fourThree.recipeHash);
  assert.equal(validateRenderGraph(result.renderGraph).ok,true);
});
