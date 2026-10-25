import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {renameWithRetry} from "./files.mjs";
import {canonicalizeForHash, pStageReceiptContentIdentity} from "./stage_input_fingerprint.mjs";
import {redactPersistedSecrets} from "./secret_redaction.mjs";
import {codexAccounts} from "./codex_accounts.mjs";

const digest=value=>`sha256:${crypto.createHash("sha256").update(typeof value==="string"||value instanceof Uint8Array?value:canonicalizeForHash(value)).digest("hex")}`;
const storeFile=root=>path.join(root,"build","runtime","pipeline","stage_retries.json");
const storeDir=root=>path.join(root,"build","runtime","pipeline","stage_retries.d");
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
export function currentAdoptedEngineTreeHash(root=process.cwd()){
  try{
    const value=JSON.parse(fs.readFileSync(path.join(root,"build","runtime","engine_release_adoption.json"),"utf8"))?.engineTreeHash;
    return /^[0-9a-f]{64}$/i.test(String(value||""))?value.toLowerCase():null;
  }catch{return null;}
}
function checkParents(file){const dir=path.dirname(file);if(dir===file)return;checkParents(dir);try{if(!fs.lstatSync(dir).isDirectory())throw new Error(`stage retry store directory is not a regular directory: ${dir}`);}catch(error){if(error.code!=="ENOENT")throw error;}}
function safeDir(dir){const parent=path.dirname(dir);if(parent!==dir)safeDir(parent);try{if(!fs.existsSync(dir))fs.mkdirSync(dir);}catch(error){if(error.code!=="EEXIST")throw error;}if(!fs.lstatSync(dir).isDirectory())throw new Error(`stage retry store directory is not a regular directory: ${dir}`);}
function regular(file){checkParents(file);try{if(!fs.lstatSync(file).isFile())throw new Error(`stage retry store path is not a regular file: ${file}`);return true;}catch(error){if(error.code==="ENOENT")return false;throw error;}}
function read(file){if(!regular(file))return null;return JSON.parse(fs.readFileSync(file,"utf8"));}
function write(file,value){safeDir(path.dirname(file));const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value)}\n`,{flag:"wx"});const fd=fs.openSync(temp,"r+");try{try{fs.fsyncSync(fd);}catch(error){if(error.code!=="EPERM")throw error;}}finally{fs.closeSync(fd);}renameWithRetry(temp,file,{removeSourceOnFailure:true});}
// W741 item 6 (EP001 2026-10-25): one row file per key under stage_retries.d made every prefix listing read all 74k files, each with
// an lstat walk of every ancestor (rebind 7: listing 332 s of a 454 s rebind; watcher restart 31 min against a 50 s baseline). Rows now
// live in one SQLite file (WAL, synchronous FULL, busy timeout): a prefix listing is one indexed range scan. A connection is opened
// per operation and closed, so no process holds the file between calls. The row-file layout is read only to import it once.
const dbFile=root=>path.join(root,"build","runtime","pipeline","stage_retries.sqlite");
const KEY_MAX=String.fromCodePoint(0x10ffff);
function withDb(base,fn,{create=true}={}){
  const file=dbFile(base);
  if(!create&&!regular(file))return undefined;
  if(create){safeDir(path.dirname(file));regular(file);}
  const db=new DatabaseSync(file);
  try{
    db.exec("PRAGMA busy_timeout=60000");
    if(create){db.exec("PRAGMA journal_mode=WAL");db.exec("PRAGMA synchronous=FULL");db.exec("CREATE TABLE IF NOT EXISTS rows(kind TEXT NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(kind,key)) WITHOUT ROWID");}
    return fn(db);
  }finally{db.close();}
}
function transaction(db,fn){db.exec("BEGIN IMMEDIATE");try{const value=fn();db.exec("COMMIT");return value;}catch(error){try{db.exec("ROLLBACK");}catch{}throw error;}}
const getRow=(db,kind,key)=>{const row=db.prepare("SELECT value FROM rows WHERE kind=? AND key=?").get(kind,key);return row?JSON.parse(row.value):null;};
const putRow=(db,kind,key,value)=>db.prepare("INSERT INTO rows(kind,key,value) VALUES(?,?,?) ON CONFLICT(kind,key) DO UPDATE SET value=excluded.value").run(kind,key,JSON.stringify(value));
const putMissing=(db,kind,key,value)=>db.prepare("INSERT OR IGNORE INTO rows(kind,key,value) VALUES(?,?,?)").run(kind,key,JSON.stringify(value));
function rangeRows(db,kind,prefix=""){const result={};for(const row of db.prepare("SELECT key,value FROM rows WHERE kind=? AND key>=? AND key<? ORDER BY key").all(kind,prefix,`${prefix}${KEY_MAX}`))Object.defineProperty(result,row.key,{value:JSON.parse(row.value),enumerable:true,configurable:true,writable:true});return result;}
// Pre-W741 row files (read-only fallback before the import, and the import itself).
function rowFile(dir,kind,key){const h=hash(key);return path.join(dir,kind,h.slice(0,2),`${h}.json`);}
function readFileRow(dir,kind,key){const row=read(rowFile(dir,kind,key));if(row===null)return null;if(row.key!==key||!Object.hasOwn(row,"value"))throw new Error("stage retry store row is malformed");return row.value;}
function eachFileRow(dir,kind,visit){const base=path.join(dir,kind);if(!fs.existsSync(base))return;safeDir(base);for(const shard of fs.readdirSync(base,{withFileTypes:true})){if(!shard.isDirectory()||! /^[0-9a-f]{2}$/.test(shard.name))throw new Error("stage retry store shard is malformed");for(const entry of fs.readdirSync(path.join(base,shard.name),{withFileTypes:true})){if(entry.isFile()&&/^[0-9a-f]{64}\.json\.\d+\.[0-9a-f-]{36}\.tmp$/.test(entry.name))continue;if(!entry.isFile()||! /^[0-9a-f]{64}\.json$/.test(entry.name))throw new Error("stage retry store row path is malformed");const row=JSON.parse(fs.readFileSync(path.join(base,shard.name,entry.name),"utf8"));if(!row||typeof row.key!=="string"||hash(row.key)!==entry.name.slice(0,64)||!Object.hasOwn(row,"value"))throw new Error("stage retry store row is malformed");visit(row.key,row.value);}}}
function listFileRows(dir,kind,prefix=""){const result={};eachFileRow(dir,kind,(key,value)=>{if(key.startsWith(prefix))Object.defineProperty(result,key,{value,enumerable:true,configurable:true,writable:true});});return result;}
function withMigrationLock(root,done,fn){const lock=`${storeDir(root)}.migration-lock`;safeDir(path.dirname(lock));let acquired=false;for(let tries=0;tries<36000&&!acquired;tries++){try{fs.mkdirSync(lock);acquired=true;}catch(error){if(error.code!=="EEXIST")throw error;const owner=read(path.join(lock,"owner.json"));if(owner?.pid&&owner.pid!==process.pid){try{process.kill(owner.pid,0);}catch(e){if(e.code==="ESRCH"){fs.rmSync(lock,{recursive:true});continue;}}}else if(!owner&&Date.now()-fs.statSync(lock).mtimeMs>60000){fs.rmSync(lock,{recursive:true});continue;}Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,100);if(done())return;}}if(!acquired)throw new Error("stage retry migration is locked");try{write(path.join(lock,"owner.json"),{pid:process.pid});if(!done())fn();}finally{fs.rmSync(lock,{recursive:true,force:true});}}
const archiveName=source=>{let target=`${source}.migrated-${Date.now()}`;while(fs.existsSync(target))target=`${source}.migrated-${Date.now()}-${crypto.randomUUID()}`;return target;};
function migrate(root){
  // Oldest layout: one stage_retries.json. Rows already in the database are newer and win.
  const legacy=storeFile(root);
  if(regular(legacy))withMigrationLock(root,()=>!regular(legacy),()=>{const value=read(legacy);if(value?.schemaVersion!=="StageRetryStoreV1"||!value.stages||typeof value.stages!=="object"||!value.workUnits||typeof value.workUnits!=="object")throw new Error("stage retry store is malformed");
    withDb(root,db=>transaction(db,()=>{for(const [key,row] of Object.entries(value.stages))putMissing(db,"stages",key,row);for(const [key,row] of Object.entries(value.workUnits))putMissing(db,"units",key,row);}));renameWithRetry(legacy,archiveName(legacy));});
  // W741 layout before the database: stage_retries.d row files, imported once in one transaction, then archived beside it.
  const dir=storeDir(root);
  if(fs.existsSync(dir))withMigrationLock(root,()=>!fs.existsSync(dir),()=>{withDb(root,db=>transaction(db,()=>{for(const kind of ["stages","units"])eachFileRow(dir,kind,(key,value)=>putMissing(db,kind,key,value));}));renameWithRetry(dir,archiveName(dir));});
}
const stageKey=({episodeId,stageId,inputIdentityHash})=>{if(!/^EP\d{3,}$/.test(String(episodeId||""))||!/^P(?:0[0-9]|1[0-3])$/.test(String(stageId||""))||!/^sha256:[0-9a-f]{64}$/.test(String(inputIdentityHash||"")))throw new TypeError("stage retry identity is incomplete");return `${episodeId}:${stageId}:${inputIdentityHash}`;};

export function openStageRetryStore({root=process.cwd(),readOnly=false}={}){
  const base=path.resolve(root),dir=storeDir(base);
  const legacy=readOnly?read(storeFile(base)):null;
  if(legacy&&(legacy.schemaVersion!=="StageRetryStoreV1"||!legacy.stages||!legacy.workUnits))throw new Error("stage retry store is malformed");
  if(!readOnly)migrate(base);
  // A read never creates the database (only a write does); a read-only open never migrates: before the import it reads the row files.
  const fileFallback=readOnly&&!legacy&&!regular(dbFile(base))&&fs.existsSync(dir);
  const readRow=(kind,key)=>legacy?(kind==="stages"?legacy.stages:legacy.workUnits)[key]||null:fileFallback?readFileRow(dir,kind,key):withDb(base,db=>getRow(db,kind,key),{create:false})??null;
  const listRows=(kind,prefix)=>legacy?filtered(kind==="stages"?legacy.stages:legacy.workUnits,prefix):fileFallback?listFileRows(dir,kind,prefix):withDb(base,db=>rangeRows(db,kind,prefix),{create:false})??{};
  const writable=()=>{if(readOnly)throw new Error("stage retry store is read-only");};
  const filtered=(rows,prefix)=>Object.fromEntries(Object.entries(rows).filter(([key])=>key.startsWith(prefix)));
  return Object.freeze({root:path.resolve(root),
    readStageAttempt(identity){return readRow("stages",stageKey(identity));},
    recordStageClassification({identity,classification,attempt,firstSeenAt=new Date().toISOString(),lastAttemptAt=new Date().toISOString(),nextEligibleAt=null,routeHealthHash=null,adoptedEngineTreeHash=currentAdoptedEngineTreeHash(base)}={}){
      writable();const key=stageKey(identity);if(typeof classification!=="string"||!classification||!Number.isSafeInteger(attempt)||attempt<1)throw new TypeError("typed stage classification and positive attempt are required");
      if(adoptedEngineTreeHash!==null&&!/^[0-9a-f]{64}$/i.test(String(adoptedEngineTreeHash)))throw new TypeError("adopted engine tree hash is malformed");
      return withDb(base,db=>transaction(db,()=>{const prior=getRow(db,"stages",key);const row={episodeId:identity.episodeId,stageId:identity.stageId,inputIdentityHash:identity.inputIdentityHash,attempt,firstSeenAt:prior?.firstSeenAt||firstSeenAt,lastAttemptAt,lastClassification:classification,nextEligibleAt,routeHealthHash,adoptedEngineTreeHash:adoptedEngineTreeHash?.toLowerCase()||null};putRow(db,"stages",key,row);return row;}));
    },
    parkUnchanged({identity,routeHealthHash,adoptedEngineTreeHash=currentAdoptedEngineTreeHash(base),now=Date.now()}={}){const key=stageKey(identity),row=readRow("stages",key);if(!row){const prior=Object.values(listRows("stages",`${identity.episodeId}:${identity.stageId}:`)).sort((a,b)=>String(b.lastAttemptAt).localeCompare(String(a.lastAttemptAt)))[0]||null;return {parked:false,reason:"input-identity-changed",inputChanged:Boolean(prior),routeChanged:false,engineChanged:false,timeEligible:false,record:prior};}const eligible=Date.parse(row.nextEligibleAt||"");const routeChanged=row.routeHealthHash!==routeHealthHash,engineChanged=Boolean(row.adoptedEngineTreeHash&&adoptedEngineTreeHash&&row.adoptedEngineTreeHash!==adoptedEngineTreeHash),timeEligible=Number.isFinite(eligible)&&eligible<=now;return {parked:!routeChanged&&!engineChanged&&!timeEligible,inputChanged:false,routeChanged,engineChanged,timeEligible,record:row};},
    listStageAttempts({episode,stageId}={}){return listRows("stages",episode?`${episode}:${stageId||""}`:"");},
    readWorkUnit(key){return readRow("units",key);},
    listWorkUnits({episode,stageId,prefix}={}){return listRows("units",prefix||`${episode||""}${episode?":":""}${stageId||""}${stageId?":":""}`);},
    deleteWorkUnits(keys){writable();withDb(base,db=>transaction(db,()=>{const remove=db.prepare("DELETE FROM rows WHERE kind='units' AND key=?");for(const key of keys)remove.run(key);}));},
    writeWorkUnit(key,value){writable();if(typeof key!=="string"||!key||!value||typeof value!=="object")throw new TypeError("work-unit key and record are required");return withDb(base,db=>transaction(db,()=>{const prior=getRow(db,"units",key),unchanged=prior&&prior.inputIdentityHash===value.inputIdentityHash&&prior.inputHashesHash===value.inputHashesHash&&prior.dependencyIdentitiesHash===value.dependencyIdentitiesHash;if(unchanged&&prior.outputBytesHash!==value.outputBytesHash)throw Object.assign(new Error("STALE_CHECKPOINT: replacement bytes for unchanged work unit"),{code:"STALE_CHECKPOINT"});putRow(db,"units",key,value);return value;}));},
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
  const engineTreeHash=currentAdoptedEngineTreeHash(base);
  return digest({routeHashes,credentials,codexAccounts:codexAccountRouteState(base,homeDir),engineTreeHash});
}
