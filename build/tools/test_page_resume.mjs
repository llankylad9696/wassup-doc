import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildQueryVariant, loadProviderContract} from "./lib/provider_contracts.mjs";
import {openProviderFrontier, nextPageWork, recordPage, resumeFrontier} from "./lib/provider_frontier.mjs";
import {runDiscoveryFrontier} from "./p04_discovery.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const testRoot = fs.mkdtempSync(path.join(ROOT, "build", ".tmp-w289-resume-"));
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const runId = `run-v1-${"c".repeat(64)}`;
const reuseIdentity = hash("W255 S12 reuse identity fixture");
const adapterFingerprint = hash("fixture adapter v1");
const corpusFingerprint = hash("fixture corpus v1");
const contract = loadProviderContract(ROOT, "fixture-local");
const queryVariant = buildQueryVariant({contract, query: "fixture media", requirementId: "resume-requirement"});
const candidate = id => {
  const h = hash(id);
  return {candidateV2: {
    schemaVersion: "2.0.0", candidateId: id, providerId: "fixture-local", providerItemId: id,
    mediaType: "image", sourceUrl: `https://example.test/${id}`, directUrl: `https://example.test/${id}.jpg`, thumbnailUrl: null,
    rights: {status: "UNKNOWN", license: null, statement: null, evidenceUri: null},
    technical: {mimeType: "image/jpeg", codec: null, bytes: null, width: null, height: null, durationMs: null, frameRate: null, colorSpace: null, audioChannels: null},
    relevance: {queryTerms: ["fixture"], matchedTerms: [], coverage: 0, score: 0, warning: true},
    contentHash: null, requestHash: h,
    fieldStates: {mediaType: "VALUE", sourceUrl: "VALUE", directUrl: "VALUE", thumbnailUrl: "ABSENT", rights: "UNKNOWN", mimeType: "VALUE", codec: "NOT_APPLICABLE", bytes: "UNKNOWN", width: "UNKNOWN", height: "UNKNOWN", durationMs: "NOT_APPLICABLE", frameRate: "NOT_APPLICABLE", colorSpace: "NOT_APPLICABLE", audioChannels: "NOT_APPLICABLE", contentHash: "ABSENT"},
    provenance: {contractHash: hash(JSON.stringify(contract)), requestHash: h, rawRecordHash: h, queryVariantId: queryVariant.variantId, retrievedAt: "2026-10-03T00:00:00.000Z"},
    transferRecipe: {providerId:"fixture-local",providerItemId:id,recordUri:`https://example.test/${id}`,adapterHash:adapterFingerprint,contractHash:hash(JSON.stringify(contract)),sourceKind:"image",renditionPolicy:"selected",providerMetadata:{}},
  }};
};
const responseHash = hash("provider page raw response");
let providerCalls = [];
const provider = {
  adapterFingerprint,
  corpusFingerprint,
  searchPage: async (_providerId, _query, options) => {
    providerCalls.push(options.cursor);
    return {rawResponseHash: hash(`resumed-${options.cursor}`), page: {cursor: options.cursor, nextCursor: null, rawResponseHash: hash(`resumed-${options.cursor}`)}, candidates: [candidate("candidate-after-resume")]};
  },
};
const args = {
  root: testRoot, runId, reuseIdentity,
  requirements: [{requirementId: "resume-requirement"}],
  queries: [queryVariant],
  providers: {"fixture-local": provider},
};

try {
  const firstProcess = openProviderFrontier(args);
  const work = nextPageWork(firstProcess);
  assert.equal(work.status, "pending");
  const saved = recordPage(firstProcess, work, {
    rawResponseHash: responseHash,
    page: {cursor: null, nextCursor: "page-two", rawResponseHash: responseHash},
    candidates: [candidate("candidate-before-crash")],
  });
  assert.equal(saved.status, "running", "page response is durable before candidate checkpoints");

  // Simulate process loss after the page response, before candidate rows are recorded.
  const secondProcess = openProviderFrontier(args);
  const resumedWork = resumeFrontier(secondProcess);
  assert.equal(resumedWork.status, "resume-candidates");
  assert.equal(resumedWork.response.rawResponseHash, responseHash);
  assert.equal(resumedWork.response.nextCursor, "page-two");
  assert.equal(resumedWork.response.candidates[0].candidateId,"candidate-before-crash","full normalized CandidateV2 record survives the process restart");

  const result = await runDiscoveryFrontier(args);
  assert.deepEqual(providerCalls, ["page-two"], "resume completes the saved page and requests only its next cursor");
  assert.equal(result.status, "completed");
  assert.deepEqual(result.queryLedger.map(row => row.cursor), [null, "page-two"]);
  assert.deepEqual(result.queryLedger.map(row => row.candidateIds), [["candidate-before-crash"], ["candidate-after-resume"]]);
  assert.equal(result.candidateLedger.length, 2);
  assert.equal(result.candidateRecords.length,2,"the complete CandidateV2 set is returned from durable page checkpoints");
  console.log("PAGE RESUME PASS: raw page response and cursor survive interruption; recorded candidates resume before the next provider page");
} finally {
  fs.rmSync(testRoot, {recursive: true, force: true});
}
