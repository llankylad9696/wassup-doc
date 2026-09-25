#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { resolveAdaptiveContract, auditTreatmentCandidate, auditAdaptiveStoryboard, chooseAdaptiveTransition, scorecardFloorsForBeat, spokenWordsPerMinute, spokenDurationSeconds } from "./lib/adaptive_contract.mjs";
import { buildSectionBoundaries } from "./lib/section_boundaries.mjs";
import { planTreatment } from "./lib/treatment_planner.mjs";
import { validateAudioMetrics, AudioQaError } from "./lib/audio_qa.mjs";
import { autoPlaceSfx } from "./lib/sfx_autoplace.mjs";
import { planAmbienceBeds } from "./lib/ambience_planner.mjs";
import { authorMusicPlan } from "./author_music_plan.mjs";
import { checkRetention } from "./lib/retention_check.mjs";
import { FIXTURE_RANGE_LABEL } from "./lib/fixture_episode.mjs";

const root = process.cwd();
const FIXTURE_EPISODE = FIXTURE_RANGE_LABEL.split("-").at(-1);
const profile = id => JSON.parse(fs.readFileSync(path.join(root, "build", "style_profiles", `${id}.json`), "utf8"));
const profiles = (mix, confidence = 0.8) => Object.entries(mix).map(([id, weight]) => ({ id, weight, profile: { ...profile(id), confidence }, file: path.join(root, "build", "style_profiles", `${id}.json`) }));
// The generic adaptive-contract fixtures exercise legacy/channel-neutral layers. A channel ID
// opts into mandatory channel-owned standards, so only the real standards-backed fixture carries one.
const channel = (id, domain, mix, audience = {}) => ({ ...(id === "engineering-megaprojects" ? { channel_id: id } : {}), domain_strategy: domain, profile_mix: mix, audience });

const fixtures = {
  senior: resolveAdaptiveContract({ root, channelProfile: channel("senior-explainer-fixture", "generic", { listicle_senior: .7, explainer: .3 }, { age_range: "65-85", reading_speed: "slow", visual_sensitivity: "high", knowledge_level: "beginner" }), profileEntries: profiles({ listicle_senior: .7, explainer: .3 }) }),
  crime: resolveAdaptiveContract({ root, channelProfile: channel("true-crime-fixture", "true-crime-investigative", { true_crime: 1 }), profileEntries: profiles({ true_crime: 1 }) }),
  sleep: resolveAdaptiveContract({ root, channelProfile: { ...channel("sleep-documentary-fixture", "generic", { sleep_documentary: 1 }), format_overlay: "ambient-longform" }, profileEntries: profiles({ sleep_documentary: 1 }) }),
  engineering: resolveAdaptiveContract({ root, channelProfile: channel("engineering-megaprojects", "engineering-megaprojects", { science_tech: 1 }), profileEntries: profiles({ science_tech: 1 }) }),
};

const checkedPaths = [
  "visual.cutsPerMinute", "visual.minShotSec", "visual.maxShotSec", "visual.patternInterruptIntervalSec",
  "transitions.intensityCeiling", "transitions.maxPerMinute", "transitions.allowedKinds",
  "variety.families.map.maxConsecutive", "variety.families.map.minSpacingSec", "variety.families.map.maxEpisodeShare",
  "sourceClassMix.stock", "literalness.contextualVisualMaxShare", "audio.voDominanceMarginDb", "audio.ambienceLevelDb",
  "audio.ambienceDensityPerMinute", "audio.musicPresence", "audio.musicIntensityCeiling", "audio.sfxDensityPerMinute", "audio.sfxMinSpacingSec",
  "audio.stingerDensityPerMinute", "audio.sotLeadInMs", "voice.wordsPerMinute", "voice.pauseScale", "voice.maxSentenceWords",
  "voice.presenceEqDb", "voice.deEssStrength", "text.minReadSeconds", "text.minFontPx1080", "text.maxWordsPerCard", "review.initialCandidatesPerBeat", "spatial.maxPerFiveMinutes", "spatial.minSameModeSpacingSec",
  "text.contrastFloor", "text.fullCaptions", "hook.coldOpenMaxSec", "hook.firstPayoffMaxSec", "hook.allowedDevices", "variety.heavyTreatmentsPerMinute",
];
for (const [fixtureName, contract] of Object.entries(fixtures)) {
  assert.equal(contract.kind, "resolved-adaptive-production-contract", `${fixtureName} contract kind`);
  assert.equal(contract.sectionNames.length, 6);
  for (const sectionName of contract.sectionNames) for (const suffix of checkedPaths) {
    const value = suffix.split(".").reduce((cursor, key) => cursor?.[key], contract.values.sections[sectionName]);
    assert.notEqual(value, undefined, `${fixtureName}.${sectionName}.${suffix} is present`);
    assert.ok(contract.provenance[`sections.${sectionName}.${suffix}`], `${fixtureName}.${sectionName}.${suffix} has provenance`);
  }
}

