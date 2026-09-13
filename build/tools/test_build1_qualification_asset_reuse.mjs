#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {
  loadBuild1QualificationFixtureReviewAssetEvidence,
  qualificationFixtureReviewContractSha256,
} from "./lib/build1_qualification_fixture_media_review.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "build1-qualification-asset-reuse-"));
const write = (relative, value) => {
  const file = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, Buffer.isBuffer(value) ? value : typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const run = args => {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return String(result.stdout || "").trim();
};
const contractFiles = [
  "build/tools/llm_review_media.mjs",
  "build/tools/lib/review.mjs",
  "build/tools/lib/review_contract_identity.mjs",
  "build/tools/lib/action_intent.mjs",
  "build/tools/lib/build1_qualification_fixture_media_review.mjs",
];
const scenario = "build/fixtures/build1_qualification/asset-reuse.scenario.json";
const evidencePack = scenario.replace(/\.scenario\.json$/i, ".semantic_reviews.json");
const context = {
  campaignId: "build1-multi-context-s0-s30-v1",
  episodeId: "B1Q-ASSET-REUSE-001",
  context: "build1-documentary-test",
  profile: "source-heavy-test",
  scenario,
  scenarioSha256: hash("asset-reuse-scenario\n"),
  channelIntelligenceSha256: hash("asset-reuse-profile\n"),
};
const source = write("fixture-source.jpg", "exact source bytes\n");
const artifact = write("fixture-review.jpg", "exact review bytes\n");
write(scenario, "asset-reuse-scenario\n");
write("build/fixtures/build1_qualification/asset-reuse.channel_profile.json", "asset-reuse-profile\n");
for (const relative of contractFiles) {
  const sourceFile = path.join(process.cwd(), relative);
  write(relative, fs.readFileSync(sourceFile));
}
run(["init"]);
run(["config", "user.email", "fixture@example.invalid"]);
run(["config", "user.name", "fixture"]);
run(["add", "."]);
run(["commit", "-m", "asset reuse contract"]);

const contract = qualificationFixtureReviewContractSha256(root);
assert.match(contract, /^[a-f0-9]{64}$/);
const sourceSha256 = hash(fs.readFileSync(source));
const reviewArtifactSha256 = hash(fs.readFileSync(artifact));
const candidate = {
  id: "fixture-local:asset-one",
  providerId: "asset-one",
  mediaType: "image",
  width: 1600,
  height: 900,
};
const record = {
  mustShow: ["a red item"],
  mustAvoid: ["a competing visual"],
  actionRequirement: {mode: "none", ownerLayer: "beat", reason: "image has no temporal action"},
};
const selection = {
  verifiedContent: "Direct inspection shows a red item centered in the exact review artifact.",
  reason: "An independent reviewer inspected the exact source and review-artifact bytes.",
  scorecard: {semantic: 9.2, tone: 8.6, audienceFit: 8.4, editability: 8.5, quality: 8.4},
  mustAvoidEvidence: [{exclusion: "a competing visual", verifiedAbsent: true, evidence: "The competing visual is not visible in the exact reviewed bytes."}],
};
const entry = {
  allocationId: "old-allocation",
  assetId: candidate.providerId,
  candidateId: candidate.id,
  mediaType: candidate.mediaType,
  sourceSha256,
  reviewArtifactSha256,
  attestedSourceSha256: sourceSha256,
  attestedReviewArtifactSha256: reviewArtifactSha256,
  authoredBy: {provider: "cc", model: "claude-sonnet-5", promptSha256: hash("review prompt")},
  candidateProducerRunId: "producer-run",
  reviewerRunId: "reviewer-run",
  selection,
};
const pack = {
  schemaVersion: 1,
  kind: "build1-qualification-semantic-review-evidence-v1",
  campaignId: context.campaignId,
  campaignEpisodeId: context.episodeId,
  context: context.context,
  profile: context.profile,
  scenario,
  scenarioSha256: context.scenarioSha256,
  channelIntelligenceSha256: context.channelIntelligenceSha256,
  reviewContractSha256: contract,
  entries: [entry],
};
write(evidencePack, pack);
run(["add", evidencePack]);
run(["commit", "-m", "independent asset reuse evidence"]);

const reused = loadBuild1QualificationFixtureReviewAssetEvidence({root, context, record, candidate, sourceSha256, reviewArtifactSha256});
assert(reused, "a unique strict-floor exact asset/source/artifact row should be reusable across allocations");
assert.equal(reused.sourceAllocationId, "old-allocation");
assert.equal(reused.semantic.observed, selection.verifiedContent);
assert.deepEqual(reused.semantic.mustAvoidEvidence, selection.mustAvoidEvidence);

const missingNegative = loadBuild1QualificationFixtureReviewAssetEvidence({
  root, context, record: {...record, mustAvoid: ["missing exclusion"]}, candidate, sourceSha256, reviewArtifactSha256,
});
assert.equal(missingNegative, null, "missing current negative evidence must fail closed");

const lowFloor = {...entry, allocationId: "low-floor", selection: {...selection, scorecard: {...selection.scorecard, semantic: 6.2}}};
write(evidencePack, {...pack, entries: [lowFloor]});
run(["add", evidencePack]);
run(["commit", "-m", "low floor evidence"]);
assert.equal(loadBuild1QualificationFixtureReviewAssetEvidence({root, context, record, candidate, sourceSha256, reviewArtifactSha256}), null,
  "tolerant allocation-specific evidence must not be reused as strict qualification evidence");

const conflict = {...entry, allocationId: "conflict", selection: {...selection, scorecard: {...selection.scorecard, tone: 7.1}}};
write(evidencePack, {...pack, entries: [entry, conflict]});
run(["add", evidencePack]);
run(["commit", "-m", "conflicting evidence"]);
assert.equal(loadBuild1QualificationFixtureReviewAssetEvidence({root, context, record, candidate, sourceSha256, reviewArtifactSha256}), null,
  "conflicting reusable semantic records must fail closed");

console.log("test_build1_qualification_asset_reuse: PASS");
fs.rmSync(root, {recursive: true, force: true});
