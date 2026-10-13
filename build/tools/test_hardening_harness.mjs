#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runEngineOnly} from "./lib/director_tooling.mjs";

const root = process.cwd();
const workflowFile = path.join(root, ".github", "workflows", "full-project-hardening.yml");
const verifierFile = path.join(root, "build", "tools", "verify_project_hardening.mjs");
assert(fs.existsSync(workflowFile), "the immutable hardening workflow must exist");
assert(fs.existsSync(verifierFile), "the hardening verifier must exist");

const workflow = fs.readFileSync(workflowFile, "utf8");
const verifier = fs.readFileSync(verifierFile, "utf8");
// Bootstrap runs 7 and 14: the end-of-run record check compared raw status with the exempt-filtered start status, so a
// release with the untracked projection never recorded any PASS. Recording must compare raw with raw.
assert.match(verifier, /const recordedRows = repositoryStatus\(\) === startRepositoryStatus \?/, "hardening results must be recorded when the repository is unchanged since start");
assert.doesNotMatch(verifier, /repositoryStatus\(\) === initialRepositoryStatus/,"the exempt-filtered start status must not gate result recording");

// Regression for the incident that motivated this branch: CI used to patch test source at runtime
// and its exhaustive inventory was continue-on-error, so a green check could validate bytes that
// were never committed while two discovered tests were actually failing.
assert.match(workflow, /permissions:\s*\n\s*contents:\s*read\b/m, "hardening CI must remain read-only");
assert.doesNotMatch(workflow, /continue-on-error\s*:\s*true/i, "no required hardening step may be advisory");
assert.doesNotMatch(workflow, /\bgit\s+(?:push|commit|add)\b/i, "hardening CI must never manufacture or publish source changes");
assert.doesNotMatch(workflow, /hardening-branch-patch|one-shot-dead-code-cleanup/i, "retired runtime patch workflows must not return");
assert.doesNotMatch(
  workflow,
  /Start-Sleep\b|(?:^|\s)sleep\s+\d+|\btimeout(?:\.exe)?\s+\/t\s+\d+|\bping(?:\.exe)?\s+[^\r\n]*\s-n\s+[2-9]\d*\b/im,
  "hardening CI must not park on arbitrary sleep/delay timers",
);

