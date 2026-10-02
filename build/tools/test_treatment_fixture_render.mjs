#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { renderHyperFramesGpu } from "./lib/hyperframes_render_wrapper.mjs";
import { buildAndRenderTreatmentFixture, FIXTURE_ROOT, PROJECT_FPS } from "./render_treatment_fixture.mjs";
import { buildAndRenderCatalogAdoptedFixture, PROTO_ROOT } from "./render_catalog_adopted_fixture.mjs";

const summaryFile = path.join(FIXTURE_ROOT, "summary.json");
assert.throws(() => renderHyperFramesGpu({ root: process.cwd(), projectDir: PROTO_ROOT, outputFile: path.join(PROTO_ROOT, "inside.mp4") }), /must remain under the repository root or the explicitly bounded os\.tmpdir fixture root/);
assert.throws(() => renderHyperFramesGpu({ root: process.cwd(), projectDir: PROTO_ROOT, outputFile: path.join(process.cwd(), "build", "outside.mp4"), fixtureTempRoot: PROTO_ROOT }), /must remain under the repository root or the explicitly bounded os\.tmpdir fixture root/);
const pixelOnly = process.argv.includes("--pixel-only");
const fast = process.argv.includes("--fast");
const hoover = process.argv.includes("--hoover");
assert.equal(hoover && pixelOnly, false, "Hoover integration requires GPU rendering and independent review");
const cachedSummary = fs.existsSync(summaryFile) ? JSON.parse(fs.readFileSync(summaryFile, "utf8")) : null;
const expectedRenderFps = pixelOnly ? Math.min(PROJECT_FPS, 5) : PROJECT_FPS;
const summary = (process.argv.includes("--existing") || pixelOnly) && cachedSummary?.schemaVersion === 5 && (!pixelOnly || (
  cachedSummary.pixelOnly === true && cachedSummary.status === "pixel-passed-review-pending" &&
  cachedSummary.renderFps === expectedRenderFps && (!fast || (cachedSummary.fast === true && cachedSummary.beatCount >= 18))
)) && (!hoover || cachedSummary.hooverFixtures === true)
  ? cachedSummary
  : await buildAndRenderTreatmentFixture({ pixelOnly, fast, hoover });

