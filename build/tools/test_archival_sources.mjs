#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  ARCHIVAL_PROVIDER_IDS,
  ProviderAdapterError,
  archivalProviderAdapters,
  normalizeArchivalCandidate,
  normalizeArchivalRights,
  searchDpla,
  searchInternetArchive,
  searchLoc,
  searchNara,
  searchNoaaPhoto,
  searchUsgs,
  searchCommonsAgency,
  fetchUsgsEarthquakeData,
  isBotChallengeResponse,
  DPLA_ALLOWED_RIGHTS,
} from "./lib/providers/archival_sources.mjs";
import {supportedProviderIds} from "./lib/provider_clients.mjs";
import {SOURCE_QUERY_CONTRACTS} from "./lib/source_query_contract.mjs";

const fixture = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build/fixtures/providers/archival_sources.json"), "utf8"));
const assertTyped = async (task, code) => {
  await assert.rejects(task, error => error instanceof ProviderAdapterError && error.code === code);
};

assert.deepEqual([...ARCHIVAL_PROVIDER_IDS], ["nara", "loc", "dpla", "internet-archive", "noaa-photo", "usgs", "commons-agency"]);
for (const id of ARCHIVAL_PROVIDER_IDS) {
  assert.ok(archivalProviderAdapters[id], `${id} adapter exported`);
  assert.ok(supportedProviderIds.includes(id), `${id} registered in provider clients`);
  assert.ok(SOURCE_QUERY_CONTRACTS[id], `${id} source query contract registered`);
}
assert.equal(isBotChallengeResponse("<!doctype html><title>Just a moment...</title>"), true);
assert.equal(isBotChallengeResponse({responseBody: "Please enable JavaScript and cookies"}), true);
assert.equal(isBotChallengeResponse({message: "403 Forbidden"}), false);
assert.ok(DPLA_ALLOWED_RIGHTS.includes("http://rightsstatements.org/vocab/NoC-US/1.0/"));

assert.equal(normalizeArchivalRights("loc", "http://rightsstatements.org/vocab/NoC-US/1.0/").normalizedClass, "public-domain");
assert.equal(normalizeArchivalRights("dpla", "https://creativecommons.org/publicdomain/zero/1.0/").normalizedClass, "cc0");
assert.equal(normalizeArchivalRights("dpla", "https://creativecommons.org/licenses/by/4.0/").normalizedClass, "cc-by");
assert.equal(normalizeArchivalRights("dpla", "https://creativecommons.org/licenses/by-sa/4.0/").normalizedClass, "cc-by-sa");
for (const restricted of ["http://rightsstatements.org/vocab/InC/1.0/", "All rights reserved", "Use by permission", "CC-BY-NC 4.0", ""]) {
  assert.equal(normalizeArchivalRights("dpla", restricted).usable, false, `restricted rights rejected: ${restricted || "missing"}`);
}
assert.equal(normalizeArchivalRights("loc", "No known restrictions").usable, false, "LoC advisory is not silently promoted to public domain");
assert.equal(normalizeArchivalRights("internet-archive", "NOT_IN_COPYRIGHT").normalizedClass, "public-domain");
assert.equal(normalizeArchivalRights("internet-archive", "UNDER COPYRIGHT").usable, false);
assert.equal(normalizeArchivalRights("internet-archive", "UNDER_COPYRIGHT").usable, false);
assert.equal(normalizeArchivalRights("noaa-photo", "", {agencyPublicDomain: true}).normalizedClass, "public-domain");
assert.throws(() => normalizeArchivalCandidate("loc", "earthquake", {providerId: "missing-rights", downloadUrl: "https://example.test/a.jpg", recordUrl: "https://example.test/r"}), error => error.code === "rights-not-usable");
assert.throws(() => normalizeArchivalCandidate("loc", "earthquake", {providerId: "bad", downloadUrl: "https://example.test/a.jpg", recordUrl: "https://example.test/r", rawRights: "All rights reserved"}), error => error.code === "rights-not-usable");

