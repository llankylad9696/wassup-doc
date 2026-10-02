// SHARED CANDIDATE-BATCH HASH (2026-07-31, stale-state incident remediation).
//
// fetch_history_media.mjs's assertBatch() computes candidates.json's batchHash from a fixed
// subset of sourcing-relevant fields (immutableBatchPayload, which explicitly includes
// record.outcome) and refuses every downstream stage (strips, review, verify) the moment
// sheet.batchHash stops matching that recomputed value. Any OTHER tool that mutates candidates.json
// in place -- e.g. resolve_review_gaps.mjs converting a beat to documented-miss -- must recompute
// batchHash with this EXACT function afterward, or every downstream stage hard-fails with a
// confusing "Candidate batch changed" error, potentially days later. This was previously a
// duplicated local definition inside fetch_history_media.mjs; extracted here verbatim so there is
// exactly one implementation both tools import (see build/tools/CLAUDE.md: "two copies of a check
// drifting apart is this repo's single most repeated failure").
import crypto from "node:crypto";
import {FLOW_IDS, hashCanonical} from "./media_flow_identity.mjs";
import {validateRegisteredYoutubeExcerpt} from "./registered_youtube_excerpt.mjs";
import {jsonChunks} from "./streaming_json.mjs";

export const hashJson = (value) => {
  const digest = crypto.createHash("sha256");
  for (const chunk of jsonChunks(value)) digest.update(chunk, "utf8");
  return digest.digest("hex");
};
const compareText = (left, right) => left < right ? -1 : left > right ? 1 : 0;

// The per-item half of the payload, factored out so computeItemHash below can build ONE item
// without materializing every other item's payload (a caller looping over n items to find which
// changed was doing O(n^2) work). immutableBatchPayload still maps this over every item, so both
// hashes keep coming from a single definition of the per-item shape.
export function candidateAllocationAliases(candidate, record) {
  if (Array.isArray(candidate?.allocationAliases)) return candidate.allocationAliases;
  if (candidate?.allocationAliasRefs !== undefined) {
    if (!Array.isArray(candidate.allocationAliasRefs) || !Array.isArray(record?.allocationAliases)) throw new TypeError("invalid allocationAliasRefs table");
    return candidate.allocationAliasRefs.map(index => {
      if (!Number.isInteger(index) || index < 0 || index >= record.allocationAliases.length || !record.allocationAliases[index]) throw new TypeError("invalid allocationAliasRefs index");
      return record.allocationAliases[index];
    });
  }
  return record?.allocationAliases ?? [];
}

// Request timing is diagnostic, not sourcing identity; rights and rejection proofs remain bound.
function withoutRequestTiming(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return row;
  const {startedAt, finishedAt, durationMs, ...identity} = row;
  return identity;
}

function poolItemIdentityPayload(record, name) {
  const aliasesFor = (candidate) => {
    const aliases = candidateAllocationAliases(candidate, record);
    if (aliases.some(alias => !alias)) throw new TypeError(`pool-first item ${name} has an invalid allocationAliasRefs index`);
    if (!Array.isArray(aliases)) throw new TypeError(`pool-first item ${name} allocationAliases must be an array`);
    hashCanonical(aliases);
    const normalized = aliases.map((alias, index) => {
      if (!alias || typeof alias !== "object" || Array.isArray(alias) || typeof alias.allocationId !== "string" || !alias.allocationId.trim())
        throw new TypeError(`pool-first item ${name} allocationAliases[${index}] must identify an allocation`);
      // Validate canonical JSON before sorting so unsupported values cannot become unstable identity.
      hashCanonical(alias);
      return alias;
    });
    const encoded = normalized.map((alias) => [hashCanonical(alias), alias]);
    encoded.sort(([left], [right]) => compareText(left, right));
    if (new Set(encoded.map(([digest]) => digest)).size !== encoded.length)
      throw new TypeError(`pool-first item ${name} contains duplicate allocation aliases`);
    return encoded.map(([, alias]) => alias);
  };
  const candidates = record?.candidates;
  if (!Array.isArray(candidates)) throw new TypeError(`pool-first item ${name} must contain a candidate array`);
  const seen = new Set();
  const candidateContent = candidates.map((candidate, index) => {
    if (!candidate || typeof candidate.id !== "string" || !candidate.id.trim())
      throw new TypeError(`pool-first item ${name} candidate ${index} has no stable ID`);
    if (seen.has(candidate.id)) throw new TypeError(`pool-first item ${name} has duplicate candidate ID ${candidate.id}`);
    seen.add(candidate.id);
    if (!/^[a-f0-9]{64}$/.test(String(candidate.contentSha256 || "")))
      throw new TypeError(`pool-first item ${name} candidate ${candidate.id} requires contentSha256`);
    const allocationAliases = aliasesFor(candidate);
    if (!allocationAliases.length) throw new TypeError(`pool-first item ${name} candidate ${candidate.id} requires allocationAliases`);
    let youtubeExcerptEvidenceSha256;
    if (String(candidate.provider || "").toLowerCase() === "youtube") {
      const validation = validateRegisteredYoutubeExcerpt(candidate.youtubeExcerptEvidence, {candidateId: candidate.id, contentSha256: candidate.contentSha256});
      if (!validation.valid) throw new Error(`pool-first YouTube candidate ${candidate.id} is not W186 registered: ${validation.errors.join("; ")}`);
      youtubeExcerptEvidenceSha256 = candidate.youtubeExcerptEvidence.evidenceSha256;
    }
    return {candidateId: candidate.id, contentSha256: candidate.contentSha256, allocationAliases, ...(youtubeExcerptEvidenceSha256 ? {youtubeExcerptEvidenceSha256} : {})};
  }).sort((left, right) => compareText(left.candidateId, right.candidateId));
  return {
    allocationAliasesSha256: hashCanonical(candidateContent.map(({candidateId, allocationAliases}) => ({candidateId, allocationAliases}))),
    candidateContentSha256: hashCanonical(candidateContent.map(({candidateId, contentSha256, youtubeExcerptEvidenceSha256}) => ({candidateId, contentSha256, ...(youtubeExcerptEvidenceSha256 ? {youtubeExcerptEvidenceSha256} : {})}))),
  };
}

