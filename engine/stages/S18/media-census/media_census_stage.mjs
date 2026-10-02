import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { allocationsFromMediaPlan } from "../../shared/media_plan_allocations.mjs";
import { MEDIA_CENSUS_SCHEMA_VERSION, validateMediaCensusInput } from "./media_census_contract.mjs";
import { classifyVisualFill, loadSourcingMixBands, loadVisualFillPolicy, validateSourcingMixBands, validateVisualFillPriority } from "../../../../build/tools/lib/visual_fill_priority.mjs";

function selectionsOf(manifest) { return manifest?.manifest?.selections ?? manifest?.selections ?? []; }
function generatedOf(generated) { return generated?.manifest?.generated ?? generated?.generated ?? []; }

/** Deterministically prove hash-bound primary coverage before storyboard work. */
export function runMediaCensus(input = {}) {
  const shape = validateMediaCensusInput(input);
  if (!shape.valid) return blocked("S18", input, "invalid_input", shape.errors);
  const { allocations, errors: planErrors } = allocationsFromMediaPlan(input.plan);
  if (planErrors.length > 0) return blocked("S18", input, "invalid_media_plan", planErrors);
  const selections = selectionsOf(input.manifest);
  const generated = generatedOf(input.generated);
  const selectedByAllocation = new Map();
  for (const selection of selections) {
    if (!selectedByAllocation.has(selection.allocationId)) selectedByAllocation.set(selection.allocationId, selection);
  }
  const generatedByAllocation = new Map();
  for (const item of generated) {
    if (item.allocationId && !generatedByAllocation.has(item.allocationId)) generatedByAllocation.set(item.allocationId, item);
  }
  const plannedByAllocation = new Map();
  for (const item of input.plan.plan?.items ?? input.plan.items ?? []) {
    if (!plannedByAllocation.has(item.allocationId)) plannedByAllocation.set(item.allocationId, item);
  }
  const selectedIds = new Set(selectedByAllocation.keys());
  const generatedIds = new Set(generatedByAllocation.keys());
  const missing = allocations.filter((allocation) => !selectedIds.has(allocation.id) && !generatedIds.has(allocation.id));
  if (missing.length > 0) return blocked("S18", input, "coverage_gap", missing.map((allocation) => `${allocation.id}: no final-attested media assignment`), { missingAllocationIds: missing.map((allocation) => allocation.id) });
  const intervals = allocations.map((allocation) => ({ allocationId: allocation.id, startMs: allocation.startMs, endMs: allocation.endMs, source: selectedIds.has(allocation.id) ? "history-manifest" : "generated-residual" })).sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.allocationId.localeCompare(b.allocationId));
  let cursor = 0;
  const gaps = [];
  for (const interval of intervals) {
    if (interval.startMs > cursor) gaps.push({ startMs: cursor, endMs: interval.startMs });
    if (interval.startMs < cursor) return blocked("S18", input, "overlapping_coverage", [`${interval.allocationId}: interval overlaps prior coverage`], { intervals });
    cursor = interval.endMs;
  }
  const serializedDurationSec = input.plan.plan?.durationSec ?? input.plan.durationSec;
  const durationMs = input.transcriptDurationMs ?? input.plan.durationMs ?? input.plan.plan?.durationMs ?? (Number.isFinite(serializedDurationSec) ? Math.round(serializedDurationSec * 1000) : undefined);
  if (Number.isFinite(durationMs) && cursor < durationMs) gaps.push({ startMs: cursor, endMs: durationMs });
  if (gaps.length > 0) return blocked("S18", input, "coverage_gap", gaps.map((gap) => `uncovered interval ${gap.startMs}-${gap.endMs}ms`), { gaps, intervals });
  const planBody = input.plan.plan ?? input.plan;
  const fillRows = allocations.map(allocation => {
    const selected = selectedByAllocation.get(allocation.id);
    const residual = generatedByAllocation.get(allocation.id);
    const planned = plannedByAllocation.get(allocation.id) || {};
    const source = selected || residual || {};
    const selectedMediaType = source.mediaType || source.mediaClass || source.assetClass || planned.mediaType || planned.assetClass;
    return {allocationId: allocation.id, beatId: planned.beatId || allocation.id, lane: planned.lane || "visual-primary",
      timelineStartSec: allocation.startMs / 1000, timelineEndSec: allocation.endMs / 1000, selectedMediaType: residual ? "generated" : selectedMediaType,
      outcome: residual ? "generated-selected" : source.outcome, fillRung: source.fillRung,
      tier: source.tier || planned.tier, sourceProvider: source.sourceProvider || source.sourceRecordIdentity?.providerId || source.provider,
      sourceMixClass: source.sourceMixClass, treatmentId: source.treatmentId || planned.treatmentId, heavy: source.heavy === true || planned.heavy === true,
      outcome: source.outcome, assignmentResolution: source.assignmentResolution,
      ...(source.evidenceCardSpec ? { evidenceCardSpec: structuredClone(source.evidenceCardSpec), evidenceCardSpecSha256: source.evidenceCardSpecSha256 } : {}),
      availableVisualFills: source.availableVisualFills || planned.availableVisualFills,
      ...(source.youtubeExcerptEvidence ? {
        youtubeExcerptEvidence: structuredClone(source.youtubeExcerptEvidence),
        youtubeExcerptEvidenceSha256: source.youtubeExcerptEvidenceSha256 || source.youtubeExcerptEvidence.evidenceSha256,
        creditText: source.creditText,
        creditOverlay: structuredClone(source.creditOverlay),
        muted: source.muted,
        sourceAudioRetained: source.sourceAudioRetained,
      } : {})};
  });
  const alternativesByAllocation = Object.fromEntries(fillRows.filter(row => Array.isArray(row.availableVisualFills))
    .map(row => [row.allocationId, row.availableVisualFills]));
  const mixConfig = input.sourcingMixBands || loadSourcingMixBands(input.projectRoot || process.cwd());
  const fillPriority = validateVisualFillPriority({allocations: fillRows, policy: input.visualFillPolicy || loadVisualFillPolicy(), profile: {channelId: planBody.channelId || input.projectIdentity?.channelId, formatId: planBody.formatId || planBody.format}, alternativesByAllocation, sourcingMixBands: mixConfig});
  if (fillPriority.violations.length > 0) return blocked("S18", input, "visual_fill_priority_violation", fillPriority.violations,
    {visualFillPriority: fillPriority});
  const sourceMix = validateSourcingMixBands(fillRows, mixConfig.bands, mixConfig);
  sourceMix.strategyId = mixConfig.strategyId;
  fillPriority.sourceMix = sourceMix;
  fillPriority.warnings.push(...sourceMix.warnings);
  const sourceMap = new Map();
  for (const row of fillRows) {
    const evidence = row.youtubeExcerptEvidence;
    if (!evidence) continue;
    if (row.youtubeExcerptEvidenceSha256 !== evidence.evidenceSha256 || row.creditText !== evidence.credit?.text || row.creditOverlay?.text !== evidence.credit?.text || row.muted !== true || row.sourceAudioRetained !== false) {
      return blocked("S18", input, "youtube_source_provenance_invalid", [`${row.allocationId}: W186 excerpt, credit, or muted-audio binding is stale`]);
    }
    sourceMap.set(evidence.evidenceSha256, {
      evidenceSha256: evidence.evidenceSha256,
      candidateId: evidence.candidateId,
      sourceVideoId: evidence.sourceVideoId,
      sourceTitle: evidence.ytDlpMetadata.title,
      sourceChannel: evidence.ytDlpMetadata.channel || evidence.ytDlpMetadata.uploader,
      sourceUrl: evidence.sourceUrl,
      sourceStartSec: evidence.trimmedSegment.startSec,
      sourceEndSec: evidence.trimmedSegment.endSec,
      contentSha256: evidence.trimmedSegment.mediaSha256,
      creditText: evidence.credit.text,
      creditOverlay: structuredClone(row.creditOverlay),
      muted: row.muted,
      sourceAudioRetained: row.sourceAudioRetained,
      allocationIds: [...new Set([...(sourceMap.get(evidence.evidenceSha256)?.allocationIds || []), row.allocationId])].sort(),
    });
  }
  const sources = [...sourceMap.values()].sort((a, b) => a.evidenceSha256.localeCompare(b.evidenceSha256));
  const census = { schemaVersion: MEDIA_CENSUS_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), manifestHash: input.manifest.manifestHash ?? null, generatedManifestHash: input.generated?.generatedManifestHash ?? null, intervals, gaps: [], completeCoverage: true, sources, visualFillPriority: fillPriority, sourceMix };
  return result("S18", input, { status: STAGE_STATUS.SUCCEEDED, census, censusHash: digest(census), completeCoverage: true, outputTargets: ["build/storyboard/media_census.json"], errors: [] });
}

export const executeMediaCensus = runMediaCensus;
