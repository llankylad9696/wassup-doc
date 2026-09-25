import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildAudioMixPlan, buildAudioStemPlan } from "./lib/audio_timeline.mjs";
import { buildDisputePacket, buildSourcesCreditsSection } from "./lib/clip_credits.mjs";
import { collectStoryboardClipUse } from "./lib/clip_credit_binding.mjs";
import { prepareEpisodeIntake } from "./lib/episode_intake.mjs";
import { loadVoMasterPolicy } from "./lib/vo_master.mjs";
import { buildSotMixCues, buildSotRenderWindows, buildSotStoryboardBeats, readSotManifest } from "./lib/sot_phase_b.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "sot-phase-b-"));
const put = (base, relative, value) => { const file = path.join(base, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); return file; };
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const validAudio = value => { const data=Buffer.alloc(8000);Buffer.from(String(value)).copy(data);const header=Buffer.alloc(44);header.write("RIFF",0);header.writeUInt32LE(36+data.length,4);header.write("WAVE",8);header.write("fmt ",12);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(8000,24);header.writeUInt32LE(16000,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write("data",36);header.writeUInt32LE(data.length,40);return Buffer.concat([header,data]); };
try {
  const episode = ["EP", "998"].join(""), jobDir = path.join(root, "production", "jobs", "fixture-sot-job");
  const audioSource = put(jobDir, "narration.mp3", validAudio("fixture episode narration"));
  const scriptSource = put(jobDir, "script.md", `The official says the order was signed before noon. ${"This is fixture narration text for the authorized intake route. ".repeat(20)}`);
  put(jobDir, "media/hearing-audio.wav", validAudio("fixture audio bytes"));
  const videoFile = put(jobDir, "media/court-video.mp4", "fixture video bytes");
  put(root, "build/config/sot_policy.json", JSON.stringify({ schemaVersion: 1, trueCrime: { rejectIdentifiableMinors: true }, defaultMix: { duckMusicDb: -18, ambienceDb: -30, fadeInMs: 80, fadeOutMs: 120 } }));
  const clips = [
    { id: "sot-audio", file: "media/hearing-audio.wav", mediaType: "audio", sourceUrl: "https://example.org/hearing", sourceTitle: "Council hearing audio", sourceOwner: "City Council", sourceStartSec: 120, sourceEndSec: 124, sourceLengthSec: 900, localFileStartSec: 0, rightsBasis: "creator-permission", rightsEvidence: "City Council granted permission for this statement excerpt.", attributionLine: "Source: City Council", startSec: 2, endSec: 6, speakerRole: "official", transcript: "The order was signed before noon.", narrationQuote: "The official says the order was signed before noon.", audioMode: "separate-source" },
    { id: "sot-video", file: "media/court-video.mp4", mediaType: "video", sourceUrl: "https://example.org/court-video", sourceTitle: "Court hearing video", sourceOwner: "Court Media Office", sourceStartSec: 200, sourceEndSec: 203, sourceLengthSec: 1800, localFileStartSec: 0, rightsBasis: "creator-permission", rightsEvidence: "The court media office granted reuse permission.", attributionLine: "Source: Court Media Office", startSec: 6, endSec: 9, speakerRole: "official", transcript: "The court enters the order into the record.", narrationQuote: "The court enters the order into the record.", audioMode: "baked-in-narration" },
  ];
  const sotInput = put(jobDir, "sot.json", JSON.stringify({ schemaVersion: 1, episode, clips }));
  put(jobDir, "job.json", JSON.stringify({ jobId: "fixture-sot-job", episode, inputs: { audio: "narration.mp3", script: "script.md", sot: "sot.json" } }));
  put(root, `production/reservations/${episode}/reservation.json`, JSON.stringify({ episode, jobId: "fixture-sot-job" }));
  const intake = prepareEpisodeIntake({ root, episode, audioSource, scriptSource, sotSource: sotInput, channel: "fixture", supervisor: { jobId: "fixture-sot-job", sourceAudio: "narration.mp3", sourceScript: "script.md", sourceSot: "sot.json", engineIdentity: "fixture-engine" } });
  assert.equal(intake.record.inputs.sot.clipFiles.length, 2);
  assert.equal(intake.record.inputs.sot.file, `scripts/${episode}/sot.json`);
  const staged = { clips: intake.record.inputs.sot.clipFiles };
  const binding = readSotManifest(root, episode);
  assert.equal(binding.document.clips[0].fileSha256, sha(path.join(root, staged.clips[0].file)));
  const stagedAudioFile = path.join(root, staged.clips[0].file);

  const beats = buildSotStoryboardBeats(binding.document, { root, episode });
  assert.equal(beats[0].visualMode, "quote-card");
  assert.equal(beats[0].audioMode, "separate-source");
  assert.equal(beats[1].visualMode, "source-footage");
  const windows = buildSotRenderWindows(beats, { chapterStartSec: 0, chapterEndSec: 10 });
  assert.deepEqual(windows.map(row => [row.startSec, row.endSec]), [[2, 6], [6, 9]]);
  assert.equal(windows[1].muted, true);
  assert.equal(windows[1].credit, "Source: Court Media Office");
  assert.equal(windows[1].creditOverlay.requiredForEntireClip, true);

  const storyboard = { episode, durationSec: 10, beats: [{ id: "body", timelineStartSec: 0, timelineEndSec: 10 }], audioAllocations: [], sotBeats: beats, clipUseDecisions: beats };
  const bound = collectStoryboardClipUse({ storyboard });
  assert.equal(bound.records.length, 2);
  const audioCues = buildSotMixCues(binding.document, { root, episode, durationSec: 10 });
  assert.equal(audioCues.length, 1, "baked-in SOT audio is not mixed twice");

  const musicFile = put(root, "fixture/music.wav", validAudio("music bytes"));
  const ambienceFile = put(root, "fixture/ambience.wav", validAudio("ambience bytes"));
  const timeline = { files: [{ path: musicFile }], cues: [{ mode: "owned-library", startSec: 0, endSec: 10, inputIndex: 1, duckDb: -20, integratedLufs: -20, mix: { fadeInSec: 0.2, fadeOutSec: 0.2 } }] };
  const ambience = { files: [{ path: ambienceFile }], cues: [{ startSec: 0, endSec: 10, levelDb: -30 }] };
  const mixPlan = buildAudioMixPlan(timeline, { files: [], cues: [] }, ambience, { voiceClips: audioCues, root, voPolicy: loadVoMasterPolicy(projectRoot) });
  assert.deepEqual(mixPlan.inputs, [musicFile, ambienceFile, stagedAudioFile]);
  assert.match(mixPlan.filterComplex, /\[3:a\].*\[sot_voice_0\]/);
  assert.match(mixPlan.filterComplex, /between\(t\\,2\.000\\,6\.000\)/);
  assert.match(mixPlan.filterComplex, /sot_voice_0/);
  assert.match(mixPlan.filterComplex, /\[bed_pre\]\[vo_key_bed\]sidechaincompress/);
  const ffmpeg = process.env.FFMPEG_PATH || path.join(projectRoot, "node_modules", "ffmpeg-static", "ffmpeg.exe");
  const ffprobe = process.env.FFPROBE_PATH || path.join(projectRoot, "node_modules", "ffprobe-static", "bin", "win32", process.arch === "ia32" ? "ia32" : "x64", "ffprobe.exe");
  const baseVideo = path.join(root, "fixture", "base.mp4"), mixedVideo = path.join(root, "fixture", "sot-mixed.mp4");
  const generatedBase = spawnSync(ffmpeg, ["-y", "-f", "lavfi", "-i", "color=c=black:s=320x180:d=10", "-f", "lavfi", "-i", "sine=frequency=220:duration=10", "-shortest", "-c:v", "libx264", "-c:a", "aac", baseVideo], { encoding: "utf8" });
  assert.equal(generatedBase.status, 0, generatedBase.stderr);
  const mixArgs = ["-y", "-i", baseVideo];
  for (const file of mixPlan.inputs) mixArgs.push("-stream_loop", "-1", "-i", file);
  mixArgs.push("-filter_complex", mixPlan.filterComplex, "-map", "0:v", "-map", mixPlan.outputLabel, "-c:v", "copy", "-c:a", "aac", "-t", "10", mixedVideo);
  const renderedSotMix = spawnSync(ffmpeg, mixArgs, { encoding: "utf8" });
  assert.equal(renderedSotMix.status, 0, renderedSotMix.stderr);
  const renderedDuration = Number(spawnSync(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mixedVideo], { encoding: "utf8" }).stdout.trim());
  assert(Math.abs(renderedDuration - 10) < 0.2, `fixture SOT audio mix preserves the 10s video duration (${renderedDuration})`);
  const stemPlan = buildAudioStemPlan(timeline, { files: [], cues: [] }, ambience, { durationSec: 10, voiceClips: audioCues, root, voPolicy: loadVoMasterPolicy(projectRoot) });
  assert.deepEqual(stemPlan.inputs, [musicFile, ambienceFile, stagedAudioFile]);
  assert.match(stemPlan.filterComplex, /\[vo_stem\]/);

  const sourceCredits = buildSourcesCreditsSection(bound.records);
  assert.match(sourceCredits, /Sources & credits/);
  assert.match(sourceCredits, /Council hearing audio/);
  const packet = buildDisputePacket({ episode, records: bound.records });
  assert.equal(packet.json.clips.length, 2);
  assert.equal(packet.json.clips[0].source.inSec, 120);
  assert.equal(packet.json.clips[0].localMedia.file, staged.clips[0].file);
  assert.match(packet.markdown, /Source: City Council/);
  console.log("SOT phase B fixture episode flow passed");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
