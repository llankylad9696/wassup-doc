#!/usr/bin/env node
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir} from "./lib/test_temp.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {loadDataSourceRegistry, createRecordedTransport} from "./lib/data_source_router.mjs";
import {resolvePDataValues, valueIdFor, sealDataValueRow, sealDataValueSet, validateDataValueSet, allocationNeedsDataValues, bindAllocationDataValues, COORDINATE_TREATMENT_BINDINGS, renderGraphNeedsDataValues, verifyDataValueBindings} from "./lib/p_data_values.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixtureEpisode = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1), "build P data value tests");
const runId = "run-v1-" + crypto.createHash("sha256").update("w434-p-data-values").digest("hex");
const now = () => new Date("2026-10-08T00:00:00.000Z");
const recording = JSON.parse(fs.readFileSync(path.join(ROOT, "build/tools/fixtures/data-sources/wikidata_hoover_dam.recorded.json"), "utf8"));
const rights = {license: "CC0", attribution: "Wikidata", commercialUse: true, evidenceRef: "https://www.wikidata.org/wiki/Wikidata:Licensing"};
const provenance = (id = "Q100") => ({sourceUrl: `https://www.wikidata.org/entity/${id}`, adapter: "wikidata-p625-v1", contractRef: {file: "build/config/provider_contracts.json", path: "geodataProviders.wikidata"}, transport: "synthetic", exchanges: [{url: "https://www.wikidata.org/w/api.php", sha256: "a".repeat(64)}], disambiguation: {method: "exact-unique-label", matchedTerms: []}, retrievedAt: now().toISOString()});
function resolvedRow({opportunityId, refId, label, lon, lat, id = "Q100"}) {
  return sealDataValueRow({opportunityId, dataKind: "coordinates", refId, query: {label, contextTerms: []}, status: "RESOLVED", sourceId: "wikidata", value: {type: "coordinate-point", crs: "OGC:CRS84", lon, lat, label, externalId: id}, provenance: provenance(id), rights, attempts: [{sourceId: "wikidata", rank: 1, status: "resolved", code: null, message: null, cached: false, nextEligibleAt: null, exchanges: [{url: "https://www.wikidata.org/w/api.php", sha256: "a".repeat(64)}]}], code: null});
}
function capabilities(treatments = [{id: "map-locator", status: "qualified", qualificationRefs: ["a".repeat(64)], requiredDataKinds: ["coordinates"], rendererDependencies: [], fallbackTreatmentIds: []}, {id: "map-route", status: "qualified", qualificationRefs: ["b".repeat(64)], requiredDataKinds: ["coordinates"], rendererDependencies: [], fallbackTreatmentIds: []}, {id: "globe-corridor", status: "qualified", qualificationRefs: ["c".repeat(64)], requiredDataKinds: ["coordinates"], rendererDependencies: [], fallbackTreatmentIds: []}, {id: "still-motion", status: "qualified", qualificationRefs: ["d".repeat(64)], requiredDataKinds: [], rendererDependencies: [], fallbackTreatmentIds: []}]) { return {schemaVersion: "CapabilitySnapshotV1", registryHash: "e".repeat(64), engineCommit: "f".repeat(40), profileId: "fixture", treatments}; }
function opportunity(opportunityId, refs, requiredness = "essential") { return {opportunityId, requiredness, dataRefs: refs, context: {places: [{placeId: "place-hoover", label: "Hoover Dam"}], entities: [{entityId: "e1", name: "Bureau of Reclamation"}], eras: []}}; }

test("P04 resolves routed coordinate demands into a sealed DataValueSetV1", async () => {
  const opportunities = [opportunity("opp-map", [{kind: "coordinates", refIds: ["place-hoover"]}, {kind: "source-claim", refIds: ["claim-1"]}]), opportunity("opp-chart", [{kind: "numeric-series", refIds: ["claim-2"]}])];
  const set = await resolvePDataValues({opportunities, episodeId: fixtureEpisode, runId, registryRoot: ROOT, root: makeTestTempDir("w434-values-root-"), transport: createRecordedTransport(recording), now, sleep: async () => { throw new Error("recorded transport must not wait"); }});
  assert.deepEqual(validateSchema(set, JSON.parse(fs.readFileSync(path.join(ROOT, "build/schemas/DataValueSetV1.schema.json"), "utf8"))), []);
  assert.equal(validateDataValueSet(set, {episodeId: fixtureEpisode, runId}).ok, true);
  assert.equal(set.values.length, 1);
  assert.equal(set.values[0].valueId, valueIdFor({opportunityId: "opp-map", dataKind: "coordinates", refId: "place-hoover"}));
  assert.equal(set.values[0].status, "RESOLVED");
  assert.deepEqual(set.values[0].query.contextTerms, ["Bureau of Reclamation"]);
  assert.equal(set.registryHash, loadDataSourceRegistry(ROOT).registryHash);
});

