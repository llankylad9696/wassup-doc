import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * A deterministic, source-bound successor for the one proven S15 graph
 * deficiency.  This module is deliberately a preparation boundary: it never
 * performs source acquisition, media inference, provider dispatch, or generic
 * gap reconstruction.  The caller must run the preparation DAG, materialize
 * the seven exact pairs, seal the local artifacts, and prove a zero-
 * transmission plan before the returned identity can be activated.
 */

export const S15_DEFICIENCY_SUCCESSOR_SCHEMA_VERSION = 1;
export const S15_DEFICIENCY_SUCCESSOR_CONTRACT = "s15-solver-source-deficiency-successor-v1";
export const S15_DEFICIENCY_SUCCESSOR_KIND = "s15-exact-deficiency-successor";
export const S15_DEFICIENCY_SUCCESSOR_PREPARATION_PATH = "assets/history/_review/s15_deficiency_successor.preparation.json";
export const S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH = "77c05204e07ddc6c88d9167c2d755628e1c4dc4f4a2c67917b7c1129c25d79d2";
// Short alias used by fixture/spec consumers; the longer name remains the
// canonical exported field in persisted manifests.
export const S15_DEFICIENCY_CONFLICT_HASH = S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH;
export const S15_DEFICIENCY_SUCCESSOR_MIN_REUSE_GAP = 4;
export const S15_DEFICIENCY_SUCCESSOR_REQUIRED_NOVEL_EDGES = 1;

export const S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES = Object.freeze([
  "item04_pepperidge_farm_shot003_open-media",
  "item06_thomas_shot011_stock",
  "item08_sara_lee_shot012_open-media",
  "outro_shot004_open-media",
  "ownership_structure_shot005_open-media",
  "ownership_structure_shot012_stock",
]);

export const S15_DEFICIENCY_PREPARATION_NAMES = Object.freeze([
  "ownership_structure_shot003_stock",
  ...S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES,
]);

const CONFLICT_CORE = Object.freeze({
  left: {allocationId: "ownership_structure_shot001_open-media", order: 84},
  right: {allocationId: "ownership_structure_shot003_stock", order: 86},
  contestedContentHash: S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH,
  minReuseGap: S15_DEFICIENCY_SUCCESSOR_MIN_REUSE_GAP,
  digest: "7c6458997571f9e068735c5f9c4816684620fb420b5f3d5477a0e18d8c86e193",
  alternatives: ["ownership_structure_shot001_open-media", "ownership_structure_shot003_stock"],
});

const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
};
const digest = value => crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
// The supplied conflict-core digest is an immutable upstream attestation.  Also
// retain a machine-verifiable digest of the visible core fields so a malformed
// or silently edited core cannot pass merely because its attestation string is
// copied forward.
const conflictCoreDigestInput = core => ({left: core.left, right: core.right, contestedContentHash: core.contestedContentHash, minReuseGap: core.minReuseGap, alternatives: core.alternatives});
const S15_DEFICIENCY_SUCCESSOR_CONFLICT_CANONICAL_DIGEST = digest(conflictCoreDigestInput(CONFLICT_CORE));
const fileSha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const uniqueSorted = values => [...new Set((Array.isArray(values) ? values : []).map(text).filter(Boolean))].sort();
const pairKey = (allocationId, candidateId) => `${allocationId}\u0000${candidateId}`;
const tupleKey = (allocationId, candidateId, reviewContract, artifactHash) =>
  `${allocationId}\u0000${candidateId}\u0000${reviewContract}\u0000${lower(artifactHash)}`;
const exactHash = value => /^[a-f0-9]{64}$/i.test(text(value));
const inside = (root, relative) => {
  const base = path.resolve(root);
  const target = path.resolve(root, String(relative || ""));
  if (target !== base && !target.startsWith(`${base}${path.sep}`)) throw new Error(`S15 deficiency successor path escapes repository: ${relative}`);
  return target;
};

function assertIdentityHash(value, label) {
  if (!exactHash(value)) throw new Error(`S15 deficiency successor ${label} must be a sha256`);
  return lower(value);
}

