import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeRegistryHash } from "./lib/capability_registry.mjs";
import { loadTreatmentRegistry } from "./lib/treatment_registry.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const registry = JSON.parse(fs.readFileSync(path.join(root, "build/config/treatment_registry.json"), "utf8"));
const catalog = JSON.parse(fs.readFileSync(path.join(root, "build/config/hyperframes_catalog_adopted.json"), "utf8"));
const coverage = JSON.parse(fs.readFileSync(path.join(root, "plan/orders/W277/receipts/qualification_coverage.json"), "utf8"));
const adoptedFromRegistry = registry.treatments.filter(row => row.renderer?.module === "build/treatments/catalog_adopted.mjs#createCatalogAdoptedRenderer").map(row => row.id).sort();
const adoptedFromFixture = catalog.items.map(row => row.id).sort();
assert.equal(adoptedFromRegistry.length, 46, "current registry-derived catalog-adopted population changed");
assert.deepEqual(adoptedFromFixture, adoptedFromRegistry, "catalog fixture IDs must exactly cover registry-adopted treatments");
assert.equal(new Set(adoptedFromFixture).size, adoptedFromFixture.length, "catalog fixture IDs must be unique");
assert.deepEqual(coverage.treatments.map(row => row.treatmentId).sort(), registry.treatments.map(row => row.id).sort(), "every registry ID must have a qualification receipt or an explicit blocked/deprecated outcome");
assert.equal(coverage.registryHash, computeRegistryHash(loadTreatmentRegistry(root)), "coverage ledger must bind the current treatment registry");
assert.equal(new Set(coverage.treatments.map(row => row.treatmentId)).size, coverage.treatments.length, "coverage outcomes must be unique");
assert(coverage.treatments.every(row => row.outcome === "BLOCKED" || row.outcome === "DEPRECATED" || row.outcome === "RECEIPT"), "coverage outcomes must be explicit");
assert.equal(coverage.treatments.filter(row => adoptedFromRegistry.includes(row.treatmentId) && row.outcome === "BLOCKED").length, adoptedFromRegistry.length, "catalog-adopted treatments stay blocked until integration review evidence exists");

const fixtureSource = fs.readFileSync(path.join(root, "build/tools/render_catalog_adopted_fixture.mjs"), "utf8");
assert.match(fixtureSource, /renderHyperFramesGpu\(/, "catalog fixture must use the GPU render wrapper");
const gpuWrapper = fs.readFileSync(path.join(root, "build/tools/lib/hyperframes_render_wrapper.mjs"), "utf8");
assert.match(gpuWrapper, /--gpu/, "all HyperFrames render invocations must include --gpu");
console.log("test_catalog_adopted_qualification: PASS");
