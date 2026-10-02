#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {runEngineRelease} from "./engine_release.mjs";
import {discoverHardeningTests} from "./lib/hardening_test_catalog.mjs";
import {affectedTestArguments, recordCanonicalTestResults, selectAffectedTests} from "./affected_tests.mjs";
import {CRITICAL_TESTS, STRESS_TESTS, planHardeningSuite} from "./lib/hardening_test_catalog.mjs";
import {computeEngineTreeHash, engineTreeEntries, isChannelOwnedPath, isEngineOwnedPath, isRuntimeStatePath} from "./lib/engine_tree.mjs";
import {ensureRuntimeIgnored, quiesceRuntimeState, statusEntries} from "./lib/channel_runtime_state.mjs";
import {GATE_FILES, GATE_FILES_HARDCODED, hashGateFiles} from "./lib/gate_integrity.mjs";
import {activateBuildDelegation, readBuildDelegation} from "./lib/build_delegation.mjs";
import {adoptedEngineRelease} from "./lib/automatic_repair.mjs";
import {resolveGateEvidence} from "./lib/gate_evidence.mjs";
import {sha256, validateProtectedValidationEvidence} from "./protected_validation_evidence.mjs";
import {resolveExactHead} from "../../engine/tests/support/exact_head.mjs";
import {releaseMarkerStatus} from "./lib/release_marker.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "engine-release-train-"));
const engineRoot = path.join(tempRoot, "engine");
const channelRoot = path.join(tempRoot, "channels", "fixture");
const testsRun = [];
const fixtureEpisode = ["EP", String(1).padStart(3, "0")].join("");
const priorFixtureEpisode = ["EP", String(0).padStart(3, "0")].join("");
assert.ok(GATE_FILES_HARDCODED.includes(".gitattributes"), "checkout byte-normalization rules are protected engine inputs");

function git(root, ...args) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return String(result.stdout || "").trim();
}

function write(root, relative, value) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, value);
}

function commit(root, message) {
  git(root, "add", "-A");
  git(root, "commit", "-m", message);
  return git(root, "rev-parse", "HEAD");
}

function tagRelease(root, release) {
  git(root, "tag", "-a", release.tagName, "-m", `engineTreeHash=${release.engineTreeHash}`);
}

function recordRun(executable, args, options) {
  assert.ok(String(options?.cwd || "").startsWith(tempRoot), `release validation escaped its temporary fixture root: ${options?.cwd}`);
  assert.equal(releaseMarkerStatus(options.cwd).active, true, "engine:release keeps its PID marker active while tests run");
  const result = spawnSync(executable, args, options);
  testsRun.push({executable, args, cwd: options?.cwd || null, exitCode: result.status, error: result.error?.message || null});
  if (result.status === 0 && path.basename(String(args[0] || "")) === "verify_project_hardening.mjs") {
    const root = options.cwd, mode = args.includes("--critical") ? "critical" : args.includes("--stress") ? "stress" : "all";
    const candidateTreeHash = computeEngineTreeHash(root, "HEAD").hash, sourceCommit = git(root, "rev-parse", "HEAD");
    const rows = planHardeningSuite(root, mode).map(name => {
      const test = name.includes("/") ? name.replaceAll("\\", "/") : "build/tools/" + name;
      return {test, candidateTreeHash, sourceCommit, status: "passed",
        outputSha256: crypto.createHash("sha256").update(mode + ":" + test).digest("hex"), sourceIsolation: true};
    });
    recordCanonicalTestResults(root, rows);
  }
  return result;
}

function runRelease({root = engineRoot, run = recordRun, runTest = recordRun} = {}) {
  return runEngineRelease(root, {run, runTest, now: () => new Date("2026-09-25T12:00:00.000Z")});
}

