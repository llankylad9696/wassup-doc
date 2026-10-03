import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createEvidenceContext, EvidenceError } from "../adapters/evidence_context.mjs";
import { mapInput as mapS23 } from "../adapters/mappers/S23.mjs";
import { mapInput as mapS24 } from "../adapters/mappers/S24.mjs";
import { mapInput as mapS25 } from "../adapters/mappers/S25.mjs";
import { mapInput as mapS26 } from "../adapters/mappers/S26.mjs";
import { mapInput as mapS27 } from "../adapters/mappers/S27.mjs";
import { mapInput as mapS28 } from "../adapters/mappers/S28.mjs";
import { mapInput as mapS29 } from "../adapters/mappers/S29.mjs";
import { mapInput as mapS30 } from "../adapters/mappers/S30.mjs";
import { runCompositionGeneration } from "../stages/S23/composition-generation/index.mjs";
import { runSliceAndAudit } from "../stages/S24/slice-and-audit/index.mjs";
import { runGuardedAssembly } from "../stages/S25/autonomous-guarded-assembly/index.mjs";
import { runSummaryRouting } from "../stages/S26/run-summary-routing/index.mjs";
import { runSemanticQa } from "../stages/S27/semantic-and-visual-qa/index.mjs";
import { runDeliveryVerification } from "../stages/S28/delivery-verification/index.mjs";
import { runDeliveryFinalization } from "../stages/S29/delivery-finalization/index.mjs";
import { runProjectClose } from "../stages/S30/project-close/index.mjs";
import {makeTestTempDir, removeTempDirSafe} from "../../build/tools/lib/test_temp.mjs";

const EPISODE = "EP900";
const HEAD = "a".repeat(40);
const RUN = "mapper-fixture-run";
const PROJECT = "mapper-fixture-project";
const sha = (char) => char.repeat(64);
const TREATMENT = { allocationId: "allocation-1", treatmentId: "chart", treatmentParams: { variant: "bar" }, treatmentLadder: [{ treatmentId: "chart", status: "selected", reason: "locked chart outcome" }], assetClass: "designed-html", rightsPolicyId: "project-designed", qaProfileId: "chart-v1", treatmentRationale: "reviewed chart", catalogItem: { id: "chart", version: "fixture-v1" } };
const QA_LINEAGE = { allocationId: "allocation-1", treatmentId: "chart", treatmentLadder: [{ treatmentId: "chart", status: "selected", reason: "locked chart outcome" }], catalogItem: { id: "chart", version: "fixture-v1" } };

function write(root, relative, value) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
}

function fileHash(root, relative) {
  return crypto.createHash("sha256").update(fs.readFileSync(path.join(root, relative))).digest("hex");
}

function binding(root, relative) {
  return { path: relative, sha256: fileHash(root, relative) };
}

function base(stageId) {
  return { stageId, runIdentity: RUN, projectIdentity: PROJECT, episodeIdentity: EPISODE, expectedHead: HEAD, actualHead: HEAD };
}

function context(root, prior = {}) {
  return createEvidenceContext({ root, episode: EPISODE, head: HEAD, identity: { runIdentity: RUN, projectIdentity: PROJECT, episodeIdentity: EPISODE }, prior });
}

function makeS22() {
  return {
    stageId: "S22",
    status: "succeeded",
    renderInputHash: sha("1"),
    geometryHash: sha("2"),
    renderInput: { scenes: [{ sceneId: "scene-1", startFrame: 0, endFrame: 30, allocationIds: ["allocation-1"], treatments: [TREATMENT] }] }
  };
}

function writeRenderPlan(root) {
  write(root, "build/render_plan.json", { episode: EPISODE, generatedAt: "fixture", elements: [{ id: "scene-1", beat_id: "scene-1", treatmentId: TREATMENT.treatmentId, treatmentParams: TREATMENT.treatmentParams, treatmentLineage: TREATMENT }] });
  write(root, "build/production_mode.json", { episode: EPISODE, mode: "codex-only" });
  fs.mkdirSync(path.join(root, "videos", EPISODE, "chapters"), { recursive: true });
}

