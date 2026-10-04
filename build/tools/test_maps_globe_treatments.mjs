#!/usr/bin/env node
// Offline W18-1 proof. Uses only authored bytes and a mock tile fetcher; no provider or render runs.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PMTiles, TileType } from "pmtiles";
import {
  PROTOMAPS_RIGHTS,
  SATELLITE_SOURCES,
  acquireMapTileBundle,
  buildMapTileRequestPlan,
} from "./lib/map_tiles.mjs";
import * as locator from "../treatments/map-locator.mjs";
import * as route from "../treatments/map-route.mjs";
import * as choropleth from "../treatments/map-choropleth.mjs";
import * as globe from "../treatments/globe-corridor.mjs";
import {layoutRouteLabels} from "../treatments/map-common.mjs";
import {validateBrandComponentMarkup} from "../treatments/brand_components.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURE_EPISODE = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1), "validate map treatment fixtures");
const ATTRIBUTION = "© OpenStreetMap contributors, Protomaps";
const MAP_ASSETS = {
  pmtilesFile: `assets/${FIXTURE_EPISODE}/maps/fixture/basemap.pmtiles`,
  pmtilesSha256: "a".repeat(64),
  styleFile: `assets/${FIXTURE_EPISODE}/maps/fixture/style.json`,
  styleSha256: "b".repeat(64),
  spriteJsonFile: `assets/${FIXTURE_EPISODE}/maps/fixture/sprites/sprite.json`,
  spriteJsonSha256: "c".repeat(64),
  spritePngFile: `assets/${FIXTURE_EPISODE}/maps/fixture/sprites/sprite.png`,
  spritePngSha256: "d".repeat(64),
  glyphFontFile: `assets/${FIXTURE_EPISODE}/maps/fixture/glyphs/LabelFont.woff2`,
  glyphFontSha256: "e".repeat(64),
  attribution: ATTRIBUTION,
  coordinateCrs: "OGC:CRS84",
  geodataBinding: { bundleFile: `assets/${FIXTURE_EPISODE}/maps/fixture/manifest.json`, sha256: "f".repeat(64) },
  fallbackBehavior: "BLOCK",
  zoomBounds: { minZoom: 0, maxZoom: 16 },
};
const WIDE_CAMERA = { center: [-17, 7], zoom: 2, bearing: 0, pitch: 0 };
const TARGET_CAMERA = { center: [31.05, -17.82], zoom: 8.5, bearing: 14, pitch: 38 };
const BEAT = { id: "map-beat-01", startSec: 12, endSec: 17, durationSec: 5, narrationText: "Fixture narration" };
const LOOK = {
  palette: {
    background: "#081522", surfaceAlt: "#314353", water: "#164C70", line: "#D5E0E7",
    accent: "#43D6C5", secondary: "#FF9A5C", text: "#F8F4EA", muted: "#9FB0BC", surface: "#132433",
  },
  typography: { display: "Fixture Display, sans-serif", body: "Fixture Body, sans-serif" },
  canvas: { width: 1920, height: 1080, fps: 30 },
};
const CANVAS = { width: 1920, height: 1080, fps: 30 };

const locatorParams = {
  ...MAP_ASSETS,
  title: "Where it happened",
  label: "Harare",
  wideCamera: WIDE_CAMERA,
  targetCamera: TARGET_CAMERA,
  regionRing: [[30.8, -18.1], [31.3, -18.1], [31.3, -17.6], [30.8, -18.1]],
};
const routeParams = {
  ...MAP_ASSETS,
  title: "The route",
  coordinates: [[0, 0], [10, 0], [20, 0]],
  startLabel: "Origin",
  endLabel: "Destination",
  waypoints: [{ index: 1, label: "Waypoint" }],
  zoom: 5,
  pitch: 34,
};
const choroplethParams = {
  ...MAP_ASSETS,
  title: "Regional values",
  regionsGeoJsonFile: `assets/${FIXTURE_EPISODE}/maps/regions.geojson`,
  regionsGeoJsonSha256: "1".repeat(64),
  regionIdProperty: "region_id",
  regions: [{ id: "north", label: "North", value: 72 }, { id: "south", label: "South", value: 41 }],
  legendTitle: "Sourced measure",
  sourceLine: "Source: fixture evidence row S06-01",
  wideCamera: WIDE_CAMERA,
  targetCamera: TARGET_CAMERA,
};
const globeParams = {
  textureFile: "build/treatments/assets/natural-earth-110m-stylized.svg",
  textureSha256: "2".repeat(64),
  textureAttribution: "Natural Earth public-domain 1:110m land geometry",
  coordinateCrs: "OGC:CRS84",
  geodataBinding: { bundleFile: `assets/${FIXTURE_EPISODE}/maps/fixture/manifest.json`, sha256: "f".repeat(64) },
  fallbackBehavior: "BLOCK",
  title: "Global corridor",
  arcs: [
    { from: [-74.006, 40.7128], to: [31.05, -17.82], label: "New York to Harare", altitude: .3 },
    { from: [31.05, -17.82], to: [139.6917, 35.6895], label: "Harare to Tokyo", altitude: .24 },
  ],
  regions: [{ coordinate: [31.05, -17.82], label: "Harare" }],
  rotationStartDeg: -24,
  rotationEndDeg: 38,
  cameraDistance: 4.7,
};

