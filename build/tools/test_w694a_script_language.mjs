#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {normalizeWords, languageFindings, originalityFindings, superlativeFindings} from "./lib/script_language.mjs";
import {readEpisodeMemory, recordEpisode, priorEpisodes} from "./lib/episode_memory.mjs";
import {authorScript, scoreDraft, writeP01Package} from "./lib/script_authoring.mjs";
import {GATE_FILES_AUTO, GATE_FILES_HARDCODED} from "./lib/gate_file_tiers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const policy = JSON.parse(fs.readFileSync(path.join(root, "build/config/script_language_policy.json"), "utf8"));
const claim = {id: "C1", status: "verified", claim: "A documented fact with independent support.", sourceIds: ["S1", "S2"]};
const research = {
  claims: [claim, {id: "C2", status: "verified", claim: "A second documented fact.", sourceIds: ["S1", "S2"]}],
};
const compliancePolicy = {sensitive: {titleThumbnailForbiddenTerms: ["gore"]}};

function testHardBanCategoriesAndNormalization() {
  const samples = [
    ["aiTells", "tapestry"],
    ["faceless", "buckle up"],
    ["misleading", "shocking truth"],
    ["graphic", "bloodbath"],
  ];
  for (const [category, phrase] of samples) {
    const findings = languageFindings({
      narration: phrase,
      beats: [{beatId: `beat-${category}`, narration: phrase}],
      minutes: 10,
      policy,
    });
    const match = findings.find(row => row.rule === `hardBan.${category}` && row.phrase === phrase);
    assert.ok(match, `${category} hard ban should be caught`);
    assert.deepEqual(match.beatIds, [`beat-${category}`]);
  }

  const apostrophe = languageFindings({narration: "IT’S worth noting", minutes: 10, policy});
  assert.ok(apostrophe.some(row => row.phrase === "it's worth noting"), "curly apostrophes should normalize");
  const hyphen = languageFindings({narration: "The bridge was ever evolving", minutes: 10, policy});
  assert.ok(hyphen.some(row => row.phrase === "ever-evolving"), "hyphens and spaces should match equivalently");
  assert.deepEqual(normalizeWords("DON’T call it ever-evolving"), ["don't", "call", "it", "ever", "evolving"]);
}

function testCapsAndSentenceStarts() {
  const within = languageFindings({narration: "Imagine the route. Imagine the valley.", minutes: 10, policy});
  assert.equal(within.some(row => row.phrase === "imagine"), false, "two uses fit the ten-minute cap");
  const over = languageFindings({
    narration: "Imagine the route. Imagine the valley. Imagine the bridge.",
    beats: [{beatId: "capped", narration: "Imagine the route. Imagine the valley. Imagine the bridge."}],
    minutes: 10,
    policy,
  });
  const capped = over.find(row => row.rule === "capped" && row.phrase === "imagine");
  assert.equal(capped?.count, 3);
  assert.equal(capped?.limit, 2);
  assert.deepEqual(capped?.beatIds, ["capped"]);

  const sentenceStarts = languageFindings({
    narration: "Moreover, the record is brief. Ultimately, one route remains. Ultimately, the crew decides.",
    beats: [{beatId: "starts", narration: "Moreover, the record is brief. Ultimately, one route remains. Ultimately, the crew decides."}],
    minutes: 10,
    policy,
  }).filter(row => row.rule === "sentenceStartCaps");
  assert.ok(sentenceStarts.some(row => row.phrase === "Moreover" && row.count === 1 && row.limit === 0));
  assert.ok(sentenceStarts.some(row => row.phrase === "Ultimately" && row.count === 2 && row.limit === 1));
}

function testSuperlatives() {
  const beat = {beatId: "largest", narration: "This is the largest bridge.", claimIds: ["C1"]};
  const unsupported = superlativeFindings({beats: [beat], claimsById: new Map(), policy});
  assert.ok(unsupported.some(row => row.phrase === "largest" && row.beatIds.includes("largest")));
  const supported = superlativeFindings({
    beats: [beat],
    claimsById: new Map([["C1", {text: "The largest bridge appears in the engineering register."}]]),
    policy,
  });
  assert.deepEqual(supported, []);
}

