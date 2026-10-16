import crypto from "node:crypto";
import {isRouteProjectionKey,currentRouteProjectionHash} from "./p_route_identity.mjs";
import fs from "node:fs";
import path from "node:path";
import {jobDirectoryForEpisode} from "./job_store.mjs";
import {readCurrentInputBinding} from "./episode_intake.mjs";
import {scriptAuthoringPaths} from "../validate_script_package.mjs";
import {requireAi33NarrationProfile,normalizeLegacyAi33Selection} from "./narration_profile.mjs";
import {createPRouteClients} from "./p_route_clients.mjs";
import {parsePModelJson} from "./p_model_json.mjs";
import {canonicalizeForHash} from "./stage_input_fingerprint.mjs";
import {sha256Hex} from "./stage_input_fingerprint.mjs";
import {stageGateContentHash} from "./stage_retry_store.mjs";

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
  add("S05","audio",path.join(root,"assets","TH_Converted.mp3"),true,"audio-bytes"); add("S05","audio-metadata",path.join(root,"videos",episode,"build","transcript","audio.json"),true,"AudioMetadataV1"); add("S05","transcript",path.join(root,"videos",episode,"build","transcript","audio.json"),true,"RetainedTranscript");
  const voiceFile=path.join(root,"build","config","narration_profile.json");add("S05","narration-profile",voiceFile,true,"Ai33NarrationProfile");if(fs.existsSync(voiceFile))requireAi33NarrationProfile(normalizeLegacyAi33Selection(JSON.parse(fs.readFileSync(voiceFile,"utf8"))));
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
export const adaptP00Readiness=({context,retained}={})=>{
  const reasonsByCheck={"retained-inputs":[],"config-inputs":[],profile:[],capability:[],"route-policy":[]};
  if(!retained?.inputSetHash||!/^sha256:[0-9a-f]{64}$/i.test(retained.inputSetHash)||!retained?.boundary||retained.boundary.availability!=="COMPLETE"||
    (retained.boundary.requiredRoles||[]).some(role=>!(retained.boundary.artifacts||[]).some(row=>row.role===role&&row.availability==="present"))) reasonsByCheck["retained-inputs"].push("RETAINED_INPUT_MISSING");
  const root=path.resolve(context.root);
  for(const [key,expected] of Object.entries(context.runConfig?.inputHashes||{})){
    if(!key.includes("/"))continue;
    // W540 freezes the gate manifest as P00's pinned gate content (attribution changes on every release re-pin), so compare
    // the same projection; raw manifest bytes made every fresh P00 fail ENGINE_GATE_STALE after an adoption (2026-10-14).
    if(key==="build/gate_manifest.json"){let current=null;try{current=stageGateContentHash(path.resolve(context.root),"P00");}catch{current=null;}if(current!==expected)reasonsByCheck["config-inputs"].push("ENGINE_GATE_STALE");continue;}
    if(isRouteProjectionKey(key)){if(currentRouteProjectionHash(root,key)!==expected)reasonsByCheck["config-inputs"].push("CONFIG_INPUT_CHANGED");continue;}
    const normalized=key.replaceAll("\\","/");
    if(normalized.startsWith("/")||normalized.split("/").some(part=>!part||part==="."||part==="..")){reasonsByCheck["config-inputs"].push(key==="build/gate_manifest.json"?"ENGINE_GATE_STALE":"CONFIG_INPUT_CHANGED");continue;}
    const file=path.resolve(root,normalized);
    if(!file.startsWith(`${root}${path.sep}`)||!fs.existsSync(file)){reasonsByCheck["config-inputs"].push(key==="build/gate_manifest.json"?"ENGINE_GATE_STALE":"CONFIG_INPUT_CHANGED");continue;}
    try{const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||`sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`!==expected)reasonsByCheck["config-inputs"].push(key==="build/gate_manifest.json"?"ENGINE_GATE_STALE":"CONFIG_INPUT_CHANGED");}
    catch{reasonsByCheck["config-inputs"].push(key==="build/gate_manifest.json"?"ENGINE_GATE_STALE":"CONFIG_INPUT_CHANGED");}
  }
  if(context.profile?.status!=="APPROVED")reasonsByCheck.profile.push("PROFILE_NOT_APPROVED");
  if(context.runConfig?.profileHash!==`sha256:${context.profile?.profileHash}`)reasonsByCheck.profile.push("PROFILE_HASH_MISMATCH");
  if(!context.capabilitySnapshot||sha256Hex(canonicalizeForHash(context.capabilitySnapshot))!==context.runConfig?.capabilitySnapshotHash)reasonsByCheck.capability.push("CAPABILITY_STALE");
  if(!context.policy||sha256Hex(canonicalizeForHash(context.policy))!==context.runConfig?.policyHash)reasonsByCheck["route-policy"].push("ROUTE_POLICY_STALE");
  const checks=Object.entries(reasonsByCheck).map(([checkId,reasons])=>({checkId,status:reasons.length?"FAIL":"PASS",reasons:[...new Set(reasons)]}));
  const failReasons=[...new Set(checks.flatMap(row=>row.reasons))];
  return {schemaVersion:"PReadinessV1",episodeId:context.episode,runId:context.runId,inputSetHash:retained.inputSetHash||"",engineGateHash:context.runConfig?.inputHashes?.["build/gate_manifest.json"]||context.runConfig?.engineCommit||"",profileHash:context.runConfig?.profileHash||"sha256:"+"0".repeat(64),capabilityHash:context.runConfig?.capabilitySnapshotHash||"sha256:"+"0".repeat(64),routePolicyHash:context.runConfig?.policyHash||"sha256:"+"0".repeat(64),status:failReasons.length?"FAIL":"PASS",checks,failReasons};
};
function contentHash(value){return `sha256:${crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;}
const clone=value=>value==null?value:JSON.parse(JSON.stringify(value));
const firstArray=(...values)=>values.find(Array.isArray)||[];
/** Project the retained script graph without normalizing or rewriting evidence rows. */
export function projectRetainedScriptGraph({boundary,beats,claims,sources,anchors,chapters}={}) {
  if(!boundary||typeof boundary!=="object")throw Object.assign(new Error("retained graph requires a validated boundary"),{code:"MISSING_FIELD"});
  const beatRows=Array.isArray(beats)?beats:beats?.beats;
  let chapterRows=Array.isArray(chapters)?chapters:chapters?.chapters;
  if(!chapterRows&&Array.isArray(beatRows)) {chapterRows=[];let current=null;for(const beat of beatRows){if(beat.sectionStart===true||beat.chapterStart===true||beat.isSectionStart===true||!current){current={chapterId:`chapter-${chapterRows.length+1}`,title:beat.sectionTitle||beat.section||beat.sectionName||`Chapter ${chapterRows.length+1}`,beatIds:[]};chapterRows.push(current);}current.beatIds.push(beat.id??beat.beatId);}}
  if(!Array.isArray(beatRows)||!Array.isArray(chapterRows))throw Object.assign(new Error("retained graph requires beat and chapter arrays"),{code:"SCHEMA_MISMATCH"});
  const ids=beatRows.map(row=>row?.id??row?.beatId);if(ids.some(id=>typeof id!=="string"||!id)||new Set(ids).size!==ids.length)throw Object.assign(new Error("retained graph beat IDs must be unique"),{code:"SCHEMA_MISMATCH"});
  const chapterIds=new Set(),boundIds=[];for(const chapter of chapterRows){if(!chapter||typeof chapter.chapterId!=="string"||chapterIds.has(chapter.chapterId)||!Array.isArray(chapter.beatIds)||chapter.beatIds.some(id=>!ids.includes(id)))throw Object.assign(new Error("retained graph chapter binding is invalid"),{code:"SCHEMA_MISMATCH"});chapterIds.add(chapter.chapterId);boundIds.push(...chapter.beatIds);}if(boundIds.length!==ids.length||new Set(boundIds).size!==ids.length||ids.some(id=>!boundIds.includes(id)))throw Object.assign(new Error("retained graph chapters must bind every retained beat exactly once"),{code:"SCHEMA_MISMATCH"});
  // Retained sources.json is either a source array or a {claims,sources} document; an absent claims.json reads as [].
  const firstRows=(...values)=>values.find(value=>Array.isArray(value)&&value.length)||[];
  const claimRows=firstRows(claims,sources?.claims,beats?.claims),sourceRows=firstRows(sources,sources?.sources,beats?.sources),anchorRows=firstArray(anchors,beats?.anchors);
  const retainedClaims=clone(claimRows),retainedSources=clone(sourceRows),retainedAnchors=clone(anchorRows);
  const chaptersOut=clone(chapterRows).map(row=>({...row,beatIds:[...row.beatIds]}));
  return {schemaVersion:"RetainedScriptGraphV1",episodeId:beats?.episodeId||beats?.episode||boundary.episodeId,beats:clone(beatRows),claims:retainedClaims,sources:retainedSources,anchors:retainedAnchors,negativeContexts:clone(firstArray(beats?.negativeContext,beats?.negativeContexts)),chapters:chaptersOut};
}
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
// S06 typed anchors are retained evidence: project them into deterministic context rows; the model may only reference these IDs.
export function projectRetainedAnchors(beats=[]) {
  const rows={entities:new Map(),dates:new Map(),places:new Map(),actions:new Map()},byBeat=new Map();
  const labels=value=>(Array.isArray(value)?value:[]).filter(label=>typeof label==="string"&&label.trim()).map(label=>label.trim());
  const idFor=(prefix,label)=>`${prefix}-${crypto.createHash("sha256").update(label.toLowerCase()).digest("hex").slice(0,12)}`;
  for(const beat of beats){
    const anchors=beat?.anchors||{},ids={entityIds:[],dateIds:[],placeIds:[],actionIds:[]};
    const add=(key,map,rowId,row)=>{if(!map.has(rowId))map.set(rowId,row);if(!ids[key].includes(rowId))ids[key].push(rowId);};
    for(const [field,type] of [["orgs","organization"],["people","person"],["objects","object"]])for(const label of labels(anchors[field])){const rowId=idFor("entity",label);add("entityIds",rows.entities,rowId,{entityId:rowId,name:label,type,conflictsWith:[]});}
    for(const label of labels(anchors.dates)){const years=[...label.matchAll(/\b[12]\d{3}\b/g)].map(match=>Number(match[0]));if(!years.length)continue;const rowId=idFor("date",label);add("dateIds",rows.dates,rowId,{dateId:rowId,label,startYear:years[0],endYear:years.at(-1)});}
    for(const label of labels(anchors.places)){const rowId=idFor("place",label);add("placeIds",rows.places,rowId,{placeId:rowId,label});}
    for(const label of labels(anchors.actions)){const rowId=idFor("action",label);add("actionIds",rows.actions,rowId,{actionId:rowId,label});}
    byBeat.set(beat?.id??beat?.beatId,ids);
  }
  return {entities:[...rows.entities.values()],dates:[...rows.dates.values()],places:[...rows.places.values()],actions:[...rows.actions.values()],byBeat};
}
export function findCarriedP01Checkpoint({root, episode, runId, fileName, chapterKey, chapterId, valueHashOf, validResponse} = {}) {
  const runs = path.join(root, "build", "runtime", "pipeline", String(episode), "runs");
  let names = [];
  try { names = fs.readdirSync(runs, {withFileTypes: true}).filter(entry => entry.isDirectory() && entry.name !== runId).map(entry => entry.name).sort(); } catch { return null; }
  for (const name of names) {
    const file = path.join(runs, name, "p01-context-checkpoints", fileName);
    let record;
    try { if (!fs.lstatSync(file).isFile()) continue; record = JSON.parse(fs.readFileSync(file, "utf8")); } catch { continue; }
    if (record?.schemaVersion !== "P01ChapterCheckpointV1" || record.status !== "completed" || record.chapterKey !== chapterKey || record.chapterId !== chapterId || record.valueHash !== valueHashOf(record.value) || !validResponse(record.value)) continue;
    const {carriedFromRunId: _previous, ...rest} = record;
    return {...rest, carriedFromRunId: name};
  }
  return null;
}
export async function extractRetainedContext({context,script,evidence,lunaClient,opusClient}={}) {
  if(typeof script!=="string"||!script.trim()||!evidence||typeof evidence!=="object")throw new Error("P01 requires retained script and source evidence");
  const clients=lunaClient&&opusClient?{lunaClient,opusClient,getTaskSpec:lunaClient.getTaskSpec}:createPRouteClients({context});
  const budget=clients.getTaskSpec?.("p01-context-extract")?.maxTokens;if(!Number.isInteger(budget))throw new Error("P01 Luna task ceiling is unavailable from the configured client");
  const graph=evidence.graph||projectRetainedScriptGraph({boundary:evidence.boundary||{episodeId:context.episode},beats:evidence.beats,claims:evidence.claims,sources:evidence.sources,anchors:evidence.anchors,chapters:evidence.chapters});
  const stableInputs={script,graph,context: {profileId:context.profile?.profileId||null}};
  const inputKey=contentHash(stableInputs), chapters=graph.chapters;
  // Every beat carries typed context (ScriptPackageV2 KEYWORD_ONLY_CONTEXT); with no retained negative context the engine binds the evidence boundary.
  const negativeContexts=graph.negativeContexts.length?graph.negativeContexts:[{negativeContextId:"retained-evidence-boundary",mustAvoid:["details absent from retained narration and cited sources"]}];
  const anchorProjection=projectRetainedAnchors(graph.beats),retainedIds={claimIds:graph.claims.map(row=>row.claimId??row.id),sourceRefIds:graph.sources.map(row=>row.sourceRefId??row.id),negativeContextIds:negativeContexts.map(row=>row.negativeContextId??row.id)};
  const checkpointImplementationHash=contentHash(["p_retained_adapters.mjs","p_luna_routes.mjs","p_route_clients.mjs","p_model_json.mjs","codex_bounded_response.mjs"].map(name=>[name,hash(new URL(`./${name}`,import.meta.url))]));
  const resultRows=[];
  for(const chapter of chapters){
    const chapterBeats=graph.beats.filter(beat=>chapter.beatIds.includes(beat.id??beat.beatId));
    const expectedIds=chapterBeats.map(beat=>beat.id??beat.beatId);
    // The model sees one chapter. Whole-episode ID enums and inputKey made a
    // single new anchor invalidate every chapter, including otherwise identical
    // transport requests. Inheritance is recomputed below from the current graph.
    const chapterAnchors=projectRetainedAnchors(chapterBeats);
    const chapterClaims=graph.claims.filter(claim=>chapterBeats.some(beat=>(beat.claimIds||[]).includes(claim.claimId||claim.id)));
    const chapterSources=graph.sources.filter(source=>chapterBeats.some(beat=>(beat.sourceRefIds||beat.sourceIds||[]).includes(source.sourceRefId||source.id)));
    const chapterNegatives=graph.negativeContexts.filter(item=>chapterBeats.some(beat=>(beat.negativeContextIds||[]).includes(item.negativeContextId||item.id)));
    const allowedIds={claimIds:chapterClaims.map(row=>row.claimId??row.id),sourceRefIds:chapterSources.map(row=>row.sourceRefId??row.id),negativeContextIds:chapterNegatives.map(row=>row.negativeContextId??row.id),entityIds:chapterAnchors.entities.map(row=>row.entityId),dateIds:chapterAnchors.dates.map(row=>row.dateId),placeIds:chapterAnchors.places.map(row=>row.placeId),actionIds:chapterAnchors.actions.map(row=>row.actionId)};
    const idField=key=>allowedIds[key].length?{type:"array",maxItems:24,items:{enum:allowedIds[key]}}:{type:"array",maxItems:0,items:{type:"string"}},notApplicable={type:"object",additionalProperties:false,required:["status","reason"],properties:{status:{const:"NOT_APPLICABLE"},reason:{type:"string",minLength:1,maxLength:240}}},contextField=key=>({type:"object",additionalProperties:false,required:["status","ids","reason"],properties:{status:{enum:["APPLICABLE","NOT_APPLICABLE"]},ids:idField(key),reason:{type:"string",maxLength:240}}});
    // The bounded Codex route accepts only the strict schema subset (no oneOf; 2026-10-10 EP001 P01 refusal). The wire
    // form is one strict object per field; fromWire restores the established ids-array | NOT_APPLICABLE shape before
    // validResponse, checkpoints and downstream stages see it. NOT_APPLICABLE with ids stays invalid.
    const fromWire=value=>{if(!value||!Array.isArray(value.beats))return value;return {...value,beats:value.beats.map(row=>row&&typeof row==="object"?Object.fromEntries(Object.entries(row).map(([key,item])=>key==="beatId"||!item||typeof item!=="object"||Array.isArray(item)?[key,item]:item.status==="APPLICABLE"?[key,item.ids]:item.status==="NOT_APPLICABLE"&&Array.isArray(item.ids)&&item.ids.length===0?[key,{status:"NOT_APPLICABLE",reason:item.reason}]:[key,item])):row)};};
    const jsonSchema={type:"object",additionalProperties:false,required:["chapterId","beats"],properties:{chapterId:{const:chapter.chapterId},beats:{type:"array",minItems:expectedIds.length,maxItems:expectedIds.length,items:{type:"object",additionalProperties:false,required:["beatId","claimIds","entityIds","dateIds","placeIds","actionIds","sourceRefIds","negativeContextIds"],properties:{beatId:{enum:expectedIds},claimIds:contextField("claimIds"),entityIds:contextField("entityIds"),dateIds:contextField("dateIds"),placeIds:contextField("placeIds"),actionIds:contextField("actionIds"),sourceRefIds:contextField("sourceRefIds"),negativeContextIds:contextField("negativeContextIds")}}}}};
    const chapterScript=chapterBeats.map(beat=>beat.narration).join("\n");
    const userText=JSON.stringify({chapter,beats:chapterBeats,retainedClaims:graph.claims.filter(claim=>chapterBeats.some(beat=>(beat.claimIds||[]).includes(claim.claimId||claim.id))),retainedSources:graph.sources.filter(source=>chapterBeats.some(beat=>(beat.sourceRefIds||beat.sourceIds||[]).includes(source.sourceRefId||source.id))),retainedNegativeContexts:graph.negativeContexts.filter(item=>chapterBeats.some(beat=>(beat.negativeContextIds||[]).includes(item.negativeContextId||item.id))),retainedAnchors:graph.anchors.filter(anchor=>chapter.beatIds.includes(anchor.beatId)||chapter.chapterId===anchor.chapterId),chapterScript});
    const chapterKey=contentHash({chapterId:chapter.chapterId,userText,jsonSchema,profileId:context.profile?.profileId||null,routePolicy:context.policy?.productionLunaTransport||null,budget,implementationHash:checkpointImplementationHash});
    const checkpointFile=context.runId?path.join(context.root,"build","runtime","pipeline",context.episode,"runs",context.runId,"p01-context-checkpoints",`${crypto.createHash("sha256").update(chapterKey).digest("hex")}.json`):null;
    let checkpoint=null;if(checkpointFile&&fs.existsSync(checkpointFile)){try{checkpoint=JSON.parse(fs.readFileSync(checkpointFile,"utf8"));}catch{throw Object.assign(new Error("P01 chapter checkpoint is malformed"),{code:"STALE_CHECKPOINT"});}if(checkpoint.chapterKey!==chapterKey||checkpoint.chapterId!==chapter.chapterId||checkpoint.status==="completed"&&checkpoint.valueHash!==contentHash(checkpoint.value))throw Object.assign(new Error("P01 chapter checkpoint identity is stale"),{code:"STALE_CHECKPOINT"});if(checkpoint.status==="terminal")throw Object.assign(new Error(`P01 chapter ${chapter.chapterId} exhausted two semantic repairs`),{code:"SCHEMA_MISMATCH",semanticRepairs:checkpoint.semanticRepairs});}
    const saveCheckpoint=record=>{if(!checkpointFile)return;fs.mkdirSync(path.dirname(checkpointFile),{recursive:true});const temp=`${checkpointFile}.${process.pid}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(record)}\n`,{flag:"w"});fs.renameSync(temp,checkpointFile);};
    const validResponse=value=>{const ids=value?.beats?.map(row=>row?.beatId);const boundedField=(item,key)=>Array.isArray(item)?item.length<=24&&item.every(entry=>typeof entry==="string"&&allowedIds[key].includes(entry)):item?.status==="NOT_APPLICABLE"&&typeof item.reason==="string"&&item.reason.trim().length>0&&item.reason.length<=240;return value?.chapterId===chapter.chapterId&&Array.isArray(value.beats)&&value.beats.length===expectedIds.length&&new Set(ids).size===expectedIds.length&&expectedIds.every(id=>ids.includes(id))&&value.beats.every(row=>Object.keys(row).every(key=>key==="beatId"||["claimIds","entityIds","dateIds","placeIds","actionIds","sourceRefIds","negativeContextIds"].includes(key))&&["claimIds","entityIds","dateIds","placeIds","actionIds","sourceRefIds","negativeContextIds"].every(key=>boundedField(row[key],key)));};
    // Production cross-run carry goes through the shared route cache so its
    // source receipt is authenticated and bound to this consuming run.
    if(!checkpoint&&checkpointFile){const carried=findCarriedP01Checkpoint({root:context.root,episode:context.episode,runId:context.runId,fileName:path.basename(checkpointFile),chapterKey,chapterId:chapter.chapterId,valueHashOf:contentHash,validResponse});if(carried&&(!context.policy?.productionLunaTransport||carried.receipt?.routeEvidence?.runId===context.runId)){checkpoint=carried;saveCheckpoint(carried);}}
    let parsed=checkpoint?.status==="completed"?{value:checkpoint.value,rawResponseHash:checkpoint.rawResponseHash,receipt:checkpoint.receipt}:null;const repairs=checkpoint?.semanticRepairs||[];let lastSemanticError=repairs.at(-1)?.error||null,accepted=Boolean(parsed&&validResponse(parsed.value));if(parsed&&!accepted)throw Object.assign(new Error("P01 chapter checkpoint response violates its bound schema"),{code:"STALE_CHECKPOINT"});
    for(let attempt=repairs.length;!accepted&&attempt<3;attempt++){
      const requestText=attempt===0?userText:JSON.stringify({repairOf:chapter.chapterId,attempt,reason:lastSemanticError,requiredBeatIds:expectedIds,previousResponse:parsed?.value||null,request:userText});
      const result=await clients.lunaClient.call("p01-context-extract",{systemText:"Extract only bounded context for this chapter. Return one JSON object matching responseJsonSchema. Retained claim, source, URL, title, negative context, and anchor records are immutable and may not be emitted or changed. For a missing applicable context field, return {status:NOT_APPLICABLE,ids:[],reason:<bounded explanation>}. Never add facts or IDs.",userText:requestText,jsonMode:true,responseJsonSchema:jsonSchema,requestedOutputTokens:budget,maxResponseBytes:24000,maxCoverageItems:expectedIds.length});
      const candidate=parseLunaResult(result,{root:context.root,taskName:"p01-context-extract"});candidate.value=fromWire(candidate.value);
      const valid=validResponse(candidate.value);
      if(valid){parsed=candidate;accepted=true;saveCheckpoint({schemaVersion:"P01ChapterCheckpointV1",chapterKey,chapterId:chapter.chapterId,status:"completed",value:candidate.value,valueHash:contentHash(candidate.value),rawResponseHash:candidate.rawResponseHash,receipt:{provider:candidate.receipt.provider,model:candidate.receipt.model,accountId:candidate.receipt.accountId,transport:candidate.receipt.transport,sessionId:candidate.receipt.sessionId,requestId:candidate.receipt.requestId,usage:candidate.receipt.usage,routeEvidence:candidate.receipt.routeEvidence},semanticRepairs:repairs});break;}
      lastSemanticError="chapter response exceeded schema/coverage bounds or did not match exact beat IDs";if(attempt<2){repairs.push({attempt:attempt+1,chapterId:chapter.chapterId,inputKey,error:lastSemanticError,responseHash:candidate.rawResponseHash});saveCheckpoint({schemaVersion:"P01ChapterCheckpointV1",chapterKey,chapterId:chapter.chapterId,status:"repairable",semanticRepairs:repairs});}else saveCheckpoint({schemaVersion:"P01ChapterCheckpointV1",chapterKey,chapterId:chapter.chapterId,status:"terminal",semanticRepairs:repairs});parsed=candidate;
    }
    if(!accepted)throw Object.assign(new Error(`P01 chapter ${chapter.chapterId} remained semantically invalid after two journaled repairs`),{code:"SCHEMA_MISMATCH",semanticRepairs:repairs});
    resultRows.push({chapterId:chapter.chapterId,beats:parsed.value.beats.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>{const anchored=anchorProjection.byBeat.get(row.beatId)?.[key];return [key,anchored?.length?anchored:value?.status==="NOT_APPLICABLE"?{status:"NOT_APPLICABLE",reason:value.reason}:value];}))),receipt:parsed.receipt,rawResponseHash:parsed.rawResponseHash,inputKey,semanticRepairs:repairs});
  }
  const beatContext=resultRows.flatMap(row=>row.beats),contextInheritance=[];
  // A beat with no anchor or model binding of a kind inherits the nearest anchored beat's IDs (same chapter first), recorded as provenance.
  const order=graph.beats.map(beat=>beat.id??beat.beatId),chapterOf=new Map(chapters.flatMap(chapter=>chapter.beatIds.map(id=>[id,chapter.chapterId])));
  for(const key of ["entityIds","dateIds","placeIds","actionIds","negativeContextIds"])for(const row of beatContext){
    if(Array.isArray(row[key])&&row[key].length)continue;
    if(key==="negativeContextIds"){row[key]=[...retainedIds.negativeContextIds];continue;}
    const at=order.indexOf(row.beatId),donors=order.map((id,index)=>({id,index})).filter(({id})=>id!==row.beatId&&anchorProjection.byBeat.get(id)?.[key]?.length).sort((a,b)=>(chapterOf.get(a.id)!==chapterOf.get(row.beatId))-(chapterOf.get(b.id)!==chapterOf.get(row.beatId))||Math.abs(a.index-at)-Math.abs(b.index-at)||a.index-b.index);
    if(!donors.length)continue;
    row[key]=[...anchorProjection.byBeat.get(donors[0].id)[key]];contextInheritance.push({beatId:row.beatId,field:key,fromBeatId:donors[0].id});
  }
  const value={claims:graph.claims,entities:anchorProjection.entities,aliases:[],dates:anchorProjection.dates,places:anchorProjection.places,actions:anchorProjection.actions,sourceRefs:graph.sources,negativeContext:negativeContexts,beatContext,ambiguities:[]};
  const receipt={provider:[...new Set(resultRows.map(row=>row.receipt.provider).filter(Boolean))].join(",")||"unavailable",model:[...new Set(resultRows.map(row=>row.receipt.model).filter(Boolean))].join(",")||"unavailable",accountId:null,transport:null,sessionId:null,requestId:null,usage:{available:false},routeEvidence:null,chapterReceipts:resultRows.map(({chapterId,receipt,rawResponseHash,semanticRepairs})=>({chapterId,...receipt,rawResponseHash,semanticRepairs}))};
  const rawResponseHash=contentHash(resultRows.map(row=>row.rawResponseHash));
  const required=["claims","entities","aliases","dates","places","actions","sourceRefs","negativeContext","beatContext","ambiguities"];
  for(const key of required)if(!Array.isArray(value[key]))throw new Error(`P01 extraction is missing ${key}[]`);
  if(Object.hasOwn(value,"phonemes"))throw new Error("P01 word-level context may not contain phonemes");
  let adjudicationReceipt=null;
  if(value.ambiguities.length){const adjudication=await clients.opusClient.call("p01-context-adjudicate",{systemText:"Resolve only the listed ambiguities against the supplied retained script and source evidence. Return JSON with resolvedAmbiguities, one row per ambiguity containing ambiguityId and typed changes. Each change has collection, operation (upsert|remove), and record. Do not invent facts or sources.",userText:JSON.stringify({script,evidence,ambiguities:value.ambiguities}),jsonMode:true,requestedOutputTokens:3000});const parsed=parseLunaResult(adjudication,{root:context.root,taskName:"p01-context-adjudicate"});applyAmbiguityResolutions(value,parsed.value,value.ambiguities);adjudicationReceipt=parsed.receipt;value.ambiguities=[];}
  const sourceRows=Array.isArray(graph.sources)?graph.sources:null;
  if(!sourceRows)throw Object.assign(new Error("P01 sources evidence has an unsupported shape"),{code:"SCHEMA_MISMATCH"});
  const allowedSourceIds=new Set(sourceRows.map(x=>x.sourceRefId||x.id));for(const claim of value.claims)for(const sourceId of claim.sourceRefIds||[])if(!allowedSourceIds.has(sourceId))throw new Error("P01 extracted claim references a source absent from retained evidence");
  const evidenceHashes=Object.fromEntries(Object.entries(evidence).filter(([,v])=>v!==undefined).map(([key,v])=>[key,contentHash(v)]));
  const unresolvedText=`${script}\n${JSON.stringify(evidence)}`;
  const mojibake=[...new Set((unresolvedText.match(/[ÃÂâ](?=[\u0080-\u00BF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ])/gu)||[]))].map(token=>({code:"MOJIBAKE",token,action:"REVIEW_RETAINED_TEXT"}));
  return {schemaVersion:"RetainedScriptContextV1",episodeId:context.episode,scriptHash:`sha256:${crypto.createHash("sha256").update(script).digest("hex")}`,evidenceHashes,claims:value.claims,entities:value.entities,aliases:value.aliases,dates:value.dates,places:value.places,actions:value.actions,sourceRefs:value.sourceRefs,negativeContext:value.negativeContext,beatContext:value.beatContext,extractionReceipt:{...receipt,rawResponseHash,retainedGraph:graph,findings:mojibake},adjudicationReceipt};
}
export async function adaptS06ScriptPackage({context,retained}={}) {const graph=projectRetainedScriptGraph({boundary:retained.boundary||{episodeId:context.episode},beats:retained.beats,claims:retained.claims,sources:retained.sources,anchors:retained.anchors,chapters:retained.chapters});return extractRetainedContext({context,script:retained.scriptText,evidence:{graph,beats:retained.beats,claims:retained.claims,sources:retained.sources,anchors:retained.anchors,chapters:retained.chapters,pronunciations:retained.pronunciations},lunaClient:retained.lunaClient,opusClient:retained.opusClient});}
export const adaptS05WordAlignment=async({context,retained}={})=>({context,retained});
