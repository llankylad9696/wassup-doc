#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { learnRetention } from "./lib/retention_feedback.mjs";
import { checkRetention } from "./lib/retention_check.mjs";
import { adaptRetainedS05 } from "./lib/narration_alignment.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const policy = JSON.parse(fs.readFileSync("build/config/retention_policy.json", "utf8"));
assert.equal(policy.wordsPerMinute, undefined, "retention_policy must not duplicate the adaptive contract's speaking pace");
const rawWords = [];
for (let index = 0; index < 180; index += 1) rawWords.push({text: index % 12 === 11 ? "turn." : "clear narration", startMs: index * 2000, endMs: index * 2000 + 400, confidence: 0.99});
const audioSha256 = "a".repeat(64);
const transcript = adaptRetainedS05({
  transcript: {audioSha256, audioDurationMs: 360000, words: rawWords},
  audio: {sha256: audioSha256, durationMs: 360000, sampleRateHz: 48000},
  chapters: [],
  episodeId: "EP742",
  engineCommit: "b".repeat(40),
});
const storyboard = { beats: [
  { id: "setup", kind: "setup", treatmentId: "map-route", startSec: 0, endSec: 60, visualChangeRate: 2, musicSection: "setup-context", narration: "What will happen next? We will reveal the answer." },
  { id: "reveal", kind: "reveal", treatmentId: "stat-callout", startSec: 60, endSec: 90, visualChangeRate: 10, musicSection: "reveal", narration: "The result changes everything." },
  { id: "sot", kind: "sot", sotId: "clip-1", startSec: 90, endSec: 150, visualChangeRate: 10, musicSection: "conflict-action", narration: "The witness explains the change." },
] };
const exportFor = videoId => ({
  schemaVersion: 1, channel: "engineering-megaprojects", videoId, durationSec: 150,
  points: [{ timeSec: 0, retentionPct: 100 }, { timeSec: 30, retentionPct: 90 }, { timeSec: 60, retentionPct: 60 }, { timeSec: 90, retentionPct: 90 }, { timeSec: 150, retentionPct: 30 }],
  channelBaseline: { points: [{ timeSec: 0, retentionPct: 100 }, { timeSec: 30, retentionPct: 90 }, { timeSec: 60, retentionPct: 90 }, { timeSec: 90, retentionPct: 90 }, { timeSec: 150, retentionPct: 65 }] },
  chapters: [{ title: "The reveal", startSec: 60 }],
});

let profile = null, firstAnalysis;
for (let index = 0; index < 5; index += 1) {
  const result = learnRetention({ retentionExport: exportFor(`video-${index + 1}`), transcript, storyboard, policy, existingProfile: profile });
  profile = result.profile;
  if (!index) firstAnalysis = result.analysis;
  if (index === 0) assert.equal(profile.advisories.length, 0, "one video must never produce a learned rule");
}
assert(firstAnalysis.events.some(event => event.type === "drop-off" && event.beatId === "setup"));
assert(firstAnalysis.events.some(event => event.type === "rewatch-spike" && event.beatId === "reveal"));
assert(firstAnalysis.events.some(event => event.type === "hook-hold" && event.atSec === 30));
assert(firstAnalysis.events.some(event => event.type === "chapter-transition"));
assert(firstAnalysis.events.find(event => event.type === "drop-off").beatFeatures.features.includes("treatment:map-route"));
assert(firstAnalysis.events.find(event => event.type === "drop-off").beatFeatures.features.includes("music:setup-context"));
assert(firstAnalysis.events.find(event => event.type === "drop-off").beatFeatures.features.includes("open-loops:present"));
assert(firstAnalysis.events.some(event => event.beatFeatures.features.includes("sot:true")));
assert(firstAnalysis.events.some(event => event.beatFeatures.paceWpm > 0 && event.beatFeatures.averageSentenceWords > 0 && event.beatFeatures.visualChangesPerMinute > 0));
const noBaseline = exportFor("no-baseline"); delete noBaseline.channelBaseline;
const noBaselineAnalysis = learnRetention({ retentionExport: noBaseline, transcript, storyboard, policy }).analysis;
assert.equal(noBaselineAnalysis.events.find(event => event.type === "hook-hold").baselineSource, "policy-hook-target");
assert.equal(noBaselineAnalysis.events.find(event => event.type === "hook-hold").effectPp, 20);
assert.equal(profile.videoCount, 5);
assert(profile.featureEffects["kind:setup"].eligible);
assert(profile.advisories.length > 0);
assert(profile.advisories.every(row => row.sampleVideos >= policy.feedback.minimumVideos));
assert(profile.advisories.every(row => row.message.includes("consider")));

const repeated = learnRetention({ retentionExport: exportFor("video-1"), transcript, storyboard, policy, existingProfile: profile }).profile;
assert.equal(repeated.videoCount, 5, "reprocessing one video replaces its sample");
assert.equal(repeated.featureEffects["kind:setup"].sampleVideos, 5);

const adaptiveContract = { contractSha256: "a".repeat(64), values: { sections: { body: { voice: { wordsPerMinute: [130, 155] } } } } };
const baseReport = checkRetention({ text: "Why does the signal matter? We will test three examples and show the answer. The number reveals a clear result.", adaptiveContract });
assert.match(baseReport.readingSpeed.source, /^adaptive-contract\.values\.sections\.body\.voice\.wordsPerMinute$/);
assert.ok(baseReport.readingSpeed.wordsPerMinute > 0 && /^[a-f0-9]{64}$/.test(baseReport.readingSpeed.contractSha256));
const learnedReport = checkRetention({ text: "Why does the signal matter? We will test three examples and show the answer. The number reveals a clear result.", learnedProfile: profile, adaptiveContract });
assert.equal(learnedReport.pass, baseReport.pass, "learned guidance must not affect hard-rule pass status");
assert.equal(learnedReport.score, baseReport.score, "learned guidance must not affect the script score");
assert(learnedReport.learnedAdvisories.length > 0);
assert(learnedReport.suggestions.some(row => row.severity === "advisory"));
assert.throws(() => checkRetention({ text: "Why does the signal matter?", learnedProfile: profile, expectedChannel: "another-channel", adaptiveContract }), /channel does not match/);
const duplicatedTranscript = {...transcript, words: [...transcript.words, ...transcript.words.slice(0, 5)]};
assert.throws(() => learnRetention({ retentionExport: exportFor("deduped"), transcript: duplicatedTranscript, storyboard, policy }), /valid NarrationAlignmentV1/);

const root = makeTestTempDir("retention-learn-");
try {
  const input = { root, channel: "engineering-megaprojects", retentionExport: exportFor("idempotent"), transcript, storyboard, policy };
  const first = learnRetention(input);
  const second = learnRetention({ ...input, existingProfile: first.profile });
  assert.equal(second.profile.videoCount, 1);
} finally { removeTempDirSafe(root); }

console.log(`test_retention_feedback: PASS events=${firstAnalysis.events.length} advisories=${profile.advisories.length}`);
