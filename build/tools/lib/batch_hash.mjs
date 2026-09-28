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

export const hashJson = (value) => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

// The per-item half of the payload, factored out so computeItemHash below can build ONE item
// without materializing every other item's payload (a caller looping over n items to find which
// changed was doing O(n^2) work). immutableBatchPayload still maps this over every item, so both
// hashes keep coming from a single definition of the per-item shape.
function immutableItemPayload(record) {
  return {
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
    providersAttempted: record.providersAttempted,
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
}

export function immutableBatchPayload(sheet) {
  return {
    schemaVersion: sheet.schemaVersion,
    episode: sheet.episode,
    producerAgent: sheet.producerAgent,
    producerRunId: sheet.producerRunId,
    plan: sheet.plan,
    planSha256: sheet.planSha256,
    items: Object.fromEntries(Object.entries(sheet.items || {}).map(([name, record]) => [name, immutableItemPayload(record)])),
  };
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
  return {
    schemaVersion: 1,
    kind: "candidate-batch-semantic-v1",
    episode: sheet.episode,
    batchHash: sheet.batchHash,
    candidateIdentitySha256: hashJson(identities),
    sourceRightsSha256: hashJson(sourceRights),
    itemCount: itemNames.length,
    candidateCount: identities.length,
  };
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
  return hashJson(immutableItemPayload(items[name]));
}
