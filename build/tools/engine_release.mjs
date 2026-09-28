#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {GATE_FILES_HARDCODED, hashGateFiles} from "./lib/gate_integrity.mjs";
import {changedEnginePaths, computeEngineTreeHash, engineTreeEntries, globPathMatches, isEngineOwnedPath} from "./lib/engine_tree.mjs";
import {RELEASE_OWNER_ENV, beginReleaseMarker, endReleaseMarker} from "./lib/release_marker.mjs";
import {selectAffectedTests, runAffectedTests, repositoryStatus, canonicalTestEvidence, canonicalTestInputIdentity, seedCanonicalTestCache} from "./affected_tests.mjs";
import {createProtectedValidationEvidence, protectedSuiteOutputEvidence, validateProtectedValidationEvidence, verifyAnnotatedReleaseEvidence, sha256, stableStringify} from "./protected_validation_evidence.mjs";
import {planHardeningSuite} from "./lib/hardening_test_catalog.mjs";
import {recordReleaseStepTiming} from "./lib/stage_timing.mjs";

function git(root, args, {allowFailure = false} = {}) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
  if (!allowFailure && (result.error || result.status !== 0)) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return {status: result.status, stdout: String(result.stdout || "").trim(), stderr: String(result.stderr || "").trim(), error: result.error || null};
}

function readJson(root, relative) {
  return JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
}

function writeTextAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, value, {encoding: "utf8", flag: "wx"});
  fs.renameSync(temp, file);
}

function appendReleaseLedger(root, entry) {
  const file = path.join(root, "build/runtime/engine_release_ledger.jsonl");
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.appendFileSync(file, `${JSON.stringify({at: new Date().toISOString(), ...entry})}\n`, "utf8");
}

function currentProtectedHashes(root) {
  const all = hashGateFiles(root);
  return Object.fromEntries(GATE_FILES_HARDCODED.map(relative => [relative, all[relative]]));
}

function currentEngineProtectedHashes(root) {
  const all = currentProtectedHashes(root);
  return Object.fromEntries(Object.entries(all).filter(([relative]) => isEngineOwnedPath(relative, root)));
}

function annotatedTagInfo(root, tag) {
  const ref = `refs/tags/${tag}`;
  if (git(root, ["cat-file", "-t", ref], {allowFailure: true}).stdout !== "tag") return null;
  const raw = git(root, ["cat-file", "tag", ref]).stdout;
  const body = raw.split(/\r?\n\r?\n/, 2)[1] || "";
  const match = body.match(/(?:^|\n)engineTreeHash=([0-9a-f]{64})(?:\n|$)/i);
  if (!match) return null;
  return {tag, engineTreeHash: match[1].toLowerCase(), commit: git(root, ["rev-parse", `${ref}^{commit}`]).stdout};
}

export function findPreviousRelease(root, head = "HEAD", policy = readJson(root, "build/config/engine_release_policy.json")) {
  if (policy.schemaVersion !== 1 || typeof policy.releaseTagPrefix !== "string") throw new Error("engine release policy is malformed");
  const refs = git(root, ["for-each-ref", "--format=%(refname:short)|%(creatordate:unix)", `refs/tags/${policy.releaseTagPrefix}*`]).stdout.split(/\r?\n/).filter(Boolean);
  const candidates = [];
  for (const refRow of refs) {
    const [tag, createdAtRaw] = refRow.split("|");
    const metadata = annotatedTagInfo(root, tag);
    if (!metadata) continue;
    const ancestor = git(root, ["merge-base", "--is-ancestor", metadata.commit, head], {allowFailure: true});
    if (ancestor.status !== 0) continue;
    const expectedName = `build/releases/${metadata.engineTreeHash}.json`;
    const evidenceText = git(root, ["show", `${tag}:${expectedName}`], {allowFailure: true});
    if (evidenceText.status !== 0) continue;
    let evidence;
    try { evidence = JSON.parse(evidenceText.stdout); } catch { continue; }
    const actual = computeEngineTreeHash(root, metadata.commit).hash;
    if (metadata.engineTreeHash !== actual || evidence.engineTreeHash !== actual || evidence.releaseRecordVersion !== 1) continue;
    try {
      validateProtectedValidationEvidence(evidence, {engineTreeHash: actual, requireReleaseRecord: true});
      verifyAnnotatedReleaseEvidence(root, evidence, {targetRef: tag, requireAncestor: false});
    }
    catch { continue; }
    const distance = Number(git(root, ["rev-list", "--count", `${metadata.commit}..${head}`]).stdout);
    candidates.push({...metadata, evidence, distance, createdAt: Number(createdAtRaw) || 0});
  }
  candidates.sort((left, right) => left.distance - right.distance || right.createdAt - left.createdAt || left.tag.localeCompare(right.tag));
  return candidates[0] || null;
}

