import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {ProviderAdapterError, searchLoc, searchNoaaPhoto, searchUsgs} from "./lib/providers/archival_sources.mjs";

await assert.rejects(
  () => searchNoaaPhoto("ocean", {limit: 1}),
  error => error instanceof ProviderAdapterError && error.code === "catalog-unverified",
  "NOAA must remain fail-closed while its machine-readable catalog is unverified",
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

console.log("W458 provider adapter repair tests: PASS");
