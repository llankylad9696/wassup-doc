import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { OWNED_LIBRARY_REVIEW_SCHEMA_VERSION, validateOwnedLibraryReviewInput } from "./library_review_contract.mjs";

/** Accept reviewer observations and bind them to the exact owned inventory. */
export function runOwnedLibraryReview(input = {}) {
  const shape = validateOwnedLibraryReviewInput(input);
  if (!shape.valid) return blocked("S11", input, "invalid_input", shape.errors);
  const inventoryHash = input.inventory.inventoryHash ?? input.inventoryHash;
  const reviews = input.reviews.map((review) => ({ candidateId: review.candidateId, decision: review.decision, reason: review.reason ?? null, mediaSha256: review.mediaSha256 ?? null })).sort((a, b) => a.candidateId.localeCompare(b.candidateId));
  const attestation = { schemaVersion: OWNED_LIBRARY_REVIEW_SCHEMA_VERSION, stageId: "S11", runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), inventoryHash, producerId: input.producerId, reviewerId: input.reviewerId, reviews };
  return result("S11", input, { status: STAGE_STATUS.SUCCEEDED, inventoryHash, attestation, attestationHash: digest(attestation), outputTargets: ["assets/history/_review/library_review_attestation.json"], errors: [] });
}

export const executeOwnedLibraryReview = runOwnedLibraryReview;

