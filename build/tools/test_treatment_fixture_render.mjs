#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildAndRenderTreatmentFixture, FIXTURE_ROOT } from "./render_treatment_fixture.mjs";

const summaryFile = path.join(FIXTURE_ROOT, "summary.json");
let summary;
try {
  summary = process.argv.includes("--existing") && fs.existsSync(summaryFile)
    ? JSON.parse(fs.readFileSync(summaryFile, "utf8"))
    : await buildAndRenderTreatmentFixture();
} catch (error) {
  const diagnostic = `${error?.message || ""}\n${error?.diagnostic || ""}`;
  if (error?.classification === "missing_dependency" && /chrome|chromium|browser|hyperframes/.test(diagnostic.toLowerCase())) {
    console.log(`test_treatment_fixture_render: SKIP (Chrome/HyperFrames could not start: ${String(error.message).split(/\r?\n/)[0]})`);
    process.exit(0);
  }
  throw error;
}

assert.equal(summary.schemaVersion, 1);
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
}
for (const id of ["map-locator", "map-route", "map-choropleth", "globe-corridor", "object-3d", "tracked-annotation", "still-motion", "atmosphere"]) {
  assert.equal(summary.treatmentPassed[id], true, `${id} render proof must pass`);
  const sheet = path.resolve(path.dirname(FIXTURE_ROOT), "..", summary.contactSheets[id]);
  assert.ok(fs.existsSync(sheet), `${id} contact sheet missing: ${summary.contactSheets[id]}`);
}
assert.equal(summary.stillMotionModuleApproved, true, "module still-motion must retain subject and conceal image edges relative to the legacy baseline");
assert.equal(summary.globeEnabledByDefault, false, "placeholder-texture globe remains opt-in");
console.log(`test_treatment_fixture_render: PASS (${summary.beatCount} beats, two GPU renders, ${Object.keys(summary.contactSheets).length} labelled contact sheets, deterministic seek PSNR)`);