function testCompetitorOverlap() {
  const copied = "amber river crews carried timber across the narrow valley before winter arrived";
  const findings = originalityFindings({
    narration: copied,
    beats: [{beatId: "copied", narration: copied}],
    competitorTexts: [{id: "source-video", transcript: copied}],
    policy,
  });
  assert.ok(findings.some(row => row.rule === "competitors.ngram" && row.count > 2 && row.beatIds.includes("copied")));
  assert.ok(findings.some(row => row.rule === "competitors.hardNgram" && row.count > 0 && row.beatIds.includes("copied")));
}

function testPriorEpisodeMemoryFindings() {
  const coldOpen = "red stone bridge carries water through the northern valley";
  const fact = "The survey recorded a river crossing beside the old mill";
  const memory = {
    schemaVersion: "EpisodeMemoryV1",
    episodes: [{
      episode: "EP001",
      title: "The Northern Bridge",
      angle: "A survey changes the route",
      coldOpen,
      chapterTitles: ["The Northern Bridge"],
      claims: [{id: "old-fact", text: fact}],
      narration: `${coldOpen}. ${fact}. Workers later changed the path toward the town.`,
    }],
  };
  const beat = {
    beatId: "callback-beat",
    narration: `${coldOpen}. ${fact}. The team follows the record.`,
    claimIds: ["C1"],
    purpose: "The Northern Bridge",
  };
  const findings = originalityFindings({
    narration: beat.narration,
    beats: [beat],
    memory,
    episode: "EP002",
    hook: coldOpen,
    chapterTitles: ["The Northern Bridge"],
    policy,
  });
  assert.ok(findings.some(row => row.rule === "priorEpisodes.ngram" && row.episode === "EP001"));
  assert.ok(findings.some(row => row.rule === "priorEpisodes.hookJaccard3" && row.episode === "EP001" && row.count > 0.15));
  assert.ok(findings.some(row => row.rule === "priorEpisodes.chapterTitle" && row.phrase === "The Northern Bridge"));
  assert.ok(findings.some(row => row.rule === "priorEpisodes.claimText" && row.phrase === fact && row.beatIds.includes("callback-beat")));

  const callbackFindings = originalityFindings({
    narration: beat.narration,
    beats: [{...beat, callbackOf: "EP001:old-fact"}],
    memory,
    episode: "EP002",
    hook: "A different opening with other words throughout",
    chapterTitles: [],
    policy,
  });
  assert.equal(callbackFindings.some(row => row.rule === "priorEpisodes.claimText"), false, "callbackOf should allow a reused fact");
}

function testSelfRepetition() {
  const repeated = "amber bridge carries winter freight along river valley";
  const text = `${repeated}. ${repeated}. ${repeated}.`;
  const findings = originalityFindings({
    narration: text,
    beats: [{beatId: "repeating", narration: text, claimIds: ["C1"]}],
    policy,
  });
  assert.ok(findings.some(row => row.rule === "self.ngram" && row.count > 2 && row.beatIds.includes("repeating")));

  const claimBeats = [
    {beatId: "one", narration: "An archive follows the western route.", claimIds: ["C1"]},
    {beatId: "two", narration: "A field note describes the eastern route.", claimIds: ["C1"]},
    {beatId: "three", narration: "A later record confirms the river route.", claimIds: ["C1"]},
  ];
  const reused = originalityFindings({narration: claimBeats.map(row => row.narration).join(" "), beats: claimBeats, policy});
  assert.ok(reused.some(row => row.rule === "self.claimReuse" && row.phrase === "C1" && row.beatIds.includes("three")));
  const payoff = originalityFindings({
    narration: claimBeats.map(row => row.narration).join(" "),
    beats: [...claimBeats.slice(0, 2), {...claimBeats[2], payoffOf: "opening-loop"}],
    policy,
  });
  assert.equal(payoff.some(row => row.rule === "self.claimReuse"), false, "extra claim beats with payoffOf are allowed");
}

