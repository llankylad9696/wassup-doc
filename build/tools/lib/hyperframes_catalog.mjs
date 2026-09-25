import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {renderHyperFramesGpu} from "./hyperframes_render_wrapper.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const text = value => String(value ?? "").trim();
const unique = values => [...new Set(values.map(text).filter(Boolean))];
const words = value => new Set(String(value || "").toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 2));
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const atomicJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, {flag:"wx"});
  fs.renameSync(tmp, file);
};

function metadataFor(id, inventoryRecords) {
  return [...inventoryRecords].reverse().find(row => row?.name?.toLowerCase() === id.toLowerCase() && row.sourceCollection === "HeyGen HyperFrames registry / CLI catalog") || {};
}

function slotNeeds(item) {
  const sourceText = `${item.id} ${item.title} ${item.description} ${(item.tags || []).join(" ")} ${(item.category || []).join(" ")}`;
  const tokenSet = words(sourceText);
  const categories = (item.category || []).join(" ").toLowerCase();
  const needs = [];
  if (Number(item.variableCount) > 0 || [...tokenSet].some(word => ["title","text","headline","label","caption","quote","copy","name"].includes(word))) needs.push({type:"text",required:true,reason:"registry variables or text fields"});
  if (/image|photo|gallery|picture|thumbnail|showcase/.test(`${categories} ${[...tokenSet].join(" ")}`)) needs.push({type:"image",required:true,reason:"item presents image/media slots"});
  if (/video|footage|clip|reel/.test(`${categories} ${[...tokenSet].join(" ")}`)) needs.push({type:"video",required:true,reason:"item presents video/media slots"});
  if (/data|chart|graph|stat|number|counter|finance/.test(`${categories} ${[...tokenSet].join(" ")}`)) needs.push({type:"data",required:true,reason:"item presents factual data slots; bind cited values"});
  if (/transition|wipe|cut|camera|motion|animation|kinetic|reveal/.test(`${categories} ${[...tokenSet].join(" ")}`) || Number(item.durationSeconds) > 0) needs.push({type:"timing",required:true,reason:"item uses animation or boundary timing"});
  return needs;
}

function toneEnergy(item) {
  const tokenList = [...words(`${item.id} ${item.title} ${item.description} ${(item.tags || []).join(" ")}`)];
  const energy = tokenList.some(word => /glitch|whip|flash|burst|race|rapid|kinetic|beat|warp|speed|punch|sweep|slam|explod/.test(word)) ? "high"
    : tokenList.some(word => /calm|slow|soft|subtle|grain|quiet|gentle|steady|editorial/.test(word)) ? "low" : "medium";
  const tone = tokenList.filter(word => /cinematic|editorial|technical|playful|corporate|dramatic|documentary|creator|social|retro|modern|minimal|bold|calm|energetic|glitch|whip/.test(word));
  return {tone:unique(tone.length ? tone : ["unspecified"]),energy};
}

function nicheHints(item, source) {
  const tokenSet = words(`${item.id} ${item.title} ${item.description} ${(item.tags || []).join(" ")} ${(item.category || []).join(" ")}`);
  const hints = [];
  const add = (niche, terms, note) => { if (terms.some(term => tokenSet.has(term))) hints.push({niche,note}); };
  add("documentary", ["archive","archival","map","history","source","document","evidence","editorial"], "Potential explanatory fit; factual fields still need exact source binding.");
  add("engineering", ["engineering","blueprint","diagram","technical","structure","data","chart","map","camera","3d"], "Potential fit for mechanisms, infrastructure, spatial explanation, or sourced data.");
  add("product-marketing", ["product","showcase","app","ui","social","creator","promo","phone","ad"], "Designed for product, interface, creator, or promotional storytelling.");
  add("music-social", ["music","beat","lyric","social","creator","short","reel"], "Potential fit for music-led and short-form formats.");
  if (!hints.length) hints.push({niche:"generic",note:"Suitability is undecided; assess against the exact video beat and channel standards."});
  if (source.fitRationale) hints.push({niche:"W63 reference-fit",note:source.fitRationale});
  return hints;
}

