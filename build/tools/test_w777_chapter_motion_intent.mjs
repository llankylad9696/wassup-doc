import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {auditPChapterComposition} from "./lib/p_chapter_audit.mjs";
import {makeTestTempDir} from "./lib/test_temp.mjs";
import {createNetworkIsolatedHyperFramesCli} from "./lib/hyperframes_render_wrapper.mjs";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";
import {chapterFingerprint} from "./lib/render_fingerprint.mjs";
import {buildPChapterMotionIntent} from "./lib/p_render_adapters.mjs";
import {runPinnedCompositionCheck} from "./p11_render_chapters.mjs";
import {buildP10RenderedReviewIntent} from "./lib/rendered_beat_timing.mjs";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const temp=makeTestTempDir("w777-motion-");
const pinnedBrowser=resolveHyperframesBinaries().browserPath;
const priorEnv={USERPROFILE:process.env.USERPROFILE,HOME:process.env.HOME,HYPERFRAMES_BROWSER_PATH:process.env.HYPERFRAMES_BROWSER_PATH};
const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:`${JSON.stringify(value,null,2)}\n`);};
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];

try{
  fs.mkdirSync(path.join(temp,"build/config"),{recursive:true});
  fs.copyFileSync(path.join(ROOT,"build/config/treatment_registry.json"),path.join(temp,"build/config/treatment_registry.json"));
  fs.symlinkSync(path.join(ROOT,"node_modules"),path.join(temp,"node_modules"),process.platform==="win32"?"junction":"dir");
  const isolatedHome=path.join(temp,"user-home");fs.mkdirSync(isolatedHome,{recursive:true});
  process.env.USERPROFILE=isolatedHome;process.env.HOME=isolatedHome;process.env.HYPERFRAMES_BROWSER_PATH=pinnedBrowser;

  const graph={nodes:[
    {nodeId:"credit-node",kind:"visual",beatId:"credit-beat",assetId:"credit-asset",treatmentId:"still-motion",wordStartMs:0,wordEndMs:4000,treatmentParameters:{}},
    {nodeId:"lower-third-node",kind:"visual",beatId:"lower-beat",assetId:"lower-asset",treatmentId:"stat-callout",wordStartMs:1000,wordEndMs:4000,treatmentParameters:{variant:"lower-third",label:"Expedition leader",entityId:"person-1",startWordId:"w-1",endWordId:"w-2",wordStartMs:1000,wordEndMs:4000}},
    {nodeId:"reveal-first",kind:"visual",beatId:"reveal-beat",assetId:"reveal-first-asset",treatmentId:"still-motion",wordStartMs:500,wordEndMs:2500,treatmentParameters:{}},
    {nodeId:"reveal-second",kind:"visual",beatId:"reveal-beat",assetId:"reveal-second-asset",treatmentId:"still-motion",wordStartMs:1500,wordEndMs:3500,treatmentParameters:{}},
    {nodeId:"static-hold-node",kind:"visual",beatId:"static-beat",assetId:"static-asset",treatmentId:"titlecard-calm",wordStartMs:2000,wordEndMs:4000,treatmentParameters:{title:"A measured pause"}},
    {nodeId:"outside-chapter-node",kind:"visual",beatId:"outside-beat",assetId:"outside-asset",treatmentId:"still-motion",wordStartMs:6000,wordEndMs:7000,treatmentParameters:{}},
  ],edges:[{from:"reveal-first",to:"reveal-second"}]};
  const chapterInput={presentationStartMs:0,presentationEndMs:4000};
  const renderedNodes=[
    {nodeId:"credit-node",html:'<video muted></video><div id="source-credit-credit-node" data-source-credit="true">CREDIT: Archive</div>',isVideo:true,creditSelector:"source-credit-credit-node"},
    {nodeId:"lower-third-node",html:'<div class="tr-stat-callout"><div data-role="content">Expedition leader</div></div>',isVideo:false},
    {nodeId:"reveal-first",html:"<video muted></video>",isVideo:true},
    {nodeId:"reveal-second",html:"<video muted></video>",isVideo:true},
    {nodeId:"static-hold-node",html:"<div>A measured pause</div>",isVideo:false},
  ];
  const motion=buildPChapterMotionIntent({root:temp,renderGraph:graph,chapterInput,renderedNodes});
  assert.equal(motion.duration,4);
  assert.deepEqual(motion.assertions,[
    {kind:"appearsBy",selector:"#source-credit-credit-node",bySec:2},
    {kind:"staysInFrame",selector:"#source-credit-credit-node"},
    {kind:"appearsBy",selector:"#lower-third-node",bySec:2.5},
    {kind:"staysInFrame",selector:"#lower-third-node"},
    {kind:"keepsMoving",withinSelector:"#lower-third-node",maxStaticSec:2},
    {kind:"appearsBy",selector:"#static-hold-node",bySec:3},
    {kind:"staysInFrame",selector:"#static-hold-node"},
    {kind:"before",a:"#reveal-first",b:"#reveal-second"},
  ],"credit, lower-third, ordered reveal, animated treatment and static hold produce only their designed assertions");
  const assertionCounts=Object.fromEntries(["appearsBy","before","staysInFrame","keepsMoving"].map(kind=>[kind,motion.assertions.filter(row=>row.kind===kind).length]));
  assert.deepEqual(assertionCounts,{appearsBy:3,before:1,staysInFrame:3,keepsMoving:1});
  assert.equal(motion.assertions.some(row=>row.kind==="keepsMoving"&&row.withinSelector==="#static-hold-node"),false,"declared static holds have no keepsMoving assertion");
  const beatNode={nodeId:"static-hold-node",kind:"visual",beatId:"static-beat",wordStartMs:2000,wordEndMs:4000,treatmentParameters:{title:"A measured pause"}},beatAlignment={words:[{wordId:"w-000003",text:"measured",startMs:2000,endMs:3000},{wordId:"w-000004",text:"pause",startMs:3000,endMs:4000}]};
  const renderedIntent=buildP10RenderedReviewIntent({node:beatNode,alignment:beatAlignment,rhythmPolicy:{captionSafeArea:{x:0.1,y:0.8,width:0.8,height:0.1}},deliveryProfile:{video:{width:1920,height:1080}},treatment:{}});
  assert.deepEqual([renderedIntent.entranceStartMs,renderedIntent.landMs,renderedIntent.holdEndMs,renderedIntent.exitMs],[2000,3000,4000,4000]);
  assert.equal(renderedIntent.anchorWordId,"w-000003");assert.equal(renderedIntent.protectedRegions[0].kind,"caption");

  const chapterDir=path.join(temp,"videos/EP777/chapters/late-overlay"),fixture=path.join(ROOT,"build/tools/fixtures/w777/late-overlay");
  fs.cpSync(fixture,chapterDir,{recursive:true});
  fs.copyFileSync(path.join(ROOT,"node_modules/gsap/dist/gsap.min.js"),path.join(chapterDir,"gsap.min.js"));
  const indexFile=path.join(chapterDir,"index.html"),motionFile=path.join(chapterDir,"index.motion.json");
  let html=fs.readFileSync(indexFile,"utf8").replaceAll("w777-late-overlay","p11-EP777-late-overlay");
  html=html.replace('<div id="late-overlay" data-node-id="late-overlay">','<div id="late-overlay" data-node-id="late-overlay" data-safe-zone="true">');
  fs.writeFileSync(indexFile,html);
  fs.writeFileSync(path.join(chapterDir,"p"),JSON.stringify({inputHash:sha("p10-child"),audioMixHash:sha("mix"),graphHash:sha("graph")})+"\n");
  write(path.join(chapterDir,"timeline.json"),{schemaVersion:"PChapterTimelineV0",items:[{id:"chapter-mix-late-overlay",kind:"audio",startMs:0,durationMs:4000}]});
  const before=chapterFingerprint(temp,chapterDir);
  const changedMotion=JSON.parse(fs.readFileSync(motionFile,"utf8"));changedMotion.assertions[0].bySec=0.5;write(motionFile,changedMotion);
  const after=chapterFingerprint(temp,chapterDir);
  assert.notEqual(after,before,"the sidecar reference makes its bytes part of the chapter render hash");
  const currentMotion=JSON.parse(fs.readFileSync(motionFile,"utf8")),motionSha=sha(fs.readFileSync(motionFile));
  const chapterId="late-overlay",episode="EP777",context={root:temp,episode,runId:"w777-fixture-run"};
  const chapterInputForAudit={chapterId,presentationStartMs:0,presentationEndMs:4000,overlays:[],assets:[]};
  const composition={schemaVersion:"PChapterManifestV1",inputHash:sha("p10-child"),motion:{path:`videos/${episode}/chapters/${chapterId}/index.motion.json`,sha256:motionSha}};
  const graphForAudit={graphHash:sha("graph"),nodes:[{nodeId:"late-overlay",kind:"visual",wordStartMs:0,wordEndMs:4000,treatmentId:"still-motion"}]};
  const pinned=await runPinnedCompositionCheck(context,chapterInputForAudit);
  const motionCodes=pinned.issues.filter(row=>String(row.code||"").startsWith("motion_")).map(row=>row.code);
  assert(motionCodes.includes("motion_appears_late"),`pinned check must report the intentionally late overlay: ${JSON.stringify({motionCodes,status:pinned.status,errors:pinned.errors,report:pinned.report})}`);
  assert(motionCodes.includes("motion_selector_missing"),`pinned check must report the selector typo: ${JSON.stringify({motionCodes,status:pinned.status,errors:pinned.errors,report:pinned.report})}`);
  const audit=auditPChapterComposition({root:temp,context,renderGraph:graphForAudit,chapterInput:chapterInputForAudit,composition,hyperframesCheck:pinned});
  assert.equal(audit.chapters[0].pass,false,"motion failures gate the chapter audit");
  assert(audit.findings.some(row=>row.startsWith("MOTION_INTENT")&&row.includes("motionCode=motion_appears_late")),"late appearance maps to a typed motion finding");
  assert(audit.findings.some(row=>row.startsWith("P10_EMITTER_MOTION_SELECTOR_MISSING")&&row.includes("motionCode=motion_selector_missing")),"a misspelled selector maps to a P10 emitter finding");
  assert.equal(currentMotion.assertions.length,2);

  const isolated=createNetworkIsolatedHyperFramesCli(temp),cliEnv={...process.env,HTTP_PROXY:"http://127.0.0.1:9",HTTPS_PROXY:"http://127.0.0.1:9",ALL_PROXY:"http://127.0.0.1:9",NO_PROXY:"localhost,127.0.0.1,::1",npm_config_offline:"true",npm_config_ignore_scripts:"true",HYPERFRAMES_BROWSER_PATH:pinnedBrowser};
  const checkMs=atTransitions=>{
    const started=performance.now(),result=spawnSync(process.execPath,[isolated.cli,"check",chapterDir,"--json",...(atTransitions?["--at-transitions"]:[])],{cwd:temp,shell:false,windowsHide:true,encoding:"utf8",timeout:120000,maxBuffer:16*1024*1024,env:cliEnv});
    assert.equal(result.error,undefined,result.error?.message);assert([0,1].includes(result.status),`pinned check exited unexpectedly: ${result.stderr}`);
    assert.doesNotThrow(()=>JSON.parse(result.stdout||""),`pinned check did not return JSON: ${result.stderr}`);
    return performance.now()-started;
  };
  const without=Array.from({length:3},()=>checkMs(false)),withTransitions=Array.from({length:3},()=>checkMs(true));
  const timing={withoutAtTransitionsMs:Number(median(without).toFixed(1)),withAtTransitionsMs:Number(median(withTransitions).toFixed(1))};
  const excludedTreatmentIds=[];
  console.log(JSON.stringify({fixtureAssertions:assertionCounts,totalAssertions:motion.assertions.length,excludedTreatmentIds,timing}));
}finally{
  if(priorEnv.USERPROFILE===undefined)delete process.env.USERPROFILE;else process.env.USERPROFILE=priorEnv.USERPROFILE;
  if(priorEnv.HOME===undefined)delete process.env.HOME;else process.env.HOME=priorEnv.HOME;
  if(priorEnv.HYPERFRAMES_BROWSER_PATH===undefined)delete process.env.HYPERFRAMES_BROWSER_PATH;else process.env.HYPERFRAMES_BROWSER_PATH=priorEnv.HYPERFRAMES_BROWSER_PATH;
}
