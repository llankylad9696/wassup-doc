#!/usr/bin/env node
// Offline channel portability proof for W14-C. Each synthetic channel is resolved in an isolated
// temporary root using the same channel_profile/domain-strategy/style registries as production.
// No provider adapter, network call, render, stage journal or cursor is touched.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {resolveDomainStrategy} from "./lib/domain_strategy.mjs";
import {resolveMediaSemantics} from "./lib/channel_framing.mjs";
import {loadCreativeContract, writeCreativeContract} from "./lib/creative_director.mjs";
import {resolveEnabledTreatments} from "./lib/treatment_registry.mjs";
import {relevanceTerms} from "./lib/provider_clients.mjs";
import {measureScriptShape} from "./lib/script_shape.mjs";
import {createEvidenceContext} from "../../engine/adapters/evidence_context.mjs";
import {stageContract} from "../../engine/registry/stage_registry.mjs";
import * as S06 from "../../engine/adapters/mappers/S06.mjs";
import * as S07 from "../../engine/adapters/mappers/S07.mjs";
import * as S09 from "../../engine/adapters/mappers/S09.mjs";
import {resolveProjectIdentity} from "../../engine/runtime/engine_pipeline.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SYNTHETIC_STRATEGY_IDS = {"space-explainer": "fixture-space-studies", "landmark-history": "fixture-place-history"};
const briefingSource = fs.readFileSync(path.join(ROOT, "build", "tools", "briefing.mjs"), "utf8");
assert.match(briefingSource, /profile\.format_id \|\| profile\.format \|\| format\.referenceClass/, "briefing format gives the active channel profile precedence over the bootstrap FORMAT_DNA label");
const structurePlannerSource = fs.readFileSync(path.join(ROOT, "build", "tools", "plan_structure.mjs"), "utf8");
assert.match(structurePlannerSource, /domainStrategy\.sceneGrammar\?\.formatDnaFile/, "structure planning loads format grammar only through the selected domain strategy");
const fixtureSeries = String.fromCharCode(57);
const episodeFor = index => `EP${fixtureSeries}${String(index).padStart(2, "0")}`;

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function copyConfigRoot(temp) {
  fs.cpSync(path.join(ROOT, "build", "config"), path.join(temp, "build", "config"), {recursive: true});
  fs.cpSync(path.join(ROOT, "build", "style_profiles"), path.join(temp, "build", "style_profiles"), {recursive: true});
  fs.mkdirSync(path.join(temp, "build", "intelligence"), {recursive: true});
  fs.mkdirSync(path.join(temp, "production"), {recursive: true});
  fs.writeFileSync(path.join(temp, "production", "FORMAT_DNA.json"), JSON.stringify({referenceClass: "bootstrap format placeholder"}));
}

