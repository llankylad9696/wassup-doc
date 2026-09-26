import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {renameWithRetry} from "./files.mjs";

export const TARGETED_SOURCE_REPLENISHMENT_RECOVERY_SCHEMA_VERSION = 1;
export const TARGETED_SOURCE_REPLENISHMENT_RECOVERY_FILE = "assets/history/_review/targeted_source_replenishment_recovery.json";
export const TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE = "assets/history/_review/targeted_source_replenishment_continuation_recovery.json";

const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const nowIso = () => new Date().toISOString();

function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameWithRetry(temporary, file, {removeSourceOnFailure: true});
}

function cleanRows(rows) {
  return (Array.isArray(rows) ? rows : []).map(row => ({
    gapId: String(row?.name || ""),
    provider: String(row?.provider || ""),
    query: String(row?.query || ""),
    queryPass: Number(row?.queryPass || 0),
    queryRole: String(row?.queryRole || ""),
    queryHash: String(row?.queryHash || ""),
    priorCandidateIds: Array.isArray(row?.priorCandidateIds) ? [...row.priorCandidateIds] : [],
  }));
}

function identityOf(record) {
  return {
    recoveryId: record?.recoveryId || null,
    episode: record?.episode || null,
    batchHash: record?.originatingS15BatchHash || null,
    fingerprint: record?.originatingS15Fingerprint || null,
  };
}

function pairKey(pair) {
  return `${String(pair?.name || "")}\u0000${String(pair?.candidateId || "")}`;
}

function normalizePairs(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const pairs = [];
  const seen = new Set();
  for (const row of rows) {
    const name = String(row?.name ?? row?.gapId ?? "");
    const candidateId = String(row?.candidateId || "");
    if (!name || !candidateId) return null;
    const key = `${name}\u0000${candidateId}`;
    if (seen.has(key)) return null;
    seen.add(key);
    pairs.push({name, candidateId, reason: "targeted-source-replenishment"});
  }
  return pairs.sort((left, right) => pairKey(left).localeCompare(pairKey(right)));
}

function samePairs(left, right) {
  const a = normalizePairs(left), b = normalizePairs(right);
  return !!a && !!b && JSON.stringify(a.map(pairKey)) === JSON.stringify(b.map(pairKey));
}

function readOptionalJson(root, relative) {
  try { return readJson(path.join(root, relative)); } catch { return null; }
}

function readUniqueEpisodeJob(root, episode) {
  try {
    const jobsRoot = path.join(root, "production", "jobs");
    const matches = fs.readdirSync(jobsRoot, {withFileTypes: true})
      .filter(entry => entry.isDirectory())
      .map(entry => readOptionalJson(root, path.join("production", "jobs", entry.name, "job.json")))
      .filter(job => job?.episode === episode);
    return matches.length === 1 ? matches[0] : null;
  } catch { return null; }
}

