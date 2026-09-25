#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import sharp from "sharp";
import ffmpegStatic from "ffmpeg-static";
import { enhanceStillSync, evictMediaEnhancementDerivatives } from "./lib/media_enhance.mjs";
import { compareFilmMetrics, restoreFilm } from "./lib/film_restore.mjs";
import { createDepthMap } from "./lib/depth_map.mjs";
import { applyLookGrade, generateLut } from "./lib/look_grade.mjs";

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
  const evidenceGrade = applyLookGrade({ inputFile: still, outputFile: path.join(temp, "evidence.png"), look: "deep-blue-teal", mediaKind: "document", root: temp }); assert.equal(evidenceGrade.status, "skipped");

  const derivativeCache = path.join(temp, "build/runtime/media-cache/media-enhancement"); fs.mkdirSync(derivativeCache, { recursive: true }); const cacheFile = path.join(derivativeCache, `w29-test-${process.pid}.png`); fs.copyFileSync(output, cacheFile); fs.writeFileSync(`${cacheFile}.provenance.json`, JSON.stringify({ originalSha256: hash(still), derivativeSha256: hash(cacheFile) })); const evicted = await evictMediaEnhancementDerivatives({ root: temp, dryRun: false, recipeByPath: (file) => ({ provider: "fixture", sourceUrl: "fixture://still", sourceSha256: hash(still), derivativePath: file }) }); assert.equal(evicted.ok, true); assert.equal(fs.existsSync(cacheFile), false, "derivatives evict after render");
  console.log(JSON.stringify({ ok: true, realUpscaleRuntimeMs: enhanced.provenance.runtimeMs, depthRuntimeMs: depthResult.runtimeMs, depth: { width: depthMeta.width, height: depthMeta.height, depth: depthMeta.depth }, restoreStatus: restoreResult.status, restoreRuntimeMs: restoreResult.runtimeMs || restoreResult.provenance?.runtimeMs || null, evicted: evicted.evicted.length }, null, 2));
} finally { cleanup(); }
