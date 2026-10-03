import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { buildTreatmentFixtureComposition, buildQualificationReceipt } from "../render_treatment_fixture.mjs";
import { assertTreatmentAvailable, buildCapabilitySnapshot, computeRegistryHash, validateCapabilitySnapshot, validateTreatmentQualification } from "../lib/capability_registry.mjs";
import { assertFixtureEpisode, FIXTURE_RANGE_LABEL } from "../lib/fixture_episode.mjs";
import { buildTreatmentQualificationPublication } from "../publish_treatment_qualification.mjs";
import { qualificationInputsHash } from "../lib/qualification_identity.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const registry = JSON.parse(fs.readFileSync(path.join(root, "build/config/treatment_registry.json"), "utf8"));
const fixture = {
  registryHash: "a".repeat(64), engineCommit: "b".repeat(40), qualificationInputsHash: qualificationInputsHash(root), fixtureId: "fixture-treatment-v1",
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
assert.equal(validateTreatmentQualification(receipt, {treatmentId: receipt.treatmentId, registryHash: fixture.registryHash, qualificationInputsHash: fixture.qualificationInputsHash}), receipt);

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

// Recorded summary fixtures exercise the publisher without launching HyperFrames, FFprobe, or S27.
const fixtureEpisode = FIXTURE_RANGE_LABEL.split("-")[0];
assert.equal(assertFixtureEpisode(fixtureEpisode, "build recorded qualification fixtures"), fixtureEpisode);
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const hashObject = value => digest(Buffer.from(canonical(value), "utf8"));
function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}
const treatmentSummary = JSON.parse(fs.readFileSync(path.join(root, "build/tools/fixtures/treatment-qualification/treatment-summary.json"), "utf8"));
const catalogSummary = JSON.parse(fs.readFileSync(path.join(root, "build/tools/fixtures/treatment-qualification/catalog-summary.json"), "utf8"));
const registryHash = computeRegistryHash(registry);
const testEngineCommit = "a".repeat(40);
treatmentSummary.registryHash = registryHash;
treatmentSummary.producerHash = digest(fs.readFileSync(path.join(root, "build/tools/render_treatment_fixture.mjs")));
treatmentSummary.engineCommit = testEngineCommit;
catalogSummary.registryHash = registryHash;
catalogSummary.producerHash = digest(fs.readFileSync(path.join(root, "build/tools/render_catalog_adopted_fixture.mjs")));
catalogSummary.engineCommit = testEngineCommit;
const outputProbe = {
  passed: true,
  width: 1920,
  height: 1080,
  durationMs: 1000,
  frameRate: 25,
  videoCodec: "h264",
  pixelFormat: "yuv420p",
  deliveryProfileHash: "e".repeat(64),
  evidenceRefs: ["f".repeat(64)],
};
const signatureEssentials = ["object-3d", "map-route", "chart", "count-up", "tracked-annotation", "comparison"];
const currentPublication = buildTreatmentQualificationPublication({root, registry, treatmentSummary, catalogSummary, engineCommit: testEngineCommit, outputProbe});
assert.equal(currentPublication.index.treatmentCount, registry.treatments.length, "publisher must emit one current disposition per treatment");
for (const treatmentId of signatureEssentials) {
  const entry = currentPublication.index.treatments.find(row => row.treatmentId === treatmentId);
  assert.equal(entry.verdict, "BLOCKED", `${treatmentId} must remain blocked while capability metadata is undeclared`);
  assert.match(JSON.parse(currentPublication.receiptFiles.get(entry.receiptPath)).reason, /CAPABILITY_METADATA_UNDECLARED/);
}

// The positive path is exercised with an explicit metadata fixture. The real registry still lacks
// these declarations for the Titanic Works essentials, so the publisher must not invent them.
const qualifiedRegistry = structuredClone(registry);
for (const treatmentId of signatureEssentials) {
  const row = qualifiedRegistry.treatments.find(candidate => candidate.id === treatmentId);
  if (row.requiredDataKinds === null) row.requiredDataKinds = [];
  if (row.rendererDependencies === null) row.rendererDependencies = [];
}
const qualifiedRegistryHash = computeRegistryHash(qualifiedRegistry);
const qualifiedTreatmentSummary = {...treatmentSummary, registryHash: qualifiedRegistryHash};
const qualifiedCatalogSummary = {...catalogSummary, registryHash: qualifiedRegistryHash};
const publication = buildTreatmentQualificationPublication({root, registry: qualifiedRegistry, treatmentSummary: qualifiedTreatmentSummary, catalogSummary: qualifiedCatalogSummary, engineCommit: testEngineCommit, outputProbe});
assert.equal(publication.index.treatmentCount, qualifiedRegistry.treatments.length, "publisher must emit one current disposition per treatment");
const publishedQualifications = [];
for (const treatmentId of signatureEssentials) {
  const treatment = publication.registry.treatments.find(row => row.id === treatmentId);
  const entry = publication.index.treatments.find(row => row.treatmentId === treatmentId);
  assert.equal(treatment.status, "qualified", `${treatmentId} should qualify when its pixels, S27 row, and output probe pass`);
  assert.equal(entry.verdict, "PASS");
  const receipt = JSON.parse(publication.receiptFiles.get(entry.receiptPath));
  assert.equal(receipt.verdict, "PASS");
  assert.equal(validateTreatmentQualification(receipt, {treatmentId, registryHash: qualifiedRegistryHash, qualificationInputsHash: publication.index.qualificationInputsHash}), receipt);
  assert.deepEqual(treatment.qualificationRefs, [hashObject(receipt)], "registry ref must content-address the qualification receipt");
  publishedQualifications.push(receipt);
}
const capabilityContext = {registry: publication.registry, qualifications: publishedQualifications, engineCommit: publication.engineCommit, qualificationInputsHash: publication.index.qualificationInputsHash, profileId: "w313-recorded-fixture"};
const capabilitySnapshot = buildCapabilitySnapshot(capabilityContext);
assert.equal(validateCapabilitySnapshot(capabilitySnapshot, capabilityContext), true);
for (const treatmentId of signatureEssentials) assert.equal(assertTreatmentAvailable(capabilitySnapshot, treatmentId, capabilityContext).id, treatmentId);
const blockedEntry = publication.index.treatments.find(row => row.treatmentId === "still-motion");
assert.equal(blockedEntry.verdict, "BLOCKED", "pixel failures must remain typed as blocked");
assert.match(JSON.parse(publication.receiptFiles.get(blockedEntry.receiptPath)).reason, /PIXEL_CHECKS_FAILED/);

const noProbePublication = buildTreatmentQualificationPublication({
  root, registry, treatmentSummary, catalogSummary, engineCommit: testEngineCommit,
  outputProbe: {passed: false, code: "OUTPUT_PROBE_FAILED"},
});
assert.equal(noProbePublication.index.treatments.find(row => row.treatmentId === "object-3d").verdict, "BLOCKED", "a missing output probe must block otherwise passing treatments");
assert.throws(() => buildTreatmentQualificationPublication({
  root, registry, treatmentSummary: {...treatmentSummary, registryHash: "0".repeat(64)}, catalogSummary, engineCommit: testEngineCommit, outputProbe,
}), /summary identity or evidence is incomplete or stale/, "stale summary identity must fail closed");
console.log("test_treatment_qualification: PASS");
