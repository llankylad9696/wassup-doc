import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { REVIEW_ARTIFACTS_SCHEMA_VERSION, validateReviewArtifactsInput } from "./review_artifacts_contract.mjs";
import { FLOW_IDS, resolveMediaFlow } from "../../../../build/tools/lib/media_flow_identity.mjs";
import { buildPoolReviewArtifactPlan } from "../../../../build/tools/lib/pool_index.mjs";

/** Validate an adapter-supplied review artifact set; no thumbnails or strips are created here. */
export function runReviewArtifacts(input = {}) {
  const shape = validateReviewArtifactsInput(input);
  if (!shape.valid) return blocked("S14", input, "invalid_input", shape.errors);
  const poolShortlist = input.shortlist?.shortlist ?? input.shortlist;
  const poolFlowIds = [input.shortlist?.flowId, poolShortlist?.flowId, input.shortlist?.poolIndex?.flowId]
    .filter(value => value !== undefined);
  if (new Set(poolFlowIds).size > 1) return blocked("S14", input, "mixed_flow_artifacts", ["S13 shortlist and pool index use different media flows"]);
  if (poolFlowIds.includes(FLOW_IDS.POOL_FIRST)) {
    const selection = resolveMediaFlow({requestedFlowId: FLOW_IDS.POOL_FIRST});
    if (!selection.ok) return blocked("S14", input, selection.code, [selection.reason.message], {flowId: FLOW_IDS.POOL_FIRST, flowReason: selection.reason});
    try {
      const planned = buildPoolReviewArtifactPlan({shortlistResult: input.shortlist, artifacts: input.artifacts, priorManifest: input.priorManifest});
      if (planned.materializationRequests.length > 0) {
        return blocked("S14", input, "review_artifact_missing", planned.materializationRequests.map(row => `${row.poolItemId}: preview/contact-strip/waveform materialization required`), {
          manifest: planned.manifest,
          materializationRequests: planned.materializationRequests,
          reusablePoolItemIds: planned.reusablePoolItemIds,
        });
      }
      return result("S14", input, {
        status: STAGE_STATUS.SUCCEEDED,
        flowId: FLOW_IDS.POOL_FIRST,
        manifest: planned.manifest,
        artifactManifestHash: planned.manifest.artifactManifestHash,
        materializationRequests: [],
        reusablePoolItemIds: planned.reusablePoolItemIds,
        outputTargets: ["assets/history/_review/strips"],
        errors: [],
      });
    } catch (error) {
      return blocked("S14", input, "pool_review_artifact_invalid", [error?.message || String(error)], {flowId: FLOW_IDS.POOL_FIRST});
    }
  }
  const assignments = input.shortlist.assignments ?? input.shortlist.shortlist?.assignments ?? [];
  const supplied = new Map(input.artifacts.map((artifact) => [artifact.assignmentIdentity, { assignmentIdentity: artifact.assignmentIdentity, artifactSha256: artifact.artifactSha256.toLowerCase(), kind: artifact.kind ?? "preview", readable: true }]));
  const missing = assignments.filter((assignment) => !supplied.has(assignment.assignmentIdentity));
  if (missing.length > 0) return blocked("S14", input, "review_artifact_missing", missing.map((assignment) => `${assignment.assignmentIdentity}: artifact missing`), { missingAssignments: missing.map((assignment) => assignment.assignmentIdentity) });
  const artifacts = assignments.map((assignment) => supplied.get(assignment.assignmentIdentity));
  const manifest = { schemaVersion: REVIEW_ARTIFACTS_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), shortlistHash: input.shortlist.shortlistHash ?? null, artifacts };
  return result("S14", input, { status: STAGE_STATUS.SUCCEEDED, manifest, artifactManifestHash: digest(manifest), outputTargets: ["assets/history/_review/strips"], errors: [] });
}

export const executeReviewArtifacts = runReviewArtifacts;
