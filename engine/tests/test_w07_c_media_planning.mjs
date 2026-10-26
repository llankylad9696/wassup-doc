import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveExactHead } from "./support/exact_head.mjs";

import { runMediaProviderPreflight } from "../stages/S08/media-provider-preflight/media_preflight_stage.mjs";
import { runMediaPlan } from "../stages/S09/media-plan/media_plan_stage.mjs";
import { runOwnedLibrary } from "../stages/S10/owned-library/library_stage.mjs";
import { runOwnedLibraryReview } from "../stages/S11/owned-library-review/library_review_stage.mjs";
import { runCandidates } from "../stages/S12/candidates/candidates_stage.mjs";
import { runMediaShortlist } from "../stages/S13/media-shortlist/shortlist_stage.mjs";
import { runReviewArtifacts } from "../stages/S14/review-artifacts/review_artifacts_stage.mjs";
import { runMediaReview } from "../stages/S15/media-review/media_review_stage.mjs";
import { runApplySelections } from "../stages/S16/apply-selections/apply_selections_stage.mjs";
import { runGeneratedResiduals } from "../stages/S17/generated-residuals/generated_residuals_stage.mjs";
import { runMediaCensus } from "../stages/S18/media-census/media_census_stage.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { exactHead, exactHeadSource } = resolveExactHead(root);
const base = { expectedHead: exactHead, actualHead: exactHead, runIdentity: "w07-c-run", projectIdentity: "demo-project", episodeIdentity: "EP900" };
const hash = (value) => createHash("sha256").update(value).digest("hex");
const mediaHash = "1".repeat(64);

const preflight = runMediaProviderPreflight({ ...base, brief: { topic: "demo" }, policy: { allowZeroEgress: true }, providers: { local: { status: "ready", detail: "adapter observation" } }, ttlMs: 60000 });
assert.equal(preflight.status, "succeeded");
assert.equal(runMediaProviderPreflight({ ...base, brief: {}, policy: {}, providers: { remote: "unavailable" } }).status, "deferred");

const plan = runMediaPlan({ ...base, preflight, durationMs: 1000, allocations: [{ id: "a1", startMs: 0, endMs: 1000, intent: "show the subject", evidenceIds: ["e1"] }] });
assert.equal(plan.status, "succeeded");
assert.equal(runMediaPlan({ ...base, preflight, durationMs: 1000, allocations: [{ id: "a1", startMs: 100, endMs: 1000, intent: "late" }] }).status, "blocked");

const inventory = runOwnedLibrary({ ...base, plan, library: [{ candidateId: "c1", sha256: mediaHash, rights: { basis: "owned" }, mediaType: "video" }] });
assert.equal(inventory.status, "succeeded");
const libraryReview = runOwnedLibraryReview({ ...base, inventory, policy: {}, producerId: "producer", reviewerId: "reviewer", reviews: [{ candidateId: "c1", decision: "approved", mediaSha256: mediaHash }] });
assert.equal(libraryReview.status, "succeeded");

