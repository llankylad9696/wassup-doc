#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {produceP00} from "./p00_bind_qualify.mjs";
import {resolveApprovedProfile} from "./lib/p00_context.mjs";
import {buildCapabilitySnapshot} from "./lib/capability_registry.mjs";
import {loadTreatmentRegistry} from "./lib/treatment_registry.mjs";
import {loadTreatmentQualifications, qualificationInputsHash} from "./lib/qualification_identity.mjs";
import {hashTreatmentRegistrySnapshot} from "./lib/channel_profile_builder.mjs";
import {profileHash} from "./lib/channel_profile_validator.mjs";
import {migrateChannelProfileInChannel, runChannelProfileCommand} from "./channel_profile.mjs";
import {convertRetainedScript} from "./lib/script_package.mjs";
import {NARRATION_ALIGNMENT_ARTIFACT_TYPE, NARRATION_ALIGNMENT_SCHEMA_VERSION, NARRATION_ALIGNMENT_VALIDATOR_ID} from "./lib/narration_alignment.mjs";
import {deriveVisualRequirementSet} from "./p03_requirements.mjs";
import {buildShotPacing} from "./lib/shot_pacing.mjs";
import {buildTreatmentFitCatalog, fitTreatment, loadTreatmentFitPolicy, rankEpisodeTreatments} from "./lib/treatment_ranking.mjs";
import {canonicalizeForHash, sha256Hex} from "./lib/stage_input_fingerprint.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixtureRoot = path.join(ROOT, "build/tools/fixtures/w358_real");
const temp = makeTestTempDir("w767b-v3-lifecycle-");
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const read = (root, relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const copy = (root, relative, destination = temp) => {
  const source = path.join(root, relative), target = path.join(destination, relative);
  assert.ok(fs.existsSync(source), `fixture input exists: ${relative}`);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.copyFileSync(source, target);
};
const copyAs = (root, sourceRelative, targetRelative, destination = temp) => {
  const source = path.join(root, sourceRelative), target = path.join(destination, targetRelative);
  assert.ok(fs.existsSync(source), `fixture input exists: ${sourceRelative}`);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.copyFileSync(source, target);
};

try {
  const binding = read(fixtureRoot, "build/intake/current_input_binding.json");
  const sourceEpisode = binding.episode;
  const episode = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1));
  const jobEntries = fs.readdirSync(path.join(fixtureRoot, "production/jobs"), {withFileTypes: true}).filter(row => row.isDirectory());
  const sourceJobDir = jobEntries.map(row => path.join("production/jobs", row.name)).find(relative => {
    try { return read(fixtureRoot, `${relative}/job.json`).jobId === binding.jobId; } catch { return false; }
  });
  assert.ok(sourceJobDir, "fixture has the job selected by its retained input binding");

  const retained = [
    "build/intake/current_input_binding.json", "build/channel_project.json",
    "build/config/channel_profiles.json", "build/config/narration_profile.json", "build/config/titanic_works_audio_policy.json",
    "build/intelligence/channel_profile.json", "research/channels/engineering-megaprojects/channel_standards.json",
    `${sourceJobDir}/job.json`,
  ];
  for (const relative of retained) copy(fixtureRoot, relative);
  copyAs(fixtureRoot, `build/intake/${sourceEpisode}.json`, `build/intake/${episode}.json`);
  copyAs(fixtureRoot, `production/reservations/${sourceEpisode}/reservation.json`, `production/reservations/${episode}/reservation.json`);
  for (const name of ["script.md", "narration.txt", "beats.json", "sources.json", "pronunciations.json", "authoring_manifest.json", "standards_preflight.json", "structure.json"])
    copyAs(fixtureRoot, `scripts/${sourceEpisode}/${name}`, `scripts/${episode}/${name}`);
  copyAs(fixtureRoot, `videos/${sourceEpisode}/build/transcript/audio.json`, `videos/${episode}/build/transcript/audio.json`);
  const rebasedBinding = read(temp, "build/intake/current_input_binding.json");
  rebasedBinding.episode = episode;
  rebasedBinding.script.path = `scripts/${episode}/script.md`;
  rebasedBinding.reservation = `production/reservations/${episode}/reservation.json`;
  if (rebasedBinding.structure) rebasedBinding.structure.path = `scripts/${episode}/structure.json`;
  const stubAudio = Buffer.alloc(417);
  stubAudio.set([0xff, 0xfb, 0x90, 0x64]);
  const audioHash = digest(stubAudio);
  fs.mkdirSync(path.join(temp, "assets"), {recursive: true});
  fs.writeFileSync(path.join(temp, "assets/TH_Converted.mp3"), stubAudio);
  rebasedBinding.audio.sha256 = audioHash;
  rebasedBinding.audio.bytes = stubAudio.length;
  write(temp, "build/intake/current_input_binding.json", rebasedBinding);
  const rebasedIntake = read(temp, `build/intake/${episode}.json`);
  rebasedIntake.episode = episode;
  rebasedIntake.inputs.audio.sha256 = audioHash;
  rebasedIntake.inputs.audio.bytes = stubAudio.length;
  write(temp, `build/intake/${episode}.json`, rebasedIntake);
  const rebasedJob = read(temp, `${sourceJobDir}/job.json`);
  rebasedJob.episode = episode;
  write(temp, `${sourceJobDir}/job.json`, rebasedJob);
  for (const relative of [
    "build/config/treatment_registry.json", "build/config/treatment_qa_profiles.json", "build/config/media_review_policy.json", "build/config/channel_target_locks.json",
    "build/config/channel_freshness_policy.json", "build/gate_manifest.json",
    "build/tools/render_treatment_fixture.mjs", "build/tools/render_catalog_adopted_fixture.mjs", "build/tools/lib/treatment_qa_review.mjs",
    "build/tools/lib/treatment_registry.mjs", "hyperframes.lock.json", "package-lock.json",
  ]) copy(ROOT, relative);
  fs.cpSync(path.join(ROOT, "build/schemas"), path.join(temp, "build/schemas"), {recursive: true});
  fs.cpSync(path.join(ROOT, "build/qualification/treatments"), path.join(temp, "build/qualification/treatments"), {recursive: true});
  fs.cpSync(path.join(ROOT, "build/treatments"), path.join(temp, "build/treatments"), {recursive: true});

  const project = read(temp, "build/channel_project.json");
  const profileId = project.profileId || project.channelProfileId;
  const job = read(temp, `${sourceJobDir}/job.json`);
  const engineCommit = read(temp, "build/gate_manifest.json").commit;
  const registry = loadTreatmentRegistry(ROOT);
  const capabilitySnapshot = buildCapabilitySnapshot({registry, qualifications: loadTreatmentQualifications({root: ROOT, registry}),
    engineCommit, profileId, qualificationInputsHash: qualificationInputsHash(ROOT)});
  const unqualifiedCatalog = buildTreatmentFitCatalog({root: ROOT, capabilitySnapshot});
  const syntheticBaseTreatment = unqualifiedCatalog.rows.find(row => row.roles.includes("base"));
  assert.ok(syntheticBaseTreatment, "current registry exposes a base treatment for the isolated fixture");
  const syntheticCapability = capabilitySnapshot.treatments.find(row => row.id === syntheticBaseTreatment.id);
  syntheticCapability.status = "qualified";
  syntheticCapability.qualificationRefs = [digest("w767b synthetic fixture qualification")];
  syntheticCapability.requiredDataKinds = [];
  const profileConfigFile = path.join(temp, "build/config/channel_profiles.json");
  const v2Config = read(temp, "build/config/channel_profiles.json");
  const v2Profile = v2Config.profiles[profileId];
  const approval = structuredClone(v2Profile.userApproval);
  v2Profile.registrySnapshotHash = hashTreatmentRegistrySnapshot(capabilitySnapshot);
  v2Profile.profileHash = profileHash(v2Profile);
  write(temp, "build/config/channel_profiles.json", v2Config);
  assert.deepEqual(v2Profile.userApproval, approval, "the V2 fixture approval is unchanged while binding its current registry snapshot");

  const makeP00Context = profile => {
    const policy = {schemaVersion: "PipelinePolicyV1", pipelineId: "p00-p13-v1", gateMode: "enforce", reasoningEffort: "medium",
      paidApiBudgetUsd: 0, allowedDecisionModels: ["claude-opus-5-5", "gpt-6-luna"], maxStageConcurrency: 1, maxProviderConcurrency: 1,
      maxTransportAttempts: 3, maxWideningRounds: 2, maxEditorialRepairs: 2, maxRenderAttempts: 2, wordAlignmentOnly: true,
      retainFinalVideo: true, audioPolicyRef: profile.audioPolicyRef,
      audioPolicyHash: `sha256:${profile.audioPolicyRef.sha256}`};
    const runConfig = {runId: `run-v1-${digest(profile.profileHash)}`, episodeId: episode, engineCommit, inputHashes: {},
      profileHash: `sha256:${profile.profileHash}`, capabilitySnapshotHash: sha256Hex(canonicalizeForHash(capabilitySnapshot)),
      policyHash: sha256Hex(canonicalizeForHash(policy))};
    return {root: temp, episode, jobId: job.jobId, jobDir: path.join(temp, sourceJobDir), runId: runConfig.runId,
      profile, capabilitySnapshot, runConfig, policy, services: {verifyAdoptedRelease: () => true}};
  };

  const v2Resolved = resolveApprovedProfile({root: temp, profileId});
  assert.equal(v2Resolved.profile.schemaVersion, "ChannelProfileV2", "the existing V2 resolver path remains available during migration");
  const v2P00 = await produceP00(makeP00Context(v2Resolved.profile));
  assert.equal(v2P00.outputs.find(row => row.role === "readiness").payload.status, "PASS", "P00 accepts the V2 fixture unchanged");

  const beforeDryRun = fs.readFileSync(profileConfigFile);
  const dryRun = runChannelProfileCommand(["migrate", "--channel", "titanic-works", "--channel-root", temp], {root: ROOT});
  assert.equal(dryRun.applied, false, "migrate defaults to a dry run");
  assert.equal(dryRun.profile.schemaVersion, "ChannelProfileV3");
  assert.deepEqual(dryRun.profile.userApproval, approval, "migration carries the existing user statement/date/content hash verbatim");
  assert.deepEqual(fs.readFileSync(profileConfigFile), beforeDryRun, "dry run leaves channel-owned profile config bytes unchanged");
  const applied = migrateChannelProfileInChannel({root: ROOT, channel: "titanic-works", channelRoot: temp, apply: true});
  assert.equal(applied.applied, true);
  assert.deepEqual(read(temp, "build/config/channel_profiles.json").profiles[profileId], dryRun.profile, "--apply writes the exact dry-run profile through the channel tool");

  const v3Resolved = resolveApprovedProfile({root: temp, profileId});
  assert.equal(v3Resolved.profile.schemaVersion, "ChannelProfileV3");
  assert.equal(v3Resolved.profileHash, v3Resolved.profile.profileHash, "P00 resolves the V3 profile hash as its frozen identity");
  const v3P00 = await produceP00(makeP00Context(v3Resolved.profile));
  assert.equal(v3P00.outputs.find(row => row.role === "run-config").payload.profileHash, `sha256:${v3Resolved.profileHash}`);
  assert.equal(v3P00.outputs.find(row => row.role === "readiness").payload.status, "PASS", "P00 accepts the current V3 profile and freshness policy");

  const fixtureV3 = structuredClone(v3Resolved.profile);
  const fixtureBaseRow = unqualifiedCatalog.rows.find(row => row.id === syntheticBaseTreatment.id);
  const avoidIds = new Set((fixtureV3.guardrails.avoids || []).flatMap(row => row.treatmentIds || []));
  assert.equal(avoidIds.has(syntheticBaseTreatment.id), false, "fixture base treatment is not held by a channel guardrail");
  const menuEntry = fixtureV3.formatMenu.treatmentFamilies.find(row => row.id === fixtureBaseRow.family) || fixtureV3.formatMenu.treatmentFamilies[0];
  menuEntry.treatmentIds = [...new Set([...(menuEntry.treatmentIds || []), syntheticBaseTreatment.id])].sort();
  menuEntry.weight = 80;
  fixtureV3.profileHash = profileHash(fixtureV3);
  const fixtureProfile = fixtureV3;

  const scriptText = "Construction workers excavate the Hoover Dam site.";
  const scriptPackage = convertRetainedScript({scriptText, beats: {episodeId: episode, beats: [{id: "workers-beat", narration: scriptText,
    sectionStart: true, sectionTitle: "Construction", claimIds: ["claim-workers"], entityIds: ["workers"], dateIds: ["dam-era"],
    placeIds: ["dam-site"], actionIds: ["excavate"], sourceRefIds: ["source-dam"], negativeContextIds: ["avoid-wrong-workers"]}]},
    claims: [{claimId: "claim-workers", text: "Construction workers excavated the Hoover Dam site.", sourceRefIds: ["source-dam"]}],
    entities: [{entityId: "workers", name: "Construction workers", type: "group", conflictsWith: []}], aliases: [],
    dates: [{dateId: "dam-era", label: "Hoover Dam construction", startYear: 1931, endYear: 1936}],
    places: [{placeId: "dam-site", label: "Hoover Dam site"}], actions: [{actionId: "excavate", label: "Excavate"}],
    sourceRefs: [{sourceRefId: "source-dam", url: "https://example.test/dam-history", title: "Dam construction history"}],
    negativeContext: [{negativeContextId: "avoid-wrong-workers", mustAvoid: ["office workers"]}], standards: {status: "PASS"}});
  const tokens = scriptText.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu);
  const words = tokens.map((word, index) => ({wordId: `w-${String(index + 1).padStart(6, "0")}`, text: word,
    startMs: index * 100, endMs: index * 100 + 80, confidence: 0.99}));
  for (const word of words) Object.defineProperty(word, "confidenceSource", {value: "measured", enumerable: false});
  const narrationAlignment = {artifactType: NARRATION_ALIGNMENT_ARTIFACT_TYPE, schemaVersion: NARRATION_ALIGNMENT_SCHEMA_VERSION,
    audio: {sha256: "a".repeat(64), durationMs: 1400, sampleRateHz: 48000}, words,
    chapters: [{chapterId: "chapter-one", startMs: words[0].startMs, endMs: words.at(-1).endMs,
      startWordId: words[0].wordId, endWordId: words.at(-1).wordId}],
    provenance: {source: "S05", retained: true, sourceArtifactPath: `videos/${episode}/build/transcript/audio.json`,
      sourceArtifactHash: "b".repeat(64), adapter: NARRATION_ALIGNMENT_VALIDATOR_ID, adapterVersion: NARRATION_ALIGNMENT_SCHEMA_VERSION,
      engineCommit, inputFingerprint: "d".repeat(64)}};
  Object.defineProperty(narrationAlignment, "__retainedBeatWordSpans", {enumerable: false, value: new Map([["workers-beat", {
    beatId: "workers-beat", startWordId: words[0].wordId, endWordId: words.at(-1).wordId,
    startMs: words[0].startMs, endMs: words.at(-1).endMs} ]])});
  const standardsPath = "research/channels/engineering-megaprojects/channel_standards.json";
  const standards = read(ROOT, standardsPath);
  const shotPacing = buildShotPacing({standards, sourcePath: standardsPath, sourceSha256: digest(fs.readFileSync(path.join(ROOT, standardsPath)))});
  const fitCatalog = buildTreatmentFitCatalog({root: ROOT, capabilitySnapshot});
  const requirementSet = deriveVisualRequirementSet({scriptPackage, narrationAlignment, channelProfile: fixtureProfile,
    capabilitySnapshot, fitCatalog, shotPacing, root: ROOT});
  assert.equal(requirementSet.requirements.filter(row => row.kind === "base").length, 1, "P03 derives the primary beat from V3 without inventing V2 mandate rows");
  assert.equal(requirementSet.requirements.some(row => row.ruleId === "essential-cutaway"), false);

  const base = requirementSet.requirements.find(row => row.kind === "base");
  const menuCandidate = base.candidateTreatmentIds.find(id => fixtureProfile.formatMenu.treatmentFamilies.some(entry => entry.treatmentIds?.includes(id) || entry.id === fitCatalog.rows.find(item => item.id === id)?.family));
  assert.ok(menuCandidate, "P03 candidate intersects an approved V3 treatment menu entry");
  const menuRow = fitCatalog.rows.find(row => row.id === menuCandidate);
  const entry = fixtureProfile.formatMenu.treatmentFamilies.find(row => row.id === menuRow.family) || fixtureProfile.formatMenu.treatmentFamilies.find(row => row.treatmentIds?.includes(menuCandidate));
  const opportunity = {...base, candidateTreatmentIds: [menuCandidate]};
  const inventory = {candidateHash: digest("fixture-inventory"), usable: [{opportunityId: base.opportunityId, treatmentOptions: [menuCandidate]}]};
  const noveltySnapshot = {snapshotHash: digest("fixture-novelty"), records: []};
  const ranking = rankEpisodeTreatments({episodeId: episode, runId: `run-v1-${digest("v3-ranking")}`, opportunities: [opportunity], inventory,
    profile: fixtureProfile, catalog: fitCatalog, noveltySnapshot, root: temp});
  const ranked = ranking.rows[0].ranked.find(row => row.treatmentId === menuCandidate);
  assert.equal(ranked.style, (fitCatalog.policy.scoring.defaultFamilyWeight + Math.round(entry.weight / 10)), "P07 scores the V3 weighted treatment menu");

  const guarded = structuredClone(fixtureProfile);
  guarded.guardrails.avoids.push({id: "fixture-avoid", reason: "fixture guardrail", evidenceRefs: [guarded.competitorEvidenceRefs[0]], treatmentIds: [menuCandidate]});
  for (const row of guarded.formatMenu.treatmentFamilies) row.treatmentIds = (row.treatmentIds || []).filter(id => id !== menuCandidate);
  guarded.profileHash = profileHash(guarded);
  const guardedOpportunity = {...opportunity, candidateTreatmentIds: [menuCandidate]};
  assert.equal(fitTreatment({row: menuRow, opportunity: guardedOpportunity, profile: guarded, catalog: fitCatalog}).code, "BANNED", "P07 enforces V3 guardrails");

  const changed = structuredClone(v3Resolved.profile);
  changed.formatMenu.titleFormulas[0].weight = changed.formatMenu.titleFormulas[0].weight === 99 ? 98 : changed.formatMenu.titleFormulas[0].weight + 1;
  changed.profileHash = profileHash(changed);
  assert.notEqual(changed.profileHash, v3Resolved.profileHash, "a V3 menu change changes the profile identity frozen by P00");
  const changedP00 = await produceP00(makeP00Context(changed));
  assert.notEqual(changedP00.outputs.find(row => row.role === "run-config").payload.profileHash,
    v3P00.outputs.find(row => row.role === "run-config").payload.profileHash, "P00 run identity changes with the approved V3 profile hash");

  console.log("test_w767b_v3_lifecycle: PASS");
} finally {
  removeTempDirSafe(temp);
}
