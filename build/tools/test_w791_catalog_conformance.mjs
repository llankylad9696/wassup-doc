import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {buildHyperFramesCatalogIndex,validateCatalogSlots} from "./lib/hyperframes_catalog.mjs";
import {writeCatalogMountProject,registryFixtureVariableValues} from "./lib/catalog_mount_harness.mjs";
import {deriveCatalogItemFields,evaluateHyperFramesCheck,sha256,webGpuProbeFailure} from "./lib/catalog_item_qualification.mjs";
import {catalogQualify} from "./lib/maintenance_auto_adopt.mjs";
import {qualifyCatalogItems} from "./qualify_catalog_items.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

// UPSTREAM-DOCS: https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes-registry/references/wiring-components.md ; https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes-registry/references/wiring-blocks.md ; https://hyperframes.heygen.com/concepts/variables ; https://hyperframes.heygen.com/packages/cli ; https://hyperframes.heygen.com/packages/engine.

const root=process.cwd(),testTempRoot=path.join(root,"build/runtime/test-temp/w791");
process.env.TQP_TEST_TEMP_ROOT=testTempRoot;
const temp=makeTestTempDir("w791-catalog-conformance-");
const hash=value=>sha256(String(value));
const write=(relative,value)=>{const file=path.join(temp,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:`${JSON.stringify(value,null,2)}\n`);return file;};

