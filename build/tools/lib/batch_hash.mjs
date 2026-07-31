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

export function immutableBatchPayload(sheet) {
  return {
    schemaVersion: sheet.schemaVersion,
    episode: sheet.episode,
    producerAgent: sheet.producerAgent,
    producerRunId: sheet.producerRunId,
    plan: sheet.plan,
    planSha256: sheet.planSha256,
    items: Object.fromEntries(Object.entries(sheet.items || {}).map(([name, record]) => [name, {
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
    }])),
  };
}

export const computeBatchHash = (sheet) => hashJson(immutableBatchPayload(sheet));
