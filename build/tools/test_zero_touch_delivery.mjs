#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {DELIVERY_FILES, assertNoDuplicateJsonKeys, atomicJson, binding, classifyRunSummary, readJson, sha256File, validateClose, validateDeliveryInputs, validateFinalization} from "./lib/delivery_integrity.mjs";
import {loadDeliveryProfile} from "./lib/delivery_profiles.mjs";
import {createFinalWatchthroughSheet} from "./lib/final_watchthrough_extraction.mjs";
import {FINAL_WATCHTHROUGH_PASS, FINAL_WATCHTHROUGH_REVIEW, finalWatchthroughSheetPath} from "./lib/final_watchthrough.mjs";
import {purgeTransientEpisodeMedia, readEpisodeMediaPurgeReceipt} from "./lib/episode_media_retention.mjs";
import {writeClearAuthorization} from "./lib/episode_clear_gate.mjs";
import {chapterFingerprint} from "./lib/render_fingerprint.mjs";
import {writePackagingFixture} from "./lib/test_packaging_fixture.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."),
  ep = `EP${String((process.pid % 800) + 100).padStart(3, "0")}`,
  wrongEpisode = `EP${String(((process.pid + 1) % 800) + 100).padStart(3, "0")}`,
  tmp = makeTestTempDir("tqp-delivery-");
