import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildQueryVariant, loadProviderContract} from "./lib/provider_contracts.mjs";
import {runDiscoveryFrontier} from "./p04_discovery.mjs";

// 2026-10-13 EP001 P04 failed nonretryable after 1 h 34 min: one source seen again with different rights/content threw
// "duplicate provider source identity has conflicting rights or content". Only that candidate is quarantined now.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const contract = loadProviderContract(ROOT, "fixture-local"), contractHash = hash(JSON.stringify(contract));
const adapterFingerprint = hash("fixture adapter v1"), corpusFingerprint = hash("fixture corpus v1");
const candidate = (id, license = null) => ({candidateV2: {
  schemaVersion: "2.0.0", candidateId: id, providerId: "fixture-local", providerItemId: id, mediaType: "image",
  sourceUrl: `https://example.test/${id}`, directUrl: `https://example.test/${id}.jpg`, thumbnailUrl: null,
  rights: {status: license ? "KNOWN" : "UNKNOWN", license, statement: null, evidenceUri: null},
  technical: {mimeType: "image/jpeg", codec: null, bytes: null, width: null, height: null, durationMs: null, frameRate: null, colorSpace: null, audioChannels: null},
  relevance: {queryTerms: ["fixture"], matchedTerms: [], coverage: 0, score: 0, warning: true}, contentHash: null, requestHash: hash(id),
  fieldStates: {mediaType: "VALUE", sourceUrl: "VALUE", directUrl: "VALUE", thumbnailUrl: "ABSENT", rights: license ? "VALUE" : "UNKNOWN", mimeType: "VALUE", codec: "NOT_APPLICABLE", bytes: "UNKNOWN", width: "UNKNOWN", height: "UNKNOWN", durationMs: "NOT_APPLICABLE", frameRate: "NOT_APPLICABLE", colorSpace: "UNKNOWN", audioChannels: "NOT_APPLICABLE", contentHash: "UNKNOWN"},
  provenance: {contractHash, requestHash: hash(id), rawRecordHash: hash(id), queryVariantId: "fixture-query", retrievedAt: "2026-10-03T00:00:00.000Z"},
  transferRecipe: {providerId: "fixture-local", providerItemId: id, recordUri: `https://example.test/${id}`, adapterHash: adapterFingerprint, contractHash, sourceKind: "image", renditionPolicy: "selected", providerMetadata: {}},
}});
const provider = {adapterFingerprint, corpusFingerprint, searchPage: async (_providerId, _query, options) => options.cursor === null
  ? {rawResponseHash: hash("one"), page: {cursor: null, nextCursor: "two", rawResponseHash: hash("one")}, candidates: [candidate("candidate-a")]}
  : {rawResponseHash: hash("two"), page: {cursor: "two", nextCursor: null, rawResponseHash: hash("two")}, candidates: [candidate("candidate-a", "CC0"), candidate("candidate-b")]}};
const testRoot = fs.mkdtempSync(path.join(ROOT, "build", ".tmp-p04-conflict-"));
try {
  fs.mkdirSync(path.join(testRoot, "build/config"), {recursive: true});
  for (const name of ["maintenance_policy.json", "provider_registry.json"]) fs.copyFileSync(path.join(ROOT, "build/config", name), path.join(testRoot, "build/config", name));
  const result = await runDiscoveryFrontier({root: testRoot, runId: `run-v1-${hash("conflict")}`, reuseIdentity: hash("conflict"), requirements: [{requirementId: "requirement-0", purpose: "fixture"}],
    queries: [buildQueryVariant({contract, query: "fixture media", requirementId: "requirement-0"})], providers: {"fixture-local": provider}});
  assert.ok(["completed", "terminal"].includes(result.status), result.status);
  assert.equal(result.status, "completed");
  const ids = result.candidateRecords.map(row => row.candidateId || row.candidateV2?.candidateId);
  assert.ok(ids.includes("candidate-b"), "the page's other candidates are kept");
  assert.equal(ids.filter(id => id === "candidate-a").length, 1, "the first record of the conflicting source stands; the conflicting copy is quarantined");
  console.log("test_p04_candidate_conflict: PASS");
} finally { fs.rmSync(testRoot, {recursive: true, force: true}); }
