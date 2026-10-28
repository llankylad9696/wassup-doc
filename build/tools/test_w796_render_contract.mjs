#!/usr/bin/env node
// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — fixtures exercise media-treatment, doctor, render errors and grading attributes.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertAudioIds} from "./lib/p_render_adapters.mjs";
import {evaluateHyperFramesDoctor,requireHyperFramesPreflight,runHyperFramesDoctor} from "./lib/hyperframes_preflight.mjs";
import {normalizeMediaTreatmentLooks,validateLookAgainstCapabilities,validateMediaTreatmentDryRun} from "./lib/media_treatment_grading.mjs";
import {classifyHyperFramesFailure,hyperFramesFailureRetryDecision,shouldRetryHyperFramesFailure} from "./lib/hyperframes_render_wrapper.mjs";
import {HYPERFRAMES_FAILURE_CAUSES,loadFailurePolicy} from "./lib/failure_policy.mjs";
import {validateDecodedAudioIdentity} from "./p11_render_chapters.mjs";
import {render as renderAtmosphere} from "../treatments/atmosphere.mjs";
import {render as renderCallout} from "../treatments/callout.mjs";
import {render as renderStatCallout} from "../treatments/stat-callout.mjs";
import {render as renderStillMotion} from "../treatments/still-motion.mjs";
import {createCatalogAdoptedRenderer} from "../treatments/catalog_adopted.mjs";

const root=path.resolve(import.meta.dirname,"../.."),fixtures=path.join(root,"build/tools/fixtures/w796"),looks=JSON.parse(fs.readFileSync(path.join(root,"build/config/media_treatment_looks.json"),"utf8")),dry=JSON.parse(fs.readFileSync(path.join(fixtures,"media_treatment_dry_run.json"),"utf8")),doctor=JSON.parse(fs.readFileSync(path.join(fixtures,"doctor.json"),"utf8")),failures=JSON.parse(fs.readFileSync(path.join(fixtures,"cli_failure_fixtures.json"),"utf8"));

assertAudioIds('<audio id="chapter-mix-chapter-one"></audio><audio id="music-node-two"></audio>');
assert.throws(()=>assertAudioIds('<audio src="mix.wav"></audio>'),/stable id/);
assert.throws(()=>assertAudioIds('<audio id="same"></audio><audio id="same"></audio>'),/stable id/);

const capabilityReports={};for(const row of looks.looks)for(const family of row.capabilities){const controls=capabilityReports[family]?.capabilities?.controls||[];for(const group of Object.values(row.grading))for(const key of Object.keys(group))if(!controls.some(control=>control.key===key))controls.push({key});capabilityReports[family]={ok:true,capabilities:{id:family,controls}};}
capabilityReports.essentials.capabilities.effects=[{id:"blur",animatable:true}];capabilityReports.blur.capabilities.animation={property:{path:"effects.blur",name:"--hf-color-grading-blur"},tween:"timeline.to(selector, { \"--hf-color-grading-blur\": end })"};
for(const row of looks.looks)assert.equal(validateLookAgainstCapabilities(row,capabilityReports),true,`${row.id} maps only to advertised grading controls`);
const calloutLook=looks.looks.find(row=>row.id==="callout:media"),normalizedFixture=dry.reports[0].report;
assert.equal(validateMediaTreatmentDryRun(normalizedFixture,"fixture-adjust").attribute,"data-color-grading");
assert.throws(()=>validateMediaTreatmentDryRun({...normalizedFixture,lint:{ok:true,findings:[{code:"fixture-lint"}]}},"dirty-look"),/lint or target check failed/);
let fakeRuns=0;const fakeRunner=(_exe,args)=>{fakeRuns++;return args[1]==="media-treatment"&&args.includes("--grading")?{status:0,stdout:JSON.stringify(normalizedFixture),stderr:""}:{status:2,stdout:"",stderr:"unexpected fake CLI invocation"};};
const cacheRel=`build/runtime/w796-grade-test-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
try{const grades=normalizeMediaTreatmentLooks({root,lookIds:[calloutLook.id],looks,capabilitiesFixture:capabilityReports,run:fakeRunner,cacheDir:cacheRel});assert.match(grades[calloutLook.id],/^data-color-grading="/);assert.equal(fakeRuns,1);normalizeMediaTreatmentLooks({root,lookIds:[calloutLook.id],looks,capabilitiesFixture:capabilityReports,run:()=>{throw new Error("normalized look cache was not reused");},cacheDir:cacheRel});assert.equal(fakeRuns,1,"normalized grading attribute is cached by look and CLI version");}finally{const cache=path.resolve(root,cacheRel),base=path.resolve(root,"build/runtime");if(cache.startsWith(base+path.sep)&&fs.existsSync(cache))fs.rmSync(cache,{recursive:true,force:true});}
const dirtyCache=`build/runtime/w796-dirty-grade-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;try{assert.throws(()=>normalizeMediaTreatmentLooks({root,lookIds:[calloutLook.id],looks,capabilitiesFixture:capabilityReports,run:(_exe,args)=>args.includes("--grading")?{status:0,stdout:JSON.stringify({...normalizedFixture,lint:{ok:true,findings:[{code:"dirty"}]}}),stderr:""}:{status:2,stdout:"",stderr:"unexpected fake CLI invocation"},cacheDir:dirtyCache}),/lint or target check failed/);}finally{const cache=path.resolve(root,dirtyCache);if(cache.startsWith(path.resolve(root,"build/runtime")+path.sep)&&fs.existsSync(cache))fs.rmSync(cache,{recursive:true,force:true});}

