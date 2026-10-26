import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {catalogImplementationHash,classifyCatalogFixtureText,deriveCatalogItemFields,prepareCatalogFixtureSources,sha256} from "./lib/catalog_item_qualification.mjs";
import {qualifyCatalogItems,sweepStaleRenderRoots} from "./qualify_catalog_items.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {catalogTreatmentRows} from "./lib/catalog_treatments.mjs";
import {catalogQualificationIsCurrent, catalogQualifierImplementationFiles, catalogQualifierImplementationHash, catalogQualifierPackageLockEntries} from "./lib/catalog_qualification_identity.mjs";

const projectRoot=process.cwd();
const tempRootSetting=path.join(projectRoot,"build/runtime/test-temp");
process.env.TQP_TEST_TEMP_ROOT=tempRootSetting;
const temp=makeTestTempDir("w751a-catalog-qual-");
const write=(file,value)=>{const full=path.join(temp,file);fs.mkdirSync(path.dirname(full),{recursive:true});fs.writeFileSync(full,typeof value==="string"?value:JSON.stringify(value,null,2));return full;};

try{
  const identityRoot=path.join(temp,"identity-project");
  for(const relative of [
    "build/tools/build_catalog_index.mjs","build/tools/qualify_catalog_items.mjs","build/tools/lib/catalog_item_qualification.mjs",
    "build/tools/lib/catalog_mount_harness.mjs","build/tools/lib/catalog_visual_review.mjs","build/tools/lib/hyperframes_catalog.mjs",
    "build/tools/lib/generic_catalog_emission.mjs","build/tools/lib/hyperframes_render_wrapper.mjs","build/tools/lib/hyperframes_binaries.mjs",
    "build/tools/lib/catalog_qualification_identity.mjs",
  ]){
    const destination=path.join(identityRoot,relative);
    fs.mkdirSync(path.dirname(destination),{recursive:true});
    fs.copyFileSync(path.join(projectRoot,relative),destination);
  }
  const identityLock={lockfileVersion:3,packages:{
    "node_modules/hyperframes":{version:"0.8.200",integrity:"sha512-hyperframes"},
    "node_modules/hyperframes/node_modules/hf-helper":{version:"1.0.0",integrity:"sha512-hf-helper"},
    "node_modules/@hyperframes/core":{version:"1.2.0",integrity:"sha512-hf-core"},
    "node_modules/@hyperframes/core/node_modules/hf-helper":{version:"1.0.1",integrity:"sha512-hf-nested"},
    "node_modules/gsap":{version:"3.15.0",integrity:"sha512-gsap"},
    "node_modules/gsap/node_modules/gsap-helper":{version:"1.0.0",integrity:"sha512-gsap-helper"},
    "node_modules/sharp":{version:"0.35.4",integrity:"sha512-sharp"},
    "node_modules/ffmpeg-static":{version:"5.3.0",integrity:"sha512-ffmpeg"},
    "node_modules/unrelated":{version:"1.0.0",integrity:"sha512-unrelated"},
  }};
  const identityLockPath=path.join(identityRoot,"package-lock.json");
  fs.mkdirSync(identityRoot,{recursive:true});
  fs.writeFileSync(identityLockPath,JSON.stringify(identityLock));
  const executedEntries=catalogQualifierPackageLockEntries(identityRoot);
  const executedKeys=executedEntries.map(row=>row.key);
  assert.deepEqual(executedKeys,[...executedKeys].sort());
  assert(executedKeys.includes("node_modules/hyperframes/node_modules/hf-helper"));
  assert(executedKeys.includes("node_modules/@hyperframes/core/node_modules/hf-helper"));
  assert(executedKeys.includes("node_modules/gsap/node_modules/gsap-helper"));
  assert(!executedKeys.includes("node_modules/unrelated"));
  const identityItem={itemHash:"catalog-item-hash"};
  const identityRecord={status:"PASS",itemHash:identityItem.itemHash,implementationHash:catalogQualifierImplementationHash(identityRoot)};
  assert(catalogQualificationIsCurrent(identityRecord,identityItem,identityRecord.implementationHash));
  for(const packageName of ["hyperframes","gsap"]){
    const changed=JSON.parse(fs.readFileSync(identityLockPath,"utf8"));
    changed.packages[`node_modules/${packageName}`].version=packageName==="hyperframes"?"0.8.201":"3.15.1";
    fs.writeFileSync(identityLockPath,JSON.stringify(changed));
    const changedHash=catalogQualifierImplementationHash(identityRoot);
    assert.notEqual(changedHash,identityRecord.implementationHash,`${packageName} lock changes qualification identity`);
    assert(!catalogQualificationIsCurrent(identityRecord,identityItem,changedHash),`a PASS under old ${packageName} must no longer be current`);
  }
  fs.rmSync(identityLockPath);
  assert.throws(()=>catalogQualifierPackageLockEntries(identityRoot),/package-lock\.json/);
  assert.throws(()=>catalogQualifierImplementationHash(identityRoot),/package-lock\.json/);
  fs.writeFileSync(identityLockPath,JSON.stringify({lockfileVersion:3,packages:{"node_modules/gsap":identityLock.packages["node_modules/gsap"]}}));
  assert.throws(()=>catalogQualifierPackageLockEntries(identityRoot),/no node_modules\/hyperframes entry/);
  assert.equal(catalogQualifierImplementationFiles(identityRoot).length,10);

  const itemRoot="source";
  const html='<html><head><title>Fixture</title></head><body><h1>Registry placeholder</h1><p>Count 123</p><img src="https://example.test/a.jpg"><script>const rows = [{label:"Label",value:123}];</script></body></html>';
  const htmlPath=write(`${itemRoot}/compositions/fixture-item.html`,html);
  const registryItem={name:"fixture-item",type:"hyperframes:block",variables:[{id:"headline",type:"string",role:"content",default:"Placeholder"}],files:[{path:"fixture-item.html",target:"compositions/fixture-item.html",type:"hyperframes:composition"}]};
  write(`${itemRoot}/registry-item.json`,registryItem);
  const derived=deriveCatalogItemFields({row:{name:"fixture-item",type:"block",tags:["chart"],duration:4},registryItem,files:[{path:`${itemRoot}/compositions/fixture-item.html`,text:html,sha256:sha256(html)}]});
  const fixture=prepareCatalogFixtureSources({root:temp,item:{id:"fixture-item",type:"block",durationSec:4,slots:derived.slots,factualSafetyNotes:[]},registryItem,installedFiles:[{path:`${itemRoot}/compositions/fixture-item.html`},{path:`${itemRoot}/registry-item.json`}],sourceDirectory:path.join(temp,"build/runtime/catalog-fixtures/sources/fixture-item")});
  const fixtureHtml=fs.readFileSync(fixture.htmlFile,"utf8");
  assert(!fixtureHtml.includes("data-hf-slot=\"text:text-001\"")&&fixtureHtml.includes("Registry placeholder"),"baked placeholder text renders as shipped, never wrapped or replaced (W771, official registry contract)");
  assert.equal(typeof fixture.fixtureVariableValues.headline,"string","declared content variables are bound through data-variable-values (W771), not a slot span");
  assert(!fixtureHtml.includes("catalog-fixture-runtime"),"runtime text is never rewritten to hide unbound placeholders");
  // W771b (official registry contract: an item keeps its own data; only declared variables/slots are inputs): shipped inline
  // script arrays and constants render as shipped, never rewritten into invented data slots.
  assert(fixtureHtml.includes('const rows = [{label:"Label",value:123}]'),"shipped inline script data renders as shipped (W771b)");
  assert.equal(fixture.dataBinding.failures.length,0,"no data-binding failures");
  assert.equal(fixture.dataBinding.valuesReplaced||0,0,"no shipped literal is replaced without a declared data slot");
  assert(!fixture.slots.text,"no synthetic text slots for baked copy (W771): baked text renders as shipped");
  assert(fixture.slots.image["image-001"]);
  assert(!fixture.slots.data?.rows,"no invented data slot from a shipped inline array (W771b)");
  const textAudit=classifyCatalogFixtureText(["FIXTURE-title","FIXTURE-unbound","decorative stamp"],["FIXTURE-title"],["decorative stamp"]);
  assert.deepEqual(textAudit.leftovers,["FIXTURE-unbound"],"only exact bound slots and declared decorative constants pass visible-text audit");

  const impl=crypto.createHash("sha256").update("implementation-test-hash").digest("hex");
  const entries=[];
  for(const id of ["fixture-one","fixture-two"]){
    const hash=crypto.createHash("sha256").update(id).digest("hex");
    const relative=`build/runtime/catalog-cache/${id}@${hash}/fixture.html`;
    const bytes=`<html>${id}</html>`;
    write(relative,bytes);
    const metadata=`build/runtime/catalog-cache/${id}@${hash}/registry-item.json`;
    write(metadata,{name:id,type:"hyperframes:block",files:[]});
    entries.push({id,name:id,type:"block",itemHash:hash,registryItemPath:metadata,fileHashes:[{path:"fixture.html",cachePath:relative,sha256:sha256(bytes)}]});
  }
  write("build/config/hyperframes_catalog_index.json",{kind:"hyperframes-catalog-index",counts:{registryItems:2},items:entries});
  const fakeQualify=async({item,implementationHash})=>({status:"PASS",checks:{fixture:{pass:true}},reasons:[],itemHash:item.itemHash,implementationHash,renderedAt:"2026-10-25T00:00:00.000Z",contactSheet:null});
  const first=await qualifyCatalogItems({root:temp,max:2,qualify:fakeQualify,implementationHashOverride:impl});
  assert.equal(first.pass,2);assert.equal(first.fail,0);assert.equal(first.skipped,0);
  const second=await qualifyCatalogItems({root:temp,max:2,qualify:fakeQualify,implementationHashOverride:impl});
  assert.equal(second.pass,0);assert.equal(second.fail,0);assert.equal(second.skipped,2,"matching item and implementation hashes are reused");
  assert.equal(second.records.length,2);
  const failingQualify=async({item,implementationHash})=>({status:"FAIL",checks:{fixture:{pass:false}},reasons:["catalog-cache-file-missing"],itemHash:item.itemHash,implementationHash,renderedAt:"2026-10-25T00:00:00.000Z",contactSheet:null});
  const failed=await qualifyCatalogItems({root:temp,only:["fixture-one"],qualify:failingQualify,implementationHashOverride:crypto.createHash("sha256").update("other-impl").digest("hex")});
  assert.equal(failed.fail,1);
  const retried=await qualifyCatalogItems({root:temp,only:["fixture-one"],qualify:failingQualify,implementationHashOverride:crypto.createHash("sha256").update("other-impl").digest("hex")});
  assert.equal(retried.skipped,0,"a FAIL record is never reused: failed work is always re-qualified");
  const renderBase=path.join(temp,"build/runtime/catalog-fixtures/render-roots"),oldRoot=path.join(renderBase,"old"),freshRoot=path.join(renderBase,"fresh");
  fs.mkdirSync(path.join(oldRoot,"x"),{recursive:true});fs.mkdirSync(freshRoot,{recursive:true});
  const removedDirs=[],sweepNow=Date.now();fs.utimesSync(oldRoot,new Date(sweepNow-7*3600_000),new Date(sweepNow-7*3600_000));
  const swept=sweepStaleRenderRoots(temp,{nowMs:sweepNow,remove:dir=>{removedDirs.push(path.basename(dir));fs.rmSync(dir,{recursive:true,force:true});}});
  assert.deepEqual([swept.removed,removedDirs],[1,["old"]],"only render roots older than six hours are swept; a live run's fresh root stays");
  assert(catalogImplementationHash(projectRoot).length===64);
  const fullIndex=JSON.parse(fs.readFileSync(path.join(projectRoot,"build/config/hyperframes_catalog_index.json"),"utf8"));
  const fullImplementationHash=catalogImplementationHash(projectRoot);
  const fullRoot=path.join(projectRoot,"build/qualification/catalog_items");
  const fullItems=fullIndex.items.filter(item=>item.type!=="example-port");
  assert.equal(fullItems.length,448,"the qualification output covers every pinned CLI item");
  const fullStatuses={PASS:0,FAIL:0,UNREVIEWED:0},fullStale=[];
  for(const item of fullItems){
    const record=JSON.parse(fs.readFileSync(path.join(fullRoot,`${item.id}.json`),"utf8"));
    assert.equal(record.name,item.id);
    assert.match(record.itemHash,/^[0-9a-f]{64}$/,`${item.id} record must retain the item hash it was qualified against`);
    if(record.itemHash!==item.itemHash||record.implementationHash!==fullImplementationHash)fullStale.push(item.id);
    // UNREVIEWED is terminal and never selectable (official quality bar: an unviewed item is not a pass).
    assert(["PASS","FAIL","UNREVIEWED"].includes(record.status),`${item.id} must have a terminal qualification status`);
    if(record.status==="FAIL"&&!fullStale.includes(item.id)){
      assert.equal(typeof record.failureClass,"string",`${item.id} failure must carry a typed class`);
      assert(Array.isArray(record.failures)&&record.failures.length>0,`${item.id} failure must retain its typed failure records`);
      assert(record.failures.every(failure=>typeof failure.class==="string"&&typeof failure.stderrTail==="string"),`${item.id} failure records must retain a typed class and exact stderr tail`);
    }
    fullStatuses[record.status]++;
    if(record.contactSheet){
      const sheet=path.join(projectRoot,record.contactSheet);
      assert(fs.existsSync(sheet),`${item.id} contact sheet must exist when recorded`);
      assert(fs.statSync(sheet).size<=60*1024,`${item.id} contact sheet must remain within the small-asset limit`);
    }
  }
  assert.equal(fullStatuses.PASS+fullStatuses.FAIL+fullStatuses.UNREVIEWED,448,"every CLI item has a recorded qualification verdict");
  assert.equal(fullStale.length,fullItems.length,"the new package-lock identity makes existing W760 verdicts pending requalification");
  // A record qualified under an older qualifier implementation is stale: the P07/P08 selector must never offer it (W751a collection).
  const selectable=new Set(catalogTreatmentRows({root:projectRoot}).map(row=>String(row.id||"").replace(/^catalog:/,"")));
  for(const id of fullStale)assert(!selectable.has(id),`${id} is stale and must not be selectable`);
  console.log(`W751A_QUALIFICATION_CURRENCY current=${448-fullStale.length} stale=${fullStale.length} selectable=${selectable.size}`);
  console.log("test_w751a_catalog_qualification: PASS (synthetic slots, resumable hash-bound qualification records)");
}finally{
  try{removeTempDirSafe(temp,{allowedRoot:tempRootSetting});}catch(error){if(!/TEMP_CLEANUP_DEFERRED/.test(error.message))throw error;}
}
