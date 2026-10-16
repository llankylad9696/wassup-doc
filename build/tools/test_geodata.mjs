#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GeodataError,
  WIKIDATA_RIGHTS,
  NATURAL_EARTH_RIGHTS,
  disambiguateWikidataCandidates,
  parseWikidataCoordinate,
  rasterizeNaturalEarthLand,
  choroplethRegionIdentity,
  boundsForNaturalEarthRegions,
  joinNaturalEarthRegions,
} from "./lib/geodata_adapters.mjs";
import { assembleGeodataBundle, verifyGeodataBundleManifest } from "./lib/geodata_bundle.mjs";
import { prepareGeodataForBeat, tileParamsFor } from "./lib/geodata_acquisition.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = name => JSON.parse(fs.readFileSync(path.join(ROOT, "fixtures", "geodata", name), "utf8"));
const mini = fixture("natural-earth-mini.json");
const expectCode = (fn, code) => {
  assert.throws(fn, error => error instanceof GeodataError && error.code === code);
};
const expectAsyncCode = async (fn, code) => {
  await assert.rejects(fn, error => error instanceof GeodataError && error.code === code);
};

assert.deepEqual(parseWikidataCoordinate({ latitude: 12, longitude: -3 }), { lat: 12, lon: -3 });
assert.deepEqual(parseWikidataCoordinate({ value: { latitude: 4.25, longitude: 8.5 } }), { lat: 4.25, lon: 8.5 });
assert.deepEqual(parseWikidataCoordinate([8.5, 4.25]), { lat: 8.5, lon: 4.25 });
assert.equal(parseWikidataCoordinate({ latitude: 91, longitude: 0 }), null);

const unique = disambiguateWikidataCandidates("Fixture City", [{ qid: "Q123", label: "Fixture City", description: "city in Fixtureland", placeType: true, coordinate: { lat: 12.5, lon: 34.5 }, sourceUrl: "https://www.wikidata.org/entity/Q123" }]);
assert.deepEqual(unique, { qid: "Q123", label: "Fixture City", lat: 12.5, lon: 34.5, sourceUrl: "https://www.wikidata.org/entity/Q123", rights: WIKIDATA_RIGHTS });
expectCode(() => disambiguateWikidataCandidates("Fixture City", [
  { qid: "Q123", label: "Fixture City", description: "city", placeType: true, coordinate: { lat: 1, lon: 2 }, sourceUrl: "https://www.wikidata.org/entity/Q123" },
  { qid: "Q124", label: "Fixture City", description: "village", placeType: true, coordinate: { lat: 3, lon: 4 }, sourceUrl: "https://www.wikidata.org/entity/Q124" },
]), "geodata_ambiguous");
expectCode(() => disambiguateWikidataCandidates("Fixture City", [{ qid: "Q123", label: "Nearby", description: "city", placeType: true, coordinate: { lat: 1, lon: 2 } }]), "geodata_ambiguous");

const rasterA = await rasterizeNaturalEarthLand(mini, { width: 256, height: 128 });
const rasterB = await rasterizeNaturalEarthLand(mini, { width: 256, height: 128 });
assert.deepEqual(rasterA.bytes, rasterB.bytes, "same GeoJSON must rasterize to identical bytes");
assert.equal(rasterA.sha256, crypto.createHash("sha256").update(rasterA.bytes).digest("hex"));
assert.deepEqual(rasterA.rights, NATURAL_EARTH_RIGHTS);

