import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {computeRegistryHash} from "./lib/capability_registry.mjs";
import {loadDeliveryProfile} from "./lib/delivery_profiles.mjs";
import {validateFinalMediaDiagnostics} from "./lib/final_media_audit.mjs";
import {classifyStaticFreezeRun,evaluateRenderOracle,measureRenderOracle,parseDetectorRunSpans,resolveStaticSpanEvidence,staticHoldDeclarations,STATIC_HOLD_CODE} from "./lib/render_oracle.mjs";

const require=createRequire(import.meta.url);
const profile={video:{frameRate:30},quality:{maximumBlackRunSeconds:0.05,freezeDetectionThresholdDb:-50,freezeDetectionMinimumSeconds:1,maximumFreezeRunSeconds:1}};
const m=freezeRunSpans=>({schemaVersion:"RenderOracleMeasurementV1",file:"fixture.mp4",durationSeconds:6,blackRunsSeconds:[],freezeRunsSeconds:freezeRunSpans.map(row=>row.durationSeconds),freezeRunSpans,silenceRunsSeconds:[],integratedLufs:-14,truePeakDbtp:-2,clipping:false});
const ev=visibleNodes=>({status:"resolved",registrySha256:"a".repeat(64),toleranceSeconds:2/30,visibleNodes});
const evaluate=(measurement,resolver)=>evaluateRenderOracle({measurement,profile,scope:"chapter",staticSpanResolver:resolver});
const hasFreeze=report=>report.findings.some(row=>row.code==="RENDER_ORACLE_FREEZE");

test("freeze spans include start and terminal-open runs",{timeout:120000},()=>{
  assert.deepEqual(parseDetectorRunSpans("lavfi.freezedetect.freeze_start: 1 lavfi.freezedetect.freeze_duration: 2 lavfi.freezedetect.freeze_start: 4","freeze",6),[{startSeconds:1,durationSeconds:2},{startSeconds:4,durationSeconds:2}]);
  assert.throws(()=>parseDetectorRunSpans("","unknown"),/unsupported detector kind/);
});

test("static declarations are validated",{timeout:120000},()=>{
  const declared=staticHoldDeclarations({treatments:[{id:"a",staticHold:{reason:"title card holds by design",maxHoldSeconds:4}},{id:"b"}]});
  assert.deepEqual([...declared],[ ["a",{reason:"title card holds by design",maxHoldSeconds:4}] ]);
  for(const staticHold of [{reason:"short"},{reason:"title card holds by design"},{reason:"title card holds by design",maxHoldSeconds:0},{reason:"title card holds by design",maxHoldSeconds:11},{reason:"long enough reason",x:1},"text"])assert.throws(()=>staticHoldDeclarations({treatments:[{id:"bad",staticHold}]}),error=>error.code==="SCHEMA_MISMATCH");
});

test("staticHold does not change the qualification registry hash",{timeout:120000},()=>{
  const original=JSON.parse(fs.readFileSync(new URL("../config/treatment_registry.json",import.meta.url),"utf8")),changed=structuredClone(original);
  changed.treatments[0].staticHold={reason:"title card holds by design",maxHoldSeconds:4};
  assert.equal(computeRegistryHash(changed),computeRegistryHash(original));
});

test("exempt only when every visible node is declared static and covers the run",{timeout:120000},()=>{
  const run={startSeconds:2,durationSeconds:3},staticNode={nodeId:"n1",treatmentId:"t",startSeconds:1,endSeconds:6,static:true,reason:"holds",maxHoldSeconds:10};
  let report=evaluate(m([run]),()=>ev([staticNode]));
  assert.equal(report.ok,true);assert.equal(hasFreeze(report),false);assert.equal(report.exemptions.length,1);assert.equal(report.exemptions[0].code,STATIC_HOLD_CODE);assert.deepEqual(report.exemptions[0].nodeIds,["n1"]);assert.equal(report.staticSpans.status,"resolved");
  report=evaluate(m([run]),()=>ev([staticNode,{nodeId:"moving",treatmentId:"move",startSeconds:3,endSeconds:4,static:false,reason:null,maxHoldSeconds:null}]));
  assert.equal(hasFreeze(report),true);assert.deepEqual(report.exemptions,[]);
  report=evaluate(m([run]),()=>ev([{nodeId:"a",treatmentId:"t",startSeconds:1,endSeconds:3,static:true,reason:"holds",maxHoldSeconds:10},{nodeId:"b",treatmentId:"t",startSeconds:3.5,endSeconds:6,static:true,reason:"holds",maxHoldSeconds:10}]));
  assert.equal(hasFreeze(report),true);
  report=evaluate(m([run]),()=>ev([{nodeId:"a",treatmentId:"t",startSeconds:1,endSeconds:3,static:true,reason:"holds",maxHoldSeconds:10},{nodeId:"b",treatmentId:"t",startSeconds:3,endSeconds:6,static:true,reason:"holds",maxHoldSeconds:10}]));
  assert.equal(hasFreeze(report),false);
  report=evaluate(m([run]),()=>{throw new Error("boom");});assert.equal(hasFreeze(report),true);assert.deepEqual(report.staticSpans,{status:"unavailable",reason:"boom",registrySha256:null});
  report=evaluate(m([run]));assert.equal(hasFreeze(report),true);assert.equal(report.staticSpans.reason,"no static span resolver was supplied");
  const noStarts=m([run]);delete noStarts.freezeRunSpans;report=evaluate(noStarts,()=>ev([staticNode]));assert.equal(hasFreeze(report),true);assert.equal(report.staticSpans.reason,"freeze run start times are missing from the measurement");
  let calls=0;report=evaluate(m([{startSeconds:2,durationSeconds:0.5}]),()=>{calls++;return ev([staticNode]);});assert.equal(hasFreeze(report),false);assert.equal(report.staticSpans.status,"not-needed");assert.equal(calls,0);
  assert.equal(classifyStaticFreezeRun({run,evidence:ev([staticNode])}).code,STATIC_HOLD_CODE);
});

