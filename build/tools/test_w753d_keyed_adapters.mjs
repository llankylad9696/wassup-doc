#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createRecordedTransport, DataSourceError} from "./lib/data_source_router.mjs";
import {geonamesAdapter, getGeoNamesPlace, searchGeoNamesPlace, GEONAMES_RIGHTS} from "./lib/data_adapters/geonames.mjs";
import {requestSketchfabDownload, searchSketchfabModels, sketchfabAdapter, sketchfabModelCandidate, SKETCHFAB_MAX_PROBE_DOWNLOAD_BYTES} from "./lib/data_adapters/sketchfab.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const probes = path.join(ROOT, "plan/orders/W753d/probes");
const geonamesRecording = JSON.parse(fs.readFileSync(path.join(probes, "geonames.recorded.json"), "utf8"));
const sketchfabRecording = JSON.parse(fs.readFileSync(path.join(probes, "sketchfab.recorded.json"), "utf8"));
const geoEnv = {GEONAMES_USERNAME: "w753d-test-username"};
const sketchfabEnv = {SKETCHFAB_API_TOKEN: "w753d-test-token"};

function geoTransport(recording) {
  const recorded = createRecordedTransport(recording);
  const transport = async (rawUrl, options) => {
    const url = new URL(rawUrl);
    assert.equal(url.searchParams.get("username"), geoEnv.GEONAMES_USERNAME);
    url.searchParams.set("username", "[REDACTED:GEONAMES_USERNAME]");
    return recorded(url.toString(), options);
  };
  transport.provenanceLabel = "recorded";
  return transport;
}

function sketchfabTransport(recording) {
  const recorded = createRecordedTransport(recording);
  const transport = async (url, options) => {
    assert.equal(options?.headers?.authorization, `Token ${sketchfabEnv.SKETCHFAB_API_TOKEN}`);
    return recorded(url, options);
  };
  transport.provenanceLabel = "recorded";
  return transport;
}