function normalizeParent(parent = {}) {
  const normalized = {
    manifestPath: text(parent.manifestPath),
    manifestSha256: assertIdentityHash(parent.manifestSha256, "parent manifest hash"),
    recoveryId: text(parent.recoveryId),
    recoveryToken: text(parent.recoveryToken),
    frontierDigest: assertIdentityHash(parent.frontierDigest, "parent frontier digest"),
    dispatchSummaryPath: text(parent.dispatchSummaryPath),
    dispatchSummarySha256: assertIdentityHash(parent.dispatchSummarySha256, "parent dispatch summary hash"),
  };
  if (!normalized.manifestPath || normalized.manifestPath.includes("..")) throw new Error("S15 deficiency successor parent manifest path is foreign");
  if (!normalized.dispatchSummaryPath || normalized.dispatchSummaryPath.includes("..")) throw new Error("S15 deficiency successor parent dispatch summary path is foreign");
  if (!/^S15R-EP002-[A-Za-z0-9._:-]{8,200}$/.test(normalized.recoveryId)) throw new Error("S15 deficiency successor parent recovery id is foreign");
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(normalized.recoveryToken)) throw new Error("S15 deficiency successor parent recovery token is malformed");
  return Object.freeze(normalized);
}

function normalizeCurrent(current = {}, parent) {
  const normalized = {
    episode: text(current.episode).toUpperCase(),
    stage: text(current.stage).toUpperCase(),
    batchHash: assertIdentityHash(current.batchHash, "current batch hash"),
    candidatesSha256: assertIdentityHash(current.candidatesSha256, "current candidates hash"),
    selectionsSha256: assertIdentityHash(current.selectionsSha256, "current selections hash"),
    residualFingerprint: assertIdentityHash(current.residualFingerprint, "residual fingerprint"),
    solverGraphSha256: assertIdentityHash(current.solverGraphSha256, "solver graph hash"),
    outOfScopeNames: uniqueSorted(current.outOfScopeNames),
  };
  if (normalized.episode !== "EP002" || normalized.stage !== "S15") throw new Error("S15 deficiency successor current identity is foreign to EP002/S15");
  if (parent?.batchHash && normalized.batchHash !== lower(parent.batchHash)) throw new Error("S15 deficiency successor current batch is not the parent batch");
  return Object.freeze(normalized);
}

function normalizeProof(proof = {}, current) {
  const normalized = {
    solverStatus: text(proof.solverStatus),
    batchHash: assertIdentityHash(proof.batchHash || current?.batchHash, "solver proof batch hash"),
    candidatesSha256: assertIdentityHash(proof.candidatesSha256 || current?.candidatesSha256, "solver proof candidates hash"),
    selectionsSha256: assertIdentityHash(proof.selectionsSha256 || current?.selectionsSha256, "solver proof selections hash"),
    residualFingerprint: assertIdentityHash(proof.residualFingerprint || current?.residualFingerprint, "solver proof residual fingerprint"),
    solverGraphSha256: assertIdentityHash(proof.solverGraphSha256 || current?.solverGraphSha256, "solver proof graph hash"),
    zeroEligibleNames: uniqueSorted(proof.zeroEligibleNames),
    outOfScopeNames: uniqueSorted(proof.outOfScopeNames || current?.outOfScopeNames),
    conflictCore: proof.conflictCore && typeof proof.conflictCore === "object" ? {
      left: {allocationId: text(proof.conflictCore.left?.allocationId), order: Number(proof.conflictCore.left?.order)},
      right: {allocationId: text(proof.conflictCore.right?.allocationId), order: Number(proof.conflictCore.right?.order)},
      contestedContentHash: text(proof.conflictCore.contestedContentHash),
      minReuseGap: Number(proof.conflictCore.minReuseGap),
      digest: assertIdentityHash(proof.conflictCore.digest, "conflict core digest"),
      alternatives: uniqueSorted(proof.conflictCore.alternatives),
    } : null,
    requiredNovelEdges: Number(proof.requiredNovelEdges),
    adaptiveWidening: proof.adaptiveWidening,
  };
  if (normalized.solverStatus !== "SEMANTIC_PASS_GRAPH_INFEASIBLE") throw new Error("S15 deficiency successor requires the exact infeasible solver proof");
  if (normalized.batchHash !== current.batchHash || normalized.candidatesSha256 !== current.candidatesSha256 ||
      normalized.selectionsSha256 !== current.selectionsSha256 || normalized.residualFingerprint !== current.residualFingerprint || normalized.solverGraphSha256 !== current.solverGraphSha256)
    throw new Error("S15 deficiency successor solver proof is not bound to the current hashes");
  if (JSON.stringify(normalized.zeroEligibleNames) !== JSON.stringify([...S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES].sort()))
    throw new Error("S15 deficiency successor zero-edge residual set is not exact");
  if (!normalized.conflictCore || JSON.stringify(normalized.conflictCore) !== JSON.stringify(CONFLICT_CORE))
    throw new Error("S15 deficiency successor conflict core is not the proven ownership core");
  if (digest(conflictCoreDigestInput(normalized.conflictCore)) !== S15_DEFICIENCY_SUCCESSOR_CONFLICT_CANONICAL_DIGEST)
    throw new Error("S15 deficiency successor conflict core fields failed canonical digest validation");
  if (normalized.requiredNovelEdges !== S15_DEFICIENCY_SUCCESSOR_REQUIRED_NOVEL_EDGES) throw new Error("S15 deficiency successor novel-edge budget is not one");
  if (normalized.adaptiveWidening !== false) throw new Error("S15 deficiency successor forbids adaptive widening");
  if (JSON.stringify(normalized.outOfScopeNames) !== JSON.stringify([...current.outOfScopeNames].sort())) throw new Error("S15 deficiency successor out-of-scope projection changed");
  if (normalized.outOfScopeNames.length !== 21) throw new Error("S15 deficiency successor must bind the 21 out-of-scope allocations");
  return Object.freeze(normalized);
}

