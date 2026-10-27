#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {ARCHIVAL_PROVIDER_IDS,
  ProviderAdapterError,
  archivalProviderAdapters,
  normalizeArchivalCandidate,
  normalizeArchivalRights,
  searchDpla,
  searchInternetArchive,
  searchLoc,
  searchLocLabs,
  refreshLocLabsIndex,
  fetchLocMedia,
  searchNara,
  searchNoaaPhoto,
  searchUsgs,
  searchCommonsAgency,
  fetchUsgsEarthquakeData,
  isBotChallengeResponse,
  DPLA_ALLOWED_RIGHTS,
  buildNaraCatalogQuery,
  locIiifCropUrl,
  fetchLocIiifInfo,
  searchLocDocumentText,
  fetchUsgs3depProfile,
  searchUsgs3depDemTiles} from "./lib/providers/archival_sources.mjs";
import {searchProvider, supportedProviderIds} from "./lib/provider_clients.mjs";
import {SOURCE_QUERY_CONTRACTS} from "./lib/source_query_contract.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const fixture = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build/fixtures/providers/archival_sources.json"), "utf8"));
const recordedArchiveAdapters = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build/fixtures/providers/archive_adapter_contracts.json"), "utf8"));
const commonsW786Fixtures = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build/tools/fixtures/w786/commons_api_responses.json"), "utf8"));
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

const wikimediaTransportCalls = [];
const wikimedia = await searchProvider("wikimedia", recordedArchiveAdapters.wikimedia.query, {
  limit: 5, mediaType: "image", env: {DOCUMENTARY_USER_AGENT: "W209 fixture", WIKIMEDIA_ACCESS_TOKEN: "fixture-token"},
  requestJson: async url => {
    wikimediaTransportCalls.push(String(url));
    return String(url).includes("list=search") ? recordedArchiveAdapters.wikimedia.search : recordedArchiveAdapters.wikimedia.info;
  },
});
assert.equal(wikimedia.candidates.length > 0, true, "reviewed not-documented query-limit evidence permits the qualified Wikimedia route");
assert.ok(wikimediaTransportCalls.length > 0, "Wikimedia qualification uses the injected offline transport");

const europeana = await searchProvider("europeana", recordedArchiveAdapters.europeana.query, {
  limit: 3, mediaType: "image", env: {EUROPEANA_API_KEY: "fixture-key"}, requestJson: async () => recordedArchiveAdapters.europeana.search,
});
assert.equal(europeana.candidates.length > 0, true, "reviewed not-documented query-limit evidence permits the live-qualified Europeana route");
const recordedCommonsAgency = await searchCommonsAgency(recordedArchiveAdapters.commonsAgency.query, {
  limit: 3, agency: "NOAA", env: {DOCUMENTARY_USER_AGENT: "W209 fixture"},
  requestJson: async url => String(url).includes("list=search") ? recordedArchiveAdapters.commonsAgency.search : recordedArchiveAdapters.commonsAgency.info,
});
assert.equal(recordedCommonsAgency.totalAvailable, recordedArchiveAdapters.commonsAgency.search.query.searchinfo.totalhits, "Commons agency totalhits survives normalization");
assert.ok(recordedCommonsAgency.candidates.every(candidate => candidate.rawRights && candidate.rightsStatus === "machine-recognized"), "Commons agency candidates retain explicit item-level public-domain/CC evidence");

assert.equal(normalizeArchivalRights("loc", "http://rightsstatements.org/vocab/NoC-US/1.0/").normalizedClass, "public-domain");
assert.equal(normalizeArchivalRights("dpla", "https://creativecommons.org/publicdomain/zero/1.0/").normalizedClass, "cc0");
assert.equal(normalizeArchivalRights("dpla", "https://creativecommons.org/licenses/by/4.0/").normalizedClass, "cc-by");
assert.equal(normalizeArchivalRights("dpla", "https://creativecommons.org/licenses/by-sa/4.0/").normalizedClass, "cc-by-sa");
for (const restricted of ["http://rightsstatements.org/vocab/InC/1.0/", "All rights reserved", "Use by permission", "CC-BY-NC 4.0", ""]) {
  assert.equal(normalizeArchivalRights("dpla", restricted).usable, false, `restricted rights rejected: ${restricted || "missing"}`);
}
assert.equal(normalizeArchivalRights("loc", "No known restrictions").usable, true, "LoC's explicit no-known-restrictions advisory is usable");
assert.equal(normalizeArchivalRights("internet-archive", "NOT_IN_COPYRIGHT").normalizedClass, "public-domain");
assert.equal(normalizeArchivalRights("internet-archive", "UNDER COPYRIGHT").usable, false);
assert.equal(normalizeArchivalRights("internet-archive", "UNDER_COPYRIGHT").usable, false);
assert.equal(normalizeArchivalRights("noaa-photo", "", {agencyPublicDomain: true}).normalizedClass, "review-required", "agency identity cannot supply missing rights evidence");
const missingRightsCandidate = normalizeArchivalCandidate("loc", "earthquake", {providerId: "missing-rights", downloadUrl: "https://example.test/a.jpg", recordUrl: "https://example.test/r"});
assert.equal(missingRightsCandidate.license, null, "missing rights remain unknown for CandidateV2 normalization");
const restrictedCandidate = normalizeArchivalCandidate("loc", "earthquake", {providerId: "bad", downloadUrl: "https://example.test/a.jpg", recordUrl: "https://example.test/r", rawRights: "All rights reserved"});
assert.equal(restrictedCandidate.license, "review-required", "explicit restrictions are retained for typed invalid-rights normalization");