function findComparisonBase(root, head, previous, policy) {
  if (previous) return {kind: "previous-annotated-release", ref: previous.tag, commit: previous.commit};
  const ref = String(policy.comparisonBaseRef || "");
  if (!ref || ref.startsWith("-") || /[\r\n]/.test(ref)) throw new Error("engine release policy must name a comparisonBaseRef for unreleased branches");
  const mergeBase = git(root, ["merge-base", head, ref], {allowFailure: true});
  if (mergeBase.status !== 0 || !/^[0-9a-f]{40}$/i.test(mergeBase.stdout)) {
    throw new Error(`engine release could not find the merge-base of ${head} and ${ref}`);
  }
  return {kind: "merge-base", ref, commit: mergeBase.stdout};
}

function createComparisonCheckout(root, commit) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "engine-release-baseline-"));
  const checkout = path.join(tempRoot, "checkout");
  const add = git(root, ["worktree", "add", "--detach", checkout, commit], {allowFailure: true});
  if (add.status !== 0) {
    fs.rmSync(tempRoot, {recursive: true, force: true});
    throw new Error(`could not create comparison worktree at ${commit}: ${add.stderr || add.stdout}`);
  }
  const modulesSource = path.join(root, "node_modules");
  const modulesLink = path.join(checkout, "node_modules");
  let linkedModules = false;
  try {
    if (fs.existsSync(modulesSource)) {
      fs.symlinkSync(modulesSource, modulesLink, "junction");
      linkedModules = true;
    }
  } catch (error) {
    git(root, ["worktree", "remove", "--force", checkout], {allowFailure: true});
    git(root, ["worktree", "prune"], {allowFailure: true});
    fs.rmSync(tempRoot, {recursive: true, force: true});
    throw new Error(`could not expose the installed test dependencies in comparison worktree: ${error.message}`);
  }
  return {
    root: checkout,
    cleanup() {
      if (linkedModules && fs.existsSync(modulesLink)) fs.unlinkSync(modulesLink);
      const remove = git(root, ["worktree", "remove", "--force", checkout], {allowFailure: true});
      git(root, ["worktree", "prune"], {allowFailure: true});
      fs.rmSync(tempRoot, {recursive: true, force: true});
      if (remove.status !== 0) throw new Error(`comparison worktree cleanup failed: ${remove.stderr || remove.stdout}`);
    },
  };
}

