import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {renderHyperFramesGpu} from "./hyperframes_render_wrapper.mjs";
import {renameWithRetry} from "./files.mjs";
import {writeCatalogMountProject} from "./catalog_mount_harness.mjs";
import {catalogQueryForUnit, searchCatalog as runCatalogIntentSearch} from "./catalog_intent_search.mjs";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/concepts/variables, https://hyperframes.heygen.com/developers/catalog-search, and https://hyperframes.heygen.com/packages/cli — declared variables mount through data-variable-values and catalog rank comes from the CLI.

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const text = value => String(value ?? "").trim();
const unique = values => [...new Set(values.map(text).filter(Boolean))];
const words = value => new Set(String(value || "").toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 2));
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const atomicJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, {flag:"wx"});
  renameWithRetry(tmp, file, {removeSourceOnFailure: true});
};

function metadataFor(id, inventoryRecords) {
  return [...inventoryRecords].reverse().find(row => row?.name?.toLowerCase() === id.toLowerCase() && row.sourceCollection === "HeyGen HyperFrames registry / CLI catalog") || {};
}

function slotNeeds(item) {
  const sourceText = `${item.id} ${item.title} ${item.description} ${(item.tags || []).join(" ")} ${(item.category || []).join(" ")}`;
  const tokenSet = words(sourceText);
  const categories = (item.category || []).join(" ").toLowerCase();
  const decorativeOnly = (item.factualSafetyNotes || []).some(note => /decorative treatment only/i.test(note));
  const needs = [];
  const typeForVariable = variable => variable.type === "image" ? "image" : variable.type === "video" ? "video" : variable.type === "audio" ? "audio" : variable.type === "data" ? "data" : "text";
  for (const variable of Array.isArray(item.variables) ? item.variables : []) {
    if (!variable || variable.role !== "content" || typeof variable.id !== "string") continue;
    const type = typeForVariable(variable);
    if (decorativeOnly && type === "data") continue;
    needs.push({type,required:true,reason:`declared content variable: ${variable.id}`});
  }
  if (/image|photo|gallery|picture|thumbnail|showcase/.test(`${categories} ${[...tokenSet].join(" ")}`)) needs.push({type:"image",required:true,reason:"item presents image/media slots"});
  if (/video|footage|clip|reel/.test(`${categories} ${[...tokenSet].join(" ")}`)) needs.push({type:"video",required:true,reason:"item presents video/media slots"});
  if (!decorativeOnly && /data|chart|graph|stat|number|counter|finance/.test(`${categories} ${[...tokenSet].join(" ")}`)) needs.push({type:"data",required:true,reason:"item presents factual data slots; bind cited values"});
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
    slots:[],variables:Array.isArray(row.variables)?JSON.parse(JSON.stringify(row.variables)):[],tone:[],energy:"medium",nicheSuitabilityHints:[],factualSafetyNotes:[],compatibility:{},license:"",licenseEvidence:"",
    tier:port?"integrated":"catalog",integratedTreatment:port || null,
  };
  item.factualSafetyNotes=factualSafety(item,source);
  item.slots=slotNeeds({...item,variableCount:source.variableCount,durationSeconds:source.durationSeconds});
  Object.assign(item,toneEnergy(item));
  item.nicheSuitabilityHints=nicheHints(item,source);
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
  return{schemaVersion:1,kind:"hyperframes-catalog-index",generatedAt:now.toISOString(),pinnedHyperFramesVersion:pinnedVersion,source:{registry:"npx hyperframes catalog --json",inventory:"build/fixtures/orders/W63/catalog_inventory.json",integrated:"build/config/hyperframes_catalog_adopted.json"},counts,items};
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

