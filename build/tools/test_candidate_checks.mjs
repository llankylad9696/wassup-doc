#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {runCandidateChecks, buildRejectionLedger, buildUncertaintyLedger, validateCandidateCheck} from "./lib/candidate_checks.mjs";
import {validateCandidateV2} from "./lib/candidate_normalizer.mjs";
import {probeMediaTechnical} from "./lib/media_probe.mjs";
import {sha256} from "./lib/provider_contracts.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const candidate = {
  schemaVersion: "2.0.0", candidateId: "fixture:one", providerId: "fixture", providerItemId: "one", mediaType: "video",
  sourceUrl: "https://media.example.test/one", directUrl: "https://media.example.test/one.mp4", thumbnailUrl: "https://media.example.test/one.jpg",
  rights: {status: "KNOWN", license: "cc-by", statement: "Attribution permitted", evidenceUri: "https://media.example.test/rights"},
  technical: {mimeType: "video/mp4", codec: "h264", bytes: 1000, width: 1920, height: 1080, durationMs: 5000, frameRate: 30, colorSpace: "bt709", audioChannels: 2},
  relevance: {queryTerms: ["test"], matchedTerms: ["test"], coverage: 1, score: 90, warning: false},
  contentHash: hash("content"), requestHash: hash("request"),
  fieldStates: Object.fromEntries(["mediaType", "sourceUrl", "directUrl", "thumbnailUrl", "rights", "mimeType", "codec", "bytes", "width", "height", "durationMs", "frameRate", "colorSpace", "audioChannels", "contentHash"].map(key => [key, "VALUE"])),
  provenance: {contractHash: hash("contract"), requestHash: hash("request"), rawRecordHash: hash("raw"), queryVariantId: "query-1", retrievedAt: "2026-10-03T10:00:00.000Z"},
  transferRecipe: {providerId: "fixture", providerItemId: "one", recordUri: "https://media.example.test/one", adapterHash: hash("fixture-transfer-adapter-v1"), contractHash: hash("contract"), sourceKind: "video", renditionPolicy: "provider-default", providerMetadata: {}},
};
assert.deepEqual(validateCandidateV2(candidate), []);
const requirement = {opportunityId: "requirement-1", relevanceRubric: {minimumScore: 50, minimumCoverage: 0.5, observationRequired: true}, candidateTreatmentIds: ["documentary-cut"], dataRefs: []};
const capabilitySnapshot = {schemaVersion: "CapabilitySnapshotV1", registryHash: hash("registry"), engineCommit: "a".repeat(40), profileId: "test", treatments: [{id: "documentary-cut", status: "qualified", qualificationRefs: [], requiredDataKinds: [], rendererDependencies: [], fallbackTreatmentIds: []}]};
const mediaProbe = {status: "PASS", measured: {durationMs: 5000, width: 1920, height: 1080, fileSha256: hash("media")}, evidenceRef: {kind: "media-probe", sha256: hash("media"), source: "local-file"}};
const observation = {schemaVersion: "1.0.0", observationId: "obs-1", requestId: "req-1", task: "candidate-observation", model: "gemini-test", keyFingerprint: "a".repeat(16), mediaHashes: [candidate.contentHash], observedAt: "2026-10-03T10:00:00.000Z", findings: [], confidence: 0.8, usage: {inputTokens: 1, outputTokens: 1, mediaTokens: 1}, providerRequestId: null, mayAccept: false};

const valid = runCandidateChecks({candidate, requirement, capabilitySnapshot, mediaProbe, observation});
assert.equal(valid.decision, "ELIGIBLE_FOR_EDITORIAL_REVIEW");
assert.deepEqual(validateCandidateCheck(valid), []);
assert.equal(valid.checks.every(row => row.evidenceRef?.sha256.length === 64), true, "every independent check carries a content evidence reference");
assert.equal(valid.geminiStatus, "OBSERVED");
assert.equal(valid.geminiObservationRef.sha256, sha256(observation));
assert.equal(valid.checks.find(row => row.type === "gemini").status, "PASS");
const missingRecipe = structuredClone(candidate); delete missingRecipe.transferRecipe;
assert(validateCandidateV2(missingRecipe).some(error => /transferRecipe/.test(error)));
assert.equal(runCandidateChecks({candidate: missingRecipe, requirement, capabilitySnapshot, mediaProbe, observation}).decision, "REJECT");