assert.equal(summary.schemaVersion, 5);
assert.equal(summary.pixelChecksPassed, true, `fixture pixel/DOM failures: ${JSON.stringify(summary.failures)}`);
assert.equal(summary.brandComponentFixture?.passed, true, `brand component pixel/layout failures: ${JSON.stringify(summary.brandComponentFixture?.errors)}`);
assert.deepEqual([...(summary.brandComponentFixture?.components || [])].sort(), ["title-card", "lower-third", "source-card", "chapter-card"].sort());
assert.equal(summary.status, pixelOnly ? "pixel-passed-review-pending" : "passed", `fixture failures: ${JSON.stringify(summary.failures)}`);
assert.equal(summary.pixelOnly, pixelOnly);
assert.equal(summary.fast, fast);
assert.equal(summary.hooverFixtures, hoover);
assert.equal(summary.renderFps, pixelOnly ? Math.min(summary.fps, 5) : summary.fps, "pixel-only verification uses bounded output frame rates");
assert.equal(summary.renders.length, 2);
assert.ok(summary.renders.every(row => row.elapsedSeconds > 0 && row.secondsPerBeat > 0));
assert.ok(summary.beatCount >= (fast ? 18 : 40), fast ? "fast fixture renders representative variants across all treatment modules" : "all registered module variants plus the legacy still baseline must render");
assert.equal(Object.keys(summary.contactSheets).length, 13, "all 13 treatment contact sheets must be present");
for (const row of summary.results) {
  assert.equal(row.passed, true, `${row.treatmentId}/${row.variant} failed`);
  assert.equal(row.dom?.checks.brandLayoutPassed, true, `${row.treatmentId}/${row.variant} brand component layout failed: ${JSON.stringify(row.dom?.brandLayoutErrors)}`);
  assert.equal(row.checks.notBlank, true);
  assert.equal(row.checks.motionPresent, true);
  assert.equal(row.checks.webglDrew, true);
  assert.equal(row.checks.deterministic, true);
  assert.equal(row.checks.domEvidence, true, `${row.treatmentId}/${row.variant} DOM evidence failed`);
}
for (const id of ["map-locator", "map-route", "map-choropleth"]) {
  for (const row of summary.results.filter(item => item.treatmentId === id)) {
    assert.equal(row.checks.basemapFeatures, true, `${id} must contain land/water/road palette coverage`);
    assert.equal(row.checks.mapExtractNoSeam, true, `${id} must have continuous land fill across the extract edge`);
  }
}
const route = summary.results.find(row => row.treatmentId === "map-route");
if (fast) assert.ok(route?.metrics.mapPalette.slice(1).every(metric => metric.roads >= 8), "fast pixel samples must retain route basemap roads at 50% and 90%");
assert.equal(route?.checks.routeGrows, true, "map-route colour coverage must grow at 10%/50%/90%");
assert.equal(route?.dom?.checks.routeLabelsClear, true, "map-route labels must clear the route stroke at every sample");
assert.equal(route?.dom?.checks.routeGeometryValid, true, "map-route must render a nonempty ordered route geometry at every sample");
assert.equal(route?.dom?.checks.mapAttributionVisible, true, "map-route must show its source attribution at every sample");
for (const id of ["map-locator", "map-route"]) assert.equal(summary.domEvidence.find(row => row.treatmentId === id)?.checks.mobileMapTextLegible, true, `${id} title/place/endpoint labels and attribution must pass mobile downscale legibility QA`);
if (hoover) {
  assert.ok(summary.renders.every(render => render.gpu === true), "Hoover fixture qualification requires both GPU renders");
  for (const id of ["map-locator", "map-route"]) {
    const row = summary.results.find(item => item.treatmentId === id && item.variant === "hoover");
    assert.ok(row, `${id} Hoover coordinate fixture must be rendered`);
    assert.equal(row.passed, true, `${id} Hoover pixel and DOM checks must pass: ${JSON.stringify(row.checks)}`);
    const review = summary.s27.rows.find(item => item.treatmentId === id);
    assert.ok(review, `${id} Hoover contact sheet must receive independent visual review`);
    assert.equal(review.verdict, "PASS", `${id} Hoover visual review must pass: ${JSON.stringify(review)}`);
    assert.equal(review.passed, true, `${id} Hoover visual review is required before qualification`);
  }
}
for (const id of ["map-locator", "map-route"]) {
  const components = summary.domEvidence.find(row => row.treatmentId === id)?.samples.flatMap(sample => sample.brandComponents.map(component => component.id)) || [];
  assert(components.includes("title-card") && components.includes("source-card"), `${id} fixture must render versioned title and source brand components`);
}
const choropleth = summary.results.find(row => row.treatmentId === "map-choropleth");
assert.equal(choropleth?.checks.choroplethFill, true, "choropleth region fill colours must be present");
for (const row of summary.results.filter(item => item.treatmentId === "callout" || item.treatmentId === "still-motion")) {
  assert.equal(row.checks.sourceCoverFit, true, `${row.treatmentId}/${row.variant} must conceal the fixture source border at frame edges`);
}
for (const row of summary.results.filter(item => item.treatmentId === "stat-callout" && ["countdown-rank", "verdict"].includes(item.variant))) {
  assert.equal(row.dom?.checks.statNoOverlap, true, `stat-callout/${row.variant} parts must not overlap at 10%/50%/90%`);
}
assert.equal(summary.results.find(row => row.treatmentId === "globe-corridor")?.checks.globeEndpointMarkerPixels, true, "both globe endpoint markers must be in-frame and visible in pixels at 10%");
assert.equal(summary.domEvidence.find(row => row.treatmentId === "globe-corridor")?.checks.globeEndpointsVisible, true, "globe endpoints must stay on the visible hemisphere");
for (const id of ["callout", "tracked-annotation"]) {
  for (const row of summary.results.filter(item => item.treatmentId === id)) {
    assert.equal(row.checks.overlayAligned, true, `${id}/${row.variant} overlay must hug the fixture subject`);
  }
}
assert.equal(summary.results.find(row => row.treatmentId === "tracked-annotation" && row.variant === "spotlight")?.checks.spotlightDimming, true, "spotlight must dim outside the tracked subject");
for (const row of summary.results.filter(item => item.treatmentId === "object-3d")) {
  assert.equal(row.checks.objectMargin, true, `object-3d/${row.variant} must retain at least 8% frame margin`);
  assert.equal(row.checks.neutralObjectGrade, true, `object-3d/${row.variant} must not drift pink`);
}
assert.equal(summary.results.find(row => row.treatmentId === "object-3d" && row.variant === "reveal")?.checks.revealGrows, true, "object-3d reveal must grow into hero framing in pixels");
assert.equal(summary.domEvidence.find(row => row.treatmentId === "object-3d" && row.variant === "callouts")?.checks.labelVisible, true, "object-3d label and leader must be visible from the start at readable size");
for (const row of summary.results.filter(item => item.treatmentId === "tracked-annotation")) {
  assert.equal(row.checks.trackedNoGhosts, true, `tracked-annotation/${row.variant} must not paint ghost subjects outside its target`);
  assert.equal(row.dom?.checks.trackedLayerClean, true, `tracked-annotation/${row.variant} media layer must not inherit scene effects`);
}
const parallax = summary.results.find(row => row.treatmentId === "still-motion" && row.variant === "parallax");
assert.equal(parallax?.dom?.checks.parallaxSeparated, true, "real photo foreground/background must separate over the beat");
assert.ok(parallax?.fixtureProvenance?.rightsFile && fs.existsSync(path.resolve(process.cwd(), parallax.fixtureProvenance.rightsFile)), "parallax fixture rights provenance must be recorded");
assert.equal(summary.results.find(row => row.treatmentId === "chart" && row.variant === "line")?.checks.lineConnected, true, "chart line must be connected at 90%");
assert.equal(summary.domEvidence.find(row => row.treatmentId === "chart" && row.variant === "bar")?.checks.barLabelTimed, true, "bar value label must reveal with its bar");
for (const row of summary.domEvidence.filter(item => ["callout", "tracked-annotation"].includes(item.treatmentId))) {
  assert.equal(row.checks.labelVisible, true, `${row.treatmentId}/${row.variant} label text must be present and visible in DOM evidence`);
}
for (const id of ["map-locator", "map-route", "map-choropleth", "globe-corridor", "object-3d", "tracked-annotation", "still-motion", "atmosphere"]) {
  assert.equal(pixelOnly ? summary.pixelTreatmentPassed[id] : summary.treatmentPassed[id], true, `${id} render proof must pass`);
  const sheet = path.resolve(FIXTURE_ROOT, ...summary.contactSheets[id].split("/"));
  assert.ok(fs.existsSync(sheet), `${id} contact sheet missing: ${summary.contactSheets[id]}`);
}
assert.equal(summary.stillMotionModuleApproved, !fast, "full still-motion approval is withheld from the representative-only fast fixture");
assert.equal(summary.globeEnabledByDefault, false, "director hold for globe must remain unchanged");
if (pixelOnly) {
  assert.equal(summary.s27.status, "not-run", "local-only fixture proof must not dispatch S27 providers");
  assert.equal(summary.s27.rows.length, 0);
  assert.ok(Object.values(summary.treatmentPassed).every(value => value === false), "pixel-only evidence must not mark semantic treatment review complete");
} else {
  assert.equal(summary.s27.status, "passed", `S27 fixture verdicts must pass: ${JSON.stringify(summary.s27.rows)}`);
  assert.ok(summary.s27.rows.length >= Object.keys(summary.contactSheets).length, "every contact sheet must receive an S27 verdict");
  assert.ok(summary.s27.rows.every(row => row.passed && row.verdict === "PASS"));
}
const catalogSummary = await buildAndRenderCatalogAdoptedFixture();
assert.equal(catalogSummary.status, "passed");
assert.equal(catalogSummary.hyperframesVersion, "0.8.67");
assert.equal(catalogSummary.itemCount, 46);
assert.equal(catalogSummary.contactSheets, 46);
assert.equal(catalogSummary.render.gpu, true, "catalog fixture must use the GPU-only render wrapper");
assert.ok(fs.existsSync(path.join(PROTO_ROOT, "catalog-adopted-fixture.mp4")));
for (const row of catalogSummary.results) {
  assert.equal(row.rendered, true, `${row.id} must have a non-blank GPU frame`);
  assert.ok(row.contactBytes < 180_000, `${row.id} JPG is a small contact sheet`);
  assert.ok(fs.existsSync(path.resolve(process.cwd(), row.contactSheet)), `${row.id} contact sheet is missing`);
}
console.log(`test_treatment_fixture_render: PASS (${summary.beatCount} legacy beats, two GPU renders; ${catalogSummary.itemCount} approved catalog treatments, one GPU render, 46 small JPGs${pixelOnly ? ", S27 provider route not run" : `, ${summary.s27.rows.length} legacy S27 verdicts`})`);
fs.rmSync(PROTO_ROOT, {recursive: true, force: true});