function makeS23(root) {
  writeRenderPlan(root);
  const mapped = mapS23(context(root, { S22: makeS22() }));
  assert.deepEqual(mapped.renderPlan.elements[0].treatmentLineage, TREATMENT);
  const result = runCompositionGeneration({ ...base("S23"), ...mapped });
  assert.equal(result.status, "succeeded");
  assert.deepEqual(result.renderPlan.chapters[0].treatments, [TREATMENT]);
  return result;
}

function makeS24(root) {
  const composition = makeS23(root);
  write(root, "build/audit_pass.json", { episode: EPISODE, status: "PASS", at: "fixture", chaptersDir: `videos/${EPISODE}/chapters` });
  const mapped = mapS24(context(root, { S23: composition }));
  const result = runSliceAndAudit({ ...base("S24"), ...mapped });
  assert.equal(result.status, "succeeded");
  return { composition, result };
}

function summaryText(kind) {
  if (kind === "semantic") {
    return `# Run Summary — ${EPISODE}\n\n## Semantic review required\nFrames are ready for independent review.\n\n## Failure classification\nproducer=SEMANTIC_REVIEW\nnext=agent-review-current-semantic-sheet-then-rerun-wrapper\n`;
  }
  return `# Run Summary — ${EPISODE}\n\n## SLICE — PASS (0.1s)\n## AUDIT — PASS (0.1s)\n## RENDER — PASS (0.1s)\n## VISUALQA — PASS (0.1s)\n## CONCAT — PASS (0.1s)\n## YTMETA — PASS (0.1s)\n\n## Output\nfinal\n`;
}

function makeS25(root, kind = "semantic") {
  const { result: audit } = makeS24(root);
  const summary = summaryText(kind);
  write(root, "build/RUN_SUMMARY.md", summary);
  write(root, "build/run_summary_identity.json", {
    schemaVersion: 2,
    episode: EPISODE,
    stage: "S25",
    stageRunnerName: "outer-supervisor-guarded-assembly",
    assemblyRunId: "assembly-run-1",
    classification: kind === "semantic" ? "semantic-review-required" : "fresh-final-pass",
    runSummary: { path: "build/RUN_SUMMARY.md", sha256: fileHash(root, "build/RUN_SUMMARY.md") }
  });
  const mapped = mapS25(context(root, { S24: audit }));
  const result = runGuardedAssembly({ ...base("S25"), ...mapped });
  assert.equal(result.status, "succeeded");
  return result;
}

function writeRoute(root, classification, next, repair = null, assemblyRunId = "assembly-run-1") {
  write(root, "build/run_summary_route.json", {
    schemaVersion: 2,
    episode: EPISODE,
    assemblyRunId,
    runSummary: binding(root, "build/RUN_SUMMARY.md"),
    runSummaryIdentity: binding(root, "build/run_summary_identity.json"),
    classification,
    next,
    repair
  });
}

function makeS26(root, kind = "semantic") {
  const assembly = makeS25(root, kind);
  const classification = kind === "semantic" ? "semantic-review-required" : "fresh-final-pass";
  writeRoute(root, classification, kind === "semantic" ? "S27" : "S28");
  const mapped = mapS26(context(root, { S25: assembly }));
  const result = runSummaryRouting({ ...base("S26"), ...mapped });
  assert.equal(result.status, "succeeded");
  return { assembly, result };
}

