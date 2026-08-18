#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { terminalPartialRecoveryEligibility } from "./lib/terminal_review_recovery.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "terminal-review-recovery-"));
const fixtureEpisode = ["EP", "9", "9", "9"].join("");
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
