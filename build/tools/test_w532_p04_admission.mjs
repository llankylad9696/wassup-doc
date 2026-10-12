import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildQueryVariant, loadProviderContract} from "./lib/provider_contracts.mjs";
import {runDiscoveryFrontier} from "./lib/provider_frontier.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixture = fs.mkdtempSync(path.join(root, "build", ".tmp-w532-admission-"));
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const runId = `run-v1-${hash("W532 query admission")}`;
const contract = loadProviderContract(root, "fixture-local");
const requirements = [{requirementId: "shared", purpose: "offline admission fixture"}];
const queries = Array.from({length: 6}, (_, index) => buildQueryVariant({contract, requirementId: "shared", query: `fixture search ${index}`, filters: index === 0 ? {mediaType: "image"} : {}}));
const contractDocument = JSON.parse(fs.readFileSync(path.join(root, "build/config/provider_contracts.json"), "utf8"));
contractDocument.providers["fixture-local"].contract.filters.supported = [];
contractDocument.providers["fixture-local"].contract.query.supportedFilters = [];
fs.mkdirSync(path.join(fixture, "build/config"), {recursive: true});
fs.writeFileSync(path.join(fixture, "build/config/provider_contracts.json"), JSON.stringify(contractDocument));
let calls = 0;
function candidate(id) {
  const requestHash = hash(id);
  return {candidateV2: {schemaVersion: "2.0.0", candidateId: id, providerId: "fixture-local", providerItemId: id,
    mediaType: "image", sourceUrl: `https://example.test/${id}`, directUrl: `https://example.test/${id}.jpg`, thumbnailUrl: null,
    rights: {status: "UNKNOWN", license: null, statement: null, evidenceUri: null},
    technical: {mimeType: "image/jpeg", codec: null, bytes: null, width: null, height: null, durationMs: null, frameRate: null, colorSpace: null, audioChannels: null},
    relevance: {queryTerms: ["fixture"], matchedTerms: [], coverage: 0, score: 0, warning: true},
    contentHash: null, requestHash,
    fieldStates: {mediaType: "VALUE", sourceUrl: "VALUE", directUrl: "VALUE", thumbnailUrl: "ABSENT", rights: "UNKNOWN", mimeType: "VALUE", codec: "NOT_APPLICABLE", bytes: "UNKNOWN", width: "UNKNOWN", height: "UNKNOWN", durationMs: "NOT_APPLICABLE", frameRate: "NOT_APPLICABLE", colorSpace: "NOT_APPLICABLE", audioChannels: "NOT_APPLICABLE", contentHash: "ABSENT"},
    provenance: {contractHash: hash(JSON.stringify(contract)), requestHash, rawRecordHash: requestHash, queryVariantId: "fixture", retrievedAt: "2026-10-13T00:00:00.000Z"},
    transferRecipe: {providerId: "fixture-local", providerItemId: id, recordUri: `https://example.test/${id}`, adapterHash: hash("adapter"), contractHash: hash(JSON.stringify(contract)), sourceKind: "image", renditionPolicy: "selected", providerMetadata: {}},
  }};
}
const providers = {"fixture-local": {adapterFingerprint: hash("adapter"), corpusFingerprint: hash("corpus"), searchPage: async () => {
  calls++;
  return {rawResponseHash: hash(`response ${calls}`), page: {nextCursor: null, rawResponseHash: hash(`response ${calls}`)}, candidates: [candidate(`candidate-${calls}`)]};
}}};
const args = {root: fixture, runId, reuseIdentity: hash("reuse"), requirements, queries, providers, pagesPerQuery: 1};
try {
  const first = await runDiscoveryFrontier(args);
  assert.equal(first.status, "completed");
  assert.equal(first.counts.refused, 1);
  assert.equal(first.counts.completed, 5);
  assert.equal(calls, 5);
  assert.deepEqual(first.admissionRefusals.byRequirement, [{requirementId: "shared", count: 1, codes: {CAPABILITY_UNAVAILABLE: 1}}]);
  const refusal = first.queryLedger.find(row => row.errors.some(error => error.action === "QUARANTINE_UNIT"));
  assert.equal(refusal.status, "terminal");
  assert.equal(refusal.errors[0].code, "CAPABILITY_UNAVAILABLE");
  const ledgerSchema = JSON.parse(fs.readFileSync(path.join(root, "build/schemas/PipelineArtifactSetV1.schema.json"), "utf8"));
  assert.deepEqual(validateSchema({schemaVersion: "PipelineArtifactSetV1", episodeId: "fixture", runId, kind: "queryLedger", items: [refusal]}, ledgerSchema), [], "receipt-bound refusal view uses the existing ledger schema");
  const second = await runDiscoveryFrontier(args);
  assert.equal(second.counts.refused, 1);
  assert.equal(calls, 5, "restart reuses terminal admission and completed pages");
  const repaired = buildQueryVariant({contract: loadProviderContract(fixture, "fixture-local"), requirementId: "shared", query: "fixture search 0"});
  const changed = await runDiscoveryFrontier({...args, queries: [repaired, ...queries.slice(1)]});
  assert.equal(changed.counts.refused, 0);
  assert.equal(calls, 6, "a changed query reopens only its own admission and page");
  const malformed = {...queries[0], query: "fixture search changed without a matching canonical key"};
  const schemaRun = await runDiscoveryFrontier({...args, runId: `run-v1-${hash("schema refusal")}`, queries: [malformed, ...queries.slice(1)]});
  assert.equal(schemaRun.counts.refused, 1);
  assert.equal(schemaRun.admissionRefusals.byRequirement[0].codes.SCHEMA_MISMATCH, 1);
  await assert.rejects(runDiscoveryFrontier({...args, runId: `run-v1-${hash("all refused")}`, queries: [queries[0]]}), error => {
    assert.equal(error.code, "CAPABILITY_UNAVAILABLE");
    assert.equal(error.admissionRefusals.count, 1);
    assert.deepEqual(error.admissionRefusals.allRefusedRequirementIds, ["shared"]);
    return true;
  });
  assert.equal(calls, 11, "fully refused stage never calls a provider");
  console.log("test_w532_p04_admission: PASS");
} finally { fs.rmSync(fixture, {recursive: true, force: true}); }
