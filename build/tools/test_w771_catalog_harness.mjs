import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createCatalogFixtureProject, renderGenericCatalogFixture, verifyGenericCatalogFixture} from "./lib/hyperframes_catalog.mjs";
import {fetchRegistryPreviewPoster} from "./build_catalog_index.mjs";
import {catalogMechanicalCriteria, dominantEdgeColor, fixtureContentVariableValues, itemGround, itemShape} from "./lib/catalog_mount_harness.mjs";
import {qualifyCatalogItem, sha256} from "./lib/catalog_item_qualification.mjs";
import {reviewCatalogVisual} from "./lib/catalog_visual_review.mjs";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root=process.cwd();
const fixtureRoot=path.join(root,"build/tools/fixtures/w771");
const tempRoot=path.join(root,"build/runtime/test-temp");
process.env.TQP_TEST_TEMP_ROOT=tempRoot;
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
    const destination=path.join(root,"plan/orders/W771/proto",`${id}.jpg`);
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
  const blockProject=createCatalogFixtureProject({root,item:block.item,slots:{timing:{startSec:0,durationSec:4}},brandTokens:{background:"#111318",foreground:"#f4f4f1"},installedFiles:block.installedFiles,targetDirectory:"build/runtime/catalog-fixtures/projects/w771-unit"});
  const blockProjectHtml=fs.readFileSync(path.join(blockProject,"index.html"),"utf8");
  const blockMount=(/data-composition-src="([^"]+)"[\s\S]*?data-composition-id="w771-block"|data-composition-id="w771-block"[\s\S]*?data-composition-src="([^"]+)"/i).exec(blockProjectHtml);
  assert(blockMount,"a block mounts through data-composition-src");
  assert.match(blockProjectHtml,/data-composition-id="w771-block"[^>]*data-composition-src="compositions\/w771-block\.html"[^>]*data-start="0"[^>]*data-duration="4"/i);
  const blockValues=JSON.parse(htmlAttribute(blockProjectHtml,"data-variable-values"));
  assert.equal(blockValues.title,"VALUE","a content variable is bound to its declared default through data-variable-values (item judged as designed)");assert(!Object.hasOwn(blockValues,"ink"));
  const blockMountEvidence=readJson(path.join(blockProject,"catalog-mount.json"));
  assert.equal(blockMountEvidence.shape,"subcomposition");assert.equal(blockMountEvidence.ground.color,"#111318");
  assert.match(fs.readFileSync(path.join(blockProject,"compositions/w771-block.html"),"utf8"),/"ink"[^}]*"default":"#f4f4f1"|"default":"#f4f4f1"[^}]*"role":"style"/);
  assert.match(fs.readFileSync(path.join(blockProject,"compositions/w771-block.html"),"utf8"),/>VALUE<\/h1>/,"baked text remains as shipped");
  assert(!blockProjectHtml.includes("FIXTURE"),"baked text is not rewritten as FIXTURE copy");
  removeWithin(path.join(root,"build/runtime/catalog-fixtures/projects"),blockProject);

  const recipeMechanical=catalogMechanicalCriteria({item:recipe.item,html:recipeHtml,registryItem:recipe.registryItem});
  assert.equal(recipeMechanical.recipe.includes("tl.fromTo(\"#w771-recipe-mark\""),true);
  assert.equal(recipeMechanical.criteria.X1.pass,true,"a Timeline integration recipe resolves the missing-root-timeline signal");
  const staticMechanical=catalogMechanicalCriteria({item:staticItem.item,html:staticHtml,registryItem:staticItem.registryItem});
  assert.equal(staticMechanical.criteria.X1.pass,true);assert.equal(staticMechanical.criteria.X1.exemption,"N3","static snippets are not failed for stillness");
  assert.equal(staticMechanical.criteria.X6.pass,true);

  const {ffmpegPath}=resolveHyperframesBinaries();
  const projectBase="build/runtime/catalog-fixtures/projects/w771-real";
  const rendered=[];
  rendered.push(await realRenderFixture({...block,id:"w771-block",fileName:"block.html",registryName:"block.registry-item.json",type:"block",description:"A moving title card on a dark canvas.",projectBase,ffmpegPath}));
  rendered.push(await realRenderFixture({...recipe,id:"w771-recipe-snippet",fileName:"recipe-snippet.html",registryName:"recipe-snippet.registry-item.json",type:"component",description:"A moving editorial title card with an integration recipe.",projectBase,ffmpegPath}));
  rendered.push(await realRenderFixture({...staticItem,id:"w771-static-snippet",fileName:"static-snippet.html",registryName:"static-snippet.registry-item.json",type:"component",description:"A deliberate static editorial backdrop.",projectBase,ffmpegPath}));
  const recipeHashes=rendered[1].frames.map(frame=>sha256(frame));
  assert(new Set(recipeHashes).size>1,"the inline Timeline integration recipe changes rendered frames");
  const staticPsnr=await framePsnr(rendered[2].frames[0],rendered[2].frames.at(-1));
  assert(staticPsnr>=45,"a calm static backdrop is permitted to stay still under the N4 PSNR rule");
  assert(rendered.every(row=>row.sheetBytes<=60*1024),"frame sheets respect the small-asset per-file limit");

  const reviewDir=path.join(temp,"review");fs.mkdirSync(reviewDir,{recursive:true});
  const sharp=(await import("sharp")).default;
  const sample=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#fcfcfd"/><text x="20" y="95" font-size="36" fill="#18181b">Sample card</text></svg>');
  const frameBytes=await sharp(sample).png().toBuffer(),contact=await sharp(sample).jpeg().toBuffer(),poster=await sharp(sample).png().toBuffer();
  const contactFile=write("review/contact.jpg",contact),posterFile=write("review/poster.png",poster);
  const review=await reviewCatalogVisual({root,item:{id:"w771-review-unavailable",itemHash:hash("w771-review-unavailable"),description:"A sample title card."},contactSheet:relative(contactFile),contactSheetSha256:hash(contact),frames:[{bytes:frameBytes,timeSec:0.2},{bytes:frameBytes,timeSec:2},{bytes:frameBytes,timeSec:3.6}],posterPath:relative(posterFile),ground:{color:"#fcfcfd",source:"fixture"},criteria:{shape:"snippet"},temporaryDirectory:path.join(temp,"review-input"),runTask:async()=>({available:false,errorClass:"fixture-route-unavailable"}),sleep:async()=>{}});
  assert.equal(review.status,"UNREVIEWED","an unavailable vision route cannot yield PASS");
  assert.equal(review.posterSha256,hash(poster));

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

  console.log(`test_w771_catalog_harness: PASS shape=block+2-snippets recipeFramesChanged=true staticFrames=${staticPsnr}dB N4=${calmResult.checks.criteria.N4.psnrBetweenFrames}dB posterGrounds=ordered review=${review.status} F5=${randomResult.checks.criteria.F5.pass?"PASS":"FAIL"}`);
  console.log(`W771_PROTO ${rendered.map(row=>`${row.id}:${row.sheetSha256}`).join(" ")}`);
}

try {
  await main();
} finally {
  try{removeTempDirSafe(temp,{allowedRoot:tempRoot});}catch(error){if(!/TEMP_CLEANUP_DEFERRED/.test(error.message))throw error;}
}
