import crypto from "node:crypto";
import { validateTreatmentRegistry as validateBaseTreatmentRegistry } from "./treatment_registry.mjs";

export const CAPABILITY_STATUSES = Object.freeze(["enabled", "qualified", "blocked", "deprecated"]);

const STATUS_SET = new Set(CAPABILITY_STATUSES);
const HASH_RE = /^[a-f0-9]{64}$/;
const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const REGISTRY_KEYS = ["registry", "qualifications", "engineCommit", "profileId", "qualificationInputsHash"];
const QUALIFICATION_CONTEXT_KEYS = ["treatmentId", "registryHash", "qualificationInputsHash"];
const SNAPSHOT_KEYS = ["schemaVersion", "registryHash", "engineCommit", "profileId", "treatments"];
const TREATMENT_KEYS = ["id", "status", "qualificationRefs", "requiredDataKinds", "rendererDependencies", "fallbackTreatmentIds"];
const QUALIFICATION_KEYS = [
  "treatmentId", "registryHash", "engineCommit", "qualificationInputsHash", "fixtureId", "inputManifestHash", "renderHash", "outputProbe",
  "timingChecks", "dataFidelityChecks", "visualReview", "performanceMetrics", "knownLimitations", "verdict", "qualifiedAt",
];
const CHECK_KEYS = ["passed", "evidenceRefs"];
const OUTPUT_PROBE_KEYS = [
  "passed", "evidenceRefs", "deliveryProfileHash", "width", "height", "durationMs", "frameRate", "videoCodec", "pixelFormat",
];
const PERFORMANCE_KEYS = ["renderWallTimeMs", "peakMemoryBytes", "evidenceRefs"];

const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const plain = value => isObject(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const field = (path, name) => path + "." + name;
const item = (path, index) => path + "[" + index + "]";

function fail(code, path, message) {
  const error = new Error(code + " at " + path + ": " + message);
  error.code = code;
  error.path = path;
  throw error;
}

function exactKeys(value, allowed, path) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail("SCHEMA_MISMATCH", field(path, key), "unexpected property");
  }
}

function required(value, names, path) {
  for (const name of names) {
    if (!own(value, name)) fail("MISSING_FIELD", field(path, name), "required field is missing");
  }
}

function text(value, path) {
  if (typeof value !== "string" || !value.trim()) fail("SCHEMA_MISMATCH", path, "must be a non-empty string");
}

function hash(value, path) {
  if (typeof value !== "string" || !HASH_RE.test(value)) fail("SCHEMA_MISMATCH", path, "must be a lowercase SHA-256 hash");
}

function commit(value, path) {
  if (typeof value !== "string" || !COMMIT_RE.test(value)) fail("SCHEMA_MISMATCH", path, "must be a lowercase 40- or 64-character commit hash");
}

function stringList(value, path, { hashes = false, unique = true } = {}) {
  if (!Array.isArray(value)) fail("SCHEMA_MISMATCH", path, "must be an array");
  const seen = new Set();
  for (let index = 0; index < value.length; index++) {
    const current = value[index];
    const currentPath = item(path, index);
    if (hashes) hash(current, currentPath);
    else text(current, currentPath);
    if (unique && seen.has(current)) fail("SCHEMA_MISMATCH", currentPath, "duplicate array item");
    seen.add(current);
  }
}

function canonical(value, path = "$", ancestors = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail("SCHEMA_MISMATCH", path, "must be a finite JSON number");
    return JSON.stringify(value);
  }
  if (typeof value !== "object") fail("SCHEMA_MISMATCH", path, "must be JSON serializable");
  if (ancestors.has(value)) fail("SCHEMA_MISMATCH", path, "must not be cyclic");
  ancestors.add(value);
  let result;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      if (!own(value, index)) fail("SCHEMA_MISMATCH", item(path, index), "sparse arrays are not JSON values");
    }
    result = "[" + value.map((entry, index) => canonical(entry, item(path, index), ancestors)).join(",") + "]";
  } else {
    if (!plain(value)) fail("SCHEMA_MISMATCH", path, "must contain only plain objects");
    result = "{" + Object.keys(value).sort(lexical)
      .map(key => JSON.stringify(key) + ":" + canonical(value[key], field(path, key), ancestors)).join(",") + "}";
  }
  ancestors.delete(value);
  return result;
}

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const canonicalHash = value => sha256(Buffer.from(canonical(value), "utf8"));

