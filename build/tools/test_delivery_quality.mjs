#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {analyzeFramePresentationTimes, build1080MasterArgs, build1440UploadMasterArgs, inspectProfileProbe, loadDeliveryProfile, parsePresentationTimestamps} from "./lib/delivery_profiles.mjs";
import {validateConcatAssetClosure, validateCurrentAssetClosure, validateFinalMediaDiagnostics, validateUploadMaster} from "./lib/final_media_audit.mjs";
import {createFinalWatchthroughSheet} from "./lib/final_watchthrough_extraction.mjs";
import {FINAL_WATCHTHROUGH_DIRECTORY, FINAL_WATCHTHROUGH_PASS, FINAL_WATCHTHROUGH_REVIEW, atomicJson, finalWatchthroughSheetPath, safeProjectFile, sha256File, validateFinalWatchthroughBundle} from "./lib/final_watchthrough.mjs";
import {purgeTransientEpisodeMedia} from "./lib/episode_media_retention.mjs";
import {writeClearAuthorization} from "./lib/episode_clear_gate.mjs";
import {chapterFingerprint} from "./lib/render_fingerprint.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."),
  fixtureEpisode = `EP${String((process.pid % 800) + 100).padStart(3, "0")}`,
  temp = makeTestTempDir("tqp-delivery-quality-");
const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, Buffer.isBuffer(value) ? value : typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const profileDocument = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/delivery_profiles.json"), "utf8"));
const profilePath = write(temp, "build/config/delivery_profiles.json", profileDocument),
  profileEntry = loadDeliveryProfile(temp),
  profile = {...profileEntry.profile, id: profileEntry.id, sha256: profileEntry.sha256};

const probeFor = ({uploadMaster = false} = {}) => ({
  format: {duration: "1.000000", start_time: "0.000000", format_name: "mov,mp4"},
  video: {
    codec_type: "video", codec_name: "h264", profile: "High", width: uploadMaster ? 2560 : 1920, height: uploadMaster ? 1440 : 1080,
    pix_fmt: "yuv420p", color_range: "tv", color_space: "bt709", color_primaries: "bt709", color_transfer: "bt709",
    avg_frame_rate: "30/1", r_frame_rate: "30/1", start_time: "0.000000", duration: "1.000000", nb_read_frames: "30",
    bit_rate: String((uploadMaster ? 24000 : 16000) * 1000),
  },
  audio: {codec_type: "audio", codec_name: "aac", profile: "LC", sample_rate: "48000", channels: 2, bit_rate: "320000", start_time: "0.000000", duration: "1.000000"},
});
const passingWatchthrough = {pass: {finalSha256: "a".repeat(64)}, reviewSha256: "b".repeat(64), review: {verdicts: [{verdict: "PASS", narrationVisualMatch: true, textOverflow: false}]}};

assert.equal(profileEntry.id, "youtube-1080-sdr", "default delivery profile is the approved 1080p SDR profile");
const args1080 = build1080MasterArgs({input: "in.mp4", output: "out.mp4", profile: profileEntry.profile});
assert(args1080.includes("-fps_mode") && args1080.includes("cfr") && args1080.includes("16000k") && args1080.includes("320k"), "1080p master args pin CFR bitrate and AAC delivery settings");
const args1440 = build1440UploadMasterArgs({input: "in.mp4", output: "out.mp4", profile: profileEntry.profile});
assert(args1440.includes("scale=2560:1440:flags=lanczos,setsar=1,fps=30") && args1440.includes("24000k") && args1440.includes("copy"), "1440p master is a Lanczos 24 Mb/s upscale with copied AAC audio");
assert.equal(inspectProfileProbe(probeFor(), profile).ok, true, "1080p ffprobe profile passes");
assert.equal(inspectProfileProbe(probeFor({uploadMaster: true}), profile, {uploadMaster: true}).ok, true, "1440p ffprobe profile passes with top-level probe streams");
assert.equal(inspectProfileProbe({...probeFor(), video: {...probeFor().video, avg_frame_rate: "25/1"}}, profile).ok, false, "mixed frame rate fails closed");
assert.throws(() => loadDeliveryProfile(temp, "unapproved-profile"), /missing or invalid/, "unknown delivery profile is rejected");

