#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildAndRenderTreatmentFixture, FIXTURE_ROOT } from "./render_treatment_fixture.mjs";

const summaryFile = path.join(FIXTURE_ROOT, "summary.json");
const summary = process.argv.includes("--existing") && fs.existsSync(summaryFile)
  ? JSON.parse(fs.readFileSync(summaryFile, "utf8"))
  : await buildAndRenderTreatmentFixture();

assert.equal(summary.schemaVersion, 2);
assert.equal(summary.status, "passed", `fixture failures: ${JSON.stringify(summary.failures)}`);
assert.equal(summary.renders.length, 2);
assert.ok(summary.renders.every(row => row.elapsedSeconds > 0 && row.secondsPerBeat > 0));
assert.ok(summary.beatCount >= 40, "all registered module variants plus the legacy still baseline must render");
for (const row of summary.results) {
  assert.equal(row.passed, true, `${row.treatmentId}/${row.variant} failed`);
  assert.equal(row.checks.notBlank, true);
  assert.equal(row.checks.motionPresent, true);
  assert.equal(row.checks.webglDrew, true);
  assert.equal(row.checks.deterministic, true);
  assert.equal(row.checks.domEvidence, true, `${row.treatmentId}/${row.variant} DOM evidence failed`);
}
for (const id of ["map-locator", "map-route", "map-choropleth"]) {
  for (const row of summary.results.filter(item => item.treatmentId === id)) {
    assert.equal(row.checks.basemapFeatures, true, `${id} must contain land/water/road palette coverage`);
  }
}
const route = summary.results.find(row => row.treatmentId === "map-route");
assert.equal(route?.checks.routeGrows, true, "map-route colour coverage must grow at 10%/50%/90%");
const choropleth = summary.results.find(row => row.treatmentId === "map-choropleth");
assert.equal(choropleth?.checks.choroplethFill, true, "choropleth region fill colours must be present");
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
assert.equal(summary.results.find(row => row.treatmentId === "chart" && row.variant === "line")?.checks.lineConnected, true, "chart line must be connected at 90%");
assert.equal(summary.domEvidence.find(row => row.treatmentId === "chart" && row.variant === "bar")?.checks.barLabelTimed, true, "bar value label must reveal with its bar");
for (const row of summary.domEvidence.filter(item => ["callout", "tracked-annotation"].includes(item.treatmentId))) {
  assert.equal(row.checks.labelVisible, true, `${row.treatmentId}/${row.variant} label text must be present and visible in DOM evidence`);
}
for (const id of ["map-locator", "map-route", "map-choropleth", "globe-corridor", "object-3d", "tracked-annotation", "still-motion", "atmosphere"]) {
  assert.equal(summary.treatmentPassed[id], true, `${id} render proof must pass`);
  const sheet = path.resolve(path.dirname(FIXTURE_ROOT), "..", summary.contactSheets[id]);
  assert.ok(fs.existsSync(sheet), `${id} contact sheet missing: ${summary.contactSheets[id]}`);
}
assert.equal(summary.stillMotionModuleApproved, true, "module still-motion must retain subject and conceal image edges relative to the legacy baseline");
assert.equal(summary.globeEnabledByDefault, false, "director hold for globe must remain unchanged");
assert.equal(summary.s27.status, "passed", `S27 fixture verdicts must pass: ${JSON.stringify(summary.s27.rows)}`);
assert.ok(summary.s27.rows.length >= Object.keys(summary.contactSheets).length, "every contact sheet must receive an S27 verdict");
assert.ok(summary.s27.rows.every(row => row.passed && row.verdict === "PASS"));
console.log(`test_treatment_fixture_render: PASS (${summary.beatCount} beats, two GPU renders, pixel/DOM checks, ${summary.s27.rows.length} S27 verdicts)`);