function normalizeSuiteTest(root, value) {
  const clean = String(value || "").replace(/#\d+/g, "").replace(/:(?:TIMEOUT|SOURCE_MUTATION)$/, "").replaceAll("\\", "/");
  if (clean.startsWith("build/tools/") || clean.startsWith("engine/tests/") || clean.startsWith("engine-tests/")) return clean;
  if (fs.existsSync(path.join(root, clean))) return clean;
  for (const candidate of [`engine/tests/${clean}`, `engine-tests/${clean}`, `build/tools/${clean}`]) {
    if (fs.existsSync(path.join(root, candidate))) return candidate;
  }
  return `build/tools/${clean}`;
}

function classifyTestFailures(root, comparison, failures, {run = spawnSync} = {}) {
  if (!failures.length) return {newFailures: [], preExistingFailures: []};
  let worktree;
  try {
    worktree = createComparisonCheckout(root, comparison.commit);
  } catch (error) {
    return {
      newFailures: failures.map(failure => ({
        test: normalizeSuiteTest(root, failure.test),
        releaseBucket: "NEW",
        sourceCommit: git(root, ["rev-parse", "HEAD"]).stdout,
        comparison,
        current: {exitCode: failure.exitCode ?? null, error: failure.error || null, output: failure.output || ""},
        baseline: {status: "unavailable", reason: error.message},
        protectedSuites: [],
        blocking: true,
      })),
      preExistingFailures: [],
    };
  }
  const classified = [];
  try {
    for (const failure of failures) {
      const test = normalizeSuiteTest(root, failure.test);
      const baselinePath = path.join(worktree.root, test);
      let baseline = {status: "unavailable", reason: null};
      if (!fs.existsSync(baselinePath)) baseline = {status: "missing", reason: "test did not exist at comparison revision"};
      else {
        try {
          const before = repositoryStatus(worktree.root);
          const [result] = runAffectedTests(worktree.root, [test], {
            run,
            status: repositoryStatus,
            continueOnFailure: true,
            stdio: "pipe",
          });
          const after = repositoryStatus(worktree.root);
          if (before !== after) throw new Error("comparison test changed its checkout");
          baseline = result.error || result.exitCode == null
            ? {status: "unavailable", reason: result.error || "comparison test did not return an exit code", output: result.output}
            : {status: result.status, exitCode: result.exitCode, error: null, output: result.output};
        } catch (error) {
          baseline = {status: "unavailable", reason: error.message};
        }
      }
      const releaseBucket = baseline.status === "failed" ? "PRE-EXISTING" : "NEW";
      classified.push({
        test,
        releaseBucket,
        sourceCommit: git(root, ["rev-parse", "HEAD"]).stdout,
        comparison,
        current: {exitCode: failure.exitCode ?? null, error: failure.error || null, output: failure.output || ""},
        baseline,
        protectedSuites: [],
        blocking: releaseBucket === "NEW",
      });
    }
  } finally {
    worktree.cleanup();
  }
  return {
    newFailures: classified.filter(row => row.releaseBucket === "NEW"),
    preExistingFailures: classified.filter(row => row.releaseBucket === "PRE-EXISTING"),
  };
}

function belongsToProtectedAll(policy, test) {
  return (policy.protectedAllTestPaths || []).some(pattern => globPathMatches(pattern, test));
}

function canonicalTestName(name) {
  const relative = String(name).replaceAll("\\", "/");
  return relative.includes("/") ? relative : "build/tools/" + relative;
}

export function assessHotfixAdmission(root, {head, previousRelease, changedPaths = [], affected = null} = {}) {
  const deny = reason => ({eligible: false, reason});
  if (!previousRelease?.tag || !previousRelease.evidence?.testPlan) return deny("no validated annotated baseline with canonical test evidence");
  if (!Array.isArray(affected?.tests) || !affected.tests.length) return deny("change has no mapped reproducer or impacted tests");
  if (affected.unmappedFiles?.length) return deny("change set includes unmapped engine paths");
  const paths = [...new Set(changedPaths.map(value => String(value).replaceAll("\\", "/")))];
  if (!paths.length || paths.length > 3) return deny("change set is empty or exceeds the narrow hotfix file limit");
  const producerPaths = paths.filter(value => /^build\/tools\/(?!lib\/|test_)[^/]+\.mjs$/i.test(value));
  const testPaths = paths.filter(value => /^(?:build\/tools|engine\/tests|engine-tests)\/(?:[^/]+\/)*test_[^/]+\.mjs$/i.test(value));
  if (producerPaths.length !== 1 || producerPaths.length + testPaths.length !== paths.length || testPaths.length > 2) {
    return deny("only one leaf producer and up to two directly scoped regression tests qualify");
  }
  if (paths.some(relative => GATE_FILES_HARDCODED.includes(relative))) return deny("protected hardening or policy files changed");
  const status = git(root, ["diff", "--name-status", "-M", previousRelease.tag, head, "--"]).stdout;
  const statuses = status.split(/\r?\n/).filter(Boolean).map(row => row.split(/\t/, 1)[0]);
  if (statuses.some(value => value !== "M")) return deny("test discovery changed through an add, delete, copy, or rename");
  return {eligible: true, reason: "single mapped leaf producer with known dependency closure", changedPaths: paths, impactedTests: affected.tests};
}

function queueRepairOrder(root, failure, now) {
  const date = now().toISOString().slice(0, 10);
  const slug = path.posix.basename(failure.test).replace(/\.mjs$/i, "").replace(/[^a-z0-9_-]+/gi, "-");
  const id = crypto.createHash("sha256").update(`${failure.test}\n${failure.comparison.commit}\n${failure.current.output}`).digest("hex").slice(0, 12);
  const relative = `plan/orders/auto/${date}-${slug}-${id}.md`;
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) {
    const body = [
      `# Repair pre-existing engine test failure: ${failure.test}`,
      "",
      `- Detected at source commit: ${failure.sourceCommit}`,
      `- Comparison baseline: ${failure.comparison.kind} ${failure.comparison.ref} (${failure.comparison.commit})`,
      `- Test result: PRE-EXISTING (failed on both candidate and comparison baseline)`,
      "- Release behavior: reported without blocking unless a protected critical/all/stress suite also fails.",
      "",
      "## Current failure evidence",
      "",
      "```text",
      String(failure.current.output || failure.current.error || "No captured diagnostic output.").trim().slice(-6000),
      "```",
      "",
    ].join("\n");
    writeTextAtomic(file, body);
  }
  return relative;
}