function factualSafety(item, source) {
  const tokenSet = words(`${item.id} ${item.title} ${item.description} ${(item.tags || []).join(" ")} ${(item.category || []).join(" ")}`);
  const notes = [];
  if (["decorative","texture","grain","vignette","glow","glitch","light","particle","effect","overlay"].some(word => tokenSet.has(word))) notes.push("Decorative treatment only — never use as factual evidence.");
  if (["chart","data","stat","number","finance","race","graph"].some(word => tokenSet.has(word))) notes.push("Every displayed value/date/label must bind to an exact reviewed source; never invent data.");
  if (["ui","showcase","app","mock","phone","social","creator","follow","promo"].some(word => tokenSet.has(word))) notes.push("Invented interface or social/product framing is illustrative, not documentary evidence.");
  if (["map","route","globe","location"].some(word => tokenSet.has(word))) notes.push("Map geometry, place names, routes, and labels need verified geographic sources.");
  if (["video","footage","clip","film"].some(word => tokenSet.has(word))) notes.push("Media slots must use the exact current reviewed asset and preserve rights/provenance.");
  if (!notes.length) notes.push("Use only source-bound supplied content; template defaults and generated labels are not evidence.");
  if (source.fitClassification === "SKIP") notes.push("W63 marked this item unsuitable for the initial engineering documentary; another channel or video may reassess it.");
  return unique(notes);
}

function makeRegistryItem(row, inventoryRecords, ports, pinnedVersion) {
  const source = metadataFor(row.name, inventoryRecords);
  const port = ports.get(row.name.toLowerCase());
  const item = {
    id:String(row.name),type:String(row.type).toLowerCase(),title:text(row.title || row.name),description:text(row.description || source.description),
    category:unique(source.category || [String(row.type).toLowerCase()]),tags:unique([...(row.tags || []),...(source.tags || [])]),
    slots:[],tone:[],energy:"medium",nicheSuitabilityHints:[],factualSafetyNotes:[],compatibility:{},license:"",licenseEvidence:"",
    tier:port?"integrated":"catalog",integratedTreatment:port || null,
  };
  item.slots=slotNeeds({...item,variableCount:source.variableCount,durationSeconds:source.durationSeconds});
  Object.assign(item,toneEnergy(item));
  item.nicheSuitabilityHints=nicheHints(item,source);
  item.factualSafetyNotes=factualSafety(item,source);
  item.compatibility={pinnedHyperFrames:pinnedVersion,minimumCliVersion:source.versionCompatibility?.minimumCliVersion || "not declared in item metadata",status:source.versionCompatibility?.compatibilityOn0_8_67 === "verified" ? "verified" : "not individually render-verified",note:source.versionCompatibility?.compatibilityNote || "Must pass an isolated fixture render before production use."};
  item.license=source.license || "Apache-2.0 (HyperFrames package default; inspect bundled assets separately)";
  item.licenseEvidence=source.licenseEvidence || "No item-specific license evidence in W63 inventory.";
  item.version=sha(JSON.stringify({pinnedVersion,name:row.name,type:row.type,title:row.title || row.name,description:row.description || "",tags:row.tags || [],source:{license:source.license,licenseEvidence:source.licenseEvidence,versionCompatibility:source.versionCompatibility,category:source.category}}));
  return item;
}

export function buildHyperFramesCatalogIndex({registryItems, inventoryRecords, adopted, pinnedVersion, now = new Date()} = {}) {
  if (!Array.isArray(registryItems) || !Array.isArray(inventoryRecords) || !Array.isArray(adopted?.items)) throw new Error("catalog-index: registry items, W63 inventory, and W69 adopted set are required");
  const ports = new Map(adopted.items.map(row => [String(row.id).toLowerCase(),row]));
  const items=registryItems.map(row=>makeRegistryItem(row,inventoryRecords,ports,pinnedVersion)).sort((a,b)=>a.id.localeCompare(b.id));
  if(new Set(items.map(item=>item.id.toLowerCase())).size!==items.length)throw new Error("catalog-index: duplicate registry IDs");
  const extraIntegrated=adopted.items.filter(row=>!items.some(item=>item.id.toLowerCase()===row.id.toLowerCase())).map(row=>({id:row.id,type:"example-port",title:row.id,description:row.whenToUse||"Integrated source-aware treatment port.",category:["integrated treatment"],tags:row.serves||[],slots:[],tone:["editorial"],energy:"medium",nicheSuitabilityHints:[{niche:"engineering",note:row.whenToUse||"Source-aware integrated treatment."}],factualSafetyNotes:["Use only with its integrated typed source contract."],compatibility:{pinnedHyperFrames:pinnedVersion,status:"integrated-port"},license:"Apache-2.0 (HyperFrames package default; inspect bundled assets separately)",licenseEvidence:"W69 integrated treatment port.",tier:"integrated",integratedTreatment:row,version:sha(JSON.stringify(row))}));
  for(const row of extraIntegrated) if(!items.some(item=>item.id.toLowerCase()===row.id.toLowerCase()))items.push(row);
  const counts={registryItems:registryItems.length,integratedRegistryItems:items.filter(row=>row.tier==="integrated"&&row.type!=="example-port").length,integratedExamplePorts:extraIntegrated.length,genericCatalogItems:items.filter(row=>row.tier==="catalog").length,total:items.length};
  return{schemaVersion:1,kind:"hyperframes-catalog-index",generatedAt:now.toISOString(),pinnedHyperFramesVersion:pinnedVersion,source:{registry:"npx hyperframes catalog --json",inventory:"plan/orders/W63/catalog_inventory.json",integrated:"build/config/hyperframes_catalog_adopted.json"},counts,items};
}

