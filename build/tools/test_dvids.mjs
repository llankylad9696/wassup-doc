import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {DVIDS_DISCLAIMER, DVIDS_RIGHTS_STATEMENT, chooseDvidsRendition, dvidsRights, searchDvids} from "./lib/providers/dvids.mjs";
import {loadProviderContract, validateProviderContract} from "./lib/provider_contracts.mjs";
import {normalizeCandidateV2} from "./lib/candidate_normalizer.mjs";
import {FAIR_USE_RIGHTS_BASIS} from "./lib/rights_licenses.mjs";
import {buildFairUseAdmission, sourceCreditText} from "./lib/fair_use_fallback.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const KEY = "key-fixtureonly1";
const env = {DVIDS_KEY: KEY};
const files = [
  {src: "https://cdn.example.test/v-1080.mp4", type: "video/mp4", height: 1080, width: 1920, size: 82_000_000},
  {src: "https://cdn.example.test/v-720.mp4", type: "video/mp4", height: 720, width: 1280, size: 24_000_000},
  {src: "https://cdn.example.test/v-288.mp4", type: "video/mp4", height: 288, width: 512, size: 8_000_000},
];
const assets = {
  "image:1": {id: "image:1", title: "Hoover Dam from the air", description: "A C-17 flies over Hoover Dam. (U.S. Air Force photo by Staff Sgt. Fixture)", date: "2026-06-30T00:00:00-04:00", unit_name: "Fixture Wing", branch: "Air Force", image: "https://cdn.example.test/photos/1.jpg", url: "https://www.dvidshub.net/image/1/hoover-dam", credit: [{name: "Staff Sgt. Fixture"}], dimensions: {width: "2100", height: "1400"}, virin: "260630-F-XX000-001"},
  "image:2": {id: "image:2", title: "Dam dedication photo", description: "Historic photo courtesy of the Fixture Historical Society.", date: "1935-09-30T00:00:00-04:00", unit_name: "Fixture District", image: "https://cdn.example.test/photos/2.jpg", url: "https://www.dvidshub.net/image/2/dedication", credit: [{name: "Courtesy photo"}], dimensions: {width: "1600", height: "1200"}},
  "image:3": {id: "image:3", title: "Concept art", description: "This AI-generated image shows a future spillway.", date: "2026-01-01T00:00:00Z", image: "https://cdn.example.test/photos/3.jpg", url: "https://www.dvidshub.net/image/3/concept", credit: [{name: "Fixture"}]},
  "video:9": {id: "video:9", type: "video", title: "Hoover Dam flyover", description: "B-roll of Hoover Dam.", date: "2023-02-21T00:00:00-05:00", unit_name: "Fixture Program", image: "https://cdn.example.test/frames/9.jpg", url: "https://www.dvidshub.net/video/9/flyover", credit: [{name: "Fixture Videographer"}], duration: 82, files, hls_url: `https://api.dvidshub.net/hls/video/9.m3u8?api_key=${KEY}`, closed_caption_urls: {en: `https://api.dvidshub.net/cc/9?api_key=${KEY}`}},
};
function mockRequest(calls) {
  return async url => {
    const parsed = new URL(url);
    calls.push(parsed);
    assert.equal(parsed.searchParams.get("api_key"), KEY, "every request carries the key");
    if (parsed.pathname === "/search") {
      const type = parsed.searchParams.get("type[]");
      assert.equal(parsed.searchParams.get("sort"), "score", "DVIDS ranks by relevance score, not date");
      const results = Object.values(assets).filter(row => row.id.startsWith(`${type}:`)).map(row => ({id: row.id, type, title: row.title, thumbnail: row.image.replace("photos", "thumbs"), url: row.url}));
      return {page_info: {total_results: 120, results_per_page: results.length}, results};
    }
    if (parsed.pathname === "/asset") return {results: assets[parsed.searchParams.get("id")]};
    throw new Error(`unexpected request ${parsed.pathname}`);
  };
}

