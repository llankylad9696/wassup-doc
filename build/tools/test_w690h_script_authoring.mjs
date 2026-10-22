#!/usr/bin/env node
import {typedAnchorReply} from "./fixtures/typed_anchor_responder.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {authorScript, scoreDraft, writeP01Package} from "./lib/script_authoring.mjs";
import {loadDraftCheckpoints} from "./author_script.mjs";
import {spawnSync} from "node:child_process";
import {adaptRetainedS05, writeNarrationAlignmentArtifact} from "./lib/narration_alignment.mjs";
import {preflightNarrationTiming} from "./validate_script_package.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const policy = {sensitive: {titleThumbnailForbiddenTerms: ["gore", "murder", "dead body"]}};
const claim = {id: "C1", status: "verified", claim: "A fully sourced claim from 1931.", sourceIds: ["S1", "S2"]};
const research = {schemaVersion: "ClaimLedgerV1", claims: [claim], sources: [{id: "S1", title: "Primary record", url: "https://example.org/one", accessedAt: "2026-10-20", publisher: "Example Archive"}, {id: "S2", title: "Independent record", url: "https://example.net/two", accessedAt: "2026-10-20", publisher: "Independent Archive"}]};
const shotBank = {schemaVersion: "ShotBankV1", items: [{id: "B1", title: "Canyon construction record", description: "A documented construction scene in the canyon.", visualIntent: "Show the canyon construction site and the recorded work.", visualAnchors: ["Canyon construction site", "Workers beside the river"], queryFamilies: ["archival canyon construction", "river diversion engineering record"], anchors: {orgs: [], people: [], places: ["Black Canyon"], dates: [], objects: ["construction site"], actions: ["diverting a river"]}}]};

