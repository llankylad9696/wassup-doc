import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CAPABILITY_STATUSES,
  buildCapabilitySnapshot,
  computeRegistryHash,
  validateTreatmentQualification,
} from "./lib/capability_registry.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const engineCommit = "1".repeat(40);
const qualificationInputsHash = "f".repeat(64);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const canonical = value => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
};
const receiptRef = value => sha(Buffer.from(canonical(value), "utf8"));
const expectCode = (code, fn) => assert.throws(fn, error => error.code === code);

function treatment(id, status = "enabled", overrides = {}) {
  const active = status === "enabled" || status === "qualified";
  return {
    id,
    serves: ["test visual"],
    assetClasses: ["image"],
    paramsSchema: { type: "object", properties: {} },
    rightsPolicy: "test-rights",
    qaProfile: "test-qa",
    costClass: "low",
    hardwareClass: "cpu-light",
    renderer: { kind: "inline", module: "build/tools/lib/test_renderer.mjs" },
    enabledByDefault: active,
    status,
    qualificationRefs: status === "qualified" ? ["0".repeat(64)] : [],
    requiredDataKinds: status === "qualified" ? [] : null,
    rendererDependencies: status === "qualified" ? [] : null,
    fallbackTreatmentIds: [],
    ...overrides,
  };
}

function receipt(registryHash, overrides = {}) {
  const evidence = label => sha(Buffer.from("evidence:" + label, "utf8"));
  return {
    treatmentId: "qualified",
    registryHash,
    engineCommit,
    qualificationInputsHash,
    fixtureId: "fixture-1",
    inputManifestHash: sha(Buffer.from("input")),
    renderHash: sha(Buffer.from("render")),
    outputProbe: {
      passed: true,
      evidenceRefs: [evidence("output")],
      deliveryProfileHash: sha(Buffer.from("delivery-profile")),
      width: 1920,
      height: 1080,
      durationMs: 1000,
      frameRate: 30,
      videoCodec: "h264",
      pixelFormat: "yuv420p",
    },
    timingChecks: { passed: true, evidenceRefs: [evidence("timing")] },
    dataFidelityChecks: { passed: true, evidenceRefs: [evidence("data-fidelity")] },
    visualReview: { passed: true, evidenceRefs: [evidence("visual-review")] },
    performanceMetrics: { renderWallTimeMs: 10, peakMemoryBytes: 2048, evidenceRefs: [evidence("performance")] },
    knownLimitations: [],
    verdict: "PASS",
    qualifiedAt: "2026-10-02T12:34:56Z",
    ...overrides,
  };
}

function makeQualifiedFixture() {
  const row = treatment("qualified");
  row.requiredDataKinds = ["model"];
  row.rendererDependencies = [{ rendererId: "renderer", manifestHash: sha(Buffer.from("renderer-manifest")) }];
  const registry = { schemaVersion: 1, treatments: [row] };
  const registryHash = computeRegistryHash(registry);
  const qualification = receipt(registryHash);
  row.status = "qualified";
  row.qualificationRefs = [receiptRef(qualification)];
  const context = { registry, qualifications: [qualification], engineCommit, profileId: "profile-test", qualificationInputsHash };
  return { row, registry, registryHash, qualification, context };
}

assert.deepEqual(CAPABILITY_STATUSES, ["enabled", "qualified", "blocked", "deprecated"]);
const snapshotSchema = JSON.parse(await readFile(path.join(root, "build/schemas/CapabilitySnapshotV1.schema.json"), "utf8"));
const qualificationSchema = JSON.parse(await readFile(path.join(root, "build/schemas/TreatmentQualificationV1.schema.json"), "utf8"));
assert.equal(snapshotSchema.additionalProperties, false);
assert.deepEqual(snapshotSchema.required, ["schemaVersion", "registryHash", "engineCommit", "profileId", "treatments"]);
const snapshotEntry = snapshotSchema.$defs.treatment;
assert.equal(snapshotEntry.additionalProperties, false);
assert.deepEqual(snapshotEntry.required, ["id", "status", "qualificationRefs", "requiredDataKinds", "rendererDependencies", "fallbackTreatmentIds"]);
assert.equal(qualificationSchema.additionalProperties, false);
assert.equal(Object.hasOwn(qualificationSchema.properties, "schemaVersion"), false);
assert.equal(qualificationSchema.properties.qualifiedAt.format, "date-time");
assert(qualificationSchema.required.includes("qualificationInputsHash"));
for (const definition of [qualificationSchema.$defs.check, qualificationSchema.$defs.outputProbe, qualificationSchema.$defs.performanceMetrics]) {
  assert.equal(definition.additionalProperties, false);
}

