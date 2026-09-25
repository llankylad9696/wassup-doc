import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  applyGenericCatalogBindings, bindGenericCatalogItem, bindOrFallbackCatalogItem,
  bindStoryboardCatalogSelections, buildHyperFramesCatalogIndex, catalogItemAllowed,
  createIntegratedFallback, genericFixtureCacheKey, rankCatalogForBeat,
  validateAuthoredCatalogTransition,
} from "./lib/hyperframes_catalog.mjs";
import {bindAuthoredCatalogSelections, formatStoryboardCatalog, promptFor} from "./creative_author_bridge.mjs";
import {checkHyperFramesRegistry, inspectHyperFramesRegistryWatch} from "./lib/hyperframes_registry_watch.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"w71-hyperframes-catalog-"));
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
  assert.match(channelInitSource,/catalogPolicy: \{ allowCategories: \["\*"\], avoidCategories: \[\], avoidItems: \[\], preferItems: \[\]/,"channel_init must use a neutral all-catalog bootstrap policy");
  const metadata=[
    {name:"source-panel",sourceCollection:"HeyGen HyperFrames registry / CLI catalog",sourceRecordType:"component",title:"Source Panel",category:["document / evidence"],description:"Source-bound archival document card",tags:["document","source"],fitClassification:"ADOPT"},
    {name:"social-post",sourceCollection:"HeyGen HyperFrames registry / CLI catalog",sourceRecordType:"block",title:"Social Post",category:["product / UI showcase"],description:"Mock UI social post template",tags:["social","mock-ui"]},
    {name:"whip-pan-cut",sourceCollection:"HeyGen HyperFrames registry / CLI catalog",sourceRecordType:"component",title:"Whip Pan Cut",category:["transition"],description:"A fast whip pan transition",tags:["whip-pan","transition"]},
    {name:"open-chart",sourceCollection:"HeyGen HyperFrames registry / CLI catalog",sourceRecordType:"block",title:"Open Chart",category:["data visualization"],description:"Animated source data chart",tags:["chart","data"],variableCount:4,durationSeconds:3,license:"MIT",licenseEvidence:"fixture metadata"},
  ];
  const registry=metadata.map(row=>({name:row.name,type:row.sourceRecordType,title:row.title,description:row.description,tags:row.tags||[],duration:row.durationSeconds}));
  const index=buildHyperFramesCatalogIndex({registryItems:registry,inventoryRecords:metadata,adopted,pinnedVersion:"0.8.67",now:new Date("2026-09-25T12:00:00Z")});
  assert.equal(index.counts.total,5,"four registry records and an integrated example port are indexed");
  assert.equal(index.counts.genericCatalogItems,3);
  assert.equal(index.items.find(row=>row.id==="open-chart").license,"MIT");
  assert(index.items.find(row=>row.id==="social-post").factualSafetyNotes.some(row=>row.includes("illustrative")));
  assert.deepEqual(index.items.find(row=>row.id==="open-chart").slots.map(row=>row.type).sort(),["data","text","timing"]);

  const profile={channel_id:"titanic-works",domain_strategy:"engineering-megaprojects",lookProfile:{palette:{signal:"#dca64b",ink:"#101319",paper:"#f5f2e8"},typography:{body:"Inter"}},catalogPolicy:{allowCategories:["*"],avoidCategories:["product / UI showcase"],avoidItems:["whip-pan-cut"],preferItems:["source-panel"],notes:"source-led channel"}};
  write("build/intelligence/channel_profile.json",profile);
  write("build/config/hyperframes_catalog_adopted.json",adopted);
  write("build/config/domain_strategies.json",{strategies:{"engineering-megaprojects":{treatments:{enabledTreatments:["source-panel","map-flow"]}}}});
  write("build/runtime/maintenance/hyperframes_catalog_index.json",index);
  assert.equal(catalogItemAllowed(index.items.find(row=>row.id==="social-post"),profile.catalogPolicy),false);
  const ranked=rankCatalogForBeat(index,{profile,beat:{cue:"source data chart",sectionName:"body"},standards:{variation:{features:["different treatment"]}},history:{itemCounts:{"source-panel":4}}});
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
  const itemSlots={text:{title:"Verified totals"},data:{sourceId:"SRC-1",rows:[{label:"A",value:3}]},timing:{startSec:0,durationSec:5}};
  const brandTokens={accent:"#dca64b",background:"#101319",foreground:"#f5f2e8",fontFamily:"Inter, sans-serif"};
  const catalogHtml=`<main><h1 data-hf-slot="text:title"></h1><div data-hf-slot="data:rows"></div></main>`;
  const installedFiles=[];let installCalls=0,renderCalls=0;
  const install=async()=>{installCalls++;const file=write("compositions/components/open-chart.html",catalogHtml);installedFiles.push({path:"compositions/components/open-chart.html",sha256:sha(fs.readFileSync(file))});return{status:"installed",files:installedFiles};};
  const verifyFixture=async({item,slots,brandTokens,installed,fixtureCacheKey})=>{renderCalls++;assert.equal(installed.status,"installed");const result=applyGenericCatalogBindings(catalogHtml,{slots,brandTokens});assert(result.boundSlots.includes("text"));const render=write(`build/runtime/catalog-fixtures/${fixtureCacheKey}.mp4`,Buffer.alloc(2048,7));return{status:"passed",cacheKey:fixtureCacheKey,renderPath:path.relative(root,render).replaceAll("\\","/"),renderSha256:sha(fs.readFileSync(render)),renderBytes:2048,gpu:true};};
  const binding=await bindGenericCatalogItem({root,item,slots:itemSlots,brandTokens,install,verifyFixture});
  assert.equal(binding.fixtureStatus,"passed");assert.equal(installCalls,1);assert.equal(renderCalls,1);
  const cached=await bindGenericCatalogItem({root,item,slots:itemSlots,brandTokens,install,verifyFixture});
  assert.equal(cached.fixtureStatus,"passed");assert.equal(installCalls,1,"verified fixture cache avoids a duplicate install");assert.equal(renderCalls,1,"verified fixture cache avoids a duplicate GPU render");
  assert.notEqual(genericFixtureCacheKey(item,brandTokens),genericFixtureCacheKey(item,{...brandTokens,accent:"#ffffff"}),"brand-token changes invalidate the fixture cache");

  const genericIntent={schemaVersion:1,episode:"EP900",summary:"Use a source data graphic only when its bound evidence and item contract support the beat.",beats:[{beatId:"beat-01",treatment:{catalogItemId:"open-chart",catalogReason:"A cited time series clarifies the engineering comparison.",catalogSlots:itemSlots}}]};
  const genericScaffold={episode:"EP900",domainStrategy:"engineering-megaprojects",beats:[{id:"beat-01",cue:"source data chart",media:{mediaType:"designed",allocationId:"alloc-1",catalogTreatmentParamsById:{"source-panel":{title:"Verified source panel"}}}}]};
  const authoredBinding=await bindAuthoredCatalogSelections({intent:genericIntent,scaffold:genericScaffold,root,install,verifyFixture});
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

  const policy={domains:{hyperframesRegistry:{maxAgeSeconds:86400,pinnedVersion:"0.8.67",autoAdopt:false,baselineInventoryFile:"plan/orders/W63/catalog_inventory.json",adoptedTreatmentsFile:"build/config/hyperframes_catalog_adopted.json",inventoryFile:"build/runtime/maintenance/hyperframes_registry_inventory.json",indexFile:"build/runtime/maintenance/hyperframes_catalog_index.json",reviewFile:"build/runtime/maintenance/hyperframes_registry_review.json"}}};
  write("package.json",{devDependencies:{hyperframes:"0.8.67"}});write("node_modules/hyperframes/package.json",{version:"0.8.67",bin:{hyperframes:"bin/hyperframes.mjs"}});write("node_modules/hyperframes/bin/hyperframes.mjs","fixture");
  write("plan/orders/W63/catalog_inventory.json",{pinnedHyperFramesVersion:"0.8.67",records:metadata});write("build/config/hyperframes_catalog_adopted.json",{items:adopted.items});
  const watched=checkHyperFramesRegistry({root,policy,now:new Date("2026-09-25T13:00:00Z"),runHyperFrames:()=>({status:0,stdout:JSON.stringify(registry),stderr:""})});
  assert.equal(watched.indexCount,5);assert.equal(read(policy.domains.hyperframesRegistry.indexFile).counts.total,5);
  assert.equal(inspectHyperFramesRegistryWatch({root,policy,now:new Date("2026-09-25T13:01:00Z")}).fresh,true);
  console.log("test_hyperframes_catalog: PASS (complete index, per-channel policy, generic binding/cache, fail-closed fallback, authored transitions, mocked daily registry)");
};

try{await run();}finally{fs.rmSync(root,{recursive:true,force:true});}
