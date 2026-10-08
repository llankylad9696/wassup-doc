import crypto from "node:crypto";
import fs from "node:fs";
import {SUPPORTED_LICENSES} from "./rights_licenses.mjs";

const fail=(code,message)=>Object.assign(new Error(message),{code});
const isObject=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const exactKeys=(value,keys)=>isObject(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const sortedValue=value=>Array.isArray(value)?value.map(sortedValue):isObject(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sortedValue(value[key])])):value;
const hashText=value=>crypto.createHash("sha256").update(value).digest("hex");

export const AUDIO_SOURCE_CLASSES_FILE="build/config/audio_source_classes.json";
export const AUDIO_KINDS=Object.freeze(["music","sfx"]);
export const AUDIO_MEDIA_TYPES=Object.freeze(["audio","music","sfx"]);
export const AUDIO_ACQUISITIONS=Object.freeze(["owned-library","search","generated","catalog"]);
export const AUDIO_COST_CLASSES=Object.freeze(["free","owned","prepaid-credits"]);
export const AUDIO_USE_STATUSES=Object.freeze(["APPROVED_USE","BLOCKED"]);
export const SILENCE_WILDCARD="*";
export const BED_DENSITY_DEFAULT_KEY="default";
export const AUDIO_SOURCE_EXCLUSION_CODES=Object.freeze(["SOURCE_CLASS_UNREGISTERED","SOURCE_CLASS_NOT_APPROVED","SOURCE_CLASS_KIND_FORBIDDEN","AUDIO_ROUTE_UNQUALIFIED","SOURCE_CLASS_LICENSE_FORBIDDEN"]);

export function canonicalHash(value){return hashText(JSON.stringify(sortedValue(value)));}

