import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import vm from "node:vm";
import {fileURLToPath} from "node:url";
import {createCatalogFixtureProject, renderGenericCatalogFixture, verifyGenericCatalogFixture} from "./lib/hyperframes_catalog.mjs";
import {fetchRegistryPreviewPoster} from "./build_catalog_index.mjs";
import {catalogMechanicalCriteria, dominantEdgeColor, fixtureContentVariableValues, itemGround, itemShape, registryFixtureVariableValues} from "./lib/catalog_mount_harness.mjs";
import {deriveCatalogItemFields, prepareCatalogFixtureSources, qualifyCatalogItem, sha256} from "./lib/catalog_item_qualification.mjs";
import {localizeCatalogAssets} from "./lib/generic_catalog_emission.mjs";
import {reviewCatalogVisual} from "./lib/catalog_visual_review.mjs";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root=process.cwd();
const fixtureRoot=path.join(root,"build/tools/fixtures/w771");
const tempRoot=path.join(root,"build/runtime/test-temp");
if(process.env.W771_CATALOG_TEST_CHILD!=="1"){
  fs.mkdirSync(tempRoot,{recursive:true});
  const logFile=path.join(tempRoot,`w771-catalog-harness-${process.pid}.log`);
  const logFd=fs.openSync(logFile,"w");
  let result;
  try{
    result=spawnSync(process.execPath,[fileURLToPath(import.meta.url)],{cwd:root,env:{...process.env,W771_CATALOG_TEST_CHILD:"1"},stdio:["ignore",logFd,logFd],timeout:175_000,shell:false,windowsHide:true});
  }finally{fs.closeSync(logFd);}
  const output=fs.existsSync(logFile)?fs.readFileSync(logFile,"utf8"):"";
  try{fs.rmSync(logFile,{force:true});}catch{}
  const diagnostic=result?.error?`W771 child process failed: ${result.error.message}\n`:"";
  const exitCode=Number.isInteger(result?.status)?result.status:1;
  fs.writeSync(1,`${output}${diagnostic}`);
  process.exit(exitCode);
} else {
process.env.TQP_TEST_TEMP_ROOT=tempRoot;
// Keep the one real render isolated: a persistent browser pool leaves native handles alive
// across this standalone test and pushes it past the affected-test per-case bound.
process.env.PRODUCER_ENABLE_BROWSER_POOL="false";
const temp=makeTestTempDir("w771-catalog-harness-");
const readJson=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const write=(relative,value)=>{const file=path.join(temp,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);return file;};
const relative=file=>path.relative(root,file).replaceAll("\\","/");
const htmlAttribute=(html,name)=>{
  const match=new RegExp(`\\b${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`,"i").exec(html);
  return match?match[2].replaceAll("&quot;",'"').replaceAll("&#39;","'").replaceAll("&amp;","&"):null;
};
const removeWithin=(base,target)=>{
  const absoluteBase=path.resolve(base),absoluteTarget=path.resolve(target),rel=path.relative(absoluteBase,absoluteTarget);
  if(!rel||rel===".."||rel.startsWith(`..${path.sep}`)||path.isAbsolute(rel))throw new Error(`unsafe W771 fixture cleanup: ${target}`);
  if(fs.existsSync(absoluteTarget))fs.rmSync(absoluteTarget,{recursive:true,force:true,maxRetries:10,retryDelay:100});
};

function fixtureInput(id,fileName,registryName,type,description,posterGround=null){
  const registryItem=readJson(path.join(fixtureRoot,registryName));
  const target=registryItem.files?.find(row=>/\.html?$/i.test(row.target||""))?.target||`${type==="block"?"compositions":"compositions/components"}/${fileName}`;
  const item={id,type,durationSec:registryItem.duration,dimensions:registryItem.dimensions,itemHash:hash(id),version:"fixture-v1",title:id,description,category:[type],tags:[],flags:{},posterGround,assetLocalization:{status:"none",assets:[],licenses:[],failures:[]}};
  return {item,registryItem,installedFiles:[
    {path:target,sourcePath:relative(path.join(fixtureRoot,fileName))},
    {path:"registry-item.json",sourcePath:relative(path.join(fixtureRoot,registryName))},
  ]};
}

function renderPattern(ffmpegPath,outputFile,pattern){
  fs.mkdirSync(path.dirname(outputFile),{recursive:true});
  const result=spawnSync(ffmpegPath,["-hide_banner","-loglevel","error","-f","lavfi","-i",`${pattern}=size=640x360:rate=10:duration=4`,"-an","-c:v","libx264","-pix_fmt","yuv420p","-movflags","+faststart","-y",outputFile],{encoding:"utf8",timeout:60000,maxBuffer:2*1024*1024,shell:false,windowsHide:true});
  assert.equal(result.status,0,`fixture GPU render adapter could not produce deterministic test input: ${result.stderr||result.error?.message||"unknown error"}`);
  return {gpu:true,browserGpu:true,bytes:fs.statSync(outputFile).size};
}

function renderFlatColor(ffmpegPath,outputFile){
  fs.mkdirSync(path.dirname(outputFile),{recursive:true});
  const result=spawnSync(ffmpegPath,["-hide_banner","-loglevel","error","-f","lavfi","-i","color=c=0xe6e6e6:s=640x360:r=10:d=4","-an","-c:v","libx264","-pix_fmt","yuv420p","-movflags","+faststart","-y",outputFile],{encoding:"utf8",timeout:60000,maxBuffer:2*1024*1024,shell:false,windowsHide:true});
  assert.equal(result.status,0,`could not create W771 calm-set render: ${result.stderr||result.error?.message||"unknown error"}`);
  return {gpu:true,browserGpu:true,bytes:fs.statSync(outputFile).size};
}

function sampleFrame(ffmpegPath,videoFile,timeSec){
  const result=spawnSync(ffmpegPath,["-hide_banner","-loglevel","error","-ss",Number(timeSec).toFixed(3),"-i",videoFile,"-frames:v","1","-f","image2pipe","-vcodec","png","pipe:1"],{encoding:null,timeout:30000,maxBuffer:24*1024*1024,shell:false,windowsHide:true});
  assert.equal(result.status,0,`could not sample W771 frame at ${timeSec}s: ${Buffer.from(result.stderr||[]).toString("utf8")}`);
  assert(result.stdout?.length>0,"HyperFrames returned an empty sample frame");
  return result.stdout;
}

async function writeFixtureContactSheet(frames,destination){
  const sharp=(await import("sharp")).default;
  const width=320,height=180,cells=[];
  for(let index=0;index<frames.length;index++){
    const jpg=await sharp(frames[index]).resize(width,height,{fit:"fill"}).jpeg({quality:48,mozjpeg:true}).toBuffer();
    cells.push({input:jpg,left:index*width,top:0});
  }
  const sheet=await sharp({create:{width:width*frames.length,height,channels:3,background:"#111318"}}).composite(cells).jpeg({quality:38,mozjpeg:true}).toBuffer();
  fs.mkdirSync(path.dirname(destination),{recursive:true});fs.writeFileSync(destination,sheet);
  return {path:relative(destination),sha256:hash(sheet),bytes:sheet.length};
}

async function framePsnr(first,second){
  const sharp=(await import("sharp")).default;
  const a=await sharp(first).resize(320,180,{fit:"fill"}).removeAlpha().raw().toBuffer();
  const b=await sharp(second).resize(320,180,{fit:"fill"}).removeAlpha().raw().toBuffer();
  if(!a.length||a.length!==b.length)return null;
  let mse=0;for(let index=0;index<a.length;index++){const delta=a[index]-b[index];mse+=delta*delta;}
  mse/=a.length;
  return mse===0?99.99:Number((10*Math.log10((255*255)/mse)).toFixed(3));
}

async function makeTestSheet(frames,destination){
  const sharp=(await import("sharp")).default;
  const output=path.join(temp,"sheets",path.basename(destination));
  const bytes=await sharp(frames[0]).jpeg().toBuffer();
  fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,bytes);
  return{path:relative(output),bytes:bytes.length,sha256:hash(bytes)};
}