function prepareRoot(name, index) {
  const temp = makeTestTempDir(`wassup-channel-${name}-`);
  copyConfigRoot(temp);
  const strategyFile = path.join(temp, "build", "config", "domain_strategies.json");
  const strategyConfig = readJson(strategyFile);
  const fixtureStrategy = SYNTHETIC_STRATEGY_IDS[name];
  strategyConfig.strategies[fixtureStrategy] = {...strategyConfig.strategies[name], id: fixtureStrategy};
  writeJson(strategyFile, strategyConfig);
  const fixtureDir = path.join(ROOT, "build", "fixtures", name);
  const profile = readJson(path.join(fixtureDir, "channel_profile.json"));
  const beats = readJson(path.join(fixtureDir, "beats.json"));
  const sources = readJson(path.join(fixtureDir, "sources.json"));
  profile.domain_strategy = fixtureStrategy;
  const standardsProvenance = [{path:"fixture/channel_standards.json",sha256:"f".repeat(64),claim:"Synthetic standards fixture source"}];
  const fixtureStandards = {
    schemaVersion: 1,
    kind: "channel-quality-standards",
    version: 1,
    status:"active",
    generatedAt:"2026-09-25T00:00:00.000Z",
    channel: {channelId:profile.channel_id,slug: profile.channel_id,name:profile.channel_id,domainStrategy:profile.domain_strategy},
    audience:{profile:profile.audience,status:"configured",provenance:standardsProvenance},
    sampleCounts:{winningTranscripts:3,totalTranscripts:3,lowPerformersExcluded:0,visualVideos:3},
    sourceEvidence:standardsProvenance,
    metrics: Object.fromEntries(Array.from({length: 20}, (_, metricIndex) => ["fixture.metric."+(metricIndex+1), {
      unit: "fixture",
      competitorDistribution: {p25: 0, median: 0, p75: 0, n: 1, status: "measured"},
      target: 1,
      hardGate: {floor: 0, ceiling: 2},
      variationBand: {floor: 0, ceiling: 2},
      hardness: "soft",
      note:"Synthetic test metric.",
      provenance:standardsProvenance,
    }])) ,
    beatThem: [{weakness: "fixture weakness", engineAnswer: ["fixture response"], qualityBar: "fixture quality bar"}],
    packaging:{titleFormulas:[],thumbnailRules:[],chapterRules:[]},
    adaptiveContract: {sections: {body:{}}},
    antiTemplate: {windowEpisodes:5,maxNgramJaccard:.42,maxStructureSimilarity:.88,shingleWords:5,provenance:standardsProvenance},
    variation: {windowEpisodes:4,minimumDistinct:2,features:["hookDevice","sectionOrderVariant","visualOpener"],provenance:standardsProvenance},
    variationRequirements:{hookDevice:{distinctWithinWindow:2,windowEpisodes:4},sectionOrderVariant:{distinctWithinWindow:2,windowEpisodes:4},visualOpener:{distinctWithinWindow:2,windowEpisodes:4}},
    drift: {windowEpisodes:5,metrics:["fixture.metric.1"]},
    evolution: {minimumSamples:{retentionVideos:5,retentionEvents:20,commentVideos:5,comments:100},preserveHistory:true},
    warnings:[],
  };
  const episode = episodeFor(index);
  assert.equal(beats.episode, episode, `${name} fixture beat identity must stay bound to its synthetic episode`);
  assert.equal(sources.episode, episode, `${name} fixture source identity must stay bound to its synthetic episode`);
  assert.ok(profile.channel_id && profile.domain_strategy && profile.niche_id);
  assert.ok(sources.sources.every(source => source.verifyBeforeProduction === true), `${name} sources must remain verify-before-production evidence`);

  writeJson(path.join(temp, "build", "intelligence", "channel_profile.json"), profile);
  writeJson(path.join(temp, "research", "channels", profile.channel_id, "channel_standards.json"), fixtureStandards);
  fs.writeFileSync(path.join(temp, "production", "CHANNEL_PROFILE.md"), `# ${profile.channel_id}\n\n- Name: ${name}\n- Primary audience: ${profile.audience.knowledge_level}\n`);
  writeJson(path.join(temp, "build", "briefing_ack.json"), {ranAt: "2026-09-23T00:00:00.000Z"});

  const script = fs.readFileSync(path.join(fixtureDir, "script.md"), "utf8");
  const episodeDir = path.join(temp, "scripts", episode);
  fs.mkdirSync(episodeDir, {recursive: true});
  fs.writeFileSync(path.join(episodeDir, "script.md"), script);
  fs.writeFileSync(path.join(episodeDir, "narration.txt"), script);
  writeJson(path.join(episodeDir, "beats.json"), beats);
  writeJson(path.join(episodeDir, "sources.json"), sources);
  writeJson(path.join(episodeDir, "pronunciations.json"), {episode, entries: []});
  return {temp, name, profile, beats, sources, episode, fixtureDir};
}

