import assert from "node:assert/strict";
import { PARAMS_SCHEMA, TREATMENT_ID, render, validateParams } from "../treatments/chart.mjs";

const canvas = { width: 1920, height: 1080, fps: 30 };
const look = { palette: { background: "#101820", text: "#fff", accent: "#4dd0e1", secondary: "#ffb86b", chart: ["#4dd0e1", "#ffb86b", "#8da9ff"] }, typography: { display: "Arial", body: "Arial" }, canvas };
const beat = { id: "C-01", startSec: 0, endSec: 8, durationSec: 8, narrationText: "A sourced chart" };
const evidence = { sourceId: "S06-evidence", citation: "Bound source table row seven", sha256: "a".repeat(64) };
const shared = { source: evidence, claimId: "claim-chart-1", locale: "en-US", numberFormat: { maximumFractionDigits: 2 }, durationSec: 8, easing: "power1.out", missingDataPolicy: "error" };
const row = (label, value, unit = "kg") => ({ label, value, unit, sourceId: evidence.sourceId, claimId: shared.claimId });
const withinDuration = (timeline, duration) => {
  const offsets = [...timeline.matchAll(/t0\s*\+\s*([0-9]+(?:\.[0-9]+)?)/g)].map((match) => Number(match[1]));
  assert.ok(offsets.every((offset) => offset >= 0 && offset <= duration), `timeline offset exceeds beat: ${timeline}`);
  const durationMatches = [...timeline.matchAll(/duration:([0-9]+(?:\.[0-9]+)?)/g)].map((match) => Number(match[1]));
  assert.ok(offsets.every((offset, index) => offset + (durationMatches[index] || 0) <= duration + 1e-6), `timeline tween exceeds beat: ${timeline}`);
};

assert.equal(TREATMENT_ID, "chart");
assert.deepEqual(PARAMS_SCHEMA.properties.variant.enum, ["bar", "line", "donut", "stacked-bar"]);
assert.equal(validateParams({ ...shared, variant: "bar", series: [row("A", 1)] }).valid, true);
assert.equal(validateParams({ variant: "bar", series: [{ label: "A", value: 1 }] }).valid, false, "chart source is mandatory");
assert.equal(validateParams({ ...shared, variant: "bar", series: [row("A", 1)], source: { ...evidence, sourceId: " " } }).valid, false);
assert.equal(validateParams({ ...shared, variant: "stacked-bar", series: [{ label: "A", sourceId: evidence.sourceId, claimId: shared.claimId, values: [{ label: "One", value: 1, unit: "kg" }] }] }).valid, true);

const fixtures = {
  bar: { ...shared, variant: "bar", title: "Bar", units: "kg", highlightIndex: 1, series: [row("A", 10), row("B", 20)] },
  line: { ...shared, variant: "line", title: "Line", series: [row("Jan", 10), row("Feb", 20), row("Mar", 15)] },
  donut: { ...shared, variant: "donut", title: "Donut", series: [row("A", 25), row("B", 75)] },
  "stacked-bar": { ...shared, variant: "stacked-bar", title: "Stacked", series: [{ label: "A", sourceId: evidence.sourceId, claimId: shared.claimId, values: [{ label: "One", value: 10, unit: "kg" }, { label: "Two", value: 20, unit: "kg" }] }, { label: "B", sourceId: evidence.sourceId, claimId: shared.claimId, values: [{ label: "One", value: 15, unit: "kg" }, { label: "Two", value: 5, unit: "kg" }] }] },
};

for (const [variant, params] of Object.entries(fixtures)) {
  const first = render({ params, look, beat, canvas });
  const second = render({ params, look, beat, canvas });
  assert.equal(first.html, second.html, `${variant} HTML must be deterministic`);
  assert.equal(first.css, second.css, `${variant} CSS must be deterministic`);
  assert.equal(first.timeline, second.timeline, `${variant} timeline must be deterministic`);
  assert.match(first.html, /class="tr-chart"/);
  assert.match(first.html, /data-treatment="chart"/);
  assert.match(first.html, /Source: S06-evidence/);
  assert.ok(first.qa.expectText.includes("S06-evidence"));
  withinDuration(first.timeline, beat.durationSec);
}

const bar = render({ params: fixtures.bar, look, beat, canvas });
const barHeights = [...bar.html.matchAll(/data-chart-item="[0-9]+"[^>]*data-final-height="([0-9.]+)"/g)].map((match) => Number(match[1]));
assert.equal(barHeights.length, 2);
assert.ok(Math.abs(barHeights[1] / barHeights[0] - 2) < 1e-9, "bar heights must be proportional to values");

const line = render({ params: fixtures.line, look, beat, canvas });
assert.match(line.html, /d="M/);
assert.match(line.html, /data-path-length="[0-9.]+"/);
assert.ok(line.timeline.includes("strokeDashoffset"));

console.log("test_treatment_chart: PASS (validation, source guard, variants, deterministic output, d3 geometry, timeline bounds)");
