#!/usr/bin/env node
import assert from "node:assert/strict";
import {
  CandidateNormalizationError,
  isCandidateV2Publishable,
  normalizeCandidateV2,
  quarantineCandidate,
  validateCandidateV2,
} from "./lib/candidate_normalizer.mjs";
import {loadProviderContract} from "./lib/provider_contracts.mjs";

const contract = loadProviderContract(process.cwd(), "fixture-local");

function record(overrides = {}) {
  return {
    id: "fixture-local:record-01",
    provider: "fixture-local",
    providerId: "record-01",
    providerAssetId: "record-01",
    mediaType: "video",
    sourceUrl: "https://example.test/watch/record-01",
    recordUrl: "https://example.test/watch/record-01",
    directUrl: "https://cdn.example.test/record-01.mp4",
    downloadUrl: "https://cdn.example.test/record-01.mp4",
    thumbnailUrl: "https://cdn.example.test/record-01.jpg",
    rawRights: "Creative Commons Zero",
    rightsEvidence: "Creative Commons Zero",
    license: "cc0",
    technicalEvidence: {mimeType: "video/mp4", bytes: 500000, width: 1920, height: 1080, durationMs: 6000, frameRate: 30, codec: "h264", colorSpace: "bt709", audioChannels: 2},
    contentHash: "a".repeat(64),
    relevanceQueryTerms: ["record", "test"],
    relevanceMatchedTerms: ["record"],
    relevanceCoverage: 0.5,
    relevanceScore: 50,
    relevanceWarning: false,
    fetchedAt: "2026-10-02T10:00:00.000Z",
    ...overrides,
  };
}

function normalize(raw, requestContext = {}) {
  return normalizeCandidateV2({providerId: "fixture-local", raw, contract, requestContext});
}

const valid = normalize(record(), {query: "record test", queryVariantId: "variant-test", mediaType: "image"});
assert.deepEqual(validateCandidateV2(valid), []);
assert.equal(valid.schemaVersion, "2.0.0");
assert.equal(valid.candidateId, "fixture-local:record-01");
assert.equal(valid.mediaType, "video", "requested media type must not replace the record's media type");
assert.equal(valid.directUrl, "https://cdn.example.test/record-01.mp4");
assert.equal(valid.rights.status, "SYNTHETIC", "fixture provider rights never authorize publication");
assert.equal(valid.technical.mimeType, "video/mp4");
assert.equal(valid.fieldStates.rights, "VALUE");
assert.equal(valid.fieldStates.durationMs, "VALUE");
assert.equal(valid.fieldStates.width, "VALUE");
assert.equal(valid.fieldStates.audioChannels, "VALUE");
assert.equal(isCandidateV2Publishable(valid), false, "fixture-local records are never publishable");

const stableIdentity = normalize(record({title: "different description"}));
assert.equal(stableIdentity.candidateId, valid.candidateId, "provider item identity does not depend on descriptive fields");

const absentAndInapplicable = normalize(record({
  mediaType: "image",
  sourceUrl: undefined,
  recordUrl: undefined,
  directUrl: undefined,
  downloadUrl: undefined,
  thumbnailUrl: undefined,
  technicalEvidence: {mimeType: "image/jpeg", width: 800, height: 600},
}));
assert.equal(absentAndInapplicable.fieldStates.sourceUrl, "UNKNOWN", "an explicit null-like adapter field is unknown, not an invented source URL");
assert.equal(absentAndInapplicable.fieldStates.directUrl, "UNKNOWN");
assert.equal(absentAndInapplicable.fieldStates.thumbnailUrl, "UNKNOWN");
assert.equal(absentAndInapplicable.fieldStates.durationMs, "NOT_APPLICABLE");
assert.equal(absentAndInapplicable.fieldStates.audioChannels, "NOT_APPLICABLE");
assert.equal(absentAndInapplicable.technical.mimeType, "image/jpeg");

const absentMediaType = record();
delete absentMediaType.mediaType;
const noMediaType = normalize(absentMediaType, {mediaType: "video"});
assert.equal(noMediaType.mediaType, null);
assert.equal(noMediaType.fieldStates.mediaType, "ABSENT");
assert.equal(noMediaType.fieldStates.durationMs, "VALUE", "without source media type, a supplied duration remains a value rather than being marked inapplicable");

const malformedMime = normalize(record({technicalEvidence: {...record().technicalEvidence, mimeType: "video"}}));
assert.equal(malformedMime.technical.mimeType, null);
assert.equal(malformedMime.fieldStates.mimeType, "INVALID");

const malformedDirectUrl = normalize(record({directUrl: "javascript:alert(1)", downloadUrl: "javascript:alert(1)"}));
assert.equal(malformedDirectUrl.directUrl, null);
assert.equal(malformedDirectUrl.fieldStates.directUrl, "INVALID");

const malformedTechnical = normalize(record({technicalEvidence: {...record().technicalEvidence, width: "wide"}}));
assert.equal(malformedTechnical.technical.width, null);
assert.equal(malformedTechnical.fieldStates.width, "INVALID");

const unknownRights = normalize(record({rawRights: "", rightsEvidence: "", license: null}));
assert.equal(unknownRights.rights.status, "SYNTHETIC");
assert.equal(unknownRights.fieldStates.rights, "UNKNOWN");

// W502 (user 2026-10-12): "review-required" means rights unclear, not prohibited; real providers with a record URL
// get the fair-use fallback basis, synthetic fixtures stay UNKNOWN. Explicit prohibitions stay INVALID.
const reviewRights = normalize(record({license: "review-required"}));
assert.equal(reviewRights.rights.status, "SYNTHETIC");
assert.equal(reviewRights.fieldStates.rights, "UNKNOWN");
const invalidRights = normalize(record({license: "no reuse permitted"}));
assert.equal(invalidRights.fieldStates.rights, "INVALID");

const thumbnailOnly = normalize(record({directUrl: null, downloadUrl: null}));
assert.equal(thumbnailOnly.fieldStates.thumbnailUrl, "VALUE");
assert.notEqual(thumbnailOnly.fieldStates.directUrl, "VALUE");
assert.equal(isCandidateV2Publishable(thumbnailOnly), false);

const unknownRaw = record({unmappedField: "never promoted"});
assert.throws(() => normalize(unknownRaw), error => {
  assert.ok(error instanceof CandidateNormalizationError);
  assert.equal(error.code, "PROVIDER_SHAPE_ERROR");
  assert.deepEqual(error.details.unknownFields, ["unmappedField"]);
  assert.equal(error.details.quarantine.rawRecordHash.length, 64);
  assert.equal(JSON.stringify(error.details.quarantine).includes("never promoted"), false);
  return true;
});

const quarantineA = quarantineCandidate({raw: record(), reason: "test-reason", providerId: "fixture-local"});
const quarantineB = quarantineCandidate({raw: record(), reason: "test-reason", providerId: "fixture-local"});
assert.equal(quarantineA.quarantineId, quarantineB.quarantineId, "quarantine identity is deterministic for identical raw input and reason");
assert.equal(quarantineA.rawRecordHash.length, 64);
assert.equal(JSON.stringify(quarantineA).includes("Creative Commons Zero"), false);

const missingId = record();
delete missingId.providerId;
delete missingId.providerAssetId;
delete missingId.id;
assert.throws(() => normalize(missingId), error => error.code === "PROVIDER_SHAPE_ERROR");

console.log("CANDIDATE NORMALIZER PASS: CandidateV2 values and four-state provenance are strict; malformed and undeclared data is sanitized and quarantined.");
