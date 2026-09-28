import fs from "node:fs";
import {
  EMPTY_PLACEMENT_HASH,
  FLOW_IDS,
  computePlacementHash,
  computePoolHash,
  hashCanonical,
} from "./lib/media_flow_identity.mjs";
import {MAX_PLACEMENT_ADVISORY_ROWS, PLACEMENT_ADVISORY_SCHEMA_VERSION, PLACEMENT_AUTHOR_TASK} from "./lib/placement_advisory_contract.mjs";
import {computePoolIndexSha256} from "./lib/pool_index.mjs";

const SHA256 = /^[a-f0-9]{64}$/;
let routingConfig;

function object(value, field) {
  if (!value || typeof value !== "object" || Array.isArray(value) || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(field + " must be an object");
  }
  return value;
}

function text(value, field, max = 500) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max || /[\u0000-\u001f]/.test(value) || /https?:\/\//i.test(value)
    || /\b(?:api[_ -]?key|secret|token|password|authorization)\s*[:=]\s*\S+/i.test(value)) {
    throw new TypeError(field + " must be short safe text without URLs or controls");
  }
  return value.trim();
}

function sha(value, field) {
  if (typeof value !== "string" || !SHA256.test(value)) throw new TypeError(field + " must be lowercase SHA-256 hex");
  return value;
}

function exactKeys(value, allowed, field) {
  const extra = Object.keys(value).find(key => !allowed.includes(key));
  if (extra) throw new TypeError(field + " has unsupported field " + extra);
}

function parseRouteConfig(taskName) {
  const routeTask = text(taskName, "author route task", 120);
  routingConfig ||= JSON.parse(fs.readFileSync(new URL("../config/llm_routing.json", import.meta.url), "utf8"));
  const route = routingConfig?.tasks?.[routeTask];
  if (!route || route.provider !== "claude-local" || route.model !== "claude-opus-5-5" || !Number.isInteger(route.maxTokens) || route.maxTokens < 1) {
    const error = new Error("placement author route is not in the live Claude allowlist");
    error.code = "PLACEMENT_AUTHOR_ROUTE_UNKNOWN";
    throw error;
  }
  return Object.freeze({routeTask, provider: route.provider, model: route.model, maxTokens: route.maxTokens});
}

/** Resolve only an exact, currently configured Claude author route. */
export function resolvePlacementAuthorRoute(taskName = PLACEMENT_AUTHOR_TASK) {
  if (taskName === "deterministic-empty-pool") {
    return Object.freeze({routeTask: taskName, provider: "engine", model: "deterministic", maxTokens: 0});
  }
  return parseRouteConfig(taskName);
}

function planBody(plan) {
  return plan?.plan && typeof plan.plan === "object" ? plan.plan : plan;
}

function collectClaimIds(values, out = new Set()) {
  if (!Array.isArray(values)) return out;
  for (const value of values) {
    if (typeof value === "string" && value.trim()) out.add(value.trim());
    else if (value && typeof value === "object") {
      for (const key of ["claimId", "sourceClaimId"]) if (typeof value[key] === "string" && value[key].trim()) out.add(value[key].trim());
    }
  }
  return out;
}

function claimIdsFor(slotRows, coverageEntity) {
  const allowed = new Set();
  for (const value of [coverageEntity?.claimIds, coverageEntity?.sourceClaimIds, coverageEntity?.evidenceClaimIds]) collectClaimIds(value, allowed);
  for (const slot of slotRows) {
    for (const value of [slot?.claimIds, slot?.sourceClaimIds, slot?.evidenceClaimIds]) collectClaimIds(value, allowed);
    collectClaimIds(slot?.evidenceSources, allowed);
  }
  return allowed;
}

function mediaTypesFor(rows) {
  return new Set(rows.map(row => row?.mediaType).filter(value => typeof value === "string" && value.trim()));
}

function finite(value, field) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError(field + " must be a finite number");
  return value;
}

