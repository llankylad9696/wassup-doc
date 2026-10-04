import crypto from "node:crypto";
import {computeWorkUnitKey} from "./work_unit_key.mjs";
import {redactPersistedSecrets} from "./secret_redaction.mjs";

const sha=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const protectedHash=opportunity=>sha(opportunity.inventoryQuery?.protectedContext||{});

/** P06 child recovery is checkpointed under P06 and is deliberately bounded to two semantic rounds. */
export async function recoverPInventory({context,gaps,round,frontierHash=null}={}){
  if(!context||!Array.isArray(gaps)||!Number.isInteger(round)||round<1||round>2)throw new TypeError("P06 recovery request is malformed or exceeds its bound");
  const stateByGap=new Map();
  for(const gap of gaps){const pc=protectedHash(gap),inputHashes={requirement:`sha256:${sha({requirement:gap,protectedContextHash:pc})}`},workUnitId=computeWorkUnitKey({runId:context.runId,stageId:"P06",unitType:"inventory-recovery-budget",unitId:`${gap.opportunityId}/${pc}`,producerVersion:"p06-recovery-v1",inputHashes});const prior=context.checkpointStore?.readCheckpoint(workUnitId)||null;const rounds=Number(prior?.semanticRounds)||0;if(prior&&prior.nextRound!==rounds+1)throw Object.assign(new Error("P06 checkpoint violates semanticRounds + 1 === nextRound"),{code:"STALE_CHECKPOINT"});if(rounds>=2||rounds+1!==round){if(prior?.semanticRounds===round&&prior?.nextRound===round+1&&prior.recoveryResult){stateByGap.set(gap.opportunityId,{workUnitId,inputHashes,rounds:round-1,prior,cached:prior.recoveryResult});continue;}throw Object.assign(new Error("P06 semantic recovery exceeded or skipped its per requirement/context bound"),{code:"COVERAGE_BLOCK"});}if(context.checkpointStore&&!prior)context.checkpointStore.writeCheckpoint(workUnitId,{runId:context.runId,workUnitId,inputHashes,status:"running",attempt:1,retryClass:"none",semanticRounds:0,nextRound:1});stateByGap.set(gap.opportunityId,{workUnitId,inputHashes,rounds,prior,cached:null});}
  const pending=gaps.filter(gap=>!stateByGap.get(gap.opportunityId)?.cached);
  const currentFrontierHash=frontierHash||sha({gaps:pending.map(gap=>({id:gap.opportunityId,protectedContextHash:protectedHash(gap)})),round});
  let resolver=context.services?.p06GapRecovery;
  if(typeof resolver!=="function"){
    const {createProductionMediaServices}=await import("./p_production_media_services.mjs");
    resolver=createProductionMediaServices({context}).p06GapRecovery;
  }
  const results= pending.length&&typeof resolver==="function"?await resolver({context,gaps:pending,round,frontierHash:currentFrontierHash,semanticRounds:round-1,protectedGapContexts:pending.map(gap=>({requirementId:gap.opportunityId,protectedContext:gap.inventoryQuery?.protectedContext||null,protectedContextHash:protectedHash(gap)}))}):pending.map(()=>({disposition:"DEFERRED",error:{code:"AUTH_UNAVAILABLE",action:"DEFER",message:"P06 gap recovery route is unavailable"}}));
  if(!Array.isArray(results)||results.length!==pending.length)throw new TypeError("P06 gap recovery adapter must return exactly one bounded result per gap");
  const resultById=new Map(pending.map((gap,index)=>[gap.opportunityId,results[index]]));
  const entries=gaps.map(gap=>{const state=stateByGap.get(gap?.opportunityId),row=state.cached||resultById.get(gap.opportunityId);if(!gap||!state||!["RESOLVED","DEFERRED","BLOCKED"].includes(row.disposition))throw new TypeError("P06 gap recovery returned an invalid disposition or ordering");if(context.checkpointStore&&row.disposition!=="DEFERRED")context.checkpointStore.writeCheckpoint(state.workUnitId,{...state.prior,runId:context.runId,workUnitId:state.workUnitId,inputHashes:state.inputHashes,status:"running",attempt:1,retryClass:"none",semanticRounds:state.rounds+1,nextRound:state.rounds+2,recoveryResult:redactPersistedSecrets(row,{root:context.root})});return {parentStageId:"P06",requirementId:gap.opportunityId,protectedContextHash:protectedHash(gap),round,variantKeys:row.variantKeys||[],inputManifestHashes:row.inputManifestHashes||[],outputManifestHashes:row.outputManifestHashes||[],actualDecisionReceipt:row.actualDecisionReceipt||null,disposition:row.disposition,error:redactPersistedSecrets(row.error||null,{root:context.root})};});
  const allResults=gaps.map(gap=>stateByGap.get(gap.opportunityId).cached||resultById.get(gap.opportunityId));
  const persistGapResult=(requirementId,value)=>{const state=stateByGap.get(requirementId);if(!state||!context.checkpointStore)return;const current=context.checkpointStore.readCheckpoint(state.workUnitId)||state.prior;context.checkpointStore.writeCheckpoint(state.workUnitId,{...current,runId:context.runId,workUnitId:state.workUnitId,inputHashes:state.inputHashes,status:"running",attempt:1,retryClass:"none",semanticRounds:round,nextRound:round+1,recoveryResult:redactPersistedSecrets({...(current?.recoveryResult||resultById.get(requirementId)),checkpointResult:value},{root:context.root})});};
  return {status:entries.some(row=>row.disposition==="DEFERRED")?"DEFERRED":"COMPLETE",entries,results:allResults,persistGapResult};
}
