#!/usr/bin/env node
// Offline shadow comparison over already captured episode evidence. This file makes no provider,
// model, media, or reviewer calls. It never writes to a source artifact or production state.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {
  FLOW_CONTRACTS,
  FLOW_IDS,
  createFlowIdentity,
  hashCanonical,
  resolveMediaFlow,
} from "./lib/media_flow_identity.mjs";
import {assertObservationalToolRegistered} from "./lib/gate_integrity.mjs";
import {episodeFrom} from "./lib/stage_journal.mjs";
import {resolveDomainStrategy} from "./lib/domain_strategy.mjs";
import {writeJson} from "./lib/files.mjs";

export const POOL_SHADOW_SCHEMA_VERSION = 1;
export const POOL_SHADOW_PERCENTILE_METHOD = "nearest-rank-v1";
export const POOL_SHADOW_SOURCE_HASH_KEYS = Object.freeze([
  "sourcePlanSha256",
  "candidateBatchSha256",
  "stageJournalSha256",
  "episodeMetricsSha256",
  "llmRoutingSha256",
]);
export const POOL_SHADOW_OBSERVATION_KINDS = Object.freeze([
  "provider-search",
  "vision-tag",
  "exact-use",
  "stage-run",
  "materialization",
  "rights-recheck",
]);
const SHA256 = /^[a-f0-9]{64}$/;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;
const DEFER_TYPES = new Set(["quota", "transport", "rights", "policy", "unavailable"]);
const COMPLETION = new Set(["completed", "partial", "failed", "deferred", "unavailable"]);
const RIGHTS_OUTCOMES = new Set(["available", "unavailable", "expired", "withdrawn", "unknown"]);
const OVERFLOW_REASONS = new Set([
  "omitted-by-cap", "true-empty", "rights-blocked", "transport-deferred", "semantic-miss", "unavailable-source",
]);
const FRONTIER_KINDS = new Set(["resume-page", "rights-recheck", "provider-retry", "query-revision", "source-escalation", "none"]);
const SOURCE_FILES = Object.freeze({
  sourcePlanSha256: "build/media_plan.json",
  candidateBatchSha256: "assets/history/_review/candidates.json",
  stageJournalSha256: "build/stage_journal.json",
  episodeMetricsSha256: "build/analytics/episode_metrics.json",
  llmRoutingSha256: "build/config/llm_routing.json",
});

function fail(message) {
  const error = new Error(message);
  error.code = "INVALID_POOL_SHADOW_TELEMETRY";
  throw error;
}