const POOL_FLOW_HASH_FIELDS = Object.freeze([
  "flowIdentitySha256",
  "sourcePlanSha256",
  "coverageEntitiesSha256",
  "poolHash",
  "rightsSnapshotSha256",
  "placementHash",
]);

/** Return null for the unchanged legacy identity, or a validated pool-flow recovery binding. */
export function candidateBatchPoolBinding(sheet) {
  const flowId = Object.hasOwn(sheet || {}, "flowId") ? sheet.flowId : FLOW_IDS.LEGACY;
  if (flowId === FLOW_IDS.LEGACY) return null;
  if (flowId !== FLOW_IDS.POOL_FIRST) throw new TypeError(`candidate batch has unsupported flowId ${String(flowId)}`);
  if (["interrupted-not-usable", "running-not-usable", "failed-not-usable"].includes(sheet?.status) ||
      sheet?.poolBatchComplete === false || sheet?.complete === false)
    throw new Error("partial pool-first candidate batches are not usable identities");
  const hashes = {};
  for (const field of POOL_FLOW_HASH_FIELDS) {
    if (!/^[a-f0-9]{64}$/.test(String(sheet?.[field] || "")))
      throw new TypeError(`pool-first candidate batch requires ${field} as lowercase SHA-256`);
    hashes[field] = sheet[field];
  }
  if (sheet.s12ReuseIdentitySha256 !== undefined) {
    if (!/^[a-f0-9]{64}$/.test(String(sheet.s12ReuseIdentitySha256 || "")))
      throw new TypeError("pool-first candidate batch s12ReuseIdentitySha256 must be lowercase SHA-256");
    hashes.s12ReuseIdentitySha256 = sheet.s12ReuseIdentitySha256;
  }
  if (sheet.planSha256 && sheet.planSha256 !== sheet.sourcePlanSha256)
    throw new Error("pool-first sourcePlanSha256 does not match the candidate plan binding");
  if (sheet.flowIdentity) {
    const {flowIdentitySha256, ...identityContent} = sheet.flowIdentity;
    const expectedFields = ["channelId", "episode", "flowContractSha256", "flowId", "profileSha256", "schemaVersion", "strategyId"];
    if (Object.keys(identityContent).sort().join("\0") !== expectedFields.join("\0") ||
        identityContent.flowId !== flowId || identityContent.episode !== sheet.episode ||
        flowIdentitySha256 !== sheet.flowIdentitySha256 || hashCanonical(identityContent) !== flowIdentitySha256)
      throw new Error("pool-first candidate flow identity does not match its frozen identity hash");
  }
  if (!Array.isArray(sheet.providerPassMatrix) || !sheet.providerPassMatrix.length)
    throw new Error("pool-first candidate batch requires a complete providerPassMatrix");
  const seenProviderPass = new Set();
  const candidatesByAllocation = new Map();
  for (const record of Object.values(sheet.items || {})) {
    const allocationId = record?.allocationId;
    if (typeof allocationId !== "string") continue;
    if (!candidatesByAllocation.has(allocationId)) candidatesByAllocation.set(allocationId, new Map());
    for (const candidate of record?.candidates || []) candidatesByAllocation.get(allocationId).set(candidate.id, candidate.contentSha256);
  }
  const providerPassMatrix = sheet.providerPassMatrix.map((row, index) => {
    if (!row || typeof row !== "object" || Array.isArray(row) ||
        typeof (row.providerId ?? row.provider) !== "string" || !String(row.providerId ?? row.provider).trim() ||
        typeof (row.passId ?? row.pass) !== "string" || !String(row.passId ?? row.pass).trim() ||
        row.status !== "complete")
      throw new Error(`pool-first providerPassMatrix[${index}] is incomplete or malformed`);
    const providerId = String(row.providerId ?? row.provider), passId = String(row.passId ?? row.pass), key = JSON.stringify([providerId, passId]);
    if (seenProviderPass.has(key)) throw new Error(`pool-first providerPassMatrix repeats ${providerId}/${passId}`);
    seenProviderPass.add(key);
    if (Array.isArray(row.requests)) for (const [requestIndex, request] of row.requests.entries()) {
      const requestStatus = request?.status ?? "complete";
      if (!request || !["complete", "early-stopped", "provider-exhausted"].includes(requestStatus)) throw new Error(`pool-first providerPassMatrix[${index}].requests[${requestIndex}] has an invalid terminal status`);
      if (requestStatus === "provider-exhausted") {
        const proof = request.failureProof;
        const {proofSha256, ...proofBody} = proof || {};
        if (Number(request.returnedCount) !== 0 || !proof || proof.schemaVersion !== "pool-provider-exhausted.v1" || proof.requestId !== request.requestId || proof.providerId !== providerId || !/^[a-f0-9]{64}$/.test(String(proofSha256 || "")) || hashCanonical(proofBody) !== proofSha256)
          throw new Error(`pool-first providerPassMatrix[${index}].requests[${requestIndex}] has no valid provider exhaustion proof`);
      }
      if (requestStatus === "early-stopped") {
        const proof = request.earlyStopProof;
        if (!proof || proof.schemaVersion !== "pool-review-quota-stop.v1" || proof.requestId !== request.requestId || proof.mediaType !== request.mediaType || !Array.isArray(proof.allocationIds) || !Array.isArray(proof.allocations))
          throw new Error(`pool-first providerPassMatrix[${index}].requests[${requestIndex}] has no bound early-stop proof`);
        const {proofSha256, ...proofBody} = proof;
        if (!/^[a-f0-9]{64}$/.test(String(proofSha256 || "")) || hashCanonical(proofBody) !== proofSha256) throw new Error("pool-first early-stop proof hash is stale");
        const originIds = [...(request.originAllocationIds || [])].sort(compareText);
        if (originIds.length === 0 || originIds.join("\0") !== [...proof.allocationIds].sort(compareText).join("\0")) throw new Error("pool-first early-stop proof does not cover every origin allocation");
        for (const allocationProof of proof.allocations) {
          if (allocationProof?.schemaVersion !== "pool-review-quota-stop.v1" || allocationProof.mediaType !== request.mediaType || !originIds.includes(allocationProof.allocationId) || !Number.isInteger(allocationProof.minimumPassingCandidates) || allocationProof.minimumPassingCandidates < 2 || !Array.isArray(allocationProof.passing) || allocationProof.passing.length < allocationProof.minimumPassingCandidates)
            throw new Error("pool-first early-stop proof has no minimum passing review quorum");
          const {proofSha256: allocationProofSha256, ...allocationProofBody} = allocationProof;
          if (!/^[a-f0-9]{64}$/.test(String(allocationProofSha256 || "")) || hashCanonical(allocationProofBody) !== allocationProofSha256) throw new Error("pool-first allocation quota proof hash is stale");
          const uniquePassing = new Set();
          for (const passing of allocationProof.passing) {
            const contentSha256 = candidatesByAllocation.get(allocationProof.allocationId)?.get(passing?.candidateId);
            if (uniquePassing.has(passing?.candidateId) || !contentSha256 || !/^[a-f0-9]{64}$/.test(String(passing?.reviewDecisionSha256 || "")) || String(passing?.reviewedContentSha256 || "").toLowerCase() !== String(contentSha256).toLowerCase())
              throw new Error("pool-first early-stop proof is not backed by distinct reviewed candidates from this batch");
            uniquePassing.add(passing.candidateId);
          }
        }
      }
    }
    return {row: {...row, ...(Array.isArray(row.requests) ? {requests: row.requests.map(withoutRequestTiming)} : {})}, providerId, passId};
  }).sort((left, right) => compareText(left.providerId, right.providerId) || compareText(left.passId, right.passId)).map(({row}) => row);
  const itemBindings = Object.entries(sheet.items || {}).sort(([left], [right]) => compareText(left, right)).map(([name, record]) => ({
    allocation: name,
    ...poolItemIdentityPayload(record, name),
  }));
  if (!itemBindings.length) throw new Error("pool-first candidate batch must contain allocation bindings");
  return {
    flowId,
    ...hashes,
    providerPassMatrixSha256: hashCanonical(providerPassMatrix),
    allocationAliasesSha256: hashCanonical(itemBindings.map(({allocation, allocationAliasesSha256}) => ({allocation, allocationAliasesSha256}))),
    candidateContentSha256: hashCanonical(itemBindings.map(({allocation, candidateContentSha256}) => ({allocation, candidateContentSha256}))),
  };
}

