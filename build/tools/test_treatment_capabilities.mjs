#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {
  buildTreatmentCapabilityDeclarations,
  computeRendererDependencies,
  deriveRequiredDataKinds,
  rewriteTreatmentCapabilityRegistry,
} from "./declare_treatment_capabilities.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const registryPath = path.join(root, "build/config/treatment_registry.json");
const registryBytes = fs.readFileSync(registryPath);
const registry = JSON.parse(registryBytes);
const declared = buildTreatmentCapabilityDeclarations(registry, {root});
assert.equal(declared.treatments.length, registry.treatments.length);
assert.equal(declared.treatments.length, 62);

const stripCapabilities = value => ({
  ...value,
  treatments: value.treatments.map(({requiredDataKinds, rendererDependencies, ...treatment}) => treatment),
});
assert.deepEqual(stripCapabilities(declared), stripCapabilities(registry), "only the two declared capability fields may change");
for (const treatment of declared.treatments) {
  assert.ok(Array.isArray(treatment.requiredDataKinds) && treatment.requiredDataKinds.length > 0, `${treatment.id} must declare at least one data kind`);
  assert.deepEqual(treatment.requiredDataKinds, [...new Set(treatment.requiredDataKinds)].sort(), `${treatment.id} data kinds must be sorted and unique`);
  assert.ok(Array.isArray(treatment.rendererDependencies), `${treatment.id} renderer dependencies must be an array`);
  assert.deepEqual(treatment.rendererDependencies, [...treatment.rendererDependencies].sort((a, b) => a.rendererId.localeCompare(b.rendererId)), `${treatment.id} dependencies must be sorted`);
  assert.equal(new Set(treatment.rendererDependencies.map(row => row.rendererId)).size, treatment.rendererDependencies.length, `${treatment.id} dependencies must be unique`);
  for (const dependency of treatment.rendererDependencies) {
    assert.match(dependency.manifestHash, /^[a-f0-9]{64}$/);
    assert.deepEqual(dependency, computeRendererDependencies(treatment, {root}).find(row => row.rendererId === dependency.rendererId));
  }
  assert.deepEqual(treatment.requiredDataKinds, deriveRequiredDataKinds(treatment));
}

// before-after-wipe and comparison-split take paired states, not a numeric series (treatment override table).
const dataViz = declared.treatments.filter(treatment => treatment.family === "data-viz" && !["before-after-wipe", "comparison-split"].includes(treatment.id));
assert.equal(dataViz.length, 8);
assert.ok(dataViz.every(treatment => treatment.requiredDataKinds.includes("numeric-series")), "existing numeric-series declarations must be retained");
const existingNumericSeriesIds = ["chart", "stat-callout", "decline-chart", "count-up", "number-wheel", "split-flap-board", "mk-line-graph", "animated-bar-chart"];
for (const id of existingNumericSeriesIds) {
  assert.ok(declared.treatments.find(treatment => treatment.id === id)?.requiredDataKinds.includes("numeric-series"), `${id} must retain its existing numeric-series declaration`);
}
assert.deepEqual(declared.treatments.find(treatment => treatment.id === "object-3d").rendererDependencies.map(row => row.rendererId), ["hyperframes", "three"]);
assert.ok(declared.treatments.filter(treatment => treatment.id.startsWith("map-") || treatment.id.startsWith("globe-")).every(treatment => treatment.rendererDependencies.some(row => row.rendererId === "maplibre-gl")));

const tempRoot = makeTestTempDir("treatment-capabilities-");
try {
  fs.mkdirSync(path.join(tempRoot, "build/config"), {recursive: true});
  fs.copyFileSync(registryPath, path.join(tempRoot, "build/config/treatment_registry.json"));
  fs.copyFileSync(path.join(root, "package-lock.json"), path.join(tempRoot, "package-lock.json"));
  fs.copyFileSync(path.join(root, "hyperframes.lock.json"), path.join(tempRoot, "hyperframes.lock.json"));
  for (const treatment of registry.treatments) {
    const relative = treatment.renderer.module.split("#", 1)[0];
    const source = path.join(root, ...relative.split("/"));
    const target = path.join(tempRoot, ...relative.split("/"));
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(source, target);
  }
  for (const relative of ["build/treatments/map-common.mjs", "build/treatments/catalog_adopted.mjs"]) {
    const target = path.join(tempRoot, ...relative.split("/"));
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(path.join(root, ...relative.split("/")), target);
  }
  rewriteTreatmentCapabilityRegistry({root: tempRoot});
  const first = fs.readFileSync(path.join(tempRoot, "build/config/treatment_registry.json"));
  const second = rewriteTreatmentCapabilityRegistry({root: tempRoot});
  assert.equal(second.changed, false, "second tool run must be a no-op");
  assert.deepEqual(fs.readFileSync(path.join(tempRoot, "build/config/treatment_registry.json")), first, "second tool run must preserve identical bytes");
} finally {
  removeTempDirSafe(tempRoot);
}

process.stdout.write(`treatment capability declarations passed for ${declared.treatments.length} treatments\n`);
