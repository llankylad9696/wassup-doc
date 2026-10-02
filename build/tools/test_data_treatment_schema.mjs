import assert from "node:assert/strict";
import fs from "node:fs";
import { validateDataTreatmentParams } from "../treatments/data_treatment_params.mjs";
import { validateCatalogAdoptedParams } from "../treatments/catalog_adopted.mjs";
import { validateParams as validateChart } from "../treatments/chart.mjs";
import { validateParams as validateStatCallout } from "../treatments/stat-callout.mjs";

const schema = JSON.parse(fs.readFileSync(new URL("../schemas/DataTreatmentParamsV1.schema.json", import.meta.url), "utf8"));
const registry = JSON.parse(fs.readFileSync(new URL("../config/treatment_registry.json", import.meta.url), "utf8"));
assert.equal(schema.$id, "DataTreatmentParamsV1");
for (const field of ["source", "claimId", "locale", "numberFormat", "durationSec", "easing", "missingDataPolicy"]) assert.ok(schema.required.includes(field), `${field} must be required`);
assert.deepEqual(schema.properties.missingDataPolicy.enum, ["error"], "missing numeric values fail closed");
for (const id of ["count-up", "animated-bar-chart", "mk-line-graph", "decline-chart", "number-wheel", "split-flap-board", "chart", "stat-callout"]) {
  const row = registry.treatments.find(treatment => treatment.id === id);
  assert.deepEqual(row?.requiredDataKinds, ["numeric-series"], `${id} must declare its data capability`);
}

const source = { sourceId: "source-census-2024", citation: "Official census table, row 14", sha256: "a".repeat(64) };
const shared = { source, claimId: "claim-population", unit: "people", locale: "en-GB", numberFormat: { maximumFractionDigits: 2, minimumFractionDigits: 2 }, durationSec: 4, easing: "power1.out", missingDataPolicy: "error" };
assert.deepEqual(validateDataTreatmentParams("count-up", { ...shared, value: 0 }), { valid: true, errors: [] });
assert.ok(validateDataTreatmentParams("count-up", { ...shared, value: 5, source: undefined }).errors.some(error => error.includes("source")));
assert.ok(validateDataTreatmentParams("count-up", { ...shared, value: 5, claimId: undefined }).errors.some(error => error.includes("claimId")));
assert.ok(validateDataTreatmentParams("count-up", { ...shared, value: 5, durationSec: 31 }).errors.some(error => error.includes("durationSec")));
assert.ok(validateDataTreatmentParams("count-up", { ...shared, value: 5, easing: "custom()" }).errors.some(error => error.includes("easing")));
assert.ok(validateDataTreatmentParams("count-up", { ...shared, value: 5, missingDataPolicy: "invent" }).errors.some(error => error.includes("missingDataPolicy")));
assert.ok(validateDataTreatmentParams("count-up", { ...shared, value: 5, numberFormat: { minimumFractionDigits: 4, maximumFractionDigits: 2 } }).errors.some(error => error.includes("cannot exceed")));

const rows = [
  { label: "First", value: 0, unit: "people", sourceId: source.sourceId, claimId: "claim-population" },
  { label: "Second", value: -1234.5, unit: "people", sourceId: source.sourceId, claimId: "claim-population" },
];
assert.deepEqual(validateDataTreatmentParams("animated-bar-chart", { ...shared, rows }), { valid: true, errors: [] });
assert.ok(validateDataTreatmentParams("animated-bar-chart", { ...shared, rows: [{ ...rows[0], sourceId: undefined }, rows[1]] }).errors.some(error => error.includes("sourceId")));

const catalogValid = validateCatalogAdoptedParams("count-up", { ...shared, title: "People", value: 0 });
assert.equal(catalogValid.valid, true, catalogValid.errors.join("; "));
const chart = { ...shared, variant: "bar", title: "People", series: rows };
assert.equal(validateChart(chart).valid, true, validateChart(chart).errors.join("; "));
const callout = { variant: "number", value: 1234.5, unit: "people", locale: "en-GB", sourceEvidence: source, claimId: "claim-population", durationSec: 4, easing: "power1.out", missingDataPolicy: "error", maximumFractionDigits: 2 };
assert.equal(validateStatCallout(callout).valid, true, validateStatCallout(callout).errors.join("; "));
console.log("test_data_treatment_schema: PASS");
