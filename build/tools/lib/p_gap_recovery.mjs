import crypto from "node:crypto";
import {computeWorkUnitKey} from "./work_unit_key.mjs";

const sha=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const protectedHash=opportunity=>sha(opportunity.inventoryQuery?.protectedContext||{});

/** P06 child recovery is checkpointed under P06 and is deliberately bounded to two semantic rounds. */
export async function recoverPInventory({context,gaps,round}={}){
  if(!context||!Array.isArray(gaps)||!Number.isInteger(round)||round<1||round>2)throw new TypeError("P06 recovery request is malformed or exceeds its bound");
  const stateByGap=new Map();
  for(const gap of gaps){const pc=protectedHash(gap),inputHashes={requirement:`sha256:${sha({requirement:gap,protectedContextHash:pc})}`},workUnitId=computeWorkUnitKey({runId:context.runId,stageId:"P06",unitType:"inventory-recovery-budget",unitId:`${gap.opportunityId}/${pc}`,producerVersion:"p06-recovery-v1",inputHashes});const prior=context.checkpointStore?.readCheckpoint(workUnitId)||null;const rounds=Number(prior?.semanticRounds)||0;if(rounds>=2||rounds+1!==round)throw Object.assign(new Error("P06 semantic recovery exceeded or skipped its per requirement/context bound"),{code:"COVERAGE_BLOCK"});if(context.checkpointStore&&!prior)context.checkpointStore.writeCheckpoint(workUnitId,{runId:context.runId,workUnitId,inputHashes,status:"running",attempt:1,retryClass:"none",semanticRounds:0});stateByGap.set(gap.opportunityId,{workUnitId,inputHashes,rounds,prior});}
  const resolver=context.services?.p06GapRecovery;
  if(typeof resolver!=="function")return {status:"DEFERRED",entries:gaps.map(gap=>({parentStageId:"P06",requirementId:gap.opportunityId,protectedContextHash:protectedHash(gap),round,variantKeys:[],inputManifestHashes:[],outputManifestHashes:[],actualDecisionReceipt:null,disposition:"DEFERRED",error:{schemaVersion:"CommonErrorV1",code:"AUTH_UNAVAILABLE",action:"DEFER",message:"P06 gap recovery route is unavailable",retryable:true}})),results:[]};
  const results=await resolver({context,gaps,round});
  if(!Array.isArray(results)||results.length!==gaps.length)throw new TypeError("P06 gap recovery adapter must return exactly one bounded result per gap");
  const entries=results.map((row,index)=>{const gap=gaps[index],state=stateByGap.get(gap?.opportunityId);if(!gap||!state||!["RESOLVED","DEFERRED","BLOCKED"].includes(row.disposition))throw new TypeError("P06 gap recovery returned an invalid disposition or ordering");if(context.checkpointStore&&row.disposition!=="DEFERRED")context.checkpointStore.writeCheckpoint(state.workUnitId,{...state.prior,runId:context.runId,workUnitId:state.workUnitId,inputHashes:state.inputHashes,status:"running",attempt:1,retryClass:"none",semanticRounds:state.rounds+1});return {parentStageId:"P06",requirementId:gap.opportunityId,protectedContextHash:protectedHash(gap),round,variantKeys:row.variantKeys||[],inputManifestHashes:row.inputManifestHashes||[],outputManifestHashes:row.outputManifestHashes||[],actualDecisionReceipt:row.actualDecisionReceipt||null,disposition:row.disposition,error:row.error||null};});
  return {status:entries.some(row=>row.disposition==="DEFERRED")?"DEFERRED":"COMPLETE",entries,results};
}