test("static hold caps fail an exempt freeze that holds longer than declared",{timeout:120000},()=>{
  const run={startSeconds:2,durationSeconds:3},reportFor=maxHoldSeconds=>evaluate(m([run]),()=>ev([{nodeId:"still",treatmentId:"title",startSeconds:1,endSeconds:6,static:true,reason:"holds",maxHoldSeconds}]));
  let report=reportFor(2);assert.equal(hasFreeze(report),true);assert.deepEqual(report.exemptions,[]);assert.match(report.findings[0].message,/above its declared maximum 2 s/);
  report=reportFor(4);assert.equal(hasFreeze(report),false);
  report=reportFor(null);assert.equal(hasFreeze(report),true);assert.match(report.findings[0].message,/\(undeclared\)/);
  report=evaluate(m([run]),()=>ev([{nodeId:"a",treatmentId:"one",startSeconds:1,endSeconds:3.5,static:true,reason:"holds",maxHoldSeconds:1},{nodeId:"b",treatmentId:"two",startSeconds:3.5,endSeconds:6,static:true,reason:"holds",maxHoldSeconds:10}]));assert.equal(hasFreeze(report),true);
  const registry=JSON.parse(fs.readFileSync(new URL("../config/treatment_registry.json",import.meta.url),"utf8")),declared=staticHoldDeclarations(registry);assert.equal(declared.get("titlecard-calm").maxHoldSeconds,4);assert.equal(declared.get("freeze-frame-dressing").maxHoldSeconds,3);
});

test("resolver binds the P00-frozen registry and maps chapter offsets",{timeout:120000},()=>{
  const registry={treatments:[{id:"still",staticHold:{reason:"title card holds by design",maxHoldSeconds:4}},{id:"move"}]};Object.defineProperty(registry,"sha256",{value:"b".repeat(64)});
  const loadRegistry=()=>registry,renderGraph={nodes:[{nodeId:"x",kind:"visual",treatmentId:"still",wordStartMs:500,wordEndMs:2500},{nodeId:"y",kind:"music",treatmentId:"bed",wordStartMs:0,wordEndMs:4000},{nodeId:"z",kind:"visual",treatmentId:"move",wordStartMs:2500,wordEndMs:4000}]};
  const chapterInputs=[{chapterId:"c1",presentationStartMs:0,presentationEndMs:2000},{chapterId:"c2",presentationStartMs:2000,presentationEndMs:4000}],runConfig={inputHashes:{"build/config/treatment_registry.json":`sha256:${"b".repeat(64)}`}};
  const evidence=resolveStaticSpanEvidence({root:process.cwd(),runConfig,renderGraph,chapterInputs,chapterDurationsMs:[2040,2000],frameRate:30,loadRegistry});
  assert.deepEqual(evidence.visibleNodes,[{nodeId:"x",treatmentId:"still",startSeconds:0.5,endSeconds:2,static:true,reason:"title card holds by design",maxHoldSeconds:4},{nodeId:"x",treatmentId:"still",startSeconds:2.04,endSeconds:2.54,static:true,reason:"title card holds by design",maxHoldSeconds:4},{nodeId:"z",treatmentId:"move",startSeconds:2.54,endSeconds:4.04,static:false,reason:null,maxHoldSeconds:null}]);
  assert.equal(evidence.toleranceSeconds,2/30);
  assert.throws(()=>resolveStaticSpanEvidence({root:process.cwd(),runConfig:{inputHashes:{"build/config/treatment_registry.json":"sha256:"+"c".repeat(64)}},renderGraph,chapterInputs,frameRate:30,loadRegistry}),/differs from the P00-frozen registry/);
  assert.throws(()=>resolveStaticSpanEvidence({root:process.cwd(),runConfig:{inputHashes:{}},renderGraph,chapterInputs,frameRate:30,loadRegistry}),/not frozen/);
  assert.throws(()=>resolveStaticSpanEvidence({root:process.cwd(),runConfig,renderGraph,chapterInputs,chapterDurationsMs:[2040],frameRate:30,loadRegistry}),/do not match/);
});