function validatePoolIndex(rawIndex, plan) {
  const index = rawIndex?.poolIndex ?? rawIndex;
  object(index, "poolIndex");
  if (index.flowId !== FLOW_IDS.POOL_FIRST) throw new Error("placement advisory requires a pool-first index");
  if (!Array.isArray(index.slices) || !Array.isArray(index.overflowGaps)) throw new TypeError("poolIndex slices and overflowGaps are required");
  sha(index.flowIdentitySha256, "poolIndex.flowIdentitySha256");
  sha(index.sourcePlanSha256, "poolIndex.sourcePlanSha256");
  sha(index.coverageEntitiesSha256, "poolIndex.coverageEntitiesSha256");
  sha(index.poolHash, "poolIndex.poolHash");
  sha(index.rightsSnapshotSha256, "poolIndex.rightsSnapshotSha256");
  const poolHashSlices = index.slices.map(slice => ({
    ...slice,
    items: slice.items.map(item => ({
      poolItemId: item.poolItemId,
      candidateId: item.candidateId,
      contentSha256: item.contentSha256,
      rightsStatus: item.rights?.status,
      rightsEvidenceSha256: item.rights?.evidenceSha256,
      rightsSnapshotSha256: item.rights?.snapshotSha256,
    })),
  }));
  if (computePoolHash({slices: poolHashSlices, overflowGaps: index.overflowGaps}) !== index.poolHash) throw new Error("poolIndex poolHash is stale");
  if (index.poolIndexSha256 && computePoolIndexSha256(index) !== index.poolIndexSha256) throw new Error("poolIndex identity is stale");
  const body = planBody(plan);
  if (body?.flowId !== FLOW_IDS.POOL_FIRST || body.episode !== index.episode || body.flowIdentitySha256 !== index.flowIdentitySha256
    || body.sourcePlanSha256 !== index.sourcePlanSha256 || body.coverageEntitiesSha256 !== index.coverageEntitiesSha256) {
    throw new Error("placement advisory plan and pool identities do not match");
  }
  return {index, plan: body};
}

function poolCandidates(index) {
  const byId = new Map();
  for (const [sliceIndex, slice] of index.slices.entries()) {
    if (!Array.isArray(slice?.items)) throw new TypeError("poolIndex slice items are required");
    for (const [itemIndex, item] of slice.items.entries()) {
      const candidateId = text(item?.candidateId, "poolIndex.slices[" + sliceIndex + "].items[" + itemIndex + "].candidateId", 300);
      const contentSha256 = sha(item.contentSha256, "pool candidate contentSha256");
      const rights = object(item.rights, "pool candidate rights");
      const rightsStatus = text(rights.status, "pool candidate rights status", 120).toLowerCase();
      const rightsEvidenceSha256 = sha(rights.evidenceSha256, "pool candidate rights evidenceSha256");
      if (rights.snapshotSha256 !== index.rightsSnapshotSha256) throw new Error("pool candidate rights snapshot is stale");
      if (["unknown", "stale", "expired", "withdrawn", "unreachable", "rights-blocked"].includes(rightsStatus)) {
        throw new Error("pool candidate has unavailable rights status");
      }
      const mediaType = text(item.mediaType, "pool candidate mediaType", 80);
      const durationSec = item.durationSec === undefined ? undefined : finite(item.durationSec, "pool candidate durationSec");
      if (mediaType === "video" && (!Number.isFinite(durationSec) || durationSec <= 0)) throw new Error("video pool candidate requires positive durationSec");
      if (!Array.isArray(item.allocationAliases) || item.allocationAliases.length === 0) throw new Error("pool candidate allocationAliases are required");
      const normalized = {...item, candidateId, contentSha256, mediaType, durationSec, rights: {...rights, status: rightsStatus, evidenceSha256: rightsEvidenceSha256}};
      const previous = byId.get(candidateId);
      if (previous && (previous.contentSha256 !== contentSha256 || previous.rights.snapshotSha256 !== rights.snapshotSha256
        || previous.rights.evidenceSha256 !== rightsEvidenceSha256 || previous.rights.status !== rightsStatus)) throw new Error("pool candidate identity changes across slices");
      if (!previous) byId.set(candidateId, normalized);
    }
  }
  return byId;
}

