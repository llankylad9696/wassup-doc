import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildPullQueries} from "./lib/archive_pull.mjs";
import {searchNara} from "./lib/providers/archival_sources.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const policy = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/archive_pull_policy.json"), "utf8"));
const term = [{term: "Boulder Dam", kind: "entity"}];
const queries = buildPullQueries({terms: term, policy});
const naraVideo = queries.find(query => query.providerId === "nara" && query.mediaType === "video");
const naraImage = queries.find(query => query.providerId === "nara" && query.mediaType === "image");
const naraDocument = queries.find(query => query.providerId === "nara" && query.mediaType === "document");
assert.equal(naraVideo.nativeQuery.params.typeOfMaterials, "Moving Images");
assert.equal(naraImage.nativeQuery.params.typeOfMaterials, "Photographs and other Graphic Materials");
assert.equal(naraDocument.nativeQuery.params.typeOfMaterials, "Textual Records");

const policyWithoutMediaTypeParams = {...policy};
delete policyWithoutMediaTypeParams.mediaTypeParams;
const queriesWithoutMediaTypeParams = buildPullQueries({terms: term, policy: policyWithoutMediaTypeParams});
for (const mediaType of ["video", "image", "document"]) {
  const configured = queries.find(query => query.providerId === "loc" && query.mediaType === mediaType);
  const legacy = queriesWithoutMediaTypeParams.find(query => query.providerId === "loc" && query.mediaType === mediaType);
  assert.deepEqual(configured.nativeQuery.params, legacy.nativeQuery.params);
  assert.equal(configured.queryId, legacy.queryId);
}
assert.throws(() => buildPullQueries({terms: term, policy: {...policy, mediaTypeParams: {nara: {video: {typeOfMaterials: 5}}}}}), /string query parameters/);

const records = [
  {
    naId: "37058",
    title: "The story of Hoover Dam",
    useRestriction: {status: "Unrestricted"},
    digitalObjects: [{objectUrl: "https://example.test/31810.wmv", objectFilename: "31810.wmv", objectType: "Audio/Visual File (WMV)"}],
  },
  {
    naId: "11722",
    title: "BOULDER DAM",
    useRestriction: {status: "Unrestricted"},
    digitalObjects: [
      {objectUrl: "https://example.test/48-91.wmv", objectFilename: "48-91.wmv", objectType: "Audio/Visual File (WMV)"},
      {objectUrl: "https://example.test/ARC_11722.mp4", objectFilename: "ARC_11722.mp4", objectType: "Audio/Visual File (MP4)"},
    ],
  },
  {
    naId: "restricted-film",
    title: "Restricted test film",
    useRestriction: {status: "Restricted - Possibly"},
    digitalObjects: [{objectUrl: "https://example.test/restricted.wmv", objectFilename: "restricted.wmv", objectType: "Audio/Visual File (WMV)"}],
  },
];
const requestUrls = [];
const result = await searchNara("Boulder Dam", {
  limit: 10,
  mediaType: "video",
  env: {NARA_API_KEY: "fixture"},
  nativeQuery: {params: naraVideo.nativeQuery.params},
  requestJson: async url => {
    requestUrls.push(new URL(url));
    return {body: {hits: {total: {value: records.length}, hits: records.map(record => ({_source: {record}}))}}};
  },
});
assert.equal(requestUrls[0].searchParams.get("typeOfMaterials"), "Moving Images");
assert.equal(result.candidates.length, 2);
const wmvCandidate = result.candidates.find(candidate => candidate.providerId === "37058");
assert.ok(wmvCandidate);
assert.equal(wmvCandidate.mimeType, "video/x-ms-wmv");
const multiFormatCandidate = result.candidates.find(candidate => candidate.providerId === "11722");
assert.ok(multiFormatCandidate);
assert.equal(multiFormatCandidate.downloadUrl, "https://example.test/ARC_11722.mp4");
assert.equal(multiFormatCandidate.mimeType, "video/mp4");
assert.equal(result.candidates.some(candidate => candidate.providerId === "restricted-film"), false);

console.log("W690o NARA MOVING IMAGES PASS");
