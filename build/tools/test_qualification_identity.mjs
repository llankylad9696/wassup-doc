import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {computeRegistryHash, buildCapabilitySnapshot} from "./lib/capability_registry.mjs";
import {loadTreatmentQualifications, QUALIFICATION_INPUT_PATHS, qualificationInputsHash} from "./lib/qualification_identity.mjs";

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "qualification-identity-"));
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : value && typeof value === "object" ?
  `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}` : JSON.stringify(value);
const writeJson = (relative, value) => {
  const target = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`);
};
const copyTree = (from, to) => {
  if (!fs.existsSync(from)) return;
  fs.cpSync(from, to, {recursive: true, dereference: false});
};

try {
  for (const relative of QUALIFICATION_INPUT_PATHS) {
    if (relative === "build/treatments/**") continue;
    const from = path.join(sourceRoot, ...relative.split("/"));
    const to = path.join(root, ...relative.split("/"));
    fs.mkdirSync(path.dirname(to), {recursive: true});
    fs.copyFileSync(from, to);
  }
  const registrySource = path.join(sourceRoot, "build/config/treatment_registry.json");
  fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
  fs.copyFileSync(registrySource, path.join(root, "build/config/treatment_registry.json"));
  copyTree(path.join(sourceRoot, "build/treatments"), path.join(root, "build/treatments"));

  const beforeUnrelatedChange = qualificationInputsHash(root);
  fs.mkdirSync(path.join(root, "docs"), {recursive: true});
  fs.writeFileSync(path.join(root, "docs/unrelated.md"), "unrelated commit content\n");
  assert.equal(qualificationInputsHash(root), beforeUnrelatedChange, "unrelated files do not change qualification identity");

  const treatment = {
    id: "fixture-treatment", serves: ["fixture"], assetClasses: ["image"], paramsSchema: {type: "object", properties: {}},
    rightsPolicy: "fixture", qaProfile: "fixture", costClass: "low", hardwareClass: "cpu-light",
    renderer: {kind: "inline", module: "build/tools/lib/test_renderer.mjs"}, enabledByDefault: true,
    status: "qualified", qualificationRefs: ["0".repeat(64)], requiredDataKinds: [], rendererDependencies: [], fallbackTreatmentIds: [],
  };
  const registry = {schemaVersion: 1, treatments: [treatment]};
  const registryHash = computeRegistryHash(registry);
  writeJson("build/config/treatment_registry.json", registry);
  const inputsHash = qualificationInputsHash(root);
  const evidence = label => sha(Buffer.from(label));
  const receipt = {
    treatmentId: treatment.id, registryHash, engineCommit: "a".repeat(40), qualificationInputsHash: inputsHash,
    fixtureId: "fixture", inputManifestHash: evidence("input"), renderHash: evidence("render"),
    outputProbe: {passed: true, evidenceRefs: [evidence("output")], deliveryProfileHash: evidence("delivery"), width: 1920, height: 1080, durationMs: 1000, frameRate: 30, videoCodec: "h264", pixelFormat: "yuv420p"},
    timingChecks: {passed: true, evidenceRefs: [evidence("timing")]},
    dataFidelityChecks: {passed: true, evidenceRefs: [evidence("data")]},
    visualReview: {passed: true, evidenceRefs: [evidence("visual")]},
    performanceMetrics: {renderWallTimeMs: 1, peakMemoryBytes: 1, evidenceRefs: [evidence("performance")]},
    knownLimitations: [], verdict: "PASS", qualifiedAt: "2026-10-03T12:00:00Z",
  };
  const ref = sha(Buffer.from(canonical(receipt)));
  treatment.qualificationRefs = [ref];
  const receiptBytes = Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`);
  const receiptPath = path.join(root, "build/qualification/treatments/receipts/fixture-treatment.json");
  fs.mkdirSync(path.dirname(receiptPath), {recursive: true});
  fs.writeFileSync(receiptPath, receiptBytes);
  writeJson("build/qualification/treatments/index.json", {
    schemaVersion: "TreatmentQualificationIndexV1", registryHash, engineCommit: receipt.engineCommit,
    qualificationInputsHash: inputsHash, treatmentCount: 1,
    treatments: [{treatmentId: treatment.id, family: "fixture", receiptPath: "build/qualification/treatments/receipts/fixture-treatment.json", receiptHash: ref, verdict: "PASS"}],
  });

  const qualifications = loadTreatmentQualifications({root, registry});
  const engineCommit = "b".repeat(40);
  const context = {registry, qualifications, engineCommit, profileId: "fixture-profile", qualificationInputsHash: inputsHash};
  assert.equal(buildCapabilitySnapshot(context).treatments[0].status, "qualified", "P00 inputs resolve a digest-verified receipt");

  fs.appendFileSync(path.join(root, "build/tools/render_treatment_fixture.mjs"), "\n// renderer input changed\n");
  const staleHash = qualificationInputsHash(root);
  assert.notEqual(staleHash, inputsHash, "renderer input changes invalidate qualification identity");
  const staleContext = {...context, qualifications: loadTreatmentQualifications({root, registry}), qualificationInputsHash: staleHash};
  assert.deepEqual(staleContext.qualifications, [], "stale index is not loaded");
  assert.equal(buildCapabilitySnapshot(staleContext).treatments[0].status, "blocked", "stale qualification fails closed");
  // The committed engine's own treatment qualifications must match its current qualification inputs: an edit to a qualification
  // input (e.g. a helper added to treatment_registry.mjs, 2026-10-18) silently unqualified every treatment and blocked P03.
  if (fs.existsSync(path.join(sourceRoot, "build/qualification/treatments/index.json"))) {
    const sourceRegistry = JSON.parse(fs.readFileSync(path.join(sourceRoot, "build/config/treatment_registry.json"), "utf8"));
    const index = JSON.parse(fs.readFileSync(path.join(sourceRoot, "build/qualification/treatments/index.json"), "utf8"));
    assert.equal(index.qualificationInputsHash, qualificationInputsHash(sourceRoot), `committed treatment qualifications are stale: a qualification input (${QUALIFICATION_INPUT_PATHS.join(", ")}) changed without re-qualification - move non-render code out of those files or re-qualify`);
    assert.equal(loadTreatmentQualifications({root: sourceRoot, registry: sourceRegistry}).length, index.treatments.length, "every committed treatment qualification loads against the current engine");
  }
  console.log("test_qualification_identity: PASS");
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