function validateInterval(interval, slotRows, candidate, field) {
  object(interval, field);
  exactKeys(interval, ["startSec", "endSec"], field);
  const startSec = finite(interval.startSec, field + ".startSec");
  const endSec = finite(interval.endSec, field + ".endSec");
  if (endSec <= startSec) throw new RangeError(field + " must have endSec greater than startSec");
  const bounds = slotRows.map(row => ({start: Number(row.timelineStartSec), end: Number(row.timelineEndSec)}));
  if (!bounds.length || bounds.some(row => !Number.isFinite(row.start) || !Number.isFinite(row.end) || row.end <= row.start)) throw new Error("slot timeline bounds are missing or invalid");
  if (!bounds.some(row => startSec >= row.start && endSec <= row.end)) throw new RangeError("requested interval falls outside its S09 slot");
  const duration = Number(planDurationFor(candidate));
  if (!Number.isFinite(duration) && candidate.mediaType === "video") throw new Error("video duration is unavailable");
  return {startSec, endSec};
}

function planDurationFor(candidate) { return candidate.durationSec; }

function validateSourceSpan(span, candidate, field) {
  if (candidate.mediaType !== "video") {
    if (span !== undefined) throw new Error("sourceSpan is only valid for video candidates");
    return undefined;
  }
  object(span, field);
  exactKeys(span, ["inSec", "outSec"], field);
  const inSec = finite(span.inSec, field + ".inSec");
  const outSec = finite(span.outSec, field + ".outSec");
  if (inSec < 0 || outSec <= inSec || outSec > candidate.durationSec) throw new RangeError("video sourceSpan must be positive and within durationSec");
  return {inSec, outSec};
}

function makeWeakGap(proposal, slotRows, candidate) {
  const slot = slotRows[0];
  return {
    allocationId: proposal.allocationId,
    neededMediaType: String(slot.mediaType || candidate.mediaType),
    neededAction: String(slot.intendedUse || slot.visualIntent || "A visual that fits this slot").slice(0, 160),
    neededType: String(slot.visualIntent || slot.mediaType || "primary visual").slice(0, 80),
    reason: "weak-fit",
  };
}

function sortText(left, right) { return left < right ? -1 : left > right ? 1 : 0; }

function placementBody(source, proposals, gaps) {
  return {
    schemaVersion: PLACEMENT_ADVISORY_SCHEMA_VERSION,
    flowId: source.flowId,
    episode: source.episode,
    flowIdentitySha256: source.flowIdentitySha256,
    sourcePlanSha256: source.sourcePlanSha256,
    coverageEntitiesSha256: source.coverageEntitiesSha256,
    poolHash: source.poolHash,
    rightsSnapshotSha256: source.rightsSnapshotSha256,
    authoredBy: source.authoredBy,
    proposals,
    gaps,
  };
}

