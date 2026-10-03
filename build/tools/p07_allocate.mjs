import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {allocateBaseAndSignature,validateStoryboardAllocation} from "./p07_base_allocation.mjs";
import {resolveOverlays,validateOverlayResolution} from "./p07_overlay_resolution.mjs";
import {renderGraphHash} from "./lib/render_graph.mjs";
import {renameWithRetry} from "./lib/files.mjs";
import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {createPRouteClients} from "./lib/p_route_clients.mjs";
import {adaptS21AllocationReview} from "./lib/p_editorial_adapters.mjs";

const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
function atomicJson(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,file,{removeSourceOnFailure:true});}
function readCheckpoint(file,{kind,inputHash,episodeId,runId}={}){if(!fs.existsSync(file))return null;const value=JSON.parse(fs.readFileSync(file,"utf8"));if(value.schemaVersion!==1||value.kind!==kind||value.episodeId!==episodeId||value.runId!==runId||value.inputHash!==inputHash||value.payloadHash!==renderGraphHash(value.payload))throw Object.assign(new Error(`STALE_CHECKPOINT: ${kind} checkpoint identity or bytes changed`),{code:"STALE_CHECKPOINT"});return value.payload;}

function validIndependentReview(review,{episodeId,runId,scope,producerIdentity,inputHash}={}){
  if(!review||review.episodeId!==episodeId||review.runId!==runId||review.scope!==scope||review.verdict!=="PASS"||review.producerIdentity?.sessionId!==producerIdentity.sessionId||review.reviewerIdentity?.provider!=="agent-space"||review.reviewerIdentity?.model!=="gpt-6-luna"||review.reviewerIdentity?.sessionId===producerIdentity.sessionId||review.reviewerIdentity?.requestId===producerIdentity.requestId||review.inputHashes?.allocation!==`sha256:${inputHash}`)throw new TypeError("P07 independent review is stale, self-reviewed, or incomplete");
  return review;
}

