import { baseInput, hashField, isObject, nonEmptyArray, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";
import { FLOW_IDS, hashCanonical, resolveMediaFlow } from "../../../../build/tools/lib/media_flow_identity.mjs";
import { candidateBatchPoolBinding } from "../../../../build/tools/lib/batch_hash.mjs";

export const CANDIDATES_SCHEMA_VERSION = 1;
export const CANDIDATE_STATUS = Object.freeze({ AVAILABLE: "available", REUSED: "reused", DEFERRED: "deferred", REJECTED: "rejected" });

export function validateCandidatesInput(input = {}) {
  const errors = [];
  baseInput(input, "S12", errors);
  if (!isObject(input.review) || input.review.stageId !== "S11" || !["succeeded", "deferred"].includes(input.review.status)) errors.push("review must be an S11 review result");
  if (!isObject(input.plan) || input.plan.stageId !== "S09" || input.plan.status !== "succeeded") errors.push("plan must be a succeeded S09 result");
  if (!isObject(input.preflight) || input.preflight.stageId !== "S08" || !["succeeded", "deferred"].includes(input.preflight.status)) errors.push("preflight must be a current S08 result");
  const plan = isObject(input.plan?.plan) ? input.plan.plan : input.plan;
  if (isObject(plan) && plan.flowId === FLOW_IDS.POOL_FIRST) {
    const selection = resolveMediaFlow({requestedFlowId: plan.flowId});
    if (!selection.ok) errors.push(`pool-first S12 is unavailable: ${selection.code}`);
    for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageEntitiesSha256"]) hashField(plan[field], `plan.${field}`, errors);
    if (!Array.isArray(plan.coverageEntities) || plan.coverageEntities.length === 0) errors.push("pool-first plan requires coverageEntities");
    else if (hashCanonical(plan.coverageEntities) !== plan.coverageEntitiesSha256) errors.push("pool-first plan coverageEntitiesSha256 is stale");
  }
  if (input.candidates !== undefined && !Array.isArray(input.candidates)) errors.push("candidates must be an array when supplied");
  for (const [index, candidate] of (input.candidates ?? []).entries()) {
    if (!isObject(candidate)) { errors.push(`candidates[${index}] must be an object`); continue; }
    if (typeof candidate.candidateId !== "string" || candidate.candidateId.trim() === "") errors.push(`candidates[${index}].candidateId is required`);
    hashField(candidate.sha256, `candidates[${index}].sha256`, errors);
    if (!isObject(candidate.rights)) errors.push(`candidates[${index}].rights is required`);
  }
  return { valid: errors.length === 0, errors };
}

export function validateCandidatesOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== CANDIDATES_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S12") errors.push("stageId must be S12");
  if (!["succeeded", "deferred", "blocked"].includes(output.status)) errors.push("status must be succeeded, deferred or blocked");
  if (output.status === "succeeded") hashField(output.batchHash, "batchHash", errors);
  const batch = isObject(output.batch) ? output.batch : output;
  if (batch.flowId === FLOW_IDS.POOL_FIRST) {
    try { candidateBatchPoolBinding(batch); }
    catch (error) { errors.push(`pool-first batch identity is incomplete: ${error.message}`); }
    if (batch.poolBatchComplete !== true) errors.push("pool-first candidate batch must be complete before S12 can succeed");
    if (!Array.isArray(batch.providerPassMatrix) || batch.providerPassMatrix.some(row => row?.status !== "complete")) errors.push("pool-first provider/pass matrix must be complete");
  }
  return { valid: errors.length === 0, errors };
}