async function realRenderFixture({id,fileName,registryName,type,description,posterGround=null,projectBase,ffmpegPath}){
  const {item,registryItem,installedFiles}=fixtureInput(id,fileName,registryName,type,description,posterGround);
  const sheets=[];
  let project=null,renderPath=null;
  try{
    const verified=await verifyGenericCatalogFixture({root,item,slots:{timing:{startSec:0,durationSec:registryItem.duration}},brandTokens:{background:posterGround||"#fcfcfd",foreground:"#18181b"},installed:{files:installedFiles},fixtureCacheKey:item.itemHash,fixtureRoot:projectBase});
    project=path.resolve(root,verified.fixtureProject);renderPath=path.resolve(root,verified.renderPath);
    assert.equal(verified.status,"passed");assert.equal(verified.gpu,true,"all HyperFrames renders must use --gpu");assert.equal(verified.browserGpu,true);
    const frames=[0.05,1.2,2.5,3.6].map(time=>sampleFrame(ffmpegPath,renderPath,time));
    const destination=path.join(temp,"proto",`${id}.jpg`);
    const sheet=await writeFixtureContactSheet(frames,destination);sheets.push(sheet);
    return {id,project:relative(project),render:relative(renderPath),renderBytes:verified.renderBytes,sheet:sheet.path,sheetSha256:sheet.sha256,sheetBytes:sheet.bytes,frames,source:item,registryItem};
  }finally{
    if(project){
      const renderRoot=path.join(root,"build/runtime/catalog-fixtures/render-roots",path.basename(project));
      const link=path.join(renderRoot,"node_modules","hyperframes");
      try{if(fs.existsSync(link)&&fs.lstatSync(link).isSymbolicLink()){if(process.platform==="win32")fs.rmdirSync(link);else fs.unlinkSync(link);}}catch{}
      removeWithin(path.join(root,"build/runtime/catalog-fixtures/projects"),project);
      removeWithin(path.join(root,"build/runtime/catalog-fixtures/render-roots"),renderRoot);
    }
  }
}