/** Base and overlays have separate hash-bound checkpoints; an overlay defer reuses the base decision. */
export async function allocateWithSeparateCheckpoints({root,episodeId,runId,stageRunId,inventory,opportunities,wordAlignment,overlayOptions=[],baseClient,overlayClient,opusBudget,reviewAllocation,reviewOverlays}={}){
  if(!root||!/^EP\d{3}$/.test(episodeId||"")||!/^run-v1-[a-f0-9]{64}$/.test(runId||"")||!stageRunId)throw new TypeError("P07 requires current project, episode, run and stage identities");
  const allocationContext={inventory,opportunities:{episodeId,requirements:opportunities},wordAlignment,capabilitySnapshot:inventory?.capabilitySnapshot};
  const baseInputHash=renderGraphHash({inventory,opportunities,alignment:wordAlignment,capability:inventory?.capabilitySnapshot});
  const baseFile=path.join(root,"build/runtime/pipeline",episodeId,"runs",runId,"allocation/base.checkpoint.json");
  let allocationCheckpoint=readCheckpoint(baseFile,{kind:"P07_BASE",inputHash:baseInputHash,episodeId,runId});
  let allocation=allocationCheckpoint?.allocation;
  if(!allocation){
    allocation=await allocateBaseAndSignature({inventory,opportunities:allocationContext.opportunities,wordAlignment,opusClient:baseClient,opusBudget});
    const checked=validateStoryboardAllocation(allocation,allocationContext);if(!checked.ok)throw new TypeError(`P07 base allocation rejected: ${checked.errors.join("; ")}`);
    const review=validIndependentReview(await reviewAllocation({allocation,episodeId,runId,scope:"P07_BASE",inputHash:baseInputHash}),{episodeId,runId,scope:"P07_BASE",producerIdentity:{sessionId:allocation.opusDecisionReceipt.requestId},inputHash:baseInputHash});
    allocationCheckpoint={allocation,review};atomicJson(baseFile,{schemaVersion:1,kind:"P07_BASE",episodeId,runId,stageRunId,inputHash:baseInputHash,payload:allocationCheckpoint,payloadHash:renderGraphHash(allocationCheckpoint)});
  }
  const checkedBase=validateStoryboardAllocation(allocation,allocationContext);if(!checkedBase.ok)throw Object.assign(new Error(`P07 base checkpoint failed current validation: ${checkedBase.errors.join("; ")}`),{code:"STALE_CHECKPOINT"});
  validIndependentReview(allocationCheckpoint.review,{episodeId,runId,scope:"P07_BASE",producerIdentity:{sessionId:allocation.opusDecisionReceipt.requestId},inputHash:baseInputHash});
  const overlayInputHash=renderGraphHash({base:allocation,options:overlayOptions,alignment:wordAlignment});
  const overlayFile=path.join(root,"build/runtime/pipeline",episodeId,"runs",runId,"allocation/overlays.checkpoint.json");
  let overlayCheckpoint=readCheckpoint(overlayFile,{kind:"P07_OVERLAYS",inputHash:overlayInputHash,episodeId,runId});
  let overlays=overlayCheckpoint?.overlays;
  if(!overlays){
    overlays=await resolveOverlays({baseAllocation:allocation,options:overlayOptions,wordAlignment,opusClient:overlayClient});
    const checked=validateOverlayResolution(overlays,{baseAllocation:allocation,options:overlayOptions,wordAlignment});if(!checked.valid)throw new TypeError(`P07 overlay resolution rejected: ${checked.errors.join("; ")}`);
    const review=validIndependentReview(await reviewOverlays({allocation,overlays,episodeId,runId,scope:"P07_OVERLAY",inputHash:overlayInputHash}),{episodeId,runId,scope:"P07_OVERLAY",producerIdentity:{sessionId:overlays.opusDecisionReceipt.requestId},inputHash:overlayInputHash});
    overlayCheckpoint={overlays,review};atomicJson(overlayFile,{schemaVersion:1,kind:"P07_OVERLAYS",episodeId,runId,stageRunId,inputHash:overlayInputHash,payload:overlayCheckpoint,payloadHash:renderGraphHash(overlayCheckpoint)});
  }
  const checkedOverlay=validateOverlayResolution(overlays,{baseAllocation:allocation,options:overlayOptions,wordAlignment});if(!checkedOverlay.valid)throw Object.assign(new Error(`P07 overlay checkpoint failed current validation: ${checkedOverlay.errors.join("; ")}`),{code:"STALE_CHECKPOINT"});
  validIndependentReview(overlayCheckpoint.review,{episodeId,runId,scope:"P07_OVERLAY",producerIdentity:{sessionId:overlays.opusDecisionReceipt.requestId},inputHash:overlayInputHash});
  return {allocation,overlays,baseInputHash,overlayInputHash,baseCheckpointPath:path.relative(root,baseFile).replaceAll("\\","/"),overlayCheckpointPath:path.relative(root,overlayFile).replaceAll("\\","/")};
}

