#!/usr/bin/env node
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir} from "./lib/test_temp.mjs";
import {createRecordedTransport, loadDataSourceRegistry, resolveDataKind, selectDataSources, validateDataSourceRegistry} from "./lib/data_source_router.mjs";
import {WIKIDATA_RIGHTS} from "./lib/geodata_adapters.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixtureEpisode = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1), "build data source tests");
const recording = JSON.parse(fs.readFileSync(path.join(ROOT, "build/tools/fixtures/data-sources/wikidata_hoover_dam.recorded.json"), "utf8"));
const now = () => new Date("2026-10-08T00:00:00.000Z");
function ranking(registry, requirement = {context: {eras: []}}) { return selectDataSources({registry, requirement, dataKind: "coordinates", channelProfile: {channelId: "fixture-channel"}}); }
function syntheticTransport({search, entities}) {
  const transport = async url => new URL(url).searchParams.get("action") === "wbsearchentities" ? structuredClone(search) : structuredClone(entities);
  transport.provenanceLabel = "synthetic";
  return transport;
}
const row = (id, label, description, latitude, longitude) => ({id, label, description, coordinate: {lat: latitude, lon: longitude}, placeType: true, sourceUrl: `https://www.wikidata.org/entity/${id}`});

test("committed registry validates and Wikidata ranks first for coordinates", () => {
  const loaded = loadDataSourceRegistry(ROOT), result = ranking(loaded.registry, {context: {eras: []}});
  assert.match(loaded.registryHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(result.ranked[0], {sourceId: "wikidata", score: 10, selected: true, reason: "relevant-enabled", code: null, rank: 1});
  // W753e enabled GeoNames (keyed-free, username) as the second coordinates source; Nominatim stays disabled.
  assert.deepEqual(result.ranked[1], {sourceId: "geonames", score: 30, selected: true, reason: "relevant-enabled", code: null, rank: 2});
  const nominatim = result.ranked.find(item => item.sourceId === "nominatim");
  assert.equal(nominatim.selected, false);
  assert.equal(nominatim.code, "SOURCE_DISABLED");
  assert.deepEqual(result.ranked.map(item => item.sourceId).sort(), loaded.registry.sources.filter(item => item.dataKinds.includes("coordinates")).map(item => item.id).sort());
});

test("retained evidence and routed data kinds are declared by the registry", () => {
  const {registry} = loadDataSourceRegistry(ROOT);
  assert.deepEqual(Object.entries(registry.dataKinds).filter(([, value]) => value.resolver === "retained-evidence").map(([kind]) => kind).sort(), ["entity", "numeric-series", "paired-states", "source-claim"]);
  assert.deepEqual(registry.sources.find(source => source.id === "retained-evidence").dataKinds, ["entity", "numeric-series", "paired-states", "source-claim"]);
  for (const [kind, spec] of Object.entries(registry.dataKinds).filter(([, spec]) => spec.resolver === "router")) assert(registry.sources.some(source => source.dataKinds.includes(kind)));
  const {enabledCostClasses, enabledAuth} = registry.policy;
  assert(registry.sources.filter(source => source.enabled).every(source => enabledCostClasses.includes(source.cost.costClass) && enabledAuth.includes(source.cost.auth)));
  assert(registry.sources.filter(source => source.enabled).every(source => source.cost.costClass !== "paid"));
});

test("registry validator fails closed on policy, identity, and structure drift", () => {
  const original = loadDataSourceRegistry(ROOT).registry;
  const mutations = [
    registry => Object.assign(registry.sources.find(source => source.id === "nominatim"), {enabled: true, disabledReason: null}),
    registry => { registry.sources.find(source => source.id === "wikidata").cost.incrementalCostUsd = 1; },
    registry => { registry.sources.find(source => source.id === "wikidata").cost.costClass = "paid"; },
    registry => { registry.sources.find(source => source.id === "retained-evidence").dataKinds = ["numeric-series", "paired-states", "source-claim"]; },
    registry => { registry.sources.push(structuredClone(registry.sources[1])); },
    registry => { registry.dataKinds = Object.fromEntries(Object.entries(registry.dataKinds).filter(([kind]) => kind !== "coordinates")); },
    registry => { registry.sources.find(source => source.id === "wikidata").cost.evidenceRef = null; },
    registry => { registry.sources.find(source => source.id === "wikidata").cost = null; },
    registry => { registry.extra = true; },
  ];
  for (const mutate of mutations) { const value = structuredClone(original); mutate(value); assert.equal(validateDataSourceRegistry(value).ok, false); }
});

test("registry loading reports missing and unresolved contract files", () => {
  const empty = makeTestTempDir("w434-empty-");
  assert.throws(() => loadDataSourceRegistry(empty), error => error.code === "MISSING_FIELD");
  const copy = makeTestTempDir("w434-registry-");
  fs.mkdirSync(path.join(copy, "build/config"), {recursive: true});
  fs.copyFileSync(path.join(ROOT, "build/config/data_source_registry.json"), path.join(copy, "build/config/data_source_registry.json"));
  assert.throws(() => loadDataSourceRegistry(copy), error => error.code === "SCHEMA_MISMATCH");
});

test("Wikidata resolves the recorded Hoover Dam coordinates with rights and exchange provenance", async () => {
  const {registry} = loadDataSourceRegistry(ROOT), rank = ranking(registry), transport = createRecordedTransport(recording);
  const result = await resolveDataKind({registry, ranking: rank, demand: {dataKind: "coordinates", label: "Hoover Dam", contextTerms: []}, root: ROOT, transport, now, sleep: async () => { throw new Error("recorded transport must not wait"); }});
  assert.equal(result.status, "RESOLVED");
  assert.equal(result.sourceId, "wikidata");
  assert.equal(result.value.type, "coordinate-point");
  assert.equal(result.value.crs, "OGC:CRS84");
  assert(result.value.lat >= 35.9 && result.value.lat <= 36.1);
  assert(result.value.lon >= -114.85 && result.value.lon <= -114.65);
  assert.match(result.value.externalId, /^Q\d+$/);
  assert.equal(result.provenance.transport, "recorded");
  assert.deepEqual(result.provenance.exchanges, recording.responses.map(({url, sha256}) => ({url, sha256})));
  assert.deepEqual(result.provenance.disambiguation, {method: "exact-unique-label", matchedTerms: []});
  assert.deepEqual({license: result.rights.license, attribution: result.rights.attribution, commercialUse: result.rights.commercialUse}, WIKIDATA_RIGHTS);
  assert.equal(result.attempts.length, rank.ranked.length);
  assert.equal(result.attempts[0].status, "resolved");
});

test("run cache avoids a repeated recorded exchange", async () => {
  const {registry} = loadDataSourceRegistry(ROOT), rank = ranking(registry), actual = createRecordedTransport(recording); let calls = 0;
  const transport = async (...args) => { calls += 1; return actual(...args); }; transport.provenanceLabel = actual.provenanceLabel;
  const cache = new Map(), lastCallAt = new Map(), demand = {dataKind: "coordinates", label: "Hoover Dam", contextTerms: []};
  await resolveDataKind({registry, ranking: rank, demand, root: ROOT, transport, now, sleep: async () => {}, cache, lastCallAt});
  const second = await resolveDataKind({registry, ranking: rank, demand, root: ROOT, transport, now, sleep: async () => {}, cache, lastCallAt});
  assert.equal(second.attempts[0].cached, true);
  assert.equal(calls, 2);
});

test("unknown recorded URLs are transient failures and never silently fall through", async () => {
  const {registry} = loadDataSourceRegistry(ROOT), rank = ranking(registry);
  const body = {}, transport = createRecordedTransport({...recording, label: "SYNTHETIC", responses: [{url: "https://example.test/other", status: 200, body, sha256: crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex")}]});
  const result = await resolveDataKind({registry, ranking: rank, demand: {dataKind: "coordinates", label: "Nowhere Fixture", contextTerms: []}, root: ROOT, transport, now});
  assert.equal(result.status, "UNRESOLVED");
  assert.equal(result.code, "TRANSIENT_FAILURE");
  assert.equal(result.attempts[0].status, "failed");
  assert.equal(result.attempts[0].code, "TRANSPORT_FAILURE");
  // Later enabled sources may be tried, but each attempt is recorded as failed or skipped; nothing resolves from an unrecorded URL.
  assert.equal(result.attempts.slice(1).every(row => row.status === "skipped" || (row.status === "failed" && row.code === "TRANSPORT_FAILURE")), true);
});

test("not found stays a non-transient unresolved result", async () => {
  const {registry} = loadDataSourceRegistry(ROOT), result = await resolveDataKind({registry, ranking: ranking(registry), demand: {dataKind: "coordinates", label: "Missing Fixture Place", contextTerms: []}, root: ROOT, transport: syntheticTransport({search: [], entities: {}}), now});
  assert.equal(result.status, "UNRESOLVED");
  assert.equal(result.code, "NOT_RESOLVED");
  assert.equal(result.attempts[0].code, "NOT_FOUND");
});

test("ambiguous exact labels resolve only through one unique context description match", async () => {
  const {registry} = loadDataSourceRegistry(ROOT), candidates = [row("Q999999901", "Fixture River", "river in Fixtureland and Testonia", 10, 20), row("Q999999902", "Fixture River", "river in Otherland", 11, 21)];
  const transportFor = () => syntheticTransport({search: {search: candidates.map(item => ({id: item.id, label: item.label, description: item.description}))}, entities: {entities: Object.fromEntries(candidates.map(item => [item.id, {id: item.id, labels: {en: {value: item.label}}, descriptions: {en: {value: item.description}}, claims: {P625: [{mainsnak: {datavalue: {value: {latitude: item.coordinate.lat, longitude: item.coordinate.lon}}}}]}}]))}});
  const good = await resolveDataKind({registry, ranking: ranking(registry), demand: {dataKind: "coordinates", label: "Fixture River", contextTerms: ["Testonia"]}, root: ROOT, transport: transportFor(), now});
  assert.equal(good.status, "RESOLVED");
  assert.equal(good.value.externalId, "Q999999901");
  assert.deepEqual(good.provenance.disambiguation, {method: "context-description-match", matchedTerms: ["Testonia"]});
  const ambiguous = await resolveDataKind({registry, ranking: ranking(registry), demand: {dataKind: "coordinates", label: "Fixture River", contextTerms: []}, root: ROOT, transport: transportFor(), now});
  assert.equal(ambiguous.status, "UNRESOLVED");
  assert.equal(ambiguous.attempts[0].code, "AMBIGUOUS");
});

test("live routing observes the registered per-source interval", async () => {
  const {registry} = loadDataSourceRegistry(ROOT), waits = [], adapters = {"wikidata-p625-v1": async ({label}) => ({value: {type: "coordinate-point", crs: "OGC:CRS84", lon: 1, lat: 2, label, externalId: null}, sourceUrl: "https://www.wikidata.org/entity/Q999999903", disambiguation: {method: "exact-unique-label", matchedTerms: []}, exchanges: [{url: "https://www.wikidata.org/w/api.php", sha256: "a".repeat(64)}]})};
  const lastCallAt = new Map();
  await resolveDataKind({registry, ranking: ranking(registry), demand: {dataKind: "coordinates", label: "Place One", contextTerms: []}, root: ROOT, now, sleep: async ms => waits.push(ms), lastCallAt, adapters});
  const result = await resolveDataKind({registry, ranking: ranking(registry), demand: {dataKind: "coordinates", label: "Place Two", contextTerms: []}, root: ROOT, now, sleep: async ms => waits.push(ms), lastCallAt, adapters});
  assert.deepEqual(waits, [1000]);
  assert.equal(result.provenance.transport, "live");
});

test("channel and era exclusions are typed relevance skips", () => {
  const {registry} = loadDataSourceRegistry(ROOT), era = structuredClone(registry), channel = structuredClone(registry);
  era.sources.find(source => source.id === "wikidata").relevance.eraFromYear = 2000;
  assert.equal(ranking(era, {context: {eras: [{fromYear: 1930, toYear: 1936}]}}).ranked.find(item => item.sourceId === "wikidata").code, "ERA_OUT_OF_RANGE");
  channel.sources.find(source => source.id === "wikidata").relevance.channels = ["other-channel"];
  assert.equal(selectDataSources({registry: channel, requirement: {context: {eras: []}}, dataKind: "coordinates", channelProfile: {channelId: "fixture-channel"}}).ranked.find(item => item.sourceId === "wikidata").code, "CHANNEL_EXCLUDED");
});

test("recorded transports reject tampered, duplicate, or mislabelled recordings", () => {
  for (const mutate of [value => { value.responses[0].sha256 = "0".repeat(64); }, value => { value.label = "REAL"; }, value => { value.responses.push(structuredClone(value.responses[0])); }]) {
    const value = structuredClone(recording); mutate(value); assert.throws(() => createRecordedTransport(value), error => error.code === "SCHEMA_MISMATCH");
  }
  assert.equal(fixtureEpisode, assertFixtureEpisode(fixtureEpisode, "validate data source fixture episode"));
});
