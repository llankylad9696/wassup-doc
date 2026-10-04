import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {jobDirectoryForEpisode} from "./job_store.mjs";
import {readCurrentInputBinding} from "./episode_intake.mjs";
import {scriptAuthoringPaths} from "../validate_script_package.mjs";
import {requireAi33NarrationProfile} from "./narration_profile.mjs";
import {createPRouteClients} from "./p_route_clients.mjs";
import {parsePModelJson} from "./p_model_json.mjs";

const hash=file=>`sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`;
const safe=(root,file)=>{const rel=path.relative(root,file);if(!rel||rel.startsWith("..")||path.isAbsolute(rel)||!fs.lstatSync(file).isFile())throw new Error("retained artifact must be a contained regular file");return rel.replaceAll("\\","/");};
export function adaptS01S08RetainedBoundary({context,inventory=[]}={}) {
  const root=path.resolve(context.root), episode=context.episode, job=JSON.parse(fs.readFileSync(path.join(context.jobDir,"job.json"),"utf8"));
  const artifacts=[], add=(legacyStageId,role,file,required=false,validator="file")=>{const normalized=file?path.resolve(file):null,prior=artifacts.find(item=>item.role===role);if(prior){if(prior.path!==(normalized?path.relative(root,normalized).replaceAll("\\","/"):null))throw new Error(`retained role ${role} resolves to multiple files`);prior.required ||= required;return;}let row;if(file&&fs.existsSync(file)){const stat=fs.lstatSync(file);if(stat.isSymbolicLink()||!stat.isFile())throw new Error(`retained ${role} must be a regular file`);row={legacyStageId,role,path:safe(root,file),bytes:stat.size,sha256:hash(file),availability:"present",validator};}else row={legacyStageId,role,path:file?path.relative(root,file).replaceAll("\\","/"):null,bytes:null,sha256:null,availability:"missing",validator};artifacts.push({...row,required});};
  // PIPELINE_STATE.md, build/STAGE_STATUS.md and build/production_mode.json are rewritten by the stage wrapper and adopt;
  // byte-binding them made every P00 receipt stale at once (W358A finding 9, 2026-10-04 rehearsal).
  add("S03","preflight-result",path.join(root,"build","preflight.json"),false,"historical-preflight");
  for(const [role,file] of [["reservation",path.join(root,"production","reservations",episode,"reservation.json")],["intake-record",path.join(root,"build","intake",`${episode}.json` )],["current-input-binding",path.join(root,"build","intake","current_input_binding.json")]]) add("S04",role,file,true,"retained-input");
  const binding=readCurrentInputBinding(root); if(!binding||binding.episode!==episode||binding.jobId!==job.jobId) throw new Error("retained intake binding does not belong to the active job");
  const audioPath=path.join(root,"assets","TH_Converted.mp3"),scriptPath=path.join(root,"scripts",episode,"script.md");
  if(!fs.existsSync(audioPath)||hash(audioPath).slice(7)!==binding.audio.sha256)throw new Error("retained audio bytes differ from the current intake binding");
  if(!fs.existsSync(scriptPath)||hash(scriptPath).slice(7)!==binding.script.sha256)throw new Error("retained script bytes differ from the current intake binding");
  add("S05","audio",path.join(root,"assets","TH_Converted.mp3"),true,"audio-bytes"); add("S05","audio-metadata",path.join(root,"videos",episode,"build","transcript","audio.json"),true,"AudioMetadataV1"); add("S05","transcript",path.join(root,"videos",episode,"build","transcript","audio.json"),true,"RetainedTranscript"); add("S05","narration-alignment",path.join(root,"videos",episode,"build","transcript","narration_alignment.v1.json"),false,"NarrationAlignmentV1");
  const voiceFile=path.join(root,"build","config","narration_profile.json");add("S05","narration-profile",voiceFile,true,"Ai33NarrationProfile");if(fs.existsSync(voiceFile)){const voice=JSON.parse(fs.readFileSync(voiceFile,"utf8"));if(voice.selectionSource==null&&voice.selectedBy==="user"){voice.selectionSource="user";voice.selectionEvidence=voice.selectionEvidence??{selectedBy:voice.selectedBy,voiceId:voice.voiceId};}requireAi33NarrationProfile(voice);}
  let paths; try{paths=scriptAuthoringPaths({root,episode});}catch{paths={legacyInputs:[]};}
  for(const rel of paths.legacyInputs||[]) add("S06",`script-${path.basename(rel)}`,path.join(root,rel),true,"script-authoring");
  for(const name of ["script.md","narration.txt","beats.json","sources.json","pronunciations.json","authoring_manifest.json","standards_preflight.json"])add("S06",`script-${name}`,path.join(root,"scripts",episode,name),true,"script-authoring");
  add("S06","episode-youtube-metadata",path.join(root,"metadata",episode,"youtube.md"),false,"historical-metadata");
  add("S07","briefing-acknowledgement",path.join(root,"build","briefing_ack.json"),false,"historical-briefing");
  add("S08","provider-preflight",path.join(root,"build","provider_preflight.json"),false,"historical-preflight");
  for(const row of inventory) add(row.legacyStageId||"S06",row.role,row.path?path.resolve(root,row.path):null,row.required===true,row.validator||"retained-input");
  const complete=artifacts.every(a=>!a.required||a.availability==="present");
  return {schemaVersion:"RetainedBoundaryV1",episodeId:episode,sourceJobId:job.jobId,sourceEngineCommit:context.runConfig.engineCommit,sourceMapHash:context.runConfig.inputHashes?.["production/EXECUTION_MAP.json"]||"sha256:"+"0".repeat(64),capturedAt:new Date().toISOString(),artifacts:artifacts.map(({required,...a})=>a),requiredRoles:artifacts.filter(a=>a.required).map(a=>a.role),availability:complete?"COMPLETE":"INCOMPLETE"};
}
export const adaptS01S04Intake=({context,job,inventory}={})=>adaptS01S08RetainedBoundary({context,inventory});
export const adaptS07S08Readiness=({context,retained}={})=>({schemaVersion:"PReadinessV1",episodeId:context.episode,runId:context.runId,inputSetHash:retained.inputSetHash||"sha256:"+"0".repeat(64),engineGateHash:context.runConfig.inputHashes?.["build/gate_manifest.json"]||context.runConfig.engineCommit,profileHash:context.runConfig.profileHash,capabilityHash:context.runConfig.capabilitySnapshotHash,routePolicyHash:context.runConfig.policyHash,status:"PASS"});
function contentHash(value){return `sha256:${crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;}
function parseLunaResult(result,{root,taskName}={}){const parsed=parsePModelJson(result,{root,taskName});return {value:parsed.value,rawResponseHash:parsed.rawResponseHash,receipt:{provider:result?.routeEvidence?.provider||result?.provider||result?.authoredBy?.provider||null,model:result?.routeEvidence?.selectedModel||result?.model||result?.authoredBy?.model||null,accountId:result?.routeEvidence?.accountId??result?.accountId??null,transport:result?.routeEvidence?.transport||result?.transport||null,sessionId:result?.routeEvidence?.sessionId||result?.sessionId||null,requestId:result?.routeEvidence?.requestId||result?.requestId||null,usage:result?.routeEvidence?.usage||result?.usage||{available:false},routeEvidence:result?.routeEvidence||null,rawResponseHash:parsed.rawResponseHash}};}
function applyAmbiguityResolutions(target, response, ambiguities) {
  const blocked = message => { throw Object.assign(new Error(message), {code:"BLOCKED", status:"BLOCKED"}); };
  const rows=response?.resolvedAmbiguities;
  const ids=ambiguities.map(row=>row?.ambiguityId||row?.id);
  if(!Array.isArray(rows)||!ids.length||ids.some(id=>typeof id!=="string"||!id)||new Set(ids).size!==ids.length||rows.length!==ids.length)blocked("P01 ambiguity adjudication is empty, incomplete, or malformed");
  const known=new Set(ids),seen=new Set();
  const collectionKey={claims:"claimId",entities:"entityId",aliases:"aliasId",dates:"dateId",places:"placeId",actions:"actionId",sourceRefs:"sourceRefId",negativeContext:"negativeContextId",beatContext:"beatId"};
  for(const row of rows){
    if(!row||typeof row.ambiguityId!=="string"||!known.has(row.ambiguityId)||seen.has(row.ambiguityId)||!Array.isArray(row.changes)||!row.changes.length)blocked("P01 ambiguity adjudication contains an unknown, duplicate, or unresolved ambiguity");
    seen.add(row.ambiguityId);
    for(const change of row.changes){
      if(!change||!Object.hasOwn(collectionKey,change.collection)||!['upsert','remove'].includes(change.operation)||!change.record||typeof change.record!=="object"||Array.isArray(change.record))blocked("P01 ambiguity adjudication contains an untyped change");
      const list=target[change.collection];if(!Array.isArray(list))blocked(`P01 ambiguity adjudication cannot edit ${change.collection}`);
      const key=collectionKey[change.collection],id=change.record[key];if(typeof id!=="string"||!id.trim())blocked(`P01 ambiguity change is missing ${key}`);
      const found=list.findIndex(item=>item?.[key]===id);
      if(change.operation==="remove") {if(found<0)blocked(`P01 ambiguity change removes unknown ${change.collection} ID ${id}`);list.splice(found,1);}
      else if(found<0)list.push(change.record);else if(JSON.stringify(list[found])!==JSON.stringify(change.record))list[found]=change.record;
    }
  }
  if(seen.size!==known.size)blocked("P01 ambiguity adjudication left one or more ambiguity IDs unresolved");
  return [];
}
export async function extractRetainedContext({context,script,evidence,lunaClient,opusClient}={}) {
  if(typeof script!=="string"||!script.trim()||!evidence||typeof evidence!=="object")throw new Error("P01 requires retained script and source evidence");
  const clients=lunaClient&&opusClient?{lunaClient,opusClient,getTaskSpec:lunaClient.getTaskSpec}:createPRouteClients({context});
  const budget=clients.getTaskSpec?.("p01-context-extract")?.maxTokens;if(!Number.isInteger(budget))throw new Error("P01 Luna task ceiling is unavailable from the configured client");
  const result=await clients.lunaClient.call("p01-context-extract",{systemText:"Extract only explicitly supported script context. Return one JSON object with claims, entities, aliases, dates, places, actions, sourceRefs, negativeContext, beatContext, and ambiguities arrays. Do not add citations, facts, or identifiers absent from supplied evidence. Do not emit phonemes.",userText:JSON.stringify({script,evidence}),jsonMode:true,requestedOutputTokens:budget});
  const {value,receipt,rawResponseHash}=parseLunaResult(result,{root:context.root,taskName:"p01-context-extract"});const required=["claims","entities","aliases","dates","places","actions","sourceRefs","negativeContext","beatContext","ambiguities"];
  for(const key of required)if(!Array.isArray(value[key]))throw new Error(`P01 extraction is missing ${key}[]`);
  if(Object.hasOwn(value,"phonemes"))throw new Error("P01 word-level context may not contain phonemes");
  let adjudicationReceipt=null;
  if(value.ambiguities.length){const adjudication=await clients.opusClient.call("p01-context-adjudicate",{systemText:"Resolve only the listed ambiguities against the supplied retained script and source evidence. Return JSON with resolvedAmbiguities, one row per ambiguity containing ambiguityId and typed changes. Each change has collection, operation (upsert|remove), and record. Do not invent facts or sources.",userText:JSON.stringify({script,evidence,ambiguities:value.ambiguities}),jsonMode:true,requestedOutputTokens:3000});const parsed=parseLunaResult(adjudication,{root:context.root,taskName:"p01-context-adjudicate"});applyAmbiguityResolutions(value,parsed.value,value.ambiguities);adjudicationReceipt=parsed.receipt;value.ambiguities=[];}
  const sourceRows=Array.isArray(evidence.sources)?evidence.sources:Array.isArray(evidence.sources?.sources)?evidence.sources.sources:null;
  if(!sourceRows)throw Object.assign(new Error("P01 sources evidence has an unsupported shape"),{code:"SCHEMA_MISMATCH"});
  const allowedSourceIds=new Set(sourceRows.map(x=>x.sourceRefId||x.id));for(const claim of value.claims)for(const sourceId of claim.sourceRefIds||[])if(!allowedSourceIds.has(sourceId))throw new Error("P01 extracted claim references a source absent from retained evidence");
  const evidenceHashes=Object.fromEntries(Object.entries(evidence).filter(([,v])=>v!==undefined).map(([key,v])=>[key,contentHash(v)]));
  return {schemaVersion:"RetainedScriptContextV1",episodeId:context.episode,scriptHash:`sha256:${crypto.createHash("sha256").update(script).digest("hex")}`,evidenceHashes,claims:value.claims,entities:value.entities,aliases:value.aliases,dates:value.dates,places:value.places,actions:value.actions,sourceRefs:value.sourceRefs,negativeContext:value.negativeContext,beatContext:value.beatContext,extractionReceipt:{...receipt,rawResponseHash},adjudicationReceipt};
}
export async function adaptS06ScriptPackage({context,retained}={}) {return extractRetainedContext({context,script:retained.scriptText,evidence:{beats:retained.beats,claims:retained.claims,sources:retained.sources,pronunciations:retained.pronunciations},lunaClient:retained.lunaClient,opusClient:retained.opusClient});}
export const adaptS05WordAlignment=async({context,retained}={})=>({context,retained});
