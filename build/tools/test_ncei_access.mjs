#!/usr/bin/env node
import assert from "node:assert/strict";
import {NceiAccessError, buildNceiAccessUrl, fetchNceiData} from "./lib/providers/ncei_access.mjs";

const options = {
  dataset: "global-summary-of-the-year",
  stations: ["USW00013874", "USW00094728"],
  startDate: "2020-01-01T00:00:00+00:00",
  endDate: "2022-12-31T23:59:59+00:00",
  dataTypes: ["TAVG", "PRCP"],
  bbox: [49, -125, 24, -66],
  format: "json",
  includeAttributes: true,
  includeStationName: false,
  includeStationLocation: true,
  units: "metric",
};
const built = new URL(buildNceiAccessUrl(options));
assert.equal(built.origin + built.pathname, "https://www.ncei.noaa.gov/access/services/data/v1");
assert.equal(built.searchParams.get("dataset"), "global-summary-of-the-year");
assert.equal(built.searchParams.get("stations"), "USW00013874,USW00094728");
assert.equal(built.searchParams.get("dataTypes"), "TAVG,PRCP", "NCEI case-sensitive data type codes are preserved");
assert.equal(built.searchParams.get("bbox"), "49,-125,24,-66", "bbox order is N,W,S,E");
assert.equal(built.searchParams.get("includeAttributes"), "true");
assert.equal(built.searchParams.get("includeStationName"), "false");
assert.equal(built.searchParams.get("includeStationLocation"), "true");
assert.equal(built.searchParams.get("units"), "metric");
assert.match(built.search, /startDate=2020-01-01T00%3A00%3A00%2B00%3A00/, "ISO timezone plus signs are percent-encoded");
assert.throws(() => buildNceiAccessUrl({dataset: ""}), /dataset is required/);
assert.throws(() => buildNceiAccessUrl({dataset: "daily-summaries", format: "html"}), /unsupported NCEI format/);
assert.throws(() => buildNceiAccessUrl({dataset: "daily-summaries", bbox: [1, 2, 3]}), /bbox must be/);

let capturedUrl = "";
let capturedOptions = null;
const sample = [{date: "2020", station: "USW00013874", value: 15.2}];
const result = await fetchNceiData(options, {fetchImpl: async (url, requestOptions) => {
  capturedUrl = url;
  capturedOptions = requestOptions;
  return new Response(JSON.stringify(sample), {status: 200, headers: {"content-type": "application/json"}});
}});
assert.equal(capturedUrl, buildNceiAccessUrl(options));
assert.equal(capturedOptions.method, "GET");
assert.deepEqual(result.data, sample);
assert.deepEqual(result.provenance, {
  provider: "ncei-access",
  dataset: "global-summary-of-the-year",
  stations: ["USW00013874", "USW00094728"],
  dates: {startDate: options.startDate, endDate: options.endDate},
  requestUrl: capturedUrl,
  media: false,
  retrievedAt: result.provenance.retrievedAt,
});
assert.equal(result.provenance.media, false, "NCEI output is data provenance, never media");

let badRequestError;
try {
  await fetchNceiData({dataset: "not-a-dataset", format: "json"}, {fetchImpl: async () => new Response(JSON.stringify({error: "Unknown dataset", status: 400}), {status: 400, headers: {"content-type": "application/json"}})});
} catch (error) { badRequestError = error; }
assert.ok(badRequestError instanceof NceiAccessError);
assert.equal(badRequestError.status, 400);
assert.equal(badRequestError.code, "ncei-invalid-request");
assert.deepEqual(badRequestError.providerError, {error: "Unknown dataset", status: 400}, "400 JSON body remains structured");
assert.match(badRequestError.requestUrl, /dataset=not-a-dataset/);

console.log("test_ncei_access: PASS (request parameters, encoded offsets, JSON provenance, 400 error parsing)");
