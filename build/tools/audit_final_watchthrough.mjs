#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {requireStageContext} from "./lib/stage_context.mjs";
import {readJson} from "./lib/files.mjs";
import {atomicJson, FINAL_WATCHTHROUGH_PASS, FINAL_WATCHTHROUGH_REVIEW, finalWatchthroughSheetPath, safeProjectFile, sha256File, validateFinalWatchthroughReview} from "./lib/final_watchthrough.mjs";
import {createFinalWatchthroughSheet} from "./lib/final_watchthrough_extraction.mjs";

verifyGateIntegrity("audit_final_watchthrough.mjs");
requireStageContext("audit_final_watchthrough.mjs");
const root = process.cwd(), args = process.argv.slice(2), ep = String(args.find(value => /^EP\d{3}$/i.test(value)) || process.env.EPISODE_ID || "").toUpperCase();
if (!/^EP\d{3}$/.test(ep)) throw new Error("usage: npm run audit:semantic:final-extract -- EP###");
const pipelineRunId = String(process.env.PIPELINE_RUN_ID || ""), stageRunId = String(process.env.STAGE_RUN_ID || "");
if (!/^run-v1-[a-f0-9]{64}$/.test(pipelineRunId) || !stageRunId) throw new Error("final watch-through requires current pipeline and stage-run identities");
const finalRelative = `videos/${ep}/${ep}_FINAL.mp4`, semanticRelative = `build/semantic_qa/${ep}/review_sheet.json`;
const storyboardRelative = "build/storyboard/final.json", scriptBeatsRelative = `scripts/${ep}/beats.json`, sheetRelative = finalWatchthroughSheetPath(ep);
const finalFile = safeProjectFile(root, finalRelative, "assembled final MP4"), sheetFile = safeProjectFile(root, sheetRelative, "final watch-through sheet");
const sha = file => sha256File(file), require = createRequire(import.meta.url);
const packageBinary = (name, fallback) => { try { const value = require(name), file = typeof value === "string" ? value : value?.path; return file && fs.existsSync(file) ? file : fallback; } catch { return fallback; } };
const ffprobe = process.env.FFPROBE_PATH || packageBinary("ffprobe-static", "ffprobe"), ffmpeg = process.env.FFMPEG_PATH || packageBinary("ffmpeg-static", "ffmpeg");
const runProbe = file => {
  const result = spawnSync(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "json", file], {encoding: "utf8", shell: false, windowsHide: true, maxBuffer: 1024 * 1024});
  if (result.status !== 0) throw new Error(`ffprobe failed for assembled final MP4: ${String(result.stderr || result.error?.message || "unknown error").slice(-600)}`);
  return Number(JSON.parse(result.stdout).format?.duration || 0);
};
const extractFrame = ({input, output, timestampSeconds}) => {
  const result = spawnSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-ss", Number(timestampSeconds).toFixed(3), "-i", input, "-frames:v", "1", "-fps_mode", "passthrough", output], {encoding: "utf8", shell: false, windowsHide: true, timeout: 120000});
  if (result.status !== 0) throw new Error(`ffmpeg final watch-through extraction failed at ${timestampSeconds}s: ${String(result.stderr || result.error?.message || "unknown error").slice(-600)}`);
};

if (args.includes("--verify")) {
  const sheet = readJson(sheetFile), reviewFile = safeProjectFile(root, FINAL_WATCHTHROUGH_REVIEW, "final watch-through review"), review = readJson(reviewFile);
  const reviewerRunId = String(process.env.STAGE_RUN_ID || "");
  const validation = validateFinalWatchthroughReview({episode: ep, sheet, review, reviewerRunId, expectedSheetSha256: sha(sheetFile), sourceHashes: sheet.sourceHashes});
  if (!validation.ok) throw new Error(`final watch-through review rejected: ${validation.errors.join("; ")}`);
  for (const [relative, expected] of Object.entries(sheet.sourceHashes || {})) {
    const file = safeProjectFile(root, relative, "final watch-through source");
    if (!fs.existsSync(file) || sha(file) !== expected) throw new Error(`final watch-through source changed: ${relative}`);
  }
  const finalFileSha = sha(finalFile);
  if (sheet.finalSha256 !== finalFileSha) throw new Error("assembled MP4 changed after final watch-through extraction");
  for (const sample of sheet.samples) for (const frame of sample.frames) {
    const file = safeProjectFile(root, frame.path, "final watch-through sample");
    if (!fs.existsSync(file) || sha(file) !== frame.sha256) throw new Error(`sampled final frame changed: ${frame.path}`);
  }
  const reviewRelative = FINAL_WATCHTHROUGH_REVIEW;
  const pass = {
    schemaVersion: 1, episode: ep, status: "PASS", verifiedAt: new Date().toISOString(), final: finalRelative,
    runId: pipelineRunId, pipelineRunId, stageRunId, finalSha256: finalFileSha, producerRunId: validation.producerRunId, reviewerRunId: validation.reviewerRunId,
    reviewSheet: {path: sheetRelative, sha256: sha(sheetFile)}, review: {path: reviewRelative, sha256: sha(reviewFile)}, sampleCount: validation.sampleCount,
    sourceHashes: sheet.sourceHashes,
  };
  atomicJson(root, FINAL_WATCHTHROUGH_PASS, pass);
  console.log(`FINAL WATCH-THROUGH PASS ${ep}: ${pass.sampleCount} final-file segment(s)`);
} else {
  const producerRunId = String(process.env.STAGE_RUN_ID || "");
  if (!producerRunId) throw new Error("final watch-through extraction requires a stage-run identity");
  const semanticSheet = readJson(safeProjectFile(root, semanticRelative, "per-beat semantic review sheet"));
  const storyboard = readJson(safeProjectFile(root, storyboardRelative, "locked storyboard"));
  const scriptBeats = readJson(safeProjectFile(root, scriptBeatsRelative, "script beat package"));
  const sheet = createFinalWatchthroughSheet({
    root, episode: ep, producerRunId, finalRelative, semanticRelative, semanticSheet, storyboardRelative, storyboard,
    scriptBeatsRelative, scriptBeats, probeFinal: runProbe, extractFrame,
  });
  atomicJson(root, sheetRelative, sheet);
  console.log(`FINAL WATCH-THROUGH SAMPLES ${ep}: ${sheet.samples.length} assembled segments -> ${sheetRelative}`);
}
