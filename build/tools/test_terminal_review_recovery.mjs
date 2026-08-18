#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { terminalPartialRecoveryEligibility, validateTerminalReviewAttestation } from "./lib/terminal_review_recovery.mjs";

const proof = {exhausted: true, cycleCount: 2, maxEpisodeWideningCycles: 2};
const fixtureEpisode = ["EP", "9", "9", "9"].join("");
assert.equal(validateTerminalReviewAttestation({
  attestation: {schemaVersion: 1, kind: "terminal-review-quality", episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", gaps: [{name: "a"}, {name: "b"}], proof},
  currentNames: ["a", "b"], episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap",
}).valid, true, "complete terminal scope binds every current gap");
assert.equal(validateTerminalReviewAttestation({
  attestation: {schemaVersion: 1, kind: "terminal-review-quality", scope: "selective-terminal", episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", gaps: [{name: "a"}], preservedGapNames: ["b", "c"], proof: {...proof, selectiveTerminal: true}},
  currentNames: ["a", "b", "c"], episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap",
}).valid, true, "selective terminal scope binds converted and preserved gaps");
assert.equal(validateTerminalReviewAttestation({
  attestation: {schemaVersion: 1, kind: "terminal-review-quality", scope: "selective-terminal", episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap", gaps: [{name: "a"}], preservedGapNames: [], proof: {...proof, selectiveTerminal: true}},
  currentNames: ["a", "b"], episode: fixtureEpisode, batchHash: "batch", gapSha256: "gap",
}).valid, false, "selective terminal scope cannot omit an unpreserved gap");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "terminal-review-recovery-"));
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
};
const plan = {
  episode: fixtureEpisode,
  items: [
    {name: "gap_a", beatId: "beat_a", outcome: "documented-miss", rung: 2, tier: "stock-api", fallbackLadder: ["owned-library", "stock-api", "generated-last"]},
    {name: "gap_a_generated", beatId: "beat_a", outcome: "generated-selected", rung: 3, tier: "generated-last", fallbackLadder: ["owned-library", "stock-api", "generated-last"]},
    {name: "gap_b", beatId: "beat_b", outcome: "selected", rung: 2, tier: "stock-api", fallbackLadder: ["owned-library", "stock-api"]},
  ],
};
const candidates = {episode: fixtureEpisode, batchHash: "new-batch", items: {
  gap_a: {outcome: "documented-miss", candidates: [{id: "pixabay:a"}]},
  gap_b: {outcome: "selected", candidates: [{id: "pixabay:b"}]},
}};
write("build/media_plan.json", plan);
write("assets/history/_review/candidates.json", candidates);
write("assets/history/_review/misses.json", {items: {gap_a: {status: "verified-miss", generationEligibility: "illustrative-generatable"}}});
write("assets/history/_review/shortlist_gaps.json", {episode: fixtureEpisode, batchHash: "new-batch", gaps: [{name: "gap_b", source: "review-quality", reason: "remaining"}]});
const job = {jobId: "j", state: {qualityGapRecovery: {
  batchHash: "old-batch", gapSha256: "old-gap", terminalMissRecovery: {status: "failed"},
  gaps: [{name: "gap_a", source: "review-quality", reason: "converted"}, {name: "gap_b", source: "review-quality", reason: "remaining"}],
}}};
const eligible = terminalPartialRecoveryEligibility({root, episode: fixtureEpisode, job, expectedBatchHash: "old-batch"});
assert.deepEqual(eligible?.convertedNames, ["gap_a"], "only the missing subset of the attested terminal proof is repairable");
assert.equal(terminalPartialRecoveryEligibility({root, episode: fixtureEpisode, job: {...job, state: {...job.state, qualityGapRecovery: {...job.state.qualityGapRecovery, terminalMissRecovery: {status: "completed"}}}}, expectedBatchHash: "old-batch"}), null, "completed terminal recovery is never rolled back");
assert.equal(terminalPartialRecoveryEligibility({root, episode: fixtureEpisode, job, expectedBatchHash: "new-batch"}), null, "a current batch is not treated as partial corruption");
fs.rmSync(root, {recursive: true, force: true});
console.log("test_terminal_review_recovery: PASS");
