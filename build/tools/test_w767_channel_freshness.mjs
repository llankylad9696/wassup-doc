import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {assessFreshnessGate, appendFreshnessLedgerRow, episodeChoicesSignature, loadFreshnessPolicy, readFreshnessLedger} from "./lib/channel_freshness.mjs";
import {deriveIdentityAnchors, migrateChannelProfileV2, validateChannelIntake, validateChannelProfile, validateChannelProfilesAtSync} from "./lib/channel_profile_validator.mjs";
import {validateOriginalAngle} from "./author_script.mjs";
import {buildMonetizationReadinessReport, episodeSignature} from "./lib/platform_compliance.mjs";
import {FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {normalizePolicyPage, runYoutubePolicyWatch} from "./youtube_policy_watch.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const writeJson = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const fixtureNumber = Number(FIXTURE_RANGE_LABEL.split("-")[0].slice(2));
const episode = value => `EP${String(value).padStart(3, "0")}`;
const firstEpisode = episode(fixtureNumber), secondEpisode = episode(fixtureNumber + 1);
const policy = loadFreshnessPolicy({root: ROOT});

const sourceConfig = JSON.parse(fs.readFileSync(path.join(ROOT, "build/tools/fixtures/w358_real/build/config/channel_profiles.json"), "utf8"));
const v2 = sourceConfig.profiles["titanic-works"];
const identity = JSON.parse(fs.readFileSync(path.join(ROOT, "build/tools/fixtures/w358_real/build/intelligence/channel_profile.json"), "utf8"));
const narration = {voiceId: "fixture-user-selected-voice", selectedBy: "user", language: "en-GB"};
const anchors = deriveIdentityAnchors(identity, {narrationProfile: narration, audioPolicyRef: v2.audioPolicyRef});
const migrated = migrateChannelProfileV2(v2, {identityAnchors: anchors, freshnessPolicy: policy, root: ROOT});
assert.equal(migrated.schemaVersion, "ChannelProfileV3");
assert.deepEqual(migrated.identityAnchors, anchors, "migration preserves the already selected identity anchors exactly");
assert.equal(Object.hasOwn(migrated, "essentialRules"), false, "per-trigger and per-chapter mandates are removed from V3");
assert.ok(migrated.formatMenu.treatmentFamilies.some(row => row.id === "3d-cutaway"), "observed cutaways become a menu option");
assert.ok(migrated.formatMenu.treatmentFamilies.every(row => !Object.hasOwn(row, "minCount") && !Object.hasOwn(row, "preferredTreatmentIds")));
assert.equal(validateChannelProfile(migrated, {freshnessPolicy: policy}).ok, true);
const invalidV3 = structuredClone(migrated);
invalidV3.formatMenu.hookTypes[0].minCount = 1;
invalidV3.profileHash = hash(JSON.stringify(invalidV3));
assert.equal(validateChannelProfile(invalidV3, {freshnessPolicy: policy}).ok, false, "V3 refuses per-trigger minCount mandates and static preferences");

const baseChoices = overrides => ({schemaVersion: "EpisodeChoicesV1", structureArchetype: "investigation", hookType: "mystery-question",
  chapterOpenerFamilies: ["question", "artifact-reveal", "question", "artifact-reveal"], treatmentFamilies: ["map", "data-viz"],
  musicCueFamilies: ["discovery"], thumbnailCompositionClasses: ["object-hero", "scale-in-context", "source-document"],
  titleFormula: "hidden-system", angleStatement: "This episode traces how buried water pressure reshapes the eastern spillway and changes the river's risk.",
  differentiationNote: "The measured competitor set covers construction milestones; this episode follows pressure transfer through an overlooked spillway channel.", ...overrides});
const same = baseChoices({});
const changedSignature = structuredClone(same);
changedSignature.angleStatement = "A different explanatory sentence that does not change a selected production dimension.";
assert.equal(episodeChoicesSignature(same), episodeChoicesSignature(changedSignature), "the signature covers format dimensions, not mutable prose");
for (const dimension of ["structureArchetype", "hookType", "chapterOpenerFamilies", "treatmentFamilies", "musicCueFamilies", "thumbnailCompositionClasses", "titleFormula"]) {
  const changed = structuredClone(same);
  if (Array.isArray(changed[dimension])) changed[dimension][0] = `changed-${dimension}`;
  else changed[dimension] = `changed-${dimension}`;
  assert.notEqual(episodeChoicesSignature(same), episodeChoicesSignature(changed), `${dimension} participates in the episode-choice signature`);
}

const testRoot = makeTestTempDir("w767-freshness-");
try {
  const firstGate = assessFreshnessGate({episodeChoices: same, ledgerRows: [], policy, episodeId: firstEpisode});
  assert.equal(firstGate.ok, true, "a varied first episode passes its freshness gate");
  const appended = appendFreshnessLedgerRow({root: testRoot, channelSlug: "fixture-channel", channelId: "fixture-channel", episodeId: firstEpisode,
    deliveredAt: "2026-10-26T10:00:00.000Z", finalSha256: "a".repeat(64), episodeChoices: same, policy});
  assert.equal(appended.appended, true);
  const repeatedGate = assessFreshnessGate({episodeChoices: same, ledgerRows: readFreshnessLedger({root: testRoot, channelSlug: "fixture-channel"}), policy, episodeId: secondEpisode});
  assert.equal(repeatedGate.ok, false, "the same archetype, hook, and opener mix fails across consecutive deliveries");
  const varied = baseChoices({structureArchetype: "failure-autopsy", hookType: "reversal", chapterOpenerFamilies: ["consequence", "visual-scale", "source-context", "contradiction"],
    treatmentFamilies: ["diagram", "before-after"], musicCueFamilies: ["reflection"], thumbnailCompositionClasses: ["contrast-versus", "mechanism-cutaway", "human-scale"], titleFormula: "failure-mechanism"});
  const variedGate = assessFreshnessGate({episodeChoices: varied, ledgerRows: readFreshnessLedger({root: testRoot, channelSlug: "fixture-channel"}), policy, episodeId: secondEpisode});
  assert.equal(variedGate.ok, true, "a structurally varied pair passes the freshness gate");
  fs.mkdirSync(path.join(testRoot, "build/runtime/pipeline", firstEpisode), {recursive: true});
  writeJson(testRoot, `build/runtime/pipeline/${firstEpisode}/close-marker.json`, {closed: true});
  assert.equal(readFreshnessLedger({root: testRoot, channelSlug: "fixture-channel"}).length, 1, "episode close leaves the channel ledger intact");

  const syncRoot = path.join(testRoot, "sync-channel");
  writeJson(syncRoot, "build/config/channel_profiles.json", {schemaVersion: 1, profiles: {"titanic-works": migrated}});
  assert.equal(validateChannelProfilesAtSync({root: syncRoot, freshnessPolicy: policy}).ok, true, "sync validation uses the supplied current freshness policy");
  writeJson(syncRoot, "build/config/channel_profiles.json", {schemaVersion: 1, profiles: {"titanic-works": v2}});
  const legacySync = validateChannelProfilesAtSync({root: syncRoot, freshnessPolicy: policy});
  assert.equal(legacySync.ok, false);
  assert.equal(legacySync.errors[0].code, "PROFILE_MIGRATION_REQUIRED");
} finally { removeTempDirSafe(testRoot); }

const intake = validateChannelIntake({niche: "health education", presenter: {mode: "ai"}, presentsAsExpert: true});
assert.equal(intake.ok, false);
assert.equal(intake.code, "SENSITIVE_NICHE_AI_EXPERT_REFUSED");
assert.throws(() => validateOriginalAngle({angle: "", competitors: [], priorEpisodes: []}), error => error.code === "ORIGINAL_ANGLE_MISSING");
assert.throws(() => validateOriginalAngle({angle: "The history of Hoover Dam and its construction", topicTitle: "Hoover Dam", competitors: [], priorEpisodes: []}), error => error.code === "ORIGINAL_ANGLE_GENERIC");
assert.throws(() => validateOriginalAngle({angle: "This episode explains how Hoover Dam changed water control", topicTitle: "Hoover Dam", competitors: [{id: "one", transcript: "This episode explains how Hoover Dam changed water control"}], priorEpisodes: []}), error => error.code === "ORIGINAL_ANGLE_GENERIC");

const report = buildMonetizationReadinessReport({policy: {}, advertiserFriendlyReview: null});
const advertiser = report.sections.find(row => row.id === "advertiser-friendly");
assert.equal(advertiser.evidence.studioSelfCertificationPrefill.categories.graphicImagery.suggestedAnswer, "Human review required");
assert.equal(advertiser.evidence.studioSelfCertificationPrefill.categories.profanity.requiresHumanConfirmation, true);
const signed = episodeSignature({episodeChoices: same});
assert.equal(signed.freshnessDimensions.titleFormula, same.titleFormula);

const watchRoot = makeTestTempDir("w767-policy-watch-");
try {
  const url = "https://support.google.com/youtube/answer/1311392";
  const previous = normalizePolicyPage("<main><p>Videos should be original and varied.</p></main>");
  writeJson(watchRoot, "build/config/platform_compliance_policy.json", {schemaVersion: "PlatformCompliancePolicyV1", sources: [{url}]});
  writeJson(watchRoot, "build/config/youtube_policy_snapshots.json", {schemaVersion: 1, sources: [{url, snapshotDate: "2026-10-19", sha256: `sha256:${hash(previous)}`, normalizedText: previous}]});
  const watch = await runYoutubePolicyWatch({root: watchRoot, now: new Date("2026-10-26T12:00:00.000Z"), fixturePages: {[url]: "<main><p>Videos should be original, varied, and meaningful.</p></main>"}});
  assert.equal(watch.status, "CHANGE_DETECTED");
  const orders = JSON.parse(fs.readFileSync(path.join(watchRoot, "build/runtime/maintenance/youtube_policy_orders.json"), "utf8"));
  assert.equal(orders.orders.length, 1, "one policy change opens one maintenance order");
  assert.ok(orders.orders[0].affectedPolicyRows.some(row => row.rows.includes("build/config/channel_freshness_policy.json:dimensions")), "maintenance order names freshness rows affected by monetization policy changes");
} finally { removeTempDirSafe(watchRoot); }

for (const file of ["build/config/platform_compliance_policy.json", "build/config/platform_compliance_locks.json"]) {
  const committed = execFileSync("git", ["show", `HEAD:${file}`], {cwd: ROOT, encoding: "utf8"});
  assert.equal(fs.readFileSync(path.join(ROOT, file), "utf8"), committed, `${file} remains byte-identical to HEAD`);
}

console.log("test_w767_channel_freshness: PASS");