const env = {NARA_API_KEY: "fixture-nara-key", DPLA_API_KEY: "fixture-dpla-key"};
const calls = [];
const mockRequest = async (url) => {
  calls.push(url);
  if (url.includes("catalog.archives.gov")) return fixture.nara.body;
  if (url.includes("www.loc.gov/item")) return fixture.loc.detail;
  if (url.includes("www.loc.gov/photos")) return fixture.loc.search;
  if (url.includes("api.dp.la")) return fixture.dpla;
  if (url.includes("archive.org/advancedsearch")) return fixture["internet-archive"].search;
  if (url.includes("archive.org/metadata")) return fixture["internet-archive"].metadata;
  if (url.includes("photolib.noaa.gov")) return fixture["noaa-photo"];
  if (url.includes("sciencebase.gov")) return fixture.usgs;
  if (url.includes("commons.wikimedia.org")) {
    if (url.includes("list=search")) return fixture["commons-agency"].search;
    return fixture["commons-agency"].info;
  }
  throw new Error(`unexpected fixture URL: ${url}`);
};

const nara = await searchNara("Hoover Dam construction", {limit: 1, env, requestJson: mockRequest});
assert.equal(nara.candidates.length, 1, "NARA limit bounds normalized candidates");
assert.equal(nara.candidates[0].license, "public-domain");
assert.equal(nara.candidates[0].mime, "image/jpeg");
assert.equal(nara.candidates[0].sourcePageUrl, nara.candidates[0].recordUrl);
assert.equal(nara.candidates[0].rightsStatement, nara.candidates[0].rawRights);
assert.equal(nara.totalAvailable, 2);
assert.ok(calls.some(url => url.includes("availableOnline=true") && url.includes("limit=25")), "NARA requests a large available-online page");
let naraPages = 0;
const paginatedNara = await searchNara("Hoover Dam construction", {limit: 2, env, requestJson: async url => {
  naraPages++;
  const from = Number(new URL(url).searchParams.get("from") || 0);
  const base = from / 25;
  return {body: {hits: {total: {value: 100}, hits: Array.from({length: 25}, (_, index) => ({_id: `${base}-${index}`, _source: {record: {naId: `${base}-${index}`, title: `Hoover Dam construction ${base}-${index}`, digitalObjects: [{objectUrl: `https://example.test/nara/${base}-${index}.jpg`}], useRestriction: {status: "Unrestricted"}}}}))}}};
}});
assert.equal(paginatedNara.candidates.length, 2);
assert.equal(naraPages, 1, "NARA stops once the requested usable candidate limit is met");
const loc = await searchLoc("earthquake 1906 San Francisco", {limit: 1, requestJson: mockRequest});
assert.equal(loc.candidates.length, 1);
assert.equal(loc.candidates[0].recordUrl, "https://www.loc.gov/item/loc-1/");
const dpla = await searchDpla("Hoover Dam construction", {limit: 2, env, requestJson: mockRequest});
assert.equal(dpla.candidates.length, 2, "DPLA rights-usable items include preview-only records");
assert.equal(dpla.candidates[0].license, "public-domain");
const dplaCall = calls.find(url => url.includes("api.dp.la/v2/items"));
assert.ok(dplaCall, "DPLA request captured");
const dplaParams = new URL(dplaCall).searchParams;
assert.equal(dplaParams.get("rights"), '"http://rightsstatements.org/vocab/NoC-US/1.0/"', "DPLA quotes rights URI");
assert.equal(dplaParams.get("exact_field_match"), "true", "DPLA enables exact field matching");
assert.equal(dplaParams.get("sourceResource.type"), "image", "DPLA preserves case-sensitive sourceResource.type");
assert.equal(dpla.candidates[0].downloadUrl, "https://example.test/dpla/map-full.jpg", "DPLA never promotes object thumbnail to asset");
assert.notEqual(dpla.candidates[0].downloadUrl, "https://example.test/dpla/map-thumb.jpg");
assert.equal(dpla.candidates[0].thumbnailUrl, "https://example.test/dpla/map-thumb.jpg");
assert.equal(dpla.candidates[0].fullResolutionRequired, true);
assert.equal(dpla.candidates[0].mediaResolutionSource, "hasView");
assert.equal(dpla.candidates[0].finalMediaEligible, true);
assert.equal(dpla.candidates[1].previewOnly, true);
assert.equal(dpla.candidates[1].mediaResolutionSource, "pending");
assert.equal(dpla.candidates[1].finalMediaEligible, false);
assert.equal(dpla.diagnostics.returnedDocs, 4);
assert.equal(dpla.diagnostics.fullResolutionResolved, 2);
const dplaIiif = await searchDpla("Hoover Dam construction", {limit: 3, env, requestJson: mockRequest});
assert.equal(dplaIiif.diagnostics.returnedDocs, 4);
assert.equal(dplaIiif.diagnostics.fullResolutionResolved, 2);
assert.equal(dplaIiif.candidates.find(candidate => candidate.providerId === "dpla-4").mediaResolutionSource, "iiif-manifest");
const partnerDocs = [
  {id: "partner-contentdm", object: "https://example.test/contentdm-thumb.jpg", isShownAt: "https://library.contentdm.example/digital/collection/photos/id/42", width: 2400, height: 1600, sourceResource: {type: "image", rights: ["http://rightsstatements.org/vocab/NoC-US/1.0/"]}},
  {id: "partner-digital-commonwealth", object: "https://example.test/dc-thumb.jpg", isShownAt: "https://www.digitalcommonwealth.org/search/commonwealth:abc", provider: {name: "Digital Commonwealth"}, sourceResource: {type: "image", rights: ["http://rightsstatements.org/vocab/NoC-US/1.0/"]}},
  {id: "partner-calisphere", object: "https://example.test/cali-thumb.jpg", isShownAt: "https://calisphere.org/item/abc/", provider: {name: "Calisphere"}, calisphere: {iiifManifest: {items: [{items: [{items: [{body: {id: "https://example.test/cali-service", width: 2200, height: 1400}}]}]}]}}, sourceResource: {type: "image", rights: ["http://rightsstatements.org/vocab/NoC-US/1.0/"]}},
  {id: "partner-nara", object: "https://example.test/nara-thumb.jpg", isShownAt: "https://catalog.archives.gov/id/123", provider: {name: "National Archives"}, width: 2600, height: 1700, objectUrl: "https://catalog.archives.gov/media/nara-full.jpg", sourceResource: {type: "image", rights: ["http://rightsstatements.org/vocab/NoC-US/1.0/"]}},
];
const partnerResult = await searchDpla("partner resolution", {limit: 4, env, geometryTarget: {width: 1000, height: 800}, requestJson: async url => {
  if (url.includes("/manifest")) return {items: [{items: [{items: [{body: {id: "https://example.test/dc-service", width: 2400, height: 1600}}]}]}]};
  return {count: partnerDocs.length, start: 0, limit: 25, docs: partnerDocs};
}});
assert.equal(partnerResult.diagnostics.fullResolutionResolved, 4, "top DPLA partner resolvers must produce geometry-qualified files");
assert.equal(partnerResult.diagnostics.resolutionByPartner["Digital Commonwealth"].resolved, 1);
assert.equal(partnerResult.candidates.find(candidate => candidate.providerId === "partner-contentdm").mediaResolutionSource, "contentdm");
assert.equal(partnerResult.candidates.find(candidate => candidate.providerId === "partner-digital-commonwealth").mediaResolutionSource, "digital-commonwealth-iiif");
assert.equal(partnerResult.candidates.find(candidate => candidate.providerId === "partner-calisphere").mediaResolutionSource, "calisphere-iiif");
assert.equal(partnerResult.candidates.find(candidate => candidate.providerId === "partner-nara").mediaResolutionSource, "nara-objectUrl");
const ia = await searchInternetArchive("Hoover Dam construction", {limit: 1, mediaType: "video", requestJson: mockRequest});
assert.equal(ia.candidates.length, 1);
assert.equal(ia.candidates[0].mediaType, "video");
const iaCall = calls.find(url => url.includes("archive.org/advancedsearch"));
assert.ok(iaCall, "Internet Archive request captured");
const iaQuery = new URL(iaCall).searchParams.get("q");
assert.match(iaQuery, /collection:\(prelinger OR fedflix\)/);
assert.match(iaQuery, /mediatype:\(movies\)/);
assert.doesNotMatch(iaQuery, /licenseurl:/);
await assertTyped(() => searchInternetArchive("broken query", {mediaType: "video", requestJson: async url => {
  if (url.includes("advancedsearch")) return fixture["internet-archive"].error;
  return fixture["internet-archive"].metadata;
}},), "provider-request-failed");
const noaa = await searchNoaaPhoto("deep sea submersible", {limit: 1, requestJson: mockRequest});
assert.equal(noaa.candidates[0].license, "public-domain");
assert.match(noaa.candidates[0].attribution, /NOAA/);
const usgs = await searchUsgs("earthquake 1906 San Francisco", {limit: 1, requestJson: mockRequest});
assert.equal(usgs.candidates[0].license, "public-domain");
assert.match(usgs.candidates[0].attribution, /USGS|Geological Survey/);
const usgsEvents = await fetchUsgsEarthquakeData({requestJson: async url => {
  calls.push(url);
  return {metadata: {count: 1}, features: [{id: "event-1906", properties: {title: "1906 San Francisco earthquake"}}]};
}});
assert.equal(usgsEvents.events.length, 1);
assert.match(usgsEvents.responseShape, /data-only/);
const commons = await searchCommonsAgency("deep sea submersible", {limit: 1, agency: "NOAA", env, requestJson: mockRequest});
assert.equal(commons.candidates.length, 1);
assert.equal(commons.candidates[0].provider, "commons-agency");
assert.equal(commons.candidates[0].originatingAgency, "NOAA");
assert.equal(commons.candidates[0].commonsFilePageUrl, "https://commons.wikimedia.org/wiki/File:NOAA_submersible.jpg");
assert.match(commons.candidates[0].licenseTemplate, /PD-USGov-NOAA/);
const commonsCall = calls.find(url => url.includes("commons.wikimedia.org") && url.includes("list=search"));
assert.match(new URL(commonsCall).searchParams.get("srsearch"), /hastemplate:PD-USGov-NOAA/);
assert.ok(calls.length >= 7, "item-detail adapters resolve their detail requests");
const commonsEmpty = await searchCommonsAgency("no matching files", {limit: 1, agency: "NOAA", env, requestJson: async url => {
  if (url.includes("list=search")) return {query: {searchinfo: {totalhits: 0}, search: []}};
  return fixture["commons-agency"].info;
}});
assert.equal(commonsEmpty.candidates.length, 0);
assert.equal(commonsEmpty.diagnostics.rejectionReasons["no-search-results"], 1);

await assertTyped(() => searchNara("missing key", {env: {}, requestJson: mockRequest}), "missing-credential");
await assertTyped(() => searchDpla("missing key", {env: {}, requestJson: mockRequest}), "missing-credential");
await assertTyped(() => searchNoaaPhoto("transport", {requestJson: async () => { const error = new Error("429 throttled"); error.status = 429; error.retryAfterMs = 1000; throw error; }}), "rate-limited");
await assertTyped(() => searchLoc("blocked", {requestJson: async () => ({message: "Just a moment..."})}), "provider-blocked-bot-challenge");
await assertTyped(() => searchNoaaPhoto("blocked", {requestJson: async () => ({body: "<!doctype html><title>Just a moment...</title>"})}), "provider-blocked-bot-challenge");
await assertTyped(() => searchUsgs("blocked", {requestJson: async () => ({responseBody: "Checking your browser before accessing"})}), "provider-blocked-bot-challenge");

console.log(`test_archival_sources: PASS (${ARCHIVAL_PROVIDER_IDS.length} adapters, rights mapping/rejection, normalization, detail resolution, pagination bounds, missing-key and typed transport errors)`);