function candidateArtifactHash(candidate) {
  return lower(candidate?.contentHash || candidate?.artifactHash || candidate?.reviewEvidence?.artifactSha256 || candidate?.materialization?.artifactSha256 || "");
}

function candidateIdentity(candidate) {
  return text(candidate?.id);
}

function candidateHasPriorVerdict(candidate, allocationId, priorVerdictIds) {
  const id = candidateIdentity(candidate);
  const verdictId = text(candidate?.reviewEvidence?.verdictId || candidate?.verdictId);
  return priorVerdictIds.has(id) || priorVerdictIds.has(pairKey(allocationId, id)) || (verdictId && priorVerdictIds.has(verdictId));
}

function edgeExcluded(allocationId, candidate, exclusions) {
  const id = candidateIdentity(candidate), artifactHash = candidateArtifactHash(candidate);
  return exclusions.some(row => text(row?.allocationId || row?.name) === allocationId &&
    text(row?.candidateId) === id &&
    (!row?.artifactHash || lower(row.artifactHash) === artifactHash) &&
    (!row?.reviewContract || text(row.reviewContract) === "media-review-v4"));
}

function tupleExcluded(allocationId, candidateId, artifactHash, reviewContract, exclusions) {
  return exclusions.some(row => text(row?.allocationId || row?.name) === allocationId &&
    text(row?.candidateId) === candidateId &&
    (!row?.artifactHash || lower(row.artifactHash) === lower(artifactHash)) &&
    (!row?.reviewContract || text(row.reviewContract) === reviewContract));
}

function conflictIdentity(candidate, allocationId) {
  const id = candidateIdentity(candidate), hash = candidateArtifactHash(candidate);
  return allocationId === CONFLICT_CORE.left.allocationId || allocationId === CONFLICT_CORE.right.allocationId
    ? id === "pexels:20410045" || hash === CONFLICT_CORE.contestedContentHash || lower(candidate?.contentHash) === CONFLICT_CORE.contestedContentHash
    : false;
}

function sourceRequirement(record, allocationId, candidateId) {
  const mustShow = Array.isArray(record?.mustShow) ? record.mustShow.map(text).filter(Boolean) : [];
  const visualIntent = text(record?.visualIntent || record?.intendedUse || record?.narrativeContext);
  const query = [...mustShow, visualIntent].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 220);
  return {
    allocationId,
    candidateId,
    mediaType: text(record?.mediaType).toLowerCase() || "image",
    mustShow,
    visualIntent,
    query,
    providers: ["pexels", "pixabay", "unsplash"],
    strategy: "free-first-bounded",
    cycle: 1,
    priorCandidateIds: Array.isArray(record?.candidates) ? record.candidates.map(candidateIdentity).filter(Boolean).sort() : [],
    prohibitedContentHashes: [S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH],
    maxResults: 20,
    networkAllowed: false,
  };
}

