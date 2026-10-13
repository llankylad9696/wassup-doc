import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {candidateBatchPoolBinding} from "./batch_hash.mjs";
import {mediaTypeFallbackLadder} from "./sourcing_policy.mjs";
import {compactProviderQuery, poolSearchTierPolicy, providerFitsContentClass, providerTierRankFor} from "./sourcing_query_planner.mjs";
import {providerAdapterFingerprint} from "./provider_clients.mjs";
import {buildReuseIdentityFromPaths} from "./reuse_identity.mjs";
import {
  EMPTY_PLACEMENT_HASH,
  FLOW_IDS,
  MAX_ITEMS_PER_REQUEST,
  OVERFLOW_CANDIDATE_ORDERING,
  SLICE_ORDERING,
  computePoolHash,
  computeSliceSha256,
  hashCanonical,
  resolveMediaFlow,
} from "./media_flow_identity.mjs";

const SHA256 = /^[a-f0-9]{64}$/;
const NOOP_CHECKPOINT = () => {};
// W208 checkpoints predate per-job adapter identities. Only these five providers changed
// acquisition semantics in W209; legacy rows for every other provider remain reusable.
const LEGACY_ADAPTER_CHANGED_PROVIDERS = new Set(["wikimedia", "internet-archive", "dpla", "commons-agency", "europeana"]);
const PROJECTION_FIELDS = Object.freeze([
  "flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256",
  "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256",
]);
const cmp = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const uniqueSorted = values => [...new Set(values)].sort(cmp);
const sha = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const adapterIdentity = providerId => {
  try { return providerAdapterFingerprint(providerId); }
  catch { return sha(`unregistered-provider:${providerId}`); }
};

