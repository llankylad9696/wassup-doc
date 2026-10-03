import crypto from "node:crypto";
import {validate as validateSchema} from "./schema_check.mjs";

const digest=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const schema=JSON.parse(await (await import("node:fs/promises")).readFile(new URL("../../schemas/PIndependentReviewV1.schema.json",import.meta.url),"utf8"));

/** Independently review one complete, hash-bound P07 allocation and overlay decision. */
export async function adaptS21AllocationReview({context,allocation,overlays,lunaClient}={}){
  if(!context?.episode||!context?.runId||allocation?.episodeId!==context.episode||overlays?.episodeId!==context.episode||typeof lunaClient?.call!=="function")throw Object.assign(new Error("P07 review requires current allocation, overlays, and the configured Luna reviewer"),{code:"MISSING_FIELD"});
  const allocationHash=digest(allocation),overlayHash=digest(overlays),producerRequestId=allocation.opusDecisionReceipt?.requestId;
  if(!producerRequestId||overlays.opusDecisionReceipt?.provider!=="claude-local"||overlays.opusDecisionReceipt?.model!=="claude-opus-5-5")throw Object.assign(new Error("P07 editorial decisions lack current Opus provenance"),{code:"QA_BLOCK"});
  const response=await lunaClient.call("p07-independent-review",{episodeId:context.episode,runId:context.runId,scope:"P07_COMPLETE",allocation,overlays,profile:context.profile,capabilitySnapshot:context.capabilitySnapshot,reviewInstructions:"Independently review the complete allocation and overlays against the supplied evidence, timing, capabilities, rights, tracking, density and cooldown. Return strict JSON with verdict PASS or FAIL, findings, and reviewer identity."});
  let decision=response;if(typeof response?.text==="string"){try{decision=JSON.parse(response.text);}catch{throw Object.assign(new Error("P07 independent reviewer returned malformed JSON"),{code:"SCHEMA_MISMATCH"});}}
  const author=decision.authoredBy||decision.reviewerIdentity||{},provider=author.provider||decision.provider,model=author.model||decision.model;
  const review={episodeId:context.episode,runId:context.runId,reviewId:`p07-${digest({allocationHash,overlayHash}).slice(0,24)}`,scope:"P07_COMPLETE",producerIdentity:{provider:"claude-local",model:"claude-opus-5-5",sessionId:producerRequestId,requestId:producerRequestId},reviewerIdentity:{provider,model,sessionId:author.sessionId||decision.sessionId,requestId:author.requestId||decision.requestId},route:{provider,model,reasoningEffort:"high"},inputHashes:{allocation:`sha256:${allocationHash}`,overlays:`sha256:${overlayHash}`},observedMediaHashes:[],findings:decision.findings||[],verdict:decision.verdict,requestId:author.requestId||decision.requestId,responseId:decision.responseId||null,usage:decision.usage||{},reviewedAt:decision.reviewedAt||new Date().toISOString()};
  const errors=validateSchema(review,schema);
  if(errors.length||provider!=="agent-space"||model!=="gpt-6-luna"||review.reviewerIdentity.sessionId===producerRequestId||review.reviewerIdentity.requestId===producerRequestId)throw Object.assign(new Error(`P07 independent review is invalid: ${errors.join("; ")}`),{code:"QA_BLOCK"});
  if(review.verdict!=="PASS")throw Object.assign(new Error("P07 independent reviewer rejected the allocation or overlays"),{code:"QA_BLOCK"});
  return review;
}