const pts = Array.from({length: 30}, (_, index) => Number((index / 30).toFixed(6)));
assert.equal(analyzeFramePresentationTimes(pts, {frameRate: 30, durationSeconds: 1, frameCountTolerance: 1}).ok, true, "regular 30 fps presentation timeline passes");
assert.equal(analyzeFramePresentationTimes([...pts.slice(0, 5), ...pts.slice(6)], {frameRate: 30, durationSeconds: 1, frameCountTolerance: 1}).ok, false, "missing video packet fails cadence closure");
assert.throws(() => parsePresentationTimestamps("0.000000\nnot-a-timestamp"), /presentation timestamp/, "malformed packet timestamp fails closed");
const diagnostics = validateFinalMediaDiagnostics({profile, probe: probeFor(), blackRuns: [], freezeRuns: [], vfrFraction: 0,
  flashDetection: {status: "measured", frameCount: 2, frames: [{ptsTime: 0, yAvg: 128}, {ptsTime: 1 / 30, yAvg: 128}], windows: []},
  cadence: analyzeFramePresentationTimes(pts, {frameRate: 30, durationSeconds: 1, frameCountTolerance: 1}),
  audioMetrics: {clipping: false, truePeakDbtp: -2}, finalWatchthrough: passingWatchthrough});
assert.equal(diagnostics.ok, true, "final media QA accepts only complete profile, cadence, audio, and sampled composited-frame evidence");
assert.equal(diagnostics.textOverflow.status, "PASS", "sampled composited-pixel text review is included in final-file QA");
assert.equal(validateFinalMediaDiagnostics({profile, probe: probeFor(), blackRuns: [0.1], freezeRuns: [], vfrFraction: 0,
  flashDetection: {status: "measured", frameCount: 2, frames: [{ptsTime: 0, yAvg: 128}, {ptsTime: 1 / 30, yAvg: 128}], windows: []},
  cadence: analyzeFramePresentationTimes(pts, {frameRate: 30, durationSeconds: 1, frameCountTolerance: 1}),
  audioMetrics: {clipping: true, truePeakDbtp: 0}, finalWatchthrough: passingWatchthrough}).ok, false, "black frames and clipping fail final-file QA");

const chapterId = "chapter-one", chapterRelative = `videos/${fixtureEpisode}/chapters/${chapterId}/render.mp4`, chapterFile = write(temp, chapterRelative, "synthetic-render"),
  indexRelative = `videos/${fixtureEpisode}/chapters/${chapterId}/index.html`;
write(temp, "assets/TH_Converted.mp3", "synthetic-input-audio");
write(temp, "assets/reference.png", Buffer.alloc(96, 7));
write(temp, "package.json", {type: "module"});
write(temp, `videos/${fixtureEpisode}/chapters/${chapterId}/input-audio.mp3`, "synthetic-slice");
write(temp, indexRelative, '<img src="assets/reference.png">');
const inputFingerprint = chapterFingerprint(temp, path.dirname(chapterFile)), chapterSha256 = sha256File(chapterFile);
write(temp, `videos/${fixtureEpisode}/chapters/${chapterId}/render_provenance.json`, {
  schemaVersion: 1, episode: fixtureEpisode, chapter: chapterId, outputSha256: chapterSha256, inputFingerprint, fps: 30,
  deliveryProfile: {id: profileEntry.id, sha256: profileEntry.sha256},
});
const manifestRelative = `build/concat_manifest_${fixtureEpisode}.json`, manifest = {
  schemaVersion: 1, episode: fixtureEpisode, runId: "synthetic-s25", orderedChapterIds: [chapterId], totalExpectedSeconds: 1,
  entries: [{id: chapterId, file: chapterRelative, sha256: chapterSha256, expectedSeconds: 1}],
};
write(temp, manifestRelative, manifest);
const mediaPass = {runId: manifest.runId, concatManifest: manifestRelative, concatManifestSha256: sha256File(path.join(temp, manifestRelative))};
const probeChapter = () => ({streams: [{codec_type: "video", width: 1920, height: 1080, avg_frame_rate: "30/1", r_frame_rate: "30/1"}]});
const concatClosure = validateConcatAssetClosure({root: temp, episode: fixtureEpisode, mediaPass, profile, manifest, probeChapter});
assert.equal(concatClosure.ok, true, "concat closure validates render provenance and transitive referenced assets");
const recordedMediaPass = {...mediaPass, finalFileQa: {assetClosure: {manifest: concatClosure.manifestPath, manifestSha256: concatClosure.manifestSha256,
  chapterCount: concatClosure.chapterCount, chapters: concatClosure.chapters}}};
