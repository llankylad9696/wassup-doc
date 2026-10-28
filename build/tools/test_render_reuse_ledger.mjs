import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {renderChunkIdentity} from "./lib/render_fingerprint.mjs";
import {renderPChapterSet} from "./p11_render_chapters.mjs";
import {loadDeliveryProfile} from "./lib/delivery_profiles.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const digest="a".repeat(64);
const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
function writeBoundMix(root,chapterDir,chapterId,bytes=Buffer.from("slice")){
  fs.writeFileSync(path.join(chapterDir,"input-audio.mp3"),bytes);
  const outputHash=sha(bytes),receipt={path:`videos/fixture/chapters/${chapterId}/input-audio.mp3`,outputHash,durationMs:1000,sampleRateHz:48000,channels:2};
  const receiptHash=sha(JSON.stringify(receipt)),audio=`<audio id="chapter-mix-${chapterId}" data-mix-sha256="${outputHash}" data-mix-receipt-sha256="${receiptHash}" src="input-audio.mp3"></audio>`;
  const index=path.join(chapterDir,"index.html"),current=fs.existsSync(index)?fs.readFileSync(index,"utf8"):"<html></html>";
  fs.writeFileSync(index,current.replace(/<audio\b[^>]*><\/audio>/gi,"").replace(/<\/html>/i,`${audio}</html>`));
  fs.writeFileSync(path.join(chapterDir,"manifest.json"),JSON.stringify({schemaVersion:"PChapterManifestV1",episodeId:"fixture",chapterId,audioMixHash:outputHash,audioReceipt:receipt})+"\n");
}
function fixture(){
  const root=makeTestTempDir("w456e-render-reuse-");
  fs.mkdirSync(path.join(root,"assets"),{recursive:true});fs.writeFileSync(path.join(root,"assets","TH_Converted.mp3"),"audio");
  const chapterDir=path.join(root,"videos","fixture","chapters","one");fs.mkdirSync(chapterDir,{recursive:true});
  fs.writeFileSync(path.join(chapterDir,"index.html"),'<html><link rel="stylesheet" href="theme.css"><img src="frame.png"></html>');
  fs.writeFileSync(path.join(chapterDir,"theme.css"),'@font-face{src:url("font.woff2")}');
  fs.writeFileSync(path.join(chapterDir,"font.woff2"),"font");fs.writeFileSync(path.join(chapterDir,"frame.png"),"frame");writeBoundMix(root,chapterDir,"one");
  return {root,chapterDir};
}

test("render chunk identity binds full asset closure, graph, profile, renderer, GPU and frame bounds",()=>{
  const {root,chapterDir}=fixture();
  try{
    const base={root,chapterDir,chapterId:"chapter-one",chapterInputHash:digest,graphHash:"b".repeat(64),deliveryProfileHash:"c".repeat(64),rendererHash:"d".repeat(64),gpu:true,frameStart:0,frameEnd:89};
    const identity=renderChunkIdentity(base);
    for(const change of [{graphHash:"e".repeat(64)},{deliveryProfileHash:"f".repeat(64)},{rendererHash:"1".repeat(64)},{frameEnd:90},{chapterInputHash:"2".repeat(64)}])assert.notEqual(renderChunkIdentity({...base,...change}).identitySha256,identity.identitySha256);
    fs.writeFileSync(path.join(chapterDir,"font.woff2"),"changed-font");
    assert.notEqual(renderChunkIdentity(base).identitySha256,identity.identitySha256);
    assert.throws(()=>renderChunkIdentity({...base,gpu:false}),/GPU/);
  }finally{removeTempDirSafe(root);}
});