function runOfflineMappers(channel) {
  const {temp, profile, beats, sources, episode, name} = channel;
  const head = "a".repeat(40);
  const identity = {runIdentity: `w14-c-${name}`, projectIdentity: profile.channel_id, episodeIdentity: episode};
  const s05 = {status: "succeeded", transcript: {status: "synthetic-fixture"}};
  const s06ctx = createEvidenceContext({root: temp, episode, head, identity, prior: {S05: s05}});
  const scriptEvidence = S06.mapInput(s06ctx);
  assert.equal(scriptEvidence.claims.length, beats.beats.length);
  assert.equal(scriptEvidence.sources.length, sources.sources.length);

  const shape = measureScriptShape(beats.beats);
  assert.equal(shape.beats, beats.beats.length, `${name} script shape must cover every fixture beat`);
  assert.ok(shape.runtimeSec > 0);

  const policyCtx = createEvidenceContext({root: temp, episode, head, identity, prior: {S06: {status: "succeeded"}}});
  const briefing = S07.mapInput(policyCtx);
  assert.equal(briefing.policy.channel, name);
  assert.equal(briefing.policy.format, profile.format_id || profile.format, `${name} channel format outranks the bootstrap FORMAT_DNA.referenceClass`);
  writeJson(path.join(temp, "build", "briefing_ack.json"), {ranAt: "2026-09-23T00:00:00.000Z", policy: {channel: name, audience: profile.audience.knowledge_level, format: "bootstrap fallback label"}});
  const acknowledgedBriefing = S07.mapInput(policyCtx);
  assert.equal(acknowledgedBriefing.policy.format, profile.format_id || profile.format, `${name} channel format also outranks a stale producer briefing label`);

  const writtenCreativeContract = writeCreativeContract(temp);
  const creativeContract = loadCreativeContract(temp);
  assert.equal(creativeContract.contractSha256, writtenCreativeContract.contractSha256, `${name} loads its locked S07 contract`);
  assert.equal(creativeContract.channel.nicheId, profile.niche_id, `${name} contract stays bound to its channel profile`);

  let cursor = 0;
  const items = beats.beats.map(beat => {
    const start = cursor;
    cursor += beat.approxDurationSec;
    return {
      beatId: `${beat.id}_shot001`,
      scriptBeatId: beat.id,
      allocationId: `${beat.id}-primary`,
      lane: "visual-primary",
      productionClass: "contextual-proof",
      timelineStartSec: start,
      timelineEndSec: cursor,
      visualIntent: beat.visualAnchors.join("; "),
      intendedUse: beat.narration,
      mustShow: beat.visualAnchors,
      mustAvoid: ["unrelated place or subject", "fabricated source text"],
      queryFamilies: beat.queryFamilies,
      preferredProviders: profile.domain_strategy === SYNTHETIC_STRATEGY_IDS["space-explainer"]
        ? ["nasa", "wikimedia", "nara", "loc"]
        : ["wikimedia", "loc", "europeana", "dpla"],
    };
  });
  writeJson(path.join(temp, "build", "media_plan.json"), {
    schemaVersion: 3,
    episode,
    profile: `domain:${profile.domain_strategy};style:${creativeContract.profiles.dominant}`,
    durationSec: cursor,
    domainStrategy: profile.domain_strategy,
    strategyPreferences: resolveDomainStrategy(temp).options,
    items,
  });
  const s09ctx = createEvidenceContext({root: temp, episode, head, identity, prior: {S08: {status: "succeeded"}}});
  const mediaPlan = S09.mapInput(s09ctx);
  assert.equal(mediaPlan.allocations.length, beats.beats.length);
  assert.ok(mediaPlan.allocations.every(row => row.id && row.endMs > row.startMs));

  const contracts = ["S06", "S07", "S09"].map(stageId => stageContract(stageId, {
    runIdentity: identity.runIdentity,
    projectIdentity: identity.projectIdentity,
    episodeIdentity: identity.episodeIdentity,
  }));
  assert.ok(contracts.every(contract => contract.status === "pending"));
  const resolved = {
    profile,
    domain: resolveDomainStrategy(temp),
    semantics: resolveMediaSemantics(temp),
    style: creativeContract,
    treatments: resolveEnabledTreatments(temp, profile.domain_strategy),
    look: creativeContract.look,
    scriptShape: shape,
    briefing: briefing.policy,
    mediaPlan,
    contracts,
  };
  assert.equal(resolveProjectIdentity(temp), profile.channel_id);
  assert.equal(resolved.domain.id, profile.domain_strategy, `${name} resolution honors the test-owned synthetic strategy`);
  assert.ok(resolved.treatments.ids.includes("evidence-card"), `${name} must resolve the shared evidence-card treatment`);
  assert.ok(resolved.look.brand && resolved.look.grade && resolved.look.canvas.width > 0, `${name} must resolve a complete look profile`);
  return resolved;
}

const neutralRoot = makeTestTempDir("wassup-channel-neutral-");
try {
  copyConfigRoot(neutralRoot);
  const baseProfile = readJson(path.join(ROOT, "build", "intelligence", "channel_profile.json.template"));
  assert.equal(baseProfile.domain_strategy, null, "neutral channel-profile template leaves domain identity unlocked");
  writeJson(path.join(neutralRoot, "build", "intelligence", "channel_profile.json"), baseProfile);
  assert.equal(resolveDomainStrategy(neutralRoot).id, "generic");
  assert.equal(resolveProjectIdentity(neutralRoot), "channel-config");
  assert.ok(relevanceTerms("food label galaxy", {root: neutralRoot}).includes("food"), "shared tokenization must preserve legitimate subject terms");
} finally {
  removeTempDirSafe(neutralRoot);
}

const results = [];
const looks = [];
for (const [name, index] of [["space-explainer", 1], ["landmark-history", 2]]) {
  const channel = prepareRoot(name, index);
  try {
    const domain = resolveDomainStrategy(channel.temp);
    assert.equal(domain.id, SYNTHETIC_STRATEGY_IDS[name]);
    assert.equal(domain.mediaPlanMode, "generic-v1");
    assert.ok(domain.options.preferredProviders.length > 0);
    assert.ok(domain.options.preferredProviders.length > 0);
    const resolved = runOfflineMappers(channel);
    looks.push(resolved.look);
    results.push({name, domain: domain.id, dominantStyle: resolved.style.profiles.dominant, beats: resolved.scriptShape.beats, allocations: resolved.mediaPlan.allocations.length});
  } finally {
    fs.rmSync(channel.temp, {recursive: true, force: true});
  }
}

assert.equal(new Set(looks.map(look => look.brand)).size, 2, "synthetic channels must have distinct brands");
assert.equal(new Set(looks.map(look => look.grade)).size, 2, "synthetic channels must have distinct grades");
assert.equal(looks[0].textureOverlay, "dust-particles");
assert.equal(looks[1].textureOverlay, "film-grain-paper");
assert.notDeepEqual(looks[0].typography, looks[1].typography, "synthetic channels must retain distinct typography");

console.log(`test_channel_portability: PASS (${results.map(row => `${row.name} -> ${row.domain}/${row.dominantStyle}, ${row.beats} beats/${row.allocations} allocations`).join("; ")}; synthetic strategies isolated)`);