function chooseCandidate({allocationId, candidates, priorVerdictIds, exclusions, conflictIds}) {
  const options = (Array.isArray(candidates) ? candidates : [])
    .filter(candidate => candidateIdentity(candidate))
    .filter(candidate => !candidateHasPriorVerdict(candidate, allocationId, priorVerdictIds))
    .filter(candidate => !edgeExcluded(allocationId, candidate, exclusions))
    .filter(candidate => !conflictIds.has(candidateIdentity(candidate)))
    .filter(candidate => !conflictIdentity(candidate, allocationId))
    .sort((a, b) => Number(Boolean(candidateArtifactHash(b))) - Number(Boolean(candidateArtifactHash(a))) ||
      Number(b.relevanceScore || 0) - Number(a.relevanceScore || 0) || candidateIdentity(a).localeCompare(candidateIdentity(b)));
  const chosen = options[0];
  if (!chosen) throw new Error(`S15 deficiency successor has no novel candidate for ${allocationId}`);
  if (allocationId === CONFLICT_CORE.right.allocationId && candidateArtifactHash(chosen) === CONFLICT_CORE.contestedContentHash)
    throw new Error("S15 deficiency successor ownership replacement bytes collide with the contested content hash");
  return chosen;
}

function assertParentBinding(parent, current, proof) {
  if (proof.batchHash !== current.batchHash || proof.candidatesSha256 !== current.candidatesSha256 || proof.selectionsSha256 !== current.selectionsSha256 || proof.residualFingerprint !== current.residualFingerprint)
    throw new Error("S15 deficiency successor parent/current proof binding changed");
  if (parent.recoveryToken === text(parent.nextRecoveryToken)) throw new Error("S15 deficiency successor requires a fresh recovery token");
}

function preparationOrders({parent, current, proof, pairs, sourceRequirements}) {
  const reconcileId = `S15D-${digest({kind: "RECONCILE_S15_DEFICIENCY_SUCCESSOR", parent, current, residualFingerprint: proof.residualFingerprint}).slice(0, 20)}`;
  const reconcile = {
    id: reconcileId,
    stage: "S15",
    type: "RECONCILE_S15_DEFICIENCY_SUCCESSOR",
    dependencies: [],
    inputs: {parent, current, proof: {solverStatus: proof.solverStatus, residualFingerprint: proof.residualFingerprint, zeroEligibleNames: proof.zeroEligibleNames}, networkAllowed: false},
    completionContract: {validation: "s15-deficiency-reconcile-v1", networkForbidden: true, exactFrontierRequired: true},
  };
  const materializations = pairs.map(pair => ({
    id: `S15D-${digest({kind: "MATERIALIZE_CANDIDATE", parent, current, pair}).slice(0, 20)}`,
    stage: "S15",
    type: "MATERIALIZE_CANDIDATE",
    dependencies: [reconcileId],
    inputs: {parent, current, pair, sourceRequirement: sourceRequirements.find(row => row.allocationId === pair.allocationId), networkAllowed: false},
    completionContract: {validation: "candidate-materialization-v2", artifactRequired: true, networkForbidden: true, exactPairRequired: true},
  }));
  const sealId = `S15D-${digest({kind: "SEAL_S15_EXACT_DISPATCH_SUMMARY", parent, current, pairKeys: pairs.map(pair => pairKey(pair.allocationId, pair.candidateId))}).slice(0, 20)}`;
  const seal = {
    id: sealId,
    stage: "S15",
    type: "SEAL_S15_EXACT_DISPATCH_SUMMARY",
    dependencies: materializations.map(order => order.id),
    inputs: {parent, current, pairKeys: pairs.map(pair => pairKey(pair.allocationId, pair.candidateId)).sort(), networkAllowed: false},
    completionContract: {validation: "s15-exact-dispatch-summary-v2", rehashArtifacts: true, subtractAdmissibleEvidence: true, transmissionOpened: false, networkForbidden: true},
  };
  const prove = {
    id: `S15D-${digest({kind: "PROVE_S15_ZERO_TRANSMISSION_PLAN", parent, current, sealId}).slice(0, 20)}`,
    stage: "S15",
    type: "PROVE_S15_ZERO_TRANSMISSION_PLAN",
    dependencies: [sealId],
    inputs: {parent, current, sealId, networkAllowed: false},
    completionContract: {validation: "s15-zero-transmission-plan-v2", transmissionOpened: false, providerCalls: 0, exactFrontierRequired: true, networkForbidden: true},
  };
  return {reconcile, materializations, seal, prove};
}

