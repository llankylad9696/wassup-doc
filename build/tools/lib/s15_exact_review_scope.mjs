// Exact S15 continuation scope.  This module is deliberately pure: the caller supplies the
// read-only dispatch summary and the durable frontier rows, and the result is only a sealed set of
// hash-bound review units.  It never discovers candidates, widens a frontier, or contacts a
// provider.  Keeping this boundary side-effect free makes the provider-dispatch guard testable.
import { validateSelection } from "./review.mjs";
import { isS15VerifierEdgeExcluded } from "./s15_verifier_exclusions.mjs";
import { executionContractSha256, reviewAdmissibilityContractSha256, selectionProjectionSha256 } from "./review_contract_identity.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;

const text = (value) => String(value ?? "").trim();

/**
 * Validate one hash-bound stored verdict before it is allowed to satisfy an exact dispatch unit.
 * A loser is still real review evidence, so its failed semantic floor/comparison count is not an
 * admissibility error; all structural, mustShow/mustAvoid, rights and typed action requirements
 * remain hard. A selected winner is checked with the full selection contract, including its exact
 * assembled tier/evidence payload when supplied by the current selection checkpoint.
 */
export function assessS15StoredVerdict({verdict, candidate, item, artifactHash, selectionOverride = null, selected = false, reviewedCount = 0} = {}) {
  const row = verdict && typeof verdict === "object" ? verdict : null;
  const chosen = selectionOverride && typeof selectionOverride === "object" ? selectionOverride : row?.selection;
  const expectedHash = text(artifactHash).toLowerCase();
  const errors = [];
  if (!row || !chosen || typeof chosen !== "object") errors.push("stored verdict selection payload is missing");
  if (!candidate || typeof candidate !== "object") errors.push("stored verdict candidate is missing from the current batch");
  if (!text(row?.id) || !expectedHash || !SHA256.test(expectedHash) || text(row?.contentHash).toLowerCase() !== expectedHash) errors.push("stored verdict is not bound to the exact artifact hash");
  if (chosen && text(chosen.pick) !== text(row?.id)) errors.push("stored verdict selection pick does not match candidate id");
  if (errors.length) return {admissible: false, role: selected || row?.passesFloor === true || row?.passesTolerance === true ? "winner" : "loser", errors};

  // A rejected/loser verdict is still admissible hash-bound comparative evidence.  Do not
  // reinterpret its below-floor score or its compact loser payload as a missing provider unit;
  // only the allocation's currently selected winner must satisfy the full apply/attestation
  // contract.  This keeps exact recovery bounded to proven invalid winners instead of reopening
  // the whole historical comparison reservoir.
  const winner = Boolean(selected);
  if (!winner) return {admissible: true, role: "loser", errors: []};
  const pool = Array.isArray(item?.candidates) && item.candidates.length ? item.candidates : [candidate];
  const requirements = {...(item && typeof item === "object" ? item : {}), semanticallyReviewedCount: winner ? Number(reviewedCount) : 1};
  const validationErrors = validateSelection(chosen, candidate, pool, requirements);
  return {admissible: validationErrors.length === 0, role: winner ? "winner" : "loser", errors: validationErrors};
}

export function s15ReviewUnitKey({allocationId, candidateId, sourceWorkId = "", reviewContract, artifactHash} = {}) {
  const allocation = text(allocationId);
  const candidate = text(candidateId);
  const contract = text(reviewContract);
  const artifact = text(artifactHash).toLowerCase();
  if (!allocation || !candidate || !contract || !SHA256.test(artifact)) return null;
  // sourceWorkId is part of the identity even for legacy rows that carry an
  // empty value.  Two same-ID/hash siblings from different source queries can
  // therefore never reuse or overwrite one another.
  return `${allocation}\0${candidate}\0${text(sourceWorkId)}\0${contract}\0${artifact}`;
}

function invalidScope(reason, details = {}) {
  return {ok: false, errorClass: "s15-review-scope-invalid", reason, ...details};
}

function normalizePair(pair) {
  return {
    name: text(pair?.name || pair?.allocationId),
    allocationId: text(pair?.allocationId || pair?.name),
    candidateId: text(pair?.candidateId),
    sourceWorkId: text(pair?.sourceWorkId),
  };
}