function writeStoryboardEvidence(root) {
  const final = { schemaVersion: 2, episode: EPISODE, styleProfile: "fixture", beats: [{ id: "beat-1" }, { id: "beat-2" }] };
  write(root, "build/storyboard/final.json", final);
  write(root, "build/storyboard_lock.json", { schemaVersion: 2, episode: EPISODE, finalFile: "build/storyboard/final.json", finalSha256: fileHash(root, "build/storyboard/final.json") });
  write(root, "build/semantic_qa/EP900/review_sheet.json", {
    schemaVersion: 3,
    episode: EPISODE,
    producerRunId: "semantic-extract-run",
    sourceHashes: {},
    frames: [
      { beat: "beat-1", frame: "build/semantic_qa/EP900/beat-1.png", frameSha256: sha("3"), frameIndex: 0, midpoint: 1, chapter: "chapter-1", chapterRenderSha256: sha("4"), intent: { treatment_qa: { treatmentLineage: [QA_LINEAGE] } } },
      { beat: "beat-2", frame: "build/semantic_qa/EP900/beat-2.png", frameSha256: sha("b"), frameIndex: 1, midpoint: 2, chapter: "chapter-1", chapterRenderSha256: sha("4") }
    ]
  });
  write(root, "build/semantic_qa_pass.json", {
    episode: EPISODE,
    reviewerRunId: "semantic-review-run",
    reviewSheetSha256: fileHash(root, "build/semantic_qa/EP900/review_sheet.json"),
    verdicts: [
      { beat: "beat-1", frame: "build/semantic_qa/EP900/beat-1.png", frameSha256: sha("3"), verdict: "PASS", note: "shows: fixture | intent: fixture | verdict because: fixture" },
      { beat: "beat-2", frame: "build/semantic_qa/EP900/beat-2.png", frameSha256: sha("b"), verdict: "PASS", note: "shows: fixture | intent: fixture | verdict because: fixture" }
    ]
  });
}

function makeS27(root) {
  const { assembly, result: route } = makeS26(root, "semantic");
  writeStoryboardEvidence(root);
  const storyboard = { stageId: "S21", status: "succeeded", locked: true, storyboardHash: sha("5") };
  const mapped = mapS27(context(root, { S21: storyboard, S25: assembly, S26: route }));
  assert.equal(mapped.renderedChapters[0].frames.length, 2);
  assert.deepEqual(mapped.renderedChapters[0].frames[0].treatmentLineage, [QA_LINEAGE]);
  assert.deepEqual(mapped.reviews[0].frameChecks, [0, 1]);
  assert.equal(mapped.reviews[0].renderHash, mapped.renderedChapters[0].renderHash);
  const result = runSemanticQa({ ...base("S27"), ...mapped });
  assert.equal(result.status, "succeeded");
  return { assembly, route, storyboard, result };
}