const root = makeTestTempDir("wassup-geodata-");
try {
  const search = fixture("wikidata-search.json"), entities = fixture("wikidata-entities.json");
  const resolved = await (await import("./lib/geodata_adapters.mjs")).resolveWikidataPlace("Fixture City", { root, searchResponse: { search: [search.search[0]] }, entityResponses: entities, fetchJson: async () => { throw new Error("fixture network must not be called"); } });
  assert.equal(resolved.qid, "Q123");
  const bundle = await assembleGeodataBundle({
    root, episode: "EP999", bundleId: "fixture-geodata", landGeoJson: mini, adminGeoJson: mini,
    mapTileParams: { bbox: [-1, -1, 1, 1], minZoom: 2, maxZoom: 2, sourceId: "protomaps" },
    fetchTile: async row => Buffer.from([0x1a, 0x03, row.z, row.x, row.y, 0x66, 0x69, 0x78]),
    fontBytes: Buffer.from("fixture-font"),
    beats: [
      { id: "locator", treatmentId: "map-locator", places: [resolved] },
      { id: "choropleth", treatmentId: "map-choropleth", regionIdProperty: "ISO_A3", regions: [{ id: "AAA", label: "Fixtureland", value: 7, sourceLine: "S06 line 3" }] },
      { id: "globe", treatmentId: "globe-corridor", places: [resolved], coordinates: [[34.5, 12.5], [36.5, 14.5]] },
    ],
  });
  assert.equal(bundle.manifest.attribution, "Wikidata; Natural Earth; © OpenStreetMap contributors, Protomaps");
  assert.equal(bundle.manifest.rights.wikidata.license, "CC0");
  assert.equal(bundle.manifest.rights.naturalEarth.license, "public domain");
  assert.match(bundle.manifest.registrationSha256, /^[a-f0-9]{64}$/);
  assert.equal(verifyGeodataBundleManifest(root, bundle.manifest), true);
  const stateCodes = ["AZ", "CA", "CO", "NV", "NM", "UT", "WY"];
  const stateCenters = [[-111,34],[-119,37],[-105,39],[-116,39],[-106,34],[-111,40],[-107,43]];
  const admin1 = { type: "FeatureCollection", features: stateCodes.map((code, index) => {
    const [lon, lat] = stateCenters[index];
    return { type: "Feature", properties: { iso_3166_2: `US-${code}`, postal: code }, geometry: { type: "Polygon", coordinates: [[[lon-1,lat-1],[lon+1,lat-1],[lon+1,lat+1],[lon-1,lat+1],[lon-1,lat-1]]] } };
  }) };
  const sourceUrls = [];
  const prepared = await prepareGeodataForBeat({
    root, episode: "EP999", allocationId: "colorado-basin", landGeoJson: mini,
    input: { mapKind: "map-choropleth", regionIdProperty: "postal", regions: stateCodes.map((code, index) => ({ id: `US-${code}`, label: code, value: index + 1, sourceLine: `S06 Colorado row ${index + 1}` })) },
    fetchJson: async url => { sourceUrls.push(url); return admin1; },
    fetchTile: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]), fontBytes: Buffer.from("fixture-font"),
  });
  assert.equal(sourceUrls.length, 1);
  assert.match(sourceUrls[0], /ne_50m_admin_1_states_provinces\.geojson$/);
  assert.deepEqual(prepared.regions.map(row => row.id), stateCodes.map(code => `US-${code}`));
  assert.equal(prepared.regionIdProperty, "iso_3166_2");
  assert.ok(prepared.mapTiles?.pmtilesFile && prepared.regionsGeoJsonFile && prepared.wideCamera && prepared.targetCamera);
  assert.ok(prepared.targetCamera.zoom > prepared.wideCamera.zoom);
  const stateManifest = JSON.parse(fs.readFileSync(path.join(root, prepared.geodataBinding.bundleFile), "utf8"));
  assert.deepEqual(stateManifest.beats[0].regions.map(row => row.featureId), stateCodes.map(code => `US-${code}`));
  assert.deepEqual(stateManifest.layers.regions.sourceUrl, sourceUrls[0]);
  const tileManifest = JSON.parse(fs.readFileSync(path.join(root, stateManifest.mapTiles.manifestFile), "utf8"));
  assert.ok(tileManifest.plan.bbox[0] < -119 && tileManifest.plan.bbox[2] > -105 && tileManifest.plan.bbox[1] < 34 && tileManifest.plan.bbox[3] > 42);
  const reused = await prepareGeodataForBeat({ root, episode: "EP999", allocationId: "colorado-basin", input: prepared });
  assert.equal(reused.pmtilesFile, prepared.pmtilesFile);
  assert.deepEqual(reused.regions, prepared.regions);
  assert.deepEqual(reused.wideCamera, prepared.wideCamera);
  assert.deepEqual(choroplethRegionIdentity([{ id: "US-AZ" }], "ISO_A3"), { layer: "admin-1-states-50m", regionIdProperty: "iso_3166_2" });
  assert.deepEqual(choroplethRegionIdentity([{ id: "AZ" }], "postal"), { layer: "admin-1-states-50m", regionIdProperty: "postal" });
  assert.equal(joinNaturalEarthRegions([{ postal: "AZ", value: 1, sourceLine: "S06 Arizona" }], admin1, { regionIdProperty: "postal" })[0].featureId, "AZ");
  assert.deepEqual(boundsForNaturalEarthRegions([{ postal: "AZ" }], admin1, "postal"), [-112, 33, -110, 35]);
  assert.deepEqual(boundsForNaturalEarthRegions([{ iso: "AAA" }], mini, "ISO_A3"), [-30, -20, 30, 20]);
  assert.equal(tileParamsFor({}, []), null);
  await expectAsyncCode(() => assembleGeodataBundle({ root, episode: "EP999", bundleId: "unmatched", landGeoJson: mini, adminGeoJson: mini, beats: [{ id: "bad", treatmentId: "map-choropleth", regions: [{ id: "ZZZ", value: 2, sourceLine: "S06 line 1" }] }] }), "geodata_region_unmatched");
} finally {
  removeTempDirSafe(root);
}

console.log("test_geodata: PASS (coordinate parsing, Wikidata disambiguation, deterministic Natural Earth raster, ISO join, PMTiles bundle hashing/rights/attribution)");