function validateRegistry(registry) {
  if (!plain(registry)) fail("SCHEMA_MISMATCH", "$registry", "must be a plain object");
  const baseErrors = validateBaseTreatmentRegistry(registry);
  if (baseErrors.length) fail("SCHEMA_MISMATCH", "$registry", baseErrors.join("; "));
  if (!Array.isArray(registry.treatments)) fail("SCHEMA_MISMATCH", "$.treatments", "must be an array");

  const byId = new Map();
  for (let index = 0; index < registry.treatments.length; index++) {
    const treatment = registry.treatments[index];
    const path = item("$.treatments", index);
    if (!plain(treatment)) fail("SCHEMA_MISMATCH", path, "must be a plain object");
    required(treatment, TREATMENT_KEYS, path);
    text(treatment.id, field(path, "id"));
    if (!STATUS_SET.has(treatment.status)) fail("SCHEMA_MISMATCH", field(path, "status"), "unknown capability status");
    stringList(treatment.qualificationRefs, field(path, "qualificationRefs"), { hashes: true });
    if (treatment.requiredDataKinds !== null) stringList(treatment.requiredDataKinds, field(path, "requiredDataKinds"));
    if (treatment.rendererDependencies !== null) {
      if (!Array.isArray(treatment.rendererDependencies)) fail("SCHEMA_MISMATCH", field(path, "rendererDependencies"), "must be null or an array");
      const rendererIds = new Set();
      for (let dependencyIndex = 0; dependencyIndex < treatment.rendererDependencies.length; dependencyIndex++) {
        const dependency = treatment.rendererDependencies[dependencyIndex];
        const dependencyPath = item(field(path, "rendererDependencies"), dependencyIndex);
        if (!plain(dependency)) fail("SCHEMA_MISMATCH", dependencyPath, "must be a plain object");
        required(dependency, ["rendererId", "manifestHash"], dependencyPath);
        exactKeys(dependency, ["rendererId", "manifestHash"], dependencyPath);
        text(dependency.rendererId, field(dependencyPath, "rendererId"));
        hash(dependency.manifestHash, field(dependencyPath, "manifestHash"));
        if (rendererIds.has(dependency.rendererId)) fail("SCHEMA_MISMATCH", dependencyPath, "duplicate renderer id");
        rendererIds.add(dependency.rendererId);
      }
    }
    stringList(treatment.fallbackTreatmentIds, field(path, "fallbackTreatmentIds"));
    if (byId.has(treatment.id)) fail("SCHEMA_MISMATCH", field(path, "id"), "duplicate treatment id");
    byId.set(treatment.id, { treatment, path });
  }

  for (const { treatment, path } of byId.values()) {
    if (treatment.status === "qualified") {
      if (!treatment.qualificationRefs.length) fail("SCHEMA_MISMATCH", field(path, "qualificationRefs"), "qualified treatment requires qualification references");
      if (treatment.requiredDataKinds === null) fail("SCHEMA_MISMATCH", field(path, "requiredDataKinds"), "qualified treatment requires declared data kinds");
      if (treatment.rendererDependencies === null) fail("SCHEMA_MISMATCH", field(path, "rendererDependencies"), "qualified treatment requires declared renderer dependencies");
    }
    for (let index = 0; index < treatment.fallbackTreatmentIds.length; index++) {
      const fallbackId = treatment.fallbackTreatmentIds[index];
      const fallbackPath = item(field(path, "fallbackTreatmentIds"), index);
      if (fallbackId === treatment.id) fail("SCHEMA_MISMATCH", fallbackPath, "self fallback is not allowed");
      if (!byId.has(fallbackId)) fail("SCHEMA_MISMATCH", fallbackPath, "unknown treatment id " + fallbackId);
    }
  }

  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) fail("SCHEMA_MISMATCH", field(byId.get(id).path, "fallbackTreatmentIds"), "fallback graph contains a cycle");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const fallbackId of byId.get(id).treatment.fallbackTreatmentIds) visit(fallbackId);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of byId.keys()) visit(id);
  canonical(registry);
  return [...byId.values()].map(row => row.treatment);
}

