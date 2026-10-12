import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import sharp from "sharp";
import {makeTestTempDir} from "./lib/test_temp.mjs";
import {
  EVIDENTIARY_REASON,WATERMARK_MUST_AVOID,enhancePSelectedMedia,evictPMediaDerivatives,planGeometry,spawnAsync,withWatermarkMustAvoid,
} from "./lib/p_media_enhance.mjs";
import {loadMediaEnhancePolicy} from "./lib/media_enhance.mjs";
import {loadFramingPolicy,resolveFraming} from "./lib/media_geometry.mjs";
import {resolveLookFfmpegPath} from "./lib/look_grade.mjs";
import {renderGraphHash,validateRenderGraph} from "./lib/render_graph.mjs";
import {bindPVisualIntegrity} from "./lib/p_visual_integrity.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
const schema=name=>JSON.parse(fs.readFileSync(path.join(ROOT,"build","schemas",`${name}.schema.json`),"utf8"));

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const ffmpeg=resolveLookFfmpegPath(ROOT);
const policy=loadMediaEnhancePolicy(ROOT);
const framingPolicy=loadFramingPolicy(ROOT);
const H=x=>x.repeat(64);
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const EPISODE="EP901",RUN=`run-v1-${H("a")}`;

function ff(args){const r=spawnSync(ffmpeg,["-v","error","-y",...args],{encoding:"utf8",windowsHide:true,shell:false});assert.equal(r.status,0,`fixture ffmpeg failed: ${r.stderr}`);}
// Moving texture so only truly static overlay pixels are persistent.
const MOVING="color=c=black:s=640x360:r=10:d=3,format=yuv420p,geq=lum='128+90*sin((X+Y)/19+T*7)':cb=128:cr=128";
function framePixels(file,{seek=1}={}){
  const r=spawnSync(ffmpeg,["-v","error","-ss",String(seek),"-i",file,"-frames:v","1","-f","image2pipe","-vcodec","png","pipe:1"],{encoding:null,windowsHide:true,shell:false,maxBuffer:32*1024*1024});
  assert.equal(r.status,0);return sharp(r.stdout).greyscale().raw().toBuffer({resolveWithObject:true});
}
function regionMean({data,info},x,y,w,h){let total=0;for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)total+=data[j*info.width+i];return total/(w*h);}

function buildRoot(){
  const root=makeTestTempDir("w513-enhance-");
  const dir=path.join(root,"assets");fs.mkdirSync(dir,{recursive:true});
  const files={};
  // Letterboxed archival-style clip with a static corner logo (top-left of the picture area).
  files.bars="assets/bars.mp4";
  ff(["-f","lavfi","-i",`${MOVING},pad=640:480:0:60:black,drawbox=x=16:y=76:w=72:h=26:color=white:t=fill,drawbox=x=24:y=84:w=56:h=10:color=black:t=fill`,"-c:v","libx264","-pix_fmt","yuv420p","-t","3",path.join(root,files.bars)]);
  // Clip with a static broadcaster ticker band along the bottom.
  files.ticker="assets/ticker.mp4";
  ff(["-f","lavfi","-i",`${MOVING},drawbox=x=0:y=312:w=640:h=48:color=0x3050b0:t=fill,drawbox=x=40:y=326:w=300:h=18:color=white:t=fill`,"-c:v","libx264","-pix_fmt","yuv420p","-t","3",path.join(root,files.ticker)]);
  // Clean moving clip: nothing to change.
  files.clean="assets/clean.mp4";
  ff(["-f","lavfi","-i",MOVING,"-c:v","libx264","-pix_fmt","yuv420p","-t","3",path.join(root,files.clean)]);
  files.still720="assets/still720.png";
  ff(["-f","lavfi","-i","testsrc=s=1280x720:d=1","-frames:v","1",path.join(root,files.still720)]);
  files.still360="assets/still360.png";
  ff(["-f","lavfi","-i","testsrc2=s=640x360:d=1","-frames:v","1",path.join(root,files.still360)]);
  files.stillEvid="assets/still_evid.png";
  ff(["-f","lavfi","-i","testsrc=s=640x360:d=1","-frames:v","1",path.join(root,files.stillEvid)]);
  files.stillGen="assets/still_gen.png";
  ff(["-f","lavfi","-i","testsrc=s=640x360:d=1,hue=h=60","-frames:v","1",path.join(root,files.stillGen)]);
  // A policy-named local Real-ESRGAN binary is present (stubbed by the sync runner below).
  const tools=path.join(root,"build","runtime","tools");fs.mkdirSync(tools,{recursive:true});
  fs.writeFileSync(path.join(tools,process.platform==="win32"?"realesrgan-ncnn-vulkan.exe":"realesrgan-ncnn-vulkan"),"stub");
  return {root,files};
}

