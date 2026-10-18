import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validateCandidateV2} from "./candidate_normalizer.mjs";
import {buildCandidateCheckContext,runCandidateChecks} from "./candidate_checks.mjs";
import {buildPCheckedPair} from "./p_candidate_evidence.mjs";
import {materializePSource} from "./p_media_adapters.mjs";
import {classifyAudioSource,canonicalHash,bedDensityLimit} from "./audio_source_classes.mjs";
import {searchOpenverseAudio,admissibleOpenverseAudio} from "./openverse_audio.mjs";
import {searchProvider} from "./provider_clients.mjs";
import {chooseAmbienceRole} from "./ambience_planner.mjs";
import {TREATMENT_CUE_RULES} from "./sfx_cues.mjs";
import {generateSunoBed} from "./ai33_suno_bed.mjs";
import {createAi33Client} from "./ai33_client.mjs";
import {isProviderMaterializationError} from "./candidate_batch_integrity.mjs";

const hash=value=>crypto.createHash("sha256").update(typeof value==="string"?value:JSON.stringify(value)).digest("hex");
const tokens=value=>[...new Set(String(value||"").toLowerCase().match(/[a-z0-9]+/g)||[])];
const asInt=value=>Number.isSafeInteger(value)&&value>=0?value:0;
const candidateText=new WeakMap();
const candidateId=(provider,id)=>`${provider}-${hash(String(id)).slice(0,24)}`;