function registryProjection(registry) {
  const projection = structuredClone(registry);
  delete projection.registryHash;
  // Qualification receipts bind the stable treatment definition. Lifecycle state and the refs
  // that point back to receipts are excluded so status promotion does not make a valid receipt stale.
  for (const treatment of projection.treatments) {
    delete treatment.status;
    delete treatment.qualificationRefs;
    // Default enablement and hold notes are lifecycle state set by publication, like status.
    delete treatment.enabledByDefault;
    delete treatment.hold;
    // staticHold is render-QA policy (W451A): it changes no rendered byte; P00 binds the raw registry bytes instead.
    delete treatment.staticHold;
  }
  return projection;
}

export function computeRegistryHash(registry) {
  validateRegistry(registry);
  return canonicalHash(registryProjection(registry));
}

function validateEvidenceRefs(value, path) {
  stringList(value, path, { hashes: true });
  if (!value.length) fail("SCHEMA_MISMATCH", path, "must contain at least one evidence reference");
}

function validateCheck(value, path) {
  if (!plain(value)) fail("SCHEMA_MISMATCH", path, "must be an object");
  required(value, CHECK_KEYS, path);
  exactKeys(value, CHECK_KEYS, path);
  if (typeof value.passed !== "boolean") fail("SCHEMA_MISMATCH", field(path, "passed"), "must be a boolean");
  validateEvidenceRefs(value.evidenceRefs, field(path, "evidenceRefs"));
}

function validateTimestamp(value, path) {
  const match = typeof value === "string" && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/.exec(value);
  if (!match) fail("SCHEMA_MISMATCH", path, "must be a UTC RFC3339 timestamp ending in Z");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] || 0;
  if (year < 1 || day < 1 || day > monthDays || hour > 23 || minute > 59 || second > 59) {
    fail("SCHEMA_MISMATCH", path, "must be a real UTC calendar timestamp");
  }
}

function validateQualificationShape(value) {
  if (!plain(value)) fail("SCHEMA_MISMATCH", "$qualification", "must be a plain object");
  required(value, QUALIFICATION_KEYS, "$qualification");
  exactKeys(value, QUALIFICATION_KEYS, "$qualification");
  text(value.treatmentId, "$.treatmentId");
  hash(value.registryHash, "$.registryHash");
  commit(value.engineCommit, "$.engineCommit");
  hash(value.qualificationInputsHash, "$.qualificationInputsHash");
  text(value.fixtureId, "$.fixtureId");
  hash(value.inputManifestHash, "$.inputManifestHash");
  hash(value.renderHash, "$.renderHash");

  const probe = value.outputProbe;
  if (!plain(probe)) fail("SCHEMA_MISMATCH", "$.outputProbe", "must be an object");
  required(probe, OUTPUT_PROBE_KEYS, "$.outputProbe");
  exactKeys(probe, OUTPUT_PROBE_KEYS, "$.outputProbe");
  if (typeof probe.passed !== "boolean") fail("SCHEMA_MISMATCH", "$.outputProbe.passed", "must be a boolean");
  validateEvidenceRefs(probe.evidenceRefs, "$.outputProbe.evidenceRefs");
  hash(probe.deliveryProfileHash, "$.outputProbe.deliveryProfileHash");
  if (!Number.isInteger(probe.width) || probe.width <= 0) fail("SCHEMA_MISMATCH", "$.outputProbe.width", "must be a positive integer");
  if (!Number.isInteger(probe.height) || probe.height <= 0) fail("SCHEMA_MISMATCH", "$.outputProbe.height", "must be a positive integer");
  for (const name of ["durationMs", "frameRate"]) {
    if (typeof probe[name] !== "number" || !Number.isFinite(probe[name]) || probe[name] <= 0) {
      fail("SCHEMA_MISMATCH", field("$.outputProbe", name), "must be a positive finite number");
    }
  }
  text(probe.videoCodec, "$.outputProbe.videoCodec");
  text(probe.pixelFormat, "$.outputProbe.pixelFormat");

  for (const name of ["timingChecks", "dataFidelityChecks", "visualReview"]) validateCheck(value[name], "$." + name);

  const metrics = value.performanceMetrics;
  if (!plain(metrics)) fail("SCHEMA_MISMATCH", "$.performanceMetrics", "must be an object");
  required(metrics, PERFORMANCE_KEYS, "$.performanceMetrics");
  exactKeys(metrics, PERFORMANCE_KEYS, "$.performanceMetrics");
  if (typeof metrics.renderWallTimeMs !== "number" || !Number.isFinite(metrics.renderWallTimeMs) || metrics.renderWallTimeMs < 0) {
    fail("SCHEMA_MISMATCH", "$.performanceMetrics.renderWallTimeMs", "must be a non-negative finite number");
  }
  if (!Number.isInteger(metrics.peakMemoryBytes) || metrics.peakMemoryBytes < 0) {
    fail("SCHEMA_MISMATCH", "$.performanceMetrics.peakMemoryBytes", "must be a non-negative integer");
  }
  validateEvidenceRefs(metrics.evidenceRefs, "$.performanceMetrics.evidenceRefs");
  if (!Array.isArray(value.knownLimitations) || value.knownLimitations.some(entry => typeof entry !== "string")) {
    fail("SCHEMA_MISMATCH", "$.knownLimitations", "must be an array of strings");
  }
  if (value.verdict !== "PASS" && value.verdict !== "FAIL") fail("SCHEMA_MISMATCH", "$.verdict", "must be PASS or FAIL");
  validateTimestamp(value.qualifiedAt, "$.qualifiedAt");
}

