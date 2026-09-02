import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {assertInside} from "./files.mjs";
import {sourceQueryDescriptor} from "./source_query_contract.mjs";

/**
 * A deterministic, source-bound successor for the one proven S15 graph
 * deficiency.  This module is deliberately a preparation boundary: it never
 * performs source acquisition, media inference, provider dispatch, or generic
 * gap reconstruction.  The caller must run the preparation DAG, materialize
 * the seven exact pairs, seal the local artifacts, and prove a zero-
 * transmission plan before the returned identity can be activated.
 */

export const S15_DEFICIENCY_SUCCESSOR_SCHEMA_VERSION = 2;
export const S15_DEFICIENCY_SUCCESSOR_CONTRACT = "s15-solver-source-deficiency-successor-v1";
export const S15_DEFICIENCY_SUCCESSOR_KIND = "s15-exact-deficiency-successor";
export const S15_DEFICIENCY_SUCCESSOR_PREPARATION_PATH = "assets/history/_review/s15_deficiency_successor.preparation.json";
export const S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH = "77c05204e07ddc6c88d9167c2d755628e1c4dc4f4a2c67917b7c1129c25d79d2";
// Short alias used by fixture/spec consumers; the longer name remains the
// canonical exported field in persisted manifests.
export const S15_DEFICIENCY_CONFLICT_HASH = S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH;
export const S15_DEFICIENCY_SUCCESSOR_MIN_REUSE_GAP = 4;
export const S15_DEFICIENCY_SUCCESSOR_REQUIRED_NOVEL_EDGES = 1;
export const S15_DEFICIENCY_SUCCESSOR_PURPOSE = "targeted-source-replenishment";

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

// Eight permitted allocation IDs: six zero-edge singletons plus either side of
// the proven ownership conflict.  The any-of requirement may be satisfied by
// shot001 OR shot003; neither side is forbidden by the production contract.
export const S15_DEFICIENCY_SUCCESSOR_ALLOWED_ALLOCATION_IDS = Object.freeze([
  ...S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES,
  "ownership_structure_shot001_open-media",
  "ownership_structure_shot003_stock",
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
  const target = path.resolve(root, String(relative || ""));
  try { return assertInside(root, target); }
  catch (error) {
    if (/Path escapes project root/.test(String(error?.message || ""))) throw new Error(`S15 deficiency successor path escapes repository: ${relative}`);
    throw error;
  }
};

const canonicalRelative = value => String(value || "").replaceAll("\\", "/");
const canonicalFile = (root, relative, expected, label) => {
  const file = inside(root, relative);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`S15 deficiency successor ${label} is missing`);
  const actual = fileSha(file);
  if (expected && actual !== lower(expected)) throw new Error(`S15 deficiency successor ${label} hash drifted`);
  return {path: canonicalRelative(path.relative(root, file)), sha256: actual, value: JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""))};
};

function assertIdentityHash(value, label) {
  if (!exactHash(value)) throw new Error(`S15 deficiency successor ${label} must be a sha256`);
  return lower(value);
}

function normalizeParent(parent = {}, root = null) {
  const normalized = {
    manifestPath: text(parent.manifestPath),
    manifestSha256: assertIdentityHash(parent.manifestSha256, "parent manifest hash"),
    recoveryId: text(parent.recoveryId),
    recoveryToken: text(parent.recoveryToken),
    frontierDigest: assertIdentityHash(parent.frontierDigest, "parent frontier digest"),
    dispatchSummaryPath: text(parent.dispatchSummaryPath),
    dispatchSummarySha256: assertIdentityHash(parent.dispatchSummarySha256, "parent dispatch summary hash"),
    batchHash: parent.batchHash ? assertIdentityHash(parent.batchHash, "parent batch hash") : null,
  };
  if (!normalized.manifestPath || normalized.manifestPath.includes("..")) throw new Error("S15 deficiency successor parent manifest path is foreign");
  if (!normalized.dispatchSummaryPath || normalized.dispatchSummaryPath.includes("..")) throw new Error("S15 deficiency successor parent dispatch summary path is foreign");
  if (!/^S15R-EP\d{3}-[A-Za-z0-9._:-]{8,200}$/.test(normalized.recoveryId)) throw new Error("S15 deficiency successor parent recovery id is foreign");
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(normalized.recoveryToken)) throw new Error("S15 deficiency successor parent recovery token is malformed");
  if (root) {
    const manifest = canonicalFile(root, normalized.manifestPath, normalized.manifestSha256, "parent manifest");
    const summary = canonicalFile(root, normalized.dispatchSummaryPath, normalized.dispatchSummarySha256, "parent dispatch summary");
    if (manifest.value?.recoveryId !== normalized.recoveryId || manifest.value?.recoveryToken !== normalized.recoveryToken ||
        lower(manifest.value?.frontierDigest) !== normalized.frontierDigest ||
        (normalized.batchHash && lower(manifest.value?.batchHash) !== normalized.batchHash))
      throw new Error("S15 deficiency successor parent manifest identity is foreign or stale");
    if (!/^EP\d{3}$/.test(String(manifest.value?.episode || "")) || summary.value?.episode !== manifest.value.episode || summary.value?.stage !== "S15")
      throw new Error("S15 deficiency successor parent dispatch summary identity is foreign");
  }
  return Object.freeze(normalized);
}

