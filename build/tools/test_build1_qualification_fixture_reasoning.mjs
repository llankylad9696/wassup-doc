#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  build1QualificationFixtureReasoningResult,
  build1QualificationFixtureSemanticFrameReviewDraft,
  isAuthorizedBuild1QualificationSyntheticSources,
  qualificationFixtureGlobalPlacements,
} from "./lib/build1_qualification_fixture_reasoning.mjs";
import * as fixtureReasoningModule from "./lib/build1_qualification_fixture_reasoning.mjs";
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";
import { stampSynthetic } from "./lib/fixture_episode.mjs";
import { validateMusicPlan } from "./validate_music_plan.mjs";
import { validateSfxPlan } from "./validate_sfx_plan.mjs";
import { loadEditorialContract, validateEditorialScenes, hasSubstance, buildEditorialScaffold } from "./lib/editorial_scenes.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "build1-fixture-reasoning-"));
const episode = ["EP", "977"].join("");
const id = "B1Q-NEWS-001";
const row = (id, canonicalEpisode, context, profile, index) => ({
  id, canonicalEpisode, context, profile,
  scenario: `build/fixtures/build1_qualification/reasoning-${index}.scenario.json`,
  channelIntelligence: `build/fixtures/build1_qualification/reasoning-${index}.channel_profile.json`,
});
const campaign = {
  schemaVersion: 1,
  campaignId: "build1-multi-context-s0-s30-v1",
  requiredContexts: 2,
  episodes: [
    row(id, episode, "documentary", "source-heavy-news-documentary", 1),
    row("B1Q-HISTORY-002", ["EP", "978"].join(""), "documentary", "evergreen-history-science", 2),
    row("B1Q-FINTECH-003", ["EP", "979"].join(""), "finance", "data-finance-technology", 3),
    row("B1Q-LIFESTYLE-004", ["EP", "980"].join(""), "lifestyle", "mixed-lifestyle-product-how-to", 4),
    row("B1Q-DEGRADE-005", ["EP", "981"].join(""), "finance", "adversarial-provider-degradation", 5),
  ],
  executionOrder: ["B1Q-NEWS-001", "B1Q-HISTORY-002", "B1Q-FINTECH-003", "B1Q-LIFESTYLE-004", "B1Q-DEGRADE-005"],
};
const putJson = (rel, value) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const put = (rel, value) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, value);
  return file;
};
const hash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const objectHash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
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
putJson("build/config/music_scoring_policy.json", JSON.parse(fs.readFileSync(path.join(process.cwd(), "build", "config", "music_scoring_policy.json"), "utf8")));
const activeRow = campaign.episodes[0];
const scenario = {
  kind: "build1-qualification-scenario", id: "fixture-reasoning-scenario",
  campaignId: campaign.campaignId, campaignEpisodeId: id, context: activeRow.context, profile: activeRow.profile,
  narration: [{text: "synthetic reasoning fixture narration"}],
};
const scenarioFile = putJson(activeRow.scenario, scenario), scenarioSha = hash(scenarioFile);
const profileDoc = {qualification: {campaignId: campaign.campaignId, campaignEpisodeId: id, context: activeRow.context, profile: activeRow.profile, synthetic: true}};
const profileSource = putJson(activeRow.channelIntelligence, profileDoc), profileSha = hash(profileSource);
const activeProfile = put("build/intelligence/channel_profile.json", fs.readFileSync(profileSource));
const jobId = "fixture-reasoning-job";
const scriptFile = put(`production/jobs/${jobId}/script.md`, "synthetic reasoning fixture narration\n");
const audioFile = put(`production/jobs/${jobId}/narration.mp3`, "synthetic-audio");
const manifestFile = putJson(`build/fixtures/${episode}_manifest.json`, {episode, specId: scenario.id, specSha256: scenarioSha});
const protectedProfile = put("production/CHANNEL_PROFILE.md", "synthetic qualification umbrella\n");
putJson(`build/qualification/${campaign.campaignId}/${id}/seed-receipt.json`, {
  campaignId: campaign.campaignId, campaignEpisodeId: id, canonicalEpisode: episode, jobId,
  scenarioSha256: scenarioSha, channelIntelligenceSha256: profileSha, channelProfileSha256: hash(protectedProfile),
  scriptSha256: hash(scriptFile), audioSha256: hash(audioFile), fixtureManifestSha256: hash(manifestFile),
  bindings: {
    scenario: {path: activeRow.scenario, sha256: scenarioSha},
    profile: {sourcePath: activeRow.channelIntelligence, path: "build/intelligence/channel_profile.json", sha256: hash(activeProfile)},
    script: {path: `production/jobs/${jobId}/script.md`, sha256: hash(scriptFile)},
    audio: {path: `production/jobs/${jobId}/narration.mp3`, sha256: hash(audioFile)},
    manifest: {path: `build/fixtures/${episode}_manifest.json`, sha256: hash(manifestFile)},
  },
  protectedChannelProfile: {path: "production/CHANNEL_PROFILE.md", sha256: hash(protectedProfile)},
});
putJson(`scripts/${episode}/beats.json`, stampSynthetic({
  episode,
  beats: [
    {id: "hook", role: "item", itemGroup: "fixture-list", displayRank: 2, narration: "A sufficiently substantive synthetic qualification hook narration.", approxDurationSec: 4, visualAnchors: ["fixture subject", "fixture context"], queryFamilies: ["fixture subject", "fixture context"], sourceIds: []},
    {id: "detail", role: "item", itemGroup: "fixture-list", displayRank: 1, narration: "A second sufficiently substantive synthetic qualification narration beat.", approxDurationSec: 4, visualAnchors: ["fixture detail", "fixture evidence"], queryFamilies: ["fixture detail", "fixture evidence"], sourceIds: []},
  ],
}, {episode, generator: "test_build1_qualification_fixture_reasoning.mjs"}));