const unknownRights = runCandidateChecks({candidate: {...candidate, rights: {...candidate.rights, status: "UNKNOWN"}, fieldStates: {...candidate.fieldStates, rights: "UNKNOWN"}}, requirement, capabilitySnapshot, mediaProbe, observation});
assert.equal(unknownRights.decision, "REJECT", "unknown rights block editorial review");
assert.equal(unknownRights.checks.find(row => row.type === "rights").status, "REJECT");

const thumbnailOnly = runCandidateChecks({candidate: {...candidate, directUrl: null, fieldStates: {...candidate.fieldStates, directUrl: "UNKNOWN"}}, requirement, capabilitySnapshot, mediaProbe, observation});
assert.equal(thumbnailOnly.decision, "REJECT", "thumbnail-only candidates are rejected");
assert.equal(thumbnailOnly.checks.find(row => row.type === "technical").status, "REJECT");
const missingObservation = runCandidateChecks({candidate, requirement, capabilitySnapshot, mediaProbe});
assert.equal(missingObservation.decision, "REJECT", "missing Gemini observation blocks the candidate boundary");

const incompatible = runCandidateChecks({candidate, requirement: {...requirement, candidateTreatmentIds: ["object-3d"]}, capabilitySnapshot, mediaProbe, observation});
assert.equal(incompatible.checks.find(row => row.type === "capability").status, "REJECT");
const irrelevant = runCandidateChecks({candidate: {...candidate, relevance: {...candidate.relevance, score: 10}}, requirement, capabilitySnapshot, mediaProbe, observation});
assert.equal(irrelevant.checks.find(row => row.type === "relevance").status, "REJECT");
const unqualified = runCandidateChecks({candidate, requirement, capabilitySnapshot: {...capabilitySnapshot, treatments: [{...capabilitySnapshot.treatments[0], status: "blocked"}]}, mediaProbe, observation});
assert.equal(unqualified.checks.find(row => row.type === "capability").status, "REJECT");

const rejectionLedger = buildRejectionLedger({candidateHash: valid.candidateHash, requirementHash: valid.requirementHash, checks: [unknownRights, thumbnailOnly]});
assert.equal(rejectionLedger.candidateHash, valid.candidateHash);
assert.equal(rejectionLedger.requirementHash, valid.requirementHash);
assert.ok(rejectionLedger.rejections.length >= 2);
const uncertaintyLedger = buildUncertaintyLedger({candidateHash: valid.candidateHash, requirementHash: valid.requirementHash, checks: [runCandidateChecks({candidate, requirement, mediaProbe, capabilitySnapshot: null})]});
assert.ok(uncertaintyLedger.uncertainties.some(row => row.check.status === "UNKNOWN"));

const urlProbe = probeMediaTechnical({url: "https://media.example.test/remote.mp4"});
assert.equal(urlProbe.status, "UNKNOWN", "probe must not download remote media bytes");
const temp = makeTestTempDir("candidate-probe-");
try {
  const file = path.join(temp, "sample.mp4");
  fs.writeFileSync(file, "probe fixture bytes");
  const localProbe = probeMediaTechnical({file, contract: {runner: () => ({status: 0, stdout: JSON.stringify({format: {duration: "5", size: "19"}, streams: [{codec_type: "video", codec_name: "h264", width: 1920, height: 1080}]})})}});
  assert.equal(localProbe.status, "PASS");
  assert.equal(localProbe.measured.durationMs, 5000);
  assert.equal(localProbe.measured.fileSha256, hash("probe fixture bytes"));
} finally { removeTempDirSafe(temp); }
console.log("CANDIDATE CHECKS PASS: rights, technical, relevance, capability, observer, and hash-bound ledger checks fail closed.");
