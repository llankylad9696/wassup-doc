#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {FIXTURE_EPISODE_RE} from "./lib/fixture_episode.mjs";
import {
  NARRATION_ALIGNMENT_ARTIFACT_TYPE,
  NARRATION_ALIGNMENT_SCHEMA_VERSION,
  NARRATION_ALIGNMENT_VALIDATOR_ID,
  adaptRetainedS05,
  assertNarrationTimingSource,
  loadNarrationTimingSource,
  readRetainedS05,
  validateNarrationAlignment,
  writeNarrationAlignmentArtifact,
} from "./lib/narration_alignment.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("narration-alignment-");
const episodeId = `EP9${String(Date.now()%100).padStart(2,"0")}`;
assert.match(episodeId,FIXTURE_EPISODE_RE);
const audioFile = path.join(root, "assets", "voice.mp3");
fs.mkdirSync(path.dirname(audioFile), {recursive: true});
fs.writeFileSync(audioFile, "fixture audio bytes");
const audioHash = crypto.createHash("sha256").update(fs.readFileSync(audioFile)).digest("hex");
const engineCommit = "b".repeat(40);
const transcript = {
  text: "First word.",
  audioSha256: audioHash,
  audioDurationMs: 1200,
  sampleRateHz: 48000,
  audioFile: "assets/voice.mp3",
  segments: [{
    id: 0,
    words: [
      {word: " First", text: "First", start: 0, startMs: 0, end: 0.4, endMs: 400, confidence: 0.98},
      {word: " word.", start: 0.5, end: 0.9, confidence: 0.96},
    ],
  }],
};
const audio = {sha256: audioHash, durationMs: 1200, sampleRateHz: 48000};
const chapters = [{chapterId: "opening", startMs: 0, endMs: 900, startWordId: "w-000001", endWordId: "w-000002"}];
const transcriptPath = path.join(root, "videos", episodeId, "build", "transcript", "audio.json");
fs.mkdirSync(path.dirname(transcriptPath), {recursive: true});
fs.writeFileSync(transcriptPath, `${JSON.stringify(transcript, null, 2)}\n`);
fs.mkdirSync(path.join(root,"build","intake"),{recursive:true});
fs.writeFileSync(path.join(root,"build","intake","current_input_binding.json"),JSON.stringify({episode:episodeId,jobId:"fixture-job",audio:{path:"assets/voice.mp3",sha256:audioHash}}));
fs.writeFileSync(path.join(root,"build","intake",`${episodeId}.json`),JSON.stringify({inputs:{audio:{file:"assets/voice.mp3",durationMs:1200}}}));