function makeS28(root) {
  const { assembly } = makeS26(root, "fresh");
  writeStoryboardEvidence(root);
  const qaRoute = { stageId: "S26", status: "succeeded", route: "semantic-review", nextStage: "S27" };
  const qaStoryboard = { stageId: "S21", status: "succeeded", locked: true, storyboardHash: sha("5") };
  const qaMapped = mapS27(context(root, { S21: qaStoryboard, S25: assembly, S26: qaRoute }));
  const semantic = runSemanticQa({ ...base("S27"), ...qaMapped });
  assert.equal(semantic.status, "succeeded");
  const route = runSummaryRouting({ ...base("S26"), assembly, semanticQa: semantic });
  writeRoute(root, "fresh-final-pass", "S28");
  const finalPath = `videos/${EPISODE}/${EPISODE}_FINAL.mp4`;
  write(root, finalPath, "fixture-final");
  write(root, "videos/EP900/chapters/chapter-1/render.mp4", "fixture-render");
  write(root, "assets/audio/music/music_manifest.json", { schemaVersion: 2, episode: EPISODE, cues: [] });
  write(root, "assets/audio/sfx/generated_sfx_manifest.json", { schemaVersion: 2, episode: EPISODE, cues: [] });
  const finalSha = sha("6");
  assembly.outputMedia = { path: finalPath, mp4Hash: finalSha };
  const musicPath = "assets/audio/music/music_manifest.json";
  const sfxPath = "assets/audio/sfx/generated_sfx_manifest.json";
  write(root, "build/audio_mix_EP900.json", {
    schemaVersion: 1,
    episode: EPISODE,
    outputSha256: finalSha,
    musicManifest: musicPath,
    musicManifestSha256: fileHash(root, musicPath),
    sfxManifest: sfxPath,
    sfxManifestSha256: fileHash(root, sfxPath),
    files: []
  });
  write(root, "build/final_media_pass.json", {
    schemaVersion: 1,
    episode: EPISODE,
    final: finalPath,
    finalSha256: finalSha,
    bytes: 2048,
    durationSeconds: 2,
    video: { codec: "h264", width: 1920, height: 1080 },
    audio: {
      codec: "aac",
      mixAttestation: "build/audio_mix_EP900.json",
      mixAttestationSha256: fileHash(root, "build/audio_mix_EP900.json"),
      musicManifest: musicPath,
      musicManifestSha256: fileHash(root, musicPath),
      sfxManifest: sfxPath,
      sfxManifestSha256: fileHash(root, sfxPath)
    }
  });
  write(root, "build/visual_qa_pass.json", { episode: EPISODE, status: "PASS", semanticEvidence: { passSha256: fileHash(root, "build/semantic_qa_pass.json") }, renderHashes: [{ file: "videos/EP900/chapters/chapter-1/render.mp4", sha256: sha("7") }] });
  write(root, "build/youtube_meta_pass.json", { episode: EPISODE, title: "Mapper fixture", finalSha256: finalSha, transcriptSha256: sha("8"), youtubeSha256: sha("9"), srtSha256: sha("a") });
  write(root, "production/EXECUTION_MAP.json", { stages: [{ id: "S28" }] });
  const mapped = mapS28(context(root, { S25: assembly, S26: route, S27: semantic }));
  const result = runDeliveryVerification({ ...base("S28"), ...mapped });
  assert.equal(result.status, "succeeded", JSON.stringify(result.errors));
  return { assembly, route, result };
}

function makeS29(root) {
  const { assembly, route, result: verification } = makeS28(root);
  write(root, "build/delivery_verification.json", { episode: EPISODE, status: "delivery-verified", assemblyRunId: assembly.runSummary.assemblyId });
  write(root, "build/delivery_complete.json", { episode: EPISODE, status: "production-delivery-complete", assemblyRunId: assembly.runSummary.assemblyId, deliveryVerification: binding(root, "build/delivery_verification.json") });
  const mapped = mapS29(context(root, { S28: verification }));
  const result = runDeliveryFinalization({ ...base("S29"), ...mapped });
  assert.equal(result.status, "succeeded");
  return { verification, result };
}

function makeS30(root) {
  const { result: completion } = makeS29(root);
  write(root, "videos/EP900/EP900_FINAL.mp4", "fixture-final");
  write(root, "build/youtube_meta_pass.json", { episode: EPISODE });
  write(root, "build/delivery_complete.json", { episode: EPISODE, status: "production-delivery-complete", assemblyRunId: "assembly-run-1" });
  write(root, "build/project_close.json", {
    schemaVersion: 2,
    episode: EPISODE,
    status: "complete",
    closedAt: "fixture",
    deliveryComplete: binding(root, "build/delivery_complete.json"),
    final: { path: `videos/${EPISODE}/${EPISODE}_FINAL.mp4`, sha256: sha("b") },
    metadata: binding(root, "build/youtube_meta_pass.json")
  });
  const mapped = mapS30(context(root, { S29: completion }));
  const result = runProjectClose({ ...base("S30"), ...mapped });
  assert.equal(result.status, "succeeded");
  return result;
}

function withTemp(run) {
  const root = makeTestTempDir("wassup-mappers-");
  try {
    return run(root);
  } finally {
    removeTempDirSafe(root);
  }
}

function expectEvidenceError(fn) {
  assert.throws(fn, (error) => error instanceof EvidenceError);
}

test("S23 mapper maps render plan and production mode into composition input", () => withTemp((root) => {
  writeRenderPlan(root);
  const mapped = mapS23(context(root, { S22: makeS22() }));
  assert.equal(runCompositionGeneration({ ...base("S23"), ...mapped }).status, "succeeded");
  fs.rmSync(path.join(root, "build/render_plan.json"));
  expectEvidenceError(() => mapS23(context(root, { S22: makeS22() })));
}));

