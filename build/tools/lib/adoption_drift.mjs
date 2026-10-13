// Gate files an adoption must re-pin: every HARDCODED file (channel-owned ones included, e.g. the channel profile) and every
// engine-owned AUTO-tier file. AUTO-only releases (ships 90-91, 2026-10-13) were reported "already covered" and left the
// manifest stale, so the readiness gate failed GATE_INTEGRITY_FAILED for every stage.
export function adoptionDriftFiles({gateHashes = {}, priorFiles = {}, hardcoded = [], isEngineOwned = () => false} = {}) {
  const hard = new Set(hardcoded);
  return [...new Set([...Object.keys(gateHashes), ...Object.keys(priorFiles)])]
    .filter(relative => (hard.has(relative) || isEngineOwned(relative)) && priorFiles[relative] !== gateHashes[relative])
    .sort();
}

// A delegated re-pin needs a new committed baseline whose drift is one the adoption rule above requires: HARDCODED drift, or
// engine-owned AUTO-tier drift. Ship 113 (2026-10-14) changed only AUTO files; adoptionDriftFiles asked for a re-pin and the
// pin refused it ("requires ... actual drift"), so the two rules must be one decision. Without a new commit or any drift it
// still refuses.
export function delegatedRepinRefused({reapprove = false, priorCommit = null, commit = null, affectedProtected = [], affectedAuto = []} = {}) {
  return !reapprove || priorCommit === commit || (!affectedProtected.length && !affectedAuto.length);
}