// Resolve the one durable targeted-source review operation represented by the current
// candidate projection. The marker and frontier are the live pair projection; a recovery
// receipt is eligible only when its completed persistence is exactly that projection. A
// changed candidate batch is accepted only as a rebound when the current frontier proves the
// same pair identity. No terminal-state hint or generic review fallback participates here.
export function resolveActiveTargetedSourceReviewOperation({root = process.cwd(), episode, currentBatchHash = null} = {}) {
  if (!root || !episode) return null;
  try {
    const candidates = readOptionalJson(root, "assets/history/_review/candidates.json");
    const marker = readOptionalJson(root, "assets/history/_review/typed_frontier_review.json");
    const frontier = readOptionalJson(root, "assets/history/_review/frontier_expansion.json");
    const job = marker?.reviewScope === "typed-frontier" ? readUniqueEpisodeJob(root, episode) : null;
    const batchHash = String(currentBatchHash || candidates?.batchHash || "");
    if (candidates?.episode !== episode || candidates.batchHash !== batchHash ||
        !/^[a-f0-9]{64}$/i.test(batchHash) ||
        marker?.schemaVersion !== 1 || marker.mode !== "frontier" || marker.episode !== episode ||
        marker.batchHash !== batchHash || marker.hydrateLedger !== false || !Array.isArray(marker.names) ||
        !["targeted-source-replenishment", "typed-frontier"].includes(marker.reviewScope)) return null;

    const typedRecovery = job?.state?.qualityGapRecovery?.typedRecovery;
    const typedReadyPairs = typedRecovery?.status === "frontier-materialized" &&
      ["claimed", "repair-required", "failed-nonretryable"].includes(job?.state?.status) && job?.state?.lastProgressStage === "S15" &&
      ["bounded S15 targeted source replenishment", "bounded S15 targeted source replenishment continuation", "bounded S15 targeted source review continuation"].includes(job?.state?.terminalRecovery?.reason) &&
      Array.isArray(typedRecovery.assignmentMaterialization?.readyPairs) &&
      Number(typedRecovery.assignmentMaterialization.preservedCurrentFrontierPairs || 0) === typedRecovery.assignmentMaterialization.readyPairs.length &&
      Number(typedRecovery.assignmentMaterialization.requested || 0) === typedRecovery.assignmentMaterialization.readyPairs.length
      ? typedRecovery.assignmentMaterialization.readyPairs
      : null;
    const receiptFiles = [
      TARGETED_SOURCE_REPLENISHMENT_RECOVERY_FILE,
      TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE,
    ];
    const markerNames = [...new Set(marker.names.map(String).filter(Boolean))].sort();
    let frontierPairs = marker.reviewScope === "typed-frontier"
      ? normalizePairs(typedReadyPairs)
      : frontier?.schemaVersion === 1 && frontier.episode === episode && frontier.batchHash === batchHash
        ? normalizePairs(frontier.pairs)
        : null;
    // The reviewer may consume the transient frontier request after persisting a typed
    // defer. If the marker, candidate batch, and completed recovery receipt still bind the
    // same newly-acquired IDs, reconstruct only that exact pair set; never infer a broader
    // frontier from the unresolved gap document.
    if (!frontierPairs && marker.reviewScope === "targeted-source-replenishment") {
      for (const recoveryFile of receiptFiles) {
        const recovery = readTargetedSourceReplenishmentRecovery(root, recoveryFile);
        const pairs = normalizePairs(recovery?.completedWork?.candidatePersistence);
        const freshNames = Array.isArray(recovery?.terminalResult?.freshNames)
          ? [...new Set(recovery.terminalResult.freshNames.map(String))].sort()
          : null;
        if (!recovery || recovery.episode !== episode || recovery.currentPhase !== "completed" ||
            recovery.terminalResult?.status !== "completed" || recovery.terminalResult?.resultingBatchHash !== batchHash ||
            !pairs || (freshNames && JSON.stringify(freshNames) !== JSON.stringify([...new Set(pairs.map(pair => pair.name))].sort())) ||
            JSON.stringify([...new Set(pairs.map(pair => pair.name))].sort()) !== JSON.stringify(markerNames)) continue;
        frontierPairs = pairs;
        break;
      }
    }
    if (!frontierPairs) return null;
    const frontierNames = [...new Set(frontierPairs.map(pair => pair.name))].sort();
    const markerPairs = marker.candidateIdsByName && typeof marker.candidateIdsByName === "object"
      ? Object.entries(marker.candidateIdsByName).flatMap(([name, ids]) =>
        Array.isArray(ids) ? ids.map(candidateId => ({name, candidateId})) : [{name, candidateId: ""}])
      : null;
    if (JSON.stringify(markerNames) !== JSON.stringify(frontierNames) ||
        marker.reviewScope === "targeted-source-replenishment" && (!markerPairs || !samePairs(markerPairs, frontierPairs))) return null;
    if (frontierPairs.some(pair => !candidates.items?.[pair.name]?.candidates?.some(candidate => candidate?.id === pair.candidateId))) return null;

    const matches = [];
    for (const recoveryFile of receiptFiles) {
      const recovery = readTargetedSourceReplenishmentRecovery(root, recoveryFile);
      const scope = targetedSourceReplenishmentScopeFromRecovery(recovery);
      if (!recovery || !scope || recovery.episode !== episode || recovery.currentPhase !== "completed" ||
          recovery.terminalResult?.status !== "completed") continue;
      const persisted = normalizePairs(recovery.completedWork?.candidatePersistence);
      const acquiredIds = Array.isArray(recovery.newlyAcquiredCandidateIds) ? recovery.newlyAcquiredCandidateIds.map(String) : [];
      if (!persisted || !samePairs(persisted, frontierPairs) || acquiredIds.length !== persisted.length ||
          new Set(acquiredIds).size !== acquiredIds.length || persisted.some(pair => !acquiredIds.includes(pair.candidateId))) continue;
      const freshNames = recovery.terminalResult.freshNames;
      if (freshNames !== undefined && JSON.stringify([...new Set(freshNames.map(String))].sort()) !== JSON.stringify(frontierNames)) continue;
      const resultingBatchHash = String(recovery.terminalResult.resultingBatchHash || "");
      if (!/^[a-f0-9]{64}$/i.test(resultingBatchHash)) continue;
      const relation = resultingBatchHash === batchHash ? "exact-current-batch" : "frontier-rebound";
      matches.push({recoveryId: recovery.recoveryId, recoveryFile, recovery, batchHash, names: frontierNames, pairs: frontierPairs, relation});
    }
    matches.sort((left, right) => Number(right.relation === "exact-current-batch") - Number(left.relation === "exact-current-batch") ||
      receiptFiles.indexOf(left.recoveryFile) - receiptFiles.indexOf(right.recoveryFile));
    return matches[0] || null;
  } catch { return null; }
}

