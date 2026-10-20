#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {readResearchResults, scoreCandidate, selectTopic} from "./lib/topic_select.mjs";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-10-20T00:00:00.000Z");
const policy = {sensitive: {titleThumbnailForbiddenTerms: ["murder"]}};

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const bytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
  fs.writeFileSync(file, bytes);
  return {value, citation: {path: path.relative(process.cwd(), file).replaceAll("\\", "/"), sha256: sha256(bytes)}};
}

function makePull(goodVideos, failedProviderVideos = 0) {
  const queries = [{providerId: "good-provider", query: "dam"}];
  if (failedProviderVideos) queries.push({providerId: "failed-provider", query: "dam", error: {code: "fixture-error"}});
  const items = [];
  for (let index = 0; index < goodVideos; index += 1) items.push({providerId: "good-provider", mediaType: "video"});
  for (let index = 0; index < failedProviderVideos; index += 1) items.push({providerId: "failed-provider", mediaType: "video"});
  return {schemaVersion: "ArchivePullV1", episodeId: "EP900", createdAt: NOW.toISOString(), queries, items, summary: {providers: {}}};
}

function scoreCandidateWith(candidate, research, pull, policyInput = policy) {
  return scoreCandidate({candidate, research, pull, policy: policyInput, now: NOW});
}

function testFormulaAndParsers(root) {
  const raw = path.join(root, "raw");
  fs.mkdirSync(raw, {recursive: true});
  const keywordPayload = {
    seedKeyword: {keyword: "hoover dam", overall: 60, volume: 70, competition: 30, estimatedMonthlySearch: 12000, searchDemandGrowthPct: null},
    relatedKeywords: [{keyword: "dam construction", overall: 58, volume: 55, competition: 32, estimatedMonthlySearch: 8000}],
  };
  const keywordBytes = Buffer.from(JSON.stringify({
    schemaVersion: "ResearchToolResultV1",
    tool: "mcp__claude_ai_VidIQ__vidiq_keyword_research",
    input: {keyword: "Hoover Dam", mode: "research"},
    result: `Research result text.\nKeyword data (JSON):\n${JSON.stringify(keywordPayload)}`,
  }, null, 1) + "\n");
  fs.writeFileSync(path.join(raw, "001_keyword.raw.json"), keywordBytes);

  const epoch = iso => Date.parse(iso) / 1000;
  const vidIqVideos = [
    {videoId: "one", videoTitle: "Hoover Dam one", videoPublishedAt: epoch("2026-10-19T00:00:00.000Z"), viewCount: 150000, subscriberCount: 1000, breakoutScore: 3, videoDuration: 120},
    {videoId: "two", videoTitle: "Hoover Dam two", videoPublishedAt: epoch("2025-10-20T00:00:00.000Z"), viewCount: 100000, subscriberCount: 1200, breakoutScore: 5, videoDuration: 180},
    {videoId: "three", videoTitle: "Hoover Dam three", videoPublishedAt: epoch("2025-10-19T23:59:59.000Z"), viewCount: 900000, subscriberCount: 2000, breakoutScore: 7, videoDuration: 240},
    {videoId: "four", videoTitle: "Hoover Dam four", videoPublishedAt: epoch("2026-10-21T00:00:00.000Z"), viewCount: 900000, subscriberCount: 2100, breakoutScore: 9, videoDuration: 300},
  ];
  const outlierBytes = Buffer.from(JSON.stringify({
    schemaVersion: "ResearchToolResultV1",
    tool: "mcp__claude_ai_VidIQ__vidiq_outliers",
    input: {keyword: "Hoover Dam"},
    result: {videos: vidIqVideos, keyword: "hoover dam"},
  }, null, 1) + "\n");
  fs.writeFileSync(path.join(raw, "002_vidiq_outliers.raw.json"), outlierBytes);

  const nexlev = {
    videos: [{
      videoId: "five", videoTitle: "Hoover Dam five", videoPublishedAt: "2026-06-01T00:00:00.000Z",
      videoViews: 99999, channelSubCount: 4000, outlierScore: 11, videoLengthSeconds: 420,
    }],
  };
  fs.writeFileSync(path.join(raw, "003_nexlev_outliers.raw.json"), JSON.stringify({
    schemaVersion: "ResearchToolResultV1",
    tool: "mcp__claude_ai_Nexlev__faceless_outliers_videos",
    input: {query: "Hoover Dam"},
    result: `Found faceless outliers.\n${JSON.stringify(nexlev)}`,
  }, null, 1) + "\n");
  fs.writeFileSync(path.join(raw, "004_unknown.raw.json"), JSON.stringify({
    schemaVersion: "ResearchToolResultV1", tool: "mcp__unknown__example", result: {ok: true},
  }) + "\n");

  const research = readResearchResults([raw]);
  assert.equal(research.unknownToolCount, 1, "unknown research tools are ignored and counted");
  assert.equal(research.keywords.get("hoover dam").seedKeyword.overall, 60);
  assert.equal(research.keywords.get("hoover dam").relatedKeywords[0].searchDemandGrowthPct, null, "missing keyword growth stays null");
  assert.equal(research.outliers.length, 5, "vidIQ and NexLev outliers are both parsed");
  assert.equal(research.outliers[0].source, "vidiq");
  assert.equal(research.outliers[0].publishedAt, "2026-10-19T00:00:00.000Z");
  assert.equal(research.outliers[4].source, "nexlev");
  assert.equal(research.outliers[4].subs, 4000);
  assert.equal(research.inputs.length, 4);
  for (const input of research.inputs) assert.match(input.sha256, /^[a-f0-9]{64}$/);

  const result = scoreCandidateWith({id: "hoover", title: "Hoover Dam", keywords: ["HOOVER DAM"], outlierKeywords: [], policyText: ""}, research, makePull(40, 4));
  const expectedYield = 100 * Math.log10(41) / Math.log10(301);
  const expectedTotal = Math.round((0.35 * 60 + 0.25 * 60 + 0.30 * expectedYield - 6 + Number.EPSILON) * 100) / 100;
  assert.equal(result.demand.score, 60, "null growth uses factor one");
  assert.equal(result.outlier.medianBreakoutScore, 7, "median uses all matching vidIQ and NexLev outliers");
  assert.equal(result.outlier.score, 60, "outlier score uses twenty times log2 of one plus median");
  assert.equal(result.saturation.count, 2, "the 365-day window includes its exact lower boundary and excludes old and future videos");
  assert.equal(result.saturation.penalty, 6);
  assert.equal(result.archive.videoItems, 40, "providers with errors do not contribute archive yield");
  assert.equal(result.archive.yieldScore, expectedYield);
  assert.equal(result.total, expectedTotal, "total matches the hand-computed weighted formula");
  assert.equal(result.eligible, true);
  return research;
}