const wordTokens = value => String(value).match(/[\p{L}\p{N}$€£¥%‰]+(?:[’'][\p{L}\p{N}]+)*(?:[.,]\d+)?[.!?,;:]*/gu) || [];
const openingSentences = [
  "By the end, you will see three ways this choice changed the valley.",
  "Could one river reshape a city, its farms, and its future?",
  "The archive records how officials moved water through difficult terrain.",
  "But then, workers found another route beneath the canyon walls.",
  "The record follows choices that changed lives far downstream.",
  "Each answer opens a new question about who controlled the river.",
  "Evidence reveals why the original plan mattered to everyone.",
];
const fillerSentences = [
  "Officials compared several routes before they committed the crews.",
  "But then the river shifted and changed the work again.",
  "Workers carried tools through a narrow passage beneath the canyon.",
  "Could that decision protect the people living downstream?",
  "Three records describe the same difficult winter from different perspectives.",
  "The archive shows how each measured choice changed the project.",
  "Yet the next problem appeared before the first one disappeared.",
  "The evidence follows the people who made the system function.",
];
const allSentences = [...openingSentences];
while (wordTokens(allSentences.join(" ")).length < 1400) allSentences.push(fillerSentences[(allSentences.length - openingSentences.length) % fillerSentences.length]);
const wordTotal = wordTokens(allSentences.join(" ")).length;
const groups = Array.from({length: 8}, () => []);
allSentences.forEach((sentence, index) => groups[Math.min(7, Math.floor(index * 8 / allSentences.length))].push(sentence));
const draft = {
  title: "How the River Changed the Valley",
  beats: groups.map((sentences, index) => ({beatId: `beat-${index + 1}`, narration: sentences.join(" "), claimIds: ["C1"], shotBankIds: ["B1"]})),
};
const channel = {channel_id: "test-channel", targetWpm: 150, targetWords: wordTotal, locale: "en-GB"};
const benchmark = {
  schemaVersion: "BenchmarkV1",
  bands: {
    "wpm.overall": {n: 4, p25: 140, p50: 150, p75: 160},
    "hook.wordsFirst30s": {n: 4, p25: 70, p50: 75, p75: 90},
    "hook.firstQuestionMs": {n: 4, p25: 2000, p50: 12000, p75: 30000},
    "hook.promiseCount60s": {n: 4, p25: 0, p50: 1, p75: 2},
    "hook.specificsFirst60s": {n: 4, p25: 0, p50: 1, p75: 3},
    openLoopsPerMin: {n: 4, p25: 0, p50: 0, p75: 2},
    patternInterruptsPerMin: {n: 4, p25: 0, p50: 1, p75: 4},
    "sentenceWords.p50": {n: 4, p25: 8, p50: 10, p75: 22},
    "durationMs": {n: 4, p25: 500_000, p50: 600_000, p75: 700_000},
  },
};
const competitors = [
  {id: "competitor-one", transcript: "By the end, the viewer understands why the old route failed. Could the next choice make the difference?"},
  {id: "competitor-two", transcript: "The first plan looked simple, until the water forced a different answer."},
];

function labelFor(seed, draftIndex, competitorId) {
  const bit = crypto.createHash("sha256").update(`${seed}\0${draftIndex}\0${competitorId}`, "utf8").digest()[0] & 1;
  return bit === 0 ? "A" : "B";
}

function fakeModel({pairwiseWins = true} = {}) {
  const calls = [];
  let reviewCount = 0;
  const callModel = async (task, input) => {
    calls.push({task, input});
    if (task === "script-outline") return JSON.stringify({beats: draft.beats.map(beat => ({beatId: beat.beatId, purpose: "Explain one part of the documented engineering story", claimIds: ["C1"], shotBankIds: ["B1"], openLoop: "The next decision changed the route", payoffOf: "The final choice"}))});
    if (task === "script-draft" || task === "script-revise") return JSON.stringify(draft);
    if (task === "script-independent-review") return JSON.stringify({findings: [], summary: "No remaining retention or factual issues."});
    if (task === "script-pairwise-review") {
      reviewCount += 1;
      const rows = competitors.map((competitor, index) => {
        const id = `comparison-${index + 1}`;
        const draftLabel = labelFor("fixture-seed", reviewCount, competitor.id);
        return {comparisonId: id, winner: pairwiseWins ? draftLabel : (draftLabel === "A" ? "B" : "A"), reason: pairwiseWins ? "The opening makes a clearer promise and raises a specific question." : "The competitor opening creates a stronger unanswered question."};
      });
      return JSON.stringify({comparisons: rows});
    }
    if (task === "script-anchors") return typedAnchorReply(input.user);
    throw new Error(`unexpected task ${task}`);
  };
  return {callModel, calls};
}

async function runLoop(options = {}) {
  const fake = fakeModel(options);
  const result = await authorScript({topic: {id: "topic-one", title: "A river engineering story"}, research, shotBank, benchmark, policy, channel, competitorTranscripts: competitors, callModel: fake.callModel, seed: "fixture-seed", ...options});
  return {...result, calls: fake.calls};
}

function testScoreDraft() {
  const valid = scoreDraft({draft: {draftIndex: 4, ...draft}, benchmark, research, policy, channel});
  assert.equal(valid.checks.every(row => row.status === "PASS"), true, "benchmark fixture should score cleanly");
  assert.equal(valid.score, 100);

  const broken = structuredClone(draft);
  broken.title = "The Gore River Project";
  broken.beats[0].narration = broken.beats[0].narration.replace("three", "3");
  broken.beats[1].claimIds = [];
  for (const beat of broken.beats) beat.narration = beat.narration.replaceAll("?", ".");
  broken.beats[1].narration = `${broken.beats[1].narration} Could the river have changed the plan?`;
  const strictBenchmark = structuredClone(benchmark);
  strictBenchmark.bands["hook.firstQuestionMs"].p50 = 5000;
  const failed = scoreDraft({draft: {draftIndex: 2, ...broken}, benchmark: strictBenchmark, research, policy, channel});
  const failedIds = new Set(failed.checks.filter(row => row.status === "FAIL").map(row => row.id));
  assert.ok(failedIds.has("narration.noNumericNotation"));
  assert.ok(failedIds.has("factualCoverage.verifiedClaimIds"));
  assert.ok(failedIds.has("titleAndHook.noForbiddenTerms"));
  assert.ok(failedIds.has("hook.firstQuestionMs.maximum"));

  const symbolic = structuredClone(draft);
  symbolic.beats[2].narration = `${symbolic.beats[2].narration} The plan linked people & water.`;
  const symbolicScore = scoreDraft({draft: {draftIndex: 3, ...symbolic}, benchmark, research, policy, channel});
  assert.equal(symbolicScore.checks.find(row => row.id === "narration.noNumericNotation").status, "FAIL", "spoken narration symbols must fail the spoken-words check");
}

async function testRevisionLoop() {
  const result = await runLoop();
  assert.ok(result.final.draftIndex >= 4, "draft one cannot be selected");
  assert.ok(result.drafts.length >= 4, "at least three revisions must complete");
  assert.equal(result.calls.filter(row => row.task === "script-revise").length, 3);
  assert.equal(result.stopReason, "all-checks-pass-and-pairwise-win-after-minimum");
  assert.ok(result.drafts.every(row => row.score.score === 100));
}

async function testPlateau() {
  const result = await runLoop({pairwiseWins: false});
  assert.equal(result.stopReason, "score-plateau-after-minimum");
  assert.equal(result.calls.filter(row => row.task === "script-revise").length, 3);
  assert.ok(result.final.draftIndex >= 4);
}

async function testBlindSeedAndResume() {
  const first = await runLoop();
  const second = await runLoop();
  assert.deepEqual(first.drafts[0].pairwise.map(row => row.draftLabel), second.drafts[0].pairwise.map(row => row.draftLabel));

  const partialRows = first.drafts.slice(0, 2);
  const fake = fakeModel();
  const resumed = await authorScript({topic: {id: "topic-one", title: "A river engineering story"}, research, shotBank, benchmark, policy, channel, competitorTranscripts: competitors, callModel: fake.callModel, seed: "fixture-seed", completedDrafts: partialRows});
  assert.ok(resumed.drafts.length >= 4);
  assert.equal(fake.calls.some(row => row.task === "script-outline"), false, "resume reuses its saved outline");
  assert.equal(fake.calls.some(row => row.task === "script-draft"), false, "resume does not regenerate draft one");
  assert.ok(fake.calls.filter(row => row.task === "script-revise").length >= 1, "resume continues from the latest completed draft");
}

async function testResumeFromDraftFiles() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w690h-script-checkpoints-"));
  try {
    const initial = await runLoop();
    const inputIdentitySha256 = initial.drafts[0].inputIdentitySha256;
    const directory = path.join(tempRoot, "scripts", "EP002", "drafts");
    fs.mkdirSync(directory, {recursive: true});
    for (const draftRow of initial.drafts.slice(0, 2)) {
      fs.writeFileSync(path.join(directory, `draft_${draftRow.draftIndex}.json`), JSON.stringify({
        schemaVersion: 1,
        episode: "EP002",
        inputIdentitySha256,
        draft: draftRow,
      }));
    }
    const checkpoints = loadDraftCheckpoints(tempRoot, "EP002", inputIdentitySha256);
    assert.equal(checkpoints.completed.length, 2, "completed checkpoint files should load in order");
    const fake = fakeModel();
    const resumed = await authorScript({
      topic: {id: "topic-one", title: "A river engineering story"},
      research,
      shotBank,
      benchmark,
      policy,
      channel,
      competitorTranscripts: competitors,
      callModel: fake.callModel,
      seed: "fixture-seed",
      completedDrafts: checkpoints.completed,
    });
    assert.ok(resumed.final.draftIndex >= 4);
    assert.equal(fake.calls.some(row => row.task === "script-outline"), false);
    assert.equal(fake.calls.some(row => row.task === "script-draft"), false);
    assert.ok(fake.calls.filter(row => row.task === "script-revise").length >= 1);
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
}

function testPackageWriter() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w690h-script-package-"));
  try {
    const makeJson = (relative, value) => {
      const file = path.join(tempRoot, relative);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, JSON.stringify(value, null, 2));
    };
    makeJson("build/intelligence/channel_profile.json", {});
    makeJson("research/EP002/evidence_queries.json", {schemaVersion: 1, episode: "EP002", items: []});
    makeJson("research/EP002/evidence_research.json", {schemaVersion: 1, episode: "EP002", results: []});
    const narration = "The record shows how engineers changed the river crossing for nearby workers. Their decision kept the project moving while the water continued downstream.";
    const title = "How Engineers Changed the River Crossing";
    const scriptText = `# ${title}\n\n${narration}\n`;
    const sourcesDoc = {
      schemaVersion: 1,
      sources: [
        {id: "S1", url: "https://primary.example.org/record", title: "Engineering field record", accessedAt: "2026-10-20", publisher: "Primary Archive"},
        {id: "S2", url: "https://independent.example.net/report", title: "Independent project report", accessedAt: "2026-10-20", publisher: "Independent Records Office"},
      ],
      claims: [{id: "C1", status: "verified", claim: "Engineers changed the river crossing while work continued.", sourceIds: ["S1", "S2"]}],
    };
    const beat = {
      id: "b_1", narration, approxDurationSec: 12, visualIntent: "Show the documented river crossing and construction activity.",
      visualAnchors: ["river crossing", "construction activity"], queryFamilies: ["river crossing engineering", "construction field records"],
      anchors: {orgs: [], people: [], places: ["river crossing"], dates: [], objects: ["engineering works"], actions: ["changing the river crossing"]},
      claimIds: ["C1"], sourceIds: ["S1", "S2"], sectionStart: false,
    };
    const beatsDoc = {schemaVersion: 1, episode: "EP002", beats: [beat]};
    const packageDir = path.join(tempRoot, "scripts", "EP002");
    const final = {draftIndex: 4, title, text: scriptText, beats: [beat], beatsDoc, authoringDrafts: [{draftIndex: 1, score: {draftIndex: 1, metrics: {}, checks: [], score: 0}, routes: {authoring: "script-draft"}, hashes: {outputSha256: "fixture"}}]};
    const result = writeP01Package({root: tempRoot, episode: "EP002", final, research: sourcesDoc, channel: {targetWpm: 145}});
    assert.equal(result.validation.ok, true, result.validation.errors.join("; "));
    for (const filename of ["script.md", "narration.txt", "beats.json", "sources.json", "pronunciations.json", "authoring_manifest.json", "standards_preflight.json"]) {
      assert.ok(fs.existsSync(path.join(packageDir, filename)), `${filename} should be present`);
    }
    assert.ok(fs.existsSync(path.join(tempRoot, "metadata", "EP002", "youtube.md")));
    const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, "authoring_manifest.json"), "utf8"));
    assert.equal(manifest.drafts[0].score.score, 0);
    assert.deepEqual(manifest.routes.tasks, ["script-draft"]);

    // Re-authoring keeps the previous run's narration alignment, which any engine release makes stale (EP001 A04 re-run
    // 2026-10-22 failed channel-standards-unavailable). A04 precedes A05, so stale times re-hooks from beat estimates, recorded.
    const gitRun = (...args) => { const run = spawnSync("git", args, {cwd: tempRoot, encoding: "utf8", windowsHide: true, shell: false}); assert.equal(run.status, 0, run.stderr); };
    gitRun("init", "-q"); gitRun("-c", "user.email=t@example.test", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "engine");
    assert.deepEqual(preflightNarrationTiming({root: tempRoot, episodeId: "EP002"}), {transcript: null, timingFallback: "NARRATION_ALIGNMENT_MISSING"});
    const audioFile = path.join(tempRoot, "fixture-voice.mp3"); fs.writeFileSync(audioFile, "fixture narration audio bytes");
    const audioHash = crypto.createHash("sha256").update(fs.readFileSync(audioFile)).digest("hex");
    const transcript = {audioSha256: audioHash, audioDurationMs: 1000, sampleRateHz: 48000, audioFile: "fixture-voice.mp3", words: [{text: "Engineers", start: 0, end: 0.3, confidence: 0.99}]};
    fs.mkdirSync(path.join(tempRoot, "videos", "EP002", "build", "transcript"), {recursive: true});
    fs.writeFileSync(path.join(tempRoot, "videos", "EP002", "build", "transcript", "audio.json"), JSON.stringify(transcript));
    writeNarrationAlignmentArtifact({root: tempRoot, episode: "EP002", artifact: adaptRetainedS05({transcript, audio: {sha256: audioHash, durationMs: 1000, sampleRateHz: 48000}, chapters: [], episodeId: "EP002", engineCommit: "a".repeat(40)})});
    assert.deepEqual(preflightNarrationTiming({root: tempRoot, episodeId: "EP002"}), {transcript: null, timingFallback: "NARRATION_ALIGNMENT_STALE"});
    // Only missing/stale fall back: an alignment that disagrees with its retained transcript still fails.
    fs.writeFileSync(path.join(tempRoot, "videos", "EP002", "build", "transcript", "audio.json"), "{not json");
    assert.throws(() => preflightNarrationTiming({root: tempRoot, episodeId: "EP002"}), error => error.code === "NARRATION_ALIGNMENT_SCHEMA");
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
}

testScoreDraft();
await testRevisionLoop();
await testPlateau();
await testBlindSeedAndResume();
await testResumeFromDraftFiles();
testPackageWriter();
console.log("test_w690h_script_authoring: all assertions passed");