export function validateAudioSourceClassRegistry(registry){
  const errors=[];
  if(!exactKeys(registry,["schemaVersion","policy","classes"]))return {ok:false,errors:["registry must contain exactly schemaVersion, policy, classes"]};
  if(registry.schemaVersion!=="AudioSourceClassRegistryV1")errors.push("registry schemaVersion must be AudioSourceClassRegistryV1");
  if(!exactKeys(registry.policy,["rule","maxIncrementalCostUsd"])||typeof registry.policy.rule!=="string"||!registry.policy.rule.trim()||registry.policy.maxIncrementalCostUsd!==0)errors.push("policy must contain a non-empty rule and zero maxIncrementalCostUsd");
  if(!Array.isArray(registry.classes)||!registry.classes.length)errors.push("classes must be a non-empty array");
  const ids=new Set(),classKeys=["id","displayName","kinds","providerIds","acquisition","licenses","cost","useStatus","blockedReason","useAuthority","evidence"];
  for(const [index,row] of (Array.isArray(registry.classes)?registry.classes:[]).entries()){
    const label=typeof row?.id==="string"?row.id:`classes[${index}]`;
    if(!exactKeys(row,classKeys)){errors.push(`${label} must contain exactly ${classKeys.join(", ")}`);continue;}
    if(typeof row.id!=="string"||!/^[a-z0-9][a-z0-9-]*$/.test(row.id))errors.push(`${label} id is invalid`);
    else if(ids.has(row.id))errors.push(`${label} id is duplicated`);else ids.add(row.id);
    if(typeof row.displayName!=="string"||!row.displayName.trim())errors.push(`${label} displayName must be non-empty`);
    if(typeof row.evidence!=="string"||!row.evidence.trim())errors.push(`${label} evidence must be non-empty`);
    if(!Array.isArray(row.kinds)||!row.kinds.length||new Set(row.kinds).size!==row.kinds.length||row.kinds.some(kind=>!AUDIO_KINDS.includes(kind)))errors.push(`${label} kinds must be a non-empty unique list of supported audio kinds`);
    if(!Array.isArray(row.providerIds)||!row.providerIds.length||new Set(row.providerIds).size!==row.providerIds.length||row.providerIds.some(id=>typeof id!=="string"||!/^[a-z0-9][a-z0-9-]*$/.test(id)))errors.push(`${label} providerIds must be a non-empty unique list of provider ids`);
    if(!AUDIO_ACQUISITIONS.includes(row.acquisition))errors.push(`${label} acquisition is invalid`);
    if(row.licenses!==null&&(!Array.isArray(row.licenses)||!row.licenses.length||new Set(row.licenses).size!==row.licenses.length||row.licenses.some(license=>!SUPPORTED_LICENSES.includes(license))))errors.push(`${label} licenses must be null or a non-empty unique list of supported licenses`);
    if(row.acquisition==="search"&&row.licenses===null)errors.push(`${label} search acquisition requires an explicit licenses allow-list`);
    const costKeys=["costClass","incrementalCostUsd","budget"];
    if(!exactKeys(row.cost,costKeys)||!AUDIO_COST_CLASSES.includes(row.cost.costClass)||row.cost.incrementalCostUsd!==0)errors.push(`${label} cost must declare a supported class and zero incremental cost`);
    const budget=row.cost?.budget;
    if(budget!==null&&(!exactKeys(budget,["unit","maxPerEpisode"])||budget.unit!=="ai33-credits"||!Number.isInteger(budget.maxPerEpisode)||budget.maxPerEpisode<1))errors.push(`${label} budget must be null or a bounded ai33-credits budget`);
    if((row.cost?.costClass==="prepaid-credits")!==(budget!==null))errors.push(`${label} budget must be present exactly for prepaid-credits`);
    if(!AUDIO_USE_STATUSES.includes(row.useStatus))errors.push(`${label} useStatus is invalid`);
    if(row.useStatus==="BLOCKED"&&(typeof row.blockedReason!=="string"||!row.blockedReason.trim()))errors.push(`${label} blockedReason must be non-empty when blocked`);
    if(row.useStatus==="APPROVED_USE"&&row.blockedReason!==null)errors.push(`${label} blockedReason must be null when approved`);
    if(row.useAuthority!==null){
      if(!exactKeys(row.useAuthority,["statement","statementSha256"])||typeof row.useAuthority.statement!=="string"||!row.useAuthority.statement.trim()||!/^[a-f0-9]{64}$/.test(row.useAuthority.statementSha256||"")||hashText(row.useAuthority.statement)!==row.useAuthority.statementSha256)errors.push(`${label} useAuthority must contain a statement and its matching sha256`);
    }
    if(row.cost?.costClass==="prepaid-credits"&&row.useStatus==="APPROVED_USE"&&row.useAuthority===null)errors.push(`${label} approved prepaid-credits class requires useAuthority`);
  }
  return {ok:errors.length===0,errors};
}

export function loadAudioSourceClassRegistry({file=new URL("../../config/audio_source_classes.json",import.meta.url)}={}){
  if(!fs.existsSync(file))throw fail("MISSING_FIELD","audio source class registry is missing: build/config/audio_source_classes.json");
  let registry;try{registry=JSON.parse(fs.readFileSync(file,"utf8"));}catch{throw fail("SCHEMA_MISMATCH","audio source class registry is invalid: malformed JSON");}
  const checked=validateAudioSourceClassRegistry(registry);if(!checked.ok)throw fail("SCHEMA_MISMATCH",`audio source class registry is invalid: ${checked.errors.join("; ")}`);
  return Object.freeze({registry,registryHash:canonicalHash(registry)});
}

export function normalizeAudioLicense(value){return String(value??"").trim().toLowerCase()||null;}

