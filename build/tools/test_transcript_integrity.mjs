#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { atomicWriteJson, positiveDuration, transcriptIdentity, validateTranscriptEvidence } from "./lib/transcript_integrity.mjs";
import { STEPS as PIPELINE_STEPS } from "../pipeline.contract.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "transcript-integrity-"));
const transcribeContractCheck = episodeId => {
  const priorCwd = process.cwd(), priorEpisodeId = process.env.EPISODE_ID;
  process.env.EPISODE_ID = episodeId;
  process.chdir(root);
  try { return PIPELINE_STEPS.find(step => step.id === "transcribe").check(); }
  finally {
    process.chdir(priorCwd);
    if (priorEpisodeId === undefined) delete process.env.EPISODE_ID; else process.env.EPISODE_ID = priorEpisodeId;
  }
};
const auditSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "audit_all.mjs"), "utf8");
assert.match(auditSource, /validateTranscriptEvidence/,
  "audit_all must consume the shared transcript-integrity authority instead of restating engine rules");
assert.doesNotMatch(auditSource, /t\.engine !== "assemblyai-v2"/,
  "audit_all must not bypass the qualification-only synthetic transcript contract with a duplicate engine-only check");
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
assert.equal(transcribeContractCheck(episode), null, "S25 transcribe contract accepts the exact current ordinary transcript identity");
const unrelatedQualificationEnv = {
  campaign: process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID,
  id: process.env.BUILD1_QUALIFICATION_EPISODE_ID,
  canonical: process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE,
};
process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID = "build1-multi-context-s0-s30-v1";
process.env.BUILD1_QUALIFICATION_EPISODE_ID = "B1Q-NEWS-001";
process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE = ["EP", "901"].join("");
assert.equal(validateTranscriptEvidence(root, episode, transcript).ok, true, "qualification environment for another episode must not hijack ordinary transcript validation");
for (const [key, value] of Object.entries({
  BUILD1_QUALIFICATION_CAMPAIGN_ID: unrelatedQualificationEnv.campaign,
  BUILD1_QUALIFICATION_EPISODE_ID: unrelatedQualificationEnv.id,
  BUILD1_QUALIFICATION_CANONICAL_EPISODE: unrelatedQualificationEnv.canonical,
})) {
  if (value === undefined) delete process.env[key]; else process.env[key] = value;
}
assert.equal(fs.readdirSync(path.dirname(transcript)).some(name => name.includes(".tmp-")), false, "atomic writer must not leave temporary files");

fs.writeFileSync(audio, "mutated audio bytes");
assert.match(validateTranscriptEvidence(root, episode, transcript).reason, /audio|intake/i, "changed source audio must invalidate transcript reuse");
assert.match(transcribeContractCheck(episode) || "", /source audio or intake binding changed|intake identity no longer matches/i,
  "S25 transcribe contract must fail closed on changed ordinary audio bytes through the shared identity authority");
fs.writeFileSync(audio, "fixture audio bytes");

const changedBinding = { ...binding, preparedAt: new Date(Date.now() + 1000).toISOString() };
fs.writeFileSync(bindingFile, JSON.stringify(changedBinding));
assert.match(validateTranscriptEvidence(root, episode, transcript).reason, /binding changed/i, "changed intake binding bytes must invalidate transcript reuse");
assert.match(transcribeContractCheck(episode) || "", /source audio or intake binding changed/i,
  "S25 transcribe contract must fail closed on changed intake-binding bytes through the shared identity authority");
fs.writeFileSync(bindingFile, JSON.stringify(binding));

assert.match(validateTranscriptEvidence(root, `EP${"778"}`, transcript).reason, /episode/i, "foreign-episode transcript must fail closed");
assert.equal(positiveDuration(undefined, 1234, "TEST_TIMEOUT"), 1234);
assert.throws(() => positiveDuration("0", 1234, "TEST_TIMEOUT"), /positive/);