export function catalogPolicyFor(profile = {}) {
  const policy=profile.catalogPolicy;
  if(!policy||!Array.isArray(policy.allowCategories)||!Array.isArray(policy.avoidCategories)||!Array.isArray(policy.avoidItems)||!Array.isArray(policy.preferItems)||typeof policy.notes!=="string")throw new Error("channel profile requires catalogPolicy with allowCategories, avoidCategories, avoidItems, preferItems, and notes");
  return policy;
}

export function catalogItemPolicyStatus(item, policy) {
  const allow=new Set(policy.allowCategories.map(value=>String(value).toLowerCase()));
  const avoidCategories=new Set(policy.avoidCategories.map(value=>String(value).toLowerCase()));
  const avoidItems=new Set(policy.avoidItems.map(value=>String(value).toLowerCase()));
  const categories=(item.category||[]).map(value=>String(value).toLowerCase());
  const allowedCategories=allow.has("*")||categories.some(category=>allow.has(category));
  const excludedBy=avoidItems.has(String(item.id).toLowerCase())?"avoidItems":categories.some(category=>avoidCategories.has(category))?"avoidCategories":!allowedCategories?"allowCategories":null;
  return{allowed:excludedBy===null,excludedBy};
}

export function catalogItemAllowed(item, policy) { return catalogItemPolicyStatus(item,policy).allowed; }

export function validateAuthoredCatalogTransition({item,policy,reason,source="storyboard"}={}) {
  if(source!=="storyboard")throw new Error("catalog-transition-policy: renderer-scheduled or automatic transitions are forbidden");
  if(!item||item.tier!=="catalog"&&item.tier!=="integrated")throw new Error("catalog-transition-policy: transition item is not in the current full catalog");
  if(!catalogItemAllowed(item,policy))throw new Error("catalog-transition-policy: transition is excluded by this channel policy");
  if(String(reason||"").trim().length<24)throw new Error("catalog-transition-policy: authored transition needs an editorial reason for this seam");
  return{allowed:true,source,reason:String(reason).trim()};
}

export function rankCatalogForBeat(index,{profile={},beat={},standards={},history={}}={}) {
  const policy=catalogPolicyFor(profile), preferred=new Set(policy.preferItems.map(value=>String(value).toLowerCase()));
  const used=new Map(Object.entries(history.itemCounts||{}).map(([id,count])=>[id.toLowerCase(),Number(count)||0]));
  const familyUsed=new Map(Object.entries(history.familyCounts||{}).map(([id,count])=>[id.toLowerCase(),Number(count)||0]));
  const intent=words(`${beat.cue||""} ${beat.visual_intent||beat.visualIntent||""} ${beat.media?.evidenceIntent||""} ${beat.sectionName||""} ${beat.media?.mediaType||""} ${beat.niche||""}`);
  const standardsText=JSON.stringify(standards.beatThem||standards.variation||{}).toLowerCase();
  return index.items.map(item=>{
    const policyStatus=catalogItemPolicyStatus(item,policy);
    const itemWords=words(`${item.id} ${item.title} ${item.description} ${(item.tags||[]).join(" ")} ${(item.category||[]).join(" ")} ${(item.nicheSuitabilityHints||[]).map(row=>`${row.niche} ${row.note}`).join(" ")}`);
    let relevance=0;for(const word of intent)if(itemWords.has(word))relevance++;
    const family=String(item.integratedTreatment?.family||item.category?.[0]||"").toLowerCase();
    const historyPenalty=Math.min(40,(used.get(item.id.toLowerCase())||0)*8+(familyUsed.get(family)||0)*2);
    const preferredBonus=preferred.has(item.id.toLowerCase())?200:0;
    const standardsBonus=standardsText.includes(item.id.toLowerCase())?3:0;
    const rankScore=(item.tier==="integrated"?1000:0)+preferredBonus+relevance*5+standardsBonus-historyPenalty;
    return{...item,...policyStatus,rankScore,selectionHint:policyStatus.allowed?"eligible: judge beat-level fit, factual safety, standards, and variation":`excluded by ${policyStatus.excludedBy} for this channel; retained in the full catalog index`};
  }).sort((a,b)=>(a.tier==="integrated"?0:1)-(b.tier==="integrated"?0:1)||Number(b.allowed)-Number(a.allowed)||b.rankScore-a.rankScore||a.id.localeCompare(b.id));
}