function recording({sourceId, url, body}) {
  return {
    schemaVersion: "RecordedHttpResponsesV1",
    label: "RECORDED",
    sourceId,
    recordedAt: "2026-10-25T00:00:00.000Z",
    recordedBy: "W753d offline test",
    purpose: "Typed failure fixture",
    responses: [{url, status: 200, body, sha256: crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex")}],
  };
}

const damProfile = {queryProfile: {featureClass: "S", featureCode: "DAM", countryBias: "US"}};
const lakeProfile = {queryProfile: {featureClass: "H", featureCode: "LK", countryBias: "US"}};

assert.equal(geonamesRecording.sourceId, "geonames");
assert.equal(geonamesRecording.responses.length, 3);
assert.ok(geonamesRecording.responses.every(row => new URL(row.url).searchParams.get("username") === "[REDACTED:GEONAMES_USERNAME]"));
const geo = geoTransport(geonamesRecording);
const dam = await geonamesAdapter({label: "Hoover Dam", source: {ratePolicy: {providerKey: "geonames"}}, root: ROOT, env: geoEnv, transport: geo, requirement: damProfile});
assert.equal(dam.value.type, "coordinate-point");
assert.equal(dam.value.label, "Hoover Dam");
assert.equal(dam.value.externalId, "5298509");
assert.ok(Math.abs(dam.value.lat - 36.01609) < 0.001);
assert.ok(Math.abs(dam.value.lon - -114.73804) < 0.001);
assert.equal(dam.value.attribution, "GeoNames");
assert.deepEqual(dam.value.rights, GEONAMES_RIGHTS);
assert.equal(dam.disambiguation.method, "exact-name-country-biased-provider-rank");
assert.deepEqual(dam.exchanges.map(row => row.url), [geonamesRecording.responses[0].url]);

const lake = await geonamesAdapter({label: "Lake Mead", source: {ratePolicy: {providerKey: "geonames"}}, root: ROOT, env: geoEnv, transport: geo, requirement: lakeProfile});
assert.equal(lake.value.type, "coordinate-point");
assert.equal(lake.value.label, "Lake Mead");
assert.equal(lake.value.externalId, "6619203");
assert.ok(Math.abs(lake.value.lat - 36.03286) < 0.001);
assert.ok(Math.abs(lake.value.lon - -114.72602) < 0.001);
assert.equal(lake.value.attribution, "GeoNames");

const byId = await getGeoNamesPlace({geonameId: dam.value.externalId, root: ROOT, env: geoEnv, transport: geo});
assert.equal(byId.value.externalId, dam.value.externalId);
assert.equal(byId.disambiguation.method, "explicit-geoname-id");
assert.equal(byId.exchanges[0].operation, "getJSON");
assert.throws(() => createRecordedTransport({...geonamesRecording, responses: [{...geonamesRecording.responses[0], sha256: "0".repeat(64)}]}), error => error.code === "SCHEMA_MISMATCH");

const disabledMessage = "user account not enabled to use web services";
const disabledUrl = new URL("https://secure.geonames.org/searchJSON");
for (const [key, value] of Object.entries({name: "No Place", maxRows: 10, style: "FULL", username: geoEnv.GEONAMES_USERNAME})) disabledUrl.searchParams.set(key, String(value));
const disabledRaw = recording({sourceId: "geonames", url: (() => { const url = new URL(disabledUrl); url.searchParams.set("username", "[REDACTED:GEONAMES_USERNAME]"); return url.toString(); })(), body: {status: {value: 10, message: disabledMessage}}});
await assert.rejects(searchGeoNamesPlace("No Place", {root: ROOT, env: geoEnv, transport: geoTransport(disabledRaw)}), error => error instanceof DataSourceError && error.code === "AUTH_UNAVAILABLE" && error.message === "GeoNames account is not enabled to use web services");

assert.equal(sketchfabRecording.sourceId, "sketchfab");
assert.equal(sketchfabRecording.responses.length, 3);
const sk = sketchfabTransport(sketchfabRecording);
const hoover = await searchSketchfabModels("Hoover Dam", {root: ROOT, env: sketchfabEnv, transport: sk});
assert.ok(hoover.candidates.some(row => row.title === "Hoover dam"));
assert.ok(hoover.rejected.some(row => /NonCommercial/.test(row.license) && /restricts commercial use/.test(row.reason)));
const usable = hoover.candidates[0];
assert.equal(usable.provider, "sketchfab");
assert.equal(usable.commercialUse, true);
assert.ok(usable.license);
assert.ok(usable.author.name);
assert.match(usable.modelUrl, /^https:\/\/sketchfab\.com\//);
assert.match(usable.requiredAttribution, /Ignazio Pillitteri/);
assert.match(usable.requiredAttribution, /creativecommons\.org\/licenses\/by\/4\.0/);

const turbine = await sketchfabAdapter({label: "hydroelectric turbine", source: {ratePolicy: {providerKey: "sketchfab"}}, root: ROOT, env: sketchfabEnv, transport: sk});
assert.equal(turbine.value.type, "model-asset-ref");
assert.ok(turbine.value.candidates.some(row => /turbine/i.test(row.title)));
assert.ok(turbine.value.candidates.every(row => row.commercialUse && row.requiredAttribution && row.modelUrl));
assert.equal(turbine.disambiguation.method, "downloadable-commercial-license-attribution-filter");

const download = await requestSketchfabDownload({candidate: usable, root: ROOT, env: sketchfabEnv, transport: sk});
assert.equal(download.modelUid, usable.providerAssetId);
assert.equal(download.downloadedBytes, 0);
assert.ok(download.archives.length > 0);
assert.ok(download.archives.every(row => row.sizeBytes === null || row.sizeBytes <= SKETCHFAB_MAX_PROBE_DOWNLOAD_BYTES));
assert.ok(download.exchanges[0].url.endsWith(`/models/${usable.providerAssetId}/download`));
await assert.rejects(requestSketchfabDownload({candidate: {...usable, commercialUse: false}, root: ROOT, env: sketchfabEnv, transport: sk}), error => error.code === "RIGHTS_UNAVAILABLE");
await assert.rejects(requestSketchfabDownload({candidate: {...usable, license: "CC Attribution-NonCommercial", commercialUse: true}, root: ROOT, env: sketchfabEnv, transport: sk}), error => error.code === "RIGHTS_UNAVAILABLE");

const makeModel = (license, overrides = {}) => ({uid: "model-uid", name: "Fixture Model", viewerUrl: "https://sketchfab.com/3d-models/fixture-model-model-uid", isDownloadable: true, license, user: {displayName: "Fixture Author", profileUrl: "https://sketchfab.com/fixture-author"}, ...overrides});
for (const license of ["CC0", "CC Attribution", "CC Attribution-ShareAlike", "Standard License"]) assert.ok(sketchfabModelCandidate(makeModel(license)).candidate, `${license} should be eligible`);
for (const license of ["CC Attribution-NonCommercial", "CC Attribution-NoDerivatives", "Editorial License", "unknown"]) assert.match(sketchfabModelCandidate(makeModel(license)).rejection.reason, /license/);
assert.match(sketchfabModelCandidate(makeModel("CC Attribution", {isDownloadable: false})).rejection.reason, /not marked downloadable/);
assert.match(sketchfabModelCandidate(makeModel("CC Attribution", {user: null})).rejection.reason, /author is missing/);

const tooLargeBody = {gltf: {url: "https://download.example.test/model.zip", expires: 300, size: SKETCHFAB_MAX_PROBE_DOWNLOAD_BYTES + 1}};
const tooLargeUrl = `https://api.sketchfab.com/v3/models/${usable.providerAssetId}/download`;
const tooLargeTransport = sketchfabTransport(recording({sourceId: "sketchfab", url: tooLargeUrl, body: tooLargeBody}));
await assert.rejects(requestSketchfabDownload({candidate: usable, root: ROOT, env: sketchfabEnv, transport: tooLargeTransport}), error => error.code === "SIZE_LIMIT");

console.log("W753d keyed adapter recorded-exchange tests passed");