function seedEngineRepo(root = engineRoot, {testPath = "build/tools/test_fixture.mjs", testSource = "process.exit(0);\n"} = {}) {
  fs.mkdirSync(root, {recursive: true});
  fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
  fs.copyFileSync(path.join(repoRoot, "build/config/engine_tree_policy.json"), path.join(root, "build/config/engine_tree_policy.json"));
  fs.copyFileSync(path.join(repoRoot, "build/config/engine_release_policy.json"), path.join(root, "build/config/engine_release_policy.json"));
  fs.copyFileSync(path.join(repoRoot, "build/config/duration_budgets.json"), path.join(root, "build/config/duration_budgets.json"));
  fs.copyFileSync(path.join(repoRoot, ".gitattributes"), path.join(root, ".gitattributes"));
  write(root, ".gitignore", "/build/runtime/\n/build/tool_invocation_log.json\n/build/tool_invocation_log.segments/\n/build/gate_manifest.json\n/build/stage_journal.json\n/build/episode_cursor.json\n/build/STAGE_STATUS.md\n/PIPELINE_STATE.md\n/build/intake/\n/build/preflight_result.json\n/build/preflight_pass.json\n/build/media_preflight_result.json\n/build/media_preflight_pass.json\n/production/jobs/\n/production/reservations/\n/production/completed/\n");
  write(root, "build/config/affected_tests.json", JSON.stringify({schemaVersion: 1, mappings: [
    {path: "src/**", tests: [testPath]},
    {path: "build/config/**", tests: [testPath]},
  ]}, null, 2));
  write(root, testPath, testSource);
  write(root, "build/tools/verify_project_hardening.mjs", [
    'import fs from "node:fs";',
    'import path from "node:path";',
    'const mode = process.argv.includes("--critical") ? "critical" : process.argv.includes("--stress") ? "stress" : "all";',
    'if (mode === "critical") { const file = process.env.CRITICAL_RUN_MARKER || path.join(process.cwd(), "build/runtime/critical-runs.txt"); fs.mkdirSync(path.dirname(file), {recursive:true}); fs.appendFileSync(file, "run\\n"); }',
    'console.log(`PASS fixture-${mode}`);',
    "",
  ].join("\n"));
  write(root, "build/tools/autopilot.mjs", "export const supervisorEntrypoint = true;\n");
  write(root, "build/tools/lib/autopilot_supervisor.mjs", "export const leaseState = 1;\n");
  write(root, "build/tools/lib/gate_integrity.mjs", "export const protectedFixture = 1;\n");
  write(root, "src/core.mjs", "export const engine = 1;\n");
  write(root, "production/CHANNEL_PROFILE.md", "# Fixture channel\n");
  write(root, `build/intake/${fixtureEpisode}.json`, "{\"topic\":\"fixture\"}\n");
  write(root, "build/stage_journal.json", "{\"history\":[]}\n");
  git(root, "init", "-b", "main");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  for (const relative of GATE_FILES_HARDCODED) {
    if (fs.existsSync(path.join(root, relative))) continue;
    const fixture = /(^|\/)test_[^/]+\.mjs$/i.test(relative) ? "// fixture test stub\n" : "# fixture protected file\n";
    write(root, relative, fixture);
  }
  for (const relative of [...CRITICAL_TESTS, ...STRESS_TESTS]) {
    const testPath = relative.includes("/") ? relative : "build/tools/" + relative;
    if (!fs.existsSync(path.join(root, testPath))) write(root, testPath, "// canonical suite fixture test stub\n");
  }
  const hashes = hashGateFiles(root);
  write(root, "build/gate_manifest.json", JSON.stringify({pinnedBy: "user", delegatedApprovals: [], files: Object.fromEntries(GATE_FILES.map(relative => [relative, hashes[relative]]))}, null, 2));
  git(root, "add", "-f", "build/stage_journal.json");
  commit(root, "fixture engine baseline");
  git(root, "checkout", "-b", "engine");
}

function testRuntimeStateUntracking() {
  const root = path.join(tempRoot, "runtime-fixture");
  fs.mkdirSync(root, {recursive: true});
  write(root, "build/config/engine_tree_policy.json", fs.readFileSync(path.join(repoRoot, "build/config/engine_tree_policy.json"), "utf8"));
  write(root, "production/CHANNEL_PROFILE.md", "# channel\n");
  write(root, "build/stage_journal.json", "{\"version\":1}\n");
  write(root, "build/episode_cursor.json", "{\"stage\":\"idle\"}\n");
  write(root, "build/preflight_result.json", "{\"status\":\"passed\"}\n");
  write(root, `build/intake/${fixtureEpisode}.json`, "{\"topic\":\"fixture\"}\n");
  write(root, "production/jobs/job-1/job.json", "{\"status\":\"running\"}\n");
  write(root, `production/reservations/${fixtureEpisode}.json`, JSON.stringify({episode: fixtureEpisode}) + "\n");
  write(root, `production/completed/${priorFixtureEpisode}.json`, "{\"status\":\"closed\"}\n");
  git(root, "init", "-b", "channel/fixture");
  git(root, "config", "user.name", "Fixture"); git(root, "config", "user.email", "fixture@example.invalid");
  commit(root, "fixture channel state baseline");
  ensureRuntimeIgnored(root);
  write(root, "build/stage_journal.json", JSON.stringify({schemaVersion: 1, version: 2, active: {}, history: []}) + "\n");
  write(root, "build/runtime/provider_watch/latest.json", "{\"status\":\"PASS\"}\n");
  const snapshot = quiesceRuntimeState(root);
  assert.ok(!fs.existsSync(path.join(root, "build/runtime/provider_watch/latest.json")), "runtime untracked outputs are parked during merge");
  snapshot.finish();
  const tracked = git(root, "ls-files", "-z").split("\0").filter(Boolean);
  assert.ok(!tracked.some(relative => isRuntimeStatePath(relative, root)), "runtime paths are removed from the channel Git index");
  assert.equal(fs.readFileSync(path.join(root, "build/stage_journal.json"), "utf8"), JSON.stringify({schemaVersion: 1, version: 2, active: {}, history: []}) + "\n", "runtime journal bytes survive index cleanup");
  assert.equal(fs.readFileSync(path.join(root, "build/runtime/provider_watch/latest.json"), "utf8"), "{\"status\":\"PASS\"}\n", "runtime provider-watch output survives index cleanup");
  assert.ok(statusEntries(root).every(item => item.runtime), "the remaining channel dirt is runtime-only");
  write(root, "build/stage_journal.json", JSON.stringify({schemaVersion: 1, active: {"live-stage": {runId: "live-stage", pid: process.pid, status: "running"}}, history: []}) + "\n");
  const journalBeforeActiveSync = fs.readFileSync(path.join(root, "build/stage_journal.json"), "utf8");
  assert.throws(() => quiesceRuntimeState(root), /active stage|runtime sync lock/i, "runtime sync must refuse to snapshot or clear an active stage journal");
  assert.equal(fs.readFileSync(path.join(root, "build/stage_journal.json"), "utf8"), journalBeforeActiveSync, "a refused active sync leaves the live journal byte-identical");
  fs.writeFileSync(path.join(root, "build/stage_journal.json.lock"), JSON.stringify({kind: "channel-runtime-sync", pid: process.pid}) + "\n");
  assert.throws(() => quiesceRuntimeState(root), /lock|ownership/i, "runtime sync must honor exclusive stage-journal ownership");
  fs.rmSync(path.join(root, "build/stage_journal.json.lock"), {force: true});
  write(root, "build/stage_journal.json", JSON.stringify({schemaVersion: 1, active: {}, history: []}) + "\n");
  write(root, "production/CHANNEL_PROFILE.md", "# unreviewed channel edit\n");
  assert.throws(() => quiesceRuntimeState(root), /dirty channel-owned or engine files/, "dirty channel-owned config still blocks channel sync");

  const junctionRoot = path.join(tempRoot, "runtime-junction-fixture"), outsideRoot = path.join(tempRoot, "runtime-junction-outside");
  fs.mkdirSync(junctionRoot, {recursive: true}); fs.mkdirSync(outsideRoot, {recursive: true});
  write(junctionRoot, "build/config/engine_tree_policy.json", fs.readFileSync(path.join(repoRoot, "build/config/engine_tree_policy.json"), "utf8"));
  write(junctionRoot, "build/runtime/provider_watch/state.json", "tracked fixture\n");
  git(junctionRoot, "init", "-b", "channel/junction-fixture");
  git(junctionRoot, "config", "user.name", "Fixture"); git(junctionRoot, "config", "user.email", "fixture@example.invalid");
  git(junctionRoot, "add", "-f", "build/runtime/provider_watch/state.json"); commit(junctionRoot, "runtime junction baseline");
  fs.rmSync(path.join(junctionRoot, "build/runtime"), {recursive: true, force: true});
  write(outsideRoot, "provider_watch/state.json", "outside secret fixture\n");
  fs.symlinkSync(outsideRoot, path.join(junctionRoot, "build/runtime"), "junction");
  assert.throws(() => quiesceRuntimeState(junctionRoot), /junction|symlink|reparse|unsafe runtime path/i, "runtime paths must reject junction ancestors before copying or restoring them");
  assert.equal(fs.readFileSync(path.join(outsideRoot, "provider_watch/state.json"), "utf8"), "outside secret fixture\n", "junction refusal never overwrites an outside target");
}

