import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { REVIEW_ARTIFACTS_SCHEMA_VERSION, validateReviewArtifactsInput } from "./review_artifacts_contract.mjs";

/** Validate an adapter-supplied review artifact set; no thumbnails or strips are created here. */
export function runReviewArtifacts(input = {}) {
  const shape = validateReviewArtifactsInput(input);
  if (!shape.valid) return blocked("S14", input, "invalid_input", shape.errors);
  const assignments = input.shortlist.assignments ?? input.shortlist.shortlist?.assignments ?? [];
  const supplied = new Map(input.artifacts.map((artifact) => [artifact.assignmentIdentity, { assignmentIdentity: artifact.assignmentIdentity, artifactSha256: artifact.artifactSha256.toLowerCase(), kind: artifact.kind ?? "preview", readable: true }]));
  const missing = assignments.filter((assignment) => !supplied.has(assignment.assignmentIdentity));
  if (missing.length > 0) return blocked("S14", input, "review_artifact_missing", missing.map((assignment) => `${assignment.assignmentIdentity}: artifact missing`), { missingAssignments: missing.map((assignment) => assignment.assignmentIdentity) });
  const artifacts = assignments.map((assignment) => supplied.get(assignment.assignmentIdentity));
  const manifest = { schemaVersion: REVIEW_ARTIFACTS_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), shortlistHash: input.shortlist.shortlistHash ?? null, artifacts };
  return result("S14", input, { status: STAGE_STATUS.SUCCEEDED, manifest, artifactManifestHash: digest(manifest), outputTargets: ["assets/history/_review/strips"], errors: [] });
}

export const executeReviewArtifacts = runReviewArtifacts;

