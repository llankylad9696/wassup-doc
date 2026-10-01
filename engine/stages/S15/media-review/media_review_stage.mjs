import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { MEDIA_REVIEW_SCHEMA_VERSION, REVIEW_DECISION, validateMediaReviewInput } from "./media_review_contract.mjs";
import { FLOW_IDS, resolveMediaFlow } from "../../../../build/tools/lib/media_flow_identity.mjs";
import { verifyPlacementAdvisory } from "../../../../build/tools/verify_placement_advisory.mjs";
import { classifyVisualFill } from "../../../../build/tools/lib/visual_fill_priority.mjs";
import {validateRegisteredYoutubeExcerpt} from "../../../../build/tools/lib/registered_youtube_excerpt.mjs";

/** Bind independent reviewer decisions; provisional decisions never become final selections. */
export function runMediaReview(input = {}) {
  const shape = validateMediaReviewInput(input);
  if (!shape.valid) return blocked("S15", input, "invalid_input", shape.errors);
  const planBody = input.plan?.plan ?? input.plan;
  const flowIds = [planBody?.flowId, input.shortlist?.flowId, input.shortlist?.shortlist?.flowId, input.shortlist?.poolIndex?.flowId]
    .filter(value => value !== undefined);
  const distinctFlowIds = [...new Set(flowIds)];
  if (distinctFlowIds.length > 1) return blocked("S15", input, "mixed_flow_artifacts", ["S09 plan and S13 shortlist use different media flows"]);
  let poolPlacement = null;
  if (distinctFlowIds[0] === FLOW_IDS.POOL_FIRST) {
    const selection = resolveMediaFlow({requestedFlowId: FLOW_IDS.POOL_FIRST});
    if (!selection.ok) return blocked("S15", input, selection.code, [selection.reason.message], {flowId: FLOW_IDS.POOL_FIRST, flowReason: selection.reason});
    try {
      const poolIndex = input.shortlist?.poolIndex ?? input.poolIndex;
      const advisory = input.placementAdvisory ?? input.shortlist?.placementAdvisory;
      poolPlacement = verifyPlacementAdvisory(advisory, {plan: planBody, poolIndex, requirePlacementHash: true});
      const index = poolIndex?.poolIndex ?? poolIndex;
      const shortlistBody = input.shortlist?.shortlist;
      for (const [field, expected] of [
        ["flowIdentitySha256", index.flowIdentitySha256],
        ["sourcePlanSha256", index.sourcePlanSha256],
        ["coverageEntitiesSha256", index.coverageEntitiesSha256],
        ["poolHash", index.poolHash],
        ["rightsSnapshotSha256", index.rightsSnapshotSha256],
        ["placementHash", poolPlacement.placementHash],
      ]) {
        if (input.shortlist[field] !== expected || shortlistBody?.[field] !== expected) throw new Error("S13 shortlist " + field + " is stale or mismatched");
      }
    } catch (error) {
      return blocked("S15", input, "placement_advisory_invalid", [error?.message || String(error)], {flowId: FLOW_IDS.POOL_FIRST});
    }
  } else if (distinctFlowIds[0] !== undefined && distinctFlowIds[0] !== FLOW_IDS.LEGACY) {
    return blocked("S15", input, "unknown_flow_id", ["S15 artifacts use an unknown media flow"]);
  }
  const shortlistAssignments = input.shortlist.assignments ?? input.shortlist.shortlist?.assignments ?? [];
  const poolIndex = input.shortlist?.poolIndex ?? input.poolIndex;
  const poolItems = (poolIndex?.slices || []).flatMap(slice => slice.items || []);
  const artifactRows = input.artifacts?.manifest?.artifacts ?? input.artifacts?.artifacts ?? [];
  const youtubeAssignments = new Map();
  for (const assignment of shortlistAssignments) {
    const source = poolItems.find(item => item.candidateId === assignment.candidateId || item.poolItemId === assignment.poolItemId);
    if (source?.providerId !== "youtube" && source?.sourceRecordIdentity?.providerId !== "youtube") continue;
    const evidence = source.youtubeExcerptEvidence;
    const check = validateRegisteredYoutubeExcerpt(evidence, {candidateId: source.candidateId, contentSha256: source.contentSha256});
    if (!check.valid || source.youtubeExcerptEvidenceSha256 !== evidence?.evidenceSha256) {
      return blocked("S15", input, "youtube_excerpt_registration_invalid", check.errors.length ? check.errors : ["W186 excerpt evidence hash is stale"]);
    }
    const artifact = artifactRows.find(row => row.poolItemId === source.poolItemId);
    if (!artifact || artifact.youtubeExcerptEvidenceSha256 !== evidence.evidenceSha256 || artifact.reviewMediaSha256 !== evidence.trimmedSegment.mediaSha256 || artifact.inlineYoutubeExcerptAvailable !== true) {
      return blocked("S15", input, "youtube_excerpt_inline_review_missing", [`${source.candidateId}: S14 must bind these W186 excerpt bytes for inline review`]);
    }
    const decision = input.decisions.find(row => row.assignmentIdentity === assignment.assignmentIdentity);
    if (!decision || decision.reviewedContentSha256 !== evidence.trimmedSegment.mediaSha256 || decision.reviewMode !== "inline-bytes") {
      return blocked("S15", input, "youtube_excerpt_inline_review_unattested", [`${source.candidateId}: S15 decision must attest review of the trimmed excerpt inline bytes`]);
    }
    youtubeAssignments.set(assignment.assignmentIdentity, {source, evidence});
  }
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
  const selections = shortlistAssignments.map((assignment) => {
    const selected = {...assignment, decision: REVIEW_DECISION.FINAL, reviewerId: input.reviewerId};
    const registered = youtubeAssignments.get(assignment.assignmentIdentity);
    if (registered) {
      const evidence = registered.evidence;
      Object.assign(selected, {
        provider: "youtube",
        sourceProvider: "youtube",
        sourceRecordIdentity: structuredClone(registered.source.sourceRecordIdentity),
        sourceTitle: evidence.ytDlpMetadata.title,
        sourceUrl: evidence.sourceUrl,
        sourceVideoId: evidence.sourceVideoId,
        youtubeExcerptEvidence: structuredClone(evidence),
        youtubeExcerptEvidenceSha256: evidence.evidenceSha256,
        sourceStartSec: evidence.trimmedSegment.startSec,
        sourceEndSec: evidence.trimmedSegment.endSec,
        creditText: evidence.credit.text,
        creditOverlay: {text: evidence.credit.text, position: evidence.credit.position, opacity: evidence.credit.opacity, persistent: true},
        muted: evidence.mutedAudio,
        sourceAudioRetained: evidence.sourceAudioRetained,
      });
    }
    const selectedMediaType = selected.mediaType || selected.mediaClass || selected.assetClass;
    return {...selected, ...(selectedMediaType === "model3d" && !selected.treatmentId ? {treatmentId: "object-3d"} : {}), fillRung: classifyVisualFill({selectedMediaType, actualMedia: selected.actualMedia, treatmentId: selected.treatmentId, outcome: selected.outcome})};
  }).sort((a, b) => a.assignmentIdentity.localeCompare(b.assignmentIdentity));
  // Pool-first and legacy routes serialize the same rung vocabulary. The S18 census remains the
  // authoritative cap/order gate after S16 applies this exact final assignment.
  const attestation = { schemaVersion: MEDIA_REVIEW_SCHEMA_VERSION, stageId: "S15", runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), shortlistHash: input.shortlist.shortlistHash ?? null, artifactManifestHash: input.artifacts.artifactManifestHash ?? null, producerId: input.producerId, reviewerId: input.reviewerId, selections };
  const boundAttestation = poolPlacement ? {
    ...attestation,
    flowId: FLOW_IDS.POOL_FIRST,
    flowIdentitySha256: poolIndex.flowIdentitySha256,
    sourcePlanSha256: poolIndex.sourcePlanSha256,
    coverageEntitiesSha256: poolIndex.coverageEntitiesSha256,
    poolHash: poolIndex.poolHash,
    rightsSnapshotSha256: poolIndex.rightsSnapshotSha256,
    placementHash: poolPlacement.placementHash,
  } : attestation;
  return result("S15", input, { status: STAGE_STATUS.SUCCEEDED, selections, attestation: boundAttestation, selectionHash: digest(boundAttestation), ...(poolPlacement ? {placementHash: poolPlacement.placementHash} : {}), outputTargets: ["assets/history/_review/selections.json", "assets/history/_review/review_attestation.json"], errors: [] });
}

export const executeMediaReview = runMediaReview;
