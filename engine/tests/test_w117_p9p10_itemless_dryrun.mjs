#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { readEpisodeItemStructure } from "../../build/tools/lib/item_structure.mjs";
import { renderHyperFramesGpu } from "../../build/tools/lib/hyperframes_render_wrapper.mjs";
import { resolveHyperframesBinaries } from "../../build/tools/lib/hyperframes_binaries.mjs";
import { resolveExactHead } from "./support/exact_head.mjs";
import { digest } from "../stages/S08/media-provider-preflight/media_common.mjs";
import { runCompositionGeneration, validateCompositionOutput } from "../stages/S23/composition-generation/index.mjs";
import { runSliceAndAudit, validateSliceAuditOutput } from "../stages/S24/slice-and-audit/index.mjs";
import { runGuardedAssembly, validateAssemblyOutput } from "../stages/S25/autonomous-guarded-assembly/index.mjs";
import { ROUTE_TYPES, runSummaryRouting, validateRunSummaryRoutingOutput } from "../stages/S26/run-summary-routing/index.mjs";
import { runSemanticQa, validateSemanticQaOutput } from "../stages/S27/semantic-and-visual-qa/index.mjs";
import { runDeliveryVerification, validateDeliveryVerificationOutput } from "../stages/S28/delivery-verification/index.mjs";
import { runDeliveryFinalization, validateFinalizationOutput } from "../stages/S29/delivery-finalization/index.mjs";
import { runProjectClose, validateProjectCloseOutput } from "../stages/S30/project-close/index.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
fs.mkdirSync(path.join(root, ".tmp"), { recursive: true });
const fixtureRoot = fs.mkdtempSync(path.join(root, ".tmp", "w117-p9p10-"));
const sourceRoot = path.resolve(root, "..", "..", "..", "channels", "titanic-works");
const { exactHead } = resolveExactHead(root);
assert.match(exactHead || "", /^[a-f0-9]{40}$/i, "fixture stages require the current checkout HEAD");
const { ffmpegPath, ffprobePath } = resolveHyperframesBinaries();
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const sha256File = (file) => sha256(fs.readFileSync(file));
const slash = (value) => value.replaceAll("\\", "/");
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};
const runLocal = (command, args, cwd = fixtureRoot) => {
  const result = spawnSync(command, args, { cwd, shell: false, windowsHide: true, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, `${path.basename(command)} ${args.join(" ")} failed:\n${result.stderr || result.stdout || result.error?.message || "no diagnostic"}`);
  return result.stdout;
};
const probe = (file) => JSON.parse(runLocal(ffprobePath, ["-v", "error", "-show_entries", "format=duration:format_tags=title:stream=codec_type,width,height", "-of", "json", file]));

function copySeed(sourceRelative, fixtureRelative) {
  const from = path.join(sourceRoot, ...sourceRelative.split("/"));
  const to = path.join(fixtureRoot, ...fixtureRelative.split("/"));
  assert.ok(fs.existsSync(from), `Video 1 source seed is missing: ${from}`);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: true });
}

function treeFiles(directory, prefix = "") {
  return fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((entry) => {
    const relative = path.posix.join(prefix, entry.name);
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? treeFiles(file, relative) : [{ relative, file }];
  });
}

