import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { allocationsFromMediaPlan } from "../../shared/media_plan_allocations.mjs";
import { MEDIA_CENSUS_SCHEMA_VERSION, validateMediaCensusInput } from "./media_census_contract.mjs";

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
  const selectedIds = new Set(selections.map((selection) => selection.allocationId));
  const generatedIds = new Set(generated.map((item) => item.allocationId).filter(Boolean));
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
  const census = { schemaVersion: MEDIA_CENSUS_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), manifestHash: input.manifest.manifestHash ?? null, generatedManifestHash: input.generated?.generatedManifestHash ?? null, intervals, gaps: [], completeCoverage: true };
  return result("S18", input, { status: STAGE_STATUS.SUCCEEDED, census, censusHash: digest(census), completeCoverage: true, outputTargets: ["build/storyboard/media_census.json"], errors: [] });
}

export const executeMediaCensus = runMediaCensus;
