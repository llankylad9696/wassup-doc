#!/usr/bin/env node
import assert from "node:assert/strict";
import {searchInternetArchive} from "./lib/providers/archival_sources.mjs";
import {normalizeCandidateV2} from "./lib/candidate_normalizer.mjs";
import {loadProviderContract} from "./lib/provider_contracts.mjs";
import {formatProviderNativeQuery} from "./lib/sourcing_query_planner.mjs";

const contract = loadProviderContract(process.cwd(), "internet-archive");
const license = "https://creativecommons.org/publicdomain/mark/1.0/";
function mockArchive(files, capture = []) {
  return async url => {
    capture.push(String(url));
    if (String(url).includes("advancedsearch.php")) return {response: {numFound: 1, docs: [{identifier: "fixture-video", title: "Hoover Dam footage", mediatype: ["movies"], licenseurl: license}]}};
    if (String(url).includes("/metadata/")) return {metadata: {title: "Hoover Dam footage", licenseurl: license}, files};
    throw new Error(`unexpected request: ${url}`);
  };
}

const renditions = await searchInternetArchive("Hoover Dam", {mediaType: "video", limit: 1, requestJson: mockArchive([
  {name: "original.mp4", format: "MPEG4", size: "838860800", height: "1080", width: "1920"},
  {name: "derivative-720.mp4", format: "h.264", size: "62914560", height: "720", width: "1280"},
  {name: "derivative-480.mp4", format: "MPEG4", size: "20971520", height: "480", width: "854"},
])});
assert.equal(renditions.candidates.length, 1);
assert.match(renditions.candidates[0].downloadUrl, /derivative-720\.mp4$/);
assert.equal(renditions.candidates[0].height, 720);
assert.equal(renditions.candidates[0].sizeBytes, 62914560);

const overCap = await searchInternetArchive("Hoover Dam", {mediaType: "video", limit: 1, requestJson: mockArchive([
  {name: "original.mp4", format: "MPEG4", size: "943718400", height: "1080"},
])});
assert.equal(overCap.candidates.length, 0);
assert.equal(overCap.diagnostics.rejectionReasons["no-rendition-under-cap"], 1);

const thumbnails = Array.from({length: 12}, (_, index) => ({name: `.thumbs/frame-${String(index).padStart(2, "0")}.jpg`, format: "JPEG", size: "10000"}));
const withFrames = await searchInternetArchive("Hoover Dam", {mediaType: "video", limit: 1, requestJson: mockArchive([
  {name: "review.mp4", format: "MPEG4", size: "62914560", height: "720", width: "1280"},
  ...thumbnails,
])});
const raw = withFrames.candidates[0];
assert.deepEqual(raw.providerMetadata.previewFrames, [0, 2, 4, 7, 9, 11].map(index => `https://archive.org/download/fixture-video/.thumbs/frame-${String(index).padStart(2, "0")}.jpg`));
const normalized = normalizeCandidateV2({providerId: "internet-archive", raw, contract, requestContext: {query: "Hoover Dam", queryVariantId: "w680-fixture", mediaType: "video"}});
assert.deepEqual(normalized.transferRecipe.providerMetadata.previewFrames, raw.providerMetadata.previewFrames);

const terms = "Hoover Dam";
const native = formatProviderNativeQuery("internet-archive", terms, {mediaType: "video"});
const query = native.params.q;
assert.ok(query.includes(`(${terms}) AND (title:(`));
const userTermsPattern = new RegExp(contract.query.userTermsPattern);
// The contract's first capture is the parenthesised user-terms group (the part the query cap applies to); the field-scope clause stays outside it.
assert.equal(query.match(userTermsPattern)?.[1], `(${terms})`);

console.log("PASS W680 Internet Archive rendition selection, preview frames, and field-scoped query");