function assertFragment(module, params, attribution) {
  const fragment = module.render({ params, look: LOOK, media: null, beat: BEAT, canvas: CANVAS });
  assert.match(fragment.html, new RegExp(`^<div[^>]+class="tr-${module.TREATMENT_ID}"`));
  assert.match(fragment.html, new RegExp(`data-treatment="${module.TREATMENT_ID}"`));
  assert.ok(fragment.html.endsWith("</div>"), `${module.TREATMENT_ID} returns one closed root`);
  assert.match(fragment.css, new RegExp(`\\.tr-${module.TREATMENT_ID}`));
  assert.match(fragment.css, /#43D6C5/);
  assert.match(fragment.css, /Fixture Display/);
  assert.match(fragment.timeline, /hf-seek/);
  assert.match(fragment.timeline, /waitUntil/);
  assert.match(fragment.timeline, /__hf\.buildReady/);
  assert.doesNotMatch(fragment.timeline, /requestAnimationFrame|Date\.now|Math\.random/);
  assert.doesNotThrow(() => new Function("tl", "t0", fragment.timeline), `${module.TREATMENT_ID} timeline source parses`);
  assert.ok(Array.isArray(fragment.assets) && fragment.assets.length > 0);
  assert.ok(fragment.qa.expectText.includes(attribution), `${module.TREATMENT_ID} QA retains attribution`);
  assert.ok(fragment.qa.expectElements.length > 0);
  return fragment;
}

function assertTimelineBounded(module, params, durationSec) {
  const fragment = module.render({ params, look: LOOK, media: null, beat: { ...BEAT, durationSec }, canvas: CANVAS });
  const gsapSource = fragment.timeline.split(/\{const __(?:wd|g)Data=/)[0];
  const tweens = [...gsapSource.matchAll(/duration:(\d+(?:\.\d+)?)[^;]*\},t0(?:\+(\d+(?:\.\d+)?))?\);/g)];
  assert.ok(tweens.length > 0, `${module.TREATMENT_ID} exposes bounded GSAP tweens`);
  for (const match of tweens) {
    const end = Number(match[1]) + Number(match[2] || 0);
    assert.ok(end <= durationSec + 1e-6, `${module.TREATMENT_ID} tween ${end} exceeds ${durationSec}s`);
  }
}

for (const [module, params] of [[locator, locatorParams], [route, routeParams], [choropleth, choroplethParams], [globe, globeParams]]) {
  assert.deepEqual(module.validateParams(params), { valid: true, errors: [] }, `${module.TREATMENT_ID} accepts its fixture`);
  assertTimelineBounded(module, params, .05);
}
assert.equal(locator.validateParams({ ...locatorParams, label: "" }).valid, false);
assert.equal(route.validateParams({ ...routeParams, coordinates: [[0, 0]] }).valid, false);
assert.equal(choropleth.validateParams({ ...choroplethParams, regions: [{ id: "x", label: "A", value: 1 }, { id: "x", label: "B", value: 2 }] }).valid, false);
assert.equal(globe.validateParams({ ...globeParams, arcs: [{ from: [0, 100], to: [0, 0], label: "Invalid" }] }).valid, false);