const env = {
  BUILD1_QUALIFICATION_CAMPAIGN_ID: campaign.campaignId,
  BUILD1_QUALIFICATION_EPISODE_ID: id,
  BUILD1_QUALIFICATION_CANONICAL_EPISODE: episode,
};
const passiveRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-fixture-reasoning-passive-"));
try {
  const passiveTask = {
    runId: "hosted-critical-passive",
    episode,
    stage: "S06",
    workflowStep: "author-grocery-research-queries",
    inputEvidence: [],
    allowedArtifacts: [`research/${episode}/grocery_queries.json`],
  };
  assert.equal(build1QualificationFixtureReasoningResult({root: passiveRoot, env, task: passiveTask}), null,
    "workflow-level qualification env must not activate fixture reasoning in an unrelated unseeded root");
} finally {
  fs.rmSync(passiveRoot, {recursive: true, force: true});
}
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
const censusFile = putJson("build/storyboard/media_census.json", {schemaVersion: 3, status: "ready", episode, durationSec: 8, allocations: []});
const censusEvidence = [{path: "build/storyboard/media_census.json", sha256: hash(censusFile), exists: true}];
const musicResult = build1QualificationFixtureReasoningResult({
  root, env,
  task: {...base, stage: "S19", workflowStep: "author-music-plan", allowedArtifacts: ["build/music_plan.json"], inputEvidence: censusEvidence},
});
assert.equal(musicResult.ok, true, "exact S19 qualification authoring must remain hermetic instead of falling through to normal reasoning");
assert.equal(musicResult.launcher, "build1-qualification-fixture");
assert.equal(musicResult.proposal.artifacts.length, 1);
const musicPlan = JSON.parse(musicResult.proposal.artifacts[0].content);
assert.equal(musicPlan.episode, episode);
assert.equal(musicPlan.cues.length, 1);
assert.equal(musicPlan.cues[0].mode, "silence", "qualification S19 must make zero generated/provider music requests");
assert.equal(musicPlan.cues[0].startSec, 0);
assert.equal(musicPlan.cues[0].endSec, 8);
assert.equal(validateMusicPlan(musicPlan, root).generated, 0, "qualification S19 plan must validate with zero generated cues");
assert.throws(() => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S06", workflowStep: "author-music-plan", allowedArtifacts: ["build/music_plan.json"], inputEvidence: censusEvidence}}), /outside the exact S19 fixture identity/, "S19 fixture authoring cannot be replayed under another stage");
assert.throws(() => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S19", workflowStep: "author-music-plan", allowedArtifacts: ["build/music_plan.json"], inputEvidence: [{...censusEvidence[0], sha256: "0".repeat(64)}]}}), /exact current S18 census input-evidence binding/, "S19 fixture authoring must reject stale census evidence");
put("build/music_plan.json", musicResult.proposal.artifacts[0].content);
putJson(`videos/${episode}/build/transcript/audio.json`, {segments: [{start: 0, end: 8, text: "synthetic qualification transcript"}]});
putJson("assets/history/_review/review_attestation.json", {schemaVersion: 1, syntheticQualification: true});
putJson("production/OWNED_SFX_LIBRARY.json", {schemaVersion: 1, syntheticQualification: true, roles: {}});
const s20Inputs = [
  `scripts/${episode}/beats.json`,
  `videos/${episode}/build/transcript/audio.json`,
  "build/storyboard/media_census.json",
  "assets/history/_review/review_attestation.json",
  "production/OWNED_SFX_LIBRARY.json",
  "build/music_plan.json",
];
const s20Evidence = s20Inputs.map(rel => ({path: rel, sha256: hash(path.join(root, rel)), exists: true}));
const sfxResult = build1QualificationFixtureReasoningResult({
  root, env,
  task: {...base, stage: "S20", workflowStep: "author-generated-sfx-plan-if-needed", allowedArtifacts: ["build/sfx_generation_plan.json"], inputEvidence: s20Evidence},
});
assert.equal(sfxResult.ok, true, "exact S20 qualification authoring must remain hermetic instead of falling through to normal reasoning");
assert.equal(sfxResult.launcher, "build1-qualification-fixture");
assert.equal(sfxResult.proposal.artifacts.length, 1);
const sfxPlan = JSON.parse(sfxResult.proposal.artifacts[0].content);
assert.equal(sfxPlan.episode, episode);
assert.deepEqual(sfxPlan.cues, [], "qualification S20 must take the canonical zero-generation path");
assert.equal(validateSfxPlan(sfxPlan, root).cues, 0, "qualification S20 plan must validate with zero generated cues");
const s17HistoryFile = putJson("assets/history/history_manifest.json", {schemaVersion: 2, episode, assets: []});
const s17PlanFile = putJson("build/media_plan.json", {
  schemaVersion: 3,
  episode,
  items: [{
    name: "fixture-residual",
    allocationId: "alloc-residual",
    beatId: "beat-residual",
    manifestName: "beat-residual",
    mediaType: "image",
    outcome: "generated-selected",
    intendedUse: "an abstract contextual qualification card",
    narrativeContext: "synthetic contextual qualification beat",
    visualIntent: "neutral geometric forms with a high-contrast explanatory layout",
    evidenceIntent: "illustrative contextual treatment only; no factual source evidence",
    mustShow: ["neutral geometric forms"],
    mustAvoid: ["real-world factual claim"],
  }],
});
const s17ReviewFile = path.join(root, "assets/history/_review/review_attestation.json");
const s17AttestationFile = putJson("assets/history/_review/terminal_miss_attestation.json", {
  schemaVersion: 1,
  episode,
  terminalMisses: [{name: "fixture-residual", allocationId: "alloc-residual", beatId: "beat-residual"}],
  planSha256: hash(s17PlanFile),
  bindings: {
    "assets/history/history_manifest.json": hash(s17HistoryFile),
    "assets/history/_review/review_attestation.json": hash(s17ReviewFile),
  },
});
const s17Evidence = [
  {path: "assets/history/history_manifest.json", sha256: hash(s17HistoryFile), exists: true},
  {path: "assets/history/_review/review_attestation.json", sha256: hash(s17ReviewFile), exists: true},
];
const s17Result = build1QualificationFixtureReasoningResult({
  root,
  env,
  task: {
    ...base,
    stage: "S17",
    workflowStep: "author-generated-residual-prompts",
    allowedArtifacts: ["build/generated_residual_plan.json"],
    inputEvidence: s17Evidence,
  },
});
assert.equal(s17Result.ok, true, "exact S17 qualification authoring must remain hermetic instead of falling through to normal reasoning");
const s17Plan = JSON.parse(s17Result.proposal.artifacts[0].content);
assert.equal(s17Plan.residuals.length, 1);
assert.equal(s17Plan.residuals[0].beatId, "beat-residual");
assert(s17Plan.residuals[0].prompt.length >= 80);
assert(s17Plan.residuals[0].prompt.includes("NOT REAL-WORLD EVIDENCE"));
assert.throws(() => build1QualificationFixtureReasoningResult({
  root,
  env,
  task: {...base, stage: "S16", workflowStep: "author-generated-residual-prompts", allowedArtifacts: ["build/generated_residual_plan.json"], inputEvidence: s17Evidence},
}), /outside the exact S17 fixture identity/, "S17 fixture authoring cannot be replayed under another stage");
assert.throws(() => build1QualificationFixtureReasoningResult({
  root,
  env,
  task: {...base, stage: "S17", workflowStep: "author-generated-residual-prompts", allowedArtifacts: ["build/generated_residual_plan.json"], inputEvidence: [{...s17Evidence[0], sha256: "0".repeat(64)}, s17Evidence[1]]},
}), /exact current S17 input-evidence binding/, "S17 fixture authoring must reject stale declared inputs");
assert.throws(() => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S19", workflowStep: "author-generated-sfx-plan-if-needed", allowedArtifacts: ["build/sfx_generation_plan.json"], inputEvidence: s20Evidence}}), /outside the exact S20 fixture identity/, "S20 fixture authoring cannot be replayed under another stage");
assert.throws(() => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S20", workflowStep: "author-generated-sfx-plan-if-needed", allowedArtifacts: ["build/sfx_generation_plan.json"], inputEvidence: s20Evidence.map((row, index) => index === 1 ? {...row, sha256: "0".repeat(64)} : row)}}), /exact current S20 input-evidence binding/, "S20 fixture authoring must reject stale declared inputs");
putJson(`scripts/${episode}/beats.json`, stampSynthetic({
  episode,
  beats: [
    {id: "hook", role: "hook", narration: "A sufficiently substantive synthetic qualification hook narration.", approxDurationSec: 1.5, visualAnchors: ["fixture subject", "fixture context"], queryFamilies: ["fixture subject", "fixture context"], sourceIds: ["fixture-hook"]},
    {id: "source", role: "item", itemGroup: "fixture-list", displayRank: 2, narration: "A sufficiently substantive synthetic qualification source narration.", approxDurationSec: 1.5, visualAnchors: ["fixture source", "fixture evidence"], queryFamilies: ["fixture source", "fixture evidence"], sourceIds: ["fixture-source"]},
    {id: "detail", role: "item", itemGroup: "fixture-list", displayRank: 1, narration: "A second sufficiently substantive synthetic qualification narration beat.", approxDurationSec: 1.5, visualAnchors: ["fixture detail", "fixture evidence"], queryFamilies: ["fixture detail", "fixture evidence"], sourceIds: ["fixture-detail"]},
    {id: "recap", role: "recap", narration: "A sufficiently substantive synthetic qualification recap narration.", approxDurationSec: 2, visualAnchors: ["fixture recap"], queryFamilies: ["fixture recap"], sourceIds: ["fixture-recap"]},
    {id: "outro", role: "outro", narration: "A sufficiently substantive synthetic qualification outro narration.", approxDurationSec: 1.5, visualAnchors: ["fixture outro"], queryFamilies: ["fixture outro"], sourceIds: ["fixture-outro"]},
  ],
}, {episode, generator: "test_build1_qualification_fixture_reasoning.mjs"}));
const editorialContractFile = put("build/config/legacy_data_contract.json", fs.readFileSync(path.join(process.cwd(), "build", "config", "legacy_data_contract.json")));
const newsStyleFile = put("build/style_profiles/news_analysis.json", fs.readFileSync(path.join(process.cwd(), "build", "style_profiles", "news_analysis.json")));
put("production/FORMAT_DNA.json", fs.readFileSync(path.join(process.cwd(), "production", "FORMAT_DNA.json")));
const storyboardScaffold = putJson("build/storyboard/outer_supervisor_scaffold.json", {
  episode,
  styleProfile: "news_analysis",
  durationSec: 9,
  beats: [
    {id: "hook-shot", scriptBeatId: "hook", type: "stock", timelineStartSec: 0, timelineEndSec: 1.5, media: {mediaType: "image", file: "assets/history/hook.jpg", allocationId: "alloc-hook", selectedCandidateId: "candidate-hook", artifactHash: "a".repeat(64), motionTreatment: "layered-blur", motionRationale: "pre-authoring scaffold default"}, segments: [{id: "hook-segment", timelineStartSec: 0, timelineEndSec: 1.5, media: {mediaType: "image", file: "assets/history/hook-detail.jpg", allocationId: "alloc-hook-detail", selectedCandidateId: "candidate-hook-detail", artifactHash: "b".repeat(64), motionTreatment: "layered-blur", motionRationale: "pre-authoring segment default"}}]},
    {id: "source-shot", scriptBeatId: "source", type: "stock", timelineStartSec: 1.5, timelineEndSec: 3, media: {mediaType: "image", file: "assets/history/source.jpg", allocationId: "alloc-source", selectedCandidateId: "candidate-source", artifactHash: "c".repeat(64), motionTreatment: "layered-blur", motionRationale: "pre-authoring scaffold default"}},
    {id: "detail-shot", scriptBeatId: "detail", type: "stock", timelineStartSec: 3, timelineEndSec: 4.5, media: {mediaType: "image", file: "assets/history/detail.jpg", allocationId: "alloc-detail", selectedCandidateId: "candidate-detail", artifactHash: "d".repeat(64), motionTreatment: "layered-blur", motionRationale: "pre-authoring scaffold default"}},
    {id: "recap-shot", scriptBeatId: "recap", type: "stock", timelineStartSec: 4.5, timelineEndSec: 6.5, media: {mediaType: "image", file: "assets/history/recap.jpg", allocationId: "alloc-recap", selectedCandidateId: "candidate-recap", artifactHash: "e".repeat(64), motionTreatment: "layered-blur", motionRationale: "pre-authoring scaffold default"}},
    {id: "outro-shot", scriptBeatId: "outro", type: "stock", timelineStartSec: 6.5, timelineEndSec: 9, media: {mediaType: "image", file: "assets/history/outro.jpg", allocationId: "alloc-outro", selectedCandidateId: "candidate-outro", artifactHash: "f".repeat(64), motionTreatment: "layered-blur", motionRationale: "pre-authoring scaffold default"}},
  ],
  audioAllocations: [],
  pacingPlan: {source: "deterministic-scaffold"},
});
const editorialContract = loadEditorialContract(root, "build/config/legacy_data_contract.json");
const editorialScaffoldFile = putJson("build/storyboard/outer_supervisor_editorial_scaffold.json", {
  ...buildEditorialScaffold({contract: editorialContract, itemNumbers: [2, 1]}),
  generatedFromSha256: hash(editorialContractFile),
  styleProfile: {id: "news_analysis", sha256: hash(newsStyleFile)},
});
putJson("build/media_plan.json", {schemaVersion: 1, episode});
putJson("assets/history/history_manifest.json", {schemaVersion: 1, episode, assets: []});
putJson("assets/audio/music/music_manifest.json", {schemaVersion: 2, episode, cues: [{id: "silence"}]});
putJson("assets/audio/sfx/generated_sfx_manifest.json", {schemaVersion: 1, episode, cues: []});
put("production/AUDIENCE_STYLE.md", "synthetic qualification audience style\n");
put("production/BRAND_SYSTEM.md", "synthetic qualification brand system\n");
putJson("build/config/storyboard_intelligence.json", JSON.parse(fs.readFileSync(path.join(process.cwd(), "build", "config", "storyboard_intelligence.json"), "utf8")));
const s21Inputs = [
  "build/storyboard/outer_supervisor_scaffold.json",
  "build/storyboard/outer_supervisor_editorial_scaffold.json",
  "build/storyboard/outer_supervisor_revision.json",
  "build/storyboard/outer_supervisor_review.json",
  "build/storyboard/media_census.json",
  "build/media_plan.json",
  "assets/history/history_manifest.json",
  "assets/audio/music/music_manifest.json",
  "assets/audio/sfx/generated_sfx_manifest.json",
  `scripts/${episode}/beats.json`,
  `videos/${episode}/build/transcript/audio.json`,
  "build/intelligence/channel_profile.json",
  "production/CHANNEL_PROFILE.md",
  "production/AUDIENCE_STYLE.md",
  "production/BRAND_SYSTEM.md",
  "production/FORMAT_DNA.json",
  "build/config/storyboard_intelligence.json",
];
const s21Evidence = s21Inputs.map(rel => {
  const file = path.join(root, rel);
  return fs.existsSync(file)
    ? {path: rel, sha256: hash(file), exists: true}
    : {path: rel, sha256: null, exists: false};
});
const requiredGlobalSlotSpecs = JSON.parse(fs.readFileSync(editorialScaffoldFile, "utf8")).globalSlots.filter(spec => spec?.required === true);
const realContinuousQualificationBeats = [
  ["hook_shot001", "hook", 0, 3.861], ["hook_shot002", "hook", 3.861, 7.65],
  ["source_pass_shot001", "source_pass", 7.65, 11.511], ["source_pass_shot002", "source_pass", 11.511, 14.2],
  ["source_detail_shot001", "source_detail", 14.2, 20.141], ["source_detail_shot002", "source_detail", 20.141, 21.8],
  ["context_pass_shot001", "context_pass", 21.8, 25.25], ["context_pass_shot002", "context_pass", 25.25, 28.7],
  ["context_detail_shot001", "context_detail", 28.7, 32.32], ["context_detail_shot002", "context_detail", 32.32, 35.94],
  ["contrast_pass_shot001", "contrast_pass", 35.94, 39.565], ["contrast_pass_shot002", "contrast_pass", 39.565, 43.19],
  ["contrast_detail_shot001", "contrast_detail", 43.19, 49.131], ["contrast_detail_shot002", "contrast_detail", 49.131, 51.47],
  ["recap_shot001", "recap", 51.47, 57.411], ["recap_shot002", "recap", 57.411, 59.06],
  ["outro_shot001", "outro", 59.06, 64.904],
].map(([id, scriptBeatId, timelineStartSec, timelineEndSec]) => ({id, scriptBeatId, timelineStartSec, timelineEndSec}));
const realQualificationScriptBeats = [
  ["hook", "hook"],
  ["source_pass", "item"], ["source_detail", "item-detail"],
  ["context_pass", "item"], ["context_detail", "item-detail"],
  ["contrast_pass", "item"], ["contrast_detail", "item-detail"],
  ["recap", "recap"], ["outro", "outro"],
].map(([id, role]) => ({id, role}));
const realQualificationPlacements = qualificationFixtureGlobalPlacements({duration: 64.904, beats: realContinuousQualificationBeats, scriptBeats: realQualificationScriptBeats, slotSpecs: requiredGlobalSlotSpecs, itemCount: 3});
assert.equal(realQualificationPlacements.length, 11, "qualification S21 must schedule all eleven required globals on the real preserved contiguous qualification scaffold");
assert.deepEqual(qualificationFixtureGlobalPlacements({duration: 64.904, beats: realContinuousQualificationBeats, scriptBeats: realQualificationScriptBeats, slotSpecs: requiredGlobalSlotSpecs, itemCount: 3}), realQualificationPlacements,
  "qualification S21 semantic-phase scheduling must be byte-deterministic for the exact same scaffold and slot contract");
const realPlacementBySlot = new Map(requiredGlobalSlotSpecs.map((spec, index) => [spec.slot, realQualificationPlacements[index]]));
const realWindow = slot => {
  const row = realPlacementBySlot.get(slot);
  return {start: Number(row.start), end: Number(row.end ?? (Number(row.start) + Number(row.dur)))};
};
const realOrderedWindows = [...realPlacementBySlot.keys()].map(slot => ({slot, ...realWindow(slot)})).sort((a, b) => a.start - b.start || a.end - b.end);
for (let i = 1; i < realOrderedWindows.length; i++) assert(realOrderedWindows[i].start >= realOrderedWindows[i - 1].end,
  `qualification S21 semantic-phase global windows must not overlap (${realOrderedWindows[i - 1].slot} -> ${realOrderedWindows[i].slot})`);
const q25 = value => Math.round(Number(value) * 25) / 25;
for (let i = 1; i < realOrderedWindows.length; i++) assert(q25(realOrderedWindows[i].start) >= q25(realOrderedWindows[i - 1].end),
  `qualification S21 semantic-phase global windows must remain non-overlapping after gen.mjs 25fps quantization (${realOrderedWindows[i - 1].slot} -> ${realOrderedWindows[i].slot})`);
for (const slot of ["title", "hookStat"]) {
  const window = realWindow(slot);
  assert(window.start >= 0 && window.end <= 7.65, `${slot} must stay inside the real preserved qualification hook phase`);
}
const realTitleRenderedDuration = q25(realWindow("title").end - realWindow("title").start);
assert(realTitleRenderedDuration >= 1.0,
  `qualification S21 title window must be at least the unchanged gen.mjs 0.5s fade-in plus 0.5s fade-out so audit_visual samples a fully opaque card midpoint (${realTitleRenderedDuration.toFixed(2)}s < 1.00s)`);
assert(q25(realWindow("hookStat").start) >= 0.4,
  `qualification S21 hookStat must start outside the unchanged 0.4s chapter-head brand-wash keep-out after gen.mjs 25fps quantization (${q25(realWindow("hookStat").start).toFixed(2)} < 0.40)`);
const realHookRenderedDuration = q25(realWindow("hookStat").end - realWindow("hookStat").start);
assert(realHookRenderedDuration >= 5.4,
  `qualification S21 real preserved hookStat dwell must satisfy the unchanged audit_readability.mjs requirement/tolerance after gen.mjs 25fps quantization (${realHookRenderedDuration.toFixed(2)}s < 5.40s)`);
const realPromisesRenderedDuration = q25(realWindow("promises").end - realWindow("promises").start);
const firstItemTakeoverWindow = {start: q25(7.65), end: q25(7.65 + 3.5)};
assert(realWindow("promises").end <= firstItemTakeoverWindow.start || realWindow("promises").start >= firstItemTakeoverWindow.end,
  `TAKEOVER OVERLAP tko1 overlaps prom (${realWindow("promises").start.toFixed(2)}-${realWindow("promises").end.toFixed(2)} vs ${firstItemTakeoverWindow.start.toFixed(2)}-${firstItemTakeoverWindow.end.toFixed(2)})`);
assert(realWindow("promises").start >= 14.2 && realWindow("promises").end <= 21.8,
  `qualification S21 promises/open-loop card must use the earliest later contiguous post-hook semantic phase that clears the first item takeover while satisfying unchanged readability (${realWindow("promises").start.toFixed(2)}-${realWindow("promises").end.toFixed(2)} not inside 14.20-21.80)`);
assert(realPromisesRenderedDuration >= 6.3,
  `qualification S21 promises dwell must satisfy the unchanged audit_readability.mjs requirement/tolerance after gen.mjs 25fps quantization (${realPromisesRenderedDuration.toFixed(2)}s < 6.30s)`);
const insufficientAuthoritativePromisesBeats = [
  ["hook_only", "hook", 0, 7.65],
  ["item_start", "item_start", 7.65, 14.2],
  ["detail_short", "detail_short", 14.2, 20.0],
  ["item_rest", "item_rest", 20.0, 51.47],
  ["recap_only", "recap", 51.47, 59.06],
  ["outro_only", "outro", 59.06, 64.904],
].map(([id, scriptBeatId, timelineStartSec, timelineEndSec]) => ({id, scriptBeatId, timelineStartSec, timelineEndSec}));
const insufficientAuthoritativeScriptBeats = [
  ["hook", "hook"], ["item_start", "item"], ["detail_short", "item-detail"], ["item_rest", "item"], ["recap", "recap"], ["outro", "outro"],
].map(([id, role]) => ({id, role}));
assert.throws(() => qualificationFixtureGlobalPlacements({
  duration: 64.904,
  beats: insufficientAuthoritativePromisesBeats,
  scriptBeats: insufficientAuthoritativeScriptBeats,
  slotSpecs: requiredGlobalSlotSpecs,
  itemCount: 3,
}), /authoritative item-detail phases have insufficient readable capacity for promises/,
"qualification S21 must fail closed instead of falling back to the takeover-owned first post-hook phase when authoritative item-detail capacity is insufficient");
for (const slot of ["commentQ", "midLikeCTA"]) {
  const window = realWindow(slot);
  assert(window.start >= 51.47 && window.end <= 59.06, `${slot} must stay inside the real preserved qualification recap/interlude phase after the final item window`);
}
const realCommentQRenderedDuration = q25(realWindow("commentQ").end - realWindow("commentQ").start);
assert(realCommentQRenderedDuration >= 1.0,
  `qualification S21 commentQ window must keep the unchanged gen.mjs 0.50s fullWash reveal complete before its 0.45s fade-out so audit_visual samples an opaque midpoint (${realCommentQRenderedDuration.toFixed(2)}s < 1.00s)`);
const realMidLikeCtaRenderedDuration = q25(realWindow("midLikeCTA").end - realWindow("midLikeCTA").start);
assert(realMidLikeCtaRenderedDuration >= 0.92,
  `qualification S21 midLikeCTA window must keep the unchanged gen.mjs life(0.4,0.4) reveal/fade lifecycle separated so audit_visual samples an opaque midpoint (${realMidLikeCtaRenderedDuration.toFixed(2)}s < 0.92s)`);
assert.equal(realWindow("midLikeCTA").start, 51.77,
  "qualification S21 likecta lifecycle repair must preserve the existing midLikeCTA authored start while extending only its host lifetime");
assert(realWindow("commentQ").start >= realWindow("midLikeCTA").end + 0.05 - 1e-9,
  "qualification S21 commentQ must remain after the repaired midLikeCTA lifetime with the existing frame-safe inter-card gap");
assert(realWindow("summary").start > 59.06, "qualification S21 must leave a positive real outro-evidence interval before summary begins");
assert(realWindow("summary").end <= realWindow("disclaimer").start, "summary must finish before disclaimer");
assert(realWindow("disclaimer").end <= realWindow("prescription").start, "disclaimer must finish before prescription");
assert.equal(realWindow("recapWindow").start, realWindow("prescription").end, "recapWindow must begin exactly at prescription.end because gen.mjs begins the recap host there");
assert.equal(realWindow("recapWindow").end, realWindow("poll2").start, "recapWindow must end exactly at poll2.start so the authored RECAP timing owner matches the compatibility contract");
assert(q25(realWindow("prescription").end) < q25(realWindow("poll2").start - 0.15), "the rendered recap host must retain positive frame-quantized duration after gen.mjs's 0.15s poll2 buffer");
const syntheticRecapTimes = [0, 1, 2].map(index => realWindow("recapWindow").start + ((realWindow("recapWindow").end - realWindow("recapWindow").start) * index / 3));
assert(syntheticRecapTimes.every(value => value >= realWindow("recapWindow").start && q25(value) <= q25(realWindow("poll2").start - 0.15)), "every RECAP[].t derived by render_input_producer must remain inside the actual rendered recap host before its poll2 buffer");
assert(realWindow("poll2").end <= realWindow("outro").start, "poll2 must finish before the closing outro card");
assert(realWindow("outro").end <= 64.904, "closing outro card must remain inside the exact episode duration");
assert.doesNotMatch(qualificationFixtureGlobalPlacements.toString(), /data-track-index|track\s*[:=]|rendererTrack/i,
  "qualification S21 may use semantic slot/phase ownership but must not invent renderer track assignments; gen.mjs owns tracks");
const storyboardResult = build1QualificationFixtureReasoningResult({
  root, env,
  task: {...base, stage: "S21", workflowStep: "author-storyboard-revision", allowedArtifacts: ["build/storyboard/outer_supervisor_revision.json"], inputEvidence: s21Evidence},
});
assert.equal(storyboardResult.ok, true, "exact first S21 qualification revision authoring must remain hermetic instead of falling through to normal reasoning");
assert.equal(storyboardResult.launcher, "build1-qualification-fixture");
assert.equal(storyboardResult.proposal.artifacts.length, 1);
const storyboardRevision = JSON.parse(storyboardResult.proposal.artifacts[0].content);
const rawStoryboardScaffold = JSON.parse(fs.readFileSync(storyboardScaffold, "utf8"));
assert.equal(storyboardRevision.storyboard.episode, rawStoryboardScaffold.episode, "qualification S21 preserves scaffold episode identity");
assert.equal(storyboardRevision.storyboard.durationSec, rawStoryboardScaffold.durationSec, "qualification S21 preserves census-bound duration");
assert.equal(typeof qualificationFixtureGlobalPlacements, "function", "qualification S21 must expose its deterministic semantic-phase allocator for direct regression coverage");
const globalScenes = storyboardRevision.storyboard.editorialScenes.filter(scene => scene.kind === "global");
const auditTextCaps = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build", "audit_geometry.json"), "utf8")).textCaps;
const viewerCopyLength = value => {
  const strings = [];
  const visit = row => {
    if (typeof row === "string" || typeof row === "number") strings.push(String(row));
    else if (Array.isArray(row)) row.forEach(visit);
    else if (row && typeof row === "object") Object.values(row).forEach(visit);
  };
  visit(value);
  return strings.join(" ").replace(/\s+/g, " ").trim().length;
};
const globalBySlot = new Map(globalScenes.map(scene => [scene.slot, scene]));
assert(viewerCopyLength(globalBySlot.get("hookStat")?.copy) <= auditTextCaps.hook,
  `qualification S21 hook viewer copy must fit the unchanged audit hook cap (${viewerCopyLength(globalBySlot.get("hookStat")?.copy)} > ${auditTextCaps.hook})`);
assert(viewerCopyLength(globalBySlot.get("promises")?.copy) <= auditTextCaps.prom,
  `qualification S21 promises viewer copy must fit the unchanged audit promises cap (${viewerCopyLength(globalBySlot.get("promises")?.copy)} > ${auditTextCaps.prom})`);
const windowOf = scene => ({start: Number(scene.placement.start), end: Number(scene.placement.end ?? (Number(scene.placement.start) + Number(scene.placement.dur)))});
const globalWindows = globalScenes.map(windowOf).sort((a, b) => a.start - b.start);
for (let i = 1; i < globalWindows.length; i++) assert(globalWindows[i].start >= globalWindows[i - 1].end, "qualification S21 global editorial windows must never overlap each other");
assert.throws(() => qualificationFixtureGlobalPlacements({duration: 2, beats: [{scriptBeatId: "hook", timelineStartSec: 0, timelineEndSec: 2}], slotSpecs: requiredGlobalSlotSpecs, itemCount: 3}), /semantic (?:recap|outro) phase/i,
  "qualification S21 must fail closed when the qualification scaffold lacks the semantic recap/outro phases required by the renderer contract");
assert.deepEqual(storyboardRevision.storyboard.beats.map(row => ({id: row.id, scriptBeatId: row.scriptBeatId, timelineStartSec: row.timelineStartSec, timelineEndSec: row.timelineEndSec})), rawStoryboardScaffold.beats.map(row => ({id: row.id, scriptBeatId: row.scriptBeatId, timelineStartSec: row.timelineStartSec, timelineEndSec: row.timelineEndSec})), "qualification S21 preserves census-bound beat lineage and timing");
const withoutFixtureMotion = value => {
  const copy = JSON.parse(JSON.stringify(value));
  for (const beat of copy.beats || []) {
    for (const media of [beat?.media, ...(beat?.segments || []).map(segment => segment?.media)]) {
      if (!media) continue;
      delete media.motionTreatment;
      delete media.motionRationale;
    }
  }
  return copy;
};
assert.deepEqual(withoutFixtureMotion({beats: storyboardRevision.storyboard.beats}), withoutFixtureMotion({beats: rawStoryboardScaffold.beats}), "qualification S21 may change only invalid motionTreatment/motionRationale; allocation, file, artifact, selection, timing, lineage, and segment bindings stay byte-semantic exact");
assert(storyboardRevision.storyboard.beats.every(row => row.media.motionTreatment === "detail-push"), "qualification S21 must replace a scaffold treatment that is illegal for the active style profile with a valid deterministic fixture treatment");
assert.equal(storyboardRevision.storyboard.beats[0].segments[0].media.motionTreatment, "detail-push", "qualification S21 normalizes invalid segment-media treatment without changing segment binding");
const exactStoryboardScaffoldBytes = fs.readFileSync(storyboardScaffold);
const designedSceneScaffold = JSON.parse(exactStoryboardScaffoldBytes.toString("utf8"));
designedSceneScaffold.beats[1] = {
  ...designedSceneScaffold.beats[1],
  cue: "a tin of canned tuna on a shelf",
  visual_intent: "a tin of canned tuna on a shelf",
  media: {
    source: "own",
    allocationId: designedSceneScaffold.beats[1].media.allocationId,
    mediaType: "designed",
    timelineStartSec: designedSceneScaffold.beats[1].timelineStartSec,
    timelineEndSec: designedSceneScaffold.beats[1].timelineEndSec,
    rationale: "No sourced fixture media is used for this deterministic designed-scene regression path.",
    sourceType: "designed-scene",
    designRationale: "Use a native designed scene for the exact qualification beat without presenting source metadata as viewer copy.",
  },
};
putJson("build/storyboard/outer_supervisor_scaffold.json", designedSceneScaffold);
const designedSceneEvidence = s21Evidence.map(row => row.path === "build/storyboard/outer_supervisor_scaffold.json" ? {...row, sha256: hash(storyboardScaffold)} : row);
const designedSceneResult = build1QualificationFixtureReasoningResult({
  root, env,
  task: {...base, stage: "S21", workflowStep: "author-storyboard-revision", allowedArtifacts: ["build/storyboard/outer_supervisor_revision.json"], inputEvidence: designedSceneEvidence},
});
const designedSceneRevision = JSON.parse(designedSceneResult.proposal.artifacts[0].content);
const designedSceneMedia = designedSceneRevision.storyboard.beats[1].media;
assert(hasSubstance(designedSceneMedia.cardHeadline), "qualification S21 must author substantive viewer-safe cardHeadline for every designed-scene beat");
assert(hasSubstance(designedSceneMedia.cardClaim), "qualification S21 must author substantive viewer-safe cardClaim for every designed-scene beat");
assert.equal(designedSceneMedia.cardHeadline, "Check the visible evidence", "qualification S21 designed-scene copy is an explicit source-authored role fixture, not generated from metadata");
assert.equal(designedSceneMedia.cardClaim, "Use only the details that the scene itself can support.", "qualification S21 designed-scene claim is an explicit source-authored role fixture");
assert.notEqual(designedSceneMedia.cardHeadline, designedSceneRevision.storyboard.beats[1].cue, "designed-scene cardHeadline must never fall back to review-visible cue metadata");
assert.notEqual(designedSceneMedia.cardClaim, designedSceneRevision.storyboard.beats[1].visual_intent, "designed-scene cardClaim must never copy review-visible visual_intent metadata");
designedSceneScaffold.beats[1].media.cardHeadline = "Already authored evidence card";
designedSceneScaffold.beats[1].media.cardClaim = "Already authored viewer copy remains byte-semantic exact.";
putJson("build/storyboard/outer_supervisor_scaffold.json", designedSceneScaffold);
const authoredCopyEvidence = s21Evidence.map(row => row.path === "build/storyboard/outer_supervisor_scaffold.json" ? {...row, sha256: hash(storyboardScaffold)} : row);
const authoredCopyResult = build1QualificationFixtureReasoningResult({
  root, env,
  task: {...base, stage: "S21", workflowStep: "author-storyboard-revision", allowedArtifacts: ["build/storyboard/outer_supervisor_revision.json"], inputEvidence: authoredCopyEvidence},
});
const authoredCopyMedia = JSON.parse(authoredCopyResult.proposal.artifacts[0].content).storyboard.beats[1].media;
assert.equal(authoredCopyMedia.cardHeadline, "Already authored evidence card", "qualification S21 preserves an already-authored designed-scene headline exactly");
assert.equal(authoredCopyMedia.cardClaim, "Already authored viewer copy remains byte-semantic exact.", "qualification S21 preserves an already-authored designed-scene claim exactly");
fs.writeFileSync(storyboardScaffold, exactStoryboardScaffoldBytes);
const genSource = fs.readFileSync(path.join(process.cwd(), "build", "gen.mjs"), "utf8");
const realLastHookStartQ25 = q25(3.861);
const realFirstItemAnnounceQ25 = q25(7.65);
const independentlyQuantizedLastHookEndQ25 = q25(realLastHookStartQ25 + q25(7.65 - 3.861));
assert(independentlyQuantizedLastHookEndQ25 > realFirstItemAnnounceQ25,
  `qualification regression must preserve the real one-frame hook/takeover collision that motivated the fix (${independentlyQuantizedLastHookEndQ25.toFixed(2)} <= ${realFirstItemAnnounceQ25.toFixed(2)})`);
const successorAnchoredHookDurationQ25 = q25(realFirstItemAnnounceQ25 - realLastHookStartQ25);
assert.equal(q25(realLastHookStartQ25 + successorAnchoredHookDurationQ25), realFirstItemAnnounceQ25,
  "qualification regression must prove successor-bound duration closes the real final-hook frame exactly at the takeover frame");
assert.match(genSource, /const firstItemBoundary = Math\.min\(\.\.\.ITEMS[\s\S]{0,350}?it\.announce/,
  "gen.mjs must derive the intro hook successor from the real first item announce instead of independently quantizing the final hook duration");
assert.match(genSource, /const itemBoundaryContiguous = !nextB && Number\.isFinite\(firstItemBoundary\)[\s\S]{0,260}?const hookSuccessorStart = nextContiguous[\s\S]{0,220}?firstItemBoundary[\s\S]{0,220}?const hookDur = Number\.isFinite\(hookSuccessorStart\) \? Q\(rel\(hookSuccessorStart\) - hookCursor\) : Q\(rawEnd - rawStart\)/,
  "gen.mjs final hook duration must actually consume the contiguous successor boundary; helper variables alone do not guard the Track 2 overlap");
assert.match(genSource, /missing authored cardHeadline; refusing raw cue fallback/, "renderer must fail closed when designed-scene viewer copy is absent");
assert.doesNotMatch(genSource, /const bodyHtml = cardHeadline[\s\S]{0,1400}?esc\(cue\)/, "renderer must never reintroduce the raw designed-scene cue as viewer text");
assert(Array.isArray(storyboardRevision.storyboard.editorialScenes) && storyboardRevision.storyboard.editorialScenes.length > 0, "qualification S21 must materialize a complete synthetic editorial layer rather than promoting the pre-authoring scaffold");
assert.deepEqual(validateEditorialScenes({doc: storyboardRevision.storyboard, stage: "final", policy: JSON.parse(fs.readFileSync(path.join(root, "build/config/storyboard_intelligence.json"), "utf8")).editorialScenes, contract: editorialContract, durationSec: storyboardRevision.storyboard.durationSec, continuity: 0.05, hasSubstance, expectedItemNumbers: [2, 1]}), [], "qualification S21 fixture editorial layer must satisfy the unchanged final storyboard contract for the real non-empty qualification item set");
const itemScenes = storyboardRevision.storyboard.editorialScenes.filter(scene => scene.kind === "item");
assert.deepEqual(itemScenes.map(scene => scene.itemNumber).sort((a, b) => b - a), [2, 1], "qualification S21 must author every real qualification item exactly once");
assert(itemScenes.every(scene => Number.isFinite(scene.copy?.hold) && typeof scene.copy?.needsPlate === "boolean"), "qualification S21 must make the required hold and needsPlate decisions for every item rather than relying on downstream defaults");
const exactEditorialScaffoldBytes = fs.readFileSync(editorialScaffoldFile);
putJson("build/storyboard/outer_supervisor_editorial_scaffold.json", {
  ...buildEditorialScaffold({contract: editorialContract, itemNumbers: [2]}),
  generatedFromSha256: hash(editorialContractFile),
  styleProfile: {id: "news_analysis", sha256: hash(newsStyleFile)},
});
const mismatchedItemEvidence = s21Evidence.map(row => row.path === "build/storyboard/outer_supervisor_editorial_scaffold.json" ? {...row, sha256: hash(editorialScaffoldFile)} : row);
assert.throws(
  () => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S21", workflowStep: "author-storyboard-revision", allowedArtifacts: ["build/storyboard/outer_supervisor_revision.json"], inputEvidence: mismatchedItemEvidence}}),
  /item set does not match the exact current script structure/,
  "qualification S21 must derive the real non-empty item set from exact-bound beats.json and refuse an editorial scaffold with a different item set",
);
fs.writeFileSync(editorialScaffoldFile, exactEditorialScaffoldBytes);
assert.deepEqual(storyboardRevision.skillsInvoked, ["hyperframes-core", "hyperframes-creative"]);
assert.deepEqual(storyboardRevision.resolvesFindingIds, [], "first qualification S21 revision has no prior findings to invent");
assert.match(storyboardRevision.revisionSummary, /deterministic storyboard scaffold/i);
const newsStyleBytes = fs.readFileSync(newsStyleFile);
const currentStyle = JSON.parse(newsStyleBytes.toString("utf8"));
putJson("build/style_profiles/news_analysis.json", {...currentStyle, qualificationDriftProbe: true});
assert.throws(() => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S21", workflowStep: "author-storyboard-revision", allowedArtifacts: ["build/storyboard/outer_supervisor_revision.json"], inputEvidence: s21Evidence}}), /style profile bytes drifted from the exact S21 scaffold binding/, "qualification S21 must refuse current style-profile bytes that differ from the exact hash carried by its already-bound editorial scaffold");
fs.writeFileSync(newsStyleFile, newsStyleBytes);
const editorialContractBytes = fs.readFileSync(editorialContractFile);
fs.writeFileSync(editorialContractFile, Buffer.concat([editorialContractBytes, Buffer.from("\n")]));
assert.throws(() => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S21", workflowStep: "author-storyboard-revision", allowedArtifacts: ["build/storyboard/outer_supervisor_revision.json"], inputEvidence: s21Evidence}}), /editorial contract bytes drifted from the exact S21 scaffold binding/, "qualification S21 must refuse editorial-contract bytes that differ from the exact hash carried by its already-bound editorial scaffold");
fs.writeFileSync(editorialContractFile, editorialContractBytes);
const editorialScaffoldBytes = fs.readFileSync(editorialScaffoldFile);
const incompleteEditorialScaffold = JSON.parse(editorialScaffoldBytes.toString("utf8"));
const requiredSlot = incompleteEditorialScaffold.globalSlots.find(slot => slot.required === true)?.slot;
incompleteEditorialScaffold.globalSlots = incompleteEditorialScaffold.globalSlots.filter(slot => slot.slot !== requiredSlot);
putJson("build/storyboard/outer_supervisor_editorial_scaffold.json", incompleteEditorialScaffold);
const incompleteEvidence = s21Evidence.map(row => row.path === "build/storyboard/outer_supervisor_editorial_scaffold.json" ? {...row, sha256: hash(editorialScaffoldFile)} : row);
assert.throws(() => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S21", workflowStep: "author-storyboard-revision", allowedArtifacts: ["build/storyboard/outer_supervisor_revision.json"], inputEvidence: incompleteEvidence}}), /final editorial fixture validation failed/, "qualification S21 producer must itself run the unchanged final editorial validator instead of relying on a later S22 failure");
fs.writeFileSync(editorialScaffoldFile, editorialScaffoldBytes);
putJson("build/style_profiles/news_analysis.json", {id: "news_analysis", motionGrammar: {treatments: ["hold"]}});
assert.throws(() => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S21", workflowStep: "author-storyboard-revision", allowedArtifacts: ["build/storyboard/outer_supervisor_revision.json"], inputEvidence: s21Evidence}}), /style profile bytes drifted from the exact S21 scaffold binding|no deterministic non-special still treatment/, "qualification S21 must fail closed rather than invent a profile-invalid motion treatment");
fs.writeFileSync(newsStyleFile, newsStyleBytes);
assert.throws(() => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S20", workflowStep: "author-storyboard-revision", allowedArtifacts: ["build/storyboard/outer_supervisor_revision.json"], inputEvidence: s21Evidence}}), /outside the exact S21 fixture identity/, "S21 fixture authoring cannot be replayed under another stage");
assert.throws(() => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S21", workflowStep: "author-storyboard-revision", allowedArtifacts: ["build/storyboard/outer_supervisor_revision.json"], inputEvidence: s21Evidence.map((row, index) => index === 0 ? {...row, sha256: "0".repeat(64)} : row)}}), /exact current S21 input-evidence binding/, "S21 fixture authoring must reject stale deterministic scaffold evidence");
assert.equal(typeof build1QualificationFixtureSemanticFrameReviewDraft, "function", "S27 qualification must expose an explicit committed-independent-evidence replay implementation before any live multimodal route");
const frameReviewerSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "llm_review_frames.mjs"), "utf8");
assert.match(frameReviewerSource, /build1QualificationFixtureSemanticFrameReviewDraft/, "S27 reviewer must consult exact seeded qualification replay before live transport");
assert.match(frameReviewerSource, /qualification-committed-review-evidence/, "S27 qualification replay must accept only the existing current-HEAD independent evidence class, never synthetic fallback evidence");
assert(frameReviewerSource.indexOf("build1QualificationFixtureSemanticFrameReviewDraft") < frameReviewerSource.indexOf("runLlmTask(ROOT, \"semantic-frame-review\""), "qualification replay must be decided before the live semantic-frame provider call");
assert.match(frameReviewerSource, /providerCalls:\s*0[\s\S]*networkRequests:\s*0/, "S27 qualification replay must record zero provider/network work");
const reviewDraftFactory = fixtureReasoningModule.build1QualificationFixtureStoryboardReviewDraft;
assert.equal(typeof reviewDraftFactory, "function", "S21 qualification must expose an explicit hermetic independent-review draft implementation");
const reviewCensusPayload = {schemaVersion: 3, status: "ready", episode, durationSec: 8, allocations: []};
const reviewCensus = {...reviewCensusPayload, censusHash: objectHash(reviewCensusPayload)};
putJson("build/storyboard/media_census.json", reviewCensus);
const revisionDoc = {
  schemaVersion: 1,
  episode,
  censusHash: reviewCensus.censusHash,
  parentRevisionHash: null,
  sceneGraphHash: objectHash({episode, storyboard: storyboardRevision.storyboard}),
  authorAgent: "agent",
  authorRunId: "11111111-1111-4111-8111-111111111111",
  revisionSummary: storyboardRevision.revisionSummary,
  resolvesFindingIds: storyboardRevision.resolvesFindingIds,
  skillsInvoked: storyboardRevision.skillsInvoked,
  storyboard: storyboardRevision.storyboard,
};
revisionDoc.revisionHash = objectHash({
  schemaVersion: revisionDoc.schemaVersion,
  episode: revisionDoc.episode,
  censusHash: revisionDoc.censusHash,
  parentRevisionHash: revisionDoc.parentRevisionHash,
  sceneGraphHash: revisionDoc.sceneGraphHash,
  authorAgent: revisionDoc.authorAgent,
  authorRunId: revisionDoc.authorRunId,
  revisionSummary: revisionDoc.revisionSummary,
  resolvesFindingIds: revisionDoc.resolvesFindingIds,
  skillsInvoked: revisionDoc.skillsInvoked,
  storyboard: revisionDoc.storyboard,
});
putJson("build/storyboard/revisions/001.json", revisionDoc);
const qualificationReview = reviewDraftFactory({root, env});
assert.equal(qualificationReview.revisionHash, revisionDoc.revisionHash, "qualification review must bind the exact submitted revision hash");
assert.equal(qualificationReview.verdict, "pass");
assert.deepEqual(qualificationReview.findings, []);
assert.deepEqual(qualificationReview.skillsInvoked, ["hyperframes-core", "hyperframes-creative"]);
assert.equal(qualificationReview.beatVerdicts.length, storyboardRevision.storyboard.beats.length, "qualification review must cover every current beat exactly once");
assert(qualificationReview.beatVerdicts.every(row => row.status === "pass" && row.notes.length >= 20), "qualification review beat verdicts must remain validator-substantive");
assert.equal(qualificationReview.authoredBy.syntheticQualification, true);
assert.equal(qualificationReview.authoredBy.provider, null, "qualification review must not fabricate provider provenance");
assert.equal(qualificationReview.authoredBy.model, null, "qualification review must not fabricate model provenance");
assert.equal(reviewDraftFactory({root, env: {}}), null, "production/unseeded roots must not receive the qualification review shortcut");
putJson("build/storyboard/reviews/001.json", {revisionHash: revisionDoc.revisionHash});
assert.throws(() => reviewDraftFactory({root, env}), /already has an independent review/, "qualification review fixture cannot overwrite or replay a prior review");
const storyboardReviewerSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "llm_draft_storyboard.mjs"), "utf8");
assert.match(storyboardReviewerSource, /build1QualificationFixtureStoryboardReviewDraft/, "storyboard:review:llm must route exact seeded qualification through the hermetic review draft before provider calls");
assert.equal(isAuthorizedBuild1QualificationSyntheticSources({root, env, episode, sources}), true);
assert.equal(isAuthorizedBuild1QualificationSyntheticSources({root, env: {}, episode, sources}), false, "fixture source protocol cannot escape explicit campaign identity");
assert.equal(build1QualificationFixtureReasoningResult({root, env: {}, task: {...base, workflowStep: "author-grocery-research-queries", allowedArtifacts: ["x.json"]}}), null);
assert.throws(() => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S07", workflowStep: "author-grocery-research-queries", allowedArtifacts: ["x.json"]}}), /outside the exact S06 fixture identity/);

fs.rmSync(root, {recursive: true, force: true});
console.log("build1 qualification fixture reasoning: PASS (credential-free exact S06/S19/S20/S21 authoring, synthetic authority boundary, production fail-closed)");