test("contract validates and the qualification probe stays inside two requests", () => {
  const contract = loadProviderContract(ROOT, "dvids");
  assert.equal(validateProviderContract(contract).ok, true, JSON.stringify(validateProviderContract(contract).errors));
  assert.equal(contract.qualificationProbe.maxRequests, 2);
  assert.deepEqual(contract.qualificationProbe.allowedEndpoints, ["https://api.dvidshub.net/search", "https://api.dvidshub.net/asset"]);
});

test("photos: federal work is public domain, a courtesy credit is review-required, AI-generated imagery is refused", async () => {
  const calls = [];
  const result = await searchDvids("Hoover Dam", {limit: 5, mediaType: "image", env, requestJson: mockRequest(calls)});
  const byId = Object.fromEntries(result.candidates.map(row => [row.providerId, row]));
  assert.equal(byId["image:1"].license, "public-domain");
  assert.equal(byId["image:1"].rawRights, DVIDS_RIGHTS_STATEMENT);
  assert.equal(byId["image:1"].downloadUrl, "https://cdn.example.test/photos/1.jpg");
  assert.match(byId["image:1"].attribution, new RegExp(DVIDS_DISCLAIMER.replace(/[.()]/g, "\\$&")));
  assert.equal(byId["image:2"].rightsStatus, "review-required");
  assert.equal(byId["image:3"], undefined);
  assert.equal(result.diagnostics.rejectionReasons["ai-generated-imagery"], 1);
  assert.equal(result.next, 2, "the next page is offered while page * max_results stays under the 1000-result window");
  const contract = loadProviderContract(ROOT, "dvids");
  const v2 = raw => normalizeCandidateV2({providerId: "dvids", raw: {...raw, providerItemId: raw.providerId}, contract, requestContext: {query: "Hoover Dam", queryVariantId: "fixture", mediaType: "image"}});
  assert.equal(v2(byId["image:1"]).rights.license, "public-domain");
  const courtesy = v2(byId["image:2"]);
  assert.equal(courtesy.rights.license, FAIR_USE_RIGHTS_BASIS, "a third-party DVIDS record enters on the fair-use basis");
  assert.match(sourceCreditText(courtesy), /\/ DVIDS$/);
  const admission = buildFairUseAdmission({root: ROOT, candidate: courtesy, requirement: {opportunityId: "r1", purpose: "Show the dedication", mediaType: "image", timing: {durationMs: 5000}, sourceSpan: {claimIds: ["c1"]}}});
  assert.equal(admission.admitted, true, admission.reason);
});

test("video: smallest rendition at the review height under the cap; key-bearing URLs are never kept", async () => {
  const calls = [];
  const result = await searchDvids("Hoover Dam", {limit: 2, mediaType: "video", env, requestJson: mockRequest(calls)});
  assert.equal(result.candidates.length, 1);
  const video = result.candidates[0];
  assert.equal(video.downloadUrl, "https://cdn.example.test/v-720.mp4");
  assert.equal(video.duration, 82);
  assert.deepEqual(video.providerMetadata.previewFrames, ["https://cdn.example.test/frames/9.jpg"]);
  assert.ok(!JSON.stringify(result).includes(KEY), "no stored field carries the API key");
  assert.equal(chooseDvidsRendition(files, {maxBytes: 10_000_000, heights: [720, 480]}).height, 288, "falls back to the largest rendition under the cap");
  assert.equal(chooseDvidsRendition(files, {maxBytes: 1, heights: [720]}), null);
});

test("credential and route failures are typed", async () => {
  await assert.rejects(searchDvids("dam", {env: {}}), error => error.code === "missing-credential");
  await assert.rejects(searchDvids("dam", {env, requestJson: async () => { throw Object.assign(new Error(`403 Forbidden for https://api.dvidshub.net/search?api_key=${KEY}`), {status: 403}); }}), error => error.code === "provider-auth-failed" && !error.message.includes(KEY));
  assert.deepEqual((await searchDvids("dam", {env, mediaType: "audio"})).candidates, []);
  assert.equal(dvidsRights({description: "Photo courtesy of the city", credit: []}).federal, false);
  assert.equal(dvidsRights({description: "U.S. Army photo by Spc. Fixture", credit: [{name: "Spc. Fixture"}]}).federal, true);
});
