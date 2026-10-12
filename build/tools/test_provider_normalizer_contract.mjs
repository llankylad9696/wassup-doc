#!/usr/bin/env node
import assert from "node:assert/strict";
import {loadProviderContract} from "./lib/provider_contracts.mjs";
import {isCandidateV2Publishable, normalizeProviderRecord, ProviderShapeError, validateCandidateV2} from "./lib/provider_normalizer.mjs";

const fixtureContract = loadProviderContract(process.cwd(), "fixture-local");
const qualificationProbe = structuredClone(loadProviderContract(process.cwd(), "wikimedia").qualificationProbe);
const contract = {
  ...structuredClone(fixtureContract),
  providerId: "fixture-contract-test",
  routeState: "INELIGIBLE",
  queryLimitApplies: true,
  documentedMaxQueryChars: null,
  effectiveMaxQueryChars: null,
  ineligibleReasons: ["test contract has no documented external query limit"],
  qualificationProbe,
};

function record(overrides = {}) {
  return {
    id: "fixture-contract-test:record-01",
    provider: "fixture-contract-test",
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

const candidate = normalizeProviderRecord({
  providerId: "fixture-contract-test",
  raw: record(),
  contract,
  requestContext: {query: "record test", mediaType: "video", queryVariantId: "variant-test"},
});
assert.deepEqual(validateCandidateV2(candidate), []);
assert.equal(candidate.schemaVersion, "2.0.0");
assert.equal(candidate.providerItemId, "record-01");
assert.equal(candidate.directUrl, "https://cdn.example.test/record-01.mp4");
assert.equal(candidate.rights.status, "KNOWN");
assert.equal(candidate.technical.mimeType, "video/mp4");
assert.equal(candidate.technical.codec, "h264");
assert.equal(candidate.technical.width, 1920);
assert.equal(candidate.technical.height, 1080);
assert.equal(candidate.technical.durationMs, 6000);
assert.equal(candidate.fieldStates.rights, "VALUE");
assert.equal(candidate.fieldStates.contentHash, "VALUE");
assert.equal(isCandidateV2Publishable(candidate), true);

assert.throws(() => normalizeProviderRecord({providerId: contract.providerId, raw: record({undocumentedField: "must not be promoted"}), contract}), error => {
  assert.ok(error instanceof ProviderShapeError);
  assert.equal(error.code, "PROVIDER_SHAPE_ERROR");
  assert.deepEqual(error.details.unknownFields, ["undocumentedField"]);
  return true;
});

const malformedUrl = normalizeProviderRecord({providerId: contract.providerId, raw: record({directUrl: "javascript:alert(1)", downloadUrl: "javascript:alert(1)"}), contract});
assert.equal(malformedUrl.directUrl, null);
assert.equal(malformedUrl.fieldStates.directUrl, "INVALID");
const malformedMime = normalizeProviderRecord({providerId: contract.providerId, raw: record({technicalEvidence: {...record().technicalEvidence, mimeType: "video"}}), contract});
assert.equal(malformedMime.technical.mimeType, null);
assert.equal(malformedMime.fieldStates.mimeType, "INVALID");
const malformedWidth = normalizeProviderRecord({providerId: contract.providerId, raw: record({technicalEvidence: {...record().technicalEvidence, width: "wide"}}), contract});
assert.equal(malformedWidth.technical.width, null);
assert.equal(malformedWidth.fieldStates.width, "INVALID");

const unknownRights = normalizeProviderRecord({
  providerId: contract.providerId,
  raw: record({rawRights: "", rightsEvidence: "", license: null}),
  contract,
  requestContext: {query: "record test"},
});
// W502 (user 2026-10-12): unstated rights with a record URL become the fair-use FALLBACK basis (admitted only by
// buildFairUseAdmission when no open candidate covers the requirement), never an open licence.
assert.equal(unknownRights.rights.status, "KNOWN");
assert.equal(unknownRights.rights.license, "fair-use-transformative-excerpt");
assert.ok(unknownRights.rights.statement.startsWith("rights not stated by"));

const reviewRights = normalizeProviderRecord({providerId: contract.providerId, raw: record({license: "review-required"}), contract, requestContext: {query: "record test"}});
assert.equal(reviewRights.rights.license, "fair-use-transformative-excerpt", "review-required = rights unclear -> fair-use fallback basis");
const invalidRights = normalizeProviderRecord({
  providerId: contract.providerId,
  raw: record({license: "all rights reserved; no reproduction"}),
  contract,
  requestContext: {query: "record test"},
});
assert.equal(invalidRights.rights.status, "INVALID");
assert.equal(invalidRights.fieldStates.rights, "INVALID");
assert.equal(isCandidateV2Publishable(invalidRights), false);

const missingMime = normalizeProviderRecord({
  providerId: contract.providerId,
  raw: record({technicalEvidence: {...record().technicalEvidence, mimeType: null}}),
  contract,
  requestContext: {query: "record test"},
});
assert.equal(missingMime.technical.mimeType, null);
assert.equal(missingMime.fieldStates.mimeType, "UNKNOWN");
assert.equal(isCandidateV2Publishable(missingMime), false);

const fixtureCandidate = normalizeProviderRecord({
  providerId: "fixture-local",
  raw: record({providerId: "local-record", license: "synthetic-fixture-no-rights", rawRights: "synthetic-fixture-no-rights", rightsEvidence: "synthetic-fixture-no-rights"}),
  contract: fixtureContract,
});
assert.equal(fixtureCandidate.rights.status, "SYNTHETIC");
assert.equal(isCandidateV2Publishable(fixtureCandidate), false);

console.log("PROVIDER NORMALIZER CONTRACT PASS: CandidateV2 provenance, strict fields, URL/MIME/technical quarantine, unknown rights, and fixture rights are enforced.");
