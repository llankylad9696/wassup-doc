// Durable S15 verifier-inadmissible exact-edge state.
//
// A verifier rejection is evidence about one exact allocation/candidate/artifact/contract edge;
// it is not a candidate-wide blacklist and it is not permission to erase the historical verdict.
// This module is intentionally pure. Callers persist the returned state in their current
// hash-bound review checkpoint, while the ledger/raw provider evidence remains untouched.
import crypto from "node:crypto";

export const S15_VERIFIER_EXCLUSION_SCHEMA_VERSION = 1;
const SHA256 = /^[a-f0-9]{64}$/i;
const text = value => String(value ?? "").trim();

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function sha256(value) {
  return crypto.createHash("sha256").update(typeof value === "string" || Buffer.isBuffer(value) ? value : stable(value)).digest("hex");
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

/**
 * The only identity accepted by the exclusion owner.  Every field is required deliberately:
 * omitting allocation or contract would turn a verifier observation into a global candidate ban.
 */
export function s15VerifierEdgeKey({allocationId, candidateId, sourceWorkId = "", artifactHash, reviewContract} = {}) {
  const allocation = text(allocationId);
  const candidate = text(candidateId);
  const artifact = text(artifactHash).toLowerCase();
  const contract = text(reviewContract);
  if (!allocation || !candidate || !contract || !SHA256.test(artifact)) return null;
  return `${allocation}\0${candidate}\0${text(sourceWorkId)}\0${contract}\0${artifact}`;
}

function normalizeIdentity(identity = {}) {
  const normalized = {
    allocationId: text(identity.allocationId || identity.name),
    candidateId: text(identity.candidateId || identity.id),
    sourceWorkId: text(identity.sourceWorkId),
    artifactHash: text(identity.artifactHash || identity.contentHash).toLowerCase(),
    reviewContract: text(identity.reviewContract),
  };
  const key = s15VerifierEdgeKey(normalized);
  if (!key) throw new Error("S15 verifier exclusion requires allocationId, candidateId, SHA-256 artifactHash, and reviewContract");
  return {...normalized, key};
}

function normalizeEvidence(value) {
  if (!value || typeof value !== "object") return null;
  // Hashes and versions are sufficient to bind the rejection without copying or mutating raw
  // provider payloads. The raw payload remains in the immutable verdict/ledger history.
  const out = {};
  for (const field of ["evidenceHash", "rawResponseHash", "normalizedObservationHash", "reducerInputHash", "ledgerRecordHash", "reviewInputSha256", "qualificationFingerprint", "adapterContractVersion", "provider", "model", "providerProjectKeyBucket", "normalizerVersion", "reducerVersion"]) {
    const valueText = text(value[field]);
    if (valueText) out[field] = valueText;
  }
  if (value.rawResponse && !out.rawResponseHash) out.rawResponseHash = sha256(value.rawResponse);
  if (value.normalizedObservation && !out.normalizedObservationHash) out.normalizedObservationHash = sha256(value.normalizedObservation);
  if (value.reducerInput && !out.reducerInputHash) out.reducerInputHash = sha256(value.reducerInput);
  return Object.keys(out).length ? out : null;
}

function normalizeEntry(entry, index = 0) {
  const identity = normalizeIdentity(entry);
  const status = text(entry.status || "active");
  if (!["active", "superseded"].includes(status)) throw new Error(`invalid S15 verifier exclusion status for ${identity.key}`);
  const errors = [...new Set((Array.isArray(entry.errors) ? entry.errors : Array.isArray(entry.evidenceErrors) ? entry.evidenceErrors : []).map(text).filter(Boolean))];
  return {
    schemaVersion: 1,
    ...identity,
    reason: text(entry.reason || "verifier-contract-failure"),
    errors,
    status,
    sequence: Number.isInteger(entry.sequence) && entry.sequence > 0 ? entry.sequence : index + 1,
    recordedAt: text(entry.recordedAt || entry.createdAt) || null,
    source: text(entry.source || "s15-independent-verifier"),
    evidence: normalizeEvidence(entry.evidence || entry.binding || null),
    supersededBy: entry.supersededBy && typeof entry.supersededBy === "object" ? normalizeEvidence(entry.supersededBy) : null,
  };
}

/**
 * Normalize a persisted checkpoint without mutating the parsed object. Malformed identities fail
 * closed instead of being silently broadened into an allocation/candidate-only exclusion.
 */
export function normalizeS15VerifierExclusionState(state = null, {episode = null, batchHash = null} = {}) {
  const source = Array.isArray(state) ? {entries: state} : (state && typeof state === "object" ? state : {});
  if (source.schemaVersion != null && Number(source.schemaVersion) !== S15_VERIFIER_EXCLUSION_SCHEMA_VERSION) throw new Error("unsupported S15 verifier exclusion schema version");
  if (episode != null && source.episode && text(source.episode) !== text(episode)) throw new Error("foreign S15 verifier exclusion episode");
  if (batchHash != null && source.batchHash && text(source.batchHash).toLowerCase() !== text(batchHash).toLowerCase()) throw new Error("foreign S15 verifier exclusion batch hash");
  const entries = (Array.isArray(source.entries) ? source.entries : []).map(normalizeEntry);
  const seen = new Set();
  for (const entry of entries) {
    // Duplicate exact rows are deterministic no-ops; conflicting duplicate active rows are kept in
    // sequence order so historical rejection evidence is never discarded.
    if (entry.status === "active" && seen.has(entry.key)) entry.status = "superseded";
    if (entry.status === "active") seen.add(entry.key);
  }
  entries.sort((a, b) => a.sequence - b.sequence || a.key.localeCompare(b.key));
  return {
    schemaVersion: S15_VERIFIER_EXCLUSION_SCHEMA_VERSION,
    episode: text(source.episode || episode) || null,
    batchHash: text(source.batchHash || batchHash).toLowerCase() || null,
    entries,
  };
}

export function createS15VerifierExclusionState({episode = null, batchHash = null, entries = []} = {}) {
  return normalizeS15VerifierExclusionState({schemaVersion: 1, episode, batchHash, entries}, {episode, batchHash});
}

/** Append one exact verifier rejection, preserving prior rows and the caller's evidence object. */
export function recordS15VerifierRejection(state, {identity, reason = "verifier-contract-failure", errors = [], evidence = null, recordedAt = null, source = "s15-independent-verifier"} = {}) {
  const current = normalizeS15VerifierExclusionState(state);
  const normalized = normalizeIdentity(identity);
  const existing = current.entries.find(row => row.key === normalized.key && row.status === "active");
  if (existing) return current;
  const sequence = current.entries.reduce((max, row) => Math.max(max, Number(row.sequence) || 0), 0) + 1;
  current.entries.push({
    schemaVersion: 1,
    ...normalized,
    reason: text(reason) || "verifier-contract-failure",
    errors: [...new Set((Array.isArray(errors) ? errors : [errors]).map(text).filter(Boolean))],
    status: "active",
    sequence,
    recordedAt: text(recordedAt) || null,
    source: text(source) || "s15-independent-verifier",
    evidence: normalizeEvidence(evidence),
    supersededBy: null,
  });
  return normalizeS15VerifierExclusionState(current);
}

/**
 * Materialize verifier-invalid winner rows from one exact, hash-bound read-only summary. This
 * is a deterministic reconciliation of already-recorded verifier evidence; it never copies or
 * deletes the raw verdict and it never discovers or widens candidate work.
 */
export function reconcileS15VerifierSummary(state, {episode = null, batchHash = null, units = [], summaryHash = null, recordedAt = null, source = "s15-verifier-summary-reconciliation"} = {}) {
  let current = normalizeS15VerifierExclusionState(state, {episode, batchHash});
  for (const unit of Array.isArray(units) ? units : []) {
    const validation = unit?.evidenceValidation;
    if (validation?.admissible === true || validation?.role !== "winner" || (Array.isArray(unit?.evidenceSources) && unit.evidenceSources.length > 0)) continue;
    const allocationIds = Array.isArray(unit?.allocationIds) ? [...new Set(unit.allocationIds.map(text).filter(Boolean))] : [];
    for (const allocationId of allocationIds) {
      current = recordS15VerifierRejection(current, {
        identity: {allocationId, candidateId: unit.candidateId, sourceWorkId: unit.sourceWorkId, artifactHash: unit.artifactHash, reviewContract: unit.reviewContract},
        reason: "verifier-contract-failure",
        errors: validation.errors || [],
        evidence: summaryHash ? {evidenceHash: summaryHash} : null,
        recordedAt,
        source,
      });
    }
  }
  return current;
}

/**
 * Explicitly allow a newly admissible result to replace a rejection for the same exact unit. A
 * different artifact or contract can never supersede the old row; it is an unrelated edge.
 */
export function supersedeS15VerifierRejection(state, {identity, admissibleEvidence, recordedAt = null} = {}) {
  const current = normalizeS15VerifierExclusionState(state);
  const normalized = normalizeIdentity(identity);
  const evidence = admissibleEvidence && typeof admissibleEvidence === "object" ? admissibleEvidence : null;
  if (evidence?.admissible !== true) return current;
  if (text(evidence.artifactHash).toLowerCase() !== normalized.artifactHash || text(evidence.reviewContract) !== normalized.reviewContract) return current;
  const supersededBy = normalizeEvidence({...evidence, evidenceHash: evidence.evidenceHash || sha256(evidence)});
  for (const row of current.entries) {
    if (row.key === normalized.key && row.status === "active") {
      row.status = "superseded";
      row.supersededBy = supersededBy;
    }
  }
  return normalizeS15VerifierExclusionState(current);
}

export function isS15VerifierEdgeExcluded(state, identity) {
  const key = s15VerifierEdgeKey(identity);
  if (!key) return false;
  const current = normalizeS15VerifierExclusionState(state);
  return current.entries.some(row => row.status === "active" && row.key === key);
}

function rowIdentity(allocationId, row, {defaultReviewContract = "", reviewContractByName = {}} = {}) {
  return {
    allocationId,
    candidateId: row?.candidateId || row?.id,
    sourceWorkId: row?.sourceWorkId,
    artifactHash: row?.artifactHash || row?.contentHash,
    reviewContract: row?.reviewContract || reviewContractByName?.[allocationId] || defaultReviewContract,
  };
}

/**
 * Build the solver graph after subtracting only active canonical exact-edge exclusions. The input
 * verdict objects are never mutated, and unrelated allocations/contracts remain eligible.
 */
export function filterS15VerifierInadmissibleVerdicts(candidateVerdicts, beatOrder, {verifierExclusions = null, defaultReviewContract = "", reviewContractByName = {}} = {}) {
  const current = normalizeS15VerifierExclusionState(verifierExclusions);
  const output = {};
  for (const allocationId of beatOrder) {
    const rows = Array.isArray(candidateVerdicts?.[allocationId]) ? candidateVerdicts[allocationId] : [];
    output[allocationId] = rows.filter(row => !isS15VerifierEdgeExcluded(current, rowIdentity(allocationId, row, {defaultReviewContract, reviewContractByName})));
  }
  return output;
}

/** Return a stable audit projection for proof/checkpoint output without exposing mutable internals. */
export function activeS15VerifierExclusionKeys(state) {
  return normalizeS15VerifierExclusionState(state).entries.filter(row => row.status === "active").map(row => row.key).sort();
}