const env = {NARA_API_KEY: "fixture-nara-key", DPLA_API_KEY: "fixture-dpla-key"};
const calls = [];
const mockRequest = async (url) => {
  calls.push(url);
  if (url.includes("catalog.archives.gov")) return fixture.nara.body;
  if (url.includes("www.loc.gov/item")) return fixture.loc.detail;
  if (url.includes("www.loc.gov/photos")) return {...fixture.loc.search, results: fixture.loc.search.results.map(item => ({...item, rights_advisory: fixture.loc.detail.rights_advisory}))};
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
assert.equal(nara.candidates[0].license, "no-known-restrictions");
assert.equal(nara.candidates[0].rights.status, "KNOWN");
assert.equal(nara.candidates[0].rights.evidenceUri, nara.candidates[0].recordUrl);
assert.match(nara.candidates[0].attribution, /National Archives/);
assert.equal(nara.candidates[0].mime, null, "MIME is not inferred from a filename extension");
assert.equal(nara.candidates[0].sourcePageUrl, nara.candidates[0].recordUrl);
assert.equal(nara.candidates[0].rightsStatement, nara.candidates[0].rawRights);
assert.equal(nara.totalAvailable, 2);
assert.ok(calls.some(url => url.includes("availableOnline=true") && url.includes("limit=25")), "NARA requests a large available-online page");
// NARA filters are URL parameters; as q field clauses they matched nothing (live 2026-10-13: 0 vs 617 results).
assert.deepEqual(buildNaraCatalogQuery("Hoover Dam", {startDate:"1930",endDate:"1940",series:"Public Works",typeOfMaterials:"Photographs",fieldFilters:{recordGroupNumber:"115"}}), {q:"Hoover Dam",recordGroupNumber:"115",startDate:"1930-01-01",endDate:"1940-12-31",seriesTitle:"Public Works",typeOfMaterials:"Photographs"});
assert.throws(() => buildNaraCatalogQuery("Hoover Dam", {fieldFilters:{recordGroupNumber:["50","60"]}}), /must be one non-empty value/);
let naraFilteredUrl="";
const naraMetadata=await searchNara("Hoover Dam",{limit:1,env,startDate:"1930",endDate:"1940",series:"Public Works",typeOfMaterials:"Photographs",requestJson:async url=>{
  naraFilteredUrl=url;
  return {
    body:{hits:{total:{value:1},hits:[{_source:{record:{naId:"ARC-123",title:"Hoover Dam construction photograph",seriesTitle:"Public Works",typeOfMaterials:["Photographs"],digitalObjects:[{objectUrl:"https://example.test/arc-123.jpg",objectType:"Still Image",objectFilename:"dam.jpg",objectFileSize:2048}],useRestriction:{status:"Unrestricted"},extractedText:"OCR words from a digitized label"}}}]}},
    aggregations:{typeOfMaterials:[{key:"Photographs",doc_count:1}]},
  };
}});
assert.equal(new URL(naraFilteredUrl).searchParams.get("q"),"Hoover Dam");
assert.equal(new URL(naraFilteredUrl).searchParams.get("typeOfMaterials"),"Photographs");
assert.equal(new URL(naraFilteredUrl).searchParams.get("startDate"),"1930-01-01");
assert.equal(new URL(naraFilteredUrl).searchParams.get("facet"),"true");
assert.equal(naraMetadata.candidates[0].providerMetadata.arcId,"ARC-123");
assert.equal(naraMetadata.candidates[0].providerMetadata.digitalObjects[0].filename,"dam.jpg");
assert.equal(naraMetadata.candidates[0].providerMetadata.ocrText,"OCR words from a digitized label");
assert.equal(naraMetadata.facets.typeOfMaterials[0].key,"Photographs");
let naraPages = 0;
const paginatedNara = await searchNara("Hoover Dam construction", {limit: 2, env, requestJson: async url => {
  naraPages++;
  const from = Number(new URL(url).searchParams.get("from") || 0);
  const base = from / 25;
  return {body: {hits: {total: {value: 100}, hits: Array.from({length: 25}, (_, index) => ({_id: `${base}-${index}`, _source: {record: {naId: `${base}-${index}`, title: `Hoover Dam construction ${base}-${index}`, digitalObjects: [{objectUrl: `https://example.test/nara/${base}-${index}.jpg`}], useRestriction: {status: "Unrestricted"}}}}))}}};
}});
assert.equal(paginatedNara.candidates.length, 2);
assert.equal(naraPages, 1, "NARA stops once the requested usable candidate limit is met");
const locStateDir = makeTestTempDir("loc-json-limiter-");
const loc = await searchLoc("earthquake 1906 San Francisco", {limit: 1, requestJson: mockRequest, stateDir: locStateDir});
assert.equal(loc.candidates.length, 1);
assert.equal(loc.candidates[0].recordUrl, "https://www.loc.gov/item/loc-1/");
assert.match(loc.candidates[0].downloadUrl, /tile\.loc\.gov\/image-services\/iiif\/service:pnp:abc:abc123\/full\/pct:100\/0\/default\.jpg/);
assert.equal(loc.candidates[0].rightsStatement, fixture.loc.detail.rights_advisory, "LoC advisory is retained verbatim from the search result");
assert.equal(locIiifCropUrl("https://tile.loc.gov/image-services/iiif/service:pnp:abc:abc123/full/pct:100/0/default.jpg",{region:"pct:10,20,30,40",size:"1200,",format:"jpg"}),"https://tile.loc.gov/image-services/iiif/service:pnp:abc:abc123/pct:10,20,30,40/1200,/0/default.jpg");
await assert.rejects(Promise.resolve().then(()=>locIiifCropUrl("https://example.test/image.jpg",{region:"full"})),error=>error.code==="invalid-media-host");
const locIiifState=makeTestTempDir("loc-iiif-info-");
const locInfo=await fetchLocIiifInfo("https://tile.loc.gov/image-services/iiif/service:pnp:abc:abc123/full/max/0/default.jpg",{stateDir:locIiifState,requestJson:async url=>{assert.match(url,/info\.json$/);return{id:"service:pnp:abc:abc123",width:4000,height:3000,profile:["level2"],tiles:[{width:512,height:512} ]};}});
assert.equal(locInfo.width,4000);assert.equal(locInfo.height,3000);assert.equal(locInfo.tiles.length,1);
const locTextState=makeTestTempDir("loc-text-search-");
const locText=await searchLocDocumentText("bridge",{segment:"loc.natlib.ihas.200153681.0",stateDir:locTextState,requestJson:async url=>{const params=new URL(url).searchParams;assert.equal(params.get("full_text"),"1");assert.equal(params.get("q"),"bridge");assert.equal(params.get("relevant_snippet"),"1");return{full_text:"Bridge inspection report",relevant_snippets:["bridge inspection"],words:[{text:"Bridge",x:10,y:20,width:50,height:12}]};}});
assert.equal(locText.text,"Bridge inspection report");assert.equal(locText.words[0].x,10);assert.equal(locText.matchedSnippets[0],"bridge inspection");
removeTempDirSafe(locIiifState);removeTempDirSafe(locTextState);
const locSearchCalls = calls.filter(url => url.includes("www.loc.gov/photos"));
assert.equal(locSearchCalls.length, 1, "one LOC search serves the requested result set");
const locParams = new URL(locSearchCalls[0]).searchParams;
assert.equal(locParams.get("at"), "results,pagination");
assert.equal(locParams.get("c"), "1");
assert.ok(locParams.getAll("fa").includes("online-format:image"));
assert.ok(locParams.getAll("fa").includes("access-restricted:false"));
assert.equal(calls.filter(url => /www\.loc\.gov\/item\//i.test(url)).length, 0, "search never fetches per-result item details");
const loc25StateDir = makeTestTempDir("loc-25-limiter-");
const loc25Calls = [];
const loc25 = await searchLoc("bridge construction", {limit: 25, requestJson: async url => {
  loc25Calls.push(url);
  return {results: Array.from({length: 25}, (_, index) => ({
    id: `https://www.loc.gov/item/loc-bridge-${index}/`,
    title: `Bridge construction ${index}`,
    image_url: {full: `https://tile.loc.gov/image-services/iiif/service:pnp:bridge:${index}/full/pct:25/0/default.jpg`},
    rights_advisory: "No known restrictions on publication.",
  })), pagination: {total: 25}};
}, stateDir: loc25StateDir});
assert.equal(loc25.candidates.length, 25, "one bounded LoC page can satisfy a 25-result query");
assert.equal(loc25Calls.length, 1, "25 LoC results consume one JSON request");
assert.equal(new URL(loc25Calls[0]).searchParams.get("c"), "25");
assert.equal(calls.filter(url => /www\.loc\.gov\/item\//i.test(url)).length, 0, "25-result search performs no per-result item requests");
const locMediaDir = makeTestTempDir("loc-media-limiter-");
let locMediaCalls = 0;
const locMediaResponse = await fetchLocMedia("https://tile.loc.gov/storage-services/service/pnp/test/bridge_v.jpg", {
  stateDir: locMediaDir,
  fetchImpl: async url => { locMediaCalls++; assert.match(url, /tile\.loc\.gov\/image-services\/iiif\/.+\/full\/pct:100\/0\/default\.jpg/); return new Response(new Uint8Array([1, 2, 3]), {status: 200, headers: {"content-type": "image/jpeg"}}); },
});
assert.equal(locMediaResponse.status, 200);
assert.equal(locMediaCalls, 1, "tile media request goes through loc-media limiter");
const locRetryStateDir = makeTestTempDir("loc-media-retry-");
let locRetryCalls = 0;
await fetchLocMedia("https://tile.loc.gov/storage-services/service/pnp/test/retry_v.jpg", {
  stateDir: locRetryStateDir,
  fetchImpl: async () => {
    locRetryCalls++;
    if (locRetryCalls === 1) throw Object.assign(new Error("socket hang up"), {code: "ECONNRESET"});
    return new Response(new Uint8Array([1, 2, 3]), {status: 200, headers: {"content-type": "image/jpeg"}});
  },
});
assert.equal(locRetryCalls, 2, "transient LoC media transport failure gets a bounded retry through the host limiter");
await assert.rejects(fetchLocMedia("https://example.test/image.jpg", {stateDir: locMediaDir, fetchImpl: async () => { throw new Error("must not request other hosts"); }}), error => error.code === "invalid-media-host");
const locLabsRoot = makeTestTempDir("loc-labs-index-");
const locLabsNow = Date.parse("2026-09-24T00:00:00.000Z");
const locLabsData = {
  "free-to-use": [{Id: "https://www.loc.gov/item/bridge-1/", Url: "https://www.loc.gov/item/bridge-1/", Title: "Bridge construction in Detroit", Date: "1930", Location_text: ["Detroit, Michigan"], Subjects: ["bridges", "construction"], Online_format: ["Image"], Preview_url: ["https://tile.loc.gov/storage-services/service/pnp/test/bridge_150px.jpg#h=120&w=150", "https://tile.loc.gov/storage-services/service/pnp/test/bridge_v.jpg#h=1600&w=2000"], Rights: ["No known restrictions on publication."]}],
  stereographs: [{Id: "https://www.loc.gov/item/bridge-2/", Url: "https://www.loc.gov/item/bridge-2/", Title: "Historic bridge crossing", Date: "1901", Location_text: ["Olivet, Michigan"], Online_format: ["Image"], Preview_url: ["https://tile.loc.gov/storage-services/service/pnp/stereo/bridge_150px.jpg", "https://tile.loc.gov/storage-services/service/pnp/stereo/bridgev.jpg"], Rights: ["Public domain."]}],
  sanborn: [{Id: "https://www.loc.gov/item/map-1/", Url: "https://www.loc.gov/item/map-1/", Title: "Sanborn map of Detroit", Date: "1918-05", Location_text: ["Detroit, Michigan"], Online_format: ["Image"], Preview_url: ["https://tile.loc.gov/image-services/iiif/service:gmd:test:map/full/pct:25/0/default.jpg#h=1926&w=1627"], Rights: ["Free to use."]}],
};
let initialLocLabsFetches = 0;
const initialLocLabs = await refreshLocLabsIndex({root: locLabsRoot, now: locLabsNow, fetchImpl: async (url) => {
  initialLocLabsFetches++;
  if (initialLocLabsFetches === 1) throw Object.assign(new Error("temporary TLS socket failure"), {code: "ECONNRESET"});
  const id = url.includes("free-to-use") ? "free-to-use" : url.includes("stereographs") ? "stereographs" : "sanborn";
  return new Response(JSON.stringify(locLabsData[id]), {status: 200, headers: {etag: `\"${id}-v1\"`, "last-modified": "Thu, 24 Sep 2026 00:00:00 GMT"}});
}});
assert.equal(initialLocLabsFetches, 4, "the offline index retries one transient transport failure and refreshes all three configured package metadata sets");
assert.equal(initialLocLabs.recordCount, 3);
const labsSearch = await searchLocLabs("bridge construction", {records: initialLocLabs.records, limit: 5, location: "Detroit", dates: "1900-1940"});
assert.equal(labsSearch.candidates.length, 1, "local keyword/date/location filters combine without a provider query");
assert.equal(labsSearch.candidates[0].providerId, "https://www.loc.gov/item/bridge-1/");
assert.match(labsSearch.candidates[0].downloadUrl, /image-services\/iiif\/service:pnp:test:bridge_v\/full\/pct:100\/0\/default\.jpg/);
assert.equal(labsSearch.candidates[0].rightsStatement, "No known restrictions on publication.");
const falseFriendRecords = [
  {...locLabsData["free-to-use"][0], Id: "https://www.loc.gov/item/ff-1/", Url: "https://www.loc.gov/item/ff-1/", Title: "Damage to Fort Sumter after bombardment"},
  {...locLabsData["free-to-use"][0], Id: "https://www.loc.gov/item/ff-2/", Url: "https://www.loc.gov/item/ff-2/", Title: "Landing field / Wilbur Henry Adams"},
  {...locLabsData["free-to-use"][0], Id: "https://www.loc.gov/item/ff-3/", Url: "https://www.loc.gov/item/ff-3/", Title: "Mill dam on the river"},
  {...locLabsData["free-to-use"][0], Id: "https://www.loc.gov/item/ff-4/", Url: "https://www.loc.gov/item/ff-4/", Title: "Hoover Dam spillway"},
];
const wordSearch = await searchLocLabs("hoover dam", {records: falseFriendRecords, limit: 10});
assert.deepEqual(wordSearch.candidates.map(row => row.providerId), ["https://www.loc.gov/item/ff-4/"], "LOC Labs matches whole words and needs both terms of a two-word query: no 'Damage', 'Adams' or one-word 'dam' hits");
let conditionalHeaders = [];
const weekLater = locLabsNow + 8 * 24 * 60 * 60 * 1000;
const conditionalRefresh = await refreshLocLabsIndex({root: locLabsRoot, now: weekLater, fetchImpl: async (url, options) => {
  const id = url.includes("free-to-use") ? "free-to-use" : url.includes("stereographs") ? "stereographs" : "sanborn";
  conditionalHeaders.push(options.headers);
  assert.equal(options.headers["If-None-Match"], `\"${id}-v1\"`);
  assert.equal(options.headers["If-Modified-Since"], "Thu, 24 Sep 2026 00:00:00 GMT");
  return new Response(null, {status: 304});
}});
assert.equal(conditionalRefresh.packages.filter(item => item.status === "not-modified").length, 3, "stale package metadata is conditionally refreshed");
let recentLocLabsFetches = 0;
await refreshLocLabsIndex({root: locLabsRoot, now: weekLater + 24 * 60 * 60 * 1000, fetchImpl: async () => { recentLocLabsFetches++; throw new Error("fresh weekly cache must not fetch"); }});
assert.equal(recentLocLabsFetches, 0, "a 304 validation starts a new weekly refresh window");
const partialLocLabsRoot = makeTestTempDir("loc-labs-partial-index-");
let partialRefreshCalls = 0;
const partialIndex = await refreshLocLabsIndex({root: partialLocLabsRoot, now: locLabsNow, fetchImpl: async url => {
  partialRefreshCalls++;
  if (url.includes("sanborn")) throw new Error("fixture timeout");
  const id = url.includes("free-to-use") ? "free-to-use" : "stereographs";
  return new Response(JSON.stringify(locLabsData[id]), {status: 200, headers: {etag: `\"${id}-partial\"`}});
}});
assert.equal(partialRefreshCalls, 3);
assert.equal(partialIndex.recordCount, 2, "complete independent package files remain available when another package fails");
assert.equal(partialIndex.complete, false, "a missing package is never reported as a complete index");
assert.equal(partialIndex.packages.find(item => item.id === "sanborn").status, "unavailable");
let repeatedPackageCalls = 0;
const partialOfflineSearch = await searchLocLabs("bridge", {root: partialLocLabsRoot, now: locLabsNow + 1000, limit: 5, fetchImpl: async () => { repeatedPackageCalls++; throw new Error("a package failure must be deferred for the weekly window"); }});
assert.equal(repeatedPackageCalls, 0, "an identical failed package refresh is not retried within the weekly window");
assert.equal(partialOfflineSearch.diagnostics.complete, false);
assert.equal(partialOfflineSearch.diagnostics.unavailablePackages[0].status, "unavailable-cooldown");
assert.ok(partialOfflineSearch.candidates.length > 0, "complete cached package records remain locally searchable with an explicit incomplete-index diagnostic");
removeTempDirSafe(partialLocLabsRoot);
const dpla = await searchDpla("Hoover Dam construction", {limit: 2, env, requestJson: mockRequest});
assert.equal(dpla.candidates.length, 2, "DPLA returns only full-resolution-resolved items (W671: previews never become render sources)");
assert.equal(dpla.candidates[0].license, "public-domain");
const dplaCall = calls.find(url => url.includes("api.dp.la/v2/items"));
assert.ok(dplaCall, "DPLA request captured");
const dplaParams = new URL(dplaCall).searchParams;
assert.equal(dplaParams.get("rights"), '"http://rightsstatements.org/vocab/NoC-US/1.0/"', "DPLA requests the top-level rights field");
assert.equal(dplaParams.get("exact_field_match"), "true", "DPLA enables exact field matching");
assert.equal(dplaParams.get("sourceResource.type"), "image", "DPLA preserves case-sensitive sourceResource.type");
assert.equal(dpla.candidates[0].downloadUrl, "https://example.test/dpla/map-full.jpg", "DPLA never promotes object thumbnail to asset");
assert.notEqual(dpla.candidates[0].downloadUrl, "https://example.test/dpla/map-thumb.jpg");
assert.equal(dpla.candidates[0].thumbnailUrl, "https://example.test/dpla/map-thumb.jpg");
assert.equal(dpla.candidates[0].fullResolutionRequired, true);
assert.equal(dpla.candidates[0].mediaResolutionSource, "dpla-mediaMaster");
assert.equal(dpla.candidates[0].finalMediaEligible, true);
assert.equal(dpla.candidates[0].rawRights, "http://rightsstatements.org/vocab/NoC-US/1.0/");
assert.ok(dpla.candidates.every(item => item.previewOnly === false && item.finalMediaEligible === true), "DPLA preview-only records are not candidates (W671)");
assert.equal(dpla.diagnostics.returnedDocs, 4);
// The In-Copyright record (dpla-2) is now a candidate for the fair-use basis (user ruling 2026-10-23), so three records resolve.
assert.equal(dpla.diagnostics.fullResolutionResolved, 3);
assert.equal(dpla.candidates.find(row => row.providerId === "dpla-2")?.rightsStatus, "review-required", "In-Copyright DPLA records stay candidates for the fair-use basis");
// The open-rights passes ask DPLA for one rights URI each; the final unfiltered pass returns every record. The mock honours that.
const boundaryDocs = [
    {id: "dpla-missing-rights", object: "https://example.test/dpla/missing.jpg", isShownAt: "https://example.test/dpla/missing", sourceResource: {type: "image"}},
    {id: "dpla-unknown-rights", object: "https://example.test/dpla/unknown.jpg", isShownAt: "https://example.test/dpla/unknown", rights: "rights status unknown", sourceResource: {type: "image"}},
    {id: "dpla-explicit-rights", object: "https://example.test/dpla/explicit.jpg", isShownAt: "https://example.test/dpla/explicit", rights: "http://rightsstatements.org/vocab/NoC-US/1.0/", mediaMaster: "https://example.test/dpla/explicit-full.jpg", sourceResource: {type: "image"}},
    {id: "dpla-prohibited", object: "https://example.test/dpla/prohibited.jpg", isShownAt: "https://example.test/dpla/prohibited", rights: "No reproduction without written permission", mediaMaster: "https://example.test/dpla/prohibited-full.jpg", sourceResource: {type: "image"}},
    {id: "dpla-in-copyright", object: "https://example.test/dpla/inc.jpg", isShownAt: "https://example.test/dpla/inc", rights: "http://rightsstatements.org/vocab/InC/1.0/", mediaMaster: "https://example.test/dpla/inc-full.jpg", sourceResource: {type: "image"}},
];
const boundaryCalls = [];
const dplaBoundaryRequest = async url => { boundaryCalls.push(String(url)); const rights = new URL(url).searchParams.get("rights"); const docs = rights ? boundaryDocs.filter(doc => `"${doc.rights}"` === rights) : boundaryDocs; return {count: docs.length, start: 0, limit: 25, docs}; };
const dplaRightsBoundary = await searchDpla("rights boundary", {limit: 1, env, requestJson: dplaBoundaryRequest});
assert.deepEqual(dplaRightsBoundary.candidates.map(candidate => candidate.providerId), ["dpla-explicit-rights"], "open-rights passes run first, so an explicit permitted record fills a small request");
const dplaWide = await searchDpla("rights boundary", {limit: 5, env, requestJson: dplaBoundaryRequest});
assert.ok(dplaWide.candidates.some(row => row.providerId === "dpla-in-copyright" && row.rightsStatus === "review-required"), "the unfiltered pass admits In-Copyright records for the fair-use basis");
assert.ok(!dplaWide.candidates.some(row => row.providerId === "dpla-prohibited"), "a record that prohibits reproduction is never a candidate");
assert.equal(dplaWide.diagnostics.rejectionReasons["rights-not-usable"], 1);
assert.ok(boundaryCalls.some(url => !new URL(url).searchParams.has("rights")), "DPLA runs one pass without a rights filter");
assert.equal(dplaRightsBoundary.candidates[0].mediaResolutionSource, "dpla-mediaMaster", "DPLA reads the top-level mediaMaster asset");
// One partner manifest host answering with a bot challenge leaves that item pending; the page still returns (2026-10-13).
const dplaPartnerChallenge = await searchDpla("partner challenge", {limit: 2, env, requestJson: async url => {
  if (String(url).includes("api.dp.la")) return {count: 2, start: 0, limit: 25, docs: [
    {id: "dpla-challenged", object: "https://example.test/c.jpg", isShownAt: "https://example.test/c", iiifManifest: "https://partner.example/manifest", rights: "http://rightsstatements.org/vocab/NoC-US/1.0/", sourceResource: {type: "image"}},
    {id: "dpla-direct", object: "https://example.test/d.jpg", isShownAt: "https://example.test/d", rights: "http://rightsstatements.org/vocab/NoC-US/1.0/", mediaMaster: "https://example.test/d-full.jpg", sourceResource: {type: "image"}},
  ]};
  throw new ProviderAdapterError("dpla", "provider-blocked-bot-challenge", "provider returned a bot-protection challenge", {url});
}});
assert.ok(dplaPartnerChallenge.candidates.some(candidate => candidate.providerId === "dpla-direct"), "a partner challenge does not fail the DPLA page");
// Three fixture records resolve (dpla-2 joined on the fair-use basis, 2026-10-23), so asking for four forces paging.
const dplaIiif = await searchDpla("Hoover Dam construction", {limit: 4, env, requestJson: mockRequest});
// W671: unresolved previews are skipped, so a short page keeps paging (bounded by maxProviderRequests) for resolvable items.
assert.ok(dplaIiif.diagnostics.returnedDocs > 4 && dplaIiif.diagnostics.returnedDocs <= 12 * 4, "DPLA pages past unresolved previews within its request cap");
assert.ok(dplaIiif.candidates.length <= 4 && dplaIiif.candidates.every(candidate => candidate.finalMediaEligible === true));
assert.equal(dplaIiif.candidates.find(candidate => candidate.providerId === "dpla-4").mediaResolutionSource, "iiif-manifest");
const partnerDocs = [
  {id: "partner-contentdm", object: "https://example.test/contentdm-thumb.jpg", isShownAt: "https://library.contentdm.example/digital/collection/photos/id/42", width: 2400, height: 1600, rights: ["http://rightsstatements.org/vocab/NoC-US/1.0/"], sourceResource: {type: "image"}},
  {id: "partner-digital-commonwealth", object: "https://example.test/dc-thumb.jpg", isShownAt: "https://www.digitalcommonwealth.org/search/commonwealth:abc", provider: {name: "Digital Commonwealth"}, rights: ["http://rightsstatements.org/vocab/NoC-US/1.0/"], sourceResource: {type: "image"}},
  {id: "partner-calisphere", object: "https://example.test/cali-thumb.jpg", isShownAt: "https://calisphere.org/item/abc/", provider: {name: "Calisphere"}, calisphere: {iiifManifest: {items: [{items: [{items: [{body: {id: "https://example.test/cali-service", width: 2200, height: 1400}}]}]}]}}, rights: ["http://rightsstatements.org/vocab/NoC-US/1.0/"], sourceResource: {type: "image"}},
  {id: "partner-nara", object: "https://example.test/nara-thumb.jpg", isShownAt: "https://catalog.archives.gov/id/123", provider: {name: "National Archives"}, width: 2600, height: 1700, objectUrl: "https://catalog.archives.gov/media/nara-full.jpg", rights: ["http://rightsstatements.org/vocab/NoC-US/1.0/"], sourceResource: {type: "image"}},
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
fixture["internet-archive"].metadata.files[0].size = "62914560";
fixture["internet-archive"].metadata.files[0].height = "720";
const ia = await searchInternetArchive("Hoover Dam construction", {limit: 1, mediaType: "video", requestJson: mockRequest});
assert.equal(ia.candidates.length, 1);
assert.equal(ia.candidates[0].mediaType, "video");
const iaCall = calls.find(url => url.includes("archive.org/advancedsearch"));
assert.ok(iaCall, "Internet Archive request captured");
const iaQuery = new URL(iaCall).searchParams.get("q");
assert.doesNotMatch(iaQuery, /collection:/, "Internet Archive does not constrain useful records to two collections");
assert.match(iaQuery, /mediatype:\(movies\)/);
assert.match(iaQuery, /\(title:\(Hoover Dam construction\) OR subject:\(Hoover Dam construction\) OR description:\(Hoover Dam construction\)\)/);
assert.doesNotMatch(iaQuery, /licenseurl:|possible-copyright-status:/, "Internet Archive searches every record; CandidateV2 assigns open or fair-use rights (user ruling 2026-10-23)");
let recordedIaSearchUrl = "";
const recordedIa = await searchInternetArchive(recordedArchiveAdapters.internetArchive.query, {
  limit: 2,
  mediaType: "image",
  requestJson: async url => {
    if (url.includes("advancedsearch")) { recordedIaSearchUrl = url; return recordedArchiveAdapters.internetArchive.search; }
    const id = decodeURIComponent(url.split("/metadata/")[1] || "");
    return recordedArchiveAdapters.internetArchive.metadata[id] || {metadata: {}, files: []};
  },
});
assert.equal(recordedIa.totalAvailable, recordedArchiveAdapters.internetArchive.search.response.numFound, "recorded Internet Archive numFound survives normalization");
assert.doesNotMatch(new URL(recordedIaSearchUrl).searchParams.get("q"), /collection:/, "recorded result contract does not carry the historical collection restriction");
await assertTyped(() => searchInternetArchive("broken query", {mediaType: "video", requestJson: async url => {
  if (url.includes("advancedsearch")) return fixture["internet-archive"].error;
  return fixture["internet-archive"].metadata;
}},), "provider-request-failed");
const noaaCalls=[];
const noaa=await searchNoaaPhoto("research vessel", {limit:1,requestHtml:async url=>{
  noaaCalls.push(url);
  if(url.includes("/search/"))return '<html><h1>Photo Library: Search</h1><a href="/noaa-collections/photo-library/ship123jpg">Details</a></html>';
  return '<html><h1>NOAA research vessel at sea</h1><a href="/sites/default/files/ship123.jpg">Download</a><h2>Credit</h2><p>NOAA</p></html>';
}});
assert.equal(noaaCalls.length,2);
assert.equal(new URL(noaaCalls[0]).pathname,"/noaa-collections/search/photo-library");
assert.equal(noaa.candidates.length,1);
assert.equal(noaa.candidates[0].recordUrl,"https://www.noaa.gov/noaa-collections/photo-library/ship123jpg");
assert.equal(noaa.candidates[0].license,"public-domain");
const noaaProbe=await searchNoaaPhoto("research vessel",{limit:1,qualificationProbe:true,requestHtml:async url=>url.includes("/search/")?'<h1>Photo Library: Search</h1><a href="/noaa-collections/photo-library/ship123jpg">Details</a>':'<h1>NOAA research vessel</h1><a href="/sites/default/files/ship123.jpg">Download</a><h2>Credit</h2><p>NOAA</p>',requestHead:async()=>({headers:new Headers({"content-type":"image/jpeg","content-length":"2048"})})});
assert.equal(noaaProbe.candidates[0].technicalEvidence.bytes,2048,"qualification measures the NOAA image size");
const noaaRestricted=await searchNoaaPhoto("research vessel",{limit:1,requestHtml:async url=>url.includes("/search/")?'<h1>Photo Library: Search</h1><a href="/noaa-collections/photo-library/ship123jpg">Details</a>':'<h1>NOAA research vessel</h1><a href="/sites/default/files/ship123.jpg">Download</a><h2>Credit</h2><p>NOAA</p><p>Third-party copyright</p>'});
assert.notEqual(noaaRestricted.candidates[0]?.license,"public-domain","an item restriction overrides agency credit");
const usgs = await searchUsgs("earthquake 1906 San Francisco", {limit: 1, requestJson: mockRequest});
assert.equal(usgs.candidates[0].license, "public-domain");
assert.match(usgs.candidates[0].attribution, /USGS|Geological Survey/);
const usgsMissingRights=await searchUsgs("river",{limit:1,requestJson:async()=>({items:[{id:"missing-rights",title:"River photo",webLink:"https://www.sciencebase.gov/catalog/item/missing-rights",files:[{url:"https://example.test/river.jpg"}]}]})});
assert.equal(usgsMissingRights.candidates[0].rightsStatus,"review-required");
assert.equal(usgsMissingRights.candidates[0].rights.statement,"USGS item has no rights field");
const usgsObjectLink=await searchUsgs("river",{limit:1,requestJson:async()=>({items:[{id:"58f7fadae4b0b7ea5451fc5c",title:"River photo",link:{url:"https://www.sciencebase.gov/catalog/item/58f7fadae4b0b7ea5451fc5c"},files:[{name:"river.jpg",downloadUri:"https://www.sciencebase.gov/catalog/file/get/river.jpg",contentType:"image/jpeg"}],rights:"public domain"}]})});
assert.equal(usgsObjectLink.candidates[0]?.recordUrl,"https://www.sciencebase.gov/catalog/item/58f7fadae4b0b7ea5451fc5c","ScienceBase link objects retain the source page");
const usgsEvents = await fetchUsgsEarthquakeData({requestJson: async url => {
  calls.push(url);
  return {metadata: {count: 1}, features: [{id: "event-1906", properties: {title: "1906 San Francisco earthquake"}}]};
}});
assert.equal(usgsEvents.events.length, 1);
assert.match(usgsEvents.responseShape, /data-only/);
const profileCalls=[];
const profile=await fetchUsgs3depProfile([[37,-122],[38,-121],[39,-120]],{resolutionM:3,pointsPerSegment:2,requestJson:async(url,options)=>{profileCalls.push(JSON.parse(options.body));const segment=profileCalls.length-1,lat=profileCalls[segment].inputs.find(input=>input.id==="lat").value.map(Number),lon=profileCalls[segment].inputs.find(input=>input.id==="lon").value.map(Number);return{actualResolutionM:3,verticalDatum:"NAVD88",type:"FeatureCollection",features:[{geometry:{coordinates:[lon[0],lat[0]]},properties:{elevation_m:20}},{geometry:{coordinates:[lon[1],lat[1]]},properties:{elevation_m:30}}]};}});
assert.equal(profileCalls.length,2,"3DEP profiles each adjacent path leg in order");
assert.deepEqual(profile.samples.map(row=>row.elevationM),[20,30,30]);
assert.equal(profile.requestedResolutionM,3);assert.equal(profile.actualResolutionM,3);assert.equal(profile.verticalDatum,"NAVD88");
const dem=await searchUsgs3depDemTiles({bbox:[-122,37,-121,38],resolution:"1/3 arc-second",requestJson:async url=>{assert.match(new URL(url).hostname,/tnmaccess\.nationalmap\.gov/);return{total:1,items:[{sourceOriginId:"USGS-DEM-01",title:"DEM tile",downloadURL:"https://example.test/dem.tif",resolution:"10 m",verticalDatum:"NAVD88",extent:{xmin:-122,ymin:37,xmax:-121,ymax:38}}]};}});
assert.equal(dem.products.length,1);assert.equal(dem.products[0].actualResolution,"10 m");assert.equal(dem.products[0].verticalDatum,"NAVD88");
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
const genericCommons = await searchCommonsAgency("Hoover Dam construction", {limit: 1, env, requestJson: async url => {
  if (url.includes("list=search")) return {query: {searchinfo: {totalhits: 615}, search: [{title: "File:Dam construction.jpg"}]}};
  return fixture["commons-agency"].info;
}});
assert.equal(genericCommons.candidates.length, 1, "generic agency queries can use item-level PD-USGov evidence");
const commonsRecordedResults = new Map();
for (const record of commonsW786Fixtures.cases) {
  const requestUrls = [];
  const result = await searchCommonsAgency(record.query, {limit: 1, requestJson: async url => {
    requestUrls.push(String(url));
    return new URL(url).searchParams.has("list") ? record.search : record.info;
  }});
  assert.equal(result.candidates.length, 1, `recorded Commons candidate is retained: ${record.pageTitle}`);
  const candidate = result.candidates[0];
  assert.equal(candidate.title, record.pageTitle.replace(/^File:/, ""));
  for (const field of ["licenseTemplate", "originatingAgency", "licenseCategories", "upstreamSourceUrl", "upstreamSourceId"]) {
    assert.ok(Object.hasOwn(candidate, field), `Commons candidate always exposes ${field}`);
  }
  assert.equal(requestUrls.length, 2, "Commons batches imageinfo, hidden categories, and templates in one info request per query");
  const infoUrl = new URL(requestUrls.find(value => new URL(value).searchParams.has("prop")));
  assert.deepEqual(infoUrl.searchParams.get("prop").split("|"), ["imageinfo", "categories", "templates"]);
  assert.equal(infoUrl.searchParams.get("clshow"), "hidden");
  assert.equal(infoUrl.searchParams.get("cllimit"), "max");
  assert.equal(infoUrl.searchParams.get("tlnamespace"), "10");
  assert.equal(infoUrl.searchParams.get("tllimit"), "max");
  commonsRecordedResults.set(record.pageTitle, candidate);
}
const droughtCommons = commonsRecordedResults.get("File:Drought on Lake Mead (11171485533).jpg");
assert.equal(droughtCommons.licenseTemplate, "PD-USGov-USGS");
assert.equal(droughtCommons.originatingAgency, "USGS");
assert.ok(droughtCommons.licenseCategories.includes("PD USGS"));
assert.ok(droughtCommons.licenseCategories.some(value => /Flickr stream/i.test(value)), "hidden agency categories are retained alongside license categories");
assert.equal(droughtCommons.upstreamSourceUrl, "https://www.flickr.com/photos/usgeologicalsurvey/11171485533/");
assert.equal(droughtCommons.upstreamSourceId, "11171485533");
assert.match(droughtCommons.attribution, /USGS.*11171485533/);
const springCommons = commonsRecordedResults.get("File:Spring c reservoir.jpg");
assert.equal(springCommons.licenseTemplate, "PD-USGov-DOC-NOAA");
assert.equal(springCommons.originatingAgency, "NOAA", "the bureau suffix resolves to NOAA from the page template");
assert.ok(springCommons.licenseCategories.includes("PD US NOAA"));
assert.equal(springCommons.upstreamSourceUrl, "http://www.photolib.noaa.gov/htmls/r00imm61.htm");
assert.equal(springCommons.upstreamSourceId, "r00imm61");
assert.match(springCommons.attribution, /NOAA.*r00imm61/);
const floodCommons = commonsRecordedResults.get("File:1927 Mississippi Flood Greenville Mississippi.jpg");
assert.equal(floodCommons.licenseTemplate, "PD-USGov-NOAA");
assert.equal(floodCommons.upstreamSourceUrl, "http://www.photolib.noaa.gov/historic/nws/wea00741.htm");
assert.equal(floodCommons.upstreamSourceId, "wea00741");
assert.match(floodCommons.attribution, /NOAA.*wea00741/);
assert.equal(commonsRecordedResults.get("File:USGS aerial photograph of the Prairie Chapel Ranch.jpg").upstreamSourceUrl, null, "Wikipedia credit links are not mistaken for upstream agency sources");
assert.equal(commonsRecordedResults.get("File:NASA Worldwind, USGS imagery map, Tinsley Island, California.png").upstreamSourceUrl, null);
assert.deepEqual(commonsRecordedResults.get("File:Reservoir Filling Behind the Grand Ethiopian Renaissance Dam (CIRA 2025-09-15 - 20200).png").licenseCategories, ["PD US NOAA"]);
const sparseCommons = await searchCommonsAgency("untitled image", {limit: 1, requestJson: async url => new URL(url).searchParams.has("list")
  ? {query: {searchinfo: {totalhits: 1}, search: [{title: "File:Untitled image (12345678901).jpg"}]}}
  : {query: {pages: {17: {pageid: 17, title: "File:Untitled image (12345678901).jpg", imageinfo: [{url: "https://upload.wikimedia.org/wikipedia/commons/example.jpg", mime: "image/jpeg", extmetadata: {UsageTerms: {value: "Public domain"}}}]}}}}});
assert.equal(sparseCommons.candidates.length, 1);
for (const field of ["licenseTemplate", "originatingAgency", "licenseCategories", "upstreamSourceUrl", "upstreamSourceId"]) {
  assert.equal(sparseCommons.candidates[0][field], null, `missing Commons provenance is null: ${field}`);
}
let commonsFallbackSearches = 0;
const commonsFallback = await searchCommonsAgency("Hoover Dam high scalers ropes USBR", {limit: 5, env, requestJson: async url => {
  const requestUrl = new URL(url);
  if (requestUrl.searchParams.get("list") === "search") {
    commonsFallbackSearches++;
    return requestUrl.searchParams.get("srsearch").includes("hastemplate:PD-USGov-USBR")
      ? {query: {searchinfo: {totalhits: 0}, search: []}}
      : recordedArchiveAdapters.wikimedia.search;
  }
  return recordedArchiveAdapters.wikimedia.info;
}});
assert.equal(commonsFallbackSearches, 2, "a zero-hit bureau-specific search falls back to compact Commons subject search");
assert.ok(commonsFallback.candidates.length > 0, "fallback candidates require explicit item-level rights metadata");
assert.ok(commonsFallback.candidates.every(candidate => candidate.rawRights && candidate.rightsStatus === "machine-recognized"), "broad fallback does not bypass rights checks");

await assertTyped(() => searchNara("missing key", {env: {}, requestJson: mockRequest}), "missing-credential");
await assertTyped(() => searchDpla("missing key", {env: {}, requestJson: mockRequest}), "missing-credential");
await assertTyped(() => searchNoaaPhoto("transport", {requestHtml: async () => { const error = new Error("429 throttled"); error.status = 429; error.retryAfterMs = 1000; throw error; }}), "rate-limited");
const locChallengeStateDir = makeTestTempDir("loc-challenge-limiter-");
await assertTyped(() => searchLoc("blocked", {requestJson: async () => ({message: "Just a moment..."}), stateDir: locChallengeStateDir}), "provider-cooldown");
const locChallengeState = JSON.parse(fs.readFileSync(path.join(locChallengeStateDir, "loc-json.json"), "utf8"));
assert.equal(locChallengeState.cooldown.reason, "html-challenge");
assert.ok(Date.parse(locChallengeState.cooldown.until) > Date.now());
let loc429Calls = 0;
const loc429StateDir = makeTestTempDir("loc-429-limiter-");
await assertTyped(() => searchLoc("throttled", {requestJson: async () => { loc429Calls++; const error = new Error("429 too many requests"); error.status = 429; error.retryAfterMs = 2 * 60 * 60 * 1000; throw error; }, stateDir: loc429StateDir}), "provider-cooldown");
assert.equal(loc429Calls, 1, "LoC 429 is never retried within the request");
const loc429State = JSON.parse(fs.readFileSync(path.join(loc429StateDir, "loc-json.json"), "utf8"));
assert.ok(Date.parse(loc429State.cooldown.until) >= Date.now() + 2 * 60 * 60 * 1000 - 2000, "Retry-After extends the documented LoC cooldown");
await assertTyped(() => searchNoaaPhoto("blocked", {requestHtml: async () => "<!doctype html><title>Just a moment...</title>"}), "provider-blocked-bot-challenge");
await assertTyped(() => searchUsgs("blocked", {requestJson: async () => ({responseBody: "Checking your browser before accessing"})}), "provider-blocked-bot-challenge");

console.log(`test_archival_sources: PASS (${ARCHIVAL_PROVIDER_IDS.length} adapters, Commons provenance, rights mapping/rejection, normalization, detail resolution, pagination bounds, missing-key and typed transport errors)`);