const seniorHook = fixtures.senior.values.sections.hook;
const crimeHook = fixtures.crime.values.sections.hook;
const sleepHook = fixtures.sleep.values.sections.hook;
const engineeringHook = fixtures.engineering.values.sections.hook;
assert.equal(fixtures.engineering.provenance["sections.hook.visual.cutsPerMinute"].basedOn.source, "channel-override");
assert.equal(fixtures.engineering.provenance["sections.hook.visual.cutsPerMinute"].basedOn.standardsVersion, 1, "channel standards feed the adaptive contract's channel override layer");
assert.ok(seniorHook.visual.cutsPerMinute[1] <= 12.1, `senior hook stays at ~12 cuts/minute: ${seniorHook.visual.cutsPerMinute}`);
assert.ok(seniorHook.text.minReadSeconds >= 3);
assert.ok(seniorHook.audio.ambienceLevelDb <= -39);
assert.ok(seniorHook.audio.voDominanceMarginDb >= 17);
assert.equal(seniorHook.text.fullCaptions, true);
assert.equal(crimeHook.transitions.intensityCeiling, "whip");
assert.equal(chooseAdaptiveTransition(fixtures.senior, "hook", "whip-motion"), "hard-cut");
assert.equal(chooseAdaptiveTransition(fixtures.crime, "hook", "whip-motion"), "whip-motion");
assert.equal(crimeHook.hook.allowSotColdOpen, true);
assert.ok(crimeHook.visual.cutsPerMinute[1] >= 29.9);
assert.ok(sleepHook.visual.cutsPerMinute[1] <= 4);
assert.deepEqual(sleepHook.transitions.allowedKinds, ["dissolve"]);
assert.equal(chooseAdaptiveTransition(fixtures.sleep, "hook", "hard-cut"), "soft-dissolve");
assert.equal(sleepHook.audio.stingerDensityPerMinute, 0);
assert.notDeepEqual(engineeringHook.visual.cutsPerMinute, seniorHook.visual.cutsPerMinute);
assert.notEqual(engineeringHook.voice.wordsPerMinute[0], sleepHook.voice.wordsPerMinute[0]);
assert.equal(spokenWordsPerMinute(fixtures.senior, "body"), (fixtures.senior.values.sections.body.voice.wordsPerMinute[0] + fixtures.senior.values.sections.body.voice.wordsPerMinute[1]) / 2);
assert.equal(spokenDurationSeconds(fixtures.senior, "body", 120), 120 * 60 / spokenWordsPerMinute(fixtures.senior, "body"));
assert.notEqual(spokenDurationSeconds(fixtures.senior, "body", 120), spokenDurationSeconds(fixtures.sleep, "body", 120), "spoken timing varies with resolved audience/format voice rate");