function normalizeCurrent(current = {}, parent, root = null, {allowMissingSelections = false} = {}) {
  const normalized = {
    episode: text(current.episode).toUpperCase(),
    stage: text(current.stage).toUpperCase(),
    batchHash: assertIdentityHash(current.batchHash, "current batch hash"),
    candidatesSha256: assertIdentityHash(current.candidatesSha256, "current candidates hash"),
    selectionsSha256: assertIdentityHash(current.selectionsSha256, "current selections hash"),
    residualFingerprint: assertIdentityHash(current.residualFingerprint, "residual fingerprint"),
    solverGraphSha256: assertIdentityHash(current.solverGraphSha256, "solver graph hash"),
    outOfScopeNames: uniqueSorted(current.outOfScopeNames),
    candidatesPath: canonicalRelative(current.candidatesPath || "assets/history/_review/candidates.json"),
    selectionsPath: canonicalRelative(current.selectionsPath || "assets/history/_review/selections.json"),
    solverGraphPath: canonicalRelative(current.solverGraphPath || ""),
  };
  // Exact solver continuations must hydrate the durable parent assignment before merging newly
  // admitted frontier edges. Older non-successor preparations may not carry this projection, so
  // keep it optional at the generic normalization boundary; the exact solver itself fails closed
  // when the source-successor manifest omits it.
  if (current.parentAssignmentSha256 != null) normalized.parentAssignmentSha256 = assertIdentityHash(current.parentAssignmentSha256, "parent assignment hash");
  if (!/^EP\d{3}$/.test(normalized.episode) || normalized.stage !== "S15") throw new Error("S15 deficiency successor current identity is foreign to an EPxxx/S15 stage");
  if (parent?.batchHash && normalized.batchHash !== lower(parent.batchHash)) throw new Error("S15 deficiency successor current batch is not the parent batch");
  if (root) {
    const candidates = canonicalFile(root, normalized.candidatesPath, normalized.candidatesSha256, "current candidates");
    const selectionsFile = inside(root, normalized.selectionsPath);
    // The source-only control DAG is deliberately allowed to proceed when the old
    // selection bytes are absent: its selection hash remains bound to the durable
    // solver proof, while fresh candidates have not yet been materialized.  Once the
    // file exists it is still rehashed and batch-checked; every normal/review
    // preparation continues to require it.
    const selections = fs.existsSync(selectionsFile)
      ? canonicalFile(root, normalized.selectionsPath, normalized.selectionsSha256, "current selections")
      : null;
    if (!selections && !allowMissingSelections) throw new Error("S15 deficiency successor current selections is missing");
    if (lower(candidates.value?.batchHash) !== normalized.batchHash || (selections && lower(selections.value?.batchHash) !== normalized.batchHash))
      throw new Error("S15 deficiency successor current batch files are foreign or stale");
    if (normalized.solverGraphPath) canonicalFile(root, normalized.solverGraphPath, normalized.solverGraphSha256, "current solver graph");
  }
  return Object.freeze(normalized);
}

