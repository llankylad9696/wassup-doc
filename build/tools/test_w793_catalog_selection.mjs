#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {makeTestTempDir} from "./lib/test_temp.mjs";
import {catalogQueryForUnit,searchCatalog} from "./lib/catalog_intent_search.mjs";
import {rankCatalogForBeat} from "./lib/hyperframes_catalog.mjs";
import {buildCatalogVariableValues,materializeGenericCatalogEmission,registryComponentMarkup,verifyMaterializedGenericCatalogEmission} from "./lib/generic_catalog_emission.mjs";
import {skillSections} from "./lib/official_skill_sections.mjs";
import {p07CatalogReuseIdentity} from "./p07_allocate.mjs";

const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
const fixtureDir=path.join(path.dirname(fileURLToPath(import.meta.url)),"fixtures","w793");
const blockRecipe=JSON.parse(fs.readFileSync(path.join(fixtureDir,"add-block-ai-answer-rank.json"),"utf8"));
const componentRecipe=JSON.parse(fs.readFileSync(path.join(fixtureDir,"add-component-agent-cursor.json"),"utf8"));
const emptyComponentRecipe=JSON.parse(fs.readFileSync(path.join(fixtureDir,"add-component-animated-bar-chart.json"),"utf8"));
const roots=[];
function rootFor(prefix){const root=makeTestTempDir(prefix);roots.push(root);return root;}
function write(root,relative,contents){const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,contents);return file;}
function searchRoot(root,{onDevice=true}={}){
  write(root,"build/config/catalog_search_policy.json",JSON.stringify({schemaVersion:1,onDevice,sendSearchMissReports:false,maxResultsPerQuery:24}));
  write(root,"build/config/hyperframes_registry_hashes.json",JSON.stringify({schemaVersion:1,pinnedHyperFramesVersion:"0.8.200",items:{}}));
  write(root,"node_modules/hyperframes/package.json",JSON.stringify({version:"0.8.200",bin:{hyperframes:"bin/hyperframes.mjs"}}));
}
function decodeHtml(value){return value.replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&amp;/g,"&");}
function attrs(markup){const tag=/<[a-z][^>]*>/i.exec(markup)?.[0]||"",out={};for(const match of tag.matchAll(/([\w-]+)=(?:"([^"]*)"|'([^']*)')/g))out[match[1]]=decodeHtml(match[2]??match[3]??"");return out;}

const cleanQuery=catalogQueryForUnit({visualIntent:"Animated title 2024 'Apollo 11' — near 2031%",cue:"‘confirmed date 1969’",assetClass:"Title card"});
assert.equal(cleanQuery,"Animated title near Title card");
assert.doesNotMatch(cleanQuery,/\d|['’“”%—]/);
assert.equal(catalogQueryForUnit({visualIntent:"2040 11 'quoted claim'"}),"");
assert.equal(catalogQueryForUnit({visualIntent:"\u201cverified fact 2026\u201d"}),"","curly quoted factual claims are removed with the claim text");

const onDeviceRoot=rootFor("w793-catalog-on-device-");searchRoot(onDeviceRoot,{onDevice:true});
const calls=[];
const wordsEnvelope={query:"ignored",tier:"words",tier_detail:"word index",dropped:2,unindexed:3,shown:25,total:100,report_gap:"npx hyperframes feedback --search-miss <query>",warnings:["fixture warning"],results:Array.from({length:25},(_,index)=>({name:`item-${index}`,type:"block"}))};
const fakeRun=(executable,args,options)=>{calls.push({executable,args,options});return{status:0,stdout:JSON.stringify(wordsEnvelope),stderr:""};};
const answeredWords=searchCatalog({root:onDeviceRoot,query:"animated title 2024",type:"block",run:fakeRun});
assert.equal(answeredWords.tier,"words","the returned tier comes from the CLI envelope, even when on-device was enabled");
assert.deepEqual([answeredWords.dropped,answeredWords.unindexed,answeredWords.shown,answeredWords.total],[2,3,25,100]);
assert.equal(answeredWords.results.length,24);
assert.equal(answeredWords.report_gap,wordsEnvelope.report_gap);
assert(calls[0].args.includes("catalog")&&calls[0].args.includes("--query")&&calls[0].args.includes("--type")&&calls[0].args.includes("--json"));
assert(calls[0].args.includes("--on-device")&&calls[0].args.includes("-y"));
assert(!calls[0].args.some(value=>String(value).includes("feedback")),"report_gap is evidence only and is never run");
assert.equal(searchCatalog({root:onDeviceRoot,query:"animated title 2024",type:"block",run:fakeRun}).cacheHit,true);
assert.equal(calls.length,1,"an identity cache hit spawns no CLI process");
let actualOnDeviceCalls=0;
const answeredOnDevice=searchCatalog({root:onDeviceRoot,query:"second intent",type:"component",run:(executable,args,options)=>{actualOnDeviceCalls++;return{status:0,stdout:JSON.stringify({...wordsEnvelope,tier:"on-device",results:[{name:"agent-cursor",type:"component"}]}),stderr:""};}});
assert.equal(answeredOnDevice.tier,"on-device");
const thrownSearch=searchCatalog({root:onDeviceRoot,query:"runner throws",type:"block",run:()=>{throw new Error("private process failure");}});
assert.deepEqual([thrownSearch.tier,thrownSearch.error],["unavailable","catalog-cli-start-failed"],"a thrown CLI failure is typed and never escapes into P07");
assert.equal(actualOnDeviceCalls,1);

const wordsRoot=rootFor("w793-catalog-words-");searchRoot(wordsRoot,{onDevice:false});
let wordArgs;
const wordOnly=searchCatalog({root:wordsRoot,query:"quiet card",type:"component",run:(_exe,args)=>{wordArgs=args;return{status:0,stdout:JSON.stringify({...wordsEnvelope,tier:"words",results:[{name:"agent-cursor",type:"component"}]}),stderr:""};}});
assert.equal(wordOnly.tier,"words");
assert(!wordArgs.includes("--on-device")&&!wordArgs.includes("-y"),"onDevice false passes neither on-device option");

const policy={allowCategories:["*"],avoidCategories:[],avoidItems:[],preferItems:[],notes:"fixture"};
const searchItems=[
  {id:"rank-match",type:"block",tier:"catalog",title:"Rank match glow",description:"rank words are present",category:["motion"],tags:["rank","glow"]},
  {id:"quiet-aura",type:"block",tier:"catalog",title:"Quiet aura",description:"a soft visual aura",category:["motion"],tags:["quiet","aura"]},
  {id:"glow-absent",type:"block",tier:"catalog",title:"Glow absent",description:"a glowing rank",category:["motion"],tags:["glow","rank"]},
];
const catalogTreatments=searchItems.map(item=>({id:`catalog:${item.id}`,kind:"catalog-generic",catalogItem:item,catalogItemId:item.id,family:"motion",title:item.title,description:item.description,slots:[],variationCaps:{}}));
const rankedTreatments=await import("./p07_base_allocation.mjs").then(({rankCatalogTreatmentsForBeat})=>rankCatalogTreatmentsForBeat({
  root:wordsRoot,beat:{opportunityId:"op-intent",visualIntent:"quiet aura 2024 'confirmed claim'",cue:"glow",assetClass:"block"},
  catalogTreatments,profile:{catalogPolicy:policy},searchCatalogFn:({query,type})=>({query,type,tier:"words",dropped:0,unindexed:0,shown:2,total:2,report_gap:"npx hyperframes feedback --search-miss <query>",warnings:[],results:[{name:"quiet-aura",type:"block",rank:1},{name:"rank-match",type:"block",rank:2}]})
}));
assert.deepEqual(rankedTreatments.items.map(row=>row.catalogItemId),["quiet-aura","rank-match","glow-absent"],"official CLI rank beats word overlap and absent items follow using the prior score");
assert.deepEqual(rankedTreatments.items.map(row=>row.rankSource),["cli:words","cli:words","fallback:word-overlap"]);
assert.equal(rankedTreatments.searchEvidence[0].report_gap,"npx hyperframes feedback --search-miss <query>");
const unavailable=await import("./p07_base_allocation.mjs").then(({rankCatalogTreatmentsForBeat})=>rankCatalogTreatmentsForBeat({
  root:wordsRoot,beat:{visualIntent:"quiet aura"},catalogTreatments,profile:{catalogPolicy:policy},searchCatalogFn:()=>({tier:"unavailable",error:"fixture failure"})
}));
assert(unavailable.items.every(row=>row.rankSource==="fallback:word-overlap"),"an unavailable CLI labels the whole list as fallback");
const integrated=rankCatalogForBeat({items:[...searchItems,{id:"integrated",type:"block",tier:"integrated",title:"Integrated",integratedTreatment:{family:"motion"},category:["motion"]}]},{
  profile:{catalogPolicy:policy},beat:{visualIntent:"quiet aura"},searchCatalogFn:({type})=>({tier:"words",results:[{name:"quiet-aura",type,rank:1}]})
});
assert.equal(integrated[0].id,"integrated","integrated choices retain their prior precedence");
const preferred=rankCatalogForBeat({items:searchItems},{profile:{catalogPolicy:{...policy,preferItems:["rank-match"]}},beat:{visualIntent:"quiet aura"},searchCatalogFn:({type})=>({tier:"words",results:[{name:"quiet-aura",type,rank:1}]})});
assert.equal(preferred[0].id,"rank-match","channel preferItems retains its existing precedence");

const brandTokens={accent:"#aabbcc",ink:"#112233",ground:"#fefefe",background:"#112233",foreground:"#fefefe",fontFamily:"Inter, sans-serif"};
const blockVars=[
  ...["prompt","lead","rowA","rowB","rowC","brand","brandRank"].map(id=>({id,type:"string",role:"content"})),
  {id:"accent",type:"color",role:"style"},{id:"ink",type:"color",role:"style"},{id:"ground",type:"color",role:"style"}
];
const blockValues={...blockRecipe.requestedVars};
const valueSlots={text:{...Object.fromEntries(Object.entries(blockValues).filter(([key])=>["prompt","lead","rowA","rowB","rowC","brand","brandRank"].includes(key))),title:"Test headline"}};
assert.deepEqual(buildCatalogVariableValues({variables:blockVars,slots:valueSlots,brandTokens}),blockValues);
const componentVars=[
  {id:"agent_name",type:"string",role:"content",default:"Captured agent"},
  {id:"steps",type:"string",role:"content",default:"Captured steps"},
  {id:"targets",type:"string",role:"layout",default:"Captured targets"},
  {id:"accent",type:"color",role:"style",default:"#aabbcc"}
];
const componentValues=buildCatalogVariableValues({variables:componentVars,slots:{text:{agent_name:"Captured agent",steps:"Captured steps"}},brandTokens});
assert.deepEqual(componentValues,componentRecipe.requestedVars);
assert.deepEqual(buildCatalogVariableValues({variables:[{id:"accent",type:"color",role:"style"},{id:"backgroundColor",type:"color",role:"style"},{id:"bodyFont",type:"font",role:"style"}],brandTokens}),{accent:brandTokens.accent,backgroundColor:brandTokens.background,bodyFont:brandTokens.fontFamily},"declared colour and font variables resolve from channel brand tokens");
const componentMarkup=registryComponentMarkup({sourceHtml:"<html><body><template><main>{{text.agent_name}} {{brand.accent}}</main></template></body></html>",id:"agent-cursor",beatId:"beat-fixture",version:"0.8.200",itemHash:"1".repeat(64),slots:{text:{agent_name:"Captured agent"}},brandTokens,startSec:0,durationSec:5,track:2,width:1080,height:1080,variables:componentVars});
assert.deepEqual(JSON.parse(attrs(componentMarkup.markup)["data-variable-values"]),componentValues);
assert.match(componentMarkup.markup,/data-variable-values='/);
assert.match(componentMarkup.sceneHtml,/\{\{text\.agent_name\}\}/,"declared-variable source content stays data-driven instead of being copied-substituted (W798b: inside the scene file)");

function cacheItem(root,{id,type,variables,html,dimensions={width:1080,height:1080},duration=9}={}){
  const itemHash=sha(`${id}\n${type}\n${html}`),base=`build/runtime/catalog-cache/${id}@${itemHash}`,htmlPath=type==="block"?`compositions/${id}.html`:`compositions/components/${id}.html`;
  const htmlFile=write(root,`${base}/${htmlPath}`,html),registryItem={name:id,type:`hyperframes:${type}`,duration,dimensions,variables,files:[{target:htmlPath}]};
  const registryFile=write(root,`${base}/registry-item.json`,JSON.stringify(registryItem));
  const files=[{path:htmlPath,sha256:sha(fs.readFileSync(htmlFile))},{path:"registry-item.json",sha256:sha(fs.readFileSync(registryFile))}];
  return {id,version:"0.8.200",tier:"catalog",variables,brandTokens,slots:{},registry:{itemHash,pin:"0.8.200",type,files}};
}
function mount(root,item,slots){return materializeGenericCatalogEmission({root,media:{catalogItem:item,brandTokens,catalogBindings:{slots}},episodeRoot:path.join(root,"videos/EP900"),chapterDir:path.join(root,"videos/EP900/chapters/chapter-one"),beatId:"beat-fixture",startSec:1,durationSec:5,track:2,width:1920,height:1080});}

const emissionRoot=rootFor("w793-catalog-mount-");
const blockItem=cacheItem(emissionRoot,{id:"ai-answer-rank",type:"block",variables:blockVars,html:"<!doctype html><html><body><template><div>{{text.prompt}} {{brand.accent}} {{text.title}}</div></template></body></html>"});
const blockEmission=mount(emissionRoot,blockItem,valueSlots);
const blockAttrs=attrs(blockEmission.markup),cliBlockAttrs=attrs(blockRecipe.recipe.snippet);
assert.equal(blockAttrs["data-composition-id"],cliBlockAttrs["data-composition-id"]);
assert.equal(blockAttrs["data-composition-src"],cliBlockAttrs["data-composition-src"],"block copy uses the CLI recipe's composition path");
assert.equal(blockAttrs["data-width"],cliBlockAttrs["data-width"]);
assert.equal(blockAttrs["data-height"],cliBlockAttrs["data-height"]);
assert.deepEqual(JSON.parse(blockAttrs["data-variable-values"]),JSON.parse(cliBlockAttrs["data-variable-values"]),"block variable JSON matches the captured add --vars recipe");
assert.deepEqual(blockEmission.chapterMountedFiles.map(row=>row.path),["compositions/ai-answer-rank.html"],"mounts contain the CLI paste target and payload files, not registry metadata");
assert.deepEqual(blockEmission.sourceSubstitutions.map(row=>row.selector),["{{text.title}}"],"only undeclared source content is substituted and each substitution is hash-evidenced");
assert(blockEmission.sourceSubstitutions.every(row=>row.reason.includes("content")),"source substitution evidence is limited to undeclared content slots");
assert.equal(verifyMaterializedGenericCatalogEmission({root:emissionRoot,media:{catalogItem:blockItem,brandTokens,catalogBindings:{slots:valueSlots}},episodeRoot:path.join(emissionRoot,"videos/EP900"),chapterDir:path.join(emissionRoot,"videos/EP900/chapters/chapter-one"),beatId:"beat-fixture",src:blockEmission.src}).status,"verified");

const componentItem=cacheItem(emissionRoot,{id:"agent-cursor",type:"component",variables:componentVars,html:"<!doctype html><html><body><template><div>{{text.agent_name}}</div></template></body></html>"});
const componentMount=mount(emissionRoot,componentItem,{text:{agent_name:"Captured agent",steps:"Captured steps"}});
assert.equal(componentMount.chapterMountedFiles[0].path,componentRecipe.recipe.snippet.match(/from (.+) into/)[1]);
assert.deepEqual(JSON.parse(attrs(componentMount.markup)["data-variable-values"]),componentValues);
assert.deepEqual(componentMount.variableValues,componentRecipe.requestedVars,"component mount variables match the captured add --vars values");
const noVarItem=cacheItem(emissionRoot,{id:"animated-bar-chart",type:"component",variables:[],html:"<!doctype html><html><body><template><div>Static component</div></template></body></html>"});
const noVarMount=mount(emissionRoot,noVarItem,{});
assert.equal(noVarMount.chapterMountedFiles[0].path,emptyComponentRecipe.recipe.snippet.match(/from (.+) into/)[1]);
assert.equal(Object.hasOwn(attrs(noVarMount.markup),"data-variable-values"),false,"a component with no declared variables has no empty variable attribute");

const skillsRoot=rootFor("w793-skill-sections-");
const skillFile="## Find and install\nFirst exact instruction.\n### Nested detail\nNested instruction.\n## Wiring\nWire the component.\n## Next\nOutside the selected section.\n";
write(skillsRoot,"build/config/skill_routing.json",JSON.stringify({officialSkillSections:{P07:[{skill:"fixture-skill",file:"SKILL.md",headings:["Find and install","Wiring"]}]}}));
write(skillsRoot,".agents/skills/fixture-skill/SKILL.md",skillFile);
const skills=skillSections("P07",{root:skillsRoot});
assert.equal(skills.citations.length,2);
assert.equal(skills.citations[0].heading,"Find and install");
assert.equal(skills.citations[0].sha256,sha(skills.text.split("\n\n")[0]));
assert.equal(skills.text.split("\n\n")[0],"## Find and install\nFirst exact instruction.\n### Nested detail\nNested instruction.");
const beforeIdentity=p07CatalogReuseIdentity({base:{allocation:"fixture"},officialSkillSectionsHash:skills.hash,catalogSearchEvidence:[]});
write(skillsRoot,".agents/skills/fixture-skill/SKILL.md",skillFile.replace("First exact instruction.","Changed exact instruction."));
const changedSkills=skillSections("P07",{root:skillsRoot});
const afterIdentity=p07CatalogReuseIdentity({base:{allocation:"fixture"},officialSkillSectionsHash:changedSkills.hash,catalogSearchEvidence:[]});
assert.notEqual(beforeIdentity,afterIdentity,"a changed official skill section invalidates P07 reuse");
write(skillsRoot,"build/config/skill_routing.json",JSON.stringify({officialSkillSections:{P07:[{skill:"fixture-skill",file:"SKILL.md",headings:["Missing heading"]}]}}));
assert.throws(()=>skillSections("P07",{root:skillsRoot}),{code:"SKILL_SECTION_MISSING"});
write(skillsRoot,".agents/skills/fixture-skill/SKILL.md",`## Long\n${"x".repeat(2100)}\n## End\n`);
write(skillsRoot,"build/config/skill_routing.json",JSON.stringify({officialSkillSections:{P07:[{skill:"fixture-skill",file:"SKILL.md",headings:["Long"]}]}}));
const longSkills=skillSections("P07",{root:skillsRoot});
assert(longSkills.citations[0].sha256===sha(longSkills.text)&&longSkills.text.length<=2000,"official sections are bounded to two thousand characters and hashed after bounding");

const snapshotRoot=rootFor("w793-p11-snapshot-");
write(snapshotRoot,"node_modules/hyperframes/package.json",JSON.stringify({version:"0.8.200",bin:{hyperframes:"bin/hyperframes.mjs"}}));
write(snapshotRoot,"build/config/hyperframes_registry_hashes.json",JSON.stringify({pinnedHyperFramesVersion:"0.8.200"}));
const sheetsDir=path.join(snapshotRoot,"videos/EP900/chapters/chapter-one/.hyperframes/catalog-review");
fs.mkdirSync(sheetsDir,{recursive:true});
const sheet=path.join(sheetsDir,"review-beats.jpg");fs.writeFileSync(sheet,"sheet");
const {snapshotCatalogChapterReview}=await import("./p11_render_chapters.mjs");
let snapshotArgs;
const snapshot=snapshotCatalogChapterReview({context:{root:snapshotRoot,episode:"EP900",runId:"run-fixture"},chapterInput:{chapterId:"chapter-one",presentationStartMs:0,presentationEndMs:1000},renderGraph:{nodes:[{kind:"visual",treatmentId:"catalog:ai-answer-rank",wordStartMs:0,wordEndMs:1000,treatmentParameters:{}}]},composition:{compositionId:"p11-EP900-chapter-one"},run:(_exe,args)=>{snapshotArgs=args;return{status:0,stdout:JSON.stringify({ok:true,contactSheets:[sheet],review:{sheets:{beats:[sheet],seams:[],phone:[]}}})};}});
assert.equal(snapshot.status,"PASS");
assert.deepEqual(snapshot.sheetPaths,["videos/EP900/chapters/chapter-one/.hyperframes/catalog-review/review-beats.jpg"]);
assert(snapshotArgs.includes("snapshot")&&snapshotArgs.includes("--review")&&snapshotArgs.includes("--composition")&&snapshotArgs.includes("p11-EP900-chapter-one")&&snapshotArgs.includes("--json"));
const failedSnapshot=snapshotCatalogChapterReview({context:{root:snapshotRoot,episode:"EP900",runId:"run-fixture"},chapterInput:{chapterId:"chapter-one",presentationStartMs:0,presentationEndMs:1000},renderGraph:{nodes:[{kind:"visual",treatmentId:"catalog:ai-answer-rank",wordStartMs:0,wordEndMs:1000}]},run:()=>({status:2,stderr:"secret provider text must not persist"})});
assert.equal(failedSnapshot.status,"FAILED");
assert.doesNotMatch(fs.readFileSync(path.join(snapshotRoot,"videos/EP900/chapters/chapter-one/catalog-review.snapshot.json"),"utf8"),/secret provider text/);
const noSnapshot=snapshotCatalogChapterReview({context:{root:snapshotRoot,episode:"EP900"},chapterInput:{chapterId:"other",presentationStartMs:0,presentationEndMs:1000},renderGraph:{nodes:[]}});
assert.equal(noSnapshot.reason,"no-catalog-item");

const supplierSource=fs.readFileSync(new URL("./lib/p12_delivery_supplier.mjs",import.meta.url),"utf8");
assert.match(supplierSource,/reviewerEvidence:\{scope:"P12_CHAPTERS",catalogReviewSnapshots:catalogReviewEvidence\}/,"P12 package inputs carry the P11 snapshot sheet paths as reviewer evidence");
console.log("test_w793_catalog_selection: PASS");
