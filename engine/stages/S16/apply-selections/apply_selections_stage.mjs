import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { APPLY_SELECTIONS_SCHEMA_VERSION, validateApplySelectionsInput } from "./apply_selections_contract.mjs";
import {validateRegisteredYoutubeExcerpt} from "../../../../build/tools/lib/registered_youtube_excerpt.mjs";
import { evidenceCardSpecHash, validateEvidenceCardSpec } from "../../../../build/tools/lib/evidence_card.mjs";

function planTerminalSelections(input, reviewedAllocationIds) {
  const plan = input.plan?.plan ?? input.plan;
  const rows = plan?.terminalSelections ?? input.plan?.terminalSelections ?? [];
  if (!Array.isArray(rows)) return { selections: [], errors: ["S09 terminalSelections must be an array"] };
  const knownAllocations = new Set((input.plan?.allocations ?? plan?.allocations ?? []).map(row => row?.id).filter(value => typeof value === "string"));
  const selections = [];
  const errors = [];
  const seen = new Set();
  for (const [index, row] of rows.entries()) {
    if (!row || typeof row !== "object" || Array.isArray(row)) { errors.push(`S09 terminalSelections[${index}] must be an object`); continue; }
    if (row.outcome !== "designed-selected" || !["designed-scene", "evidence-card"].includes(row.tier) || typeof row.allocationId !== "string" || !knownAllocations.has(row.allocationId) || typeof row.name !== "string" || !row.name.trim() || typeof row.treatmentId !== "string" || !row.treatmentId.trim()) {
      errors.push(`S09 terminalSelections[${index}] is not a complete, current designed terminal`);
      continue;
    }
    if (seen.has(row.allocationId)) { errors.push(`S09 has multiple terminal designs for allocation ${row.allocationId}`); continue; }
    seen.add(row.allocationId);
    if (reviewedAllocationIds.has(row.allocationId)) continue;
    if (row.tier === "evidence-card") {
      if (row.assignmentResolution !== "evidence-card" || !row.evidenceCardSpec || row.evidenceCardSpecSha256 !== row.evidenceCardSpec.specSha256 || evidenceCardSpecHash(row.evidenceCardSpec) !== row.evidenceCardSpecSha256) {
        errors.push(`S09 evidence-card terminal ${row.allocationId} is missing its matching spec hash`);
        continue;
      }
      const specErrors = validateEvidenceCardSpec(row.evidenceCardSpec, {episode: input.episodeIdentity, checkAssets: false});
      if (specErrors.length) { errors.push(...specErrors.map(error => `${row.allocationId}: ${error}`)); continue; }
    }
    const fillRung = row.tier === "evidence-card" ? "evidence-card" : "catalog-treatment";
    const binding = digest({ planHash: input.plan?.planHash ?? null, allocationId: row.allocationId, name: row.name, tier: row.tier, outcome: row.outcome, treatmentId: row.treatmentId, evidenceCardSpecSha256: row.evidenceCardSpecSha256 ?? null });
    selections.push({
      allocationId: row.allocationId,
      candidateId: null,
      sha256: null,
      assignmentIdentity: `plan-terminal:${binding}`,
      reviewDecision: "planned-terminal",
      fillRung,
      mediaType: row.tier === "evidence-card" ? "evidence-card" : "designed",
      tier: row.tier,
      outcome: row.outcome,
      treatmentId: row.treatmentId,
      sourceMixClass: "mapsDiagramsDocumentsAndMotionGraphics",
      ...(row.assignmentResolution ? { assignmentResolution: row.assignmentResolution } : {}),
      ...(row.evidenceCardSpec ? { evidenceCardSpec: structuredClone(row.evidenceCardSpec), evidenceCardSpecSha256: row.evidenceCardSpecSha256, manifest: row.manifest ?? null, manifestName: row.manifestName ?? null } : {}),
      terminalPlanName: row.name,
      terminalPlanHash: binding,
    });
  }
  return { selections, errors };
}

/** Project only final-attested review decisions into a pure manifest value. */
export function runApplySelections(input = {}) {
  const shape = validateApplySelectionsInput(input);
  if (!shape.valid) return blocked("S16", input, "invalid_input", shape.errors);
  const selections = input.review.selections ?? [];
  const reviewedAllocationIds = new Set(selections.map(row => row?.allocationId).filter(value => typeof value === "string"));
  const planned = planTerminalSelections(input, reviewedAllocationIds);
  if (planned.errors.length) return blocked("S16", input, "invalid_plan_terminal_selection", planned.errors);
  for (const [index, selection] of selections.entries()) {
    if (selection.sourceProvider !== "youtube" && !selection.youtubeExcerptEvidence) continue;
    const evidence = selection.youtubeExcerptEvidence;
    const check = validateRegisteredYoutubeExcerpt(evidence, {candidateId: evidence?.candidateId, contentSha256: selection.sha256 || evidence?.trimmedSegment?.mediaSha256});
    if (!check.valid || selection.sourceProvider !== "youtube" || selection.muted !== true || selection.sourceAudioRetained !== false || selection.creditText !== evidence?.credit?.text || selection.creditOverlay?.text !== evidence?.credit?.text) {
      return blocked("S16", input, "youtube_excerpt_provenance_invalid", check.errors.length ? check.errors : [`review.selections[${index}] lost W186 credit or muted-audio fields`]);
    }
  }
  if (selections.some((selection) => selection.decision !== "final")) return blocked("S16", input, "provisional_selection_refused", ["only final-attested selections may be applied"]);
  const selectionsOut = [...selections.map(selection => ({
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
    ...Object.fromEntries(["tier", "sourceProvider", "sourceRecordIdentity", "sourceMixClass", "sourceTitle", "sourceUrl", "sourceVideoId", "sourceStartSec", "sourceEndSec", "youtubeExcerptEvidence", "youtubeExcerptEvidenceSha256", "creditText", "creditOverlay", "muted", "sourceAudioRetained", "clipUseDecision"]
      .filter(field => selection[field] !== undefined).map(field => [field, structuredClone(selection[field])])),
  })), ...planned.selections];
  const manifest = { schemaVersion: APPLY_SELECTIONS_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), planHash: input.plan.planHash ?? null, selectionHash: input.review.selectionHash ?? null, selections: selectionsOut.sort((a, b) => a.assignmentIdentity.localeCompare(b.assignmentIdentity)) };
  return result("S16", input, { status: STAGE_STATUS.SUCCEEDED, manifest, manifestHash: digest(manifest), outputTargets: ["assets/history/history_manifest.json"], errors: [] });
}

export const executeApplySelections = runApplySelections;
