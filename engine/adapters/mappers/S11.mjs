import { EvidenceError } from "../evidence_context.mjs";

const INVENTORY = "assets/history/_review/library_inventory.json";
const REVIEW = "assets/history/_review/library_review.json";
const ATTESTATION = "assets/history/_review/library_review_attestation.json";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S11`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

function hash(value, field) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) throw new EvidenceError("evidence_malformed", [`${field} must be a SHA-256 hash`]);
  return value;
}

export function mapInput(ctx) {
  const inventoryEvidence = ctx.readJson(INVENTORY);
  ctx.requireEpisode(inventoryEvidence.episode, INVENTORY);
  const review = ctx.readJson(REVIEW);
  const attestation = ctx.readJson(ATTESTATION);
  ctx.requireEpisode(attestation.episode, ATTESTATION);
  const policy = attestation.policy ?? attestation.reviewPolicy;
  if (!policy || typeof policy !== "object" || Array.isArray(policy)) throw new EvidenceError("contract_producer_mismatch", [`${ATTESTATION} policy is required; the review policy cannot be reconstructed from legacy attestation fields`]);
  if (!review || typeof review !== "object" || !review.items || typeof review.items !== "object" || Array.isArray(review.items)) {
    throw new EvidenceError("evidence_malformed", [`${REVIEW} items must be an object`]);
  }
  if (review.batchHash !== inventoryEvidence.batchHash) throw new EvidenceError("evidence_inconsistent", [`${REVIEW} batchHash does not match ${INVENTORY}`]);
  if (attestation.inventoryBatchHash !== inventoryEvidence.batchHash) throw new EvidenceError("evidence_inconsistent", [`${ATTESTATION} inventoryBatchHash does not match ${INVENTORY}`]);
  const producerId = inventoryEvidence.producerRunId;
  const reviewerId = attestation.reviewerRunId;
  if (typeof producerId !== "string" || !producerId.trim() || typeof reviewerId !== "string" || !reviewerId.trim()) {
    throw new EvidenceError("contract_producer_mismatch", [`${INVENTORY} producerRunId and ${ATTESTATION} reviewerRunId are required for independent review identity`]);
  }
  if (producerId === reviewerId) throw new EvidenceError("evidence_inconsistent", [`${INVENTORY} producerRunId and ${ATTESTATION} reviewerRunId must differ`]);

  const reviews = Object.entries(review.items).map(([candidateId, item]) => {
    if (!item || typeof item !== "object") throw new EvidenceError("evidence_malformed", [`${REVIEW} items.${candidateId} must be an object`]);
    const decision = item.outcome === "owned-selected" ? "approved" : item.outcome === "documented-miss" ? "rejected" : item.outcome === "deferred" ? "deferred" : null;
    if (!decision) throw new EvidenceError("contract_producer_mismatch", [`${REVIEW} items.${candidateId} outcome ${item.outcome ?? "missing"} has no S11 decision mapping`]);
    const reviewed = Array.isArray(item.reviewedCandidates) ? item.reviewedCandidates : [];
    const mediaSha256 = reviewed[0]?.mediaSha256;
    return {
      candidateId,
      decision,
      reason: item.reason ?? null,
      ...(mediaSha256 === undefined ? {} : { mediaSha256: hash(mediaSha256, `${REVIEW} items.${candidateId}.reviewedCandidates[0].mediaSha256`) })
    };
  });

  return { inventory: prior(ctx, "S10"), policy, producerId, reviewerId, reviews };
}
