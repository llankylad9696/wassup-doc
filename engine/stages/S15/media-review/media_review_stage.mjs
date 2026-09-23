import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { MEDIA_REVIEW_SCHEMA_VERSION, REVIEW_DECISION, validateMediaReviewInput } from "./media_review_contract.mjs";

/** Bind independent reviewer decisions; provisional decisions never become final selections. */
export function runMediaReview(input = {}) {
  const shape = validateMediaReviewInput(input);
  if (!shape.valid) return blocked("S15", input, "invalid_input", shape.errors);
  const shortlistAssignments = input.shortlist.assignments ?? input.shortlist.shortlist?.assignments ?? [];
  const decisions = new Map(input.decisions.map((decision) => [decision.assignmentIdentity, decision]));
  const missing = shortlistAssignments.filter((assignment) => !decisions.has(assignment.assignmentIdentity));
  const provisional = input.decisions.filter((decision) => decision.decision === REVIEW_DECISION.PROVISIONAL);
  const rejected = input.decisions.filter((decision) => decision.decision === REVIEW_DECISION.REJECTED);
  if (missing.length > 0 || provisional.length > 0 || rejected.length > 0) {
    const frontier = { missing: missing.map((item) => item.assignmentIdentity), provisional: provisional.map((item) => item.assignmentIdentity), rejected: rejected.map((item) => item.assignmentIdentity) };
    return blocked("S15", input, "final_assignment_unresolved", [
      ...frontier.missing.map((id) => `${id}: review missing`),
      ...frontier.provisional.map((id) => `${id}: provisional is not final`),
      ...frontier.rejected.map((id) => `${id}: rejected by reviewer`)
    ], { unresolvedFrontier: frontier });
  }
  const selections = shortlistAssignments.map((assignment) => ({ ...assignment, decision: REVIEW_DECISION.FINAL, reviewerId: input.reviewerId })).sort((a, b) => a.assignmentIdentity.localeCompare(b.assignmentIdentity));
  const attestation = { schemaVersion: MEDIA_REVIEW_SCHEMA_VERSION, stageId: "S15", runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), shortlistHash: input.shortlist.shortlistHash ?? null, artifactManifestHash: input.artifacts.artifactManifestHash ?? null, producerId: input.producerId, reviewerId: input.reviewerId, selections };
  return result("S15", input, { status: STAGE_STATUS.SUCCEEDED, selections, attestation, selectionHash: digest(attestation), outputTargets: ["assets/history/_review/selections.json", "assets/history/_review/review_attestation.json"], errors: [] });
}

export const executeMediaReview = runMediaReview;

