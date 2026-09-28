#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {computeBatchHash,immutableBatchPayload} from "./lib/batch_hash.mjs";
import {asEngineDefect,assertBatchHash,classifyMaterializationError,mergeS14Annotations,ProviderMaterializationError,restoreS14ProgressAnnotations,writeCandidateBatchAtomic} from "./lib/candidate_batch_integrity.mjs";
import {download} from "./lib/http.mjs";
import {stampPlanBinding} from "./lib/plan_binding.mjs";
import {repairCandidateBatch} from "./repair_candidate_batch_integrity.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "s14-batch-integrity-"));
const fixtureEpisode = ["EP", "900"].join("");
const plan = {schemaVersion: 3, episode: fixtureEpisode, items: [{name: "fixture_item", tier: "historical-media", mediaType: "image"}]};
const planFile = path.join(temp, "build", "media_plan.json");
fs.mkdirSync(path.dirname(planFile), {recursive: true});
fs.writeFileSync(planFile, `${JSON.stringify(plan)}\n`);
const sheet = {
  schemaVersion: 2,
  episode: fixtureEpisode,
  producerAgent: "fixture-producer",
  producerRunId: "fixture-s12-run",
  plan: "build/media_plan.json",
  ...stampPlanBinding(planFile),
  items: {
    fixture_item: {
      beatId: "beat-fixture",
      allocationId: "allocation-fixture",
      rung: "historical-media",
      tier: "historical-media",
      lane: "archive",
      productionClass: "documentary",
      mediaType: "image",
      queries: ["fixture query"],
      expectedProviders: ["archive"],
      providersAttempted: [],
      candidates: [{
        id: "fixture:image-1", provider: "archive", providerId: "image-1", query: "fixture query",
        queryPass: "one", queryRole: "primary", title: "Fixture image", mediaType: "image",
        previewUrl: "https://example.invalid/preview.jpg", downloadUrl: "https://example.invalid/image.jpg",
        recordUrl: "https://example.invalid/record/1", creator: "Fixture creator", date: "1900",
        width: 640, height: 480, duration: null, rawRights: "public domain", license: "Public Domain",
        rightsStatus: "machine-recognized", downloadLocation: "https://example.invalid/download.jpg",
      }],
    },
  },
};
sheet.batchHash = computeBatchHash(sheet);