export function validateTreatmentQualification(qualification, context) {
  validateQualificationShape(qualification);
  if (!plain(context)) fail("SCHEMA_MISMATCH", "$context", "must be a plain object");
  required(context, QUALIFICATION_CONTEXT_KEYS, "$context");
  exactKeys(context, QUALIFICATION_CONTEXT_KEYS, "$context");
  text(context.treatmentId, "$context.treatmentId");
  hash(context.registryHash, "$context.registryHash");
  hash(context.qualificationInputsHash, "$context.qualificationInputsHash");
  if (qualification.treatmentId !== context.treatmentId || qualification.registryHash !== context.registryHash || qualification.qualificationInputsHash !== context.qualificationInputsHash) {
    fail("STALE_CHECKPOINT", "$qualification", "qualification identity does not match the current treatment, registry, or qualification inputs");
  }
  if (qualification.verdict !== "PASS" || !qualification.outputProbe.passed || !qualification.timingChecks.passed ||
    !qualification.dataFidelityChecks.passed || !qualification.visualReview.passed) {
    fail("CAPABILITY_UNAVAILABLE", "$.verdict", "qualification verdict or a required check failed");
  }
  return qualification;
}

function validateRegistryInput(input) {
  if (!plain(input)) fail("SCHEMA_MISMATCH", "$input", "must be a plain object");
  required(input, REGISTRY_KEYS, "$input");
  exactKeys(input, REGISTRY_KEYS, "$input");
  commit(input.engineCommit, "$input.engineCommit");
  hash(input.qualificationInputsHash, "$input.qualificationInputsHash");
  text(input.profileId, "$input.profileId");
  if (!Array.isArray(input.qualifications)) fail("SCHEMA_MISMATCH", "$input.qualifications", "must be an array");
  validateRegistry(input.registry);
}

function qualificationIndex(qualifications) {
  const index = new Map();
  for (let position = 0; position < qualifications.length; position++) {
    const qualification = qualifications[position];
    validateQualificationShape(qualification);
    const ref = canonicalHash(qualification);
    if (index.has(ref)) fail("SCHEMA_MISMATCH", item("$input.qualifications", position), "duplicate qualification receipt");
    index.set(ref, qualification);
  }
  return index;
}

function resolvedStatus(treatment, registryHash, qualificationInputsHash, qualifications) {
  if (treatment.status !== "qualified") return treatment.status;
  for (const ref of treatment.qualificationRefs) {
    const qualification = qualifications.get(ref);
    if (!qualification) return "blocked";
    try {
      validateTreatmentQualification(qualification, { treatmentId: treatment.id, registryHash, qualificationInputsHash });
    } catch (error) {
      if (["STALE_CHECKPOINT", "CAPABILITY_UNAVAILABLE"].includes(error?.code)) return "blocked";
      throw error;
    }
  }
  return "qualified";
}

export function buildCapabilitySnapshot(input) {
  validateRegistryInput(input);
  const registryHash = canonicalHash(registryProjection(input.registry));
  const qualifications = qualificationIndex(input.qualifications);
  const treatments = [...input.registry.treatments]
    .sort((left, right) => lexical(left.id, right.id))
    .map(treatment => ({
      id: treatment.id,
      status: resolvedStatus(treatment, registryHash, input.qualificationInputsHash, qualifications),
      qualificationRefs: [...treatment.qualificationRefs].sort(lexical),
      requiredDataKinds: treatment.requiredDataKinds === null ? null : [...treatment.requiredDataKinds].sort(lexical),
      rendererDependencies: treatment.rendererDependencies === null ? null : treatment.rendererDependencies
        .map(dependency => ({ rendererId: dependency.rendererId, manifestHash: dependency.manifestHash }))
        .sort((left, right) => lexical(left.rendererId, right.rendererId)),
      fallbackTreatmentIds: [...treatment.fallbackTreatmentIds],
    }));
  return {
    schemaVersion: "CapabilitySnapshotV1",
    registryHash,
    engineCommit: input.engineCommit,
    profileId: input.profileId,
    treatments,
  };
}