test("S24 mapper requires the producer audit PASS", () => withTemp((root) => {
  const composition = makeS23(root);
  write(root, "build/audit_pass.json", { episode: EPISODE, status: "PASS", chaptersDir: `videos/${EPISODE}/chapters` });
  const mapped = mapS24(context(root, { S23: composition }));
  assert.equal(runSliceAndAudit({ ...base("S24"), ...mapped }).status, "succeeded");
  fs.rmSync(path.join(root, "build/audit_pass.json"));
  expectEvidenceError(() => mapS24(context(root, { S23: composition })));
}));

test("S25 mapper maps truthful run-summary classification and scoped capability", () => withTemp((root) => {
  const { result: audit } = makeS24(root);
  const summary = summaryText("semantic");
  write(root, "build/RUN_SUMMARY.md", summary);
  write(root, "build/run_summary_identity.json", { schemaVersion: 2, episode: EPISODE, stage: "S25", stageRunnerName: "outer-supervisor-guarded-assembly", assemblyRunId: "assembly-run-1", classification: "semantic-review-required", runSummary: { path: "build/RUN_SUMMARY.md", sha256: fileHash(root, "build/RUN_SUMMARY.md") } });
  const mapped = mapS25(context(root, { S24: audit }));
  assert.equal(mapped.assemblyRunId, "assembly-run-1");
  const assembly = runGuardedAssembly({ ...base("S25"), ...mapped });
  assert.equal(assembly.status, "succeeded");
  assert.equal(assembly.runSummary.assemblyId, "assembly-run-1");
  fs.rmSync(path.join(root, "build/RUN_SUMMARY.md"));
  expectEvidenceError(() => mapS25(context(root, { S24: audit })));
}));

test("S26 mapper binds the current route to the S25 summary", () => withTemp((root) => {
  const assembly = makeS25(root, "semantic");
  writeRoute(root, "semantic-review-required", "S27");
  const mapped = mapS26(context(root, { S25: assembly }));
  assert.equal(runSummaryRouting({ ...base("S26"), ...mapped }).status, "succeeded");
  fs.rmSync(path.join(root, "build/run_summary_route.json"));
  expectEvidenceError(() => mapS26(context(root, { S25: assembly })));
}));

test("S26 mapper requires and forwards a changed repair identity for failed producer routes", () => withTemp((root) => {
  const { result: audit } = makeS24(root);
  write(root, "build/RUN_SUMMARY.md", "# Run Summary\n\n## STOPPED EARLY — FAIL\nproducer failed before assembly completed\n");
  write(root, "build/run_summary_identity.json", { schemaVersion: 2, episode: EPISODE, stage: "S25", stageRunnerName: "outer-supervisor-guarded-assembly", assemblyRunId: "assembly-run-failed", classification: "failed-producer", runSummary: { path: "build/RUN_SUMMARY.md", sha256: fileHash(root, "build/RUN_SUMMARY.md") } });
  const assembly = runGuardedAssembly({ ...base("S25"), ...mapS25(context(root, { S24: audit })) });
  writeRoute(root, "failed-producer", "S25", null, "assembly-run-failed");
  expectEvidenceError(() => mapS26(context(root, { S25: assembly })));
  writeRoute(root, "failed-producer", "S25", { changedInputIdentity: "repair-run-1", sourceChangeHash: sha("c"), derivedFrom: { source: "build/RUN_SUMMARY.md" } }, "assembly-run-failed");
  const mapped = mapS26(context(root, { S25: assembly }));
  assert.equal(mapped.repair.changedInputIdentity, "repair-run-1");
  const routed = runSummaryRouting({ ...base("S26"), ...mapped });
  assert.equal(routed.status, "succeeded");
  assert.equal(routed.route, "repair");
}));