try {
  const expectedHash = sheet.batchHash;
  const sealedSheet = structuredClone(sheet);
  const legacyWorking = structuredClone(sheet);
  const legacyCandidate = legacyWorking.items.fixture_item.candidates[0];
  const hashedCandidateFields = new Set(Object.keys(immutableBatchPayload(sealedSheet).items.fixture_item.candidates[0]));
  const legacyHashedWrites = [];
  const legacyCandidateProxy = new Proxy(legacyCandidate, {
    set(target, field, value) {
      if (hashedCandidateFields.has(field)) legacyHashedWrites.push(field);
      return Reflect.set(target, field, value);
    },
  });
  // Replay the old `Object.assign(candidate, saved)` strip_progress restoration with an
  // adversarial checkpoint that contains S12 source fields as well as S14 annotations.
  Object.assign(legacyCandidateProxy, {query: "progress-corrupted query", downloadUrl: "https://bad.invalid/image.jpg", reviewSkipped: "prior S14 annotation"});
  assert.deepEqual(legacyHashedWrites, ["query", "downloadUrl"], "the old progress restore wrote every fixture field included in the immutable hash");
  assert.notEqual(computeBatchHash(legacyWorking), expectedHash, "the old Object.assign replay changes the sealed batch hash");

  const working = structuredClone(sheet);
  const candidate = working.items.fixture_item.candidates[0];
  restoreS14ProgressAnnotations(candidate, {
    query: "corrupt progress must not overwrite S12",
    downloadUrl: "https://bad.invalid/overwrite.jpg",
    reviewSkipped: "prior provider content failure",
    localStrip: "assets/history/_review/strips/fixture.jpg",
  });
  assert.equal(candidate.query, "fixture query", "resumed S14 progress cannot overwrite a hash-bound query");
  assert.equal(candidate.downloadUrl, "https://example.invalid/image.jpg", "resumed S14 progress cannot overwrite a hash-bound URL");
  candidate.localStrip = "assets/history/_review/strips/fixture.jpg";
  candidate.reviewEvidence = {batchHash: expectedHash, candidateId: candidate.id, artifactSha256: "a".repeat(64)};
  candidate.reviewSkipped = null;
  candidate.youtubePurpose = "transformative-broll";
  candidate.relevanceScore = 0.9;
  const output = mergeS14Annotations(sealedSheet, working);
  assertBatchHash(working, expectedHash, "fixture full materialization");
  assertBatchHash(output, expectedHash, "fixture materialization annotation overlay");
  const candidateFile = path.join(temp, "assets", "history", "_review", "candidates.json");
  writeCandidateBatchAtomic(candidateFile, output, {root: temp, expectedBatchHash: expectedHash});
  assert.equal(computeBatchHash(JSON.parse(fs.readFileSync(candidateFile, "utf8"))), expectedHash,
    "full S14 annotation and atomic persistence pass leave the S12 batch hash unchanged");
  assert.equal(computeBatchHash(sealedSheet), expectedHash, "the sealed S12 source object is not mutated");

  assert.equal(classifyMaterializationError(new ProviderMaterializationError("Download exceeds cap", "PROVIDER_CONTENT_TOO_LARGE")), "provider-materialization-error");
  assert.equal(classifyMaterializationError(new ProviderMaterializationError("wrong content type", "PROVIDER_CONTENT_TYPE_MISMATCH")), "provider-materialization-error");
  await assert.rejects(download("https://provider.invalid/large.jpg", path.join(temp, "large.jpg"), {
    maxBytes: 2,
    expectedKind: "image",
    fetchImpl: async () => new Response(Buffer.from([0, 1, 2]), {headers: {"content-length": "3", "content-type": "image/jpeg"}}),
  }), error => error.code === "PROVIDER_CONTENT_TOO_LARGE" && classifyMaterializationError(error) === "provider-materialization-error");
  await assert.rejects(download("https://provider.invalid/wrong-type.jpg", path.join(temp, "wrong-type.jpg"), {
    expectedKind: "image",
    fetchImpl: async () => new Response(Buffer.from("not an image"), {headers: {"content-type": "text/html"}}),
  }), error => error.code === "PROVIDER_CONTENT_TYPE_MISMATCH" && classifyMaterializationError(error) === "provider-materialization-error");
  await assert.rejects(download("https://provider.invalid/internal-typeerror.jpg", path.join(temp, "internal-typeerror.jpg"), {
    expectedKind: "image",
    fetchImpl: async () => { throw new TypeError("internal programming error"); },
  }), error => error instanceof TypeError && classifyMaterializationError(error) === "engine-defect");
  for (const error of [new ReferenceError("item is not defined"), new TypeError("bad internal call"), new SyntaxError("bad engine syntax"), new Error("unexpected internal failure")]) {
    assert.equal(classifyMaterializationError(error), "engine-defect");
    assert.equal(asEngineDefect(error).failureClassification, "tool-crash");
  }

  const reviewDir = path.dirname(candidateFile);
  fs.mkdirSync(reviewDir, {recursive: true});
  const repairInput = structuredClone(sheet);
  repairInput.items.fixture_item.candidates[0].reviewSkipped = "item is not defined";
  fs.writeFileSync(candidateFile, `${JSON.stringify(repairInput, null, 2)}\n`);
  fs.writeFileSync(path.join(reviewDir, "shortlist.json"), `${JSON.stringify({batchHash: expectedHash, items: {fixture_item: ["fixture:image-1"]}})}\n`);
  const repaired = repairCandidateBatch({root: temp, expectedBatchHash: expectedHash});
  assert.equal(repaired.ok, true, "the versioned recovery writes only after the reversed hash matches S12");
  assert.equal(repaired.report.clearedInvalidSkipCount, 1);
  assert(fs.existsSync(repaired.receiptFile), "recovery writes a durable atomic receipt");
  assert.equal(computeBatchHash(JSON.parse(fs.readFileSync(candidateFile, "utf8"))), expectedHash);

  const preimageFile = path.join(temp, "build", "runtime", "s12-preimage.json");
  fs.mkdirSync(path.dirname(preimageFile), {recursive: true});
  fs.writeFileSync(preimageFile, `${JSON.stringify(sealedSheet)}\n`);
  const tampered = JSON.parse(fs.readFileSync(candidateFile, "utf8"));
  tampered.items.fixture_item.candidates[0].downloadUrl = "https://changed.invalid/image.jpg";
  tampered.items.fixture_item.candidates[0].reviewSkipped = "item is not defined";
  fs.writeFileSync(candidateFile, `${JSON.stringify(tampered)}\n`);
  const reversedS14Mutation = repairCandidateBatch({root: temp, expectedBatchHash: expectedHash, s12PreimageFile: "build/runtime/s12-preimage.json"});
  assert.equal(reversedS14Mutation.ok, true, "a valid S12 preimage reverses candidate-field changes made through S14 progress restore");
  assert(reversedS14Mutation.report.fieldLevelHashDifferences.includes("$.items.fixture_item.candidates[0].downloadUrl"), "the receipt identifies the exact reversed hash-bound field");
  const restoredCandidate = JSON.parse(fs.readFileSync(candidateFile, "utf8")).items.fixture_item.candidates[0];
  assert.equal(restoredCandidate.downloadUrl, "https://example.invalid/image.jpg");
  assert.equal(restoredCandidate.reviewSkipped, undefined, "recovery clears the known S14 item-not-defined skip");

  const invalid = JSON.parse(fs.readFileSync(candidateFile, "utf8"));
  invalid.items.fixture_item.queries[0] = "changed outside S14 candidate progress restore";
  fs.writeFileSync(candidateFile, `${JSON.stringify(invalid)}\n`);
  const beforeRefusal = fs.readFileSync(candidateFile);
  const refused = repairCandidateBatch({root: temp, expectedBatchHash: expectedHash, s12PreimageFile: "build/runtime/s12-preimage.json"});
  assert.equal(refused.ok, false, "a hash-bound item-level change outside S14 candidate restoration is refused");
  assert(refused.report.fieldLevelHashDifferences.includes("$.items.fixture_item.queries[0]"), "the refused receipt data reports the exact changed item field");
  assert.deepEqual(fs.readFileSync(candidateFile), beforeRefusal, "a mismatch never writes or re-stamps the candidate batch");

  const fetchSource = fs.readFileSync(path.join(root, "build/tools/fetch_history_media.mjs"), "utf8");
  const shortlistSource = fs.readFileSync(path.join(root, "build/tools/author_media_shortlist.mjs"), "utf8");
  const reviewSource = fs.readFileSync(path.join(root, "build/tools/llm_review_media.mjs"), "utf8");
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert(fetchSource.includes("structuredClone(sealedSheet)") && fetchSource.includes("writeCandidateBatchAtomic") && fetchSource.includes("FAILURE_CLASSIFICATION=tool-crash"), "S14 works on a clone, validates the atomic write, and reports typed engine defects");
  assert(shortlistSource.includes("structuredClone(readSharedJson(CANDIDATES))") && shortlistSource.includes("S13 changed an immutable S12 candidate field"), "S13 ranks on a disposable copy and checks the sealed hash");
  assert(reviewSource.includes("structuredClone(read(CANDIDATES))"), "S15 annotates only a disposable candidate copy");
  assert(packageJson.scripts["history:repair-batch-integrity"].includes("build/tools/stage_runner.mjs") && packageJson.scripts["history:repair-batch-integrity"].includes("--repair-batch-integrity"), "the recovery tool is available only through its npm stage-runner route");
  console.log("test_s14_batch_integrity: PASS (sealed hash, typed failures, and versioned recovery)");
} finally {
  const resolved = path.resolve(temp), base = path.resolve(os.tmpdir()) + path.sep;
  if (!resolved.startsWith(base)) throw new Error(`refusing to remove test directory outside temp root: ${resolved}`);
  fs.rmSync(resolved, {recursive: true, force: true});
}
