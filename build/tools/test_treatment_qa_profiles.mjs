#!/usr/bin/env node
import { HYPERFRAMES_VERSION } from "./lib/hyperframes_version.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {buildTreatmentQaReviewPrompt, buildTreatmentReviewIdentity} from "./lib/treatment_qa_review.mjs";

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
  if (profile.legibilityFrames !== undefined) {
    assert.ok(Array.isArray(profile.legibilityFrames) && profile.legibilityFrames.length, `${profileId} legibilityFrames must be a non-empty list`);
    assert.ok(profile.legibilityFrames.every(frame => ["final", "10%", "50%", "90%"].includes(frame)), `${profileId} has an unsupported legibility sample`);
  }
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
const revealProfile = qa.profiles["catalog-data-viz-reveal-v1"];
assert.deepEqual(revealProfile.legibilityFrames, ["final"], "catalog data-viz reveals check legibility in the final-state column by default");
assert.match(revealProfile.checks.join(" "), /settled row text exactly matches each parameter-bound value/i,
  "split-flap-board keeps an exact-spelling check for settled text");
const archivalProfile = qa.profiles["catalog-archival-texture-v1"];
const contrastPrompt = buildTreatmentQaReviewPrompt({treatmentId: "grain-overlay", qaProfile: "catalog-archival-texture-v1", profile: archivalProfile});
assert.match(archivalProfile.checks.join(" "), /readable contrast/i, "archival texture profile retains its contrast requirement");
assert.match(contrastPrompt, /Judge text legibility and contrast only in these frames: 90% \(final-state\)/,
  "low contrast at the 10% entrance is excluded from legibility failure while 90% remains checked");
const explicitSamplesPrompt = buildTreatmentQaReviewPrompt({treatmentId: "grain-overlay", qaProfile: "custom", profile: {...archivalProfile, legibilityFrames: ["10%"]}});
assert.match(explicitSamplesPrompt, /only in these frames: 10%, 90% \(final-state\)/,
  "explicit sample labels are supported while final-state legibility stays mandatory");
const revealPrompt = buildTreatmentQaReviewPrompt({treatmentId: "split-flap-board", qaProfile: "catalog-data-viz-reveal-v1", profile: revealProfile});
assert.match(revealPrompt, /broken, garbled, or malformed glyphs/i,
  "entrance samples still fail for broken or garbled glyphs");
assert.match(revealPrompt, /any settled characters must match their parameter-bound target/i,
  "settled flap glyphs remain spelling-checked throughout the entrance");
assert.throws(() => buildTreatmentQaReviewPrompt({treatmentId: "bad", qaProfile: "bad", profile: {checks: ["text"], legibilityFrames: ["70%"]}}), /legibilityFrames/,
  "invalid legibility sample labels fail closed");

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
assert.match(mapChecks, /normal to the local route segment/);
assert.match(qa.profiles["object-3d-v1"].checks.join(" ").toLowerCase(), /at least 5 percent inside every edge/);
assert.match(qa.profiles["tracked-annotation-v1"].checks.join(" ").toLowerCase(), /at or below 45 percent/);
assert.match(qa.profiles["annotation-v1"].checks.join(" ").toLowerCase(), /no more than 24 pixels of gap/);

// W629: the S27 cache identity is the render input identity (never contact-sheet bytes); each input below must invalidate it.
const fingerprint = {model: "gemini-fixture", tiebreakModel: "gemini-tiebreak", promptTemplateSha256: "1".repeat(64), requestFormatVersion: "fixture-v1", routeSha256: "2".repeat(64)};
const identityBase = {
  renderIdentity: {rendererSourceSha256: "a".repeat(64), params: {label: "x"}, fixturePayload: {rows: 2}, hyperframesVersion: HYPERFRAMES_VERSION, engineTreeSha256: "b".repeat(64), sampleTimesSec: [1, 3, 5]},
  treatmentId: "fixture-treatment", qaProfile: "fixture-profile", qaProfileSha256: "c".repeat(64), systemText: "Review the final frame.", fingerprint, deterministicSummary: "PASS",
};
const reviewIdentity = buildTreatmentReviewIdentity(identityBase).sha256;
assert.equal(buildTreatmentReviewIdentity({...identityBase}).sha256, reviewIdentity, "the same render identity gives the same review identity");
for (const [name, mutate] of Object.entries({
  "QA profile": base => ({...base, qaProfile: "other-profile"}),
  "QA profile content": base => ({...base, qaProfileSha256: "d".repeat(64)}),
  "review prompt": base => ({...base, systemText: "Review every frame."}),
  "renderer source": base => ({...base, renderIdentity: {...base.renderIdentity, rendererSourceSha256: "e".repeat(64)}}),
  "treatment params": base => ({...base, renderIdentity: {...base.renderIdentity, params: {label: "y"}}}),
  "engine tree": base => ({...base, renderIdentity: {...base.renderIdentity, engineTreeSha256: "f".repeat(64)}}),
  "sample times": base => ({...base, renderIdentity: {...base.renderIdentity, sampleTimesSec: [1, 3, 6]}}),
  "HyperFrames version": base => ({...base, renderIdentity: {...base.renderIdentity, hyperframesVersion: "0.9.0"}}),
  "pinned model": base => ({...base, fingerprint: {...fingerprint, model: "gemini-other"}}),
  "deterministic findings": base => ({...base, deterministicSummary: "FAIL: x"}),
})) {
  assert.notEqual(buildTreatmentReviewIdentity(mutate(identityBase)).sha256, reviewIdentity, `${name} changes invalidate the semantic review identity`);
}

console.log(`test_treatment_qa_profiles: PASS (${registry.treatments.length} treatments resolve a profile)`);
