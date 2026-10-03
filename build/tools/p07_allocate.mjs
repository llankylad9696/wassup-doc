import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {allocateBaseAndSignature,validateStoryboardAllocation} from "./p07_base_allocation.mjs";
import {resolveOverlays,validateOverlayResolution} from "./p07_overlay_resolution.mjs";
import {renderGraphHash} from "./lib/render_graph.mjs";
import {renameWithRetry} from "./lib/files.mjs";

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