export function targetedSourceReplenishmentRecoveryPath(root = process.cwd(), recoveryFile = TARGETED_SOURCE_REPLENISHMENT_RECOVERY_FILE) {
  return path.join(root, recoveryFile);
}

export function readTargetedSourceReplenishmentRecovery(root = process.cwd(), recoveryFile = TARGETED_SOURCE_REPLENISHMENT_RECOVERY_FILE) {
  const file = targetedSourceReplenishmentRecoveryPath(root, recoveryFile);
  if (!fs.existsSync(file)) return null;
  try { return readJson(file); } catch { return null; }
}

export function validateTargetedSourceReplenishmentRecovery(record) {
  if (!record || record.schemaVersion !== TARGETED_SOURCE_REPLENISHMENT_RECOVERY_SCHEMA_VERSION ||
      !/^s15-tsr-[a-f0-9]{64}$/i.test(String(record.recoveryId || "")) ||
      !record.episode || !/^[a-f0-9]{64}$/i.test(String(record.originatingS15BatchHash || "")) ||
      !/^[a-f0-9]{64}$/i.test(String(record.originatingS15Fingerprint || "")) ||
      !Array.isArray(record.gapIds) || !record.gapIds.length ||
      !Array.isArray(record.sourceQueries) || !record.sourceQueries.length ||
      !Number.isInteger(record.attempt) || !Number.isInteger(record.maxAttempts) ||
      record.attempt < 1 || record.maxAttempts < record.attempt ||
      !record.createdAt || !record.currentPhase ||
      !Array.isArray(record.immutablePredecessorReceiptRefs)) return false;
  const expectedId = `s15-tsr-${record.originatingS15Fingerprint}`;
  if (record.recoveryId !== expectedId) return false;
  if (record.sourceQueries.some(row => !row.gapId || !row.provider || !row.query || !row.queryHash)) return false;
  return true;
}

export function targetedSourceReplenishmentScopeFromRecovery(record) {
  if (!validateTargetedSourceReplenishmentRecovery(record)) return null;
  return {
    recoveryId: record.recoveryId,
    batchHash: record.originatingS15BatchHash,
    fingerprint: record.originatingS15Fingerprint,
    names: [...record.gapIds].sort(),
    rows: record.sourceQueries.map(row => ({
      name: row.gapId,
      provider: row.provider,
      query: row.query,
      queryPass: row.queryPass,
      queryRole: row.queryRole,
      queryHash: row.queryHash,
      priorCandidateIds: [...(row.priorCandidateIds || [])],
    })),
    attempt: record.attempt,
    maxAttempts: record.maxAttempts,
    recoveryContract: record.recoveryContract || null,
    requiresTransmissionAuthorization: record.requiresTransmissionAuthorization === true,
  };
}