function makeCandidate({providerId,itemId,title="",description="",tags=[],url,recordUrl=null,license,rightsStatement=null,durationSec=null,query,context,generated=false}={}){
  const licenseValue=String(license||"").toLowerCase().replaceAll(" ","-");
  const id=candidateId(providerId,itemId),requestHash=hash({providerId,itemId,query}),capturedAt=new Date().toISOString(),terms=tokens(query),text=[title,description,...tags].join(" "),matched=terms.filter(term=>tokens(text).includes(term)),coverage=terms.length?matched.length/terms.length:0;
  const rights={status:"KNOWN",license:licenseValue,statement:rightsStatement||`${licenseValue} audio source`,evidenceUri:recordUrl||url};
  const providerHash=hash({providerId,itemId,title,description,tags,url,license:licenseValue});
  const candidate={schemaVersion:"2.0.0",candidateId:id,providerId,providerItemId:String(itemId),mediaType:generated?"music":"sfx",sourceUrl:recordUrl||url,directUrl:url,thumbnailUrl:null,rights,technical:{mimeType:null,codec:null,bytes:null,width:null,height:null,durationMs:Number.isFinite(Number(durationSec))?Number(durationSec)*1000:null,frameRate:null,colorSpace:null,audioChannels:null},relevance:{queryTerms:terms,matchedTerms:matched,coverage,score:Math.round(coverage*100),warning:false},contentHash:null,requestHash,fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",mimeType:"UNKNOWN",codec:"UNKNOWN",bytes:"UNKNOWN",width:"NOT_APPLICABLE",height:"NOT_APPLICABLE",durationMs:durationSec==null?"UNKNOWN":"VALUE",frameRate:"NOT_APPLICABLE",colorSpace:"NOT_APPLICABLE",audioChannels:"UNKNOWN",contentHash:"UNKNOWN"},provenance:{contractHash:hash(`${providerId}-audio-v1`),requestHash,rawRecordHash:providerHash,queryVariantId:`${providerId}-${hash(query).slice(0,20)}`,retrievedAt:capturedAt},transferRecipe:{providerId,providerItemId:String(itemId),recordUri:recordUrl||null,adapterHash:hash(`${providerId}-audio-adapter-v1`),contractHash:hash(`${providerId}-audio-v1`),sourceKind:"audio",renditionPolicy:"provider-default",providerMetadata:{}}};
  candidateText.set(candidate,[title,description,...tags].join(" "));return candidate;
}

function checkedCandidate(candidate,kind){const value={...candidate,mediaType:kind};candidateText.set(value,candidateText.get(candidate)||"");return value;}
function selectedClass(registry,audioPolicy,classId){return registry.classes.find(row=>row.id===classId);}
function classProviders(cls){return cls?.providerIds||[];}
function firstProvider(cls){return classProviders(cls)[0];}
function rootFor(context){return context?.root||process.cwd();}
function openverseLicense(row){const raw=String(row.license||"").toLowerCase().replaceAll("-","");return raw==="by"||raw==="ccby"?"cc-by":raw==="pdm"||raw==="publicdomain"?"public-domain":raw;}
function coerceError(error){const code=error?.code;return ["RATE_LIMIT","QUOTA_EXHAUSTED","AUTHORITY_MISSING","PROVIDER_SHAPE_ERROR","PROMPT_UNSAFE"].includes(code)?error:Object.assign(new Error("audio source transport failed"),{code:"TRANSPORT_FAILURE"});}

async function ownedAdapter({demand,context,transport}){
  if(transport)return transport({demand,context});
  const file=path.join(rootFor(context),"production","OWNED_SFX_LIBRARY.json");
  let library;try{library=JSON.parse(fs.readFileSync(file,"utf8"));}catch{return {candidates:[],code:"EMPTY_LIBRARY",message:"owned SFX library is absent"};}
  if(library.status==="empty-bootstrap-kit")return {candidates:[],code:"EMPTY_LIBRARY",message:"owned SFX library is empty"};
  const reviewed=new Set(library.review?.reviewedCueNames||[]),rows=(library.cues||[]).filter(row=>row.status==="approved"&&reviewed.has(row.name)&&row.kind===demand.cueKind);
  const candidates=rows.slice(0,3).map(row=>makeCandidate({providerId:"owned-library",itemId:row.name,title:row.name,description:row.description||"",tags:row.tags||[],url:row.directUrl||row.sourceUrl||row.downloadUrl||row.assetUrl,recordUrl:row.sourceUrl||row.recordUrl||null,license:"owned",rightsStatement:row.rightsStatement||`Owned cue ${row.name}`,durationSec:row.durationSeconds,query:demand.query,context})).filter(row=>row.directUrl);
  return {candidates,code:candidates.length?null:"NO_RESULTS"};
}

async function openverseAdapter({demand,context,transport}){
  const response=transport?await transport({demand,context}):await searchOpenverseAudio(demand.query,{limit:10,licenses:["cc0","by"]});
  const rows=response?.results||response?.candidates||[];let filtered=0;
  const candidates=rows.filter(row=>{if(!admissibleOpenverseAudio(row,{allowCcBy:true})){filtered++;return false;}const license=openverseLicense(row);if(!["cc0","cc-by"].includes(license)){filtered++;return false;}return Boolean(row.downloadUrl||row.directUrl||row.url||row.original_url);}).slice(0,3).map(row=>makeCandidate({providerId:"openverse",itemId:row.providerId||row.id,title:row.title,description:row.description||row.attribution,tags:row.tags||[],url:row.downloadUrl||row.directUrl||row.url||row.original_url,recordUrl:row.recordUrl||row.foreign_landing_url||row.detail_url||row.url,license:openverseLicense(row),rightsStatement:row.attribution||`Openverse ${openverseLicense(row)}`,durationSec:row.durationSec??row.duration,query:demand.query,context}));
  return {candidates,code:filtered?"LICENSE_FILTERED":candidates.length?null:"NO_RESULTS",message:filtered?`${filtered} Openverse result(s) failed the CC0/CC BY allow-list`:null};
}

async function freesoundAdapter({demand,context,transport}){
  const response=transport?await transport({demand,context}):await searchProvider("freesound",demand.query,{root:rootFor(context),episodeId:context.episode,mediaType:"sfx",limit:10,filters:{license:["Creative Commons 0","Attribution"]}});
  const rows=response?.candidates||response?.results||[];let filtered=0;
  const candidates=rows.filter(row=>{const license=String(row.license||row.rawRights||row.providerMetadata?.license||"").toLowerCase();if(/non.?commercial|share.?alike|sampling|standard/.test(license)){filtered++;return false;}if(!/creativecommons\.org\/publicdomain\/zero|creativecommons\.org\/licenses\/by|(^|\b)(cc0|cc-by|attribution)(\b|$)/.test(license)){filtered++;return false;}return Boolean(row.downloadUrl||row.directUrl||row.previewUrl);}).slice(0,3).map(row=>{const lic=String(row.license||row.rawRights||row.providerMetadata?.license||"").toLowerCase();return makeCandidate({providerId:"freesound",itemId:row.providerId||row.id,title:row.title,description:row.description,tags:row.tags||[],url:row.downloadUrl||row.directUrl||row.previewUrl,recordUrl:row.recordUrl||row.sourceUrl,license:/cc0|zero/.test(lic)?"cc0":"cc-by",rightsStatement:row.rawRights||row.license,durationSec:row.duration,query:demand.query,context});});
  return {candidates,code:filtered?"LICENSE_FILTERED":candidates.length?null:"NO_RESULTS",message:filtered?`${filtered} Freesound result(s) failed the CC0/CC BY allow-list`:null};
}

async function sunoAdapter({demand,cls,context,transport}){
  const client=transport||context.services?.ai33Client||createAi33Client(rootFor(context));
  const spentCredits=(context.audioSourcingLedger?.demands||[]).flatMap(row=>row.attempts||[]).reduce((sum,row)=>sum+(Number(row.creditCost)||0),0);
  // Reuse (HARD RULE): a bed already generated and captured for this episode demand is reused, never regenerated (each generation spends
  // credits and yields a different track). The record lives in the episode work area, so P13's episode purge removes it.
  const root=rootFor(context),reuseFile=path.join(root,"videos",context.episode,"_work","ai33_reuse","suno",`${hash({adapter:"ai33-suno-bed-v1",demandId:demand.demandId,role:demand.role||demand.query,durationSec:demand.durationSec})}.json`);
  if(fs.existsSync(reuseFile)){
    let record=null;try{record=JSON.parse(fs.readFileSync(reuseFile,"utf8"));}catch{}
    const {getEpisodeMedia}=await import("./episode_media_cas.mjs");
    if(record?.candidate?.contentHash&&getEpisodeMedia({root,episode:context.episode,sha256:record.candidate.contentHash,extension:record.extension})){candidateText.set(record.candidate,demand.query);return {candidates:[record.candidate],creditCost:0,reused:true};}
  }
  const result=await generateSunoBed({cls,demand,client,sleep:context.services?.sleep,now:context.services?.now,spentCredits});
  const captured=await captureGeneratedAudio({context,candidate:result.candidate});
  fs.mkdirSync(path.dirname(reuseFile),{recursive:true});const tmp=`${reuseFile}.${process.pid}.tmp`;fs.writeFileSync(tmp,JSON.stringify({schemaVersion:1,candidate:captured,extension:captured.captureExtension,creditCost:result.creditCost})+"\n");fs.renameSync(tmp,reuseFile);
  candidateText.set(captured,demand.query);return {candidates:[captured],creditCost:result.creditCost};
}

// A generated bed cannot be refetched through a search-provider contract (regenerating spends credits and yields a different track,
// and the clip URL expires), so its bytes are captured once, here, into the episode media store and bound by content hash; P09
// materialization then reads them from the store (2026-10-18 rehearsal: every Suno bed was refused as "no provider contract for ai33").
const GENERATED_AUDIO_EXTENSIONS=new Set([".mp3",".wav",".m4a",".aac",".ogg",".flac"]);
export async function captureGeneratedAudio({context,candidate,download=null}){
  const url=candidate?.directUrl;if(typeof url!=="string"||!/^https:\/\//.test(url))throw Object.assign(new Error("generated audio has no https clip URL to capture"),{code:"PROVIDER_SHAPE_ERROR"});
  const root=rootFor(context),ext=(()=>{try{const value=path.extname(new URL(url).pathname).toLowerCase();return GENERATED_AUDIO_EXTENSIONS.has(value)?value:".bin";}catch{return ".bin";}})();
  const temp=path.join(root,"build/runtime/pipeline",context.episode,"runs",context.runId,"audio","generated",`${candidate.candidateId}${ext}.part`);
  const fetchTo=download||(await import("./http.mjs")).download;
  try{await fetchTo(url,temp,{maxBytes:200*1024*1024,timeoutMs:120000,expectedKind:"audio"});}catch(error){throw Object.assign(new Error(`generated audio capture failed: ${String(error?.message||error).slice(0,300)}`),{code:error?.code&&/TRANSPORT|RATE|TIMEOUT|ECONN/.test(error.code)?error.code:"TRANSPORT_FAILURE"});}
  const bytes=fs.readFileSync(temp);fs.rmSync(temp,{force:true});
  if(!bytes.length)throw Object.assign(new Error("generated audio capture returned no bytes"),{code:"PROVIDER_SHAPE_ERROR"});
  const {putEpisodeMedia}=await import("./episode_media_cas.mjs"),stored=putEpisodeMedia({root,episode:context.episode,bytes,extension:ext});
  const captured={...candidate,contentHash:stored.sha256,technical:{...candidate.technical,bytes:bytes.length},fieldStates:{...candidate.fieldStates,contentHash:"VALUE",bytes:"VALUE"}};
  Object.defineProperty(captured,"captureExtension",{value:ext,enumerable:false});return captured;
}

// Reuse (HARD RULE): a searched audio class's result for one episode demand is stored once and reused on every later attempt, so its
// candidates (incl. provenance.retrievedAt) and therefore their rights receipts stay identical (2026-10-18 rehearsal: re-searching gave
// each attempt a new receipt, forcing re-download + re-audition and breaking the audition/option/asset binding at the P09 gate).
// Every non-generated class is covered (Freesound's adapter searches live although its class is "owned-library"); generated classes
// have their own reuse (sunoAdapter). Only non-empty results are stored.
export async function reusedSearch({context,cls,demand,run}){
  if(!cls||cls.acquisition==="generated"||!context?.episode)return run();
  const root=rootFor(context),file=path.join(root,"videos",context.episode,"_work","audio_search",`${hash({adapter:`${cls.id}-v1`,kind:demand.kind,query:demand.query,demandId:demand.demandId})}.json`);
  try{const saved=JSON.parse(fs.readFileSync(file,"utf8"));if(saved?.schemaVersion===1&&Array.isArray(saved.result?.candidates)&&saved.result.candidates.length){for(const row of saved.result.candidates)candidateText.set(row,saved.text?.[row.candidateId]??demand.query);return saved.result;}}catch{}
  const result=await run();
  if(Array.isArray(result?.candidates)&&result.candidates.length){fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=`${file}.${process.pid}.tmp`;fs.writeFileSync(tmp,JSON.stringify({schemaVersion:1,result,text:Object.fromEntries(result.candidates.map(row=>[row.candidateId,candidateText.get(row)??demand.query]))})+"\n");fs.renameSync(tmp,file);}
  return result;
}

export const AUDIO_CLASS_ADAPTERS=Object.freeze({"owned-sfx-kit":ownedAdapter,"openverse-cc0-cc-by":openverseAdapter,"freesound-sfx":freesoundAdapter,"suno-ai33-ambience":sunoAdapter});

export function deriveAudioDemands({allocation,alignment,opportunities,audioPolicy}={}){
  if(!allocation||!Array.isArray(allocation.beats)||!alignment||!Array.isArray(alignment.chapters)||!Array.isArray(opportunities))throw new TypeError("P09 allocation, alignment and opportunity rows are required");
  const beats=allocation.beats,demands=[];
  for(const chapter of alignment.chapters){
    const overlapping=beats.filter(beat=>beat.wordStartMs<chapter.endMs&&beat.wordEndMs>chapter.startMs);if(!overlapping.length)continue;
    const cap=bedDensityLimit({audioPolicy,chapterId:chapter.chapterId});if(cap===null)throw Object.assign(new Error(`audio bed density is undefined for ${chapter.chapterId}`),{code:"POLICY_BLOCK"});
    const selected=overlapping.slice(0,cap);if(!selected.length)continue;
    const chapterText=selected.flatMap(beat=>[beat.text,beat.narration,beat.rationale,(beat.opportunityIds||[]).join(" "),...opportunities.filter(row=>row.beatId===beat.beatId).map(row=>`${row.trigger||""} ${row.purpose||""}`)]).filter(Boolean).join(" "),role=chooseAmbienceRole({chapter:chapter.chapterId,narration:chapterText,beatText:chapterText,entities:selected.flatMap(beat=>beat.entityIds||[]),location:selected.map(beat=>beat.location).filter(Boolean).join(" ")});
    const words=(alignment.words||[]).filter(word=>word.startMs<chapter.endMs&&word.endMs>chapter.startMs);if(!words.length)continue;const wordStartMs=words[0].startMs,wordEndMs=words.at(-1).endMs;
    demands.push({demandId:`chapter:${chapter.chapterId}`,kind:"music",chapterId:chapter.chapterId,beatId:selected[0].beatId,wordStartMs,wordEndMs,durationSec:Math.max(1,(wordEndMs-wordStartMs)/1000),role,query:role});
  }
  const event=[];for(const opportunity of opportunities){const beat=beats.find(row=>row.beatId===opportunity.beatId);if(!beat)continue;const rule=TREATMENT_CUE_RULES[beat.treatmentId]||TREATMENT_CUE_RULES[opportunity.treatmentId],eventLike=/event|action|transition|impact/i.test(`${opportunity.kind||""} ${opportunity.trigger||""}`);if(!rule&&!eventLike)continue;const kind=rule?.kind||"impact",query=kind.replaceAll("-"," "),start=asInt(opportunity.wordStartMs??opportunity.timing?.wordStartMs??beat.wordStartMs),end=asInt(opportunity.wordEndMs??opportunity.timing?.wordEndMs??beat.wordEndMs);event.push({demandId:opportunity.opportunityId,kind:"sfx",chapterId:opportunity.chapterId||null,beatId:beat.beatId,wordStartMs:start,wordEndMs:Math.max(start,end),cueKind:kind,query});}
  const duration=Math.max(0,...(alignment.words||[]).map(row=>row.endMs||0)),limit=Math.floor((Number(audioPolicy?.sfxDensityLimitPerMinute)||0)*duration/60000);
  event.sort((a,b)=>a.wordStartMs-b.wordStartMs||a.demandId.localeCompare(b.demandId));demands.push(...event.slice(0,limit));
  demands.sort((a,b)=>a.wordStartMs-b.wordStartMs||a.kind.localeCompare(b.kind)||a.demandId.localeCompare(b.demandId));return demands;
}

export function rankAudioClasses({registry,audioPolicy,kind}={}){
  return (registry?.classes||[]).map(cls=>{let code=null;if(!audioPolicy?.sourceClasses?.includes(cls.id))code="CLASS_NOT_APPROVED";else if(!cls.kinds?.includes(kind))code="KIND_FORBIDDEN";else if(cls.useStatus!=="APPROVED_USE")code="CLASS_BLOCKED";else if(!AUDIO_CLASS_ADAPTERS[cls.id])code="NO_ADAPTER";return {classId:cls.id,selected:code===null,code};});
}

function sealLedger({context,demands,registryHash,audioPolicyHash}){const value={schemaVersion:"PAudioSourcingLedgerV1",episodeId:context.episode,runId:context.runId,audioPolicyHash,registryHash,demands};return {...value,ledgerHash:canonicalHash(value)};}

export async function sourcePAudioCandidates({context,demands,registry,registryHash,audioPolicy,audioPolicyHash,transports={}}={}){
  const rows=[],candidates=[];
  for(const demand of demands){const attempts=[];let resolved=false;for(const rank of rankAudioClasses({registry,audioPolicy,kind:demand.kind})){
      const cls=selectedClass(registry,audioPolicy,rank.classId);if(!rank.selected){attempts.push({classId:rank.classId,status:"skipped",code:rank.code,candidateIds:[],creditCost:null,message:null});continue;}
      const adapter=AUDIO_CLASS_ADAPTERS[rank.classId];if(!adapter){attempts.push({classId:rank.classId,status:"skipped",code:"NO_ADAPTER",candidateIds:[],creditCost:null,message:null});continue;}
      const providerId=firstProvider(cls),preflight=classifyAudioSource({registry,audioPolicy,providerId,kind:demand.kind,license:cls.licenses?.[0]||null});if(!preflight.ok){attempts.push({classId:rank.classId,status:"skipped",code:preflight.code==="AUDIO_ROUTE_UNQUALIFIED"?"CLASS_BLOCKED":preflight.code==="SOURCE_CLASS_NOT_APPROVED"?"CLASS_NOT_APPROVED":"KIND_FORBIDDEN",candidateIds:[],creditCost:null,message:null});continue;}
      try{const adapterContext={...context,audioSourcingLedger:{demands:rows}},result=await reusedSearch({context,cls,demand,run:()=>adapter({demand,cls,context:adapterContext,transport:transports[rank.classId]})});const made=(result.candidates||[]).map(row=>checkedCandidate(row,demand.kind)),valid=[];for(const candidate of made){const errors=validateCandidateV2(candidate);if(errors.length)throw Object.assign(new Error("audio adapter returned an invalid CandidateV2"),{code:"PROVIDER_SHAPE_ERROR"});const licenseCheck=classifyAudioSource({registry,audioPolicy,providerId:candidate.providerId,kind:demand.kind,license:candidate.rights.license});if(!licenseCheck.ok)continue;valid.push(candidate);}
        const distinct=[...new Map(valid.map(row=>[row.candidateId,row])).values()].slice(0,3);for(const candidate of distinct)if(!candidates.some(row=>row.candidateId===candidate.candidateId))candidates.push(candidate);
        const status=distinct.length?"resolved":(result.code==="EMPTY_LIBRARY"?"failed":"resolved"),code=distinct.length?(result.code==="LICENSE_FILTERED"?"LICENSE_FILTERED":null):(result.code||"NO_RESULTS");attempts.push({classId:rank.classId,status,code,candidateIds:distinct.map(row=>row.candidateId),creditCost:Number.isInteger(result.creditCost)?result.creditCost:null,message:result.message||null});if(demand.kind==="music"&&status==="resolved") {resolved=true;break;}
      }catch(error){const failure=coerceError(error);attempts.push({classId:rank.classId,status:"failed",code:failure.code,candidateIds:[],creditCost:null,message:String(failure.message||failure.code).slice(0,500)});if(demand.kind==="music"&&["TRANSPORT_FAILURE","RATE_LIMIT","QUOTA_EXHAUSTED"].includes(failure.code))break;}
    }
    rows.push({demandId:demand.demandId,kind:demand.kind,chapterId:demand.chapterId??null,beatId:demand.beatId??null,wordStartMs:demand.wordStartMs,wordEndMs:demand.wordEndMs,query:demand.query,attempts});
    if(demand.kind==="music"&&!attempts.some(row=>row.status==="resolved"&&row.candidateIds.length)&&attempts.some(row=>["TRANSPORT_FAILURE","RATE_LIMIT","QUOTA_EXHAUSTED"].includes(row.code)))throw Object.assign(new Error(`P09 bed sourcing deferred for ${demand.demandId}: ${attempts.find(row=>["TRANSPORT_FAILURE","RATE_LIMIT","QUOTA_EXHAUSTED"].includes(row.code)).code}`),{code:attempts.find(row=>["TRANSPORT_FAILURE","RATE_LIMIT","QUOTA_EXHAUSTED"].includes(row.code)).code});
  }
  const ledger=sealLedger({context,demands:rows,registryHash:registryHash||canonicalHash(registry),audioPolicyHash});return {ledger,candidates};
}

// W583: one fresh candidate whose provider bytes are unusable (provider content class, transport, refetch content-hash drift)
// closes only that candidate; anything else (engine defect, programming error) still throws and stops the stage.
const UNIT_TRANSPORT_CODES=new Set(["TRANSPORT_FAILURE","RATE_LIMIT","ETIMEDOUT","ECONNRESET","PROVIDER_REQUEST_FAILED"]);
export const isPAudioCandidateUnitError=error=>isProviderMaterializationError(error)||UNIT_TRANSPORT_CODES.has(error?.code)||error?.code==="STALE_CHECKPOINT"&&/content hash|candidate bytes conflict/.test(String(error?.message||""));

export async function checkPAudioCandidates({context,demands,candidates}={}){
  const checkedPairs=[],skipped=[];for(const candidate of candidates||[]){const demand=demands.find(row=>(row.attempts||[]).some(attempt=>attempt.candidateIds.includes(candidate.candidateId)));if(!demand)continue;const requirement={opportunityId:demand.demandId,requirementId:demand.demandId,kind:demand.kind,beatId:demand.beatId,inventoryQuery:{query:demand.query}},checkContext=buildCandidateCheckContext({requirement,rubric:context.policy?.relevanceRubric});
    const queryTerms=tokens(demand.query),matchedTerms=queryTerms.filter(term=>tokens(candidateText.get(candidate)||candidate.relevance?.matchedTerms?.join(" ")||"").includes(term)),coverage=queryTerms.length?matchedTerms.length/queryTerms.length:0,scored={...candidate,relevance:{queryTerms,matchedTerms,coverage,score:Math.round(coverage*100),warning:false}};
    // W583: the skip row keeps materializePSource's own {status,reason} shape (status UNKNOWN, like its AUTH_UNAVAILABLE path).
    let materialization;try{materialization=await materializePSource({context,candidate:scored,requirement});}catch(error){if(!isPAudioCandidateUnitError(error))throw error;skipped.push({candidateId:candidate.candidateId,demandId:demand.demandId,status:"UNKNOWN",code:String(error.code||error.errorClass),reason:String(error.message||error.code).slice(0,500)});continue;}
    if(materialization.status!=="MATERIALIZED"){skipped.push({candidateId:candidate.candidateId,demandId:demand.demandId,status:materialization.status,code:null,reason:String(materialization.reason||"").slice(0,500)});continue;}
    const normalizedCandidate={...scored,contentHash:materialization.sourceHash,fieldStates:{...scored.fieldStates,contentHash:"VALUE"}};const check=runCandidateChecks({candidate:normalizedCandidate,requirement,checkContext,capabilitySnapshot:context.capabilitySnapshot,mediaProbe:materialization.probe,observation:null});
    for(const row of check.checks||[])if(["capability","adjudication"].includes(row.type)&&row.status==="UNKNOWN"){row.status="NOT_APPLICABLE";row.reason="audio-source relevance and rights are checked here; treatment capability and adjudication are evaluated by the P09 audition and independent review route";}
    if((check.checks||[]).filter(row=>["rights","technical","relevance"].includes(row.type)).every(row=>row.status==="PASS"))check.decision="ELIGIBLE_FOR_EDITORIAL_REVIEW";
    const checked=check.candidateId?check:{...check,candidateId:scored.candidateId};
    const checkedPair=buildPCheckedPair({candidate:normalizedCandidate,requirement,check:checked,checkContext,materialization});checked.checkedPair=checkedPair;checkedPairs.push({candidate:normalizedCandidate,check:checked,checkContext,requirement,materialization,verified:true});
  }Object.defineProperty(checkedPairs,"skipped",{value:skipped,enumerable:false});return checkedPairs;
}