function exactKeys(value, keys, name) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${name} must be an object`);
  const expected = new Set(keys);
  for (const key of Object.keys(value)) if (!expected.has(key)) fail(`${name} has unsupported field ${key}`);
  for (const key of keys) if (!Object.hasOwn(value, key)) fail(`${name}.${key} is required`);
}

function safeId(value, name, {nullable = false} = {}) {
  if (nullable && value === null) return null;
  if (typeof value !== "string" || !SAFE_ID.test(value) || /^https?:\/\//i.test(value) || /^www\./i.test(value)) fail(`${name} must be a safe identifier`);
  return value;
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function countOrNull(value, name) {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || value < 0) fail(`${name} must be a non-negative integer or null`);
  return value;
}

function millisecondsOrNull(value, name) {
  if (value === null) return null;
  if (!Number.isFinite(value) || value < 0) fail(`${name} must be a non-negative number or null`);
  return value;
}

function sha(value, name) {
  if (typeof value !== "string" || !SHA256.test(value)) fail(`${name} must be lowercase SHA-256 hex`);
  return value;
}

function isoOrNull(value, name) {
  if (value === null) return null;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) || !/^\d{4}-\d\d-\d\dT/.test(value)) fail(`${name} must be an ISO timestamp or null`);
  return value;
}

function normalizeSourceHashes(value, name = "sourceHashes") {
  exactKeys(value, POOL_SHADOW_SOURCE_HASH_KEYS, name);
  return Object.fromEntries(POOL_SHADOW_SOURCE_HASH_KEYS.map(key => [key, sha(value[key], `${name}.${key}`)]));
}

function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function normalizeModel(value, name) {
  exactKeys(value, ["requested", "returned", "inputTokens", "outputTokens"], name);
  const requested = safeId(value.requested, `${name}.requested`, {nullable: true});
  const returned = safeId(value.returned, `${name}.returned`, {nullable: true});
  return {
    requested,
    returned,
    inputTokens: countOrNull(value.inputTokens, `${name}.inputTokens`),
    outputTokens: countOrNull(value.outputTokens, `${name}.outputTokens`),
  };
}

function normalizeObservation(value, index, sourceHashes, flowIdentity) {
  const name = `observations[${index}]`;
  exactKeys(value, [
    "observationId", "kind", "stage", "provider", "entityId", "mediaType", "requiredPass", "page", "cacheHit",
    "model", "reviewerIdentity", "completionStatus", "requestCount", "candidateCount", "bytesTransferred",
    "previewBytes", "attachmentBytes", "materializations", "reuseCount", "imagesPerRequest", "retryCount",
    "activeWorkMs", "cooldownWaitMs", "defer", "finalDisposition", "rightsOutcome", "sourceHashes", "cost",
  ], name);
  if (!POOL_SHADOW_OBSERVATION_KINDS.includes(value.kind)) fail(`${name}.kind is unsupported`);
  if (!COMPLETION.has(value.completionStatus)) fail(`${name}.completionStatus is unsupported`);
  const rowHashes = normalizeSourceHashes(value.sourceHashes, `${name}.sourceHashes`);
  if (!sameJson(rowHashes, sourceHashes)) fail(`${name} is not bound to the current source hashes`);
  if (["provider-search", "vision-tag", "exact-use"].includes(value.kind) && value.provider === null) fail(`${name}.provider is required for request observations`);
  if (["vision-tag", "exact-use"].includes(value.kind) && value.reviewerIdentity === null) fail(`${name}.reviewerIdentity is required for review observations`);
  if (["vision-tag", "exact-use"].includes(value.kind) && value.imagesPerRequest === null) fail(`${name}.imagesPerRequest is required for review observations`);
  if (value.kind === "rights-recheck" && !RIGHTS_OUTCOMES.has(value.rightsOutcome)) fail(`${name}.rightsOutcome is required for a rights recheck`);
  if (value.kind !== "rights-recheck" && value.rightsOutcome !== null) fail(`${name}.rightsOutcome is only valid for rights rechecks`);
  if (value.cacheHit !== null && typeof value.cacheHit !== "boolean") fail(`${name}.cacheHit must be boolean or null`);
  if (value.page !== null && (!Number.isSafeInteger(value.page) || value.page < 1)) fail(`${name}.page must be a positive integer or null`);
  if (value.mediaType !== null && !["image", "video", "audio", "diagram", "three-d", "other"].includes(value.mediaType)) fail(`${name}.mediaType is unsupported`);
  if (value.defer !== null) {
    exactKeys(value.defer, ["type", "nextEligibleAt"], `${name}.defer`);
    if (!DEFER_TYPES.has(value.defer.type)) fail(`${name}.defer.type is unsupported`);
    isoOrNull(value.defer.nextEligibleAt, `${name}.defer.nextEligibleAt`);
  }
  if (value.completionStatus === "deferred" && value.defer === null) fail(`${name} deferred completion needs a typed defer`);
  if (value.completionStatus !== "deferred" && value.defer !== null) fail(`${name} only a deferred observation may carry a defer`);

  const model = normalizeModel(value.model, `${name}.model`);
  const cost = value.cost;
  exactKeys(cost, ["status", "amountUsd"], `${name}.cost`);
  if (!new Set(["known", "unavailable", "not-applicable"]).has(cost.status)) fail(`${name}.cost.status is unsupported`);
  if (cost.status === "known") {
    if (!Number.isFinite(cost.amountUsd) || cost.amountUsd < 0) fail(`${name}.cost.amountUsd must be non-negative when known`);
  } else if (cost.amountUsd !== null) fail(`${name}.cost.amountUsd must be null unless known`);
  if ((model.requested || model.returned) && cost.status === "not-applicable") fail(`${name} model usage needs a known or unavailable cost status`);

  const normalized = {
    observationId: safeId(value.observationId, `${name}.observationId`),
    kind: value.kind,
    stage: safeId(value.stage, `${name}.stage`),
    provider: safeId(value.provider, `${name}.provider`, {nullable: true}),
    entityId: safeId(value.entityId, `${name}.entityId`, {nullable: true}),
    mediaType: value.mediaType,
    requiredPass: safeId(value.requiredPass, `${name}.requiredPass`, {nullable: true}),
    page: value.page,
    cacheHit: value.cacheHit,
    model,
    reviewerIdentity: safeId(value.reviewerIdentity, `${name}.reviewerIdentity`, {nullable: true}),
    completionStatus: value.completionStatus,
    requestCount: countOrNull(value.requestCount, `${name}.requestCount`),
    candidateCount: countOrNull(value.candidateCount, `${name}.candidateCount`),
    bytesTransferred: countOrNull(value.bytesTransferred, `${name}.bytesTransferred`),
    previewBytes: countOrNull(value.previewBytes, `${name}.previewBytes`),
    attachmentBytes: countOrNull(value.attachmentBytes, `${name}.attachmentBytes`),
    materializations: countOrNull(value.materializations, `${name}.materializations`),
    reuseCount: countOrNull(value.reuseCount, `${name}.reuseCount`),
    imagesPerRequest: countOrNull(value.imagesPerRequest, `${name}.imagesPerRequest`),
    retryCount: countOrNull(value.retryCount, `${name}.retryCount`),
    activeWorkMs: millisecondsOrNull(value.activeWorkMs, `${name}.activeWorkMs`),
    cooldownWaitMs: millisecondsOrNull(value.cooldownWaitMs, `${name}.cooldownWaitMs`),
    defer: value.defer === null ? null : {type: value.defer.type, nextEligibleAt: value.defer.nextEligibleAt},
    finalDisposition: safeId(value.finalDisposition, `${name}.finalDisposition`, {nullable: true}),
    rightsOutcome: value.rightsOutcome,
    sourceHashes: rowHashes,
    flowId: FLOW_IDS.LEGACY,
    flowIdentitySha256: flowIdentity.flowIdentitySha256,
    cost: {status: cost.status, amountUsd: cost.amountUsd},
  };
  normalized.bindingSha256 = hashCanonical({sourceHashes: rowHashes, observation: normalized});
  return normalized;
}

function normalizeProjection(value, sourceHashes) {
  exactKeys(value, ["sourceHashes", "entities"], "projectionInput");
  const projectionHashes = normalizeSourceHashes(value.sourceHashes, "projectionInput.sourceHashes");
  if (!sameJson(projectionHashes, sourceHashes)) fail("pool projection does not use the measured source hashes");
  if (!Array.isArray(value.entities)) fail("projectionInput.entities must be an array");
  const seenEntities = new Set();
  const entities = value.entities.map((entity, index) => {
    const name = `projectionInput.entities[${index}]`;
    exactKeys(entity, ["entityId", "mediaType", "candidates", "overflowGaps"], name);
    const entityId = safeId(entity.entityId, `${name}.entityId`);
    if (!["image", "video", "audio", "diagram", "three-d", "other"].includes(entity.mediaType)) fail(`${name}.mediaType is unsupported`);
    const entityKey = `${entityId}\0${entity.mediaType}`;
    if (seenEntities.has(entityKey)) fail(`duplicate projection entity/media type ${entityId}/${entity.mediaType}`);
    seenEntities.add(entityKey);
    if (!Array.isArray(entity.candidates) || !Array.isArray(entity.overflowGaps)) fail(`${name} candidates and overflowGaps must be arrays`);
    const ids = new Set();
    const candidates = entity.candidates.map((candidate, candidateIndex) => {
      exactKeys(candidate, ["candidateId", "contentSha256"], `${name}.candidates[${candidateIndex}]`);
      const candidateId = safeId(candidate.candidateId, `${name}.candidates[${candidateIndex}].candidateId`);
      if (ids.has(candidateId)) fail(`${name} contains duplicate candidate ${candidateId}`);
      ids.add(candidateId);
      return {candidateId, contentSha256: sha(candidate.contentSha256, `${name}.candidates[${candidateIndex}].contentSha256`)};
    }).sort((a, b) => compareText(a.candidateId, b.candidateId));
    const overflowGaps = entity.overflowGaps.map((gap, gapIndex) => {
      exactKeys(gap, ["reason", "omittedCandidateCount", "frontierKind"], `${name}.overflowGaps[${gapIndex}]`);
      if (!OVERFLOW_REASONS.has(gap.reason)) fail(`${name}.overflowGaps[${gapIndex}].reason is unsupported`);
      if (!FRONTIER_KINDS.has(gap.frontierKind)) fail(`${name}.overflowGaps[${gapIndex}].frontierKind is unsupported`);
      if (!Number.isSafeInteger(gap.omittedCandidateCount) || gap.omittedCandidateCount < 0) fail(`${name}.overflowGaps[${gapIndex}].omittedCandidateCount is invalid`);
      if (gap.reason === "omitted-by-cap" && gap.omittedCandidateCount < 1) fail(`${name} omitted-by-cap gap must omit at least one candidate`);
      return {reason: gap.reason, omittedCandidateCount: gap.omittedCandidateCount, frontierKind: gap.frontierKind};
    }).sort((a, b) => compareText(a.reason, b.reason) || compareText(a.frontierKind, b.frontierKind) || a.omittedCandidateCount - b.omittedCandidateCount);
    return {entityId, mediaType: entity.mediaType, candidates, overflowGaps};
  }).sort((a, b) => compareText(a.entityId, b.entityId) || compareText(a.mediaType, b.mediaType));
  return {sourceHashes: projectionHashes, entities};
}

function sumMetric(rows, key, filter = () => true) {
  const selected = rows.filter(filter);
  const known = selected.map(row => row[key]).filter(value => value !== null);
  return {value: known.length ? known.reduce((total, value) => total + value, 0) : null, unknownObservations: selected.length - known.length};
}

function sumNumberMetric(rows, key, filter = () => true) {
  const selected = rows.filter(filter);
  const known = selected.map(row => row[key]).filter(value => value !== null);
  return {value: known.length ? known.reduce((total, value) => total + value, 0) : null, unknownObservations: selected.length - known.length};
}

function percentile(values, p) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil(p * ordered.length) - 1);
  return ordered[index];
}

function latencySummary(rows) {
  const values = rows.filter(row => row.completionStatus === "completed" && row.activeWorkMs !== null).map(row => row.activeWorkMs);
  return {
    samples: values.length,
    activeWorkMsP50: percentile(values, 0.5),
    activeWorkMsP95: percentile(values, 0.95),
    percentileMethod: POOL_SHADOW_PERCENTILE_METHOD,
  };
}

function groupRows(rows, keyFn) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyFn(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

function summarizeMeasured(observations, ceilingUsd) {
  const requests = observations.filter(row => ["provider-search", "vision-tag", "exact-use"].includes(row.kind));
  const modelRows = observations.filter(row => row.model.requested || row.model.returned);
  const knownCosts = modelRows.filter(row => row.cost.status === "known");
  const unknownCostCount = modelRows.filter(row => row.cost.status === "unavailable").length;
  const costKnown = modelRows.length > 0 && unknownCostCount === 0 && knownCosts.length === modelRows.length;
  const costUsd = costKnown ? knownCosts.reduce((total, row) => total + row.cost.amountUsd, 0) : null;
  const byStage = [...groupRows(observations.filter(row => row.kind === "stage-run"), row => row.stage)].map(([stage, rows]) => ({stage, ...latencySummary(rows), retryCount: sumMetric(rows, "retryCount")})).sort((a, b) => compareText(a.stage, b.stage));
  const byProviderModel = [...groupRows(requests, row => JSON.stringify([row.stage, row.provider, row.model.requested, row.model.returned]))]
    .map(([, rows]) => ({
      stage: rows[0].stage,
      provider: rows[0].provider,
      requestedModel: rows[0].model.requested,
      returnedModel: rows[0].model.returned,
      requestCount: sumMetric(rows, "requestCount"),
      retryCount: sumMetric(rows, "retryCount"),
      bytesTransferred: sumMetric(rows, "bytesTransferred", row => row.kind === "provider-search"),
      ...latencySummary(rows),
      reviewerIdentities: [...new Set(rows.filter(row => row.reviewerIdentity).map(row => row.reviewerIdentity))].sort(compareText),
    }))
    .sort((a, b) => compareText(`${a.stage}/${a.provider}/${a.requestedModel || ""}/${a.returnedModel || ""}`, `${b.stage}/${b.provider}/${b.requestedModel || ""}/${b.returnedModel || ""}`));
  const defers = observations.filter(row => row.defer !== null);
  const deferCounts = Object.fromEntries([...DEFER_TYPES].sort(compareText).map(type => [type, defers.filter(row => row.defer.type === type).length]));
  const reviewEvents = observations.filter(row => row.kind === "vision-tag" || row.kind === "exact-use");
  const dispositionCounts = kind => Object.fromEntries([...new Set(observations.filter(row => row.kind === kind && row.finalDisposition).map(row => row.finalDisposition))].sort().map(value => [value, observations.filter(row => row.kind === kind && row.finalDisposition === value).length]));
  const rightsRows = observations.filter(row => row.kind === "rights-recheck");
  const rightsOutcomes = Object.fromEntries([...RIGHTS_OUTCOMES].sort(compareText).map(value => [value, rightsRows.filter(row => row.rightsOutcome === value).length]));
  const providerRows = observations.filter(row => row.kind === "provider-search");
  const tokenSummary = key => {
    const values = modelRows.map(row => row.model[key]);
    const known = values.filter(value => value !== null);
    return {value: known.length ? known.reduce((total, value) => total + value, 0) : null, unknownObservations: values.length - known.length};
  };
  return {
    requestCounts: {
      providerSearch: sumMetric(observations, "requestCount", row => row.kind === "provider-search"),
      visionTag: sumMetric(observations, "requestCount", row => row.kind === "vision-tag"),
      exactUse: sumMetric(observations, "requestCount", row => row.kind === "exact-use"),
    },
    candidateCount: sumMetric(providerRows, "candidateCount"),
    bytesTransferred: sumMetric(providerRows, "bytesTransferred"),
    previewBytes: sumMetric(observations, "previewBytes", row => row.kind === "materialization"),
    attachmentBytes: sumMetric(reviewEvents, "attachmentBytes"),
    materializations: sumMetric(observations, "materializations", row => row.kind === "materialization"),
    reuseCount: sumMetric(observations, "reuseCount", row => row.kind === "materialization"),
    cooldownWaitMs: sumNumberMetric(observations, "cooldownWaitMs"),
    retries: sumMetric(requests, "retryCount"),
    deferCounts,
    quotaDeferCount: deferCounts.quota,
    transportDeferCount: deferCounts.transport,
    nextEligibleAt: defers.map(row => row.defer.nextEligibleAt).filter(Boolean).sort(compareText),
    finalDispositionCounts: {
      providerSearch: dispositionCounts("provider-search"),
      visionTag: dispositionCounts("vision-tag"),
      exactUse: dispositionCounts("exact-use"),
    },
    exactUseOutcomes: (() => {
      const rows = observations.filter(row => row.kind === "exact-use");
      const accepted = rows.filter(row => row.finalDisposition === "accepted").length;
      const gaps = rows.filter(row => row.finalDisposition === "gap").length;
      const conflicts = rows.filter(row => row.finalDisposition === "conflict").length;
      const terminal = accepted + gaps;
      return {accepted, gaps, conflicts, terminal, acceptanceRate: terminal ? accepted / terminal : null, gapRate: terminal ? gaps / terminal : null};
    })(),
    rightsRecheckOutcomes: rightsOutcomes,
    imageCountsPerReviewRequest: {
      samples: reviewEvents.filter(row => row.imagesPerRequest !== null).length,
      p50: percentile(reviewEvents.filter(row => row.imagesPerRequest !== null).map(row => row.imagesPerRequest), 0.5),
      p95: percentile(reviewEvents.filter(row => row.imagesPerRequest !== null).map(row => row.imagesPerRequest), 0.95),
      percentileMethod: POOL_SHADOW_PERCENTILE_METHOD,
    },
    tokens: {input: tokenSummary("inputTokens"), output: tokenSummary("outputTokens")},
    cost: {
      status: costKnown ? "known" : "unavailable",
      amountUsd: costUsd,
      unknownModelCostObservations: unknownCostCount + (modelRows.length === 0 ? 1 : 0),
      episodeCeilingUsd: ceilingUsd,
      withinEpisodeCeiling: costKnown ? costUsd <= ceilingUsd : null,
    },
    byStage,
    byProviderModel,
  };
}

function summarizeProjection(projectionInput) {
  const perEntity = projectionInput.entities.map(entity => {
    const uniqueContent = new Set(entity.candidates.map(candidate => candidate.contentSha256));
    const overflowCounts = Object.fromEntries([...OVERFLOW_REASONS].sort(compareText).map(reason => [reason, entity.overflowGaps.filter(gap => gap.reason === reason).length]));
    return {
      entityId: entity.entityId,
      mediaType: entity.mediaType,
      sourceCandidateCount: entity.candidates.length,
      uniqueContentCount: uniqueContent.size,
      sliceCount: Math.ceil(uniqueContent.size / 250),
      overflowGapCount: entity.overflowGaps.length,
      omittedCandidateCount: entity.overflowGaps.reduce((total, gap) => total + gap.omittedCandidateCount, 0),
      overflowCounts,
    };
  });
  const contentHashes = new Set(projectionInput.entities.flatMap(entity => entity.candidates.map(candidate => candidate.contentSha256)));
  const canonicalInput = projectionInput.entities.map(entity => ({
    entityId: entity.entityId,
    mediaType: entity.mediaType,
    candidates: entity.candidates,
    overflowGaps: entity.overflowGaps,
  }));
  const projectionInputSha256 = hashCanonical(canonicalInput);
  const flowContractSha256 = hashCanonical(FLOW_CONTRACTS[FLOW_IDS.POOL_FIRST]);
  const projectionSha256 = hashCanonical({
    projectedFlowId: FLOW_IDS.POOL_FIRST,
    flowContractSha256,
    sourceHashes: projectionInput.sourceHashes,
    projectionInputSha256,
  });
  return {
    flowId: FLOW_IDS.POOL_FIRST,
    flowContractSha256,
    sourceHashes: projectionInput.sourceHashes,
    projectionInputSha256,
    projectionSha256,
    candidatePoolSize: contentHashes.size,
    sourceCandidateCount: perEntity.reduce((total, entity) => total + entity.sourceCandidateCount, 0),
    entityCount: perEntity.length,
    sliceCount: perEntity.reduce((total, entity) => total + entity.sliceCount, 0),
    overflowGapCount: perEntity.reduce((total, entity) => total + entity.overflowGapCount, 0),
    omittedCandidateCount: perEntity.reduce((total, entity) => total + entity.omittedCandidateCount, 0),
    overflowCounts: Object.fromEntries([...OVERFLOW_REASONS].sort(compareText).map(reason => [reason, perEntity.reduce((total, entity) => total + entity.overflowCounts[reason], 0)])),
    perEntity,
    rightsEligibility: "not-projected",
    exactUseAcceptance: "not-projected",
    assignmentConflicts: "not-projected",
  };
}

/** Build a deterministic report from already captured legacy observations and candidate evidence. */
export function buildPoolShadowReport(input, {costCeilingUsd, generatedAt = new Date().toISOString()} = {}) {
  exactKeys(input, ["episode", "identity", "sourceHashes", "observations", "projectionInput", "requiredProviderIds"], "capture");
  if (typeof input.episode !== "string" || !input.episode.trim()) fail("capture.episode must be resolved from active episode identity");
  if (!Number.isFinite(costCeilingUsd) || costCeilingUsd < 0) fail("costCeilingUsd must come from the active routing config");
  isoOrNull(generatedAt, "generatedAt");
  const selected = resolveMediaFlow();
  if (!selected.ok || selected.flowId !== FLOW_IDS.LEGACY) fail("shadow measurement requires the configured legacy flow to remain the active default");
  exactKeys(input.identity, ["channelId", "strategyId", "profileSha256"], "capture.identity");
  const flowIdentity = createFlowIdentity({
    flowId: FLOW_IDS.LEGACY,
    episode: input.episode,
    channelId: safeId(input.identity.channelId, "capture.identity.channelId"),
    strategyId: safeId(input.identity.strategyId, "capture.identity.strategyId"),
    profileSha256: sha(input.identity.profileSha256, "capture.identity.profileSha256"),
  });
  const sourceHashes = normalizeSourceHashes(input.sourceHashes);
  if (!Array.isArray(input.observations) || input.observations.length === 0) fail("capture.observations must contain current measured observations");
  const observations = input.observations.map((row, index) => normalizeObservation(row, index, sourceHashes, flowIdentity));
  const projectionInput = normalizeProjection(input.projectionInput, sourceHashes);
  if (!Array.isArray(input.requiredProviderIds)) fail("capture.requiredProviderIds must be an array");
  const requiredProviderIds = [...new Set(input.requiredProviderIds.map((value, index) => safeId(value, `requiredProviderIds[${index}]`)))].sort(compareText);
  if (requiredProviderIds.length !== input.requiredProviderIds.length) fail("requiredProviderIds contains duplicates");
  const observedProviderIds = [...new Set(observations.filter(row => row.kind === "provider-search").map(row => row.provider).filter(Boolean))].sort(compareText);
  const providerCoverage = {
    requiredProviderIds,
    observedProviderIds,
    accountedFor: requiredProviderIds.every(provider => observedProviderIds.includes(provider)),
    missingProviderIds: requiredProviderIds.filter(provider => !observedProviderIds.includes(provider)),
  };
  const measured = summarizeMeasured(observations, costCeilingUsd);
  const projected = summarizeProjection(projectionInput);
  const categoriesPresent = ["stage-run", "provider-search", "vision-tag", "exact-use", "materialization", "rights-recheck"]
    .every(kind => observations.some(row => row.kind === kind));
  const timingPresent = ["stage-run", "provider-search", "vision-tag", "exact-use"]
    .every(kind => observations.some(row => row.kind === kind && row.completionStatus === "completed" && row.activeWorkMs !== null));
  const allRequestCountsKnown = observations.filter(row => ["provider-search", "vision-tag", "exact-use"].includes(row.kind)).every(row => row.requestCount !== null);
  const allCandidateCountsKnown = observations.filter(row => row.kind === "provider-search").every(row => row.candidateCount !== null);
  const allProviderBytesKnown = observations.filter(row => row.kind === "provider-search").every(row => row.bytesTransferred !== null);
  const allPreviewBytesKnown = observations.filter(row => row.kind === "materialization").every(row => row.previewBytes !== null);
  const allAttachmentBytesKnown = observations.filter(row => row.kind === "vision-tag" || row.kind === "exact-use").every(row => row.attachmentBytes !== null);
  const allMaterializationCountsKnown = observations.filter(row => row.kind === "materialization").every(row => row.materializations !== null && row.reuseCount !== null);
  const allBytesKnown = allProviderBytesKnown && allPreviewBytesKnown && allAttachmentBytesKnown;
  const readiness = {
    categoriesPresent,
    timingPresent,
    retriesKnown: measured.retries.unknownObservations === 0,
    bytesKnown: allBytesKnown && measured.bytesTransferred.unknownObservations === 0,
    candidateCountsKnown: allCandidateCountsKnown && measured.candidateCount.unknownObservations === 0,
    materializationCountsKnown: allMaterializationCountsKnown && measured.materializations.unknownObservations === 0 && measured.reuseCount.unknownObservations === 0,
    providerCoverageComplete: providerCoverage.accountedFor,
    costKnownOrExplicitlyUnavailable: measured.cost.status === "known" || measured.cost.unknownModelCostObservations > 0,
    sufficientForW110BReview: categoriesPresent && timingPresent && allRequestCountsKnown && allBytesKnown
      && allCandidateCountsKnown && allMaterializationCountsKnown && providerCoverage.accountedFor
      && measured.retries.unknownObservations === 0
      && (measured.cost.status === "known" || measured.cost.unknownModelCostObservations > 0),
    cutoverEligible: false,
  };
  const report = {
    schemaVersion: POOL_SHADOW_SCHEMA_VERSION,
    generatedAt,
    episode: input.episode,
    percentileMethod: POOL_SHADOW_PERCENTILE_METHOD,
    measured: {
      flowId: FLOW_IDS.LEGACY,
      flowIdentity,
      sourceHashes,
      observations,
      summary: measured,
      providerCoverage,
      readiness,
    },
    projected,
  };
  report.reportSha256 = hashCanonical(report);
  validatePoolShadowReport(report);
  return report;
}

/** Runtime structural validation corresponding to pool_shadow_telemetry.schema.json. */
export function validatePoolShadowReport(report) {
  exactKeys(report, ["schemaVersion", "generatedAt", "episode", "percentileMethod", "measured", "projected", "reportSha256"], "report");
  if (report.schemaVersion !== POOL_SHADOW_SCHEMA_VERSION) fail("report schemaVersion is unsupported");
  isoOrNull(report.generatedAt, "report.generatedAt");
  if (typeof report.episode !== "string" || !report.episode.trim()) fail("report.episode is required");
  if (report.percentileMethod !== POOL_SHADOW_PERCENTILE_METHOD) fail("report percentile method is unsupported");
  exactKeys(report.measured, ["flowId", "flowIdentity", "sourceHashes", "observations", "summary", "providerCoverage", "readiness"], "report.measured");
  if (report.measured.flowId !== FLOW_IDS.LEGACY) fail("measured flow must be legacy-per-slot-v1");
  exactKeys(report.measured.flowIdentity, ["schemaVersion", "flowId", "episode", "channelId", "strategyId", "profileSha256", "flowContractSha256", "flowIdentitySha256"], "report.measured.flowIdentity");
  if (report.measured.flowIdentity.flowId !== FLOW_IDS.LEGACY || report.measured.flowIdentity.episode !== report.episode) fail("measured flow identity is not the current legacy episode");
  sha(report.measured.flowIdentity.flowIdentitySha256, "report.measured.flowIdentity.flowIdentitySha256");
  const {flowIdentitySha256: identityHash, ...identityBody} = report.measured.flowIdentity;
  if (hashCanonical(identityBody) !== identityHash) fail("measured flow identity hash does not bind its contents");
  normalizeSourceHashes(report.measured.sourceHashes, "report.measured.sourceHashes");
  if (!Array.isArray(report.measured.observations) || report.measured.observations.length === 0) fail("report needs measured observations");
  for (const row of report.measured.observations) {
    exactKeys(row, [
      "observationId", "kind", "stage", "provider", "entityId", "mediaType", "requiredPass", "page", "cacheHit", "model",
      "reviewerIdentity", "completionStatus", "requestCount", "candidateCount", "bytesTransferred", "previewBytes", "attachmentBytes",
      "materializations", "reuseCount", "imagesPerRequest", "retryCount", "activeWorkMs", "cooldownWaitMs", "defer", "finalDisposition",
      "rightsOutcome", "sourceHashes", "flowId", "flowIdentitySha256", "cost", "bindingSha256",
    ], "report.measured.observation");
    if (row.flowId !== report.measured.flowId || row.flowIdentitySha256 !== report.measured.flowIdentity.flowIdentitySha256) fail("observation flow identity differs from report");
    if (!sameJson(row.sourceHashes, report.measured.sourceHashes)) fail("observation source hashes differ from report");
    sha(row.bindingSha256, "observation.bindingSha256");
    const {bindingSha256, ...observationBody} = row;
    if (hashCanonical({sourceHashes: row.sourceHashes, observation: observationBody}) !== bindingSha256) fail("observation binding hash does not bind current source hashes and metrics");
  }
  exactKeys(report.measured.summary, [
    "requestCounts", "candidateCount", "bytesTransferred", "previewBytes", "attachmentBytes", "materializations", "reuseCount", "cooldownWaitMs",
    "retries", "deferCounts", "quotaDeferCount", "transportDeferCount", "nextEligibleAt", "finalDispositionCounts", "exactUseOutcomes",
    "rightsRecheckOutcomes", "imageCountsPerReviewRequest", "tokens", "cost", "byStage", "byProviderModel",
  ], "report.measured.summary");
  exactKeys(report.measured.providerCoverage, ["requiredProviderIds", "observedProviderIds", "accountedFor", "missingProviderIds"], "report.measured.providerCoverage");
  exactKeys(report.measured.readiness, ["categoriesPresent", "timingPresent", "retriesKnown", "bytesKnown", "candidateCountsKnown", "materializationCountsKnown", "providerCoverageComplete", "costKnownOrExplicitlyUnavailable", "sufficientForW110BReview", "cutoverEligible"], "report.measured.readiness");
  if (report.projected?.flowId !== FLOW_IDS.POOL_FIRST) fail("projected flow must be separately labeled pool-first-v1");
  exactKeys(report.projected, [
    "flowId", "flowContractSha256", "sourceHashes", "projectionInputSha256", "projectionSha256", "candidatePoolSize", "sourceCandidateCount",
    "entityCount", "sliceCount", "overflowGapCount", "omittedCandidateCount", "overflowCounts", "perEntity", "rightsEligibility", "exactUseAcceptance", "assignmentConflicts",
  ], "report.projected");
  if (!sameJson(report.projected.sourceHashes, report.measured.sourceHashes)) fail("projection source hashes differ from measurements");
  sha(report.projected.flowContractSha256, "projected.flowContractSha256");
  if (report.projected.flowContractSha256 !== hashCanonical(FLOW_CONTRACTS[FLOW_IDS.POOL_FIRST])) fail("projected flow contract hash differs from the frozen W101 interface");
  sha(report.projected.projectionInputSha256, "projected.projectionInputSha256");
  sha(report.projected.projectionSha256, "projected.projectionSha256");
  if (report.projected.projectionSha256 !== hashCanonical({projectedFlowId: FLOW_IDS.POOL_FIRST, flowContractSha256: report.projected.flowContractSha256, sourceHashes: report.projected.sourceHashes, projectionInputSha256: report.projected.projectionInputSha256})) fail("projection hash does not bind its source evidence");
  if (report.projected.rightsEligibility !== "not-projected" || report.projected.exactUseAcceptance !== "not-projected" || report.projected.assignmentConflicts !== "not-projected") fail("projection cannot infer rights, exact-use acceptance, or assignment conflicts");
  sha(report.reportSha256, "report.reportSha256");
  const {reportSha256, ...unsigned} = report;
  if (hashCanonical(unsigned) !== reportSha256) fail("reportSha256 does not bind the report contents");
  return true;
}

function hashFile(file) {
  const digest = crypto.createHash("sha256");
  const data = fs.readFileSync(file);
  digest.update(data);
  return digest.digest("hex");
}

function readJson(file, label) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { fail(`${label} is missing or malformed: ${error.message}`); }
}

function loadEpisodeContext(root) {
  const episode = episodeFrom(root);
  if (!episode) fail("active episode identity is unavailable");
  const profileFile = path.join(root, "build/intelligence/channel_profile.json");
  const profile = readJson(profileFile, "channel profile");
  const channelId = profile.channel_id || profile.channel_slug || profile.slug;
  const strategy = resolveDomainStrategy(root);
  return {
    episode,
    identity: {channelId, strategyId: strategy.id, profileSha256: hashFile(profileFile)},
  };
}

function loadSourceHashes(root, episode) {
  const result = {};
  for (const [key, relative] of Object.entries(SOURCE_FILES)) {
    const file = path.join(root, relative);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) fail(`required telemetry source is missing: ${relative}`);
    result[key] = hashFile(file);
  }
  const metrics = readJson(path.join(root, SOURCE_FILES.episodeMetricsSha256), "episode metrics");
  if (!metrics.episodes || !Object.hasOwn(metrics.episodes, episode)) fail("episode metrics do not contain the active episode");
  const plan = readJson(path.join(root, SOURCE_FILES.sourcePlanSha256), "media plan");
  const candidates = readJson(path.join(root, SOURCE_FILES.candidateBatchSha256), "candidate batch");
  const journal = readJson(path.join(root, SOURCE_FILES.stageJournalSha256), "stage journal");
  if (plan.episode && plan.episode !== episode) fail("media plan episode differs from active episode identity");
  if (candidates.episode && candidates.episode !== episode) fail("candidate batch episode differs from active episode identity");
  if (journal.episode && String(journal.episode).toUpperCase() !== String(episode).toUpperCase()) fail("stage journal episode differs from active episode identity");
  return result;
}

function activeCostCeiling(root) {
  const config = readJson(path.join(root, "build/config/llm_routing.json"), "LLM routing config");
  const value = config?.ceilings?.perEpisodeUsd;
  if (!Number.isFinite(value) || value < 0) fail("LLM routing config has no valid per-episode cost ceiling");
  return value;
}

function runCli() {
  const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--help") continue;
    if (!["--capture", "--output"].includes(args[index]) || !args[index + 1] || args[index + 1].startsWith("--")) fail(`unsupported or incomplete command argument at position ${index + 1}`);
    index += 1;
  }
  const getArg = name => {
    const index = args.indexOf(name);
    return index < 0 ? null : args[index + 1] || null;
  };
  if (args.includes("--help")) {
    console.log("Usage: node build/tools/pool_shadow_compare.mjs --capture build/analytics/pool_shadow_observations.json [--output build/analytics/pool_shadow_telemetry.json]");
    return;
  }
  assertObservationalToolRegistered("build/tools/pool_shadow_compare.mjs");
  const root = process.cwd();
  const captureRelative = getArg("--capture") || "build/analytics/pool_shadow_observations.json";
  const outputRelative = getArg("--output") || "build/analytics/pool_shadow_telemetry.json";
  const captureFile = path.resolve(root, captureRelative);
  const outputFile = path.resolve(root, outputRelative);
  const analyticsRoot = path.resolve(root, "build/analytics");
  const isInside = (parent, child) => child.startsWith(`${parent}${path.sep}`) && child !== parent;
  if (!isInside(root, captureFile) || !isInside(analyticsRoot, outputFile) || captureFile === outputFile) fail("capture must be a repository input and output must be a distinct build/analytics file");
  const capture = readJson(captureFile, "shadow observation capture");
  const context = loadEpisodeContext(root);
  exactKeys(capture, ["observations", "projectionInput", "requiredProviderIds"], "shadow observation capture");
  const hashes = loadSourceHashes(root, context.episode);
  const report = buildPoolShadowReport({
    episode: context.episode,
    identity: context.identity,
    sourceHashes: hashes,
    observations: capture.observations,
    projectionInput: capture.projectionInput,
    requiredProviderIds: capture.requiredProviderIds,
  }, {costCeilingUsd: activeCostCeiling(root)});
  fs.mkdirSync(path.dirname(outputFile), {recursive: true});
  writeJson(outputFile, report);
  console.log(`pool_shadow_compare.mjs: wrote ${path.relative(root, outputFile)} (${report.measured.observations.length} observations; cutover remains disabled)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) runCli();