const locatorFragment = assertFragment(locator, locatorParams, ATTRIBUTION);
const routeFragment = assertFragment(route, routeParams, ATTRIBUTION);
const choroplethFragment = assertFragment(choropleth, choroplethParams, ATTRIBUTION);
const globeFragment = assertFragment(globe, globeParams, globeParams.textureAttribution);
assert.match(locatorFragment.timeline, /scale:\.35,y:-30/);
assert.match(locatorFragment.timeline, /scale:1\.2,duration:/, "locator pin drops and pulses within the beat");
assert.match(locatorFragment.timeline, /q=t\*t\*\(3-2\*t\)/, "locator camera changes smoothly across the whole beat");
assert.match(choroplethFragment.timeline, /downcase/);
assert.match(choroplethFragment.timeline, /rgba\(0,0,0,0\)/, "unknown geometry joins do not receive one misleading uniform value");
for (const fragment of [locatorFragment, routeFragment]) {
  assert.match(fragment.html, /data-brand-component-id="title-card" data-brand-component-version="1"/);
  assert.match(fragment.html, /data-brand-component-id="source-card" data-brand-component-version="1"/);
  assert.deepEqual(validateBrandComponentMarkup(fragment.html), []);
}
assert.deepEqual(validateBrandComponentMarkup('<div data-brand-component-id="unknown" data-brand-component-version="1"></div>'), ["unknown brand component id unknown"]);
assert.deepEqual(validateBrandComponentMarkup('<div data-brand-component-id="title-card" data-brand-component-version="9"></div>'), ["title-card component version 9 is not current (1)"]);
for (const fragment of [locatorFragment, routeFragment, choroplethFragment]) {
  assert.match(fragment.timeline, /map\.jumpTo/);
  assert.match(fragment.timeline, /map\.on\("idle"/);
  assert.match(fragment.timeline, /time<t0-0\.0001/);
  assert.match(fragment.timeline, /import\("\.\/assets\/vendor\/maplibre-gl\.mjs"\)/);
  assert.doesNotMatch(fragment.timeline, /queueMicrotask/);
}
assert.match(routeFragment.timeline, /setData/);
assert.ok(routeFragment.timeline.includes(layoutRouteLabels.toString()));
for (const index of [0,1,2]) assert.match(routeFragment.html,new RegExp(`data-route-vertex-index="${index}"`));
const labels=[0,1,2].map(index=>({index,anchorIndex:index,width:180,height:60}));
const line=[[400,500],[900,500],[1400,500]];
const assertPlacements=(rows,below)=>{assert.equal(rows.length,3);for(let i=0;i<rows.length;i++){const {rect,anchor}=rows[i];assert.equal((rect.left+rect.right)/2,line[i][0]);if(below){assert((rect.top+rect.bottom)/2>500);assert(rect.top-500-13>=64-1e-6);}else{assert((rect.top+rect.bottom)/2<500);assert(500-rect.bottom-13>=64-1e-6);}assert(rect.left>=24&&rect.top>=24&&rect.right<=1896&&rect.bottom<=1056);}for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++)assert(rows[i].rect.right+8<=rows[j].rect.left||rows[j].rect.right+8<=rows[i].rect.left||rows[i].rect.bottom+8<=rows[j].rect.top||rows[j].rect.bottom+8<=rows[i].rect.top);};
const below=layoutRouteLabels({line,labels,width:1920,height:1080,strokeWidth:26,clearance:64,reservedRects:[{left:24,top:24,right:1896,bottom:380}]});assertPlacements(below,true);
const above=layoutRouteLabels({line,labels,width:1920,height:1080,strokeWidth:26,clearance:64,reservedRects:[{left:24,top:620,right:1896,bottom:1056}]});assertPlacements(above,false);
assert.deepEqual(layoutRouteLabels({line,labels,width:1920,height:1080,strokeWidth:26,clearance:64,reservedRects:[{left:24,top:24,right:1896,bottom:380}]}),below);
assert.throws(()=>layoutRouteLabels({line:[[50,50],[90,50]],labels:[{index:0,anchorIndex:0,width:500,height:100}],width:100,height:100}),/MAP_ROUTE_LABEL_LAYOUT_UNSAFE/);
assert.match(globeFragment.timeline, /setDrawRange/);
assert.match(globeFragment.timeline, /renderer\.render/);
assert.match(globeFragment.timeline, /__hf\.buildReady/);
assert.match(globeFragment.timeline, /import\("\.\/assets\/vendor\/three\.module\.js"\)/);

