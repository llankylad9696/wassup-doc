#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import sharp from "sharp";
import ffmpegStatic from "ffmpeg-static";
import { enhanceStillSync, evictMediaEnhancementDerivatives, WATERMARK_MUST_AVOID, withWatermarkMustAvoid, watermarkReviewStatus } from "./lib/media_enhance.mjs";
import { compareFilmMetrics, restoreFilm } from "./lib/film_restore.mjs";
import { createDepthMap } from "./lib/depth_map.mjs";
import { applyLookGrade, generateLut } from "./lib/look_grade.mjs";
import { compareVisualFingerprints, findVisualNearDuplicates, fingerprintVisualFile, verifyClaimEvidenceTiming, watermarkCropDecision } from "./lib/media_geometry.mjs";

const root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "w29-vis-test-"));
process.env.PYTHONDONTWRITEBYTECODE = "1";
const runtimeTools = path.join(root, "build/runtime/tools");
const hash = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const run = (command, args, options = {}) => spawnSync(command, args, { encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024, ...options });
const policy = JSON.parse(fs.readFileSync(path.join(root, "build/config/media_enhance_policy.json"), "utf8"));
const cleanup = () => fs.rmSync(temp, { recursive: true, force: true });

try {
  const still = path.join(temp, "still.png");
  await sharp({ create: { width: 256, height: 256, channels: 3, background: { r: 36, g: 120, b: 210 } } }).png().toFile(still);
  const output = path.join(temp, "upscaled.png");
  const enhanced = enhanceStillSync({ sourceFile: still, sourceWidth: 256, sourceHeight: 256, targetWidth: 1024, targetHeight: 1024, upscaleRatio: 4, root: temp, outputFile: output, policy, realEsrganPath: path.join(runtimeTools, "realesrgan-ncnn-vulkan.exe"), modelDirectory: path.join(runtimeTools, "models"), ffmpegPath: ffmpegStatic });
  assert.equal(enhanced.status, "enhanced", "real Real-ESRGAN 256->1024 run completes");
  assert.equal((await sharp(output).metadata()).width, 1024);
  assert.equal((await sharp(output).metadata()).height, 1024);
  assert.equal(enhanced.provenance.originalSha256, hash(still));
  assert.equal(enhanced.provenance.derivativeSha256, hash(output));
  assert.equal(enhanced.provenance.disclosureFlags.includes("ai-upscaled"), true);
  assert.equal(Number.isFinite(enhanced.provenance.runtimeMs), true);
  const mockMissing = enhanceStillSync({ sourceFile: still, sourceWidth: 256, sourceHeight: 256, targetWidth: 512, targetHeight: 512, upscaleRatio: 2, root: temp, outputFile: path.join(temp, "mock.png"), policy, realEsrganPath: path.join(temp, "missing.exe") });
  assert.equal(mockMissing.status, "unavailable", "missing binary is typed, not silently accepted");
  const docRule = enhanceStillSync({ sourceFile: still, sourceWidth: 256, sourceHeight: 256, targetWidth: 1024, targetHeight: 1024, upscaleRatio: 4, mediaKind: "document", root: temp, outputFile: path.join(temp, "doc.png"), policy, realEsrganPath: path.join(temp, "build/runtime/tools/realesrgan-ncnn-vulkan.exe") });
  assert.equal(docRule.status, "rejected", "documents beyond 2x are refused");
  const generatedRule = enhanceStillSync({ sourceFile: still, sourceWidth: 256, sourceHeight: 256, targetWidth: 512, targetHeight: 512, upscaleRatio: 2, generated: true, root: temp, outputFile: path.join(temp, "generated.png"), policy, realEsrganPath: path.join(temp, "build/runtime/tools/realesrgan-ncnn-vulkan.exe") });
  assert.equal(generatedRule.status, "rejected", "generated images are refused");

  const compare = compareFilmMetrics({ gradient: 10, noise: 8, flicker: 5 }, { gradient: 9, noise: 5, flicker: 4 });
  assert.equal(compare.improved, true, "restoration keeps a quality-improving candidate");
  assert.equal(compareFilmMetrics({ gradient: 10, noise: 8, flicker: 5 }, { gradient: 2, noise: 5, flicker: 4 }).improved, false, "restoration rejects a detail-destroying candidate");
  const sourceVideo = path.join(temp, "source.mp4"), restored = path.join(temp, "restored.mp4");
  const videoBuild = run(ffmpegStatic, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=12", "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-y", sourceVideo]);
  assert.equal(videoBuild.status, 0, videoBuild.stderr);
  const restoreResult = restoreFilm({ sourceFile: sourceVideo, root: temp, outputFile: restored, compositionFps: 24, motionModerate: false, ffmpegPath: ffmpegStatic, ffprobePath: path.join(root, "node_modules/ffprobe-static/bin/win32/x64/ffprobe.exe") });
  assert.ok(["restored", "rejected-not-better", "failed"].includes(restoreResult.status));
  if (restoreResult.status === "restored") assert.equal(fs.existsSync(restored), true);

  const depth = path.join(temp, "depth.png"), suggestion = path.join(temp, "depth.json");
  const depthResult = createDepthMap({ sourceFile: still, renderWidth: 128, renderHeight: 72, root: temp, modelFile: path.join(runtimeTools, "depth-anything-v2-small.onnx"), python: { executable: path.join(root, "build/runtime/venv-cv/Scripts/python.exe"), prefix: [] }, outputFile: depth, suggestionFile: suggestion });
  assert.equal(depthResult.status, "created", "real Depth Anything Small ONNX run completes");
  const depthMeta = await sharp(depth).metadata();
  assert.equal(depthMeta.width, 128); assert.equal(depthMeta.height, 72); assert.match(String(depthMeta.depth), /ushort|16/); assert.equal(JSON.parse(fs.readFileSync(suggestion, "utf8")).bitDepth, 16);

  const lutA = path.join(temp, "a.cube"), lutB = path.join(temp, "b.cube");
  generateLut({ look: "deep-blue-teal", palette: { signal: "#35D0C4" }, outputFile: lutA }); generateLut({ look: "deep-blue-teal", palette: { signal: "#35D0C4" }, outputFile: lutB });
  assert.equal(hash(lutA), hash(lutB), "LUT generation is deterministic");
  assert.equal(fs.readFileSync(lutA, "utf8").split(/\r?\n/).filter((line) => /^\d/.test(line)).length, 33 ** 3);
  let gradeCalls = 0;
  const gradeOutput = path.join(temp, "graded.png"), lutDirectory = path.join(temp, "grade-luts");
  const grade = applyLookGrade({inputFile: still, outputFile: gradeOutput, look: "deep-blue-teal", palette: {signal: "#35D0C4"}, strength: 0.4, normalizationStrength: 0.4, normalizationSmoothing: 999, root: temp, lutDirectory, runner: (_command, args) => { gradeCalls++; const filter = args[args.indexOf("-filter_complex") + 1]; assert.match(filter, /normalize=strength=0\.250:independence=0:smoothing=120/); assert.match(filter, /all_opacity=0\.600/); fs.copyFileSync(still, args.at(-1)); return {status: 0}; }});
  // The mock copies pixels to the requested output path; keep the output path resolution explicit.
  if (grade.status !== "graded") {
    assert.fail(`look grade mock did not produce a derivative: ${JSON.stringify(grade)}`);
  }
  assert.equal(gradeCalls, 1); assert.equal(grade.lutSha256, hash(path.join(temp, grade.lutFile)));
  assert.equal(JSON.parse(fs.readFileSync(`${gradeOutput}.provenance.json`, "utf8")).grade.look, "deep-blue-teal");
  const evidenceGrade = applyLookGrade({ inputFile: still, outputFile: path.join(temp, "evidence.png"), look: "deep-blue-teal", mediaKind: "document", root: temp }); assert.equal(evidenceGrade.status, "skipped");
  const reconstructionGrade = applyLookGrade({inputFile: still, outputFile: path.join(temp, "reconstruction.png"), look: "deep-blue-teal", metadata: {reconstructionLabel: "illustrative reconstruction"}, root: temp}); assert.equal(reconstructionGrade.status, "skipped");
  assert.deepEqual(withWatermarkMustAvoid(["avoid misleading scenes", WATERMARK_MUST_AVOID]), ["avoid misleading scenes", WATERMARK_MUST_AVOID], "media review requires a watermark/logo absence check exactly once");
  assert.equal(watermarkReviewStatus({mustAvoid: [WATERMARK_MUST_AVOID], mustAvoidEvidence: [{exclusion: WATERMARK_MUST_AVOID, verifiedAbsent: true, evidence: "No source watermark remains visible in the reviewed still."}]}).status, "pass");
  assert.equal(watermarkReviewStatus({mustAvoid: [WATERMARK_MUST_AVOID], mustAvoidEvidence: []}).status, "fail", "S22 rejects stills without hash-bound watermark review evidence");
  assert.equal(watermarkReviewStatus({mustAvoid: [WATERMARK_MUST_AVOID], mustAvoidEvidence: [{exclusion: WATERMARK_MUST_AVOID, verifiedAbsent: true, evidence: "No watermark appears in one review."}, {exclusion: WATERMARK_MUST_AVOID, verifiedAbsent: false, evidence: "A broadcaster mark remains visible."}]}).status, "fail", "one positive verdict cannot erase another use's visible watermark");

  const identical = path.join(temp, "identical.png"); fs.copyFileSync(still, identical);
  const firstFingerprint = await fingerprintVisualFile(still), sameFingerprint = await fingerprintVisualFile(identical);
  const identicalComparison = compareVisualFingerprints(firstFingerprint, sameFingerprint);
  assert.equal(identicalComparison.hammingDistance, 0);
  assert.ok(identicalComparison.cosineSimilarity > 0.99999);
  assert.equal(findVisualNearDuplicates([{file: "a.png", allocationId: "a", fingerprints: [firstFingerprint]}, {file: "b.png", allocationId: "b", fingerprints: [sameFingerprint]}]).length, 1, "perceptual hash and embedding jointly catch duplicate stills");
  const croppedMark = watermarkCropDecision({x: 0, y: 0, width: 12, height: 12}, {sourceWidth: 2000, sourceHeight: 1000, canvasWidth: 1920, canvasHeight: 1080, framing: "full-bleed"});
  assert.equal(croppedMark.action, "crop", "a mark outside the existing cover crop can be removed");
  assert.equal(watermarkCropDecision({x: 0, y: 0, width: 12, height: 12}, {sourceWidth: 2000, sourceHeight: 1000, canvasWidth: 1920, canvasHeight: 1080, framing: "inset-card"}).action, "reject", "contained framing cannot conceal a mark");
  assert.equal(watermarkCropDecision({x: 0, y: 0, width: 12, height: 12}, {sourceWidth: 2000, sourceHeight: 1000, canvasWidth: 1920, canvasHeight: 1080, framing: "full-bleed", evidence: true}).action, "reject", "evidence visuals may not be cropped to conceal a mark");
  const evidenceVisual = {scriptBeatId: "claim-beat", timelineStartSec: 2, timelineEndSec: 8, media: {evidenceBearing: true, evidenceClaimIds: ["claim-1"], evidenceSources: [{id: "source-1", claimIds: ["claim-1"]}]}};
  const timingArgs = {scriptBeats: [{id: "claim-beat", claimIds: ["claim-1"]}], claimBindings: [{beatId: "claim-beat", sourceIds: ["source-1"]}], storyboardBeats: [evidenceVisual]};
  assert.equal(verifyClaimEvidenceTiming(timingArgs).status, "PASS", "cited claim evidence remains on screen for the full bound interval");
  assert.equal(verifyClaimEvidenceTiming({...timingArgs, storyboardBeats: [{...evidenceVisual, media: {...evidenceVisual.media, evidenceBearing: false}}]}).status, "FAIL", "claim-bearing visuals without truth-bearing evidence fail closed");

  const derivativeCache = path.join(temp, "build/runtime/media-cache/media-enhancement"); fs.mkdirSync(derivativeCache, { recursive: true }); const cacheFile = path.join(derivativeCache, `w29-test-${process.pid}.png`); fs.copyFileSync(output, cacheFile); fs.writeFileSync(`${cacheFile}.provenance.json`, JSON.stringify({ originalSha256: hash(still), derivativeSha256: hash(cacheFile) })); const evicted = await evictMediaEnhancementDerivatives({ root: temp, dryRun: false, recipeByPath: (file) => ({ provider: "fixture", sourceUrl: "fixture://still", sourceSha256: hash(still), derivativePath: file }) }); assert.equal(evicted.ok, true); assert.equal(fs.existsSync(cacheFile), false, "derivatives evict after render");
  console.log(JSON.stringify({ ok: true, realUpscaleRuntimeMs: enhanced.provenance.runtimeMs, depthRuntimeMs: depthResult.runtimeMs, depth: { width: depthMeta.width, height: depthMeta.height, depth: depthMeta.depth }, restoreStatus: restoreResult.status, restoreRuntimeMs: restoreResult.runtimeMs || restoreResult.provenance?.runtimeMs || null, evicted: evicted.evicted.length }, null, 2));
} finally { cleanup(); }