function immutableItemPayload(record, poolIdentity = null) {
  const payload = {
    beatId: record.beatId,
    allocationId: record.allocationId,
    rung: record.rung,
    tier: record.tier,
    lane: record.lane,
    productionClass: record.productionClass,
    sourcingProfile: record.sourcingProfile,
    evidenceIntent: record.evidenceIntent,
    timelineStartSec: record.timelineStartSec,
    timelineEndSec: record.timelineEndSec,
    fallbackLadder: record.fallbackLadder,
    excludedTierRationales: record.excludedTierRationales,
    outcome: record.outcome,
    fallbackTerminal: record.fallbackTerminal,
    intendedUse: record.intendedUse,
    narrativeContext: record.narrativeContext,
    visualIntent: record.visualIntent,
    mustShow: record.mustShow,
    mustAvoid: record.mustAvoid,
    mediaType: record.mediaType,
    // An AUTHORED resolution floor is a sourcing-relevant requirement: change it and the batch's
    // eligible candidate set genuinely changes, so it must invalidate. Included only when authored
    // (2026-08-08) -- emitting `minWidth: null` for the overwhelmingly common no-override case would
    // change every existing batchHash in flight and force a full, unnecessary re-review.
    ...(record.minWidth == null ? {} : {minWidth: record.minWidth}),
    searchPasses: record.searchPasses,
    queries: record.queries,
    expectedProviders: record.expectedProviders,
    providersAttempted: record.providersAttempted?.map(withoutRequestTiming),
    unavailableProviders: record.unavailableProviders,
    candidates: (record.candidates || []).map((candidate) => ({
      id: candidate.id, provider: candidate.provider, providerId: candidate.providerId, query: candidate.query, queryPass: candidate.queryPass, queryRole: candidate.queryRole,
      title: candidate.title, mediaType: candidate.mediaType, previewUrl: candidate.previewUrl,
      downloadUrl: candidate.downloadUrl, recordUrl: candidate.recordUrl, creator: candidate.creator,
      date: candidate.date, width: candidate.width, height: candidate.height, duration: candidate.duration,
      rawRights: candidate.rawRights, license: candidate.license, rightsStatus: candidate.rightsStatus,
      downloadLocation: candidate.downloadLocation,
    })),
  };
  if (poolIdentity) payload.poolFlowIdentity = poolIdentity;
  return payload;
}