export function rankCatalogForBeat(index,{root=process.cwd(),profile={},beat={},standards={},history={},searchCatalogFn=runCatalogIntentSearch}={}) {
  const policy=catalogPolicyFor(profile), preferred=new Set(policy.preferItems.map(value=>String(value).toLowerCase()));
  const used=new Map(Object.entries(history.itemCounts||{}).map(([id,count])=>[id.toLowerCase(),Number(count)||0]));
  const familyUsed=new Map(Object.entries(history.familyCounts||{}).map(([id,count])=>[id.toLowerCase(),Number(count)||0]));
  // Keep the pre-search overlap inputs as the labelled tie-break/fallback. The
  // official CLI query is built separately from the narrower documented fields.
  const intent=words(`${beat.intent||""} ${beat.cue||""} ${beat.visual_intent||beat.visualIntent||""} ${beat.media?.evidenceIntent||""} ${beat.sectionName||""} ${beat.media?.mediaType||""} ${beat.niche||""}`);
  const standardsText=JSON.stringify(standards.beatThem||standards.variation||{}).toLowerCase();
  const query=catalogQueryForUnit(beat), types=[...new Set((index.items||[]).filter(item=>item.tier!=="integrated"&&["block","component"].includes(item.type)).map(item=>item.type))].sort();
  const searchEvidence=[],cliRanks=new Map();
  for(const type of types){
    const evidence=searchCatalogFn({root,query,type});searchEvidence.push(evidence);
    if(evidence?.tier==="words"||evidence?.tier==="on-device")for(const row of evidence.results||[])cliRanks.set(`${String(row.type||type).toLowerCase()}\0${String(row.name||"").toLowerCase()}`,{rank:Number(row.rank),tier:evidence.tier});
  }
  const cliUnavailable=searchEvidence.some(row=>row?.tier==="unavailable");
  const ranked=index.items.map(item=>{
    const policyStatus=catalogItemPolicyStatus(item,policy);
    const itemWords=words(`${item.id} ${item.title} ${item.description} ${(item.tags||[]).join(" ")} ${(item.category||[]).join(" ")} ${(item.nicheSuitabilityHints||[]).map(row=>`${row.niche} ${row.note}`).join(" ")}`);
    let relevance=0;for(const word of intent)if(itemWords.has(word))relevance++;
    const family=String(item.integratedTreatment?.family||item.category?.[0]||"").toLowerCase();
    const historyPenalty=Math.min(40,(used.get(item.id.toLowerCase())||0)*8+(familyUsed.get(family)||0)*2);
    const preferredBonus=preferred.has(item.id.toLowerCase())?200:0;
    const standardsBonus=standardsText.includes(item.id.toLowerCase())?3:0;
    const rankScore=(item.tier==="integrated"?1000:0)+preferredBonus+relevance*5+standardsBonus-historyPenalty;
    const cli=cliRanks.get(`${String(item.type||"").toLowerCase()}\0${String(item.id||"").toLowerCase()}`);
    const rankSource=!cliUnavailable&&cli?`cli:${cli.tier}`:"fallback:word-overlap";
    return{...item,...policyStatus,rankScore,rankSource,...(rankSource.startsWith("cli:")?{catalogCliRank:cli.rank}:{}),selectionHint:policyStatus.allowed?"eligible: official catalog search rank; word-overlap is a labelled tie-break or fallback":"excluded by channel catalog policy; retained in the full catalog index"};
  }).sort((a,b)=>{
    const integrated=(a.tier==="integrated"?0:1)-(b.tier==="integrated"?0:1);if(integrated)return integrated;
    const eligible=Number(b.allowed)-Number(a.allowed);if(eligible)return eligible;
    const preferredOrder=Number(preferred.has(String(b.id).toLowerCase()))-Number(preferred.has(String(a.id).toLowerCase()));if(preferredOrder)return preferredOrder;
    const aCli=a.rankSource.startsWith("cli:"),bCli=b.rankSource.startsWith("cli:");if(aCli!==bCli)return aCli?-1:1;
    if(aCli&&bCli&&a.catalogCliRank!==b.catalogCliRank)return a.catalogCliRank-b.catalogCliRank;
    return b.rankScore-a.rankScore||a.id.localeCompare(b.id);
  });
  Object.defineProperty(ranked,"searchEvidence",{value:searchEvidence,enumerable:false});
  return ranked;
}

function stringValues(value) {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringValues);
  if (value && typeof value === "object") return Object.values(value).flatMap(stringValues);
  return [];
}

function sameJson(left,right) { return JSON.stringify(left)===JSON.stringify(right); }

export function validateCatalogSlots(item,slots,evidence=null) {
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
  const decorative=(item?.factualSafetyNotes||[]).some(note=>/decorative treatment only/i.test(note));
  if(decorative&&(item.slots||[]).some(need=>need.type==="data"))errors.push("decorative-only catalog items cannot declare a factual data slot");
  const factualData=slots.data;
  if(factualData!==undefined){
    const claim=evidence?.claims?.[factualData.claimKey];
    if(!evidence||!claim||factualData.sourceId!==claim.sourceId||!evidence.beatSourceIds?.includes(factualData.sourceId)||!evidence.sourceIds?.includes(factualData.sourceId)||!evidence.censusAsset?.evidenceSources?.includes(factualData.sourceId))errors.push("data slots must bind an exact script claim, beat source id, and census evidence source");
    else {
      const expected=claim.value?.rows||claim.value?.points||claim.value;
      if(!sameJson(factualData.rows||factualData.points,expected))errors.push("chart rows/points differ from the exact reviewed script claim");
      if(decorative)errors.push("decorative-only catalog items cannot carry factual data or claims");
    }
  }
  for(const type of ["image","video"]){
    const value=slots[type];if(value===undefined)continue;
    const file=typeof value==="string"?value:value.file;
    const allocation=evidence?.censusAsset;
    const absolute=allocation?.file?path.resolve(evidence?.root||process.cwd(),allocation.file):"";
    const liveHash=absolute&&absolute.startsWith(`${path.resolve(evidence?.root||process.cwd())}${path.sep}`)&&fs.existsSync(absolute)?sha(fs.readFileSync(absolute)):null;
    if(!allocation||allocation.status!=="ready"||allocation.file!==file||!allocation.sha256||liveHash!==allocation.sha256||value?.sha256&&value.sha256!==allocation.sha256||!evidence?.censusAsset?.evidenceSources?.length)errors.push(`${type} slots must match the exact current reviewed, hash-bound census asset for this beat`);
    else if(decorative&&value?.claim)errors.push("decorative-only catalog items cannot attach factual claims to media slots");
  }
  if(slots.text!==undefined){
    const values=stringValues(slots.text).map(value=>value.trim()).filter(Boolean);
    const allowed=new Set(evidence?.allowedText||[]);
    if(values.some(value=>!allowed.has(value)))errors.push("text slots must copy exact on-screen or reviewed claim text from the bound script beat");
    if(decorative&&values.some(value=>evidence?.claimText?.includes(value)))errors.push("decorative-only catalog items cannot carry factual claim text");
  }
  if(decorative&&(slots.data!==undefined||Object.values(slots).some(value=>value&&typeof value==="object"&&("claim" in value||"claimId" in value||"claims" in value||"sourceId" in value))))errors.push("decorative-only catalog items cannot carry factual claims");
  return{valid:errors.length===0,errors};
}

