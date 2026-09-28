import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {computeBatchHash} from "./batch_hash.mjs";
import {redactPersistedSecrets} from "./secret_redaction.mjs";
import {renameWithRetry} from "./files.mjs";
import {candidateIdentityFields, candidateIdentitySha256} from "./candidate_identity.mjs";

export const PROVIDER_MATERIALIZATION_ERROR = "provider-materialization-error";
export const ENGINE_DEFECT_ERROR = "engine-defect";

const S14_CANDIDATE_ANNOTATIONS = Object.freeze([
  "actualReviewDuration", "faceCheckEvidence", "localPreview", "localReviewMedia", "localStrip",
  "localTurntableContactSheet", "localWaveform", "reviewEvidence", "reviewSkipped", "youtubePurpose",
  "relevanceCoverage", "relevanceDerivationVersion", "relevanceMatchedTermCount", "relevanceMatchedTerms",
  "relevanceNormalizedMatches", "relevanceQueryTerms", "relevanceScore", "relevanceTermCount", "relevanceWarning",
]);

export class ProviderMaterializationError extends Error {
  constructor(message, code = "PROVIDER_CONTENT_ERROR", options = {}) {
    super(message, options);
    this.name = "ProviderMaterializationError";
    this.code = code;
    this.errorClass = PROVIDER_MATERIALIZATION_ERROR;
  }
}

export function isProviderMaterializationError(error) {
  return error?.errorClass === PROVIDER_MATERIALIZATION_ERROR;
}

export function classifyMaterializationError(error) {
  return isProviderMaterializationError(error) ? PROVIDER_MATERIALIZATION_ERROR : ENGINE_DEFECT_ERROR;
}

export function asEngineDefect(error, context = "S14 candidate materialization") {
  if (classifyMaterializationError(error) === ENGINE_DEFECT_ERROR) {
    const defect = error instanceof Error ? error : new Error(String(error));
    if (defect.failureClassification === ENGINE_DEFECT_ERROR) return defect;
    defect.errorClass = ENGINE_DEFECT_ERROR;
    // `tool-crash` is the canonical failure-policy classification whose configured class is engine-defect.
    defect.failureClassification = "tool-crash";
    defect.code ||= "S14_ENGINE_DEFECT";
    defect.message = `${context}: ${defect.message || String(defect)}`;
    return defect;
  }
  return error;
}

export function restoreS14ProgressAnnotations(candidate, saved) {
  if (!candidate || !saved || typeof saved !== "object" || Array.isArray(saved)) return candidate;
  for (const field of S14_CANDIDATE_ANNOTATIONS) {
    if (Object.hasOwn(saved, field)) candidate[field] = structuredClone(saved[field]);
  }
  return candidate;
}

/** Merge only S14-owned annotations from a disposable working copy into the sealed S12 batch. */
export function mergeS14Annotations(sealedSheet, annotatedSheet) {
  const result = structuredClone(sealedSheet);
  if (JSON.stringify(Object.keys(result.items || {}).sort()) !== JSON.stringify(Object.keys(annotatedSheet.items || {}).sort()))
    throw new Error("S14 annotation overlay changed the candidate item set");
  for (const [name, record] of Object.entries(result.items || {})) {
    const annotatedRecord = annotatedSheet.items[name];
    const sealedCandidates = record.candidates || [], annotatedCandidates = annotatedRecord?.candidates || [];
    // Legacy batches can repeat an ID across search passes. S14 annotates the first occurrence;
    // an ID-keyed Map silently replaced it with the last, unannotated occurrence.
    if (sealedCandidates.length !== annotatedCandidates.length || sealedCandidates.some((candidate, index) => candidate.id !== annotatedCandidates[index]?.id))
      throw new Error(`S14 annotation overlay changed candidate identities in ${name}`);
    for (const [index, candidate] of sealedCandidates.entries()) {
      const annotated = annotatedCandidates[index];
      for (const field of S14_CANDIDATE_ANNOTATIONS) {
        if (Object.hasOwn(annotated, field)) candidate[field] = structuredClone(annotated[field]);
        else delete candidate[field];
      }
    }
  }
  if (Object.hasOwn(annotatedSheet, "relevanceDerivationVersion")) result.relevanceDerivationVersion = annotatedSheet.relevanceDerivationVersion;
  return result;
}

export function assertBatchHash(sheet, expectedHash, context = "candidate batch") {
  const actual = computeBatchHash(sheet);
  if (actual !== expectedHash) {
    const error = new Error(`${context} changed immutable S12 identity (${expectedHash} != ${actual})`);
    error.code = "CANDIDATE_BATCH_HASH_CHANGED";
    error.errorClass = ENGINE_DEFECT_ERROR;
    error.failureClassification = ENGINE_DEFECT_ERROR;
    error.expectedBatchHash = expectedHash;
    error.actualBatchHash = actual;
    throw error;
  }
  return actual;
}