/** Validate a persisted preparation without reconstructing it from broad state. */
export function validateS15DeficiencySuccessorPreparation({preparation, parent = preparation?.parent, current = preparation?.current, proof = preparation?.solverProof} = {}) {
  if (!preparation || preparation.schemaVersion !== S15_DEFICIENCY_SUCCESSOR_SCHEMA_VERSION || preparation.kind !== S15_DEFICIENCY_SUCCESSOR_KIND || preparation.contract !== S15_DEFICIENCY_SUCCESSOR_CONTRACT || !["prepared", "activated"].includes(preparation.status))
    throw new Error("S15 deficiency successor preparation schema or contract is invalid");
  const normalizedParent = normalizeParent(parent);
  const normalizedCurrent = normalizeCurrent(current, current);
  const normalizedProof = normalizeProof(proof, normalizedCurrent);
  if (JSON.stringify(preparation.parent) !== JSON.stringify(normalizedParent) || JSON.stringify(preparation.current) !== JSON.stringify(normalizedCurrent) || JSON.stringify(preparation.solverProof) !== JSON.stringify(normalizedProof))
    throw new Error("S15 deficiency successor persisted identity or proof changed");
  if (preparation.adaptiveWidening !== false || preparation.requiredNovelEdges !== 1 || preparation.transmission?.opened !== false || Number(preparation.transmission?.providerCalls) !== 0)
    throw new Error("S15 deficiency successor preparation is not closed for transmission");
  if (!Array.isArray(preparation.preparationPairs) || preparation.preparationPairs.length !== 7 || digest(preparation.preparationPairs.map(pair => pairKey(pair.allocationId, pair.candidateId)).sort()) !== preparation.pairDigest)
    throw new Error("S15 deficiency successor preparation pair seal is invalid");
  if (JSON.stringify(preparation.preparationPairs.map(pair => pair.allocationId)) !== JSON.stringify(S15_DEFICIENCY_PREPARATION_NAMES))
    throw new Error("S15 deficiency successor preparation allocation set is not exact");
  if (!Array.isArray(preparation.requirements) || preparation.requirements.length !== 7 || !Array.isArray(preparation.sourceQueries) || preparation.sourceQueries.length !== 7 || preparation.sourceOrderDigest !== digest(preparation.sourceQueries))
    throw new Error("S15 deficiency successor source requirement/query seal is invalid");
  return {ok: true, parent: normalizedParent, current: normalizedCurrent, proof: normalizedProof};
}

/**
 * Last-millisecond source-producer guard.  A provider request in explicit
 * deficiency mode must name one sealed query, its exact query hash, and the
 * current preparation manifest hash.  This is intentionally independent from
 * the scheduler's queue construction so stale/foreign manifests cannot widen
 * the request after a restart.
 */
export function validateS15DeficiencySourceRequest({preparation, preparationSha256 = null, manifestSha256 = null, request = {}} = {}) {
  validateS15DeficiencySuccessorPreparation({preparation});
  if (preparation.status !== "activated") throw new Error("S15 deficiency source request requires an activated zero-transmission successor");
  if (!preparation.zeroTransmissionProof || preparation.zeroTransmissionProof.kind !== "s15-zero-transmission-plan-v2" || preparation.zeroTransmissionProof.transmissionOpened !== false || Number(preparation.zeroTransmissionProof.providerCalls) !== 0 || preparation.transmission?.opened !== false || Number(preparation.transmission?.providerCalls) !== 0)
    throw new Error("S15 deficiency source request is not bound to a persisted zero-transmission proof");
  // preparationSha256 is the canonical object digest for callers without a file;
  // manifestSha256 is the actual bytes hash and is checked by the producer.
  if (preparationSha256 && lower(preparationSha256) !== digest(preparation)) throw new Error("S15 deficiency source request preparation hash changed");
  if (manifestSha256 && !exactHash(manifestSha256)) throw new Error("S15 deficiency source request manifest hash is malformed");
  const allocationId = text(request.allocationId), candidateId = text(request.candidateId), provider = lower(request.provider), query = text(request.query);
  const row = preparation.sourceQueries.find(value => value.allocationId === allocationId && (!text(value.candidateId) || text(value.candidateId) === candidateId) && lower(value.provider) === provider && text(value.query) === query);
  if (!row) throw new Error("S15 deficiency source request is outside the sealed source query frontier");
  if (!request.queryHash || lower(request.queryHash) !== lower(row.queryHash))
    throw new Error("S15 deficiency source request query hash is foreign");
  if (text(request.requirementId) !== text(row.requirementId) || text(request.strategyFingerprint) !== text(row.strategyFingerprint) || Number(request.cycle) !== Number(row.cycle) || text(request.strategy) !== text(row.strategy) || Number(request.maxResults) !== Number(row.maxResults))
    throw new Error("S15 deficiency source request strategy/cycle/budget drifted");
  if (request.networkAllowed === false) return {ok: true, networkAllowed: false, allocationId, candidateId, provider, query};
  return {ok: true, networkAllowed: true, allocationId, candidateId, provider, query};
}