try {
  const artifact = adaptRetainedS05({transcript, audio, chapters, episodeId, engineCommit});
  const retained = readRetainedS05({root, episode: episodeId});
  assert.equal(retained.audio.sha256, audioHash);
  assert.equal(retained.audio.sampleRateHz, 48000);
  assert.equal(artifact.artifactType, NARRATION_ALIGNMENT_ARTIFACT_TYPE);
  assert.equal(artifact.schemaVersion, NARRATION_ALIGNMENT_SCHEMA_VERSION);
  assert.equal(artifact.provenance.adapter, NARRATION_ALIGNMENT_VALIDATOR_ID);
  assert.deepEqual(artifact.words.map(({wordId, text, startMs, endMs}) => ({wordId, text, startMs, endMs})), [
    {wordId: "w-000001", text: "First", startMs: 0, endMs: 400},
    {wordId: "w-000002", text: "word.", startMs: 500, endMs: 900},
  ]);
  assert.deepEqual(artifact.words.map(row=>row.confidenceSource),["measured","measured"]);
  const legacyTranscript=structuredClone(transcript);delete legacyTranscript.segments[0].words[1].confidence;
  const legacyAlignment=adaptRetainedS05({transcript:legacyTranscript,audio,chapters,episodeId,engineCommit});
  assert.equal(legacyAlignment.words[1].confidence,0,"unmeasured legacy confidence is normalized to numeric zero");
  assert.equal(legacyAlignment.words[1].confidenceSource,"legacy-unmeasured");
  assert.notEqual(legacyAlignment.provenance.inputFingerprint,artifact.provenance.inputFingerprint,"confidence provenance participates in the input fingerprint");
  assert.deepEqual(validateNarrationAlignment(artifact, {episodeId, expectedAudioHash: audioHash}), {valid: true, errors: []});
  assert.match(writeNarrationAlignmentArtifact({root, episode: episodeId, artifact}), /narration_alignment\.v1\.json$/);
  assert.equal(loadNarrationTimingSource({root, episodeId}).provenance.inputFingerprint, artifact.provenance.inputFingerprint);
  assert.equal(assertNarrationTimingSource({root, episode: episodeId, expectedAudioHash: audioHash}).words.length, 2);

  const duplicate = structuredClone(artifact);
  duplicate.words[1].wordId = duplicate.words[0].wordId;
  assert.match(validateNarrationAlignment(duplicate).errors.join(" "), /sequential|duplicated/);

  const reversed = structuredClone(artifact);
  reversed.words[1].startMs = 100;
  assert.match(validateNarrationAlignment(reversed).errors.join(" "), /overlaps|reverses/);
  const endBeforeStart = structuredClone(artifact);
  endBeforeStart.words[1].startMs = 700;
  endBeforeStart.words[1].endMs = 600;
  assert.match(validateNarrationAlignment(endBeforeStart).errors.join(" "), /invalid timing/);

  const confidence = structuredClone(artifact);
  confidence.words[0].confidence = 1.1;
  assert.match(validateNarrationAlignment(confidence).errors.join(" "), /confidence/);

  const badChapter = structuredClone(artifact);
  badChapter.chapters[0].endWordId = "w-999999";
  assert.match(validateNarrationAlignment(badChapter).errors.join(" "), /unknown word ID/);

  const badAudio = structuredClone(artifact);
  badAudio.audio.sha256 = "c".repeat(64);
  assert.match(validateNarrationAlignment(badAudio, {expectedAudioHash: audioHash}).errors.join(" "), /expected audio hash/);

  const badProvenance = structuredClone(artifact);
  badProvenance.provenance.engineCommit = "not-a-commit";
  assert.match(validateNarrationAlignment(badProvenance).errors.join(" "), /engineCommit/);

  const unknown = structuredClone(artifact);
  unknown.phonemes = [];
  assert.match(validateNarrationAlignment(unknown).errors.join(" "), /unknown artifact field/);

  const aliasConflict = structuredClone(transcript);
  aliasConflict.segments[0].words[0].text = "Other";
  assert.throws(() => adaptRetainedS05({transcript: aliasConflict, audio, chapters, episodeId, engineCommit}), /aliases disagree/);

  assert.throws(() => loadNarrationTimingSource({root, episodeId: "EP741"}), error => error.code === "NARRATION_ALIGNMENT_MISSING");
  assert.throws(() => assertNarrationTimingSource({root, episode: episodeId, expectedAudioHash: "d".repeat(64)}), error => error.code === "NARRATION_ALIGNMENT_AUDIO_MISMATCH");

  const staleTranscript = {...transcript, text: "Changed transcript."};
  fs.writeFileSync(transcriptPath, `${JSON.stringify(staleTranscript, null, 2)}\n`);
  assert.throws(() => loadNarrationTimingSource({root, episodeId}), error => error.code === "NARRATION_ALIGNMENT_STALE");

  const noWordTimings = {...transcript, segments: [{id: 0, start: 0, end: 1, text: "segment only"}]};
  assert.throws(() => adaptRetainedS05({transcript: noWordTimings, audio, chapters: [], episodeId, engineCommit}), error => error.code === "NARRATION_ALIGNMENT_SCHEMA");
  assert.throws(() => adaptRetainedS05({transcript: {...transcript, phonemes: [{startMs: 0}]}, audio, chapters, episodeId, engineCommit}), /phoneme records are outside/);

  console.log("PASS narration alignment validation, retained S05 adapter, and timing-source checks");
} finally {
  removeTempDirSafe(root);
}