const shaBytes = value => crypto.createHash("sha256").update(value).digest("hex");
const write = (relative, value) => {
  const file = path.join(tmp, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" || Buffer.isBuffer(value) ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const expectFail = (fn, label) => assert.throws(fn, undefined, label);
const summary = `# Run Summary â€” ${ep}\n\n## SLICE â€” PASS\n## AUDIT â€” PASS\n## RENDER â€” PASS\n## VISUALQA â€” PASS\n## CONCAT â€” PASS\n## YTMETA â€” PASS\n`;

function fixture({semanticFail = false, visualFail = false, metaMismatch = false, wrongSummaryEpisode = false, wrongRun = false} = {}) {
  removeTempDirSafe(tmp);
  fs.mkdirSync(tmp, {recursive: true});
  write("build/config/delivery_profiles.json", JSON.parse(fs.readFileSync(path.join(root, "build/config/delivery_profiles.json"), "utf8")));
  write("production/EXECUTION_MAP.json", {stages: []});
  const profileEntry = loadDeliveryProfile(tmp), profile = {...profileEntry.profile, id: profileEntry.id, sha256: profileEntry.sha256};
  const finalRelative = `videos/${ep}/${ep}_FINAL.mp4`, finalFile = write(finalRelative, "synthetic-final-bytes"), finalSha = sha256File(tmp, finalRelative),
    chapterId = "ch01", chapterRelative = `videos/${ep}/chapters/${chapterId}/render.mp4`, chapterFile = write(chapterRelative, "synthetic-chapter-render");
  write("assets/TH_Converted.mp3", "synthetic-source-audio");
  write(`videos/${ep}/chapters/${chapterId}/input-audio.mp3`, "synthetic-chapter-slice");
  write(`videos/${ep}/chapters/${chapterId}/index.html`, "<main>synthetic chapter</main>");
  const renderInputFingerprint = chapterFingerprint(tmp, path.dirname(chapterFile));
  write(`videos/${ep}/chapters/${chapterId}/render_provenance.json`, {schemaVersion: 1, episode: ep, chapter: chapterId, outputSha256: sha256File(tmp, chapterRelative),
    inputFingerprint: renderInputFingerprint, fps: 30, deliveryProfile: {id: profileEntry.id, sha256: profileEntry.sha256}});
  write(DELIVERY_FILES.summary, summary);
  write(DELIVERY_FILES.identity, {schemaVersion: 2, episode: wrongSummaryEpisode ? wrongEpisode : ep, stage: "S25", stageRunnerName: "outer-supervisor-guarded-assembly",
    assemblyRunId: wrongRun ? "other-run" : "s25-run", classification: "fresh-final-pass", runSummary: binding(tmp, DELIVERY_FILES.summary)});
  const semanticSheetFile = `build/semantic_qa/${ep}/review_sheet.json`, semanticFrame = `build/semantic_qa/${ep}/frame-turn.png`;
  write(semanticFrame, Buffer.alloc(128, 3));
  write(semanticSheetFile, {schemaVersion: 3, episode: ep, producerRunId: "semantic-producer-run", sourceHashes: {},
    frames: [{beat: "turn", frame: semanticFrame, frameSha256: sha256File(tmp, semanticFrame), window: [0, 1], scriptBeatId: "spoken-turn", intent: {visual_intent: "Show the bridge mechanism"}}]});
  write(DELIVERY_FILES.semantic, {schemaVersion: 3, episode: ep, reviewSheetSha256: sha256File(tmp, semanticSheetFile), reviewerRunId: "semantic-review-run",
    verdicts: [{beat: "turn", verdict: semanticFail ? "FAIL" : "PASS", frame: semanticFrame, frameSha256: sha256File(tmp, semanticFrame)}]});
  write(DELIVERY_FILES.visual, {episode: ep, status: visualFail ? "FAIL" : "PASS", semanticEvidence: {passSha256: sha256File(tmp, DELIVERY_FILES.semantic)},
    renderHashes: [{file: chapterRelative, sha256: sha256File(tmp, chapterRelative)}]});
  write("assets/audio/music/music_manifest.json", {schemaVersion: 2, episode: ep, cues: [{id: "silence", mode: "silence", startSec: 0, endSec: 60, status: "intentional-silence"}]});
  write("assets/audio/sfx/generated_sfx_manifest.json", {schemaVersion: 2, episode: ep, cues: []});
  const musicSha = sha256File(tmp, "assets/audio/music/music_manifest.json"), sfxSha = sha256File(tmp, "assets/audio/sfx/generated_sfx_manifest.json");
  write(`build/audio_mix_${ep}.json`, {schemaVersion: 1, episode: ep, outputSha256: finalSha, musicManifest: "assets/audio/music/music_manifest.json", musicManifestSha256: musicSha,
    sfxManifest: "assets/audio/sfx/generated_sfx_manifest.json", sfxManifestSha256: sfxSha, files: []});
  const audioMixRelative = `build/audio_mix_${ep}.json`, audioMixSha = sha256File(tmp, audioMixRelative);
  const packagingFixture = writePackagingFixture({root: tmp, episode: ep, finalSha256: finalSha, durationSec: 60});
  write(DELIVERY_FILES.metadata, {...packagingFixture.metadata, finalSha256: metaMismatch ? "0".repeat(64) : finalSha});
  const uploadRelative = `videos/${ep}/${ep}_UPLOAD_1440P.mp4`, uploadFile = write(uploadRelative, "synthetic-upload-master"), uploadSha = sha256File(tmp, uploadRelative),
    video1080 = {codec_type: "video", codec_name: "h264", profile: "High", width: 1920, height: 1080, pix_fmt: "yuv420p", color_range: "tv", color_space: "bt709", color_primaries: "bt709", color_transfer: "bt709", avg_frame_rate: "30/1", r_frame_rate: "30/1", start_time: "0", duration: "60", nb_read_frames: "1800", bit_rate: "16000000"},
    audio = {codec_type: "audio", codec_name: "aac", profile: "LC", sample_rate: "48000", channels: 2, bit_rate: "320000", start_time: "0", duration: "60"},
    uploadProbe = {format: {duration: "60", start_time: "0"}, video: {...video1080, width: 2560, height: 1440, bit_rate: "24000000"}, audio};
  const concatRelative = `build/concat_manifest_${ep}.json`;
  write(concatRelative, {schemaVersion: 1, episode: ep, runId: "s25-run", entries: [{id: chapterId, file: chapterRelative, sha256: sha256File(tmp, chapterRelative), expectedSeconds: 60}],
    orderedChapterIds: [chapterId], totalExpectedSeconds: 60});
  const finalWatchthroughSheetRelative = finalWatchthroughSheetPath(ep), storyboardRelative = "build/storyboard/final.json", scriptBeatsRelative = `scripts/${ep}/beats.json`;
  const storyboard = {beats: [{id: "turn", scriptBeatId: "spoken-turn"}]}, scriptBeats = [{id: "spoken-turn", narration: "The counterweight transfers the load into the bridge frame."}];
  write(storyboardRelative, storyboard); write(scriptBeatsRelative, scriptBeats);
  const finalSheet = createFinalWatchthroughSheet({root: tmp, episode: ep, producerRunId: "final-sample-producer", finalRelative,
    semanticRelative: semanticSheetFile, semanticSheet: readJson(tmp, semanticSheetFile), storyboardRelative, storyboard, scriptBeatsRelative, scriptBeats,
    probeFinal: () => 60, extractFrame: ({output}) => write(path.relative(tmp, output), Buffer.alloc(128, 7))});
  write(finalWatchthroughSheetRelative, finalSheet);
  const finalReviewFile = FINAL_WATCHTHROUGH_REVIEW, finalReviewSheetSha = sha256File(tmp, finalWatchthroughSheetRelative), sample = finalSheet.samples[0], inputSha = "d".repeat(64);
  write(finalReviewFile, {schemaVersion: 1, episode: ep, reviewerRunId: "independent-final-review", producerRunId: finalSheet.producerRunId, finalSha256: finalSha,
    reviewSheetSha256: finalReviewSheetSha, sourceHashes: finalSheet.sourceHashes, inputHashes: {[sample.beat]: inputSha},
    verdicts: [{beat: sample.beat, frames: sample.frames, verdict: "PASS", narrationVisualMatch: true, textOverflow: false,
      observedNarration: "A counterweight hangs beside a bridge frame.", note: "shows: the counterweight and bridge | narration: the hardware matches the load transfer | verdict because: the sampled final frames show the described mechanism",
      reviewInputSha256: inputSha, authoredBy: {model: "synthetic-independent-vision-reviewer"}}]});
  const finalReviewSha = sha256File(tmp, finalReviewFile);
  write(FINAL_WATCHTHROUGH_PASS, {schemaVersion: 1, episode: ep, status: "PASS", finalSha256: finalSha, producerRunId: finalSheet.producerRunId, reviewerRunId: "independent-final-review",
    reviewSheet: {path: finalWatchthroughSheetRelative, sha256: finalReviewSheetSha}, review: {path: finalReviewFile, sha256: finalReviewSha}, sampleCount: finalSheet.samples.length,
    sourceHashes: finalSheet.sourceHashes});
  const passSha = sha256File(tmp, FINAL_WATCHTHROUGH_PASS), profileProbe = {format: {duration: "60", start_time: "0"}, video: video1080, audio};
  write(DELIVERY_FILES.media, {schemaVersion: 2, episode: ep, runId: "s25-run", final: finalRelative, finalSha256: finalSha, durationSeconds: 60,
    concatManifest: concatRelative, concatManifestSha256: sha256File(tmp, concatRelative),
    audio: {mixAttestation: audioMixRelative, mixAttestationSha256: audioMixSha, musicManifest: "assets/audio/music/music_manifest.json", musicManifestSha256: musicSha,
      sfxManifest: "assets/audio/sfx/generated_sfx_manifest.json", sfxManifestSha256: sfxSha},
    deliveryProfile: {id: profileEntry.id, path: profileEntry.path, sha256: profileEntry.sha256},
    finalFileQa: {schemaVersion: 1, status: "PASS", finalSha256: finalSha, profileSha256: profileEntry.sha256,
      metrics: {ok: true, cadence: {constantFrameRate: true, packetFrameCount: 1800, expectedFrameCount: 1800}, audioMetrics: {clipping: false, truePeakDbtp: -2},
        blackRunsSeconds: [], freezeRunsSeconds: [], probe: {format: profileProbe.format, video: profileProbe.video, audio: profileProbe.audio},
        textOverflow: {status: "PASS", source: "synthetic-sampled-pixel-review", sampleCount: finalSheet.samples.length, finalSha256: finalSha, reviewSha256: finalReviewSha}},
      assetClosure: {manifest: concatRelative, manifestSha256: sha256File(tmp, concatRelative), chapterCount: 1,
        chapters: [{id: chapterId, path: chapterRelative, sha256: sha256File(tmp, chapterRelative), inputFingerprint: renderInputFingerprint, fps: 30, width: 1920, height: 1080}]},
      finalWatchthrough: {path: FINAL_WATCHTHROUGH_PASS, sha256: passSha, reviewSheet: {path: finalWatchthroughSheetRelative, sha256: finalReviewSheetSha}, review: {path: finalReviewFile, sha256: finalReviewSha}, sampleCount: finalSheet.samples.length}},
    uploadMaster: {path: uploadRelative, sha256: uploadSha, bytes: fs.statSync(uploadFile).size, sourceSha256: finalSha, profileSha256: profileEntry.sha256, videoBitRateKbps: 24000, probe: uploadProbe}});
  write(DELIVERY_FILES.route, {schemaVersion: 2, episode: ep, assemblyRunId: "s25-run", runSummary: binding(tmp, DELIVERY_FILES.summary),
    runSummaryIdentity: binding(tmp, DELIVERY_FILES.identity), classification: "fresh-final-pass", next: "S28"});
  return {finalRelative, finalSha, chapterRelative, semanticSheetFile, uploadRelative, profile};
}

function makeVerification() {
  const c = validateDeliveryInputs(tmp, ep),
    v = {schemaVersion: 3, episode: ep, status: "delivery-verified", assemblyRunId: c.routed.identity.assemblyRunId,
      route: binding(tmp, DELIVERY_FILES.route), runSummary: binding(tmp, DELIVERY_FILES.summary), runSummaryIdentity: binding(tmp, DELIVERY_FILES.identity),
      finalMediaPass: binding(tmp, DELIVERY_FILES.media), semanticQa: {...binding(tmp, DELIVERY_FILES.semantic), reviewSheet: binding(tmp, c.semantic.sheetFile)},
      visualQa: binding(tmp, DELIVERY_FILES.visual), metadata: binding(tmp, DELIVERY_FILES.metadata), uploadMaster: binding(tmp, c.uploadMaster.path),
      finalWatchthrough: {pass: binding(tmp, FINAL_WATCHTHROUGH_PASS), reviewSheet: binding(tmp, c.watchthrough.sheetRelative), review: binding(tmp, FINAL_WATCHTHROUGH_REVIEW)}, packaging: c.packaging,
      final: {path: c.final, sha256: c.media.finalSha256}, executionMap: binding(tmp, DELIVERY_FILES.map)};
  atomicJson(tmp, DELIVERY_FILES.verification, v); return v;
}
function makeComplete() {
  const v = validateFinalization(tmp, ep), c = {schemaVersion: 3, episode: ep, status: "production-delivery-complete", assemblyRunId: v.assemblyRunId,
    deliveryVerification: binding(tmp, DELIVERY_FILES.verification), route: v.route, runSummary: v.runSummary, runSummaryIdentity: v.runSummaryIdentity,
    finalMediaPass: v.finalMediaPass, semanticQa: v.semanticQa, visualQa: v.visualQa, metadata: v.metadata, uploadMaster: v.uploadMaster,
    finalWatchthrough: v.finalWatchthrough, packaging: v.packaging, final: v.final, executionMap: v.executionMap};
  atomicJson(tmp, DELIVERY_FILES.complete, c);
}

try {
  fixture();
  fs.mkdirSync(path.join(tmp, "build"), {recursive: true});
  fs.writeFileSync(path.join(tmp, "build/bom.json"), `\uFEFF{"episode":"${ep}"}`);
  assert.deepEqual(readJson(tmp, "build/bom.json"), {episode: ep}, "delivery JSON reader accepts UTF-8 BOM via the shared helper");
  assert.deepEqual(classifyRunSummary("producer=SEMANTIC_REVIEW"), {classification: "semantic-review-required", next: "S27"});
  assert.deepEqual(classifyRunSummary("**STOPPED EARLY**\nproducer=RENDER"), {classification: "failed-producer", next: "repair-producing-artifact-then-S25", producer: "RENDER"});
  assert.deepEqual(classifyRunSummary(summary), {classification: "fresh-final-pass", next: "S28"});
  {
    const realRename = fs.renameSync; let retries = 0;
    fs.renameSync = (...args) => { if (retries++ < 2) throw Object.assign(new Error("transient Windows destination lock"), {code: "EPERM"}); return realRename(...args); };
    try { atomicJson(tmp, "build/atomic-retry.json", {status: "written"}); } finally { fs.renameSync = realRename; }
    assert.equal(retries, 3, "S28-S30 writer retries transient rename locks");
    assert.deepEqual(readJson(tmp, "build/atomic-retry.json"), {status: "written"}, "atomic delivery JSON is published after retry");
  }
  fixture({wrongSummaryEpisode: true}); expectFail(() => validateDeliveryInputs(tmp, ep), "wrong-episode RUN_SUMMARY identity rejected");
  fixture({wrongRun: true}); expectFail(() => validateDeliveryInputs(tmp, ep), "wrong assembly-run route rejected");
  fixture(); assert.doesNotThrow(() => validateDeliveryInputs(tmp, ep), "complete current S28 fixture passes");
  fixture(); write(`videos/${ep}/rights/rights_packet.json`, {schemaVersion: 1, episode: ep, clips: [{id: "unbound"}]}); expectFail(() => validateDeliveryInputs(tmp, ep), "rights packet stale hash rejected");
  fixture({semanticFail: true}); expectFail(() => validateDeliveryInputs(tmp, ep), "semantic QA FAIL rejected");
  fixture(); write(`build/semantic_qa/${ep}/review_sheet.json`, {episode: ep, producerRunId: "changed", sourceHashes: {}, frames: []}); expectFail(() => validateDeliveryInputs(tmp, ep), "semantic stale binding rejected");
  fixture({visualFail: true}); expectFail(() => validateDeliveryInputs(tmp, ep), "visual QA FAIL rejected");
  fixture(); write(`videos/${ep}/chapters/ch01/render.mp4`, "changed"); expectFail(() => validateDeliveryInputs(tmp, ep), "visual stale render rejected");
  fixture({metaMismatch: true}); expectFail(() => validateDeliveryInputs(tmp, ep), "metadata/final mismatch rejected");
  fixture(); write(`videos/${ep}/${ep}_FINAL.mp4`, "changed"); expectFail(() => validateDeliveryInputs(tmp, ep), "final MP4 wrong hash rejected");
  for (const target of [DELIVERY_FILES.summary, DELIVERY_FILES.route, DELIVERY_FILES.semantic, DELIVERY_FILES.visual, DELIVERY_FILES.metadata, DELIVERY_FILES.media,
    `build/audio_mix_${ep}.json`, "assets/audio/music/music_manifest.json", "assets/audio/sfx/generated_sfx_manifest.json", `videos/${ep}/${ep}_FINAL.mp4`, `videos/${ep}/${ep}_UPLOAD_1440P.mp4`]) {
    fixture(); makeVerification(); assert.doesNotThrow(() => validateFinalization(tmp, ep), "valid S29 fixture finalizes");
    fs.appendFileSync(path.join(tmp, target), "\nmutation"); expectFail(() => validateFinalization(tmp, ep), `S29 rejects mutation of ${target}`);
  }
  for (const target of [`videos/${ep}/rights/rights_packet.json`, `videos/${ep}/rights/rights_packet.md`]) {
    fixture(); makeVerification(); fs.appendFileSync(path.join(tmp, target), "\nmutation"); expectFail(() => validateFinalization(tmp, ep), `S29 rejects mutation of ${target}`);
  }
  fixture(); makeVerification(); makeComplete(); assert.doesNotThrow(() => validateClose(tmp, ep), "valid S29 fixture closes at S30");
  for (const target of [`videos/${ep}/${ep}_FINAL.mp4`, DELIVERY_FILES.metadata]) {
    fixture(); makeVerification(); makeComplete(); fs.appendFileSync(path.join(tmp, target), "\nmutation"); expectFail(() => validateClose(tmp, ep), `S30 rejects mutation of ${target}`);
  }
  for (const target of [`videos/${ep}/rights/rights_packet.json`, `videos/${ep}/rights/rights_packet.md`]) {
    fixture(); makeVerification(); makeComplete(); fs.appendFileSync(path.join(tmp, target), "\nmutation"); expectFail(() => validateClose(tmp, ep), `S30 rejects mutation of ${target}`);
  }
  assert.doesNotThrow(() => assertNoDuplicateJsonKeys(fs.readFileSync(path.join(root, "production/EXECUTION_MAP.json"), "utf8"), "EXECUTION_MAP"));
  expectFail(() => assertNoDuplicateJsonKeys('{"evidence":1,"evidence":2}', "fixture"), "duplicate evidence key rejected before JSON.parse could hide it");
  fixture(); makeVerification(); makeComplete(); const before = fs.readdirSync(tmp, {recursive: true}).sort(); validateClose(tmp, ep); const after = fs.readdirSync(tmp, {recursive: true}).sort();
  assert.deepEqual(after, before, "S30 validation itself deletes nothing");
  const complete = readJson(tmp, DELIVERY_FILES.complete);
  assert.throws(() => purgeTransientEpisodeMedia({root: tmp, episode: ep, completion: complete}), /NOT_AUTHORIZED/, "unconfirmed S30 cleanup retains media");
  writeClearAuthorization({root: tmp, episode: ep, statement: `I confirm ${ep} is safe to clear`});
  const purge = purgeTransientEpisodeMedia({root: tmp, episode: ep, completion: complete}), receipt = readEpisodeMediaPurgeReceipt({root: tmp, episode: ep});
  assert.equal(purge.status, "PURGED", "S30 deletes only transient media after the verified completion chain");
  assert.equal(fs.existsSync(path.join(tmp, complete.uploadMaster.path)), false, "S30 removes the hash-bound upload master");
  assert.equal(fs.existsSync(path.join(tmp, complete.final.path)), true, "S30 keeps the 1080p final master");
  assert.doesNotThrow(() => validateClose(tmp, ep, {purgeReceipt: receipt}), "S30 can validate and resume from its hash-bound purge receipt");
  const capability = spawnSync(process.execPath, ["--input-type=module", "-e", `import {pinGateManifest} from ${JSON.stringify(new URL("./lib/gate_integrity.mjs", import.meta.url).href)}; pinGateManifest({reapprove:true});`],
    {cwd: tmp, env: {...process.env, PIPELINE_STAGE_CAPABILITY: "outer-supervisor-capability", STAGE_RUN_ID: "x", PRODUCTION_AGENT: "codex"}});
  assert.notEqual(capability.status, 0, "outer-supervisor capability cannot pin/reapprove gates or mint reset authority");
  const hostileEnv = {...process.env, PIPELINE_STAGE_CAPABILITY: "outer-supervisor-capability", STAGE_RUN_ID: "x", PIPELINE_RESET_TOKEN: "outer-supervisor-capability", PRODUCTION_AGENT: "codex"};
  const accept = spawnSync(process.execPath, [path.join(root, "build/tools/final_acceptance.mjs"), ep, "--mark-pass", "--confirmation", "FINAL RENDER PASSES"], {cwd: tmp, env: hostileEnv});
  assert.notEqual(accept.status, 0, "outer-supervisor capability cannot authorize final acceptance as the user");
  const reset = spawnSync(process.execPath, [path.join(root, "build/tools/reset_episode.mjs"), ep, "--dry"], {cwd: tmp, env: hostileEnv});
  assert.notEqual(reset.status, 0, "outer-supervisor capability cannot invoke reset as the user");
} finally {
  removeTempDirSafe(tmp);
}
console.log("test_zero_touch_delivery: PASS (synthetic S26-S30 profile, QA, upload-master, and integrity coverage)");
