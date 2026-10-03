#!/usr/bin/env node
// The qualification index is complete only when every registry treatment has a current,
// content-addressed disposition. BLOCKED receipts are not qualification evidence.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeRegistryHash, validateTreatmentQualification } from "./lib/capability_registry.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const fileHash = relative => digest(fs.readFileSync(path.join(root, ...relative.split("/"))));
function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}
const hashObject = value => digest(Buffer.from(canonical(value), "utf8"));
const registry = JSON.parse(fs.readFileSync(path.join(root, "build/config/treatment_registry.json"), "utf8"));
const registryHash = computeRegistryHash(registry);
const indexPath = path.join(root, "plan/orders/W283/qualification_index.json");
const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));
const treatmentSchema = JSON.parse(fs.readFileSync(path.join(root, "build/schemas/TreatmentQualificationDispositionV1.schema.json"), "utf8"));
const indexSchema = JSON.parse(fs.readFileSync(path.join(root, "build/schemas/TreatmentQualificationIndexV1.schema.json"), "utf8"));
const qualificationSchema = JSON.parse(fs.readFileSync(path.join(root, "build/schemas/TreatmentQualificationV1.schema.json"), "utf8"));

assert.equal(index.schemaVersion, "TreatmentQualificationIndexV1");
assert.equal(index.registryHash, registryHash, "index must bind to the current registry definition");
assert.match(index.engineCommit, /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, "index must identify the engine revision inspected for these dispositions");
assert.equal(index.treatmentCount, 62, "W283 covers the complete sixty-two-treatment catalog");
assert.equal(index.treatments.length, index.treatmentCount);
assert.equal(indexSchema.additionalProperties, false);
assert.equal(treatmentSchema.additionalProperties, false);
assert.equal(qualificationSchema.additionalProperties, false);

const expectedIds = registry.treatments.map(row => row.id).sort();
const entries = [...index.treatments].sort((a, b) => a.treatmentId.localeCompare(b.treatmentId));
assert.deepEqual(entries.map(row => row.treatmentId), expectedIds, "index must have exact registry coverage with no duplicates");
for (const entry of entries) {
  assert.match(entry.receiptPath, /^plan\/orders\/W283\/receipts\/[a-z0-9-]+\.json$/);
  const receiptBytes = fs.readFileSync(path.join(root, ...entry.receiptPath.split("/")));
  assert.equal(digest(receiptBytes), entry.receiptHash, `${entry.treatmentId} receipt hash mismatch`);
  const receipt = JSON.parse(receiptBytes.toString("utf8"));
  const treatment = registry.treatments.find(row => row.id === entry.treatmentId);
  assert.equal(receipt.treatmentId, treatment.id);
  assert.equal(receipt.registryHash, registryHash);
  assert.equal(receipt.engineCommit, index.engineCommit);
  assert.equal(entry.verdict, receipt.verdict);
  if (receipt.outputProbe) {
    assert.equal(entry.verdict, "PASS");
    assert.equal(treatment.status, "qualified");
    validateTreatmentQualification(receipt, {treatmentId: treatment.id, registryHash, engineCommit: index.engineCommit});
    assert.deepEqual(treatment.qualificationRefs, [hashObject(receipt)], `${treatment.id} registry ref must bind its qualification`);
  } else {
    assert.equal(receipt.schemaVersion, "TreatmentQualificationDispositionV1");
    const rendererPath = treatment.renderer.module.split("#")[0];
    assert.equal(receipt.family, treatment.family || treatment.qaProfile);
    assert.equal(receipt.rendererPath, rendererPath);
    assert.equal(receipt.rendererHash, fileHash(rendererPath));
    assert.equal(receipt.toolHashes.renderFixture, fileHash("build/tools/render_treatment_fixture.mjs"));
    assert.equal(receipt.toolHashes.capabilityRegistry, fileHash("build/tools/lib/capability_registry.mjs"));
    assert.equal(receipt.fixtureHash.length, 64);
    assert.ok(receipt.reason.startsWith("BLOCKED:") || receipt.reason.startsWith("DEPRECATED:") || /GPU fixture render and independent post-render visual review are pending director integration\./.test(receipt.reason));
    assert.ok(receipt.knownLimitations.length > 0);
    if (entry.verdict === "BLOCKED") {
      if (receipt.reason.startsWith("BLOCKED:")) {
        assert.equal(treatment.status, "blocked");
        assert.deepEqual(treatment.qualificationRefs, []);
      } else {
        assert.ok(["enabled", "blocked"].includes(treatment.status), `${treatment.id} legacy disposition status is recognized`);
      }
    }
  }
}

for (const treatment of registry.treatments.filter(row => row.status !== "deprecated")) {
  const row = entries.find(entry => entry.treatmentId === treatment.id);
  assert.ok(["PASS", "BLOCKED", "DEPRECATED"].includes(row.verdict), `${treatment.id} must have a qualified or typed blocked disposition`);
}

console.log(`test_all_treatment_qualification: ${index.treatmentCount} registry treatments have hash-bound dispositions`);