function benchmarkFor(channel, beats) {
  const baseline = scoreDraft({draft: {draftIndex: 1, title: "A measured route", beats}, benchmark: {bands: {"wpm.overall": {p50: 150}}}, research, policy: compliancePolicy, channel});
  const metrics = baseline.metrics;
  return {
    bands: {
      "wpm.overall": {p50: 150},
      "hook.wordsFirst30s": {p25: 0, p75: 100},
      "hook.firstQuestionMs": {p50: 30_000},
      "hook.promiseCount60s": {p50: 0},
      "hook.specificsFirst60s": {p50: 0},
      openLoopsPerMin: {p50: 0},
      patternInterruptsPerMin: {p25: 0},
      "sentenceWords.p50": {p75: 100},
    },
    metrics,
  };
}

function cleanDraftFixture() {
  const alpha = number => {
    let value = number;
    let result = "";
    do {
      result = String.fromCharCode(97 + value % 26) + result;
      value = Math.floor(value / 26) - 1;
    } while (value >= 0);
    return `marker${result}`;
  };
  const sentences = ["Could two people compare valley records?"];
  for (let index = 0; index < 28; index += 1) {
    sentences.push(`The archive notes ${alpha(index * 4)} ${alpha(index * 4 + 1)} ${alpha(index * 4 + 2)} ${alpha(index * 4 + 3)}.`);
  }
  const half = Math.ceil(sentences.length / 2);
  const beats = [
    {beatId: "clean-one", narration: sentences.slice(0, half).join(" "), claimIds: ["C1"]},
    {beatId: "clean-two", narration: sentences.slice(half).join(" "), claimIds: ["C2"]},
  ];
  const count = beats.flatMap(beat => beat.narration.match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu) || []).length;
  const channel = {targetWpm: 150, targetWords: count, locale: "en-GB"};
  const benchmark = benchmarkFor(channel, beats);
  return {beats, channel, benchmark};
}

function testScoreDraftChecks() {
  const {beats, channel, benchmark} = cleanDraftFixture();
  const clean = scoreDraft({
    draft: {draftIndex: 4, title: "A measured route", beats},
    benchmark,
    research,
    policy: compliancePolicy,
    channel,
    languagePolicy: policy,
    competitorTexts: [],
    memory: {schemaVersion: "EpisodeMemoryV1", episodes: []},
    episodeInputs: {episode: "EP002", chapterTitles: ["Route records", "Field notes"]},
  });
  const newChecks = clean.checks.filter(row => row.id.startsWith("language.") || row.id.startsWith("claims.superlatives") || row.id.startsWith("originality."));
  assert.equal(newChecks.length, 7);
  assert.ok(newChecks.every(row => row.status === "PASS"), JSON.stringify(newChecks));

  const baselineA = scoreDraft({draft: {draftIndex: 4, title: "A measured route", beats}, benchmark, research, policy: compliancePolicy, channel});
  const baselineB = scoreDraft({draft: {draftIndex: 4, title: "A measured route", beats}, benchmark, research, policy: compliancePolicy, channel});
  assert.deepEqual(baselineA, baselineB);
  assert.equal(baselineA.checks.some(row => row.id.startsWith("language.") || row.id.startsWith("originality.")), false);
}

