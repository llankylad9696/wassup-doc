#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTreatmentRegistry } from "./lib/treatment_registry.mjs";
import { PARAMS_SCHEMA, TREATMENT_ID, render, validateParams } from "../treatments/object-3d.mjs";

const root = process.cwd();
const registry = loadTreatmentRegistry(root);
const registered = registry.treatments.find(row => row.id === TREATMENT_ID);
assert.ok(registered, "object-3d is registered");
const qualificationIndex = JSON.parse(fs.readFileSync(path.join(root, "build/qualification/treatments/index.json"), "utf8"));
const published = qualificationIndex.treatments.find(row => row.treatmentId === TREATMENT_ID);
assert.ok(published, "object-3d has a published qualification row");
const receipt = JSON.parse(fs.readFileSync(path.join(root, published.receiptPath), "utf8"));
assert.equal(published.verdict, "PASS", "object-3d has a published PASS receipt");
assert.equal(receipt.verdict, "PASS");
assert.equal(registered.status, "qualified", "object-3d status follows its independently reviewed receipt");
assert.equal(registered.enabledByDefault, false);
assert.ok(registered.qualificationRefs.includes(published.receiptHash));
assert.equal(registered.renderer.module, "build/treatments/object-3d.mjs");
assert.deepEqual(registered.paramsSchema, PARAMS_SCHEMA, "registry and renderer schemas stay aligned");
assert.equal(PARAMS_SCHEMA.additionalProperties, false);
assert.deepEqual(PARAMS_SCHEMA.required, ["variant"]);

const modelHash = "a".repeat(64);
const polyHaven = {
  mediaType: "model3d",
  file: "assets/models/fixture.glb",
  sha256: modelHash,
  provider: "polyhaven",
  providerAssetId: "fixture-model",
  sourceUrl: "https://dl.polyhaven.org/file/asset/fixture.glb",
  recordUrl: "https://polyhaven.com/a/fixture-model",
  creator: "Poly Haven",
  rights: { license: "CC0", commercialUse: true, attribution: "Poly Haven" },
};
const nasa = {
  ...polyHaven,
  provider: "nasa-3d",
  sourceUrl: "https://raw.githubusercontent.com/nasa/NASA-3D-Resources/master/fixture.glb",
  recordUrl: "https://github.com/nasa/NASA-3D-Resources/blob/master/fixture.glb",
  creator: "NASA",
  rights: {
    license: "NASA media usage guidelines / public domain",
    commercialUse: true,
    attribution: "NASA",
    endorsementRestriction: true,
  },
};

for (const media of [polyHaven, nasa]) {
  assert.deepEqual(validateParams({ variant: "turntable" }, { media }), { valid: true, errors: [] });
  const fragment = render({ params: { variant: "turntable" }, media, beat: { id: "source-fixture", durationSec: 4 } });
  assert.equal(fragment.assets[0].sha256, modelHash);
  assert.match(fragment.html, /data-object3d-source/);
  assert.ok(fragment.qa.expectText.some(value => value.startsWith("Source:")));
}

const nasaFragment = render({ params: { variant: "turntable" }, media: nasa, beat: { id: "nasa-fixture", durationSec: 4 } });
assert.match(nasaFragment.html, /NASA endorsement restricted/);
assert.ok(nasaFragment.qa.expectElements.includes("[data-rights-guard]"));

for (const media of [
  { ...polyHaven, mediaType: "image" },
  { ...polyHaven, sha256: "bad-hash" },
  { ...polyHaven, sourceUrl: "http://dl.polyhaven.org/file/asset/fixture.glb" },
  { ...polyHaven, rights: { license: "CC BY", commercialUse: true, attribution: "Poly Haven" } },
  { ...polyHaven, provider: "unknown-provider" },
  { ...nasa, rights: { license: "NASA media usage guidelines / public domain", commercialUse: true, attribution: "NASA" } },
]) {
  assert.equal(validateParams({ variant: "turntable" }, { media }).valid, false, "invalid source model metadata must fail closed");
}
assert.equal(validateParams({ variant: "turntable", modelSha256: "b".repeat(64) }, { media: polyHaven }).valid, false, "a mismatched parameter hash must fail closed");
assert.equal(validateParams({ variant: "turntable", modelFile: "https://example.com/model.glb", modelSha256: modelHash }, { media: null }).valid, false, "remote model bytes are not accepted as materialized local assets");
assert.equal(validateParams({ variant: "turntable", proceduralFallback: true }, { media: { provider: "nasa-3d" } }).valid, false, "a fallback cannot hide partial source metadata");

const fallback = { variant: "reveal", proceduralFallback: true, reconstruction: true, reconstructionLabel: "Illustrative reconstruction" };
assert.deepEqual(validateParams(fallback, { media: null }), { valid: true, errors: [] });
const fallbackFragment = render({ params: fallback, media: null, beat: { id: "procedural-fixture", durationSec: 4 } });
assert.match(fallbackFragment.html, /data-object3d-disclosure/);
assert.match(fallbackFragment.html, /Illustrative reconstruction/);
assert.match(fallbackFragment.html, /ProceduralIllustration/);
assert.deepEqual(fallbackFragment.assets, [], "procedural fallback carries no model bytes");
assert.ok(fallbackFragment.qa.expectElements.includes("[data-object3d-disclosure]"));
assert.throws(() => render({ params: { variant: "turntable" }, media: null }), /source model|proceduralFallback/i);
assert.throws(() => render({ params: { ...fallback, reconstructionLabel: undefined }, media: null }), /reconstructionLabel/i);

console.log("TREATMENT 3D SCHEMA PASS: source hashes, Poly Haven/NASA rights, disclosure, procedural fallback, and receipt-backed qualification verified");
