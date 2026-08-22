import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const TARGETED_SOURCE_REPLENISHMENT_RECOVERY_SCHEMA_VERSION = 1;
export const TARGETED_SOURCE_REPLENISHMENT_RECOVERY_FILE = "assets/history/_review/targeted_source_replenishment_recovery.json";
export const TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_FILE = "assets/history/_review/targeted_source_replenishment_continuation_recovery.json";

const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const nowIso = () => new Date().toISOString();

function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, file);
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
