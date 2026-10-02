import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildTreatmentFixtureComposition, buildQualificationReceipt } from "./render_treatment_fixture.mjs";
import { validateTreatmentQualification } from "./lib/capability_registry.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const registry = JSON.parse(fs.readFileSync(path.join(root, "build/config/treatment_registry.json"), "utf8"));
const fixture = {
  registryHash: "a".repeat(64), engineCommit: "b".repeat(40), fixtureId: "fixture-treatment-v1",
  inputManifestHash: "c".repeat(64), qualifiedAt: "2026-10-02T00:00:00Z",
  timingChecks: {passed: true, evidenceRefs: ["2".repeat(64)]}, dataFidelityChecks: {passed: true, evidenceRefs: ["3".repeat(64)]},
};
const render = {
  passed: true, gpu: true, renderHash: "d".repeat(64), deliveryProfileHash: "e".repeat(64), width: 1920, height: 1080,
  durationMs: 2000, frameRate: 25, videoCodec: "h264", pixelFormat: "yuv420p", renderWallTimeMs: 1200,
  peakMemoryBytes: 1024, performanceEvidenceHash: "f".repeat(64),
};
const humanReview = {passed: true, evidenceRefs: ["1".repeat(64)]};
const receipt = buildQualificationReceipt({treatmentId: "fixture-example", fixture, render, review: humanReview});
assert.deepEqual(buildQualificationReceipt({treatmentId: "fixture-example", fixture, render, review: humanReview}), receipt, "receipt must be deterministic for identical bound evidence");
assert.equal(receipt.verdict, "PASS");
assert.equal(validateTreatmentQualification(receipt, {treatmentId: receipt.treatmentId, registryHash: fixture.registryHash, engineCommit: fixture.engineCommit}), receipt);

const observerOnly = buildQualificationReceipt({treatmentId: "fixture-example", fixture, render, review: {...humanReview, mayAccept: false}});
assert.equal(observerOnly.visualReview.passed, false, "non-accepting observer evidence cannot qualify a treatment");
assert.equal(observerOnly.verdict, "FAIL", "pixel and structural checks alone cannot qualify a treatment");
assert.throws(() => buildQualificationReceipt({treatmentId: "fixture-example", fixture: {...fixture, inputManifestHash: "stale"}, render, review: humanReview}), /inputManifestHash/);
const cpuRender = buildQualificationReceipt({treatmentId: "fixture-example", fixture, render: {...render, gpu: false}, review: humanReview});
assert.equal(cpuRender.outputProbe.passed, false, "a non-GPU render must fail its output probe");
assert.equal(cpuRender.verdict, "FAIL");

// Preserve the established synthetic fixture builder contract without starting a renderer here.
assert.equal(typeof buildTreatmentFixtureComposition, "function");

const allReceipts = registry.treatments.map(treatment => buildQualificationReceipt({treatmentId: treatment.id, fixture, render, review: humanReview}));
assert.deepEqual([...new Set(allReceipts.map(row => row.treatmentId))].sort(), registry.treatments.map(row => row.id).sort(), "receipt IDs must exactly cover registry IDs");
console.log("test_treatment_qualification: PASS");
