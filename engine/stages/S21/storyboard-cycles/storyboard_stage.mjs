import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { STORYBOARD_SCHEMA_VERSION, validateStoryboardInput } from "./storyboard_contract.mjs";

/** Bounded storyboard convergence: lock on the first clean independent review, never inventing media decisions. */
export function runStoryboard(input = {}) {
  const shape = validateStoryboardInput(input);
  if (!shape.valid) return blocked("S21", input, "invalid_input", shape.errors);
  const revisions = input.revisions;
  const cleanIndex = revisions.findIndex((revision) => revision.review.clean === true && revision.review.findings.length === 0);
  if (cleanIndex < 0) {
    return blocked("S21", input, "review_findings_unresolved", ["no reviewed revision is clean; repair findings before lock"], { reviewedRevisions: revisions.length, findings: revisions.map((revision) => ({ revisionId: revision.revisionId, findings: revision.review.findings })) });
  }
  const selected = revisions[cleanIndex];
  const priorFindings = revisions.slice(0, cleanIndex).flatMap((revision) => revision.review.findings.map((finding) => ({ revisionId: revision.revisionId, finding })));
  const scenes = [...selected.scenes].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.sceneId.localeCompare(b.sceneId)).map((scene) => ({ sceneId: scene.sceneId, startMs: scene.startMs, endMs: scene.endMs, allocationIds: [...scene.allocationIds].sort(), transition: scene.transition ?? null, visualIntent: scene.visualIntent ?? null, text: scene.text ?? null, ...(scene.treatmentId !== undefined ? { treatmentId: scene.treatmentId } : {}), ...(scene.treatmentParams !== undefined ? { treatmentParams: structuredClone(scene.treatmentParams) } : {}), ...(scene.treatmentLadder !== undefined ? { treatmentLadder: structuredClone(scene.treatmentLadder) } : {}), ...(scene.motionTreatment !== undefined ? { motionTreatment: scene.motionTreatment } : {}), ...(scene.topicPoolMatch !== undefined ? { topicPoolMatch: structuredClone(scene.topicPoolMatch) } : {}), ...(scene.generatedResidual !== undefined ? { generatedResidual: structuredClone(scene.generatedResidual) } : {}), ...(scene.catalogItem !== undefined ? { catalogItem: structuredClone(scene.catalogItem) } : {}), ...(scene.catalogBindings !== undefined ? { catalogBindings: structuredClone(scene.catalogBindings) } : {}), treatments: structuredClone(scene.treatments ?? []) }));
  const storyboard = { schemaVersion: STORYBOARD_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), revisionId: selected.revisionId, producerId: input.producerId, reviewerId: selected.review.reviewerId, censusHash: input.census.censusHash, musicManifestHash: input.music.musicManifestHash ?? null, sfxManifestHash: input.sfx.sfxManifestHash ?? null, scenes };
  const lock = { locked: true, lockReason: "first-clean-independent-review", revisionId: selected.revisionId, reviewedRevisionCount: cleanIndex + 1, priorFindings, storyboardHash: digest(storyboard) };
  return result("S21", input, { status: STAGE_STATUS.SUCCEEDED, locked: true, storyboard, storyboardHash: lock.storyboardHash, lock, cycleLineage: revisions.map((revision, index) => ({ revisionId: revision.revisionId, reviewStatus: revision.review.clean && revision.review.findings.length === 0 ? "clean" : "findings", findings: revision.review.findings, selected: index === cleanIndex })), outputTargets: ["build/storyboard/final.json", "build/storyboard_cycle_lock.json"], errors: [] });
}

export const executeStoryboard = runStoryboard;