const doctorCache=`build/runtime/w796-doctor-test-${process.pid}-${crypto.randomBytes(4).toString("hex")}.json`;let doctorRuns=0;try{const run=()=>{doctorRuns++;return{status:0,stdout:JSON.stringify(doctor),stderr:""};},doctorPass=runHyperFramesDoctor({root,run,cachePath:doctorCache});assert.equal(doctorPass.ok,true,"optional doctor failures do not fail required render prerequisites");assert(doctorPass.optional.some(row=>row.name==="whisper-cpp"&&row.ok===false));assert.equal(runHyperFramesDoctor({root,run,cachePath:doctorCache}).reused,true);assert.equal(doctorRuns,1,"passing doctor result is reused for the run");requireHyperFramesPreflight(doctorPass);}finally{const file=path.resolve(root,doctorCache);if(file.startsWith(path.resolve(root,"build/runtime")+path.sep)&&fs.existsSync(file))fs.rmSync(file,{force:true});}
const doctorRequiredFailure=structuredClone(doctor);doctorRequiredFailure.checks.find(row=>row.name==="Chrome").ok=false;const blocked=evaluateHyperFramesDoctor(doctorRequiredFailure);assert.equal(blocked.ok,false);assert(blocked.required.some(row=>row.id==="browser"&&!row.ok));assert.throws(()=>requireHyperFramesPreflight(blocked),error=>error.code==="CAPABILITY_BLOCK"&&error.action==="BLOCK_RUN"&&error.reason.cause==="check");

for(const row of failures.fixtures)assert.equal(classifyHyperFramesFailure(row.payload,{root}).cause,row.cause,`${row.cause} maps from the captured CLI payload`);
assert.equal(shouldRetryHyperFramesFailure({cause:"readiness-timeout",attempt:1,failureIdentity:"a",priorFailureIdentity:null}),true);
assert.equal(shouldRetryHyperFramesFailure({cause:"readiness-timeout",attempt:1,failureIdentity:"a",priorFailureIdentity:"a"}),false,"the identical failure is not retried");
assert.equal(shouldRetryHyperFramesFailure({cause:"browser-start",attempt:2,failureIdentity:"b",priorFailureIdentity:null}),false,"only one fresh-browser retry is eligible");
const hfPolicy=loadFailurePolicy(root).hyperframes.causes;
assert.deepEqual(Object.keys(hfPolicy).sort(),[...HYPERFRAMES_FAILURE_CAUSES].sort());
assert.deepEqual(hyperFramesFailureRetryDecision({root,cause:"browser-start",attempt:1,failureIdentity:"fresh",priorFailureIdentity:null}),{retry:true,requiresFreshBrowser:true,policy:hfPolicy["browser-start"]});
for(const cause of HYPERFRAMES_FAILURE_CAUSES.filter(value=>!['readiness-timeout','browser-start'].includes(value)))assert.equal(shouldRetryHyperFramesFailure({cause,attempt:1,failureIdentity:"unique",priorFailureIdentity:null}),false,`${cause} follows the configured zero-retry policy`);

const audioProbe={format:{duration:"3.000"},streams:[{codec_type:"audio",duration:"3.000"}]},audioReceipt={durationMs:3000,loudness:{integratedLufs:-14}},audioId={chapterId:"fixture",audioElementId:"chapter-mix-fixture",mixSha256:"a".repeat(64),mixReceiptHash:"b".repeat(64)};
assert.equal(validateDecodedAudioIdentity({probe:audioProbe,decodeResult:{status:0,stderr:"mean_volume: -21.1 dB\nmax_volume: -2.0 dB"},receipt:audioReceipt,fps:30,...audioId}).streamCount,1);
assert.throws(()=>validateDecodedAudioIdentity({probe:{streams:[]},decodeResult:{status:0},receipt:audioReceipt,fps:30,...audioId}),/no decoded audio stream/);
assert.throws(()=>validateDecodedAudioIdentity({probe:{streams:[{codec_type:"audio",duration:"2.9"}]},decodeResult:{status:0},receipt:audioReceipt,fps:30,...audioId}),/more than one frame/);
assert.throws(()=>validateDecodedAudioIdentity({probe:audioProbe,decodeResult:{status:0,stderr:"mean_volume: -inf dB\nmax_volume: -inf dB"},receipt:audioReceipt,fps:30,...audioId}),/is silent/);

