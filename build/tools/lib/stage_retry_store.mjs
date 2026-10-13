import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {renameWithRetry} from "./files.mjs";
import {canonicalizeForHash, pStageReceiptContentIdentity} from "./stage_input_fingerprint.mjs";
import {redactPersistedSecrets} from "./secret_redaction.mjs";
import {codexAccounts} from "./codex_accounts.mjs";

const digest=value=>`sha256:${crypto.createHash("sha256").update(typeof value==="string"||value instanceof Uint8Array?value:canonicalizeForHash(value)).digest("hex")}`;
const storeFile=root=>path.join(root,"build","runtime","pipeline","stage_retries.json");
const empty=()=>({schemaVersion:"StageRetryStoreV1",stages:{},workUnits:{}});
function read(file){try{const value=JSON.parse(fs.readFileSync(file,"utf8"));if(value?.schemaVersion!=="StageRetryStoreV1"||!value.stages||typeof value.stages!=="object"||!value.workUnits||typeof value.workUnits!=="object")throw new Error("stage retry store is malformed");return value;}catch(error){if(error.code==="ENOENT")return empty();throw error;}}
function write(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx"});const fd=fs.openSync(temp,"r+");try{try{fs.fsyncSync(fd);}catch(error){if(error.code!=="EPERM")throw error;}}finally{fs.closeSync(fd);}renameWithRetry(temp,file,{removeSourceOnFailure:true});}
const stageKey=({episodeId,stageId,inputIdentityHash})=>{if(!/^EP\d{3,}$/.test(String(episodeId||""))||!/^P(?:0[0-9]|1[0-3])$/.test(String(stageId||""))||!/^sha256:[0-9a-f]{64}$/.test(String(inputIdentityHash||"")))throw new TypeError("stage retry identity is incomplete");return `${episodeId}:${stageId}:${inputIdentityHash}`;};

export function openStageRetryStore({root=process.cwd()}={}){
  const file=storeFile(path.resolve(root));
  const update=fn=>{const state=read(file),result=fn(state);write(file,state);return result;};
  return Object.freeze({root:path.resolve(root),
    readStageAttempt(identity){return read(file).stages[stageKey(identity)]||null;},
    recordStageClassification({identity,classification,attempt,firstSeenAt=new Date().toISOString(),lastAttemptAt=new Date().toISOString(),nextEligibleAt=null,routeHealthHash=null}={}){
      const key=stageKey(identity);if(typeof classification!=="string"||!classification||!Number.isSafeInteger(attempt)||attempt<1)throw new TypeError("typed stage classification and positive attempt are required");
      return update(state=>{const prior=state.stages[key];const row={episodeId:identity.episodeId,stageId:identity.stageId,inputIdentityHash:identity.inputIdentityHash,attempt,firstSeenAt:prior?.firstSeenAt||firstSeenAt,lastAttemptAt,lastClassification:classification,nextEligibleAt,routeHealthHash};state.stages[key]=row;return row;});
    },
    parkUnchanged({identity,routeHealthHash,now=Date.now()}={}){const state=read(file),key=stageKey(identity),row=state.stages[key]||null;if(!row){const prior=Object.values(state.stages).filter(value=>value.episodeId===identity.episodeId&&value.stageId===identity.stageId).sort((a,b)=>String(b.lastAttemptAt).localeCompare(String(a.lastAttemptAt)))[0]||null;return {parked:false,reason:"input-identity-changed",inputChanged:Boolean(prior),routeChanged:false,timeEligible:false,record:prior};}const eligible=Date.parse(row.nextEligibleAt||"");const routeChanged=row.routeHealthHash!==routeHealthHash,timeEligible=Number.isFinite(eligible)&&eligible<=now;return {parked:!routeChanged&&!timeEligible,inputChanged:false,routeChanged,timeEligible,record:row};},
    readWorkUnit(key){return read(file).workUnits[key]||null;},
    writeWorkUnit(key,value){if(typeof key!=="string"||!key||!value||typeof value!=="object")throw new TypeError("work-unit key and record are required");return update(state=>{const prior=state.workUnits[key],unchanged=prior&&prior.inputIdentityHash===value.inputIdentityHash&&prior.inputHashesHash===value.inputHashesHash&&prior.dependencyIdentitiesHash===value.dependencyIdentitiesHash;if(unchanged&&prior.outputBytesHash!==value.outputBytesHash)throw Object.assign(new Error("STALE_CHECKPOINT: replacement bytes for unchanged work unit"),{code:"STALE_CHECKPOINT"});state.workUnits[key]=value;return value;});},
  });
}

export async function reuseOrCreateWorkUnit({store,workUnitId,inputIdentityHash,inputHashes={},dependencyIdentities={},artifact=null,produce,now=new Date().toISOString()}={}){
  if(!store||typeof store.readWorkUnit!=="function"||typeof store.writeWorkUnit!=="function"||typeof produce!=="function")throw new TypeError("work-unit store and producer are required");
  const prior=store.readWorkUnit(workUnitId),dependenciesHash=digest({dependencies:dependencyIdentities,artifact}),inputsHash=digest(inputHashes);
  if(prior){
    if(prior.inputIdentityHash!==inputIdentityHash||prior.inputHashesHash!==inputsHash||prior.dependencyIdentitiesHash!==dependenciesHash)throw Object.assign(new Error(`STALE_CHECKPOINT: work-unit dependency identity changed (${workUnitId}: ${[prior.inputIdentityHash!==inputIdentityHash&&"input identity",prior.inputHashesHash!==inputsHash&&"input hashes",prior.dependencyIdentitiesHash!==dependenciesHash&&"dependencies"].filter(Boolean).join(", ")})`),{code:"STALE_CHECKPOINT"});
    if(typeof prior.artifact?.relativePath!=="string"||digest(prior.artifact)!==digest(artifact))throw Object.assign(new Error("STALE_CHECKPOINT: work-unit artifact reference changed"),{code:"STALE_CHECKPOINT"});
    const root=path.resolve(store.root||process.cwd()),file=path.resolve(root,prior.artifact.relativePath);if(!file.startsWith(`${root}${path.sep}`)||!fs.existsSync(file))throw Object.assign(new Error("STALE_CHECKPOINT: completed work-unit artifact is missing"),{code:"STALE_CHECKPOINT"});
    const outputBytes=fs.readFileSync(file);if(digest(outputBytes)!==prior.outputBytesHash)throw Object.assign(new Error("STALE_CHECKPOINT: completed work-unit artifact bytes failed verification"),{code:"STALE_CHECKPOINT"});
    return {...prior,outputBytes,reused:true};
  }
  const produced=await produce(),outputBytes=typeof produced?.bytes==="string"?Buffer.from(produced.bytes,"utf8"):Buffer.from(produced?.bytes||"");
  if(!outputBytes.length)throw new Error("work-unit producer returned no artifact bytes");
  const artifactRef=produced?.artifact||artifact;if(typeof artifactRef?.relativePath!=="string"||digest(artifactRef)!==digest(artifact))throw new TypeError("work-unit producer must bind the declared artifact reference");
  const root=path.resolve(store.root||process.cwd()),artifactFile=path.resolve(root,artifactRef.relativePath);if(!artifactFile.startsWith(`${root}${path.sep}`))throw new Error("work-unit artifact path escapes project root");
  if(fs.existsSync(artifactFile)&&digest(fs.readFileSync(artifactFile))!==digest(outputBytes))throw Object.assign(new Error("STALE_CHECKPOINT: existing work-unit artifact bytes differ"),{code:"STALE_CHECKPOINT"});
  if(!fs.existsSync(artifactFile)){fs.mkdirSync(path.dirname(artifactFile),{recursive:true});const temp=`${artifactFile}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,outputBytes,{flag:"wx"});const fd=fs.openSync(temp,"r+");try{try{fs.fsyncSync(fd);}catch(error){if(error.code!=="EPERM")throw error;}}finally{fs.closeSync(fd);}renameWithRetry(temp,artifactFile,{removeSourceOnFailure:true});}
  const envelope=produced.responseEnvelope===undefined?null:redactPersistedSecrets(produced.responseEnvelope);
  const record={workUnitId,inputIdentityHash,inputHashes:redactPersistedSecrets(inputHashes),inputHashesHash:inputsHash,dependencyIdentities:redactPersistedSecrets(dependencyIdentities),dependencyIdentitiesHash:dependenciesHash,outputBytesHash:digest(outputBytes),createdAt:now,completedAt:now,responseEnvelope:envelope,responseEnvelopeHash:envelope===null?null:digest(envelope),artifact:artifactRef};
  store.writeWorkUnit(workUnitId,record);return {...record,outputBytes,reused:false};
}

export function stageInputIdentity(inputHashes){return digest(inputHashes||{});}
// Gate attribution changes on every release. Only a stage's pinned gate content is an input.
export function stageGateContentHash(root,stageId){
  const manifest=JSON.parse(fs.readFileSync(path.join(root,"build","gate_manifest.json"),"utf8"));
  if(!manifest?.files||typeof manifest.files!=="object"||Array.isArray(manifest.files))throw new Error("gate manifest files are malformed");
  const gate=`build/tools/lib/p_stage_gates/${stageId}.mjs`;
  const entries=Object.entries(manifest.files).filter(([name])=>name.replaceAll("\\","/")===gate);
  if(entries.length>1)throw new Error(`duplicate gate manifest entry: ${gate}`);
  if(entries.length){
    const value=entries[0][1];
    if(typeof value!=="string"||!(/^[0-9a-f]{64}$/i).test(value))throw new Error(`malformed gate manifest content hash: ${gate}`);
    const actual=digest(fs.readFileSync(path.join(root,...gate.split("/"))));
    if(actual!==`sha256:${value.toLowerCase()}`)throw new Error(`gate manifest content differs from gate file: ${gate}`);
    return `sha256:${value.toLowerCase()}`;
  }
  // Older manifests do not list P gates. Their actual file bytes still bind the stage.
  return digest(fs.readFileSync(path.join(root,...gate.split("/"))));
}
export function computePStageInputIdentity({root=process.cwd(),episodeId,stageId,job,jobDir=null}={}){
  const base=path.resolve(root),hashes={};const add=rel=>{const file=path.resolve(base,rel);if(file.startsWith(`${base}${path.sep}`)){try{const stat=fs.statSync(file);if(stat.isFile())hashes[rel.replaceAll("\\","/")]=digest(fs.readFileSync(file));}catch{hashes[rel.replaceAll("\\","/")]=null;}}};
  const stageNumber=Number(stageId.slice(1));
  const common=["build/channel_project.json","build/config/channel_profiles.json",`production/reservations/${episodeId}/reservation.json`,`build/intake/${episodeId}.json`,`build/intake/current_input_binding.json`];
  const byStage={
    P00:["production/EXECUTION_MAP.json","build/config/delivery_profiles.json","build/config/llm_routing.json","build/config/worker_orchestration.json","production/SUPERVISOR_POLICY.json","build/config/narration_profile.json"],
    P02:["assets/TH_Converted.mp3",`videos/${episodeId}/build/transcript/audio.json`,"build/config/narration_profile.json"],
    P03:["build/config/treatment_registry.json"],
    P04:["build/config/provider_contracts.json","build/config/provider_registry.json","build/config/provider_rate_limits.json","build/config/provider_query_profiles.json"],
    P07:["build/config/treatment_registry.json"],
    P09:["build/config/narration_profile.json"],
    P10:["build/config/treatment_registry.json"],
    P12:["build/config/delivery_profiles.json"],
  };
  for(const rel of [...(stageId==="P00"?common:[]),...(byStage[stageId]||[])])add(rel);
  if(stageNumber<=3)for(const name of ["script.md","narration.txt","beats.json","sources.json","pronunciations.json","authoring_manifest.json","standards_preflight.json"])add(`scripts/${episodeId}/${name}`);
  try{hashes[`build/gate_manifest/${stageId}`]=stageGateContentHash(base,stageId);}
  catch(error){if(error?.code!=="ENOENT")throw error;hashes[`build/gate_manifest/${stageId}`]=null;}
  // Bind the previous stage by output content, not receipt bytes: a P00 rerun with identical outputs wrote a new receipt
  // (attempt ids, timestamps), changed P01's identity inside run d33b7287 and left P01/P02 blocked on STALE_CHECKPOINT
  // (2026-10-11). An unreadable/output-less receipt falls back to its raw bytes (fail closed).
  let previousReceiptHash=null;if(stageId!=="P00"){const previous=`P${String(Number(stageId.slice(1))-1).padStart(2,"0")}`,rel=`build/runtime/pipeline/${episodeId}/receipts/${previous}.json`;
    try{previousReceiptHash=`content:${pStageReceiptContentIdentity(JSON.parse(fs.readFileSync(path.resolve(base,rel),"utf8")))}`;}catch{add(rel);previousReceiptHash=hashes[rel]||null;}}
  const jobIdentity=job?{jobId:job.jobId,episode:job.episode,revision:job.revision??0,pipelineId:job.pipelineId||null,inputs:job.inputs||{},jobDir:jobDir?path.relative(base,path.resolve(base,jobDir)).replaceAll("\\","/"):null}:null;
  return digest({episodeId,stageId,jobIdentity,hashes,previousReceiptHash});
}
// Codex subscription accounts are part of the route: a hold caused by a logged-out / replaced account (2026-10-12: EP001 P01 parked on
// "zero-charge billing evidence unavailable" while account B was being re-logged) must release when the account state changes. Only the
// login MODE is read (never token values) plus the account inventory file that restricts production accounts.
function codexAccountRouteState(base,homeDir){
  const state={};
  let accounts;try{accounts=codexAccounts().map(row=>[row.id,row.home]);}catch{accounts=[];state.registry=null;}
  for(const [id,dir] of accounts){
    try{const auth=JSON.parse(fs.readFileSync(path.join(homeDir,dir,"auth.json"),"utf8"));state[id]={authMode:typeof auth?.auth_mode==="string"?auth.auth_mode:null,subscription:typeof auth?.tokens?.access_token==="string"&&auth.tokens.access_token.length>0,apiKey:auth?.OPENAI_API_KEY!=null};}
    catch{state[id]=null;}
  }
  try{state.inventory=digest(fs.readFileSync(path.join(base,".tmp","codex_homes")));}catch{state.inventory=null;}
  return state;
}
export function stageRouteHealthHash(_policy={}, {root=process.cwd(),env=process.env,homeDir=os.homedir()}={}){
  const base=path.resolve(root),routeHashes={};for(const rel of ["build/config/llm_routing.json","build/config/worker_orchestration.json","build/config/provider_registry.json","build/runtime/provider_health.json"]){try{routeHashes[rel]=digest(fs.readFileSync(path.join(base,rel)));}catch{routeHashes[rel]=null;}}
  const credentials=Object.keys(env).filter(key=>/^(GEMINI|OPENAI|ANTHROPIC|PIXABAY|PEXELS|WIKIMEDIA|ARCHIVES)_.*(KEY|TOKEN)$/i.test(key)).sort().map(key=>[key,Boolean(env[key])]);
  // The adopted engine is part of the route: an engine release is the repair path for a nonretryable engine defect, so a hold
  // recorded under one release must not survive the release that fixes it (2026-10-13 ship 112: P00's REBIND_UNDECLARED_COMPONENT
  // hold outlived its fix because P00's inputs were unchanged). Only the tree hash is read, never adoption timestamps.
  let engineTreeHash=null;try{engineTreeHash=JSON.parse(fs.readFileSync(path.join(base,"build","runtime","engine_release_adoption.json"),"utf8"))?.engineTreeHash||null;}catch{engineTreeHash=null;}
  return digest({routeHashes,credentials,codexAccounts:codexAccountRouteState(base,homeDir),engineTreeHash});
}
