import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { assertTreatmentAvailable, buildCapabilitySnapshot, computeRegistryHash } from "./lib/capability_registry.mjs";

const engineCommit = "1".repeat(40);
const qualificationInputsHash = "f".repeat(64);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const canonical = value => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
};

function row(id, status, overrides = {}) {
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
    enabledByDefault: status === "enabled" || status === "qualified",
    status,
    qualificationRefs: status === "qualified" ? ["0".repeat(64)] : [],
    requiredDataKinds: status === "qualified" ? ["model"] : null,
    rendererDependencies: status === "qualified" ? [] : null,
    fallbackTreatmentIds: [],
    ...overrides,
  };
}

const qualified = row("qualified", "enabled");
qualified.requiredDataKinds = ["model"];
qualified.rendererDependencies = [];
const registry = {
  schemaVersion: 1,
  treatments: [
    row("blocked", "blocked"),
    row("deprecated", "deprecated"),
    row("object-3d", "blocked"),
    row("primary", "enabled", { fallbackTreatmentIds: ["qualified"] }),
    qualified,
  ],
};
const registryHash = computeRegistryHash(registry);
const evidence = label => sha(Buffer.from("evidence:" + label));
const receipt = {
  treatmentId: "qualified",
  registryHash,
  engineCommit,
  qualificationInputsHash,
  fixtureId: "profile-fixture",
  inputManifestHash: sha(Buffer.from("input")),
  renderHash: sha(Buffer.from("render")),
  outputProbe: {
    passed: true, evidenceRefs: [evidence("output")], deliveryProfileHash: sha(Buffer.from("delivery")),
    width: 1920, height: 1080, durationMs: 1000, frameRate: 30, videoCodec: "h264", pixelFormat: "yuv420p",
  },
  timingChecks: { passed: true, evidenceRefs: [evidence("timing")] },
  dataFidelityChecks: { passed: true, evidenceRefs: [evidence("data") ] },
  visualReview: { passed: true, evidenceRefs: [evidence("visual")] },
  performanceMetrics: { renderWallTimeMs: 5, peakMemoryBytes: 1024, evidenceRefs: [evidence("performance")] },
  knownLimitations: [],
  verdict: "PASS",
  qualifiedAt: "2026-10-02T12:00:00Z",
};
qualified.status = "qualified";
qualified.qualificationRefs = [sha(Buffer.from(canonical(receipt)))];
const context = { registry, qualifications: [receipt], engineCommit, profileId: "profile-test", qualificationInputsHash };
const snapshot = buildCapabilitySnapshot(context);

function assertEssentialTreatments(treatmentIds) {
  for (const treatmentId of treatmentIds) assertTreatmentAvailable(snapshot, treatmentId, context);
}

assert.doesNotThrow(() => assertEssentialTreatments(["qualified"]));
for (const unavailableId of ["primary", "blocked", "deprecated", "object-3d", "missing"]) {
  assert.throws(() => assertEssentialTreatments([unavailableId]), error => error.code === "CAPABILITY_UNAVAILABLE");
}
// The listed fallback remains explicit; it is never silently selected for an unqualified primary.
assert.throws(() => assertEssentialTreatments(["primary"]), error => error.code === "CAPABILITY_UNAVAILABLE");
assert.equal(snapshot.treatments.find(entry => entry.id === "object-3d").status, "blocked");

console.log("test_capability_profile_validation: passed");