const bounded = resolveAdaptiveContract({ root, channelProfile: channel("bounded-fixture", "generic", { explainer: 1 }, { age_range: "95-120", reading_speed: "very slow", visual_sensitivity: "high", knowledge_level: "expert" }), profileEntries: profiles({ explainer: 1 }) });
for (const section of Object.values(bounded.values.sections)) {
  assert.ok(section.visual.cutsPerMinute.every(value => value >= 0.5 && value <= 30));
  assert.ok(section.voice.wordsPerMinute.every(value => value >= 70 && value <= 210));
  assert.ok(section.text.minFontPx1080 >= 28);
  assert.ok(section.audio.ambienceLevelDb >= -48 && section.audio.ambienceLevelDb <= -18);
}

const editDna = { videosStudied: Array.from({ length: 8 }, (_, index) => `video-${index + 1}`), confidence: 1, perSection: { hook: { cutsPerMinute: { p25: 27, p75: 29 } } } };
const measured = resolveAdaptiveContract({ root, channelProfile: channel("edit-dna-fixture", "generic", { true_crime: 1 }), profileEntries: profiles({ true_crime: 1 }), editDna });
assert.equal(measured.competitor.used, true);
assert.ok(measured.values.sections.hook.visual.cutsPerMinute[0] > fixtures.crime.values.sections.hook.visual.cutsPerMinute[0]);
assert.equal(measured.provenance["sections.hook.visual.cutsPerMinute"].source, "audience-modifier");
assert.equal(measured.provenance["sections.hook.visual.cutsPerMinute"].basedOn.source, "competitor-edit-dna");
const overlaid = resolveAdaptiveContract({ root, channelProfile: { ...channel("override-fixture", "generic", { explainer: 1 }), adaptiveContract: { sections: { hook: { visual: { cutsPerMinute: [18, 21] } } } } }, profileEntries: profiles({ explainer: 1 }), editDna });
assert.equal(overlaid.provenance["sections.hook.visual.cutsPerMinute"].source, "audience-modifier");
assert.equal(overlaid.provenance["sections.hook.visual.cutsPerMinute"].basedOn.source, "channel-override");
assert.ok(overlaid.values.sections.hook.visual.cutsPerMinute[0] > fixtures.senior.values.sections.hook.visual.cutsPerMinute[0]);
const projectOverride = resolveAdaptiveContract({ root, channelProfile: { ...channel("project-override-fixture", "generic", { explainer: 1 }), adaptiveContract: { sections: { hook: { visual: { cutsPerMinute: [15, 18] } } } } }, profileEntries: profiles({ explainer: 1 }), projectOverrides: { sections: { hook: { visual: { cutsPerMinute: [16, 20] } } } }, editDna });
assert.equal(projectOverride.provenance["sections.hook.visual.cutsPerMinute"].basedOn.source, "project-episode-override");
assert.deepEqual(projectOverride.values.sections.hook.visual.cutsPerMinute, [16, 20]);
const clampedOverride = resolveAdaptiveContract({ root, channelProfile: channel("safety-fixture", "generic", { explainer: 1 }), profileEntries: profiles({ explainer: 1 }), projectOverrides: { sections: { hook: { sourceClassMix: { stock: 8 }, audio: { musicIntensityCeiling: 4, sotMaxRuntimeShare: 3 }, voice: { presenceEqDb: 12, deEssStrength: 4 }, text: { maxWordsPerCard: 500 } } } } });
assert.equal(clampedOverride.values.sections.hook.sourceClassMix.stock, 1);
assert.equal(clampedOverride.values.sections.hook.audio.musicIntensityCeiling, 1);
assert.equal(clampedOverride.values.sections.hook.audio.sotMaxRuntimeShare, 1);
assert.equal(clampedOverride.values.sections.hook.voice.presenceEqDb, 4);
assert.equal(clampedOverride.values.sections.hook.voice.deEssStrength, 1);
assert.equal(clampedOverride.values.sections.hook.text.maxWordsPerCard, 100);