const SPEC=[
  {id:"bars",file:"bars",kind:"video",provider:"internet-archive",size:[640,480]},
  {id:"barsEvidence",file:"bars",kind:"video",provider:"internet-archive",size:[640,480],evidentiary:true},
  {id:"ticker",file:"ticker",kind:"video",provider:"pexels",size:[640,360]},
  {id:"clean",file:"clean",kind:"video",provider:"pexels",size:[640,360]},
  {id:"still720",file:"still720",kind:"image",provider:"openverse",size:[1280,720]},
  {id:"still360",file:"still360",kind:"image",provider:"wikimedia",size:[640,360]},
  {id:"stillEvid",file:"stillEvid",kind:"image",provider:"loc",size:[640,360],evidentiary:true},
  {id:"stillGen",file:"stillGen",kind:"image",provider:"gpt-image-2-codex",size:[640,360]},
];
function inputsFor(root,files,specs=SPEC){
  const assets=[],nodes=[],candidates=[];
  specs.forEach((spec,index)=>{
    const rel=files[spec.file],abs=path.join(root,rel),sourceHash=sha(abs),assetId=`asset-${spec.id}`,candidateId=`cand-${spec.id}`,rights=crypto.createHash("sha256").update(spec.id).digest("hex");
    assets.push({assetId,candidateId,kind:spec.kind,path:rel,sourceHash,rightsReceiptHash:rights,recipe:{providerId:spec.provider,sourceUrl:null,providerItemId:spec.id,contractHash:H("c"),parametersHash:H("d")},geometry:{width:spec.size[0],height:spec.size[1]},probeHash:sourceHash,lifetime:"selected-asset",inputHashes:{}});
    candidates.push({candidateId,providerId:spec.provider});
    const params={visualIntegrity:{framing:"full-bleed",framingKind:spec.kind,textBearing:false,grade:{reason:spec.evidentiary?EVIDENTIARY_REASON:null,applied:!spec.evidentiary}}};
    nodes.push({nodeId:`node-${spec.id}`,kind:"visual",beatId:`beat-${spec.id}`,assetId,treatmentId:spec.kind,wordStartMs:index*1000,wordEndMs:(index+1)*1000,startSec:index,endSec:index+1,sourceHash,rightsReceipt:rights,treatmentParameters:params,treatmentParametersHash:renderGraphHash(params),geometry:{width:spec.size[0],height:spec.size[1],fit:"full-bleed"},rendererDependencies:[]});
  });
  const graph={schemaVersion:"RenderGraphV2",episodeId:EPISODE,lockHash:H("c"),sourceHashes:{allocation:H("d"),overlays:H("e"),audio:H("f"),assets:H("1"),capabilitySnapshot:H("2")},capabilitySnapshotHash:H("3"),
    foreignKeys:nodes.map(n=>({kind:"beat",id:n.beatId,ref:`cand-${n.assetId.slice(6)}`})),wordTiming:nodes.map(n=>({nodeId:n.nodeId,wordStartMs:n.wordStartMs,wordEndMs:n.wordEndMs,startSec:n.startSec,endSec:n.endSec})),
    nodes,edges:[],assetRefs:assets.map(a=>({assetId:a.assetId,sourceHash:a.sourceHash,rightsReceipt:a.rightsReceiptHash})),rightsReceipts:assets.map(a=>({assetId:a.assetId,receiptHash:a.rightsReceiptHash})),rendererDependencies:[],closed:true};
  graph.graphHash=renderGraphHash(graph);
  assert.ok(validateRenderGraph(graph).ok);
  return {renderGraph:graph,assetManifest:{schemaVersion:"AssetMaterializationManifestV1",episodeId:EPISODE,runId:RUN,assets},candidates};
}
/** Counting runners; the sync runner also stands in for the local Real-ESRGAN binary. */
function instruments(){
  const state={ffmpeg:0,esrgan:0,inflight:0,maxInflight:0};
  const runner=async(command,args,options)=>{state.ffmpeg++;state.inflight++;state.maxInflight=Math.max(state.maxInflight,state.inflight);try{return await spawnAsync(command,args,options);}finally{state.inflight--;}};
  const syncRunner=(command,args,options)=>{
    if(/realesrgan-ncnn-vulkan/.test(command)){state.esrgan++;const source=args[args.indexOf("-i")+1],output=args[args.indexOf("-o")+1];return spawnSync(ffmpeg,["-v","error","-i",source,"-vf","scale=iw*4:ih*4:flags=neighbor","-y",output],{encoding:"utf8",windowsHide:true,shell:false});}
    state.ffmpeg++;return spawnSync(command,args,options);
  };
  return {state,runner,syncRunner};
}

