#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { atomicWriteJson, positiveDuration, transcriptIdentity, validateTranscriptEvidence } from "./lib/transcript_integrity.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "transcript-integrity-"));
const episode = `EP${"777"}`, audio = path.join(root, "assets", "TH_Converted.mp3"), bindingFile = path.join(root, "build", "intake", "current_input_binding.json"), transcript = path.join(root, "videos", episode, "build", "transcript", "audio.json");
fs.mkdirSync(path.dirname(audio), { recursive: true });
fs.mkdirSync(path.dirname(bindingFile), { recursive: true });
fs.writeFileSync(audio, "fixture audio bytes");
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const binding = {
  schemaVersion: 2, status: "bound", episode, jobId: "fixture-job-777",
  profile: { path: "production/CHANNEL_PROFILE.md", sha256: "b".repeat(64), channel: "Transcript Fixture" },
  audio: { path: "assets/TH_Converted.mp3", sha256: sha(audio), source: "input/audio.mp3" },
  script: { path: `scripts/${episode}/script.md`, sha256: "a".repeat(64), source: "input/script.md" },
  reservation: `production/reservations/${episode}/reservation.json`, preparedAt: new Date().toISOString(), engineIdentity: null,
};
fs.writeFileSync(bindingFile, JSON.stringify(binding));

const identity = transcriptIdentity({ root, episode, audioPath: audio, providerLanguage: "en", providerJobId: "aai-job-1" });
atomicWriteJson(transcript, { engine: "assemblyai-v2", segments: [{ start: 0, end: 1, text: "fixture", words: [{ start: 0, end: 1, word: " fixture" }] }], identity });
assert.equal(validateTranscriptEvidence(root, episode, transcript).ok, true);
assert.equal(fs.readdirSync(path.dirname(transcript)).some(name => name.includes(".tmp-")), false, "atomic writer must not leave temporary files");

fs.writeFileSync(audio, "mutated audio bytes");
assert.match(validateTranscriptEvidence(root, episode, transcript).reason, /audio|intake/i, "changed source audio must invalidate transcript reuse");
fs.writeFileSync(audio, "fixture audio bytes");

const changedBinding = { ...binding, preparedAt: new Date(Date.now() + 1000).toISOString() };
fs.writeFileSync(bindingFile, JSON.stringify(changedBinding));
assert.match(validateTranscriptEvidence(root, episode, transcript).reason, /binding changed/i, "changed intake binding bytes must invalidate transcript reuse");
fs.writeFileSync(bindingFile, JSON.stringify(binding));

assert.match(validateTranscriptEvidence(root, `EP${"778"}`, transcript).reason, /episode/i, "foreign-episode transcript must fail closed");
assert.equal(positiveDuration(undefined, 1234, "TEST_TIMEOUT"), 1234);
assert.throws(() => positiveDuration("0", 1234, "TEST_TIMEOUT"), /positive/);

console.log("TRANSCRIPT INTEGRITY PASS");