assert.deepEqual(locator.locatorCameraAt(locatorParams, .42), locator.locatorCameraAt(locatorParams, .42));
assert.deepEqual(choropleth.choroplethCameraAt(choroplethParams, .42), choropleth.choroplethCameraAt(choroplethParams, .42));
assert.deepEqual(route.routeCameraAt(routeParams, .42), route.routeCameraAt(routeParams, .42));
assert.deepEqual(route.interpolateRoute(routeParams.coordinates, .25).coordinate.map(value => Number(value.toFixed(6))), [5, 0]);
assert.deepEqual(route.interpolateRoute(routeParams.coordinates, .75).coordinate.map(value => Number(value.toFixed(6))), [15, 0]);
assert.equal(route.interpolateRoute(routeParams.coordinates, .75).prefix.length, 3);
const datelineCamera = route.routeCameraAt({ ...routeParams, coordinates: [[179, 0], [-179, 0]] }, .75);
assert.ok(datelineCamera.bearing > 0 && datelineCamera.bearing < 180, "route bearing uses the short dateline path");

const arc = globe.greatCircleArc([0, 0], [90, 0], { segments: 16, radius: 1, altitude: .3 });
assert.equal(arc.length, 17);
assert.ok(Math.abs(Math.hypot(...arc[0]) - 1) < 1e-12);
assert.ok(Math.abs(Math.hypot(...arc[8]) - 1.3) < 1e-12);
assert.ok(Math.abs(Math.hypot(...arc.at(-1)) - 1) < 1e-12);
assert.deepEqual(globe.greatCirclePoint([0, 0], [90, 0], .5), globe.greatCirclePoint([0, 0], [90, 0], .5));
assert.equal(globe.globeRotationAt(globeParams, .6), globe.globeRotationAt(globeParams, .6));

const requestPlan = buildMapTileRequestPlan({ bbox: [.1, .1, .2, .2], minZoom: 2, maxZoom: 2, sourceId: "protomaps" });
assert.deepEqual(requestPlan.tiles.map(({ z, x, y }) => ({ z, x, y })), [{ z: 2, x: 2, y: 1 }]);
assert.deepEqual(requestPlan.rights, PROTOMAPS_RIGHTS);
assert.match(requestPlan.tiles[0].urlTemplate, /PROTOMAPS_API_KEY/);
const satellitePlan = buildMapTileRequestPlan({ bbox: [.1, .1, .2, .2], minZoom: 2, maxZoom: 2, sourceId: "nasa-blue-marble" });
assert.equal(satellitePlan.rights.license, "United States Government public domain");
assert.equal(satellitePlan.documentation, SATELLITE_SOURCES["nasa-blue-marble"].documentation);

const tempRoot = makeTestTempDir("wassup-doc-w18-map-");
try {
  const fetched = [];
  const fixtureTiles = new Map();
  const acquired = await acquireMapTileBundle({
    root: tempRoot,
    episode: FIXTURE_EPISODE,
    bundleId: "mock-map",
    params: { bbox: [-1, -1, 1, 1], minZoom: 2, maxZoom: 2, sourceId: "protomaps" },
    fontBytes: Buffer.from("authored-fixture-font"),
    fetchTile: async (row) => {
      const key = `${row.z}/${row.x}/${row.y}`;
      const bytes = Buffer.from([0x1a, 0x03, row.z, row.x, row.y, 0x66, 0x69, 0x78]);
      fetched.push({ z: row.z, x: row.x, y: row.y });
      fixtureTiles.set(key, bytes);
      return bytes;
    },
    recordInvocation: false,
  });
  assert.deepEqual(fetched, [
    { z: 2, x: 1, y: 1 }, { z: 2, x: 1, y: 2 },
    { z: 2, x: 2, y: 2 }, { z: 2, x: 2, y: 1 },
  ]);
  assert.equal(acquired.manifest.rights.attribution, ATTRIBUTION);
  assert.equal(acquired.manifest.plan.tiles.length, 4);
  for (const key of ["pmtilesSha256", "styleSha256", "spriteJsonSha256", "spritePngSha256", "glyphFontSha256"]) {
    assert.match(acquired.manifest.rendererParams[key], /^[a-f0-9]{64}$/);
  }
  const bundleDir = path.join(tempRoot, ...acquired.directory.split("/"));
  for (const asset of acquired.manifest.assets) {
    const bytes = fs.readFileSync(path.join(tempRoot, ...asset.file.split("/")));
    assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), asset.sha256);
  }
  const style = JSON.parse(fs.readFileSync(path.join(bundleDir, "style.json"), "utf8"));
  assert.equal(style.sources.basemap.url, "pmtiles://__PMTILES_URL__");
  assert.equal(style.sprite, "__SPRITE_URL__");
  const archive = fs.readFileSync(path.join(bundleDir, "basemap.pmtiles"));
  const source = {
    getKey: () => "memory://w18-fixture",
    getBytes: async (offset, length) => {
      const part = archive.subarray(offset, Math.min(archive.length, offset + length));
      return { data: part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) };
    },
  };
  const reader = new PMTiles(source);
  const header = await reader.getHeader();
  assert.equal(header.tileType, TileType.Mvt);
  assert.equal(header.minZoom, 2);
  assert.equal(header.maxZoom, 2);
  for (const [key, expected] of fixtureTiles) {
    const [z, x, y] = key.split("/").map(Number);
    const tile = await reader.getZxy(z, x, y);
    assert.deepEqual(Buffer.from(tile.data), expected);
  }

  const satellite = await acquireMapTileBundle({
    root: tempRoot,
    episode: FIXTURE_EPISODE,
    bundleId: "mock-satellite",
    params: { bbox: [.1, .1, .2, .2], minZoom: 2, maxZoom: 2, sourceId: "nasa-blue-marble" },
    fontBytes: Buffer.from("authored-fixture-font"),
    fetchTile: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    recordInvocation: false,
  });
  assert.equal(satellite.manifest.rights.license, "United States Government public domain");
  const satelliteDir = path.join(tempRoot, ...satellite.directory.split("/"));
  const satelliteStyle = JSON.parse(fs.readFileSync(path.join(satelliteDir, "style.json"), "utf8"));
  assert.equal(satelliteStyle.sources.basemap.type, "raster");
  const satelliteArchive = fs.readFileSync(path.join(satelliteDir, "basemap.pmtiles"));
  const satelliteReader = new PMTiles({
    getKey: () => "memory://w18-satellite",
    getBytes: async (offset, length) => {
      const part = satelliteArchive.subarray(offset, Math.min(satelliteArchive.length, offset + length));
      return { data: part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) };
    },
  });
  assert.equal((await satelliteReader.getHeader()).tileType, TileType.Jpeg);
} finally {
  const resolved = path.resolve(tempRoot);
  assert.ok(resolved.startsWith(`${path.resolve(os.tmpdir())}${path.sep}`));
  removeTempDirSafe(resolved);
}