// Build-1 qualification materializes network-bound transcript output before local stage execution.
// It may count only under the explicit campaign identity, only in the reserved fixture range, and
// only while the current intake audio is byte-identical to the fixture audio. This must never turn
// synthetic evidence into AssemblyAI provenance or relax a real episode's transcript contract.
const qEpisode = `EP${"977"}`;
const qAudio = path.join(root, "assets", "TH_Converted.mp3");
const qFixtureAudio = path.join(root, "assets", "fixtures", `${qEpisode}_audio.mp3`);
const qTranscript = path.join(root, "videos", qEpisode, "build", "transcript", "audio.json");
fs.mkdirSync(path.dirname(qFixtureAudio), { recursive: true });
fs.mkdirSync(path.dirname(qTranscript), { recursive: true });
fs.writeFileSync(qAudio, "qualification audio bytes");
fs.writeFileSync(qFixtureAudio, "qualification audio bytes");
const qBinding = {
  ...binding,
  episode: qEpisode,
  jobId: "build1-b1q-news-001-ep977",
  audio: { path: "assets/TH_Converted.mp3", sha256: sha(qAudio), source: "production/jobs/build1-b1q-news-001-ep977/narration.mp3" },
  script: { ...binding.script, path: `scripts/${qEpisode}/script.md` },
  reservation: `production/reservations/${qEpisode}/reservation.json`,
};
fs.writeFileSync(bindingFile, JSON.stringify(qBinding));
atomicWriteJson(qTranscript, {
  text: "qualification transcript",
  segments: [{ start: 0, end: 1, text: "qualification transcript", words: [{ start: 0, end: 0.4, word: "qualification" }, { start: 0.4, end: 1, word: "transcript" }] }],
  synthetic: "synthetic-fixture",
  syntheticEpisode: qEpisode,
  syntheticGeneratedBy: "make_fixture_episode.mjs",
});
const previousQualificationEnv = {
  campaign: process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID,
  id: process.env.BUILD1_QUALIFICATION_EPISODE_ID,
  canonical: process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE,
};
process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID = "build1-multi-context-s0-s30-v1";
process.env.BUILD1_QUALIFICATION_EPISODE_ID = "B1Q-NEWS-001";
process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE = qEpisode;
assert.equal(validateTranscriptEvidence(root, qEpisode, qTranscript).ok, true, "explicit qualification route accepts its identity-bound deterministic fixture transcript");
const newerAudioTime = new Date(fs.statSync(qTranscript).mtimeMs + 5000);
fs.utimesSync(qAudio, newerAudioTime, newerAudioTime);
assert.equal(validateTranscriptEvidence(root, qEpisode, qTranscript).ok, true,
  "qualification transcript remains current when only source-audio mtime changes and exact bound bytes do not");
assert.equal(transcribeContractCheck(qEpisode), null,
  "S25 transcribe contract must accept an mtime-only qualification audio change when exact bound bytes remain current");
fs.writeFileSync(qAudio, "drifted live qualification audio");
const backdatedAudioTime = new Date(fs.statSync(qTranscript).mtimeMs - 5000);
fs.utimesSync(qAudio, backdatedAudioTime, backdatedAudioTime);
assert.match(transcribeContractCheck(qEpisode) || "", /live intake audio no longer matches|current bound intake audio/i,
  "S25 transcribe contract must fail closed on changed live qualification audio bytes even when mtime is deliberately older than the transcript");
assert.match(validateTranscriptEvidence(root, qEpisode, qTranscript).reason, /live intake audio no longer matches|current bound intake audio/i,
  "shared qualification transcript authority must bind the live intake audio bytes, not only the committed fixture copy");
fs.writeFileSync(qAudio, "qualification audio bytes");
fs.writeFileSync(qFixtureAudio, "drifted qualification audio");
assert.match(validateTranscriptEvidence(root, qEpisode, qTranscript).reason, /no longer matches/i, "fixture audio drift invalidates qualification transcript reuse");
fs.writeFileSync(qFixtureAudio, "qualification audio bytes");
delete process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID;
delete process.env.BUILD1_QUALIFICATION_EPISODE_ID;
delete process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE;
assert.equal(validateTranscriptEvidence(root, qEpisode, qTranscript).ok, false, "synthetic transcript is not valid outside explicit qualification identity");
assert.match(transcribeContractCheck(qEpisode) || "", /contract or episode identity is stale|content or provenance is incomplete/i,
  "S25 transcribe contract must reject synthetic transcript evidence outside the exact qualification identity");
if (previousQualificationEnv.campaign !== undefined) process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID = previousQualificationEnv.campaign;
if (previousQualificationEnv.id !== undefined) process.env.BUILD1_QUALIFICATION_EPISODE_ID = previousQualificationEnv.id;
if (previousQualificationEnv.canonical !== undefined) process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE = previousQualificationEnv.canonical;

console.log("TRANSCRIPT INTEGRITY PASS");