function registryHashManifest(root){
  const manifest=readJson(path.join(root,"build/config/hyperframes_registry_hashes.json"));
  if(manifest?.schemaVersion!==1||!/^\d+\.\d+\.\d+$/.test(String(manifest.pinnedHyperFramesVersion||""))||!manifest.items||typeof manifest.items!=="object"||Array.isArray(manifest.items))throw new Error("catalog-hash-pin-missing: protected registry hash manifest is missing or malformed");
  return manifest;
}

export function verifyCatalogRegistryFiles({root=process.cwd(),item,files}={}){
  const manifest=registryHashManifest(root),pin=manifest.items[item?.id];
  if(!pin||pin.itemVersion!==item.version||pin.hyperframesVersion!==item.compatibility?.pinnedHyperFrames||pin.hyperframesVersion!==manifest.pinnedHyperFramesVersion||!pin.files||typeof pin.files!=="object"||Array.isArray(pin.files))throw new Error(`catalog-hash-pin-missing: no immutable registry file hashes are pinned for ${item?.id||"unknown item"}`);
  const actual=(files||[]).map(row=>typeof row==="string"?{path:row}:row);
  const expectedPaths=Object.keys(pin.files).sort(),actualPaths=actual.map(row=>String(row?.path||"").replaceAll("\\","/")).sort();
  if(!actual.length||!sameJson(actualPaths,expectedPaths))throw new Error(`catalog-hash-pin-mismatch: installed file set differs from protected hashes for ${item.id}`);
  const rootPath=path.resolve(root);
  for(const row of actual){
    const relative=String(row.path||"").replaceAll("\\","/");
    if(!relative||path.isAbsolute(relative)||relative.split("/").includes(".."))throw new Error(`catalog-hash-pin-mismatch: unsafe installed path ${relative}`);
    const file=path.resolve(rootPath,relative),expected=String(pin.files[relative]||"");
    if(!file.startsWith(`${rootPath}${path.sep}`)||!fs.existsSync(file)||!fs.statSync(file).isFile()||!/^([a-f0-9]{64})$/i.test(expected)||sha(fs.readFileSync(file))!==expected)throw new Error(`catalog-hash-pin-mismatch: registry content hash differs for ${relative}`);
  }
  return {itemId:item.id,itemVersion:item.version,hyperframesVersion:pin.hyperframesVersion,files:expectedPaths.map(relative=>({path:relative,sha256:pin.files[relative]}))};
}

export function catalogEvidenceForBeat({root=process.cwd(),episode,beatId,allocationId,census}={}){
  const base=path.join(root,"scripts",episode||"");
  let scriptBeats,sources;
  try{scriptBeats=readJson(path.join(base,"beats.json"));sources=readJson(path.join(base,"sources.json"));}catch{return null;}
  const beats=Array.isArray(scriptBeats)?scriptBeats:scriptBeats?.beats;
  const beat=Array.isArray(beats)?beats.find(row=>row?.id===beatId):null;
  const allocation=census?.allocations?.find(row=>row?.allocationId===allocationId&&row?.beatId===beatId);
  const censusItem=census?.items?.find(row=>row?.allocationId===allocationId&&row?.status==="ready"&&row?.selected?.file===allocation?.selectedFile);
  if(!beat||!allocation||allocation.status!=="ready"||!censusItem||!Array.isArray(beat.sourceIds)||!Array.isArray(censusItem.evidenceSources))return null;
  const sourceRows=Array.isArray(sources)?sources:sources?.sources;
  const sourceIds=Array.isArray(sourceRows)?sourceRows.map(row=>row?.id).filter(Boolean):[];
  const claims={};
  for(const [key,value] of Object.entries(beat.claims||{})){
    if(key==="sourceId")continue;
    const rowSourceIds=Array.isArray(value)?[...new Set(value.map(row=>row?.sourceId).filter(Boolean))]:[];
    const sourceId=key==="stat"?value?.sourceId:value?.sourceId||beat.claims?.sourceId|| (rowSourceIds.length===1?rowSourceIds[0]:null);
    if(sourceId)claims[key]={sourceId,value};
  }
  const claimText=Object.values(claims).flatMap(row=>stringValues(row.value));
  return {root,beatSourceIds:beat.sourceIds,sourceIds,claims,claimText,allowedText:[...(Array.isArray(beat.onScreenText)?beat.onScreenText:[]),...claimText],censusAsset:{status:allocation.status,file:allocation.selectedFile,sha256:censusItem.selected?.fileSha256,evidenceSources:censusItem.evidenceSources}};
}

