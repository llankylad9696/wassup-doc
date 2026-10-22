#!/usr/bin/env node
import {typedAnchorReply} from "./fixtures/typed_anchor_responder.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {authorScript} from "./lib/script_authoring.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const compliancePolicy = {sensitive: {titleThumbnailForbiddenTerms: ["gore"]}};
const languagePolicy = JSON.parse(fs.readFileSync(path.join(root, "build/config/script_language_policy.json"), "utf8"));
const research = {
  schemaVersion: "ClaimLedgerV1",
  claims: [
    {id: "C1", status: "verified", text: "Engineers routed the river around the work site in 1931.", sourceIds: ["S1", "S2"]},
    {id: "C2", status: "unverified", text: "A disputed project detail.", sourceIds: []},
  ],
  sources: [{id: "S1"}, {id: "S2"}],
};
const shotBank = {items: [{id: "B1", title: "River work site", description: "A documented river engineering work site."}]};
const benchmark = {bands: {
  "wpm.overall": {p25: 140, p50: 150, p75: 160},
  "hook.wordsFirst30s": {p25: 0, p50: 25, p75: 80},
  "hook.firstQuestionMs": {p25: 1000, p50: 30000, p75: 60000},
  "hook.promiseCount60s": {p25: 0, p50: 0, p75: 2},
  "hook.specificsFirst60s": {p25: 0, p50: 0, p75: 3},
  openLoopsPerMin: {p25: 0, p50: 0, p75: 2},
  patternInterruptsPerMin: {p25: 0, p50: 0, p75: 4},
  "sentenceWords.p50": {p25: 1, p50: 14, p75: 40},
  "chapters.meanMs": {p25: 1000, p50: 30000, p75: 90000},
  durationMs: {p25: 40000, p50: 64000, p75: 80000},
}};
const channel = {channel_id: "test-channel", targetWpm: 150, targetWords: 160, locale: "en-GB"};
const competitors = [
  {id: "competitor-one", opening: "A survey crew records a route through the western valley.", transcript: "A survey crew records a route through the western valley. " + "amber bridge stone valley crew records survey route measured river channel ".repeat(2)},
  {id: "competitor-two", opening: "An engineer traces the river before the workers arrive.", transcript: "An engineer traces the river before the workers arrive."},
];
const priorPhrase = "silver archive records map the northern channel before workers changed direction";
const competitorPhrase = "amber bridge stone valley crew records survey route measured river channel";
const memory = {
  schemaVersion: "EpisodeMemoryV1",
  channelSlug: channel.channel_id,
  episodes: [{
    episode: "EP001", title: "A Different Crossing", angle: "How crews changed a route",
    coldOpen: "violet hills frame a quiet waterway beyond the old field station",
    chapterTitles: ["The earlier survey"], claims: [{id: "OLD", text: "A prior documented river survey."}],
    narration: `Earlier context. ${priorPhrase}.`,
  }],
};
const audienceInsights = {
  // Real shape: insights are keyed by the channel research slug, which differs from channel_id (2026-10-21 EP001 A04).
  schemaVersion: 1, source: "competitor", channelSlug: "fixture-niche",
  createdAt: "2026-10-20T00:00:00.000Z", commentCount: 1, videoCount: 1, inputSha256: "a".repeat(64),
  questions: [{text: "Why did engineers move the river?", likes: 8, videoId: "video123"}],
  corrections: [], complaints: {}, praise: {}, topicRequests: [],
};
const improvementRules = "Answer the opening question with evidence and avoid repeating the same explanation.";
const topic = {id: "topic-one", title: "A documented river engineering project"};
const outline = {beats: Array.from({length: 4}, (_, index) => ({
  beatId: `beat-${index + 1}`, purpose: `Explain part ${index + 1} of the river project`,
  claimIds: ["C1"], shotBankIds: ["B1"],
  ...(index ? {rehook: `That choice raises question ${index + 1}.`} : {}),
}))};
const hookVariants = [
  {device: "present-day-stake", narration: "The tapestry reveals how crews moved the river downstream.", claimIds: ["C1"]},
  {device: "mystery-question", narration: "Could one hidden passage keep the river moving around the work site?", claimIds: ["C1"]},
  {device: "human-story", narration: "A survey worker watches the current as the project changes course.", claimIds: ["C1"]},
  {device: "scale-shock", narration: "Four river passages carry water past the place where workers need to build.", claimIds: ["C1"]},
  {device: "reversal", narration: "The plan seems to stop the river, but its real purpose is to guide it.", claimIds: ["C1"]},
];

