import fs from "node:fs";
import path from "node:path";
import {RecoveryState} from "./recovery_resolver.mjs";
import {loadExecutionMap} from "../execution_map.mjs";
import {validate as validateSchema} from "./schema_check.mjs";
import {validateArtifactManifest} from "./artifact_manifest.mjs";
import {validatePStage} from "./p_stage_gates.mjs";
import {assessP00Currency} from "./p00_context.mjs";
import {pStageDependencyErrors} from "./p_stage_runtime.mjs";
import {canonicalizeForHash,sha256Hex} from "./stage_input_fingerprint.mjs";
import crypto from "node:crypto";

const read=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const hash=file=>`sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`;
const schema=name=>JSON.parse(fs.readFileSync(new URL(`../../schemas/${name}.schema.json`,import.meta.url),"utf8"));

// Synchronous counterpart to validatePStageReceipt: the P gate handlers are provider-free and
// synchronous, so the supervisor can select a boundary without turning its sync API into a Promise.
function validatePStageReceipt({root,episode,jobId,runId,stage,receipt,previousReceipt,previousReceiptHash,requireReceiptHash=false,validateGate=validatePStage}) {
  const errors=validateSchema(receipt,schema("PipelineStageReceiptV1"));
  if(receipt?.episodeId!==episode||receipt?.jobId!==jobId||receipt?.runId!==runId||receipt?.stageId!==stage.id)errors.push("receipt identity mismatch");
  if(receipt?.gate?.id!==`${stage.id.toLowerCase()}-gate-v1`||receipt?.gate?.status!=="PASS"||!receipt?.gate?.validationHash)errors.push("stage gate binding is invalid");
  errors.push(...pStageDependencyErrors({receipt,previousReceipt,previousReceiptHash,requireReceiptHash}));
  const outputs=[];
  for(const output of receipt?.outputs||[])try{
    const target=path.resolve(root,output.path),manifestPath=path.resolve(root,output.manifestPath),base=path.resolve(root);
    if(!target.startsWith(`${base}${path.sep}`)||!manifestPath.startsWith(`${base}${path.sep}`))throw new Error("output path escapes project root");
    if(hash(target)!==output.sha256)throw new Error(`output hash mismatch:${output.role}`);
    if(hash(manifestPath)!==output.manifestHash)throw new Error(`manifest hash mismatch:${output.role}`);
    const manifest=read(manifestPath),checked=validateArtifactManifest(manifest);
    if(!checked.ok||manifest.contentHash!==output.sha256||manifest.runId!==runId||manifest.payloadSchema?.name!==output.payloadSchema)throw new Error(`manifest invalid:${output.role}`);
    outputs.push({...output,payload:read(target)});
  }catch(error){errors.push(error.message);}
  if(!errors.length){
    const gate=validateGate({root,episode,jobId,runId,stageId:stage.id,stageRunId:receipt.stageRunId,phase:"resume",outputs});
    if(!gate.ok)errors.push(...gate.errors.map(message=>`gate ${stage.id}: ${message}`));
    else {
      const bound=gateValidationHash(stage.id,receipt.outputs);
      if(receipt.gate.validationHash!==bound)errors.push("stage gate validation hash does not match current outputs");
    }
  }
  return errors;
}

function gateValidationHash(stageId,outputs){
  return sha256Hex(canonicalizeForHash({stageId,outputs,errors:[]}));
}