/**
 * Build the sealed preparation request.  It accepts only the current batch and
 * a caller-supplied proof of the exact solver deficiency.  The broad gap file,
 * historical allocations, and adaptive review state are intentionally ignored.
 */
export function prepareS15DeficiencySuccessor({
  parent,
  current,
  proof,
  candidates = {},
  activeExclusions = [],
  priorVerdictIds = [],
  now = () => new Date().toISOString(),
} = {}) {
  const normalizedParent = normalizeParent(parent);
  const normalizedCurrent = normalizeCurrent(current, current);
  const normalizedProof = normalizeProof(proof, normalizedCurrent);
  assertParentBinding(normalizedParent, normalizedCurrent, normalizedProof);
  if (!candidates || typeof candidates !== "object" || candidates.episode !== normalizedCurrent.episode || lower(candidates.batchHash) !== normalizedCurrent.batchHash)
    throw new Error("S15 deficiency successor candidates are foreign to the current batch");
  const prior = new Set((Array.isArray(priorVerdictIds) ? priorVerdictIds : []).map(text).filter(Boolean));
  const exclusions = Array.isArray(activeExclusions) ? activeExclusions : [];
  const conflictIds = new Set(["pexels:20410045"]);
  const pairs = S15_DEFICIENCY_PREPARATION_NAMES.map(allocationId => {
    const chosen = chooseCandidate({allocationId, candidates: candidates.items?.[allocationId]?.candidates, priorVerdictIds: prior, exclusions, conflictIds});
    return {
      allocationId,
      candidateId: candidateIdentity(chosen),
      mediaType: text(chosen.mediaType || candidates.items?.[allocationId]?.mediaType).toLowerCase() || "image",
      reviewContract: "media-review-v4",
      contentHash: candidateArtifactHash(chosen) || null,
      novel: true,
    };
  });
  const sourceRequirements = pairs.map(pair => sourceRequirement(candidates.items?.[pair.allocationId], pair.allocationId, null));
  const requirements = [
    ...S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES.map(allocationId => ({requirementId: `singleton:${allocationId}`, kind: "singleton", allocationId, allocationIds: [allocationId], maxResults: 20})),
    {requirementId: "conflict:any-of", kind: "conflict-any-of", allocationIds: [CONFLICT_CORE.left.allocationId, CONFLICT_CORE.right.allocationId], preferredAllocationId: CONFLICT_CORE.right.allocationId, requiredNovelEdges: 1, maxResults: 20},
  ];
  const sourceQueries = sourceRequirements.map((requirement, index) => {
    const requirementId = requirement.allocationId === CONFLICT_CORE.right.allocationId ? "conflict:any-of" : `singleton:${requirement.allocationId}`;
    const base = {
      requirementId,
      sourceWorkId: `S15D-SOURCE-${digest({requirementId, allocationId: requirement.allocationId}).slice(0, 20)}`,
      allocationId: requirement.allocationId,
      allocationIds: requirementId === "conflict:any-of" ? [...CONFLICT_CORE.alternatives] : [requirement.allocationId],
      candidateId: null,
      provider: requirement.providers[0], query: requirement.query, strategy: requirement.strategy,
      cycle: requirement.cycle, mediaType: requirement.mediaType, priorCandidateIds: requirement.priorCandidateIds,
      prohibitedContentHashes: requirement.prohibitedContentHashes, maxResults: requirement.maxResults, networkAllowed: false,
    };
    const strategyFingerprint = digest({strategy: base.strategy, provider: base.provider, mediaType: base.mediaType, cycle: base.cycle});
    return {...base, strategyFingerprint, queryHash: digest({...base, strategyFingerprint}), queryIndex: index};
  });
  const dag = preparationOrders({parent: normalizedParent, current: normalizedCurrent, proof: normalizedProof, pairs, sourceRequirements});
  const pairDigest = digest(pairs.map(pair => pairKey(pair.allocationId, pair.candidateId)).sort());
  return {
    schemaVersion: S15_DEFICIENCY_SUCCESSOR_SCHEMA_VERSION,
    kind: S15_DEFICIENCY_SUCCESSOR_KIND,
    contract: S15_DEFICIENCY_SUCCESSOR_CONTRACT,
    status: "prepared",
    episode: normalizedCurrent.episode,
    stage: normalizedCurrent.stage,
    parent: normalizedParent,
    current: normalizedCurrent,
    solverProof: normalizedProof,
    adaptiveWidening: false,
    requiredNovelEdges: 1,
    preparationPairs: pairs,
    pairDigest,
    sourceRequirements,
    requirements,
    sourceQueries,
    sourceOrderDigest: digest(sourceQueries),
    budget: {maxQueries: 7, maxResultsPerQuery: 20, maxCandidates: 7, maxProviderCycles: 2},
    cycles: [{cycle: 1, strategy: "free-first-bounded", maxQueries: 7}, {cycle: 2, strategy: "free-first-bounded-diversified", maxQueries: 7}],
    dag,
    transmission: {opened: false, providerCalls: 0, authorized: false},
    createdAt: now(),
  };
}

