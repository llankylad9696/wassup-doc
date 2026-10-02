#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertStagePrerequisites, loadExecutionMap} from "./execution_map.mjs";
import {requireWordAlignment, timingStageGate, validateRequirementDerivationReceipt} from "./lib/stage_gates.mjs";
import {adaptRetainedS05, writeNarrationAlignmentArtifact} from "./lib/narration_alignment.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "alignment-gate-"));
const episode = `EP${String(process.pid % 1000).padStart(3, "0")}`;
fs.mkdirSync(path.join(root, "production"), {recursive: true});
fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
fs.copyFileSync(path.join(process.cwd(), "production", "EXECUTION_MAP.json"), path.join(root, "production", "EXECUTION_MAP.json"));
fs.copyFileSync(path.join(process.cwd(), "build", "config", "worker_orchestration.json"), path.join(root, "build", "config", "worker_orchestration.json"));
const transcriptDir = path.join(root, "videos", episode, "build", "transcript");
const audioFile = path.join(root, "assets", "voice.mp3");
fs.mkdirSync(transcriptDir, {recursive: true});
fs.mkdirSync(path.dirname(audioFile), {recursive: true});
fs.writeFileSync(audioFile, "fixture audio");
const audioHash = crypto.createHash("sha256").update(fs.readFileSync(audioFile)).digest("hex");
const transcript = {
  audioSha256: audioHash, audioDurationMs: 900, sampleRateHz: 48000, audioFile: "assets/voice.mp3",
  segments: [{words: [
    {word: "First", start: 0, end: 0.4, confidence: 0.99},
    {word: "word", start: 0.45, end: 0.8, confidence: 0.98},
  ]}],
};
const transcriptFile = path.join(transcriptDir, "audio.json");
fs.writeFileSync(transcriptFile, JSON.stringify(transcript));
const chapters = [{chapterId: "opening", startMs: 0, endMs: 800, startWordId: "w-000001", endWordId: "w-000002"}];
const artifact = adaptRetainedS05({transcript, audio: {sha256: audioHash, durationMs: 900, sampleRateHz: 48000}, chapters, episodeId: episode, engineCommit: "b".repeat(40)});

assert.throws(() => requireWordAlignment({root, episode}), error => error.code === "MISSING_FIELD", "missing alignment blocks timing work even when raw audio.json exists");
writeNarrationAlignmentArtifact({root, episode, artifact});
const valid = requireWordAlignment({root, episode});
assert.match(valid.alignmentHash, /^[a-f0-9]{64}$/);
assert.deepEqual(valid.wordFrontier, {firstWordId: "w-000001", lastWordId: "w-000002", wordCount: 2});
assert.equal(timingStageGate({root, episode, stageId: "S06"}).alignmentHash, valid.alignmentHash);
assert.equal(timingStageGate({root, episode, stageId: "S19"}).alignmentHash, valid.alignmentHash);
fs.rmSync(path.join(transcriptDir, "narration_alignment.v1.json"));
assert.throws(() => timingStageGate({root, episode, stageId: "S19"}), error => error.code === "MISSING_FIELD", "audio timing stage requires current word alignment");
writeNarrationAlignmentArtifact({root, episode, artifact});

const map = loadExecutionMap(process.cwd());
assert.equal(map.stages.find(row => row.id === "S06").requiresNarrationAlignment, true);
assert.throws(() => assertStagePrerequisites({map, stageId: "S06", evidence: {narrationAlignment: valid}}), error => error.code === "MISSING_FIELD", "execution ordering requires S05 before P03/S06");
assert.equal(assertStagePrerequisites({map, stageId: "S06", evidence: {S05: true, narrationAlignment: valid}}).id, "S06");
assert.throws(() => assertStagePrerequisites({map, stageId: "S19", evidence: {S18: true, "music:validate": true, music: true, "music:review": true}}), error => error.code === "MISSING_FIELD", "P07 cannot dispatch without a valid word frontier");

const receipt = {
  schemaVersion: 1, episodeId: episode, alignmentHash: valid.alignmentHash,
  inputFingerprint: valid.inputFingerprint, wordFrontier: valid.wordFrontier,
};
assert.deepEqual(validateRequirementDerivationReceipt(receipt), {valid: true, errors: []});
for (const [mutate, code] of [
  [value => { delete value.alignmentHash; }, "MISSING_FIELD"],
  [value => { value.alignmentHash = "wrong"; }, "SCHEMA_MISMATCH"],
  [value => { value.wordFrontier.lastWordId = "w-000001"; value.wordFrontier.wordCount = 0; }, "SCHEMA_MISMATCH"],
]) {
  const invalid = structuredClone(receipt); mutate(invalid);
  const result = validateRequirementDerivationReceipt(invalid);
  assert.equal(result.valid, false);
  assert(result.errors.some(error => error.code === code));
}

const broken = structuredClone(artifact);
broken.words[1].startMs = 100;
fs.writeFileSync(path.join(transcriptDir, "narration_alignment.v1.json"), JSON.stringify(broken));
assert.throws(() => requireWordAlignment({root, episode}), error => error.code === "SCHEMA_MISMATCH", "invalid word timing blocks the gate");
writeNarrationAlignmentArtifact({root, episode, artifact});
const changedTranscript = {...transcript, text: "transcript changed after alignment"};
fs.writeFileSync(transcriptFile, JSON.stringify(changedTranscript));
assert.throws(() => requireWordAlignment({root, episode}), error => error.code === "STALE_CHECKPOINT", "changed S05 input invalidates the alignment checkpoint");

console.log("test_alignment_gate: PASS (word alignment, hash/frontier receipt, stale input, and execution prerequisites)");