export function immutableBatchPayload(sheet) {
  const poolBinding = candidateBatchPoolBinding(sheet);
  const items = Object.fromEntries(Object.entries(sheet.items || {}).map(([name, record]) => {
    const itemPoolIdentity = poolBinding ? {
      flowId: poolBinding.flowId,
      flowIdentitySha256: poolBinding.flowIdentitySha256,
      sourcePlanSha256: poolBinding.sourcePlanSha256,
      coverageEntitiesSha256: poolBinding.coverageEntitiesSha256,
      ...poolItemIdentityPayload(record, name),
    } : null;
    return [name, immutableItemPayload(record, itemPoolIdentity)];
  }));
  const payload = {
    schemaVersion: sheet.schemaVersion,
    episode: sheet.episode,
    producerAgent: sheet.producerAgent,
    producerRunId: sheet.producerRunId,
    plan: sheet.plan,
    planSha256: sheet.planSha256,
    items,
  };
  if (poolBinding) payload.poolFlowIdentity = poolBinding;
  return payload;
}

export const computeBatchHash = (sheet) => hashJson(immutableBatchPayload(sheet));

// S12's candidate file is later enriched with ranking and review-materialization fields. Keep a
// compact identity stamp beside the producer output so recovery can distinguish that enrichment
// from a changed candidate/source/rights set without weakening the canonical batch hash gate.
const candidateSourceRightsFields = Object.freeze([
  "id", "provider", "providerId", "query", "queryPass", "queryRole", "title", "mediaType",
  "previewUrl", "downloadUrl", "recordUrl", "creator", "date", "width", "height", "duration",
  "rawRights", "license", "rightsStatus", "downloadLocation",
]);

