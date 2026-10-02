#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as locator from "../treatments/map-locator.mjs";
import * as route from "../treatments/map-route.mjs";
import * as choropleth from "../treatments/map-choropleth.mjs";
import * as globe from "../treatments/globe-corridor.mjs";
import { loadTreatmentRegistry } from "./lib/treatment_registry.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, file))).digest("hex");
const mapManifestFile = "build/fixtures/maps/cape-town/manifest.json";
const mapManifest = JSON.parse(fs.readFileSync(path.join(ROOT, mapManifestFile), "utf8"));
const hooverFixtureFile = "build/fixtures/maps/hoover/fixture_inputs.json";
const hooverFixture = JSON.parse(fs.readFileSync(path.join(ROOT, hooverFixtureFile), "utf8"));
const fixtureReceipt = JSON.parse(fs.readFileSync(path.join(ROOT, "plan/orders/W280/fixture_receipt.json"), "utf8"));
const mapAssets = {
  ...mapManifest.rendererParams,
  coordinateCrs: "OGC:CRS84",
  geodataBinding: { bundleFile: hooverFixtureFile, sha256: sha256File(hooverFixtureFile) },
  fallbackBehavior: "BLOCK",
  zoomBounds: { minZoom: 0, maxZoom: 16 },
  worldGeoJsonFile: "build/fixtures/maps/natural-earth-land-110m.geojson",
  worldGeoJsonSha256: sha256File("build/fixtures/maps/natural-earth-land-110m.geojson"),
};
const locatorParams = {
  ...mapAssets,
  title: "Hoover Dam",
  label: "Hoover Dam",
  wideCamera: { center: [-114.9, 36.03], zoom: 3.5, bearing: 0, pitch: 0 },
  targetCamera: { center: hooverFixture.coordinates.hooverDam, zoom: 5.2, bearing: 0, pitch: 0 },
};
const routeParams = {
  ...mapAssets,
  title: "Boulder City to Hoover Dam",
  coordinates: [hooverFixture.coordinates.boulderCity, hooverFixture.coordinates.hooverDam],
  startLabel: "Boulder City",
  endLabel: "Hoover Dam",
  zoom: 7.5,
  pitch: 0,
};
const regionsFile = "build/fixtures/maps/natural-earth-admin0-southern-africa.geojson";
const choroplethParams = {
  ...mapAssets,
  geodataBinding: { bundleFile: mapManifestFile, sha256: sha256File(mapManifestFile) },
  title: "Southern Africa fixture values",
  regionsGeoJsonFile: regionsFile,
  regionsGeoJsonSha256: sha256File(regionsFile),
  regionIdProperty: "ADM0_A3",
  regions: [
    { id: "ZAF", label: "South Africa", value: 72 },
    { id: "LSO", label: "Lesotho", value: 41 },
  ],
  legendTitle: "Fixture measure",
  sourceLine: "Source: W280 synthetic fixture values",
  wideCamera: { center: [18.48, -33.92], zoom: 7.8, bearing: 0, pitch: 0 },
  targetCamera: { center: [18.55, -33.88], zoom: 8.8, bearing: 0, pitch: 0 },
};
const textureFile = "build/fixtures/maps/natural-earth-land-110m.png";
const globeParams = {
  textureFile,
  textureSha256: sha256File(textureFile),
  textureAttribution: "Natural Earth public domain, 1:110m land",
  coordinateCrs: "OGC:CRS84",
  geodataBinding: { bundleFile: hooverFixtureFile, sha256: sha256File(hooverFixtureFile) },
  fallbackBehavior: "BLOCK",
  title: "Hoover corridor fixture",
  arcs: [{ from: hooverFixture.coordinates.lasVegas, to: hooverFixture.coordinates.hooverDam, label: "Las Vegas to Hoover Dam" }],
};

assert.equal(hooverFixture.fixtureOnly, true);
assert.equal(hooverFixture.productionApproved, false, "test fixture data cannot approve a production geography claim");
assert.equal(hooverFixture.reviewState.qualification, "blocked-until-independent-review");
assert.match(sha256File(hooverFixtureFile), /^[a-f0-9]{64}$/);
assert.equal(fixtureReceipt.fixtureFile, hooverFixtureFile);
assert.equal(fixtureReceipt.fixtureSha256, sha256File(hooverFixtureFile), "fixture receipt binds current Hoover input bytes");
assert.equal(fixtureReceipt.qualification.verdict, "PENDING", "fixture evidence is not promoted before independent review");
assert.equal(fixtureReceipt.independentVisualReview.mayAccept, false, "Gemini remains an observer");

const registry = loadTreatmentRegistry(ROOT);
for (const [id, renderer, params] of [
  ["map-locator", locator, locatorParams],
  ["map-route", route, routeParams],
  ["map-choropleth", choropleth, choroplethParams],
  ["globe-corridor", globe, globeParams],
]) {
  const entry = registry.treatments.find(row => row.id === id);
  assert.ok(entry, `${id} is present in the treatment registry`);
  assert.deepEqual(entry.paramsSchema, renderer.PARAMS_SCHEMA, `${id} registry and renderer schemas match`);
  assert.deepEqual(renderer.validateParams(params), { valid: true, errors: [] }, `${id} accepts a source-bound fixture`);
  const fragment = renderer.render({ params, beat: { id: `fixture-${id}`, durationSec: 2 } });
  assert.ok(fragment.assets.some(asset => asset.sha256 && /^[a-f0-9]{64}$/.test(asset.sha256)), `${id} emits hash-bound assets`);
  assert.ok(fragment.qa.expectText.includes(params.attribution || params.textureAttribution), `${id} preserves source attribution`);
  assert.ok(fragment.timeline.includes("hf-seek"), `${id} timeline is seek-driven`);
}

for (const [renderer, params] of [[locator, locatorParams], [route, routeParams], [choropleth, choroplethParams], [globe, globeParams]]) {
  assert.equal(renderer.validateParams({ ...params, coordinateCrs: "EPSG:4326" }).valid, false, `${renderer.TREATMENT_ID} rejects an ambiguous coordinate CRS`);
  assert.equal(renderer.validateParams({ ...params, geodataBinding: { bundleFile: "maps/source.json", sha256: "bad" } }).valid, false, `${renderer.TREATMENT_ID} rejects a missing source/data hash`);
  assert.equal(renderer.validateParams({ ...params, fallbackBehavior: "IGNORE" }).valid, false, `${renderer.TREATMENT_ID} fails closed on invalid source data`);
}
assert.equal(route.validateParams({ ...routeParams, coordinates: [] }).valid, false, "empty route geometry is rejected");
assert.equal(route.validateParams({ ...routeParams, startLabel: "" }).valid, false, "missing endpoint labels are rejected");
assert.equal(locator.validateParams({ ...locatorParams, attribution: "" }).valid, false, "map attribution is required");
assert.equal(locator.validateParams({ ...locatorParams, targetCamera: { ...locatorParams.targetCamera, zoom: 17 } }).valid, false, "camera zoom beyond bounds is rejected");
assert.equal(choropleth.validateParams({ ...choroplethParams, regionsGeoJsonSha256: undefined }).valid, false, "choropleth source data must be hash-bound");
assert.equal(globe.validateParams({ ...globeParams, textureSha256: undefined }).valid, false, "globe texture source must be hash-bound");

console.log("test_map_treatment_schema: PASS (registry schemas, source hashes, attribution, CRS, zoom bounds, fallback blocking and Hoover fixture inputs)");
