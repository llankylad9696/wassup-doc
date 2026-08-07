#!/usr/bin/env node
// SWEEP BOUNDS + FINDING RECURRENCE TEST (2026-08-07, Phase 2.2).
//
// WHAT THIS PINS. Two coupled properties that the sweeps depend on and that are easy to "simplify"
// back into the bugs they replaced:
//
//   1. A --loop sweep TERMINATES for a named reason. The fix-before-resweep hold was the only brake,
//      and it assumed the reviewer converges. It does not: five reviews of a byte-identical
//      audit_content_dupe.mjs returned 2, 3, 1, 0, 3 findings. A loop whose only exit is "the model
//      happened to return an empty array" is bounded in expectation, which is not bounded.
//
//   2. A finding must be seen by RECURRENCE_THRESHOLD independent reviews of the SAME bytes before
//      it blocks anything -- AND the file must be re-reviewed to make that second sighting possible.
//      Those two halves are useless apart: confirmation without cache bypass is a gate that never
//      opens, cache bypass without confirmation is just a slower version of the old behaviour.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createSweepBudget, EXIT_REASONS, formatSweepExit, parseSweepBounds } from "../audit/sweep_bounds.mjs";
import {
  RECURRENCE_THRESHOLD,
  claimsFor,
  filesAwaitingConfirmation,
  passCountFor,
  pruneRecurrence,
  recordReview,
} from "../audit/finding_recurrence.mjs";

const ROOT = process.cwd();
let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures += 1; console.error(`  FAIL ${name}\n       ${error.message}`); }
};

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sweep-bounds-"));
const freshRoot = () => fs.mkdtempSync(path.join(tmpRoot, "case-"));
const budgetFor = (argv, opts = {}) =>
  createSweepBudget(parseSweepBounds(argv), { root: ROOT, provider: "deepseek", models: ["deepseek-v4-flash"], label: "test", ...opts });

console.log("SWEEP BOUNDS");

check("defaults are finite -- an unflagged --loop is still bounded", () => {
  const bounds = parseSweepBounds(["--loop"]);
  assert.equal(bounds.loop, true);
  for (const key of ["maxIterations", "maxMinutes", "maxCalls"]) {
    assert.ok(Number.isFinite(bounds[key]) && bounds[key] > 0, `${key} must default to a finite positive bound, got ${bounds[key]}`);
  }
});

check("both --flag=value and --flag value forms parse", () => {
  assert.equal(parseSweepBounds(["--max-iterations=3"]).maxIterations, 3);
  assert.equal(parseSweepBounds(["--max-iterations", "3"]).maxIterations, 3);
});

check("a malformed ceiling throws instead of silently reverting to the default", () => {
  // The worst possible reading of `--max-calls abc` is "no ceiling at all", which is exactly what a
  // Number()-with-fallback would produce.
  assert.throws(() => parseSweepBounds(["--max-calls", "abc"]), /max-calls/);
  assert.throws(() => parseSweepBounds(["--max-usd=0"]), /max-usd/);
  assert.throws(() => parseSweepBounds(["--max-minutes=-5"]), /max-minutes/);
});

check("the iteration ceiling stops the loop with MAX_ITERATIONS", () => {
  const budget = budgetFor(["--loop", "--max-iterations=2"]);
  assert.equal(budget.checkBeforePass().ok, true);
  budget.notePass();
  assert.equal(budget.checkBeforePass().ok, true);
  budget.notePass();
  const gate = budget.checkBeforePass();
  assert.equal(gate.ok, false);
  assert.equal(gate.reason, EXIT_REASONS.MAX_ITERATIONS);
  budget.finish(gate.reason);
});

check("the call ceiling stops mid-pass, not only between passes", () => {
  // Checked per FILE as well as per pass: a ceiling that only applies between passes would still
  // let a single pass over ~130 files blow through it entirely.
  const budget = budgetFor(["--max-calls=2"]);
  budget.noteCall({ model: "deepseek-v4-flash", usage: { promptTokens: 10, completionTokens: 10 } });
  assert.equal(budget.checkBeforeCall().ok, true);
  budget.noteCall({ model: "deepseek-v4-flash", usage: { promptTokens: 10, completionTokens: 10 } });
  const gate = budget.checkBeforeCall();
  assert.equal(gate.ok, false);
  assert.equal(gate.reason, EXIT_REASONS.CALL_CEILING);
  budget.finish(gate.reason);
});

