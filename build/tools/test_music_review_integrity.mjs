#!/usr/bin/env node
import assert from "node:assert/strict";
import { buildComparativeMusicSelection, MUSIC_SCORE_FIELDS, validateComparativeMusicSelection } from "./lib/music_review_integrity.mjs";

const candidates = [
  { candidateId: "candidate-a", fileSha256: "a".repeat(64), provider: "fixture", taskId: "task-a" },
  { candidateId: "candidate-b", fileSha256: "b".repeat(64), provider: "fixture", taskId: "task-b" },
  { candidateId: "candidate-c", fileSha256: "c".repeat(64), provider: "fixture", taskId: "task-c" },
];
const review = (candidate, score) => ({
  candidateId: candidate.candidateId, fileSha256: candidate.fileSha256, auditioned: true,
  observedMusic: `A concrete full-track observation for ${candidate.candidateId}, including rhythm texture instrumentation and dynamics.`,
  reason: `This candidate was independently judged against the documentary cue and narration needs for comparative selection.`,
  scorecard: Object.fromEntries(MUSIC_SCORE_FIELDS.map(field => [field, score])),
  authoredBy: { provider: "fixture-reviewer", runId: `review-${candidate.candidateId}` },
});

const selection = buildComparativeMusicSelection(candidates, [review(candidates[0], 8), review(candidates[1], 9), review(candidates[2], 8)]);
assert.equal(selection.pick, "candidate-b", "highest-scoring independently auditioned candidate must win");
assert.equal(selection.candidateReviews.length, candidates.length, "every candidate must retain review evidence");
assert.deepEqual(new Set(selection.rejected.map(row => row.candidateId)), new Set(["candidate-a", "candidate-c"]));
assert.equal(validateComparativeMusicSelection(candidates, selection).ok, true);

assert.throws(() => buildComparativeMusicSelection(candidates, [review(candidates[0], 8), review(candidates[1], 9)]), /every|candidate-c/i, "missing auditions must fail closed");
const forged = structuredClone(selection);
forged.rejected[0].note = "fabricated rejection";
assert.equal(validateComparativeMusicSelection(candidates, forged).ok, false, "rejection prose must derive from actual audition evidence");
const stale = structuredClone(selection);
stale.candidateReviews[0].fileSha256 = "d".repeat(64);
assert.equal(validateComparativeMusicSelection(candidates, stale).ok, false, "changed candidate bytes must invalidate review evidence");

console.log("MUSIC REVIEW INTEGRITY PASS");
