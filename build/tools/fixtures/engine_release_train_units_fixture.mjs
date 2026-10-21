#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {makeTestTempDir, removeTempDirSafe} from "../lib/test_temp.mjs";
import {runEngineRelease} from "../engine_release.mjs";
import {discoverHardeningTests} from "../lib/hardening_test_catalog.mjs";
import {affectedTestArguments, recordCanonicalTestResults, selectAffectedTests} from "../affected_tests.mjs";
import {CRITICAL_TESTS, STRESS_TESTS, planHardeningSuite} from "../lib/hardening_test_catalog.mjs";
import {computeEngineTreeHash, engineTreeEntries, isChannelOwnedPath, isEngineOwnedPath, isRuntimeStatePath} from "../lib/engine_tree.mjs";
import {ensureRuntimeIgnored, quiesceRuntimeState, statusEntries} from "../lib/channel_runtime_state.mjs";
import {GATE_FILES, GATE_FILES_HARDCODED, hashGateFiles} from "../lib/gate_integrity.mjs";
import {activateBuildDelegation, readBuildDelegation} from "../lib/build_delegation.mjs";
import {adoptedEngineRelease} from "../lib/automatic_repair.mjs";
import {resolveGateEvidence} from "../lib/gate_evidence.mjs";
import {sha256, validateProtectedValidationEvidence} from "../protected_validation_evidence.mjs";
import {resolveExactHead} from "../../../engine/tests/support/exact_head.mjs";
import {releaseMarkerStatus} from "../lib/release_marker.mjs";
import {runEngineOnly} from "../lib/director_tooling.mjs";
import {snapshotBytes, inventoryBindings, makeQualificationSuccessor, exactDigest, canonicalQualificationBytes, qualificationDomainDigest, acceptedQualificationIdentity, acceptedQualificationIdentityDigest} from "../lib/provider_qualification_release.mjs";
import {sha256 as providerContractSha256} from "../lib/provider_contracts.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "../lib/fixture_episode.mjs";

import {createReleaseTrainFixture} from "../lib/release_train_fixture.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const unitGroup = process.env.W533_UNIT_GROUP;
const suiteStartedAt = Date.now();
const tempRoot = makeTestTempDir("engine-release-train-units-");
const {engineRoot, channelRoot, testsRun, qualificationInputPaths, fixtureEpisode, priorFixtureEpisode, git, gitBytes, write, commit, tagRelease, commitRelease, fetchExactReleaseTag, seedSyntheticQualificationGenesis, recordRun, adoptReleaseWithStageContext, runRelease, seedEngineRepo} = createReleaseTrainFixture({repoRoot, tempRoot});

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
  if (unitGroup === "failure_pre") {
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
  assert.ok(git(preExistingRoot, "status", "--porcelain=v1", "--untracked-files=all").split(/\r?\n/).includes(`?? ${preExistingReport.queuedRepairOrders[0].path}`), "the invocation-created repair order remains untracked");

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

  }
  if (unitGroup === "failure_new") {
  const newRoot = path.join(tempRoot, "new-failure-engine");
  seedEngineRepo(newRoot, {testPath: "src/test_fixture.mjs", testSource: "process.exit(0);\n"});
  const baselineRelease = runRelease({root: newRoot, runTest: spawnSync});
  commitRelease(newRoot, baselineRelease, "record passing fixture release evidence");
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

  }
  if (unitGroup === "failure_suites") {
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
}

function runSection(name, fn) {
  const started = Date.now();
  fn();
  console.log(`SECTION ${name} ${Date.now() - started}`);
}

try {
  if (unitGroup === "core") {
    runSection("testHardeningTestCatalog", testHardeningTestCatalog);
    runSection("testRuntimeStateUntracking", testRuntimeStateUntracking);
    runSection("testGitlinkEngineIdentity", testGitlinkEngineIdentity);
    runSection("testScriptGateBytesAreExact", testScriptGateBytesAreExact);
  }
  if (unitGroup === "discovery") {
    runSection("testAffectedTestDiscovery", testAffectedTestDiscovery);
    runSection("testExactHeadInWorktree", testExactHeadInWorktree);
  }
  if (unitGroup.startsWith("failure_")) runSection("testFailureClassification", testFailureClassification);
  console.log(`test_engine_release_train_units ${unitGroup}: PASS (wallMs=${Date.now() - suiteStartedAt})`);
} finally {
  removeTempDirSafe(tempRoot, {allowedRoot: process.env.TQP_TEST_TEMP_ROOT || os.tmpdir()});
}
