import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {redactSecretText} from "./secret_redaction.mjs";
import {renameWithRetry} from "./files.mjs";
import {validate as validateSchema} from "./schema_check.mjs";
import {computePStageInputIdentity,stageRouteHealthHash,openStageRetryStore,currentAdoptedEngineTreeHash} from "./stage_retry_store.mjs";

const STAGES=new Set(Array.from({length:14},(_,i)=>`P${String(i).padStart(2,"0")}`));
const schema=()=>JSON.parse(fs.readFileSync(new URL("../../schemas/PipelineStageResultV1.schema.json",import.meta.url),"utf8"));
const contained=(root,rel)=>{const base=path.resolve(root),target=path.resolve(base,rel);if(!target.startsWith(`${base}${path.sep}`))throw new Error("pre-run result path escapes project root");return target;};
function atomic(file,bytes){fs.mkdirSync(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,bytes,{flag:"wx"});const fd=fs.openSync(temp,"r+");try{try{fs.fsyncSync(fd);}catch(error){if(error.code!=="EPERM")throw error;}}finally{fs.closeSync(fd);}renameWithRetry(temp,file,{removeSourceOnFailure:true});}

export function preRunAttemptPath({root=process.cwd(),episode,stageId,stageRunId}={}){
  if(!/^EP\d{3,}$/.test(String(episode||""))||!STAGES.has(stageId)||typeof stageRunId!=="string"||!stageRunId)throw new TypeError("pre-run attempt identity is incomplete");
  return `build/runtime/pipeline/${episode}/runs/pre-run/stages/${stageId}/attempts/${stageRunId}/result.json`;
}

export function writePreRunStageResult({root=process.cwd(),stageId,argv=[],env=process.env,error,classified,job=null,inputIdentityHash=null,routeHealthHash=null}={}){
  const args={};for(let i=0;i<argv.length;i++)if(["--episode","--job"].includes(argv[i])&&argv[i+1])args[argv[i]]=argv[++i];
  const episode=String(args["--episode"]||"").toUpperCase(),jobPath=String(args["--job"]||"").replaceAll("\\","/");
  const jobId=job?.jobId||(()=>{try{return JSON.parse(fs.readFileSync(contained(root,`${jobPath}/job.json`),"utf8")).jobId||null;}catch{return null;}})();
  const jobManifest=job||(()=>{try{return JSON.parse(fs.readFileSync(contained(root,`${jobPath}/job.json`),"utf8"));}catch{return null;}})();
  if(!inputIdentityHash&&jobManifest&&/^EP\d{3,}$/.test(episode))inputIdentityHash=computePStageInputIdentity({root,episodeId:episode,stageId,job:jobManifest,jobDir:jobPath});
  if(!routeHealthHash)routeHealthHash=stageRouteHealthHash({}, {root,env});
  const stageRunId=String(env.STAGE_RUN_ID||"unknown");
  const failure=classified||{status:"BLOCKED",nextEligibleAt:null,error:{schemaVersion:"CommonErrorV1",code:error?.code||"MISSING_FIELD",action:error?.code==="STALE_CHECKPOINT"?"REOPEN_CHECKPOINT":"REPAIR_INPUT",message:String(error?.message||"P stage context resolution failed"),retryable:false}};
  const payload={schemaVersion:"PipelineStageResultV1",episodeId:/^EP\d{3,}$/.test(episode)?episode:null,jobId:jobId||null,runId:null,stageId,stageRunId,status:failure.status,receiptPath:null,receiptHash:null,error:{...failure.error,message:redactSecretText(String(failure.error?.message||"P stage context resolution failed"),{root,env}).slice(0,500)},nextEligibleAt:failure.nextEligibleAt||null,inputIdentityHash,routeHealthHash,invocation:{episodeArg:args["--episode"]||null,jobPath:jobPath||null}};
  const errors=validateSchema(payload,schema());if(errors.length)throw new Error(`pre-run stage result is invalid: ${errors.join("; ")}`);
  if(inputIdentityHash&&/^EP\d{3,}$/.test(episode)){const retryStore=openStageRetryStore({root}),identity={episodeId:episode,stageId,inputIdentityHash},prior=retryStore.readStageAttempt(identity);retryStore.recordStageClassification({identity,classification:payload.error.code,attempt:(prior?.attempt||0)+1,lastAttemptAt:new Date().toISOString(),nextEligibleAt:payload.nextEligibleAt,routeHealthHash,adoptedEngineTreeHash:currentAdoptedEngineTreeHash(root)});}
  const rel=preRunAttemptPath({root,episode,stageId,stageRunId});atomic(contained(root,rel),`${JSON.stringify(payload,null,2)}\n`);return {path:rel,payload};
}
