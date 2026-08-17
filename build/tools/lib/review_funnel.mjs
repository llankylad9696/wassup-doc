// Deterministic S13/S14 review-funnel packets.
//
// This module is intentionally side-effect free: callers provide the immutable candidate sheet,
// current shortlist, optional exact ledger rows, and any technical metadata they already have.
// It narrows review payloads and reports coverage; it never selects media, writes the ledger, or
// claims independent review. Exact content + intent hashes are required before ledger reuse is
// reported as eligible.

const HEX64 = /^[a-f0-9]{64}$/i;

const asArray = (value) => Array.isArray(value) ? value : [];
const asObject = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const validHash = (value) => HEX64.test(String(value || ""));

function candidateTechnical(candidate = {}) {
  return {
    mediaType: candidate.mediaType || null,
    width: Number.isFinite(Number(candidate.width)) ? Number(candidate.width) : null,
    height: Number.isFinite(Number(candidate.height)) ? Number(candidate.height) : null,
    durationSec: Number.isFinite(Number(candidate.actualReviewDuration ?? candidate.duration))
      ? Number(candidate.actualReviewDuration ?? candidate.duration) : null,
    localReviewMedia: candidate.localReviewMedia || null,
    localStrip: candidate.localStrip || null,
    localWaveform: candidate.localWaveform || null,
    reviewSkipped: candidate.reviewSkipped || null,
  };
}

function exactLedgerMatch(candidate, record, ledgerEntries) {
  const evidence = asObject(candidate.reviewEvidence);
  const contentSha256 = evidence.mediaSha256 || evidence.artifactSha256 || candidate.contentSha256 || null;
  const reviewInputSha256 = candidate.reviewInputSha256 || candidate.intentSignature || null;
  if (!validHash(contentSha256) || !validHash(reviewInputSha256)) return { eligible: false, reason: "missing exact content or intent hash" };
  const rows = ledgerEntries instanceof Map ? [ledgerEntries.get(candidate.id)] : asArray(ledgerEntries);
  const match = rows.find((row) => row && String(row.provider) === String(candidate.provider)
    && String(row.providerId ?? "") === String(candidate.providerId ?? "")
    && String(row.contentSha256 || "").toLowerCase() === contentSha256.toLowerCase()
    && String(row.reviewInputSha256 || row.signature || "").toLowerCase() === reviewInputSha256.toLowerCase()
    && row.authoredBy?.model);
  return match
    ? { eligible: true, ledgerKey: match.ledgerKey || null, authoredBy: match.authoredBy }
    : { eligible: false, reason: "no exact eligible independent-review ledger row" };
}

/**
 * Build deterministic, non-authoritative narrowing packets for each shortlisted allocation.
 * `ledgerEntries` may be an array or Map keyed by candidate id; it is read only.
 */
export function buildReviewFunnel({ candidateSheet = {}, shortlist = {}, ledgerEntries = [] } = {}) {
  const items = asObject(candidateSheet.items);
  const shortlistItems = asObject(shortlist.items);
  const allocations = {};
  let candidateCount = 0;
  let packetCount = 0;
  let exactLedgerEligible = 0;

  for (const [allocationId, recordValue] of Object.entries(items)) {
    const record = asObject(recordValue);
    const candidates = asArray(record.candidates).filter((candidate) => candidate && candidate.id != null);
    const ids = asArray(shortlistItems[allocationId]).map(String);
    const byId = new Map(candidates.map((candidate) => [String(candidate.id), candidate]));
    const shortlisted = ids.map((id) => byId.get(id)).filter(Boolean);
    const missingIds = ids.filter((id) => !byId.has(id));
    const packets = shortlisted.map((candidate, index) => {
      const ledger = exactLedgerMatch(candidate, record, ledgerEntries);
      if (ledger.eligible) exactLedgerEligible += 1;
      packetCount += 1;
      return {
        candidateId: String(candidate.id),
        provider: candidate.provider || null,
        providerId: candidate.providerId == null ? null : String(candidate.providerId),
        rank: index + 1,
        relevanceScore: Number.isFinite(Number(candidate.relevanceScore)) ? Number(candidate.relevanceScore) : null,
        queryPass: candidate.queryPass ?? null,
        queryRole: candidate.queryRole || null,
        technical: candidateTechnical(candidate),
        evidence: {
          batchHash: candidate.reviewEvidence?.batchHash || candidateSheet.batchHash || null,
          sourceSha256: candidate.reviewEvidence?.sourceSha256 || null,
          mediaSha256: candidate.reviewEvidence?.mediaSha256 || null,
          artifactSha256: candidate.reviewEvidence?.artifactSha256 || null,
        },
        ledger,
        reviewAuthority: "independent-media-critic",
        selectionAllowed: false,
      };
    });
    candidateCount += candidates.length;
    allocations[allocationId] = {
      allocationId,
      beatId: record.beatId || null,
      candidateCount: candidates.length,
      shortlistCount: shortlisted.length,
      shortlistWidth: ids.length,
      missingShortlistIds: missingIds,
      narrowingRatio: candidates.length ? Number((shortlisted.length / candidates.length).toFixed(4)) : null,
      packets,
    };
  }

  return {
    schemaVersion: 1,
    batchHash: candidateSheet.batchHash || shortlist.batchHash || null,
    reviewAuthority: "independent-media-critic",
    selectionAllowed: false,
    allocationCount: Object.keys(allocations).length,
    candidateCount,
    packetCount,
    exactLedgerEligible,
    allocations,
  };
}

export { candidateTechnical };
