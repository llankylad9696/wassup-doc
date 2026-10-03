#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {buildSemanticFrameReviewCacheIdentity} from "./lib/treatment_qa_review.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1), "validate treatment QA profile coverage");

const registry = JSON.parse(fs.readFileSync(path.join(root, "build/config/treatment_registry.json"), "utf8"));
const qa = JSON.parse(fs.readFileSync(path.join(root, "build/config/treatment_qa_profiles.json"), "utf8"));
assert.equal(qa.schemaVersion, 1);
assert.equal(registry.treatments.length, 62, "the current registry has sixty-two treatments");
assert.ok(qa.profiles && typeof qa.profiles === "object" && !Array.isArray(qa.profiles));

for (const treatment of registry.treatments) {
  const profile = qa.profiles[treatment.qaProfile];
  assert.ok(profile, `${treatment.id} references missing QA profile ${treatment.qaProfile}`);
  assert.ok(Array.isArray(profile.checks) && profile.checks.length > 0, `${treatment.qaProfile} needs QA checks`);
  assert.ok(profile.checks.every(check => typeof check === "string" && check.trim()), `${treatment.qaProfile} checks must be non-empty strings`);
}

for (const [profileId, profile] of Object.entries(qa.profiles)) {
  if (profile.completenessFrame !== undefined) assert.equal(profile.completenessFrame, "final", `${profileId} completenessFrame must be final when set`);
  assert.equal(profile.completenessFrame || "final", "final", `${profileId} defaults to final-frame completeness`);
}
const revealTreatmentIds = ["diagram", "stat-callout", "count-up", "number-wheel", "split-flap-board", "animated-bar-chart", "bar-chart-race"];
for (const treatmentId of revealTreatmentIds) {
  const treatment = registry.treatments.find(row => row.id === treatmentId);
  assert.ok(treatment, `missing reveal treatment ${treatmentId}`);
  assert.equal(qa.profiles[treatment.qaProfile]?.completenessFrame, "final", `${treatmentId} completeness is checked at the final-state frame`);
}
for (const profileId of ["diagram-v1", "stat-callout-v1", "catalog-data-viz-reveal-v1"]) {
  assert.equal(qa.profiles[profileId]?.completenessFrame, "final", `${profileId} is a reveal profile and must check completeness at the final-state frame`);
}

const cameraProfile = qa.profiles["catalog-still-camera-v1"];
const cameraChecks = cameraProfile.checks.join(" ").toLowerCase();
for (const phrase of ["subject stays in frame", "margin", "black border", "smooth and monotonic", "disclosure label"]) {
  assert.ok(cameraChecks.includes(phrase), `catalog-still-camera-v1 must check ${phrase}`);
}
const cameraTreatmentIds = ["camera-rig-depth-stack", "parallax-zoom", "parallax-unzoom", "push-in", "pull-back-reveal", "rack-focus", "camera-dolly-zoom"];
for (const treatmentId of cameraTreatmentIds) {
  const treatment = registry.treatments.find(row => row.id === treatmentId);
  assert.ok(treatment, `missing camera treatment ${treatmentId}`);
  assert.equal(treatment.qaProfile, "catalog-still-camera-v1", `${treatmentId} must use the camera QA profile`);
}
const mapChecks = qa.profiles["map-v1"].checks.join(" ").toLowerCase();
assert.match(mapChecks, /at least 16 pixels/);
assert.match(mapChecks, /whole animation/);

const reviewIdentityBase = {
  contactSheetSha256: "a".repeat(64), qaProfile: "fixture-profile", qaProfileSha256: "b".repeat(64),
  profile: {checks: ["Visible labels are legible."], completenessFrame: "final"},
  routingSha256: "c".repeat(64), modelIds: ["gemini-fixture"], prompt: "Review the final frame.",
};
const reviewIdentity = buildSemanticFrameReviewCacheIdentity(reviewIdentityBase).sha256;
assert.notEqual(buildSemanticFrameReviewCacheIdentity({...reviewIdentityBase, qaProfile: "other-profile"}).sha256, reviewIdentity,
  "QA profile changes invalidate semantic-frame review cache entries");
assert.notEqual(buildSemanticFrameReviewCacheIdentity({...reviewIdentityBase, qaProfileSha256: "d".repeat(64)}).sha256, reviewIdentity,
  "QA profile content changes invalidate semantic-frame review cache entries");
assert.notEqual(buildSemanticFrameReviewCacheIdentity({...reviewIdentityBase, prompt: "Review every frame."}).sha256, reviewIdentity,
  "review prompt changes invalidate semantic-frame review cache entries");
assert.notEqual(buildSemanticFrameReviewCacheIdentity({...reviewIdentityBase, contactSheetSha256: "e".repeat(64)}).sha256, reviewIdentity,
  "contact-sheet render changes invalidate semantic-frame review cache entries");
assert.notEqual(buildSemanticFrameReviewCacheIdentity({...reviewIdentityBase, profile: {...reviewIdentityBase.profile, completenessFrame: "all"}}).sha256, reviewIdentity,
  "completeness policy changes invalidate semantic-frame review cache entries");
assert.notEqual(buildSemanticFrameReviewCacheIdentity({...reviewIdentityBase, modelIds: ["gemini-other"]}).sha256, reviewIdentity,
  "review model changes invalidate semantic-frame review cache entries");
assert.notEqual(buildSemanticFrameReviewCacheIdentity({...reviewIdentityBase, routingSha256: "f".repeat(64)}).sha256, reviewIdentity,
  "routing config changes invalidate semantic-frame review cache entries");

console.log(`test_treatment_qa_profiles: PASS (${registry.treatments.length} treatments resolve a profile)`);