export function validateCatalogSlots(item,slots) {
  const errors=[];
  if(!slots||typeof slots!=="object"||Array.isArray(slots))return{valid:false,errors:["slots must be a typed object"]};
  for(const need of item.slots||[]){
    const value=slots[need.type];
    if(need.required&&value===undefined)errors.push(`required ${need.type} slot is missing`);
    if(value!==undefined&&typeof value!=="object"&&typeof value!=="string"&&typeof value!=="number")errors.push(`${need.type} slot has unsupported value type`);
    if(need.type==="text"&&value!==undefined&&typeof value!=="string"&&(!value||typeof value!=="object"||Object.values(value).some(entry=>typeof entry!=="string")))errors.push("text slots must be a string or string-valued object");
    if(need.type==="image"&&value!==undefined&&typeof value!=="string"&&typeof value?.file!=="string")errors.push("image slot must identify the bound image file");
    if(need.type==="video"&&value!==undefined&&typeof value!=="string"&&typeof value?.file!=="string")errors.push("video slot must identify the bound video file");
    if(need.type==="data"&&value!==undefined&&(!value||typeof value!=="object"||!text(value.sourceId||value.source?.sourceId)||!Array.isArray(value.rows||value.points)))errors.push("data slots require sourceId and source-bound rows/points");
    if(need.type==="timing"&&value!==undefined&&(!value||typeof value!=="object"||![value.startSec,value.durationSec].every(entry=>Number.isFinite(Number(entry)))||Number(value.startSec)<0||Number(value.durationSec)<=0))errors.push("timing slots require non-negative startSec and positive durationSec");
  }
  return{valid:errors.length===0,errors};
}

export function genericFixtureCacheKey(item,brandTokens) { return sha(JSON.stringify({schemaVersion:1,itemId:item.id,itemVersion:item.version,pinnedHyperFramesVersion:item.compatibility?.pinnedHyperFrames,brandTokens})); }

export function createGenericCatalogBindingRecord(binding) {
  if (binding?.tier !== "catalog" || binding.fixtureStatus !== "passed" || !binding.itemId || !binding.version || !binding.fixtureCacheKey || !binding.slotContract || !Array.isArray(binding.installedFiles) || !binding.installedFiles.length) throw new Error("catalog-binding-record-invalid: generic selection needs a complete installed-file, typed-slot, and fixture proof");
  return {status:"bound",itemId:binding.itemId,itemVersion:binding.version,fixtureStatus:binding.fixtureStatus,fixtureCacheKey:binding.fixtureCacheKey,slotContract:binding.slotContract,installedFiles:binding.installedFiles,brandTokens:binding.brandTokens};
}

export async function installHyperFramesCatalogItem({root=process.cwd(),item,timeoutMs=120000,run=spawnSync}={}) {
  if(!item?.id||!item.version||!item.type||!['block','component'].includes(item.type))throw new Error("catalog-install-failed: incomplete or unsupported catalog item identity");
  const packageJson=readJson(path.join(root,"package.json")),installed=readJson(path.join(root,"node_modules","hyperframes","package.json"));
  const pinned=String(packageJson.devDependencies?.hyperframes||packageJson.dependencies?.hyperframes||"").replace(/^[~^]/,"");
  if(pinned!==item.compatibility?.pinnedHyperFrames||installed.version!==item.compatibility?.pinnedHyperFrames)throw new Error("catalog-install-failed: registry item is not bound to the currently pinned HyperFrames version");
  const cli=path.join(root,"node_modules","hyperframes",typeof installed.bin==="string"?installed.bin:installed.bin?.hyperframes||"bin/hyperframes.mjs");
  const result=run(process.execPath,[cli,"add",item.id,"--dir",root,"--no-clipboard","--json"],{cwd:root,encoding:"utf8",timeout:timeoutMs,maxBuffer:8*1024*1024,shell:false});
  if(result.error||result.status!==0)throw new Error(`catalog-install-failed: ${String(result.stderr||result.error?.message||`exit ${result.status}`).slice(0,1200)}`);
  let payload;try{payload=JSON.parse(result.stdout);}catch(error){throw new Error(`catalog-install-failed: HyperFrames did not return valid JSON (${error.message})`);}
  const files=payload.filesWritten||payload.files||payload.installedFiles||[];
  const typeDirectory=item.type==="block"?"compositions":"compositions/components";
  const discovered=[path.join(root,typeDirectory,`${item.id}.html`),path.join(root,typeDirectory,`${item.id}.json`) ].filter(file=>fs.existsSync(file));
  const relFiles=[...new Set([...files.map(file=>typeof file==="string"?file:file?.path).filter(Boolean).map(file=>path.isAbsolute(file)?path.relative(root,file):file.replaceAll("\\","/")),...discovered.map(file=>path.relative(root,file).replaceAll("\\","/"))])];
  if(!relFiles.length||relFiles.some(file=>file.startsWith("../")||path.isAbsolute(file)||!fs.existsSync(path.join(root,file))))throw new Error("catalog-install-failed: CLI did not confirm installed files inside the selected composition library");
  return{status:"installed",files:relFiles,itemId:item.id,itemVersion:item.version,registryPayload:payload};
}

