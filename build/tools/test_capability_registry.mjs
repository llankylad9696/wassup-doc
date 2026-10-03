import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertTreatmentAvailable,
  buildCapabilitySnapshot,
  computeRegistryHash,
  validateCapabilitySnapshot,
} from "./lib/capability_registry.mjs";
import { validateTreatmentRegistry as validateLegacyTreatmentRegistry } from "./lib/treatment_registry.mjs";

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

function treatment(id, overrides = {}) {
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
    enabledByDefault: true,
    status: "enabled",
    qualificationRefs: [],
    requiredDataKinds: null,
    rendererDependencies: null,
    fallbackTreatmentIds: [],
    ...overrides,
  };
}

function qualification({ registryHash, treatmentId = "qualified", verdict = "PASS", visualPassed = true } = {}) {
  const evidence = label => sha(Buffer.from("evidence:" + label, "utf8"));
  return {
    treatmentId,
    registryHash,
    engineCommit,
    qualificationInputsHash,
    fixtureId: "fixture-qualified",
    inputManifestHash: sha(Buffer.from("input-manifest")),
    renderHash: sha(Buffer.from("render")),
    outputProbe: {
      passed: verdict === "PASS",
      evidenceRefs: [evidence("output")],
      deliveryProfileHash: sha(Buffer.from("delivery-profile")),
      width: 1920,
      height: 1080,
      durationMs: 1250,
      frameRate: 30,
      videoCodec: "h264",
      pixelFormat: "yuv420p",
    },
    timingChecks: { passed: true, evidenceRefs: [evidence("timing")] },
    dataFidelityChecks: { passed: true, evidenceRefs: [evidence("data-fidelity")] },
    visualReview: { passed: visualPassed, evidenceRefs: [evidence("visual-review")] },
    performanceMetrics: { renderWallTimeMs: 20, peakMemoryBytes: 1024, evidenceRefs: [evidence("performance")] },
    knownLimitations: [],
    verdict,
    qualifiedAt: "2026-10-02T10:15:30Z",
  };
}

function qualifiedContext() {
  const qualified = treatment("qualified", {
    status: "enabled",
    requiredDataKinds: ["model"],
    rendererDependencies: [],
  });
  const registry = { schemaVersion: 1, treatments: [qualified] };
  const registryHash = computeRegistryHash(registry);
  const receipt = qualification({ registryHash });
  qualified.status = "qualified";
  qualified.qualificationRefs = [receiptRef(receipt)];
  const context = { registry, qualifications: [receipt], engineCommit, profileId: "test-profile", qualificationInputsHash };
  assert.equal(computeRegistryHash(registry), registryHash, "lifecycle status and receipt refs do not alter the treatment definition hash");
  return { context, receipt, registryHash };
}

const configured = JSON.parse(await readFile(path.join(root, "build/config/treatment_registry.json"), "utf8"));
assert.deepEqual(validateLegacyTreatmentRegistry(configured), [], "the existing treatment registry core still accepts the config");
assert.doesNotThrow(() => computeRegistryHash(configured));
const qualificationIndex = JSON.parse(await readFile(path.join(root, "build/qualification/treatments/index.json"), "utf8"));
assert.equal(qualificationIndex.schemaVersion, "TreatmentQualificationIndexV1");
assert.equal(qualificationIndex.registryHash, computeRegistryHash(configured));
assert.equal(qualificationIndex.treatmentCount, qualificationIndex.treatments.length);
assert.equal(qualificationIndex.treatmentCount, configured.treatments.length);
const publishedById = new Map(qualificationIndex.treatments.map(row => [row.treatmentId, row]));
for (const row of configured.treatments) {
  assert.ok(["enabled", "blocked", "deprecated", "qualified"].includes(row.status), row.id);
  assert.ok(Object.hasOwn(row, "requiredDataKinds"), `${row.id} has an explicit requiredDataKinds field`);
  assert.ok(row.requiredDataKinds === null || (Array.isArray(row.requiredDataKinds) && row.requiredDataKinds.every(value => typeof value === "string" && value.trim())), `${row.id} requiredDataKinds must be null or a string list`);
  assert.ok(Array.isArray(row.rendererDependencies), `${row.id} renderer dependencies are explicit`);
  assert.ok(Array.isArray(row.fallbackTreatmentIds), `${row.id} fallback ids are explicit`);
  const published = publishedById.get(row.id);
  assert.ok(published, `${row.id} has a published qualification row`);
  const receipt = JSON.parse(await readFile(path.join(root, published.receiptPath), "utf8"));
  assert.equal(sha(Buffer.from(canonical(receipt), "utf8")), published.receiptHash, `${row.id} receipt digest matches the published index`);
  if (row.status === "qualified") {
    assert.equal(published.verdict, "PASS", `${row.id} qualified status requires a PASS publication`);
    assert.equal(receipt.verdict, "PASS", `${row.id} qualified status requires a PASS receipt`);
    assert.ok(row.qualificationRefs.includes(published.receiptHash), `${row.id} qualification ref points at its published receipt`);
  }
}
for (const treatmentId of ["chart", "count-up"]) {
  assert.deepEqual(configured.treatments.find(row => row.id === treatmentId).requiredDataKinds, ["numeric-series"], `${treatmentId} declares its typed data requirement`);
}
const object3d = configured.treatments.find(row => row.id === "object-3d");
assert.equal(object3d.enabledByDefault, false);
assert.equal(object3d.status, "qualified", "object-3d reflects the published receipt-backed qualification");
assert.equal(publishedById.get("object-3d").verdict, "PASS");
assert.ok(object3d.qualificationRefs.includes(publishedById.get("object-3d").receiptHash));