/** Validate and canonically bind an advisory. Weak suggestions become typed gaps. */
export function verifyPlacementAdvisory(advisory, {plan, poolIndex, requirePlacementHash = false} = {}) {
  if (advisory === undefined || advisory === null) {
    const index = poolIndex?.poolIndex ?? poolIndex;
    if (requirePlacementHash && index?.placementHash !== EMPTY_PLACEMENT_HASH) throw new Error("missing placement advisory does not match poolIndex placementHash");
    return {advisory: null, placementHash: EMPTY_PLACEMENT_HASH, warnings: []};
  }
  const raw = object(advisory, "placement advisory");
  exactKeys(raw, ["schemaVersion", "flowId", "episode", "flowIdentitySha256", "sourcePlanSha256", "coverageEntitiesSha256", "poolHash", "rightsSnapshotSha256", "authoredBy", "proposals", "gaps"], "placement advisory");
  if (raw.schemaVersion !== PLACEMENT_ADVISORY_SCHEMA_VERSION || raw.flowId !== FLOW_IDS.POOL_FIRST) throw new Error("placement advisory schemaVersion or flowId is invalid");
  const {index, plan: sourcePlan} = validatePoolIndex(poolIndex, plan);
  const bound = {
    flowId: FLOW_IDS.POOL_FIRST,
    episode: text(raw.episode, "placement advisory episode", 80),
    flowIdentitySha256: sha(raw.flowIdentitySha256, "placement advisory flowIdentitySha256"),
    sourcePlanSha256: sha(raw.sourcePlanSha256, "placement advisory sourcePlanSha256"),
    coverageEntitiesSha256: sha(raw.coverageEntitiesSha256, "placement advisory coverageEntitiesSha256"),
    poolHash: sha(raw.poolHash, "placement advisory poolHash"),
    rightsSnapshotSha256: sha(raw.rightsSnapshotSha256, "placement advisory rightsSnapshotSha256"),
  };
  for (const [field, expected] of [["episode", index.episode], ["flowIdentitySha256", index.flowIdentitySha256], ["sourcePlanSha256", index.sourcePlanSha256], ["coverageEntitiesSha256", index.coverageEntitiesSha256], ["poolHash", index.poolHash], ["rightsSnapshotSha256", index.rightsSnapshotSha256]]) {
    if (bound[field] !== expected) throw new Error("placement advisory " + field + " is stale or mismatched");
  }
  const authoredBy = object(raw.authoredBy, "placement advisory authoredBy");
  exactKeys(authoredBy, ["routeTask", "provider", "model", "promptSha256"], "placement advisory authoredBy");
  const route = resolvePlacementAuthorRoute(authoredBy.routeTask);
  if (authoredBy.provider !== route.provider || authoredBy.model !== route.model) throw new Error("placement advisory author identity does not match its allowlisted route");
  bound.authoredBy = {
    routeTask: route.routeTask,
    provider: route.provider,
    model: route.model,
    promptSha256: sha(authoredBy.promptSha256, "placement advisory authoredBy.promptSha256"),
  };
  if (!Array.isArray(raw.proposals) || !Array.isArray(raw.gaps)) throw new TypeError("placement advisory proposals and gaps must be arrays");
  if (raw.proposals.length + raw.gaps.length > MAX_PLACEMENT_ADVISORY_ROWS) throw new RangeError("placement advisory exceeds the frozen row output cap");

  const candidates = poolCandidates(index);
  const slotsByAllocation = new Map();
  for (const row of sourcePlan.items || []) {
    if (typeof row?.allocationId !== "string" || !row.allocationId.trim()) continue;
    const rows = slotsByAllocation.get(row.allocationId) || [];
    rows.push(row);
    slotsByAllocation.set(row.allocationId, rows);
  }
  const entities = new Map((sourcePlan.coverageEntities || []).map(row => [row?.entityId, row]));
  const outputProposals = [];
  const weakGaps = [];
  const seenProposalIds = new Set();
  for (const [proposalIndex, rawProposal] of raw.proposals.entries()) {
    const field = "proposals[" + proposalIndex + "]";
    const proposal = object(rawProposal, field);
    exactKeys(proposal, ["allocationId", "candidateId", "coverageEntityId", "candidateContentSha256", "requestedInterval", "sourceSpan", "fitStrength", "rationale", "factClaimIds"], field);
    const allocationId = text(proposal.allocationId, field + ".allocationId", 200);
    const candidateId = text(proposal.candidateId, field + ".candidateId", 300);
    const coverageEntityId = text(proposal.coverageEntityId, field + ".coverageEntityId", 200);
    const slotRows = slotsByAllocation.get(allocationId);
    if (!slotRows) throw new Error(field + " references an unknown allocationId");
    const candidate = candidates.get(candidateId);
    if (!candidate) throw new Error(field + " references an unknown candidateId");
    if (proposal.candidateContentSha256 !== undefined && sha(proposal.candidateContentSha256, field + ".candidateContentSha256") !== candidate.contentSha256) throw new Error(field + " candidate content hash is stale");
    if (!mediaTypesFor(slotRows).has(candidate.mediaType)) throw new Error(field + " candidate mediaType does not match the slot");
    const entity = entities.get(coverageEntityId);
    if (!entity || !Array.isArray(entity.allocationIds) || !entity.allocationIds.includes(allocationId)) throw new Error(field + " references an unrelated coverageEntityId");
    if (!candidate.allocationAliases.some(alias => alias?.allocationId === allocationId && alias?.coverageEntityId === coverageEntityId)) throw new Error(field + " candidate has no matching allocation/entity alias");
    const requestedInterval = validateInterval(proposal.requestedInterval, slotRows, candidate, field + ".requestedInterval");
    const sourceSpan = validateSourceSpan(proposal.sourceSpan, candidate, field + ".sourceSpan");
    if (!["strong", "moderate", "weak"].includes(proposal.fitStrength)) throw new TypeError(field + ".fitStrength is invalid");
    const rationale = text(proposal.rationale, field + ".rationale", 240);
    if (!Array.isArray(proposal.factClaimIds) || proposal.factClaimIds.length > 32 || new Set(proposal.factClaimIds).size !== proposal.factClaimIds.length) throw new TypeError(field + ".factClaimIds must be a unique array of at most 32 IDs");
    const allowedClaims = claimIdsFor(slotRows, entity);
    for (const claimId of proposal.factClaimIds) {
      const normalizedClaimId = text(claimId, field + ".factClaimIds entry", 200);
      if (!allowedClaims.has(normalizedClaimId)) throw new Error(field + " contains an unsupported fact claim ID");
    }
    const uniqueKey = allocationId + "\u0000" + candidateId;
    if (seenProposalIds.has(uniqueKey)) throw new Error("duplicate placement proposal for allocation and candidate");
    seenProposalIds.add(uniqueKey);
    const normalized = {
      allocationId, candidateId, coverageEntityId,
      candidateContentSha256: candidate.contentSha256,
      requestedInterval,
      ...(sourceSpan ? {sourceSpan} : {}),
      fitStrength: proposal.fitStrength,
      rationale,
      factClaimIds: [...proposal.factClaimIds].sort(sortText),
    };
    if (proposal.fitStrength === "weak") weakGaps.push(makeWeakGap(normalized, slotRows, candidate));
    else outputProposals.push(normalized);
  }

  const outputGaps = [];
  for (const [gapIndex, rawGap] of raw.gaps.entries()) {
    const field = "gaps[" + gapIndex + "]";
    const gap = object(rawGap, field);
    exactKeys(gap, ["allocationId", "neededMediaType", "neededAction", "neededType", "reason"], field);
    const allocationId = text(gap.allocationId, field + ".allocationId", 200);
    if (!slotsByAllocation.has(allocationId)) throw new Error(field + " references an unknown allocationId");
    if (!["weak-fit", "no-candidate", "no-usable-span", "unavailable-source"].includes(gap.reason)) throw new TypeError(field + ".reason is not a typed advisory gap");
    outputGaps.push({
      allocationId,
      neededMediaType: text(gap.neededMediaType, field + ".neededMediaType", 80),
      neededAction: text(gap.neededAction, field + ".neededAction", 160),
      neededType: text(gap.neededType, field + ".neededType", 80),
      reason: gap.reason,
    });
  }
  const coveredAllocations = new Set(outputProposals.map(row => row.allocationId));
  for (const gap of weakGaps) if (!coveredAllocations.has(gap.allocationId)) outputGaps.push(gap);
  if (outputProposals.length + outputGaps.length > MAX_PLACEMENT_ADVISORY_ROWS) throw new RangeError("canonical placement advisory exceeds the frozen row output cap");
  outputProposals.sort((a, b) => sortText(a.allocationId, b.allocationId) || sortText(a.candidateId, b.candidateId) || sortText(a.coverageEntityId, b.coverageEntityId));
  outputGaps.sort((a, b) => sortText(a.allocationId, b.allocationId) || sortText(a.reason, b.reason) || sortText(a.neededType, b.neededType));
  const canonical = placementBody(bound, outputProposals, outputGaps);
  const placementHash = computePlacementHash(canonical);
  if (requirePlacementHash && index.placementHash !== placementHash) throw new Error("placement advisory hash does not match the current pool index");
  return {advisory: canonical, placementHash, warnings: weakGaps.length ? ["weak suggestions converted to typed gaps"] : []};
}

export {EMPTY_PLACEMENT_HASH, PLACEMENT_ADVISORY_SCHEMA_VERSION, PLACEMENT_AUTHOR_TASK};