const styleRegistry = JSON.parse(fs.readFileSync(path.join(root, "build/config/style_profile_registry.json"), "utf8"));
for (const row of styleRegistry.profiles) {
  const contract = resolveAdaptiveContract({ root, channelProfile: channel(`profile-${row.id}`, "generic", { [row.id]: 1 }), profileEntries: profiles({ [row.id]: 1 }) });
  assert.equal(contract.sectionNames.length, 6, `${row.id} profile resolves all sections`);
}
const domainRegistry = JSON.parse(fs.readFileSync(path.join(root, "build/config/domain_strategies.json"), "utf8"));
for (const strategyId of Object.keys(domainRegistry.strategies)) {
  const contract = resolveAdaptiveContract({ root, channelProfile: channel(`domain-${strategyId}`, strategyId, { documentary: 1 }), profileEntries: profiles({ documentary: 1 }) });
  assert.ok(contract.values.sections.hook.visual.cutsPerMinute[1] > 0, `${strategyId} niche resolves pacing`);
}

const mapSeries = ["map-locator", "map-route", "map-choropleth", "globe-corridor"];
const history = [{ treatmentId: mapSeries[0], sectionName: "hook", timelineStartSec: 0, timelineEndSec: 10 }];
for (const treatmentId of mapSeries.slice(1)) {
  const beat = { id: `beat-${treatmentId}`, sectionName: "hook", timelineStartSec: 20, timelineEndSec: 30, intent: "route global spread regional comparison geography", mediaType: "image", coordinates: [[1, 2], [3, 4]], geodataBinding: { bundleFile: "fixture.pmtiles", sha256: "a".repeat(64) }, evidenceRows: [{ label: "region", value: 2 }] };
  const findings = auditTreatmentCandidate({ treatmentId, beat, history, adaptiveContract: fixtures.senior, durationSec: 120 });
  assert.ok(findings.some(row => ["ADAPTIVE_FAMILY_CONSECUTIVE_CAP", "ADAPTIVE_FAMILY_MIN_SPACING"].includes(row.code)), `${treatmentId} shares the map family budget`);
  const plan = planTreatment(beat, { registry: JSON.parse(fs.readFileSync(path.join(root, "build/config/treatment_registry.json"), "utf8")), strategy: { id: "fixture", treatments: { enabledTreatments: mapSeries, preference: mapSeries } }, adaptiveContract: fixtures.senior, history, durationSec: 120 });
  assert.ok(plan.findings.some(row => ["ADAPTIVE_FAMILY_CONSECUTIVE_CAP", "ADAPTIVE_FAMILY_MIN_SPACING"].includes(row.code)));
  assert.notEqual(plan.treatmentId, treatmentId);
  history.push({ treatmentId, sectionName: "hook", timelineStartSec: 20, timelineEndSec: 30 });
}