let shared=null;
async function sharedRun(){
  if(shared)return shared;
  const {root,files}=buildRoot(),inputs=inputsFor(root,files),io=instruments();
  const first=await enhancePSelectedMedia({root,episodeId:EPISODE,runId:RUN,...inputs,framingPolicy,policy,ffmpegPath:ffmpeg,runner:io.runner,syncRunner:io.syncRunner});
  const firstCalls={...io.state};
  io.state.ffmpeg=0;io.state.esrgan=0;
  const second=await enhancePSelectedMedia({root,episodeId:EPISODE,runId:`run-v1-${H("b")}`,...inputs,framingPolicy,policy,ffmpegPath:ffmpeg,runner:io.runner,syncRunner:io.syncRunner});
  shared={root,files,inputs,first,second,firstCalls,secondCalls:{...io.state},maxInflight:io.state.maxInflight};
  return shared;
}
const row=(result,id)=>result.provenance.rows.find(r=>r.assetId===`asset-${id}`);

test("letterbox bars are cropped away from archival video and the picture area survives",async()=>{
  const {root,first}=await sharedRun(),r=row(first,"bars");
  assert.equal(r.crop.detected,true);assert.ok(r.crop.rect.y>=60&&r.crop.rect.y<=72,`top crop ${r.crop.rect.y}`);
  assert.ok(r.after.height>=330&&r.after.height<=360,`cropped height ${r.after.height}`);assert.equal(r.after.width,640);
  const frame=await framePixels(path.join(root,r.derivativePath));
  assert.ok(regionMean(frame,0,0,frame.info.width,2)>25,"no black bar may remain on the top edge");
  assert.ok(regionMean(frame,0,frame.info.height-2,frame.info.width,2)>25,"no black bar may remain on the bottom edge");
});

test("a persistent corner logo is detected and treated without cutting the picture",async()=>{
  const {root,first}=await sharedRun(),r=row(first,"bars");
  assert.ok(r.overlayFindings.some(f=>f.treatment==="delogo"&&f.detection.corner==="top-left"),JSON.stringify(r.overlayFindings));
  assert.ok(r.recipe.filters.some(f=>f.startsWith("delogo=")));assert.ok(r.disclosureFlags.includes("overlay-removed"));
  const {files}=await sharedRun();
  const original=await framePixels(path.join(root,files.bars)),treated=await framePixels(path.join(root,r.derivativePath));
  // Inner black box of the logo sits at padded (40..60,86..92); the treated frame is shifted by the crop origin.
  assert.ok(regionMean(original,40,86,20,6)<5,"fixture logo interior must be black");
  assert.ok(regionMean(treated,40-r.crop.rect.x,86-r.crop.rect.y,20,6)>40,"delogo must interpolate the logo interior from its surroundings");
});

test("a bottom ticker band is cropped away from the bottom edge",async()=>{
  const {root,first}=await sharedRun(),r=row(first,"ticker");
  assert.ok(r.overlayFindings.some(f=>f.treatment==="crop-edge"),JSON.stringify(r.overlayFindings));
  assert.ok(r.after.height<=312&&r.after.height>=280,`ticker crop height ${r.after.height}`);assert.equal(r.after.width,640);
  const frame=await framePixels(path.join(root,r.derivativePath));
  assert.ok(regionMean(frame,0,frame.info.height-4,frame.info.width,4)>25,"ticker band must be gone from the bottom edge");
});

test("moving footage without bars or overlays is left byte-for-byte untouched",async()=>{
  const {first,inputs}=await sharedRun(),r=row(first,"clean");
  assert.equal(r.derivativePath,null);assert.equal(r.crop.detected,false);assert.equal(r.overlayFindings.length,0);
  const before=inputs.assetManifest.assets.find(a=>a.assetId==="asset-clean"),after=first.assetManifest.assets.find(a=>a.assetId==="asset-clean");
  assert.deepEqual(after,before);
});

