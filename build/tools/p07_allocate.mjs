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
import {editorialProducerIdentity} from "./lib/p_editorial_options.mjs";
import {parsePModelJson} from "./lib/p_model_json.mjs";
import {validateLunaReceipt} from "./lib/p_luna_routes.mjs";

const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
function atomicJson(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,file,{removeSourceOnFailure:true});}
function readCheckpoint(file,{kind,inputHash,episodeId,runId}={}){if(!fs.existsSync(file))return null;const value=JSON.parse(fs.readFileSync(file,"utf8"));if(value.schemaVersion!==1||value.kind!==kind||value.episodeId!==episodeId||value.runId!==runId||value.inputHash!==inputHash||value.payloadHash!==renderGraphHash(value.payload))throw Object.assign(new Error(`STALE_CHECKPOINT: ${kind} checkpoint identity or bytes changed`),{code:"STALE_CHECKPOINT"});return value.payload;}

function validIndependentReview(review,{context,episodeId,runId,scope,producerIdentity,inputHash}={}){
  const routeCheck=validateLunaReceipt(review?.routeEvidence,{context,taskName:"p07-independent-review",policyHash:context?.policy?.productionLunaTransport?.policyHash});
  if(!routeCheck.ok||!review||review.episodeId!==episodeId||review.runId!==runId||review.scope!==scope||review.verdict!=="PASS"||review.producerIdentity?.sessionId!==producerIdentity.sessionId||review.reviewerIdentity?.sessionId===producerIdentity.sessionId||review.reviewerIdentity?.requestId===producerIdentity.requestId||review.inputHashes?.allocation!==`sha256:${inputHash}`)throw new TypeError("P07 independent review is stale, self-reviewed, or incomplete");
  return review;
}

