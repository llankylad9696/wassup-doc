#!/usr/bin/env node
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createRecordedTransport, DATA_SOURCE_ADAPTERS, loadDataSourceRegistry, validateDataSourceRegistry} from "./lib/data_source_router.mjs";
import {NOMINATIM_QUERY_PROFILE, nominatimAdapter} from "./lib/data_adapters/nominatim.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PROBE_DIR = path.join(ROOT, "plan/orders/W753b/probes");
const {registry} = loadDataSourceRegistry(ROOT);

const PROBES = [
  {id: "usbr-rise", file: "usbr-rise.recorded.json", label: "Lake Mead elevation", type: "numeric-series", inspect: result => { assert.equal(result.value.observations.length, 3); assert.equal(result.value.unit, "ft"); assert.equal(result.value.observations[0].value, 1068.18); }},
  {id: "usgs-water-services", file: "usgs-water-services.recorded.json", label: "Colorado River discharge at Lees Ferry", type: "numeric-series", inspect: result => { assert.ok(result.value.observations.length > 0); assert.equal(result.value.unit, "ft3/s"); }},
  {id: "ncei-access", file: "ncei-access.recorded.json", label: "Central Park precipitation", type: "numeric-series", inspect: result => { assert.equal(result.value.observations.length, 3); assert.equal(result.value.unit, "mm"); assert.equal(result.value.observations[0].value, 0.8); }},
  {id: "world-bank-indicators", file: "world-bank-indicators.recorded.json", label: "USA GDP per capita", type: "numeric-series", inspect: result => { assert.ok(result.value.observations.some(row => row.period === "2024")); }},
  {id: "eurostat", file: "eurostat.recorded.json", label: "Germany real GDP", type: "numeric-series", inspect: result => { assert.equal(result.value.observations.length, 5); assert.equal(result.value.observations[0].period, "2020"); }},
  {id: "natural-earth", file: "natural-earth.recorded.json", label: "Germany", type: "region-geometry-ref", inspect: result => { assert.equal(result.value.externalId, "DEU"); assert.ok(["Polygon", "MultiPolygon"].includes(result.value.geometry.type)); assert.ok(result.value.geometry.coordinates.length > 0); }},
  {id: "nominatim", file: "nominatim.recorded.json", label: "Hoover Dam", type: "coordinate-point", inspect: result => { assert.ok(Math.abs(result.value.lat - 36.0157189) < 1e-7); assert.ok(Math.abs(result.value.lon + 114.7374858) < 1e-7); assert.equal(result.value.externalId, "way:49938932"); }},
];

test("W753b source adapters are registered with their own current contracts", () => {
  assert.equal(validateDataSourceRegistry(registry).ok, true);
  for (const probe of PROBES) {
    const source = registry.sources.find(row => row.id === probe.id);
    assert.ok(source, `${probe.id} has a registry row`);
    assert.ok(DATA_SOURCE_ADAPTERS[source.adapter], `${probe.id} adapter is registered`);
    assert.equal(source.contractRef.path, `geodataProviders.${probe.id}`);
  }
  assert.equal(NOMINATIM_QUERY_PROFILE.minIntervalMs, 1000);
  assert.equal(NOMINATIM_QUERY_PROFILE.maxConcurrent, 1);
  assert.equal(NOMINATIM_QUERY_PROFILE.bulk, false);
  assert.match(NOMINATIM_QUERY_PROFILE.userAgent, /^WassupDocDataRouter\//);
});

for (const probe of PROBES) {
  test(`${probe.id} resolves its recorded live exchange with attribution-ready provenance`, async () => {
    const recording = JSON.parse(fs.readFileSync(path.join(PROBE_DIR, probe.file), "utf8"));
    assert.equal(recording.label, "RECORDED");
    assert.equal(recording.sourceId, probe.id);
    const transport = createRecordedTransport(recording);
    const source = registry.sources.find(row => row.id === probe.id);
    const result = await DATA_SOURCE_ADAPTERS[source.adapter]({label: probe.label, source, root: ROOT, transport});
    assert.equal(result.value.type, probe.type);
    assert.ok(result.sourceUrl.startsWith("https://"));
    assert.equal(result.disambiguation.method, "exact-unique-label");
    assert.equal(result.exchanges.length, 1);
    assert.equal(result.exchanges[0].url, recording.responses[0].url);
    assert.equal(source.rights.attribution.length > 0, true);
    probe.inspect(result);
  });
}

test("OECD probe failure is recorded and the adapter profile has a deterministic offline fixture", async () => {
  const failed = JSON.parse(fs.readFileSync(path.join(PROBE_DIR, "oecd-sdmx.failure.json"), "utf8"));
  assert.equal(failed.sourceId, "oecd-sdmx");
  assert.equal(failed.response.status, 500);
  assert.equal(failed.response.body, "Internal server error");
  const recording = {
    schemaVersion: "RecordedHttpResponsesV1", label: "SYNTHETIC", sourceId: "oecd-sdmx",
    recordedAt: "2026-10-25T00:00:00.000Z", recordedBy: "W753b",
    purpose: "Offline shape fixture; not a live OECD result",
    responses: [{
      url: "https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_CLI/.M.LI...AA...H?startPeriod=2023-02&endPeriod=2024-02&dimensionAtObservation=AllDimensions&format=jsondata",
      status: 200,
      body: {dataSets: [{series: {"0": {observations: {"0": [101.2], "1": [101.3]}}}}], structure: {dimensions: {observation: [{id: "TIME_PERIOD", values: [{id: "2023-02"}, {id: "2023-03"}]}]}}},
      sha256: "",
    }],
  };
  const {createHash} = await import("node:crypto");
  recording.responses[0].sha256 = createHash("sha256").update(JSON.stringify(recording.responses[0].body)).digest("hex");
  const source = registry.sources.find(row => row.id === "oecd-sdmx");
  const result = await DATA_SOURCE_ADAPTERS[source.adapter]({label: "OECD composite leading indicator", source, root: ROOT, transport: createRecordedTransport(recording)});
  assert.equal(result.value.type, "numeric-series");
  assert.deepEqual(result.value.observations.map(row => row.value), [101.2, 101.3]);
});

test("Nominatim rejects a blank query before any provider request", async () => {
  const source = registry.sources.find(row => row.id === "nominatim");
  await assert.rejects(nominatimAdapter({label: "", source, root: ROOT, transport: async () => { throw new Error("must not request"); }}), error => error.code === "INPUT_INVALID");
});
