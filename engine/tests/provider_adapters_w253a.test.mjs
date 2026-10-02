import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {searchDpla} from "../../build/tools/lib/providers/archival_sources.mjs";
import {searchProvider} from "../../build/tools/lib/provider_clients.mjs";
import {formatProviderNativeQuery} from "../../build/tools/lib/sourcing_query_planner.mjs";
import {searchPolyHaven} from "../../build/tools/lib/model3d_adapters.mjs";
import {sourceQueryDescriptor} from "../../build/tools/lib/source_query_contract.mjs";

const fixture = name => JSON.parse(fs.readFileSync(new URL(`./fixtures/provider-responses/${name}`, import.meta.url), "utf8"));

test("DPLA filters on the exact top-level rights URI and resolves the explicit media master", async () => {
  const calls = [];
  const response = fixture("w253a-dpla-item.json");
  const result = await searchDpla("Hoover Dam", {
    env: {DPLA_API_KEY: "fixture-dpla-key"},
    limit: 1,
    mediaType: "image",
    nativeQuery: {params: {q: "Hoover Dam construction workers"}},
    requestJson: async url => {
      calls.push(new URL(url));
      return response;
    },
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].pathname, "/v2/items");
  assert.equal(calls[0].searchParams.get("rights"), '"http://rightsstatements.org/vocab/NoC-US/1.0/"');
  assert.equal(calls[0].searchParams.has("sourceResource.rights"), false);
  assert.equal(calls[0].searchParams.get("exact_field_match"), "true");
  assert.equal(calls[0].searchParams.get("sourceResource.type"), "image");
  assert.equal(calls[0].searchParams.get("q"), "Hoover Dam");
  assert.equal(calls[0].searchParams.get("api_key"), "fixture-dpla-key");
  assert.equal(result.diagnostics.returnedDocs, 1);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].providerId, "w253a-hoover-dam-record");
  assert.equal(result.candidates[0].date, "1932");
  assert.equal(result.candidates[0].rightsStatus, "machine-recognized");
  assert.equal(result.candidates[0].previewUrl, "https://images.example.invalid/w253a-hoover-dam.jpg");
  assert.equal(result.candidates[0].downloadUrl, "https://media.example.invalid/w253a-hoover-dam-master.gif");
  assert.equal(result.candidates[0].fullResolutionResolved, true);
  assert.equal(result.candidates[0].mediaResolutionSource, "dpla-mediaMaster");

  const geometryBound = await searchDpla("Hoover Dam", {
    env: {DPLA_API_KEY: "fixture-dpla-key"},
    limit: 1,
    mediaType: "image",
    requestJson: async () => response,
    geometryTarget: {width: 1280, height: 720},
  });
  assert.equal(geometryBound.candidates[0].fullResolutionResolved, false, "a media master without published dimensions cannot satisfy a geometry target");
  assert.equal(geometryBound.candidates[0].resolutionStatus, "pending");
});

test("Commons Agency searches the planned subject anchor instead of narrative filler", async () => {
  const calls = [];
  const query = "Ragtown Before Boulder City Rights cleared source identified Ragtown editorial image";
  const item = {mediaType: "image", queryContext: {subject: "Ragtown and Boulder City", namedEntities: ["Ragtown", "Boulder City"]}};
  const nativeQuery = formatProviderNativeQuery("commons-agency", query, item);
  const result = await searchProvider("commons-agency", query, {
    env: {},
    item,
    nativeQuery,
    limit: 1,
    mediaType: "image",
    requestJson: async url => {
      const parsed = new URL(url);
      calls.push(parsed);
      return parsed.searchParams.get("list") === "search"
        ? fixture("w253a-commons-search.json")
        : fixture("w253a-commons-info.json");
    },
  });

  assert.equal(nativeQuery.params.srsearch, "Ragtown filetype:bitmap");
  assert.equal(calls.length, 2);
  assert.match(calls[0].searchParams.get("srsearch"), /^Ragtown /);
  assert.doesNotMatch(calls[0].searchParams.get("srsearch"), /Boulder City|Rights cleared|editorial image/);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].title, "Ragtown camp photograph.jpg");
  assert.equal(result.candidates[0].rightsStatus, "machine-recognized");
});