const pacingContract = structuredClone(fixtures.crime);
for (const section of Object.values(pacingContract.values.sections)) for (const budget of Object.values(section.variety.families)) { budget.maxConsecutive = 100; budget.minSpacingSec = 0; budget.maxPerSection = 100; budget.maxEpisodeShare = 0.98; }
const seniorForLock = structuredClone(fixtures.senior);
for (const section of Object.values(seniorForLock.values.sections)) for (const budget of Object.values(section.variety.families)) { budget.maxConsecutive = 100; budget.minSpacingSec = 0; budget.maxPerSection = 100; budget.maxEpisodeShare = 0.98; }
const fastHook = Array.from({ length: 12 }, (_, index) => ({ id: `fast-${index}`, sectionName: "hook", timelineStartSec: index * 2, timelineEndSec: (index + 1) * 2, media: { treatmentId: "video", sourceClass: "stock", timelineStartSec: index * 2, timelineEndSec: (index + 1) * 2 } }));
const hookBoundaries = buildSectionBoundaries({ durationSec: 60, overrides: { coldOpen: { startSec: 0, endSec: 0 }, hook: { startSec: 0, endSec: 24 } } });
const seniorLockFindings = auditAdaptiveStoryboard({ beats: fastHook, durationSec: 60, adaptiveContract: seniorForLock, boundaries: hookBoundaries });
const crimeLockFindings = auditAdaptiveStoryboard({ beats: fastHook, durationSec: 60, adaptiveContract: pacingContract, boundaries: hookBoundaries });
assert.ok(seniorLockFindings.some(row => row.code === "ADAPTIVE_SECTION_CUT_RATE" && row.details.section === "hook"));
assert.ok(!crimeLockFindings.some(row => row.code === "ADAPTIVE_SECTION_CUT_RATE" && row.details.section === "hook"));
assert.ok(crimeLockFindings.some(row => row.code === "ADAPTIVE_SECTION_SOURCE_MIX" && row.details.sourceClass === "stock"));
assert.ok(crimeLockFindings.some(row => row.code === "ADAPTIVE_EPISODE_SOURCE_MIX" && row.details.sourceClass === "stock"));
const contextualFinding = auditAdaptiveStoryboard({ beats: [{ id: "fact", sectionName: "body", timelineStartSec: 0, timelineEndSec: 10, evidence: [{ id: "source" }], media: { treatmentId: "stock-video", sourceClass: "stock", relevanceType: "contextual", timelineStartSec: 0, timelineEndSec: 10 } }], durationSec: 60, adaptiveContract: fixtures.senior });
assert.ok(contextualFinding.some(row => row.code === "ADAPTIVE_FACTUAL_LITERALNESS"));
assert.deepEqual(scorecardFloorsForBeat({ id: "contextual-video", contractRequirements: { actionRequired: false } }, true).floors.map(row => row[0]), ["semantic", "editability", "quality"]);
assert.deepEqual(scorecardFloorsForBeat({ id: "action-video", contractRequirements: { actionRequired: true, actionScoreFloor: 6 } }, true).floors, [["semantic", 8], ["editability", 7], ["quality", 7], ["action", 6]]);
assert.equal(scorecardFloorsForBeat({ id: "still" }, false).actionRequired, false);
const generatedVerifier = fs.readFileSync(path.join(root, "build", "tools", "verify_generated_media.mjs"), "utf8");
assert.doesNotMatch(generatedVerifier, /DEFAULT_GENERATED_FLOORS\s*=\s*\{[^}]*audienceFit/, "audienceFit is not a universal generated-asset floor");
assert.match(generatedVerifier, /item\.contractRequirements\?\.scorecardFloors/, "any generated-asset expectation must be attached to its item contract");
const advisor = fs.readFileSync(path.join(root, "build", "tools", "storyboard_advisor.mjs"), "utf8");
assert.match(advisor, /spokenDurationSeconds\(adaptiveContract, section/);
assert.doesNotMatch(advisor, /sections\.body\.text\.readingSpeedWpm|\?\.text\.readingSpeedWpm/, "spoken timing advice shares S06's voice-rate source");
const storyboardPolicy = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "storyboard_intelligence.json"), "utf8"));
for (const legacyTransitionKey of ["shotRangesSec", "transitionContract", "densityAdjustment", "hardCutShareMin"]) {
  assert.equal(storyboardPolicy[legacyTransitionKey], undefined, `storyboard_intelligence must not duplicate adaptive transition/shot limits (${legacyTransitionKey})`);
}
assert.match(fixtures.senior.policyHashes["build/config/transition_policy.json"], /^[a-f0-9]{64}$/, "the adaptive contract is hash-bound to transition_policy.json");

