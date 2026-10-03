#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DELIVERY_FILES, binding, sha256File, validateDeliveryInputs } from "./lib/delivery_integrity.mjs";
import { loadDeliveryProfile } from "./lib/delivery_profiles.mjs";
import { chapterFingerprint } from "./lib/render_fingerprint.mjs";
import { FINAL_WATCHTHROUGH_PASS, FINAL_WATCHTHROUGH_REVIEW, finalWatchthroughSheetPath } from "./lib/final_watchthrough.mjs";
import {writePackagingFixture} from "./lib/test_packaging_fixture.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {verifyDelivery, verifyFinalMedia} from "./p12_delivery.mjs";
import {finalizeEpisode} from "./p13_finalize.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("delivery-audio-qa-");
const fixtureSeries = FIXTURE_RANGE_LABEL.match(/^EP(\d)/)?.[1];
const ep = assertFixtureEpisode(`EP${fixtureSeries}04`, "exercise final delivery verification");
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value)); return file; };
write("production/EXECUTION_MAP.json", "{\"stages\":[]}");
write("build/config/delivery_profiles.json", JSON.parse(fs.readFileSync(path.join(process.cwd(), "build/config/delivery_profiles.json"), "utf8")));
const profileEntry = loadDeliveryProfile(root), profile = { ...profileEntry.profile, id: profileEntry.id, sha256: profileEntry.sha256 };
const finalRelative = `videos/${ep}/${ep}_FINAL.mp4`, chapterRelative = `videos/${ep}/chapters/ch01/render.mp4`, uploadRelative = `videos/${ep}/${ep}_UPLOAD_1440P.mp4`;
write(finalRelative, "final"); write("assets/TH_Converted.mp3", "source audio");
write(`videos/${ep}/chapters/ch01/input-audio.mp3`, "chapter audio"); write(`videos/${ep}/chapters/ch01/index.html`, "<main>audio qa fixture</main>");
write(chapterRelative, "chapter");
const inputFingerprint = chapterFingerprint(root, path.dirname(path.join(root, chapterRelative))), chapterSha = sha256File(root, chapterRelative);
write(`videos/${ep}/chapters/ch01/render_provenance.json`, { schemaVersion: 1, episode: ep, chapter: "ch01", outputSha256: chapterSha, inputFingerprint, fps: 30, deliveryProfile: { id: profile.id, sha256: profile.sha256 } });
const concatRelative = `build/concat_manifest_${ep}.json`;
write(concatRelative, { schemaVersion: 1, episode: ep, runId: "run", entries: [{ id: "ch01", file: chapterRelative, sha256: chapterSha, expectedSeconds: 60 }], orderedChapterIds: ["ch01"], totalExpectedSeconds: 60 });
write(DELIVERY_FILES.summary, "## SLICE — PASS\n## AUDIT — PASS\n## RENDER — PASS\n## VISUALQA — PASS\n## CONCAT — PASS\n## YTMETA — PASS\n");
write(DELIVERY_FILES.identity, { episode: ep, stage: "S25", stageRunnerName: "outer-supervisor-guarded-assembly", assemblyRunId: "run", classification: "fresh-final-pass", runSummary: binding(root, DELIVERY_FILES.summary) });
write(`build/semantic_qa/${ep}/review_sheet.json`, { episode: ep, producerRunId: "producer", sourceHashes: {}, frames: [] });
write(DELIVERY_FILES.semantic, { episode: ep, reviewSheetSha256: sha256File(root, `build/semantic_qa/${ep}/review_sheet.json`), reviewerRunId: "reviewer", verdicts: [] });
write(DELIVERY_FILES.visual, { episode: ep, status: "PASS", semanticEvidence: { passSha256: sha256File(root, DELIVERY_FILES.semantic) }, renderHashes: [{ file: chapterRelative, sha256: chapterSha }] });
write("assets/audio/music/music_manifest.json", { schemaVersion: 2, episode: ep, cues: [] });
write("assets/audio/sfx/generated_sfx_manifest.json", { schemaVersion: 2, episode: ep, cues: [] });
const finalSha = sha256File(root, `videos/${ep}/${ep}_FINAL.mp4`), musicSha = sha256File(root, "assets/audio/music/music_manifest.json"), sfxSha = sha256File(root, "assets/audio/sfx/generated_sfx_manifest.json");
const audioQa = write("build/audio_qa.json", { integratedLufs: -14, truePeakDbtp: -1.1, clipping: false });
const mix = write(`build/audio_mix_${ep}.json`, { schemaVersion: 1, episode: ep, outputSha256: finalSha, musicManifest: "assets/audio/music/music_manifest.json", musicManifestSha256: musicSha, sfxManifest: "assets/audio/sfx/generated_sfx_manifest.json", sfxManifestSha256: sfxSha, audioQa: { path: "build/audio_qa.json", sha256: sha256File(root, "build/audio_qa.json") }, files: [] });
const video = { codec_type: "video", codec_name: "h264", profile: "High", width: 1920, height: 1080, pix_fmt: "yuv420p", color_range: "tv", color_space: "bt709", color_primaries: "bt709", color_transfer: "bt709", avg_frame_rate: "30/1", r_frame_rate: "30/1", start_time: "0", duration: "60", nb_read_frames: "1800", bit_rate: "16000000" },
  audio = { codec_type: "audio", codec_name: "aac", profile: "LC", sample_rate: "48000", channels: 2, bit_rate: "320000", start_time: "0", duration: "60" },
  profileProbe = { format: { duration: "60", start_time: "0" }, video, audio },
  uploadProbe = { format: { duration: "60", start_time: "0" }, video: { ...video, width: 2560, height: 1440, bit_rate: "24000000" }, audio };