test("NASA parses the current top-level asset URL array without changing rights review", async () => {
  const calls = [];
  const searchResponse = fixture("w253a-nasa-search.json");
  const assetResponse = fixture("w253a-nasa-assets.json");
  const result = await searchProvider("nasa", "Lake Mead", {
    env: {},
    limit: 2,
    mediaType: "image",
    nativeQuery: {params: {q: "Lake Mead Keeps Dropping present day", media_type: "image"}},
    requestJson: async url => {
      const parsed = new URL(url);
      calls.push(parsed);
      return parsed.pathname === "/search" ? searchResponse : assetResponse;
    },
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].pathname, "/search");
  assert.equal(calls[0].searchParams.get("q"), "Lake Mead");
  assert.equal(calls[0].searchParams.get("media_type"), "image");
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].title, "Lake Mead from orbit");
  assert.match(result.candidates[0].downloadUrl, /~large\.jpg$/);
  assert.equal(result.candidates[0].rightsStatus, "review-required");
});

test("NASA does not treat a thumbnail as the original media derivative", async () => {
  const result = await searchProvider("nasa", "Lake Mead", {
    env: {},
    limit: 1,
    mediaType: "image",
    nativeQuery: {params: {q: "Lake Mead Keeps Dropping present day", media_type: "image"}},
    requestJson: async url => new URL(url).pathname === "/search"
      ? fixture("w253a-nasa-search.json")
      : ["https://images-assets.nasa.gov/image/w253a-lake-mead/thumbnail.jpg"],
  });
  assert.equal(result.candidates.length, 0);
});

test("Poly Haven uses documented semantic search and files endpoints with CC0 metadata", async () => {
  const calls = [];
  const searchResponse = fixture("w253a-polyhaven-search.json");
  const infoResponse = fixture("w253a-polyhaven-info.json");
  const filesResponse = fixture("w253a-polyhaven-files.json");
  const result = await searchPolyHaven("Hoover Dam", {
    limit: 1,
    requestJsonImpl: async (url, options = {}) => {
      const parsed = new URL(url);
      const userAgent = options.headers?.["user-agent"];
      assert.match(userAgent || "", /TQP-hyper-media-pipeline/);
      calls.push(parsed);
      if (parsed.pathname === "/search") return searchResponse;
      if (parsed.pathname === "/info/rock_09") return infoResponse;
      if (parsed.pathname === "/files/rock_09") return filesResponse;
      throw new Error("unexpected Poly Haven fixture route");
    },
  });
  const native = formatProviderNativeQuery("polyhaven", "Hoover Dam", {mediaType: "model3d"});
  const descriptor = sourceQueryDescriptor({providerId: "polyhaven", queryKind: "keyword", query: "Hoover Dam"});

  assert.equal(native.endpoint, "https://api.polyhaven.com/search");
  assert.deepEqual(native.params, {q: "hoover dam", t: "models"});
  assert.equal(descriptor.endpoint, "https://api.polyhaven.com/search");
  assert.deepEqual(calls.map(url => url.pathname), ["/search", "/info/rock_09", "/files/rock_09"]);
  assert.equal(calls[0].searchParams.get("q"), "hoover dam");
  assert.equal(calls[0].searchParams.get("t"), "models");
  assert.equal(calls[0].searchParams.has("api_key"), false);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].providerAssetId, "rock_09");
  assert.equal(result.candidates[0].sourceUrl, filesResponse.gltf["2k"].gltf.url);
  assert.equal(result.candidates[0].mediaType, "model3d");
  assert.equal(result.candidates[0].rights.license, "CC0");
  assert.equal(result.candidates[0].rights.commercialUse, true);

  const isolated = await searchPolyHaven("Hoover Dam", {
    limit: 1,
    requestJsonImpl: async url => {
      const parsed = new URL(url);
      if (parsed.pathname === "/search") return searchResponse;
      if (parsed.pathname === "/info/rock_09") return {...infoResponse, name: "Second request fixture asset"};
      if (parsed.pathname === "/files/rock_09") return filesResponse;
      throw new Error("unexpected Poly Haven fixture route");
    },
  });
  assert.equal(isolated.candidates[0].title, "Second request fixture asset", "fixture clients do not share metadata cache entries");
});