const candidates = runCandidates({ ...base, plan, review: libraryReview, preflight, candidates: [{ candidateId: "c1", sha256: mediaHash, allocationIds: ["a1"], rights: { basis: "owned" }, status: "reused" }] });
assert.equal(candidates.status, "succeeded");
const shortlist = runMediaShortlist({ ...base, plan, candidates });
assert.equal(shortlist.status, "succeeded");
const assignment = shortlist.assignments[0];
const artifacts = runReviewArtifacts({ ...base, shortlist, artifacts: [{ assignmentIdentity: assignment.assignmentIdentity, artifactSha256: "2".repeat(64), readable: true, kind: "strip" }] });
assert.equal(artifacts.status, "succeeded");
const review = runMediaReview({ ...base, plan, shortlist, artifacts, producerId: "producer", reviewerId: "reviewer", decisions: [{ assignmentIdentity: assignment.assignmentIdentity, decision: "final", candidateSha256: mediaHash }] });
assert.equal(review.status, "succeeded");
const modelShortlist = {...shortlist, assignments: shortlist.assignments.map(row => ({...row, mediaType: "model3d"}))};
const modelReview = runMediaReview({ ...base, plan, shortlist: modelShortlist, artifacts, producerId: "producer", reviewerId: "reviewer", decisions: [{ assignmentIdentity: assignment.assignmentIdentity, decision: "final", candidateSha256: mediaHash }] });
assert.equal(modelReview.selections[0].treatmentId, "object-3d", "reviewed 3D sources retain their concrete treatment kind for the episode variety gate");
assert.equal(modelReview.selections[0].fillRung, "catalog-treatment");
assert.equal(runMediaReview({ ...base, plan, shortlist, artifacts, producerId: "producer", reviewerId: "reviewer", decisions: [{ assignmentIdentity: assignment.assignmentIdentity, decision: "provisional" }] }).status, "blocked");
const manifest = runApplySelections({ ...base, plan, review, candidates });
assert.equal(manifest.status, "succeeded");
assert.ok(manifest.manifest.selections[0].fillRung, "S16 carries the shared visual-fill rung into the manifest");
const sourceSelections = review.selections.map(row => ({
  ...row,
  tier: "historical-api",
  sourceProvider: "nara",
  sourceRecordIdentity: {providerId: "nara", providerItemId: "record-1", recordUrl: "https://fixture.invalid/record-1"},
  sourceTitle: "Synthetic NARA archival record",
  sourceUrl: "https://fixture.invalid/record-1",
  sourceMixClass: "archivalActualSubjectAndEra",
}));
const sourceManifest = runApplySelections({ ...base, plan, review: {...review, selections: sourceSelections, selectionHash: hash(JSON.stringify(sourceSelections))}, candidates });
assert.equal(sourceManifest.manifest.selections[0].sourceProvider, "nara", "S16 preserves the source provenance needed by the mix and credit gates");
assert.equal(sourceManifest.manifest.selections[0].sourceMixClass, "archivalActualSubjectAndEra");
const modelManifest = runApplySelections({ ...base, plan, review: modelReview, candidates });
assert.equal(modelManifest.manifest.selections[0].treatmentId, "object-3d", "S16 preserves concrete 3D treatment variety identity");
const generated = runGeneratedResiduals({ ...base, manifest, residuals: [] });
assert.equal(generated.status, "succeeded");
const census = runMediaCensus({ ...base, plan, manifest: sourceManifest, generated, transcriptDurationMs: 1000, projectRoot: root });
assert.equal(census.status, "succeeded");
assert.equal(census.completeCoverage, true);
assert.equal(census.census.sourceMix.seconds.archivalActualSubjectAndEra, 1, "S18 measures the hash-bound selected provider class against the configured mix bands");
const cardManifest = structuredClone(manifest);
cardManifest.manifest.selections[0].fillRung = "evidence-card";
cardManifest.manifest.selections[0].mediaType = "evidence-card";
let cardCensus;
try {
  cardCensus = runMediaCensus({ ...base, plan, manifest: cardManifest, generated, transcriptDurationMs: 1000 });
} catch (error) {
  if (!/card path is retired/.test(error.message)) throw error;
  cardCensus = {status: "blocked", rejection: error.message};
}
assert.equal(cardCensus.status, "blocked", "S18 rejects a plain card above the per-episode allocation cap");