function normalizeProof(proof = {}, current, root = null) {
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
  if (root && proof.solverGraphPath) canonicalFile(root, proof.solverGraphPath, normalized.solverGraphSha256, "solver proof graph");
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
  const mustAvoid = Array.isArray(record?.mustAvoid) ? record.mustAvoid.map(text).filter(Boolean) : [];
  const visualIntent = text(record?.visualIntent || record?.intendedUse || record?.narrativeContext);
  const query = [...mustShow, visualIntent].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 220);
  const priorCandidateIds = Array.isArray(record?.candidates) ? record.candidates.map(candidateIdentity).filter(Boolean).sort() : [];
  const unusableCandidateHashes = Array.isArray(record?.candidates)
    ? record.candidates.map(candidateArtifactHash).filter(exactHash).sort()
    : [];
  return {
    allocationId,
    candidateId,
    mediaType: text(record?.mediaType).toLowerCase() || "image",
    mustShow,
    mustAvoid,
    visualIntent,
    semanticRequirement: visualIntent || mustShow.join(" "),
    actionRequirement: record?.actionRequirement || null,
    query,
    providers: ["pexels", "pixabay", "unsplash"],
    strategy: "free-first-bounded",
    cycle: 1,
    priorCandidateIds,
    unusableCandidateHashes,
    prohibitedContentHashes: [S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH],
    acceptableMediaTypes: [text(record?.mediaType).toLowerCase() || "image"],
    ownershipRestrictions: {
      minimumReuseGap: S15_DEFICIENCY_SUCCESSOR_MIN_REUSE_GAP,
      prohibitedContentHashes: [S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH],
      crossBatchOwnership: "preserve-canonical-history",
      independentContentHashRequired: true,
    },
    minimumNewIndependentHashes: 1,
    zeroEdgeReason: "solver-proof-zero-eligible-edge",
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
  const sourceSealId = `S15D-${digest({kind: "SEAL_S15_DEFICIENCY_SOURCE_QUERIES", parent, current, requirementIds: sourceRequirements.map(row => row.requirementId).sort()}).slice(0, 20)}`;
  const sourceSeal = {
    id: sourceSealId, stage: "S15", type: "SEAL_S15_DEFICIENCY_SOURCE_QUERIES", dependencies: [reconcileId],
    inputs: {parent, current, requirementIds: sourceRequirements.map(row => row.requirementId).sort(), networkAllowed: false},
    completionContract: {validation: "s15-deficiency-source-query-seal-v1", exactRequirements: true, transmissionOpened: false, providerCalls: 0, networkForbidden: true},
  };
  const sourceProveId = `S15D-${digest({kind: "PROVE_S15_DEFICIENCY_SOURCE_QUERIES", parent, current, sourceSealId}).slice(0, 20)}`;
  const sourceProve = {
    id: sourceProveId, stage: "S15", type: "PROVE_S15_DEFICIENCY_SOURCE_QUERIES", dependencies: [sourceSealId],
    inputs: {parent, current, sourceSealId, networkAllowed: false},
    completionContract: {validation: "s15-deficiency-source-query-proof-v1", exactRequirements: true, transmissionOpened: false, providerCalls: 0, networkForbidden: true},
  };
  const sourceActivateId = `S15D-${digest({kind: "ACTIVATE_S15_DEFICIENCY_SOURCE_QUERIES", parent, current, sourceProveId}).slice(0, 20)}`;
  const sourceActivate = {
    id: sourceActivateId, stage: "S15", type: "ACTIVATE_S15_DEFICIENCY_SOURCE_QUERIES", dependencies: [sourceProveId],
    inputs: {parent, current, sourceProveId, networkAllowed: false},
    completionContract: {validation: "s15-deficiency-source-query-activation-v1", freshRecoveryIdentity: true, transmissionOpened: false, providerCalls: 0, networkForbidden: true},
  };
  const materializations = pairs.map(pair => ({
    id: `S15D-${digest({kind: "MATERIALIZE_CANDIDATE", parent, current, pair}).slice(0, 20)}`,
    stage: "S15",
    type: "MATERIALIZE_CANDIDATE",
    dependencies: [sourceActivateId],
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
  const sourceQueries = sourceRequirements.flatMap(requirement => (Array.isArray(requirement.sourceQueries) ? requirement.sourceQueries : []));
  const sourceOrders = sourceQueries.map(query => ({
    id: `S15D-${digest({kind: "ACQUIRE_SOURCE_CANDIDATES", parent, current, query}).slice(0, 20)}`,
    stage: "S15",
    type: "ACQUIRE_SOURCE_CANDIDATES",
    dependencies: [sourceActivateId],
    inputs: {parent, current, sourceQuery: query, networkAllowed: false},
    allowedCapabilities: ["targeted-source-replenishment"],
    completionContract: {validation: "s15-deficiency-source-query-v1", exactSourceQueryRequired: true, networkForbiddenUntilActivated: true},
    attemptPolicy: {maxAttempts: 1},
  }));
  const prove = {
    id: `S15D-${digest({kind: "PROVE_S15_ZERO_TRANSMISSION_PLAN", parent, current, sealId}).slice(0, 20)}`,
    stage: "S15",
    type: "PROVE_S15_ZERO_TRANSMISSION_PLAN",
    dependencies: [sealId],
    inputs: {parent, current, sealId, networkAllowed: false},
    completionContract: {validation: "s15-zero-transmission-plan-v2", transmissionOpened: false, providerCalls: 0, exactFrontierRequired: true, networkForbidden: true},
  };
  return {reconcile, sourceSeal, sourceProve, sourceActivate, sourceQueries: sourceOrders, materializations, seal, prove};
}

/** Validate a persisted preparation without reconstructing it from broad state. */
export function validateS15DeficiencySuccessorPreparation({root = null, preparation, parent = preparation?.parent, current = preparation?.current, proof = preparation?.solverProof} = {}) {
  if (!preparation || preparation.schemaVersion !== S15_DEFICIENCY_SUCCESSOR_SCHEMA_VERSION || preparation.kind !== S15_DEFICIENCY_SUCCESSOR_KIND || preparation.contract !== S15_DEFICIENCY_SUCCESSOR_CONTRACT || !["prepared", "source-sealed", "source-activated", "activated"].includes(preparation.status))
    throw new Error("S15 deficiency successor preparation schema or contract is invalid");
  const normalizedParent = normalizeParent(parent, root);
  const allowMissingSelections = preparation.sourceOnly === true && preparation.execution?.kind === "s15-source-only-successor-dag-v1";
  const normalizedCurrent = normalizeCurrent(current, normalizedParent, root, {allowMissingSelections});
  const normalizedProof = normalizeProof(proof, normalizedCurrent, root);
  if (JSON.stringify(preparation.parent) !== JSON.stringify(normalizedParent) || JSON.stringify(preparation.current) !== JSON.stringify(normalizedCurrent) || JSON.stringify(preparation.solverProof) !== JSON.stringify(normalizedProof))
    throw new Error("S15 deficiency successor persisted identity or proof changed");
  if (preparation.adaptiveWidening !== false || preparation.requiredNovelEdges !== 1 || preparation.transmission?.opened !== false || Number(preparation.transmission?.providerCalls) !== 0)
    throw new Error("S15 deficiency successor preparation is not closed for transmission");
  if (!Array.isArray(preparation.preparationPairs) || preparation.preparationPairs.length !== 7 || digest(preparation.preparationPairs.map(pair => pairKey(pair.allocationId, pair.candidateId)).sort()) !== preparation.pairDigest)
    throw new Error("S15 deficiency successor preparation pair seal is invalid");
  if (JSON.stringify(preparation.preparationPairs.map(pair => pair.allocationId)) !== JSON.stringify(S15_DEFICIENCY_PREPARATION_NAMES))
    throw new Error("S15 deficiency successor preparation allocation set is not exact");
  if (preparation.sourceOnly === true && preparation.preparationPairs.some(pair => text(pair.candidateId)))
    throw new Error("S15 deficiency source-only preparation contains a preselected candidate");
  if (!Array.isArray(preparation.requirements) || preparation.requirements.length !== 7 || !Array.isArray(preparation.sourceQueries) || preparation.sourceQueries.length !== 7 || preparation.sourceOrderDigest !== digest(preparation.sourceQueries))
    throw new Error("S15 deficiency successor source requirement/query seal is invalid");
  if (JSON.stringify([...(preparation.allowedAllocationIds || [])].sort()) !== JSON.stringify([...S15_DEFICIENCY_SUCCESSOR_ALLOWED_ALLOCATION_IDS].sort()))
    throw new Error("S15 deficiency successor allocation allow-set is not exact");
  const conflict = preparation.requirements.find(row => row.requirementId === "conflict:any-of");
  if (!conflict || conflict.satisfactionMode !== "one-new-admissible-independent-edge-for-any" || JSON.stringify([...conflict.allocationIds].sort()) !== JSON.stringify([...CONFLICT_CORE.alternatives].sort()))
    throw new Error("S15 deficiency successor conflict any-of requirement is invalid");
  for (const row of preparation.sourceQueries) {
    const descriptor = sourceQueryDescriptor({providerId: row.provider, queryKind: row.queryKind, query: row.query, operation: row.operation, endpoint: row.endpoint});
    if (row.query !== descriptor.normalizedQuery || row.queryKind !== descriptor.queryKind || row.operation !== descriptor.operation || row.endpoint !== descriptor.endpoint || !Number.isInteger(Number(row.maxResults)) || Number(row.maxResults) < 1 || Number(row.maxResults) > 80 || !text(row.mediaType) || !row.requirementId || !row.queryHash)
      throw new Error("S15 deficiency successor source query budget/media type is invalid");
  }
  return {ok: true, parent: normalizedParent, current: normalizedCurrent, proof: normalizedProof};
}

/**
 * Last-millisecond source-producer guard.  A provider request in explicit
 * deficiency mode must name one sealed query, its exact query hash, and the
 * current preparation manifest hash.  This is intentionally independent from
 * the scheduler's queue construction so stale/foreign manifests cannot widen
 * the request after a restart.
 */
export function validateS15DeficiencySourceRequest({root = null, preparation, preparationSha256 = null, manifestSha256 = null, expectedManifestSha256 = null, manifestPath = null, request = {}} = {}) {
  if (!preparation || !["source-activated", "activated"].includes(preparation.status)) throw new Error("S15 deficiency source request requires an activated source-query successor");
  validateS15DeficiencySuccessorPreparation({root, preparation});
  const sourceProofBound = preparation.sourceActivation?.proof?.kind === "s15-deficiency-source-query-proof-v1" || (preparation.status === "activated" && preparation.zeroTransmissionProof?.kind === "s15-zero-transmission-plan-v2");
  if (!sourceProofBound || preparation.transmission?.opened !== false || Number(preparation.transmission?.providerCalls) !== 0)
    throw new Error("S15 deficiency source request is not bound to a persisted zero-transmission source proof");
  // preparationSha256 is the canonical object digest for callers without a file;
  // manifestSha256 is the actual bytes hash and is checked by the producer.
  if (preparationSha256 && lower(preparationSha256) !== digest(preparation)) throw new Error("S15 deficiency source request preparation hash changed");
  if (manifestSha256 && !exactHash(manifestSha256)) throw new Error("S15 deficiency source request manifest hash is malformed");
  if (expectedManifestSha256 && !exactHash(expectedManifestSha256)) throw new Error("S15 deficiency source request expected manifest hash is malformed");
  if (preparation.manifestSha256 && expectedManifestSha256 && lower(preparation.manifestSha256) !== lower(expectedManifestSha256)) throw new Error("S15 deficiency source request expected manifest hash differs from activated identity");
  const persistedManifestPath = manifestPath || preparation.manifestPath || null;
  if (persistedManifestPath && root) {
    const file = canonicalFile(root, persistedManifestPath, expectedManifestSha256 || manifestSha256 || preparation.manifestSha256, "source manifest");
    if (manifestSha256 && file.sha256 !== lower(manifestSha256)) throw new Error("S15 deficiency source request manifest bytes drifted");
  }
  const allocationId = text(request.allocationId), candidateId = text(request.candidateId), provider = lower(request.provider), query = text(request.query);
  const descriptor = sourceQueryDescriptor({providerId: provider, queryKind: request.queryKind, query, operation: request.operation, endpoint: request.endpoint});
  const row = preparation.sourceQueries.find(value => (Array.isArray(value.allowedAllocationIds) ? value.allowedAllocationIds : [value.allocationId]).includes(allocationId) && (!text(value.candidateId) || text(value.candidateId) === candidateId) && lower(value.provider) === provider && text(value.query) === descriptor.normalizedQuery);
  if (!row) throw new Error("S15 deficiency source request is outside the sealed source query frontier");
  if (!request.queryHash || lower(request.queryHash) !== lower(row.queryHash))
    throw new Error("S15 deficiency source request query hash is foreign");
  if (text(request.sourceWorkId) !== text(row.sourceWorkId) || text(request.requirementId) !== text(row.requirementId) || text(request.strategyFingerprint) !== text(row.strategyFingerprint) || Number(request.cycle) !== Number(row.cycle) || text(request.strategy) !== text(row.strategy) || Number(request.maxResults) !== Number(row.maxResults) || text(request.mediaType) !== text(row.mediaType) || text(request.queryKind) !== text(row.queryKind) || text(request.operation) !== text(row.operation) || text(request.endpoint) !== text(row.endpoint) || text(request.recoveryId || preparation.recoveryId) !== text(preparation.recoveryId) || text(request.recoveryToken || preparation.recoveryToken) !== text(preparation.recoveryToken))
    throw new Error("S15 deficiency source request strategy/cycle/budget drifted");
  if (request.networkAllowed === false) return {ok: true, networkAllowed: false, allocationId, candidateId, provider, query};
  return {ok: true, networkAllowed: true, allocationId, candidateId, provider, query};
}

/** Seal and activate only the source-query half of the successor.  This is a
 * separate durable boundary from the later post-source artifact/review seal;
 * source adapters cannot infer authority from a fixture or an in-memory plan.
 */
export function sealS15DeficiencySourceQueries({root = null, preparation, manifestPath = null, expectedManifestSha256 = null} = {}) {
  validateS15DeficiencySuccessorPreparation({root, preparation});
  if (preparation.status !== "prepared") throw new Error("S15 deficiency source query seal requires prepared status");
  if (!Array.isArray(preparation.sourceQueries) || preparation.sourceQueries.length !== 7) throw new Error("S15 deficiency source query seal requires exactly seven queries");
  if (manifestPath && root) canonicalFile(root, manifestPath, expectedManifestSha256, "source manifest");
  const body = {
    kind: "s15-deficiency-source-query-seal-v1", episode: preparation.episode, stage: preparation.stage,
    purpose: S15_DEFICIENCY_SUCCESSOR_PURPOSE, parent: preparation.parent, current: preparation.current,
    sourceOrderDigest: preparation.sourceOrderDigest, sourceQueries: preparation.sourceQueries,
    transmissionOpened: false, providerCalls: 0, adaptiveWidening: false,
  };
  const manifestPathValue = manifestPath ? canonicalRelative(manifestPath) : null;
  const expectedManifestShaValue = expectedManifestSha256 ? lower(expectedManifestSha256) : null;
  return {...body, manifestPath: manifestPathValue, expectedManifestSha256: expectedManifestShaValue, summaryObjectSha256: digest({...body, manifestPath: manifestPathValue, expectedManifestSha256: expectedManifestShaValue})};
}

export function proveS15DeficiencySourceQueries({preparation, sourceSeal} = {}) {
  validateS15DeficiencySuccessorPreparation({preparation});
  if (!sourceSeal || sourceSeal.kind !== "s15-deficiency-source-query-seal-v1" || sourceSeal.sourceOrderDigest !== preparation.sourceOrderDigest || sourceSeal.transmissionOpened !== false || Number(sourceSeal.providerCalls) !== 0 || sourceSeal.adaptiveWidening !== false)
    throw new Error("S15 deficiency source query zero-transmission proof is invalid");
  if (digest({kind: sourceSeal.kind, episode: sourceSeal.episode, stage: sourceSeal.stage, purpose: sourceSeal.purpose, parent: sourceSeal.parent, current: sourceSeal.current, sourceOrderDigest: sourceSeal.sourceOrderDigest, sourceQueries: sourceSeal.sourceQueries, transmissionOpened: sourceSeal.transmissionOpened, providerCalls: sourceSeal.providerCalls, adaptiveWidening: sourceSeal.adaptiveWidening, manifestPath: sourceSeal.manifestPath || null, expectedManifestSha256: sourceSeal.expectedManifestSha256 || null}) !== sourceSeal.summaryObjectSha256)
    throw new Error("S15 deficiency source query seal hash is stale");
  const rows = sourceSeal.sourceQueries || [];
  if (rows.length !== 7 || rows.some(row => !row.sourceWorkId || !row.queryHash || !Number.isInteger(Number(row.maxResults)) || Number(row.maxResults) < 1 || !row.mediaType))
    throw new Error("S15 deficiency source query seal rows are malformed");
  return {kind: "s15-deficiency-source-query-proof-v1", sourceOrderDigest: preparation.sourceOrderDigest, transmissionOpened: false, providerCalls: 0, queryCount: rows.length, adaptiveWideningDisabled: true};
}

export function activateS15DeficiencySourceQueries({preparation, sourceSeal, sourceProof, manifestPath = null, manifestSha256 = null, recoveryId = null, frontierDigest = null, tokenFactory = () => `s15-source-${crypto.randomBytes(20).toString("hex")}`} = {}) {
  const proof = proveS15DeficiencySourceQueries({preparation, sourceSeal});
  if (!sourceProof || sourceProof.kind !== proof.kind || sourceProof.sourceOrderDigest !== proof.sourceOrderDigest || sourceProof.transmissionOpened !== false || Number(sourceProof.providerCalls) !== 0)
    throw new Error("S15 deficiency source-query activation requires the independent source proof");
  const token = text(tokenFactory());
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(token) || token === preparation.parent.recoveryToken) throw new Error("S15 deficiency source-query activation requires a fresh recovery token");
  const activatedRecoveryId = recoveryId || `S15R-${preparation.episode}-${digest({kind: "source-query-activation", parent: preparation.parent, sourceOrderDigest: preparation.sourceOrderDigest}).slice(0, 32)}`;
  const activatedFrontierDigest = frontierDigest || preparation.sourceOrderDigest;
  return {...preparation, status: "source-activated", manifestPath: manifestPath ? canonicalRelative(manifestPath) : preparation.manifestPath || null, manifestSha256: manifestSha256 ? lower(manifestSha256) : preparation.manifestSha256 || null, sourceActivation: {recoveryId: activatedRecoveryId, recoveryToken: token, frontierDigest: activatedFrontierDigest, sourceSeal, proof, transmissionOpened: false, providerCalls: 0, manifestPath: manifestPath ? canonicalRelative(manifestPath) : null, manifestSha256: manifestSha256 ? lower(manifestSha256) : null}};
}

/**
 * Build the sealed preparation request.  It accepts only the current batch and
 * a caller-supplied proof of the exact solver deficiency.  The broad gap file,
 * historical allocations, and adaptive review state are intentionally ignored.
 */
export function prepareS15DeficiencySuccessor({
  root = null,
  parent,
  current,
  proof,
  candidates = {},
  activeExclusions = [],
  priorVerdictIds = [],
  sourceOnly = false,
  now = () => new Date().toISOString(),
} = {}) {
  const normalizedParent = normalizeParent(parent, root);
  const normalizedCurrent = normalizeCurrent(current, normalizedParent, root, {allowMissingSelections: sourceOnly === true});
  const normalizedProof = normalizeProof(proof, normalizedCurrent, root);
  assertParentBinding(normalizedParent, normalizedCurrent, normalizedProof);
  if (!candidates || typeof candidates !== "object" || candidates.episode !== normalizedCurrent.episode || lower(candidates.batchHash) !== normalizedCurrent.batchHash)
    throw new Error("S15 deficiency successor candidates are foreign to the current batch");
  const prior = new Set((Array.isArray(priorVerdictIds) ? priorVerdictIds : []).map(text).filter(Boolean));
  const exclusions = Array.isArray(activeExclusions) ? activeExclusions : [];
  const conflictIds = new Set(["pexels:20410045"]);
  const pairs = S15_DEFICIENCY_PREPARATION_NAMES.map(allocationId => {
    const chosen = sourceOnly ? null : chooseCandidate({allocationId, candidates: candidates.items?.[allocationId]?.candidates, priorVerdictIds: prior, exclusions, conflictIds});
    return {
      allocationId,
      candidateId: chosen ? candidateIdentity(chosen) : null,
      mediaType: text(chosen?.mediaType || candidates.items?.[allocationId]?.mediaType).toLowerCase() || "image",
      reviewContract: "media-review-v4",
      contentHash: chosen ? (candidateArtifactHash(chosen) || null) : null,
      novel: true,
    };
  });
  const sourceRequirements = pairs.map(pair => sourceRequirement(candidates.items?.[pair.allocationId], pair.allocationId, null));
  const requirements = [
    ...S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES.map(allocationId => {
      const source = sourceRequirements.find(row => row.allocationId === allocationId);
      return {requirementId: `singleton:${allocationId}`, kind: "singleton", allocationId, allocationIds: [allocationId], satisfactionMode: "one-new-admissible-independent-edge", requiredNewIndependentHashes: 1, reasonCode: source?.zeroEdgeReason || "solver-proof-zero-eligible-edge", ...source, maxAcceptedCandidates: 20};
    }),
    {
      requirementId: "conflict:any-of", kind: "conflict-any-of",
      allocationIds: [...CONFLICT_CORE.alternatives], allowedAllocationIds: [...CONFLICT_CORE.alternatives],
      preferredAllocationId: CONFLICT_CORE.right.allocationId, satisfactionMode: "one-new-admissible-independent-edge-for-any",
      requiredNewIndependentHashes: 1, reasonCode: "ownership-conflict-shared-content-hash", prohibitedContentHashes: [S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH],
      ownershipRestrictions: {minimumReuseGap: S15_DEFICIENCY_SUCCESSOR_MIN_REUSE_GAP, prohibitedContentHashes: [S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH], independentContentHashRequired: true},
      semanticRequirement: sourceRequirements.find(row => row.allocationId === CONFLICT_CORE.right.allocationId)?.semanticRequirement || "ownership structure evidence",
      mustShow: sourceRequirements.find(row => row.allocationId === CONFLICT_CORE.right.allocationId)?.mustShow || [],
      mustAvoid: sourceRequirements.find(row => row.allocationId === CONFLICT_CORE.right.allocationId)?.mustAvoid || [],
      actionRequirement: sourceRequirements.find(row => row.allocationId === CONFLICT_CORE.right.allocationId)?.actionRequirement || null,
      zeroEdgeReason: "solver-proof-ownership-conflict",
      maxResults: 20, maxAcceptedCandidates: 20,
    },
  ];
  const sourceQueries = sourceRequirements.map((requirement, index) => {
    const requirementId = requirement.allocationId === CONFLICT_CORE.right.allocationId ? "conflict:any-of" : `singleton:${requirement.allocationId}`;
    const requirementRecord = requirements.find(row => row.requirementId === requirementId);
    const descriptor = sourceQueryDescriptor({providerId: requirement.providers[0], queryKind: requirement.queryKind, query: requirement.query, operation: requirement.operation, endpoint: requirement.endpoint});
    const base = {
      requirementId,
      sourceWorkId: `S15D-SOURCE-${digest({requirementId, allocationId: requirement.allocationId}).slice(0, 20)}`,
      allocationId: requirement.allocationId,
      allocationIds: requirementId === "conflict:any-of" ? [...CONFLICT_CORE.alternatives] : [requirement.allocationId],
      allowedAllocationIds: requirementId === "conflict:any-of" ? [...CONFLICT_CORE.alternatives] : [requirement.allocationId],
      candidateId: null,
      provider: descriptor.providerId, query: descriptor.normalizedQuery, queryKind: descriptor.queryKind, operation: descriptor.operation, endpoint: descriptor.endpoint, strategy: requirement.strategy,
      queryRole: "solver-source-deficiency-successor", queryPass: requirement.cycle,
      cycle: requirement.cycle, mediaType: requirement.mediaType, priorCandidateIds: requirement.priorCandidateIds,
      unusableCandidateHashes: requirement.unusableCandidateHashes, mustShow: requirement.mustShow, mustAvoid: requirement.mustAvoid,
      semanticRequirement: requirement.semanticRequirement, actionRequirement: requirement.actionRequirement,
      prohibitedContentHashes: requirement.prohibitedContentHashes, maxResults: Number(requirementRecord?.maxResults || requirement.maxResults || 20), networkAllowed: false,
      zeroEdgeReason: requirement.zeroEdgeReason || requirementRecord?.reasonCode || null,
    };
    const strategyFingerprint = digest({strategy: base.strategy, provider: base.provider, mediaType: base.mediaType, cycle: base.cycle});
    return {...base, strategyFingerprint, queryHash: digest({...base, strategyFingerprint}), queryIndex: index};
  });
  for (const requirement of sourceRequirements) requirement.sourceQueries = sourceQueries.filter(row => row.requirementId === (requirement.allocationId === CONFLICT_CORE.right.allocationId ? "conflict:any-of" : `singleton:${requirement.allocationId}`));
  const dag = preparationOrders({parent: normalizedParent, current: normalizedCurrent, proof: normalizedProof, pairs, sourceRequirements});
  if (sourceOnly) {
    // Source-only manifests stop after the sealed query/activation boundary.  They must not
    // expose placeholder materialization/seal/prove nodes that a generic worker could mistake
    // for executable review work before fresh source candidates exist.
    dag.materializations = [];
    dag.seal = null;
    dag.prove = null;
  }
  const pairDigest = digest(pairs.map(pair => pairKey(pair.allocationId, pair.candidateId)).sort());
  return {
    schemaVersion: S15_DEFICIENCY_SUCCESSOR_SCHEMA_VERSION,
    kind: S15_DEFICIENCY_SUCCESSOR_KIND,
    contract: S15_DEFICIENCY_SUCCESSOR_CONTRACT,
    status: "prepared",
    purpose: S15_DEFICIENCY_SUCCESSOR_PURPOSE,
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
    allowedAllocationIds: [...S15_DEFICIENCY_SUCCESSOR_ALLOWED_ALLOCATION_IDS],
    sourceDeficiency: {selectionPath: normalizedCurrent.selectionsPath, selectionSha256: normalizedCurrent.selectionsSha256, residualFingerprint: normalizedCurrent.residualFingerprint, solverGraphFingerprint: normalizedCurrent.solverGraphSha256, zeroEligibleAllocationIds: [...S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES], outOfScopeAllocationIds: [...normalizedCurrent.outOfScopeNames], conflictCore: CONFLICT_CORE, conflictCoreDigest: CONFLICT_CORE.digest, sourceDeficiencyFingerprint: digest({purpose: S15_DEFICIENCY_SUCCESSOR_PURPOSE, parent: normalizedParent, current: normalizedCurrent, requirements})},
    budget: {maxQueries: 7, maxResultsPerQuery: 20, maxCandidates: 7, maxProviderCycles: 2, maxCycles: 2, maxConsecutiveNoEdgeCycles: 2, maxQueriesPerRequirementPerCycle: 1, maxAcceptedCandidatesPerRequirement: 20, maxTotalNewCandidates: 7},
    cycles: [{cycle: 1, strategy: "free-first-bounded", maxQueries: 7}, {cycle: 2, strategy: "free-first-bounded-diversified", maxQueries: 7}],
    dag,
    transmission: {opened: false, providerCalls: 0, authorized: false},
    sourceOnly: Boolean(sourceOnly),
    createdAt: now(),
  };
}

/**
 * Durable entrypoint used by the supervisor/work-order path.  All identity and
 * solver inputs are loaded from canonical files and rehashed before pair
 * selection.  Callers may provide a typed proof JSON path, but may not rebuild
 * a successor from broad gap/history state or mutate runtime files in place.
 */
export function prepareS15DeficiencySuccessorFromCanonicalFiles({root = process.cwd(), parentManifestPath, parentDispatchSummaryPath, candidatesPath = "assets/history/_review/candidates.json", selectionsPath = "assets/history/_review/selections.json", solverProofPath, solverGraphPath = null, parentRecoveryId, parentRecoveryToken, parentFrontierDigest, residualFingerprint, authorityCommit = null, authorityPinnedAt = null, activeExclusions = [], priorVerdictIds = [], now} = {}) {
  if (!parentManifestPath || !parentDispatchSummaryPath || !solverProofPath) throw new Error("S15 deficiency successor canonical entrypoint requires parent manifest, dispatch summary and solver proof paths");
  const parentFile = canonicalFile(root, parentManifestPath, null, "parent manifest");
  const parentSummary = canonicalFile(root, parentDispatchSummaryPath, null, "parent dispatch summary");
  const candidateFile = canonicalFile(root, candidatesPath, null, "current candidates");
  const selectionFile = canonicalFile(root, selectionsPath, null, "current selections");
  const proofFile = canonicalFile(root, solverProofPath, null, "solver proof");
  const graphFile = solverGraphPath ? canonicalFile(root, solverGraphPath, null, "solver graph") : null;
  const parentDoc = parentFile.value;
  const parent = {
    manifestPath: parentFile.path, manifestSha256: parentFile.sha256,
    recoveryId: text(parentRecoveryId || parentDoc.recoveryId), recoveryToken: text(parentRecoveryToken || parentDoc.recoveryToken),
    frontierDigest: lower(parentFrontierDigest || parentDoc.frontierDigest), dispatchSummaryPath: parentSummary.path, dispatchSummarySha256: parentSummary.sha256,
  };
  const proof = proofFile.value?.solverProof || proofFile.value?.exactSolverResidual || proofFile.value;
  const current = {
    episode: candidateFile.value.episode, stage: "S15", batchHash: candidateFile.value.batchHash,
    candidatesSha256: candidateFile.sha256, selectionsSha256: selectionFile.sha256,
    residualFingerprint: residualFingerprint || proof.residualFingerprint,
    solverGraphSha256: graphFile?.sha256 || proof.solverGraphSha256,
    candidatesPath: candidateFile.path, selectionsPath: selectionFile.path, solverGraphPath: graphFile?.path || null,
    outOfScopeNames: proof.outOfScopeNames,
  };
  if (!current.residualFingerprint || !current.solverGraphSha256) throw new Error("S15 deficiency successor canonical solver proof lacks residual/graph identity");
  const preparation = prepareS15DeficiencySuccessor({root, parent, current, proof: {...proof, batchHash: current.batchHash, candidatesSha256: current.candidatesSha256, selectionsSha256: current.selectionsSha256, residualFingerprint: current.residualFingerprint, solverGraphSha256: current.solverGraphSha256}, candidates: candidateFile.value, activeExclusions, priorVerdictIds, now});
  return {...preparation, authorityCommit: authorityCommit ? text(authorityCommit) : null, authorityPinnedAt: authorityPinnedAt ? text(authorityPinnedAt) : null, canonicalInputs: {parentManifestPath: parentFile.path, parentDispatchSummaryPath: parentSummary.path, candidatesPath: candidateFile.path, selectionsPath: selectionFile.path, solverProofPath: proofFile.path, solverGraphPath: graphFile?.path || null}};
}

function artifactPathForCandidate(root, candidate) {
  return candidate?.mediaType === "video"
    ? candidate.localStrip || candidate.localReviewMedia || candidate.localPreview
    : candidate?.localPreview || candidate?.localStrip || candidate?.localReviewMedia;
}

/** Seal only materialized local artifacts for the seven prepared pairs. */
export function sealS15DeficiencyDispatchSummary({root = process.cwd(), preparation, candidates = {}, admissibleEvidence = [], activeExclusions = [], summaryPath = null} = {}) {
  validateS15DeficiencySuccessorPreparation({preparation});
  if (!["prepared", "source-activated"].includes(preparation.status)) throw new Error("S15 deficiency successor dispatch seal requires prepared or source-activated status");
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
    const unit = {allocationIds: [pair.allocationId], candidateId: pair.candidateId, reviewContract: pair.reviewContract, artifactHash, artifactPath: String(artifactRel).replaceAll("\\", "/"), capability: pair.mediaType === "video" ? "temporal-video-review" : "image-semantic", modality: pair.mediaType};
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
    counts: {units: units.length + alreadyEvidenced.length, unitsActuallyRequiringNewExternalInference: units.length, alreadyEvidencedUnits: alreadyEvidenced.length},
  };
  const summaryPathValue = summaryPath ? canonicalRelative(summaryPath) : null;
  const summaryObjectSha256 = digest({...summary, summaryPath: summaryPathValue});
  let result = {...summary, summaryPath: summaryPathValue, summaryObjectSha256, summarySha256: summaryObjectSha256};
  if (summaryPath) {
    const file = inside(root, summaryPath);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
    result = {...result, summarySha256: fileSha(file), summaryBytesSha256: fileSha(file)};
  }
  return result;
}

export function proveS15DeficiencyZeroTransmissionPlan({root = null, preparation, summary, summaryPath = null, expectedSummarySha256 = null} = {}) {
  if (!preparation || preparation.kind !== S15_DEFICIENCY_SUCCESSOR_KIND) throw new Error("S15 deficiency successor proof preparation is foreign");
  if (!summary || summary.kind !== "s15-exact-dispatch-summary-seal-v2" || summary.transmissionOpened !== false || Number(summary.providerCalls) !== 0)
    throw new Error("S15 deficiency successor zero-transmission summary is invalid");
  if (summary.episode !== preparation.episode || summary.stage !== preparation.stage || lower(summary.batchHash) !== lower(preparation.current.batchHash) || summary.preparationPairDigest !== preparation.pairDigest)
    throw new Error("S15 deficiency successor zero-transmission summary identity is foreign");
  const summaryBody = {...summary};
  delete summaryBody.summarySha256; delete summaryBody.summaryBytesSha256; delete summaryBody.summaryObjectSha256;
  if (summary.summaryObjectSha256 && digest(summaryBody) !== summary.summaryObjectSha256)
    throw new Error("S15 deficiency successor zero-transmission summary object hash is stale");
  if (summaryPath && root) {
    const file = canonicalFile(root, summaryPath, expectedSummarySha256 || summary.summaryBytesSha256 || summary.summarySha256, "dispatch summary");
    if (expectedSummarySha256 && file.sha256 !== lower(expectedSummarySha256)) throw new Error("S15 deficiency successor dispatch summary bytes hash is stale");
  }
  const preparedKeys = preparation.preparationPairs.map(pair => pairKey(pair.allocationId, pair.candidateId)).sort();
  const summaryKeys = [...(summary.units || []), ...(summary.alreadyEvidenced || [])].map(unit => pairKey(unit.allocationIds?.[0], unit.candidateId)).sort();
  if (digest(preparedKeys) !== digest(summaryKeys)) throw new Error("S15 deficiency successor summary widened or dropped a preparation pair");
  if ((summary.units || []).some(unit => !S15_DEFICIENCY_SUCCESSOR_ALLOWED_ALLOCATION_IDS.includes(String(unit.allocationIds?.[0] || "")))) throw new Error("S15 deficiency successor summary contains an allocation outside its allow-set");
  const tupleDigest = digest([...summary.units, ...summary.alreadyEvidenced].map(unit => tupleKey(unit.allocationIds?.[0], unit.candidateId, unit.reviewContract, unit.artifactHash)).sort());
  return {
    kind: "s15-zero-transmission-plan-v2",
    transmissionOpened: false,
    providerCalls: 0,
    missingUnits: summary.units.length,
    alreadyEvidencedUnits: summary.alreadyEvidenced.length,
    pairDigest: preparation.pairDigest,
    tupleDigest,
    allPairsBound: true,
    adaptiveWideningDisabled: true,
  };
}

/** Activate only after local sealing and the independent zero-transmission proof. */
export function activateS15DeficiencySuccessor({preparation, summary, zeroTransmissionProof, manifestPath = null, manifestSha256 = null, tokenFactory = () => `s15-recovery-${crypto.randomBytes(24).toString("hex")}`, now = () => new Date().toISOString()} = {}) {
  const proof = proveS15DeficiencyZeroTransmissionPlan({preparation, summary});
  if (!zeroTransmissionProof || zeroTransmissionProof.kind !== proof.kind || zeroTransmissionProof.pairDigest !== proof.pairDigest || zeroTransmissionProof.tupleDigest !== proof.tupleDigest || zeroTransmissionProof.transmissionOpened !== false)
    throw new Error("S15 deficiency successor activation requires the independent zero-transmission proof");
  const recoveryToken = text(tokenFactory());
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(recoveryToken) || recoveryToken === preparation.parent.recoveryToken || recoveryToken === preparation.sourceActivation?.recoveryToken) throw new Error("S15 deficiency successor activation requires a fresh recovery token");
  const tupleKeys = [...summary.units, ...summary.alreadyEvidenced].map(unit => tupleKey(unit.allocationIds?.[0], unit.candidateId, unit.reviewContract, unit.artifactHash)).sort();
  const frontierDigest = digest({parent: preparation.parent, current: preparation.current, preparationPairDigest: preparation.pairDigest, summarySha256: summary.summarySha256, tupleKeys});
  const recoveryId = `S15R-${preparation.episode}-${frontierDigest.slice(0, 32)}`;
  return {
    ...preparation,
    status: "activated",
    recoveryId,
    recoveryToken,
    frontierDigest,
    dispatchSummary: {...summary, recoveryId, frontierDigest},
    zeroTransmissionProof: proof,
    purpose: S15_DEFICIENCY_SUCCESSOR_PURPOSE,
    manifestPath: manifestPath ? canonicalRelative(manifestPath) : null,
    manifestSha256: manifestSha256 ? lower(manifestSha256) : null,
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
