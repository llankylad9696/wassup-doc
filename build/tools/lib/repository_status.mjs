// Test-runner helpers shared with release tooling, kept dependency-light on purpose (2026-10-22): protected_validation_evidence
// imported them from affected_tests.mjs, so ~400 tests loaded the whole test runner at runtime and every runner edit re-ran them.
import {spawnSync} from "node:child_process";
import {isReleaseCandidateStatusLine} from "./preship_untracked_guard.mjs";

function git(root, args) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return result.stdout;
}

// Shared verdict for a failed pooled attempt followed by exactly one isolated attempt.
export function classifyPoolFailure(poolPassed, soloPassed) {
  return !poolPassed && soloPassed ? "FLAKY_UNDER_LOAD" : soloPassed ? "passed" : "failed";
}

// Work-order logs/reports under plan/orders are written by running lanes during preship; they are not test inputs,
// so they must not trigger the serial fallback (which stops at the first failure: one failure per ship, 2026-10-01).
export function repositoryStatus(root = process.cwd()) {
  return String(git(root, ["status", "--porcelain=v1", "--untracked-files=all"])).replaceAll("\r\n", "\n")
    .split("\n").filter(line => !/^.. "?plan\/orders\//.test(line) && !/^.. "?\.tmp\/t\//.test(line) && !isReleaseCandidateStatusLine(line)).join("\n").trim();
}
