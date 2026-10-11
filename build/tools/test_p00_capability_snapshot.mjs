import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {produceP00} from "./p00_bind_qualify.mjs";
import {classifyPFailure} from "./lib/p_stage_runtime.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";
import {
  assertTreatmentAvailable,
  buildCapabilitySnapshot,
  computeRegistryHash,
  validateCapabilitySnapshot,
} from "./lib/capability_registry.mjs";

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

function qualification(registryHash) {
  const evidence = label => sha(Buffer.from("evidence:" + label));
  return {
    treatmentId: "qualified",
    registryHash,
    engineCommit,
    qualificationInputsHash,
    fixtureId: "p00-fixture",
    inputManifestHash: sha(Buffer.from("input")),
    renderHash: sha(Buffer.from("render")),
    outputProbe: {
      passed: true, evidenceRefs: [evidence("output")], deliveryProfileHash: sha(Buffer.from("delivery")),
      width: 1920, height: 1080, durationMs: 1000, frameRate: 30, videoCodec: "h264", pixelFormat: "yuv420p",
    },
    timingChecks: { passed: true, evidenceRefs: [evidence("timing")] },
    dataFidelityChecks: { passed: true, evidenceRefs: [evidence("data") ] },
    visualReview: { passed: true, evidenceRefs: [evidence("visual")] },
    performanceMetrics: { renderWallTimeMs: 10, peakMemoryBytes: 2048, evidenceRefs: [evidence("performance")] },
    knownLimitations: [],
    verdict: "PASS",
    qualifiedAt: "2026-10-02T12:00:00Z",
  };
}

const qualifiedRow = row("qualified", "enabled");
qualifiedRow.requiredDataKinds = ["model"];
qualifiedRow.rendererDependencies = [];
const registry = { schemaVersion: 1, treatments: [qualifiedRow] };
const registryHash = computeRegistryHash(registry);
const receipt = qualification(registryHash);
qualifiedRow.status = "qualified";
qualifiedRow.qualificationRefs = [sha(Buffer.from(canonical(receipt)))];
const context = { registry, qualifications: [receipt], engineCommit, profileId: "p00-profile", qualificationInputsHash };
const snapshot = buildCapabilitySnapshot(context);
const serialized = JSON.parse(JSON.stringify(snapshot));
assert.equal(validateCapabilitySnapshot(serialized, context), true);
assert.equal(assertTreatmentAvailable(serialized, "qualified", context).status, "qualified");

const changedProfile = { ...context, profileId: "other-profile" };
assert.throws(() => validateCapabilitySnapshot(snapshot, changedProfile), error => error.code === "STALE_CHECKPOINT");
const changedDefinition = { ...context, registry: structuredClone(registry) };
changedDefinition.registry.treatments[0].requiredDataKinds = ["model", "scene"];
assert.throws(() => validateCapabilitySnapshot(snapshot, changedDefinition), error => error.code === "STALE_CHECKPOINT");

const missingReceipt = { ...context, qualifications: [] };
const blocked = buildCapabilitySnapshot(missingReceipt);
assert.equal(blocked.treatments[0].status, "blocked");
assert.throws(() => assertTreatmentAvailable(blocked, "qualified", missingReceipt), error => error.code === "CAPABILITY_UNAVAILABLE");

const staleRoot=makeTestTempDir("p00-stale-profile-");
try {
  let staleError;
  try { await produceP00({root:staleRoot,profile:{registrySnapshotHash:"0".repeat(64)},capabilitySnapshot:snapshot}); }
  catch(error) { staleError=error; }
  assert.equal(staleError?.code,"STALE_CHECKPOINT");
  assert.equal(staleError?.action,"PAUSE_CHECKPOINT");
  assert.equal(staleError?.retryable,false);
  assert.match(staleError.message,/registrySnapshotHash/);
  assert.match(staleError.message,/plan\/tools\/refresh_profile_binding\.mjs/);
  const classified=classifyPFailure({error:staleError});
  assert.equal(classified.status,"BLOCKED");
  assert.equal(classified.error.code,"STALE_CHECKPOINT");
  assert.equal(classified.error.action,"PAUSE_CHECKPOINT");
  const errorSchema=JSON.parse(fs.readFileSync(new URL("../schemas/CommonErrorV1.schema.json",import.meta.url),"utf8"));
  assert.deepEqual(validateJsonSchema(classified.error,errorSchema),[],"the typed pause must fit the persisted error schema");
  assert.equal(fs.existsSync(path.join(staleRoot,"build/runtime/pipeline")),false,"stale binding cannot write a P00 receipt or COMPLETE result");
} finally { removeTempDirSafe(staleRoot); }

console.log("test_p00_capability_snapshot: passed");