function reviewIdentityForUnit(unit, {required = false} = {}) {
  const reviewAdmissibilityManifest = unit?.reviewAdmissibilityManifest && typeof unit.reviewAdmissibilityManifest === "object" ? unit.reviewAdmissibilityManifest : null;
  const reviewAdmissibilityContractSha256Value = text(unit?.reviewAdmissibilityContractSha256).toLowerCase();
  const reviewExecutionManifest = unit?.reviewExecutionManifest && typeof unit.reviewExecutionManifest === "object" ? unit.reviewExecutionManifest : null;
  const reviewExecutionContractSha256Value = text(unit?.reviewExecutionContractSha256).toLowerCase();
  const selectionProjectionManifest = unit?.selectionProjectionManifest && typeof unit.selectionProjectionManifest === "object" ? unit.selectionProjectionManifest : null;
  const selectionProjectionSha256Value = text(unit?.selectionProjectionSha256).toLowerCase();
  const present = Boolean(reviewAdmissibilityManifest || reviewAdmissibilityContractSha256Value || reviewExecutionManifest || reviewExecutionContractSha256Value || selectionProjectionManifest || selectionProjectionSha256Value);
  if (!required && !present) return {ok: true, present: false};
  if (!reviewAdmissibilityManifest || !SHA256.test(reviewAdmissibilityContractSha256Value)
      || !reviewExecutionManifest || !SHA256.test(reviewExecutionContractSha256Value)
      || !selectionProjectionManifest || !SHA256.test(selectionProjectionSha256Value)) {
    return {ok: false, present: true, reason: "rich review identity is incomplete or malformed"};
  }
  try {
    if (reviewAdmissibilityContractSha256(reviewAdmissibilityManifest) !== reviewAdmissibilityContractSha256Value) return {ok: false, present: true, reason: "review admissibility manifest/hash mismatch"};
    if (executionContractSha256(reviewExecutionManifest) !== reviewExecutionContractSha256Value) return {ok: false, present: true, reason: "review execution manifest/hash mismatch"};
    if (selectionProjectionSha256(selectionProjectionManifest) !== selectionProjectionSha256Value) return {ok: false, present: true, reason: "selection projection manifest/hash mismatch"};
  } catch {
    return {ok: false, present: true, reason: "rich review identity cannot be hashed deterministically"};
  }
  return {
    ok: true,
    present: true,
    reviewAdmissibilityManifest,
    reviewAdmissibilityContractSha256: reviewAdmissibilityContractSha256Value,
    reviewExecutionManifest,
    reviewExecutionContractSha256: reviewExecutionContractSha256Value,
    selectionProjectionManifest,
    selectionProjectionSha256: selectionProjectionSha256Value,
  };
}

function normalizeUnit(unit, {requireReviewIdentity = false} = {}) {
  const allocationIds = Array.isArray(unit?.allocationIds)
    ? [...new Set(unit.allocationIds.map(text).filter(Boolean))]
    : [];
  const reviewIdentity = reviewIdentityForUnit(unit, {required: requireReviewIdentity});
  const normalized = {
    candidateId: text(unit?.candidateId),
    sourceWorkId: text(unit?.sourceWorkId),
    reviewContract: text(unit?.reviewContract),
    artifactHash: text(unit?.artifactHash).toLowerCase(),
    allocationIds,
    evidenceSources: [...new Set((Array.isArray(unit?.evidenceSources) ? unit.evidenceSources : []).map(text).filter(Boolean))],
    capability: text(unit?.capability),
    modality: text(unit?.modality),
    evidenceValidation: unit?.evidenceValidation && typeof unit.evidenceValidation === "object"
      ? {admissible: unit.evidenceValidation.admissible === true, temporalProvenanceAdmissible: unit.evidenceValidation.temporalProvenanceAdmissible === true, errors: Array.isArray(unit.evidenceValidation.errors) ? unit.evidenceValidation.errors.map(text).filter(Boolean) : []}
      : null,
    reviewIdentity,
    ...(reviewIdentity.ok && reviewIdentity.present ? {
      reviewAdmissibilityManifest: reviewIdentity.reviewAdmissibilityManifest,
      reviewAdmissibilityContractSha256: reviewIdentity.reviewAdmissibilityContractSha256,
      reviewExecutionManifest: reviewIdentity.reviewExecutionManifest,
      reviewExecutionContractSha256: reviewIdentity.reviewExecutionContractSha256,
      selectionProjectionManifest: reviewIdentity.selectionProjectionManifest,
      selectionProjectionSha256: reviewIdentity.selectionProjectionSha256,
    } : {}),
  };
  normalized.key = s15ReviewUnitKey({allocationId: allocationIds[0], ...normalized});
  return normalized;
}