test("S27 mapper maps independent frame verdicts into chapter reviews", () => withTemp((root) => {
  const { assembly, result: route } = makeS26(root, "semantic");
  writeStoryboardEvidence(root);
  const mapped = mapS27(context(root, { S21: { stageId: "S21", status: "succeeded", locked: true, storyboardHash: sha("5") }, S25: assembly, S26: route }));
  assert.equal(mapped.reviews[0].renderHash, mapped.renderedChapters[0].renderHash);
  assert.deepEqual(mapped.reviews[0].frameChecks, [0, 1]);
  assert.equal(runSemanticQa({ ...base("S27"), ...mapped }).status, "succeeded");
  fs.rmSync(path.join(root, "build/semantic_qa_pass.json"));
  expectEvidenceError(() => mapS27(context(root, { S21: { stageId: "S21", status: "succeeded", locked: true, storyboardHash: sha("5") }, S25: assembly, S26: route })));
}));

test("S27 mapper derives a legacy ordinal only from proven midpoint order and blocks unknown order", () => withTemp((root) => {
  const { assembly, result: route } = makeS26(root, "semantic");
  writeStoryboardEvidence(root);
  const sheetPath = path.join(root, "build/semantic_qa/EP900/review_sheet.json");
  const sheet = JSON.parse(fs.readFileSync(sheetPath, "utf8"));
  delete sheet.frames[0].frameIndex;
  write(root, "build/semantic_qa/EP900/review_sheet.json", sheet);
  const pass = JSON.parse(fs.readFileSync(path.join(root, "build/semantic_qa_pass.json"), "utf8"));
  pass.reviewSheetSha256 = fileHash(root, "build/semantic_qa/EP900/review_sheet.json");
  write(root, "build/semantic_qa_pass.json", pass);
  const mapped = mapS27(context(root, { S21: { stageId: "S21", status: "succeeded", locked: true, storyboardHash: sha("5") }, S25: assembly, S26: route }));
  assert.equal(mapped.renderedChapters[0].frames[0].frameIndex, 0);
  assert.equal(mapped.reviews[0].renderHash, mapped.renderedChapters[0].renderHash);
  assert.match(mapped.renderedChapters[0].frames[0].derivedFrom, /ordinal/);

  delete sheet.frames[0].midpoint;
  write(root, "build/semantic_qa/EP900/review_sheet.json", sheet);
  pass.reviewSheetSha256 = fileHash(root, "build/semantic_qa/EP900/review_sheet.json");
  write(root, "build/semantic_qa_pass.json", pass);
  expectEvidenceError(() => mapS27(context(root, { S21: { stageId: "S21", status: "succeeded", locked: true, storyboardHash: sha("5") }, S25: assembly, S26: route })));
}));

test("S28 mapper binds final media, audio, QA, metadata, and map evidence", () => withTemp((root) => {
  const { assembly, route, result: verification } = makeS28(root);
  assert.equal(verification.status, "succeeded");
  fs.rmSync(path.join(root, "build/final_media_pass.json"));
  expectEvidenceError(() => mapS28(context(root, { S25: assembly, S26: route, S27: { stageId: "S27", status: "succeeded", semanticQaHash: sha("c") } })));
}));

test("S29 mapper requires a current delivery completion binding", () => withTemp((root) => {
  const { verification } = makeS29(root);
  const mapped = mapS29(context(root, { S28: verification }));
  assert.equal(runDeliveryFinalization({ ...base("S29"), ...mapped }).status, "succeeded");
  fs.rmSync(path.join(root, "build/delivery_complete.json"));
  expectEvidenceError(() => mapS29(context(root, { S28: verification })));
}));

test("S30 mapper maps retained evidence without destructive reset", () => withTemp((root) => {
  const result = makeS30(root);
  assert.equal(result.destructiveReset, false);
  fs.rmSync(path.join(root, "build/project_close.json"));
  expectEvidenceError(() => mapS30(context(root, { S29: { stageId: "S29", status: "succeeded", complete: true, deliveryCompleteHash: sha("d") } })));
}));