test("a new run skips GPU rendering only while chapter bytes and config match",async()=>{
  const {root,chapterDir}=fixture();
  try{
    const work=path.join(root,"videos","fixture","_work");
    for(const run of ["run-one","run-two"]){fs.mkdirSync(path.join(work,run),{recursive:true});fs.writeFileSync(path.join(work,run,"visual.bin"),"same visual");}
    const visualHash=crypto.createHash("sha256").update("same visual").digest("hex");
    const input={schemaVersion:"PChapterInputV1",episodeId:"fixture",chapterId:"one",narration:{path:`sha256:${digest}`,sha256:digest},assets:[{path:`sha256:${visualHash}`,sourceHash:visualHash}],audioMixSha256:"c".repeat(64),profileHash:"d".repeat(64)};
    fs.writeFileSync(path.join(chapterDir,"render-inputs.json"),JSON.stringify(input)+"\n");
    fs.writeFileSync(path.join(chapterDir,"timeline.json"),JSON.stringify({durationMs:1000}));
    const base={root,chapterDir,chapterId:"one",chapterDependencyHash:digest,chapterInputHash:digest,graphHash:"e".repeat(64),deliveryProfileHash:"f".repeat(64),rendererHash:"1".repeat(64),gpu:true,frameStart:0,frameEnd:29};
    const select=run=>{fs.writeFileSync(path.join(chapterDir,"index.html"),`<html><img src="../../_work/${run}/visual.bin"></html>`);writeBoundMix(root,chapterDir,"one");fs.writeFileSync(path.join(chapterDir,"p"),run);};
    select("run-one");const first=renderChunkIdentity(base);
    fs.mkdirSync(path.join(root,"build/config"),{recursive:true});
    fs.copyFileSync(new URL("../config/delivery_profiles.json",import.meta.url),path.join(root,"build/config/delivery_profiles.json"));
    const profile=loadDeliveryProfile(root);let renders=0;
    const context={root,episode:"fixture",runId:"run-one",stageRunId:"stage-one",deliveryProfile:profile,renderGraphHash:"e".repeat(64),services:{decodeAudioChild:()=>({status:0,stdout:"",stderr:"mean_volume: -21.1 dB\nmax_volume: -2.0 dB"})}};
    const composition={chapterId:"one",durationMs:1000,presentationStartMs:0,presentationEndMs:1000,inputHash:digest,chapterDependencyHash:digest};
    const render=()=>renderPChapterSet({context,compositions:[composition],issueGrant:()=>({stageRunId:context.stageRunId,parentRunId:context.stageRunId,env:{HYPERFRAMES_HANDOFF_TOKEN:"fixture"}}),consumeGrant:()=>true,renderSessionFactory:async()=>({cliSha256:"1".repeat(64),render:async({outputPath,gpu})=>{assert.equal(gpu,true);renders++;fs.writeFileSync(outputPath,`render-${renders}`);return {};},close:async()=>{}}),probeChild:()=>({status:0,stdout:JSON.stringify({streams:[{codec_type:"video",codec_name:"h264",r_frame_rate:"30/1",width:1920,height:1080},{codec_type:"audio",codec_name:"aac",duration:"1"}],format:{duration:"1"}})})});
    await render();assert.equal(renders,1);
    select("run-two");const second=renderChunkIdentity({...base,chapterInputHash:"2".repeat(64),graphHash:"3".repeat(64)});
    assert.equal(second.identitySha256,first.identitySha256,"run path and global graph identity do not force a GPU render");
    context.runId="run-two";context.renderGraphHash="3".repeat(64);composition.inputHash="2".repeat(64);
    const reused=await render();assert.equal(renders,1);assert.equal(reused[0].reused,true);
    fs.writeFileSync(path.join(work,"run-two","visual.bin"),"changed visual");
    assert.notEqual(renderChunkIdentity(base).identitySha256,first.identitySha256,"changed referenced bytes invalidate the render");
    await render();assert.equal(renders,2);
    fs.writeFileSync(path.join(work,"run-two","visual.bin"),"same visual");
    fs.writeFileSync(path.join(chapterDir,"render-inputs.json"),JSON.stringify({...input,profileHash:"4".repeat(64)})+"\n");
    assert.notEqual(renderChunkIdentity(base).identitySha256,first.identitySha256,"changed chapter configuration invalidates the render");
    await render();assert.equal(renders,3);
  }finally{removeTempDirSafe(root);}
});

test("chapter probes overlap while GPU renders remain serial",async()=>{
  const {root,chapterDir}=fixture();
  try{
    for(const id of ["two","three"]){const target=path.join(root,"videos","fixture","chapters",id);fs.cpSync(chapterDir,target,{recursive:true});writeBoundMix(root,target,id);}
    fs.mkdirSync(path.join(root,"build/config"),{recursive:true});
    fs.copyFileSync(new URL("../config/delivery_profiles.json",import.meta.url),path.join(root,"build/config/delivery_profiles.json"));
    const context={root,episode:"fixture",runId:"run-one",stageRunId:"stage-one",deliveryProfile:loadDeliveryProfile(root),renderGraphHash:"e".repeat(64),services:{decodeAudioChild:()=>({status:0,stdout:"",stderr:"mean_volume: -21.1 dB\nmax_volume: -2.0 dB"})}};
    const compositions=["one","two","three"].map(chapterId=>({chapterId,durationMs:1000,inputHash:digest}));
    let activeGpu=0,maxGpu=0,activeProbes=0,maxProbes=0;
    const render=()=>renderPChapterSet({context,compositions,issueGrant:()=>({stageRunId:context.stageRunId,parentRunId:context.stageRunId,env:{HYPERFRAMES_HANDOFF_TOKEN:"fixture"}}),consumeGrant:()=>true,
      renderSessionFactory:async()=>({cliSha256:"1".repeat(64),render:async({outputPath,gpu})=>{assert.equal(gpu,true);activeGpu++;maxGpu=Math.max(maxGpu,activeGpu);await new Promise(resolve=>setTimeout(resolve,10));fs.writeFileSync(outputPath,"rendered chapter");activeGpu--;return {};},close:async()=>{}}),
      probeChild:async()=>{activeProbes++;maxProbes=Math.max(maxProbes,activeProbes);await new Promise(resolve=>setTimeout(resolve,30));activeProbes--;return {status:0,stdout:JSON.stringify({streams:[{codec_type:"video",codec_name:"h264",r_frame_rate:"30/1",width:1920,height:1080},{codec_type:"audio",codec_name:"aac",duration:"1"}],format:{duration:"1"}})};}});
    await render();assert.equal(maxGpu,1,"only one GPU render may be active");
    maxProbes=0;const replay=await render();
    assert.equal(replay.filter(row=>row.reused).length,3);
    assert(maxProbes>1,"independent chapter probes use the bounded non-GPU pool");
  }finally{removeTempDirSafe(root);}
});