test("archival restoration runs for archive video, never for evidentiary sources",async()=>{
  const {first}=await sharedRun(),plain=row(first,"bars"),evid=row(first,"barsEvidence");
  assert.equal(plain.archivalRestoration,true);assert.ok(plain.recipe.filters.some(f=>f.startsWith("hqdn3d=")));assert.ok(plain.recipe.filters.some(f=>f.startsWith("deflicker")));
  assert.ok(plain.disclosureFlags.includes("digitally-restored"));
  assert.equal(evid.evidentiary,true);assert.equal(evid.archivalRestoration,false);
  assert.ok(!evid.recipe.filters.some(f=>/hqdn3d|deflicker|unsharp/.test(f)),"evidentiary footage must not be restored");
  assert.ok(evid.recipe.filters.some(f=>f.startsWith("crop=")),"evidentiary footage still gets crop/overlay handling");
  assert.notEqual(plain.derivativeSha256,evid.derivativeSha256);
  const nonArchive=row(first,"ticker");assert.equal(nonArchive.archivalRestoration,false);
});

test("stills are upscaled to the size the framing needs; evidentiary and generated stills are not",async()=>{
  const {root,first}=await sharedRun();
  const small=row(first,"still720");
  assert.equal(small.upscale.status,"applied");assert.equal(small.upscale.engine,"realesrgan");assert.deepEqual(small.after,{width:1920,height:1080});
  assert.equal((await sharp(path.join(root,small.derivativePath)).metadata()).width,1920);assert.ok(small.disclosureFlags.includes("ai-upscaled"));
  const tiny=row(first,"still360");
  assert.equal(tiny.upscale.engine,"realesrgan");assert.deepEqual(tiny.after,{width:1920,height:1080});assert.ok(tiny.disclosureFlags.includes("ai-upscaled"));
  assert.equal(row(first,"stillEvid").derivativePath,null);assert.equal(row(first,"stillEvid").upscale,null);
  assert.equal(row(first,"stillGen").derivativePath,null);assert.equal(row(first,"stillGen").generated,true);
});

test("without the local upscaler: small gaps are resampled, big gaps keep the native-size framing instead of a soft blow-up",async()=>{
  const {root,files}=await sharedRun();
  const inputs=inputsFor(root,files,SPEC.filter(s=>s.id==="still720"||s.id==="still360")),io=instruments();
  const result=await enhancePSelectedMedia({root,episodeId:EPISODE,runId:RUN,...inputs,framingPolicy,policy,ffmpegPath:ffmpeg,runner:io.runner,syncRunner:io.syncRunner,realEsrganPath:path.join(root,"build","runtime","tools","not-installed")});
  const small=row(result,"still720"),tiny=row(result,"still360");
  assert.equal(small.upscale.engine,"lanczos");assert.deepEqual(small.after,{width:1920,height:1080});assert.deepEqual(small.disclosureFlags,["resampled"]);
  assert.equal(tiny.upscale.status,"skipped");assert.equal(tiny.derivativePath,null);assert.equal(io.state.esrgan,0);
});

test("derivatives are content-addressed and reused on the next run with zero ffmpeg or upscaler calls",async()=>{
  const {first,second,firstCalls,secondCalls,root}=await sharedRun();
  assert.ok(firstCalls.ffmpeg>=7,`first run did the work (${firstCalls.ffmpeg} ffmpeg calls)`);assert.ok(firstCalls.esrgan>=1);
  assert.equal(secondCalls.ffmpeg,0,"second run must not invoke ffmpeg");assert.equal(secondCalls.esrgan,0);
  for(const r of second.provenance.rows.filter(x=>x.derivativePath))assert.equal(r.reused,true,r.assetId);
  assert.ok(second.provenance.rows.every(r=>r.probeCached===true));
  assert.deepEqual(second.provenance.rows.map(r=>[r.assetId,r.derivativePath,r.derivativeSha256]),first.provenance.rows.map(r=>[r.assetId,r.derivativePath,r.derivativeSha256]));
  assert.equal(second.renderGraph.graphHash,first.renderGraph.graphHash);
  const derivatives=fs.readdirSync(path.join(root,"build","runtime","pipeline",EPISODE,"media-enhancement","derivatives")).filter(n=>!n.endsWith(".json"));
  for(const r of first.provenance.rows.filter(x=>x.derivativePath))assert.ok(path.basename(r.derivativePath).startsWith(renderGraphHash({source:r.sourceSha256,recipe:r.recipe})),"derivative name is source+recipe hash");
  assert.equal(new Set(derivatives).size,derivatives.length);
});