/** Base and overlays have separate hash-bound checkpoints; an overlay defer reuses the base decision. */
export async function allocateWithSeparateCheckpoints({root,episodeId,runId,stageRunId,inventory,opportunities,wordAlignment,overlayOptions=[],baseClient,overlayClient,opusBudget,reviewAllocation,reviewOverlays,editorialPolicyHash=null,context}={}){
  if(!root||!/^EP\d{3}$/.test(episodeId||"")||!/^run-v1-[a-f0-9]{64}$/.test(runId||"")||!stageRunId)throw new TypeError("P07 requires current project, episode, run and stage identities");
  const allocationContext={inventory,opportunities:{episodeId,requirements:opportunities},wordAlignment,capabilitySnapshot:inventory?.capabilitySnapshot};
  const baseInputHash=renderGraphHash({inventory,opportunities,alignment:wordAlignment,capability:inventory?.capabilitySnapshot,...(editorialPolicyHash?{editorialPolicyHash}:{})});
  const baseFile=path.join(root,"build/runtime/pipeline",episodeId,"runs",runId,"allocation/base.checkpoint.json");
  let allocationCheckpoint=readCheckpoint(baseFile,{kind:"P07_BASE",inputHash:baseInputHash,episodeId,runId});
  let allocation=allocationCheckpoint?.allocation;
  if(!allocation){
    allocation=await allocateBaseAndSignature({inventory,opportunities:allocationContext.opportunities,wordAlignment,opusClient:baseClient,opusBudget});
    const checked=validateStoryboardAllocation(allocation,allocationContext);if(!checked.ok)throw new TypeError(`P07 base allocation rejected: ${checked.errors.join("; ")}`);
    const review=validIndependentReview(await reviewAllocation({allocation,episodeId,runId,scope:"P07_BASE",inputHash:baseInputHash}),{context,episodeId,runId,scope:"P07_BASE",producerIdentity:editorialProducerIdentity(allocation.opusDecisionReceipt),inputHash:baseInputHash});
    allocationCheckpoint={allocation,review};atomicJson(baseFile,{schemaVersion:1,kind:"P07_BASE",episodeId,runId,stageRunId,inputHash:baseInputHash,payload:allocationCheckpoint,payloadHash:renderGraphHash(allocationCheckpoint)});
  }
  const checkedBase=validateStoryboardAllocation(allocation,allocationContext);if(!checkedBase.ok)throw Object.assign(new Error(`P07 base checkpoint failed current validation: ${checkedBase.errors.join("; ")}`),{code:"STALE_CHECKPOINT"});
  validIndependentReview(allocationCheckpoint.review,{context,episodeId,runId,scope:"P07_BASE",producerIdentity:editorialProducerIdentity(allocation.opusDecisionReceipt),inputHash:baseInputHash});
  const overlayInputHash=renderGraphHash({base:allocation,options:overlayOptions,alignment:wordAlignment});
  const overlayFile=path.join(root,"build/runtime/pipeline",episodeId,"runs",runId,"allocation/overlays.checkpoint.json");
  let overlayCheckpoint=readCheckpoint(overlayFile,{kind:"P07_OVERLAYS",inputHash:overlayInputHash,episodeId,runId});
  let overlays=overlayCheckpoint?.overlays;
  if(!overlays){
    overlays=await resolveOverlays({baseAllocation:allocation,options:overlayOptions,wordAlignment,opusClient:overlayClient});
    const checked=validateOverlayResolution(overlays,{baseAllocation:allocation,options:overlayOptions,wordAlignment});if(!checked.valid)throw new TypeError(`P07 overlay resolution rejected: ${checked.errors.join("; ")}`);
    const review=validIndependentReview(await reviewOverlays({allocation,overlays,episodeId,runId,scope:"P07_OVERLAY",inputHash:overlayInputHash}),{context,episodeId,runId,scope:"P07_OVERLAY",producerIdentity:editorialProducerIdentity(overlays.opusDecisionReceipt),inputHash:overlayInputHash});
    overlayCheckpoint={overlays,review};atomicJson(overlayFile,{schemaVersion:1,kind:"P07_OVERLAYS",episodeId,runId,stageRunId,inputHash:overlayInputHash,payload:overlayCheckpoint,payloadHash:renderGraphHash(overlayCheckpoint)});
  }
  const checkedOverlay=validateOverlayResolution(overlays,{baseAllocation:allocation,options:overlayOptions,wordAlignment});if(!checkedOverlay.valid)throw Object.assign(new Error(`P07 overlay checkpoint failed current validation: ${checkedOverlay.errors.join("; ")}`),{code:"STALE_CHECKPOINT"});
  validIndependentReview(overlayCheckpoint.review,{context,episodeId,runId,scope:"P07_OVERLAY",producerIdentity:editorialProducerIdentity(overlays.opusDecisionReceipt),inputHash:overlayInputHash});
  return {allocation,overlays,baseInputHash,overlayInputHash,baseCheckpointPath:path.relative(root,baseFile).replaceAll("\\","/"),overlayCheckpointPath:path.relative(root,overlayFile).replaceAll("\\","/")};
}

