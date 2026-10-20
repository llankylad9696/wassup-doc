#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runAuthorScriptCli} from "./author_script.mjs";
import {authorScriptInputIdentity, createPackageBrief, eligibleDraftsForSelection, scoreDraft, writeP01Package} from "./lib/script_authoring.mjs";
import {validatePackagingPatterns} from "./lib/youtube_packaging.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const patternsDoc = JSON.parse(fs.readFileSync(path.join(root, "research/channels/engineering-megaprojects/packaging_patterns.json"), "utf8"));
validatePackagingPatterns(patternsDoc, {nicheId: patternsDoc.nicheId});
const packagingPatterns = {
  ...patternsDoc,
  path: "research/channels/engineering-megaprojects/packaging_patterns.json",
  sha256: crypto.createHash("sha256").update(fs.readFileSync(path.join(root, "research/channels/engineering-megaprojects/packaging_patterns.json"))).digest("hex"),
};
const research = {
  schemaVersion: "ClaimLedgerV1",
  claims: [{id: "C1", status: "verified", text: "Engineers rerouted the river through a documented channel beside the work site.", sourceIds: ["S1", "S2"]}],
  sources: [
    {id: "S1", title: "Primary record", url: "https://example.org/primary", accessedAt: "2026-10-20", publisher: "Primary Archive"},
    {id: "S2", title: "Independent account", url: "https://example.net/independent", accessedAt: "2026-10-20", publisher: "Independent Archive"},
  ],
};
const audienceBrief = {promise: "Explain the engineering choice.", angle: "Follow the river route and its effect on the work site."};
const patterns = patternsDoc.patterns;
const packageBriefFields = {
  promise: "See how engineers rerouted the river.",
  promiseTerms: ["engineers", "river"],
  titleDirections: patterns.slice(0, 3).map((pattern, index) => ({
    patternId: pattern.id,
    formulaId: pattern.titleFormula.id,
    text: ["How the river route changed", "Why the project faced two choices", "What the records reveal about the route"][index],
  })),
  thumbnailConcepts: {
    "object-hero": {subject: "the river channel beside the work site", copyIdea: "River route revealed"},
    "contrast-versus": {subject: "the original route beside the redirected channel", copyIdea: "Two routes collide"},
    "text-led-curiosity": {subject: "the engineering plan and its constraint", copyIdea: "Why this route"},
  },
  payoffBySec: 45,
};

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function briefWith(overrides = {}) {
  return {
    ...structuredClone(packageBriefFields),
    ...overrides,
  };
}

async function testPackageBriefRetryAndCheckpoint() {
  const invalidRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w700a-invalid-package-"));
  const validRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w700a-valid-package-"));
  try {
    const invalid = briefWith({
      promiseTerms: ["engineers", "notverified"],
      titleDirections: packageBriefFields.titleDirections.map(row => ({...row, patternId: "unknown-pattern", formulaId: "unknown-formula"})),
      thumbnailConcepts: {
        ...packageBriefFields.thumbnailConcepts,
        "object-hero": {...packageBriefFields.thumbnailConcepts["object-hero"], copyIdea: "one two three four five"},
      },
    });
    const calls = [];
    const callModel = async (task, input) => {
      calls.push({task, input});
      return JSON.stringify(invalid);
    };
    await assert.rejects(createPackageBrief({
      callModel, topic: {id: "fixture-topic", title: "A river engineering project"}, audienceBrief,
      packagingPatterns, research, root: invalidRoot, episode: "EP902", inputIdentitySha256: "a".repeat(64),
    }), /rejected after one retry.*absent from verified research text.*existing patternId and formulaId.*two to four words/s);
    assert.equal(calls.length, 2, "invalid package brief gets exactly one retry");
    assert.ok(calls.every(row => row.task === "script-package-brief"));
    assert.match(calls[1].input.user, /PREVIOUS VALIDATION ERRORS/);
    assert.equal(fs.existsSync(path.join(invalidRoot, "scripts/EP902/drafts/package_brief.json")), false);

    const validCalls = [];
    const valid = await createPackageBrief({
      callModel: async (task, input) => { validCalls.push({task, input}); return JSON.stringify(packageBriefFields); },
      topic: {id: "fixture-topic", title: "A river engineering project"}, audienceBrief,
      packagingPatterns, research, root: validRoot, episode: "EP902", inputIdentitySha256: "b".repeat(64),
    });
    assert.equal(validCalls.length, 1);
    assert.equal(valid.sha256, crypto.createHash("sha256").update(canonical(packageBriefFields)).digest("hex"));
    const checkpoint = JSON.parse(fs.readFileSync(path.join(validRoot, "scripts/EP902/drafts/package_brief.json"), "utf8"));
    assert.deepEqual(checkpoint.packageBrief, valid, "valid brief is checkpointed in the authoring drafts folder");
    const resumedCalls = [];
    const resumed = await createPackageBrief({
      callModel: async (...args) => { resumedCalls.push(args); throw new Error("cached package brief should be reused"); },
      topic: {id: "fixture-topic", title: "A river engineering project"}, audienceBrief,
      packagingPatterns, research, root: validRoot, episode: "EP902", inputIdentitySha256: "b".repeat(64),
    });
    assert.deepEqual(resumed, valid);
    assert.equal(resumedCalls.length, 0, "matching package brief checkpoint avoids another model call");
    return valid;
  } finally {
    fs.rmSync(invalidRoot, {recursive: true, force: true});
    fs.rmSync(validRoot, {recursive: true, force: true});
  }
}