function briefFor({unverified = false} = {}) {
  return {
    angle: "Follow the engineering choices that redirected the river.",
    promise: "Explain how the route worked and what it changed.",
    viewerQuestions: [{question: "Why did engineers move the river?", answerClaimIds: [unverified ? "C2" : "C1"]}],
    outOfScope: [],
    mistakesToAvoid: ["Do not overstate what the records establish."],
    competitorMoves: competitors.map(row => ({competitorId: row.id, device: "open with a concrete engineering question", whatWorks: "The stakes are clear early.", howWeBeatIt: "Answer the question with verified evidence and a human consequence."})),
    priorEpisodeExclusions: [{chapterTitles: ["The earlier survey"], coldOpen: memory.episodes[0].coldOpen, angle: "How crews changed a route", episode: "EP001"}],
    mustInclude: ["Explain the verified reason for the river route."],
  };
}

function countWords(text) {
  return (String(text).match(/[\p{L}\p{N}$%]+(?:[’'][\p{L}\p{N}]+)*/gu) || []).length;
}

function alphaToken(index) {
  let value = index;
  let result = "";
  do { result = String.fromCharCode(97 + value % 26) + result; value = Math.floor(value / 26) - 1; } while (value >= 0);
  return `ledger${result}`;
}

function generatedNarration({hook, targetWords, includeNumber = false, includePriorCopy = false, includeCompetitorCopy = false}) {
  const additions = [];
  if (includeNumber) additions.push("The route used 7 separate channels.");
  if (includePriorCopy) additions.push(`${priorPhrase}.`);
  if (includeCompetitorCopy) additions.push(`${competitorPhrase}.`);
  const starting = [hook, ...additions];
  const used = starting.reduce((sum, row) => sum + countWords(row), 0);
  const fillerCount = Math.max(0, targetWords - used);
  const filler = Array.from({length: fillerCount}, (_, index) => alphaToken(index));
  const sentences = [];
  for (let index = 0; index < filler.length; index += 11) sentences.push(`${filler.slice(index, index + 11).join(" ")}.`);
  return [...starting, ...sentences].join(" ");
}

function splitIntoBeats(text, invalidClaim = false) {
  const sentences = text.match(/[^.!?]+[.!?]?/gu)?.map(value => value.trim()).filter(Boolean) || [text];
  const groups = Array.from({length: outline.beats.length}, () => []);
  sentences.forEach((sentence, index) => groups[Math.min(groups.length - 1, Math.floor(index * groups.length / sentences.length))].push(sentence));
  return groups.map((rows, index) => ({
    beatId: `beat-${index + 1}`,
    narration: rows.join(" "),
    claimIds: invalidClaim && index === 1 ? ["C1", "C2"] : ["C1"],
    shotBankIds: ["B1"],
  }));
}

function makeCallModel({revisionPlan = null} = {}) {
  const calls = [];
  let revisions = 0;
  let lockedHook = null;
  const callModel = async (task, input) => {
    calls.push({task, input});
    if (task === "script-brief") return JSON.stringify(briefFor());
    if (task === "script-outline") return JSON.stringify(outline);
    if (task === "script-hook-variants") return JSON.stringify({variants: hookVariants});
    if (task === "script-hook-tournament") {
      const payload = JSON.parse(input.user.split("BLIND COMPARISONS:\n")[1]);
      return JSON.stringify({comparisons: payload.map(row => ({comparisonId: row.comparisonId, winner: "A", reason: "Opening A makes its central question clearer."}))});
    }
    if (task === "script-draft") {
      const lockedText = input.user.split("LOCKED COLD OPEN:\n")[1].split("\n\nTOPIC:")[0];
      lockedHook = JSON.parse(lockedText);
      const plan = revisionPlan ? revisionPlan.draft : {targetWords: 60};
      return JSON.stringify({title: "The River Route", beats: splitIntoBeats(generatedNarration({hook: lockedHook.narration, ...plan}), Boolean(plan.invalidClaim))});
    }
    if (task === "script-revise") {
      revisions += 1;
      if (!lockedHook) lockedHook = JSON.parse(input.user.split("LOCKED COLD OPEN REFERENCE:\n")[1].split("\n\nCURRENT DRAFT:")[0]);
      const plan = revisionPlan ? revisionPlan.revisions[revisions - 1] : {targetWords: 160};
      return JSON.stringify({title: plan.title || "The River Route", beats: splitIntoBeats(generatedNarration({hook: lockedHook.narration, ...plan}), Boolean(plan.invalidClaim))});
    }
    if (task === "script-independent-review") {
      const scoreText = input.user.split("SCORE CARD:\n")[1].split("\n\nBENCHMARK BANDS:")[0];
      const score = JSON.parse(scoreText);
      return JSON.stringify({
        findings: score.checks.filter(row => row.status !== "PASS").map((row, index) => ({
          rank: index + 1, retentionImpact: "medium", failedCheckId: row.id,
          benchmark: {target: row.target ?? "configured"}, reason: "The deterministic check remains below its target.",
          recommendedChange: "Revise the cited area using supported evidence.",
        })),
        summary: "Findings cite current failed checks.",
      });
    }
    if (task === "script-pairwise-review") {
      const payload = JSON.parse(input.user.split("COMPARISONS:\n")[1]);
      return JSON.stringify({comparisons: payload.map(row => ({comparisonId: row.comparisonId, winner: "A", reason: "Opening A presents a clearer question."}))});
    }
    if (task === "script-anchors") return typedAnchorReply(input.user);
    throw new Error(`unexpected task ${task}`);
  };
  return {callModel, calls};
}

function authorOptions({root: tempRoot, callModel, completedDrafts = []}) {
  return {
    root: tempRoot,
    researchSlug: "fixture-niche",
    topic,
    research,
    shotBank,
    benchmark,
    policy: compliancePolicy,
    channel,
    competitorTranscripts: competitors,
    callModel,
    languagePolicy,
    memory,
    episodeInputs: {episode: "EP002", title: topic.title, angle: "A river engineering story"},
    audienceInsights,
    improvementRules,
    seed: "writers-room-fixture",
    completedDrafts,
  };
}

async function testBriefGuard(tempRoot) {
  const fake = makeCallModel();
  fake.callModel = async (task, input) => task === "script-brief" ? JSON.stringify(briefFor({unverified: true})) : makeCallModel().callModel(task, input);
  await assert.rejects(authorScript({...authorOptions({root: tempRoot, callModel: fake.callModel}), researchSlug: channel.channel_id}), /audienceInsights do not match AudienceInsightsV1 or the active channel/);
  await assert.rejects(authorScript({...authorOptions({root: tempRoot, callModel: fake.callModel}), researchSlug: null}), /authorScript requires researchSlug/);
  await assert.rejects(authorScript(authorOptions({root: tempRoot, callModel: fake.callModel})), /unverified answerClaimId/);
}

async function testHookTournamentAndResume(tempRoot) {
  const fake = makeCallModel();
  const first = await authorScript(authorOptions({root: tempRoot, callModel: fake.callModel}));
  assert.equal(first.hookLab.dropped.length, 1);
  assert.equal(first.hookLab.dropped[0].device, "present-day-stake");
  assert.equal(first.hookLab.matches.filter(row => row.kind === "round-robin").length, 6);
  assert.equal(first.hookLab.matches.filter(row => row.kind === "competitor").length, 2);
  assert.equal(first.drafts[0].pass, "locked-hook");
  assert.ok(first.drafts[0].beats[0].narration.startsWith(first.hookLab.winner.narration));
  for (const file of ["brief.json", "hook_lab.json"]) assert.ok(fs.existsSync(path.join(tempRoot, "scripts", "EP002", "drafts", file)), `${file} checkpoint exists`);

  const firstLabels = first.hookLab.matches.map(row => row.labels);
  const secondRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w694b-deterministic-"));
  try {
    const replay = makeCallModel();
    const second = await authorScript(authorOptions({root: secondRoot, callModel: replay.callModel}));
    assert.deepEqual(second.hookLab.matches.map(row => row.labels), firstLabels, "seeded blind labels must be reproducible");
  } finally {
    fs.rmSync(secondRoot, {recursive: true, force: true});
  }

  const partial = first.drafts.slice(0, 2);
  const resumedFake = makeCallModel();
  const resumed = await authorScript(authorOptions({root: tempRoot, callModel: resumedFake.callModel, completedDrafts: partial}));
  assert.ok(resumed.drafts.length >= 4, "resume preserves the minimum three revisions");
  assert.equal(resumedFake.calls.some(row => ["script-brief", "script-hook-variants", "script-hook-tournament"].includes(row.task)), false, "brief and hook lab are reused from matching checkpoints");
  assert.ok(resumed.final.draftIndex >= 4, "draft one cannot be selected as final");
}

async function testRevisionPasses(tempRoot) {
  const revisionPlan = {
    draft: {targetWords: 60, invalidClaim: true, includeNumber: true},
    revisions: [
      {targetWords: 160, invalidClaim: true, includeNumber: true},
      {targetWords: 160, invalidClaim: false, includeNumber: true},
      {targetWords: 160, invalidClaim: false, includeNumber: false},
      {targetWords: 160, invalidClaim: false, includeNumber: false, includePriorCopy: true, includeCompetitorCopy: true, title: "Gore River Route"},
      {targetWords: 160, invalidClaim: false, includeNumber: false},
    ],
  };
  const fake = makeCallModel({revisionPlan});
  const result = await authorScript({...authorOptions({root: tempRoot, callModel: fake.callModel}), maxRevisions: 5});
  const revisionCalls = fake.calls.filter(row => row.task === "script-revise");
  assert.equal(revisionCalls.length, 5, "the pass tournament continues through the configured fifth revision");
  const passIds = revisionCalls.map(row => row.input.user.match(/for pass (R\d) \(/)?.[1]);
  assert.deepEqual(passIds, ["R1", "R2", "R3", "R4", "R4"]);
  for (const row of revisionCalls) {
    const passId = row.input.user.match(/for pass (R\d) \(/)?.[1];
    const checksText = row.input.user.split("FAILED CHECKS FOR THIS PASS ONLY:\n")[1].split("\n\nINDEPENDENT FINDINGS")[0];
    const failedChecks = JSON.parse(checksText);
    const allowedPrefix = {R1: /^(hook\.|openLoopsPerMin|patternInterruptsPerMin|sentenceWords\.|totalWords\.|structure\.)/, R2: /^(factualCoverage\.|claims\.|audience\.)/, R3: /^(narration\.|language\.|text\.)/, R4: /^(titleAndHook\.|originality\.|policy\.)/}[passId];
    assert.ok(failedChecks.every(check => check.status === "FAIL" && allowedPrefix.test(check.id)), `${passId} prompt carries only its failed check IDs`);
  }
  assert.ok(result.drafts.length >= 4);
  assert.ok(result.final.draftIndex >= 4, "draft one is never final");
}

async function testWritersRoom() {
  const invalidRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w694b-brief-guard-"));
  const artifactsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w694b-hook-lab-"));
  const passRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w694b-passes-"));
  try {
    await testBriefGuard(invalidRoot);
    await testHookTournamentAndResume(artifactsRoot);
    await testRevisionPasses(passRoot);
  } finally {
    for (const directory of [invalidRoot, artifactsRoot, passRoot]) fs.rmSync(directory, {recursive: true, force: true});
  }
}

await testWritersRoom();
console.log("test_w694b_writers_room: all assertions passed");