function providerRequestIdentity(job) {
  const sourceSlot = job.sourceSlot || {};
  const providerOptions = job.providerId === "youtube"
    ? {youtubeMaxDurationSec: Number(sourceSlot.youtubeMaxDurationSec || 0)}
    : ["pexels", "unsplash"].includes(job.providerId)
      ? {orientation: String(sourceSlot.orientation || "landscape")}
      : job.providerId === "brandfetch"
        ? {domain: String(sourceSlot.domain || sourceSlot.brandDomain || job.query || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")}
        : {};
  return hashCanonical({
    providerId: job.providerId,
    adapterFingerprint: job.adapterFingerprint,
    query: normalizedSearchText(job.query).toLowerCase(),
    mediaType: job.mediaType,
    searchMediaType: job.searchMediaType || job.mediaType,
    page: Number(job.page || 1),
    limit: Number(job.maxResults),
    queryKind: job.queryKind || null,
    operation: job.operation || null,
    endpoint: job.endpoint || null,
    providerOptions,
  });
}

function requireText(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${label} must be non-empty text`);
  return value.trim();
}

function requireHash(value, label) {
  if (!SHA256.test(String(value || ""))) throw new TypeError(`${label} must be lowercase SHA-256 hex`);
  return value;
}

function flowSelection(plan, {offlineDryRun = false} = {}) {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) throw new TypeError("S12 requires a media plan object");
  const selection = Object.hasOwn(plan, "flowId")
    ? resolveMediaFlow({requestedFlowId: plan.flowId, offlineDryRun})
    : resolveMediaFlow({offlineDryRun});
  if (!selection.ok) {
    const error = new Error(selection.reason.message);
    error.code = selection.code;
    error.reason = selection.reason;
    throw error;
  }
  return selection;
}

/** Resolve the frozen S12 flow. Omitted flow identity remains the exact legacy route. */
export function selectS12Flow(plan, options) {
  return flowSelection(plan, options).flowId;
}

/** Route through the existing legacy producer unless pool-first was explicitly selected. */
export async function dispatchS12CandidateFlow({plan, legacy, pool} = {}) {
  if (typeof legacy !== "function" || typeof pool !== "function") throw new TypeError("S12 requires both candidate-flow handlers");
  const flowId = selectS12Flow(plan);
  return flowId === FLOW_IDS.LEGACY ? legacy() : pool();
}

function sourcePlanFor(plan) {
  const source = structuredClone(plan);
  for (const field of PROJECTION_FIELDS) delete source[field];
  source.flowId = FLOW_IDS.POOL_FIRST;
  return source;
}

/** Validate the deterministic W102 projection without changing the W101 selector. */
export function validatePoolPlan(plan) {
  if (!plan || plan.flowId !== FLOW_IDS.POOL_FIRST) throw new Error("pool-first S12 requires an explicitly pool-first S09 plan");
  if (!/^EP\d{3}$/i.test(String(plan.episode || ""))) throw new Error("pool-first S12 requires the active episode identity from the plan");
  for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageEntitiesSha256"]) requireHash(plan[field], `plan.${field}`);
  if (!Number.isInteger(plan.coverageProjectionVersion) || plan.coverageProjectionVersion < 1) throw new Error("pool-first S12 requires a positive coverageProjectionVersion");
  if (!Array.isArray(plan.items) || plan.items.length === 0) throw new Error("pool-first S12 requires the retained schema-v3 slot items");
  if (!Array.isArray(plan.coverageEntities) || plan.coverageEntities.length === 0) throw new Error("pool-first S12 requires coverageEntities");
  if (hashCanonical(plan.coverageEntities) !== plan.coverageEntitiesSha256) throw new Error("pool-first S12 coverageEntitiesSha256 is stale");
  if (hashCanonical(sourcePlanFor(plan)) !== plan.sourcePlanSha256) throw new Error("pool-first S12 sourcePlanSha256 is stale");

  const slotByAllocation = new Map();
  for (const item of plan.items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("pool-first S12 found a malformed schema-v3 slot");
    const allocationId = requireText(item.allocationId, "slot.allocationId");
    if (!slotByAllocation.has(allocationId)) slotByAllocation.set(allocationId, []);
    slotByAllocation.get(allocationId).push(item);
  }
  const seenEntities = new Set();
  let priorEntityId = null;
  for (const entity of plan.coverageEntities) {
    const entityId = requireText(entity?.entityId, "coverageEntities.entityId");
    if (seenEntities.has(entityId)) throw new Error(`duplicate coverage entity ${entityId}`);
    if (priorEntityId !== null && entityId <= priorEntityId) throw new Error("coverageEntities must be sorted by entityId");
    seenEntities.add(entityId);
    priorEntityId = entityId;
    if (!Array.isArray(entity.allocationIds) || entity.allocationIds.length === 0) throw new Error(`coverage entity ${entityId} has no allocation aliases`);
    if (new Set(entity.allocationIds).size !== entity.allocationIds.length) throw new Error(`coverage entity ${entityId} repeats an allocation alias`);
    for (const allocationId of entity.allocationIds) if (!slotByAllocation.has(allocationId)) throw new Error(`coverage entity ${entityId} references unknown allocation ${allocationId}`);
  }
  return {slotByAllocation, entitiesById: new Map(plan.coverageEntities.map(entity => [entity.entityId, entity]))};
}

/** Produce a metadata-only seed inventory; S12 itself owns pool acquisition. */
export function createPoolCoverageInventory(plan) {
  validatePoolPlan(plan);
  const entities = Object.fromEntries(plan.coverageEntities.map(entity => [entity.entityId, {
    entityId: entity.entityId,
    type: entity.type,
    normalizedLabel: entity.normalizedLabel,
    priority: entity.priority,
    evidenceClass: entity.evidenceClass,
    sourceIds: [...entity.sourceIds],
    claimIds: [...entity.claimIds],
    beatIds: [...entity.beatIds],
    allocationIds: [...entity.allocationIds],
  }]));
  return {
    schemaVersion: 2,
    episode: plan.episode,
    flowId: FLOW_IDS.POOL_FIRST,
    flowIdentitySha256: plan.flowIdentitySha256,
    sourcePlanSha256: plan.sourcePlanSha256,
    sourceLedgerSha256: plan.sourceLedgerSha256,
    coverageEntitiesSha256: plan.coverageEntitiesSha256,
    entities,
  };
}

function normalizedSearchText(value) {
  return String(value || "").normalize("NFKC").replace(/\s+/g, " ").trim();
}

export function normalizePoolProviderQuery(row, pass) {
  if (!row || typeof row !== "object") throw new TypeError("provider query shaper returned a malformed row");
  const rawQuery = requireText(row.query, "provider query");
  // Coverage entity labels are bookkeeping (often a chapter/slot title), not search terms.
  // Query shaping belongs to the provider planner; preserve its short query apart from spoken-
  // number normalization and whitespace cleanup.
  const query = requireText(normalizedSearchText(compactProviderQuery(rawQuery, 6)), "normalized provider query");
  const queryPass = Number(row.queryPass ?? pass.pass);
  if (!Number.isInteger(queryPass) || queryPass < 1) throw new TypeError("provider query pass must be a positive integer");
  const queryRole = requireText(row.queryRole || pass.role, "provider query role");
  return {...row, query, queryPass, queryRole};
}

function sourceQueries(provider, slot, pass, queryJobsForSlot) {
  const rows = queryJobsForSlot
    ? queryJobsForSlot(provider, slot, pass)
    : (pass.queries || []).map(query => ({query, queryPass: pass.pass, queryRole: pass.role}));
  if (!Array.isArray(rows)) throw new TypeError("provider query shaper must return an array");
  return rows.map(row => normalizePoolProviderQuery(row, pass));
}

export function poolOutputMediaType(mediaType) {
  return new Set(["map", "document"]).has(mediaType) ? "image" : mediaType;
}

/** Build sorted entity/media/provider/pass requests and retain each originating allocation. */
export function buildPoolSearchJobs({plan, providersFor, queryJobsForSlot, isApiSlot = () => true, maxResults = 80, adapterFingerprintFor = adapterIdentity, summaryOnly = false} = {}) {
  const {slotByAllocation} = validatePoolPlan(plan);
  if (typeof providersFor !== "function") throw new TypeError("pool-first S12 requires a provider resolver");
  const tierPolicy = poolSearchTierPolicy();
  const itemLimit = Number(maxResults);
  if (!Number.isInteger(itemLimit) || itemLimit < 1 || itemLimit > MAX_ITEMS_PER_REQUEST) throw new RangeError(`pool-first request limit must be between 1 and ${MAX_ITEMS_PER_REQUEST}`);

  const matrix = new Map();
  for (const entity of plan.coverageEntities) {
    const linkedSlots = entity.allocationIds.flatMap(allocationId => slotByAllocation.get(allocationId) || []).filter(isApiSlot);
    if (!linkedSlots.length) continue;
    const mediaTypes = uniqueSorted(linkedSlots.flatMap(slot => {
      const primary = requireText(slot.mediaType, `slot ${slot.name || slot.allocationId}.mediaType`);
      return [primary, ...mediaTypeFallbackLadder(primary, slot)];
    }));
    for (const mediaType of mediaTypes) {
      // Document providers return a visual page or document preview. Keep the search
      // endpoint typed as `document` for query planning, while the candidate pool and
      // downstream review stages consume its preview as an image.
      const outputMediaType = poolOutputMediaType(mediaType);
      if (!new Set(["image", "video", "map", "model3d", "document"]).has(mediaType)) throw new Error(`pool-first S12 has no core harvest adapter for media type ${mediaType}`);
      const slots = linkedSlots.filter(slot => slot.mediaType === mediaType || mediaTypeFallbackLadder(slot.mediaType, slot).includes(mediaType))
        .map(slot => ({...slot, __sourceMediaType: slot.mediaType, mediaType}))
        .sort((a, b) => cmp(a.name || a.allocationId, b.name || b.allocationId));
      const providers = providersFor({entity, mediaType, slots});
      if (!Array.isArray(providers) || providers.length === 0) throw new Error(`pool-first S12 has no preflight-authorized provider for ${entity.entityId}/${mediaType}`);
      const providerMap = new Map();
      const mediaCompatible = new Map();
      for (const provider of providers) {
        const providerId = requireText(provider?.id, "provider.id");
        const capabilities = provider.capabilities || [];
        if (capabilities.length && !capabilities.includes(mediaType)) continue;
        if (!mediaCompatible.has(providerId)) mediaCompatible.set(providerId, provider);
        if (!slots.some(slot => providerFitsContentClass(providerId, {...slot, mediaType}, {declaredProfile: provider.capabilityProfile || null}))) continue;
        if (providerMap.has(providerId)) continue;
        providerMap.set(providerId, provider);
      }
      // Profile routing never leaves an entity without providers: fall back to every media-compatible provider.
      if (providerMap.size === 0) for (const [providerId, provider] of mediaCompatible) providerMap.set(providerId, provider);
      if (providerMap.size === 0) throw new Error(`pool-first S12 has no media-compatible provider for ${entity.entityId}/${mediaType}`);

      const passMap = new Map();
      for (const slot of slots) {
        if (!Array.isArray(slot.searchPasses) || slot.searchPasses.length === 0) throw new Error(`pool-first slot ${slot.name || slot.allocationId} has no searchPasses`);
        for (const pass of slot.searchPasses) {
          if (!pass || !Number.isInteger(Number(pass.pass)) || Number(pass.pass) < 1 || !Array.isArray(pass.queries) || !pass.queries.length) {
            throw new Error(`pool-first slot ${slot.name || slot.allocationId} has a malformed search pass`);
          }
          const passId = String(Number(pass.pass));
          const role = requireText(pass.role, "search pass role");
          const passRoleKey = `${passId}\0${role}`;
          if (!passMap.has(passRoleKey)) passMap.set(passRoleKey, {pass: Number(pass.pass), role, slots: []});
          const aggregate = passMap.get(passRoleKey);
          aggregate.slots.push(slot);
        }
      }

      const orderedProviders = [...providerMap.values()];
      for (const provider of orderedProviders) {
        for (const pass of [...passMap.values()].sort((a, b) => a.pass - b.pass)) {
          for (const slot of [...new Set(pass.slots)].sort((a, b) => cmp(a.name || a.allocationId, b.name || b.allocationId))) {
            const slotForQueries = {...slot, __coverageEntityLabel: entity.normalizedLabel};
            const slotPass = slot.searchPasses.find(row => Number(row.pass) === pass.pass && row.role === pass.role);
            if (!slotPass) throw new Error(`pool-first pass aggregation lost ${pass.role} for ${slot.name || slot.allocationId}/${pass.pass}`);
            const providerRank = providerTierRankFor(provider.id, slotForQueries, {declaredProfile: provider.capabilityProfile || null});
            const providerFits = providerFitsContentClass(provider.id, slotForQueries, {declaredProfile: provider.capabilityProfile || null});
            for (const query of sourceQueries(provider, slotForQueries, slotPass, queryJobsForSlot)) {
              const resultLimit = Number(query.resultLimit || itemLimit);
              const queryStage = Math.max(1, Number(query.queryStage ?? query.queryPass ?? pass.pass) || pass.pass);
              const bestFit = providerFits && providerRank <= tierPolicy.bestFitProviderRankMax;
              const firstChoice = queryStage <= tierPolicy.firstChoiceQueryStageMax;
              const descriptor = {
                entityId: entity.entityId,
                mediaType: outputMediaType,
                searchMediaType: mediaType,
                providerId: provider.id,
                passId: String(query.queryPass),
                queryRole: query.queryRole,
                query: query.query,
                ...(!summaryOnly ? {adapterFingerprint: adapterFingerprintFor(provider.id)} : {}),
                queryKind: query.queryKind || null,
                operation: query.operation || null,
                endpoint: query.endpoint || null,
                originAllocationId: slot.allocationId,
                plannerTier: bestFit ? (firstChoice ? 1 : 2) : (providerFits && firstChoice ? 2 : 3),
              };
              const queryHash = hashCanonical({
                entityId: descriptor.entityId,
                mediaType: descriptor.mediaType,
                searchMediaType: descriptor.searchMediaType,
                providerId: descriptor.providerId,
                passId: descriptor.passId,
                queryRole: descriptor.queryRole,
                query: descriptor.query,
                maxResults: resultLimit,
                queryKind: descriptor.queryKind,
                operation: descriptor.operation,
                endpoint: descriptor.endpoint,
              });
              const {originAllocationId, adapterFingerprint, plannerTier, ...dedupeDescriptor} = descriptor;
              const key = hashCanonical({...dedupeDescriptor, queryHash});
              const job = {
                ...descriptor,
                provider,
                adapterFingerprint: adapterFingerprintFor(provider.id),
                sourceSlot: slot,
                originAllocationIds: [slot.allocationId],
                queryHash,
                requestId: key,
                maxResults: resultLimit,
              };
              job.providerRequestKey = providerRequestIdentity(job);
              if (summaryOnly) {
                const {entityId, mediaType, searchMediaType, providerId, plannerTier} = job;
                const prior = matrix.get(key);
                if (prior) prior.plannerTier = Math.min(prior.plannerTier, plannerTier);
                else matrix.set(key, {entityId, mediaType, searchMediaType, providerId, plannerTier, originAllocationId: slot.allocationId});
                continue;
              }
              const prior = matrix.get(key);
              if (prior) {
                prior.originAllocationIds = uniqueSorted([...prior.originAllocationIds, slot.allocationId]);
                prior.plannerTier = Math.min(prior.plannerTier, job.plannerTier);
              }
              else matrix.set(key, job);
            }
          }
        }
      }
    }
  }

  if (summaryOnly) return [...matrix.values()];
  const jobs = [...matrix.values()].map(job => ({
    ...job,
    originAllocationIds: uniqueSorted(job.originAllocationIds),
  })).sort((a, b) => cmp(a.entityId, b.entityId) || cmp(a.mediaType, b.mediaType) || cmp(a.providerId, b.providerId) || cmp(a.passId, b.passId) || cmp(a.queryHash, b.queryHash));
  if (jobs.length === 0) throw new Error("pool-first S12 produced no entity-first provider/pass requests");
  return jobs;
}

function safeCandidate(candidate, job) {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new TypeError(`provider ${job.providerId} returned a malformed candidate`);
  const id = requireText(candidate.id, `provider ${job.providerId} candidate.id`);
  const providerId = requireText(candidate.provider || job.providerId, `candidate ${id}.provider`);
  if (providerId !== job.providerId) throw new Error(`provider result ${id} has mismatched provider identity`);
  const mediaType = requireText(candidate.mediaType || job.mediaType, `candidate ${id}.mediaType`);
  if (mediaType !== job.mediaType) throw new Error(`provider result ${id} has mismatched media type`);
  const result = {};
  for (const field of [
    "id", "provider", "providerId", "providerAssetId", "sourceUrl", "title", "description", "mediaType", "format", "assetType",
    "sizeBytes", "polygonCount", "hints", "providerMetadata", "previewUrl", "downloadUrl", "recordUrl", "creator", "date",
    "width", "height", "duration", "rawRights", "license", "rightsStatus", "attribution", "rights", "downloadLocation",
    "relevanceQueryTerms", "relevanceMatchedTerms", "relevanceNormalizedMatches", "relevanceTermCount", "relevanceMatchedTermCount",
    "relevanceCoverage", "relevanceScore", "relevanceWarning",
    "youtubeExcerptEvidence",
  ]) {
    if (Object.hasOwn(candidate, field)) result[field] = candidate[field];
  }
  result.id = id;
  result.provider = providerId;
  result.providerId = String(candidate.providerId || id.slice(providerId.length + 1));
  result.mediaType = mediaType;
  if (!Object.hasOwn(result, "recordUrl")) {
    throw Object.assign(new Error("candidate record URL is missing"), {code: "POOL_CANDIDATE_RECORD_URL_REJECTED", candidateId: id});
  }
  {
    try {
      const recordUrl = new URL(requireText(result.recordUrl, `candidate ${id}.recordUrl`));
      if (recordUrl.protocol !== "https:" || recordUrl.username || recordUrl.password)
        throw new Error("record URL must be credential-free HTTPS");
      recordUrl.search = "";
      recordUrl.hash = "";
      result.recordUrl = recordUrl.href;
    } catch {
      throw Object.assign(new Error("candidate record URL is invalid or contains credentials"), {code: "POOL_CANDIDATE_RECORD_URL_REJECTED", candidateId: id});
    }
  }
  result.query = job.query;
  result.queryPass = Number(job.passId);
  result.queryRole = job.queryRole;
  return result;
}

function deferFor(error, job, now) {
  const status = Number(error?.status || error?.response?.status || 0);
  const message = String(error?.message || error || "").toLowerCase();
  const retryAfterMs = Math.max(0, Number(error?.retryAfterMs || 0));
  let deferClass = null;
  if (status === 429 || status === 403 && /rate.?limit|quota/.test(message)) deferClass = "quota";
  else if (status >= 500 || error?.name === "AbortError" || ["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "ECONNREFUSED"].includes(error?.code) || /fetch failed|socket|transport|timed out/.test(message)) deferClass = "transport";
  if (!deferClass) return null;
  return {
    kind: "provider-defer",
    providerId: job.providerId,
    requestId: job.requestId,
    deferClass,
    eligibleAt: new Date(now() + Math.max(retryAfterMs, deferClass === "quota" ? 60_000 : 30_000)).toISOString(),
  };
}

function checkpointPayload(base, completedJobs, deferredJobs, failedJobs, updatedAt, {completedRequests = new Map(), sealedSlices = new Map(), deliveredSlices = new Map(), stoppedAllocations = new Map(), earlyStoppedJobs = new Map(), providerCircuitBreakers = new Map()} = {}) {
  const value = {
    schemaVersion: 1,
    kind: "pool-harvest-checkpoint.v1",
    status: "interrupted-not-usable",
    ...base,
    completedJobs: Object.fromEntries([...completedJobs].sort(([a], [b]) => cmp(a, b))),
    completedRequests: Object.fromEntries([...completedRequests].sort(([a], [b]) => cmp(a, b))),
    deferredJobs: Object.fromEntries([...deferredJobs].sort(([a], [b]) => cmp(a, b))),
    failedJobs: Object.fromEntries([...failedJobs].sort(([a], [b]) => cmp(a, b))),
    sealedSlices: Object.fromEntries([...sealedSlices].sort(([a], [b]) => cmp(a, b))),
    deliveredSlices: Object.fromEntries([...deliveredSlices].sort(([a], [b]) => cmp(a, b))),
    stoppedAllocations: Object.fromEntries([...stoppedAllocations].sort(([a], [b]) => cmp(a, b))),
    earlyStoppedJobs: Object.fromEntries([...earlyStoppedJobs].sort(([a], [b]) => cmp(a, b))),
    providerCircuitBreakers: Object.fromEntries([...providerCircuitBreakers].sort(([a], [b]) => cmp(a, b))),
    updatedAt,
  };
  value.checkpointSha256 = hashCanonical(value);
  return value;
}

function readCheckpoint(priorCheckpoint, identitySha256, jobs, s12ReuseIdentitySha256 = "") {
  if (priorCheckpoint == null) return {completed: new Map(), completedRequests: new Map(), deferred: new Map(), failed: new Map(), sealedSlices: new Map(), deliveredSlices: new Map(), stoppedAllocations: new Map(), earlyStopped: new Map(), providerCircuitBreakers: new Map()};
  if (!priorCheckpoint || priorCheckpoint.schemaVersion !== 1 || priorCheckpoint.kind !== "pool-harvest-checkpoint.v1" ||
      priorCheckpoint.status !== "interrupted-not-usable" || !SHA256.test(String(priorCheckpoint.checkpointSha256 || ""))) {
    throw new Error("pool-first S12 checkpoint is malformed; refusing reuse");
  }
  const {checkpointSha256, ...body} = priorCheckpoint;
  if (hashCanonical(body) !== checkpointSha256) throw new Error("pool-first S12 checkpoint checksum is stale; refusing reuse");
  const currentJobs = new Map(jobs.map(job => [job.requestId, job]));
  const jobsByProviderRequestKey = new Map();
  for (const job of jobs) {
    if (!jobsByProviderRequestKey.has(job.schedulerRequestKey)) jobsByProviderRequestKey.set(job.schedulerRequestKey, []);
    jobsByProviderRequestKey.get(job.schedulerRequestKey).push(job);
  }
  const sameS12Implementation = !s12ReuseIdentitySha256 || priorCheckpoint.s12ReuseIdentitySha256 === s12ReuseIdentitySha256;
  const sameInput = sameS12Implementation && priorCheckpoint.inputIdentitySha256 === identitySha256;
  const readRows = (rows, status, verifyAdapterIdentity = false) => {
    const values = Object.entries(rows || {});
    if (!rows || typeof rows !== "object" || Array.isArray(rows)) throw new Error("pool-first S12 checkpoint request map is malformed");
    const compatible = values.filter(([requestId, row]) => {
      if (!row || row.status !== status) throw new Error("pool-first S12 checkpoint contains a malformed request");
      const current = currentJobs.get(requestId);
      const legacyCompatible = current && !row.adapterFingerprint && !LEGACY_ADAPTER_CHANGED_PROVIDERS.has(current.providerId);
      const requestKeyCompatible = current && (!row.providerRequestKey || row.providerRequestKey === current.providerRequestKey);
      const schedulerKeyCompatible = current && (!row.schedulerRequestKey || row.schedulerRequestKey === current.schedulerRequestKey);
      return Boolean(current && requestKeyCompatible && schedulerKeyCompatible && (!verifyAdapterIdentity || row.adapterFingerprint === current.adapterFingerprint || legacyCompatible));
    });
    return new Map(compatible.map(([requestId, row]) => [requestId, row.adapterFingerprint ? row : {...row, adapterFingerprint: currentJobs.get(requestId).adapterFingerprint}]));
  };
  const completed = sameS12Implementation ? readRows(priorCheckpoint.completedJobs, "complete", true) : new Map();
  const completedRequests = new Map();
  const requestRows = priorCheckpoint.completedRequests ?? {};
  if (!requestRows || typeof requestRows !== "object" || Array.isArray(requestRows)) throw new Error("pool-first S12 checkpoint provider request map is malformed");
  for (const [providerRequestKey, row] of Object.entries(sameS12Implementation ? requestRows : {})) {
    const requestJobs = jobsByProviderRequestKey.get(providerRequestKey);
    const representative = requestJobs?.[0];
    if (!representative || row?.adapterFingerprint !== representative.adapterFingerprint ||
        row?.providerRequestKey !== representative.providerRequestKey || (row.schedulerRequestKey && row.schedulerRequestKey !== representative.schedulerRequestKey)) continue;
    if (!row || row.status !== "complete" || !row.result || !Array.isArray(row.result.candidates) || row.result.candidates.length > MAX_ITEMS_PER_REQUEST ||
        Number(row.result.candidateCount) !== row.result.candidates.length || !Number.isFinite(Number(row.result.totalAvailable)) ||
        !SHA256.test(String(row.resultSha256 || "")) || hashCanonical(row.result) !== row.resultSha256) {
      throw new Error(`pool-first S12 checkpoint provider request ${providerRequestKey} is malformed`);
    }
    for (const candidate of row.result.candidates) {
      safeCandidate(candidate, representative);
      if (!SHA256.test(String(candidate.contentSha256 || ""))) throw new Error(`pool-first S12 checkpoint provider request ${providerRequestKey} has an unbound candidate`);
    }
    completedRequests.set(providerRequestKey, row);
  }
  const deferred = sameS12Implementation ? readRows(priorCheckpoint.deferredJobs, "deferred", true) : new Map();
  const failed = sameS12Implementation ? readRows(priorCheckpoint.failedJobs, "failed", true) : new Map();
  for (const [requestId, row] of failed) {
    if (!row.failure?.proof) continue; // Legacy failure rows are retried; only newly proven outcomes are terminal.
    const {proofSha256, ...proofBody} = row.failure?.proof || {};
    if (row.failure?.requestId !== requestId || proofBody.schemaVersion !== "pool-provider-exhausted.v1" || proofBody.requestId !== requestId || !SHA256.test(String(proofSha256 || "")) || hashCanonical(proofBody) !== proofSha256)
      throw new Error(`pool-first S12 checkpoint exhausted request ${requestId} has no valid failure proof`);
  }
  const earlyStopped = new Map(Object.entries(sameInput ? priorCheckpoint.earlyStoppedJobs || {} : {}).filter(([requestId, row]) => currentJobs.has(requestId) && row?.status === "early-stopped" && row.proof && row.adapterFingerprint === currentJobs.get(requestId).adapterFingerprint));
  for (const key of completed.keys()) if (deferred.has(key) || failed.has(key) || earlyStopped.has(key)) throw new Error("pool-first S12 checkpoint repeats a request outcome");
  for (const key of earlyStopped.keys()) if (deferred.has(key) || failed.has(key)) throw new Error("pool-first S12 checkpoint repeats a request outcome");
  for (const [requestId, row] of deferred) {
    if (!Number.isFinite(Date.parse(row.defer?.eligibleAt || ""))) throw new Error(`pool-first S12 checkpoint defer ${requestId} has no eligibility time`);
  }
  const readHashMap = (rows, label) => {
    if (!rows || typeof rows !== "object" || Array.isArray(rows)) throw new Error(`pool-first S12 checkpoint ${label} is malformed`);
    return new Map(Object.entries(rows));
  };
  const sealedSlices = readHashMap(sameInput ? priorCheckpoint.sealedSlices || {} : {}, "sealed slices");
  for (const [sliceKey, seal] of sealedSlices) {
    const {sealSha256, ...body} = seal || {};
    if (!sliceKey || seal?.sliceKey !== sliceKey || !Array.isArray(seal.requestIds) || !seal.requestIds.length || seal.requestIds.some(requestId => !currentJobs.has(requestId)) || !SHA256.test(String(sealSha256 || "")) || hashCanonical(body) !== sealSha256) throw new Error("pool-first S12 checkpoint has a stale sealed slice");
  }
  for (const [sliceKey, seal] of sealedSlices) {
    if (seal.requestIds.some(requestId => !completed.has(requestId) && !earlyStopped.has(requestId))) sealedSlices.delete(sliceKey);
  }
  const deliveredSlices = readHashMap(sameInput ? priorCheckpoint.deliveredSlices || {} : {}, "delivered slices");
  for (const sliceKey of deliveredSlices.keys()) if (!sealedSlices.has(sliceKey)) deliveredSlices.delete(sliceKey);
  for (const [sliceKey, delivery] of deliveredSlices) {
    const seal = sealedSlices.get(sliceKey);
    if (!seal || delivery?.sealSha256 !== seal.sealSha256 || delivery?.outcomeSha256 !== (delivery?.outcome === null ? null : hashCanonical(delivery?.outcome))) throw new Error("pool-first S12 checkpoint has a stale slice delivery");
  }
  const stoppedAllocations = readHashMap(sameInput ? priorCheckpoint.stoppedAllocations || {} : {}, "stopped allocations");
  for (const [key, proof] of stoppedAllocations) {
    const {proofSha256, ...body} = proof || {};
    const [allocationId, mediaType] = key.split("\0");
    const legacyProof = proof.schemaVersion === "pool-review-quota-stop.v1" && proof.allocationId === allocationId;
    const beatProof = proof.schemaVersion === "pool-review-beat-quota-stop.v1" && typeof proof.beatId === "string" && Array.isArray(proof.allocationIds) && proof.allocationIds.includes(allocationId);
    if (!key.includes("\0") || !SHA256.test(String(proofSha256 || "")) || hashCanonical(body) !== proofSha256 || (!legacyProof && !beatProof) || !key.endsWith(`\0${mediaType}`) || proof.mediaType !== mediaType) throw new Error("pool-first S12 checkpoint has a stale stop-quota proof");
  }
  for (const [requestId, row] of earlyStopped) {
    const {proofSha256, ...body} = row.proof || {};
    if (row.proof.requestId !== requestId || !SHA256.test(String(proofSha256 || "")) || hashCanonical(body) !== proofSha256) throw new Error("pool-first S12 checkpoint has a stale early-stop request proof");
  }
  const providerCircuitBreakers = new Map(Object.entries(priorCheckpoint.providerCircuitBreakers || {}).filter(([providerId, row]) =>
    jobs.some(job => job.providerId === providerId && job.adapterFingerprint === row?.adapterFingerprint)));
  return {
    completed, completedRequests, deferred, failed, sealedSlices, deliveredSlices, stoppedAllocations,
    earlyStopped,
    providerCircuitBreakers,
  };
}

function ensureHash(value, label) {
  if (!SHA256.test(String(value || ""))) throw new Error(`${label} did not produce lowercase SHA-256`);
  return value;
}

async function runSearchRequest(job, {search, hashCandidateContent, priorHashes, hashPromises, now}) {
  const startedAt = new Date(now()).toISOString();
  const startedMs = now();
  const response = await search(job);
  const finishedAt = new Date(now()).toISOString();
  const durationMs = Math.max(0, now() - startedMs);
  if (!response || !Array.isArray(response.candidates) || !Number.isFinite(Number(response.totalAvailable ?? response.candidates.length))) {
    throw Object.assign(new Error("provider returned an invalid normalized result envelope"), {code: "INVALID_PROVIDER_RESPONSE"});
  }
  if (response.candidates.length > MAX_ITEMS_PER_REQUEST) throw Object.assign(new Error("provider response exceeds the frozen per-request candidate cap"), {code: "PROVIDER_RESPONSE_OVER_CAP"});
  const candidates = [];
  const candidateRejections = [];
  const seen = new Set();
  for (const raw of response.candidates) {
    let candidate;
    try { candidate = safeCandidate(raw, job); }
    catch (error) {
      if (error?.code !== "POOL_CANDIDATE_RECORD_URL_REJECTED") throw error;
      candidateRejections.push({candidateIdSha256: hashCanonical(String(error.candidateId || "")), code: error.code, reason: error.message});
      continue;
    }
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    let contentSha256 = priorHashes.get(candidate.id);
    if (!contentSha256) {
      if (typeof hashCandidateContent !== "function") throw Object.assign(new Error(`candidate ${candidate.id} has no byte-hash resolver`), {code: "CONTENT_HASH_RESOLVER_REQUIRED"});
      let pendingHash = hashPromises.get(candidate.id);
      if (!pendingHash) {
        pendingHash = Promise.resolve().then(() => hashCandidateContent(candidate, job)).then(value => {
          const contentSha256 = ensureHash(typeof value === "string" ? value : value?.contentSha256, `candidate ${candidate.id} content hash`);
          priorHashes.set(candidate.id, contentSha256);
          return {contentSha256, youtubeExcerptEvidence: typeof value === "object" ? value.youtubeExcerptEvidence : undefined};
        });
        hashPromises.set(candidate.id, pendingHash);
      }
      const hashResult = await pendingHash;
      contentSha256 = hashResult.contentSha256;
      if (hashResult.youtubeExcerptEvidence) candidate.youtubeExcerptEvidence = hashResult.youtubeExcerptEvidence;
    }
    const {query: _query, queryPass: _queryPass, queryRole: _queryRole, ...sharedCandidate} = candidate;
    candidates.push({...sharedCandidate, contentSha256});
  }
  candidates.sort((a, b) => cmp(a.id, b.id));
  return {
    candidateCount: candidates.length,
    candidates,
    totalAvailable: Number(response.totalAvailable ?? candidates.length),
    responseShape: String(response.responseShape || "normalized"),
    next: response.next || null,
    ...(candidateRejections.length ? {candidateRejections} : {}),
    startedAt, finishedAt, durationMs,
    completedAt: finishedAt,
  };
}

function projectProviderRequestResult(job, result) {
  return {
    status: "complete",
    requestId: job.requestId,
    queryHash: job.queryHash,
    entityId: job.entityId,
    mediaType: job.mediaType,
    providerId: job.providerId,
    passId: job.passId,
    queryRole: job.queryRole,
    query: job.query,
    adapterFingerprint: job.adapterFingerprint,
    providerRequestKey: job.providerRequestKey,
    schedulerRequestKey: job.schedulerRequestKey,
    originAllocationIds: [...job.originAllocationIds],
    totalAvailable: result.totalAvailable,
    responseShape: result.responseShape,
    next: result.next,
    candidateCount: result.candidateCount,
    candidates: result.candidates.map(candidate => ({...candidate, query: job.query, queryPass: Number(job.passId), queryRole: job.queryRole})),
    ...(result.candidateRejections?.length ? {candidateRejections: result.candidateRejections} : {}),
    startedAt: result.startedAt, finishedAt: result.finishedAt, durationMs: result.durationMs,
    completedAt: result.completedAt,
  };
}

function sharedResultFromCompletedJob(row) {
  const candidates = row.candidates.map(candidate => {
    const {query: _query, queryPass: _queryPass, queryRole: _queryRole, ...sharedCandidate} = candidate;
    return sharedCandidate;
  });
  return {
    candidateCount: candidates.length,
    candidates,
    totalAvailable: row.totalAvailable,
    responseShape: row.responseShape,
    next: row.next,
    ...(row.candidateRejections?.length ? {candidateRejections: row.candidateRejections} : {}),
    startedAt: row.startedAt, finishedAt: row.finishedAt, durationMs: row.durationMs,
    completedAt: row.completedAt,
  };
}

function requestIdentity(jobs) {
  return hashCanonical(jobs.map(({requestId, queryHash, providerRequestKey}) => ({requestId, queryHash, providerRequestKey})));
}

function collectProviderPassMatrix(jobs, completed) {
  const groups = new Map();
  for (const job of jobs) {
    const key = JSON.stringify([job.providerId, job.passId]);
    if (!groups.has(key)) groups.set(key, {providerId: job.providerId, passId: job.passId, requests: []});
    const result = completed.get(job.requestId);
    groups.get(key).requests.push({
      requestId: job.requestId,
      entityId: job.entityId,
      mediaType: job.mediaType,
      searchMediaType: job.searchMediaType,
      queryHash: job.queryHash,
      queryRole: job.queryRole,
      originAllocationIds: [...job.originAllocationIds],
      returnedCount: result.candidateCount,
      ...(result.startedAt ? {startedAt: result.startedAt, finishedAt: result.finishedAt, durationMs: result.durationMs} : {}),
      ...(result.candidateRejections?.length ? {candidateRejections: result.candidateRejections} : {}),
      ...(result.failureCode ? {failureCode: result.failureCode} : {}),
      ...(result.status === "early-stopped" ? {status: "early-stopped", earlyStopProof: result.proof} :
        result.status === "provider-exhausted" ? {status: "provider-exhausted", failureProof: result.proof} : {status: "complete"}),
    });
  }
  return [...groups.values()].map(row => ({
    ...row,
    status: "complete",
    requests: row.requests.sort((a, b) => cmp(a.entityId, b.entityId) || cmp(a.searchMediaType || a.mediaType, b.searchMediaType || b.mediaType) || cmp(a.queryHash, b.queryHash)),
    returnedCount: row.requests.reduce((sum, request) => sum + request.returnedCount, 0),
  })).sort((a, b) => cmp(a.providerId, b.providerId) || cmp(a.passId, b.passId));
}

function poolSliceGroupKey(job) {
  return hashCanonical({entityId: job.entityId, mediaType: job.mediaType, plannerTier: Number(job.plannerTier) || 1});
}
function poolTierGroupKey(job) {
  return hashCanonical({entityId: job.entityId, mediaType: job.mediaType});
}

function allocationAliasKey(alias) {
  return JSON.stringify([
    alias.allocationId,
    alias.coverageEntityId,
    alias.beatId,
    alias.queryLineage.map(row => [row.providerId, row.queryHash, row.queryPass, row.queryRole, row.sourceAllocationIds]),
  ]);
}

function sealPoolSlice({sliceKey, sliceJobs, completed, plan, slotByAllocation, inputIdentitySha256}) {
  const {entityMedia, allCandidates} = mergeCandidateRecords(sliceJobs, completed, plan, slotByAllocation);
  const rightsRows = allCandidates.map(candidate => ({candidateId: candidate.id, rightsStatus: String(candidate.rightsStatus || "unknown"), rightsEvidenceSha256: candidate.rightsEvidenceSha256})).sort((a, b) => cmp(a.candidateId, b.candidateId));
  const rightsSnapshotSha256 = hashCanonical({flowIdentitySha256: plan.flowIdentitySha256, rows: rightsRows});
  const {slices, overflowGaps, poolHash} = createPoolSlices({entityMedia, allCandidates, rightsSnapshotSha256, plan});
  const group = sliceJobs[0];
  const body = {
    schemaVersion: 1,
    kind: "pool-harvest-sealed-slice.v1",
    sliceKey,
    inputIdentitySha256,
    entityId: group.entityId,
    mediaType: group.mediaType,
    providerId: group.providerId,
    passId: String(group.passId),
    plannerTier: Number(group.plannerTier) || 1,
    requestIds: sliceJobs.map(job => job.requestId).sort(cmp),
    terminalOutcomes: sliceJobs.map(job => {
      const row = completed.get(job.requestId);
      return row?.status === "provider-exhausted"
        ? {requestId: job.requestId, status: row.status, proof: row.proof}
        : {requestId: job.requestId, status: row?.status || "complete"};
    }).sort((a, b) => cmp(a.requestId, b.requestId)),
    candidates: allCandidates,
    rightsSnapshotSha256,
    slices,
    overflowGaps,
    poolHash,
  };
  return {...body, sealSha256: hashCanonical(body)};
}

function validateSliceReviewOutcome(seal, outcome, stoppedAllocations, minimumPassingCandidates) {
  const rows = Array.isArray(outcome?.passingCandidates) ? outcome.passingCandidates : [];
  const candidates = new Map((seal.candidates || []).map(candidate => [candidate.id, candidate]));
  const byBeat = new Map();
  for (const row of rows) {
    const candidate = candidates.get(row?.candidateId);
    if (!candidate || row.passing !== true || !SHA256.test(String(row.reviewDecisionSha256 || "")) || String(row.reviewedContentSha256 || "").toLowerCase() !== String(candidate.contentSha256 || "").toLowerCase())
      throw new Error("pool slice review outcome must bind a passing decision to exact reviewed content bytes");
    const alias = candidate.allocationAliases.find(item => item.allocationId === row.allocationId);
    if (!alias) throw new Error("pool slice review outcome candidate is not an alias of the claimed allocation");
    const beatId = String(alias.beatId || alias.coverageEntityId || alias.allocationId);
    if (row.beatId !== undefined && row.beatId !== beatId) throw new Error("pool slice review outcome beat does not match the candidate allocation alias");
    if (!byBeat.has(beatId)) byBeat.set(beatId, {passing: new Map(), allocationIds: new Set()});
    const group = byBeat.get(beatId);
    group.allocationIds.add(alias.allocationId);
    group.passing.set(candidate.id, {candidateId: candidate.id, reviewDecisionSha256: row.reviewDecisionSha256, reviewedContentSha256: candidate.contentSha256});
  }
  for (const [beatId, group] of byBeat) {
    const unique = [...group.passing.values()].sort((a, b) => cmp(a.candidateId, b.candidateId));
    if (unique.length < minimumPassingCandidates) continue;
    const mediaType = seal.mediaType;
    for (const candidate of seal.candidates || []) for (const alias of candidate.allocationAliases || []) {
      if (String(alias.beatId || alias.coverageEntityId || alias.allocationId) === beatId) group.allocationIds.add(alias.allocationId);
    }
    const allocationIds = [...group.allocationIds].sort(cmp);
    const proofBody = {schemaVersion: "pool-review-beat-quota-stop.v1", beatId, allocationIds, mediaType, minimumPassingCandidates, passing: unique};
    const proof = {...proofBody, proofSha256: hashCanonical(proofBody)};
    for (const allocationId of allocationIds) stoppedAllocations.set(`${allocationId}\0${mediaType}`, proof);
  }
}

function mergeCandidateRecords(jobs, completed, plan, slotByAllocation) {
  const entityMedia = new Map();
  const candidateMap = new Map();
  const entityById = new Map(plan.coverageEntities.map(entity => [entity.entityId, entity]));
  const passByRequest = new Map(jobs.map(job => [job.requestId, job]));
  for (const job of jobs) {
    const result = completed.get(job.requestId);
    const groupKey = JSON.stringify([job.entityId, job.mediaType]);
    if (!entityMedia.has(groupKey)) entityMedia.set(groupKey, {entityId: job.entityId, mediaType: job.mediaType, candidateIds: new Set(), requests: []});
    const group = entityMedia.get(groupKey);
    group.requests.push(result);
    for (const row of result.candidates) {
      const existing = candidateMap.get(row.id);
      const metadataHash = hashCanonical({
        contentSha256: row.contentSha256,
        youtubeExcerptEvidenceSha256: row.youtubeExcerptEvidence?.evidenceSha256 || null,
        provider: row.provider,
        providerId: row.providerId,
        mediaType: row.mediaType,
        recordUrl: row.recordUrl || "",
        rawRights: row.rawRights || "",
        license: row.license || "",
        rightsStatus: row.rightsStatus || "unknown",
        rights: row.rights || null,
        attribution: row.attribution || "",
      });
      if (existing && existing.metadataHash !== metadataHash) throw new Error(`candidate ${row.id} changed content or rights identity between provider passes`);
      if (!existing) candidateMap.set(row.id, {candidate: row, metadataHash, lineage: [], entityMediaKeys: new Set()});
      const stored = candidateMap.get(row.id);
      stored.lineage.push({
        requestId: job.requestId,
        entityId: job.entityId,
        mediaType: job.mediaType,
        providerId: job.providerId,
        queryHash: job.queryHash,
        queryPass: Number(job.passId),
        queryRole: job.queryRole,
        originAllocationIds: [...job.originAllocationIds],
      });
      stored.entityMediaKeys.add(groupKey);
      group.candidateIds.add(row.id);
    }
  }

  const allCandidates = [...candidateMap.entries()].sort(([a], [b]) => cmp(a, b)).map(([id, stored]) => {
    const lineage = stored.lineage.sort((a, b) => cmp(a.entityId, b.entityId) || cmp(a.mediaType, b.mediaType) || cmp(a.providerId, b.providerId) || a.queryPass - b.queryPass || cmp(a.queryHash, b.queryHash));
    const aliases = [];
    for (const key of [...stored.entityMediaKeys].sort(cmp)) {
      const [entityId, mediaType] = JSON.parse(key);
      const entity = entityById.get(entityId);
      if (!entity) throw new Error(`candidate ${id} references unknown coverage entity ${entityId}`);
      const relevantLineage = lineage.filter(row => row.entityId === entityId && row.mediaType === mediaType);
      const lineageByOriginAllocation = new Map();
      for (const row of relevantLineage) for (const originAllocationId of row.originAllocationIds) {
        if (!lineageByOriginAllocation.has(originAllocationId)) lineageByOriginAllocation.set(originAllocationId, []);
        lineageByOriginAllocation.get(originAllocationId).push(row);
      }
      const sharedLineage = relevantLineage.slice(0, 1);
      for (const allocationId of entity.allocationIds) {
        for (const slot of slotByAllocation.get(allocationId) || []) {
          if ((slot.mediaType !== mediaType && !mediaTypeFallbackLadder(slot.mediaType, slot).includes(mediaType)) || !Number.isFinite(Number(slot.rung))) continue;
          const aliasLineage = lineageByOriginAllocation.get(allocationId) || sharedLineage;
          aliases.push({
            allocationId,
            coverageEntityId: entityId,
            beatId: slot.scriptBeatId || slot.beatId,
            queryLineage: aliasLineage.map(row => ({
              providerId: row.providerId,
              queryHash: row.queryHash,
              queryPass: row.queryPass,
              queryRole: row.queryRole,
              sourceAllocationIds: row.originAllocationIds,
            })),
          });
        }
      }
    }
    const uniqueAliases = new Map(aliases.map(alias => [allocationAliasKey(alias), alias]));
    const rightsEvidenceSha256 = hashCanonical({
      candidateId: id,
      providerId: stored.candidate.provider,
      providerItemId: stored.candidate.providerId,
      recordUrl: stored.candidate.recordUrl || "",
      rawRights: stored.candidate.rawRights || "",
      license: stored.candidate.license || "",
      rightsStatus: stored.candidate.rightsStatus || "unknown",
      rights: stored.candidate.rights || null,
      attribution: stored.candidate.attribution || "",
    });
    return {
      ...stored.candidate,
      contentSha256: stored.candidate.contentSha256,
      rightsEvidenceSha256,
      allocationAliases: [...uniqueAliases.values()].sort((a, b) => cmp(a.allocationId, b.allocationId) || cmp(a.coverageEntityId, b.coverageEntityId)),
      queryLineage: lineage,
      coverageEntityIds: uniqueSorted(lineage.map(row => row.entityId)),
    };
  });
  return {entityMedia, allCandidates, passByRequest};
}

function createPoolSlices({entityMedia, allCandidates, rightsSnapshotSha256, plan}) {
  const byId = new Map(allCandidates.map(candidate => [candidate.id, candidate]));
  const slices = [];
  const overflowGaps = [];
  const orderedGroups = [...entityMedia.values()].sort((a, b) => cmp(a.entityId, b.entityId) || cmp(a.mediaType, b.mediaType));
  for (const group of orderedGroups) {
    const rows = [...group.candidateIds].map(id => {
      const candidate = byId.get(id);
      return {
        candidate,
        orderingKey: hashCanonical({entityId: group.entityId, mediaType: group.mediaType, candidateId: candidate.id, contentSha256: candidate.contentSha256}),
      };
    }).sort((a, b) => cmp(a.orderingKey, b.orderingKey)).map(row => row.candidate);
    if (rows.length === 0) {
      const requests = group.requests.map(row => ({requestId: row.requestId, candidateCount: row.candidateCount})).sort((a, b) => cmp(a.requestId, b.requestId));
      overflowGaps.push({
        entityId: group.entityId,
        mediaType: group.mediaType,
        inputPoolSha256: hashCanonical({flowIdentitySha256: plan.flowIdentitySha256, sourcePlanSha256: plan.sourcePlanSha256, coverageEntitiesSha256: plan.coverageEntitiesSha256, requests}),
        includedCandidateIds: [],
        omittedCandidateIds: [],
        ordering: OVERFLOW_CANDIDATE_ORDERING,
        reason: "true-empty",
        nextFrontier: {frontierId: `none:${group.entityId}:${group.mediaType}`, kind: "none"},
      });
      continue;
    }
    const items = rows.map(candidate => ({
      poolItemId: hashCanonical({entityId: group.entityId, mediaType: group.mediaType, candidateId: candidate.id, contentSha256: candidate.contentSha256}),
      candidateId: candidate.id,
      contentSha256: candidate.contentSha256,
      ...(candidate.youtubeExcerptEvidence ? {youtubeExcerptEvidenceSha256: candidate.youtubeExcerptEvidence.evidenceSha256} : {}),
      rightsStatus: String(candidate.rightsStatus || "unknown"),
      rightsEvidenceSha256: candidate.rightsEvidenceSha256,
      rightsSnapshotSha256,
    })).sort((a, b) => cmp(a.poolItemId, b.poolItemId));
    for (let offset = 0; offset < items.length; offset += MAX_ITEMS_PER_REQUEST) {
      const page = items.slice(offset, offset + MAX_ITEMS_PER_REQUEST);
      const sliceId = `${group.mediaType}-${String(Math.floor(offset / MAX_ITEMS_PER_REQUEST) + 1).padStart(4, "0")}`;
      slices.push({
        entityId: group.entityId,
        sliceId,
        ordering: SLICE_ORDERING,
        items: page,
        itemCount: page.length,
        sliceSha256: computeSliceSha256(page),
      });
    }
  }
  slices.sort((a, b) => cmp(a.entityId, b.entityId) || cmp(a.sliceId, b.sliceId));
  overflowGaps.sort((a, b) => cmp(a.entityId, b.entityId) || cmp(a.mediaType, b.mediaType) || cmp(a.reason, b.reason) || cmp(a.nextFrontier.frontierId, b.nextFrontier.frontierId));
  return {slices, overflowGaps, poolHash: computePoolHash({slices, overflowGaps})};
}

function poolSlotCandidateCap(root = process.cwd()) {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(root, "build/config/provider_capabilities.json"), "utf8"))?.poolSearchTiering?.maxCandidatesPerSlot;
    if (value !== undefined && (!Number.isInteger(value) || value < 1)) throw new Error("poolSearchTiering.maxCandidatesPerSlot must be a positive integer");
    return value ?? 120;
  } catch (error) { if (error?.code === "ENOENT") return 120; throw error; }
}

function capPoolCandidates({entityMedia, allCandidates}, plan, isApiSlot, maxCandidatesPerSlot) {
  const byAllocation = new Map();
  for (const candidate of allCandidates) for (const alias of candidate.allocationAliases || []) {
    if (!byAllocation.has(alias.allocationId)) byAllocation.set(alias.allocationId, []);
    byAllocation.get(alias.allocationId).push(candidate);
  }
  // A candidate stays in an entity group only when a slot of THAT entity kept it: the published slot
  // items carry only their own allocation's aliases, so S13 needs an alias for every (entity, candidate)
  // pair a slice references ("candidate ... has no allocation alias for coverage entity ...").
  const keep = new Set(), keepByEntity = new Set();
  for (const item of plan.items) {
    if (!item?.allocationId || !isApiSlot(item)) continue;
    const fallbackTypes = mediaTypeFallbackLadder(item.mediaType, item);
    const eligible = (byAllocation.get(item.allocationId) || []).filter(candidate => candidate.mediaType === item.mediaType || fallbackTypes.includes(candidate.mediaType));
    eligible.sort((a, b) => (Number(b.relevanceScore) || 0) - (Number(a.relevanceScore) || 0) || cmp(a.id, b.id));
    for (const candidate of eligible.slice(0, maxCandidatesPerSlot)) {
      keep.add(candidate.id);
      for (const alias of candidate.allocationAliases) if (alias.allocationId === item.allocationId) keepByEntity.add(`${alias.coverageEntityId} ${candidate.id}`);
    }
  }
  const capped = new Map();
  for (const [key, group] of entityMedia) capped.set(key, {...group, candidateIds: new Set([...group.candidateIds].filter(id => keepByEntity.has(`${group.entityId} ${id}`)))});
  return {entityMedia: capped, allCandidates: allCandidates.filter(candidate => keep.has(candidate.id))};
}

function assembleBatch({plan, jobs, completed, producerAgent, producerRunId, planPath, planContentSha256, s12ReuseIdentitySha256, isApiSlot, maxCandidatesPerSlot = poolSlotCandidateCap(), generatedAt = new Date().toISOString()}) {
  const trace = process.env.W190_SHADOW_TRACE === "1";
  const traceAt = trace ? Date.now() : 0;
  const traceStep = name => { if (trace) process.stdout.write(`[w190-shadow] S12 assemble ${name} elapsedMs=${Date.now() - traceAt}\n`); };
  traceStep(`begin jobs=${jobs.length} completed=${completed.size}`);
  const {slotByAllocation} = validatePoolPlan(plan);
  const merged = mergeCandidateRecords(jobs, completed, plan, slotByAllocation);
  // Cap once, before slices exist: keep the union of every slot's best candidates so pool slices,
  // rights rows and slot items all reference the same candidate set (S13 rejects slice refs that
  // are absent from the batch).
  const {entityMedia, allCandidates} = capPoolCandidates(merged, plan, isApiSlot, maxCandidatesPerSlot);
  traceStep(`merged candidates=${allCandidates.length}`);
  const rightsRows = allCandidates.map(candidate => ({
    candidateId: candidate.id,
    rightsStatus: String(candidate.rightsStatus || "unknown"),
    rightsEvidenceSha256: candidate.rightsEvidenceSha256,
  })).sort((a, b) => cmp(a.candidateId, b.candidateId));
  const rightsSnapshotSha256 = hashCanonical({flowIdentitySha256: plan.flowIdentitySha256, rows: rightsRows});
  const {slices, overflowGaps, poolHash} = createPoolSlices({entityMedia, allCandidates, rightsSnapshotSha256, plan});
  traceStep(`pool slices=${slices.length} gaps=${overflowGaps.length}`);
  const providerPassMatrix = collectProviderPassMatrix(jobs, completed);
  traceStep(`provider matrix=${providerPassMatrix.length} requests=${providerPassMatrix.reduce((sum, row) => sum + row.requests.length, 0)}`);
  const items = {};
  const candidatesByAllocation = new Map();
  for (const candidate of allCandidates) {
    const allocationIds = new Set((candidate.allocationAliases || []).map(alias => alias.allocationId));
    for (const allocationId of allocationIds) {
      if (!candidatesByAllocation.has(allocationId)) candidatesByAllocation.set(allocationId, new Map());
      candidatesByAllocation.get(allocationId).set(candidate.id, candidate);
    }
  }
  const entityIdsByAllocation = new Map();
  for (const entity of plan.coverageEntities) for (const allocationId of entity.allocationIds) {
    if (!entityIdsByAllocation.has(allocationId)) entityIdsByAllocation.set(allocationId, []);
    entityIdsByAllocation.get(allocationId).push(entity.entityId);
  }
  const jobsByEntity = new Map();
  for (const job of jobs) {
    if (!jobsByEntity.has(job.entityId)) jobsByEntity.set(job.entityId, []);
    jobsByEntity.get(job.entityId).push(job);
  }
  traceStep(`indexed candidates allocations=${candidatesByAllocation.size}`);
  const sourceItems = plan.items.filter(item => item && Number.isInteger(Number(item.rung)) && item.name && item.allocationId && isApiSlot(item));
  let assembledItems = 0;
  for (const item of sourceItems.sort((a, b) => cmp(a.name, b.name))) {
    const aliases = [...(candidatesByAllocation.get(item.allocationId)?.values() || [])];
    const entityIds = entityIdsByAllocation.get(item.allocationId) || [];
    const fallbackTypes = mediaTypeFallbackLadder(item.mediaType, item);
    const entityJobs = entityIds.flatMap(entityId => jobsByEntity.get(entityId) || []);
    const itemJobs = entityJobs.filter(job => job.mediaType === item.mediaType || fallbackTypes.includes(job.searchMediaType) || fallbackTypes.includes(job.mediaType));
    const expectedProviders = uniqueSorted(itemJobs.map(job => job.providerId));
    const candidates = aliases.filter(candidate => candidate.mediaType === item.mediaType || fallbackTypes.includes(candidate.mediaType)).map(candidate => ({
      ...candidate,
      allocationAliases: candidate.allocationAliases.filter(alias => alias.allocationId === item.allocationId),
    })).sort((a, b) => cmp(a.id, b.id));
    // Each slot carries at most the configured number of best candidates (relevance first). Without a
    // cap every slot copied its entity's whole pool and the published batch overflowed JSON.stringify.
    if (candidates.length > maxCandidatesPerSlot) {
      const keep = new Set([...candidates].sort((a, b) => (Number(b.relevanceScore) || 0) - (Number(a.relevanceScore) || 0) || cmp(a.id, b.id))
        .slice(0, maxCandidatesPerSlot).map(candidate => candidate.id));
      for (let index = candidates.length - 1; index >= 0; index -= 1) if (!keep.has(candidates[index].id)) candidates.splice(index, 1);
    }
    const queries = uniqueSorted(itemJobs.map(job => job.query));
    const aliasByKey = new Map();
    for (const candidate of candidates) for (const alias of candidate.allocationAliases) {
      const key = allocationAliasKey(alias);
      if (!aliasByKey.has(key)) aliasByKey.set(key, {alias, orderingKey: hashCanonical(alias)});
    }
    const allocationAliases = [...aliasByKey.values()].sort((a, b) => cmp(a.orderingKey, b.orderingKey)).map(row => row.alias);
    const aliasIndexByKey = new Map(allocationAliases.map((alias, index) => [allocationAliasKey(alias), index]));
    const compactCandidates = candidates.map(candidate => {
      // queryLineage and coverageEntityIds are pool-index derivation fields. The complete
      // request lineage is already sealed once in providerPassMatrix, and the slot owns the
      // aliases below; copying either field into every candidate in every slot inflated S12 JSON
      // without adding candidate identity or downstream review evidence.
      const {allocationAliases: candidateAliases, queryLineage: _queryLineage, coverageEntityIds: _coverageEntityIds, ...compact} = candidate;
      compact.allocationAliasRefs = candidateAliases.map(alias => aliasIndexByKey.get(allocationAliasKey(alias))).sort((a, b) => a - b);
      return compact;
    });
    items[item.name] = {
      episode: plan.episode,
      beatId: item.beatId,
      allocationId: item.allocationId,
      rung: Number(item.rung),
      tier: item.tier,
      lane: item.lane,
      productionClass: item.productionClass,
      sourcingProfile: item.sourcingProfile || "contextual-default",
      evidenceIntent: item.evidenceIntent || item.creativeIntent?.evidenceIntent || null,
      timelineStartSec: item.timelineStartSec,
      timelineEndSec: item.timelineEndSec,
      fallbackLadder: item.fallbackLadder,
      excludedTierRationales: item.excludedTierRationales || {},
      outcome: item.outcome || "selected",
      fallbackTerminal: item.fallbackTerminal || null,
      intendedUse: item.intendedUse,
      narrativeContext: item.narrativeContext,
      visualIntent: item.visualIntent || item.intendedUse,
      mustShow: item.mustShow,
      mustAvoid: item.mustAvoid,
      mediaType: item.mediaType,
      ...(item.minWidth == null ? {} : {minWidth: item.minWidth}),
      searchPasses: item.searchPasses,
      queries,
      expectedProviders,
      providersAttempted: itemJobs.map(job => {
        const result = completed.get(job.requestId);
        return {
          provider: job.providerId,
          query: job.query,
          queryPass: Number(job.passId),
          queryRole: job.queryRole,
          returnedCount: result.candidateCount,
          totalAvailable: result.totalAvailable,
          next: result.next,
          responseShape: result.responseShape,
          status: result.status === "early-stopped" ? "early-stopped" : "ok",
          ...(result.candidateRejections?.length ? {candidateRejections: result.candidateRejections} : {}),
          ...(result.status === "early-stopped" ? {earlyStopProof: result.proof} : {}),
          queryHash: job.queryHash,
          requestId: job.requestId,
        };
      }).sort((a, b) => cmp(a.provider, b.provider) || a.queryPass - b.queryPass || cmp(a.queryHash, b.queryHash)),
      unavailableProviders: [],
      allocationAliases,
      candidates: compactCandidates,
    };
    assembledItems += 1;
    if (trace && assembledItems % 50 === 0) traceStep(`items=${assembledItems}/${sourceItems.length}`);
  }
  traceStep(`items complete=${assembledItems}`);
  if (Object.keys(items).length === 0) throw new Error("pool-first S12 cannot publish a batch without slot aliases");
  return {
    schemaVersion: 2,
    episode: plan.episode,
    producerAgent,
    producerRunId,
    plan: planPath,
    // W104-A's planSha256 is the immutable source-plan identity in pool-first. The full current
    // serialized plan remains independently bound by planContentSha256 for timing-safe reuse.
    planSha256: plan.sourcePlanSha256,
    planContentSha256,
    ...(s12ReuseIdentitySha256 ? {s12ReuseIdentitySha256} : {}),
    flowId: FLOW_IDS.POOL_FIRST,
    flowIdentitySha256: plan.flowIdentitySha256,
    sourcePlanSha256: plan.sourcePlanSha256,
    sourceLedgerSha256: plan.sourceLedgerSha256,
    coverageProjectionVersion: plan.coverageProjectionVersion,
    coverageEntitiesSha256: plan.coverageEntitiesSha256,
    poolHash,
    rightsSnapshotSha256,
    placementHash: EMPTY_PLACEMENT_HASH,
    providerPassMatrix,
    poolBatchComplete: true,
    poolSlices: slices,
    overflowGaps,
    generatedAt,
    items,
    providerFailures: [],
  };
}

/** Harvest S12 by coverage entity; network, byte hashing, clock, and checkpoint writes are injected. */
export async function harvestPoolFirst({
  plan,
  providersFor,
  queryJobsForSlot,
  isApiSlot,
  search,
  hashCandidateContent,
  priorCheckpoint = null,
  writeCheckpoint = NOOP_CHECKPOINT,
  writeCheckpointLazy = null,
  maxResults = 80,
  concurrency = 4,
  defaultProviderConcurrency = 2,
  providerConcurrency = {},
  timeBudget = {},
  now = Date.now,
  producerAgent = "unknown",
  producerRunId = "",
  planPath = "build/media_plan.json",
  planSha256 = "",
  planContentSha256 = "",
  s12ReuseIdentitySha256 = "",
  onSliceSealed = null,
  minimumPassingCandidates = 2,
  sliceReviewWaitMs = 600_000,
  providerZeroHitCircuitAfter = 6,
  adapterFingerprintFor = adapterIdentity,
  schedulerRequestKeyFor = job => job.providerRequestKey,
  onSchedulerEvent = null,
}) {
  const {slotByAllocation} = validatePoolPlan(plan);
  if (typeof search !== "function") throw new TypeError("pool-first S12 requires a provider search adapter");
  if (typeof hashCandidateContent !== "function") throw new TypeError("pool-first S12 requires a candidate byte-hash adapter");
  if (s12ReuseIdentitySha256) ensureHash(s12ReuseIdentitySha256, "S12 reuse identity");
  const isApi = typeof isApiSlot === "function" ? isApiSlot : () => true;
  if (typeof schedulerRequestKeyFor !== "function") throw new TypeError("pool-first S12 requires a scheduler request-group key resolver");
  const jobs = buildPoolSearchJobs({plan, providersFor, queryJobsForSlot, isApiSlot: isApi, maxResults, adapterFingerprintFor});
  for (const job of jobs) job.schedulerRequestKey = requireHash(schedulerRequestKeyFor(job), "scheduler request-group key");
  const jobsByProviderRequestKey = new Map();
  for (const job of jobs) {
    if (!jobsByProviderRequestKey.has(job.schedulerRequestKey)) jobsByProviderRequestKey.set(job.schedulerRequestKey, []);
    jobsByProviderRequestKey.get(job.schedulerRequestKey).push(job);
  }
  const defaultMsPerPlannedJob = Math.max(1, Number(timeBudget.defaultMsPerPlannedJob) || 30_000);
  const wallRunStartedAt = Date.now();
  const runDeadlineMs = Math.min(2_147_483_647, Math.max(1, Number(timeBudget.runDeadlineMs) || defaultMsPerPlannedJob * Math.max(1, jobs.length)));
  const maxDeferAttempts = Math.max(1, Number(timeBudget.maxDeferAttempts) || 5);
  const reuseIdentity = buildReuseIdentityFromPaths({
    scope: "s12:pool-harvest-checkpoint",
    engineRoot: process.cwd(),
    projectRoot: process.cwd(),
    engineFiles: ["build/tools/lib/media_pool_adapter.mjs", "build/tools/lib/provider_clients.mjs"],
    configFiles: ["build/config/media_flow_selection.json", "build/config/documentary_sourcing_policy.json", "build/config/provider_registry.json", "build/config/provider_contracts.json", "build/config/free_first_routing.json"],
    routeRevision: {flowId: FLOW_IDS.POOL_FIRST, adapters: jobs.map(job => [job.providerId, job.adapterFingerprint]).sort((a,b) => cmp(a[0], b[0]) || cmp(a[1], b[1]))},
    inputs: {episode: plan.episode, flowIdentitySha256: plan.flowIdentitySha256, sourcePlanSha256: plan.sourcePlanSha256, sourceLedgerSha256: plan.sourceLedgerSha256, coverageEntitiesSha256: plan.coverageEntitiesSha256, requestSetSha256: requestIdentity(jobs), ...(s12ReuseIdentitySha256 ? {s12ReuseIdentitySha256} : {})},
  });
  const inputIdentitySha256 = reuseIdentity.identitySha256;
  const base = {
    inputIdentitySha256,
    reuseIdentity,
    ...(s12ReuseIdentitySha256 ? {s12ReuseIdentitySha256} : {}),
    flowId: FLOW_IDS.POOL_FIRST,
    episode: plan.episode,
    flowIdentitySha256: plan.flowIdentitySha256,
    sourcePlanSha256: plan.sourcePlanSha256,
    sourceLedgerSha256: plan.sourceLedgerSha256,
    coverageEntitiesSha256: plan.coverageEntitiesSha256,
  };
  if (onSliceSealed !== null && typeof onSliceSealed !== "function") throw new TypeError("pool-first sealed-slice consumer must be a function");
  const minimumPassing = Math.max(2, Math.min(6, Number.isInteger(minimumPassingCandidates) ? minimumPassingCandidates : 2));
  const reviewWaitMs = Math.max(1, Math.min(2_147_483_647, Number.isInteger(sliceReviewWaitMs) ? sliceReviewWaitMs : 600_000));
  const prior = readCheckpoint(priorCheckpoint, inputIdentitySha256, jobs, s12ReuseIdentitySha256);
  const completed = prior.completed;
  const completedRequests = prior.completedRequests;
  const deferred = prior.deferred;
  const failed = prior.failed;
  const deferAttempts = new Map([...deferred].map(([requestId, row]) => [requestId, Math.max(0, Number(row.defer?.attempt) || 0)]));
  const sealedSlices = prior.sealedSlices;
  const deliveredSlices = prior.deliveredSlices;
  const stoppedAllocations = prior.stoppedAllocations;
  const earlyStopped = prior.earlyStopped;
  const providerCircuitBreakers = prior.providerCircuitBreakers;
  const circuitThreshold = Math.max(1, Number.isInteger(providerZeroHitCircuitAfter) ? providerZeroHitCircuitAfter : 6);
  const sliceConsumerFailures = new Map();
  const submittedSlices = new Set();
  const consumerPending = new Set();
  const priorHashes = new Map();
  const hashPromises = new Map();
  for (const row of completed.values()) for (const candidate of row.candidates || []) {
    const priorHash = priorHashes.get(candidate.id);
    if (priorHash && priorHash !== candidate.contentSha256) throw new Error(`pool-first checkpoint has conflicting hashes for candidate ${candidate.id}`);
    priorHashes.set(candidate.id, candidate.contentSha256);
  }
  for (const row of completedRequests.values()) for (const candidate of row.result.candidates || []) {
    const priorHash = priorHashes.get(candidate.id);
    if (priorHash && priorHash !== candidate.contentSha256) throw new Error(`pool-first checkpoint has conflicting hashes for candidate ${candidate.id}`);
    priorHashes.set(candidate.id, candidate.contentSha256);
  }

  const checkpointState = () => ({completedRequests, sealedSlices, deliveredSlices, stoppedAllocations, earlyStoppedJobs: earlyStopped, providerCircuitBreakers});
  const persist = () => {
    if (writeCheckpointLazy !== null) {
      if (typeof writeCheckpointLazy !== "function") throw new TypeError("pool checkpoint lazy writer must be a function");
      writeCheckpointLazy(() => checkpointPayload(base, completed, deferred, failed, new Date(now()).toISOString(), checkpointState()));
      return;
    }
    if (writeCheckpoint === NOOP_CHECKPOINT) return;
    writeCheckpoint(checkpointPayload(base, completed, deferred, failed, new Date(now()).toISOString(), checkpointState()));
  };
  for (const [schedulerRequestKey, requestJobs] of jobsByProviderRequestKey) {
    let result = completedRequests.get(schedulerRequestKey)?.result || null;
    if (!result) {
      const completedJob = requestJobs.map(job => completed.get(job.requestId)).find(Boolean);
      if (completedJob) {
        result = sharedResultFromCompletedJob(completedJob);
        completedRequests.set(schedulerRequestKey, {
          status: "complete",
          adapterFingerprint: requestJobs[0].adapterFingerprint,
          providerRequestKey: requestJobs[0].providerRequestKey,
          schedulerRequestKey,
          result,
          resultSha256: hashCanonical(result),
        });
      }
    }
    if (!result) continue;
    for (const job of requestJobs) {
      if (completed.has(job.requestId) || earlyStopped.has(job.requestId) || failed.get(job.requestId)?.failure?.proof) continue;
      deferred.delete(job.requestId);
      failed.delete(job.requestId);
      completed.set(job.requestId, projectProviderRequestResult(job, result));
    }
  }
  const pendingByProvider = new Map();
  const pendingByAllocationMedia = new Map();
  const pendingState = new Map();
  const jobsBySlice = new Map();
  const jobsByTierGroup = new Map();
  const jobsByRequestId = new Map(jobs.map(job => [job.requestId, job]));
  const activeProviderRequestKeys = new Set();
  const tiersBySlice = new Map();
  const sliceByTier = new Map();
  const allocationIdsByTierGroup = new Map();
  const remainingBySlice = new Map();
  const remainingByTierGroup = new Map();
  const unfinishedTierGroups = new Set();
  const waitingTierJobsByGroup = new Map();
  const deferredCountByTier = new Map();
  const activeTierBySlice = new Map();
  const activeTierWaitingGroups = new Set();
  const activeTierDeferredGroups = new Set();
  const dirtySlices = new Set();
  let pendingCount = 0;
  let unfinishedCount = 0;
  let unfinishedGroupCount = 0;
  const allocationMediaKey = (allocationId, mediaType) => `${allocationId}\0${mediaType}`;
  const pendingJobsForAllocationMedia = allocationId => pendingByAllocationMedia.get(allocationId) || new Set();
  const currentTime = now();
  for (const job of jobs) {
    const key = poolSliceGroupKey(job);
    if (!jobsBySlice.has(key)) jobsBySlice.set(key, []);
    jobsBySlice.get(key).push(job);
    const tierGroup = poolTierGroupKey(job);
    if (!jobsByTierGroup.has(tierGroup)) jobsByTierGroup.set(tierGroup, []);
    jobsByTierGroup.get(tierGroup).push(job);
    if (!allocationIdsByTierGroup.has(tierGroup)) allocationIdsByTierGroup.set(tierGroup, new Set());
    for (const allocationId of job.originAllocationIds) allocationIdsByTierGroup.get(tierGroup).add(allocationId);
  }
  for (const [key, groupJobs] of jobsByTierGroup) {
    tiersBySlice.set(key, [...new Set(groupJobs.map(job => Number(job.plannerTier) || 1))].sort((a, b) => a - b));
    activeTierBySlice.set(key, tiersBySlice.get(key)[0]);
    sliceByTier.set(key, new Map(tiersBySlice.get(key).map(tier => [tier, poolSliceGroupKey({...groupJobs[0], plannerTier: tier})])));
  }
  const isTerminalState = state => state === "complete" || state === "provider-exhausted" || state === "early-stopped";
  const waitingJobs = (group, tier) => waitingTierJobsByGroup.get(group)?.get(tier);
  const refreshActiveTierWaiting = group => {
    const tier = activeTierBySlice.get(group);
    if (tier !== undefined && waitingJobs(group, tier)?.size) activeTierWaitingGroups.add(group);
    else activeTierWaitingGroups.delete(group);
  };
  const refreshActiveTierDeferred = group => {
    const tier = activeTierBySlice.get(group);
    if (tier !== undefined && (deferredCountByTier.get(group)?.get(tier) || 0) > 0) activeTierDeferredGroups.add(group);
    else activeTierDeferredGroups.delete(group);
  };
  const addAllocationIndex = job => {
    for (const allocationId of job.originAllocationIds) {
      const key = allocationMediaKey(allocationId, job.mediaType);
      if (!pendingByAllocationMedia.has(key)) pendingByAllocationMedia.set(key, new Set());
      pendingByAllocationMedia.get(key).add(job);
    }
  };
  const removeAllocationIndex = job => {
    for (const allocationId of job.originAllocationIds) pendingJobsForAllocationMedia(allocationMediaKey(allocationId, job.mediaType)).delete(job);
  };
  const addWaitingTier = job => {
    const group = poolTierGroupKey(job), tier = Number(job.plannerTier);
    if (!waitingTierJobsByGroup.has(group)) waitingTierJobsByGroup.set(group, new Map());
    const byTier = waitingTierJobsByGroup.get(group);
    if (!byTier.has(tier)) byTier.set(tier, new Set());
    byTier.get(tier).add(job);
    refreshActiveTierWaiting(group);
  };
  const removeWaitingTier = job => {
    const group = poolTierGroupKey(job), tier = Number(job.plannerTier);
    const byTier = waitingTierJobsByGroup.get(group);
    byTier?.get(tier)?.delete(job);
    if (byTier?.get(tier)?.size === 0) byTier.delete(tier);
    if (byTier?.size === 0) waitingTierJobsByGroup.delete(group);
    refreshActiveTierWaiting(group);
  };
  const addDeferredIndex = job => {
    const group = poolTierGroupKey(job), tier = Number(job.plannerTier);
    if (!deferredCountByTier.has(group)) deferredCountByTier.set(group, new Map());
    const byTier = deferredCountByTier.get(group);
    byTier.set(tier, (byTier.get(tier) || 0) + 1);
    refreshActiveTierDeferred(group);
  };
  const removeDeferredIndex = job => {
    const group = poolTierGroupKey(job), tier = Number(job.plannerTier);
    const byTier = deferredCountByTier.get(group);
    if (!byTier) return;
    const remaining = Math.max(0, (byTier.get(tier) || 0) - 1);
    if (remaining) byTier.set(tier, remaining); else byTier.delete(tier);
    if (!byTier.size) deferredCountByTier.delete(group);
    refreshActiveTierDeferred(group);
  };
  const addPending = job => {
    if (pendingState.get(job.requestId) === "waiting-tier") removeWaitingTier(job);
    if (activeProviderRequestKeys.has(job.schedulerRequestKey)) {
      pendingState.set(job.requestId, "shared-active");
      return;
    }
    if (!pendingByProvider.has(job.providerId)) pendingByProvider.set(job.providerId, []);
    pendingByProvider.get(job.providerId).push(job);
    pendingState.set(job.requestId, "pending");
    addAllocationIndex(job);
    pendingCount += 1;
  };
  for (const job of jobs) {
    if (completed.has(job.requestId)) { pendingState.set(job.requestId, "complete"); continue; }
    if (earlyStopped.has(job.requestId)) { pendingState.set(job.requestId, "early-stopped"); continue; }
    if (failed.get(job.requestId)?.failure?.proof) { pendingState.set(job.requestId, "provider-exhausted"); continue; }
    failed.delete(job.requestId);
    const isDeferred = deferred.has(job.requestId) && Date.parse(deferred.get(job.requestId).defer.eligibleAt) > currentTime;
    if (!isDeferred) deferred.delete(job.requestId);
    const groupKey = poolTierGroupKey(job), firstTier = activeTierBySlice.get(groupKey);
    pendingState.set(job.requestId, isDeferred ? "deferred" : "waiting-tier");
    addAllocationIndex(job);
    if (isDeferred) addDeferredIndex(job);
    if (!isDeferred && Number(job.plannerTier) === firstTier) addPending(job);
    else if (!isDeferred) addWaitingTier(job);
  }
  for (const [sliceKey, sliceJobs] of jobsBySlice) {
    let remaining = 0;
    for (const job of sliceJobs) if (!isTerminalState(pendingState.get(job.requestId))) remaining += 1;
    remainingBySlice.set(sliceKey, remaining);
    const tierGroup = poolTierGroupKey(sliceJobs[0]), tier = Number(sliceJobs[0].plannerTier);
    if (!remainingByTierGroup.has(tierGroup)) remainingByTierGroup.set(tierGroup, new Map());
    remainingByTierGroup.get(tierGroup).set(tier, remaining);
    if (remaining) unfinishedCount += remaining;
    if (remaining === 0 && activeTierBySlice.get(tierGroup) === tier) dirtySlices.add(sliceKey);
  }
  for (const [group, groupJobs] of jobsByTierGroup) {
    const byTier = remainingByTierGroup.get(group) || new Map();
    const unresolved = groupJobs.filter(job => !isTerminalState(pendingState.get(job.requestId))).length;
    if (unresolved) { unfinishedTierGroups.add(group); unfinishedGroupCount += 1; }
    for (const tier of tiersBySlice.get(group) || []) {
      if (!byTier.has(tier)) byTier.set(tier, 0);
      const count = groupJobs.filter(job => Number(job.plannerTier) === tier && !isTerminalState(pendingState.get(job.requestId))).length;
      byTier.set(tier, count);
    }
    remainingByTierGroup.set(group, byTier);
    refreshActiveTierWaiting(group);
    refreshActiveTierDeferred(group);
  }
  const providerOrder = [...new Set([...pendingByProvider.keys(), ...jobs.map(job => job.providerId)])].sort(cmp);
  const providerQueueHeads = new Map(providerOrder.map(providerId => [providerId, 0]));
  let nextProviderIndex = 0;
  const removeFromPending = (job, status) => {
    const priorState = pendingState.get(job.requestId);
    if (priorState !== "pending" && priorState !== "waiting-tier") return false;
    pendingState.set(job.requestId, status);
    if (priorState === "pending") pendingCount -= 1;
    if (priorState === "waiting-tier") removeWaitingTier(job);
    removeAllocationIndex(job);
    return true;
  };
  const markJobTerminal = (job, status) => {
    const priorState = pendingState.get(job.requestId);
    if (isTerminalState(priorState)) return false;
    if (priorState === "pending") pendingCount -= 1;
    if (priorState === "waiting-tier") removeWaitingTier(job);
    if (priorState === "deferred") {
      if (deferred.delete(job.requestId)) removeDeferredIndex(job);
    }
    removeAllocationIndex(job);
    pendingState.set(job.requestId, status);
    unfinishedCount = Math.max(0, unfinishedCount - 1);
    const tierGroup = poolTierGroupKey(job), tier = Number(job.plannerTier);
    const remainingForTier = remainingByTierGroup.get(tierGroup);
    if (remainingForTier) remainingForTier.set(tier, Math.max(0, (remainingForTier.get(tier) || 0) - 1));
    const sliceKey = poolSliceGroupKey(job);
    const sliceRemaining = Math.max(0, (remainingBySlice.get(sliceKey) || 0) - 1);
    remainingBySlice.set(sliceKey, sliceRemaining);
    if (sliceRemaining === 0 && activeTierBySlice.get(tierGroup) === tier) dirtySlices.add(sliceKey);
    const groupRemaining = [...(remainingByTierGroup.get(tierGroup)?.values() || [])].reduce((sum, count) => sum + count, 0);
    if (groupRemaining === 0 && unfinishedTierGroups.delete(tierGroup)) unfinishedGroupCount -= 1;
    return true;
  };
  const claimProviderRequest = job => {
    const schedulerRequestKey = job.schedulerRequestKey;
    if (activeProviderRequestKeys.has(schedulerRequestKey)) throw new Error(`pool-first S12 provider request ${schedulerRequestKey} was dispatched twice`);
    activeProviderRequestKeys.add(schedulerRequestKey);
    for (const dependent of jobsByProviderRequestKey.get(schedulerRequestKey) || [job]) {
      if (dependent === job || isTerminalState(pendingState.get(dependent.requestId))) continue;
      const state = pendingState.get(dependent.requestId);
      if (state === "pending" || state === "waiting-tier") removeFromPending(dependent, "shared-active");
      else if (state === "deferred") {
        if (deferred.delete(dependent.requestId)) removeDeferredIndex(dependent);
        removeAllocationIndex(dependent);
        pendingState.set(dependent.requestId, "shared-active");
      }
    }
  };
  const advanceSliceTier = sliceKey => {
    const sliceJobs = jobsBySlice.get(sliceKey) || [];
    const tierGroup = sliceJobs[0] ? poolTierGroupKey(sliceJobs[0]) : null;
    const tiers = tiersBySlice.get(tierGroup) || [];
    const current = activeTierBySlice.get(tierGroup);
    if (current === undefined || Number(sliceJobs[0]?.plannerTier) !== current || remainingBySlice.get(sliceKey) !== 0) return;
    const allocationIds = allocationIdsByTierGroup.get(tierGroup) || new Set();
    const passed = allocationIds.size > 0 && [...allocationIds].every(allocationId => stoppedAllocations.has(allocationMediaKey(allocationId, sliceJobs[0].mediaType)));
    if (passed) { activeTierBySlice.delete(tierGroup); refreshActiveTierWaiting(tierGroup); refreshActiveTierDeferred(tierGroup); return; }
    const nextTier = tiers.find(tier => tier > current);
    if (nextTier === undefined) { activeTierBySlice.delete(tierGroup); refreshActiveTierWaiting(tierGroup); refreshActiveTierDeferred(tierGroup); return; }
    activeTierBySlice.set(tierGroup, nextTier);
    refreshActiveTierWaiting(tierGroup);
    refreshActiveTierDeferred(tierGroup);
    const nextSlice = sliceByTier.get(tierGroup)?.get(nextTier);
    for (const job of jobsBySlice.get(nextSlice) || []) if (pendingState.get(job.requestId) === "waiting-tier") addPending(job);
    if (remainingBySlice.get(nextSlice) === 0) dirtySlices.add(nextSlice);
  };
  const takeAvailablePending = () => {
    if (!providerOrder.length) return null;
    const rotated = providerOrder.map((_, offset) => (nextProviderIndex + offset) % providerOrder.length);
    const ordered = [
      ...rotated.filter(index => !providerCircuitBreakers.get(providerOrder[index])?.deprioritized),
      ...rotated.filter(index => providerCircuitBreakers.get(providerOrder[index])?.deprioritized),
    ];
    for (const index of ordered) {
      const providerId = providerOrder[index];
      if ((activeByProvider.get(providerId) || 0) >= providerCap(providerId)) continue;
      const queue = pendingByProvider.get(providerId) || [];
      let head = providerQueueHeads.get(providerId) || 0;
      while (head < queue.length && pendingState.get(queue[head].requestId) !== "pending") head += 1;
      providerQueueHeads.set(providerId, head);
      if (head >= queue.length) continue;
      const job = queue[head];
      providerQueueHeads.set(providerId, head + 1);
      removeFromPending(job, "active");
      nextProviderIndex = (index + 1) % providerOrder.length;
      return job;
    }
    return null;
  };
  persist();

  const maxGlobal = Math.max(1, Math.min(32, Number.isInteger(concurrency) ? concurrency : 1));
  const providerCap = providerId => Math.max(1, Math.min(maxGlobal,
    Number(providerConcurrency?.[providerId]) || Number(defaultProviderConcurrency) || 2));
  let active = 0;
  const activeByProvider = new Map();
  const providerHasPending = providerId => {
    const queue = pendingByProvider.get(providerId) || [];
    let head = providerQueueHeads.get(providerId) || 0;
    while (head < queue.length && pendingState.get(queue[head].requestId) !== "pending") head += 1;
    providerQueueHeads.set(providerId, head);
    return head < queue.length;
  };
  const hasDispatchCapacityWork = () => active < maxGlobal && pendingCount > 0 && providerOrder.some(providerId =>
    (activeByProvider.get(providerId) || 0) < providerCap(providerId) && providerHasPending(providerId));
  const completedForSlices = () => {
    const all = new Map(completed);
    for (const [requestId, row] of failed) {
      const failure = row.failure || {};
      all.set(requestId, {status: "provider-exhausted", requestId, candidateCount: 0, candidates: [],
        proof: failure.proof, providerId: failure.providerId, failureCode: failure.code});
    }
    for (const [requestId, row] of earlyStopped) all.set(requestId, {status: "early-stopped", requestId, candidateCount: 0, candidates: [], proof: row.proof});
    return all;
  };
  const reviewTimers = new Set();
  const deliverReadySlices = (requestedSliceKeys, isSettled = () => false, schedule = () => {}) => {
    for (const sliceKey of [...new Set(requestedSliceKeys)].sort(cmp)) {
      const sliceJobs = jobsBySlice.get(sliceKey);
      if (!sliceJobs?.length) continue;
      const tierGroup = poolTierGroupKey(sliceJobs[0]);
      if (activeTierBySlice.get(tierGroup) !== Number(sliceJobs[0].plannerTier)) continue;
      if (remainingBySlice.get(sliceKey) !== 0) continue;
      const terminal = new Map();
      let ready = true;
      for (const job of sliceJobs) {
        const result = completed.get(job.requestId);
        if (result) terminal.set(job.requestId, result);
        else if (failed.has(job.requestId)) {
          const failure = failed.get(job.requestId).failure;
          terminal.set(job.requestId, {status: "provider-exhausted", requestId: job.requestId, candidateCount: 0, candidates: [], proof: failure.proof, providerId: failure.providerId, failureCode: failure.code});
        } else if (earlyStopped.has(job.requestId)) terminal.set(job.requestId, {status: "early-stopped", requestId: job.requestId, candidateCount: 0, candidates: [], proof: earlyStopped.get(job.requestId).proof});
        else { ready = false; break; }
      }
      if (!ready) continue;
      let seal = sealedSlices.get(sliceKey);
      if (!seal) {
        seal = sealPoolSlice({sliceKey, sliceJobs, completed: terminal, plan, slotByAllocation, inputIdentitySha256});
        sealedSlices.set(sliceKey, seal);
        persist();
      }
      const priorDelivery = deliveredSlices.get(sliceKey);
      if (!onSliceSealed || priorDelivery?.outcomeSha256) {
        advanceSliceTier(sliceKey);
        continue;
      }
      if (submittedSlices.has(sliceKey) || sliceConsumerFailures.has(sliceKey)) continue;
      submittedSlices.add(sliceKey);
      consumerPending.add(sliceKey);
      let reviewSettled = false;
      let reviewTimer;
      const closeReviewWait = () => {
        if (reviewSettled) return false;
        reviewSettled = true;
        clearTimeout(reviewTimer);
        reviewTimers.delete(reviewTimer);
        consumerPending.delete(sliceKey);
        return true;
      };
      reviewTimer = setTimeout(() => {
        if (!closeReviewWait() || isSettled()) return;
        deliveredSlices.set(sliceKey, {sealSha256: seal.sealSha256, outcomeSha256: null, outcome: null, reviewTimedOut: true, reviewWaitMs});
        advanceSliceTier(sliceKey);
        persist();
        schedule();
      }, reviewWaitMs);
      reviewTimers.add(reviewTimer);
      Promise.resolve().then(() => onSliceSealed(seal, {resumed: prior.sealedSlices.has(sliceKey), stoppedAllocations: Object.fromEntries(stoppedAllocations)})).then(outcome => {
        if (isSettled() || reviewSettled) return;
        const stoppedBefore = new Set(stoppedAllocations.keys());
        try { validateSliceReviewOutcome(seal, outcome, stoppedAllocations, minimumPassing); }
        catch (error) {
          if (!closeReviewWait()) return;
          const failure = {code: String(error?.code || "POOL_SLICE_CONSUMER_FAILED"), message: String(error?.message || error)};
          sliceConsumerFailures.set(sliceKey, failure);
          deliveredSlices.set(sliceKey, {sealSha256: seal.sealSha256, outcomeSha256: null, outcome: null, consumerFailure: {code: failure.code}});
          advanceSliceTier(sliceKey);
          persist();
          schedule();
          return;
        }
        if (!closeReviewWait()) return;
        const newlyStopped = [...stoppedAllocations.keys()].filter(key => !stoppedBefore.has(key));
        if (newlyStopped.length) stopPendingQuotaJobs(newlyStopped);
        advanceSliceTier(sliceKey);
        deliveredSlices.set(sliceKey, {sealSha256: seal.sealSha256, outcomeSha256: outcome === undefined ? null : hashCanonical(outcome), outcome: outcome === undefined ? null : outcome});
        persist();
        schedule();
      }).catch(error => {
        if (isSettled() || !closeReviewWait()) return;
        const failure = {code: String(error?.code || "POOL_SLICE_CONSUMER_FAILED"), message: String(error?.message || error)};
        sliceConsumerFailures.set(sliceKey, failure);
        deliveredSlices.set(sliceKey, {sealSha256: seal.sealSha256, outcomeSha256: null, outcome: null, consumerFailure: {code: failure.code}});
        advanceSliceTier(sliceKey);
        persist();
        schedule();
      });
    }
    return Promise.resolve();
  };
  const stopPendingQuotaJobs = allocationMediaKeys => {
    const affectedJobs = new Set(allocationMediaKeys.flatMap(key => [...pendingJobsForAllocationMedia(key)]));
    for (const job of affectedJobs) {
      if ((pendingState.get(job.requestId) !== "pending" && pendingState.get(job.requestId) !== "waiting-tier") || !job.originAllocationIds.length || !job.originAllocationIds.every(allocationId => stoppedAllocations.has(allocationMediaKey(allocationId, job.mediaType)))) continue;
      const allocations = job.originAllocationIds.map(allocationId => {
        const proof = stoppedAllocations.get(allocationMediaKey(allocationId, job.mediaType));
        if (proof.schemaVersion !== "pool-review-beat-quota-stop.v1") return proof;
        const body = {
          schemaVersion: "pool-review-quota-stop.v1",
          allocationId,
          beatId: proof.beatId,
          mediaType: proof.mediaType,
          minimumPassingCandidates: proof.minimumPassingCandidates,
          passing: proof.passing,
        };
        return {...body, proofSha256: hashCanonical(body)};
      });
      const proofBody = {schemaVersion: "pool-review-quota-stop.v1", requestId: job.requestId, mediaType: job.mediaType, allocationIds: [...job.originAllocationIds].sort(cmp), allocations};
      earlyStopped.set(job.requestId, {status: "early-stopped", adapterFingerprint: job.adapterFingerprint, proof: {...proofBody, proofSha256: hashCanonical(proofBody)}});
      markJobTerminal(job, "early-stopped");
    }
    if (affectedJobs.size) persist();
  };
  let settled = false, resolveHarvest, runTerminalFailure = null, pumpImmediate = null, deferredWakeTimer = null, deferredWakeAt = null, deadlineTimer = null, idleDiagnosticTimer = null;
  const deferredWakeHeap = [];
  const heapLess = (a, b) => a.at < b.at || a.at === b.at && cmp(a.requestId, b.requestId) < 0;
  const pushDeferredWake = entry => {
    deferredWakeHeap.push(entry);
    let index = deferredWakeHeap.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (!heapLess(deferredWakeHeap[index], deferredWakeHeap[parent])) break;
      [deferredWakeHeap[index], deferredWakeHeap[parent]] = [deferredWakeHeap[parent], deferredWakeHeap[index]];
      index = parent;
    }
  };
  for (const [requestId, row] of deferred) {
    const at = Date.parse(row.defer?.eligibleAt || "");
    if (jobsByRequestId.has(requestId) && Number.isFinite(at)) pushDeferredWake({requestId, at});
  }
  const popDeferredWake = () => {
    if (!deferredWakeHeap.length) return null;
    const first = deferredWakeHeap[0], last = deferredWakeHeap.pop();
    if (deferredWakeHeap.length) {
      deferredWakeHeap[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1, right = left + 1;
        let smallest = index;
        if (left < deferredWakeHeap.length && heapLess(deferredWakeHeap[left], deferredWakeHeap[smallest])) smallest = left;
        if (right < deferredWakeHeap.length && heapLess(deferredWakeHeap[right], deferredWakeHeap[smallest])) smallest = right;
        if (smallest === index) break;
        [deferredWakeHeap[index], deferredWakeHeap[smallest]] = [deferredWakeHeap[smallest], deferredWakeHeap[index]];
        index = smallest;
      }
    }
    return first;
  };
  const deferredWakeIsCurrent = entry => Date.parse(deferred.get(entry.requestId)?.defer?.eligibleAt || "") === entry.at;
  const wakeScheduler = () => {
    if (settled || pumpImmediate !== null) return;
    const hasDispatchWork = hasDispatchCapacityWork();
    const canFinish = unfinishedCount === 0 && active === 0 && consumerPending.size === 0;
    const canRecoverOrFail = unfinishedCount > 0 && active === 0 && pendingCount === 0 && deferred.size === 0 && consumerPending.size === 0;
    if (!dirtySlices.size && !sliceConsumerFailures.size && !hasDispatchWork && !canFinish && !canRecoverOrFail) return;
    pumpImmediate = setImmediate(() => { pumpImmediate = null; pump(); });
  };
  const scheduleDeferredWake = () => {
    while (deferredWakeHeap.length && !deferredWakeIsCurrent(deferredWakeHeap[0])) popDeferredWake();
    const next = deferredWakeHeap[0];
    if (!next) {
      if (deferredWakeTimer) clearTimeout(deferredWakeTimer);
      deferredWakeTimer = null;
      deferredWakeAt = null;
      return;
    }
    if (deferredWakeTimer && deferredWakeAt === next.at) return;
    if (deferredWakeTimer) clearTimeout(deferredWakeTimer);
    deferredWakeAt = next.at;
    deferredWakeTimer = setTimeout(() => {
      deferredWakeTimer = null;
      deferredWakeAt = null;
      requeueEligibleDeferred();
      wakeScheduler();
    }, Math.max(0, next.at - now()));
  };
  const finish = () => {
    if (settled) return;
    settled = true;
    if (pumpImmediate !== null) clearImmediate(pumpImmediate);
    if (deferredWakeTimer) clearTimeout(deferredWakeTimer);
    if (deadlineTimer) clearTimeout(deadlineTimer);
    if (idleDiagnosticTimer) clearTimeout(idleDiagnosticTimer);
    pumpImmediate = null;
    deferredWakeTimer = null;
    for (const timer of reviewTimers) clearTimeout(timer);
    reviewTimers.clear();
    resolveHarvest();
  };
  const schedulerDebugEnabled = process.env.W218_S12_SCHEDULER_DEBUG === "1";
  const schedulerIdleSnapshot = () => {
    const pendingStateCounts = {};
    for (const state of pendingState.values()) pendingStateCounts[state] = (pendingStateCounts[state] || 0) + 1;
    const waitingTierGroups = [];
    for (const [group, tier] of activeTierBySlice) {
      const groupJobs = jobsByTierGroup.get(group) || [];
      if (!groupJobs.length || !groupJobs.every(job => pendingState.get(job.requestId) === "waiting-tier")) continue;
      const tierJobs = groupJobs.filter(job => Number(job.plannerTier) === tier);
      const sliceKey = tierJobs[0] ? poolSliceGroupKey(tierJobs[0]) : null;
      const nextTier = (tiersBySlice.get(group) || []).find(value => value > tier && groupJobs.some(job => Number(job.plannerTier) === value && !completed.has(job.requestId) && !earlyStopped.has(job.requestId)));
      let reason = "active-tier requests remain waiting-tier with no pending queue entry";
      if (sliceKey && consumerPending.has(sliceKey)) reason = "the sealed-slice review is pending";
      else if ([...deferred.keys()].some(id => groupJobs.some(job => job.requestId === id && Number(job.plannerTier) === tier))) reason = "active-tier requests are deferred until their eligibility time";
      else if (!tierJobs.length) reason = "the active tier has no jobs, so terminal-tier promotion has no row to advance";
      waitingTierGroups.push({group, tier, jobCount: groupJobs.length, currentTierJobCount: tierJobs.length, consumerPending: sliceKey ? consumerPending.has(sliceKey) : false, submitted: sliceKey ? submittedSlices.has(sliceKey) : false, nextTier: nextTier ?? null, reason});
    }
    return {pendingStateCounts, pendingCount, active, consumerPending: consumerPending.size, submittedSlices: submittedSlices.size, activeTierBySliceWaitingGroups: waitingTierGroups};
  };
  const refreshSchedulerIdleDiagnostic = () => {
    if (!schedulerDebugEnabled) return;
    const idle = active === 0 && pendingCount === 0 && unfinishedCount > 0;
    if (!idle) {
      if (idleDiagnosticTimer) { clearTimeout(idleDiagnosticTimer); idleDiagnosticTimer = null; }
      return;
    }
    if (idleDiagnosticTimer) return;
    idleDiagnosticTimer = setTimeout(() => {
      idleDiagnosticTimer = null;
      if (!settled && active === 0 && pendingCount === 0 && unfinishedCount > 0)
        console.error("[W218_S12_SCHEDULER_IDLE] " + JSON.stringify(schedulerIdleSnapshot()));
    }, 30_000);
  };
  const recoverActiveTierWaitingJobs = () => {
    if (active !== 0 || pendingCount !== 0 || deferred.size !== 0 || consumerPending.size !== 0) return 0;
    let recovered = 0;
    for (const group of [...activeTierWaitingGroups]) {
      const tier = activeTierBySlice.get(group);
      if (tier === undefined) continue;
      for (const job of [...(waitingJobs(group, tier) || [])]) {
        if (pendingState.get(job.requestId) !== "waiting-tier") continue;
        addPending(job);
        recovered += 1;
      }
    }
    return recovered;
  };
  const requeueEligibleDeferred = () => {
    const time = now();
    let requeued = 0;
    while (deferredWakeHeap.length && deferredWakeHeap[0].at <= time) {
      const entry = popDeferredWake();
      if (!deferredWakeIsCurrent(entry)) continue;
      const job = jobsByRequestId.get(entry.requestId);
      if (!job) continue;
      deferred.delete(entry.requestId);
      removeDeferredIndex(job);
      const group = poolTierGroupKey(job);
      if (Number(job.plannerTier) === activeTierBySlice.get(group)) addPending(job);
      else {
        pendingState.set(entry.requestId, "waiting-tier");
        addAllocationIndex(job);
        addWaitingTier(job);
      }
      requeued += 1;
    }
    if (requeued) persist();
    scheduleDeferredWake();
    return requeued;
  };
  const failOutstanding = (code, kind, message) => {
    const time = new Date(now()).toISOString();
    for (const job of jobs) {
      if (isTerminalState(pendingState.get(job.requestId))) continue;
      const body = {schemaVersion: "pool-provider-exhausted.v1", requestId: job.requestId, providerId: job.providerId, code, kind, message, exhaustedAt: time};
      const proof = {...body, proofSha256: hashCanonical(body)};
      failed.set(job.requestId, {status: "failed", adapterFingerprint: job.adapterFingerprint, failure: {kind, providerId: job.providerId, requestId: job.requestId, code, proof}});
      markJobTerminal(job, "provider-exhausted");
    }
    runTerminalFailure = {code, kind, message};
    persist();
  };
  const handleRunDeadline = () => {
    deadlineTimer = null;
    if (settled) return;
    if (unfinishedCount === 0 && active === 0 && consumerPending.size === 0) { finish(); return; }
    const allDeferredOrTierBlocked = deferred.size > 0 && active === 0 && pendingCount === 0 && consumerPending.size === 0 && activeTierDeferredGroups.size === unfinishedGroupCount;
    if (!allDeferredOrTierBlocked)
      failOutstanding("S12_RUN_DEADLINE_EXCEEDED", "run-deadline-exceeded", "S12 harvest run deadline elapsed before all provider work settled");
    finish();
  };
  const pump = () => {
    if (settled) return;
    const cpuStart = typeof onSchedulerEvent === "function" ? process.cpuUsage() : null;
    let slicesVisited = 0;
    try {
      const changed = [...dirtySlices].sort(cmp);
      dirtySlices.clear();
      slicesVisited = changed.length;
      if (changed.length) deliverReadySlices(changed, () => settled, wakeScheduler);
      let dispatched = 0;
      while (active < maxGlobal && pendingCount > 0) {
        const job = takeAvailablePending();
        if (!job) break;
        dispatched += 1;
        active += 1;
        activeByProvider.set(job.providerId, (activeByProvider.get(job.providerId) || 0) + 1);
        claimProviderRequest(job);
        Promise.resolve().then(() => runSearchRequest(job, {search, hashCandidateContent, priorHashes, hashPromises, now})).then(result => {
          if (settled) return;
          const circuit = providerCircuitBreakers.get(job.providerId) || {consecutiveZeroHitJobs: 0, deprioritized: false, threshold: circuitThreshold};
          circuit.consecutiveZeroHitJobs = result.candidateCount > 0 ? 0 : Number(circuit.consecutiveZeroHitJobs || 0) + 1;
          circuit.threshold = circuitThreshold;
          circuit.adapterFingerprint = job.adapterFingerprint;
          circuit.deprioritized = circuit.consecutiveZeroHitJobs >= circuitThreshold;
          if (circuit.deprioritized && !circuit.deprioritizedAt) circuit.deprioritizedAt = new Date(now()).toISOString();
          if (circuit.deprioritized) circuit.reason = "consecutive-zero-hit-jobs";
          providerCircuitBreakers.set(job.providerId, circuit);
          completedRequests.set(job.schedulerRequestKey, {
            status: "complete",
            adapterFingerprint: job.adapterFingerprint,
            providerRequestKey: job.providerRequestKey,
            schedulerRequestKey: job.schedulerRequestKey,
            result,
            resultSha256: hashCanonical(result),
          });
          for (const dependent of jobsByProviderRequestKey.get(job.schedulerRequestKey) || [job]) {
            if (isTerminalState(pendingState.get(dependent.requestId))) continue;
            completed.set(dependent.requestId, projectProviderRequestResult(dependent, result));
            markJobTerminal(dependent, "complete");
          }
          persist();
        }).catch(error => {
          if (settled) return;
          let hasDeferred = false;
          for (const dependent of jobsByProviderRequestKey.get(job.schedulerRequestKey) || [job]) {
            if (isTerminalState(pendingState.get(dependent.requestId))) continue;
            const defer = deferFor(error, dependent, now);
            const attempt = (deferAttempts.get(dependent.requestId) || 0) + 1;
            if (defer && attempt < maxDeferAttempts) {
              deferAttempts.set(dependent.requestId, attempt);
              const deferredRow = {...defer, attempt};
              deferred.set(dependent.requestId, {status: "deferred", adapterFingerprint: dependent.adapterFingerprint, defer: deferredRow});
              pendingState.set(dependent.requestId, "deferred");
              addDeferredIndex(dependent);
              addAllocationIndex(dependent);
              pushDeferredWake({requestId: dependent.requestId, at: Date.parse(deferredRow.eligibleAt)});
              hasDeferred = true;
            } else {
              deferred.delete(dependent.requestId);
              const body = {schemaVersion: "pool-provider-exhausted.v1", requestId: dependent.requestId, providerId: dependent.providerId,
                code: String(error?.code || (defer ? `PROVIDER_${defer.deferClass.toUpperCase()}_RETRY_BUDGET_EXHAUSTED` : "POOL_HARVEST_FAILED")),
                deferClass: defer?.deferClass || null, retryEligibility: defer?.eligibleAt || null, attempts: defer ? attempt : 1, exhaustedAt: new Date(now()).toISOString()};
              const proof = {...body, proofSha256: hashCanonical(body)};
              failed.set(dependent.requestId, {status: "failed", adapterFingerprint: dependent.adapterFingerprint, failure: {kind: "provider-or-content-error", providerId: dependent.providerId, requestId: dependent.requestId, code: body.code, proof}});
              markJobTerminal(dependent, "provider-exhausted");
            }
          }
          persist();
          if (hasDeferred) scheduleDeferredWake();
        }).finally(() => {
          activeProviderRequestKeys.delete(job.schedulerRequestKey);
          active = Math.max(0, active - 1);
          activeByProvider.set(job.providerId, Math.max(0, (activeByProvider.get(job.providerId) || 1) - 1));
          if (!settled) wakeScheduler();
        });
      }
      if (pendingCount > 0 && active === 0 && dispatched === 0) {
        failOutstanding("S12_SCHEDULER_STALLED", "scheduler-stalled", "S12 had pending jobs but no provider could take one");
        finish();
        return;
      }
      if (unfinishedCount === 0 && active === 0 && consumerPending.size === 0) { finish(); return; }
      if (unfinishedCount > 0 && active === 0 && pendingCount === 0 && deferred.size === 0 && consumerPending.size === 0 && dirtySlices.size === 0) {
        if (!recoverActiveTierWaitingJobs()) {
          failOutstanding("S12_SCHEDULER_STALLED", "scheduler-stalled", "S12 idle scheduler had unfinished jobs but no dispatchable, promotable, deferred, or review-pending work");
          finish();
          return;
        }
      }
      scheduleDeferredWake();
      refreshSchedulerIdleDiagnostic();
      if (dirtySlices.size || hasDispatchCapacityWork() || unfinishedCount === 0 && active === 0 && consumerPending.size === 0 || unfinishedCount > 0 && active === 0 && pendingCount === 0 && deferred.size === 0 && consumerPending.size === 0)
        wakeScheduler();
    } finally {
      if (cpuStart) {
        const cpu = process.cpuUsage(cpuStart);
        try { onSchedulerEvent({cpuMicros: cpu.user + cpu.system, changedSlices: slicesVisited, visitedSlices: slicesVisited, totalSlices: jobsBySlice.size}); } catch {}
      }
    }
  };
  const runPromise = new Promise(resolve => { resolveHarvest = resolve; });
  if (runDeadlineMs > 0) deadlineTimer = setTimeout(handleRunDeadline, runDeadlineMs);
  scheduleDeferredWake();
  pump();
  await runPromise;

  if (runTerminalFailure) return {status:"failed",batch:null,providerFailures:[...failed.values()].map(row=>row.failure),failure:runTerminalFailure,checkpoint:checkpointPayload(base,completed,deferred,failed,new Date(now()).toISOString(),checkpointState())};
  const failures = [...deferred.values()].map(row => row.defer);
  if (failures.length) {
    const status = deferred.size ? "deferred" : "failed";
    const latestEligibleAt = [...deferred.values()].map(row => row.defer.eligibleAt).sort(cmp).at(-1) || null;
    return {status, batch: null, providerFailures: failures.sort((a, b) => cmp(a.providerId, b.providerId) || cmp(a.requestId, b.requestId)), latestEligibleAt, checkpoint: checkpointPayload(base, completed, deferred, failed, new Date(now()).toISOString(), checkpointState())};
  }
  if (completed.size + earlyStopped.size + failed.size !== jobs.length) throw new Error("pool-first S12 pass matrix is incomplete; refusing batch publication");
  const terminalResults = completedForSlices();

  // Validate that every request did in fact complete before forming any publishable identity.
  const providerPassMatrix = collectProviderPassMatrix(jobs, terminalResults);
  if (!providerPassMatrix.length || providerPassMatrix.some(row => row.status !== "complete" || row.requests.some(request => !terminalResults.has(request.requestId) || !["complete", "early-stopped", "provider-exhausted"].includes(request.status)))) {
    throw new Error("pool-first S12 provider/pass matrix is incomplete; refusing batch publication");
  }
  const batch = assembleBatch({plan, jobs, completed: terminalResults, producerAgent, producerRunId, planPath, planContentSha256, s12ReuseIdentitySha256, isApiSlot: isApi, generatedAt: new Date(now()).toISOString()});
  // The source plan's active allocations must remain discoverable even when their provider class
  // returned no candidates; the typed true-empty overflow rows record that exact case.
  for (const item of plan.items) if (isApi(item) && !Object.hasOwn(batch.items, item.name)) throw new Error(`pool-first S12 omitted API slot ${item.name}`);
  return {status: "succeeded", batch, sliceConsumerFailures: Object.fromEntries(sliceConsumerFailures), providerFailures: [...failed.values()].map(row => row.failure), earlyStoppedJobs: earlyStopped.size, sealedSliceCount: sealedSlices.size, checkpoint: checkpointPayload(base, completed, deferred, failed, new Date(now()).toISOString(), checkpointState())};
}

/** Invoke one atomic publisher only for a complete pool batch. */
export function publishCompletePoolBatch(result, publish) {
  if (typeof publish !== "function") throw new TypeError("pool batch publisher is required");
  if (result?.status !== "succeeded" || !result.batch?.poolBatchComplete || result.batch.complete === false) {
    const error = new Error("pool-first S12 batch is incomplete and cannot be published");
    error.code = result?.status === "deferred" ? "S12_POOL_HARVEST_DEFERRED" : "S12_POOL_HARVEST_INCOMPLETE";
    error.defer = result?.status === "deferred" ? {eligibleAt: result.latestEligibleAt, providers: result.providerFailures} : undefined;
    throw error;
  }
  const matrix = result.batch.providerPassMatrix;
  if (!Array.isArray(matrix) || !matrix.length || matrix.some(row => row?.status !== "complete" || !Array.isArray(row.requests) || !row.requests.length || row.requests.some(request => !request?.requestId)))
    throw new Error("pool-first S12 batch has no complete provider/pass matrix; refusing publication");
  candidateBatchPoolBinding(result.batch);
  return publish(result.batch);
}

/** Reusable only when both the current immutable plan identity and complete-pass batch agree. */
export function poolBatchMatchesPlan(batch, plan, s12ReuseIdentitySha256 = "") {
  try {
    validatePoolPlan(plan);
    return batch?.flowId === FLOW_IDS.POOL_FIRST && batch.poolBatchComplete === true &&
      batch.flowIdentitySha256 === plan.flowIdentitySha256 && batch.sourcePlanSha256 === plan.sourcePlanSha256 &&
      batch.sourceLedgerSha256 === plan.sourceLedgerSha256 && batch.coverageEntitiesSha256 === plan.coverageEntitiesSha256 &&
      (!s12ReuseIdentitySha256 || batch.s12ReuseIdentitySha256 === s12ReuseIdentitySha256) &&
      Array.isArray(batch.providerPassMatrix) && batch.providerPassMatrix.length > 0 &&
      batch.providerPassMatrix.every(row => row?.status === "complete");
  } catch {
    return false;
  }
}

export const poolAdapterInternals = Object.freeze({sha, safeCandidate, requestIdentity, providerRequestIdentity, assembleBatch});