test("bounded pool: at most two ffmpeg passes in flight, one shared probe per source hash",async()=>{
  const state=await sharedRun();
  assert.ok(state.maxInflight>=1&&state.maxInflight<=2,`max in flight ${state.maxInflight}`);
  assert.equal(state.first.provenance.poolLimit,2);
  // bars and barsEvidence share bytes -> one probe record only.
  const probes=fs.readdirSync(path.join(state.root,"build","runtime","pipeline",EPISODE,"media-enhancement","probes"));
  const hashes=new Set(state.inputs.assetManifest.assets.map(a=>a.sourceHash));
  assert.equal(probes.length,hashes.size);
});

test("the render graph, closure and manifest point at the derivative bytes and stay valid",async()=>{
  const {root,first,inputs}=await sharedRun();
  assert.equal(first.changed,true);assert.ok(validateRenderGraph(first.renderGraph).ok);assert.equal(first.assetClosure.graphHash,first.renderGraph.graphHash);
  assert.notEqual(first.renderGraph.graphHash,inputs.renderGraph.graphHash);
  const r=row(first,"bars"),asset=first.assetManifest.assets.find(a=>a.assetId==="asset-bars"),node=first.renderGraph.nodes.find(n=>n.assetId==="asset-bars"),ref=first.renderGraph.assetRefs.find(x=>x.assetId==="asset-bars");
  assert.equal(asset.path,r.derivativePath);assert.equal(asset.sourceHash,r.derivativeSha256);assert.equal(sha(path.join(root,asset.path)),asset.sourceHash);
  assert.equal(node.sourceHash,asset.sourceHash);assert.equal(ref.sourceHash,asset.sourceHash);assert.equal(node.rightsReceipt,inputs.renderGraph.nodes[0].rightsReceipt);
  assert.deepEqual(asset.geometry,r.after);assert.equal(node.geometry.height,r.after.height);
  assert.equal(asset.inputHashes.originalSourceHash,r.sourceSha256);assert.equal(asset.lifetime,"render-intermediate");assert.equal(asset.rightsReceiptHash,inputs.assetManifest.assets[0].rightsReceiptHash);
  assert.equal(r.rights.receiptHash,asset.rightsReceiptHash);assert.equal(r.rights.carriedFromOriginal,true);
  assert.equal(r.sourceSha256,inputs.assetManifest.assets[0].sourceHash,"the original bytes stay the recorded source");
  assert.ok(fs.existsSync(path.join(root,inputs.assetManifest.assets[0].path)),"original evidence file is untouched");
  assert.equal(first.provenance.schemaVersion,"MediaEnhancementV1");assert.equal(first.provenance.rows.length,SPEC.length);
});

test("provenance rows and the enhanced manifest satisfy their P10 artifact schemas",async()=>{
  const {first,second}=await sharedRun();
  assert.deepEqual(validateSchema(first.provenance,schema("MediaEnhancementV1")),[]);
  assert.deepEqual(validateSchema(second.provenance,schema("MediaEnhancementV1")),[]);
  assert.deepEqual(validateSchema(first.assetManifest,schema("AssetMaterializationManifestV1")),[]);
  assert.notEqual(validateSchema({...first.provenance,rows:[{...first.provenance.rows[0],sourceSha256:"nope"}]},schema("MediaEnhancementV1")).length,0,"schema must reject a malformed row");
});

test("the W507 integrity binding can be re-run on the enhanced graph",async()=>{
  const {root,first}=await sharedRun();
  const rebound=await bindPVisualIntegrity({renderGraph:first.renderGraph,assetManifest:first.assetManifest,profile:{visualStyle:{lookGrade:"deep-blue-teal"}},fingerprints:new Map([[first.assetManifest.assets[0].sourceHash,{perceptualHash:"0".repeat(16),embedding:[1,0,0]}]]),framingPolicy,root});
  assert.ok(validateRenderGraph(rebound.renderGraph).ok);
  const tiny=rebound.renderGraph.nodes.find(n=>n.assetId==="asset-still360");
  assert.equal(tiny.treatmentParameters.visualIntegrity.framing,"full-bleed","upscaled still now fills the canvas instead of an inset card");
  // The P10 chapter-input builder recomputes framing from the manifest geometry and compares it with the node: they must agree.
  const byId=new Map(first.assetManifest.assets.map(a=>[a.assetId,a]));
  for(const node of rebound.renderGraph.nodes){const vi=node.treatmentParameters.visualIntegrity,asset=byId.get(node.assetId);
    const framed=resolveFraming({width:asset.geometry.width,height:asset.geometry.height,mediaKind:vi.framingKind,textBearing:vi.textBearing,hasRegion:false,policy:framingPolicy});
    assert.equal(framed.framing,node.geometry.fit,node.assetId);assert.equal(framed.framing,vi.framing,node.assetId);
    assert.equal(node.sourceHash,asset.sourceHash,node.assetId);}
});