async function testAuthorScriptPassThrough() {
  const benchmark = {
    bands: {
      "wpm.overall": {p50: 150},
      "hook.wordsFirst30s": {p25: 0, p75: 100},
      "hook.firstQuestionMs": {p50: 30_000},
      "hook.promiseCount60s": {p50: 0},
      "hook.specificsFirst60s": {p50: 0},
      openLoopsPerMin: {p50: 0},
      patternInterruptsPerMin: {p25: 0},
      "sentenceWords.p50": {p75: 100},
    },
  };
  const shotBank = {items: [{id: "B1"}, {id: "B2"}]};
  const channel = {targetWpm: 150, targetWords: 30, locale: "en-GB"};
  const generated = {
    title: "The bridge route",
    beats: [
      {beatId: "a", narration: "Delve into the bridge. Officials check the archive.", claimIds: ["C1"], shotBankIds: ["B1"]},
      {beatId: "b", narration: "Workers trace another route. The record answers why.", claimIds: ["C2"], shotBankIds: ["B2"]},
    ],
  };
  const callModel = async task => {
    if (task === "script-outline") return JSON.stringify({beats: [
      {beatId: "a", purpose: "The bridge records", claimIds: ["C1"], shotBankIds: ["B1"]},
      {beatId: "b", purpose: "The route records", claimIds: ["C2"], shotBankIds: ["B2"]},
    ]});
    if (task === "script-draft" || task === "script-revise") return JSON.stringify(generated);
    if (task === "script-independent-review") return JSON.stringify({findings: [
      {rank: 1, retentionImpact: "high", failedCheckId: "language.hardBan", benchmark: {limit: 0}, reason: "A banned phrase remains.", recommendedChange: "Remove the phrase."},
    ], summary: "Resolve the language gate."});
    if (task === "script-pairwise-review") return JSON.stringify({comparisons: [
      {comparisonId: "comparison-1", winner: "A", reason: "The opening makes a clear promise."},
      {comparisonId: "comparison-2", winner: "A", reason: "The opening is specific."},
    ]});
    throw new Error(`unexpected authoring task ${task}`);
  };
  const result = await authorScript({
    topic: {id: "topic-episode", title: "The bridge route", angle: "How the route changed"},
    research,
    shotBank,
    benchmark,
    policy: compliancePolicy,
    channel,
    competitorTranscripts: ["The northern record shows another route.", "Workers followed the river west."],
    languagePolicy: policy,
    memory: {schemaVersion: "EpisodeMemoryV1", episodes: []},
    episodeInputs: {episode: "EP003", angle: "How the route changed"},
    callModel,
    minRevisions: 3,
    maxRevisions: 3,
  });
  assert.ok(result.drafts.length >= 4);
  assert.ok(result.drafts.every(row => row.score.checks.some(check => check.id === "language.hardBan")));
  assert.equal(result.drafts[0].score.checks.find(row => row.id === "language.hardBan").status, "FAIL");
}