assert.throws(() => validateAudioMetrics({ integratedLufs: -14, truePeakDbtp: -1, windows: [{ sectionName: "hook", ambienceLevelDb: -30 }] }, { adaptiveContract: fixtures.senior }), error => error instanceof AudioQaError && error.code === "audio-qa-ambience-level");
assert.throws(() => validateAudioMetrics({ integratedLufs: -14, truePeakDbtp: -1, windows: [{ sectionName: "hook", sfxPerMinute: 1 }] }, { adaptiveContract: fixtures.senior }), error => error instanceof AudioQaError && error.code === "audio-qa-sfx-density");
const sfxBeats = [0, 40, 80, 120].map((startSec, index) => ({ id: `cue-${index}`, sectionName: "hook", startSec, durationSec: 10, cues: [{ kind: "hit", atSec: 5, intensity: .45 }] }));
const sfxPlan = autoPlaceSfx({ episode: FIXTURE_EPISODE, beats: sfxBeats, durationSec: 140, adaptiveContract: fixtures.senior, transcript: { words: [] }, library: { cues: [], review: { reviewedCueNames: [] } }, allowProviderCandidates: false, sectionSoundPolicy: { roleProfiles: {} }, audioEventPolicy: { ceilings: { totalEventsPerMinuteDefault: 8, totalEventsPerMinuteHighEnergyMax: 8, sameCueMinimumSeparationSec: 1, eventsPerBeatMax: 2, impactsPerMinuteMax: 8 }, ducking: { underNarrationGainDbDefault: -10 } } });
assert.ok(sfxPlan.cues.length <= 2, `senior SFX cap/spacing constrains four candidate hits to ${sfxPlan.cues.length}`);
assert.equal(sfxPlan.policy.adaptiveContractSha256, fixtures.senior.contractSha256);
const ambiencePlan = planAmbienceBeds([{ id: "a", sectionName: "hook", startSec: 0, durationSec: 8 }, { id: "b", sectionName: "hook", startSec: 20, durationSec: 8 }, { id: "c", sectionName: "hook", startSec: 120, durationSec: 8 }], { root, adaptiveContract: fixtures.senior });
assert.equal(ambiencePlan.beds.length, 1, "sparse senior ambience obeys the section density contract");
assert.ok(ambiencePlan.beds[0].levelDb <= fixtures.senior.values.sections.hook.audio.ambienceLevelDb);
const sleepMusic = authorMusicPlan({ episode: FIXTURE_EPISODE, sections: [{ id: "coldOpen", sectionName: "coldOpen", startSec: 0, endSec: 10, narration: "A quiet opening introduces the ancient night sky." }], adaptiveContract: fixtures.sleep, root });
assert.equal(sleepMusic.cues[0].mode, "silence", "sleep cold open omits score under its contract");
assert.equal(sleepMusic.cues[0].status, "intentional-silence");
const tooSmallText = auditAdaptiveStoryboard({ beats: [{ id: "text", sectionName: "hook", timelineStartSec: 0, timelineEndSec: 5, textElements: [{ text: "Important text", holdSec: 2, fontPxAt1080: 24, box: { x: 4, y: 4, width: 1800, height: 100 } }] }], durationSec: 60, adaptiveContract: seniorForLock, boundaries: hookBoundaries });
assert.ok(tooSmallText.some(row => row.code === "ADAPTIVE_MOBILE_TEXT_SIZE"));
assert.ok(tooSmallText.some(row => row.code === "ADAPTIVE_MOBILE_SAFE_MARGIN"));
const retention = checkRetention({ text: "Why does this result matter? We will test three examples and show the answer. The number reveals a clear result.", adaptiveContract: fixtures.senior });
const seniorBodyVoiceRate = fixtures.senior.values.sections.body.voice.wordsPerMinute;
assert.equal(retention.readingSpeed.wordsPerMinute, (seniorBodyVoiceRate[0] + seniorBodyVoiceRate[1]) / 2, "S06 retention timing uses the channel contract's spoken WPM range");
assert.equal(retention.readingSpeed.source, "adaptive-contract.values.sections.body.voice.wordsPerMinute");

const neutral = resolveAdaptiveContract({ root, channelProfile: channel("neutral-contract-fixture", "generic", {}), profileEntries: [] });
assert.equal(neutral.channel.nicheId, "generic");
assert.ok(neutral.values.sections.body.visual.maxShotSec > 0, "an empty channel profile resolves the generic adaptive defaults");

console.log("test_adaptive_contract: PASS (channel fixtures, neutral defaults, provenance, audience bounds, EDIT_DNA, family and storyboard locks, audio QA)");
