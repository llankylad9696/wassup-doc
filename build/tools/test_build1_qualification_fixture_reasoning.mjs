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
assert.throws(() => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S19", workflowStep: "author-generated-sfx-plan-if-needed", allowedArtifacts: ["build/sfx_generation_plan.json"], inputEvidence: s20Evidence}}), /outside the exact S20 fixture identity/, "S20 fixture authoring cannot be replayed under another stage");
assert.throws(() => build1QualificationFixtureReasoningResult({root, env, task: {...base, stage: "S20", workflowStep: "author-generated-sfx-plan-if-needed", allowedArtifacts: ["build/sfx_generation_plan.json"], inputEvidence: s20Evidence.map((row, index) => index === 1 ? {...row, sha256: "0".repeat(64)} : row)}}), /exact current S20 input-evidence binding/, "S20 fixture authoring must reject stale declared inputs");
const editorialContractFile = put("build/config/legacy_data_contract.json", fs.readFileSync(path.join(process.cwd(), "build", "config", "legacy_data_contract.json")));
const newsStyleFile = put("build/style_profiles/news_analysis.json", fs.readFileSync(path.join(process.cwd(), "build", "style_profiles", "news_analysis.json")));
put("production/FORMAT_DNA.json", fs.readFileSync(path.join(process.cwd(), "production", "FORMAT_DNA.json")));
const storyboardScaffold = putJson("build/storyboard/outer_supervisor_scaffold.json", {
  episode,
  styleProfile: "news_analysis",
  durationSec: 8,
  beats: [
    {id: "hook-shot", scriptBeatId: "hook", type: "stock", timelineStartSec: 1, timelineEndSec: 3, media: {mediaType: "image", file: "assets/history/hook.jpg", allocationId: "alloc-hook", selectedCandidateId: "candidate-hook", artifactHash: "a".repeat(64), motionTreatment: "layered-blur", motionRationale: "pre-authoring scaffold default"}, segments: [{id: "hook-segment", timelineStartSec: 1, timelineEndSec: 2, media: {mediaType: "image", file: "assets/history/hook-detail.jpg", allocationId: "alloc-hook-detail", selectedCandidateId: "candidate-hook-detail", artifactHash: "b".repeat(64), motionTreatment: "layered-blur", motionRationale: "pre-authoring segment default"}}]},
    {id: "detail-shot", scriptBeatId: "detail", type: "stock", timelineStartSec: 5, timelineEndSec: 7, media: {mediaType: "image", file: "assets/history/detail.jpg", allocationId: "alloc-detail", selectedCandidateId: "candidate-detail", artifactHash: "c".repeat(64), motionTreatment: "layered-blur", motionRationale: "pre-authoring scaffold default"}},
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
assert.equal(typeof qualificationFixtureGlobalPlacements, "function", "qualification S21 must expose its deterministic free-window allocator for direct regression coverage");
const globalScenes = storyboardRevision.storyboard.editorialScenes.filter(scene => scene.kind === "global");
const windowOf = scene => ({start: Number(scene.placement.start), end: Number(scene.placement.end ?? (Number(scene.placement.start) + Number(scene.placement.dur)))});
const globalWindows = globalScenes.map(windowOf).sort((a, b) => a.start - b.start);
for (let i = 1; i < globalWindows.length; i++) assert(globalWindows[i].start >= globalWindows[i - 1].end, "qualification S21 global editorial windows must never overlap each other");
for (const window of globalWindows) for (const beat of rawStoryboardScaffold.beats) {
  assert(window.end <= beat.timelineStartSec || window.start >= beat.timelineEndSec, "qualification S21 global editorial windows must occupy free scaffold time, never a media beat");
}
assert.throws(() => qualificationFixtureGlobalPlacements({duration: 2, beats: [{timelineStartSec: 0, timelineEndSec: 2}], slotSpecs: [{slot: "title", placement: ["start", "end"]}]}), /free timeline space/i, "qualification S21 must fail closed rather than overlap media when no free timeline space exists");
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
