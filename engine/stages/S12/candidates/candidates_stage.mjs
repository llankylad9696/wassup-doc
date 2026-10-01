import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { CANDIDATES_SCHEMA_VERSION, CANDIDATE_STATUS, validateCandidatesInput } from "./candidates_contract.mjs";

/**
 * Candidate sourcing is intentionally an adapter stub. Only supplied/reused
 * candidates are normalized; this function never acquires media or contacts a provider.
 */
export function runCandidates(input = {}) {
  const shape = validateCandidatesInput(input);
  if (!shape.valid) return blocked("S12", input, "invalid_input", shape.errors);
  if (input.preflight.status === STAGE_STATUS.DEFERRED) {
    const condition = input.preflight.deferredProviders?.length ? `provider eligibility: ${input.preflight.deferredProviders.join(",")}` : "provider preflight deferred";
    return result("S12", input, { status: STAGE_STATUS.DEFERRED, reason: "provider_deferred", progress: { attempted: 0, reused: 0, acquired: 0, pending: true }, deferred: { type: "provider", condition, noEgress: true }, outputTargets: ["candidate_progress.json"], errors: [] });
  }
  const candidates = (input.candidates ?? []).map((candidate) => ({ candidateId: candidate.candidateId, sha256: candidate.sha256.toLowerCase(), allocationIds: Array.isArray(candidate.allocationIds) ? [...candidate.allocationIds].sort() : [], mediaType: candidate.mediaType ?? null, durationMs: candidate.durationMs ?? null, rights: candidate.rights, provenance: candidate.provenance ?? null, status: candidate.status === CANDIDATE_STATUS.REUSED ? CANDIDATE_STATUS.REUSED : CANDIDATE_STATUS.AVAILABLE })).sort((a, b) => a.candidateId.localeCompare(b.candidateId));
  if (input.poolBatch) {
    const poolBatch = input.poolBatch;
    return result("S12", input, {
      status: STAGE_STATUS.SUCCEEDED,
      flowId: poolBatch.flowId,
      flowIdentitySha256: poolBatch.flowIdentitySha256,
      batch: poolBatch,
      batchHash: poolBatch.batchHash,
      candidates,
      complete: true,
      acquisition: "pool-first-sealed-batch",
      progress: {attempted: candidates.length, reused: candidates.length, acquired: 0, pending: false},
      outputTargets: ["assets/history/_review/candidates.json", "candidate_progress.json"],
      errors: [],
    });
  }
  const batch = { schemaVersion: CANDIDATES_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), planHash: input.plan.planHash ?? input.planHash ?? null, reviewHash: input.review.attestationHash ?? input.reviewHash ?? null, candidates, complete: true, acquisition: "adapter-supplied-only" };
  return result("S12", input, { status: STAGE_STATUS.SUCCEEDED, batch, batchHash: digest(batch), progress: { attempted: candidates.length, reused: candidates.filter((item) => item.status === CANDIDATE_STATUS.REUSED).length, acquired: 0, pending: false }, outputTargets: ["assets/history/_review/candidates.json", "candidate_progress.json"], errors: [] });
}

export const executeCandidates = runCandidates;