function writeReleaseReport(root, report) {
  const file = path.join(root, "build/runtime/engine_release_reports", `${report.engineTreeHash}.json`);
  writeJsonAtomic(file, report);
  return path.relative(root, file).replaceAll("\\", "/");
}

function validateReusableRelease(root, file, expectedTreeHash) {
  let evidence;
  try { evidence = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`existing release evidence is unreadable: ${error.message}`); }
  validateProtectedValidationEvidence(evidence, {engineTreeHash: expectedTreeHash, protectedFiles: currentEngineProtectedHashes(root), requireReleaseRecord: true});
  if (evidence.sourceCommit !== git(root, ["rev-parse", `${evidence.sourceCommit}^{commit}`]).stdout) throw new Error("release evidence source commit is unavailable");
  if (computeEngineTreeHash(root, evidence.sourceCommit).hash !== expectedTreeHash) throw new Error("release evidence source commit does not have the recorded engine tree hash");
  verifyAnnotatedReleaseEvidence(root, evidence, {targetRef: "HEAD", requireAncestor: true});
  return evidence;
}

function runReleaseSuite(root, mode, args, run, {candidateTreeHash, allowBaselineCache = false, hotfixMode = false} = {}) {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  appendReleaseLedger(root, {step: `suite:${mode}`, status: "started"});
  const result = run(process.execPath, [path.join(root, "build/tools/verify_project_hardening.mjs"), ...args], {
    cwd: root,
    env: {...process.env, CI: process.env.CI || "1", NODE_NO_WARNINGS: "1", TEST_PLAN_CANDIDATE_TREE_HASH: candidateTreeHash,
      ...(allowBaselineCache ? {TEST_PLAN_ALLOW_BASELINE_CACHE: "1"} : {}),
      ...(hotfixMode ? {TEST_PLAN_HOTFIX_MODE: "1"} : {})},
    stdio: "pipe",
    windowsHide: true,
    shell: false,
    timeout: 3_600_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  const stdout = Buffer.isBuffer(result.stdout) ? result.stdout.toString("utf8") : String(result.stdout || "");
  const stderr = Buffer.isBuffer(result.stderr) ? result.stderr.toString("utf8") : String(result.stderr || "");
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  const combined = `${stdout}\n${stderr}`;
  // The verifier prints its own FAILED_TESTS summary last, on STDERR (console.error); nested fixture tests
  // echo FAILED_TESTS lines of their own into stdout, which must never be attributed to the release.
  const lastFailed = text => [...text.matchAll(/^FAILED_TESTS=([^\r\n]*)/gm)].at(-1);
  const failedMatch = lastFailed(stderr) || lastFailed(stdout);
  const failedTests = failedMatch?.[1].split(",").map(value => value.trim()).filter(Boolean) || [];
  const passed = !result.error && result.status === 0;
  const outputEvidence = protectedSuiteOutputEvidence(combined);
  const row = {mode, status: passed ? "passed" : "failed", failed: passed ? 0 : Math.max(1, failedTests.length), failedTests, ...outputEvidence, exitCode: result.status ?? null, error: result.error?.message || null, output: combined.slice(-12000), startedAt, durationMs: Date.now() - started};
  appendReleaseLedger(root, {step: `suite:${mode}`, ...row});
  return row;
}

function timedReleaseStep(root, timingRoot, timingEpisode, releaseId, step, operation) {
  const startedAt = new Date().toISOString(), startMs = Date.now();
  let status = "completed";
  try {
    const result = operation();
    if (Array.isArray(result) ? result.some(row => row.status === "failed") : result?.status === "failed") status = "failed";
    return result;
  } catch (error) { status = "failed"; throw error; }
  finally {
    const endedAt = new Date().toISOString();
    recordReleaseStepTiming(timingRoot, {step, releaseId, episode: timingEpisode, actualMs: Date.now() - startMs, status, startedAt, endedAt, configRoot: root});
  }
}

function runEngineReleaseBody(root, {run = spawnSync, runTest = spawnSync, now = () => new Date(), timingRoot = root, timingEpisode = null} = {}) {
  const startStatus = repositoryStatus(root);
  if (startStatus) throw new Error(`engine:release requires a clean committed tree before validation:\n${startStatus}`);
  const head = git(root, ["rev-parse", "HEAD"]).stdout;
  const branch = git(root, ["branch", "--show-current"]).stdout;
  if (!/^[0-9a-f]{40}$/i.test(head)) throw new Error("engine:release could not resolve a full source commit");
  const tree = computeEngineTreeHash(root, head);
  const releaseFile = path.join(root, "build/releases", `${tree.hash}.json`);
  const policy = readJson(root, "build/config/engine_release_policy.json");
  if (policy.schemaVersion !== 1 || !Array.isArray(policy.stressPaths) || !Array.isArray(policy.protectedAllTestPaths) || !policy.comparisonBaseRef || !policy.suites?.critical || !policy.suites?.all || !policy.suites?.stress) throw new Error("engine release policy is malformed");
  appendReleaseLedger(root, {step: "release:start", sourceCommit: head, branch, engineTreeHash: tree.hash});

  if (fs.existsSync(releaseFile)) {
    const evidence = validateReusableRelease(root, releaseFile, tree.hash);
    appendReleaseLedger(root, {step: "release:reuse", sourceCommit: head, engineTreeHash: tree.hash, releaseSourceCommit: evidence.sourceCommit, status: "reused"});
    for (const step of ["affected", "critical", "all", "stress"]) recordReleaseStepTiming(timingRoot, {step, releaseId: tree.hash, episode: timingEpisode, actualMs: 0, status: "not-required", configRoot: root});
    return {status: "reused", branch, sourceCommit: head, engineTreeHash: tree.hash, releaseFile: path.relative(root, releaseFile).replaceAll("\\", "/"), evidence, tagName: evidence.tagName, tagCommand: evidence.tagCommand};
  }

  const previous = findPreviousRelease(root, head, policy);
  const comparison = findComparisonBase(root, head, previous, policy);
  const changedPaths = previous
    ? changedEnginePaths(root, previous.tag, head)
    : engineTreeEntries(root, head).map(entry => entry.path);
  const stressChangedPaths = changedPaths.filter(relative => policy.stressPaths.some(pattern => globPathMatches(pattern, relative)));
  const stressRequired = stressChangedPaths.length > 0;
  appendReleaseLedger(root, {step: "release:change-set", previousRelease: previous ? {tag: previous.tag, engineTreeHash: previous.engineTreeHash} : null, changedPathCount: changedPaths.length, stressChangedPaths, stressRequired});

  const affected = selectAffectedTests(root, changedPaths);
  const hotfixAdmission = assessHotfixAdmission(root, {head, previousRelease: previous, changedPaths, affected});
  const seededBaselineResults = previous ? seedCanonicalTestCache(root, previous.evidence) : 0;
  appendReleaseLedger(root, {step: "validation:canonical-plan", status: "planned", candidateEngineTreeHash: tree.hash,
    baselineCacheSeeded: seededBaselineResults, hotfixAdmission});
  appendReleaseLedger(root, {step: "validation:affected-tests", status: "started", tests: affected.tests, unmappedEnginePaths: affected.unmappedFiles});
  const targetedResults = timedReleaseStep(root, timingRoot, timingEpisode, tree.hash, "affected", () => runAffectedTests(root, affected.tests, {run: runTest, continueOnFailure: true, stdio: "pipe"}));
  const targetedFailures = targetedResults.filter(row => row.status === "failed");
  const initialClassification = classifyTestFailures(root, comparison, targetedFailures, {run: runTest});
  appendReleaseLedger(root, {step: "validation:affected-tests", status: targetedFailures.length ? "completed-with-failures" : "passed", tests: affected.tests, unmappedEnginePaths: affected.unmappedFiles, results: targetedResults, comparison, newFailures: initialClassification.newFailures.map(row => row.test), preExistingFailures: initialClassification.preExistingFailures.map(row => row.test)});
  if (repositoryStatus(root)) throw new Error("change-targeted validation left the engine tree dirty; release evidence was not written");

  const suiteCacheOptions = {candidateTreeHash: tree.hash, allowBaselineCache: hotfixAdmission.eligible, hotfixMode: hotfixAdmission.eligible};
  if (hotfixAdmission.eligible) appendReleaseLedger(root, {step: "validation:hotfix-admission", status: "admitted", ...hotfixAdmission});
  const critical = timedReleaseStep(root, timingRoot, timingEpisode, tree.hash, "critical", () => runReleaseSuite(root, "critical", policy.suites.critical, run, suiteCacheOptions));
  const all = timedReleaseStep(root, timingRoot, timingEpisode, tree.hash, "all", () => runReleaseSuite(root, "all", policy.suites.all, run, suiteCacheOptions));
  const suites = [critical, all];
  if (stressRequired) suites.push(timedReleaseStep(root, timingRoot, timingEpisode, tree.hash, "stress", () => runReleaseSuite(root, "stress", policy.suites.stress, run, {...suiteCacheOptions, allowBaselineCache: false})));
  else {
    recordReleaseStepTiming(timingRoot, {step: "stress", releaseId: tree.hash, episode: timingEpisode, actualMs: 0, status: "not-required", configRoot: root});
    suites.push({mode: "stress", status: "not-required", failed: 0, reason: "no declared supervisor/concurrency/lease/journal path changed since the previous release", changedPaths: stressChangedPaths});
  }
  if (repositoryStatus(root)) throw new Error("protected validation changed repository state; release evidence was not written");

  const suiteFailures = [];
  for (const suite of suites.filter(row => row.status === "failed")) {
    if (!suite.failedTests?.length) {
      suiteFailures.push({mode: suite.mode, error: suite.error || `protected ${suite.mode} suite failed without test-level diagnostics`});
      continue;
    }
    for (const failedTest of suite.failedTests) suiteFailures.push({mode: suite.mode, test: normalizeSuiteTest(root, failedTest), error: suite.error || null, output: suite.output || ""});
  }
  const knownFailedTests = new Set(targetedFailures.map(row => normalizeSuiteTest(root, row.test)));
  const additionalSuiteFailures = suiteFailures.filter(row => row.test && !knownFailedTests.has(row.test));
  const additionalClassification = classifyTestFailures(root, comparison, additionalSuiteFailures, {run: runTest});
  const failureByTest = new Map();
  for (const row of [...initialClassification.newFailures, ...initialClassification.preExistingFailures, ...additionalClassification.newFailures, ...additionalClassification.preExistingFailures]) {
    if (!failureByTest.has(row.test)) failureByTest.set(row.test, {...row, protectedSuites: []});
  }
  for (const suite of suites.filter(row => row.status === "failed")) {
    for (const failedTest of suite.failedTests || []) {
      const test = normalizeSuiteTest(root, failedTest);
      const entry = failureByTest.get(test);
      if (entry && !entry.protectedSuites.includes(suite.mode)) entry.protectedSuites.push(suite.mode);
    }
  }
  const classifiedFailures = [...failureByTest.values()];
  for (const failure of classifiedFailures) {
    if (belongsToProtectedAll(policy, failure.test) && !failure.protectedSuites.includes("all")) failure.protectedSuites.push("all");
    failure.blocking = failure.releaseBucket === "NEW" || failure.protectedSuites.length > 0;
  }
  const newFailures = classifiedFailures.filter(row => row.releaseBucket === "NEW");
  const preExistingFailures = classifiedFailures.filter(row => row.releaseBucket === "PRE-EXISTING");
  const queuedRepairOrders = preExistingFailures.map(row => ({test: row.test, path: queueRepairOrder(root, row, now), blocking: row.blocking}));
  const blockingReasons = [
    ...classifiedFailures.filter(row => row.blocking).map(row => `${row.releaseBucket} ${row.test}${row.protectedSuites.length ? ` (protected ${row.protectedSuites.join(", ")} suite)` : ""}`),
    ...suiteFailures.filter(row => !row.test).map(row => `protected ${row.mode} suite failed: ${row.error}`),
  ];
  let testPlan = null;
  if (!blockingReasons.length) {
    const criticalTests = planHardeningSuite(root, "critical").map(canonicalTestName);
    const allTests = planHardeningSuite(root, "all").map(canonicalTestName);
    const stressTests = planHardeningSuite(root, "stress").map(canonicalTestName);
    const canonicalTests = [...new Set([...affected.tests.map(canonicalTestName), ...criticalTests, ...allTests, ...(stressRequired ? stressTests : [])])].sort((a, b) => a.localeCompare(b));
    const targetedFailureByTest = new Map(targetedFailures.map(row => [canonicalTestName(row.test), row]));
    const canonicalEvidence = canonicalTestEvidence(root, canonicalTests.filter(test => !targetedFailureByTest.has(test)), {candidateTreeHash: tree.hash});
    const inputByPath = new Map(canonicalEvidence.inputs.map(row => [row.path, row]));
    const failedRows = [];
    for (const [test, failed] of targetedFailureByTest) {
      const identity = canonicalTestInputIdentity(root, test, {candidateTreeHash: tree.hash});
      for (const file of identity.fileHashes) inputByPath.set(file.path, file);
      const {fileHashes, ...compactIdentity} = identity;
      compactIdentity.inputPaths = fileHashes.map(row => row.path);
      const row = {test, status: "failed", sourceIsolation: true, inputIdentity: compactIdentity, outputSha256: failed.outputSha256,
        durationMs: failed.durationMs || null, startedAt: failed.startedAt || null, endedAt: failed.endedAt || null,
        sourceEngineTreeHash: tree.hash, sourceCommit: head, execution: "executed", reusedResult: null};
      row.resultSha256 = sha256({test, identitySha256: identity.identitySha256, inputClosureSha256: identity.inputClosureSha256,
        outputSha256: row.outputSha256, sourceIsolation: true, sourceEngineTreeHash: tree.hash, sourceCommit: head});
      failedRows.push(row);
    }
    canonicalEvidence.results.push(...failedRows);
    canonicalEvidence.results.sort((a, b) => a.test.localeCompare(b.test));
    canonicalEvidence.inputs = [...inputByPath.values()].sort((a, b) => a.path.localeCompare(b.path));
    const testPlanBody = {
      schemaVersion: 1,
      candidateEngineTreeHash: tree.hash,
      stressRequired,
      suites: {
        targeted: [...new Set(affected.tests.map(canonicalTestName))],
        critical: criticalTests,
        all: allTests,
        stress: stressTests,
      },
      inputs: canonicalEvidence.inputs,
      results: canonicalEvidence.results,
    };
    testPlan = {...testPlanBody, planSha256: sha256(stableStringify(testPlanBody))};
    appendReleaseLedger(root, {step: "validation:canonical-plan", status: "complete", planSha256: testPlan.planSha256, logicalTestCount: canonicalTests.length});
  }
  const releaseReport = {
    schemaVersion: 1,
    status: blockingReasons.length ? "blocked" : "ready",
    branch,
    sourceCommit: head,
    engineTreeHash: tree.hash,
    comparison,
    testFailures: {new: newFailures, preExisting: preExistingFailures},
    protectedSuiteFailures: suiteFailures,
    queuedRepairOrders,
    suites,
    testPlanSha256: testPlan?.planSha256 || null,
    blockingReasons,
  };
  if (blockingReasons.length) {
    const reportPath = writeReleaseReport(root, releaseReport);
    appendReleaseLedger(root, {step: "release:blocked", status: "blocked", reportPath, blockingReasons});
    throw new Error(`engine release blocked: ${blockingReasons.join("; ")} (report ${reportPath})`);
  }

  const tagName = `${policy.releaseTagPrefix}${tree.hash}`;
  const tagCommand = `git tag -a ${tagName} -m "engineTreeHash=${tree.hash}"`;
  const releaseSteps = [
    {step: "source-identity", status: "passed", sourceCommit: head, branch, engineTreeHash: tree.hash, engineFileCount: tree.fileCount},
    {step: "change-targeted-validation", status: targetedFailures.length ? "passed-with-pre-existing-failures" : "passed", tests: targetedResults, unmappedEnginePaths: affected.unmappedFiles, newFailures, preExistingFailures},
    ...suites.map(row => ({step: `protected-suite:${row.mode}`, ...row})),
  ];
  const evidence = {
    ...createProtectedValidationEvidence({
      sourceCommit: head,
      engineTreeHash: tree.hash,
      protectedFiles: currentProtectedHashes(root),
      suites,
      stressRequired,
      changedPaths,
      previousRelease: previous ? {tag: previous.tag, engineTreeHash: previous.engineTreeHash, commit: previous.commit} : null,
      testPlan,
      generatedAt: now().toISOString(),
    }),
    releaseRecordVersion: 1,
    engineFileCount: tree.fileCount,
    branch,
    changedTargetedTests: affected.tests,
    testFailures: {new: newFailures, preExisting: preExistingFailures},
    queuedRepairOrders,
    comparison,
    unmappedEnginePaths: affected.unmappedFiles,
    stressChangedPaths,
    releaseSteps,
    tagName,
    tagCommand,
  };
  validateProtectedValidationEvidence(evidence, {engineTreeHash: tree.hash, protectedFiles: currentProtectedHashes(root), requireReleaseRecord: true});
  writeJsonAtomic(releaseFile, evidence);
  releaseReport.status = "passed";
  releaseReport.releaseFile = path.relative(root, releaseFile).replaceAll("\\", "/");
  releaseReport.suiteResultsHash = evidence.suiteResultsHash;
  const reportPath = writeReleaseReport(root, releaseReport);
  appendReleaseLedger(root, {step: "release:evidence-written", status: "passed", sourceCommit: head, engineTreeHash: tree.hash, path: path.relative(root, releaseFile).replaceAll("\\", "/"), reportPath, suiteResultsHash: evidence.suiteResultsHash});
  return {status: "created", branch, sourceCommit: head, engineTreeHash: tree.hash, releaseFile: path.relative(root, releaseFile).replaceAll("\\", "/"), evidence, reportPath, tagName, tagCommand};
}

export function runEngineRelease(root = process.cwd(), options = {}) {
  const marker = beginReleaseMarker(root);
  process.env[RELEASE_OWNER_ENV] = marker.markerId; // this release's own child suites keep full concurrency
  try { return runEngineReleaseBody(root, options); }
  finally { endReleaseMarker(root, marker); }
}

function main() {
  const args = process.argv.slice(2), value = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] || "" : ""; };
  if (args.includes("--record-step")) {
    try {
      const timingRoot = path.resolve(value("--timing-root") || process.cwd()), episode = value("--episode") || null;
      const actualText = value("--actual-ms");
      if (!/^\d+$/.test(actualText)) throw new Error("--actual-ms must be a nonnegative integer in milliseconds");
      const event = recordReleaseStepTiming(timingRoot, {step: value("--record-step"), releaseId: value("--release-id"), episode, actualMs: Number(actualText), status: value("--status") || "completed", startedAt: value("--started-at") || undefined, endedAt: value("--ended-at") || undefined, configRoot: process.cwd()});
      console.log(JSON.stringify({event: event.event, step: event.step, actualMs: event.actualMs, budgetMs: event.budgetMs, budgetExceeded: event.budgetExceeded}));
      return;
    } catch (error) { console.error(`engine:release timing: ${error.message}`); process.exitCode = 1; return; }
  }
  const excluded = new Set(["--episode", "--timing-root"]), positional = [];
  for (let index = 0; index < args.length; index++) {
    if (excluded.has(args[index])) { index++; continue; }
    if (!args[index].startsWith("--")) positional.push(args[index]);
  }
  const root = path.resolve(positional[0] || process.cwd()), timingRoot = path.resolve(value("--timing-root") || root), timingEpisode = value("--episode") || null;
  try {
    const result = runEngineRelease(root, {timingRoot, timingEpisode});
    console.log(JSON.stringify({status: result.status, branch: result.branch, sourceCommit: result.sourceCommit, engineTreeHash: result.engineTreeHash, releaseFile: result.releaseFile, tagName: result.tagName, tagCommand: result.tagCommand, suiteResultsHash: result.evidence.suiteResultsHash}, null, 2));
    console.log(`After committing ${result.releaseFile}, run the annotated tag command: ${result.tagCommand}`);
  } catch (error) {
    appendReleaseLedger(root, {step: "release:failed", status: "failed", error: error.message});
    console.error(`engine:release: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