function testEpisodeMemoryUpsert() {
  const tempRoot = fs.mkdtempSync(path.join(process.cwd(), ".w694a-memory-test-"));
  try {
    assert.deepEqual(readEpisodeMemory(tempRoot, "test-channel").episodes, []);
    recordEpisode({
      root: tempRoot, channelSlug: "test-channel", episode: "EP001", title: "First title", angle: "First angle",
      coldOpen: "A short opening.", chapterTitles: ["Opening"], claims: [{id: "C1", text: "A sourced claim."}], narration: "First narration.",
    });
    recordEpisode({
      root: tempRoot, channelSlug: "test-channel", episode: "EP002", title: "Second title", angle: "Second angle",
      coldOpen: "Another opening.", chapterTitles: ["The route"], claims: [{id: "C2", text: "Another sourced claim."}], narration: "Second narration.",
    });
    recordEpisode({
      root: tempRoot, channelSlug: "test-channel", episode: "EP002", title: "Updated title", angle: "Updated angle",
      coldOpen: "Revised opening.", chapterTitles: ["Updated route"], claims: [{id: "C3", text: "Updated sourced claim."}], narration: "Updated narration.",
    });
    const memory = readEpisodeMemory(tempRoot, "test-channel");
    assert.equal(memory.episodes.length, 2, "recordEpisode should upsert by episode");
    assert.equal(memory.episodes[1].title, "Updated title");
    assert.deepEqual(priorEpisodes(memory, "EP002").map(row => row.episode), ["EP001"]);
    assert.equal(JSON.parse(fs.readFileSync(path.join(tempRoot, "research/channels/test-channel/episode_memory.json"), "utf8")).episodes.length, 2);
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
}

function testPackageMemoryHook() {
  const tempRoot = fs.mkdtempSync(path.join(process.cwd(), ".w694a-package-test-"));
  try {
    const writeJson = (relative, value) => {
      const file = path.join(tempRoot, relative);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    };
    writeJson("build/intelligence/channel_profile.json", {});
    writeJson("videos/EP002/build/transcript/audio.json", {schemaVersion: 1, episode: "EP002"});
    writeJson("videos/EP002/build/transcript/narration_alignment.v1.json", {schemaVersion: 1, episode: "EP002"});
    writeJson("research/EP002/evidence_queries.json", {schemaVersion: 1, episode: "EP002", items: []});
    writeJson("research/EP002/evidence_research.json", {schemaVersion: 1, episode: "EP002", results: []});
    const narration = "The record shows how crews changed the river crossing for nearby workers.";
    const sources = [
      {id: "S1", url: "https://primary.example.org/record", title: "Field record", accessedAt: "2026-10-20", publisher: "Primary Archive"},
      {id: "S2", url: "https://independent.example.net/report", title: "Project report", accessedAt: "2026-10-20", publisher: "Independent Archive"},
    ];
    const claimRow = {id: "C1", status: "verified", claim: "Crews changed the river crossing.", sourceIds: ["S1", "S2"]};
    const beat = {
      id: "beat-one", narration, approxDurationSec: 12,
      visualIntent: "Show the river crossing and the documented construction work.",
      visualAnchors: ["river crossing", "construction work"],
      queryFamilies: ["river crossing record", "construction archive"],
      anchors: {orgs: [], people: [], places: ["river crossing"], dates: [], objects: ["crossing"], actions: ["changing the route"]},
      claimIds: ["C1"], sourceIds: ["S1", "S2"], sectionStart: false,
    };
    writeP01Package({
      root: tempRoot,
      episode: "EP002",
      final: {draftIndex: 4, title: "The River Crossing", beats: [beat]},
      research: {sources, claims: [claimRow]},
      channel: {channel_id: "test-channel", targetWpm: 150},
      episodeInputs: {angle: "How crews changed the route", chapterTitles: ["The Crossing"]},
    });
    const memory = readEpisodeMemory(tempRoot, "test-channel");
    assert.equal(memory.episodes.length, 1);
    assert.equal(memory.episodes[0].title, "The River Crossing");
    assert.equal(memory.episodes[0].angle, "How crews changed the route");
    assert.equal(memory.episodes[0].chapterTitles[0], "The Crossing");
    assert.equal(memory.episodes[0].claims[0].id, "C1");
    assert.ok(memory.episodes[0].coldOpen.startsWith("The record shows"));
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
}

function testPolicyRegistration() {
  const registry = JSON.parse(fs.readFileSync(path.join(root, "build/config/rule_registry.json"), "utf8"));
  const languageConfig = registry.configCoverage.findIndex(row => row.file === "build/config/script_language_policy.json" && row.tier === "HARDCODED");
  const authoringMap = registry.configCoverage.findIndex(row => row.file === "production/AUTHORING_MAP.json");
  assert.equal(languageConfig, authoringMap + 1);
  const mainRow = registry.rules.findIndex(row => row.id === "script-language-originality-episode-memory");
  const priorRow = registry.rules.findIndex(row => row.id === "script-authoring-scored-revisions");
  assert.equal(mainRow, priorRow + 1);
  assert.equal(registry.rules[mainRow + 1]?.id, "config-policy-script-language-policy");
  const hardcodedIndex = GATE_FILES_HARDCODED.indexOf("build/config/script_language_policy.json");
  assert.equal(GATE_FILES_HARDCODED[hardcodedIndex - 1], "production/AUTHORING_MAP.json");
  const testIndex = GATE_FILES_AUTO.indexOf("build/tools/test_w690h_script_authoring.mjs");
  assert.deepEqual(GATE_FILES_AUTO.slice(testIndex + 1, testIndex + 4), [
    "build/tools/lib/script_language.mjs",
    "build/tools/lib/episode_memory.mjs",
    "build/tools/test_w694a_script_language.mjs",
  ]);
}

testHardBanCategoriesAndNormalization();
testCapsAndSentenceStarts();
testSuperlatives();
testCompetitorOverlap();
testPriorEpisodeMemoryFindings();
testSelfRepetition();
testScoreDraftChecks();
await testAuthorScriptPassThrough();
testEpisodeMemoryUpsert();
testPackageMemoryHook();
testPolicyRegistration();
console.log("test_w694a_script_language: all assertions passed");