function artifactPathForCandidate(root, candidate) {
  return candidate?.mediaType === "video"
    ? candidate.localStrip || candidate.localReviewMedia || candidate.localPreview
    : candidate?.localPreview || candidate?.localStrip || candidate?.localReviewMedia;
}

/** Seal only materialized local artifacts for the seven prepared pairs. */
export function sealS15DeficiencyDispatchSummary({root = process.cwd(), preparation, candidates = {}, admissibleEvidence = [], activeExclusions = []} = {}) {
  validateS15DeficiencySuccessorPreparation({preparation});
  if (preparation.status !== "prepared") throw new Error("S15 deficiency successor dispatch seal requires prepared status");
  if (preparation.transmission?.opened) throw new Error("S15 deficiency successor cannot seal after transmission");
  if (candidates.episode !== preparation.episode || lower(candidates.batchHash) !== preparation.current.batchHash) throw new Error("S15 deficiency successor seal candidates are foreign");
  const evidence = new Set((Array.isArray(admissibleEvidence) ? admissibleEvidence : []).map(row => tupleKey(row?.allocationId || row?.allocationIds?.[0] || row?.name, row?.candidateId, row?.reviewContract, row?.artifactHash)));
  const exclusions = Array.isArray(activeExclusions) ? activeExclusions : [];
  const units = [];
  const alreadyEvidenced = [];
  for (const pair of preparation.preparationPairs) {
    const candidate = candidates.items?.[pair.allocationId]?.candidates?.find(row => candidateIdentity(row) === pair.candidateId);
    if (!candidate) throw new Error(`S15 deficiency successor materialized candidate is missing: ${pair.allocationId}/${pair.candidateId}`);
    const artifactRel = artifactPathForCandidate(root, candidate);
    if (!artifactRel) throw new Error(`S15 deficiency successor artifact is missing: ${pair.allocationId}/${pair.candidateId}`);
    const artifactFile = inside(root, artifactRel);
    if (!fs.existsSync(artifactFile) || !fs.statSync(artifactFile).isFile()) throw new Error(`S15 deficiency successor artifact is missing: ${artifactRel}`);
    const artifactHash = fileSha(artifactFile);
    if (tupleExcluded(pair.allocationId, pair.candidateId, artifactHash, pair.reviewContract, exclusions))
      throw new Error(`S15 deficiency successor pair is canonically excluded: ${pair.allocationId}/${pair.candidateId}`);
    if (pair.allocationId === CONFLICT_CORE.right.allocationId && artifactHash === CONFLICT_CORE.contestedContentHash)
      throw new Error("S15 deficiency successor ownership replacement bytes collide with the contested content hash");
    const unit = {allocationIds: [pair.allocationId], candidateId: pair.candidateId, reviewContract: pair.reviewContract, artifactHash, artifactPath: String(artifactRel).replaceAll("\\", "/"), capability: "image-semantic", modality: pair.mediaType};
    const key = tupleKey(pair.allocationId, pair.candidateId, pair.reviewContract, artifactHash);
    (evidence.has(key) ? alreadyEvidenced : units).push(unit);
  }
  const summary = {
    schemaVersion: 1,
    kind: "s15-exact-dispatch-summary-seal-v2",
    status: "read-only-plan",
    episode: preparation.episode,
    stage: preparation.stage,
    batchHash: preparation.current.batchHash,
    parent: preparation.parent,
    recoveryId: null,
    frontierDigest: null,
    preparationPairDigest: preparation.pairDigest,
    units,
    alreadyEvidenced,
    transmissionOpened: false,
    providerCalls: 0,
    adaptiveWidening: false,
  };
  return {...summary, summarySha256: digest(summary)};
}