export function resolveGenericCatalogEmission({root=process.cwd(),media}={}){
  const item=media?.catalogItem;
  if(!item||item.tier!=="catalog"||item.fixtureStatus!=="passed"||!item.id||!item.version||!Array.isArray(item.installedFiles))throw new Error("generic catalog render binding is incomplete or unverified");
  if(typeof item.fixtureCacheKey!=="string"||!/^([a-f0-9]{64})$/i.test(item.fixtureCacheKey))throw new Error("generic catalog render binding has no verified fixture cache identity");
  const fixtureFile=path.join(root,"build/runtime/catalog-fixtures",`${item.fixtureCacheKey}.json`);
  let fixture;try{fixture=readJson(fixtureFile);}catch{throw new Error(`generic catalog item ${item.id} has no current fixture proof`);}
  const slotBindingsHash=sha(JSON.stringify(item.slots||{})),brandTokensHash=sha(JSON.stringify(item.brandTokens||{}));
  if(genericFixtureCacheKey({id:item.id,version:item.version,compatibility:{pinnedHyperFrames:registryHashManifest(root).pinnedHyperFramesVersion}},item.brandTokens||{},item.slots||{})!==item.fixtureCacheKey)throw new Error(`generic catalog item ${item.id} fixture cache identity does not bind its slot and brand values`);
  if(fixture?.status!=="passed"||fixture.cacheKey!==item.fixtureCacheKey||fixture.itemId!==item.id||fixture.itemVersion!==item.version||fixture.slotBindingsHash!==slotBindingsHash||fixture.brandTokensHash!==brandTokensHash||!Array.isArray(fixture.installedFiles)||!sameJson(fixture.installedFiles,item.installedFiles)||!fixture.renderPath||!fixture.renderSha256)throw new Error(`generic catalog item ${item.id} fixture proof does not match its locked storyboard binding`);
  const fixtureRender=path.resolve(root,fixture.renderPath),rootPath=path.resolve(root);
  if(!fixtureRender.startsWith(`${rootPath}${path.sep}`)||!fs.existsSync(fixtureRender)||sha(fs.readFileSync(fixtureRender))!==fixture.renderSha256)throw new Error(`generic catalog item ${item.id} fixture render is missing or changed`);
  const pinnedVersion=registryHashManifest(root).pinnedHyperFramesVersion;
  const pin=verifyCatalogRegistryFiles({root,item:{id:item.id,version:item.version,compatibility:{pinnedHyperFrames:pinnedVersion}},files:item.installedFiles});
  const html=pin.files.find(row=>row.path.endsWith(".html"));
  if(!html)throw new Error(`generic catalog item ${item.id} has no pinned HTML composition`);
  return {id:item.id,version:item.version,file:path.join(root,html.path),relativeFile:html.path,sha256:html.sha256};
}

export function genericFixtureCacheKey(item,brandTokens,slots={}) { return sha(JSON.stringify({schemaVersion:2,itemId:item.id,itemVersion:item.version,pinnedHyperFramesVersion:item.compatibility?.pinnedHyperFrames,brandTokens,slots})); }

export function createGenericCatalogBindingRecord(binding) {
  if (binding?.tier !== "catalog" || binding.fixtureStatus !== "passed" || !binding.itemId || !binding.version || !binding.fixtureCacheKey || !binding.slotContract || !Array.isArray(binding.installedFiles) || !binding.installedFiles.length) throw new Error("catalog-binding-record-invalid: generic selection needs a complete installed-file, typed-slot, and fixture proof");
  return {status:"bound",itemId:binding.itemId,itemVersion:binding.version,fixtureStatus:binding.fixtureStatus,fixtureCacheKey:binding.fixtureCacheKey,slotContract:binding.slotContract,installedFiles:binding.installedFiles,brandTokens:binding.brandTokens,slotBindingsHash:sha(JSON.stringify(binding.slotContract.slots))};
}