export function resolvePRecovery({root=process.cwd(),episode,job,map=null,now=Date.now()}={}, {assessCurrency=assessP00Currency,validateGate=validatePStage}={}){
  const activeMap=map||loadExecutionMap(root);if(activeMap.pipelineId!=="p00-p13-v1")throw new Error("P recovery requires the active P00-P13 map");
  const ep=String(episode||job?.episode||"").toUpperCase();if(!/^EP\d{3}$/.test(ep))throw new Error("P recovery requires a canonical episode identity");
  const base=path.join(root,"build/runtime/pipeline",ep),pointerFile=path.join(base,"current.json");let pointer=null;
  try{pointer=read(pointerFile);}catch{}
  const p00Currency=pointer?.runId?assessCurrency({root,episode:ep,runId:pointer.runId}):null;
  const closedFile=path.join(base,"receipts","P13.json");
  if(fs.existsSync(closedFile)){
    try{
      const receipt=read(closedFile),previousFile=path.join(base,"receipts","P12.json"),previousBytes=fs.readFileSync(previousFile),previousReceipt=JSON.parse(previousBytes.toString("utf8")),previousReceiptHash=sha256Hex(previousBytes);
      const previousErrors=validateSchema(previousReceipt,schema("PipelineStageReceiptV1"));
      const stage=activeMap.stages.find(row=>row.id==="P13");
      if(previousReceipt?.stageId!=="P12"||previousReceipt?.episodeId!==receipt.episodeId||previousReceipt?.jobId!==receipt.jobId||previousReceipt?.runId!==receipt.runId)previousErrors.push("closed stage dependency predecessor identity is missing or stale");
      const issues=[...(p00Currency&&!p00Currency.ok?[...p00Currency.errors]:[]),...previousErrors,...validatePStageReceipt({root,episode:ep,jobId:receipt.jobId,runId:receipt.runId,stage,receipt,previousReceipt,previousReceiptHash,requireReceiptHash:true,validateGate})];
      if(!pointer||pointer.episodeId!==ep||pointer.jobId!==receipt.jobId||pointer.runId!==receipt.runId||!stage)throw new Error("closed P13 pointer identity is stale");
      if(issues.length)throw new Error(issues.join("; "));
      const states=activeMap.stages.map(row=>({id:row.id,name:row.name,state:RecoveryState.COMPLETED_VALID,receiptPath:path.relative(root,path.join(base,"receipts",`${row.id}.json`)).replaceAll("\\","/"),errors:[]}));
      return {pipelineId:activeMap.pipelineId,episode:ep,runId:receipt.runId,states,firstRequired:null,lastValidCompleted:states.at(-1),blocker:null,checkedAt:new Date(now).toISOString(),closedRun:true};
    }catch(error){
      return {pipelineId:activeMap.pipelineId,episode:ep,runId:pointer?.runId||null,states:activeMap.stages.map((row,index)=>({id:row.id,name:row.name,state:index===13?RecoveryState.COMPLETED_STALE:RecoveryState.COMPLETED_VALID,receiptPath:null,errors:index===13?[String(error.message||error)]:[]})),firstRequired:{id:"P13",state:RecoveryState.COMPLETED_STALE,errors:[String(error.message||error)]},lastValidCompleted:null,blocker:String(error.message||error),checkedAt:new Date(now).toISOString(),closedRun:false};
    }
  }
  const states=[];let previousReceipt=null,previousReceiptHash=null;
  for(const stage of activeMap.stages){
    const predecessor=previousReceipt,predecessorHash=previousReceiptHash;
    previousReceipt=null;previousReceiptHash=null;
    const receiptFile=path.join(base,"receipts",`${stage.id}.json`);let state=RecoveryState.NOT_STARTED,receipt=null,errors=[];
    try{
      const receiptBytes=fs.readFileSync(receiptFile);receipt=JSON.parse(receiptBytes.toString("utf8"));
      if(!pointer||pointer.episodeId!==ep||pointer.jobId!==receipt.jobId||pointer.runId!==receipt.runId||pointer.runConfigPath!==path.relative(root,path.join(base,"runs",receipt.runId,"run_config.json")).replaceAll("\\","/"))throw new Error("pipeline pointer and receipt identity differ");
      if(stage.id==="P00"){
        const config=receipt.outputs?.find(row=>row.role==="run-config");
        if(!config||pointer.runConfigPath!==config.path||pointer.runConfigHash!==config.sha256)throw new Error("P00 pointer does not bind the committed RunConfigV1 output");
      }
      const issues=[...(p00Currency&&!p00Currency.ok?[...p00Currency.errors]:[]),...validatePStageReceipt({root,episode:ep,jobId:receipt.jobId,runId:receipt.runId,stage,receipt,previousReceipt:predecessor,previousReceiptHash:predecessorHash,validateGate})];
      if(issues.length)throw new Error(issues.join("; "));
      state=RecoveryState.COMPLETED_VALID;previousReceipt=receipt;previousReceiptHash=sha256Hex(receiptBytes);
    }catch(error){if(fs.existsSync(receiptFile)){state=RecoveryState.COMPLETED_STALE;errors=[String(error.message||error)];}}
    states.push({id:stage.id,name:stage.name,state,receiptPath:receipt?path.relative(root,receiptFile).replaceAll("\\","/"):null,errors});
  }
  let firstRequired=states.find(row=>row.state!==RecoveryState.COMPLETED_VALID)||null;
  return {pipelineId:activeMap.pipelineId,episode:ep,runId:pointer?.runId||null,states,firstRequired,lastValidCompleted:[...states].reverse().find(row=>row.state===RecoveryState.COMPLETED_VALID)||null,blocker:firstRequired?.errors?.[0]||null,checkedAt:new Date(now).toISOString()};
}

export function pStageInvocation({stage,episode,job}={}){
  if(!/^P(?:0[0-9]|1[0-3])$/.test(String(stage?.id||""))||stage.script!==stage.id.toLowerCase()||!/^EP\d{3}$/.test(String(episode||""))||typeof job!=="string"||!job.startsWith("production/jobs/")||job.split("/").some(part=>!part||part==="."||part===".."))throw new TypeError("P invocation requires a declared stage, episode, and supervisor job path");
  return {packageScript:stage.id.toLowerCase(),args:["--episode",episode,"--job",job],displayCommand:`npm.cmd run ${stage.id.toLowerCase()} -- --episode ${episode} --job ${job}`};
}