const sheetRelative = finalWatchthroughSheetPath(ep), frameRelative = `videos/${ep}/_final_watchthrough/ch01-001.png`;
write(frameRelative, "synthetic sampled pixels");
const sourceHashes = { [`videos/${ep}/${ep}_FINAL.mp4`]: finalSha }, sheet = { schemaVersion: 1, episode: ep, producerRunId: "sample-producer", finalRelative, finalSha256: finalSha, sourceHashes,
  samples: [{ beat: "ch01", narration: "A bridge counterweight transfers the load into its frame.", intent: { visual_intent: "Show the bridge mechanism" }, window: [0, 60], frames: [{ path: frameRelative, sha256: sha256File(root, frameRelative) }] }] };
write(sheetRelative, sheet); const sheetSha = sha256File(root, sheetRelative), reviewInputSha = "d".repeat(64);
write(FINAL_WATCHTHROUGH_REVIEW, { schemaVersion: 1, episode: ep, reviewerRunId: "independent-review", producerRunId: sheet.producerRunId, finalSha256: finalSha, reviewSheetSha256: sheetSha, sourceHashes, inputHashes: { ch01: reviewInputSha },
  verdicts: [{ beat: "ch01", frames: sheet.samples[0].frames, verdict: "PASS", narrationVisualMatch: true, textOverflow: false, observedNarration: "A bridge counterweight and frame are visible.",
    note: "shows: the counterweight beside the bridge | narration: the visible hardware supports the spoken mechanism | verdict because: the sampled final frame matches the described transfer", reviewInputSha256: reviewInputSha, authoredBy: { model: "synthetic-independent-reviewer" } }] });
const reviewSha = sha256File(root, FINAL_WATCHTHROUGH_REVIEW);
write(FINAL_WATCHTHROUGH_PASS, { schemaVersion: 1, episode: ep, status: "PASS", finalSha256: finalSha, producerRunId: sheet.producerRunId, reviewerRunId: "independent-review",
  reviewSheet: { path: sheetRelative, sha256: sheetSha }, review: { path: FINAL_WATCHTHROUGH_REVIEW, sha256: reviewSha }, sampleCount: sheet.samples.length, sourceHashes });
