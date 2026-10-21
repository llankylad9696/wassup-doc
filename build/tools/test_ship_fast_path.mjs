#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {classifyShipChangeSet} from "./lib/ship_fast_path.mjs";
import {assertEngineFullyValidated, CHANNEL_DEFERRED_RECEIPT, deferredReceiptPath} from "./lib/engine_deferred_validation.mjs";
import {createProtectedValidationEvidence, validateProtectedValidationEvidence} from "./protected_validation_evidence.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const tempRoot = makeTestTempDir("sf-");
const fullTree = "a".repeat(64), fullProjection = "b".repeat(64), fastTree = "c".repeat(64), fastProjection = "d".repeat(64);
const iso = new Date().toISOString();

function git(cwd, ...args) {
  const result = spawnSync("git", args, {cwd, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 8 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || result.stderr || result.status}`);
  return String(result.stdout || "").trim();
}

function writeJson(repo, relative, value) {
  const file = path.join(repo, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function writeText(repo, relative, value = "fixture\n") {
  const file = path.join(repo, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, value);
}

function addCommit(repo, message) {
  git(repo, "add", "-A");
  git(repo, "commit", "-m", message);
  return git(repo, "rev-parse", "HEAD");
}

function addRelease(repo, {engineTreeHash, projectionDigest, sourceCommit, fastPath = null}) {
  const releaseFile = `build/releases/${engineTreeHash}.${projectionDigest}.json`;
  writeJson(repo, releaseFile, {engineTreeHash, sourceCommit, releaseFile, ...(fastPath ? {fastPath} : {})});
  git(repo, "add", "-f", "--", releaseFile);
  const commit = addCommit(repo, `release: engine fixture from ${sourceCommit.slice(0, 7)}`);
  const tag = `engine-release-${engineTreeHash}-${projectionDigest}`;
  git(repo, "tag", "-a", tag, "-m", `engineTreeHash=${engineTreeHash}`);
  return {commit, tag, engineTreeHash, releaseFile};
}

function initRepo(name) {
  const repo = path.join(tempRoot, name);
  fs.mkdirSync(repo, {recursive: true});
  git(repo, "init", "--quiet");
  // Release tags are 64+64 hex chars; under the preship pool temp root the ref lock path passes MAX_PATH without long paths.
  git(repo, "config", "core.longpaths", "true");
  git(repo, "config", "user.name", "W701c test");
  git(repo, "config", "user.email", "w701c@example.invalid");
  writeJson(repo, "build/config/engine_release_policy.json", {schemaVersion: 1, stressPaths: ["build/tools/autopilot.mjs", "build/tools/lib/autopilot_supervisor.mjs"]});
  const sourceCommit = addCommit(repo, "fixture engine source");
  const release = addRelease(repo, {engineTreeHash: fullTree, projectionDigest: fullProjection, sourceCommit});
  return {repo, sourceCommit, release};
}

function classifyChangedFiles(name, paths, {baseRelease = null} = {}) {
  const fixture = initRepo(name);
  for (const relative of paths) writeText(fixture.repo, relative);
  const head = addCommit(fixture.repo, "fixture changes");
  const result = classifyShipChangeSet({root: fixture.repo, base: baseRelease || fixture.release.commit, head});
  return {...fixture, head, result};
}

function createChannelFixture(name, {fastPath = false, status = null, failedTests = []} = {}) {
  const channel = path.join(tempRoot, name);
  const engineTreeHash = `${name.length}`.repeat(64).slice(0, 64);
  const projectionDigest = "e".repeat(64);
  const releaseFile = `build/releases/${engineTreeHash}.${projectionDigest}.json`;
  writeJson(channel, "build/runtime/engine_release_adoption.json", {schemaVersion: 2, engineTreeHash, releaseFile});
  writeJson(channel, releaseFile, {engineTreeHash, releaseFile, ...(fastPath ? {fastPath: {deferredSuites: ["all"]}} : {})});
  if (status) writeJson(channel, CHANNEL_DEFERRED_RECEIPT, {
    schemaVersion: 1, engineTreeHash, sourceCommit: "f".repeat(40), status,
    startedAt: iso, endedAt: status === "running" ? null : iso, failedTests,
    logPath: `.tmp/deferred_full_${engineTreeHash.slice(0, 12)}.log`,
  });
  return {channel, engineTreeHash};
}

function classifierCases() {
  const eligible = classifyChangedFiles("eligible", ["build/tools/run_preflight.mjs", "build/tools/test_fastpath_fixture.mjs"]);
  assert.equal(eligible.result.eligible, true, JSON.stringify(eligible.result));
  assert.deepEqual(eligible.result.changedPaths, ["build/tools/run_preflight.mjs", "build/tools/test_fastpath_fixture.mjs"]);
  assert.match(eligible.result.classifierSha256, /^[a-f0-9]{64}$/);

  const hardcoded = classifyChangedFiles("hardcoded", ["build/tools/lib/delivery_integrity.mjs"]);
  assert.equal(hardcoded.result.eligible, false);
  assert.ok(hardcoded.result.reasons.includes("hardcoded-path"));

  const stress = classifyChangedFiles("stress", ["build/tools/autopilot.mjs"]);
  assert.equal(stress.result.eligible, false, JSON.stringify(stress.result));
  assert.ok(stress.result.reasons.includes("stress-path"));

  const alwaysFull = [
    // Classifier input paths (data only; no director-tooling file is read here).
    ...["ship_release.sh", "preship_check.sh", "deferred_full_validation.sh"].map(name => path.posix.join("plan", "tools", name)),
    "package.json", "package-lock.json", "build/tools/engine_release.mjs",
    "build/tools/protected_validation_evidence.mjs", "build/tools/verify_project_hardening.mjs",
    "build/tools/affected_tests.mjs", "build/tools/lib/hardening_test_catalog.mjs",
    "build/tools/lib/ship_fast_path.mjs", "build/tools/lib/engine_deferred_validation.mjs",
    "build/config/engine_release_policy.json", "build/config/affected_tests.json",
  ];
  for (let index = 0; index < alwaysFull.length; index += 1) {
    const result = classifyChangedFiles(`always-full-${index}`, [alwaysFull[index]]).result;
    assert.equal(result.eligible, false, `${alwaysFull[index]} must require full validation`);
    assert.ok(result.reasons.includes("path-not-eligible"), `${alwaysFull[index]} must be a full-path exception`);
  }

  const tooMany = classifyChangedFiles("sixteen", Array.from({length: 16}, (_, index) => `build/tools/test_fastpath_${index}.mjs`));
  assert.equal(tooMany.result.eligible, false);
  assert.ok(tooMany.result.reasons.includes("change-count"));

  for (const status of ["running", "failed", "missing"]) {
    const fixture = initRepo(`deferred-${status}`);
    const fastRelease = addRelease(fixture.repo, {
      engineTreeHash: fastTree, projectionDigest: fastProjection, sourceCommit: fixture.release.commit,
      fastPath: {deferredSuites: ["all"], changedPaths: ["build/tools/run_preflight.mjs"], classifierSha256: "1".repeat(64)},
    });
    const changedPath = "build/tools/test_fastpath_fixture.mjs";
    writeText(fixture.repo, changedPath);
    const head = addCommit(fixture.repo, "next small change");
    if (status !== "missing") writeJson(fixture.repo, deferredReceiptPath(fixture.repo, fastTree).slice(fixture.repo.length + 1), {
      schemaVersion: 1, engineTreeHash: fastTree, sourceCommit: fixture.release.commit, status,
      startedAt: iso, endedAt: status === "running" ? null : iso, failedTests: status === "failed" ? ["build/tools/example.mjs"] : [], logPath: ".tmp/deferred.log",
    });
    const result = classifyShipChangeSet({root: fixture.repo, base: fastRelease.commit, head});
    assert.equal(result.eligible, false);
    assert.ok(result.reasons.includes(status === "running" ? "deferred-running" : "deferred-not-passed"), JSON.stringify(result));
  }
}

function validationEvidenceCases() {
  const base = {
    sourceCommit: "1".repeat(40), engineTreeHash: "2".repeat(64), protectedFiles: {}, stressRequired: false,
    suites: [
      {mode: "critical", status: "passed", failed: 0, outputSha256: "3".repeat(64), outputLineCount: 1},
      {mode: "all", status: "deferred", failed: 0, reason: "fast-path: full suite runs after adoption"},
      {mode: "stress", status: "not-required", failed: 0, changedPaths: []},
    ],
    fastPath: {deferredSuites: ["all"], changedPaths: ["build/tools/run_preflight.mjs"], classifierSha256: "4".repeat(64)},
  };
  const valid = createProtectedValidationEvidence(base);
  assert.equal(validateProtectedValidationEvidence(valid, {engineTreeHash: valid.engineTreeHash}).suites.find(row => row.mode === "all").status, "deferred");

  assert.throws(() => createProtectedValidationEvidence({...base, fastPath: null}), /passed all|explicitly deferred/);
  assert.throws(() => createProtectedValidationEvidence({
    ...base,
    suites: [{...base.suites[0], status: "deferred"}, base.suites[1], base.suites[2]],
  }), /passed critical/);
}

function fastPathClassifierAndDeferredReceipts() {
  const normal = createChannelFixture("normal-release");
  assert.deepEqual(assertEngineFullyValidated(normal.channel), {fastPath: false});

  const passed = createChannelFixture("passed-release", {fastPath: true, status: "passed"});
  assert.deepEqual(assertEngineFullyValidated(passed.channel), {fastPath: true, status: "passed"});

  for (const status of ["running", "missing"]) {
    const fixture = createChannelFixture(`${status}-release`, {fastPath: true, status: status === "running" ? "running" : null});
    assert.throws(() => assertEngineFullyValidated(fixture.channel), error => error.message.startsWith("ENGINE_FULL_SUITE_PENDING"));
  }
  const failed = createChannelFixture("failed-release", {fastPath: true, status: "failed", failedTests: ["build/tools/example.mjs"]});
  assert.throws(() => assertEngineFullyValidated(failed.channel), error => error.message.startsWith("ENGINE_FULL_SUITE_FAILED") && error.message.includes("build/tools/example.mjs"));
}

function staticShipReleaseChecks() {
  runEngineOnly(root, "ship_release.sh fast-path wiring", () => {
  const source = fs.readFileSync(path.join(root, "plan/tools/ship_release.sh"), "utf8");
  assert.match(source, /--full\) full=1/);
  assert.match(source, /if \[ "\$ship_fast_eligible" = true \] && \[ "\$full" -eq 0 \]; then[\s\S]*?PRESHIP_MODE=fast[\s\S]*?export PRESHIP_MODE PRESHIP_FAST_PATH_JSON/);
  const preflightAt = source.indexOf('node "$root/build/tools/ship_preflight.mjs"');
  const adoptionAt = source.indexOf('if adopt_output="$(cd "$channel" && PRODUCTION_AGENT=agent npm.cmd run mode -- --adopt-release');
  const launchAt = source.lastIndexOf('bash "$root/plan/tools/deferred_full_validation.sh"');
  assert.ok(preflightAt >= 0 && adoptionAt > preflightAt && launchAt > adoptionAt, "deferred full validation starts only after preflight and adoption");
  });
}

try {
  classifierCases();
  validationEvidenceCases();
  fastPathClassifierAndDeferredReceipts();
  staticShipReleaseChecks();
  process.stdout.write("test_ship_fast_path: passed\n");
} finally {
  removeTempDirSafe(tempRoot);
}