const qualifiedFixture = makeQualifiedFixture();
assert.doesNotThrow(() => validateTreatmentQualification(qualifiedFixture.qualification, {
  treatmentId: "qualified",
  registryHash: qualifiedFixture.registryHash,
  qualificationInputsHash,
}));
const qualifiedSnapshot = buildCapabilitySnapshot(qualifiedFixture.context);
assert.equal(qualifiedSnapshot.treatments[0].status, "qualified");
assert.deepEqual(qualifiedSnapshot.treatments[0].requiredDataKinds, ["model"]);
assert.deepEqual(qualifiedSnapshot.treatments[0].rendererDependencies, qualifiedFixture.row.rendererDependencies);

const lifecycleRows = ["enabled", "blocked", "deprecated"].map(status => treatment(status, status));
const lifecycleRegistry = { schemaVersion: 1, treatments: lifecycleRows };
const lifecycleSnapshot = buildCapabilitySnapshot({ registry: lifecycleRegistry, qualifications: [], engineCommit, profileId: "profile-test", qualificationInputsHash });
assert.deepEqual(lifecycleSnapshot.treatments.map(row => row.status), ["blocked", "deprecated", "enabled"]);

expectCode("SCHEMA_MISMATCH", () => buildCapabilitySnapshot({
  registry: { schemaVersion: 1, treatments: [treatment("unknown", "unknown")] },
  qualifications: [], engineCommit, profileId: "profile-test", qualificationInputsHash,
}));
expectCode("SCHEMA_MISMATCH", () => buildCapabilitySnapshot({
  registry: { schemaVersion: 1, treatments: [treatment("no-refs", "qualified", { qualificationRefs: [] })] },
  qualifications: [], engineCommit, profileId: "profile-test", qualificationInputsHash,
}));
expectCode("SCHEMA_MISMATCH", () => buildCapabilitySnapshot({
  registry: { schemaVersion: 1, treatments: [treatment("unknown-fallback", "enabled", { fallbackTreatmentIds: ["missing"] })] },
  qualifications: [], engineCommit, profileId: "profile-test", qualificationInputsHash,
}));

for (const badReceipt of [
  { ...qualifiedFixture.qualification, treatmentId: "other" },
  { ...qualifiedFixture.qualification, registryHash: "2".repeat(64) },
  { ...qualifiedFixture.qualification, qualificationInputsHash: "2".repeat(64) },
]) {
  const expected = badReceipt.treatmentId === "other" ? "qualified" : qualifiedFixture.registryHash;
  expectCode("STALE_CHECKPOINT", () => validateTreatmentQualification(badReceipt, {
    treatmentId: expected,
    registryHash: qualifiedFixture.registryHash,
    qualificationInputsHash,
  }));
}
const failedReview = { ...qualifiedFixture.qualification, visualReview: { ...qualifiedFixture.qualification.visualReview, passed: false } };
expectCode("CAPABILITY_UNAVAILABLE", () => validateTreatmentQualification(failedReview, {
  treatmentId: "qualified", registryHash: qualifiedFixture.registryHash, qualificationInputsHash,
}));
const malformedReceipt = { ...qualifiedFixture.qualification, qualifiedAt: "2026-02-29T00:00:00Z" };
expectCode("SCHEMA_MISMATCH", () => validateTreatmentQualification(malformedReceipt, {
  treatmentId: "qualified", registryHash: qualifiedFixture.registryHash, qualificationInputsHash,
}));
const missingReceiptField = { ...qualifiedFixture.qualification };
delete missingReceiptField.renderHash;
expectCode("MISSING_FIELD", () => validateTreatmentQualification(missingReceiptField, {
  treatmentId: "qualified", registryHash: qualifiedFixture.registryHash, qualificationInputsHash,
}));
const extraReceiptField = { ...qualifiedFixture.qualification, receiptPath: "qualification.json" };
expectCode("SCHEMA_MISMATCH", () => validateTreatmentQualification(extraReceiptField, {
  treatmentId: "qualified", registryHash: qualifiedFixture.registryHash, qualificationInputsHash,
}));

const snapshotWithoutQualification = buildCapabilitySnapshot({
  ...qualifiedFixture.context,
  qualifications: [],
});
assert.equal(snapshotWithoutQualification.treatments[0].status, "blocked");

console.log("test_treatment_status_validation: passed");