function testHardeningTestCatalog() {
  const root = path.join(tempRoot, "hardening-catalog");
  for (const relative of [
    "build/tools/test_tool.mjs",
    "engine/tests/test_engine.mjs",
    "engine/tests/support/helper.mjs",
    "engine-tests/test_foundation.mjs",
    "engine-tests-archive/w06/test_historical.mjs",
  ]) write(root, relative, "// catalog fixture\n");
  assert.deepEqual(discoverHardeningTests(root), [
    "engine-tests/test_foundation.mjs",
    "engine/tests/test_engine.mjs",
    "test_tool.mjs",
  ], "protected --all includes engine suites and leaves the historical archive out");
}

function testGitlinkEngineIdentity() {
  const root = path.join(tempRoot, "gitlink-engine-fixture");
  fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
  write(root, "build/config/engine_tree_policy.json", fs.readFileSync(path.join(repoRoot, "build/config/engine_tree_policy.json"), "utf8"));
  write(root, "src/core.mjs", "export const engine = true;\n");
  git(root, "init", "-b", "main"); git(root, "config", "user.name", "Fixture"); git(root, "config", "user.email", "fixture@example.invalid");
  commit(root, "gitlink identity baseline");
  const before = computeEngineTreeHash(root, "HEAD").hash;
  const firstCommit = git(root, "rev-parse", "HEAD");
  git(root, "update-index", "--add", "--cacheinfo", "160000", firstCommit, "vendor/nested-engine");
  git(root, "commit", "-m", "add gitlink dependency");
  const first = computeEngineTreeHash(root, "HEAD");
  assert.notEqual(first.hash, before, "a committed gitlink changes engine identity");
  assert.ok(engineTreeEntries(root, "HEAD").some(row => row.path === "vendor/nested-engine" && row.mode === "160000" && row.objectId === firstCommit), "engine tree identity retains nested repository commit identity");
  const secondCommit = git(root, "commit-tree", git(root, "rev-parse", "HEAD^{tree}"), "-m", "second gitlink target");
  git(root, "update-index", "--cacheinfo", "160000", secondCommit, "vendor/nested-engine");
  git(root, "commit", "-m", "change gitlink dependency");
  assert.notEqual(computeEngineTreeHash(root, "HEAD").hash, first.hash, "changing only a gitlink commit changes engine identity");
}

function testScriptGateBytesAreExact() {
  runEngineOnly(repoRoot, "test_engine_release_train.mjs director gate target assertions", () => {
  const root = path.join(tempRoot, "script-byte-gate-fixture");
  const attributes = fs.readFileSync(path.join(repoRoot, ".gitattributes"), "utf8");
  assert.match(attributes, /^\*\.sh -text$/m, "Git checkout must preserve shell script bytes before exact gate hashing");
  for (const relative of ["plan/tools/lane.sh", "build/tools/lib/autopilot_supervisor.mjs"]) {
    write(root, relative, Buffer.from("#!/bin/sh\r\nexport const gate = 1;\r\n"));
    const crlf = hashGateFiles(root)[relative];
    write(root, relative, Buffer.from("#!/bin/sh\nexport const gate = 1;\n"));
    const lf = hashGateFiles(root)[relative];
    assert.notEqual(crlf, lf, `${relative} gate identity preserves exact CRLF versus LF script bytes`);
  }
  });
}

function testAffectedTestDiscovery() {
  const root = path.join(tempRoot, "affected-test-discovery");
  write(root, "build/config/affected_tests.json", JSON.stringify({schemaVersion: 1, mappings: []}));
  write(root, "engine/tests/support/helper.mjs", "export const fixture = true;\n");
  write(root, "engine/tests/test_engine.mjs", 'import "./support/helper.mjs";\n');
  write(root, "engine-tests/support/helper.mjs", "export const fixture = true;\n");
  write(root, "engine-tests/test_foundation.mjs", 'import "./support/helper.mjs";\n');
  const selection = selectAffectedTests(root, ["engine/tests/support/helper.mjs", "engine-tests/support/helper.mjs"]);
  assert.deepEqual(selection.tests, ["engine-tests/test_foundation.mjs", "engine/tests/test_engine.mjs"]);
  assert.deepEqual(selection.unmappedFiles, [], "support modules select importing tests without becoming test entrypoints");
}

