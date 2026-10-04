import crypto from "node:crypto";
import {validate as validateSchema} from "./schema_check.mjs";
import {editorialProducerIdentity} from "./p_editorial_options.mjs";
import {parsePModelJson} from "./p_model_json.mjs";
import {validateLunaReceipt} from "./p_luna_routes.mjs";

const digest=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const schema=JSON.parse(await (await import("node:fs/promises")).readFile(new URL("../../schemas/PIndependentReviewV1.schema.json",import.meta.url),"utf8"));

/** Independently review one complete, hash-bound P07 allocation and overlay decision. */
export async function adaptS21AllocationReview({context,allocation,overlays,lunaClient}={}){
  if(!context?.episode||!context?.runId||allocation?.episodeId!==context.episode||overlays?.episodeId!==context.episode||typeof lunaClient?.complete!=="function")throw Object.assign(new Error("P07 review requires current allocation, overlays, and the configured Luna reviewer"),{code:"MISSING_FIELD"});
  const allocationHash=digest(allocation),overlayHash=digest(overlays),producerRequestId=allocation.opusDecisionReceipt?.requestId;
  const allocationProducer=editorialProducerIdentity(allocation.opusDecisionReceipt),overlayProducer=editorialProducerIdentity(overlays.opusDecisionReceipt);if(!producerRequestId||!overlayProducer.sessionId)throw Object.assign(new Error("P07 editorial decisions lack current producer provenance"),{code:"QA_BLOCK"});
  const response=await lunaClient.complete({task:"p07-independent-review",systemText:"Independently review the complete P07 allocation and overlays against the hash-bound evidence provided. Return strict JSON with verdict PASS or FAIL and findings. Do not include or assert reviewer, model, session, request, response, or usage provenance.",userText:JSON.stringify({episodeId:context.episode,runId:context.runId,scope:"P07_COMPLETE",allocation,overlays,profile:context.profile,capabilitySnapshot:context.capabilitySnapshot}),jsonMode:true,requestedOutputTokens:lunaClient.getTaskSpec("p07-independent-review").maxTokens});
  if(response?.transportStatus&&response.transportStatus!=="complete"||response?.errorClass||response?.error)throw Object.assign(new Error(response.reason||"P07 independent review transport failed"),{code:response.code||response.errorClass||"AUTH_UNAVAILABLE",errorClass:response.errorClass});
  const decision=typeof response?.text==="string"?parsePModelJson(response,{root:context.root,taskName:"p07-independent-review"}).value:response;
  const routeEvidence=response.routeEvidence,provider=routeEvidence?.provider,model=routeEvidence?.selectedModel,receiptCheck=validateLunaReceipt(routeEvidence,{context,taskName:"p07-independent-review",policyHash:context.policy?.productionLunaTransport?.policyHash});
  const review={episodeId:context.episode,runId:context.runId,reviewId:`p07-${digest({allocationHash,overlayHash}).slice(0,24)}`,scope:"P07_COMPLETE",producerIdentity:allocationProducer,producerIdentities:[{role:"allocation",...allocationProducer},{role:"overlays",...overlayProducer}],reviewerIdentity:{provider,model,sessionId:routeEvidence?.sessionId,requestId:routeEvidence?.requestId,accountId:routeEvidence?.accountId??null,transport:routeEvidence?.transport},route:{provider,model,reasoningEffort:"high",accountId:routeEvidence?.accountId??null,transport:routeEvidence?.transport},routeEvidence,inputHashes:{allocation:`sha256:${allocationHash}`,overlays:`sha256:${overlayHash}`},observedMediaHashes:[],findings:decision.findings||[],verdict:decision.verdict,requestId:routeEvidence?.requestId,responseId:routeEvidence?.responseId,usage:routeEvidence?.usage||{},reviewedAt:routeEvidence?.completedAt||new Date().toISOString()};
  const errors=validateSchema(review,schema);
  if(errors.length||!receiptCheck.ok||provider!=="codex-subscription"||model!=="gpt-6-luna"||[allocationProducer,overlayProducer].some(p=>review.reviewerIdentity.sessionId===p.sessionId||review.reviewerIdentity.requestId===p.requestId))throw Object.assign(new Error(`P07 independent review is invalid: ${errors.join("; ")}; ${receiptCheck.reason||""}`),{code:"QA_BLOCK"});
  if(review.verdict!=="PASS")throw Object.assign(new Error("P07 independent reviewer rejected the allocation or overlays"),{code:"QA_BLOCK"});
  return review;
}
