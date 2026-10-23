#!/usr/bin/env node
// EP001 P05 2026-10-23 failed TECHNICAL_REJECT: Pixabay's video API dropped picture_id, so every Pixabay video candidate kept
// its MP4 as the preview. The technical check then read it as proxy-only and preview-first review downloaded whole videos
// (1,094 pairs PROVIDER_CONTENT_TOO_LARGE). The normalizer derives the rendition's sibling poster JPG, also for saved rows.
import assert from "node:assert/strict";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {searchProviderPage} from "./lib/provider_clients.mjs";
import {normalizeCandidateV2} from "./lib/candidate_normalizer.mjs";
import {loadProviderContract} from "./lib/provider_contracts.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const base = "https://cdn.pixabay.com/video/2018/02/09/14205-255658030";
// Live response shape probed 2026-10-23 (id=14205): no picture_id; each rendition carries url + thumbnail.
const hit = {id: 14205, pageURL: "https://pixabay.com/videos/id-14205/", type: "film", tags: "river, water, canyon", duration: 20, user: "fixture",
  videos: Object.fromEntries([["large", 1920, 1080, 8340098], ["medium", 1280, 720, 4197998], ["small", 960, 540, 2521044], ["tiny", 640, 360, 839029]]
    .map(([size, width, height, bytes]) => [size, {url: `${base}_${size}.mp4`, width, height, size: bytes, thumbnail: `${base}_${size}.jpg`}]))};
const page = await searchProviderPage("pixabay", "colorado river canyon", {mediaType: "video", limit: 3, root: ROOT, env: {PIXABAY_API_KEY: "fixture"},
  requestJson: async () => ({total: 1, totalHits: 1, hits: [hit]})});
const row = page.candidates[0];
assert.equal(row.candidateV2.directUrl, `${base}_large.mp4`);
assert.equal(row.candidateV2.thumbnailUrl, `${base}_large.jpg`, "the preview is the poster JPG, never the MP4");
assert.equal(row.candidateV2.fieldStates.thumbnailUrl, "VALUE");

// A saved adapter row whose preview fell back to the MP4 re-projects to the poster without a refetch.
const contract = loadProviderContract(ROOT, "pixabay");
const {candidateV2, ...saved} = row;
const stale = {...saved, previewUrl: `${base}_medium.mp4`, downloadUrl: `${base}_medium.mp4`, sourceUrl: `${base}_medium.mp4`};
delete stale.thumbnailUrl;
const reprojected = normalizeCandidateV2({providerId: "pixabay", raw: stale, contract, requestContext: {query: "colorado river canyon"}});
assert.equal(reprojected.thumbnailUrl, `${base}_medium.jpg`);
// A distinct declared preview is kept; other providers and non-rendition URLs are untouched.
assert.equal(normalizeCandidateV2({providerId: "pixabay", raw: {...stale, previewUrl: "https://cdn.pixabay.com/photo/x_640.jpg"}, contract, requestContext: {}}).thumbnailUrl, "https://cdn.pixabay.com/photo/x_640.jpg");
const image = {...stale, mediaType: "image", previewUrl: "https://cdn.pixabay.com/photo/2020/01/01/a.jpg", downloadUrl: "https://cdn.pixabay.com/photo/2020/01/01/a_1280.jpg", sourceUrl: "https://cdn.pixabay.com/photo/2020/01/01/a_1280.jpg"};
assert.equal(normalizeCandidateV2({providerId: "pixabay", raw: image, contract, requestContext: {}}).thumbnailUrl, image.previewUrl);
console.log("test_pixabay_video_preview: PASS");