assert.equal(validateCurrentAssetClosure({root: temp, episode: fixtureEpisode, mediaPass: recordedMediaPass, profile}).ok, true, "S28 revalidation accepts unchanged closed asset references");
write(temp, "assets/reference.png", Buffer.alloc(96, 9));
assert.equal(validateConcatAssetClosure({root: temp, episode: fixtureEpisode, mediaPass, profile, manifest, probeChapter}).ok, false, "changed referenced still invalidates concat asset closure");
assert.equal(validateCurrentAssetClosure({root: temp, episode: fixtureEpisode, mediaPass: recordedMediaPass, profile}).ok, false, "delivery revalidation catches source assets changed after S28 QA");

const finalRelative = `videos/${fixtureEpisode}/${fixtureEpisode}_FINAL.mp4`, finalFile = write(temp, finalRelative, "synthetic-final-mp4");
const semanticRelative = `build/semantic_qa/${fixtureEpisode}/review_sheet.json`, semanticSheet = {
  schemaVersion: 3, episode: fixtureEpisode, producerRunId: "chapter-producer-run",
  frames: [{beat: "turn", scriptBeatId: "spoken-turn", window: [1, 5], intent: {visual_intent: "Show the mechanism", must_show: ["a visible mechanism"]}}],
};
write(temp, semanticRelative, semanticSheet);
write(temp, "build/semantic_qa_pass.json", {schemaVersion: 3, episode: fixtureEpisode, status: "PASS"});
const storyboardRelative = "build/storyboard/final.json", storyboard = {beats: [{id: "turn", scriptBeatId: "spoken-turn"}]};
write(temp, storyboardRelative, storyboard);
const scriptBeatsRelative = `scripts/${fixtureEpisode}/beats.json`, scriptBeats = [{id: "spoken-turn", narration: "The counterweight transfers the load into the tower frame."}];
write(temp, scriptBeatsRelative, scriptBeats);
const sheetRelative = finalWatchthroughSheetPath(fixtureEpisode), sampleDirectory = `videos/${fixtureEpisode}/${FINAL_WATCHTHROUGH_DIRECTORY}`;
const sheet = createFinalWatchthroughSheet({root: temp, episode: fixtureEpisode, producerRunId: "final-sample-producer", finalRelative,
  semanticRelative, semanticSheet, storyboardRelative, storyboard, scriptBeatsRelative, scriptBeats,
  probeFinal: () => 10, extractFrame: ({output}) => write(temp, path.relative(temp, output), Buffer.alloc(128, 13))});
write(temp, sheetRelative, sheet);
const sample = sheet.samples[0], sheetSha256 = sha256File(path.join(temp, sheetRelative)), reviewRunId = "independent-final-review", reviewInputSha256 = "c".repeat(64);
const review = {schemaVersion: 1, episode: fixtureEpisode, reviewedAt: new Date().toISOString(), reviewerRunId: reviewRunId,
  producerRunId: sheet.producerRunId, finalSha256: sheet.finalSha256, reviewSheetSha256: sheetSha256, sourceHashes: sheet.sourceHashes,
  inputHashes: {[sample.beat]: reviewInputSha256}, verdicts: [{beat: sample.beat, frames: sample.frames, verdict: "PASS", narrationVisualMatch: true,
    textOverflow: false, observedNarration: "A counterweight hangs beside the tower frame.",
    note: "shows: the counterweight and tower frame | narration: the hardware matches the load transfer | verdict because: the sampled final pictures show the described mechanism",
    reviewInputSha256, authoredBy: {model: "mock-independent-vision-reviewer"}}]};