async function main(){
  const block=fixtureInput("w771-block","block.html","block.registry-item.json","block","A moving title card on a dark canvas.");
  const recipe=fixtureInput("w771-recipe-snippet","recipe-snippet.html","recipe-snippet.registry-item.json","component","A moving editorial title card with an integration recipe.");
  const staticItem=fixtureInput("w771-static-snippet","static-snippet.html","static-snippet.registry-item.json","component","A deliberate static editorial backdrop.");

  assert.deepEqual(itemShape("<!-- data-composition-id='fake' --><section>text</section>"),{kind:"snippet",compositionId:null},"shape detection strips comments first");
  assert.deepEqual(itemShape(fs.readFileSync(path.join(fixtureRoot,"block.html"),"utf8")),{kind:"subcomposition",compositionId:"w771-block"});
  const blockHtml=fs.readFileSync(path.join(fixtureRoot,"block.html"),"utf8"),recipeHtml=fs.readFileSync(path.join(fixtureRoot,"recipe-snippet.html"),"utf8"),staticHtml=fs.readFileSync(path.join(fixtureRoot,"static-snippet.html"),"utf8");
  assert.deepEqual(itemGround(block.item,blockHtml),{color:"#111318",source:"item-canvas-token-default:--hf-ui-canvas",inkColor:null,inkSource:null});
  assert.equal(itemGround(recipe.item,recipeHtml).color,"#fcfcfd","the declared underscore canvas token supplies the light ground");
  assert.equal(itemGround({id:"poster-ground",posterGround:"#d4c4a4"},"<div style='color:#111'></div>").source,"official-preview-poster-dominant-edge");
  assert.deepEqual(itemGround({id:"custom-ground"},"<style>#answer-rank{--aar-ground:#fcfcfb;--aar-ink:#18181b;background:var(--aar-ground)}</style>"),{color:"#fcfcfb",source:"item-canvas-token-default:--aar-ground",inkColor:null,inkSource:null},"an item's own named ground token wins over the shipped-ground fallback");
  assert.equal(itemGround({id:"dark-ink"},"<style>.mark{color:#ffffff}</style>").color,"#1b1230","light ink selects the dark shipped ground");
  assert.equal(await dominantEdgeColor(Buffer.from("not an image")),null,"an unreadable poster produces no ground rather than an intake failure");
  const posterSharp=(await import("sharp")).default;
  const posterBytes=await posterSharp({create:{width:24,height:24,channels:3,background:"#d4c4a4"}}).png().toBuffer();
  const posterArrayBuffer=posterBytes.buffer.slice(posterBytes.byteOffset,posterBytes.byteOffset+posterBytes.byteLength);
  const fetchedPoster=await fetchRegistryPreviewPoster({registryItem:{preview:{poster:"https://registry.invalid/poster.png"}},maxFileBytes:4096,fetchImpl:async()=>({ok:true,headers:{get:()=>"image/png"},arrayBuffer:async()=>posterArrayBuffer})});
  assert.equal(fetchedPoster.status,"cached");assert.equal(fetchedPoster.posterGround,"#d4c4a4");assert.equal(fetchedPoster.sourceSha256,hash(posterBytes),"the source poster is bound by hash");
  assert.equal(fetchedPoster.path,"preview/poster.jpg");assert.equal(fetchedPoster.sha256,hash(fetchedPoster.bytes),"the cached poster is a small JPEG thumbnail bound by its own hash");
  const failedPoster=await fetchRegistryPreviewPoster({registryItem:{preview:{poster:"https://registry.invalid/missing.png"}},fetchImpl:async()=>({ok:false,headers:{get:()=>"image/png"}})});
  assert.equal(failedPoster.status,"unavailable");assert.equal(failedPoster.posterGround,null,"poster intake failure leaves no ground but does not fail qualification");

  const variableValues=fixtureContentVariableValues(block.registryItem.variables);
  assert.equal(variableValues.title.length,5,"fixture content respects the default and maxLength");
  assert(!Object.hasOwn(variableValues,"ink"),"style variables keep their declared defaults");
  const roleContract=[{id:"title",type:"string",role:"content",default:"Headline"},{id:"accent",type:"enum",role:"style",default:"violet",options:[{value:"violet"},{value:"amber"}]},{id:"mood",type:"enum",role:"style",default:"calm",options:[{value:"calm"},{value:"bright"}]}];
  const controlValues=registryFixtureVariableValues(roleContract,{accent:"amber"});
  assert.deepEqual(controlValues,{title:"Headline",accent:"amber",mood:"calm"},"content variables use their declared fixture value while controls use matching brand values or declared defaults");
  const roleDerived=deriveCatalogItemFields({row:{name:"aurora-drift",type:"component",tags:["aurora"]},registryItem:{type:"hyperframes:component",variables:roleContract.slice(1)},files:[{path:"compositions/components/aurora-drift.html",text:"<html><body><canvas></canvas></body></html>"}]});
  assert.equal(roleDerived.slots.some(row=>row.source==="declared-variable"),false,"style enum variables do not become content slots");
  assert.deepEqual(roleDerived.variableControls,roleContract.slice(1),"the full style control contract remains indexed");
  const blockProject=createCatalogFixtureProject({root,item:block.item,slots:{timing:{startSec:0,durationSec:4}},brandTokens:{background:"#111318",foreground:"#f4f4f1"},installedFiles:block.installedFiles,targetDirectory:"build/runtime/catalog-fixtures/projects/w771-unit"});
  const blockProjectHtml=fs.readFileSync(path.join(blockProject,"index.html"),"utf8");
  const blockMount=(/data-composition-src="([^"]+)"[\s\S]*?data-composition-id="w771-block"|data-composition-id="w771-block"[\s\S]*?data-composition-src="([^"]+)"/i).exec(blockProjectHtml);
  assert(blockMount,"a block mounts through data-composition-src");
  assert.match(blockProjectHtml,/data-composition-id="w771-block" data-composition-src="compositions\/w771-block\.html" data-duration="4" data-width="1920" data-height="1080"/i,"block host uses the bare add --json shape at native dimensions");
  const blockHostTag=/\bdata-composition-id="w771-block"[^>]*>/i.exec(blockProjectHtml)?.[0];
  assert(blockHostTag,"block host is present in the fixture root");
  assert.doesNotMatch(blockHostTag,/data-start=|data-track-index=|data-variable-values=/,"fixture block host keeps the captured add --json attributes");
  const blockMountEvidence=readJson(path.join(blockProject,"catalog-mount.json"));
  assert.equal(blockMountEvidence.shape,"subcomposition");assert.equal(blockMountEvidence.ground.color,"#111318");
  assert.match(fs.readFileSync(path.join(blockProject,"compositions/w771-block.html"),"utf8"),/"ink"[^}]*"default":"#f4f4f1"|"default":"#f4f4f1"[^}]*"role":"style"/);
  assert.match(fs.readFileSync(path.join(blockProject,"compositions/w771-block.html"),"utf8"),/>VALUE<\/h1>/,"baked text remains as shipped");
  assert(!blockProjectHtml.includes("FIXTURE"),"baked text is not rewritten as FIXTURE copy");
  removeWithin(path.join(root,"build/runtime/catalog-fixtures/projects"),blockProject);

  const template=fixtureInput("w771-template-subcomposition","template-subcomposition.html","template-subcomposition.registry-item.json","block","A template-backed block with a root that fills the clip.");
  const templateProject=createCatalogFixtureProject({root,item:template.item,slots:{timing:{startSec:0,durationSec:4}},brandTokens:{background:"#fcfcfd",foreground:"#18181b"},installedFiles:template.installedFiles,targetDirectory:"build/runtime/catalog-fixtures/projects/w771-template-unit"});
  const templateProjectHtml=fs.readFileSync(path.join(templateProject,"index.html"),"utf8");
  assert.match(templateProjectHtml,/data-composition-id="w771-template-subcomposition" data-composition-src="compositions\/components\/w771-template-subcomposition\.html" data-duration="4" data-width="1920" data-height="1080"/,"template sub-composition host follows add --json while #root remains the authored inner CSS root");
  removeWithin(path.join(root,"build/runtime/catalog-fixtures/projects"),templateProject);

  const pastedId="w791-component-with-composition-id",pastedHash=hash(pastedId);
  const pastedHtml=write(`sources/${pastedId}.html`,`<!doctype html><html><head><style>#root{color:#111}</style></head><body><!-- Timeline integration:\n * tl.to("#root",{opacity:1,duration:endTime-startTime});\n --><section id="root" data-composition-id="${pastedId}"><h1>Component pasted into host</h1></section></body></html>`);
  const pastedRegistry={name:pastedId,type:"hyperframes:component",duration:4,dimensions:{width:1280,height:720},variables:[],files:[{target:`compositions/components/${pastedId}.html`,type:"text/html"}]};
  const pastedRegistryPath=write(`sources/${pastedId}.registry-item.json`,JSON.stringify(pastedRegistry));
  const pastedProject=createCatalogFixtureProject({root,item:{id:pastedId,type:"component",itemHash:pastedHash,version:"fixture-v1",durationSec:4,flags:{}},slots:{timing:{startSec:0,durationSec:4}},brandTokens:{background:"#fcfcfd",foreground:"#18181b"},installedFiles:[{path:`compositions/components/${pastedId}.html`,sourcePath:relative(pastedHtml)},{path:"registry-item.json",sourcePath:relative(pastedRegistryPath)}],targetDirectory:"build/runtime/catalog-fixtures/projects"});
  const pastedProjectHtml=fs.readFileSync(path.join(pastedProject,"index.html"),"utf8"),pastedEvidence=readJson(path.join(pastedProject,"catalog-mount.json"));
  assert.equal(pastedEvidence.sourceShape.kind,"subcomposition","the separately named source probe retains the source's own composition declaration");
  assert.equal(pastedEvidence.shape,"pasted-component","the declared registry component type selects the production paste path");
  assert.match(pastedProjectHtml,/data-catalog-type="component"/);
  assert.match(pastedProjectHtml,/data-composition-src="compositions\/w791-component-with-composition-id-[a-f0-9]{12}\.html"/);
  assert.doesNotMatch(pastedProjectHtml,/Component pasted into host|tl\.to\(/,"root chapter contains only the timed component scene host");
  const pastedScenePath=/data-composition-src="([^"]+)"/.exec(pastedProjectHtml)?.[1];
  assert(pastedScenePath,"component scene host points to its generated sub-composition");
  const pastedScene=fs.readFileSync(path.join(pastedProject,pastedScenePath),"utf8");
  assert.match(pastedScene,/^<template>[\s\S]*Component pasted into host[\s\S]*const tl\s*=\s*window\.__timelines\[sceneId\]\s*\|\|\s*gsap\.timeline\(\{paused:true\}\)[\s\S]*tl\.to\("#root"/);
  removeWithin(path.join(root,"build/runtime/catalog-fixtures/projects"),pastedProject);

  const recipeMechanical=catalogMechanicalCriteria({item:recipe.item,html:recipeHtml,registryItem:recipe.registryItem});
  assert.equal(recipeMechanical.recipe.includes("tl.fromTo(\"#w771-recipe-mark\""),true);
  assert.equal(recipeMechanical.criteria.X1.pass,true,"a Timeline integration recipe resolves the missing-root-timeline signal");
  const staticMechanical=catalogMechanicalCriteria({item:staticItem.item,html:staticHtml,registryItem:staticItem.registryItem});
  assert.equal(staticMechanical.criteria.X1.pass,true);assert.equal(staticMechanical.criteria.X1.exemption,"N3","static snippets are not failed for stillness");
  assert.equal(staticMechanical.criteria.X6.pass,true);

  const cssSeek=catalogMechanicalCriteria({item:{id:"w771-css-seek",description:"An animated title reveal"},html:"<html><body><div class='reveal'>Title</div></body></html>",sourceFiles:[{text:"@keyframes hfReveal { from { opacity: 0; transform: translateX(-20px) } to { opacity: 1; transform: translateX(0) } } .reveal { animation: hfReveal 1s ease both; }"}]});
  assert.equal(cssSeek.criteria.X1.pass,true,"registered CSS keyframes are HyperFrames-seekable motion");assert.equal(cssSeek.criteria.X1.cssAnimationSeekable,true);
  const eventSeek=catalogMechanicalCriteria({item:{id:"w771-event-seek",description:"A moving shader aurora"},html:"<html><body><canvas></canvas></body></html>",sourceFiles:[{text:"window.addEventListener('hf-seek', event => renderAt(event.detail.time));"}]});
  assert.equal(eventSeek.criteria.X1.pass,true,"an asset adapter bound to hf-seek is seekable");assert.equal(eventSeek.criteria.X1.seekEventAdapter,true);

  const localItemId="w771-caption-local",localHash=hash(localItemId),localCache=`build/runtime/catalog-cache/${localItemId}@${localHash}`;
  const localHtml=write(`sources/${localCache}/compositions/components/${localItemId}.html`,`<!doctype html><html><head></head><body><template><div id="${localItemId}" data-composition-id="${localItemId}">Caption</div><script>var TRANSCRIPT=[{text:"Hello there",start:0,end:1.2}];fetch("caption-overrides.json").then(r=>r.json());</script></template></body></html>`);
  const localJson=write(`sources/${localCache}/assets/caption-overrides.json`,JSON.stringify({hello:"there"}));
  const localRegistry={name:localItemId,type:"hyperframes:component",duration:4,files:[{target:`compositions/components/${localItemId}.html`},{target:"assets/caption-overrides.json"}]};
  const localPrepared=prepareCatalogFixtureSources({root,item:{id:localItemId,itemHash:localHash,durationSec:4,slots:[]},registryItem:localRegistry,installedFiles:[{path:relative(localHtml)},{path:relative(localJson)}],sourceDirectory:path.join(temp,"prepared-local")});
  const preparedLocalHtml=fs.readFileSync(localPrepared.htmlFile,"utf8");
  assert.equal(localPrepared.dataBinding.valuesReplaced,0,"shipped inline transcript arrays are implementation data, not synthetic input slots");
  assert.equal(localPrepared.counts.data,0);
  assert.match(preparedLocalHtml,/var TRANSCRIPT=\[\{text:"Hello there",start:0,end:1\.2\}\]/,"caption transcript remains byte-for-byte as shipped");
  const localAssets=JSON.parse(/const assets=(\{[\s\S]*?\});const nativeFetch/.exec(preparedLocalHtml)?.[1]||"null");
  assert.equal(Buffer.from(localAssets["caption-overrides.json"].data,"base64").toString("utf8"),fs.readFileSync(localJson,"utf8"),"a declared local JSON asset is served by the fixture shim");
  assert.equal(localAssets["caption-overrides.json"].mime,"application/json");
  const localShimMatch=/<template>([\s\S]*?<script data-catalog-local-assets>[\s\S]*?<\/script>[\s\S]*?fetch\("caption-overrides\.json"\))/i.exec(preparedLocalHtml);
  assert(localShimMatch,"the declared local asset shim is inside the cloned template and precedes the item's fetch");
  const localShimCode=/<script data-catalog-local-assets>([\s\S]*?)<\/script>/.exec(preparedLocalHtml)?.[1];
  assert(localShimCode?.includes('"127.0.0.1"'),"the local asset shim can answer the HyperFrames loopback asset origin without network access");
  let nativeFetchCalls=0;
  const runtimeWindow={fetch:async()=>{nativeFetchCalls++;return new Response("network");}};
  vm.runInNewContext(localShimCode,{window:runtimeWindow,document:{baseURI:"http://127.0.0.1:49343/compositions/components/w771-caption-local.html"},location:{origin:"file://",protocol:"file:"},URL,Uint8Array,Promise,Response,atob:globalThis.atob});
  const localResponse=await runtimeWindow.fetch("http://127.0.0.1:49343/caption-overrides.json");
  assert.equal(await localResponse.text(),fs.readFileSync(localJson,"utf8"));
  assert.equal(nativeFetchCalls,0,"a declared loopback JSON asset is served from memory without native fetch");
  await runtimeWindow.fetch("https://example.invalid/caption-overrides.json");
  assert.equal(nativeFetchCalls,1,"the shim does not capture a remote URL with a matching basename");

  const inlineModuleUrl="https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js";
  const googleUrl="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;700&display=swap";
  const googleLicenseUrl="https://raw.githubusercontent.com/google/fonts/main/ofl/inter/OFL.txt";
  const fakeFetch=async url=>{
    let bytes;
    if(url==="https://registry.npmjs.org/three/0.170.0")bytes=Buffer.from(JSON.stringify({name:"three",version:"0.170.0",license:"MIT"}));
    else if(url===inlineModuleUrl)bytes=Buffer.from("export const Scene = class Scene {};");
    else if(url===googleUrl)bytes=Buffer.from("@font-face { font-family: 'Inter'; src: url(https://fonts.gstatic.com/inter.woff2) format('woff2'); }");
    else if(url===googleLicenseUrl)bytes=Buffer.from("SIL OPEN FONT LICENSE Version 1.1\nThis Font Software is licensed under the SIL Open Font License.");
    else if(url==="https://fonts.gstatic.com/inter.woff2")bytes=Buffer.from("test-font-bytes");
    else throw new Error(`unexpected localization fixture URL: ${url}`);
    return{ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)};
  };
  const localized=await localizeCatalogAssets({files:[{path:"index.html",bytes:Buffer.from(`<!doctype html><html><head><style>@import url("${googleUrl}"); .title { font-family: Inter, sans-serif; }</style><script type="importmap">{"imports":{"three":"${inlineModuleUrl}"}}</script></head><body><script type="module">import * as THREE from "${inlineModuleUrl}"; window.THREE = THREE;</script></body></html>`)}],registryItem:{},fetchImpl:fakeFetch});
  const localizedHtml=localized.files.find(row=>row.path==="index.html").bytes.toString("utf8");
  assert.equal(localized.assetLocalization.status,"localized",JSON.stringify(localized.assetLocalization.failures));
  assert(!localizedHtml.includes("https://cdn.jsdelivr.net"),"inline module and importmap URLs are rewritten locally");
  assert(!localizedHtml.includes("https://fonts.googleapis.com"),"quoted Google Fonts imports are localized");
  assert(!localizedHtml.includes("500;700&display=swap"),"weight semicolons stay inside the full Google Fonts URL");
  assert(localized.assetLocalization.licenses.some(row=>row.license==="MIT"&&row.licenseEvidence.includes("registry.npmjs.org/three/0.170.0")),"inline modules use the same exact-version package license evidence");
  assert(localized.assetLocalization.licenses.some(row=>row.license==="OFL-1.1"&&row.licenseEvidence.includes("google/fonts/main/ofl/inter/OFL.txt")),"localized fonts retain official license evidence");

  const {ffmpegPath}=resolveHyperframesBinaries();
  const projectBase="build/runtime/catalog-fixtures/projects/w771-real";
  // The block host and both snippet shapes are asserted above without GPU work. One real
  // recipe render covers the end-to-end timeline contract; the N4 calm case uses flat frames below.
  const rendered=[await realRenderFixture({...recipe,id:"w771-recipe-snippet",fileName:"recipe-snippet.html",registryName:"recipe-snippet.registry-item.json",type:"component",description:"A moving editorial title card with an integration recipe.",projectBase,ffmpegPath})];
  const recipeHashes=rendered[0].frames.map(frame=>sha256(frame));
  assert(new Set(recipeHashes).size>1,"the inline Timeline integration recipe changes rendered frames");
  assert(rendered.every(row=>row.sheetBytes<=60*1024),"frame sheets respect the small-asset per-file limit");

  const reviewDir=path.join(temp,"review");fs.mkdirSync(reviewDir,{recursive:true});
  const sharp=(await import("sharp")).default;
  const sample=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#fcfcfd"/><text x="20" y="95" font-size="36" fill="#18181b">Sample card</text></svg>');
  const frameBytes=await sharp(sample).png().toBuffer(),contact=await sharp(sample).jpeg().toBuffer(),poster=await sharp(sample).png().toBuffer();
  const contactFile=write("review/contact.jpg",contact),posterFile=write("review/poster.png",poster);
  const review=await reviewCatalogVisual({root,item:{id:"w771-review-unavailable",itemHash:hash("w771-review-unavailable"),description:"A sample title card."},contactSheet:relative(contactFile),contactSheetSha256:hash(contact),frames:[{bytes:frameBytes,timeSec:0.2},{bytes:frameBytes,timeSec:2},{bytes:frameBytes,timeSec:3.6}],posterPath:relative(posterFile),ground:{color:"#fcfcfd",source:"fixture"},criteria:{shape:"snippet"},temporaryDirectory:path.join(temp,"review-input"),runTask:async()=>({available:false,errorClass:"fixture-route-unavailable"}),sleep:async()=>{}});
  assert.equal(review.status,"UNREVIEWED","an unavailable vision route cannot yield PASS");
  assert.equal(review.posterSha256,hash(poster));
  assert(review.frameAttachments.every(row=>row.width===1680&&row.height===720&&row.bytes>0),"review evidence records exact composed attachment dimensions and sizes");
  assert.equal(review.retryCount,review.votes.reduce((sum,row)=>sum+(row.retryCount||0),0),"review evidence carries the route's concrete retry count");
  let semanticVote=0,tiebreakRequest=null;
  const splitReview=await reviewCatalogVisual({root,item:{id:"w771-review-tiebreak-unavailable",itemHash:hash("w771-review-tiebreak-unavailable"),description:"A sample title card."},contactSheet:relative(contactFile),contactSheetSha256:hash(contact),frames:[{bytes:frameBytes,timeSec:0.2},{bytes:frameBytes,timeSec:2},{bytes:frameBytes,timeSec:3.6}],posterPath:relative(posterFile),ground:{color:"#fcfcfd",source:"fixture"},criteria:{shape:"snippet"},temporaryDirectory:path.join(temp,"review-tiebreak-input"),runTask:async(_root,task,request)=>{
    if(task==="semantic-frame-review-tiebreak"){
      tiebreakRequest=request;
      return{available:false,errorClass:"claude-desktop-unavailable",reason:"fixture Claude bridge unavailable"};
    }
    const pass=semanticVote++<2;
    const checks=["check-1","check-2","check-3"].map((checkId,index)=>({checkId,pass:pass||index!==0,observation:`${checkId} visible sample observation`}));
    return{available:true,text:JSON.stringify({checks,verdict:pass?"PASS":"FAIL"}),authoredBy:{model:"gemini-3.5-flash-lite"}};
  },sleep:async()=>{}});
  assert.equal(splitReview.status,"UNREVIEWED");assert.equal(splitReview.tiebreak.errorClass,"claude-desktop-unavailable","the split tie-break cause survives the visual-review adapter");
  assert.equal(splitReview.majority,"PASS");assert.equal(tiebreakRequest.imageAttachments[0].width,1680);assert.equal(tiebreakRequest.imageAttachments[0].height,720,"Claude sees the full composed sample attachment dimensions");

  const randomHash=hash("w771-nondeterministic");
  const randomHtml=write("sources/random.html",'<html><head><style>#mark{position:absolute;left:100px;top:120px;color:#111;font-size:64px}</style></head><body><div id="mark">Random</div><script>const offset=Math.random();</script></body></html>');
  const randomRegistry=write("sources/registry-item.json",JSON.stringify({name:"w771-random",type:"hyperframes:component",duration:4,files:[{target:"compositions/components/w771-random.html"}]}));
  const randomCache=`build/runtime/catalog-cache/w771-random@${randomHash}`;
  const randomCachedHtml=write(`${randomCache}/compositions/components/w771-random.html`,fs.readFileSync(randomHtml));
  const randomCachedRegistry=write(`${randomCache}/registry-item.json`,fs.readFileSync(randomRegistry));
  let renderIndex=0;
  const fakeRender=options=>renderPattern(ffmpegPath,options.outputFile,renderIndex++===0?"testsrc2":"testsrc");
  const fakeVerify=async({root,item,slots,brandTokens,installed,renderWrapper,fixtureRoot:targetRoot})=>{
    const project=createCatalogFixtureProject({root,item,slots,brandTokens,installedFiles:installed.files,targetDirectory:targetRoot});
    const output=path.join(project,"first.mp4");const result=renderWrapper({root,projectDir:project,outputFile:output,networkIsolation:"csp-enforced"});
    return{status:"passed",fixtureProject:relative(project),renderPath:relative(output),renderBytes:result.bytes,gpu:true,browserGpu:true};
  };
  const randomResult=await qualifyCatalogItem({root,item:{id:"w771-random",type:"component",itemHash:randomHash,version:"fixture-v1",durationSec:4,title:"Random effect",description:"A randomly positioned moving mark",category:["animation"],tags:[],flags:{usesRandomUnseeded:true},assetLocalization:{status:"none"},factualSafetyNotes:[]},registryItem:readJson(randomCachedRegistry),installedFiles:[{path:randomCachedHtml},{path:randomCachedRegistry}],implementationHash:hash("w771-qualifier"),renderWrapper:fakeRender,verifyFixture:fakeVerify,auditPage:async()=>({attemptedNetworkRequests:[],blockedRequests:[],cspViolations:[],fonts:[],leftovers:[],visibleTextCount:1,boundFixtureTextCount:0,decorativeConstants:[],alphaAudit:null}),lint:()=>({pass:true,errors:0}),check:()=>({pass:true,consoleErrors:[],layoutFindings:[]}),makeSheet:(_root,frames,destination)=>makeTestSheet(frames,destination),visualReview:async()=>({status:"UNREVIEWED",reason:"fixture-route-unavailable"})});
  assert.equal(randomResult.status,"FAIL");assert.equal(randomResult.checks.criteria.F5.pass,false,"different renders at the same timestamps fail F5");
  assert(randomResult.failures.some(row=>row.criterion==="F5"));
  assert(randomResult.checks.domText.shippedText.includes("Random"),"baked text remains recorded and rendered as shipped without FIXTURE substitution");

  let calmRenderIndex=0;
  const calmRender=options=>{calmRenderIndex++;return renderFlatColor(ffmpegPath,options.outputFile);};
  const calmItem={...staticItem.item,id:"w771-calm-environment",itemHash:hash("w771-calm-environment"),title:"Calm environment",description:"A deliberate static environment set."};
  const calmRegistry={...staticItem.registryItem,name:calmItem.id,files:[{target:`compositions/components/${calmItem.id}.html`}]};
  const calmCache=`build/runtime/catalog-cache/${calmItem.id}@${calmItem.itemHash}`;
  const calmCachedHtml=write(`${calmCache}/compositions/components/${calmItem.id}.html`,staticHtml);
  const calmCachedRegistry=write(`${calmCache}/registry-item.json`,JSON.stringify(calmRegistry));
  const calmResult=await qualifyCatalogItem({root,item:calmItem,registryItem:calmRegistry,installedFiles:[{path:calmCachedHtml},{path:calmCachedRegistry}],implementationHash:hash("w771-calm-qualifier"),renderWrapper:calmRender,verifyFixture:fakeVerify,auditPage:async()=>({attemptedNetworkRequests:[],blockedRequests:[],cspViolations:[],fonts:[],leftovers:[],visibleTextCount:0,boundFixtureTextCount:0,decorativeConstants:[],alphaAudit:null}),lint:()=>({pass:true,errors:0}),check:()=>({pass:true,consoleErrors:[],layoutFindings:[]}),makeSheet:(_root,frames,destination)=>makeTestSheet(frames,destination),visualReview:async()=>({status:"UNREVIEWED",reason:"fixture-route-unavailable"})});
  assert.equal(calmResult.status,"UNREVIEWED",`calm environment remains unreviewed without a visual route, not failed for stillness: ${JSON.stringify({failures:calmResult.failures,criteria:calmResult.checks.criteria,render:calmResult.checks.render,execution:calmResult.checks.execution})}`);
  assert.equal(calmResult.checks.criteria.N4.applies,true);assert(calmResult.checks.criteria.N4.psnrBetweenFrames>=45);
  assert.equal(calmResult.checks.render.pass,true,"N4 permits a calm environment set at the required PSNR");

  console.log(`test_w771_catalog_harness: PASS shape=block+2-snippets recipeFramesChanged=true staticFrames=${calmResult.checks.criteria.N4.psnrBetweenFrames}dB N4=${calmResult.checks.criteria.N4.psnrBetweenFrames}dB posterGrounds=ordered ownGround=true sceneHostId=true dataPreserved=true localJsonShim=true cssSeek=true inlineModuleLocalization=true review=${review.status}/${splitReview.tiebreak.errorClass} F5=${randomResult.checks.criteria.F5.pass?"PASS":"FAIL"}`);
  console.log(`W771_PROTO ${rendered.map(row=>`${row.id}:${row.sheetSha256}`).join(" ")}`);
}

let exitCode=0;
try {
  await main();
} catch(error) {
  console.error(error?.stack||error);
  exitCode=1;
} finally {
  try{removeTempDirSafe(temp,{allowedRoot:tempRoot});}catch(error){if(!/TEMP_CLEANUP_DEFERRED/.test(error.message)){console.error(error?.stack||error);exitCode=1;}}
}
// HyperFrames can leave native browser handles alive after the render command has returned.
// This standalone regression owns no server/session; flush its evidence and exit explicitly.
await new Promise(resolve=>setImmediate(resolve));
process.exit(exitCode);
}