export function classifyAudioSource({registry,audioPolicy,providerId,kind,license}){
  if(!AUDIO_KINDS.includes(kind))throw new TypeError("audio kind must be music or sfx");
  const listed=(registry?.classes||[]).filter(row=>row.providerIds.includes(providerId));
  if(!listed.length)return {ok:false,sourceClassId:null,code:"SOURCE_CLASS_UNREGISTERED"};
  const approved=listed.filter(row=>(audioPolicy?.sourceClasses||[]).includes(row.id));
  if(!approved.length)return {ok:false,sourceClassId:null,code:"SOURCE_CLASS_NOT_APPROVED"};
  const kindOk=approved.filter(row=>row.kinds.includes(kind));
  if(!kindOk.length)return {ok:false,sourceClassId:null,code:"SOURCE_CLASS_KIND_FORBIDDEN"};
  const usable=kindOk.filter(row=>row.useStatus==="APPROVED_USE");
  if(!usable.length)return {ok:false,sourceClassId:null,code:"AUDIO_ROUTE_UNQUALIFIED"};
  const normalized=normalizeAudioLicense(license),licensed=usable.filter(row=>row.licenses===null||row.licenses.includes(normalized));
  if(!licensed.length)return {ok:false,sourceClassId:null,code:"SOURCE_CLASS_LICENSE_FORBIDDEN"};
  return {ok:true,sourceClassId:licensed[0].id,code:null};
}

export function audioKindForCandidate({registry,providerId,mediaType}){
  if(!AUDIO_MEDIA_TYPES.includes(mediaType))return null;
  const kinds=[...new Set((registry?.classes||[]).filter(row=>row.providerIds.includes(providerId)).flatMap(row=>row.kinds))].sort();
  if(mediaType==="music"||mediaType==="sfx")return kinds.includes(mediaType)?mediaType:"none";
  return kinds.length===1?kinds[0]:"none";
}

export function validateAudioPolicySemantics({audioPolicy,registry}){
  const errors=[],classIds=new Set((registry?.classes||[]).map(row=>row.id));
  for(const id of audioPolicy?.sourceClasses||[])if(!classIds.has(id))errors.push(`audio policy source class ${id} is not registered`);
  for(const kind of AUDIO_KINDS){
    const seen=new Set();for(const row of audioPolicy?.allowedSilenceReasons?.[kind]||[]){
      if(row?.kind!==kind)errors.push(`silence row kind ${row?.kind} is listed under ${kind}`);
      const id=row?.requirementId;if(id!==SILENCE_WILDCARD&&typeof id==="string"&&id.includes(SILENCE_WILDCARD))errors.push(`silence row requirementId ${id} uses a partial wildcard`);
      const key=`${id}\0${row?.reason}`;if(seen.has(key))errors.push(`duplicate ${kind} silence reason ${row?.reason} for ${id}`);seen.add(key);
    }
  }
  for(const key of Object.keys(audioPolicy?.bedDensityByChapter||{}))if(key!==BED_DENSITY_DEFAULT_KEY&&key.includes(SILENCE_WILDCARD))errors.push(`bed density key ${key} uses a partial wildcard`);
  return {ok:errors.length===0,errors};
}

export function approvedSilenceRows({audioPolicy,kind,requirementId}){
  if(typeof requirementId!=="string"||!requirementId.trim()||requirementId===SILENCE_WILDCARD)throw new TypeError("silence lookup needs a concrete requirementId");
  const rows=audioPolicy?.allowedSilenceReasons?.[kind]||[],exact=rows.filter(row=>row.kind===kind&&row.requirementId===requirementId),seen=new Set(exact.map(row=>row.reason));
  return [...exact,...rows.filter(row=>row.kind===kind&&row.requirementId===SILENCE_WILDCARD&&!seen.has(row.reason)).map(row=>(seen.add(row.reason),row))].map(row=>({kind,requirementId,reason:row.reason}));
}

export function silenceReasonApproved({audioPolicy,kind,requirementId,reason}){return approvedSilenceRows({audioPolicy,kind,requirementId}).find(row=>row.reason===reason)||null;}

export function bedDensityLimit({audioPolicy,chapterId}){
  const values=audioPolicy?.bedDensityByChapter||{};if(Object.hasOwn(values,chapterId))return Number.isInteger(values[chapterId])?values[chapterId]:null;
  const fallback=values[BED_DENSITY_DEFAULT_KEY];return Number.isInteger(fallback)?fallback:null;
}