function testIneligibility(research) {
  const policyVeto = scoreCandidateWith({id: "policy", title: "Murder at Hoover Dam", keywords: ["hoover dam"], outlierKeywords: [], policyText: ""}, research, makePull(40));
  assert.equal(policyVeto.eligible, false);
  assert(policyVeto.ineligibilityReasons.includes("policy-sensitive-term:murder"), "policy-sensitive terms are hard vetoes");
  const wholeWordAllowed = scoreCandidateWith({id: "word-boundary", title: "Murderous Hoover Dam", keywords: ["hoover dam"], outlierKeywords: [], policyText: ""}, research, makePull(40));
  assert.equal(wholeWordAllowed.eligible, true, "sensitive terms match whole words only");

  const belowFloor = scoreCandidateWith({id: "low-yield", title: "Hoover Dam", keywords: ["hoover dam"], outlierKeywords: [], policyText: ""}, research, makePull(39));
  assert.equal(belowFloor.archive.videoItems, 39);
  assert(belowFloor.ineligibilityReasons.includes("archive-yield-below-40-video-items"), "archive yield below forty is ineligible");
  const noDemand = scoreCandidateWith({id: "no-demand", title: "Unknown topic", keywords: ["absent keyword"], outlierKeywords: [], policyText: ""}, research, makePull(40));
  assert.equal(noDemand.demand.score, null);
  assert(noDemand.ineligibilityReasons.includes("no-demand-data"));
  assert.equal(noDemand.total, null, "a missing demand score cannot be converted to zero");
}