try{
  // A component is materialized inside a scene sub-composition with a timed host in the root.
  const componentId="w791-paste-component",componentProject=path.join(temp,"component-project");
  fs.mkdirSync(path.join(componentProject,"compositions","components"),{recursive:true});
  const componentHtml=`<!doctype html><html><head><style>#root{color:#222}</style></head><body><!-- Timeline integration:\n * tl.to("#root",{opacity:1,duration:endTime-startTime});\n --><section id="root" data-composition-id="${componentId}"><h1>Host pasted component</h1></section></body></html>`;
  fs.writeFileSync(path.join(componentProject,"compositions","components",`${componentId}.html`),componentHtml);
  const variables=[{id:"title",type:"string",role:"content",default:"Example title",maxLength:32},{id:"accent",type:"enum",role:"style",default:"violet",options:[{value:"violet"},{value:"amber"}]},{id:"mood",type:"enum",role:"style",default:"calm",options:[{value:"calm"},{value:"bright"}]}];
  const controlValues=registryFixtureVariableValues(variables,{accent:"amber"});
  const mount=writeCatalogMountProject({root,projectRoot:componentProject,item:{id:componentId,type:"component",version:"fixture-v1",itemHash:hash(componentId),durationSec:4,dimensions:{width:1280,height:720},fixtureVariableValues:controlValues,flags:{}},registryItem:{type:"hyperframes:component",duration:4,dimensions:{width:1280,height:720},variables},slots:{},brandTokens:{background:"#fcfcfd",foreground:"#18181b",accent:"amber"},installedFiles:[{path:`compositions/components/${componentId}.html`} ]});
  const host=fs.readFileSync(path.join(componentProject,"index.html"),"utf8"),mountEvidence=JSON.parse(fs.readFileSync(path.join(componentProject,"catalog-mount.json"),"utf8"));
  assert.equal(mount.shape.kind,"pasted-component");
  assert.equal(mount.width,1280);assert.equal(mount.height,720);assert.equal(mount.duration,4);
  assert.equal(mountEvidence.sourceShape.kind,"subcomposition","standalone source probe remains separately recorded");
  assert.equal(mountEvidence.variables.boundValues.accent,"amber");assert.equal(mountEvidence.variables.boundValues.mood,"calm");
  assert.match(host,/data-catalog-type="component"/);
  assert.match(host,/data-composition-src="compositions\/w791-paste-component-[a-f0-9]{12}\.html"/);
  assert.doesNotMatch(host,/Host pasted component|tl\.to\(/,"root chapter contains only the timed scene host");
  const scene=fs.readFileSync(path.join(componentProject,mountEvidence.scenePath),"utf8");
  assert.match(scene,/^<template>[\s\S]*Host pasted component[\s\S]*const tl\s*=\s*window\.__timelines\[sceneId\]\s*\|\|\s*gsap\.timeline\(\{paused:true\}\)[\s\S]*tl\.to\("#root"/);
  assert.doesNotMatch(scene,/Timeline integration:/i);

  // Style controls survive in the contract and bind defaults/brand values without creating content or factual data slots.
  const styleOnly=variables.slice(1);
  const derived=deriveCatalogItemFields({row:{name:"aurora-drift",type:"component",tags:["aurora"]},registryItem:{type:"hyperframes:component",variables:styleOnly},files:[{path:"compositions/components/aurora-drift.html",text:"<html><body><canvas></canvas></body></html>"}]});
  assert.deepEqual(derived.variables,styleOnly);
  assert.equal(derived.slots.some(slot=>slot.source==="declared-variable"||slot.type==="data"),false);
  const index=buildHyperFramesCatalogIndex({registryItems:[{name:"aurora-drift",type:"component",title:"Aurora drift",description:"Decorative aurora lighting",tags:["aurora"],variables:styleOnly}],inventoryRecords:[],adopted:{items:[]},pinnedVersion:"fixture",now:new Date("2026-10-27T00:00:00.000Z")});
  assert.deepEqual(index.items[0].variables,styleOnly);
  assert.equal(index.items[0].slots.some(slot=>slot.type==="text"||slot.type==="data"),false);
  const rejectedData=validateCatalogSlots({factualSafetyNotes:["Decorative treatment only — never use as factual evidence."],slots:[{type:"data",required:true}]},{data:{sourceId:"SRC-1",claimKey:"claim",rows:[{value:1}]}},null);
  assert.equal(rejectedData.valid,false,"the decorative factual-claim rejection stays in force");

  // Full CLI check semantics: adapter-only browser skips, false ok and nonzero exit are never PASS.
  const clean=evaluateHyperFramesCheck({payload:{ok:true,browserSkipped:false,errorCount:0,findings:[]},exitCode:0});
  assert.equal(clean.pass,true);
  const skipped=evaluateHyperFramesCheck({payload:{ok:true,browserSkipped:true,errorCount:0,findings:[]},exitCode:0});
  assert.equal(skipped.pass,false);assert.equal(skipped.failures[0].cause,"chrome-start/timeout");
  const notOk=evaluateHyperFramesCheck({payload:{ok:false,browserSkipped:false,errorCount:0,findings:[]},exitCode:0});
  assert.equal(notOk.pass,false);
  const badExit=evaluateHyperFramesCheck({payload:{ok:true,browserSkipped:false,errorCount:0,findings:[]},exitCode:1});
  assert.equal(badExit.pass,false);

  const gpuFailure=webGpuProbeFailure({available:false,adapter:{available:true,info:{vendor:"fixture"}},device:{created:false,reason:"device-unavailable"},reason:"device-unavailable"});
  assert.equal(gpuFailure.cause,"gpu-device");assert.equal(gpuFailure.origin,"environment");

  // Each max-sized invocation resumes after already completed identity-matched items.
  const qualifyRoot=path.join(temp,"qualification");
  const rows=[];
  for(const id of ["resume-one","resume-two","resume-three"]){
    const itemHash=hash(id),cacheRelative=`build/runtime/catalog-cache/${id}@${itemHash}/fixture.html`,registryRelative=`build/runtime/catalog-cache/${id}@${itemHash}/registry-item.json`;
    write(path.join("qualification",cacheRelative),`<html>${id}</html>`);
    write(path.join("qualification",registryRelative),{name:id,type:"hyperframes:component",files:[]});
    rows.push({id,type:"component",itemHash,registryItemPath:registryRelative,fileHashes:[{cachePath:cacheRelative,sha256:sha256(`<html>${id}</html>`)}]});
  }
  write(path.join("qualification","build/config/hyperframes_catalog_index.json"),{kind:"hyperframes-catalog-index",counts:{registryItems:rows.length},items:rows});
  const implementationHash=hash("w791-qualification-implementation"),calls=new Map();
  const fakeQualify=async({item})=>{calls.set(item.id,(calls.get(item.id)||0)+1);return{status:"PASS",checks:{fixture:{pass:true}},failures:[],reasons:[],itemHash:item.itemHash,implementationHash,renderedAt:"2026-10-27T00:00:00.000Z"};};
  const first=await qualifyCatalogItems({root:qualifyRoot,max:1,qualify:fakeQualify,implementationHashOverride:implementationHash});
  const resumed=await qualifyCatalogItems({root:qualifyRoot,max:1,qualify:fakeQualify,implementationHashOverride:implementationHash});
  assert.equal(first.pass,1);assert.equal(resumed.skipped,1);assert.equal(calls.get("resume-one"),1,"the completed item is never redone after an interrupted bounded run");
  assert.equal(calls.get("resume-two"),1,"the next pending item resumes from its own checkpoint");
  const itemDefect=async({item})=>({status:"FAIL",checks:{fixture:{pass:false}},failures:[{class:"catalog-qualification-failed",cause:"layout",origin:"item",reason:"known layout defect",stderrTail:""}],reasons:["known layout defect"],itemHash:item.itemHash,implementationHash,renderedAt:"2026-10-27T00:00:00.000Z"});
  await qualifyCatalogItems({root:qualifyRoot,only:["resume-three"],qualify:itemDefect,implementationHashOverride:implementationHash});
  let defectRevisited=false;
  await qualifyCatalogItems({root:qualifyRoot,only:["resume-three"],qualify:async()=>{defectRevisited=true;return{status:"PASS"};},implementationHashOverride:implementationHash});
  assert.equal(defectRevisited,false,"a current item-defect FAIL remains a completed record");

  // The auto-adopt driver issues --max 25 per bounded call until all requested identities are current.
  const batchRoot=path.join(temp,"catalog-batches"),batchItems=Array.from({length:51},(_,index)=>({id:`batch-${String(index).padStart(2,"0")}`,type:"component",itemHash:hash(`batch-${index}`)}));
  write(path.join("catalog-batches","build/config/hyperframes_catalog_index.json"),{kind:"hyperframes-catalog-index",items:batchItems});
  const batchHash=hash("batch-implementation"),batchCalls=[];
  const fakeSpawn=(_command,args)=>{
    batchCalls.push(args);
    const selected=String(args[args.indexOf("--only")+1]).split(",");
    assert.equal(args[args.indexOf("--max")+1],"25");
    for(const id of selected){
      const item=batchItems.find(row=>row.id===id);
      write(path.join("catalog-batches",`build/qualification/catalog_items/${id}.json`),{status:"PASS",itemHash:item.itemHash,implementationHash:batchHash,failures:[]});
    }
    return{status:0,stdout:"",stderr:"",signal:null};
  };
  const batchResult=catalogQualify(batchRoot,batchItems.map(item=>item.id),fakeSpawn,{implementationHash:batchHash});
  assert.equal(batchResult.status,"passed");assert.equal(batchResult.batches,3,"fifty-one items complete in three bounded batches");assert.equal(batchCalls.length,3);

  console.log("test_w791_catalog_conformance: PASS (component scene-host route, role-aware controls, strict check JSON, WebGPU device cause, per-item resume, bounded auto-adopt batches)");
}finally{removeTempDirSafe(temp,{allowedRoot:testTempRoot});}