write(temp, FINAL_WATCHTHROUGH_REVIEW, review);
const reviewSha256 = sha256File(path.join(temp, FINAL_WATCHTHROUGH_REVIEW));
atomicJson(temp, FINAL_WATCHTHROUGH_PASS, {schemaVersion: 1, episode: fixtureEpisode, status: "PASS", finalSha256: sheet.finalSha256,
  producerRunId: sheet.producerRunId, reviewerRunId: reviewRunId, reviewSheet: {path: sheetRelative, sha256: sheetSha256},
  review: {path: FINAL_WATCHTHROUGH_REVIEW, sha256: reviewSha256}, sampleCount: sheet.samples.length, sourceHashes: sheet.sourceHashes});
const bundle = validateFinalWatchthroughBundle({root: temp, episode: fixtureEpisode, finalSha256: sheet.finalSha256});
assert.equal(bundle.pass.sampleCount, 1, "sampled final review covers the current assembled file");

const uploadRelative = `videos/${fixtureEpisode}/${fixtureEpisode}_UPLOAD_1440P.mp4`, uploadFile = write(temp, uploadRelative, "synthetic-upload-mp4"), finalSha256 = sha256File(finalFile), uploadSha256 = sha256File(uploadFile);
const uploadProbe = probeFor({uploadMaster: true});
const uploadMaster = validateUploadMaster({root: temp, episode: fixtureEpisode, outputFile: uploadFile, sourceSha256: finalSha256, profile, probe: uploadProbe});
assert.equal(uploadMaster.sha256, uploadSha256, "1440p upload-master verifier binds the exact output bytes and 1080p source");
assert.throws(() => validateUploadMaster({root: temp, episode: fixtureEpisode, outputFile: finalFile, sourceSha256: finalSha256, profile, probe: uploadProbe}), /exact episode output folder/, "upload master cannot escape its episode output name");

const completion = {episode: fixtureEpisode, status: "production-delivery-complete", final: {path: finalRelative, sha256: finalSha256},
  uploadMaster: {path: uploadRelative, sha256: uploadSha256}, finalWatchthrough: {
    pass: {path: FINAL_WATCHTHROUGH_PASS, sha256: sha256File(path.join(temp, FINAL_WATCHTHROUGH_PASS))},
    reviewSheet: {path: sheetRelative, sha256: sha256File(path.join(temp, sheetRelative))},
    review: {path: FINAL_WATCHTHROUGH_REVIEW, sha256: sha256File(path.join(temp, FINAL_WATCHTHROUGH_REVIEW))},
  }};
write(temp, "build/delivery_complete.json", completion);
write(temp, "build/final_media_pass.json", {episode: fixtureEpisode, uploadMaster: completion.uploadMaster});
assert.throws(() => purgeTransientEpisodeMedia({root: temp, episode: fixtureEpisode, completion}), /NOT_AUTHORIZED/, "delivery retains upload and review media until confirmed clear");
writeClearAuthorization({root: temp, episode: fixtureEpisode, statement: `I confirm ${fixtureEpisode} is safe to clear`});
const purge = purgeTransientEpisodeMedia({root: temp, episode: fixtureEpisode, completion});
assert.equal(purge.status, "PURGED", "S30 transient media cleanup records successful purge hashes");
assert.equal(fs.existsSync(uploadFile), false, "S30 removes the exact 1440p upload file after hash validation");
assert.equal(fs.existsSync(path.join(temp, sampleDirectory)), false, "S30 removes only the sampled final-frame folder");
assert.equal(fs.existsSync(finalFile), true, "S30 retains the 1080p final master");
assert.equal(fs.existsSync(path.join(temp, sheetRelative)), true, "S30 retains the hash-bound final-review evidence");
assert.equal(purgeTransientEpisodeMedia({root: temp, episode: fixtureEpisode, completion}).status, "PURGED", "S30 resumes idempotently from its completion-bound purge receipt");

assert.throws(() => safeProjectFile(temp, "../outside"), /unsafe|escapes/, "project file helper rejects path traversal");
assert(fs.existsSync(profilePath), "profile fixture remains local to the disposable root");
removeTempDirSafe(temp);
console.log("test_delivery_quality: PASS (profile, cadence, closure, final watch-through, upload master, and S30 retention)");