const digest=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const requiresOverlay=op=>op?.overlay===true||["overlay","numeric","map","tracked","tracked-annotation"].some(value=>String(op?.kind||"").toLowerCase().includes(value))||(op?.dataRefs||[]).some(ref=>["coordinates","numeric","numeric-claim","numeric-series","entity"].includes(String(ref.kind||"").toLowerCase()))||(op?.candidateTreatmentIds||[]).some(id=>/(numeric|map|tracked)/i.test(id));
function buildOverlayOptions({options,requirements,allocation,alignment,inventory}={}){
  const words=new Map((alignment.words||[]).map(row=>[row.wordId,row]));
  const rows=[];
  for(const op of requirements){
    const treatmentIds=new Set(op.candidateTreatmentIds||[]);
    const dedicated=requiresOverlay(op);
    if(!op.beatId)continue;
    const optionRows=(options||[]).filter(row=>row.opportunityId===op.opportunityId||row.requirementId===op.opportunityId);
    for(const row of optionRows){
      const candidateId=row.candidateId||row.selectedCandidateId;
      const treatmentId=row.treatmentId;
      if(!candidateId||!treatmentId||!treatmentIds.has(treatmentId))continue;
      const opportunityOptions=inventory.usable.find(item=>item.opportunityId===op.opportunityId&&item.candidateId===candidateId)?.treatmentOptions||[];
      if(!opportunityOptions.includes(treatmentId))continue;
      const wordIds=op.sourceSpan?.wordIds||op.wordIds||[];if(!wordIds.length||wordIds.some(id=>!words.has(id)))continue;
      const interval=[...wordIds].map(id=>words.get(id)).sort((a,b)=>a.startMs-b.startMs);
      const tracked=row.requiresTracking===true||treatmentId==="tracked-annotation"||String(op.kind||"").includes("tracked");
      const option={optionId:`${op.opportunityId}:${candidateId}:${treatmentId}`,beatId:op.beatId,selectedCandidateId:candidateId,treatmentId,kind:row.kind||op.kind||"overlay",requiresTracking:tracked,startWordId:interval[0].wordId,endWordId:interval.at(-1).wordId,cooldownGroup:row.cooldownGroup||op.cooldownGroup||op.ruleId||op.opportunityId,...(row.entityId||op.entityId?{entityId:row.entityId||op.entityId}:{})};
      if(tracked){if(!row.media||!row.transform||!row.anchor)continue;option.media=row.media;option.transform=row.transform;option.anchor=row.anchor;if(row.trackingResult)option.trackingResult=row.trackingResult;}
      if(dedicated||op.kind==="overlay")rows.push(option);
    }
  }
  return rows.sort((a,b)=>a.optionId.localeCompare(b.optionId));
}
export async function produceP07(context){
  const inv=readPArtifact({context,stageId:"P06",role:"inventory-summary",schema:"InventorySummaryV1"});
  const options=readPArtifact({context,stageId:"P06",role:"motion-options",schema:"PipelineArtifactSetV1"}).items;
  const requirements=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  const alignment=readPArtifact({context,stageId:"P02",role:"narration-alignment",schema:"NarrationAlignmentV1"});
  const inventory={...inv,episodeId:context.episode,capabilitySnapshot:context.capabilitySnapshot};
  const route=context.services?.pRouteClients||createPRouteClients({context});
  const overlayOptions=buildOverlayOptions({options,requirements,alignment,inventory:inv});
  const checkpointReview=async({scope,payload,inputHash})=>{
    const response=await route.lunaClient.complete({task:"p07-independent-review",systemText:"Independently inspect only the supplied current hash-bound P07 substep. Return strict JSON verdict PASS or FAIL and findings. Do not include reviewer, model, session, request, response, or usage provenance.",userText:JSON.stringify({episodeId:context.episode,runId:context.runId,scope,payload,requirements,alignment,profile:context.profile,capabilitySnapshot:context.capabilitySnapshot}),jsonMode:true,requestedOutputTokens:route.getTaskSpec("p07-independent-review").maxTokens});
    if(response?.transportStatus&&response.transportStatus!=="complete"||response?.errorClass||response?.error)throw Object.assign(new Error(response.reason||"P07 independent substep review transport failed"),{code:response.code||response.errorClass||"AUTH_UNAVAILABLE",errorClass:response.errorClass});
    const decision=typeof response?.text==="string"?parsePModelJson(response,{root:context.root,taskName:"p07-independent-review"}).value:response,receipt=response.routeEvidence,check=validateLunaReceipt(receipt,{context,taskName:"p07-independent-review",policyHash:context.policy?.productionLunaTransport?.policyHash});if(!check.ok)throw Object.assign(new Error(check.reason),{code:"QA_BLOCK"});
    const producer=editorialProducerIdentity(payload.opusDecisionReceipt);return {episodeId:context.episode,runId:context.runId,scope,producerIdentity:producer,reviewerIdentity:{provider:receipt.provider,model:receipt.selectedModel,sessionId:receipt.sessionId,requestId:receipt.requestId,accountId:receipt.accountId,transport:receipt.transport},route:{provider:receipt.provider,model:receipt.selectedModel,reasoningEffort:receipt.reasoningEffort,accountId:receipt.accountId,transport:receipt.transport},routeEvidence:receipt,inputHashes:{allocation:`sha256:${inputHash}`},observedMediaHashes:[],findings:decision.findings||[],verdict:decision.verdict,requestId:receipt.requestId,responseId:receipt.responseId,usage:receipt.usage||{},reviewedAt:receipt.completedAt};
  };
  const stepped=await allocateWithSeparateCheckpoints({root:context.root,episodeId:context.episode,runId:context.runId,stageRunId:context.stageRunId,inventory,opportunities:requirements,wordAlignment:alignment,overlayOptions,baseClient:route.opusClient,overlayClient:route.opusClient,opusBudget:route.opusBudget,editorialPolicyHash:context.policy?.editorialModelOptions?.policyHash||null,context,reviewAllocation:args=>checkpointReview({scope:"P07_BASE",payload:args.allocation,inputHash:args.inputHash}),reviewOverlays:args=>checkpointReview({scope:"P07_OVERLAY",payload:args.overlays,inputHash:args.inputHash})});
  const allocation=stepped.allocation,overlays=stepped.overlays;
  const baseHash=renderGraphHash(allocation),overlayHash=renderGraphHash(overlays);
  const review=await adaptS21AllocationReview({context,allocation,overlays,lunaClient:route.lunaClient});
  const covered=row=>{const dedicated=requiresOverlay(row);const base=!dedicated&&allocation.beats.some(beat=>beat.beatId===row.beatId&&beat.opportunityIds.includes(row.opportunityId)&&row.candidateTreatmentIds.includes(beat.treatmentId));const overlay=overlays.overlays.some(item=>overlayOptions.some(option=>option.optionId===item.optionId&&option.beatId===row.beatId&&option.treatmentId===item.treatmentId&&row.candidateTreatmentIds.includes(item.treatmentId)));return base||overlay;};
  const essentialMisses=requirements.filter(row=>(row.requiredness==="essential"||String(row.requiredness||"").toUpperCase()==="MANDATORY"||row.evidenceRequired||row.namedEntityRequired||row.actionRequired)&&!covered(row));
  if(essentialMisses.length)throw Object.assign(new Error(`P07 essential opportunities are not covered by selected base or overlays: ${essentialMisses.map(row=>row.opportunityId).join(", ")}`),{code:"COVERAGE_BLOCK"});
  const optional=requirements.filter(row=>row.requiredness==="optional"&&!covered(row)).map(row=>({opportunityId:row.opportunityId,eligibility:"OPTIONAL_OMISSION",reason:"no selected qualified option"}));
  const tracking=overlays.overlays.filter(row=>row.trackingResult).map(row=>row.trackingResult);
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/allocation`;
  return {outputs:[{role:"allocation",relativePath:`${base}/base.json`,payload:allocation,schema:"StoryboardAllocationV1"},{role:"overlays",relativePath:`${base}/overlays.json`,payload:overlays,schema:"OverlayResolutionV1"},{role:"tracking",relativePath:`${base}/tracking.json`,payload:{schemaVersion:"TrackingResultSetV1",episodeId:context.episode,runId:context.runId,items:tracking},schema:"TrackingResultSetV1"},{role:"review",relativePath:`${base}/review.json`,payload:review,schema:"PIndependentReviewV1"},{role:"optional-gaps",relativePath:`${base}/optional_gaps.json`,payload:{schemaVersion:"PGapSetV1",episodeId:context.episode,runId:context.runId,items:optional},schema:"PGapSetV1"}],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P07",argv,produce:produceP07});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=await main();