function testExactHeadInWorktree() {
  const root = path.join(tempRoot, "exact-head-repo");
  const checkout = path.join(tempRoot, "exact-head-worktree");
  fs.mkdirSync(root, {recursive: true});
  write(root, "fixture.txt", "worktree HEAD fixture\n");
  git(root, "init", "-b", "main");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  const expectedHead = commit(root, "exact head fixture");
  git(root, "worktree", "add", "--detach", checkout, expectedHead);
  try {
    assert.equal(fs.statSync(path.join(checkout, ".git")).isFile(), true, "a linked checkout stores .git as a pointer file");
    assert.deepEqual(resolveExactHead(checkout), {exactHead: expectedHead, exactHeadSource: "git-rev-parse"});
  } finally {
    git(root, "worktree", "remove", "--force", checkout);
    git(root, "worktree", "prune");
  }
}

function testFailureClassification() {
  const preExistingRoot = path.join(tempRoot, "pre-existing-engine");
  seedEngineRepo(preExistingRoot, {testPath: "src/test_fixture.mjs", testSource: "process.exit(1);\n"});
  write(preExistingRoot, "src/core.mjs", "export const engine = 2;\n");
  commit(preExistingRoot, "engine change with pre-existing test failure");
  const preExistingRelease = runRelease({root: preExistingRoot, runTest: spawnSync});
  const preExistingReportPath = path.join(preExistingRoot, "build/runtime/engine_release_reports", `${preExistingRelease.engineTreeHash}.json`);
  const preExistingReport = JSON.parse(fs.readFileSync(preExistingReportPath, "utf8"));
  assert.equal(preExistingReport.status, "passed", "pre-existing failure outside protected suites does not block release");
  assert.equal(preExistingReport.comparison.kind, "merge-base", "unreleased branch uses its configured merge-base");
  assert.equal(preExistingReport.comparison.ref, "main");
  assert.equal(preExistingReport.testFailures.preExisting[0].test, "src/test_fixture.mjs");
  assert.equal(preExistingReport.testFailures.preExisting[0].blocking, false);
  assert.ok(fs.existsSync(path.join(preExistingRoot, preExistingReport.queuedRepairOrders[0].path)), "pre-existing failures get a local automatic repair order");

  const protectedRoot = path.join(tempRoot, "protected-pre-existing-engine");
  seedEngineRepo(protectedRoot, {testPath: "build/tools/test_fixture.mjs", testSource: "process.exit(1);\n"});
  write(protectedRoot, "src/core.mjs", "export const engine = 2;\n");
  commit(protectedRoot, "engine change with protected pre-existing test failure");
  assert.throws(() => runRelease({root: protectedRoot, runTest: spawnSync}), /PRE-EXISTING build\/tools\/test_fixture\.mjs \(protected all suite\)/);
  assert.equal(releaseMarkerStatus(protectedRoot).active, false, "a failed engine:release also removes its marker");
  const protectedHash = computeEngineTreeHash(protectedRoot, "HEAD").hash;
  const protectedReport = JSON.parse(fs.readFileSync(path.join(protectedRoot, "build/runtime/engine_release_reports", `${protectedHash}.json`), "utf8"));
  assert.equal(protectedReport.testFailures.preExisting[0].blocking, true, "protected all-suite failures block even when pre-existing");
  assert.deepEqual(protectedReport.testFailures.preExisting[0].protectedSuites, ["all"]);
  assert.equal(protectedReport.queuedRepairOrders[0].blocking, true);

  const newRoot = path.join(tempRoot, "new-failure-engine");
  seedEngineRepo(newRoot, {testPath: "src/test_fixture.mjs", testSource: "process.exit(0);\n"});
  const baselineRelease = runRelease({root: newRoot, runTest: spawnSync});
  commit(newRoot, "record passing fixture release evidence");
  tagRelease(newRoot, baselineRelease);
  write(newRoot, "src/test_fixture.mjs", "process.exit(1);\n");
  write(newRoot, "src/core.mjs", "export const engine = 2;\n");
  commit(newRoot, "introduce test regression after annotated release");
  assert.throws(() => runRelease({root: newRoot, runTest: spawnSync}), /NEW src\/test_fixture\.mjs/);
  const currentHash = computeEngineTreeHash(newRoot, "HEAD").hash;
  const newReport = JSON.parse(fs.readFileSync(path.join(newRoot, "build/runtime/engine_release_reports", `${currentHash}.json`), "utf8"));
  assert.equal(newReport.status, "blocked");
  assert.equal(newReport.comparison.kind, "previous-annotated-release");
  assert.equal(newReport.comparison.ref, baselineRelease.tagName);
  assert.equal(newReport.testFailures.new[0].test, "src/test_fixture.mjs");
  assert.equal(newReport.testFailures.new[0].blocking, true);
  assert.deepEqual(newReport.queuedRepairOrders, [], "new failures do not get mislabeled as pre-existing repair debt");

  for (const mode of ["critical", "stress"]) {
    const protectedSuiteRoot = path.join(tempRoot, `protected-pre-existing-${mode}-engine`);
    const testPath = "src/test_fixture.mjs";
    seedEngineRepo(protectedSuiteRoot, {testPath, testSource: "process.exit(1);\n"});
    write(protectedSuiteRoot, "src/core.mjs", "export const engine = 2;\n");
    commit(protectedSuiteRoot, `engine change with pre-existing ${mode} failure`);
    const failingSuiteRun = (executable, args, options) => {
      assert.ok(String(options?.cwd || "").startsWith(tempRoot), `release suite escaped its temporary fixture root: ${options?.cwd}`);
      const failed = args.includes(`--${mode}`);
      return {
        status: failed ? 1 : 0,
        stdout: Buffer.from(failed ? `FAILED_TESTS=${testPath}\n` : ""),
        stderr: Buffer.alloc(0),
        error: null,
      };
    };
    assert.throws(
      () => runRelease({root: protectedSuiteRoot, run: failingSuiteRun, runTest: spawnSync}),
      new RegExp(`PRE-EXISTING ${testPath.replaceAll("/", "\\/")} \\(protected ${mode} suite\\)`),
    );
    const protectedSuiteHash = computeEngineTreeHash(protectedSuiteRoot, "HEAD").hash;
    const protectedSuiteReport = JSON.parse(fs.readFileSync(path.join(protectedSuiteRoot, "build/runtime/engine_release_reports", `${protectedSuiteHash}.json`), "utf8"));
    const failure = protectedSuiteReport.testFailures.preExisting.find(row => row.test === testPath);
    assert.ok(failure, `${mode} suite failures remain classified as pre-existing when they fail on the comparison base`);
    assert.equal(failure.blocking, true, `pre-existing failures in ${mode} always block release`);
    assert.ok(failure.protectedSuites.includes(mode));
    assert.equal(protectedSuiteReport.queuedRepairOrders.find(row => row.test === testPath)?.blocking, true);
  }
}