function testScoreAndSelection(packageBrief) {
  const benchmark = {bands: {
    "wpm.overall": {p25: 110, p50: 120, p75: 130},
    "hook.wordsFirst30s": {p25: 0, p50: 5, p75: 60},
    "hook.firstQuestionMs": {p25: 1000, p50: 30000, p75: 60000},
    "hook.promiseCount60s": {p25: 0, p50: 0, p75: 2},
    "hook.specificsFirst60s": {p25: 0, p50: 0, p75: 3},
    openLoopsPerMin: {p25: 0, p50: 0, p75: 2},
    patternInterruptsPerMin: {p25: 0, p50: 0, p75: 4},
    "sentenceWords.p50": {p25: 1, p50: 10, p75: 40},
    durationMs: {p25: 40000, p50: 60000, p75: 80000},
  }};
  const channel = {targetWpm: 120, targetWords: 100, locale: "en-GB"};
  const scorePackageBrief = {...packageBrief, payoffBySec: 20};
  const filler = "Records describe the route in careful detail while crews compared each measured section before work continued.";
  const tooLate = `${Array.from({length: 5}, () => filler).join(" ")} Engineers rerouted the river through the documented channel beside the work site.`;
  const delivers = `Engineers rerouted the river through a documented channel beside the work site. ${Array.from({length: 5}, () => filler).join(" ")}`;
  const score = narration => scoreDraft({
    draft: {draftIndex: 4, title: "The Documented River Route", beats: [{beatId: "b1", narration, claimIds: ["C1"]}]},
    benchmark, research, policy: {sensitive: {titleThumbnailForbiddenTerms: ["gore"]}}, channel, packageBrief: scorePackageBrief,
  });
  const badScore = score(tooLate);
  const goodScore = score(delivers);
  assert.equal(badScore.checks.find(row => row.id === "package-promise-opening").status, "FAIL");
  assert.equal(goodScore.checks.find(row => row.id === "package-promise-opening").status, "PASS");
  const bad = {draftIndex: 4, score: {...badScore, score: 100}};
  const good = {draftIndex: 5, score: {...goodScore, score: 20}};
  const eligible = eligibleDraftsForSelection([bad, good], 3, scorePackageBrief);
  assert.deepEqual(eligible, [good], "a higher-scoring draft that misses the package promise is ineligible");
  assert.equal(eligible.reduce((best, row) => row.score.score >= best.score.score ? row : best), good);
}