export function proveS15DeficiencyZeroTransmissionPlan({preparation, summary} = {}) {
  if (!preparation || preparation.kind !== S15_DEFICIENCY_SUCCESSOR_KIND) throw new Error("S15 deficiency successor proof preparation is foreign");
  if (!summary || summary.kind !== "s15-exact-dispatch-summary-seal-v2" || summary.transmissionOpened !== false || Number(summary.providerCalls) !== 0)
    throw new Error("S15 deficiency successor zero-transmission summary is invalid");
  const preparedKeys = preparation.preparationPairs.map(pair => pairKey(pair.allocationId, pair.candidateId)).sort();
  const summaryKeys = [...(summary.units || []), ...(summary.alreadyEvidenced || [])].map(unit => pairKey(unit.allocationIds?.[0], unit.candidateId)).sort();
  if (digest(preparedKeys) !== digest(summaryKeys)) throw new Error("S15 deficiency successor summary widened or dropped a preparation pair");
  if ((summary.units || []).some(unit => unit.allocationIds?.[0] === CONFLICT_CORE.left.allocationId)) throw new Error("S15 deficiency successor cannot prepare the ownership shot001 alternative");
  return {
    kind: "s15-zero-transmission-plan-v2",
    transmissionOpened: false,
    providerCalls: 0,
    missingUnits: summary.units.length,
    alreadyEvidencedUnits: summary.alreadyEvidenced.length,
    pairDigest: preparation.pairDigest,
    allPairsBound: true,
    adaptiveWideningDisabled: true,
  };
}

/** Activate only after local sealing and the independent zero-transmission proof. */
export function activateS15DeficiencySuccessor({preparation, summary, zeroTransmissionProof, tokenFactory = () => `s15-recovery-${crypto.randomBytes(24).toString("hex")}`, now = () => new Date().toISOString()} = {}) {
  const proof = proveS15DeficiencyZeroTransmissionPlan({preparation, summary});
  if (!zeroTransmissionProof || zeroTransmissionProof.kind !== proof.kind || zeroTransmissionProof.pairDigest !== proof.pairDigest || zeroTransmissionProof.transmissionOpened !== false)
    throw new Error("S15 deficiency successor activation requires the independent zero-transmission proof");
  const recoveryToken = text(tokenFactory());
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(recoveryToken) || recoveryToken === preparation.parent.recoveryToken) throw new Error("S15 deficiency successor activation requires a fresh recovery token");
  const frontierDigest = digest({parent: preparation.parent, current: preparation.current, preparationPairDigest: preparation.pairDigest, summarySha256: summary.summarySha256, missingUnits: summary.units});
  const recoveryId = `S15R-EP002-${frontierDigest.slice(0, 32)}`;
  return {
    ...preparation,
    status: "activated",
    recoveryId,
    recoveryToken,
    frontierDigest,
    dispatchSummary: {...summary, recoveryId, frontierDigest},
    zeroTransmissionProof: proof,
    activatedAt: now(),
    nextExactContinuation: {recoveryId, recoveryToken, frontierDigest, parent: preparation.parent, current: preparation.current, transmission: {opened: false, providerCalls: 0}},
  };
}

export function writeS15DeficiencySuccessorPreparation({root = process.cwd(), preparation, manifestPath = S15_DEFICIENCY_SUCCESSOR_PREPARATION_PATH} = {}) {
  if (!preparation || preparation.kind !== S15_DEFICIENCY_SUCCESSOR_KIND) throw new Error("S15 deficiency successor preparation is foreign");
  const file = inside(root, manifestPath);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(preparation, null, 2)}\n`);
  fs.renameSync(temporary, file);
  return {manifestPath: path.relative(root, file).replaceAll("\\", "/"), manifestSha256: fileSha(file)};
}

export const s15DeficiencySuccessorConflictCore = CONFLICT_CORE;
export const s15DeficiencySuccessorConflictCoreCanonicalDigest = S15_DEFICIENCY_SUCCESSOR_CONFLICT_CANONICAL_DIGEST;
export const s15DeficiencyDigest = digest;