for (const relative of [
  "build/treatments/map-common.mjs", "build/treatments/map-locator.mjs", "build/treatments/map-route.mjs",
  "build/treatments/map-choropleth.mjs", "build/treatments/globe-corridor.mjs",
]) {
  const source = fs.readFileSync(path.join(ROOT, relative), "utf8");
  assert.doesNotMatch(source, /requestAnimationFrame|Date\.now|Math\.random/, `${relative} stays seek-deterministic`);
}

const realFixtureDir = path.join(ROOT, "build", "fixtures", "maps", "cape-town");
const realArchive = fs.readFileSync(path.join(realFixtureDir, "basemap.pmtiles"));
assert.ok(realArchive.length > 0 && realArchive.length < 2 * 1024 * 1024, "real PMTiles fixture must remain non-empty and under 2 MB");
const realReader = new PMTiles({
  getKey: () => "memory://cape-town-real-fixture",
  getBytes: async (offset, length) => {
    const part = realArchive.subarray(offset, Math.min(realArchive.length, offset + length));
    return { data: part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) };
  },
});
const realHeader = await realReader.getHeader();
assert.equal(realHeader.tileType, TileType.Mvt);
assert.equal(realHeader.minZoom, 0);
assert.equal(realHeader.maxZoom, 8);
assert.ok((await realReader.getZxy(8, 141, 153))?.data?.byteLength > 100, "Cape Town z8 tile must contain real vector data");
const admin0 = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "fixtures", "maps", "natural-earth-admin0-southern-africa.geojson"), "utf8"));
assert.ok(admin0.features.length >= 4, "Natural Earth admin-0 fixture must include multiple countries");
for (const id of ["ZAF", "LSO", "ZWE", "NAM"]) assert.ok(admin0.features.some(feature => feature.properties?.ADM0_A3 === id), `admin-0 fixture missing ${id}`);
const rights = fs.readFileSync(path.join(ROOT, "build", "fixtures", "maps", "RIGHTS.md"), "utf8");
assert.match(rights, /OpenStreetMap contributors/);
assert.match(rights, /Natural Earth data is public domain/);
assert.doesNotMatch(rights, /[?&]key=/i, "fixture rights must not contain the Protomaps credential");

console.log("test_maps_globe_treatments: PASS (4 validators/fragments, deterministic cameras/routes/globe, mocked acquisition plus real Cape Town PMTiles/admin-0 readback, rights and attribution)");