test("final-media audit re-applies only bound exemptions",{timeout:120000},()=>{
  const args={profile:loadDeliveryProfile(process.cwd()).profile,probe:{streams:[],format:{}},freezeRuns:[3],freezeRunSpans:[{startSeconds:2,durationSeconds:3}],staticFreezeSpans:[{startSeconds:2,durationSeconds:3}],audioMetrics:{clipping:false,truePeakDbtp:-2}};
  let result=validateFinalMediaDiagnostics(args);assert(!result.errors.some(row=>row.startsWith("freeze run is too long")));assert.deepEqual(result.freezeRunsSeconds,[]);assert.deepEqual(result.exemptFreezeRuns,[{startSeconds:2,durationSeconds:3}]);
  result=validateFinalMediaDiagnostics({...args,staticFreezeSpans:[]});assert(result.errors.includes("freeze run is too long (3.000s)"));
  result=validateFinalMediaDiagnostics({...args,freezeRunSpans:null});assert.deepEqual(result.exemptFreezeRuns,[]);assert(result.errors.includes("freeze run is too long (3.000s)"));
});

test("real ffmpeg static clip is exempt only when declared",{timeout:120000},t=>{
  const ffmpeg=require("ffmpeg-static");if(!ffmpeg||!fs.existsSync(ffmpeg))return;
  const root=makeTestTempDir("w451a-static-oracle-"),clip=path.join(root,"static.mp4");
  try{
    const rendered=require("node:child_process").spawnSync(ffmpeg,["-hide_banner","-y","-f","lavfi","-i","color=c=gray:s=320x180:r=30:d=4","-f","lavfi","-i","sine=frequency=440:duration=4","-shortest","-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac",clip],{encoding:"utf8",shell:false,windowsHide:true,timeout:90000});
    if(rendered.error?.code==="EPERM"){t.skip("ffmpeg child process is blocked by the runner");return;}
    assert.equal(rendered.status,0,rendered.stderr);
    const measurement=measureRenderOracle({file:clip,profile,durationSeconds:4,ffmpegPath:ffmpeg,measureAudio:()=>({integratedLufs:-14,truePeakDbtp:-2,clipping:false})});
    assert.equal(measurement.freezeRunSpans.length,1);assert(measurement.freezeRunSpans[0].startSeconds<=0.1);
    const staticEvidence=ev([{nodeId:"still",treatmentId:"still",startSeconds:0,endSeconds:4,static:true,reason:"holds",maxHoldSeconds:10}]);
    assert.equal(hasFreeze(evaluate(measurement,()=>staticEvidence)),false);
    const movingEvidence=ev([{nodeId:"moving",treatmentId:"move",startSeconds:0,endSeconds:4,static:false,reason:null,maxHoldSeconds:null}]);
    assert.equal(hasFreeze(evaluate(measurement,()=>movingEvidence)),true);
  }finally{removeTempDirSafe(root);}
});

test("wiring",{timeout:120000},()=>{
  const p11=fs.readFileSync(new URL("./p11_render_chapters.mjs",import.meta.url),"utf8"),p12=fs.readFileSync(new URL("./lib/p_delivery_adapters.mjs",import.meta.url),"utf8"),audit=fs.readFileSync(new URL("./audit_final_media.mjs",import.meta.url),"utf8"),capability=fs.readFileSync(new URL("./lib/capability_registry.mjs",import.meta.url),"utf8");
  assert(p11.includes("staticSpanResolver:()=>resolveStaticSpanEvidence("));assert(p11.includes("spawnSync,oracle});"));
  assert(p12.includes("subjectSha256: finalHash"));assert(p12.includes("renderOracle: {path: oracleRelative"));
  assert(audit.includes("oracle.subjectSha256 !== finalSha256"));assert(capability.includes("delete treatment.staticHold;"));
});
