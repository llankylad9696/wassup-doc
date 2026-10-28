import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {catalogIsolationCsp,localizeCatalogAssets} from "./lib/generic_catalog_emission.mjs";
import {classifyCatalogFailure,deriveCatalogItemFields,frameStats,prepareCatalogFixtureSources,qualifyCatalogItem,replaceCssCsp,sha256} from "./lib/catalog_item_qualification.mjs";
import {resolveHyperFramesDependencyRoot} from "./lib/hyperframes_render_wrapper.mjs";
import {createCatalogFixtureProject,validateCatalogSlots} from "./lib/hyperframes_catalog.mjs";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const projectRoot=process.cwd();
const tempRootSetting=path.join(projectRoot,"build/runtime/test-temp");
process.env.TQP_TEST_TEMP_ROOT=tempRootSetting;
const temp=makeTestTempDir("w751d-catalog-classes-");
const write=(file,value)=>{const full=path.join(temp,file);fs.mkdirSync(path.dirname(full),{recursive:true});fs.writeFileSync(full,Buffer.isBuffer(value)?value:typeof value==="string"?value:JSON.stringify(value,null,2));return full;};

try{
  const wrapperRoot=path.join(temp,"wrapper-fixture"),vendorModules=path.join(temp,"pinned-vendor","node_modules"),vendorPackage=path.join(vendorModules,"hyperframes"),vendorDependency=path.join(vendorModules,"@hono","node-server");
  fs.mkdirSync(vendorPackage,{recursive:true});fs.mkdirSync(vendorDependency,{recursive:true});
  const wrapperLink=path.join(wrapperRoot,"node_modules","hyperframes");fs.mkdirSync(path.dirname(wrapperLink),{recursive:true});fs.symlinkSync(vendorPackage,wrapperLink,"junction");
  assert.equal(fs.realpathSync(resolveHyperFramesDependencyRoot(wrapperLink)),fs.realpathSync(vendorModules),"isolated fixture renders resolve dependencies beside the real pinned package, not beside its junction");

  const fontCss='@import url("https://fonts.googleapis.com/css2?family=Fixture+Sans:wght@400");';
  const fontBytes=Buffer.from([0x77,0x4f,0x46,0x32,0x00,0x01,0x02,0x03]);
  const ofl=Buffer.from("SIL OPEN FONT LICENSE Version 1.1, 26 February 2007\nPermission is hereby granted, free of charge, to any person obtaining a copy.\n");
  const calls=[];
  const fakeFetch=async url=>{
    calls.push(String(url));
    let family="Fixture Sans";
    try{family=new URL(String(url)).searchParams.get("family")?.split(":")[0].replaceAll("+"," ")||family;}catch{}
    const familySlug=family.toLowerCase().replace(/[^a-z0-9]+/g,"");
    const body=String(url).includes("fonts.googleapis.com")
      ? `@font-face { font-family: "${family}"; font-style: normal; font-weight: 400; src: url(https://fonts.gstatic.com/s/${familySlug}/v1/fixture.woff2) format("woff2"); }`
      : String(url).includes("fonts.gstatic.com") ? fontBytes
      : /\/(?:ofl|apache)\/[^/]+\/(?:OFL\.txt|LICENSE(?:\.txt)?)/i.test(String(url)) ? ofl
      : null;
    if(body===null)return{ok:false,status:404,arrayBuffer:async()=>new ArrayBuffer(0)};
    const bytes=Buffer.isBuffer(body)?body:Buffer.from(body);
    return{ok:true,status:200,arrayBuffer:async()=>bytes};
  };
  const fontHtml=`<html><head><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="dns-prefetch" href="https://fonts.gstatic.com"><style>${fontCss}</style></head><body><h1>Fixture</h1></body></html>`;
  const fontResult=await localizeCatalogAssets({files:[{path:"compositions/font-fixture.html",bytes:Buffer.from(fontHtml)},{path:"registry-item.json",bytes:Buffer.from("{}") }],registryItem:{},fetchImpl:fakeFetch});
  assert.equal(fontResult.assetLocalization.status,"localized");
  assert.equal(fontResult.assetLocalization.failures.length,0);
  assert(fontResult.assetLocalization.licenses.some(row=>row.license==="OFL-1.1"&&row.licenseEvidence.includes("sha256=")),"the fetched font license is recorded with evidence hash");
  assert(fontResult.files.some(file=>file.path.startsWith("assets/fonts/")&&file.path.endsWith(".woff2")),"font bytes enter the item's local content cache");
  const localizedHtml=fontResult.files.find(file=>file.path==="compositions/font-fixture.html").bytes.toString("utf8");
  assert(!localizedHtml.includes("fonts.googleapis.com")&&!localizedHtml.includes("fonts.gstatic.com"),"external font URLs are rewritten to local files");
  assert(localizedHtml.includes("@font-face")&&localizedHtml.includes("../assets/fonts/"));
  assert(calls.filter(url=>url.includes("fonts.googleapis.com")).length===1,"the stylesheet is fetched once per item intake");
  const namedFont=await localizeCatalogAssets({files:[{path:"compositions/named-font.html",bytes:Buffer.from('<html><head><style>.title{font-family:"Inter",Arial,sans-serif}</style></head><body><h1>Inter family</h1></body></html>')}],registryItem:{},fetchImpl:fakeFetch});
  assert.equal(namedFont.assetLocalization.status,"localized","a named Google font family is localized even when the source has no remote stylesheet URL");
  assert(namedFont.assetLocalization.licenses.some(row=>row.license==="OFL-1.1"&&row.url.includes("fonts.gstatic.com")));
  const namedFontHtml=namedFont.files.find(file=>file.path==="compositions/named-font.html").bytes.toString("utf8");
  assert(namedFontHtml.includes("data-catalog-local-fonts")&&namedFontHtml.includes("../assets/fonts/"));
  assert(!namedFontHtml.includes("fonts.googleapis.com")&&!namedFontHtml.includes("fonts.gstatic.com"),"compiler-resolved named fonts have no remote reference at render time");
  const beforeSystemFonts=calls.length;
  const systemFonts=await localizeCatalogAssets({files:[{path:"compositions/system-fonts.html",bytes:Buffer.from('<html><head><style>.copy{font-family:var(--font-body, sans-serif),Arial}</style></head><body><p>System fallback</p></body></html>')}],registryItem:{},fetchImpl:fakeFetch});
  assert.equal(systemFonts.assetLocalization.status,"none","CSS variables and system font stacks are not treated as remote Google Fonts");
  assert.equal(calls.length,beforeSystemFonts,"system font fallbacks do not trigger an intake request");
  const partialResult=await localizeCatalogAssets({files:[{path:"compositions/partial-font.html",bytes:Buffer.from(`<html><head><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fixture+Sans:wght@400"></head><body><script src="https://cdn.example.test/unlicensed.js"></script></body></html>`)}],registryItem:{},fetchImpl:fakeFetch});
  assert.equal(partialResult.assetLocalization.status,"failed");
  assert.equal(partialResult.assetLocalization.failures[0].class,"network-asset-unlicensed");
  assert(partialResult.files.find(file=>file.path==="compositions/partial-font.html").bytes.toString("utf8").includes("data-catalog-local-fonts"),"licensed fonts remain localized even when another asset is unlicensed");
  assert(partialResult.files.some(file=>file.path.startsWith("assets/fonts/")),"partial localized assets remain in the item cache for independent qualification");
  assert.match(catalogIsolationCsp(),/connect-src 'none'/);
  assert.match(catalogIsolationCsp(),/font-src 'self' file: data:/,"localized fonts remain available under the isolation policy");
  const replacedCsp=replaceCssCsp('<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; connect-src \'none\'"></head><body></body></html>',catalogIsolationCsp().replace("connect-src 'none'","connect-src 'self'"));
  assert.equal((replacedCsp.match(/http-equiv="Content-Security-Policy"/gi)||[]).length,1,"source CSP replacement removes an earlier conflicting policy");
  assert.match(replacedCsp,/connect-src 'self'/,"the source policy permits only cached same-origin asset fetches");
  assert(!replacedCsp.includes("connect-src 'none'"));

  const libraryUrl="https://cdn.example.test/library.js",dependencyUrl="https://cdn.example.test/dependency.js",imageUrl="https://cdn.example.test/texture.png";
  const licensedAssets=[libraryUrl,dependencyUrl,imageUrl].map(url=>({url,license:"Apache-2.0",licenseEvidence:"vendor LICENSE file, Apache License 2.0"}));
  const staticFetch=async url=>{
    calls.push(String(url));
    const body=String(url)===libraryUrl?`import { value } from "${dependencyUrl}"; window.fixtureValue=value;`
      :String(url)===dependencyUrl?"export const value = 7;"
      :String(url)===imageUrl?Buffer.from([0x89,0x50,0x4e,0x47,0x00,0x01])
      :null;
    if(body===null)return{ok:false,status:404,arrayBuffer:async()=>new ArrayBuffer(0)};
    const bytes=Buffer.isBuffer(body)?body:Buffer.from(body);
    return{ok:true,status:200,arrayBuffer:async()=>bytes};
  };
  const staticResult=await localizeCatalogAssets({files:[{path:"compositions/static-assets.html",bytes:Buffer.from(`<script src="${libraryUrl}"></script><img src="${imageUrl}">`)}],registryItem:{assetLicenses:licensedAssets},fetchImpl:staticFetch});
  assert.equal(staticResult.assetLocalization.status,"localized");
  assert.equal(staticResult.assetLocalization.licenses.length,3,"remote script dependencies and images retain their recorded licenses");
  const localScripts=staticResult.files.filter(file=>/\.js$/.test(file.path));
  assert.equal(localScripts.length,2,"remote script and its static dependency are cached as local assets");
  assert(localScripts.every(file=>!file.bytes.toString("utf8").includes("https://cdn.example.test/")),"nested remote script imports are rewritten recursively");
  assert(!staticResult.files.find(file=>file.path==="compositions/static-assets.html").bytes.toString("utf8").includes("https://cdn.example.test/"),"licensed remote images and scripts are rewritten to local paths");

  const unlicensed=await localizeCatalogAssets({files:[{path:"compositions/unlicensed.html",bytes:Buffer.from('<img src="https://cdn.example.test/image.png">')}],registryItem:{},fetchImpl:fakeFetch});
  assert.equal(unlicensed.assetLocalization.status,"failed");
  assert.equal(unlicensed.assetLocalization.failures[0].class,"network-asset-unlicensed");
  assert.equal(unlicensed.files[0].bytes.toString("utf8"),'<img src="https://cdn.example.test/image.png">',"unlicensed assets remain unmodified and fail closed");

  // npm-CDN assets: licence read from the npm registry at the exact served version; unpinned specs resolve first; GSAP only via a grant row.
  const cdnFetched=[],npmMeta={"three/0.147.0":{name:"three",version:"0.147.0",license:"MIT"},"d3/7.9.0":{name:"d3",version:"7.9.0",license:"ISC"},
    "gsap/3.14.2":{name:"gsap",version:"3.14.2",license:"Standard 'no charge' license: https://gsap.com/standard-license."},"clipper-lib/6.4.2":{name:"clipper-lib",version:"6.4.2",license:"BSL"}};
  const cdnFetch=async url=>{
    url=String(url);cdnFetched.push(url);
    const json=url.startsWith("https://data.jsdelivr.com/")?{version:"7.9.0"}:url.startsWith("https://registry.npmjs.org/")?npmMeta[url.slice("https://registry.npmjs.org/".length)]:null;
    const bytes=json?Buffer.from(JSON.stringify(json)):/^https:\/\/cdn\.jsdelivr\.net\/npm\/[^@]+@\d+\.\d+\.\d+\//.test(url)?Buffer.from("window.lib=1;"):null;
    return bytes?{ok:true,status:200,arrayBuffer:async()=>bytes}:{ok:false,status:404,arrayBuffer:async()=>new ArrayBuffer(0)};
  };
  const gsapGrant={id:"gsap-standard-no-charge",npmPackages:["gsap"],licenseId:"LicenseRef-GSAP-Standard-No-Charge",licenseFieldPattern:"^Standard 'no charge' license"};
  const cdnHtml='<script src="https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js"></script><script src="https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js"></script><script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>';
  const cdnResult=await localizeCatalogAssets({files:[{path:"compositions/cdn.html",bytes:Buffer.from(cdnHtml)}],registryItem:{},fetchImpl:cdnFetch,licenceGrants:[gsapGrant]});
  assert.equal(cdnResult.assetLocalization.status,"localized",JSON.stringify(cdnResult.assetLocalization.failures));
  assert.deepEqual(cdnResult.assetLocalization.licenses.map(row=>row.license).sort(),["ISC","LicenseRef-GSAP-Standard-No-Charge","MIT"]);
  assert(cdnResult.assetLocalization.licenses.every(row=>/registry\.npmjs\.org\/.+#license=.+#sha256=[0-9a-f]{64}/.test(row.licenseEvidence)),"evidence binds the registry document by hash");
  assert(cdnFetched.includes("https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js")&&!cdnFetched.includes("https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js"),"an unpinned spec is fetched at its resolved exact version");
  assert(cdnResult.assetLocalization.licenses.find(row=>row.license==="LicenseRef-GSAP-Standard-No-Charge").licenseEvidence.endsWith("#grant=gsap-standard-no-charge"));
  const noGrant=await localizeCatalogAssets({files:[{path:"compositions/gsap.html",bytes:Buffer.from('<script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>')}],registryItem:{},fetchImpl:cdnFetch});
  assert.equal(noGrant.assetLocalization.status,"failed","a non-SPDX licence without a grant fails closed");
  assert.match(noGrant.assetLocalization.failures[0].reason,/no licence grant covers it/);
  const ambiguous=await localizeCatalogAssets({files:[{path:"compositions/clip.html",bytes:Buffer.from('<script src="https://cdn.jsdelivr.net/npm/clipper-lib@6.4.2/clipper.js"></script>')}],registryItem:{},fetchImpl:cdnFetch,licenceGrants:[gsapGrant]});
  assert.equal(ambiguous.assetLocalization.status,"failed","an ambiguous declared licence (BSL) is not guessed");
  const casing=[];await localizeCatalogAssets({files:[{path:"compositions/case.html",bytes:Buffer.from('<style>.t{font-family:"bebas neue"}</style>')}],registryItem:{},fetchImpl:async url=>{casing.push(String(url));return fakeFetch(url);}});
  assert(casing.some(url=>url.includes("family=Bebas+Neue:")),"Google Fonts css2 is requested with the family's display casing (lowercase is HTTP 400)");

  const decorativeHash=crypto.createHash("sha256").update("decorative-fixture").digest("hex");
  const decorativeCache=`build/runtime/catalog-cache/aurora-drift@${decorativeHash}`;
  write(`${decorativeCache}/compositions/aurora-drift.html`,'<html><head></head><body><div data-hf-slot="data:rows">Unbound data</div><span>Texture label</span><script>fetch(window.__hyperframes.assetUrl("assets/logo.svg"));const points=[{year:2020,value:17}];</script></body></html>');
  write(`${decorativeCache}/compositions/assets/logo.svg`,'<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  const decorativeSource=path.join(temp,"build/runtime/catalog-fixtures/sources",decorativeHash.slice(0,16));
  const decorative=prepareCatalogFixtureSources({root:temp,item:{id:"aurora-drift",itemHash:decorativeHash,type:"component",durationSec:4,slots:[],factualSafetyNotes:["Decorative treatment only — never use as factual evidence."],flags:{}},registryItem:{name:"aurora-drift",files:[{target:"compositions/aurora-drift.html"},{target:"compositions/assets/logo.svg"}]},installedFiles:[{path:`${decorativeCache}/compositions/aurora-drift.html`},{path:`${decorativeCache}/compositions/assets/logo.svg`}],sourceDirectory:decorativeSource});
  assert.equal(decorative.item.decorativeOnly,true);
  assert.equal(decorative.item.slots.some(slot=>slot.type==="data"),false);
  assert.equal(decorative.item.slots.some(slot=>slot.type==="text"),false,"literal decorative copy is not converted into a factual content slot");
  assert(decorative.decorativeConstants.includes("Texture label"),"literal decorative copy remains approved decoration");
  assert.equal(Object.hasOwn(decorative.slots,"data"),false,"the decorative fixture has no synthetic data group");
  assert.equal(decorative.counts.data,0);
  assert(!fs.existsSync(path.join(decorative.sourceDirectory,"build","runtime")),"fixture sources do not contain a nested cache tree");
  assert(path.join(decorative.htmlFile).length<240,"the item-local fixture path stays below Windows MAX_PATH");
  const decorativeHtml=fs.readFileSync(decorative.htmlFile,"utf8");
  assert(!decorativeHtml.includes("data-hf-slot=\"data:")&&!decorativeHtml.includes("FIXTURE-data"));
  assert.match(decorativeHtml,/connect-src 'none'/,"catalog sub-compositions keep all browser network access blocked");
  assert(decorativeHtml.includes("data-catalog-local-assets")&&decorativeHtml.includes("assets/logo.svg"),"verified local files are served to fetch calls without browser network access");
  assert.equal(validateCatalogSlots(decorative.item,decorative.slots).valid,true,"decoration passes without factual data slots");
  const fullDocumentPath=`${decorativeCache}/compositions/full-document.html`;
  write(fullDocumentPath,'<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'"></head><body><div>Full document component</div></body></html>');
  // W791: the harness routes by the declared registry type (fail closed), so the fixture ships its registry-item.json like a real cache.
  const fullDocumentRegistryPath=`${decorativeCache}/registry-item.json`;
  write(fullDocumentRegistryPath,JSON.stringify({name:"full-document-component",type:"hyperframes:component",files:[{path:"full-document.html",target:"compositions/full-document.html",type:"hyperframes:snippet"}]}));
  const fullDocumentProject=createCatalogFixtureProject({root:temp,item:{id:"full-document-component",type:"component",itemHash:decorativeHash,version:"fixture",durationSec:4,flags:{},integratedTreatment:{dimensions:{width:640,height:360}}},slots:{timing:{durationSec:4}},brandTokens:{background:"#111318",foreground:"#f4f4f1"},installedFiles:[{path:"compositions/full-document.html",sourcePath:fullDocumentPath},{path:"registry-item.json",sourcePath:fullDocumentRegistryPath}]});
  const fixtureDocument=fs.readFileSync(path.join(fullDocumentProject,"index.html"),"utf8");
  assert.match(fixtureDocument,/connect-src 'none'/,"the fixture host continues to block all outbound connections");
  // W798b (SKILL.md "Keep it editable": the root holds only scene hosts): a pasted component lives in its own scene
  // sub-composition file (<template>), mounted from the root by a timed scene host; the original document is never nested.
  assert.equal((fixtureDocument.match(/<!doctype/gi)||[]).length,1,"the root never nests a second document");
  assert(!fixtureDocument.includes('data-composition-src="compositions/full-document.html"'),"the raw component file is not mounted directly");
  const sceneMount=/data-composition-src="(compositions\/[^"]+\.html)"/.exec((fixtureDocument.match(/<div\b[^>]*class="clip[^"]*"[^>]*>/)||[""])[0]);
  assert(sceneMount,"the root mounts the component through a timed scene host");
  const sceneDocument=fs.readFileSync(path.join(fullDocumentProject,sceneMount[1]),"utf8");
  assert(/<template\b/.test(sceneDocument)&&sceneDocument.includes("Full document component")&&!/<!doctype/i.test(sceneDocument),"the component markup is pasted inside the scene template without its source document");
  const factRows=[{label:"Verified value",value:1}];
  const carrier=validateCatalogSlots(decorative.item,{...decorative.slots,data:{sourceId:"source-one",claimKey:"claim-one",rows:factRows}},{claims:{"claim-one":{sourceId:"source-one",value:{rows:factRows}}},beatSourceIds:["source-one"],sourceIds:["source-one"],censusAsset:{evidenceSources:["source-one"]}});
  assert.equal(carrier.valid,false,"decorative catalog items are rejected as data carriers");

  const randomHash=crypto.createHash("sha256").update("random-fixture").digest("hex");
  const randomCache=`build/runtime/catalog-cache/random-spark@${randomHash}`;
  write(`${randomCache}/compositions/random-spark.html`,'<html><head></head><body><script>Math.random(); Date.now(); new Date(); performance.now();</script><div class="spark"></div></body></html>');
  const clockFields=deriveCatalogItemFields({row:{name:"clock-fixture",type:"component"},registryItem:{},files:[{path:"compositions/clock-fixture.html",text:"performance.now()"}],factualSafetyNotes:["Decorative treatment only."]});
  assert.equal(clockFields.flags.usesDateNow,true,"performance.now is treated as wall-clock use and receives the deterministic clock hook");
  const randomFixture=prepareCatalogFixtureSources({root:temp,item:{id:"random-spark",itemHash:randomHash,type:"component",durationSec:4,slots:[],factualSafetyNotes:["Decorative treatment only."],flags:{usesRandomUnseeded:true,usesDateNow:true}},registryItem:{files:[{target:"compositions/random-spark.html"}]},installedFiles:[{path:`${randomCache}/compositions/random-spark.html`}],sourceDirectory:path.join(temp,"build/runtime/catalog-fixtures/sources",randomHash.slice(0,16))});
  const deterministicHtml=fs.readFileSync(randomFixture.htmlFile,"utf8");
  assert(deterministicHtml.includes("data-catalog-determinism"));
  assert(deterministicHtml.includes("timeSource:'hf-seek'")&&deterministicHtml.includes("randomSource:'seeded-prng'"));
  assert(deterministicHtml.includes(String(Number.parseInt(randomHash.slice(0,8),16)>>>0)),"the deterministic hook seed is bound to the item hash");

  const classes=[
    ["missing asset","render-missing-asset"],
    ["composition timing invalid duration","render-composition-timing"],
    ["Check did not finish within its deadline (no progress for 120 s after Chrome was ready), while checking samples","render-composition-timing"],
    ["HyperFrames check failed before render (exit=null): spawnSync C:\\Program Files\\nodejs\\node.exe ETIMEDOUT","render-composition-timing"],
    ["Uncaught TypeError in script","render-script-error"],
    ["StaticGuard Invalid HyperFrame contract: Composition uses GSAP but no GSAP script is loaded","render-script-error"],
    ["text_occluded and content_overlap were reported by layout","render-layout-error"],
    ["missing_or_empty_sub_composition: data-composition-src target is not usable","render-missing-asset"],
    ["blank output", "render-blank"],
    ["blank output", "render-blank-by-design", {transparentOverlay:true}],
    ["GPU render failed (exit=1)","gpu-render-failed"],
    ["webgpu adapter unavailable","webgpu-unavailable"],
    ["network-asset-unlicensed","network-asset-unlicensed"],
    ["external-font-license-unverified","external-font-license-unverified"],
    ["non-deterministic frame hashes","non-deterministic-frames"],
    ["network-isolation-failed","network-isolation-failed"],
    ["residual placeholder text","residual-placeholder-text"],
    ["lint-process-failed","lint-process-failed"],
    ["frame-sampling-failed","frame-sampling-failed"],
    ["slot-contract-failed","slot-contract-failed"],
    ["catalog-cache-assets-over-total-limit","catalog-cache-asset-budget-exceeded"],
  ];
  for(const [message,expected,options] of classes)assert.equal(classifyCatalogFailure(message,options),expected,`failure class for ${message}`);
  let unlicensedRenderCalled=false;
  const failureRecord=await qualifyCatalogItem({root:temp,item:{id:"bad-asset",itemHash:decorativeHash,assetLocalization:{status:"failed",failures:[{class:"network-asset-unlicensed",reason:"asset license is missing"}]}},registryItem:{},installedFiles:[{path:"registry-item.json"}],implementationHash:"0".repeat(64),verifyFixture:async()=>{unlicensedRenderCalled=true;throw new Error("unlicensed item reached the render stage");}});
  assert.equal(failureRecord.status,"FAIL");
  assert.equal(failureRecord.failures[0].class,"network-asset-unlicensed");
  assert.equal(typeof failureRecord.failures[0].stderrTail,"string","every failure carries its exact stderr tail, including an empty tail for checks without stderr");
  assert.equal(unlicensedRenderCalled,false,"unlicensed remote assets fail before the CLI check or GPU render can fetch them");

  const sharp=(await import("sharp")).default;
  const transparentPng=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect x="0" y="0" width="16" height="32" fill="#000" fill-opacity="0.5"/></svg>')).png().toBuffer();
  const luma=await frameStats(transparentPng),alpha=await frameStats(transparentPng,{alphaOnly:true});
  assert.equal(luma.nonBlank,false,"a black overlay is blank by luma");
  assert.equal(alpha.nonBlank,true,"transparent overlays are judged on visible alpha");

  const overlayHash=crypto.createHash("sha256").update("transparent-overlay-fixture").digest("hex");
  const overlayCache=`build/runtime/catalog-cache/alpha-overlay@${overlayHash}`;
  write(`${overlayCache}/compositions/alpha-overlay.html`,'<html><head></head><body><div class="transparent-mark"></div></body></html>');
  const overlayProject=path.join(temp,"build/runtime/catalog-fixtures/projects/alpha-overlay-fixture");
  const overlayIndex='<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\' file: data:; connect-src \'none\'; font-src \'self\' file: data:"></head><body></body></html>';
  const {ffmpegPath}=resolveHyperframesBinaries();
  const renderBlack=output=>{
    fs.mkdirSync(path.dirname(output),{recursive:true});
    const result=spawnSync(ffmpegPath,["-hide_banner","-loglevel","error","-f","lavfi","-i","color=c=black:s=640x360:r=10:d=4","-an","-c:v","libx264","-pix_fmt","yuv420p","-y",output],{encoding:"utf8",timeout:60000,maxBuffer:1024*1024,shell:false,windowsHide:true});
    assert.equal(result.status,0,`fixture MP4 generation failed: ${result.stderr||result.error?.message||"unknown error"}`);
    return{gpu:true,browserGpu:true,bytes:fs.statSync(output).size};
  };
  const alphaOverlay=await qualifyCatalogItem({
    root:temp,
    item:{id:"alpha-overlay",itemHash:overlayHash,type:"component",durationSec:4,slots:[],factualSafetyNotes:["Decorative treatment only."],tags:["overlay"],category:["decorative overlay"],flags:{}},
    registryItem:{type:"hyperframes:component",files:[{target:"compositions/alpha-overlay.html"}]},
    installedFiles:[{path:`${overlayCache}/compositions/alpha-overlay.html`}],
    implementationHash:"0".repeat(64),
    verifyFixture:async({root})=>{
      fs.mkdirSync(overlayProject,{recursive:true});
      fs.writeFileSync(path.join(overlayProject,"index.html"),overlayIndex);
      // W791: the harness records how it mounted the item; this stand-in records the documented component paste.
      fs.writeFileSync(path.join(overlayProject,"catalog-mount.json"),JSON.stringify({registryType:"hyperframes:component",shape:"pasted-component"}));
      const output=path.join(overlayProject,"fixture.mp4");const rendered=renderBlack(output);
      return{status:"passed",fixtureProject:path.relative(root,overlayProject).replaceAll("\\","/"),renderPath:path.relative(root,output).replaceAll("\\","/"),renderBytes:rendered.bytes,gpu:true,browserGpu:true};
    },
    renderWrapper:({outputFile})=>renderBlack(outputFile),
    auditPage:async()=>({attemptedNetworkRequests:[],blockedRequests:[],cspViolations:[],fonts:[],leftovers:[],visibleTextCount:0,boundFixtureTextCount:0,decorativeConstants:[],alphaAudit:{nonBlank:true,alphaNonZeroPixels:12}}),
    lint:()=>({pass:true,reason:null}),
    // W771: hyperframes check and the visual review are separate gates, covered by test_w771_catalog_harness; stubbed here.
    check:()=>({pass:true,consoleErrors:[],layoutFindings:[]}),
    visualReview:async()=>({status:"PASS",checks:["F1","F3","F4"],reason:"fixture review stub"}),
    makeSheet:async()=>null,
  });
  assert.equal(alphaOverlay.status,"PASS",`transparent overlay pass uses alpha even when sampled MP4 frames are black: ${JSON.stringify(alphaOverlay.failures)}`);
  assert.equal(alphaOverlay.checks.render.blankJudge,"alpha");

  console.log("test_w751d_catalog_classes: PASS (decorative roles, licensed local assets, deterministic hooks, typed failures, alpha-aware overlays)");
}finally{
  try{removeTempDirSafe(temp,{allowedRoot:tempRootSetting});}catch(error){if(!/TEMP_CLEANUP_DEFERRED/.test(error.message))throw error;}
}