export function candidateBatchSemanticBinding(sheet) {
  if (!sheet || sheet.schemaVersion !== 2 || typeof sheet.episode !== "string" ||
      !/^[a-f0-9]{64}$/i.test(String(sheet.batchHash || "")) ||
      !sheet.items || typeof sheet.items !== "object" || Array.isArray(sheet.items))
    throw new Error("candidate semantic binding requires a complete schema-v2 batch");
  const itemNames = Object.keys(sheet.items).sort((a, b) => a.localeCompare(b));
  if (!itemNames.length) throw new Error("candidate semantic binding requires candidate items");
  const identities = [], sourceRights = [];
  for (const itemName of itemNames) {
    const candidates = sheet.items[itemName]?.candidates;
    if (!Array.isArray(candidates)) throw new Error(`candidate semantic binding has no candidate array for ${itemName}`);
    for (const candidate of candidates) {
      if (!candidate || typeof candidate.id !== "string" || !candidate.id.trim())
        throw new Error(`candidate semantic binding has an invalid candidate identity in ${itemName}`);
      identities.push([itemName, candidate.id]);
      sourceRights.push([itemName, Object.fromEntries(candidateSourceRightsFields.map(key => [key, candidate[key] ?? null]))]);
    }
  }
  identities.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  sourceRights.sort((a, b) => a[0].localeCompare(b[0]) || a[1].id.localeCompare(b[1].id));
  const binding = {
    schemaVersion: 1,
    kind: "candidate-batch-semantic-v1",
    episode: sheet.episode,
    batchHash: sheet.batchHash,
    candidateIdentitySha256: hashJson(identities),
    sourceRightsSha256: hashJson(sourceRights),
    itemCount: itemNames.length,
    candidateCount: identities.length,
  };
  const poolBinding = candidateBatchPoolBinding(sheet);
  return poolBinding ? {...binding, poolFlowIdentity: poolBinding} : binding;
}

// PER-ITEM HASH (P3, 2026-08-05, additive primitive -- computeBatchHash's output above is
// UNCHANGED by this addition, so no existing gate check is affected). One edited plan item
// currently invalidates the whole batch: computeBatchHash hashes every item's payload together,
// so changing item07_shot004 changes the SAME sha256 that items01-193 are all checked against,
// forcing shortlist.json/selections.json/reviewEvidence for every OTHER, genuinely-unchanged item
// to be treated as stale too (confirmed live: ~40x over-invalidation, a 1.32GB re-download of
// already-present files, on a single-item plan edit). computeItemHash exposes the SAME per-item
// payload immutableBatchPayload already builds internally, so a caller can compare one item's
// hash across two sheet snapshots without needing the whole-sheet hash to match. This is the
// foundation for migrating individual check sites to per-item staleness -- see build/tools/CLAUDE.md
// "two copies of a check drifting apart" doctrine: this reuses immutableBatchPayload's existing
// per-item shape rather than inventing a second one.
export function computeItemHash(name, sheet) {
  const items = sheet.items || {};
  if (!Object.prototype.hasOwnProperty.call(items, name) || !items[name]) throw new Error(`computeItemHash: no item named "${name}" in this sheet`);
  const poolBinding = candidateBatchPoolBinding(sheet);
  const itemPoolIdentity = poolBinding ? {
    flowId: poolBinding.flowId,
    flowIdentitySha256: poolBinding.flowIdentitySha256,
    sourcePlanSha256: poolBinding.sourcePlanSha256,
    coverageEntitiesSha256: poolBinding.coverageEntitiesSha256,
    ...poolItemIdentityPayload(items[name], name),
  } : null;
  return hashJson(immutableItemPayload(items[name], itemPoolIdentity));
}
