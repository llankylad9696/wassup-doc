// Pure helpers for bounded S15 frontier activation and provider-free ledger hydration.
// Keeping these decisions side-effect free makes the recovery boundary testable without
// loading the reviewer, transmission authority, or any provider client.

export const MAX_LEDGER_HYDRATION_CANDIDATES = 8;

/**
 * Decode a current typed frontier marker without allowing an explicit --frontier flag to
 * erase its reviewScope metadata. A stale/foreign marker may never activate typed recovery,
 * but an explicit frontier invocation remains a frontier invocation.
 */
export function decodeFrontierMarkerScope(marker, {episode = "", batchHash = "", explicitFrontier = false} = {}) {
  const current = marker?.schemaVersion === 1 &&
    marker.mode === "frontier" &&
    marker.episode === episode &&
    marker.batchHash === batchHash;
  return {
    current,
    frontierOnly: current || Boolean(explicitFrontier),
    ledgerRecoveryOnly: current && marker?.hydrateLedger === true,
    ledgerMissOnly: current && marker?.reviewScope === "ledger-miss-only",
    assignmentActionOnly: current && marker?.reviewScope === "assignment-action-only",
    actionOnly: current && marker?.reviewScope === "action-only",
    materializationFollowupOnly: current && marker?.reviewScope === "materialization-follow-up",
    // The exact S15 continuation is a stronger, manifest-bound form of the interrupted
    // reconciliation scope. It must freeze adaptive widening just as the legacy scope does;
    // otherwise `--frontier` reopens the same candidates in three semantic rounds after the
    // exact recovery work has already been bounded and dispatched.
    reconciliationOnly: current && ["reconciliation-only", "exact-recovery-continuation"].includes(marker?.reviewScope),
    names: current && Array.isArray(marker?.names) ? new Set(marker.names) : null,
  };
}

/**
 * Select the bounded candidate IDs eligible for exact ledger hydration. A current shortlist
 * remains authoritative; only a missing/empty shortlist activates the current candidate pool's
 * reviewIndex order, capped to the same eight-candidate recovery budget used by S15.
 */
export function ledgerHydrationCandidateIds(record, shortlistIds, limit = MAX_LEDGER_HYDRATION_CANDIDATES) {
  const cap = Math.max(0, Math.min(MAX_LEDGER_HYDRATION_CANDIDATES, Number(limit) || 0));
  if (!cap) return [];
  const current = Array.isArray(shortlistIds)
    ? [...new Set(shortlistIds.filter((id) => id !== null && id !== undefined && String(id)))]
    : [];
  if (current.length) return current.slice(0, cap);
  return (Array.isArray(record?.candidates) ? record.candidates : [])
    .filter((candidate) => candidate?.id !== null && candidate?.id !== undefined && Number.isFinite(Number(candidate.reviewIndex)))
    .slice()
    .sort((a, b) => Number(a.reviewIndex) - Number(b.reviewIndex) || String(a.id).localeCompare(String(b.id)))
    .slice(0, cap)
    .map((candidate) => candidate.id);
}