test("no routed demand avoids reading the source registry", async () => {
  const empty = makeTestTempDir("w434-no-registry-");
  const set = await resolvePDataValues({opportunities: [{opportunityId: "retained", requiredness: "essential", dataRefs: [{kind: "source-claim", refIds: ["claim"]}, {kind: "media-candidate", refIds: ["asset"]}]}], episodeId: fixtureEpisode, runId, registryRoot: empty});
  assert.equal(set.registryHash, null);
  assert.deepEqual(set.values, []);
});

test("demand edge cases are typed and unsupported sources remain explicit", async () => {
  const noRefs = await resolvePDataValues({opportunities: [{opportunityId: "no-refs", requiredness: "optional", dataRefs: [{kind: "coordinates", refIds: []}], context: {places: [], entities: []}}], episodeId: fixtureEpisode, runId, registryRoot: ROOT});
  assert.equal(noRefs.values[0].code, "NO_REF_IDS");
  assert.equal(noRefs.values[0].refId, null);
  const missing = await resolvePDataValues({opportunities: [{opportunityId: "missing-label", requiredness: "optional", dataRefs: [{kind: "coordinates", refIds: ["unknown"]}], context: {places: [], entities: []}}], episodeId: fixtureEpisode, runId, registryRoot: ROOT});
  assert.equal(missing.values[0].code, "REF_LABEL_MISSING");
  const model = await resolvePDataValues({opportunities: [{opportunityId: "model", requiredness: "optional", dataRefs: [{kind: "model3d", refIds: ["e1"]}], context: {places: [], entities: [{entityId: "e1", name: "Fixture Object"}]}}], episodeId: fixtureEpisode, runId, registryRoot: ROOT, transport: createRecordedTransport({...recording, label: "SYNTHETIC", responses: [{url: "https://example.test/not-sketchfab", status: 200, body: {}, sha256: crypto.createHash("sha256").update(JSON.stringify({})).digest("hex")}]}), now});
  // W753e enabled Sketchfab for model3d; the recorded transport keeps this offline, so the optional demand ends as a typed transient row with recorded attempts.
  assert.equal(model.values[0].code, "TRANSIENT_FAILURE");
  assert(model.values[0].attempts.some(row => row.sourceId === "sketchfab" && row.code === "TRANSPORT_FAILURE"));
  assert(model.values[0].attempts.every(row => row.sourceId === "sketchfab" ? row.code === "TRANSPORT_FAILURE" : row.code === "SOURCE_DISABLED"));
});