export function renderGenericCatalogFixture({root=process.cwd(),projectDir,outputFile,renderWrapper}={}) {
  const render=renderWrapper||renderHyperFramesGpu;
  if(typeof render!=="function")throw new Error("catalog-fixture-failed: an isolated GPU render wrapper is required");
  return render({root,projectDir,outputFile});
}

function escapeHtml(value) { return String(value).replace(/[&<>\"]/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'\"':"&quot;"}[char])); }

export function applyGenericCatalogBindings(html,{slots,brandTokens}={}) {
  let output=String(html), bound=new Set();
  const declared=[...output.matchAll(/data-hf-slot=["'](text|image|video|data|timing):([A-Za-z0-9_.-]+)["']/gi)].map(row=>({type:row[1].toLowerCase(),key:row[2]}));
  const slotValue=(type,key="")=>{
    const group=slots[type];
    if(group===undefined)return undefined;
    if(!key)return group;
    if(group&&typeof group==="object"&&!Array.isArray(group)){
      if(Object.hasOwn(group,key))return group[key];
      if(key==="file"&&group.file)return group.file;
      if(key==="sourceId"&&group.sourceId)return group.sourceId;
      if(key==="rows"&&(group.rows||group.points))return group.rows||group.points;
      if(Object.hasOwn(group,"durationSec")&&key==="duration")return group.durationSec;
      if(Object.hasOwn(group,"startSec")&&key==="start")return group.startSec;
    }
    return undefined;
  };
  output=output.replace(/\{\{\s*(text|image|video|data|timing)\.([A-Za-z0-9_.-]+)\s*\}\}/g,(match,type,key)=>{
    const value=slotValue(type,key);if(value===undefined)return match;bound.add(type);return escapeHtml(typeof value==="object"?JSON.stringify(value):value);
  });
  output=output.replace(/\{\{\s*brand\.([A-Za-z0-9_-]+)\s*\}\}/g,(match,key)=>{
    if(!Object.hasOwn(brandTokens,key))return match;return escapeHtml(brandTokens[key]);
  });
  output=output.replace(/<([A-Za-z][\w:-]*)([^>]*\bdata-hf-slot=["'](text|image|video|data|timing):([A-Za-z0-9_.-]+)["'][^>]*)>([\s\S]*?)<\/\1>/gi,(match,tag,attributes,type,key,content)=>{
    const value=slotValue(type.toLowerCase(),key);if(value===undefined)return match;bound.add(type.toLowerCase());
    const rendered=type.toLowerCase()==="text"?escapeHtml(value):JSON.stringify(value);
    return `<${tag}${attributes}>${rendered}</${tag}>`;
  });
  output=output.replace(/<(img|video|source)([^>]*\bdata-hf-slot=["'](image|video):([A-Za-z0-9_.-]+)["'][^>]*)\s*\/?>/gi,(match,tag,attributes,type,key)=>{
    const value=slotValue(type.toLowerCase(),key);if(value===undefined)return match;bound.add(type.toLowerCase());
    const file=typeof value==="string"?value:value.file;
    if(!file)throw new Error(`catalog-slot-contract-failed: ${type} slot ${key} requires a file path`);
    const attr=tag.toLowerCase()==="video"||tag.toLowerCase()==="source"?"src":"src";
    const clean=attributes.replace(/\s(?:src|poster)=["'][^"']*["']/gi,"");
    return `<${tag}${clean} ${attr}="${escapeHtml(file)}">`;
  });
  output=output.replace(/var\(\s*--([A-Za-z0-9_-]+)\s*,\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)|[a-zA-Z]+)\s*\)/g,(match,key)=>{const token=key.replace(/^brand-/,"");return Object.hasOwn(brandTokens,token)?`var(--${key}, ${brandTokens[token]})`:match;});
  const unresolved=[...output.matchAll(/\{\{\s*(?:text|image|video|data|timing|brand)\.[A-Za-z0-9_.-]+\s*\}\}/g)].map(row=>row[0]);
  if(unresolved.length)throw new Error(`catalog-slot-contract-failed: unresolved template slots ${unique(unresolved).join(", ")}`);
  for(const need of Object.keys(slots)){
    if(need==="timing")continue; // timing is bound by the HyperFrames host window.
    if(!bound.has(need)&&slots[need]!==undefined)throw new Error(`catalog-slot-contract-failed: ${need} input was supplied but the registry markup exposes no generic slot for it`);
  }
  for(const row of declared)if(slotValue(row.type,row.key)===undefined)throw new Error(`catalog-slot-contract-failed: registry ${row.type} slot ${row.key} has no bound value`);
  return{html:output,boundSlots:[...bound].sort()};
}

export async function verifyGenericCatalogFixture({root=process.cwd(),item,slots,brandTokens,installed,fixtureCacheKey,renderWrapper,fixtureRoot="build/runtime/catalog-fixtures/projects"}={}) {
  const projectDir=createCatalogFixtureProject({root,item,slots,brandTokens,installedFiles:installed?.files,targetDirectory:fixtureRoot});
  const outputFile=path.join(projectDir,"fixture.mp4");
  const result=renderGenericCatalogFixture({root,projectDir,outputFile,renderWrapper});
  const stat=fs.statSync(outputFile);if(stat.size<1024)throw new Error("catalog-fixture-failed: GPU fixture render produced an empty or implausibly small MP4");
  const renderSha256=sha(fs.readFileSync(outputFile));
  return{status:"passed",cacheKey:fixtureCacheKey,fixtureProject:path.relative(root,projectDir).replaceAll("\\","/"),renderPath:path.relative(root,outputFile).replaceAll("\\","/"),renderBytes:stat.size,renderSha256,gpu:result.gpu===true};
}

function cacheProofIsCurrent(fixture,{root,item,cacheKey,brandTokensHash}) {
  if(fixture?.status!=="passed"||fixture.cacheKey!==cacheKey||fixture.itemId!==item.id||fixture.itemVersion!==item.version||fixture.brandTokensHash!==brandTokensHash||!Array.isArray(fixture.installedFiles)||!fixture.installedFiles.length) return false;
  const filesCurrent=fixture.installedFiles.every(row=>{
    const relative=typeof row==="string"?row:row.path, expected=typeof row==="string"?null:row.sha256;
    if(!relative||path.isAbsolute(relative)||relative.split(/[\\/]/).includes(".."))return false;
    const file=path.join(root,relative);
    if(!fs.existsSync(file)||!fs.statSync(file).isFile())return false;
    return !expected||sha(fs.readFileSync(file))===expected;
  });
  if(!filesCurrent||!fixture.renderPath||!fixture.renderSha256)return false;
  const renderPath=path.join(root,fixture.renderPath);
  return fs.existsSync(renderPath)&&fs.statSync(renderPath).isFile()&&sha(fs.readFileSync(renderPath))===fixture.renderSha256;
}

export async function bindGenericCatalogItem({root=process.cwd(),item,slots,brandTokens,install=installHyperFramesCatalogItem,verifyFixture=verifyGenericCatalogFixture,renderWrapper,cacheDirectory="build/runtime/catalog-fixtures"}={}) {
  if(!item||item.tier!=="catalog")throw new Error("generic catalog binder requires a catalog-tier item");
  const checked=validateCatalogSlots(item,slots);if(!checked.valid)throw new Error(`catalog-slot-contract-failed: ${checked.errors.join("; ")}`);
  if(!brandTokens||typeof brandTokens!=="object"||Array.isArray(brandTokens))throw new Error("catalog-brand-contract-failed: brand token object is required");
  if(typeof install!=="function"||typeof verifyFixture!=="function")throw new Error("generic catalog binder requires on-demand installer and isolated fixture verifier");
  const cacheKey=genericFixtureCacheKey(item,brandTokens),cacheRoot=path.resolve(root,cacheDirectory),cacheFile=path.join(cacheRoot,`${cacheKey}.json`),brandTokensHash=sha(JSON.stringify(brandTokens));
  if(!cacheRoot.startsWith(`${path.resolve(root)}${path.sep}`))throw new Error("catalog-cache-path-failed: fixture cache must remain inside project root");
  let fixture=fs.existsSync(cacheFile)?readJson(cacheFile):null;
  if(!cacheProofIsCurrent(fixture,{root,item,cacheKey,brandTokensHash})){
    const installed=await install({root,item});
    if(installed?.status!=="installed"||!Array.isArray(installed.files)||!installed.files.length)throw new Error("catalog-install-failed: CLI did not confirm installed registry files");
    fixture=await verifyFixture({root,item,slots,brandTokens,installed,fixtureCacheKey:cacheKey,renderWrapper});
    if(!fixture||fixture.status!=="passed")throw new Error(`catalog-fixture-failed: ${fixture?.reason||"isolated GPU render did not pass"}`);
    const installedFiles=installed.files.map(row=>typeof row==="string"?{path:row,sha256:fs.existsSync(path.join(root,row))?sha(fs.readFileSync(path.join(root,row))):null}:row);
    const rootPath=path.resolve(root),installedFilesValid=installedFiles.every(row=>{
      if(!row?.path||!row.sha256||path.isAbsolute(row.path)||row.path.split(/[\\/]/).includes(".."))return false;
      const file=path.resolve(rootPath,row.path);
      return file.startsWith(`${rootPath}${path.sep}`)&&fs.existsSync(file)&&fs.statSync(file).isFile()&&sha(fs.readFileSync(file))===row.sha256;
    });
    if(!installedFilesValid)throw new Error("catalog-install-failed: installed files must be present and hash-bound inside the composition library");
    fixture={...fixture,status:"passed",cacheKey,itemId:item.id,itemVersion:item.version,brandTokensHash,verifiedAt:new Date().toISOString(),installedFiles};
    atomicJson(cacheFile,fixture);
  }
  return{itemId:item.id,tier:"catalog",version:item.version,slotContract:{schemaVersion:1,slots},fixtureCacheKey:cacheKey,fixtureStatus:"passed",installedFiles:fixture.installedFiles||[],brandTokens};
}

export function createIntegratedFallback({selectedItemId,reason,media,integratedItems=[]}={}) {
  const currentId=String(media?.catalogTreatmentId||media?.treatmentId||"").toLowerCase();
  const fallback=integratedItems.find(item=>item.id.toLowerCase()===currentId&&item.tier==="integrated");
  if(!fallback)throw new Error(`catalog-fallback-unavailable: ${selectedItemId} could not bind/verify and no prebound integrated treatment is available`);
  return{selectedItemId,fallbackItemId:fallback.id,reason:String(reason||"Generic catalog selection failed closed."),status:"fallback-to-integrated"};
}

export async function bindOrFallbackCatalogItem(options={}) {
  try{return{status:"bound",binding:await bindGenericCatalogItem(options)};}
  catch(error){
    const fallback=createIntegratedFallback({selectedItemId:options.item?.id,reason:error.message,media:options.fallbackMedia,integratedItems:options.integratedItems||[]});
    return{status:"fallback-to-integrated",fallback,errorClass:String(error.message).split(":")[0]};
  }
}

export function createCatalogFixtureProject({root=process.cwd(),item,slots,brandTokens,installedFiles,targetDirectory="build/runtime/catalog-fixtures/projects"}={}) {
  if(!item||!Array.isArray(installedFiles)||!installedFiles.length)throw new Error("catalog-fixture-project: item and installed registry files are required");
  if(!/^[a-z0-9][a-z0-9-]*$/i.test(item.id))throw new Error("catalog-fixture-project: invalid registry item id");
  const fixtureBase=path.resolve(root,targetDirectory), projectRoot=path.join(fixtureBase,`${item.id}-${genericFixtureCacheKey(item,brandTokens).slice(0,16)}`);
  if(!projectRoot.startsWith(`${fixtureBase}${path.sep}`))throw new Error("catalog-fixture-project: unsafe project directory");
  const repoRoot=path.resolve(root);
  if(fs.existsSync(projectRoot))fs.rmSync(projectRoot,{recursive:true,force:true});
  fs.mkdirSync(path.join(projectRoot,"compositions"),{recursive:true});
  const htmlSource=installedFiles.map(row=>typeof row==="string"?row:row.path).find(file=>file?.endsWith(".html"));if(!htmlSource)throw new Error("catalog-fixture-project: installed registry item has no HTML source");
  const htmlPath=path.resolve(root,htmlSource);if(!htmlPath.startsWith(`${repoRoot}${path.sep}`)||!fs.existsSync(htmlPath))throw new Error("catalog-fixture-project: item source is missing or escapes project root");
  for(const row of installedFiles){
    const relative=typeof row==="string"?row:row.path;
    if(!relative||path.isAbsolute(relative)||relative.split(/[\\/]/).includes(".."))throw new Error("catalog-fixture-project: unsafe installed file path");
    const source=path.resolve(root,relative);if(!source.startsWith(`${repoRoot}${path.sep}`)||!fs.existsSync(source)||!fs.statSync(source).isFile())throw new Error(`catalog-fixture-project: installed file missing or outside root: ${relative}`);
    const target=path.resolve(projectRoot,relative);if(!target.startsWith(`${projectRoot}${path.sep}`))throw new Error("catalog-fixture-project: file target escapes isolated project");
    fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source,target);
  }
  const fixtureHtmlPath=path.resolve(projectRoot,htmlSource); let html=fs.readFileSync(fixtureHtmlPath,"utf8");
  const bound=applyGenericCatalogBindings(html,{slots,brandTokens});html=bound.html;fs.writeFileSync(fixtureHtmlPath,html);
  const escaped=escapeHtml;
  const tokens={...brandTokens};
  const css=Object.entries(tokens).map(([key,value])=>`--brand-${key.replace(/[A-Z]/g,char=>`-${char.toLowerCase()}`)}:${escaped(value)}`).join(";");
  const fixtureHtml=item.type==="block"
    ? `<main class="brand-fixture" style="${css}"><div data-composition-id="${escaped(item.id)}" data-composition-src="${escaped(path.relative(projectRoot,fixtureHtmlPath).replaceAll("\\","/"))}" data-start="0" data-duration="${Math.max(1,Number(slots.timing?.durationSec)||Number(slots.durationSec)||5)}" data-width="${item.integratedTreatment?.dimensions?.width||1920}" data-height="${item.integratedTreatment?.dimensions?.height||1080}" data-track-index="1"></div></main>`
    : `<main class="brand-fixture" style="${css}"><div class="registry-component">${html}</div></main>`;
  fs.writeFileSync(path.join(projectRoot,"index.html"),`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;background:${escaped(tokens.background||"#111318")};color:${escaped(tokens.foreground||"#f4f4f1")};font-family:${escaped(tokens.fontFamily||"Inter, sans-serif")}}.brand-fixture{position:relative;width:1920px;height:1080px;overflow:hidden;background:${escaped(tokens.background||"#111318")};color:${escaped(tokens.foreground||"#f4f4f1")};font-family:${escaped(tokens.fontFamily||"Inter, sans-serif")};--accent:${escaped(tokens.accent||"#dca64b")};--brand-accent:${escaped(tokens.accent||"#dca64b")};${css}}</style></head><body>${fixtureHtml}</body></html>`);
  fs.writeFileSync(path.join(projectRoot,"hyperframes.json"),JSON.stringify({width:1920,height:1080,fps:30,duration:Number(slots.timing?.durationSec)||Number(slots.durationSec)||8},null,2));
  fs.writeFileSync(path.join(projectRoot,"catalog-binding.json"),JSON.stringify({schemaVersion:1,itemId:item.id,itemVersion:item.version,slots,brandTokens,boundSlots:bound.boundSlots},null,2));
  return projectRoot;
}

export function bindStoryboardCatalogSelections({storyboard,index,profile,standards={},history={},bindings={}}={}) {
  if(!storyboard||!Array.isArray(storyboard.beats)||!index||!Array.isArray(index.items))throw new Error("catalog-storyboard: storyboard and complete catalog index are required");
  const result=structuredClone(storyboard),report=[];
  for(const beat of result.beats){
    const id=beat.creativeIntent?.treatment?.catalogItemId||beat.creativeIntent?.catalogItemId;
    if(!id)continue;
    const ranked=rankCatalogForBeat(index,{profile,beat,standards,history});
    const selected=ranked.find(item=>item.id.toLowerCase()===String(id).toLowerCase());
    const reason=String(beat.creativeIntent?.catalogReason||beat.creativeIntent?.rationale||"").trim();
    if(!selected)throw new Error(`catalog-storyboard: unknown item ${id} on beat ${beat.id}`);
    if(!selected.allowed)throw new Error(`catalog-storyboard: item ${id} excluded by channel policy (${selected.excludedBy})`);
    if(reason.length<24)throw new Error(`catalog-storyboard: beat ${beat.id} needs an item-specific selection reason`);
    if(selected.tier==="catalog"){
      const binding=bindings[`${beat.id}:${selected.id}`]||bindings[selected.id];
      if(!binding||binding.fixtureStatus!=="passed"||binding.tier!=="catalog"||binding.version!==selected.version)throw new Error(`catalog-storyboard: generic item ${selected.id} has not been bound and fixture-verified`);
      beat.media={...beat.media,catalogItem:{id:selected.id,version:selected.version,tier:"catalog",slots:binding.slotContract.slots,fixtureCacheKey:binding.fixtureCacheKey,fixtureStatus:binding.fixtureStatus},catalogReason:reason};
    }else{
      beat.media={...beat.media,catalogItem:{id:selected.id,version:selected.version,tier:"integrated"},catalogReason:reason};
    }
    report.push({beatId:beat.id,itemId:selected.id,tier:selected.tier,rank:selected.rankScore,reason});
  }
  return{storyboard:result,selections:report};
}
