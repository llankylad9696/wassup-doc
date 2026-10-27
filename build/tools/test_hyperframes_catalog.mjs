import { HYPERFRAMES_VERSION } from "./lib/hyperframes_version.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  applyGenericCatalogBindings, bindGenericCatalogItem, bindOrFallbackCatalogItem,
  bindStoryboardCatalogSelections, buildHyperFramesCatalogIndex, catalogItemAllowed,
  catalogEvidenceForBeat, createCatalogFixtureProject, createIntegratedFallback, genericFixtureCacheKey,
  rankCatalogForBeat, renderGenericCatalogFixture, validateAuthoredCatalogTransition,
  validateCatalogSlots,
} from "./lib/hyperframes_catalog.mjs";
import {installHyperFramesCatalogItem, resolveGenericCatalogEmission, verifyCatalogRegistryFiles} from "./lib/hyperframes_catalog.mjs";
import {createNetworkIsolatedHyperFramesCli, HYPERFRAMES_GPU_PROBE_ANCHOR, HYPERFRAMES_GPU_PROBE_TIMEOUT_MS} from "./lib/hyperframes_render_wrapper.mjs";
import {materializeGenericCatalogEmission, verifyGenericCatalogChapter, verifyMaterializedGenericCatalogEmission} from "./lib/generic_catalog_emission.mjs";
import {bindAuthoredCatalogSelections, formatStoryboardCatalog, promptFor} from "./creative_author_bridge.mjs";
import {checkHyperFramesRegistry, inspectHyperFramesRegistryWatch} from "./lib/hyperframes_registry_watch.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root=makeTestTempDir("w71-hyperframes-catalog-");
const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
const write=(relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:`${JSON.stringify(value,null,2)}\n`);return file;};
const read=relative=>JSON.parse(fs.readFileSync(path.join(root,relative),"utf8"));
const run=async()=>{
  const adopted={items:[{id:"source-panel",family:"document",whenToUse:"Present a source-bound archival document panel."},{id:"map-flow",family:"map",whenToUse:"Show a source-bound route."}]};
  const titanicProfile=JSON.parse(fs.readFileSync(path.resolve("research/channels/engineering-megaprojects/identity/channel_profile.json"),"utf8"));
  const titanicPolicy=titanicProfile.catalogPolicy;
  assert.deepEqual(titanicPolicy.allowCategories,["*"],"Titanic Works keeps the full catalog eligible by category");
  assert.deepEqual(titanicPolicy.avoidCategories,["product / UI showcase","video template"]);
  for(const itemId of ["glitch","rgb-glitch-text","chromatic-aberration-wipe","whip-pan-cut"])assert(titanicPolicy.avoidItems.includes(itemId),`Titanic Works must exclude ${itemId} by channel policy`);
  const adoptedProfile=JSON.parse(fs.readFileSync(path.resolve("build/config/hyperframes_catalog_adopted.json"),"utf8"));
  assert.deepEqual(new Set(titanicPolicy.preferItems),new Set(adoptedProfile.items.map(row=>row.id)),"Titanic Works preference list must track the complete W69 integrated set");
  const channelInitSource=fs.readFileSync(path.resolve("build/tools/channel_init.mjs"),"utf8");
  assert.match(channelInitSource,/catalogPolicy: \{ allowCategories: \["\*"\], avoidCategories: \[\], avoidItems: \[\], notes:/,"channel_init must use a neutral all-catalog bootstrap policy without a static preference list");
  assert.doesNotMatch(channelInitSource,/preferItems:/,"channel_init must not pin static preferred catalog items");
  const metadata=[
    {name:"source-panel",sourceCollection:"HeyGen HyperFrames registry / CLI catalog",sourceRecordType:"component",title:"Source Panel",category:["document / evidence"],description:"Source-bound archival document card",tags:["document","source"],fitClassification:"ADOPT"},
    {name:"social-post",sourceCollection:"HeyGen HyperFrames registry / CLI catalog",sourceRecordType:"block",title:"Social Post",category:["product / UI showcase"],description:"Mock UI social post template",tags:["social","mock-ui"]},
    {name:"whip-pan-cut",sourceCollection:"HeyGen HyperFrames registry / CLI catalog",sourceRecordType:"component",title:"Whip Pan Cut",category:["transition"],description:"A fast whip pan transition",tags:["whip-pan","transition"]},
    {name:"open-chart",sourceCollection:"HeyGen HyperFrames registry / CLI catalog",sourceRecordType:"block",title:"Open Chart",category:["data visualization"],description:"Animated source data chart",tags:["chart","data"],variableCount:4,durationSeconds:3,license:"MIT",licenseEvidence:"fixture metadata"},
  ];
  const registry=metadata.map(row=>({name:row.name,type:row.sourceRecordType,title:row.title,description:row.description,tags:row.tags||[],duration:row.durationSeconds}));
  const index=buildHyperFramesCatalogIndex({registryItems:registry,inventoryRecords:metadata,adopted,pinnedVersion:HYPERFRAMES_VERSION,now:new Date("2026-09-25T12:00:00Z")});
  assert.equal(index.counts.total,5,"four registry records and an integrated example port are indexed");
  assert.equal(index.counts.genericCatalogItems,3);
  assert.equal(index.items.find(row=>row.id==="open-chart").license,"MIT");
  assert(index.items.find(row=>row.id==="social-post").factualSafetyNotes.some(row=>row.includes("illustrative")));
  assert.deepEqual(index.items.find(row=>row.id==="open-chart").slots.map(row=>row.type).sort(),["data","timing"],"an inventory variable count without a declared content role does not create a text slot");
  const styleVariables=[{id:"accent",type:"enum",role:"style",default:"violet",options:[{value:"violet"},{value:"amber"}]},{id:"mood",type:"enum",role:"style",default:"calm",options:[{value:"calm"},{value:"bright"}]}];
  const roleIndex=buildHyperFramesCatalogIndex({registryItems:[{name:"aurora-drift-fixture",type:"component",title:"Aurora drift",description:"Decorative aurora lighting",tags:["aurora"],variables:styleVariables}],inventoryRecords:[],adopted:{items:[]},pinnedVersion:HYPERFRAMES_VERSION,now:new Date("2026-09-25T12:00:00Z")});
  assert.deepEqual(roleIndex.items[0].variables,styleVariables,"declared control ids, types, roles, defaults, and options stay in the index");
  assert.equal(roleIndex.items[0].slots.some(row=>row.type==="text"||row.type==="data"),false,"style enum controls never create content or factual-data slots");

  const profile={channel_id:"titanic-works",domain_strategy:"engineering-megaprojects",lookProfile:{palette:{signal:"#dca64b",ink:"#101319",paper:"#f5f2e8"},typography:{body:"Inter"}},catalogPolicy:{allowCategories:["*"],avoidCategories:["product / UI showcase"],avoidItems:["whip-pan-cut"],preferItems:["source-panel"],notes:"source-led channel"}};
  write("build/intelligence/channel_profile.json",profile);
  write("build/config/hyperframes_catalog_adopted.json",adopted);
  write("build/config/domain_strategies.json",{strategies:{"engineering-megaprojects":{treatments:{enabledTreatments:["source-panel","map-flow"]}}}});
  write("build/runtime/maintenance/hyperframes_catalog_index.json",index);
  assert.equal(catalogItemAllowed(index.items.find(row=>row.id==="social-post"),profile.catalogPolicy),false);
  const ranked=rankCatalogForBeat(index,{profile,beat:{cue:"source data chart",sectionName:"body"},standards:{variation:{features:["different treatment"]}},history:{itemCounts:{"source-panel":4}},searchCatalogFn:()=>({tier:"words",results:[]})});
  assert(ranked.every(row=>row.rankSource==="fallback:word-overlap"),"an empty official shortlist keeps the prior scorer only as a labelled fallback");
  assert.equal(ranked.length,index.items.length,"ranking retains disallowed entries in the full catalog list");
  assert.equal(ranked[0].tier,"integrated","integrated items lead the ranking");
  assert(ranked.some(row=>row.id==="open-chart"&&row.tier==="catalog"&&row.allowed),"eligible generic catalog items reach the storyboard author");
  assert(ranked.some(row=>row.id==="social-post"&&!row.allowed),"channel exclusions stay visible as policy metadata");
  const scaffold={episode:"EP900",domainStrategy:"engineering-megaprojects",beats:[{id:"beat-01",cue:"source data chart",visual_intent:"compare cited source data",media:{mediaType:"designed",allocationId:"alloc-1"}}]};
  const catalogPrompt=formatStoryboardCatalog(root,scaffold);
  assert.match(catalogPrompt,/RANKED FOR BEAT beat-01:[\s\S]*open-chart \[catalog/,"actual Opus storyboard prompt must expose ranked non-integrated catalog items per beat");
  assert.match(catalogPrompt,/COMPLETE VIDEO-RANKED INDEX \(all 5 items\)/,"actual Opus prompt must include the complete catalog, not only integrated ports");
  const prompt=promptFor({creativeAuthorTask:"creative-storyboard-intent-draft",episode:"EP900",stage:"S21",purpose:"fixture storyboard"},[{path:"build/storyboard/outer_supervisor_scaffold.json",sha256:"fixture",content:JSON.stringify(scaffold)}],null,root);
  assert.match(prompt,/"catalogItemId":"exact allowed tier=catalog registry item id or null"/,"storyboard response contract must allow generic catalog choices");
  assert.match(prompt,/"catalogSlots"/,"generic catalog choices must declare typed slot values for the binder");

  const component=`<section style="color:var(--brand-accent, #dca64b)"><h1 data-hf-slot="text:title">old</h1><img data-hf-slot="image:photo"></section>`;
  const bound=applyGenericCatalogBindings(component,{slots:{text:{title:"North Ridge"},image:{photo:"assets/reviewed.jpg"}},brandTokens:{accent:"#1a2b3c"}});
  assert(bound.html.includes("North Ridge")&&bound.html.includes("assets/reviewed.jpg")&&bound.html.includes("#1a2b3c"));
  assert.throws(()=>applyGenericCatalogBindings(component,{slots:{text:{title:"North Ridge"}},brandTokens:{accent:"#1a2b3c"}}),/registry image slot photo has no bound value/);

  const item=index.items.find(row=>row.id==="open-chart");
  const itemSlots={text:{title:"Verified totals"},data:{sourceId:"SRC-1",claimKey:"series",rows:[{sourceId:"SRC-1",label:"A",value:3}]},timing:{startSec:0,durationSec:5}};
  const brandTokens={accent:"#dca64b",background:"#101319",foreground:"#f5f2e8",fontFamily:"Inter, sans-serif"};
  const catalogHtml=`<main><h1 data-hf-slot="text:title"></h1><div data-hf-slot="data:rows"></div><script src="open-chart.js"></script></main>`;
  const catalogScript="window.catalogFixture = true;\n";
  assert.equal(validateCatalogSlots(item,itemSlots).valid,false,"unbound chart values and text cannot pass generic slot validation");
  write("scripts/EP900/beats.json",{beats:[{id:"beat-01",sourceIds:["SRC-1"],onScreenText:["Verified totals"],claims:{series:[{sourceId:"SRC-1",label:"A",value:3}]}}]});
  write("scripts/EP900/sources.json",{sources:[{id:"SRC-1",title:"Reviewed source",claimText:"The cited record reports one verified value."}]});
  const reviewedAssetPath=path.join(root,"assets/reviewed.jpg");fs.mkdirSync(path.dirname(reviewedAssetPath),{recursive:true});fs.writeFileSync(reviewedAssetPath,Buffer.from("reviewed fixture asset"));
  const catalogCensus={allocations:[{allocationId:"alloc-1",beatId:"beat-01",selectedFile:"assets/reviewed.jpg",status:"ready"}],items:[{allocationId:"alloc-1",status:"ready",evidenceSources:["SRC-1"],selected:{file:"assets/reviewed.jpg",fileSha256:sha(fs.readFileSync(reviewedAssetPath))}}]};
  const evidenceBinding=catalogEvidenceForBeat({root,episode:"EP900",beatId:"beat-01",allocationId:"alloc-1",census:catalogCensus});
  assert(evidenceBinding,"fixture binds the canonical script claim, source id, and census allocation");
  assert.equal(validateCatalogSlots(item,{...itemSlots,data:{...itemSlots.data,sourceId:"INVENTED-SOURCE"}},evidenceBinding).valid,false,"invented chart source ids are rejected");
  assert.equal(validateCatalogSlots(item,{...itemSlots,data:{...itemSlots.data,rows:[{sourceId:"SRC-1",label:"A",value:999}]}},evidenceBinding).valid,false,"chart values must match the exact reviewed claim, not just its source id");
  assert.equal(validateCatalogSlots(item,{...itemSlots,text:{title:"Invented claim"}},evidenceBinding).valid,false,"generic text slots cannot introduce unreviewed factual copy");
  assert.equal(validateCatalogSlots(item,{...itemSlots,image:{file:"assets/unrelated.jpg",sha256:"a".repeat(64)}},evidenceBinding).valid,false,"generic image slots must use the beat's exact current census asset");
  const decorativeItem={...item,factualSafetyNotes:["Decorative treatment only — never use as factual evidence."]};
  assert.equal(validateCatalogSlots(decorativeItem,{...itemSlots,data:{...itemSlots.data,claim:"invented fact"}},evidenceBinding).valid,false,"decorative-only items cannot carry factual claims");
  write("build/config/hyperframes_registry_hashes.json",{schemaVersion:1,pinnedHyperFramesVersion:HYPERFRAMES_VERSION,items:{"open-chart":{itemVersion:item.version,hyperframesVersion:HYPERFRAMES_VERSION,files:{"compositions/components/open-chart.html":sha(Buffer.from(catalogHtml)),"compositions/components/open-chart.js":sha(Buffer.from(catalogScript))}}}});
  const installedFiles=[];let installCalls=0,renderCalls=0;
  const install=async()=>{installCalls++;for(const [relative,contents] of [["compositions/components/open-chart.html",catalogHtml],["compositions/components/open-chart.js",catalogScript]]){const file=write(relative,contents);installedFiles.push({path:relative,sha256:sha(fs.readFileSync(file))});}return{status:"installed",files:installedFiles};};
  const verifyFixture=async({item,slots,brandTokens,installed,fixtureCacheKey})=>{renderCalls++;assert.equal(installed.status,"installed");const result=applyGenericCatalogBindings(catalogHtml,{slots,brandTokens});assert(result.boundSlots.includes("text"));const render=write(`build/runtime/catalog-fixtures/${fixtureCacheKey}.mp4`,Buffer.alloc(2048,7));return{status:"passed",cacheKey:fixtureCacheKey,renderPath:path.relative(root,render).replaceAll("\\","/"),renderSha256:sha(fs.readFileSync(render)),renderBytes:2048,gpu:true};};
  const binding=await bindGenericCatalogItem({root,item,slots:itemSlots,evidenceBinding,brandTokens,install,verifyFixture});
  assert.equal(binding.fixtureStatus,"passed");assert.equal(installCalls,1);assert.equal(renderCalls,1);
  write("registry-item.json",{name:item.id,type:"hyperframes:component",duration:5,dimensions:{width:1920,height:1080},variables:[],files:[{target:"compositions/components/open-chart.html"},{target:"compositions/components/open-chart.js"}]});
  const fixtureFiles=[...binding.installedFiles,{path:"registry-item.json",sourcePath:"registry-item.json"}];
  const catalogProject=createCatalogFixtureProject({root,item,slots:itemSlots,brandTokens,installedFiles:fixtureFiles});
  const catalogProjectHtml=fs.readFileSync(path.join(catalogProject,"index.html"),"utf8");
  assert.match(catalogProjectHtml,/Content-Security-Policy[\s\S]*connect-src 'none'[\s\S]*font-src 'self' file: data:/,"catalog fixture HTML blocks external requests and permits only cached local fonts");
  let fixtureIsolation=null;
  renderGenericCatalogFixture({root,projectDir:catalogProject,outputFile:path.join(catalogProject,"fixture.mp4"),renderWrapper:options=>{fixtureIsolation=options.networkIsolation;return{gpu:true};}});
  assert.equal(fixtureIsolation,"csp-enforced");
  const boundCatalogItem={id:item.id,version:item.version,tier:"catalog",slots:itemSlots,fixtureCacheKey:binding.fixtureCacheKey,fixtureStatus:"passed",installedFiles:binding.installedFiles,brandTokens};
  const emission=resolveGenericCatalogEmission({root,media:{catalogItem:boundCatalogItem}});
  assert.equal(emission.relativeFile,"compositions/components/open-chart.html","renderer receives the pinned generic composition file");
  const episodeOutput=path.join(root,"videos/EP900"), chapterOutput=path.join(episodeOutput,"chapters/ch0");fs.mkdirSync(chapterOutput,{recursive:true});
  const materialized=materializeGenericCatalogEmission({root,media:{catalogItem:boundCatalogItem},episodeRoot:episodeOutput,chapterDir:chapterOutput,beatId:"beat-01",startSec:0,durationSec:5,absoluteStartSec:0,absoluteEndSec:5});
  assert.match(materialized.markup,/data-generic-catalog="true"[\s\S]*sandbox="allow-scripts"/);
  assert.doesNotMatch(materialized.markup,/allow-same-origin/,"catalog scripts run in an opaque sandboxed frame");
  const generatedHtml=fs.readFileSync(materialized.emittedHtml,"utf8");
  assert.match(generatedHtml,/connect-src 'none'/,"final catalog document blocks external connection egress");
  assert.match(generatedHtml,/font-src 'self' data:/,"catalog render can load local cached fonts only");
  const storyboard={episode:"EP900",beats:[{id:"beat-01",timelineStartSec:0,timelineEndSec:5,media:{catalogItem:boundCatalogItem}}]};
  write("build/storyboard/final.json",storyboard);write("videos/EP900/chapters/manifest.json",[{id:"ch0",start:0,dur:5,file:"ch0/index.html"}]);
  write("videos/EP900/chapters/ch0/index.html",`<!doctype html><html><head></head><body>${materialized.markup}</body></html>`);
  assert.equal(verifyGenericCatalogChapter({root,chapterDir:chapterOutput,episodeRoot:episodeOutput,storyboard}).verified,1,"final chapter verification binds the iframe to its locked storyboard beat");
  assert.equal(verifyMaterializedGenericCatalogEmission({root,media:{catalogItem:boundCatalogItem},episodeRoot:episodeOutput,chapterDir:chapterOutput,beatId:"beat-01",src:materialized.src}).status,"verified");
  const emittedScript=path.join(path.dirname(materialized.emittedHtml),"open-chart.js"),emittedScriptBytes=fs.readFileSync(emittedScript);fs.writeFileSync(emittedScript,"window.tampered = true;\n");
  assert.throws(()=>verifyMaterializedGenericCatalogEmission({root,media:{catalogItem:boundCatalogItem},episodeRoot:episodeOutput,chapterDir:chapterOutput,beatId:"beat-01",src:materialized.src}),/pinned hash/,"every copied registry script is rehashed before final render");
  fs.writeFileSync(emittedScript,emittedScriptBytes);
  const emittedBytes=fs.readFileSync(materialized.emittedHtml);fs.writeFileSync(materialized.emittedHtml,Buffer.from("tampered final catalog HTML"));
  assert.throws(()=>verifyMaterializedGenericCatalogEmission({root,media:{catalogItem:boundCatalogItem},episodeRoot:episodeOutput,chapterDir:chapterOutput,beatId:"beat-01",src:materialized.src}),/differs from the current pinned source/);
  fs.writeFileSync(materialized.emittedHtml,emittedBytes);
  const catalogSource=path.join(root,emission.relativeFile),catalogSourceBytes=fs.readFileSync(catalogSource);
  fs.writeFileSync(catalogSource,Buffer.from("tampered registry source"));
  assert.throws(()=>resolveGenericCatalogEmission({root,media:{catalogItem:boundCatalogItem}}),/content hash differs/);
  fs.writeFileSync(catalogSource,catalogSourceBytes);
  const cached=await bindGenericCatalogItem({root,item,slots:itemSlots,evidenceBinding,brandTokens,install,verifyFixture});
  assert.equal(cached.fixtureStatus,"passed");assert.equal(installCalls,1,"verified fixture cache avoids a duplicate install");assert.equal(renderCalls,1,"verified fixture cache avoids a duplicate GPU render");
  assert.notEqual(genericFixtureCacheKey(item,brandTokens),genericFixtureCacheKey(item,{...brandTokens,accent:"#ffffff"}),"brand-token changes invalidate the fixture cache");
  assert.notEqual(genericFixtureCacheKey(item,brandTokens,itemSlots),genericFixtureCacheKey(item,brandTokens,{...itemSlots,text:{title:"Different beat"}}),"different factual slot values cannot reuse another beat's fixture proof");
  const generatorSource=fs.readFileSync(path.resolve("build/gen.mjs"),"utf8");
  assert.match(generatorSource,/resolveGenericCatalogEmission|materializeGenericCatalogEmission/,"gen.mjs must consume and emit verified generic catalog choices into final chapters");
  const renderPlanSchema=JSON.parse(fs.readFileSync(path.resolve("build/schemas/render_plan.schema.json"),"utf8"));
  assert(renderPlanSchema.properties.catalogEmissions.items.required.includes("emittedHtmlSha256"),"render plan records verified final catalog file hashes");
  assert(renderPlanSchema.properties.elements.items.properties.catalogFixtureCacheKey,"render plan elements bind catalog clips to their verified fixture cache key");

  const genericIntent={schemaVersion:1,episode:"EP900",summary:"Use a source data graphic only when its bound evidence and item contract support the beat.",beats:[{beatId:"beat-01",treatment:{catalogItemId:"open-chart",catalogReason:"A cited time series clarifies the engineering comparison.",catalogSlots:itemSlots}}]};
  const genericScaffold={episode:"EP900",domainStrategy:"engineering-megaprojects",beats:[{id:"beat-01",cue:"source data chart",media:{mediaType:"designed",allocationId:"alloc-1",catalogTreatmentParamsById:{"source-panel":{title:"Verified source panel"}}}}]};
  const genericScaffoldWithClaims={...genericScaffold,beats:[{...genericScaffold.beats[0],media:{...genericScaffold.beats[0].media,allocationId:"alloc-1"}}]};
  const authoredBinding=await bindAuthoredCatalogSelections({intent:genericIntent,scaffold:genericScaffoldWithClaims,census:catalogCensus,root,install,verifyFixture});
  assert.equal(authoredBinding.bindings[0].status,"bound","production storyboard binding must install or reuse and fixture-verify a generic catalog choice");
  assert.equal(authoredBinding.scaffold.beats[0].media.catalogBinding.itemVersion,item.version);
  assert.equal(authoredBinding.intent.beats[0].treatment.catalogItemId,"open-chart");

  const fallbackMedia={catalogTreatmentId:"source-panel"};
  const fallback=await bindOrFallbackCatalogItem({root,item,slots:{},brandTokens,install,verifyFixture, fallbackMedia,integratedItems:[{id:"source-panel",tier:"integrated"}]});
  assert.equal(fallback.status,"fallback-to-integrated");assert.equal(fallback.fallback.fallbackItemId,"source-panel");
  assert.throws(()=>createIntegratedFallback({selectedItemId:"open-chart",reason:"bad",media:{},integratedItems:[]}),/catalog-fallback-unavailable/);

  const selectedStoryboard={episode:"EP900",beats:[{id:"beat-01",cue:"source data chart",media:{mediaType:"designed"},creativeIntent:{catalogItemId:"open-chart",catalogReason:"A cited time series clarifies the engineering comparison."}}]};
  const selected=bindStoryboardCatalogSelections({storyboard:selectedStoryboard,index,profile,standards:{},history:{},bindings:{"beat-01:open-chart":binding}});
  assert.equal(selected.selections[0].tier,"catalog");assert.equal(selected.storyboard.beats[0].media.catalogItem.fixtureStatus,"passed");
  assert.throws(()=>bindStoryboardCatalogSelections({storyboard:selectedStoryboard,index,profile,bindings:{}}),/has not been bound and fixture-verified/);
  const automatic=()=>validateAuthoredCatalogTransition({item:index.items.find(row=>row.id==="whip-pan-cut"),policy:profile.catalogPolicy,reason:"A specific seam explains this movement across the old bridge.",source:"automatic-renderer"});
  assert.throws(automatic,/renderer-scheduled or automatic transitions are forbidden/);
  assert.throws(()=>validateAuthoredCatalogTransition({item:index.items.find(row=>row.id==="whip-pan-cut"),policy:profile.catalogPolicy,reason:"A specific seam explains this movement across the old bridge."}),/excluded by this channel policy/);
  assert.equal(validateAuthoredCatalogTransition({item:index.items.find(row=>row.id==="source-panel"),policy:profile.catalogPolicy,reason:"The authored seam marks the shift from original plans to present-day structure."}).allowed,true);

  const policy={domains:{hyperframesRegistry:{maxAgeSeconds:86400,pinnedVersion:HYPERFRAMES_VERSION,autoAdopt:false,baselineInventoryFile:"build/fixtures/orders/W63/catalog_inventory.json",adoptedTreatmentsFile:"build/config/hyperframes_catalog_adopted.json",inventoryFile:"build/runtime/maintenance/hyperframes_registry_inventory.json",indexFile:"build/config/hyperframes_catalog_index.json",reviewFile:"build/runtime/maintenance/hyperframes_registry_review.json"}}};
  write("package.json",{devDependencies:{hyperframes:HYPERFRAMES_VERSION}});write("node_modules/hyperframes/package.json",{version:HYPERFRAMES_VERSION,bin:{hyperframes:"bin/hyperframes.mjs"}});write("node_modules/hyperframes/bin/hyperframes.mjs","fixture");
  const browserLaunchAnchor="args: withHyperframesBrowserMarker(options.args),";
  const fakeBundle=`${browserLaunchAnchor}\n${browserLaunchAnchor}\n${HYPERFRAMES_GPU_PROBE_ANCHOR}\n`;
  write("node_modules/hyperframes/dist/cli.js",fakeBundle);
  const isolatedCli=createNetworkIsolatedHyperFramesCli(root);
  const isolatedCliSource=fs.readFileSync(path.resolve(path.dirname(isolatedCli.cli),"../dist/cli.js"),"utf8");
  assert.match(isolatedCliSource,/--host-resolver-rules=MAP \* ~NOTFOUND/);
  assert.match(isolatedCliSource,/--proxy-server=http:\/\/127\.0\.0\.1:9/);
  assert.match(isolatedCliSource,/--proxy-bypass-list=localhost;127\.0\.0\.1;\[::1\]/);
  assert.match(isolatedCliSource,/--disable-webrtc/);
  assert.match(isolatedCliSource,/--force_high_performance_gpu/,"the isolated CLI's Chrome renders on the high-performance GPU (NVIDIA), leaving the Iris for Quick Sync encoding");
  assert.ok(isolatedCliSource.includes(`var GPU_PROBE_TIMEOUT_MS2 = ${HYPERFRAMES_GPU_PROBE_TIMEOUT_MS};`)&&!isolatedCliSource.includes(HYPERFRAMES_GPU_PROBE_ANCHOR),"the isolated CLI gives the hardware encoder probe its measured Quick Sync start-up budget");
  write("node_modules/hyperframes/dist/cli.js",`${browserLaunchAnchor}\n${browserLaunchAnchor}\n`);
  assert.throws(()=>createNetworkIsolatedHyperFramesCli(root),/GPU encoder probe timeout anchor/,"a HyperFrames bundle without the probe anchor fails closed");
  write("node_modules/hyperframes/dist/cli.js",fakeBundle);
  const unpinnedManifest=read("build/config/hyperframes_registry_hashes.json");delete unpinnedManifest.items["open-chart"];write("build/config/hyperframes_registry_hashes.json",unpinnedManifest);
  let catalogAddCalled=false;
  await assert.rejects(()=>installHyperFramesCatalogItem({root,item,run:()=>{catalogAddCalled=true;return{status:0,stdout:"{}",stderr:""};}}),/no immutable registry file hashes/);
  assert.equal(catalogAddCalled,false,"unhashed registry content is refused before the install/add command executes");
  write("build/config/hyperframes_registry_hashes.json",{schemaVersion:1,pinnedHyperFramesVersion:HYPERFRAMES_VERSION,items:{"open-chart":{itemVersion:item.version,hyperframesVersion:HYPERFRAMES_VERSION,files:{"compositions/components/open-chart.html":sha(Buffer.from(catalogHtml)),"compositions/components/open-chart.js":sha(Buffer.from(catalogScript))}}}});
  let installEnvironment=null;
  const installedNoScripts=await installHyperFramesCatalogItem({root,item,run:(_executable,_args,options)=>{installEnvironment=options.env;return{status:0,stdout:JSON.stringify({filesWritten:["compositions/components/open-chart.html","compositions/components/open-chart.js"]}),stderr:""};}});
  assert.equal(installedNoScripts.status,"installed");
  assert.equal(installEnvironment.npm_config_ignore_scripts,"true","catalog installation never runs package install scripts");
  assert.equal(installEnvironment.npm_config_offline,"true","catalog installation cannot resolve or fetch packages over the network");
  const renderChapterSource=fs.readFileSync(path.resolve("build/tools/render_chapter.mjs"),"utf8");
  assert.match(renderChapterSource,/verifyGenericCatalogChapter/);
  assert.match(renderChapterSource,/createNetworkIsolatedHyperFramesCli/);
  assert.match(renderChapterSource,/runHyperFrames\(d,\s*\["check"/);
  write("build/fixtures/orders/W63/catalog_inventory.json",{pinnedHyperFramesVersion:HYPERFRAMES_VERSION,records:metadata});write("build/config/hyperframes_catalog_adopted.json",{items:adopted.items});
  const catalogIndexForWatch={...index,items:index.items.map(item=>{
    const source=registry.find(row=>row.name===item.id);
    return source?{...item,registryIdentityHash:sha(JSON.stringify({name:source.name,type:source.type,title:source.title||source.name,description:source.description||"",tags:source.tags||[],dimensions:source.dimensions||null,duration:source.duration??null}))}:item;
  })};
  write(policy.domains.hyperframesRegistry.indexFile,catalogIndexForWatch);
  const indexBeforeWatch=fs.readFileSync(path.join(root,policy.domains.hyperframesRegistry.indexFile));
  const watched=checkHyperFramesRegistry({root,policy,now:new Date("2026-09-25T13:00:00Z"),runHyperFrames:()=>({status:0,stdout:JSON.stringify(registry),stderr:""})});
  assert.equal(watched.indexCount,registry.length,"watch reports the live registry inventory count");
  assert.deepEqual(fs.readFileSync(path.join(root,policy.domains.hyperframesRegistry.indexFile)),indexBeforeWatch,"watch checks but never writes the index owned by build_catalog_index.mjs");
  assert.equal(read(policy.domains.hyperframesRegistry.indexFile).counts.total,5,"the prebuilt index still includes the integrated example port");
  assert.equal(inspectHyperFramesRegistryWatch({root,policy,now:new Date("2026-09-25T13:01:00Z")}).fresh,true);
  console.log("test_hyperframes_catalog: PASS (complete index, per-channel policy, generic binding/cache, fail-closed fallback, authored transitions, mocked daily registry)");
};

try{await run();}finally{removeTempDirSafe(root);}