test("essential transient failures defer while optional demands remain typed rows", async () => {
  const body = {}, transport = createRecordedTransport({...recording, label: "SYNTHETIC", responses: [{url: "https://example.test/not-wikidata", status: 200, body, sha256: crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex")}]});
  const demand = {opportunityId: "transient", dataRefs: [{kind: "coordinates", refIds: ["place-hoover"]}], context: {places: [{placeId: "place-hoover", label: "Hoover Dam"}], entities: []}};
  await assert.rejects(resolvePDataValues({opportunities: [{...demand, requiredness: "essential"}], episodeId: fixtureEpisode, runId, registryRoot: ROOT, transport, now}), error => error.code === "TRANSPORT_FAILURE");
  const optional = await resolvePDataValues({opportunities: [{...demand, requiredness: "optional"}], episodeId: fixtureEpisode, runId, registryRoot: ROOT, transport, now});
  assert.equal(optional.values[0].code, "TRANSIENT_FAILURE");
});

test("sealed set validation detects row, set, identity, and ordering tampering", () => {
  const a = resolvedRow({opportunityId: "a", refId: "a", label: "A Place", lon: 1, lat: 2}), b = resolvedRow({opportunityId: "b", refId: "b", label: "B Place", lon: 3, lat: 4});
  const good = sealDataValueSet({episodeId: fixtureEpisode, runId, registryHash: "a".repeat(64), values: [a, b]});
  const changed = structuredClone(good); changed.values[0].value.lat += 1;
  assert.equal(validateDataValueSet(changed).ok, false);
  const badHash = {...good, dataValueSetHash: "0".repeat(64)};
  assert.equal(validateDataValueSet(badHash).ok, false);
  assert.equal(validateDataValueSet(good, {episodeId: fixtureEpisode, runId: "run-v1-" + "0".repeat(64)}).ok, false);
  const reversed = {...good, values: [...good.values].reverse()};
  assert.equal(validateDataValueSet(reversed).ok, false);
});

test("P10 binds map coordinates from P04 values and leaves other treatments unchanged", () => {
  const rows = [resolvedRow({opportunityId: "opA", refId: "place-a", label: "Place A", lon: 10, lat: 20}), resolvedRow({opportunityId: "opB", refId: "place-b", label: "Place B", lon: 30, lat: 40}), resolvedRow({opportunityId: "opB", refId: "place-c", label: "Place C", lon: 50, lat: 60})];
  const dataValues = sealDataValueSet({episodeId: fixtureEpisode, runId, registryHash: "a".repeat(64), values: rows});
  const allocation = {beats: [{beatId: "b1", treatmentId: "map-locator", opportunityIds: ["opA"], parameterOptions: [{name: "targetCamera", value: {center: [0, 0], zoom: 6}}, {name: "label", value: "Model label"}, {name: "zoomBounds", value: {minZoom: 2, maxZoom: 10}}]}, {beatId: "b2", treatmentId: "map-route", opportunityIds: ["opB"], parameterOptions: []}, {beatId: "b3", treatmentId: "still-motion", opportunityIds: ["opA"], parameterOptions: [{name: "label", value: "unchanged"}]}]};
  const opportunities = [{opportunityId: "opA", dataRefs: [{kind: "coordinates", refIds: ["place-a"]}]}, {opportunityId: "opB", dataRefs: [{kind: "coordinates", refIds: ["place-b", "place-c"]}]}];
  const bound = bindAllocationDataValues({allocation, opportunities, dataValues, capabilitySnapshot: capabilities(), episodeId: fixtureEpisode, runId});
  assert.deepEqual(bound.beats[0].parameterOptions.find(row => row.name === "targetCamera").value, {center: [10, 20], zoom: 6});
  assert.deepEqual(bound.beats[0].parameterOptions.find(row => row.name === "wideCamera").value, {center: [10, 20]});
  assert.equal(bound.beats[0].parameterOptions.find(row => row.name === "label").value, "Place A");
  assert.deepEqual(bound.beats[0].parameterOptions.find(row => row.name === "zoomBounds").value, {minZoom: 2, maxZoom: 10});
  assert.equal(bound.beats[0].parameterOptions.find(row => row.name === "coordinateCrs").value, "OGC:CRS84");
  assert.deepEqual(bound.beats[0].parameterOptions.find(row => row.name === "dataValueBinding").value, {dataValueSetHash: dataValues.dataValueSetHash, valueIds: [rows[0].valueId]});
  assert.deepEqual(bound.beats[1].parameterOptions.find(row => row.name === "coordinates").value, [[30, 40], [50, 60]]);
  assert.equal(bound.beats[1].parameterOptions.find(row => row.name === "startLabel").value, "Place B");
  assert.deepEqual(bound.beats[2], allocation.beats[2]);
  assert.deepEqual(allocation.beats[0].parameterOptions[0].value.center, [0, 0]);
  assert.equal(allocationNeedsDataValues({allocation, capabilitySnapshot: capabilities()}), true);
});

test("P10 binding blocks unresolved, insufficient, unsupported, and stale data", () => {
  const good = resolvedRow({opportunityId: "op", refId: "one", label: "One Place", lon: 1, lat: 2});
  const unresolved = sealDataValueRow({...good, valueId: undefined, valueHash: undefined, status: "UNRESOLVED", sourceId: null, value: null, provenance: null, rights: null, attempts: [], code: "NOT_RESOLVED"});
  const one = sealDataValueSet({episodeId: fixtureEpisode, runId, registryHash: "a".repeat(64), values: [good]});
  const gap = sealDataValueSet({episodeId: fixtureEpisode, runId, registryHash: "a".repeat(64), values: [unresolved]});
  assert.throws(() => bindAllocationDataValues({allocation: {beats: [{beatId: "b", treatmentId: "map-locator", opportunityIds: ["op"]}]}, opportunities: [{opportunityId: "op", dataRefs: [{kind: "coordinates", refIds: ["one"]}]}], dataValues: gap, capabilitySnapshot: capabilities(), episodeId: fixtureEpisode, runId}), error => error.code === "COVERAGE_BLOCK");
  assert.throws(() => bindAllocationDataValues({allocation: {beats: [{beatId: "b", treatmentId: "map-route", opportunityIds: ["op"]}]}, opportunities: [{opportunityId: "op", dataRefs: [{kind: "coordinates", refIds: ["one"]}]}], dataValues: one, capabilitySnapshot: capabilities(), episodeId: fixtureEpisode, runId}), error => error.code === "COVERAGE_BLOCK");
  const extra = capabilities([...capabilities().treatments, {id: "map-choropleth", status: "qualified", qualificationRefs: ["1".repeat(64)], requiredDataKinds: ["coordinates"], rendererDependencies: [], fallbackTreatmentIds: []}]);
  assert.throws(() => bindAllocationDataValues({allocation: {beats: [{beatId: "b", treatmentId: "map-choropleth", opportunityIds: ["op"]}]}, opportunities: [{opportunityId: "op", dataRefs: [{kind: "coordinates", refIds: ["one"]}]}], dataValues: one, capabilitySnapshot: extra, episodeId: fixtureEpisode, runId}), error => error.code === "COVERAGE_BLOCK");
  const sourced=[{id:"AAA",label:"Fixtureland",value:7,sourceLine:"Bound claim line",coordinate:[1,2]}];
  const choropleth=bindAllocationDataValues({allocation:{beats:[{beatId:"b",treatmentId:"map-choropleth",opportunityIds:["op"],parameterOptions:[]}]},opportunities:[{opportunityId:"op",dataRefs:[{kind:"coordinates",refIds:["one"]}],sourcedRegionValues:sourced}],dataValues:one,capabilitySnapshot:extra,episodeId:fixtureEpisode,runId});
  assert.deepEqual(choropleth.beats[0].parameterOptions.find(row=>row.name==="regions").value,sourced,"choropleth regions come from sourced opportunity values");
  assert.throws(() => bindAllocationDataValues({allocation: {beats: []}, opportunities: [], dataValues: one, capabilitySnapshot: capabilities(), episodeId: fixtureEpisode, runId: "run-v1-" + "0".repeat(64)}), error => error.code === "STALE_CHECKPOINT");
});

test("P11 re-verifies render graph bindings against P04 data values", () => {
  const row = resolvedRow({opportunityId: "op", refId: "place", label: "Place", lon: 10, lat: 20}), dataValues = sealDataValueSet({episodeId: fixtureEpisode, runId, registryHash: "a".repeat(64), values: [row]});
  const allocation = bindAllocationDataValues({allocation: {beats: [{beatId: "b", treatmentId: "map-locator", opportunityIds: ["op"], parameterOptions: []}]}, opportunities: [{opportunityId: "op", dataRefs: [{kind: "coordinates", refIds: ["place"]}]}], dataValues, capabilitySnapshot: capabilities(), episodeId: fixtureEpisode, runId});
  const params = Object.fromEntries(allocation.beats[0].parameterOptions.map(item => [item.name, item.value]));
  const graph = {nodes: [{nodeId: "node-1", kind: "visual", treatmentId: "map-locator", treatmentParameters: params}]};
  assert.equal(renderGraphNeedsDataValues({renderGraph: graph, capabilitySnapshot: capabilities()}), true);
  assert.deepEqual(verifyDataValueBindings({renderGraph: graph, dataValues, capabilitySnapshot: capabilities(), episodeId: fixtureEpisode, runId}), {ok: true, errors: []});
  const tampered = structuredClone(graph); tampered.nodes[0].treatmentParameters.targetCamera.center = [0, 0];
  assert.equal(verifyDataValueBindings({renderGraph: tampered, dataValues, capabilitySnapshot: capabilities(), episodeId: fixtureEpisode, runId}).errors.some(error => error.includes("targetCamera")), true);
  assert.equal(verifyDataValueBindings({renderGraph: graph, dataValues: {...dataValues, dataValueSetHash: "0".repeat(64)}, capabilitySnapshot: capabilities(), episodeId: fixtureEpisode, runId}).errors.some(error => error.includes("stale")), true);
  assert.equal(renderGraphNeedsDataValues({renderGraph: {nodes: [{nodeId: "still", kind: "visual", treatmentId: "still-motion"}]}, capabilitySnapshot: capabilities()}), false);
  assert.equal(Object.keys(COORDINATE_TREATMENT_BINDINGS).length, 4);
});