function testTieBreaksAndNoEligible(research) {
  const yield40 = 100 * Math.log10(41) / Math.log10(301);
  const yield80 = 100 * Math.log10(81) / Math.log10(301);
  const demandHighYield = 50 - (0.30 * (yield80 - yield40)) / 0.35;
  const tieResearch = {
    ...research,
    keywords: new Map([
      ["low-yield", {seedKeyword: {keyword: "low-yield", overall: 50, searchDemandGrowthPct: null}, relatedKeywords: []}],
      ["high-yield", {seedKeyword: {keyword: "high-yield", overall: demandHighYield, searchDemandGrowthPct: null}, relatedKeywords: []}],
    ]),
    outliers: [],
  };
  const highYieldIdDecision = selectTopic({
    candidates: [
      {id: "a-low-yield", title: "Low yield", keywords: ["low-yield"], outlierKeywords: [], policyText: ""},
      {id: "z-high-yield", title: "High yield", keywords: ["high-yield"], outlierKeywords: [], policyText: ""},
    ],
    research: tieResearch,
    pulls: new Map([["a-low-yield", makePull(40)], ["z-high-yield", makePull(80)]]),
    policy,
    now: NOW,
  });
  assert.equal(highYieldIdDecision.winner.total, highYieldIdDecision.runnersUp[0].total, "fixture scores tie after round2");
  assert.equal(highYieldIdDecision.winner.id, "z-high-yield", "higher yield wins a total tie before id order");

  const idDecision = selectTopic({
    candidates: [
      {id: "b", title: "Hoover Dam B", keywords: ["hoover dam"], outlierKeywords: [], policyText: ""},
      {id: "a", title: "Hoover Dam A", keywords: ["hoover dam"], outlierKeywords: [], policyText: ""},
    ],
    research,
    pulls: new Map([["a", makePull(40)], ["b", makePull(40)]]),
    policy,
    now: NOW,
  });
  assert.equal(idDecision.winner.id, "a", "id ascending is the final tie break");

  assert.throws(() => selectTopic({
    candidates: [
      {id: "no-demand", title: "Unknown", keywords: ["missing"], outlierKeywords: [], policyText: ""},
      {id: "low-yield", title: "Hoover Dam", keywords: ["hoover dam"], outlierKeywords: [], policyText: ""},
    ],
    research,
    pulls: new Map([["no-demand", makePull(39)], ["low-yield", makePull(39)]]),
    policy,
    now: NOW,
  }), error => error.code === "NO_ELIGIBLE_TOPIC" && /no-demand: no-demand-data, archive-yield-below-40-video-items/.test(error.message), "NO_ELIGIBLE_TOPIC lists each candidate reason");
}

function testCitations(root, research) {
  const candidatesPath = path.join(root, "candidates.json");
  const candidateFile = writeJson(candidatesPath, [{id: "cite-me", title: "Hoover Dam", keywords: ["hoover dam"], outlierKeywords: [], policyText: ""}]);
  const pullFile = writeJson(path.join(root, "pull.json"), makePull(40));
  const policyFile = writeJson(path.join(root, "policy.json"), policy);
  const candidate = {...candidateFile.value[0], inputCitation: candidateFile.citation};
  pullFile.value.inputCitation = pullFile.citation;
  policyFile.value.inputCitation = policyFile.citation;
  const decision = selectTopic({
    candidates: [candidate],
    research,
    pulls: new Map([[candidate.id, pullFile.value]]),
    policy: policyFile.value,
    now: NOW,
  });
  const expected = [candidateFile.citation, pullFile.citation, policyFile.citation, ...research.inputs];
  const cited = new Map(decision.inputs.map(input => [input.path, input.sha256]));
  for (const input of expected) assert.equal(cited.get(input.path), input.sha256, `decision cites ${input.path} with its content hash`);
  assert.equal(decision.winner.inputs.length, expected.length, "winner cites all candidate, pull, policy, and research inputs");
  assert.match(decision.inputs[0].sha256, /^[a-f0-9]{64}$/);
  assert.equal(decision.schemaVersion, "TopicDecisionV1");
  assert.deepEqual(decision.weights, {demand: 0.35, outlier: 0.25, yield: 0.30});
  assert.equal(decision.formulaVersion, "a01-v1");
}

function testProviderErrorResultsAreRecorded(root) {
  // 2026-10-20: a NexLev free-plan "RATE LIMIT EXCEEDED" result aborted the whole live A01 run; it is now recorded, not parsed.
  const dir = path.join(root, "provider-errors");
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, "001_rate_limited.raw.json"), JSON.stringify({schemaVersion: "ResearchToolResultV1",
    tool: "mcp__claude_ai_Nexlev__faceless_outliers_videos", input: {query: "erie canal"}, result: ["RATE LIMIT EXCEEDED", "", "You've used 5/5 calls"].join("\n")}));
  const research = readResearchResults([dir]);
  assert.equal(research.providerErrors.length, 1);
  assert.equal(research.providerErrors[0].message, "RATE LIMIT EXCEEDED");
  assert.equal(research.outliers.length, 0, "a provider refusal contributes no outliers");
}

function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "w690k-topic-select-"));
  try {
    const research = testFormulaAndParsers(root);
    testIneligibility(research);
    testTieBreaksAndNoEligible(research);
    testCitations(root, research);
    testProviderErrorResultsAreRecorded(root);
    process.stdout.write("test_w690k_topic_select: PASS\n");
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
}

main();