function validateSnapshotShape(snapshot) {
  if (!plain(snapshot)) fail("SCHEMA_MISMATCH", "$snapshot", "must be a plain object");
  required(snapshot, SNAPSHOT_KEYS, "$snapshot");
  exactKeys(snapshot, SNAPSHOT_KEYS, "$snapshot");
  if (snapshot.schemaVersion !== "CapabilitySnapshotV1") fail("SCHEMA_MISMATCH", "$.schemaVersion", "must equal CapabilitySnapshotV1");
  hash(snapshot.registryHash, "$.registryHash");
  commit(snapshot.engineCommit, "$.engineCommit");
  text(snapshot.profileId, "$.profileId");
  if (!Array.isArray(snapshot.treatments) || !snapshot.treatments.length) fail("SCHEMA_MISMATCH", "$.treatments", "must be a non-empty array");
  const ids = new Set();
  let previousId = null;
  for (let index = 0; index < snapshot.treatments.length; index++) {
    const treatment = snapshot.treatments[index];
    const path = item("$.treatments", index);
    if (!plain(treatment)) fail("SCHEMA_MISMATCH", path, "must be a plain object");
    required(treatment, TREATMENT_KEYS, path);
    exactKeys(treatment, TREATMENT_KEYS, path);
    text(treatment.id, field(path, "id"));
    if (ids.has(treatment.id)) fail("SCHEMA_MISMATCH", field(path, "id"), "duplicate treatment id");
    if (previousId !== null && lexical(previousId, treatment.id) >= 0) fail("SCHEMA_MISMATCH", field(path, "id"), "treatments must be sorted by id");
    previousId = treatment.id;
    ids.add(treatment.id);
    if (!STATUS_SET.has(treatment.status)) fail("SCHEMA_MISMATCH", field(path, "status"), "unknown capability status");
    stringList(treatment.qualificationRefs, field(path, "qualificationRefs"), { hashes: true });
    if (treatment.requiredDataKinds !== null) stringList(treatment.requiredDataKinds, field(path, "requiredDataKinds"));
    if (treatment.rendererDependencies !== null) {
      if (!Array.isArray(treatment.rendererDependencies)) fail("SCHEMA_MISMATCH", field(path, "rendererDependencies"), "must be null or an array");
      for (let dependencyIndex = 0; dependencyIndex < treatment.rendererDependencies.length; dependencyIndex++) {
        const dependency = treatment.rendererDependencies[dependencyIndex];
        const dependencyPath = item(field(path, "rendererDependencies"), dependencyIndex);
        if (!plain(dependency)) fail("SCHEMA_MISMATCH", dependencyPath, "must be a plain object");
        required(dependency, ["rendererId", "manifestHash"], dependencyPath);
        exactKeys(dependency, ["rendererId", "manifestHash"], dependencyPath);
        text(dependency.rendererId, field(dependencyPath, "rendererId"));
        hash(dependency.manifestHash, field(dependencyPath, "manifestHash"));
      }
    }
    stringList(treatment.fallbackTreatmentIds, field(path, "fallbackTreatmentIds"));
  }
}

export function validateCapabilitySnapshot(snapshot, context) {
  validateSnapshotShape(snapshot);
  validateRegistryInput(context);
  const expected = buildCapabilitySnapshot(context);
  if (canonical(snapshot) !== canonical(expected)) fail("STALE_CHECKPOINT", "$snapshot", "snapshot does not match current capability inputs");
  return true;
}

export function assertTreatmentAvailable(snapshot, treatmentId, context) {
  validateCapabilitySnapshot(snapshot, context);
  text(treatmentId, "$treatmentId");
  const treatment = snapshot.treatments.find(candidate => candidate.id === treatmentId);
  if (!treatment || treatment.status !== "qualified") {
    fail("CAPABILITY_UNAVAILABLE", "$.treatments." + treatmentId, "treatment is not currently qualified");
  }
  return treatment;
}
