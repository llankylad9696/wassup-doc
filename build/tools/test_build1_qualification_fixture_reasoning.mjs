#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  build1QualificationFixtureReasoningResult,
  isAuthorizedBuild1QualificationSyntheticSources,
} from "./lib/build1_qualification_fixture_reasoning.mjs";
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";
import { stampSynthetic } from "./lib/fixture_episode.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "build1-fixture-reasoning-"));
const episode = ["EP", "977"].join("");
const id = "B1Q-NEWS-001";
const campaign = {
  schemaVersion: 1,
  campaignId: "build1-multi-context-s0-s30-v1",
  requiredContexts: 2,
  episodes: [
    {id, canonicalEpisode: episode, context: "documentary", profile: "source-heavy-news-documentary"},
    {id: "B1Q-HISTORY-002", canonicalEpisode: ["EP", "978"].join(""), context: "documentary", profile: "evergreen-history-science"},
    {id: "B1Q-FINTECH-003", canonicalEpisode: ["EP", "979"].join(""), context: "finance", profile: "data-finance-technology"},
    {id: "B1Q-LIFESTYLE-004", canonicalEpisode: ["EP", "980"].join(""), context: "lifestyle", profile: "mixed-lifestyle-product-how-to"},
    {id: "B1Q-DEGRADE-005", canonicalEpisode: ["EP", "981"].join(""), context: "finance", profile: "adversarial-provider-degradation"},
  ],
  executionOrder: ["B1Q-NEWS-001", "B1Q-HISTORY-002", "B1Q-FINTECH-003", "B1Q-LIFESTYLE-004", "B1Q-DEGRADE-005"],
};
const putJson = (rel, value) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
putJson("BUILD1_QUALIFICATION_CAMPAIGN.json", campaign);
putJson("build/production_mode.json", {mode: "codex-only", episode});
putJson("build/config/domain_strategies.json", {
  schemaVersion: 1,
  defaultStrategy: "generic",
  strategies: {
    generic: {id: "generic", researchMode: "generic-web-v1", mediaPlanMode: "generic-v1"},
    "grocery-label-investigation": {id: "grocery-label-investigation", researchMode: "grocery-regulatory-v1", mediaPlanMode: "grocery-v1"},
  },
  aliases: {},
});
putJson(`build/qualification/${campaign.campaignId}/${id}/seed-receipt.json`, {
  campaignId: campaign.campaignId,
  campaignEpisodeId: id,
  canonicalEpisode: episode,
});
putJson(`scripts/${episode}/beats.json`, stampSynthetic({
  episode,
  beats: [
    {id: "hook", narration: "A sufficiently substantive synthetic qualification hook narration.", approxDurationSec: 4, visualAnchors: ["fixture subject", "fixture context"], queryFamilies: ["fixture subject", "fixture context"], sourceIds: []},
    {id: "detail", narration: "A second sufficiently substantive synthetic qualification narration beat.", approxDurationSec: 4, visualAnchors: ["fixture detail", "fixture evidence"], queryFamilies: ["fixture detail", "fixture evidence"], sourceIds: []},
  ],
}, {episode, generator: "test_build1_qualification_fixture_reasoning.mjs"}));

const env = {
  BUILD1_QUALIFICATION_CAMPAIGN_ID: campaign.campaignId,
  BUILD1_QUALIFICATION_EPISODE_ID: id,
  BUILD1_QUALIFICATION_CANONICAL_EPISODE: episode,
};
const previousQualificationEnv = {
  campaign: process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID,
  id: process.env.BUILD1_QUALIFICATION_EPISODE_ID,
  canonical: process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE,
};
process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID = env.BUILD1_QUALIFICATION_CAMPAIGN_ID;
process.env.BUILD1_QUALIFICATION_EPISODE_ID = env.BUILD1_QUALIFICATION_EPISODE_ID;
process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE = env.BUILD1_QUALIFICATION_CANONICAL_EPISODE;
const strategy = resolveDomainStrategy(root);
assert.equal(strategy.id, "generic", "qualification must not inherit an unrelated active channel domain strategy");
assert.equal(strategy.source, "build1-qualification-campaign");
if (previousQualificationEnv.campaign === undefined) delete process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID; else process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID = previousQualificationEnv.campaign;
if (previousQualificationEnv.id === undefined) delete process.env.BUILD1_QUALIFICATION_EPISODE_ID; else process.env.BUILD1_QUALIFICATION_EPISODE_ID = previousQualificationEnv.id;
if (previousQualificationEnv.canonical === undefined) delete process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE; else process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE = previousQualificationEnv.canonical;
const base = {
  runId: "fixture-reasoning-run",
  episode,
  stage: "S06",
  inputEvidence: [],
};

const queryResult = build1QualificationFixtureReasoningResult({
  root, env,
  task: {...base, workflowStep: "author-grocery-research-queries", allowedArtifacts: [`research/${episode}/grocery_queries.json`]},
});
assert.equal(queryResult.ok, true);
assert.equal(queryResult.launcher, "build1-qualification-fixture");
assert.equal(queryResult.proposal.artifacts.length, 1);
const queryDoc = JSON.parse(queryResult.proposal.artifacts[0].content);
assert.equal(queryDoc.syntheticEpisode, episode);
assert.equal(queryDoc.items.length, 2);
assert(queryDoc.items.every(row => row.sourceUrls.length === 0), "fixture query author must never smuggle live source URLs");

const scriptResult = build1QualificationFixtureReasoningResult({
  root, env,
  task: {...base, workflowStep: "author-script-evidence", allowedArtifacts: [
    `scripts/${episode}/beats.json`, `scripts/${episode}/sources.json`, `scripts/${episode}/pronunciations.json`,
  ]},
});
assert.equal(scriptResult.ok, true);
const proposals = new Map(scriptResult.proposal.artifacts.map(row => [row.path, JSON.parse(row.content)]));
const sources = proposals.get(`scripts/${episode}/sources.json`);
const beats = proposals.get(`scripts/${episode}/beats.json`);
assert.equal(sources.syntheticEpisode, episode);
assert.equal(sources.sources.length, 2);
assert(sources.sources.every(row => row.evidenceAuthority === "synthetic-fixture-scenario-only"));
assert(sources.sources.every(row => row.url.startsWith(`fixture://build1-qualification/${episode.toLowerCase()}/`)));
assert(beats.beats.every(row => row.sourceIds.length === 1), "every synthetic beat must be explicitly bound to one fixture scenario source");
assert.equal(isAuthorizedBuild1QualificationSyntheticSources({root, env, episode, sources}), true);
assert.equal(isAuthorizedBuild1QualificationSyntheticSources({root, env: {}, episode, sources}), false, "fixture source protocol cannot escape explicit campaign identity");
assert.equal(build1QualificationFixtureReasoningResult({root, env: {}, task: {...base, workflowStep: "author-grocery-research-queries", allowedArtifacts: ["x.json"]}}), null);
assert.throws(() => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S07", workflowStep: "author-grocery-research-queries", allowedArtifacts: ["x.json"]}}), /outside the exact S06 fixture identity/);

fs.rmSync(root, {recursive: true, force: true});
console.log("build1 qualification fixture reasoning: PASS (credential-free exact S06 authoring, synthetic authority boundary, production fail-closed)");