function runPipeline() {
  for (const rel of ["scripts/EP001", "videos/EP001/build/transcript", "build/intelligence"]) copySeed(rel, rel);
  const configDir = path.join(fixtureRoot, "build", "config");
  fs.mkdirSync(configDir, { recursive: true });
  for (const name of ["domain_strategies.json", "style_profile_registry.json", "storyboard_intelligence.json"])
    fs.copyFileSync(path.join(root, "build", "config", name), path.join(configDir, name));

  const scriptFile = path.join(fixtureRoot, "scripts", "EP001", "beats.json");
  const scriptDoc = JSON.parse(fs.readFileSync(scriptFile, "utf8"));
  const profile = JSON.parse(fs.readFileSync(path.join(fixtureRoot, "build", "intelligence", "channel_profile.json"), "utf8"));
  const structure = readEpisodeItemStructure({ root: fixtureRoot, beats: scriptDoc.beats, source: "scripts/EP001/beats.json" });
  assert.equal(profile.format_id, "documentary", "Video 1 profile supplies the registered documentary format");
  assert.equal(scriptDoc.beats.length, 50, "fixture uses the real Video 1 script beats");
  assert.equal(structure.itemStructureMode, "optional");
  assert.equal(structure.items.length, 0, "the source script has no ranked item structure");

  const transcriptFile = path.join(fixtureRoot, "videos", "EP001", "build", "transcript", "audio.json");
  assert.ok(fs.existsSync(transcriptFile), "fixture contains the real Video 1 transcript output");
  const seedFiles = [
    ...treeFiles(path.join(fixtureRoot, "scripts", "EP001")),
    ...treeFiles(path.join(fixtureRoot, "videos", "EP001", "build", "transcript")),
    ...treeFiles(path.join(fixtureRoot, "build", "intelligence")),
  ];
  const seedHash = sha256(seedFiles.map(({ relative, file }) => `${relative}\0${sha256File(file)}\n`).join(""));
  writeJson(path.join(fixtureRoot, "build", "fixture_seed.json"), {
    schemaVersion: 1,
    sourceChannel: "titanic-works",
    sourceEpisode: "EP001",
    fileCount: seedFiles.length,
    seedHash,
    scriptSha256: sha256File(scriptFile),
    transcriptSha256: sha256File(transcriptFile),
    channelProfileSha256: sha256File(path.join(fixtureRoot, "build", "intelligence", "channel_profile.json")),
    mode: "read-only source copies; offline fixture",
  });

  const firstBeat = scriptDoc.beats.find((beat) => beat.sectionStart) ?? scriptDoc.beats[0];
  const projectIdentity = "titanic-works-documentary-fixture";
  const episodeIdentity = "EP001";
  const runIdentity = `w117-p9p10-${path.basename(fixtureRoot)}`;
  const base = { expectedHead: exactHead, actualHead: exactHead, runIdentity, projectIdentity, episodeIdentity };
  const scene = {
    sceneId: "documentary-overview",
    startFrame: 0,
    endFrame: 60,
    allocationIds: [firstBeat.sourceIds?.[0] ?? firstBeat.claimIds?.[0] ?? firstBeat.id],
    scriptBeatIds: [firstBeat.id],
    title: firstBeat.sectionTitle ?? "Documentary overview",
    visualIntent: firstBeat.visualIntent,
  };
  const storyboardBody = {
    schemaVersion: 1,
    episode: episodeIdentity,
    formatId: profile.format_id,
    itemStructureMode: structure.itemStructureMode,
    beats: [{ id: "story-beat-1", scriptBeatId: firstBeat.id, timelineStartSec: 0, timelineEndSec: 2, visualIntent: firstBeat.visualIntent }],
    scenes: [scene],
  };
  const storyboard = {
    ...base,
    stageId: "S21",
    status: "succeeded",
    locked: true,
    storyboardHash: digest(storyboardBody),
    outputHash: digest(storyboardBody),
    storyboard: storyboardBody,
  };
  writeJson(path.join(fixtureRoot, "build", "storyboard", "final.json"), storyboard);

  const renderInputBody = {
    schemaVersion: 1,
    runIdentity,
    projectIdentity,
    episodeIdentity,
    exactHead,
    itemStructureMode: structure.itemStructureMode,
    fps: 30,
    durationFrames: 60,
    scenes: [scene],
    items: [],
  };
  const renderInputHash = digest(renderInputBody);
  const geometryHash = digest({ fps: renderInputBody.fps, durationFrames: renderInputBody.durationFrames, scenes: renderInputBody.scenes.map(({ sceneId, startFrame, endFrame }) => ({ sceneId, startFrame, endFrame })) });
  const renderInput = { ...renderInputBody, renderInputHash, geometryHash };
  const bridge = { ...base, stageId: "S22", status: "succeeded", renderInput, renderInputHash, geometryHash, outputHash: digest(renderInput) };
  writeJson(path.join(fixtureRoot, "build", "render_input.json"), bridge);
  assert.equal(renderInput.items.length, 0, "locked render input carries no invented ranked items");

  const composition = runCompositionGeneration({ ...base, bridge, episodeMode: { name: "normal", channel: profile.channel_id ?? "titanic-works" } });
  assert.equal(composition.status, "succeeded", JSON.stringify(composition.errors));
  assert.equal(validateCompositionOutput(composition).valid, true);
  writeJson(path.join(fixtureRoot, "build", "render_plan.json"), composition.renderPlan);
  fs.writeFileSync(path.join(fixtureRoot, "build", "composition.mjs"), composition.compositionSource);

  const audit = runSliceAndAudit({ ...base, composition });
  assert.equal(audit.status, "succeeded", JSON.stringify(audit.errors));
  assert.equal(validateSliceAuditOutput(audit).valid, true);
  writeJson(path.join(fixtureRoot, "build", "audit_pass.json"), audit);
  const gapComposition = {
    ...composition,
    chapters: [
      { ...composition.chapters[0], chapterId: "gap-a", startFrame: 0, endFrame: 20, frameCount: 20 },
      { ...composition.chapters[0], chapterId: "gap-b", startFrame: 21, endFrame: 60, frameCount: 39 },
    ],
  };
  assert.equal(runSliceAndAudit({ ...base, composition: gapComposition }).status, "blocked", "S24 must refuse a sequence gap");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=1920,height=1080">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self' data: file:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: file:; font-src 'self' file: data:; connect-src 'none'; object-src 'none'">
  <title>${escapeHtml(scene.title)}</title>
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; width: 100%; height: 100%; background: #10191d; color: #f0e9dc; font-family: Georgia, serif; }
    #root { position: relative; width: 100%; height: 100%; overflow: hidden; }
    .clip { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center; padding: 120px 150px; background: linear-gradient(120deg, #102027, #273a3b 62%, #a47b50); }
    .eyebrow { color: #e3bd82; font: 700 28px Arial, sans-serif; letter-spacing: .16em; text-transform: uppercase; }
    h1 { max-width: 1450px; margin: 30px 0; font-size: 112px; line-height: 1.02; }
    p { max-width: 1320px; margin: 0; color: #d6d9d1; font: 34px/1.35 Arial, sans-serif; }
    .rule { width: 120px; height: 6px; margin-top: 54px; background: #e3bd82; }
  </style>
</head>
<body>
  <main id="root" data-composition-id="main" data-start="0" data-width="1920" data-height="1080" data-duration="2">
    ${composition.chapters.map((row) => `<section class="clip" data-start="${(row.startFrame / 30).toFixed(3)}" data-duration="${(row.frameCount / 30).toFixed(3)}"><div class="eyebrow">Titanic Works · EP001 · Documentary fixture</div><h1>${escapeHtml(scene.title)}</h1><p>${escapeHtml(scene.visualIntent)}</p><div class="rule"></div></section>`).join("\n")}
  </main>
</body>
</html>
`;
  function escapeHtml(value) {
    return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  }

  const compositionDir = path.join(fixtureRoot, "hyperframes");
  fs.mkdirSync(compositionDir, { recursive: true });
  fs.writeFileSync(path.join(compositionDir, "index.html"), html);
  writeJson(path.join(compositionDir, "hyperframes.json"), { schemaVersion: 1, title: "Video 1 itemless dry run", width: 1920, height: 1080, fps: 30, duration: 2 });
  const renderedFile = path.join(fixtureRoot, "videos", "EP001", "rendered.mp4");
  fs.mkdirSync(path.dirname(renderedFile), { recursive: true });
  const render = renderHyperFramesGpu({ root, projectDir: compositionDir, outputFile: renderedFile, fps: 30, quality: "draft", networkIsolation: "csp-enforced" });
  assert.equal(render.gpu, true, "HyperFrames wrapper must render with --gpu");

  const title = "Video 1 itemless S23-S30 fixture";
  const silenceFile = path.join(fixtureRoot, "videos", "EP001", "planned-silence.wav");
  runLocal(ffmpegPath, ["-y", "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000", "-t", "2", "-c:a", "pcm_s16le", silenceFile]);
  const finalFile = path.join(fixtureRoot, "videos", "EP001", "final.mp4");
  runLocal(ffmpegPath, ["-y", "-i", renderedFile, "-i", silenceFile, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-shortest", "-metadata", `title=${title}`, "-movflags", "+faststart", finalFile]);
  const finalProbe = probe(finalFile);
  const finalHash = sha256File(finalFile);
  const finalDurationMs = Math.round(Number(finalProbe.format.duration) * 1000);
  assert.ok(finalDurationMs > 0);
  assert.ok(finalProbe.streams.some((stream) => stream.codec_type === "video"));
  assert.ok(finalProbe.streams.some((stream) => stream.codec_type === "audio"), "fixture delivery has a verified silent audio mix");
  assert.equal(finalProbe.format.tags?.title, title, "fixture final MP4 carries its expected metadata");
  runLocal(ffmpegPath, ["-v", "error", "-i", finalFile, "-f", "null", "-"]);
  const frameFile = path.join(fixtureRoot, "videos", "EP001", "qa-frame.png");
  runLocal(ffmpegPath, ["-y", "-v", "error", "-ss", "0.5", "-i", finalFile, "-frames:v", "1", frameFile]);
  const frameHash = sha256File(frameFile);

  const assembly = runGuardedAssembly({
    ...base,
    audit,
    capability: { id: "w117-fixture-assembly", kind: "assembly", oneUse: true, consumed: false, scope: { runIdentity, projectIdentity, episodeIdentity } },
    assembly: { assemblyId: "w117-fixture-mp4", status: "succeeded", outputMedia: { path: "videos/EP001/final.mp4", mp4Hash: finalHash } },
  });
  assert.equal(assembly.status, "succeeded");
  assert.equal(assembly.resultStatus, "succeeded");
  assert.equal(validateAssemblyOutput(assembly).valid, true);
  writeJson(path.join(fixtureRoot, "build", "run_summary_identity.json"), assembly.runSummary);

  const semanticRoute = runSummaryRouting({ ...base, assembly });
  assert.equal(semanticRoute.status, "succeeded");
  assert.equal(semanticRoute.route, ROUTE_TYPES.SEMANTIC_REVIEW);
  assert.equal(semanticRoute.nextStage, "S27");
  assert.equal(validateRunSummaryRoutingOutput(semanticRoute).valid, true);

  const renderedChapters = [{
    chapterId: composition.chapters[0].chapterId,
    renderHash: finalHash,
    frames: [{ frameIndex: 15, sha256: frameHash }],
  }];
  const review = { chapterId: renderedChapters[0].chapterId, renderHash: finalHash, reviewerId: "offline-mock-reviewer", decision: "pass", frameChecks: [15], findings: [] };
  const qaInput = { ...base, route: semanticRoute, storyboard, assembly, renderedChapters, producerId: "hyperframes-gpu-renderer", reviewerId: review.reviewerId, reviews: [review] };
  const qa = runSemanticQa(qaInput);
  assert.equal(qa.status, "succeeded", JSON.stringify(qa.errors));
  assert.equal(validateSemanticQaOutput(qa).valid, true);
  assert.equal(runSemanticQa({ ...qaInput, reviews: [{ ...review, frameChecks: [] }] }).reason, "review_frame_coverage_incomplete", "S27 must refuse an unreviewed current frame");
  assert.equal(runSemanticQa({ ...qaInput, reviews: [{ ...review, renderHash: "0".repeat(64) }] }).reason, "review_render_mismatch", "S27 must refuse a stale chapter review");
  assert.equal(runSemanticQa({ ...qaInput, reviews: [{ ...review, reviewerId: "other-reviewer" }] }).reason, "invalid_input", "S27 review attribution must match the current reviewer");
  writeJson(path.join(fixtureRoot, "build", "semantic_qa", "EP001", "review_sheet.json"), qa.reviewSheet);

  const finalRoute = runSummaryRouting({ ...base, assembly, semanticQa: qa });
  assert.equal(finalRoute.status, "succeeded");
  assert.equal(finalRoute.route, ROUTE_TYPES.FRESH_FINAL_VERIFICATION);
  assert.equal(finalRoute.nextStage, "S28");
  const audioEvidence = { mixHash: sha256File(silenceFile), verified: true, source: "locally generated planned silence" };
  const metadataEvidence = { title, finalMediaSha256: finalHash, verified: finalProbe.format.tags?.title === title };
  const runMap = { runIdentity, projectIdentity, episodeIdentity, exactHead, verified: true };
  const deliveryInput = {
    ...base,
    route: finalRoute,
    assembly,
    qa,
    finalMedia: { path: "videos/EP001/final.mp4", sha256: finalHash, bytes: fs.statSync(finalFile).size, durationMs: finalDurationMs, decode: true, audioMix: true, metadata: true },
    audioEvidence,
    metadataEvidence,
    runMap,
  };
  const delivery = runDeliveryVerification(deliveryInput);
  assert.equal(delivery.status, "succeeded", JSON.stringify(delivery.errors));
  assert.equal(validateDeliveryVerificationOutput(delivery).valid, true);
  assert.equal(runDeliveryVerification({ ...deliveryInput, route: { ...finalRoute, route: "fresh-final" } }).status, "blocked", "S28 accepts the canonical S26 route value only");
  assert.equal(runDeliveryVerification({ ...deliveryInput, finalMedia: { ...deliveryInput.finalMedia, sha256: "0".repeat(64) } }).status, "blocked", "S28 binds delivery bytes to S25 assembly output");
  writeJson(path.join(fixtureRoot, "build", "delivery_verification.json"), delivery);

  const completion = runDeliveryFinalization({ ...base, verification: delivery });
  assert.equal(completion.status, "succeeded");
  assert.equal(validateFinalizationOutput(completion).valid, true);
  writeJson(path.join(fixtureRoot, "build", "delivery_complete.json"), completion);

  const evidencePaths = [
    "build/fixture_seed.json", "build/storyboard/final.json", "build/render_input.json", "build/render_plan.json",
    "build/audit_pass.json", "videos/EP001/final.mp4", "build/semantic_qa/EP001/review_sheet.json",
    "build/delivery_verification.json", "build/delivery_complete.json",
  ];
  const close = runProjectClose({
    ...base,
    completion,
    retainedEvidence: evidencePaths.map((relative) => ({ path: relative, sha256: sha256File(path.join(fixtureRoot, ...relative.split("/"))) })),
  });
  assert.equal(close.status, "succeeded");
  assert.equal(close.destructiveReset, false);
  assert.equal(validateProjectCloseOutput(close).valid, true);
  writeJson(path.join(fixtureRoot, "build", "project_close.json"), close);

  const summary = {
    status: "passed",
    stages: ["S23", "S24", "S25", "S26", "S27", "S26", "S28", "S29", "S30"],
    itemStructureMode: structure.itemStructureMode,
    realVideo1Seed: { fileCount: seedFiles.length, seedHash, scriptSha256: sha256File(scriptFile), transcriptSha256: sha256File(transcriptFile) },
    render: { gpu: render.gpu, argsIncludeGpu: true, bytes: render.bytes, sha256: sha256File(renderedFile), networkIsolation: "csp-enforced" },
    finalMedia: { path: "videos/EP001/final.mp4", sha256: finalHash, bytes: fs.statSync(finalFile).size, durationMs: finalDurationMs, audio: "verified planned silence", decode: "passed", metadata: "passed" },
    mockReview: { reviewerId: review.reviewerId, currentFramesChecked: review.frameChecks, noProviderEgress: true },
    regressions: { s24GapRejected: true, s27MissingFrameReviewRejected: true, s27StaleReviewRejected: true, s27ReviewerMismatchRejected: true, s28NonCanonicalRouteRejected: true, s28MediaHashMismatchRejected: true },
    close: { status: close.status, destructiveReset: close.destructiveReset, retainedEvidenceCount: close.close.retainedEvidence.length },
    fixtureRoot: path.relative(root, fixtureRoot).replaceAll("\\", "/"),
  };
  writeJson(path.join(fixtureRoot, "build", "w117_dryrun_summary.json"), summary);
  console.log(JSON.stringify(summary));
}

runPipeline();