const digest=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
export async function produceP07(context){
  const inv=readPArtifact({context,stageId:"P06",role:"inventory-summary",schema:"InventorySummaryV1"});
  const options=readPArtifact({context,stageId:"P06",role:"motion-options",schema:"PipelineArtifactSetV1"}).items;
  const requirements=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  const alignment=readPArtifact({context,stageId:"P02",role:"narration-alignment",schema:"NarrationAlignmentV1"});
  const inventory={...inv,episodeId:context.episode,capabilitySnapshot:context.capabilitySnapshot};
  const route=context.services?.pRouteClients||createPRouteClients({context});
  const overlayOptions=[];
  const checkpointReview=async({scope,payload,inputHash})=>{
    const response=await route.lunaClient.call("p07-independent-review",{episodeId:context.episode,runId:context.runId,scope,payload,requirements,alignment,profile:context.profile,capabilitySnapshot:context.capabilitySnapshot,reviewInstructions:"Independently inspect only the supplied current P07 substep. Return strict JSON verdict PASS/FAIL and distinct Luna reviewer identity."});
    let decision=response;if(typeof response?.text==="string"){try{decision=JSON.parse(response.text);}catch{throw Object.assign(new Error("P07 independent substep review returned malformed JSON"),{code:"SCHEMA_MISMATCH"});}}
    const author=decision.authoredBy||decision.reviewerIdentity||{};
    return {episodeId:context.episode,runId:context.runId,scope,producerIdentity:{provider:"claude-local",model:"claude-opus-5-5",sessionId:payload.opusDecisionReceipt.requestId,requestId:payload.opusDecisionReceipt.requestId},reviewerIdentity:{provider:author.provider||decision.provider,model:author.model||decision.model,sessionId:author.sessionId||decision.sessionId,requestId:author.requestId||decision.requestId},route:{provider:author.provider||decision.provider,model:author.model||decision.model,reasoningEffort:"high"},inputHashes:{allocation:`sha256:${inputHash}`},observedMediaHashes:[],findings:decision.findings||[],verdict:decision.verdict,requestId:author.requestId||decision.requestId,responseId:decision.responseId||null,usage:decision.usage||{},reviewedAt:decision.reviewedAt||new Date().toISOString()};
  };
  const stepped=await allocateWithSeparateCheckpoints({root:context.root,episodeId:context.episode,runId:context.runId,stageRunId:context.stageRunId,inventory,opportunities:requirements,wordAlignment:alignment,overlayOptions,baseClient:route.opusClient,overlayClient:route.opusClient,opusBudget:route.opusBudget,reviewAllocation:args=>checkpointReview({scope:"P07_BASE",payload:args.allocation,inputHash:args.inputHash}),reviewOverlays:args=>checkpointReview({scope:"P07_OVERLAY",payload:args.overlays,inputHash:args.inputHash})});
  const allocation=stepped.allocation,overlays=stepped.overlays;
  const baseHash=renderGraphHash(allocation),overlayHash=renderGraphHash(overlays);
  const review=await adaptS21AllocationReview({context,allocation,overlays,lunaClient:route.lunaClient});
  const covered=row=>allocation.beats.some(beat=>beat.beatId===row.beatId&&beat.opportunityIds.includes(row.opportunityId)&&row.candidateTreatmentIds.includes(beat.treatmentId))||overlays.overlays.some(item=>item.optionId===row.opportunityId&&item.treatmentId&&row.candidateTreatmentIds.includes(item.treatmentId));
  const essentialMisses=requirements.filter(row=>row.requiredness==="essential"&&!covered(row));
  if(essentialMisses.length)throw Object.assign(new Error(`P07 essential opportunities are not covered by selected base or overlays: ${essentialMisses.map(row=>row.opportunityId).join(", ")}`),{code:"COVERAGE_BLOCK"});
  const optional=requirements.filter(row=>row.requiredness==="optional"&&!covered(row)).map(row=>({opportunityId:row.opportunityId,eligibility:"OPTIONAL_OMISSION",reason:"no selected qualified option"}));
  const tracking=overlays.overlays.filter(row=>row.trackingResult).map(row=>row.trackingResult);
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/allocation`;
  return {outputs:[{role:"allocation",relativePath:`${base}/base.json`,payload:allocation,schema:"StoryboardAllocationV1"},{role:"overlays",relativePath:`${base}/overlays.json`,payload:overlays,schema:"OverlayResolutionV1"},{role:"tracking",relativePath:`${base}/tracking.json`,payload:{schemaVersion:"TrackingResultSetV1",episodeId:context.episode,runId:context.runId,items:tracking},schema:"TrackingResultSetV1"},{role:"review",relativePath:`${base}/review.json`,payload:review,schema:"PIndependentReviewV1"},{role:"optional-gaps",relativePath:`${base}/optional_gaps.json`,payload:{schemaVersion:"PGapSetV1",episodeId:context.episode,runId:context.runId,items:optional},schema:"PGapSetV1"}],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P07",argv,produce:produceP07});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=await main();
