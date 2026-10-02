import assert from "node:assert/strict";
import { createCatalogAdoptedRenderer } from "../treatments/catalog_adopted.mjs";
import { render as renderChart } from "../treatments/chart.mjs";
import { interpolateDataValue, formatDataValue } from "../treatments/data_treatment_params.mjs";

const source = { sourceId: "source-fixture-table", citation: "Published fixture table, row seven", sha256: "c".repeat(64) };
const common = { source, claimId: "claim-fixture-number", unit: "people", locale: "de-DE", numberFormat: { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true }, durationSec: 5, easing: "linear", missingDataPolicy: "error" };
assert.equal(formatDataValue(-1234567.5, common), "-1.234.567,50");
assert.equal(formatDataValue(0, common), "0,00");
assert.equal(interpolateDataValue(0, -1234.5, 0.5), -617.25, "interpolation retains fractional and negative precision");
assert.equal(interpolateDataValue(-1234.5, 0, 1), 0, "interpolation lands on exact endpoint");
assert.throws(() => interpolateDataValue(Number.NaN, 0, 0.5), /finite/);

const counter = createCatalogAdoptedRenderer({ id: "count-up" });
const countParams = { ...common, value: -1234.5, title: "Population" };
const fragment = counter.render({ params: countParams, beat: { durationSec: 5 } });
assert.match(fragment.timeline, /v:-1234\.5/);
assert.match(fragment.timeline, /duration:5\.000/);
assert.match(fragment.timeline, /Intl\.NumberFormat/);
assert.doesNotMatch(fragment.timeline, /Math\.round/);
const largeCounter = counter.render({ params: { ...common, value: 987654321.25, title: "Population" }, beat: { durationSec: 5 } });
assert.match(largeCounter.timeline, /v:987654321\.25/);
const zeroCounter = counter.render({ params: { ...common, value: 0, title: "Population" }, beat: { durationSec: 5 } });
assert.match(zeroCounter.html, />0,00</);

const barParams = {
  ...common,
  variant: "bar",
  title: "Population",
  series: [
    { label: "Zero", value: 0, unit: "people", sourceId: source.sourceId, claimId: common.claimId },
    { label: "Negative", value: -1234.5, unit: "people", sourceId: source.sourceId, claimId: common.claimId },
    { label: "Large", value: 123456789.25, unit: "people", sourceId: source.sourceId, claimId: common.claimId },
  ],
};
const chart = renderChart({ params: barParams, beat: { id: "fixture", durationSec: 5 }, canvas: { width: 1920, height: 1080 } });
assert.match(chart.html, /1\.234,50/);
assert.match(chart.html, /123\.456\.789,25/);
assert.match(chart.html, />0,00</);
const negativeHeight = Number(chart.html.match(/data-value="-1234\.5" data-final-height="([0-9.]+)"/)?.[1]);
assert.ok(negativeHeight > 0, "negative chart values must render a measurable bar on the negative side of zero");

const chartMissing = { ...barParams, series: barParams.series.map(({ sourceId, ...row }) => row) };
assert.throws(() => renderChart({ params: chartMissing, beat: { durationSec: 5 } }), /sourceId/);
const animatedBars = createCatalogAdoptedRenderer({ id: "animated-bar-chart" });
const animated = animatedBars.render({ params: { ...common, title: "Population", rows: [
  { label: "Zero", value: 0, unit: "people", sourceId: source.sourceId, claimId: common.claimId },
  { label: "Negative", value: -1234.5, unit: "people", sourceId: source.sourceId, claimId: common.claimId },
  { label: "Large", value: 123456789.25, unit: "people", sourceId: source.sourceId, claimId: common.claimId },
] }, beat: { durationSec: 5 } });
assert.match(animated.html, /-1\.234,50/);
assert.match(animated.html, /123\.456\.789,25/);
assert.match(animated.timeline, /duration:4\.300,stagger:\.18,ease:"linear"/);
const invalidDuration = { ...countParams, durationSec: 0.1 };
assert.equal(counter.validateParams(invalidDuration).valid, false, "duration bounds fail closed");
const emptyChart = { ...barParams, series: [] };
assert.equal((await import("../treatments/chart.mjs")).validateParams(emptyChart).valid, false, "empty series are rejected");
console.log("test_numeric_fidelity: PASS");