check("failed calls count against the ceiling too", () => {
  const budget = budgetFor(["--max-calls=1"]);
  budget.noteCall({ model: "deepseek-v4-flash" }); // no usage -- a failure
  assert.equal(budget.checkBeforeCall().reason, EXIT_REASONS.CALL_CEILING,
    "a failed request still spends quota and wall clock; not counting it makes the ceiling a lie");
  const summary = budget.finish(EXIT_REASONS.CALL_CEILING);
  assert.equal(summary.unpricedCalls, 1);
});

check("a priced sweep accumulates real spend and trips the cost ceiling", () => {
  const budget = budgetFor(["--max-usd=0.0001"]);
  budget.noteCall({ model: "deepseek-v4-flash", usage: { promptTokens: 5_000_000, completionTokens: 5_000_000, cachedTokens: 0 } });
  const gate = budget.checkBeforeCall();
  assert.equal(gate.reason, EXIT_REASONS.COST_CEILING);
  assert.ok(budget.finish(gate.reason).costUsd > 0);
});

check("--max-usd is REFUSED when any model in play has no known rate", () => {
  // Fail closed. Accepting the flag and never enforcing it is the failure mode this repo's rules
  // call out by name: a check that reports fine because it could not evaluate its input.
  assert.throws(
    () => budgetFor(["--max-usd=5"], { provider: "opencode", models: ["kimi-k3", "glm-5.2"] }),
    /cannot be enforced/,
    "an unpriceable cost ceiling must refuse at startup, before any spend",
  );
});

check("a cost ceiling is only checked when one was actually requested", () => {
  const budget = budgetFor(["--max-calls=99"]);
  budget.noteCall({ model: "deepseek-v4-flash", usage: { promptTokens: 9_000_000, completionTokens: 9_000_000 } });
  assert.equal(budget.checkBeforeCall().ok, true, "no --max-usd means no cost ceiling, however much was spent");
  budget.finish(EXIT_REASONS.COMPLETED);
});

check("the exit line names the reason and the totals", () => {
  const budget = budgetFor(["--max-calls=5"]);
  budget.notePass();
  budget.noteCall({ model: "deepseek-v4-flash", usage: { promptTokens: 100, completionTokens: 100 } });
  const line = formatSweepExit("test", budget.finish(EXIT_REASONS.COMPLETED));
  assert.match(line, /EXIT completed/);
  assert.match(line, /1 pass\(es\), 1 call\(s\)/);
});

console.log("\nFINDING RECURRENCE");

const LINE_A = "- **[high, line 44] CORRECTNESS**: Segment word extraction reads w.word but the transcript writes w.text, so every cue is empty.";
// Same claim, rephrased -- this is what a re-review actually looks like, and why matching is by
// token overlap rather than text equality.
const LINE_A_REPHRASED = "- **[high, line 51] correctness**: The segment word extraction uses w.word while the transcript actually writes w.text, leaving every cue empty.";
const LINE_B = "- **[medium] PORTABILITY**: The output directory is hardcoded to a single channel profile and cannot be retargeted.";

const seedFile = (root, rel, body) => {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, body);
  return abs;
};

check("one sighting is provisional, not confirmed", () => {
  const root = freshRoot();
  const result = recordReview(root, { file: "build/tools/x.mjs", sha256: "aaa", sweep: "deepseek", at: "2026-08-07T00:00:00.000Z", findingLines: [LINE_A] });
  assert.equal(result.confirmed, 0, "a single non-deterministic sample must not count as a fact");
  assert.equal(result.provisional, 1);
});

check("a second INDEPENDENT review of the same bytes confirms it", () => {
  const root = freshRoot();
  recordReview(root, { file: "build/tools/x.mjs", sha256: "aaa", sweep: "deepseek", at: "2026-08-07T00:00:00.000Z", findingLines: [LINE_A] });
  const result = recordReview(root, { file: "build/tools/x.mjs", sha256: "aaa", sweep: "opencode", model: "kimi-k3", at: "2026-08-07T01:00:00.000Z", findingLines: [LINE_A_REPHRASED] });
  assert.equal(result.confirmed, 1, "a reworded restatement of the same claim is the same claim");
  assert.equal(result.provisional, 0);
});

check("re-recording the SAME review cannot manufacture recurrence", () => {
  const root = freshRoot();
  const review = { file: "build/tools/x.mjs", sha256: "aaa", sweep: "deepseek", at: "2026-08-07T00:00:00.000Z", findingLines: [LINE_A] };
  recordReview(root, review);
  const result = recordReview(root, review);
  assert.equal(result.confirmed, 0, "replaying one observation twice is still one observation");
});