export function createOrResumeTargetedSourceReplenishmentRecovery({
  root = process.cwd(),
  episode,
  scope,
  authorityCommit = null,
  authorityPinnedAt = null,
  predecessorRefs = [],
  createdAt = nowIso(),
  recoveryFile = TARGETED_SOURCE_REPLENISHMENT_RECOVERY_FILE,
} = {}) {
  if (!episode || !scope?.batchHash || !scope?.fingerprint || !Array.isArray(scope.names) || !scope.names.length) return null;
  const file = targetedSourceReplenishmentRecoveryPath(root, recoveryFile);
  const existing = readTargetedSourceReplenishmentRecovery(root, recoveryFile);
  if (existing) {
    if (!validateTargetedSourceReplenishmentRecovery(existing)) throw new Error("targeted source replenishment recovery record is malformed");
    const expected = {episode, batchHash: scope.batchHash, fingerprint: scope.fingerprint};
    const actual = identityOf(existing);
    if (actual.episode !== expected.episode || actual.batchHash !== expected.batchHash || actual.fingerprint !== expected.fingerprint)
      throw new Error("targeted source replenishment recovery record belongs to a different operation");
    return existing;
  }
  const record = {
    schemaVersion: TARGETED_SOURCE_REPLENISHMENT_RECOVERY_SCHEMA_VERSION,
    recoveryId: `s15-tsr-${scope.fingerprint}`,
    episode,
    originatingS15BatchHash: scope.batchHash,
    originatingS15Fingerprint: scope.fingerprint,
    gapIds: [...new Set(scope.names)].sort(),
    sourceQueries: cleanRows(scope.rows),
    sourceWorkOrderIds: [],
    attempt: Number(scope.attempt || 1),
    maxAttempts: Number(scope.maxAttempts || 1),
    createdAt,
    claimedAt: null,
    currentPhase: "authorized",
    completedWork: {sourceQueries: [], candidatePersistence: [], artifactMaterialization: []},
    newlyAcquiredCandidateIds: [],
    terminalResult: null,
    immutablePredecessorReceiptRefs: predecessorRefs.map(ref => ({...ref})),
    recoveryContract: scope.recoveryContract || null,
    requiresTransmissionAuthorization: scope.requiresTransmissionAuthorization === true,
    authorityCommit,
    authorityPinnedAt,
    gapFile: scope.gapFile || "assets/history/_review/shortlist_gaps.json",
  };
  if (!validateTargetedSourceReplenishmentRecovery(record)) throw new Error("targeted source replenishment recovery scope is malformed");
  atomicJson(file, record);
  return record;
}

export function updateTargetedSourceReplenishmentRecovery({root = process.cwd(), recoveryId, patch = {}, recoveryFile = TARGETED_SOURCE_REPLENISHMENT_RECOVERY_FILE} = {}) {
  const current = readTargetedSourceReplenishmentRecovery(root, recoveryFile);
  if (!current || current.recoveryId !== recoveryId || !validateTargetedSourceReplenishmentRecovery(current))
    throw new Error("targeted source replenishment recovery identity is unavailable");
  const immutable = ["recoveryId", "episode", "originatingS15BatchHash", "originatingS15Fingerprint", "gapIds", "sourceQueries", "attempt", "maxAttempts", "createdAt", "immutablePredecessorReceiptRefs"];
  for (const key of immutable) if (key in patch && JSON.stringify(patch[key]) !== JSON.stringify(current[key])) throw new Error(`targeted source replenishment recovery field is immutable: ${key}`);
  const next = {...current, ...patch};
  if (!validateTargetedSourceReplenishmentRecovery(next)) throw new Error("targeted source replenishment recovery update is malformed");
  atomicJson(targetedSourceReplenishmentRecoveryPath(root, recoveryFile), next);
  return next;
}

export function claimTargetedSourceReplenishmentRecovery({root = process.cwd(), recoveryId, claimedAt = nowIso(), recoveryFile = TARGETED_SOURCE_REPLENISHMENT_RECOVERY_FILE} = {}) {
  const current = readTargetedSourceReplenishmentRecovery(root, recoveryFile);
  if (!current || current.recoveryId !== recoveryId) throw new Error("targeted source replenishment recovery identity is unavailable");
  return updateTargetedSourceReplenishmentRecovery({root, recoveryId, recoveryFile, patch: {claimedAt: current.claimedAt || claimedAt, currentPhase: current.currentPhase === "authorized" ? "claimed" : current.currentPhase}});
}
