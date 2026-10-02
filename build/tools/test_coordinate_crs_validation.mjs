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
import { MAP_COORDINATE_CRS, validCoordinate, validGeographicCoordinate, validateZoomBounds } from "../treatments/map-common.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, file))).digest("hex");
const mapManifestFile = "build/fixtures/maps/cape-town/manifest.json";
const mapManifest = JSON.parse(fs.readFileSync(path.join(ROOT, mapManifestFile), "utf8"));
const fixtureFile = "build/fixtures/maps/hoover/fixture_inputs.json";
const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, fixtureFile), "utf8"));
const common = {
  ...mapManifest.rendererParams,
  coordinateCrs: MAP_COORDINATE_CRS,
  geodataBinding: { bundleFile: fixtureFile, sha256: sha(fixtureFile) },
  fallbackBehavior: "BLOCK",
  zoomBounds: { minZoom: 0, maxZoom: 10 },
};
const locatorParams = {
  ...common,
  label: "Hoover Dam",
  wideCamera: { center: fixture.coordinates.hooverDam, zoom: 3 },
  targetCamera: { center: fixture.coordinates.hooverDam, zoom: 5.2 },
};
const routeParams = {
  ...common,
  coordinates: [fixture.coordinates.boulderCity, fixture.coordinates.hooverDam],
  startLabel: "Boulder City",
  endLabel: "Hoover Dam",
  zoom: 7.5,
};
const regionFile = "build/fixtures/maps/natural-earth-admin0-southern-africa.geojson";
const choroplethParams = {
  ...common,
  geodataBinding: { bundleFile: mapManifestFile, sha256: sha(mapManifestFile) },
  regionsGeoJsonFile: regionFile,
  regionsGeoJsonSha256: sha(regionFile),
  regionIdProperty: "ADM0_A3",
  regions: [{ id: "ZAF", label: "South Africa", value: 1 }],
  legendTitle: "Fixture values",
  sourceLine: "Source: fixture values",
  wideCamera: { center: [18.48, -33.92], zoom: 7.8 },
  targetCamera: { center: [18.55, -33.88], zoom: 8.8 },
};
const textureFile = "build/fixtures/maps/natural-earth-land-110m.png";
const globeParams = {
  textureFile,
  textureSha256: sha(textureFile),
  textureAttribution: "Natural Earth public domain",
  coordinateCrs: MAP_COORDINATE_CRS,
  geodataBinding: { bundleFile: fixtureFile, sha256: sha(fixtureFile) },
  fallbackBehavior: "BLOCK",
  title: "Fixture corridor",
  arcs: [{ from: fixture.coordinates.lasVegas, to: fixture.coordinates.hooverDam, label: "Las Vegas to Hoover Dam" }],
};

const errors = [];
assert.equal(validCoordinate([-180, 85.05112878], "edge", errors), true);
assert.equal(validGeographicCoordinate([180, 90], "globe-edge", errors), true);
assert.deepEqual(errors, []);
for (const point of [[181, 0], [-181, 0], [0, 85.1], [0, -85.1], ["-114.7", 36]]) {
  const found = [];
  assert.equal(validCoordinate(point, "coordinate", found), false, `invalid map coordinate ${JSON.stringify(point)} is rejected`);
  assert.ok(found.length > 0);
}
for (const point of [[181, 0], [0, 90.1], [0, -90.1], [0, "36"]]) {
  const found = [];
  assert.equal(validGeographicCoordinate(point, "coordinate", found), false, `invalid globe coordinate ${JSON.stringify(point)} is rejected`);
}
assert.equal(MAP_COORDINATE_CRS, "OGC:CRS84", "CRS84 fixes longitude-first axis order");
for (const bounds of [null, { minZoom: 2, maxZoom: 1 }, { minZoom: -1, maxZoom: 3 }, { minZoom: 0, maxZoom: 17 }, { minZoom: "0", maxZoom: 3 }]) {
  const found = [];
  assert.equal(validateZoomBounds(bounds, found), false, `invalid zoom bounds ${JSON.stringify(bounds)} are rejected`);
}
for (const [renderer, params] of [[locator, locatorParams], [route, routeParams], [choropleth, choroplethParams], [globe, globeParams]]) {
  assert.deepEqual(renderer.validateParams(params), { valid: true, errors: [] });
  assert.equal(renderer.validateParams({ ...params, coordinateCrs: "EPSG:4326" }).valid, false, `${renderer.TREATMENT_ID} rejects unknown CRS`);
}
assert.equal(route.validateParams({ ...routeParams, coordinates: [[36.0156, -114.7377], [35.9786, -114.8325]] }).valid, false, "lat-lon swapped input is rejected by Web Mercator latitude range");
assert.equal(route.validateParams({ ...routeParams, coordinates: [[1, 1], [1, 1]] }).valid, false, "zero-length route geometry is rejected");
assert.equal(route.validateParams({ ...routeParams, zoom: 11 }).valid, false, "camera zoom outside source bounds is rejected");
assert.equal(locator.validateParams({ ...locatorParams, targetCamera: { center: [181, 10], zoom: 5 } }).valid, false, "locator coordinates outside CRS84 are rejected");
assert.equal(locator.validateParams({ ...locatorParams, wideCamera: { center: [0, 0], zoom: 2 }, targetCamera: { center: [0, 0], zoom: 11 } }).valid, false, "camera path cannot exceed zoom bounds");
assert.equal(globe.validateParams({ ...globeParams, arcs: [{ from: [0, 89], to: [45, 89], label: "Polar route" }] }).valid, true, "the globe accepts valid CRS84 latitudes outside Web Mercator");
assert.equal(globe.validateParams({ ...globeParams, arcs: [{ from: [0, 91], to: [45, 10], label: "Invalid" }] }).valid, false);

console.log("test_coordinate_crs_validation: PASS (CRS84 axis order, coordinate bounds, route continuity, globe latitude range and zoom bounds)");