function testManifest(packageBrief) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w700a-manifest-"));
  try {
    const putJson = (relative, value) => {
      const file = path.join(tempRoot, relative);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, JSON.stringify(value, null, 2));
    };
    putJson("build/intelligence/channel_profile.json", {});
    putJson("videos/EP902/build/transcript/audio.json", {schemaVersion: 1, episode: "EP902"});
    putJson("videos/EP902/build/transcript/narration_alignment.v1.json", {schemaVersion: 1, episode: "EP902"});
    putJson("research/EP902/evidence_queries.json", {schemaVersion: 1, episode: "EP902", items: []});
    putJson("research/EP902/evidence_research.json", {schemaVersion: 1, episode: "EP902", results: []});
    const narration = "Engineers rerouted the river through a documented channel beside the work site.";
    const title = "How Engineers Rerouted the River";
    const beat = {
      id: "b_1", narration, approxDurationSec: 14, visualIntent: "Show the documented river channel and engineering work site.",
      visualAnchors: ["river channel", "engineering work site"], queryFamilies: ["river channel records", "engineering work site"],
      anchors: {orgs: [], people: [], places: ["river work site"], dates: [], objects: ["river channel"], actions: ["rerouting a river"]},
      claimIds: ["C1"], sourceIds: ["S1", "S2"], sectionStart: false,
    };
    const final = {
      draftIndex: 4, title, text: `# ${title}\n\n${narration}\n`, beats: [beat], packageBrief,
      authoringDrafts: [{draftIndex: 1, score: {draftIndex: 1, metrics: {}, checks: [], score: 0}, routes: {authoring: "script-draft"}, hashes: {outputSha256: "fixture"}}],
    };
    const result = writeP01Package({root: tempRoot, episode: "EP902", final, research, channel: {targetWpm: 145}});
    assert.equal(result.validation.ok, true, result.validation.errors.join("; "));
    const manifest = JSON.parse(fs.readFileSync(path.join(tempRoot, "scripts/EP902/authoring_manifest.json"), "utf8"));
    assert.deepEqual(manifest.packageBrief, packageBrief);
    const {sha256, ...fields} = packageBrief;
    assert.equal(manifest.packageBrief.sha256, crypto.createHash("sha256").update(canonical(fields)).digest("hex"));
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
}

async function testMissingPatternsFailBeforeModelCall() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w700a-missing-patterns-"));
  let modelCalls = 0;
  try {
    const putJson = (relative, value) => {
      const file = path.join(tempRoot, relative);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, JSON.stringify(value, null, 2));
    };
    putJson("build/intelligence/channel_profile.json", {targetWpm: 120, targetWords: 100});
    putJson("build/channel_project.json", {domainStrategy: "engineering-megaprojects"});
    const benchmarkFile = path.join(tempRoot, "benchmark.json");
    putJson("benchmark.json", {videos: ["competitor-one", "competitor-two"].map(videoId => ({videoId, status: "ok"})), bands: {"durationMs": {p50: 50000}}});
    putJson("research.json", research);
    putJson("shot-bank.json", {items: [{id: "B1"}]});
    for (const videoId of ["competitor-one", "competitor-two"]) {
      const file = path.join(tempRoot, "raw", videoId, `${videoId}.en.vtt`);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, `WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nThe project record follows the river route.\n`);
    }
    const error = await runAuthorScriptCli([
      "--episode", "EP902",
      "--topic", JSON.stringify({id: "topic", title: "A river engineering project"}),
      "--research", path.join(tempRoot, "research.json"),
      "--shot-bank", path.join(tempRoot, "shot-bank.json"),
      "--benchmark", benchmarkFile,
      "--competitors", "competitor-one,competitor-two",
    ], {root: tempRoot, runTask: async () => { modelCalls += 1; throw new Error("model call must not run"); }}).then(() => null, caught => caught);
    assert.match(error?.message || "", /required channel packaging patterns file is missing/);
    assert.equal(modelCalls, 0, "missing patterns fail before any model call");
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
}

async function testPackageBrief() {
  const baseIdentity = {
    topic: {id: "fixture-topic"}, research, shotBank: {items: []}, benchmark: {bands: {}},
    policy: {}, channel: {}, competitorTranscripts: [],
  };
  const original = authorScriptInputIdentity({...baseIdentity, packagingPatterns});
  const changed = authorScriptInputIdentity({...baseIdentity, packagingPatterns: {...packagingPatterns, sha256: "f".repeat(64)}});
  assert.notEqual(original, changed, "packaging pattern file hash participates in authoring input identity");
  const packageBrief = await testPackageBriefRetryAndCheckpoint();
  testScoreAndSelection(packageBrief);
  testManifest(packageBrief);
  await testMissingPatternsFailBeforeModelCall();
}

await testPackageBrief();
console.log("test_w700a_package_brief: all assertions passed");
