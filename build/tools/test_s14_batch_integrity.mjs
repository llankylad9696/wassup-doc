#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {computeBatchHash,immutableBatchPayload} from "./lib/batch_hash.mjs";
import {asEngineDefect,assertBatchHash,classifyMaterializationError,mergeS14Annotations,ProviderMaterializationError,restoreS14CandidateFieldsFromPreimage,restoreS14ProgressAnnotations,writeCandidateBatchAtomic} from "./lib/candidate_batch_integrity.mjs";
import {download} from "./lib/http.mjs";
import {stampPlanBinding} from "./lib/plan_binding.mjs";
import {repairCandidateBatch} from "./repair_candidate_batch_integrity.mjs";
import {candidateIdentitySha256} from "./lib/candidate_identity.mjs";
import {candidateReviewArtifactsValidator, resolveRecovery} from "./lib/recovery_resolver.mjs";
import {hashPath} from "./lib/stage_journal.mjs";
import {buildYoutubeReviewExcerptArgs,materializeYoutubeReviewExcerpt,materializeYoutubeSource,verifyMaterializedKind,youtubePresenterFaceRejection} from "./fetch_history_media.mjs";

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
  // Reproduce the live legacy batch: one ID occurs in two search passes, but S14's find()
  // annotates only the first. The merge must preserve that exact row and its terminal outcome.
  const duplicateRoot = path.join(temp, "duplicate-occurrences");
  const put = (relative, value) => {
    const file = path.join(duplicateRoot, relative);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value)}\n`);
    return file;
  };
  const duplicatePlan = put("build/media_plan.json", plan);
  const duplicateSheet = structuredClone(sheet);
  Object.assign(duplicateSheet, stampPlanBinding(duplicatePlan));
  const first = duplicateSheet.items.fixture_item.candidates[0];
  duplicateSheet.items.fixture_item.candidates.push({...first, queryPass: "two"});
  duplicateSheet.batchHash = computeBatchHash(duplicateSheet);
  put("assets/history/_review/shortlist.json", {episode: fixtureEpisode, producedBy: "author_media_shortlist.mjs", batchHash: duplicateSheet.batchHash, items: {fixture_item: [first.id]}});
  const preview = "assets/history/_review/previews/fixture.jpg";
  put(preview, "fixture pixels");
  const annotated = structuredClone(duplicateSheet);
  const firstAnnotated = annotated.items.fixture_item.candidates.find(candidate => candidate.id === first.id);
  firstAnnotated.localPreview = preview;
  firstAnnotated.reviewEvidence = {batchHash: duplicateSheet.batchHash, candidateId: first.id, artifactSha256: hashPath(path.join(duplicateRoot, preview))};
  const duplicateFile = path.join(duplicateRoot, "assets/history/_review/candidates.json");
  const publish = value => writeCandidateBatchAtomic(duplicateFile, value, {root: duplicateRoot, expectedBatchHash: duplicateSheet.batchHash});
  publish(duplicateSheet);
  assert.match(candidateReviewArtifactsValidator(duplicateRoot, fixtureEpisode).reason, /no terminal materialization outcome/,
    "the pre-fix Map merge lost the first occurrence's outcome exactly as in the live batch");
  const merged = mergeS14Annotations(duplicateSheet, annotated);
  publish(merged);
  assert.deepEqual(merged.items.fixture_item.candidates[0].reviewEvidence, firstAnnotated.reviewEvidence);
  assert.equal(merged.items.fixture_item.candidates[1].reviewEvidence, undefined, "evidence is not copied onto another search-pass occurrence");
  assert.equal(computeBatchHash(merged), duplicateSheet.batchHash, "duplicate count, order, and source fields stay sealed");
  assert.equal(candidateReviewArtifactsValidator(duplicateRoot, fixtureEpisode).ok, true);
  const evidence = [{path: preview, exists: true, sha256: hashPath(path.join(duplicateRoot, preview))}];
  const completion = resolveRecovery({root: duplicateRoot, episode: fixtureEpisode,
    map: {stages: [{id: "S14", name: "artifacts", evidence: [preview], recoveryValidator: "candidate-review-artifacts-current-v1"}]},
    journal: {active: {}, history: [{stage: "artifacts", episode: fixtureEpisode, event: "completed", updatedAt: "2026-09-29T00:00:00.000Z", evidence}]}});
  assert.equal(completion.stages[0].state, "COMPLETED_VALID", "a fresh S14 completion validates without reconciliation");
  const dropped = structuredClone(annotated);
  dropped.items.fixture_item.candidates.pop();
  assert.throws(() => mergeS14Annotations(duplicateSheet, dropped), /changed candidate identities/, "duplicate multiplicity cannot silently change");
  firstAnnotated.reviewEvidence = null;
  firstAnnotated.reviewSkipped = "provider returned no usable media";
  publish(mergeS14Annotations(duplicateSheet, annotated));
  assert.equal(candidateReviewArtifactsValidator(duplicateRoot, fixtureEpisode).ok, true, "duplicate provider skips are also retained");
  publish(merged);
  put(preview, "tampered pixels");
  assert.equal(candidateReviewArtifactsValidator(duplicateRoot, fixtureEpisode).ok, false, "artifact integrity stays fail closed");
  put(preview, "fixture pixels");
  for (const [mediaType, field] of [["video", "localStrip"], ["audio", "localWaveform"], ["model3d", "localTurntableContactSheet"]]) {
    const typed = structuredClone(merged);
    typed.items.fixture_item.mediaType = mediaType;
    for (const candidate of typed.items.fixture_item.candidates) candidate.mediaType = mediaType;
    typed.batchHash = computeBatchHash(typed);
    const candidate = typed.items.fixture_item.candidates[0];
    delete candidate.localPreview;
    candidate[field] = preview;
    candidate.reviewEvidence.batchHash = typed.batchHash;
    writeCandidateBatchAtomic(duplicateFile, typed, {root: duplicateRoot, expectedBatchHash: typed.batchHash});
    put("assets/history/_review/shortlist.json", {episode: fixtureEpisode, producedBy: "author_media_shortlist.mjs", batchHash: typed.batchHash, items: {fixture_item: [candidate.id]}});
    assert.equal(candidateReviewArtifactsValidator(duplicateRoot, fixtureEpisode).ok, true, `${mediaType} producer and recovery agree on the artifact field`);
  }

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

  let rateLimitCalls = 0;
  let rateLimitFailure;
  const retryDelays = [];
  const timeoutMs = 60_000;
  const nativeSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (callback, milliseconds, ...args) => {
    const delay = Number(milliseconds);
    if (delay >= 1_000 && delay !== timeoutMs) {
      retryDelays.push(delay);
      return nativeSetTimeout(callback, 0, ...args);
    }
    return nativeSetTimeout(callback, milliseconds, ...args);
  };
  try {
    await assert.rejects(download("https://provider.invalid/rate-limited.jpg", path.join(temp, "rate-limited.jpg"), {
      expectedKind: "image",
      timeoutMs,
      fetchImpl: async () => {
        rateLimitCalls += 1;
        return new Response("rate limited", {status: 429, headers: {"retry-after": "2"}});
      },
    }), error => {
      rateLimitFailure = error;
      return error.status === 429 && error.retryAfterMs === 2_000 && classifyMaterializationError(error) === "provider-materialization-error";
    });
  } finally {
    globalThis.setTimeout = nativeSetTimeout;
  }
  assert.equal(rateLimitCalls, 3, "429 download retries retain the parent's three-attempt budget");
  assert.deepEqual(retryDelays, [2_000, 3_000], "download retry delays honor Retry-After and the increasing parent backoff");
  assert.equal(rateLimitFailure.status, 429, "wrapped download failures retain the HTTP status");
  assert.equal(rateLimitFailure.retryAfterMs, 2_000, "wrapped download failures retain Retry-After");

  let ytDlpCalls = 0;
  let ytDlpFailure;
  await assert.rejects(materializeYoutubeSource("https://youtube.invalid/watch?v=fixture&access_token=secret-value", path.join(temp, "yt-dlp", "clip.mp4"), {
    attempts: 2,
    resolveBin: () => ({cmd: "yt-dlp", pre: []}),
    spawn: () => { ytDlpCalls += 1; return {status: 1, stderr: "ERROR: HTTP Error 403 for https://youtube.invalid/watch?v=fixture&access_token=secret-value"}; },
    sleep: async () => {},
  }), error => {
    ytDlpFailure = error;
    return error instanceof ProviderMaterializationError && classifyMaterializationError(error) === "provider-materialization-error";
  });
  assert.equal(ytDlpCalls, 2, "yt-dlp HTTP failures exhaust only their bounded provider retry");
  assert.equal(ytDlpFailure.code, "PROVIDER_REQUEST_FAILED");
  assert(!ytDlpFailure.message.includes("secret-value"), "yt-dlp provider diagnostics redact signed URL secrets");

  const excerptArgs=buildYoutubeReviewExcerptArgs({url:"https://www.youtube.com/watch?v=fixture",outputTemplate:"review.%(ext)s",maxSeconds:9});
  assert.ok(excerptArgs.includes("--download-sections"));
  assert.ok(excerptArgs.includes("*0.000-9.000"));
  assert.ok(!excerptArgs.includes("--extract-audio"));
  assert.throws(()=>buildYoutubeReviewExcerptArgs({url:"https://www.youtube.com/watch?v=fixture",outputTemplate:"review.%(ext)s",maxSeconds:9.1}),/nine-second/);
  const reviewExcerptFile=path.join(temp,"youtube-review","excerpt.mp4");let excerptCallArgs=null,excerptMuteArgs=null;
  const reviewExcerpt=await materializeYoutubeReviewExcerpt("https://www.youtube.com/watch?v=fixture",reviewExcerptFile,{
    resolveBin:()=>({cmd:"yt-dlp",pre:[]}),
    spawn:(_cmd,args)=>{
      if(args.includes("stream=codec_type"))return {status:0,stdout:JSON.stringify({streams:[{codec_type:"video"}]})};
      if(args.includes("-an")){excerptMuteArgs=args;fs.writeFileSync(args.at(-1),"fixture video-only bytes");return {status:0,stdout:"audio stripped"};}
      excerptCallArgs=args;const template=args[args.indexOf("--output")+1];fs.writeFileSync(template.replace("%(ext)s","mp4"),"fixture excerpt bytes");return {status:0,stdout:"downloaded"};
    },
  });
  assert.ok(excerptCallArgs.includes("--download-sections"),"review excerpt download uses yt-dlp's bounded section path");
  assert.ok(excerptMuteArgs.includes("-map")&&excerptMuteArgs.includes("0:v:0")&&excerptMuteArgs.includes("-an"),"review excerpt maps video only and strips source audio");
  assert.equal(fs.readFileSync(reviewExcerptFile,"utf8"),"fixture video-only bytes");
  assert.equal(reviewExcerpt.bytes,Buffer.byteLength("fixture video-only bytes"));

  const faceRejection = youtubePresenterFaceRejection({hasFace: true, checked: 6, maxFaceAreaFraction: 0.45, threshold: 0.2}, false);
  assert(faceRejection instanceof ProviderMaterializationError, "presenter-face rejection is a typed provider-content error");
  assert.equal(faceRejection.code, "PROVIDER_CONTENT_PRESENTER_FACE");
  assert.equal(classifyMaterializationError(faceRejection), "provider-materialization-error", "presenter-face rejection stays a candidate-local content skip");
  assert.equal(youtubePresenterFaceRejection({hasFace: true}, true), null, "allowed presenter faces are not rejected");

  const unreadableMedia = path.join(temp, "ffprobe", "candidate.mp4");
  fs.mkdirSync(path.dirname(unreadableMedia), {recursive: true});
  fs.writeFileSync(unreadableMedia, "not a video");
  const missingFfprobe = Object.assign(new Error("spawn ffprobe ENOENT"), {code: "ENOENT"});
  await assert.rejects(verifyMaterializedKind(unreadableMedia, "video", {probe: () => ({status: null, error: missingFfprobe})}),
    error => asEngineDefect(error).failureClassification === "tool-crash");
  await assert.rejects(verifyMaterializedKind(unreadableMedia, "video", {probe: () => ({status: null, signal: "SIGSEGV"})}),
    error => asEngineDefect(error).failureClassification === "tool-crash");
  assert.equal(await verifyMaterializedKind(unreadableMedia, "video", {probe: () => ({status: 1, stdout: ""})}), false,
    "ffprobe's ordinary invalid-media exit remains a candidate-content rejection");

  const restorePreimage = {
    items: {fixture_item: {candidates: [
      {id: "candidate-a", mediaType: "video", provider: "archive", providerId: "asset-a", sourceUrl: "https://archive.invalid/a"},
      {id: "candidate-b", mediaType: "video", provider: "archive", providerId: "asset-b", sourceUrl: "https://archive.invalid/b"},
    ]}},
  };
  const restoreWorking = structuredClone(restorePreimage);
  restoreWorking.items.fixture_item.candidates.reverse();
  const workingA = restoreWorking.items.fixture_item.candidates.find(candidate => candidate.id === "candidate-a");
  const workingB = restoreWorking.items.fixture_item.candidates.find(candidate => candidate.id === "candidate-b");
  workingA.reviewEvidence = {candidateId: "candidate-a", artifactSha256: "a".repeat(64)};
  workingB.reviewEvidence = {candidateId: "candidate-b", artifactSha256: "b".repeat(64)};
  const restoredByIdentity = restoreS14CandidateFieldsFromPreimage(restorePreimage, restoreWorking);
  const restoredA = restoredByIdentity.items.fixture_item.candidates.find(candidate => candidate.id === "candidate-a");
  const restoredB = restoredByIdentity.items.fixture_item.candidates.find(candidate => candidate.id === "candidate-b");
  assert.equal(restoredA.reviewEvidence.candidateId, "candidate-a", "reordered S14 review annotations follow verified candidate identity");
  assert.equal(restoredB.reviewEvidence.candidateId, "candidate-b", "reordered S14 review annotations never follow array position");
  assert.equal(candidateIdentitySha256(restoredA), candidateIdentitySha256(workingA), "legacy candidate identity is unchanged by annotation recovery");
  assert.equal(computeBatchHash(restoredByIdentity), computeBatchHash(restorePreimage), "identity-based annotation recovery preserves the sealed S12 batch hash");

  const ambiguousPreimage = {items: {fixture_item: {candidates: [
    {id: "duplicate-a", mediaType: "video", provider: "archive", providerId: "same-asset", sourceUrl: "https://archive.invalid/same"},
    {id: "duplicate-b", mediaType: "video", provider: "archive", providerId: "same-asset", sourceUrl: "https://archive.invalid/same"},
  ]}}};
  const ambiguousWorking = structuredClone(ambiguousPreimage);
  ambiguousWorking.items.fixture_item.candidates[0].reviewEvidence = {candidateId: "duplicate-a"};
  ambiguousWorking.items.fixture_item.candidates[1].reviewEvidence = {candidateId: "duplicate-b"};
  const ambiguousRestored = restoreS14CandidateFieldsFromPreimage(ambiguousPreimage, ambiguousWorking);
  assert(ambiguousRestored.items.fixture_item.candidates.every(candidate => !Object.hasOwn(candidate, "reviewEvidence")),
    "ambiguous verified identities discard annotations instead of guessing by index");
  assert.equal(computeBatchHash(ambiguousRestored), computeBatchHash(ambiguousPreimage), "discarding ambiguous annotations preserves the S12 hash");

  const identityRepairRoot = path.join(temp, "identity-repair");
  const identityPlanFile = path.join(identityRepairRoot, "build", "media_plan.json");
  const identityCandidateFile = path.join(identityRepairRoot, "assets", "history", "_review", "candidates.json");
  const identityPreimageFile = path.join(identityRepairRoot, "build", "runtime", "s12-preimage.json");
  fs.mkdirSync(path.dirname(identityPlanFile), {recursive: true});
  fs.mkdirSync(path.dirname(identityCandidateFile), {recursive: true});
  fs.mkdirSync(path.dirname(identityPreimageFile), {recursive: true});
  fs.writeFileSync(identityPlanFile, `${JSON.stringify(plan)}\n`);
  const identityCandidate = (id, sourceId) => ({
    id, provider: "archive", providerId: sourceId, mediaType: "image",
    sourceUrl: `https://archive.invalid/${sourceId}`, recordUrl: `https://archive.invalid/record/${sourceId}`,
    title: `Fixture ${id}`, rightsStatus: "machine-recognized",
  });
  const identityPreimage = {
    schemaVersion: 2, episode: fixtureEpisode, producerAgent: "fixture-producer", producerRunId: "fixture-s12-run",
    plan: "build/media_plan.json", ...stampPlanBinding(identityPlanFile),
    items: {fixture_item: {
      beatId: "beat-fixture", allocationId: "allocation-fixture", rung: "historical-media", tier: "historical-media",
      lane: "archive", productionClass: "documentary", mediaType: "image", queries: ["fixture query"],
      expectedProviders: ["archive"], providersAttempted: [], candidates: [identityCandidate("candidate-a", "asset-a"), identityCandidate("candidate-b", "asset-b")],
    }},
  };
  identityPreimage.batchHash = computeBatchHash(identityPreimage);
  const identityWorking = structuredClone(identityPreimage);
  identityWorking.items.fixture_item.candidates.reverse();
  for (const candidate of identityWorking.items.fixture_item.candidates) {
    candidate.reviewEvidence = {candidateId: candidate.id, artifactSha256: candidate.id === "candidate-a" ? "a".repeat(64) : "b".repeat(64)};
    candidate.reviewSkipped = "item is not defined";
  }
  fs.writeFileSync(identityCandidateFile, `${JSON.stringify(identityWorking, null, 2)}\n`);
  fs.writeFileSync(path.join(identityRepairRoot, "assets", "history", "_review", "shortlist.json"), `${JSON.stringify({batchHash: identityPreimage.batchHash, items: {fixture_item: ["candidate-a", "candidate-b"]}})}\n`);
  fs.writeFileSync(identityPreimageFile, `${JSON.stringify(identityPreimage)}\n`);
  const identityRepair = repairCandidateBatch({root: identityRepairRoot, expectedBatchHash: identityPreimage.batchHash, s12PreimageFile: "build/runtime/s12-preimage.json"});
  assert.equal(identityRepair.ok, true, "the canonical S14 recovery writes a valid reordered candidate batch from its S12 preimage");
  const identityRepairedSheet = JSON.parse(fs.readFileSync(identityCandidateFile, "utf8"));
  const repairedCandidateA = identityRepairedSheet.items.fixture_item.candidates.find(candidate => candidate.id === "candidate-a");
  const repairedCandidateB = identityRepairedSheet.items.fixture_item.candidates.find(candidate => candidate.id === "candidate-b");
  assert.equal(repairedCandidateA.reviewEvidence.candidateId, "candidate-a", "canonical recovery keeps A's review evidence on A after array reorder");
  assert.equal(repairedCandidateB.reviewEvidence.candidateId, "candidate-b", "canonical recovery keeps B's review evidence on B after array reorder");
  assert.equal(repairedCandidateA.reviewSkipped, undefined, "canonical recovery still clears the known invalid S14 skip");
  assert.equal(computeBatchHash(identityRepairedSheet), identityPreimage.batchHash, "canonical identity recovery preserves the legacy sealed batch hash");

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
  assert(shortlistSource.includes("const candidateSource = readSharedJson(CANDIDATES)") && shortlistSource.includes("structuredClone(candidateSource)") && shortlistSource.includes("S13 changed an immutable S12 candidate field"), "S13 ranks on a disposable copy, preserves the raw source rows for hashing, and checks the sealed hash");
  assert(reviewSource.includes("structuredClone(read(CANDIDATES))"), "S15 annotates only a disposable candidate copy");
  assert(packageJson.scripts["history:repair-batch-integrity"].includes("build/tools/stage_runner.mjs") && packageJson.scripts["history:repair-batch-integrity"].includes("--repair-batch-integrity"), "the recovery tool is available only through its npm stage-runner route");
  console.log("test_s14_batch_integrity: PASS (sealed hash, typed failures, and versioned recovery)");
} finally {
  const resolved = path.resolve(temp), base = path.resolve(os.tmpdir()) + path.sep;
  if (!resolved.startsWith(base)) throw new Error(`refusing to remove test directory outside temp root: ${resolved}`);
  fs.rmSync(resolved, {recursive: true, force: true});
}
