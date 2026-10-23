#!/usr/bin/env node
// EP001 P04 2026-10-23: Pexels' video next_page is a URL with a doubled /v1/v1 path; passing it on as the cursor of a
// page-numbered contract failed every page 2 (233 of 519 Pexels requests SCHEMA_MISMATCH "invalid page cursor").
import assert from "node:assert/strict";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {searchProviderPage} from "./lib/provider_clients.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const requested = [];
const video = id => ({id, url: `https://www.pexels.com/video/${id}/`, image: `https://images.pexels.com/videos/${id}/poster.jpeg`, duration: 12, width: 1920, height: 1080,
  user: {name: "fixture"}, video_files: [{link: `https://videos.pexels.com/video-files/${id}/hd.mp4`, file_type: "video/mp4", width: 1920, height: 1080}]});
const requestJson = async url => {
  requested.push(new URL(url));
  const page = Number(new URL(url).searchParams.get("page"));
  return {page, per_page: 80, total_results: 200, videos: [video(page * 10 + 1)],
    next_page: page < 3 ? `https://api.pexels.com/v1/v1/videos/search?orientation=landscape&page=${page + 1}&per_page=80&query=colorado+river&size=medium` : undefined};
};
const options = {mediaType: "video", limit: 80, root: ROOT, env: {PEXELS_API_KEY: "fixture"}, requestJson};
const first = await searchProviderPage("pexels", "colorado river", options);
assert.equal(first.page.nextCursor, 2, "the cursor is the next page number, not the malformed next_page URL");
const second = await searchProviderPage("pexels", "colorado river", {...options, cursor: first.page.nextCursor});
assert.equal(requested.at(-1).searchParams.get("page"), "2", "page two is requested on the adapter's own endpoint");
assert.equal(requested.at(-1).pathname, requested[0].pathname);
assert.equal(second.page.nextCursor, 3);
const last = await searchProviderPage("pexels", "colorado river", {...options, cursor: 3});
assert.equal(last.page.nextCursor, null, "no next_page ends the frontier");
console.log("test_pexels_page_cursor: PASS");