const gradeAttrs={"callout:media":'data-color-grading="{&quot;adjust&quot;:{&quot;saturation&quot;:-0.1}}"',"stat-callout:media":'data-color-grading="{&quot;adjust&quot;:{&quot;saturation&quot;:-0.18}}"',"still-motion:foreground":'data-color-grading="{&quot;adjust&quot;:{&quot;saturation&quot;:0.04}}"',"catalog:grade-split-before":'data-color-grading="{&quot;adjust&quot;:{&quot;saturation&quot;:-0.28}}"',"catalog:grade-split-after":'data-color-grading="{&quot;adjust&quot;:{&quot;saturation&quot;:0.08}}"',"catalog:rack-focus:blur":'data-color-grading="{&quot;effects&quot;:{&quot;blur&quot;:0.45}}"'};
const look={palette:{ink:"#101827",paper:"#fff",signal:"#FFC53D",muted:"#64748B"},typography:{display:"Arial",body:"Arial"},canvas:{width:1920,height:1080,fps:30}},canvas=look.canvas,beat={id:"w796-fixture",durationSec:4},media={file:"fixture.png",sha256:"c".repeat(64),width:640,height:360};
const rendered=[];
rendered.push(renderAtmosphere({params:{seed:"w796",effects:{grain:.2,lightLeak:.1}},look,beat,canvas}));
rendered.push(renderCallout({params:{variant:"highlight",target:{x:.3,y:.25,w:.2,h:.2},label:"Fixture"},look,media,beat,canvas,context:{mediaTreatmentGrades:gradeAttrs}}));
rendered.push(renderStatCallout({params:{variant:"verdict",label:"SAFE",tone:"safe"},look,media,beat,canvas,context:{mediaTreatmentGrades:gradeAttrs}}));
rendered.push(renderStillMotion({params:{variant:"parallax",focus:{x:.4,y:.3,w:.1,h:.2},foregroundFile:"fixture-foreground.png",maskConfidence:.9,intensity:.7,imageWidth:640,imageHeight:360},look,media,beat,canvas,context:{mediaTreatmentGrades:gradeAttrs}}));
const fixtureHash="d".repeat(64),states=["Before","After"].map((label,index)=>({file:"same.png",sha256:fixtureHash,label,sourceId:`SYNTH-${index}`,citation:"synthetic test",colorSpace:"srgb",rightsReceipt:fixtureHash}));
rendered.push(createCatalogAdoptedRenderer({id:"grade-split-reveal"}).render({params:{source:{sourceId:"SYNTH-grade",citation:"synthetic",sha256:fixtureHash,dateSourceId:"SYNTH-grade"},label:"Fixture",states,sameSourceId:"SYNTH-grade",colorSpace:"srgb"},look,beat,canvas,context:{mediaTreatmentGrades:gradeAttrs}}));
const rackFocus=createCatalogAdoptedRenderer({id:"rack-focus"}),focusParams={source:{sourceId:"SYNTH-focus",citation:"synthetic",sha256:fixtureHash},focusPlanes:[{label:"Foreground"},{label:"Background"}],foregroundFile:"fixture-foreground.png"};
const focusDefault=rackFocus.render({params:{...focusParams,cameraFovDegrees:32},look,media,beat,canvas,context:{mediaTreatmentGrades:gradeAttrs}}),focusChanged=rackFocus.render({params:{...focusParams,cameraFovDegrees:20},look,media,beat,canvas,context:{mediaTreatmentGrades:gradeAttrs}});
assert.notEqual(focusDefault.timeline,focusChanged.timeline,"rack focus preserves the source camera-amplitude relation through the documented blur variable");assert.match(focusDefault.timeline,/--hf-color-grading-blur/);rendered.push(focusDefault,focusChanged);
const mediaFilter=/\bfilter\s*:/i;
for(const [index,fragment] of rendered.entries()){
  assert.equal(typeof fragment.html,"string");assert.equal(typeof fragment.css,"string");
  for(const [,tag,attrs] of fragment.html.matchAll(/<(img|video)\b([^>]*)>/gi))if(mediaFilter.test(attrs.match(/\bstyle\s*=\s*(["'])(.*?)\1/i)?.[2]||""))assert.fail(`treatment fixture ${index} left a CSS filter on media inline (${tag})`);
  for(const [,selector,body] of fragment.css.matchAll(/([^{}]+)\{([^{}]*)\}/g))if(/\b(?:img|video)\b/i.test(selector)&&mediaFilter.test(body))assert.fail(`treatment fixture ${index} left CSS filter on media selector ${selector}`);
}
assert(rendered[0].css.includes("filter:contrast"),"non-media atmosphere overlay filters remain allowed");
assert(rendered[1].css.includes("rect{filter:blur(3px)"),"non-media callout shape blur remains allowed");
assert.equal(rendered[1].html.includes("data-color-grading="),true);
assert.equal(rendered[2].html.includes("data-color-grading="),true);
assert.equal(rendered[3].html.includes("data-color-grading="),true);
assert.equal([...rendered[4].html.matchAll(/data-color-grading=/g)].length,2);

console.log("test_w796_render_contract: PASS (audio IDs/identity, grading capabilities and lint, media filters, typed failures, retry bound, doctor preflight)");
