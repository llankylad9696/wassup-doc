import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {ProviderAdapterError, searchDpla, searchLoc, searchNoaaPhoto, searchUsgs} from "./lib/providers/archival_sources.mjs";

await assert.rejects(
  () => searchNoaaPhoto("ocean", {limit: 1, requestHtml: async () => "<html><title>Maintenance</title></html>"}),
  error => error instanceof ProviderAdapterError && error.code === "provider-shape-error",
  "NOAA must fail closed on any page that is not the Photo Library search (W618 HTML adapter; no network in this test)",
);

const stateDir = path.join(process.cwd(), ".tmp-w458-loc-state");
fs.rmSync(stateDir, {recursive: true, force: true});
try {
  const loc = await searchLoc("Hoover Dam", {
    limit: 1,
    includeLabs: false,
    stateDir,
    requestJson: async (url, options) => {
      assert.match(url, /www\.loc\.gov\/photos/);
      assert.match(options.headers["user-agent"], /TQP-hyper/);
      return {results: [{id: "https://www.loc.gov/item/1/", title: "Hoover Dam", image_url: ["https://tile.loc.gov/image.jpg"], rights: "Public domain", online_format: ["image"]}], pagination: {total: 1}};
    },
  });
  assert.equal(loc.candidates.length, 1);
} finally {
  fs.rmSync(stateDir, {recursive: true, force: true});
}

const usgs = await searchUsgs("Hoover Dam", {
  limit: 1,
  requestJson: async (url, options) => {
    assert.match(url, /^https:\/\/www\.sciencebase\.gov\/catalog\/items\?/);
    assert.match(options.headers["user-agent"], /USGS ScienceBase API client/);
    assert.equal(options.headers.accept, "application/json");
    return {items: [], total: 0};
  },
});
assert.equal(usgs.candidates.length, 0);

let dplaSearches = 0, dplaHeads = 0;
const dpla = await searchDpla("Hoover Dam", {
  limit: 1, mediaType: "image", env: {DPLA_API_KEY: "fixture-key"}, qualificationProbe: true,
  requestJson: async () => {
    dplaSearches++;
    return {count: 2, docs: [
      {id: "restricted", object: "https://media.example/restricted.jpg", mediaMaster: "https://media.example/restricted.jpg", rights: "rights status unknown", sourceResource: {type: "image"}},
      {id: "usable", object: "https://media.example/preview.jpg", mediaMaster: "http://media.example/full.jpg", rights: "http://rightsstatements.org/vocab/NoC-US/1.0/", sourceResource: {type: "image"}},
    ]};
  },
  requestHead: async (url, options) => {
    dplaHeads++;
    assert.equal(url, "https://media.example/full.jpg");
    assert.equal(options.method, "HEAD");
    assert.equal(options.headers.accept, "image/*");
    return new Response(null, {headers: {"content-type": "image/jpeg", "content-length": "123456"}});
  },
});
assert.equal(dplaSearches + dplaHeads, 2, "DPLA measurements stay within the six-request probe budget");
assert.equal(dpla.candidates.length, 1);
assert.equal(dpla.candidates[0].providerId, "usable", "rights filtering precedes media measurement");
assert.equal(dpla.candidates[0].technicalEvidence.mimeType, "image/jpeg");
assert.equal(dpla.candidates[0].technicalEvidence.bytes, 123456);
assert.equal(dpla.diagnostics.rejectionReasons["rights-not-usable"], 1);

const boundedCalls = [];
const pagedDpla = await searchDpla("Hoover Dam", {
  limit: 1, mediaType: "image", env: {DPLA_API_KEY: "fixture-key"}, qualificationProbe: true,
  requestJson: async url => {
    const page = Number(new URL(url).searchParams.get("page"));
    boundedCalls.push(`search:${page}`);
    return {count: 100, docs: [{id: `page-${page}`, object: `https://media.example/thumb-${page}.jpg`, mediaMaster: `https://media.example/full-${page}.jpg`, rights: "http://rightsstatements.org/vocab/NoC-US/1.0/", sourceResource: {type: "image"}}]};
  },
  requestHead: async url => {
    const page = Number(url.match(/full-(\d+)\.jpg$/)?.[1]);
    boundedCalls.push(`head:${page}`);
    if (page === 1) throw new Error("unreachable image");
    return new Response(null, {headers: page === 2 ? {} : {"content-length": "165625"}});
  },
});
assert.deepEqual(boundedCalls, ["search:1", "head:1", "search:2", "head:2", "search:3", "head:3"], "DPLA finds measured bytes within the six-request cap");
assert.deepEqual(pagedDpla.candidates.map(candidate => candidate.providerId), ["page-3"]);
assert.equal(pagedDpla.candidates[0].technicalEvidence.bytes, 165625);
assert.equal(pagedDpla.candidates[0].technicalEvidence.mimeType, null, "missing MIME is not invented from a URL suffix");

console.log("W458 provider adapter repair tests: PASS");
