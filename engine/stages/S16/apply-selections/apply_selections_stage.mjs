import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { APPLY_SELECTIONS_SCHEMA_VERSION, validateApplySelectionsInput } from "./apply_selections_contract.mjs";

/** Project only final-attested review decisions into a pure manifest value. */
export function runApplySelections(input = {}) {
  const shape = validateApplySelectionsInput(input);
  if (!shape.valid) return blocked("S16", input, "invalid_input", shape.errors);
  const selections = input.review.selections ?? [];
  if (selections.some((selection) => selection.decision !== "final")) return blocked("S16", input, "provisional_selection_refused", ["only final-attested selections may be applied"]);
  const selectionsOut = selections.map(selection => ({
    allocationId: selection.allocationId,
    candidateId: selection.candidateId,
    sha256: selection.sha256,
    assignmentIdentity: selection.assignmentIdentity,
    reviewDecision: "final",
    fillRung: selection.fillRung,
    mediaType: selection.mediaType || selection.mediaClass || selection.assetClass || null,
    ...(selection.treatmentId ? {treatmentId: selection.treatmentId} : {}),
    // Preserve hash-bound source identity and census classification from the final S15
    // attestation so S18 mix accounting and S23 credit binding use the selected source.
    ...Object.fromEntries(["tier", "sourceProvider", "sourceRecordIdentity", "sourceMixClass", "sourceTitle", "sourceUrl", "creditText", "creditOverlay", "muted", "sourceAudioRetained", "clipUseDecision"]
      .filter(field => selection[field] !== undefined).map(field => [field, structuredClone(selection[field])])),
  }));
  const manifest = { schemaVersion: APPLY_SELECTIONS_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), planHash: input.plan.planHash ?? null, selectionHash: input.review.selectionHash ?? null, selections: selectionsOut.sort((a, b) => a.assignmentIdentity.localeCompare(b.assignmentIdentity)) };
  return result("S16", input, { status: STAGE_STATUS.SUCCEEDED, manifest, manifestHash: digest(manifest), outputTargets: ["assets/history/history_manifest.json"], errors: [] });
}

export const executeApplySelections = runApplySelections;