check("distinct claims about one file stay distinct", () => {
  const root = freshRoot();
  recordReview(root, { file: "build/tools/x.mjs", sha256: "aaa", sweep: "deepseek", at: "t1", findingLines: [LINE_A, LINE_B] });
  const result = recordReview(root, { file: "build/tools/x.mjs", sha256: "aaa", sweep: "opencode", at: "t2", findingLines: [LINE_A] });
  assert.equal(result.confirmed, 1, "only the recurring claim is confirmed");
  assert.equal(result.provisional, 1, "the claim seen once stays provisional");
});

check("editing the file discards its recurrence history", () => {
  const root = freshRoot();
  recordReview(root, { file: "build/tools/x.mjs", sha256: "aaa", sweep: "deepseek", at: "t1", findingLines: [LINE_A] });
  const result = recordReview(root, { file: "build/tools/x.mjs", sha256: "bbb", sweep: "opencode", at: "t2", findingLines: [LINE_A] });
  assert.equal(result.confirmed, 0, "the earlier sighting was about bytes that no longer exist");
  assert.equal(claimsFor(root, "build/tools/x.mjs", "aaa").claims.length, 0);
});

check("passCountFor matches a rephrased line against the stored claim", () => {
  const root = freshRoot();
  recordReview(root, { file: "build/tools/x.mjs", sha256: "aaa", sweep: "deepseek", at: "t1", findingLines: [LINE_A] });
  const { claims } = claimsFor(root, "build/tools/x.mjs", "aaa");
  assert.equal(passCountFor(LINE_A_REPHRASED, claims), 1);
  assert.equal(passCountFor(LINE_B, claims), 0, "an unrelated claim must not inherit another's count");
});

check("provisional claims put their file on the re-review list, confirmed ones do not", () => {
  // THE COUPLING. Without this the sweeps' cache would skip the unchanged file forever, the second
  // sighting could never happen, and recurrence would be a gate that never opens.
  const root = freshRoot();
  recordReview(root, { file: "build/tools/x.mjs", sha256: "aaa", sweep: "deepseek", at: "t1", findingLines: [LINE_A] });
  assert.equal(filesAwaitingConfirmation(root).get("build/tools/x.mjs"), "aaa");
  recordReview(root, { file: "build/tools/x.mjs", sha256: "aaa", sweep: "opencode", at: "t2", findingLines: [LINE_A] });
  assert.equal(filesAwaitingConfirmation(root).has("build/tools/x.mjs"), false,
    "once confirmed there is nothing left to confirm, so the cache bypass must stop");
});

check("the threshold is what both halves agree on", () => {
  assert.ok(RECURRENCE_THRESHOLD >= 2, "a threshold of 1 would restore the original single-sample behaviour");
});

check("a corrupt ledger resets instead of taking the sweep down", () => {
  const root = freshRoot();
  fs.mkdirSync(path.join(root, "build", "audit"), { recursive: true });
  fs.writeFileSync(path.join(root, "build", "audit", "finding_recurrence.json"), "{ not json");
  assert.equal(claimsFor(root, "build/tools/x.mjs", "aaa").claims.length, 0,
    "losing advisory history costs one extra pass; refusing to run costs the whole sweep");
});

check("pruning drops history for files that changed or vanished", () => {
  const root = freshRoot();
  seedFile(root, "build/tools/lives.mjs", "still here\n");
  const liveSha = crypto.createHash("sha256")
    .update(fs.readFileSync(path.join(root, "build/tools/lives.mjs"))).digest("hex");
  recordReview(root, { file: "build/tools/lives.mjs", sha256: liveSha, sweep: "deepseek", at: "t1", findingLines: [LINE_A] });
  recordReview(root, { file: "build/tools/gone.mjs", sha256: "aaa", sweep: "deepseek", at: "t1", findingLines: [LINE_A] });
  assert.equal(pruneRecurrence(root), 1, "only the vanished file's history is dropped");
  assert.equal(claimsFor(root, "build/tools/lives.mjs", liveSha).claims.length, 1, "the live file keeps its history");
});

fs.rmSync(tmpRoot, { recursive: true, force: true });

if (failures) {
  console.error(`\nSWEEP BOUNDS TEST FAIL: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log(`\nSWEEP BOUNDS TEST PASS: every loop terminates for a named reason, ceilings refuse rather than silently never fire, and a finding must recur across ${RECURRENCE_THRESHOLD} independent reviews of the same bytes before it blocks.`);