/**
 * Seal a current exact continuation against the read-only dispatch summary.
 *
 * Every frontier pair must resolve to exactly one summary unit for the same allocation/name,
 * candidate, review contract and artifact hash.  The legacy pair shape only carries name and
 * candidateId, so the contract/hash are recovered from the summary; ambiguity is a hard failure.
 * Units carrying any admissible evidence source are returned as provider-free hydration/skips and
 * never enter active provider work.  An empty active set is valid and remains empty: callers must
 * not turn it into a broad candidate selection.
 */
export function sealS15MissingReviewScope({summary, episode, stage = "S15", batchHash, recoveryId, frontierDigest, pairs = [], verifierExclusions = null} = {}) {
  if (!summary || summary.status !== "read-only-plan" || text(summary.episode) !== text(episode) || text(summary.stage) !== text(stage)) {
    return invalidScope("dispatch summary is absent, foreign, or not a read-only plan");
  }
  if (text(summary.batchHash) !== text(batchHash) || text(summary.recoveryId) !== text(recoveryId) || text(summary.frontierDigest) !== text(frontierDigest)) {
    return invalidScope("dispatch summary does not match the sealed continuation identity", {
      expected: {episode, stage, batchHash, recoveryId, frontierDigest},
      observed: {episode: summary.episode, stage: summary.stage, batchHash: summary.batchHash, recoveryId: summary.recoveryId, frontierDigest: summary.frontierDigest},
    });
  }
  if (!Array.isArray(summary.units) || !Array.isArray(pairs)) return invalidScope("summary units/frontier pairs are not arrays");

  const byPair = new Map();
  const byCandidate = new Map();
  const requireReviewIdentity = text(summary.kind) === "s15-materialization-followup-dispatch-summary-v1";
  for (const raw of summary.units) {
    const unit = normalizeUnit(raw, {requireReviewIdentity});
    if (!unit.reviewIdentity?.ok) return invalidScope(unit.reviewIdentity?.reason || "summary contains malformed rich review identity", {unit: raw});
    // A unit is unusable if it is not fully hash-bound.  Do not silently drop it and then widen
    // around the malformed row; the continuation must stop with a typed scope failure.
    if (!unit.key || unit.allocationIds.length !== 1 || !unit.capability || !unit.modality) {
      return invalidScope("summary contains an unbound review unit", {unit: raw});
    }
    for (const allocationId of unit.allocationIds) {
      const key = `${allocationId}\0${unit.candidateId}\0${unit.sourceWorkId}`;
      const rows = byPair.get(key) || [];
      rows.push(unit);
      byPair.set(key, rows);
      const candidateKey = `${allocationId}\0${unit.candidateId}`;
      const candidateRows = byCandidate.get(candidateKey) || [];
      candidateRows.push(unit);
      byCandidate.set(candidateKey, candidateRows);
    }
  }

  const activePairs = [];
  const evidencePairs = [];
  const excludedPairs = [];
  const skippedPairs = [];
  const seen = new Set();
  const idsByName = new Map();
  const hydrationIdsByName = new Map();
  for (const rawPair of pairs) {
    const pair = normalizePair(rawPair);
    if (!pair.name || !pair.allocationId || pair.name !== pair.allocationId || !pair.candidateId) {
      return invalidScope("frontier pair is not bound to an exact allocation/name", {pair: rawPair});
    }
    // Durable continuation rows created before source-work tuple propagation carry only the
    // allocation/candidate pair. Recover a non-empty sourceWorkId only when that pair maps to one
    // and only one sealed unit. Ambiguous sibling lineages still fail closed; the fallback never
    // weakens sourceWorkId as part of the authoritative unit identity.
    const matches = pair.sourceWorkId
      ? (byPair.get(`${pair.allocationId}\0${pair.candidateId}\0${pair.sourceWorkId}`) || [])
      : (byCandidate.get(`${pair.allocationId}\0${pair.candidateId}`) || []);
    if (matches.length !== 1) {
      return invalidScope(matches.length ? "frontier pair maps to ambiguous review units" : "frontier pair is absent from the sealed summary", {pair: rawPair, matches: matches.length});
    }
    const unit = matches[0];
    const sealed = {...pair, sourceWorkId: unit.sourceWorkId, reviewContract: unit.reviewContract, artifactHash: unit.artifactHash, capability: unit.capability, modality: unit.modality, evidenceSources: unit.evidenceSources, ...(unit.reviewIdentity?.present ? {reviewAdmissibilityManifest: unit.reviewAdmissibilityManifest, reviewAdmissibilityContractSha256: unit.reviewAdmissibilityContractSha256, reviewExecutionManifest: unit.reviewExecutionManifest, reviewExecutionContractSha256: unit.reviewExecutionContractSha256, selectionProjectionManifest: unit.selectionProjectionManifest, selectionProjectionSha256: unit.selectionProjectionSha256} : {}), unitKey: s15ReviewUnitKey({allocationId: pair.allocationId, candidateId: pair.candidateId, sourceWorkId: unit.sourceWorkId, reviewContract: unit.reviewContract, artifactHash: unit.artifactHash})};
    if (!sealed.unitKey || seen.has(sealed.unitKey)) continue;
    seen.add(sealed.unitKey);
    // Evidence sources are only skip-authoritative when the producer recorded a fresh structural
    // admissibility check. Older summaries without that proof are treated as missing work rather
    // than trusted, so an invalid stored winner cannot hide behind a hash alone.
    const evidenceAdmissible = unit.evidenceSources.length > 0
      && unit.evidenceValidation?.admissible === true
      && (unit.capability !== "temporal-video-review" || unit.evidenceValidation?.temporalProvenanceAdmissible === true);
    if (evidenceAdmissible) {
      evidencePairs.push(sealed);
      const hydration = unit.evidenceSources.includes("shared-ledger");
      if (hydration) {
        const ids = hydrationIdsByName.get(pair.name) || [];
        if (!ids.includes(pair.candidateId)) ids.push(pair.candidateId);
        hydrationIdsByName.set(pair.name, ids);
      }
      skippedPairs.push(sealed);
      continue;
    }
    if (isS15VerifierEdgeExcluded(verifierExclusions, {
      allocationId: pair.allocationId,
      candidateId: pair.candidateId,
      sourceWorkId: unit.sourceWorkId,
      reviewContract: unit.reviewContract,
      artifactHash: unit.artifactHash,
    })) {
      excludedPairs.push(sealed);
      continue;
    }
    activePairs.push(sealed);
    const ids = idsByName.get(pair.name) || [];
    if (!ids.includes(pair.candidateId)) ids.push(pair.candidateId);
    idsByName.set(pair.name, ids);
  }

  return {
    ok: true,
    episode: text(episode),
    stage: text(stage),
    batchHash: text(batchHash),
    recoveryId: text(recoveryId),
    frontierDigest: text(frontierDigest),
    pairs: [...activePairs],
    activePairs,
    evidencePairs,
    excludedPairs,
    skippedPairs,
    idsByName,
    hydrationIdsByName,
    missingUnitKeys: new Set(activePairs.map(pair => pair.unitKey)),
    counts: {
      sealedPairs: seen.size,
      activeMissingUnits: activePairs.length,
      evidenceBearingUnits: evidencePairs.length,
      imageMissingUnits: activePairs.filter(pair => pair.capability === "image-semantic").length,
      temporalMissingUnits: activePairs.filter(pair => pair.capability === "temporal-video-review").length,
      excludedUnits: excludedPairs.length,
    },
  };
}