const CHECKOUT_SHA = "d23441a48e516b6c34aea4fa41551a30e30af803";
const SETUP_NODE_SHA = "249970729cb0ef3589644e2896645e5dc5ba9c38";
assert.match(workflow, new RegExp(`actions/checkout@${CHECKOUT_SHA}\\b`), "checkout must be pinned to the validated v6 commit");
assert.match(workflow, new RegExp(`actions/setup-node@${SETUP_NODE_SHA}\\b`), "setup-node must be pinned to the validated v6 commit");
const actionUses = [...workflow.matchAll(/^\s*uses:\s*([^\s#]+)(?:\s*#.*)?$/gm)].map(match => match[1]);
assert(actionUses.length > 0, "hardening workflow must contain explicit action uses");
for (const use of actionUses) {
  assert.match(use, /^[^@\s]+@[a-f0-9]{40}$/i, `action dependency must use an immutable 40-hex revision: ${use}`);
}
assert.doesNotMatch(workflow, /uses:\s*[^\s#]+@(main|master|v\d+(?:\.\d+){0,2})\b/i, "mutable action tags/branches must not return");

assert.match(workflow, /node-version:\s*22\b/);
assert.match(workflow, /node-version:\s*24\b/);
assert.match(workflow, /npm ci\b/);
assert.match(workflow, /npm audit\b/);
assert.match(workflow, /verify_project_hardening\.mjs --all/);
assert.match(workflow, /verify_project_hardening\.mjs --stress --rounds 5/);
assert.match(workflow, /verify_project_hardening\.mjs --critical/);
assert.match(workflow, /git status --porcelain=v1 --untracked-files=all/, "every regression lane must prove source cleanliness");

assert.match(verifier, /process\.exit\(1\)/, "discovered failures must fail the workflow");
assert.match(verifier, /mode === "stress" \? null : getCanonicalTestCache/, "stress rounds always execute instead of using cached single-pass results");
// W523: a stress test whose exact multi-round PASS proof matches its current input identity is reused; every other
// test runs every declared round. Serial-round tests keep sequential rounds through the bounded pool; only tests in
// STRESS_ROUND_PARALLEL_SAFE run their rounds concurrently (each still all `rounds` times).
assert.match(verifier, /reused = new Map\(plan\.map\(name => \[name, reusableStressPass\(name, proofs\)\]\)/,
  "stress reuse requires a per-test proof bound to its current input identity");
assert.match(verifier, /freshStressNames = plan\.filter\(name => !reused\.has\(name\)\)/, "every unproven stress test is fresh");
assert.match(verifier, /for \(let round = 1; round <= rounds; round\+\+\)[\s\S]{0,500}await runAllParallel\(serial\)\)\.map\(row => \(\{\.\.\.row, round\}\)\)/,
  "every declared stress round runs the serial fresh tests through the resource-aware parallel runner");
assert.match(verifier, /Array\.from\(\{length: rounds\}, async \(_, index\) =>\s*\(await runAllParallel\(safe\)\)/,
  "round-parallel-safe stress tests still run once per declared round");
assert.match(verifier, /const safe = freshStressNames\.filter\(name => STRESS_ROUND_PARALLEL_SAFE\.includes/, "only catalogued tests may run rounds concurrently");
// Discovery moved into lib/hardening_test_catalog.mjs (W75): the verifier must delegate to it and
// the catalog must still discover test_*.mjs entrypoints rather than keep a stale hand list.
const hardeningCatalog = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "lib", "hardening_test_catalog.mjs"), "utf8");
assert.match(verifier, /discoverHardeningTests\(ROOT\)/, "full offline verification must use the shared test discovery");
assert.match(hardeningCatalog, /\^test_\.\*\\\.mjs\$/i, "full offline verification must discover test entrypoints rather than keep a stale hand list");
assert.match(hardeningCatalog, /test_execution_blueprint\.mjs/);
assert.match(hardeningCatalog, /test_director_tooling_scope\.mjs/, "director tooling scope guard must run in the critical suite");
assert.match(hardeningCatalog, /--temp-map-projection/);
assert.match(hardeningCatalog, /test_worker_scheduler_failure\.mjs/, "the worker failure boundary must remain in explicit critical/stress coverage");
assert.match(hardeningCatalog, /test_p_supervisor\.mjs/, "durable supervisor recovery must remain in explicit critical/stress coverage");
assert.match(hardeningCatalog, /test_channel_init_portability\.mjs[\s\S]{0,80}git-heavy/);
assert.match(hardeningCatalog, /test_p_supervisor\.mjs/);
runEngineOnly(root, "test_hardening_harness.mjs preship wiring assertions", () => {
  const preship = fs.readFileSync(path.join(root, "plan/tools/preship_check.sh"), "utf8");
  // W539: affected + all-suite tests run as one canonical pool; every pass is kept when one test fails.
  assert.match(preship, /verify_project_hardening\.mjs --preship-pool --base/, "preship must run the affected and all-suite inventory as one pool");
  assert.doesNotMatch(preship, /verify_project_hardening\.mjs --(?:critical|stress)/, "release-only critical and multi-round stress gates must not be duplicated in preship");
  assert.match(preship, /--preship-pool[^\n]*; rc=\$\?[\s\S]*?\[ "\$rc" -eq 0 \] \|\| exit "\$rc"[\s\S]*?validation_recorded/, "a pool failure must stop preship before validation is recorded");
  assert.match(preship, /preship_untracked_guard\.mjs/, "preship must reject visible untracked source-tree leftovers before selecting tests");
});
assert.match(verifier, /LIVE_TEST_PATTERNS/, "offline CI must classify live/provider tests instead of paying for them accidentally");
assert.match(verifier, /--include-live/, "live tests require an explicit opt-in");
{const {testTimeoutMs} = await import("./lib/test_timeouts.mjs");
assert.equal(testTimeoutMs("test_x.mjs"), 180_000, "every regression child must have a finite timeout");assert.equal(testTimeoutMs("test_x.mjs", {includeLive: true}), 600_000, "live opt-in gets a wider but finite ceiling");


assert.match(verifier, /testTimeoutMs\(name, \{includeLive\}\)/, "the hardening runner uses the shared timeout policy");
assert.match(fs.readFileSync(path.join(process.cwd(), "build/tools/affected_tests.mjs"), "utf8"), /testTimeoutMs\(test\)/, "release affected-tests use the same shared timeout policy");}
assert.match(verifier, /timeout:\s*timeoutFor\(name\)/, "the declared timeout must be applied to spawned tests");
assert.match(fs.readFileSync(path.join(root, "build/tools/affected_tests.mjs"), "utf8"), /NODE_NO_WARNINGS:\s*"1"/, "known runtime warnings must not masquerade as child-process test failures");
assert.match(fs.readFileSync(path.join(root, "build/tools/affected_tests.mjs"), "utf8"), /quietTestEnvironment\(canonicalTestEnvironment\(\)\)/, "affected-test children must receive quiet output mode");

// Resume/doctrine docs are part of the executable control plane because every new agent is told to
// read them before touching the job. A stale sentence can re-introduce waste even when code is fixed.
const agents = fs.readFileSync(path.join(root, "AGENTS.md"), "utf8");
assert.match(agents, /candidate_checkpoint\.json/, "agent resume doctrine must describe candidate checkpoint recovery");
assert.doesNotMatch(agents, /Known residual gap, not yet fixed:[\s\S]{0,500}discards every item/i,
  "agent doctrine must not resurrect the pre-checkpoint candidate-loss claim");
const tooling = fs.readFileSync(path.join(root, "archive", "docs", "2026-09-27", "TOOLING_DECISIONS.md"), "utf8");
assert.match(tooling, /TwelveLabs[\s\S]{0,160}historical experiment/i, "tooling ledger must not call the retired TwelveLabs experiment production-wired");
const fixture = fs.readFileSync(path.join(root, "build", "audit", "FIXTURE_EPISODE_STATUS.md"), "utf8");
assert.match(fixture, /Former `build\/data\.mjs` autonomy blocker — RESOLVED/, "fixture status must not claim the render bridge has no data.mjs producer");

const githubRoot = path.join(root, ".github");
const suspicious = [];
if (fs.existsSync(githubRoot)) {
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.mjs$/i.test(entry.name)) {
        const text = fs.readFileSync(file, "utf8");
        if (/build[\\/]tools[\\/]test_.*(?:writeFile|writeFileSync)|(?:writeFile|writeFileSync).*build[\\/]tools[\\/]test_/is.test(text))
          suspicious.push(path.relative(root, file).replaceAll("\\", "/"));
      }
    }
  };
  walk(githubRoot);
}
assert.deepEqual(suspicious, [], `GitHub helper scripts may not rewrite committed tests: ${suspicious.join(", ")}`);

console.log("test_hardening_harness: PASS (read-only CI, immutable actions, bounded children, doctrine truth, no hidden failures/runtime test patching/arbitrary delay, explicit live-test opt-in)");

// Bootstrap run 23: a successor ship leaves the committed release projection as " M"; the hardening and affected-test
// status filters must exempt exactly that path in exactly the "??" and " M" states (engine_release.mjs parity).
{
  const {isReleaseCandidateStatusLine} = await import("./lib/preship_untracked_guard.mjs");
  assert.equal(isReleaseCandidateStatusLine("?? build/audit/provider_qualification_release.json"), true);
  assert.equal(isReleaseCandidateStatusLine(" M build/audit/provider_qualification_release.json"), true);
  assert.equal(isReleaseCandidateStatusLine("M  build/audit/provider_qualification_release.json"), false, "a staged projection stays dirty");
  assert.equal(isReleaseCandidateStatusLine(" M build/tools/affected_tests.mjs"), false);
  assert.doesNotMatch(verifier, /replaceAll\("\r\n", "\n"\)\.trim\(\);/, "repository status must keep a leading porcelain space");
  console.log("test_hardening_harness: PASS (release-candidate projection exemption)");
}
