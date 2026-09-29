// Pure helpers for bounded S15 frontier activation and provider-free ledger hydration.
// Keeping these decisions side-effect free makes the recovery boundary testable without
// loading the reviewer, transmission authority, or any provider client.
import crypto from "node:crypto";

const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const sha256 = value => /^[a-f0-9]{64}$/i.test(String(value || ""));

// A transport retry continues an existing review, not a semantic recovery order. Its seal
// binds exact candidate bytes without inventing a recovery-only dispatch summary or route.
export function sealTransportReviewFrontier(marker, {episode, sheet, candidateBatchSha256, shortlist, idsByName = null} = {}) {
  if (marker?.schemaVersion !== 1 || marker.mode !== "transport" || marker.retryOnly !== true ||
      marker.episode !== episode || marker.batchHash !== sheet?.batchHash || !sha256(candidateBatchSha256) ||
      !Array.isArray(marker.names) || !marker.names.length || new Set(marker.names).size !== marker.names.length)
    throw new Error("transport frontier identity is missing, malformed, or foreign");
  const prior = marker.seal;
  if (prior && (prior.kind !== "s15-transport-frontier-v1" || prior.candidateBatchSha256 !== candidateBatchSha256 ||
      prior.digest !== digest({...marker, seal: undefined}))) throw new Error("transport frontier seal drifted");
  const units = marker.names.slice().sort().flatMap(name => {
    const record = sheet.items?.[name];
    const ids = prior ? marker.units?.filter(unit => unit.name === name).map(unit => unit.candidateId)
      : idsByName?.get(name) || shortlist?.[name];
    if (record?.outcome !== "selected" || !Array.isArray(ids) || !ids.length)
      throw new Error(`transport frontier has no exact candidate scope for ${name}`);
    return [...new Set(ids)].sort().map(candidateId => {
      const candidates = (record.candidates || []).filter(c => c.id === candidateId);
      const hashes = [...new Set(candidates
        .map(c => c.reviewEvidence?.artifactSha256).filter(Boolean))];
      if (!candidates.length || hashes.length > 1 || (hashes.length && !sha256(hashes[0]))) throw new Error(`transport frontier candidate/artifact is missing or ambiguous for ${name}/${candidateId}`);
      // A legacy shortlist can contain S14-refused rows. Preserve that explicit absence;
      // it can never authorize media dispatch or satisfy a completed review.
      return {name, candidateId, artifactHash: hashes[0] || null, materializationRequired: !hashes.length};
    });
  });
  if (prior && JSON.stringify(units) !== JSON.stringify(marker.units)) throw new Error("transport frontier units drifted");
  const sealed = {...marker, units, seal: undefined};
  return {...sealed, seal: {kind: "s15-transport-frontier-v1", candidateBatchSha256, digest: digest(sealed)}};
}

export function reviewRetryEligibleAt(values = [], nowMs = Date.now()) {
  const deadlines = values.flatMap(value => {
    const explicit = Date.parse(value?.nextEligibleAt || value?.retryAfterAt || "");
    const delay = Number(value?.retryAfterMs);
    return Number.isFinite(explicit) ? [explicit] : Number.isFinite(delay) && delay > 0 ? [nowMs + delay] : [];
  }).filter(at => at > nowMs);
  // Resume the earliest ready unit; still-cooling units retain their own deadline and are
  // not dispatched by the reviewer. A network failure without Retry-After gets bounded backoff.
  return new Date(deadlines.length ? Math.min(...deadlines) : nowMs + 60_000).toISOString();
}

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
