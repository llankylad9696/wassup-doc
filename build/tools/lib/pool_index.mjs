import {candidateAllocationAliases} from "./batch_hash.mjs";
import fs from "node:fs";
import path from "node:path";
import {
  EMPTY_PLACEMENT_HASH,
  FLOW_IDS,
  MAX_ITEMS_PER_REQUEST,
  MAX_ITEMS_PER_SLICE,
  OVERFLOW_CANDIDATE_ORDERING,
  OVERFLOW_REASONS,
  POOL_INDEX_SCHEMA_ID,
  SLICE_ORDERING,
  computePlacementHash,
  computePoolHash,
  computeSliceSha256,
  hashCanonical,
} from "./media_flow_identity.mjs";
import { candidateBatchPoolBinding, computeBatchHash } from "./batch_hash.mjs";
import { mediaTypeFallbackLadder } from "./sourcing_policy.mjs";
import {validateRegisteredYoutubeExcerpt} from "./registered_youtube_excerpt.mjs";

const SHA256 = /^[a-f0-9]{64}$/;
const cmp = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const text = (value, field) => {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${field} must be non-empty text`);
  return value.trim();
};
const sha = (value, field) => {
  if (typeof value !== "string" || !SHA256.test(value)) throw new TypeError(`${field} must be lowercase SHA-256 hex`);
  return value;
};

export const POOL_TAG_CONTRACT = Object.freeze({
  schemaVersion: "candidate-descriptive-tags.v1",
  purpose: "descriptive-only",
  contentBinding: "sha256",
  requiredMayAccept: false,
  fields: Object.freeze(["tags", "observed"]),
});
export const POOL_TAG_CONTRACT_SHA256 = hashCanonical(POOL_TAG_CONTRACT);
export const MAX_POOL_CANDIDATES_PER_SLOT = Math.min(10, MAX_ITEMS_PER_REQUEST);
export const MAX_POOL_TAGS_PER_ITEM = 12;

export function assertPoolTagRequestLimit(rows, label = "pool descriptive triage request") {
  if (!Array.isArray(rows)) throw new TypeError(`${label} must be an array`);
  if (rows.length > MAX_ITEMS_PER_REQUEST) throw new RangeError(`${label} exceeds the frozen ${MAX_ITEMS_PER_REQUEST}-item request cap`);
  return rows.length;
}

function safeRecordUrl(value) {
  let parsed;
  try { parsed = new URL(text(value, "candidate.recordUrl")); }
  catch { throw new TypeError("candidate.recordUrl must be a canonical HTTPS URL"); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new TypeError("candidate.recordUrl must be HTTPS and must not contain userinfo, a query, or a fragment");
  }
  return parsed.href;
}

function providerRegistryIds(registry) {
  let value = registry;
  if (value === undefined) {
    const file = new URL("../../config/provider_registry.json", import.meta.url);
    value = JSON.parse(fs.readFileSync(file, "utf8"));
  }
  const providers = Array.isArray(value) ? value : value?.providers;
  if (!Array.isArray(providers)) throw new TypeError("registered provider adapter list is unavailable");
  return new Set(providers.map(row => text(row?.id, "provider registry id")));
}

function normalizedTags(values) {
  if (!Array.isArray(values)) throw new TypeError("descriptive tags must be an array");
  const tags = [...new Set(values.map(value => {
    const tag = text(value, "descriptive tag").normalize("NFKC").replace(/\s+/g, " ").trim();
    if (tag.length > 180 || /https?:\/\/|[\u0000-\u001f]/i.test(tag)) throw new TypeError("descriptive tag contains a URL, control character, or excessive text");
    return tag;
  }))].sort(cmp);
  if (tags.length > MAX_POOL_TAGS_PER_ITEM) throw new RangeError(`descriptive tag count exceeds ${MAX_POOL_TAGS_PER_ITEM}`);
  return tags;
}

function tagAttestationBody(row) {
  return {
    schemaVersion: row.schemaVersion,
    candidateId: row.candidateId,
    contentSha256: row.contentSha256,
    tagContractSha256: row.tagContractSha256,
    producerId: row.producerId,
    producerRunId: row.producerRunId,
    reviewerId: row.reviewerId,
    reviewerRunId: row.reviewerRunId,
    modelIdentity: row.modelIdentity,
    promptSha256: row.promptSha256,
    tags: row.tags,
    mayAccept: false,
  };
}

/** Create a content-bound descriptive tag attestation from an authorized visual-triage response. */
export function createPoolTagAttestation({candidate, observed, authoredBy, producerRunId, reviewerRunId} = {}) {
  if (!candidate || typeof candidate !== "object" || !authoredBy || typeof authoredBy !== "object") return null;
  const candidateId = text(candidate.id, "candidate.id");
  const contentSha256 = sha(candidate.contentSha256, "candidate.contentSha256");
  const producer = text(candidate.provider, "candidate.provider");
  const producerRun = text(producerRunId, "producerRunId");
  const reviewerRun = text(reviewerRunId, "reviewerRunId");
  const provider = text(authoredBy.actualResolvedProvider || authoredBy.provider, "triage provider");
  const model = text(authoredBy.actualResolvedModel || authoredBy.model, "triage model");
  const promptSha256 = sha(authoredBy.promptSha256, "triage promptSha256");
  const reviewerId = `${provider}/${model}`;
  if (reviewerId === producer || reviewerRun === producerRun) throw new Error("descriptive tag producer and reviewer identities must differ");
  const tagText = typeof observed === "string" ? observed.trim() : "";
  const tags = normalizedTags(tagText ? [tagText] : []);
  const body = {
    schemaVersion: "candidate-descriptive-tags.v1",
    candidateId,
    contentSha256,
    tagContractSha256: POOL_TAG_CONTRACT_SHA256,
    producerId: producer,
    producerRunId: producerRun,
    reviewerId,
    reviewerRunId: reviewerRun,
    modelIdentity: {provider, model},
    promptSha256,
    tags,
    mayAccept: false,
  };
  return {...body, attestationSha256: hashCanonical(body)};
}

function aliasesFor(candidate, plan, entityId) {
  if (!Array.isArray(candidate.allocationAliases) || candidate.allocationAliases.length === 0) {
    throw new TypeError(`candidate ${candidate.id} requires allocationAliases`);
  }
  const knownAllocationIds = new Set((plan.items || []).map(row => row?.allocationId).filter(Boolean));
  const aliases = candidate.allocationAliases.filter(alias => alias?.coverageEntityId === entityId).map((alias, index) => {
    const allocationId = text(alias.allocationId, `candidate ${candidate.id} alias ${index}.allocationId`);
    if (!knownAllocationIds.has(allocationId)) throw new Error(`candidate ${candidate.id} has an unknown allocation alias ${allocationId}`);
    const beatId = text(alias.beatId, `candidate ${candidate.id} alias ${index}.beatId`);
    if (!Array.isArray(alias.queryLineage) || alias.queryLineage.length === 0) throw new Error(`candidate ${candidate.id} alias ${allocationId} has no query lineage`);
    const queryLineage = alias.queryLineage.map((lineage, lineageIndex) => ({
      providerId: text(lineage?.providerId, `queryLineage[${lineageIndex}].providerId`),
      queryHash: sha(lineage?.queryHash, `queryLineage[${lineageIndex}].queryHash`),
      queryPass: Number(lineage?.queryPass),
      queryRole: text(lineage?.queryRole, `queryLineage[${lineageIndex}].queryRole`),
      sourceAllocationIds: [...new Set((lineage?.sourceAllocationIds || []).map((id, sourceIndex) => text(id, `sourceAllocationIds[${sourceIndex}]`)))].sort(cmp),
    }));
    if (queryLineage.some(row => !Number.isInteger(row.queryPass) || row.queryPass < 1 || row.sourceAllocationIds.length === 0)) {
      throw new Error(`candidate ${candidate.id} alias ${allocationId} has invalid query lineage`);
    }
    queryLineage.sort((a, b) => cmp(a.providerId, b.providerId) || a.queryPass - b.queryPass || cmp(a.queryHash, b.queryHash));
    return {allocationId, coverageEntityId: entityId, beatId, queryLineage};
  }).sort((a, b) => cmp(a.allocationId, b.allocationId) || cmp(a.beatId, b.beatId));
  if (!aliases.length) throw new Error(`candidate ${candidate.id} has no allocation alias for coverage entity ${entityId}`);
  return aliases;
}

function mergeCandidates(batch) {
  const byId = new Map();
  for (const [allocation, record] of Object.entries(batch.items || {}).sort(([a], [b]) => cmp(a, b))) {
    if (!Array.isArray(record?.candidates)) throw new TypeError(`pool batch item ${allocation} requires candidates[]`);
    for (const compact of record.candidates) {
      const candidate = {...compact, allocationAliases: candidateAllocationAliases(compact, record)};
      const candidateId = text(candidate?.id, `pool batch ${allocation} candidate.id`);
      const contentSha256 = sha(candidate.contentSha256, `candidate ${candidateId}.contentSha256`);
      const rightsEvidenceSha256 = sha(candidate.rightsEvidenceSha256, `candidate ${candidateId}.rightsEvidenceSha256`);
      const rightsStatus = text(candidate.rightsStatus, `candidate ${candidateId}.rightsStatus`);
      if (String(candidate.provider || "").toLowerCase() === "youtube") {
        const excerptCheck = validateRegisteredYoutubeExcerpt(candidate.youtubeExcerptEvidence, {candidateId, contentSha256});
        if (!excerptCheck.valid) throw new Error(`candidate ${candidateId} is missing valid W186 registered-excerpt evidence: ${excerptCheck.errors.join("; ")}`);
      }
      const rightsSnapshotSha256 = sha(batch.rightsSnapshotSha256, "batch.rightsSnapshotSha256");
      const previous = byId.get(candidateId);
      if (previous && (previous.contentSha256 !== contentSha256 || previous.rightsEvidenceSha256 !== rightsEvidenceSha256 || previous.rightsStatus !== rightsStatus || previous.youtubeExcerptEvidence?.evidenceSha256 !== candidate.youtubeExcerptEvidence?.evidenceSha256)) {
        throw new Error(`candidate ${candidateId} changed content or rights identity across allocation aliases`);
      }
      if (!previous) byId.set(candidateId, {...candidate, id: candidateId, contentSha256, rightsEvidenceSha256, rightsStatus, rightsSnapshotSha256, allocationAliases: [...(candidate.allocationAliases || [])]});
      else {
        const aliases = new Map((previous.allocationAliases || []).map(alias => [hashCanonical(alias), alias]));
        for (const alias of candidate.allocationAliases || []) {
          const aliasHash = hashCanonical(alias);
          if (!aliases.has(aliasHash)) aliases.set(aliasHash, alias);
        }
        previous.allocationAliases = [...aliases.entries()].sort(([left], [right]) => cmp(left, right)).map(([, alias]) => alias);
      }
    }
  }
  return byId;
}

function placementFor(indexInput, binding) {
  const advisory = indexInput.placementAdvisory;
  if (advisory === undefined || advisory === null) return {advisory: null, placementHash: EMPTY_PLACEMENT_HASH};
  for (const [field, expected] of [
    ["flowId", FLOW_IDS.POOL_FIRST],
    ["flowIdentitySha256", binding.flowIdentitySha256],
    ["sourcePlanSha256", binding.sourcePlanSha256],
    ["coverageEntitiesSha256", binding.coverageEntitiesSha256],
    ["poolHash", binding.poolHash],
    ["rightsSnapshotSha256", binding.rightsSnapshotSha256],
  ]) if (advisory[field] !== expected) throw new Error(`placement advisory ${field} is stale or mismatched`);
  return {advisory, placementHash: computePlacementHash(advisory)};
}

function poolIdentityPayload(index) {
  const {createdAt: ignoredCreatedAt, poolIndexSha256: ignoredIndexHash, ...body} = index;
  return body;
}

/** Hash a complete index; createdAt is audit metadata and cannot change content identity. */
export function computePoolIndexSha256(index) {
  return hashCanonical(poolIdentityPayload(index));
}

function poolShortlistIdentityPayload(shortlist) {
  const {shortlistHash: ignoredShortlistHash, ...body} = shortlist;
  return body;
}

export function computePoolShortlistSha256(shortlist) {
  return hashCanonical(poolShortlistIdentityPayload(shortlist));
}

/** Validate and enrich a complete W104-C pool batch without copying preview/download bytes or URLs. */
export function buildPoolIndex({batch, plan, libraryIndexSha256, channelId, strategyId, triage, placementAdvisory = null, providerRegistry, createdAt} = {}) {
  if (!batch || !plan || typeof batch !== "object" || typeof plan !== "object") throw new TypeError("complete pool batch and S09 plan are required");
  if (batch.batchHash !== computeBatchHash(batch)) throw new Error("pool batch hash is stale or tampered");
  const binding = candidateBatchPoolBinding(batch);
  if (binding.flowId !== FLOW_IDS.POOL_FIRST || !batch.poolBatchComplete) throw new Error("pool index requires a complete pool-first S12 batch");
  if (plan.flowId !== FLOW_IDS.POOL_FIRST || plan.episode !== batch.episode || plan.flowIdentitySha256 !== binding.flowIdentitySha256 || plan.sourcePlanSha256 !== binding.sourcePlanSha256 || plan.coverageEntitiesSha256 !== binding.coverageEntitiesSha256) {
    throw new Error("pool batch and S09 plan identities do not match");
  }
  const sourceLedgerSha256 = sha(plan.sourceLedgerSha256, "plan.sourceLedgerSha256");
  const currentLibraryIndexSha256 = sha(libraryIndexSha256, "libraryIndexSha256");
  const activeChannelId = text(channelId || plan.channelId || plan.flowIdentity?.channelId, "channelId");
  const activeStrategyId = text(strategyId || plan.strategyId || plan.domainStrategy || plan.flowIdentity?.strategyId, "strategyId");
  const {advisory, placementHash} = placementFor({placementAdvisory}, binding);
  const poolSlices = batch.poolSlices;
  const overflowGaps = batch.overflowGaps;
  const actualPoolHash = computePoolHash({slices: poolSlices, overflowGaps});
  if (actualPoolHash !== binding.poolHash) throw new Error("pool slices or overflow ledger do not match poolHash");

  if (triage && triage.batchHash !== undefined && triage.batchHash !== batch.batchHash) throw new Error("candidate tag batchHash is stale");
  if (triage?.flowId !== undefined && triage.flowId !== FLOW_IDS.POOL_FIRST) throw new Error("candidate tag artifact mixes media flows");
  if (triage?.flowIdentitySha256 !== undefined && triage.flowIdentitySha256 !== binding.flowIdentitySha256) throw new Error("candidate tag flow identity is stale");
  const triageTags = triage?.poolTags && typeof triage.poolTags === "object" && !Array.isArray(triage.poolTags) ? triage.poolTags : {};
  const candidates = mergeCandidates(batch);
  const registered = providerRegistryIds(providerRegistry);
  const tagSet = new Map();
  const slices = poolSlices.map((slice, sliceIndex) => {
    if (!slice || slice.ordering !== SLICE_ORDERING || !Array.isArray(slice.items) || slice.items.length !== slice.itemCount || slice.items.length < 1 || slice.items.length > MAX_ITEMS_PER_SLICE) {
      throw new Error(`pool slice ${sliceIndex} violates the frozen slice count or ordering`);
    }
    if (computeSliceSha256(slice.items) !== slice.sliceSha256) throw new Error(`pool slice ${slice.entityId}/${slice.sliceId} hash is stale`);
    const items = slice.items.map((ref, itemIndex) => {
      const candidate = candidates.get(text(ref?.candidateId, `pool slice ${sliceIndex} item ${itemIndex}.candidateId`));
      if (!candidate) throw new Error(`pool slice references candidate ${ref.candidateId} absent from the complete batch`);
      const youtubeExcerptEvidence = candidate.provider === "youtube" ? candidate.youtubeExcerptEvidence : null;
      const excerptCheck = youtubeExcerptEvidence ? validateRegisteredYoutubeExcerpt(youtubeExcerptEvidence, {candidateId: candidate.id, contentSha256: candidate.contentSha256}) : {valid: true};
      if (!excerptCheck.valid || ref.youtubeExcerptEvidenceSha256 !== (youtubeExcerptEvidence?.evidenceSha256 || undefined) || ref.contentSha256 !== candidate.contentSha256 || ref.rightsEvidenceSha256 !== candidate.rightsEvidenceSha256 || ref.rightsStatus !== candidate.rightsStatus || ref.rightsSnapshotSha256 !== binding.rightsSnapshotSha256) {
        throw new Error(`pool slice candidate ${candidate.id} has stale content or rights references`);
      }
      const entityId = text(slice.entityId, `pool slice ${sliceIndex}.entityId`);
      const expectedPoolItemId = hashCanonical({entityId, mediaType: candidate.mediaType, candidateId: candidate.id, contentSha256: candidate.contentSha256});
      if (ref.poolItemId !== expectedPoolItemId) throw new Error(`pool item ${candidate.id} has a stale poolItemId`);
      const provider = text(candidate.adapterId || candidate.provider, `candidate ${candidate.id}.provider`);
      if (!registered.has(provider)) throw new Error(`candidate ${candidate.id} uses unregistered re-fetch adapter ${provider}`);
      const providerItemId = text(candidate.providerId, `candidate ${candidate.id}.providerId`);
      const recordUrl = safeRecordUrl(candidate.recordUrl);
      const mediaType = text(candidate.mediaType, `candidate ${candidate.id}.mediaType`);
      const duration = candidate.durationSec ?? candidate.duration;
      const durationSec = mediaType === "video" ? Number(duration) : undefined;
      if (mediaType === "video" && (!Number.isFinite(durationSec) || durationSec <= 0)) throw new Error(`video candidate ${candidate.id} requires a positive durationSec`);
      const aliases = aliasesFor(candidate, plan, entityId);
      const observedCoverage = [...new Set(aliases.map(alias => alias.coverageEntityId))].sort(cmp);
      const tag = triageTags[candidate.id];
      let descriptiveTags;
      if (tag !== undefined) {
        if (!tag || tag.schemaVersion !== "candidate-descriptive-tags.v1" || tag.candidateId !== candidate.id || tag.contentSha256 !== candidate.contentSha256 || tag.tagContractSha256 !== POOL_TAG_CONTRACT_SHA256 || tag.mayAccept !== false) {
          throw new Error(`candidate ${candidate.id} descriptive tags are stale or may accept a beat`);
        }
        if (tag.producerRunId !== batch.producerRunId || !tag.reviewerRunId || tag.reviewerRunId === tag.producerRunId || !tag.reviewerId || !tag.modelIdentity || !tag.promptSha256 || tag.attestationSha256 !== hashCanonical(tagAttestationBody(tag))) {
          throw new Error(`candidate ${candidate.id} descriptive tag provenance is incomplete or self-reviewed`);
        }
        const normalized = normalizedTags(tag.tags);
        descriptiveTags = {
          status: "attested",
          tags: normalized,
          contentSha256: tag.contentSha256,
          tagContractSha256: tag.tagContractSha256,
          producerId: text(tag.producerId, "tag producerId"),
          producerRunId: text(tag.producerRunId, "tag producerRunId"),
          reviewerId: text(tag.reviewerId, "tag reviewerId"),
          reviewerRunId: text(tag.reviewerRunId, "tag reviewerRunId"),
          modelIdentity: {provider: text(tag.modelIdentity.provider, "tag model provider"), model: text(tag.modelIdentity.model, "tag model")},
          promptSha256: sha(tag.promptSha256, "tag promptSha256"),
          attestationSha256: tag.attestationSha256,
          mayAccept: false,
        };
        tagSet.set(candidate.id, {candidateId: candidate.id, contentSha256: candidate.contentSha256, attestationSha256: tag.attestationSha256});
      } else {
        descriptiveTags = {
          status: "untagged",
          tags: [],
          contentSha256: candidate.contentSha256,
          tagContractSha256: POOL_TAG_CONTRACT_SHA256,
          producerId: text(batch.producerAgent || "unknown", "batch.producerAgent"),
          producerRunId: text(batch.producerRunId, "batch.producerRunId"),
          mayAccept: false,
        };
      }
      const rights = {
        status: candidate.rightsStatus,
        useScope: String(candidate.useScope || candidate.rights?.useScope || "unverified"),
        territory: String(candidate.territory || candidate.rights?.territory || "unspecified"),
        attribution: String(candidate.attribution || ""),
        evidenceSha256: candidate.rightsEvidenceSha256,
        snapshotSha256: binding.rightsSnapshotSha256,
        ...(candidate.rightsExpiry || candidate.rights?.expiresAt ? {expiresAt: String(candidate.rightsExpiry || candidate.rights.expiresAt)} : {}),
        ...(candidate.rightsRecheckAt || candidate.rights?.recheckAt ? {recheckAt: String(candidate.rightsRecheckAt || candidate.rights.recheckAt)} : {}),
      };
      return {
        poolItemId: ref.poolItemId,
        candidateId: candidate.id,
        contentSha256: candidate.contentSha256,
        mediaType,
        ...(durationSec === undefined ? {} : {durationSec}),
        providerId: provider,
        ...(youtubeExcerptEvidence ? {youtubeExcerptEvidence: structuredClone(youtubeExcerptEvidence), youtubeExcerptEvidenceSha256: youtubeExcerptEvidence.evidenceSha256} : {}),
        sourceRecordIdentity: {providerId: provider, providerItemId, recordUrl},
        coverageEntityIds: observedCoverage,
        allocationAliases: aliases,
        descriptiveTags,
        rights,
        refetchRecipe: {adapterId: provider, providerItemId, recordUrl},
      };
    });
    return {entityId: slice.entityId, sliceId: slice.sliceId, ordering: slice.ordering, items, itemCount: items.length, sliceSha256: slice.sliceSha256};
  });
  const tagAttestationSetSha256 = hashCanonical([...tagSet.values()].sort((a, b) => cmp(a.candidateId, b.candidateId)));
  const timestamp = createdAt || batch.generatedAt;
  if (typeof timestamp !== "string" || !Number.isFinite(Date.parse(timestamp))) throw new TypeError("pool index createdAt must be a valid timestamp");
  const index = {
    schemaVersion: POOL_INDEX_SCHEMA_ID,
    flowId: FLOW_IDS.POOL_FIRST,
    episode: text(batch.episode, "batch.episode").toUpperCase(),
    channelId: activeChannelId,
    strategyId: activeStrategyId,
    flowIdentitySha256: binding.flowIdentitySha256,
    sourcePlanSha256: binding.sourcePlanSha256,
    coverageEntitiesSha256: binding.coverageEntitiesSha256,
    sourceLedgerSha256,
    libraryIndexSha256: currentLibraryIndexSha256,
    tagContractSha256: POOL_TAG_CONTRACT_SHA256,
    tagAttestationSetSha256,
    rightsSnapshotSha256: binding.rightsSnapshotSha256,
    poolHash: binding.poolHash,
    placementHash,
    slices,
    overflowGaps: structuredClone(overflowGaps),
    createdAt: new Date(timestamp).toISOString(),
  };
  index.poolIndexSha256 = computePoolIndexSha256(index);
  return {index, placementAdvisory: advisory, poolIndexSha256: index.poolIndexSha256};
}

/** Remove the resumable S12 checkpoint only after S13 has accepted its complete batch. */
export function discardAcceptedPoolCheckpoint({root, batch, index, shortlist} = {}) {
  if (!root || !batch || batch.batchHash !== computeBatchHash(batch)) throw new Error("S13 cannot discard the pool checkpoint without a valid complete S12 batch");
  const binding = candidateBatchPoolBinding(batch);
  if (index?.flowIdentitySha256 !== binding.flowIdentitySha256 || index?.sourcePlanSha256 !== binding.sourcePlanSha256 ||
      index?.coverageEntitiesSha256 !== binding.coverageEntitiesSha256 || index?.poolHash !== binding.poolHash ||
      index?.rightsSnapshotSha256 !== binding.rightsSnapshotSha256 || shortlist?.batchHash !== batch.batchHash)
    throw new Error("S13 cannot discard the pool checkpoint before accepting current pool index and shortlist outputs");
  fs.rmSync(path.join(root, "assets", "history", "_review", "pool_candidate_checkpoint.json"), {force: true});
}

function tokens(value) {
  return new Set(String(value || "").normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
}

function lexicalScore(slot, candidate) {
  const wanted = new Set([...tokens(slot.visualIntent), ...tokens(slot.intendedUse), ...(slot.mustShow || []).flatMap(value => [...tokens(value)])]);
  if (!wanted.size) return 0;
  const available = new Set([
    ...tokens(candidate.title), ...tokens(candidate.description), ...tokens(candidate.query),
    ...candidate.descriptiveTags.tags.flatMap(value => [...tokens(value)]),
  ]);
  let matched = 0;
  for (const token of wanted) if (available.has(token)) matched += 1;
  return matched / wanted.size;
}

function advisoryCandidates(advisory, allocationId) {
  return Array.isArray(advisory?.proposals)
    ? advisory.proposals.filter(row => row?.allocationId === allocationId).map(row => row.candidateId)
    : [];
}

/** Rank only as an S13 hint; exact-use suitability, rights and acceptance remain downstream gates. */
export function buildPoolShortlist({index, plan, placementAdvisory = null, maxPerSlot = 3} = {}) {
  if (!index || index.schemaVersion !== POOL_INDEX_SCHEMA_ID || index.flowId !== FLOW_IDS.POOL_FIRST) throw new TypeError("pool-first index required for pool shortlist");
  if (computePoolIndexSha256(index) !== index.poolIndexSha256) throw new Error("pool index hash is stale or tampered");
  if (!Number.isInteger(maxPerSlot) || maxPerSlot < 1 || maxPerSlot > MAX_POOL_CANDIDATES_PER_SLOT) throw new RangeError(`maxPerSlot must be between 1 and ${MAX_POOL_CANDIDATES_PER_SLOT}`);
  if (placementAdvisory && computePlacementHash(placementAdvisory) !== index.placementHash) throw new Error("placement advisory hash does not match the pool index");
  const sourcePlan = plan?.plan ?? plan;
  if (!sourcePlan || sourcePlan.episode !== index.episode || sourcePlan.flowIdentitySha256 !== index.flowIdentitySha256 || sourcePlan.sourcePlanSha256 !== index.sourcePlanSha256 || sourcePlan.coverageEntitiesSha256 !== index.coverageEntitiesSha256) {
    throw new Error("pool shortlist plan identity is stale");
  }
  const byCandidate = new Map();
  for (const slice of index.slices) for (const item of slice.items) {
    const prior = byCandidate.get(item.candidateId);
    if (prior && prior.contentSha256 !== item.contentSha256) throw new Error(`pool index repeats candidate ${item.candidateId} with changed content`);
    if (!prior) byCandidate.set(item.candidateId, item);
  }
  const slots = new Map();
  for (const row of sourcePlan.items || []) {
    const allocationId = row?.allocationId;
    if (typeof allocationId !== "string" || !allocationId.trim()) continue;
    if (!slots.has(allocationId)) slots.set(allocationId, row);
  }
  const items = {};
  const reasoning = {};
  const gaps = [];
  for (const [allocationId, slot] of [...slots.entries()].sort(([a], [b]) => cmp(a, b))) {
    const slotRows = (sourcePlan.items || []).filter(row => row?.allocationId === allocationId);
    const mediaTypes = new Set(slotRows.flatMap(row => [row.mediaType, ...(Array.isArray(row.fallbackMediaTypes) ? row.fallbackMediaTypes : []), ...mediaTypeFallbackLadder(row.mediaType, row)]).filter(Boolean));
    const matches = [...byCandidate.values()].filter(candidate => mediaTypes.has(candidate.mediaType) && candidate.allocationAliases.some(alias => alias.allocationId === allocationId));
    const unavailable = matches.filter(candidate => ["unknown", "stale", "expired", "withdrawn", "unreachable", "rights-blocked"].includes(candidate.rights.status.toLowerCase()));
    // W186 YouTube use is admitted only when the batch-bound trimmed media, yt-dlp metadata,
    // face checks, source-audio policy, and display credit survive their canonical hashes.
    const youtubeUnregistered = matches.filter(candidate => {
      if (candidate.providerId !== "youtube" && candidate.sourceRecordIdentity?.providerId !== "youtube") return false;
      const check = validateRegisteredYoutubeExcerpt(candidate.youtubeExcerptEvidence, {candidateId: candidate.candidateId, contentSha256: candidate.contentSha256});
      return !check.valid || candidate.youtubeExcerptEvidenceSha256 !== candidate.youtubeExcerptEvidence?.evidenceSha256;
    });
    const eligible = matches.filter(candidate => !unavailable.includes(candidate) && !youtubeUnregistered.includes(candidate));
    const advised = new Set(advisoryCandidates(placementAdvisory, allocationId));
    const ranked = eligible.map(candidate => ({
      candidate,
      advisoryRank: advised.has(candidate.candidateId) ? 0 : 1,
      relevance: lexicalScore(slot, candidate),
    })).sort((a, b) => {
      const rank = type => type === "video" ? 0 : type === "image" || type === "document" ? 1 : type === "model3d" ? 2 : 3;
      return a.advisoryRank - b.advisoryRank || rank(a.candidate.mediaType) - rank(b.candidate.mediaType) || b.relevance - a.relevance || cmp(a.candidate.candidateId, b.candidate.candidateId);
    });
    const chosen = ranked.slice(0, maxPerSlot).map(row => ({
      candidateId: row.candidate.candidateId,
      poolItemId: row.candidate.poolItemId,
      contentSha256: row.candidate.contentSha256,
      ...(row.candidate.youtubeExcerptEvidence ? {youtubeExcerptEvidence: structuredClone(row.candidate.youtubeExcerptEvidence), youtubeExcerptEvidenceSha256: row.candidate.youtubeExcerptEvidenceSha256} : {}),
      mediaType: row.candidate.mediaType,
      fillRung: row.candidate.mediaType === "video" ? "real-footage" : ["image", "document", "map"].includes(row.candidate.mediaType) ? "reviewed-still" : "catalog-treatment",
      rightsSnapshotSha256: row.candidate.rights.snapshotSha256,
      relevance: row.relevance,
      placementHint: row.advisoryRank === 0,
      mayAccept: false,
    }));
    items[allocationId] = chosen;
    reasoning[allocationId] = ranked.slice(0, chosen.length).map(row => ({candidateId: row.candidate.candidateId, relevance: row.relevance, placementHint: row.advisoryRank === 0, tagStatus: row.candidate.descriptiveTags.status}));
    if (!chosen.length) gaps.push({
      allocationId,
      reason: youtubeUnregistered.length ? "youtube-requires-w186-excerpt-registration" : matches.length ? "rights-blocked" : "true-empty",
      unavailableCandidateIds: unavailable.map(row => row.candidateId).sort(cmp),
      ...(youtubeUnregistered.length ? {youtubeCandidateIds: youtubeUnregistered.map(row => row.candidateId).sort(cmp)} : {}),
    });
  }
  const shortlist = {
    schemaVersion: "pool-shortlist.v1",
    flowId: FLOW_IDS.POOL_FIRST,
    episode: index.episode,
    flowIdentitySha256: index.flowIdentitySha256,
    sourcePlanSha256: index.sourcePlanSha256,
    coverageEntitiesSha256: index.coverageEntitiesSha256,
    libraryIndexSha256: index.libraryIndexSha256,
    poolHash: index.poolHash,
    poolIndexSha256: index.poolIndexSha256,
    rightsSnapshotSha256: index.rightsSnapshotSha256,
    placementHash: index.placementHash,
    maxCandidatesPerSlot: maxPerSlot,
    items,
    reasoning,
    gaps,
  };
  shortlist.shortlistHash = computePoolShortlistSha256(shortlist);
  return shortlist;
}

/** Canonical companion document so overflow remains independently inspectable and hash-bound. */
export function buildPoolOverflowArtifact(index) {
  if (!index || index.schemaVersion !== POOL_INDEX_SCHEMA_ID) throw new TypeError("pool index required for overflow artifact");
  const overflow = {
    schemaVersion: "pool-overflow.v1",
    flowId: index.flowId,
    episode: index.episode,
    flowIdentitySha256: index.flowIdentitySha256,
    sourcePlanSha256: index.sourcePlanSha256,
    coverageEntitiesSha256: index.coverageEntitiesSha256,
    rightsSnapshotSha256: index.rightsSnapshotSha256,
    poolHash: index.poolHash,
    placementHash: index.placementHash,
    overflowGaps: structuredClone(index.overflowGaps),
  };
  overflow.overflowGapsSha256 = hashCanonical(overflow.overflowGaps);
  return overflow;
}

function artifactIsCurrent(artifact, required, binding) {
  return artifact?.poolItemId === required.poolItemId && artifact.candidateId === required.candidateId
    && artifact.contentSha256 === required.contentSha256 && artifact.rightsSnapshotSha256 === binding.rightsSnapshotSha256
    && artifact.placementHash === binding.placementHash && artifact.readable === true && SHA256.test(String(artifact.artifactSha256 || ""))
    && artifact.youtubeExcerptEvidenceSha256 === required.youtubeExcerptEvidenceSha256
    && artifact.reviewMediaSha256 === required.reviewMediaSha256
    && artifact.inlineYoutubeExcerptAvailable === required.inlineYoutubeExcerptAvailable;
}

/** Reuse only unchanged S14 preview identities and return exact missing/changed materialization requests. */
export function buildPoolReviewArtifactPlan({shortlistResult, artifacts = [], priorManifest = null} = {}) {
  const shortlist = shortlistResult?.shortlist ?? shortlistResult;
  const index = shortlistResult?.poolIndex;
  if (!index || shortlist?.flowId !== FLOW_IDS.POOL_FIRST) throw new TypeError("S14 pool path requires the current S13 pool index and shortlist");
  if (computePoolIndexSha256(index) !== index.poolIndexSha256) throw new Error("S14 pool index hash is stale or tampered");
  if (computePoolShortlistSha256(shortlist) !== shortlist.shortlistHash) throw new Error("S14 pool shortlist hash is stale or tampered");
  const binding = {
    flowIdentitySha256: index.flowIdentitySha256,
    poolHash: index.poolHash,
    rightsSnapshotSha256: index.rightsSnapshotSha256,
    placementHash: index.placementHash,
  };
  for (const field of ["flowIdentitySha256", "poolHash", "rightsSnapshotSha256", "placementHash", "poolIndexSha256"]) {
    if (shortlist[field] !== index[field]) throw new Error(`S14 shortlist ${field} is stale or mismatched`);
  }
  const byPoolItem = new Map(index.slices.flatMap(slice => slice.items).map(item => [item.poolItemId, item]));
  const requiredById = new Map();
  for (const row of Object.values(shortlist.items || {}).flat()) {
    const item = byPoolItem.get(row.poolItemId);
    if (!item || item.candidateId !== row.candidateId || item.contentSha256 !== row.contentSha256 || item.rights.snapshotSha256 !== row.rightsSnapshotSha256) {
      throw new Error(`S14 shortlist candidate ${row.candidateId} is absent or stale in the pool index`);
    }
    const evidence = item.youtubeExcerptEvidence;
    const required = {
      poolItemId: item.poolItemId,
      candidateId: item.candidateId,
      contentSha256: item.contentSha256,
      ...(evidence ? {
        youtubeExcerptEvidenceSha256: evidence.evidenceSha256,
        reviewMediaSha256: evidence.trimmedSegment.mediaSha256,
        inlineYoutubeExcerptAvailable: true,
      } : {}),
    };
    const prior = requiredById.get(required.poolItemId);
    if (prior && hashCanonical(prior) !== hashCanonical(required)) throw new Error(`S14 pool shortlist repeats ${required.poolItemId} with conflicting evidence`);
    requiredById.set(required.poolItemId, required);
  }
  const required = [...requiredById.values()].sort((a, b) => cmp(a.poolItemId, b.poolItemId));
  const supplied = new Map((Array.isArray(artifacts) ? artifacts : []).map(row => [row?.poolItemId, row]));
  if (supplied.size !== (Array.isArray(artifacts) ? artifacts.length : 0) || [...supplied.keys()].some(key => !required.some(row => row.poolItemId === key))) {
    throw new Error("S14 supplied pool artifacts contain duplicate or unrequested poolItemIds");
  }
  const priorRows = Array.isArray(priorManifest?.artifacts) ? priorManifest.artifacts : [];
  const priorCurrent = priorManifest?.poolHash === binding.poolHash && priorManifest?.rightsSnapshotSha256 === binding.rightsSnapshotSha256 && priorManifest?.placementHash === binding.placementHash && priorManifest?.flowIdentitySha256 === binding.flowIdentitySha256;
  const missing = [];
  const current = [];
  const reused = [];
  for (const row of required) {
    const candidate = {...row, rightsSnapshotSha256: binding.rightsSnapshotSha256, placementHash: binding.placementHash};
    const fresh = supplied.get(row.poolItemId);
    if (fresh && artifactIsCurrent(fresh, candidate, binding)) {
      current.push({...candidate, artifactSha256: fresh.artifactSha256, kind: fresh.kind || "preview", readable: true});
      continue;
    }
    const prior = priorCurrent ? priorRows.find(entry => entry?.poolItemId === row.poolItemId) : null;
    if (prior && artifactIsCurrent(prior, candidate, binding)) {
      current.push({...candidate, artifactSha256: prior.artifactSha256, kind: prior.kind || "preview", readable: true});
      reused.push(row.poolItemId);
      continue;
    }
    missing.push({...candidate, requiredArtifacts: ["preview", "contact-strip-or-waveform", ...(candidate.youtubeExcerptEvidenceSha256 ? ["inline-youtube-review-excerpt"] : [])]});
  }
  const manifest = {
    schemaVersion: 1,
    flowId: FLOW_IDS.POOL_FIRST,
    episode: index.episode,
    flowIdentitySha256: binding.flowIdentitySha256,
    sourcePlanSha256: index.sourcePlanSha256,
    coverageEntitiesSha256: index.coverageEntitiesSha256,
    poolIndexSha256: index.poolIndexSha256,
    shortlistHash: shortlist.shortlistHash,
    poolHash: binding.poolHash,
    rightsSnapshotSha256: binding.rightsSnapshotSha256,
    placementHash: binding.placementHash,
    artifacts: current,
    reusedPoolItemIds: reused.sort(cmp),
  };
  manifest.artifactManifestHash = hashCanonical(manifest);
  return {manifest, materializationRequests: missing, reusablePoolItemIds: manifest.reusedPoolItemIds};
}

export function validatePoolOverflow(overflow) {
  if (!overflow || overflow.schemaVersion !== "pool-overflow.v1" || overflow.flowId !== FLOW_IDS.POOL_FIRST) throw new TypeError("pool overflow artifact header is invalid");
  sha(overflow.poolHash, "overflow.poolHash");
  sha(overflow.overflowGapsSha256, "overflow.overflowGapsSha256");
  if (!Array.isArray(overflow.overflowGaps)) throw new TypeError("overflowGaps must be an array");
  if (hashCanonical(overflow.overflowGaps) !== overflow.overflowGapsSha256) throw new Error("overflowGapsSha256 is stale");
  for (const gap of overflow.overflowGaps) {
    if (!OVERFLOW_REASONS.includes(gap.reason) || gap.ordering !== OVERFLOW_CANDIDATE_ORDERING || !Array.isArray(gap.includedCandidateIds) || !Array.isArray(gap.omittedCandidateIds)) throw new Error("pool overflow gap is malformed");
  }
  return true;
}
