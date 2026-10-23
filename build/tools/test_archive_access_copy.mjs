#!/usr/bin/env node
// EP001 P05 2026-10-23: the NARA RG-115 Boulder Dam construction series is online only as 600 px GIF access copies, which
// DPLA returns as both its object and its view. Twenty-five visual accepts were rejected as "thumbnail/proxy-only" although
// the file is the archive's own copy and decodes. A still whose direct URL equals its thumbnail is accepted once its bytes
// probe at ACCESS_COPY_MIN_LONG_EDGE or more; smaller files and unprobed ones stay proxy-only.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {runCandidateChecks, ACCESS_COPY_MIN_LONG_EDGE} from "./lib/candidate_checks.mjs";

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const gif = "https://nara-media-001.s3.amazonaws.com/arcmedia/media/images/38/14/38-1332a.gif";
const candidate = {schemaVersion: "2.0.0", candidateId: "dpla:fixture-access-copy", providerId: "dpla", providerItemId: "fixture", mediaType: "image",
  sourceUrl: "https://catalog.archives.gov/id/293890", directUrl: gif, thumbnailUrl: gif,
  rights: {status: "KNOWN", license: "public-domain", statement: "http://rightsstatements.org/vocab/NoC-US/1.0/", evidenceUri: "https://catalog.archives.gov/id/293890"},
  technical: {mimeType: "image/gif", codec: "gif", bytes: 101204, width: 600, height: 425, durationMs: null, frameRate: null, colorSpace: null, audioChannels: null},
  relevance: {queryTerms: ["diversion"], matchedTerms: ["diversion"], coverage: 1, score: 90, warning: false}, contentHash: hash("content"), requestHash: hash("request"),
  fieldStates: Object.fromEntries(["mediaType", "sourceUrl", "directUrl", "thumbnailUrl", "rights", "mimeType", "codec", "bytes", "width", "height", "contentHash"].map(key => [key, "VALUE"])
    .concat(["durationMs", "frameRate", "colorSpace", "audioChannels"].map(key => [key, "NOT_APPLICABLE"]))),
  provenance: {contractHash: hash("contract"), requestHash: hash("request"), rawRecordHash: hash("raw"), queryVariantId: "query-1", retrievedAt: "2026-10-23T10:00:00.000Z"},
  transferRecipe: {providerId: "dpla", providerItemId: "fixture", recordUri: "https://catalog.archives.gov/id/293890", adapterHash: hash("adapter"), contractHash: hash("contract"), sourceKind: "image", renditionPolicy: "provider-default", providerMetadata: {}}};
const requirement = {opportunityId: "requirement-1", relevanceRubric: {minimumScore: 50, minimumCoverage: 0.5, observationRequired: false}, candidateTreatmentIds: [], dataRefs: []};
const probe = (width, height) => ({status: "PASS", measured: {width, height, fileSha256: hash("media")}, evidenceRef: {kind: "media-probe", sha256: hash("media"), source: "fixture"}});
const technical = mediaProbe => runCandidateChecks({candidate, requirement, mediaProbe}).checks.find(row => row.type === "technical");

assert.equal(ACCESS_COPY_MIN_LONG_EDGE, 600);
const accessCopy = technical(probe(600, 425));
assert.notEqual(accessCopy.status, "REJECT", "a decodable 600 px archive copy is usable media");
assert.doesNotMatch(accessCopy.reason, /proxy-only/);
assert.equal(technical(probe(425, 600)).status === "REJECT", false, "portrait access copies count their long edge");
assert.match(technical(probe(300, 212)).reason, /proxy-only/, "a small thumbnail stays proxy-only");
assert.match(technical({status: "UNKNOWN", reason: "preview only; media not transferred", evidenceRef: null}).reason, /proxy-only/, "an unprobed copy stays proxy-only");
assert.match(runCandidateChecks({candidate: {...candidate, mediaType: "video"}, requirement, mediaProbe: probe(1920, 1080)}).checks.find(row => row.type === "technical").reason, /proxy-only/,
  "a video whose direct URL is its thumbnail is still a proxy");
console.log("test_archive_access_copy: PASS");