export async function installHyperFramesCatalogItem({root=process.cwd(),item,timeoutMs=120000,run=spawnSync}={}) {
  if(!item?.id||!item.version||!item.type||!['block','component'].includes(item.type))throw new Error("catalog-install-failed: incomplete or unsupported catalog item identity");
  const packageJson=readJson(path.join(root,"package.json")),installed=readJson(path.join(root,"node_modules","hyperframes","package.json"));
  const pinned=String(packageJson.devDependencies?.hyperframes||packageJson.dependencies?.hyperframes||"").replace(/^[~^]/,"");
  if(pinned!==item.compatibility?.pinnedHyperFrames||installed.version!==item.compatibility?.pinnedHyperFrames)throw new Error("catalog-install-failed: registry item is not bound to the currently pinned HyperFrames version");
  const manifest=registryHashManifest(root),pin=manifest.items[item.id];
  if(!pin||pin.itemVersion!==item.version||pin.hyperframesVersion!==item.compatibility.pinnedHyperFrames||!pin.files||typeof pin.files!=="object"||!Object.keys(pin.files).length)throw new Error(`catalog-hash-pin-missing: no immutable registry file hashes are pinned for ${item.id}`);
  const cli=path.join(root,"node_modules","hyperframes",typeof installed.bin==="string"?installed.bin:installed.bin?.hyperframes||"bin/hyperframes.mjs");
  const result=run(process.execPath,[cli,"add",item.id,"--dir",root,"--no-clipboard","--json"],{cwd:root,encoding:"utf8",timeout:timeoutMs,maxBuffer:8*1024*1024,shell:false,env:{...process.env,npm_config_ignore_scripts:"true",npm_config_offline:"true"}});
  if(result.error||result.status!==0)throw new Error(`catalog-install-failed: ${String(result.stderr||result.error?.message||`exit ${result.status}`).slice(0,1200)}`);
  let payload;try{payload=JSON.parse(result.stdout);}catch(error){throw new Error(`catalog-install-failed: HyperFrames did not return valid JSON (${error.message})`);}
  const files=payload.filesWritten||payload.files||payload.installedFiles||[];
  const typeDirectory=item.type==="block"?"compositions":"compositions/components";
  const discovered=[path.join(root,typeDirectory,`${item.id}.html`),path.join(root,typeDirectory,`${item.id}.json`) ].filter(file=>fs.existsSync(file));
  const relFiles=[...new Set([...files.map(file=>typeof file==="string"?file:file?.path).filter(Boolean).map(file=>path.isAbsolute(file)?path.relative(root,file):file.replaceAll("\\","/")),...discovered.map(file=>path.relative(root,file).replaceAll("\\","/"))])];
  if(!relFiles.length||relFiles.some(file=>file.startsWith("../")||path.isAbsolute(file)||!fs.existsSync(path.join(root,file))))throw new Error("catalog-install-failed: CLI did not confirm installed files inside the selected composition library");
  const registryContent=verifyCatalogRegistryFiles({root,item,files:relFiles});
  return{status:"installed",files:relFiles.map(relative=>({path:relative,sha256:registryContent.files.find(row=>row.path===relative)?.sha256||null})),itemId:item.id,itemVersion:item.version,registryContent,payloadSummary:{id:payload.id||payload.name||item.id}};
}

export function renderGenericCatalogFixture({root=process.cwd(),projectDir,outputFile,renderWrapper,requiresWebGpu=false}={}) {
  const render=renderWrapper||renderHyperFramesGpu;
  if(typeof render!=="function")throw new Error("catalog-fixture-failed: an isolated GPU render wrapper is required");
  const index=path.join(projectDir,"index.html");
  const html=fs.readFileSync(index,"utf8");
  if(!/Content-Security-Policy/i.test(html)||!/connect-src\s+'none'/i.test(html)||!/font-src\s+'self'\s+file:\s+data:/i.test(html))throw new Error("catalog-fixture-failed: offline CSP must block network egress and allow only cached local fonts");
  return render({root,projectDir,outputFile,networkIsolation:"csp-enforced",requiresWebGpu:requiresWebGpu===true});
}

// Both quote kinds: variable JSON is written into single-quoted attributes.
function escapeHtml(value) { return String(value).replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char])); }