const minimalRegistry = { schemaVersion: 1, treatments: [treatment("a"), treatment("b", { status: "blocked", enabledByDefault: false })] };
const reordered = structuredClone(minimalRegistry);
reordered.treatments[0] = Object.fromEntries(Object.entries(reordered.treatments[0]).reverse());
assert.equal(computeRegistryHash(reordered), computeRegistryHash(minimalRegistry), "object key order is canonicalized");

const lifecycleChanged = structuredClone(minimalRegistry);
lifecycleChanged.treatments[0].status = "deprecated";
lifecycleChanged.treatments[0].qualificationRefs = ["a".repeat(64)];
assert.equal(computeRegistryHash(lifecycleChanged), computeRegistryHash(minimalRegistry));
const definitionChanged = structuredClone(minimalRegistry);
definitionChanged.treatments[0].requiredDataKinds = ["scene"];
assert.notEqual(computeRegistryHash(definitionChanged), computeRegistryHash(minimalRegistry));

const fallbackRegistry = {
  schemaVersion: 1,
  treatments: [
    treatment("primary", { fallbackTreatmentIds: ["fallback"] }),
    treatment("fallback", { enabledByDefault: false, status: "blocked" }),
  ],
};
assert.match(computeRegistryHash(fallbackRegistry), /^[a-f0-9]{64}$/);
expectCode("SCHEMA_MISMATCH", () => computeRegistryHash({ schemaVersion: 1, treatments: [treatment("missing", { fallbackTreatmentIds: ["absent"] })] }));
expectCode("SCHEMA_MISMATCH", () => computeRegistryHash({
  schemaVersion: 1,
  treatments: [
    treatment("cycle-a", { fallbackTreatmentIds: ["cycle-b"] }),
    treatment("cycle-b", { fallbackTreatmentIds: ["cycle-a"] }),
  ],
}));

const { context, registryHash } = qualifiedContext();
const snapshot = buildCapabilitySnapshot(context);
assert.deepEqual(Object.keys(snapshot), ["schemaVersion", "registryHash", "engineCommit", "profileId", "treatments"]);
assert.equal(snapshot.registryHash, registryHash);
assert.equal(snapshot.profileId, "test-profile");
assert.deepEqual(Object.keys(snapshot.treatments[0]), ["id", "status", "qualificationRefs", "requiredDataKinds", "rendererDependencies", "fallbackTreatmentIds"]);
assert.equal(snapshot.treatments[0].status, "qualified");
assert.doesNotThrow(() => assertTreatmentAvailable(snapshot, "qualified", context));
assert.equal(validateCapabilitySnapshot(snapshot, context), true);

const enabledRegistry = { schemaVersion: 1, treatments: [treatment("enabled")] };
const enabledContext = { registry: enabledRegistry, qualifications: [], engineCommit, profileId: "test-profile", qualificationInputsHash };
const enabledSnapshot = buildCapabilitySnapshot(enabledContext);
assert.equal(enabledSnapshot.treatments[0].status, "enabled");
expectCode("CAPABILITY_UNAVAILABLE", () => assertTreatmentAvailable(enabledSnapshot, "enabled", enabledContext));

const missingQualification = structuredClone(context);
missingQualification.qualifications = [];
const blockedSnapshot = buildCapabilitySnapshot(missingQualification);
assert.equal(blockedSnapshot.treatments[0].status, "blocked", "missing qualification refs block a qualified registry row");
expectCode("CAPABILITY_UNAVAILABLE", () => assertTreatmentAvailable(blockedSnapshot, "qualified", missingQualification));

const failedReceipt = qualification({ registryHash, verdict: "FAIL" });
const failedRegistry = structuredClone(context.registry);
failedRegistry.treatments[0].qualificationRefs = [receiptRef(failedReceipt)];
const failedContext = { ...context, registry: failedRegistry, qualifications: [failedReceipt] };
const failedSnapshot = buildCapabilitySnapshot(failedContext);
assert.equal(failedSnapshot.treatments[0].status, "blocked");

const changedContext = { ...context, engineCommit: "2".repeat(40) };
expectCode("STALE_CHECKPOINT", () => validateCapabilitySnapshot(snapshot, changedContext));
const alteredSnapshot = structuredClone(snapshot);
alteredSnapshot.profileId = "other-profile";
expectCode("STALE_CHECKPOINT", () => validateCapabilitySnapshot(alteredSnapshot, context));
expectCode("CAPABILITY_UNAVAILABLE", () => assertTreatmentAvailable(snapshot, "unknown", context));

console.log("test_capability_registry: passed");