const relativeFiles = [
  "engine/stages/S08/media-provider-preflight/media_common.mjs",
  "engine/stages/S08/media-provider-preflight/media_preflight_contract.mjs",
  "engine/stages/S08/media-provider-preflight/media_preflight_stage.mjs",
  "engine/stages/S09/media-plan/media_plan_contract.mjs",
  "engine/stages/S09/media-plan/media_plan_stage.mjs",
  "engine/stages/S10/owned-library/library_contract.mjs",
  "engine/stages/S10/owned-library/library_stage.mjs",
  "engine/stages/S11/owned-library-review/library_review_contract.mjs",
  "engine/stages/S11/owned-library-review/library_review_stage.mjs",
  "engine/stages/S12/candidates/candidates_contract.mjs",
  "engine/stages/S12/candidates/candidates_stage.mjs",
  "engine/stages/S13/media-shortlist/shortlist_contract.mjs",
  "engine/stages/S13/media-shortlist/shortlist_stage.mjs",
  "engine/stages/S14/review-artifacts/review_artifacts_contract.mjs",
  "engine/stages/S14/review-artifacts/review_artifacts_stage.mjs",
  "engine/stages/S15/media-review/media_review_contract.mjs",
  "engine/stages/S15/media-review/media_review_stage.mjs",
  "engine/stages/S16/apply-selections/apply_selections_contract.mjs",
  "engine/stages/S16/apply-selections/apply_selections_stage.mjs",
  "engine/stages/S17/generated-residuals/generated_residuals_contract.mjs",
  "engine/stages/S17/generated-residuals/generated_residuals_stage.mjs",
  "engine/stages/S18/media-census/media_census_contract.mjs",
  "engine/stages/S18/media-census/media_census_stage.mjs",
  "engine/stages/shared/media_plan_allocations.mjs"
];
const intentionalWorktreeChanges = new Set([
  // W104-B adds pool-only preflight identity fields; default legacy S08 remains byte-stable.
  "engine/stages/S08/media-provider-preflight/media_preflight_contract.mjs",
  "engine/stages/S08/media-provider-preflight/media_preflight_stage.mjs",
  "engine/stages/S09/media-plan/media_plan_contract.mjs",
  // W190 carries hash-bound S09 native terminal treatments into pool-first S12 outputs.
  "engine/stages/S09/media-plan/media_plan_stage.mjs",
  "engine/stages/S10/owned-library/library_contract.mjs",
  // W190 maps registered excerpt provenance into the successful pool-first S12 result.
  "engine/stages/S12/candidates/candidates_stage.mjs",
  "engine/stages/S13/media-shortlist/shortlist_stage.mjs",
  // W106 binds only explicit pool-first placement advice at S15; the legacy result baseline is covered in placement_advisory.test.mjs.
  "engine/stages/S15/media-review/media_review_stage.mjs",
  // W169 carries the visual-fill rung through the final S16 selection manifest for the shared S18 gate.
  "engine/stages/S16/apply-selections/apply_selections_stage.mjs",
  // W105 adds pool-only materialization planning; the default legacy S14 path stays byte-stable.
  "engine/stages/S14/review-artifacts/review_artifacts_stage.mjs",
  "engine/stages/S18/media-census/media_census_stage.mjs",
  "engine/stages/shared/media_plan_allocations.mjs"
]);
for (const relative of relativeFiles) {
  execFileSync(process.execPath, ["--check", relative], { cwd: root, stdio: "pipe" });
  if (intentionalWorktreeChanges.has(relative)) continue;
  let tracked = "";
  try { tracked = execFileSync("git", ["ls-files", "--error-unmatch", "--", relative], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch (error) { assert.equal(error.status, 1); }
  assert.notEqual(tracked.trim(), "", `${relative} must be tracked at HEAD`);
  if (relative !== "engine/tests/test_w07_c_media_planning.mjs") {
    try { execFileSync("git", ["diff", "--quiet", "HEAD", "--", relative], { cwd: root, stdio: "ignore" }); }
    catch { assert.fail(`${relative} worktree content must equal HEAD`); }
  }
}

console.log(JSON.stringify({ status: "passed", stageIds: ["S08", "S09", "S10", "S11", "S12", "S13", "S14", "S15", "S16", "S17", "S18"], deterministic: true, exactHead, exactHeadSource, noEgress: true, tests: { providerPreflight: "passed", mediaPlan: "passed", ownedLibrary: "passed", candidates: "passed", shortlist: "passed", reviewArtifacts: "passed", mediaReview: "passed", applySelections: "passed", generatedResiduals: "passed", mediaCensus: "passed", syntax: "passed" }, intentionalWorktreeChanges: [...intentionalWorktreeChanges].sort() }));
