import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {searchLoc, searchNoaaPhoto} from "./lib/providers/archival_sources.mjs";

const noaa = await searchNoaaPhoto("ocean", {
  limit: 1,
  requestJson: async (url) => {
    assert.match(url, /photolib\.noaa\.gov\/search/);
    assert.match(url, /search_api_fulltext=ocean/);
    return {results: [{id: "noaa-1", title: "Ocean", url: "https://www.photolib.noaa.gov/item/1", image: "https://www.photolib.noaa.gov/image/1.jpg", credit: "NOAA"}], count: 1};
  },
});
assert.equal(noaa.candidates.length, 1);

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

console.log("W458 provider adapter repair tests: PASS");