const passSha = sha256File(root, FINAL_WATCHTHROUGH_PASS);
write(uploadRelative, "synthetic 1440p upload master");
write(DELIVERY_FILES.media, { schemaVersion: 2, episode: ep, runId: "run", final: finalRelative, finalSha256: finalSha, durationSeconds: 60, concatManifest: concatRelative, concatManifestSha256: sha256File(root, concatRelative),
  audio: { mixAttestation: `build/audio_mix_${ep}.json`, mixAttestationSha256: sha256File(root, `build/audio_mix_${ep}.json`), musicManifest: "assets/audio/music/music_manifest.json", musicManifestSha256: musicSha, sfxManifest: "assets/audio/sfx/generated_sfx_manifest.json", sfxManifestSha256: sfxSha },
  deliveryProfile: { id: profile.id, path: profileEntry.path, sha256: profile.sha256 },
  finalFileQa: { schemaVersion: 1, status: "PASS", finalSha256: finalSha, profileSha256: profile.sha256,
    metrics: { ok: true, cadence: { constantFrameRate: true, packetFrameCount: 1800, expectedFrameCount: 1800 }, audioMetrics: { clipping: false, truePeakDbtp: -1.1 }, blackRunsSeconds: [], freezeRunsSeconds: [],
      probe: profileProbe, textOverflow: { status: "PASS", sampleCount: sheet.samples.length, finalSha256: finalSha, reviewSha256: reviewSha } },
    assetClosure: { manifest: concatRelative, manifestSha256: sha256File(root, concatRelative), chapterCount: 1,
      chapters: [{ id: "ch01", path: chapterRelative, sha256: chapterSha, inputFingerprint, fps: 30, width: 1920, height: 1080 }] },
    finalWatchthrough: { path: FINAL_WATCHTHROUGH_PASS, sha256: passSha, sampleCount: sheet.samples.length } },
  uploadMaster: { path: uploadRelative, sha256: sha256File(root, uploadRelative), bytes: fs.statSync(path.join(root, uploadRelative)).size, sourceSha256: finalSha, profileSha256: profile.sha256, videoBitRateKbps: 24000, probe: uploadProbe } });
const packagingFixture = writePackagingFixture({root, episode: ep, finalSha256: finalSha, durationSec: 60});
write(DELIVERY_FILES.metadata, packagingFixture.metadata);
write(DELIVERY_FILES.route, { episode: ep, assemblyRunId: "run", runSummary: binding(root, DELIVERY_FILES.summary), runSummaryIdentity: binding(root, DELIVERY_FILES.identity), classification: "fresh-final-pass", next: "S28" });
assert.doesNotThrow(() => validateDeliveryInputs(root, ep));
const currentMedia = verifyFinalMedia({root, episode: ep});
assert.equal(currentMedia.final.sha256, finalSha, "P12 verifies exact final media identity");
const verification = verifyDelivery({root, episode: ep});
assert.equal(verification.status, "delivery-verified", "P12 writes current delivery verification");
const finalized = finalizeEpisode({root, verification});
assert.equal(finalized.completion.status, "production-delivery-complete", "P13 records completion after revalidating S28");
assert.equal(finalized.retentionReceipt.retainedArtifacts[0].sha256, finalSha, "retention receipt preserves the delivered final hash");
assert.equal(fs.existsSync(path.join(root, finalRelative)), true, "finalization leaves delivered video intact");
fs.writeFileSync(audioQa, JSON.stringify({ integratedLufs: -9, truePeakDbtp: -1, clipping: false }));
const refreshedMix = JSON.parse(fs.readFileSync(mix, "utf8"));
refreshedMix.audioQa.sha256 = sha256File(root, "build/audio_qa.json");
fs.writeFileSync(mix, JSON.stringify(refreshedMix));
const refreshedMedia = JSON.parse(fs.readFileSync(path.join(root, DELIVERY_FILES.media), "utf8"));
refreshedMedia.audio.mixAttestationSha256 = sha256File(root, `build/audio_mix_${ep}.json`);
fs.writeFileSync(path.join(root, DELIVERY_FILES.media), JSON.stringify(refreshedMedia));
assert.throws(() => validateDeliveryInputs(root, ep), error => error.code === "audio-qa-loudness");
removeTempDirSafe(root);
console.log("test_delivery_integrity_audio_qa: PASS");