export function applyGenericCatalogBindings(html,{slots={},brandTokens={},declaredVariables=[]}={}) {
  let output=String(html), bound=new Set();
  const declaredIds=new Set((Array.isArray(declaredVariables)?declaredVariables:[]).filter(row=>row&&typeof row.id==="string").map(row=>row.id.toLowerCase()));
  const substitutions=[];
  const replacement=(selector,before,after,reason="content slot has no declared registry variable")=>{
    if(String(before)!==String(after))substitutions.push({selector,beforeHash:sha(String(before)),afterHash:sha(String(after)),reason});
    return after;
  };
  const declared=[...output.matchAll(/data-hf-slot=["'](text|image|video|data|timing):([A-Za-z0-9_.-]+)["']/gi)].map(row=>({type:row[1].toLowerCase(),key:row[2]}));
  for(const variable of Array.isArray(declaredVariables)?declaredVariables:[]){
    if(variable?.role!=="content"||typeof variable.id!=="string")continue;
    const type=({image:"image",video:"video",audio:"audio",data:"data",timing:"timing"}[String(variable.type||"").toLowerCase()]||"text"),group=slots[type];
    if((group&&typeof group==="object"&&!Array.isArray(group)&&Object.hasOwn(group,variable.id)&&group[variable.id]!==undefined)||(group!==undefined&&typeof group!=="object"))bound.add(type);
  }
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
    if(declaredIds.has(key.toLowerCase()))return match;
    const value=slotValue(type,key);if(value===undefined)return match;bound.add(type);return replacement(`{{${type}.${key}}}`,match,escapeHtml(typeof value==="object"?JSON.stringify(value):value));
  });
  output=output.replace(/\{\{\s*brand\.([A-Za-z0-9_-]+)\s*\}\}/g,(match,key)=>{
    if(declaredIds.has(key.toLowerCase())||!Object.hasOwn(brandTokens,key))return match;return replacement(`{{brand.${key}}}`,match,escapeHtml(brandTokens[key]),"brand token has no declared registry variable");
  });
  output=output.replace(/<([A-Za-z][\w:-]*)([^>]*\bdata-hf-slot=["'](text|image|video|data|timing):([A-Za-z0-9_.-]+)["'][^>]*)>([\s\S]*?)<\/\1>/gi,(match,tag,attributes,type,key,content)=>{
    if(declaredIds.has(key.toLowerCase()))return match;
    const value=slotValue(type.toLowerCase(),key);if(value===undefined)return match;bound.add(type.toLowerCase());
    const rendered=type.toLowerCase()==="text"?escapeHtml(value):JSON.stringify(value);
    return replacement(`data-hf-slot=${type.toLowerCase()}:${key}`,match,`<${tag}${attributes}>${rendered}</${tag}>`);
  });
  output=output.replace(/<(img|video|source)([^>]*\bdata-hf-slot=["'](image|video):([A-Za-z0-9_.-]+)["'][^>]*)\s*\/?>/gi,(match,tag,attributes,type,key)=>{
    if(declaredIds.has(key.toLowerCase()))return match;
    const value=slotValue(type.toLowerCase(),key);if(value===undefined)return match;bound.add(type.toLowerCase());
    const file=typeof value==="string"?value:value.file;
    if(!file)throw new Error(`catalog-slot-contract-failed: ${type} slot ${key} requires a file path`);
    const attr=tag.toLowerCase()==="video"||tag.toLowerCase()==="source"?"src":"src";
    const clean=attributes.replace(/\s(?:src|poster)=["'][^"']*["']/gi,"");
    return replacement(`data-hf-slot=${type.toLowerCase()}:${key}`,match,`<${tag}${clean} ${attr}="${escapeHtml(file)}">`);
  });
  output=output.replace(/var\(\s*--([A-Za-z0-9_-]+)\s*,\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)|[a-zA-Z]+)\s*\)/g,(match,key)=>{const token=key.replace(/^brand-/,"");return Object.hasOwn(brandTokens,token)?replacement(`var(--${key})`,match,`var(--${key}, ${brandTokens[token]})`,"brand token has no declared registry variable"):match;});
  const unresolved=[...output.matchAll(/\{\{\s*(?:text|image|video|data|timing|brand)\.([A-Za-z0-9_.-]+)\s*\}\}/g)].map(row=>({match:row[0],id:row[1]})).filter(row=>!declaredIds.has(row.id.toLowerCase())).map(row=>row.match);
  if(unresolved.length)throw new Error(`catalog-slot-contract-failed: unresolved template slots ${unique(unresolved).join(", ")}`);
  for(const need of Object.keys(slots)){
    if(need==="timing")continue; // timing is bound by the HyperFrames host window.
    const group=slots[need],empty=group&&typeof group==="object"&&Object.keys(group).length===0; // an empty group supplies nothing (decorative items)
    if(!bound.has(need)&&group!==undefined&&!empty)throw new Error(`catalog-slot-contract-failed: ${need} input was supplied but the registry markup exposes no generic slot for it`);
  }
  for(const row of declared)if(!declaredIds.has(row.key.toLowerCase())&&slotValue(row.type,row.key)===undefined)throw new Error(`catalog-slot-contract-failed: registry ${row.type} slot ${row.key} has no bound value`);
  return{html:output,boundSlots:[...bound].sort(),substitutions};
}

export async function verifyGenericCatalogFixture({root=process.cwd(),item,slots,brandTokens,installed,fixtureCacheKey,renderWrapper,fixtureRoot="build/runtime/catalog-fixtures/projects"}={}) {
  const projectDir=createCatalogFixtureProject({root,item,slots,brandTokens,installedFiles:installed?.files,targetDirectory:fixtureRoot});
  const outputFile=path.join(projectDir,"fixture.mp4");
  const result=renderGenericCatalogFixture({root,projectDir,outputFile,renderWrapper,requiresWebGpu:item?.flags?.webgpu===true});
  const stat=fs.statSync(outputFile);if(stat.size<1024)throw new Error("catalog-fixture-failed: GPU fixture render produced an empty or implausibly small MP4");
  const renderSha256=sha(fs.readFileSync(outputFile));
  return{status:"passed",cacheKey:fixtureCacheKey,fixtureProject:path.relative(root,projectDir).replaceAll("\\","/"),renderPath:path.relative(root,outputFile).replaceAll("\\","/"),renderBytes:stat.size,renderSha256,gpu:result.gpu===true,browserGpu:result.browserGpu===true};
}

function cacheProofIsCurrent(fixture,{root,item,cacheKey,brandTokensHash,slotBindingsHash}) {
  if(fixture?.status!=="passed"||fixture.cacheKey!==cacheKey||fixture.itemId!==item.id||fixture.itemVersion!==item.version||fixture.brandTokensHash!==brandTokensHash||fixture.slotBindingsHash!==slotBindingsHash||!Array.isArray(fixture.installedFiles)||!fixture.installedFiles.length) return false;
  try { verifyCatalogRegistryFiles({root,item,files:fixture.installedFiles}); } catch { return false; }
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

export async function bindGenericCatalogItem({root=process.cwd(),item,slots,evidenceBinding=null,brandTokens,install=installHyperFramesCatalogItem,verifyFixture=verifyGenericCatalogFixture,renderWrapper,cacheDirectory="build/runtime/catalog-fixtures"}={}) {
  if(!item||item.tier!=="catalog")throw new Error("generic catalog binder requires a catalog-tier item");
  const checked=validateCatalogSlots(item,slots,evidenceBinding);if(!checked.valid)throw new Error(`catalog-slot-contract-failed: ${checked.errors.join("; ")}`);
  if(!brandTokens||typeof brandTokens!=="object"||Array.isArray(brandTokens))throw new Error("catalog-brand-contract-failed: brand token object is required");
  if(typeof install!=="function"||typeof verifyFixture!=="function")throw new Error("generic catalog binder requires on-demand installer and isolated fixture verifier");
  const cacheKey=genericFixtureCacheKey(item,brandTokens,slots),cacheRoot=path.resolve(root,cacheDirectory),cacheFile=path.join(cacheRoot,`${cacheKey}.json`),brandTokensHash=sha(JSON.stringify(brandTokens)),slotBindingsHash=sha(JSON.stringify(slots));
  if(!cacheRoot.startsWith(`${path.resolve(root)}${path.sep}`))throw new Error("catalog-cache-path-failed: fixture cache must remain inside project root");
  let fixture=fs.existsSync(cacheFile)?readJson(cacheFile):null;
  if(!cacheProofIsCurrent(fixture,{root,item,cacheKey,brandTokensHash,slotBindingsHash})){
    const installed=await install({root,item});
    if(installed?.status!=="installed"||!Array.isArray(installed.files)||!installed.files.length)throw new Error("catalog-install-failed: CLI did not confirm installed registry files");
    const registryContent=verifyCatalogRegistryFiles({root,item,files:installed.files});
    fixture=await verifyFixture({root,item,slots,brandTokens,installed,fixtureCacheKey:cacheKey,renderWrapper});
    if(!fixture||fixture.status!=="passed")throw new Error(`catalog-fixture-failed: ${fixture?.reason||"isolated GPU render did not pass"}`);
    const installedFiles=registryContent.files;
    const rootPath=path.resolve(root),installedFilesValid=installedFiles.every(row=>{
      if(!row?.path||!row.sha256||path.isAbsolute(row.path)||row.path.split(/[\\/]/).includes(".."))return false;
      const file=path.resolve(rootPath,row.path);
      return file.startsWith(`${rootPath}${path.sep}`)&&fs.existsSync(file)&&fs.statSync(file).isFile()&&sha(fs.readFileSync(file))===row.sha256;
    });
    if(!installedFilesValid)throw new Error("catalog-install-failed: installed files must be present and hash-bound inside the composition library");
    fixture={...fixture,status:"passed",cacheKey,itemId:item.id,itemVersion:item.version,brandTokensHash,slotBindingsHash,verifiedAt:new Date().toISOString(),installedFiles};
    atomicJson(cacheFile,fixture);
  }
  return{itemId:item.id,tier:"catalog",version:item.version,slotContract:{schemaVersion:1,slots},fixtureCacheKey:cacheKey,fixtureStatus:"passed",installedFiles:fixture.installedFiles||[],brandTokens,slotBindingsHash};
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

function ensureCatalogFixtureSubcomposition(html,item,width,height,variables=[]){
  const attributes=`data-composition-id="${escapeHtml(item.id)}" data-width="${Number(width)}" data-height="${Number(height)}"`;
  const addDimensions=tag=>{
    let updated=tag;
    if(!/\bdata-width\s*=/.test(updated))updated=updated.replace(/>$/,` data-width="${Number(width)}">`);
    if(!/\bdata-height\s*=/.test(updated))updated=updated.replace(/>$/,` data-height="${Number(height)}">`);
    if(Array.isArray(variables)&&variables.length&&!/\bdata-composition-variables\s*=/.test(updated))updated=updated.replace(/>$/,` data-composition-variables='${escapeHtml(JSON.stringify(variables))}'>`);
    return updated;
  };
  const bodyMatch=/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(html);
  if(bodyMatch){
    const bodyContent=bodyMatch[1];
    const compositionRoot=/<[a-z][\w:-]*\b[^>]*\bdata-composition-id\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)[^>]*>/i.exec(bodyContent);
    if(compositionRoot){const updated=bodyContent.replace(compositionRoot[0],addDimensions(compositionRoot[0]));return html.replace(bodyMatch[0],bodyMatch[0].replace(bodyContent,updated));}
    const wrapped=`<div ${attributes}>${bodyContent}</div>`;
    return html.replace(bodyMatch[0],bodyMatch[0].replace(bodyContent,wrapped));
  }
  const headMatch=/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i.exec(html);
  const head=headMatch?.[1]||"";
  const content=html.replace(/<!doctype[^>]*>/i,"").replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/i,"").replace(/<\/?(?:html|body)\b[^>]*>/gi,"");
  const bodyContent=`<div ${attributes}>${content}</div>`;
  return `<!doctype html><html><head>${head}</head><body>${bodyContent}</body></html>`;
}

export function createCatalogFixtureProject({root=process.cwd(),item,slots,brandTokens,installedFiles,targetDirectory="build/runtime/catalog-fixtures/projects"}={}) {
  if(!item||!Array.isArray(installedFiles)||!installedFiles.length)throw new Error("catalog-fixture-project: item and installed registry files are required");
  if(!/^[a-z0-9][a-z0-9-]*$/i.test(item.id))throw new Error("catalog-fixture-project: invalid registry item id");
  const fixtureKey=genericFixtureCacheKey(item,brandTokens,slots);
  const fixtureBase=path.resolve(root,targetDirectory), projectRoot=path.join(fixtureBase,`${sha(item.id).slice(0,16)}-${fixtureKey.slice(0,16)}`);
  if(!projectRoot.startsWith(`${fixtureBase}${path.sep}`))throw new Error("catalog-fixture-project: unsafe project directory");
  const repoRoot=path.resolve(root);
  if(fs.existsSync(projectRoot))fs.rmSync(projectRoot,{recursive:true,force:true});
  fs.mkdirSync(path.join(projectRoot,"compositions"),{recursive:true});
  const htmlRow=installedFiles.find(row=>(typeof row==="string"?row:row.path)?.endsWith(".html"));if(!htmlRow)throw new Error("catalog-fixture-project: installed registry item has no HTML source");
  const htmlSource=typeof htmlRow==="string"?htmlRow:htmlRow.path;
  for(const row of installedFiles){
    const relative=typeof row==="string"?row:row.path;
    if(!relative||path.isAbsolute(relative)||relative.split(/[\\/]/).includes(".."))throw new Error("catalog-fixture-project: unsafe installed file path");
    const sourceRelative=typeof row==="string"?row:(row.sourcePath||row.path);
    const source=path.resolve(root,sourceRelative);if(!source.startsWith(`${repoRoot}${path.sep}`)||!fs.existsSync(source)||!fs.statSync(source).isFile())throw new Error(`catalog-fixture-project: installed file missing or outside root: ${sourceRelative}`);
    const target=path.resolve(projectRoot,relative);if(!target.startsWith(`${projectRoot}${path.sep}`))throw new Error("catalog-fixture-project: file target escapes isolated project");
    fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source,target);
  }
  const fixtureHtmlPath=path.resolve(projectRoot,htmlSource); let html=fs.readFileSync(fixtureHtmlPath,"utf8");
  const bound=applyGenericCatalogBindings(html,{slots,brandTokens:brandTokens||{}});html=bound.html;
  const registryPath=path.join(projectRoot,"registry-item.json");
  let registryItem={};try{registryItem=readJson(registryPath);}catch{}
  const registryType=String(registryItem?.type||item.type||"").toLowerCase().replace(/^hyperframes:/,"");
  if(registryType==="block"){
    const dimensions=registryItem.dimensions||item.dimensions||item.integratedTreatment?.dimensions||{};
    html=ensureCatalogFixtureSubcomposition(html,item,dimensions.width||1920,dimensions.height||1080,registryItem.variables||[]);
    fs.writeFileSync(fixtureHtmlPath,html);
  }
  const mount=writeCatalogMountProject({root,projectRoot,item,registryItem,slots:slots||{},brandTokens:brandTokens||{},installedFiles:installedFiles.map(row=>typeof row==="string"?{path:row}:{...row,path:row.path||row.file})});
  fs.writeFileSync(path.join(projectRoot,"catalog-binding.json"),JSON.stringify({schemaVersion:1,itemId:item.id,itemVersion:item.version,slots,brandTokens,boundSlots:bound.boundSlots},null,2));
  fs.writeFileSync(path.join(projectRoot,"catalog-mount.json"),`${JSON.stringify({registryType:mount.registryType,shape:mount.shape.kind,compositionId:mount.shape.compositionId,sourceShape:mount.sourceShape,sourceProbe:{name:"standalone-source-probe",shape:mount.sourceShape},ground:mount.ground,variables:{definitions:mount.variableDefinitions,boundValues:mount.variableValues},durationSec:mount.duration,width:mount.width,height:mount.height,recipe:mount.recipe},null,2)}\n`);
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
      beat.media={...beat.media,catalogItem:{id:selected.id,version:selected.version,tier:"catalog",slots:binding.slotContract.slots,fixtureCacheKey:binding.fixtureCacheKey,fixtureStatus:binding.fixtureStatus,installedFiles:binding.installedFiles,brandTokens:binding.brandTokens},catalogReason:reason};
    }else{
      beat.media={...beat.media,catalogItem:{id:selected.id,version:selected.version,tier:"integrated"},catalogReason:reason};
    }
    report.push({beatId:beat.id,itemId:selected.id,tier:selected.tier,rank:selected.rankScore,reason});
  }
  return{storyboard:result,selections:report};
}