/** Validate redaction and JSON round-trip before atomically replacing a sealed candidate file. */
export function writeCandidateBatchAtomic(file, sheet, {root = path.dirname(path.dirname(path.dirname(file))), expectedBatchHash} = {}) {
  const persisted = redactPersistedSecrets(sheet, {root});
  assertBatchHash(persisted, expectedBatchHash, "redacted S14 candidate batch");
  const bytes = `${JSON.stringify(persisted, null, 2)}\n`;
  const roundTrip = JSON.parse(bytes);
  assertBatchHash(roundTrip, expectedBatchHash, "serialized S14 candidate batch");
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, bytes);
    renameWithRetry(temp, file, {removeSourceOnFailure: true});
  } catch (error) {
    fs.rmSync(temp, {force: true});
    throw error;
  }
  return {batchHash: expectedBatchHash, bytes: Buffer.byteLength(bytes)};
}

/** Deterministic S14 cleanup for the known W147 defect; reviewSkipped is outside the S12 hash. */
export function reverseKnownS14Annotations(sheet) {
  const changed = [];
  for (const [name, record] of Object.entries(sheet.items || {})) {
    for (const candidate of record.candidates || []) {
      if (candidate.reviewSkipped === "item is not defined") {
        delete candidate.reviewSkipped;
        changed.push({item: name, candidateId: candidate.id});
      }
    }
  }
  return {sheet, changed, reversalRule: "s14-clear-item-is-not-defined-reviewSkipped-v1"};
}

function verifiedCandidateIdentity(candidate) {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
  const fields = candidateIdentityFields(candidate);
  if (!String(fields.mediaType || "").trim() || !String(fields.provider || "").trim() ||
      (fields.providerAssetId == null && !String(fields.sourceUrl || "").trim())) return null;
  return candidateIdentitySha256(candidate);
}

function uniqueCandidatesByIdentity(candidates) {
  const counts = new Map();
  for (const candidate of candidates) {
    const identity = verifiedCandidateIdentity(candidate);
    if (identity) counts.set(identity, (counts.get(identity) || 0) + 1);
  }
  const unique = new Map();
  for (const candidate of candidates) {
    const identity = verifiedCandidateIdentity(candidate);
    if (identity && counts.get(identity) === 1) unique.set(identity, candidate);
  }
  return unique;
}

/** Rebuild S14's candidate view from a validated S12 preimage, keeping only known S14 annotations. */
export function restoreS14CandidateFieldsFromPreimage(preimage, annotatedSheet) {
  const restored = structuredClone(preimage);
  const expectedItems = Object.keys(restored.items || {}).sort();
  const currentItems = Object.keys(annotatedSheet.items || {}).sort();
  if (JSON.stringify(expectedItems) !== JSON.stringify(currentItems))
    throw new Error("S14 preimage item set differs from the current candidate batch");
  for (const name of expectedItems) {
    const targetCandidates = restored.items[name]?.candidates;
    const currentCandidates = annotatedSheet.items[name]?.candidates;
    if (!Array.isArray(targetCandidates) || !Array.isArray(currentCandidates) || targetCandidates.length !== currentCandidates.length)
      throw new Error(`S14 preimage candidate count differs for ${name}`);
    const targetByIdentity = uniqueCandidatesByIdentity(targetCandidates);
    const currentByIdentity = uniqueCandidatesByIdentity(currentCandidates);
    for (const [identity, target] of targetByIdentity) {
      const current = currentByIdentity.get(identity);
      if (!current) continue;
      for (const field of S14_CANDIDATE_ANNOTATIONS) {
        if (Object.hasOwn(current, field)) target[field] = structuredClone(current[field]);
      }
    }
  }
  if (Object.hasOwn(annotatedSheet, "relevanceDerivationVersion")) restored.relevanceDerivationVersion = annotatedSheet.relevanceDerivationVersion;
  return restored;
}

export function writeJsonAtomic(file, value, {root = path.dirname(path.dirname(path.dirname(file)))} = {}) {
  const persisted = redactPersistedSecrets(value, {root});
  const bytes = `${JSON.stringify(persisted, null, 2)}\n`;
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  try {
    fs.writeFileSync(temp, bytes);
    renameWithRetry(temp, file, {removeSourceOnFailure: true});
  } catch (error) {
    fs.rmSync(temp, {force: true});
    throw error;
  }
}