test("an overlay that overlaps the protected subject cannot be removed: the asset is flagged for replacement",async()=>{
  const {root,files}=await sharedRun();
  const inputs=inputsFor(root,files,SPEC.filter(s=>s.id==="bars"));
  const io=instruments();
  await assert.rejects(enhancePSelectedMedia({root,episodeId:EPISODE,runId:RUN,...inputs,framingPolicy,policy,ffmpegPath:ffmpeg,runner:io.runner,syncRunner:io.syncRunner,protectedRegions:{"asset-bars":{x:0,y:60,width:220,height:120}}}),error=>{
    assert.equal(error.code,"COVERAGE_BLOCK");assert.equal(error.repairStage,"P08");assert.equal(error.findings[0].assetId,"asset-bars");assert.match(error.findings[0].reason,/protected subject/);return true;});
  const flags=JSON.parse(fs.readFileSync(path.join(root,"build","runtime","pipeline",EPISODE,"media-enhancement","runs",`${RUN}.replacement_flags.json`),"utf8"));
  assert.equal(flags.findings[0].assetId,"asset-bars");
  assert.equal(io.state.ffmpeg,0,"the probe was cached and no derivative is rendered for a blocked asset");
});

test("planGeometry: a wide band that would eat the subject is a replacement; tiny crops stay within the budget",()=>{
  const observed={width:1920,height:1080,crop:{detected:false,bars:{top:0,bottom:0,left:0,right:0}},overlays:[{type:"news-ticker",corner:"bottom-band",x:0,y:60,width:160,height:30,region:{x:0,y:60,width:160,height:30}}]};
  const plan=planGeometry({observed});
  assert.equal(plan.findings[0].treatment,"replace");assert.match(plan.findings[0].reason,/protected subject|too much picture/);
  const cheap=planGeometry({observed:{...observed,overlays:[{...observed.overlays[0],y:76,height:14,region:{x:0,y:76,width:160,height:14}}]}});
  assert.equal(cheap.findings[0].treatment,"crop-edge");assert.ok(cheap.fractionRemoved<=0.35);assert.equal(cheap.rect.height%2,0);
});

test("watermark must-avoid helper is idempotent and exported for the P05 judge",()=>{
  const list=withWatermarkMustAvoid(["modern machinery"]);
  assert.deepEqual(list,["modern machinery",WATERMARK_MUST_AVOID]);
  assert.deepEqual(withWatermarkMustAvoid(list),list);
  assert.deepEqual(withWatermarkMustAvoid(undefined),[WATERMARK_MUST_AVOID]);
});

test("eviction removes only transient derivative files for the episode",async()=>{
  const {root}=await sharedRun();
  const dir=path.join(root,"build","runtime","pipeline",EPISODE,"media-enhancement","derivatives");
  assert.ok(fs.readdirSync(dir).length>0);
  const result=evictPMediaDerivatives({root,episodeId:EPISODE});
  assert.ok(result.evicted>0&&result.bytes>0);assert.equal(fs.readdirSync(dir).length,0);
  assert.ok(fs.existsSync(path.join(root,"assets","bars.mp4")),"original media is never touched");
  assert.throws(()=>evictPMediaDerivatives({root,episodeId:"../x"}),error=>error.code==="MISSING_FIELD");
});

test("disabled policy returns the inputs unchanged",async()=>{
  const {root,files}=await sharedRun(),inputs=inputsFor(root,files,SPEC.filter(s=>s.id==="clean"));
  const result=await enhancePSelectedMedia({root,episodeId:EPISODE,runId:RUN,...inputs,framingPolicy,policy:{...policy,enabled:false},ffmpegPath:ffmpeg});
  assert.equal(result.changed,false);assert.equal(result.renderGraph,inputs.renderGraph);assert.equal(result.assetManifest,inputs.assetManifest);
});