/** Re-check one exact unit immediately before a provider adapter is invoked. */
export function dispatchUnitIsSealedMissing({scope, unit} = {}) {
  const key = s15ReviewUnitKey(unit);
  if (!scope?.ok || !key || !scope.missingUnitKeys?.has(key)) return invalidScope("provider dispatch unit is not an active missing sealed unit", {unit});
  return {ok: true, key};
}

/**
 * An exact continuation may legitimately have no provider work left after the
 * read-only summary subtracts admissible evidence and canonical exclusions.
 * This is intentionally stricter than checking for an empty name list: an
 * unsealed/foreign marker must still fail closed rather than falling through to
 * the broad reviewer.  Callers use this only to enter the provider-free
 * hydration/solver path.
 */
export function sealedExactFrontierMayProceedProviderFree({frontierOnly = false, scope = null, reviewNames = []} = {}) {
  return frontierOnly === true
    && scope?.ok === true
    && Number(scope?.counts?.activeMissingUnits) === 0
    && Array.isArray(reviewNames)
    && reviewNames.length === 0;
}

/**
 * Provider-boundary check against a freshly read summary.  The caller must provide the exact
 * continuation seal and the full unit identity; a candidate id alone is intentionally insufficient.
 */
export function dispatchUnitMatchesSummary({summary, seal, unit, verifierExclusions = null} = {}) {
  if (!summary || summary.status !== "read-only-plan" || !seal || text(summary.episode) !== text(seal.episode) || text(summary.stage) !== text(seal.stage || "S15") || text(summary.batchHash) !== text(seal.batchHash) || text(summary.recoveryId) !== text(seal.recoveryId) || text(summary.frontierDigest) !== text(seal.frontierDigest)) {
    return invalidScope("provider dispatch seal does not match the current read-only summary", {unit});
  }
  const allocationId = text(unit?.allocationId || unit?.name);
  const candidates = (Array.isArray(summary.units) ? summary.units : []).filter(row =>
    text(row?.candidateId) === text(unit?.candidateId)
      && (text(row?.allocationId) === allocationId || (Array.isArray(row?.allocationIds) && row.allocationIds.map(text).includes(allocationId)))
      && text(row?.sourceWorkId) === text(unit?.sourceWorkId)
      && text(row?.reviewContract) === text(unit?.reviewContract)
      && text(row?.artifactHash).toLowerCase() === text(unit?.artifactHash).toLowerCase());
  if (candidates.length !== 1) return invalidScope(candidates.length ? "provider dispatch unit is ambiguous in the current summary" : "provider dispatch unit is absent from the current summary", {unit, matches: candidates.length});
  // Capability and modality are part of the sealed unit identity at the provider boundary. A
  // stale or malicious caller must not relabel a temporal row as image-semantic (or vice versa)
  // while keeping the same candidate, contract and artifact hash; derive the authoritative values
  // from the freshly-read summary and fail closed on any mismatch.
  const canonical = candidates[0];
  if (text(canonical?.capability) !== text(unit?.capability) || text(canonical?.modality) !== text(unit?.modality)) {
    return invalidScope("provider dispatch unit capability/modality differs from the current sealed summary", {unit, canonicalCapability: canonical?.capability || null, canonicalModality: canonical?.modality || null});
  }
  if (isS15VerifierEdgeExcluded(verifierExclusions, {
    allocationId,
    candidateId: unit.candidateId,
    sourceWorkId: canonical.sourceWorkId,
    reviewContract: unit.reviewContract,
    artifactHash: unit.artifactHash,
  })) return invalidScope("provider dispatch unit is canonically verifier-rejected", {unit});
  const evidenceAdmissible = Array.isArray(candidates[0].evidenceSources) && candidates[0].evidenceSources.length > 0 && candidates[0].evidenceValidation?.admissible === true
    && (text(canonical?.capability) !== "temporal-video-review" || candidates[0].evidenceValidation?.temporalProvenanceAdmissible === true);
  if (evidenceAdmissible) return invalidScope("provider dispatch unit already has admissible hash-bound evidence", {unit, evidenceSources: candidates[0].evidenceSources});
  return {ok: true, key: s15ReviewUnitKey({allocationId, candidateId: unit.candidateId, sourceWorkId: canonical.sourceWorkId, reviewContract: unit.reviewContract, artifactHash: unit.artifactHash})};
}
