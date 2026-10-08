import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {jobDirectoryForEpisode} from "./job_store.mjs";
import {appendPipelineMigrationEvent} from "./job_state.mjs";
import {renameWithRetry} from "./files.mjs";
import {validate as validateSchema} from "./schema_check.mjs";

const digest=b=>`sha256:${crypto.createHash("sha256").update(b).digest("hex")}`;
const fileHash=f=>digest(fs.readFileSync(f));
const atomic=(f,v)=>{fs.mkdirSync(path.dirname(f),{recursive:true});const tmp=`${f}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(tmp,`${JSON.stringify(v,null,2)}\n`,{flag:"wx"});renameWithRetry(tmp,f,{removeSourceOnFailure:true});};
const processAlive=pid=>{if(!Number.isInteger(Number(pid))||Number(pid)<=0)return false;try{process.kill(Number(pid),0);return true;}catch(error){return error.code==="EPERM";}};
function assertNoLiveLease(dir){
  for(const leasePath of [path.join(dir,"lease.json"),path.join(dir,".supervisor-lease","owner.json")]){
    if(!fs.existsSync(leasePath))continue;
    const lease=JSON.parse(fs.readFileSync(leasePath,"utf8"));
    const live=lease.released!==true&&(processAlive(lease.ownerPid||lease.pid)||lease.expiresAt&&Date.parse(lease.expiresAt)>Date.now());
    if(live)throw new Error("migration refuses a live owner lease");
  }
}
const walk=(root,dir,out=[],ignore=new Set(),base=dir)=>{for(const e of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const f=path.join(dir,e.name),local=path.relative(base,f).replaceAll("\\","/");if([...ignore].some(name=>local===name||local.startsWith(`${name}/`)))continue;if(e.isSymbolicLink())throw new Error("migration refuses symbolic links");if(e.isDirectory())walk(root,f,out,ignore,base);else if(e.isFile()){const rel=path.relative(root,f).replaceAll("\\","/");out.push({path:rel,sha256:fileHash(f),bytes:fs.statSync(f).size,kind:/\.(mp4|mp3|wav|jpg|jpeg|png|webp|mov)$/i.test(f)?"binary":"metadata"});}}return out;};
// The stage_runner wrapper rewrites the stage journal and its status view on every run (dry-run and apply each
// journal themselves), so their bytes are retained and restored but never part of the plan identity (2026-10-04).
const WRAPPER_JOURNAL_FILES=new Set(["build/stage_journal.json","build/STAGE_STATUS.md"]);
const identityRows=files=>files.map(row=>WRAPPER_JOURNAL_FILES.has(row?.path)?{path:row.path,kind:row.kind}:row);
function identityHash(value){const {createdAt,planHash,...stable}=value;if(Array.isArray(stable.files))stable.files=identityRows(stable.files);return digest(JSON.stringify(stable));}
const schema=name=>JSON.parse(fs.readFileSync(new URL(`../../schemas/${name}.schema.json`,import.meta.url),"utf8"));
const migrationBlocker=message=>Object.assign(new Error(message),{code:"STALE_CHECKPOINT",classification:"migration-blocked"});
const TARGET_PIPELINE_ID="p00-p13-v1";
const migrationReceiptFile=({dir,plan})=>path.join(dir,"migrations",`${plan.planHash.slice(7)}.json`);
function readAuthoritativeJob(dir){return JSON.parse(fs.readFileSync(path.join(dir,"job.json"),"utf8"));}
function assertReceiptMatchesPlan(record,plan){
  if(record?.schemaVersion!=="MigrationReceiptV1"||record.planHash!==plan.planHash||record.episodeId!==plan.episodeId||record.jobId!==plan.jobId||record.eventId!==`pipeline-migration-${plan.planHash.slice(7)}`)throw new Error("existing migration receipt does not match the requested transaction");
}
async function inspectExistingTransaction({root,dir,plan,job}={}){
  const recordFile=migrationReceiptFile({dir,plan});
  if(!fs.existsSync(recordFile)){
    if(job.pipelineId===TARGET_PIPELINE_ID)throw new Error("job already uses the P pipeline; refusing a replacement migration transaction");
    return null;
  }
  let record;
  try{record=JSON.parse(fs.readFileSync(recordFile,"utf8"));}catch(error){throw new Error(`matching migration receipt is malformed; refusing replacement: ${error.message}`);}
  assertReceiptMatchesPlan(record,plan);
  if(record.phase==="DONE"){
    const validation=await validateMigrationReceipt({root,receipt:record});
    if(!validation.ok)throw new Error(`matching DONE migration receipt is invalid: ${validation.errors.join("; ")}`);
    return {completed:record};
  }
  if(record.phase==="STATE_SWITCHED"){
    const validation=await validateMigrationReceipt({root,receipt:record});
    if(!validation.ok)throw new Error(`matching interrupted migration receipt is invalid: ${validation.errors.join("; ")}`);
    const jobFile=path.join(dir,"job.json"),current=readAuthoritativeJob(dir),event=(current.state?.pipelineMigrationEvents||[]).find(row=>row.eventId===record.eventId);
    const expectedReceiptPath=path.relative(root,recordFile).replaceAll("\\","/");
    if(current.pipelineId!==TARGET_PIPELINE_ID||current.migrationReceiptPath!==expectedReceiptPath||!event||event.planHash!==plan.planHash||event.status!=="STATE_SWITCHED"||event.retainedBoundaryPath!==record.retainedBoundaryPath||event.retainedBoundaryHash!==record.retainedBoundaryHash||fileHash(jobFile)!==record.newStateHash)throw new Error("matching interrupted migration transaction no longer matches authoritative job state");
    return {resume:true};
  }
  if(job.pipelineId===TARGET_PIPELINE_ID)throw new Error("job already uses the P pipeline; refusing a replacement migration transaction");
  return null;
}
function buildRetainedBoundary({root,plan}={}){
  const byPath=new Map(plan.files.map(row=>[row.path,row])),required=[
    ["S04","reservation",`production/reservations/${plan.episodeId}/reservation.json`,"retained-input"],
    ["S04","intake-record",`build/intake/${plan.episodeId}.json`,`retained-input`],
    ["S04","current-input-binding","build/intake/current_input_binding.json","retained-input"],
    ["S05","audio","assets/TH_Converted.mp3","audio-bytes"],
    ["S05","audio-metadata",`videos/${plan.episodeId}/build/transcript/audio.json`,"AudioMetadataV1"],
    ["S05","transcript",`videos/${plan.episodeId}/build/transcript/audio.json`,"RetainedTranscript"],
    ["S05","narration-profile","build/config/narration_profile.json","Ai33NarrationProfile"],
    ...["script.md","narration.txt","beats.json","sources.json","pronunciations.json","authoring_manifest.json","standards_preflight.json"].map(name=>["S06",`script-${name}`,`scripts/${plan.episodeId}/${name}`,"script-authoring"]),
  ];
  const artifacts=plan.files.filter(row=>row.kind==="metadata").map(row=>({legacyStageId:"MIGRATION",role:row.path,path:row.path,bytes:row.bytes,sha256:row.sha256,availability:"present",validator:"migration-inventory-v1"}));
  for(const [legacyStageId,role,relative,validator] of required){const planned=byPath.get(relative),file=path.resolve(root,relative);let present=false;if(fs.existsSync(file)){const stat=fs.lstatSync(file);if(stat.isSymbolicLink()||!stat.isFile())throw migrationBlocker(`RETAINED_BOUNDARY_MISMATCH: required retained input is not a regular file: ${relative}`);if(!planned||fileHash(file)!==planned.sha256)throw migrationBlocker(`RETAINED_BOUNDARY_MISMATCH: required retained input changed after planning: ${relative}`);present=true;}artifacts.push({legacyStageId,role,path:relative,bytes:present?planned.bytes:null,sha256:present?planned.sha256:null,availability:present?"present":"missing",validator});}
  const requiredRoles=required.map(([,role])=>role),availability=required.every(([,role])=>artifacts.some(row=>row.role===role&&row.availability==="present"))?"COMPLETE":"INCOMPLETE";
  return {schemaVersion:"RetainedBoundaryV1",episodeId:plan.episodeId,sourceJobId:plan.jobId,sourceEngineCommit:plan.sourceHeadHash,sourceMapHash:plan.sourceMapHash,capturedAt:plan.createdAt,artifacts,requiredRoles,availability};
}
export async function planLegacyMigration({root=process.cwd(),episode,jobDir}={}) {
  const e=String(episode||"").toUpperCase();if(!/^EP\d{3,}$/.test(e))throw new Error("episode is invalid");
  if(jobDir){const rel=String(jobDir).replaceAll("\\","/");if(path.isAbsolute(rel)||!rel.startsWith("production/jobs/")||rel.split("/").some(part=>!part||part==="."||part===".."))throw new Error("migration job path must be contained under production/jobs");}
  const jobFile=jobDir?path.resolve(root,jobDir,"job.json"):null;const dir=jobDir?path.dirname(jobFile):jobDirectoryForEpisode(root,e,JSON.parse(fs.readFileSync(path.join(root,"production","reservations",e,"reservation.json"),"utf8")).jobId,{requireMatch:true});
  if(!dir.startsWith(`${path.resolve(root)}${path.sep}`))throw new Error("migration job directory escapes project root");
  const job=JSON.parse(fs.readFileSync(path.join(dir,"job.json"),"utf8"));if(job.episode!==e||job.jobId==null)throw new Error("migration job identity mismatch");if(job.pipelineId===TARGET_PIPELINE_ID)throw new Error("job already uses the P pipeline; new legacy migration planning is refused");
  const reservation=JSON.parse(fs.readFileSync(path.join(root,"production","reservations",e,"reservation.json"),"utf8"));if(reservation.jobId!==job.jobId)throw new Error("reservation does not own migration job");
  if(["completed","closed"].includes(String(job.state?.status||"").toLowerCase()))throw new Error("completed legacy jobs cannot be reopened");
  assertNoLiveLease(dir);
  const journalFile=path.join(root,"build","stage_journal.json");if(fs.existsSync(journalFile)){const journal=JSON.parse(fs.readFileSync(journalFile,"utf8"));for(const [runId,active] of Object.entries(journal.active||{}))if(runId!==String(process.env.STAGE_RUN_ID||"")&&String(active?.episode||"").toUpperCase()===e&&processAlive(active?.pid))throw new Error("migration refuses an active producer stage");}
  const state=job.state||{},sourceStateHash=digest(JSON.stringify(state)),files=walk(root,dir,[],new Set(["migrations",`legacy/${sourceStateHash.slice(7)}`]));
  const extras=["PIPELINE_STATE.md","build/STAGE_STATUS.md","build/episode_cursor.json","build/stage_journal.json","production/EXECUTION_MAP.json",`production/reservations/${e}/reservation.json`,"build/intake/current_input_binding.json",`build/intake/${e}.json`,"build/config/narration_profile.json","assets/TH_Converted.mp3",...(["script.md","narration.txt","beats.json","sources.json","pronunciations.json","authoring_manifest.json","standards_preflight.json"].map(name=>`scripts/${e}/${name}`)),`videos/${e}/build`];
  for(const rel of extras){const target=path.resolve(root,rel);if(fs.existsSync(target)){const stat=fs.lstatSync(target);if(stat.isSymbolicLink())throw new Error("migration refuses symbolic links");const rows=stat.isDirectory()?walk(root,target):stat.isFile()?[{path:rel.replaceAll("\\","/"),sha256:fileHash(target),bytes:stat.size,kind:/\.(mp4|mp3|wav|jpg|jpeg|png|webp|mov)$/i.test(target)?"binary":"metadata"}]:[];for(const row of rows)if(!files.some(existing=>existing.path===row.path))files.push(row);}}
  files.sort((a,b)=>a.path.localeCompare(b.path));let head="unknown";try{head=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim();}catch{}
  const mapFile=path.join(root,"production","EXECUTION_MAP.json"),sourceMapHash=fileHash(mapFile),retainedInventoryHash=digest(JSON.stringify(identityRows(files.filter(x=>x.kind==="metadata"))));
  const body={schemaVersion:"MigrationPlanV1",episodeId:e,jobId:job.jobId,jobDir:path.relative(root,dir).replaceAll("\\","/"),sourceStateHash,sourceMapHash,sourceHeadHash:head,retainedInventoryHash,intendedPipelineId:"p00-p13-v1",files,createdAt:new Date().toISOString()};
  const planHash=identityHash(body),plan={...body,planHash};const errors=validateSchema(plan,schema("MigrationPlanV1"));if(errors.length)throw new Error(`migration plan schema invalid: ${errors.join("; ")}`);return plan;
}
async function applyLegacyMigrationLocked({root=process.cwd(),plan,expectedPlanHash,faultAfterPhase=null}={}) {
  if(!plan||plan.planHash!==expectedPlanHash||identityHash(plan)!==expectedPlanHash)throw new Error("stale migration plan hash");
  const dir=path.resolve(root,plan.jobDir),receiptDir=path.join(dir,"migrations"),recordFile=path.join(receiptDir,`${plan.planHash.slice(7)}.json`);fs.mkdirSync(receiptDir,{recursive:true});
  if(!fs.existsSync(recordFile)||!new Set(["STATE_SWITCHED","DONE"]).has(JSON.parse(fs.readFileSync(recordFile,"utf8")).phase)){const fresh=await planLegacyMigration({root,episode:plan.episodeId,jobDir:plan.jobDir});if(fresh.planHash!==expectedPlanHash)throw new Error("migration source changed after planning");}
  const eventId=`pipeline-migration-${plan.planHash.slice(7)}`,previousStateHash=fileHash(path.join(dir,"job.json"));let record=fs.existsSync(recordFile)?JSON.parse(fs.readFileSync(recordFile,"utf8")):{schemaVersion:"MigrationReceiptV1",planHash:plan.planHash,episodeId:plan.episodeId,jobId:plan.jobId,phase:"PREPARED",previousStateHash,newStateHash:previousStateHash,eventId,updatedAt:new Date().toISOString()};atomic(recordFile,record);if(faultAfterPhase==="PREPARED")throw new Error("injected migration interruption after PREPARED");
  const archive=path.join(dir,"legacy",plan.sourceStateHash.slice(7));
  if(record.phase==="PREPARED") {fs.mkdirSync(archive,{recursive:true});for(const row of plan.files){if(row.kind==="binary")continue;const source=path.resolve(root,row.path);const inJob=source.startsWith(`${dir}${path.sep}`);const rel=inJob?path.join("job",path.relative(dir,source)):path.join("project",row.path);const dest=path.join(archive,rel);fs.mkdirSync(path.dirname(dest),{recursive:true});if(!fs.existsSync(dest))fs.copyFileSync(source,dest);if(fileHash(dest)!==row.sha256)throw new Error(`legacy archive hash mismatch: ${row.path}`);}atomic(path.join(archive,"manifest.json"),{schemaVersion:1,sourceStateHash:plan.sourceStateHash,files:plan.files.map(row=>({...row,archived:row.kind==="metadata"}))});record={...record,phase:"ARCHIVED",updatedAt:new Date().toISOString()};atomic(recordFile,record);if(faultAfterPhase==="ARCHIVED")throw new Error("injected migration interruption after ARCHIVED");}
  const boundaryRel=`build/intake/retained_boundary_${plan.episodeId}.json`,boundaryFile=path.resolve(root,boundaryRel);
  const boundaryPayload=buildRetainedBoundary({root,plan}),boundaryErrors=validateSchema(boundaryPayload,schema("RetainedBoundaryV1"));if(boundaryErrors.length)throw new Error(`retained boundary schema invalid: ${boundaryErrors.join("; ")}`);
  if(record.phase==="ARCHIVED"){
    const boundaryBytes=`${JSON.stringify(boundaryPayload,null,2)}\n`,boundaryHash=digest(boundaryBytes);fs.mkdirSync(path.dirname(boundaryFile),{recursive:true});
    if(fs.existsSync(boundaryFile)){if(fileHash(boundaryFile)!==boundaryHash)throw migrationBlocker("RETAINED_BOUNDARY_MISMATCH: existing retained boundary differs from the planned inventory");}
    else {const tmp=`${boundaryFile}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(tmp,boundaryBytes,{flag:"wx"});const fd=fs.openSync(tmp,"r+");try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}renameWithRetry(tmp,boundaryFile,{removeSourceOnFailure:true});}
    if(fileHash(boundaryFile)!==boundaryHash)throw migrationBlocker("RETAINED_BOUNDARY_MISMATCH: retained boundary bytes failed post-write verification");
    record={...record,retainedBoundaryPath:boundaryRel,retainedBoundaryHash:boundaryHash,phase:"RETAINED_BOUND",updatedAt:new Date().toISOString()};atomic(recordFile,record);if(faultAfterPhase==="RETAINED_BOUND")throw new Error("injected migration interruption after RETAINED_BOUND");
  }
  if(record.phase==="RETAINED_BOUND") {
    if(record.retainedBoundaryPath!==boundaryRel||!record.retainedBoundaryHash||!fs.existsSync(boundaryFile)||fileHash(boundaryFile)!==record.retainedBoundaryHash)throw migrationBlocker("RETAINED_BOUNDARY_MISMATCH: retained boundary is missing or does not match migration evidence");
    const event={eventId,episodeId:plan.episodeId,pipelineId:"p00-p13-v1",planHash:plan.planHash,retainedBoundaryPath:boundaryRel,retainedBoundaryHash:record.retainedBoundaryHash,migrationReceiptPath:path.relative(root,recordFile).replaceAll("\\","/"),status:"STATE_SWITCHED",recordedAt:record.updatedAt};appendPipelineMigrationEvent({jobFile:path.join(dir,"job.json"),event});record={...record,phase:"STATE_SWITCHED",newStateHash:fileHash(path.join(dir,"job.json")),updatedAt:new Date().toISOString()};atomic(recordFile,record);if(faultAfterPhase==="STATE_SWITCHED")throw new Error("injected migration interruption after STATE_SWITCHED");
  }
  if(record.phase==="STATE_SWITCHED"){record={...record,phase:"DONE",newStateHash:fileHash(path.join(dir,"job.json")),updatedAt:new Date().toISOString()};atomic(recordFile,record);}
  if(["RETAINED_BOUND","STATE_SWITCHED","DONE"].includes(record.phase)&&(!record.retainedBoundaryPath||!/^sha256:[0-9a-f]{64}$/.test(record.retainedBoundaryHash||"")))throw migrationBlocker("RETAINED_BOUNDARY_MISMATCH: migration phase lacks verified retained-boundary evidence");
  const receiptErrors=validateSchema(record,schema("MigrationReceiptV1"));if(receiptErrors.length)throw new Error(`migration receipt schema invalid: ${receiptErrors.join("; ")}`);return record;
}
export async function applyLegacyMigration({root=process.cwd(),plan,expectedPlanHash,faultAfterPhase=null}={}) {
  if(!plan||plan.planHash!==expectedPlanHash||identityHash(plan)!==expectedPlanHash)throw new Error("stale migration plan hash");
  root=path.resolve(root);const dir=path.resolve(root,plan.jobDir);if(!dir.startsWith(`${root}${path.sep}`))throw new Error("migration job directory escapes project root");
  const job=readAuthoritativeJob(dir),existing=await inspectExistingTransaction({root,dir,plan,job});if(existing?.completed)return existing.completed;
  const lockDir=path.join(dir,"migrations"),lockFile=path.join(lockDir,`${plan.planHash.slice(7)}.lock`);let lockFd;
  fs.mkdirSync(lockDir,{recursive:true});
  try{lockFd=fs.openSync(lockFile,"wx");fs.writeFileSync(lockFd,JSON.stringify({pid:process.pid,planHash:plan.planHash,acquiredAt:new Date().toISOString()}));fs.fsyncSync(lockFd);}catch(error){if(error.code==="EEXIST")throw new Error("migration transaction is already owned");throw error;}
  try{
    assertNoLiveLease(dir);
    const currentJob=readAuthoritativeJob(dir),current=await inspectExistingTransaction({root,dir,plan,job:currentJob});
    if(current?.completed)return current.completed;
    if(currentJob.pipelineId===TARGET_PIPELINE_ID&&!current?.resume)throw new Error("job already uses the P pipeline; refusing a replacement migration transaction");
    return await applyLegacyMigrationLocked({root,plan,expectedPlanHash,faultAfterPhase});
  }
  finally{try{fs.closeSync(lockFd);}finally{fs.rmSync(lockFile,{force:true});}}
}
export async function validateMigrationReceipt({root=process.cwd(),receipt}={}) {const errors=validateSchema(receipt,schema("MigrationReceiptV1"));if(receipt?.eventId!==`pipeline-migration-${String(receipt?.planHash||"").slice(7)}`)errors.push("migration receipt event identity mismatch");if(["RETAINED_BOUND","STATE_SWITCHED","DONE"].includes(receipt?.phase)){try{const file=path.resolve(root,receipt.retainedBoundaryPath||"");if(!receipt.retainedBoundaryPath||!file.startsWith(`${path.resolve(root)}${path.sep}`)||!fs.existsSync(file)||fileHash(file)!==receipt.retainedBoundaryHash)errors.push("retained boundary is missing or mismatched");else{const boundary=JSON.parse(fs.readFileSync(file,"utf8")),checked=validateSchema(boundary,schema("RetainedBoundaryV1"));if(checked.length||boundary.episodeId!==receipt.episodeId||boundary.sourceJobId!==receipt.jobId)errors.push("retained boundary schema or owner is invalid");}}catch(error){errors.push(`retained boundary invalid: ${error.message}`);}}if(receipt?.phase==="DONE"){try{const dir=jobDirectoryForEpisode(root,receipt.episodeId,receipt.jobId,{requireMatch:true}),job=JSON.parse(fs.readFileSync(path.join(dir,"job.json"),"utf8"));if(job.pipelineId!=="p00-p13-v1"||job.migrationReceiptPath!==`production/jobs/${path.basename(dir)}/migrations/${String(receipt.planHash).slice(7)}.json`)errors.push("job pipeline migration identity mismatch");const event=(job.state?.pipelineMigrationEvents||[]).find(row=>row.eventId===receipt.eventId);if(!event||event.planHash!==receipt.planHash||event.status!=="STATE_SWITCHED"||event.retainedBoundaryHash!==receipt.retainedBoundaryHash)errors.push("job migration event is missing or stale");if(fileHash(path.join(dir,"job.json"))!==receipt.newStateHash)errors.push("migration receipt new state hash is stale");}catch(error){errors.push(`migration receipt owner invalid: ${error.message}`);}}return {ok:errors.length===0,errors};}
