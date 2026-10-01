import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { allocationsFromMediaPlan } from "../../shared/media_plan_allocations.mjs";
import { SHORTLIST_SCHEMA_VERSION, validateShortlistInput } from "./shortlist_contract.mjs";
import { FLOW_IDS, resolveMediaFlow } from "../../../../build/tools/lib/media_flow_identity.mjs";
import { verifyPlacementAdvisory } from "../../../../build/tools/verify_placement_advisory.mjs";
import { buildPoolIndex, buildPoolOverflowArtifact, buildPoolShortlist } from "../../../../build/tools/lib/pool_index.mjs";
import { mediaTypeFallbackLadder } from "../../../../build/tools/lib/sourcing_policy.mjs";

function candidatesOf(batch) { return batch?.batch?.candidates ?? batch?.candidates ?? []; }

/** Deterministically solve the supplied candidate/allocation relation; no model or provider calls. */
export function runMediaShortlist(input = {}) {
  const shape = validateShortlistInput(input);
  if (!shape.valid) return blocked("S13", input, "invalid_input", shape.errors);
  const plan = input.plan?.plan ?? input.plan;
  const batch = input.candidates?.batch ?? input.candidates?.candidateBatch ?? input.candidates;
  const flowIds = [plan?.flowId, batch?.flowId].filter(value => value !== undefined);
  if (new Set(flowIds).size > 1) return blocked("S13", input, "mixed_flow_artifacts", ["S09 plan and S12 candidates use different media flows"]);
  if (flowIds.length) {
    const selection = resolveMediaFlow({requestedFlowId: flowIds[0]});
    if (!selection.ok) return blocked("S13", input, selection.code, [selection.reason.message], {flowId: flowIds[0], flowReason: selection.reason});
    if (selection.flowId === FLOW_IDS.POOL_FIRST) {
      try {
        const inventory = input.libraryInventory?.inventory ?? input.libraryInventory ?? {};
        const libraryIndexSha256 = input.libraryIndexSha256 || inventory.metadataLibraryIndexSha256 || input.libraryInventory?.inventoryHash;
        const buildArgs = {
          batch,
          plan,
          libraryIndexSha256,
          channelId: input.channelId || plan.channelId || plan.flowIdentity?.channelId,
          strategyId: input.strategyId || plan.strategyId || plan.domainStrategy || plan.flowIdentity?.strategyId,
          triage: input.triage,
          createdAt: input.createdAt,
        };
        const baseBuilt = buildPoolIndex(buildArgs);
        const verifiedPlacement = verifyPlacementAdvisory(input.placementAdvisory, {plan, poolIndex: baseBuilt.index});
        const built = verifiedPlacement.advisory
          ? buildPoolIndex({...buildArgs, placementAdvisory: verifiedPlacement.advisory})
          : baseBuilt;
        if (built.index.placementHash !== verifiedPlacement.placementHash) throw new Error("placement advisory hash does not match the published pool index");
        const shortlist = buildPoolShortlist({index: built.index, plan, placementAdvisory: verifiedPlacement.advisory, maxPerSlot: input.maxPerSlot ?? 3});
        return result("S13", input, {
          status: STAGE_STATUS.SUCCEEDED,
          flowId: FLOW_IDS.POOL_FIRST,
          flowIdentitySha256: built.index.flowIdentitySha256,
          sourcePlanSha256: built.index.sourcePlanSha256,
          coverageEntitiesSha256: built.index.coverageEntitiesSha256,
          poolHash: built.index.poolHash,
          rightsSnapshotSha256: built.index.rightsSnapshotSha256,
          placementAdvisory: verifiedPlacement.advisory,
          placementHash: verifiedPlacement.placementHash,
          shortlist,
          shortlistHash: shortlist.shortlistHash,
          poolIndex: built.index,
          poolIndexSha256: built.poolIndexSha256,
          overflow: buildPoolOverflowArtifact(built.index),
          assignments: [],
          conflicts: [],
          outputTargets: ["assets/history/_review/pool_index.json", "assets/history/_review/pool_overflow.json", "assets/history/_review/shortlist.json"],
          errors: [],
        });
      } catch (error) {
        return blocked("S13", input, "pool_index_invalid", [error?.message || String(error)], {flowId: FLOW_IDS.POOL_FIRST});
      }
    }
  }
  const { allocations, errors: planErrors } = allocationsFromMediaPlan(input.plan);
  if (planErrors.length > 0) return blocked("S13", input, "invalid_media_plan", planErrors);
  const candidates = candidatesOf(input.candidates);
  const byAllocation = new Map((input.assignmentHints ?? []).map((hint) => [hint.allocationId, hint.candidateId]));
  const used = new Set();
  const assignments = [];
  const conflicts = [];
  for (const allocation of allocations) {
    const slotRows = (plan?.items || []).filter(row => (row?.allocationId ?? row?.id) === allocation.id);
    const allowedTypes = new Set(slotRows.flatMap(row => [row.mediaType, ...(Array.isArray(row.fallbackMediaTypes) ? row.fallbackMediaTypes : mediaTypeFallbackLadder(row.mediaType))]).filter(Boolean));
    const matching = candidates.filter((candidate) => (candidate.allocationIds ?? []).includes(allocation.id) && !used.has(candidate.candidateId) && (!candidate.mediaType || !allowedTypes.size || allowedTypes.has(candidate.mediaType)));
    const hinted = byAllocation.get(allocation.id);
    const chosen = hinted ? matching.find((candidate) => candidate.candidateId === hinted) : matching.slice().sort((a, b) => Number(b.mediaType === "video") - Number(a.mediaType === "video") || Number(b.relevanceScore || 0) - Number(a.relevanceScore || 0) || String(a.candidateId).localeCompare(String(b.candidateId)))[0];
    if (!chosen) { conflicts.push({ allocationId: allocation.id, reason: "no_feasible_candidate" }); continue; }
    used.add(chosen.candidateId);
    assignments.push({ allocationId: allocation.id, candidateId: chosen.candidateId, sha256: chosen.sha256, assignmentIdentity: digest({ allocationId: allocation.id, candidateId: chosen.candidateId, sha256: chosen.sha256 }) });
  }
  if (conflicts.length > 0) return blocked("S13", input, "assignment_conflict", conflicts.map((item) => `${item.allocationId}: ${item.reason}`), { conflicts, assignments });
  const shortlist = { schemaVersion: SHORTLIST_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), planHash: input.plan.planHash ?? null, candidateBatchHash: input.candidates.batchHash ?? null, assignments };
  return result("S13", input, { status: STAGE_STATUS.SUCCEEDED, shortlist, assignments, shortlistHash: digest(shortlist), conflicts: [], outputTargets: ["assets/history/_review/shortlist.json"], errors: [] });
}

export const executeMediaShortlist = runMediaShortlist;