try {
  testHardeningTestCatalog();
  seedEngineRepo();
  const first = runRelease();
  assert.equal(first.status, "created");
  assert.equal(releaseMarkerStatus(engineRoot).active, false, "successful engine:release removes its marker on exit");
  assert.equal(first.evidence.stressRequired, true, "the first release exercises stress coverage as the baseline");
  assert.deepEqual(first.evidence.suites.map(row => row.mode), ["critical", "all", "stress"]);
  assert.match(first.evidence.suites.find(row => row.mode === "critical")?.outputSha256 || "", /^[a-f0-9]{64}$/,
    "release evidence must bind a normalized digest of the actual critical-suite output");
  assert.match(first.tagCommand, /^git tag -a engine-release-[0-9a-f]{64} -m/);
  assert.ok(testsRun.some(row => row.args.some(value => value.endsWith("test_fixture.mjs"))), "change-targeted tests run before protected suites");
  assert.ok(testsRun.some(row => row.args.includes("--stress")), "the initial release runs the baseline stress suite");
  commit(engineRoot, "record fixture release evidence");
  assert.throws(() => runRelease(), /release tag .* is missing or is not annotated/, "committed suite-shaped evidence is not reusable until its annotated tag validates it");
  tagRelease(engineRoot, first);
  activateBuildDelegation({root: engineRoot, actor: "agent", authorizedBy: "user", userStatement: "The user authorizes adopting this released engine baseline.", episode: fixtureEpisode, reason: "Fixture authorization covers adoption of this released engine baseline.", capabilities: ["protected-gate-repin"]});
  const releaseEvidenceFile = path.join(engineRoot, "build/releases", `${first.engineTreeHash}.json`);
  const forgedEvidence = structuredClone(first.evidence);
  forgedEvidence.suites.find(row => row.mode === "critical").outputSha256 = "0".repeat(64);
  forgedEvidence.suiteResultsHash = sha256(forgedEvidence.suites);
  write(engineRoot, path.relative(engineRoot, releaseEvidenceFile), `${JSON.stringify(forgedEvidence, null, 2)}\n`);
  commit(engineRoot, "fixture forged release evidence");
  git(engineRoot, "tag", "-d", first.tagName);
  tagRelease(engineRoot, {...first, evidence: forgedEvidence});
  const forgedAdoption = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/production_mode.mjs"), "--adopt-release", "--episode", fixtureEpisode], {cwd: engineRoot, encoding: "utf8", windowsHide: true, shell: false, env: {...process.env, PRODUCTION_AGENT: "agent", CI: "1", NODE_NO_WARNINGS: "1"}});
  assert.notEqual(forgedAdoption.status, 0, "a lane-created passing JSON record and unsigned annotated tag cannot substitute for a matching rerun of the protected critical suite");
  assert.match(`${forgedAdoption.stdout}\n${forgedAdoption.stderr}`, /critical.*(digest|output)|suite.*(digest|output)/i);
  write(engineRoot, path.relative(engineRoot, releaseEvidenceFile), `${JSON.stringify(first.evidence, null, 2)}\n`);
  commit(engineRoot, "restore fixture release evidence");
  git(engineRoot, "tag", "-d", first.tagName);
  tagRelease(engineRoot, first);
  const criticalRunMarker = path.join(engineRoot, "build/runtime/critical-runs.txt");
  const criticalRunsBeforeAdopt = fs.readFileSync(criticalRunMarker, "utf8").trim().split(/\r?\n/).filter(Boolean).length;
  const adoption = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/production_mode.mjs"), "--adopt-release", "--episode", fixtureEpisode], {cwd: engineRoot, encoding: "utf8", windowsHide: true, shell: false, env: {...process.env, CRITICAL_RUN_MARKER: criticalRunMarker, PRODUCTION_AGENT: "agent", CI: "1", NODE_NO_WARNINGS: "1"}});
  assert.equal(adoption.status, 0, `${adoption.stdout}\n${adoption.stderr}`);
  assert.match(adoption.stdout, /no re-pin needed/, "an already-pinned fixture release uses delegated adoption after independently replaying the critical suite");
  assert.equal(fs.readFileSync(criticalRunMarker, "utf8").trim().split(/\r?\n/).filter(Boolean).length, criticalRunsBeforeAdopt + 1, "release adoption independently reruns the protected critical suite");

  testsRun.length = 0;
  const reused = runRelease();
  assert.equal(reused.status, "reused", "an identical engine tree reuses the release evidence without rerunning suites");
  assert.equal(reused.evidence.sourceCommit, first.sourceCommit, "reuse retains the original release commit as provenance");
  assert.equal(testsRun.length, 0);
  write(engineRoot, "src/uncommitted.mjs", "export const dirty = true;\n");
  assert.throws(() => runRelease(), /requires a clean committed tree/, "release validation refuses an uncommitted source tree");
  fs.rmSync(path.join(engineRoot, "src/uncommitted.mjs"), {force: true});

  const baselineHash = first.engineTreeHash;
  write(engineRoot, "production/CHANNEL_PROFILE.md", "# channel-owned customization\n");
  commit(engineRoot, "channel-owned file update");
  assert.equal(computeEngineTreeHash(engineRoot, "HEAD").hash, baselineHash, "channel-owned changes do not invalidate engine evidence");
  assert.equal(runRelease().status, "reused");
  write(engineRoot, "production/CHANNEL_PROFILE.md", "# Fixture channel\n");
  commit(engineRoot, "restore engine channel input after reuse check");

  write(engineRoot, "build/stage_journal.json", "{\"history\":[{\"stage\":\"S01\"}]}\n");
  commit(engineRoot, "runtime journal update");
  assert.equal(computeEngineTreeHash(engineRoot, "HEAD").hash, baselineHash, "runtime state changes do not alter the engine tree hash");
  assert.equal(isRuntimeStatePath("build/stage_journal.json", engineRoot), true);
  assert.equal(isEngineOwnedPath("build/stage_journal.json", engineRoot), false);
  assert.equal(runRelease().status, "reused");

  write(engineRoot, "src/core.mjs", "export const engine = 2;\n");
  commit(engineRoot, "engine source update");
  const changedHash = computeEngineTreeHash(engineRoot, "HEAD").hash;
  assert.notEqual(changedHash, baselineHash);
  assert.throws(() => validateProtectedValidationEvidence(first.evidence, {engineTreeHash: changedHash}), /engine tree hash does not match/);
  testsRun.length = 0;
  write(engineRoot, "build/runtime/provider_watch/conflict.json", "engine runtime value\n");
  git(engineRoot, "add", "-f", "build/runtime/provider_watch/conflict.json");
  write(engineRoot, "build/runtime/provider_watch/incoming-only.json", "must not enter channel runtime\n");
  git(engineRoot, "add", "-f", "build/runtime/provider_watch/incoming-only.json");
  commit(engineRoot, "track legacy runtime fixture path");
  const second = runRelease();
  assert.equal(second.status, "created");
  assert.equal(second.evidence.stressRequired, false, `ordinary source changes do not force stress reruns: ${JSON.stringify({previousRelease: second.evidence.previousRelease, changedPaths: second.evidence.changedPaths, stressChangedPaths: second.evidence.stressChangedPaths})}`);
  assert.equal(second.evidence.suites.find(row => row.mode === "stress").status, "not-required");
  assert.ok(!testsRun.some(row => row.args.includes("--stress")), "stress validation runs only when the declared path set changes");
  commit(engineRoot, "record second fixture release evidence");
  tagRelease(engineRoot, second);

  const channelBranch = "channel/fixture";
  fs.mkdirSync(path.dirname(channelRoot), {recursive: true});
  git(engineRoot, "worktree", "add", "-b", channelBranch, channelRoot, first.tagName);
  const channelGateHashes = hashGateFiles(channelRoot);
  const channelGateManifest = {pinnedBy: "user", delegatedApprovals: [], files: Object.fromEntries(GATE_FILES.map(relative => [relative, channelGateHashes[relative]]))};
  write(channelRoot, "build/gate_manifest.json", JSON.stringify(channelGateManifest, null, 2));
  write(channelRoot, "production/CHANNEL_PROFILE.md", "# channel-specific identity\n");
  write(channelRoot, "research/_archive/legacy-plan.md", "channel-owned archive fixture\n");
  channelGateManifest.files["production/CHANNEL_PROFILE.md"] = hashGateFiles(channelRoot)["production/CHANNEL_PROFILE.md"];
  write(channelRoot, "build/gate_manifest.json", JSON.stringify(channelGateManifest, null, 2));
  commit(channelRoot, "channel profile customization");
  const channelPolicy = JSON.parse(fs.readFileSync(path.join(channelRoot, "build/config/engine_tree_policy.json"), "utf8"));
  assert(channelPolicy.channelOwnedPaths.includes("research/_archive/**"), "the archive path is declared explicitly in engine ownership policy");
  assert.equal(isChannelOwnedPath("research/_archive/legacy-plan.md", channelRoot), true, "research archive paths are explicitly channel-owned");
  assert.equal(isEngineOwnedPath("research/_archive/legacy-plan.md", channelRoot), false, "channel-owned archive paths are excluded from guards and protected-file comparisons");
  assert(channelPolicy.channelOwnedPaths.includes("build/gate_evidence/**"), "gate evidence sidecars are channel-owned with the manifest");
  assert.equal(isChannelOwnedPath("build/gate_evidence/example.json", channelRoot), true, "channel gate evidence is excluded from the engine tree");
  assert.equal(isEngineOwnedPath("build/gate_evidence/example.json", channelRoot), false, "channel gate evidence is not an engine release input");
  assert.equal(computeEngineTreeHash(channelRoot, "HEAD").hash, first.engineTreeHash, "channel archive files do not change the engine tree identity");
  write(tempRoot, "channels/registry.json", JSON.stringify({schemaVersion: 1, engine: {root: engineRoot, branch: "engine"}, channels: {fixture: {slug: "fixture", root: channelRoot, branch: channelBranch, engineBranch: "engine"}}}, null, 2));
  write(channelRoot, "build/stage_journal.json", "{\"history\":[{\"channel\":true}]}\n");
  write(channelRoot, "build/episode_cursor.json", "{\"stage\":\"S04\"}\n");
  write(channelRoot, "build/runtime/provider_watch/conflict.json", "local channel runtime value\n");
  write(channelRoot, "build/runtime/media-cache/unrelated.bin", "unrelated cache remains in place\n");
  write(engineRoot, "build/tools/lib/autopilot_supervisor.mjs", "export const leaseState = 2;\n");
  commit(engineRoot, "supervisor path change without release");
  const untagged = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/channel_sync.mjs"), "--channel", "fixture", "--engine-root", engineRoot, "--json"], {cwd: tempRoot, encoding: "utf8", windowsHide: true, shell: false});
  assert.notEqual(untagged.status, 0, "channel_sync refuses an unreleased engine head by default");
  assert.match(`${untagged.stdout}\n${untagged.stderr}`, /unreleased engine tree/);

  const sync = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/channel_sync.mjs"), "--channel", "fixture", "--engine-root", engineRoot, "--release", second.tagName, "--json"], {cwd: tempRoot, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(sync.status, 0, `${sync.stdout}\n${sync.stderr}`);
  const report = JSON.parse(sync.stdout);
  assert.equal(report.status, "synced-overlay");
  assert.ok(report.runtimeStateUntracked > 0, "channel_sync untracks runtime state while applying a released engine");
  assert.equal(fs.readFileSync(path.join(channelRoot, "build/stage_journal.json"), "utf8"), "{\"history\":[{\"channel\":true}]}\n", "channel_sync preserves local stage journal state");
  assert.equal(fs.readFileSync(path.join(channelRoot, "build/episode_cursor.json"), "utf8"), "{\"stage\":\"S04\"}\n", "channel_sync preserves the local episode cursor");
  assert.equal(fs.readFileSync(path.join(channelRoot, "research/_archive/legacy-plan.md"), "utf8"), "channel-owned archive fixture\n", "channel_sync preserves archived channel evidence during engine overlay");
  assert.equal(fs.readFileSync(path.join(channelRoot, "build/runtime/provider_watch/conflict.json"), "utf8"), "local channel runtime value\n", "channel_sync preserves an ignored runtime path that collides with a newly tracked release path");
  assert.equal(fs.existsSync(path.join(channelRoot, "build/runtime/provider_watch/incoming-only.json")), false, "channel_sync removes engine runtime files that had no local channel state");
  assert.equal(fs.readFileSync(path.join(channelRoot, "build/runtime/media-cache/unrelated.bin"), "utf8"), "unrelated cache remains in place\n", "channel_sync leaves unrelated ignored runtime data in place without copying it");
  assert.equal(git(channelRoot, "ls-files", "build/runtime/provider_watch/conflict.json"), "", "the incoming colliding runtime path is removed from the channel index");
  assert.equal(git(channelRoot, "ls-files", "build/runtime/provider_watch/incoming-only.json"), "", "incoming-only runtime paths are removed from the channel index");
  assert.ok(statusEntries(channelRoot).every(item => item.runtime), "channel_sync leaves only expected runtime index removals");
  assert.equal(git(channelRoot, "branch", "--show-current"), channelBranch);

  testsRun.length = 0;
  const third = runRelease();
  assert.equal(third.status, "created");
  assert.equal(third.evidence.stressRequired, true, "a supervisor path change from the previous release requires stress validation");
  assert.deepEqual(third.evidence.stressChangedPaths, ["build/tools/lib/autopilot_supervisor.mjs"]);
  assert.ok(testsRun.some(row => row.args.includes("--stress")), "a declared supervisor-path change runs stress validation");
  commit(engineRoot, "record supervisor release evidence");
  tagRelease(engineRoot, third);
  write(engineRoot, "build/tools/lib/gate_integrity.mjs", "export const protectedFixture = 2;\n");
  commit(engineRoot, "change protected engine gate implementation");
  const runCountBeforeFourth = testsRun.length;
  const fourth = runRelease();
  assert.equal(fourth.status, "created");
  assert.equal(fourth.evidence.stressRequired, false, `a gate implementation change outside the declared stress frontier avoids stress reruns: ${JSON.stringify({previousRelease: fourth.evidence.previousRelease, changedPaths: fourth.evidence.changedPaths, stressChangedPaths: fourth.evidence.stressChangedPaths})}`);
  assert.equal(testsRun.slice(runCountBeforeFourth).some(row => row.args.includes("--stress")), false, "changes outside the declared stress set do not rerun stress validation");
  commit(engineRoot, "record protected gate release evidence");
  tagRelease(engineRoot, fourth);

  const finalSync = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/channel_sync.mjs"), "--channel", "fixture", "--engine-root", engineRoot, "--release", fourth.tagName, "--json"], {cwd: tempRoot, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(finalSync.status, 0, `${finalSync.stdout}\n${finalSync.stderr}`);
  assert.equal(JSON.parse(finalSync.stdout).status, "synced-overlay");
  assert.notEqual(git(channelRoot, "rev-parse", "HEAD"), fourth.evidence.sourceCommit, "channel adoption targets a merge commit with a different SHA");

  const token = crypto.randomBytes(32).toString("hex");
  write(channelRoot, "build/stage_journal.json", JSON.stringify({schemaVersion: 1, active: {"w66-fixture": {updatedAt: new Date().toISOString(), pid: process.pid, details: {internalTokenHash: sha256(token)}}}}));
  activateBuildDelegation({root: channelRoot, actor: "agent", authorizedBy: "user", userStatement: "The user authorizes adopting this released engine baseline.", episode: fixtureEpisode, reason: "Fixture authorization covers adoption of this released engine baseline.", capabilities: ["protected-gate-repin"]});
  assert.equal(computeEngineTreeHash(channelRoot, "HEAD").hash, fourth.engineTreeHash, "channel-owned customization and runtime state leave the release engine tree hash unchanged");
  const channelProtectedHashes = hashGateFiles(channelRoot);
  const protectedHashMismatches = GATE_FILES_HARDCODED.filter(relative => isEngineOwnedPath(relative, channelRoot) && fourth.evidence.protectedFiles[relative] !== channelProtectedHashes[relative]);
  assert.deepEqual(protectedHashMismatches, [], `channel engine-owned protected files should match release evidence: ${JSON.stringify(protectedHashMismatches.slice(0, 5).map(relative => ({relative, release: fourth.evidence.protectedFiles[relative], channel: channelProtectedHashes[relative]})))}`);
  const runCountBeforeAdopt = testsRun.length;
  const gateAdoption = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/production_mode.mjs"), "--adopt-release", "--episode", fixtureEpisode], {cwd: channelRoot, encoding: "utf8", windowsHide: true, shell: false, env: {...process.env, PRODUCTION_AGENT: "agent", STAGE_RUN_ID: "w66-fixture", PIPELINE_INTERNAL_TOKEN: token, CI: "1", NODE_NO_WARNINGS: "1"}});
  assert.equal(gateAdoption.status, 0, `${gateAdoption.stdout}\n${gateAdoption.stderr}`);
  assert.match(gateAdoption.stdout, /2 protected file\(s\) re-pinned/);
  assert.equal(testsRun.length, runCountBeforeAdopt, "release adoption reuses validation results without invoking suites again");
  const adoptedManifest = JSON.parse(fs.readFileSync(path.join(channelRoot, "build/gate_manifest.json"), "utf8"));
  assert.equal(adoptedManifest.pinnedBy, "agent");
  assert.equal(adoptedManifest.authority, "delegated-by-user");
  assert.equal(adoptedManifest.delegationId, readBuildDelegation(channelRoot).delegationId);
  assert.equal(resolveGateEvidence(channelRoot, adoptedManifest.delegatedApprovals.at(-1).validationEvidenceHash).engineTreeHash, fourth.engineTreeHash);
  assert.deepEqual(adoptedManifest.delegatedApprovals.at(-1).affectedProtectedState.map(row => row.file).sort(), ["build/tools/lib/autopilot_supervisor.mjs", "build/tools/lib/gate_integrity.mjs"]);
  // The channel's own protected files (CHANNEL_PROFILE.md above) differ from the engine's copies; adoption is still
  // recognized, otherwise no engine-defect repair retry can ever fire in a real channel (2026-09-26).
  assert.equal(adoptedEngineRelease(channelRoot)?.engineTreeHash, fourth.engineTreeHash, "an adopted release is recognized despite channel-owned protected files");

  const selection = selectAffectedTests(engineRoot, ["src/core.mjs"]);
  assert.deepEqual(selection.tests, ["build/tools/test_fixture.mjs"], "affected test selection combines path overrides with import discovery");
  for (const [fixture, test] of [
    ["build/fixtures/orders/W23/W23-CV.benchmark.json", "build/tools/test_w23_cv.mjs"],
    ["build/fixtures/orders/W37/W37-ADAPT.report.md", "build/tools/test_channel_standards.mjs"],
    ["build/fixtures/orders/W48/W48-SPOKEN.report.md", "build/tools/test_creative_routing.mjs"],
    ["build/fixtures/orders/W63/catalog_inventory.json", "build/tools/test_hyperframes_catalog.mjs"],
    ["build/tools/test_capability_lease_fingerprint.mjs", "build/tools/test_capability_lease_fingerprint.mjs"],
    ["build/tools/test_release_marker.mjs", "build/tools/test_release_marker.mjs"],
  ]) assert(selectAffectedTests(repoRoot, [fixture]).tests.includes(test), `${fixture} selects its owning regression ${test}`);
  assert.deepEqual(affectedTestArguments("build/tools/test_execution_blueprint.mjs"), ["--temp-map-projection"], "targeted blueprint tests use an isolated map projection");
  assert.deepEqual(affectedTestArguments("build/tools/test_treatment_fixture_render.mjs"), ["--pixel-only", "--fast"], "targeted render fixtures stay bounded and never open provider review");
  assert.deepEqual(affectedTestArguments("build/tools/test_provider_contracts.mjs"), [], "unconfigured test entrypoints retain their ordinary invocation");
  testRuntimeStateUntracking();
  testGitlinkEngineIdentity();
  testScriptGateBytesAreExact();
  testAffectedTestDiscovery();
  testExactHeadInWorktree();
  testFailureClassification();
  console.log("test_engine_release_train: PASS (content-addressed reuse, stress gating, release tag sync, runtime isolation, affected tests)");
} finally {
  try { if (fs.existsSync(channelRoot)) git(engineRoot, "worktree", "remove", "--force", channelRoot); } catch {}
  fs.rmSync(tempRoot, {recursive: true, force: true});
}
